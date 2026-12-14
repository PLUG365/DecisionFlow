"""Regression checks on generated workflows only. No cloud writes or credentials."""
import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT))

import deploy_ai_decision as ai
import deploy_agent_message_flow as chat
import deploy_notification_flows as notice

REFS = {notice.DATAVERSE_CONNECTOR: "ds_dataverse", notice.OUTLOOK_CONNECTOR: "ds_outlook"}


def actions(raw):
    return json.loads(raw)["properties"]["definition"]["actions"]


@patch.dict(os.environ, {"DECISIONFLOW_APPROVAL_GROUPS": "1"})
class GroupFlowTests(unittest.TestCase):
    def test_shared_ai_uses_invoker_snapshot_and_no_other_applications(self):
        raw = ai.build_ai_decision_flow_clientdata({ai.DATAVERSE_CONNECTOR: "ds_dv"}, "test")
        flow = actions(raw)
        self.assertNotIn("List_recent_decisions", raw)
        self.assertNotIn("List_similar_applications", raw)
        prompt = flow["Build_prompt_inputs"]["inputs"]
        self.assertIn("ds_regulationsnapshot", prompt["categoryRegulation"])
        self.assertIn("_ds_approvalgroupid_value", prompt["categoryRegulation"])
        self.assertIn("100000000", prompt["categoryRegulation"])
        self.assertIn("Validate_ai_actor", flow["List_category_regulation"]["runAfter"])
        self.assertIn("_ds_deciderid_value", str(flow["Validate_ai_actor"]))
        self.assertIn("_createdby_value", str(flow["Validate_ai_actor"]))
        self.assertNotIn("outputs(", prompt["similarCases"])
        refs = json.loads(raw)["properties"]["connectionReferences"]
        self.assertEqual(refs[ai.DATAVERSE_CONNECTOR]["runtimeSource"], "invoker")
        self.assertIn("Validate_unchanged", flow["Update_application_ai_decision"]["runAfter"])
        self.assertIn("ds_regulationsnapshot", str(flow["Validate_unchanged"]))

    def test_copilot_membership_checks_are_scoped_and_exclude_drafts(self):
        raw = chat.build_post_application_message_clientdata()
        flow = actions(raw)
        for ref in json.loads(raw)["properties"]["connectionReferences"].values():
            self.assertEqual(ref["runtimeSource"], "invoker")
        self.assertIn("EqualUserId", str(flow["List_current_user"]))
        self.assertIn("actorAadObjectId", str(flow["Validate_user_found"]))
        self.assertIn("applicationId", str(flow["Validate_application_found"]["expression"]))
        self.assertIn("statecode eq 0", str(flow["List_actor_participation"]))
        gate = str(flow["Validate_actor_is_participant"]["expression"])
        self.assertIn("List_approval_members", gate)
        self.assertIn("List_approval_groups", gate)
        self.assertIn("100000001", gate)
        self.assertIn("100000004", gate)
        self.assertNotIn("100000000", gate)
        member_filter = flow["List_approval_members"]["inputs"]["parameters"]["$filter"]
        for criterion in ("statecode eq 0", "_ds_approvalgroupid_value", "_ds_userid_value", "List_current_user"):
            self.assertIn(criterion, member_filter)
        self.assertIn("Validate_actor_is_participant", flow["Create_message"]["runAfter"])

    def test_notification_revalidates_before_send_and_claims_once(self):
        with patch.object(notice, "ENABLE_TEAMS", True):
            for builder in (notice.build_comment_created_clientdata, notice.build_mention_created_clientdata):
                raw = builder(REFS)
                self.assertNotIn("Post_to_Teams_channel", raw)
                flow = actions(raw)
                loop = flow["For_each_recipient"]["actions"]
                gate = loop["If_can_receive"]
                self.assertIn("_createdby_value", str(gate["expression"]))
                self.assertIn("List_current_participation", str(gate["expression"]))
                claim = gate["actions"]["Claim_delivery"]
                self.assertEqual(claim["inputs"]["parameters"]["entityName"], "ds_commentdeliveries")
                self.assertIn("messageid", str(claim))
                self.assertIn("For_each_recipient", str(claim))
                send = gate["actions"]["Send_comment"]
                self.assertEqual(send["runAfter"], {"Claim_delivery": ["Succeeded"]})
                self.assertEqual(send["inputs"]["retryPolicy"]["type"], "none")
                self.assertNotIn("ds_body", str(send))
                # Membership is rechecked for assigned users too. Only mentions
                # may target an active group member without an assignment.
                group_checks = gate["expression"]["and"][-1]["or"][-1]["and"]
                self.assertIn("List_approval_members", str(group_checks))
                if builder is notice.build_comment_created_clientdata:
                    self.assertIn("union(", flow["Valid_recipients"]["inputs"]["from"])
                    self.assertIn("Read_current_application", str(group_checks[-1]))
                    self.assertIn("_ds_deciderid_value", str(group_checks[-1]))
                else:
                    self.assertIn("targetuserid", flow["Valid_recipients"]["inputs"]["from"])
                    self.assertIn("List_approval_members", str(group_checks[-1]))

    def test_decision_state_is_owned_by_plugin_for_grouped_rows(self):
        flow = actions(notice.build_decision_created_clientdata(REFS))
        for name in ("If_application_stage_needs_update", "Clear_submitted_at_if_returned_to_draft"):
            self.assertIn("_ds_approvalgroupid_value", str(flow[name]["expression"]["and"][0]))

    def test_group_mode_blocks_channel_broadcasts(self):
        with patch.object(notice, "ENABLE_TEAMS", True):
            for builder in (notice.build_application_submitted_clientdata,
                            notice.build_decision_created_clientdata,
                            notice.build_stalled_reminder_clientdata):
                self.assertNotIn("Post_to_Teams_channel", builder(REFS))

    def test_receipt_key_waits_for_active_index(self):
        from comment_delivery_key import ensure_comment_delivery_key
        create = Mock()
        read = Mock(return_value={"value": []})
        self.assertFalse(ensure_comment_delivery_key(read, create))
        payload = create.call_args.args[1]
        self.assertEqual(payload["KeyAttributes"], ["ds_name"])
        read.return_value = {"value": [dict(payload, EntityKeyIndexStatus="Active")]}
        self.assertTrue(ensure_comment_delivery_key(read, create))
        create.assert_called_once()
        read.return_value["value"][0]["EntityKeyIndexStatus"] = "Failed"
        with self.assertRaises(RuntimeError):
            ensure_comment_delivery_key(read, create)
