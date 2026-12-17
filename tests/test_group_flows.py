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

import deploy_notification_flows as notice

REFS = {notice.DATAVERSE_CONNECTOR: "ds_dataverse", notice.OUTLOOK_CONNECTOR: "ds_outlook"}


def actions(raw):
    return json.loads(raw)["properties"]["definition"]["actions"]


@patch.dict(os.environ, {"DECISIONFLOW_APPROVAL_GROUPS": "1"})
class GroupFlowTests(unittest.TestCase):
    # The AI flow and the agent post flow moved to tests/test_ai_decision_group_only.py
    # Grouped posts are checked by the plugin under the caller's connection.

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
                branch = gate["actions"]["If_claimed"]
                self.assertEqual(branch["runAfter"], {"Claim_delivery": ["Succeeded", "Failed"]})
                self.assertEqual(branch["expression"], {
                    "equals": ["@actions('Claim_delivery')?['status']", "Succeeded"],
                })
                send = branch["actions"]["Send_comment"]
                self.assertEqual(set(branch["else"]["actions"]), {"Validate_duplicate"})
                duplicate = branch["else"]["actions"]["Validate_duplicate"]
                self.assertEqual(duplicate["type"], "ParseJson")
                self.assertEqual(duplicate["inputs"]["content"], {
                    "status": "@outputs('Claim_delivery')?['statusCode']",
                    "code": "@outputs('Claim_delivery')?['body']?['error']?['code']",
                })
                schema = duplicate["inputs"]["schema"]
                self.assertEqual(schema["required"], ["status", "code"])
                self.assertEqual(schema["properties"]["status"]["enum"], [412])
                self.assertEqual(schema["properties"]["code"]["enum"], ["0x80060892"])
                self.assertEqual(send["inputs"]["retryPolicy"]["type"], "none")
                self.assertNotIn("ds_body", str(send))
                self.assertIn("Get_DecisionFlow_App_Base_Url", flow)
                self.assertIn("Get_author", flow)
                self.assertIn("ds_name", str(send["inputs"]["parameters"]["emailMessage/Subject"]))
                body = send["inputs"]["parameters"]["emailMessage/Body"]
                self.assertIn("<html><body><h2>", body)
                self.assertIn("Get_author", body)
                self.assertIn("申請詳細ページ", body)
                if builder is notice.build_mention_created_clientdata:
                    self.assertIn("会話でメンションされました", send["inputs"]["parameters"]["emailMessage/Subject"])
                else:
                    self.assertIn("会話に新しい投稿があります", send["inputs"]["parameters"]["emailMessage/Subject"])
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
