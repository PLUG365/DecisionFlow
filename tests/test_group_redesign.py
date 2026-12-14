"""Checks for the 2026-12-14 redesign after the independent audit.

Generated workflow and role definitions only. No cloud writes or credentials.
"""
import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT))

import deploy_access_flows as access
import deploy_agent_message_flow as chat
import deploy_ai_decision as ai
import deploy_notification_flows as notice
from approval_schema import group_privileges

REFS = {notice.DATAVERSE_CONNECTOR: "ds_dataverse", notice.OUTLOOK_CONNECTOR: "ds_outlook"}
VERBS = ("Create", "Read", "Write", "Delete", "Append", "AppendTo", "Assign", "Share")


def actions(raw):
    return json.loads(raw)["properties"]["definition"]["actions"]


def find_actions(tree, name):
    """Yield every action with this name, including ones nested in If/Foreach."""
    for key, action in tree.items():
        if not isinstance(action, dict):
            continue
        if key == name:
            yield action
        for branch in (action.get("actions"), (action.get("else") or {}).get("actions")):
            if isinstance(branch, dict):
                yield from find_actions(branch, name)


class AdminScopeTest(unittest.TestCase):
    # 2026-12-15 decision: admins are trusted and keep reading everything. Writes on
    # grouped applications are still limited by the approval plugin.
    def test_admin_keeps_full_privileges(self):
        full = {verb: "Global" for verb in VERBS}
        for table in ("application", "message", "mention", "decision", "participant",
                      "applicationresource", "decisioncard", "delegationhistory", "commentdelivery",
                      "category", "decisionoption", "approvalgroup", "approvalmember"):
            self.assertEqual(group_privileges("ds_Admin", f"ds_{table}", full, "ds"), full, table)

    def test_other_roles_stay_scoped(self):
        full = {verb: "Global" for verb in VERBS}
        rights = group_privileges("ds_Decider", "ds_application", full, "ds")
        self.assertEqual(rights["Read"], "Basic")
        self.assertIsNone(rights["Share"])


@patch.dict(os.environ, {"DECISIONFLOW_APPROVAL_GROUPS": "1"})
class GroupModeFlowTest(unittest.TestCase):
    def test_participant_grant_runs_only_for_legacy_applications(self):
        flow = actions(access.build_grant_flow_clientdata())
        guard = flow["If_legacy_application"]
        self.assertIn("_ds_approvalgroupid_value", json.dumps(guard["expression"]))
        self.assertIn("Get_application", guard["runAfter"])
        self.assertIn("Grant_application_access", guard["actions"])
        self.assertNotIn("Grant_application_access", flow)

    def test_decision_grants_run_only_for_legacy_applications(self):
        flow = actions(notice.build_decision_created_clientdata(REFS))
        guard = flow["If_legacy_application_grants"]
        self.assertIn("_ds_approvalgroupid_value", json.dumps(guard["expression"]))
        for name in ("Grant_decision_access_to_applicant", "Grant_decision_access_to_participants"):
            self.assertIn(name, guard["actions"])
            self.assertNotIn(name, flow)
        run_after = json.dumps({name: action.get("runAfter") for name, action in flow.items()})
        self.assertNotIn("Grant_decision_access_to_participants", run_after)

    def test_ai_conflict_check_ignores_comments_and_resources(self):
        flow = actions(ai.build_ai_decision_flow_clientdata({ai.DATAVERSE_CONNECTOR: "ds_dv"}, "test"))
        check = json.dumps(flow["Validate_unchanged"]["expression"])
        self.assertNotIn("versionnumber", check)
        for field in ("ds_name", "ds_body", "ds_duedate", "ds_stage", "ds_regulationsnapshot",
                      "_ds_categoryid_value", "_ds_approvalgroupid_value"):
            self.assertIn(field, check)
        stale = flow["Validate_unchanged"]["else"]["actions"]
        response = next(a for a in stale.values() if a["type"] == "Response")
        self.assertEqual(response["inputs"]["body"]["ok"], "false")

    def test_inactive_groups_still_authorize_existing_applications(self):
        for raw in (chat.build_post_application_message_clientdata(),
                    notice.build_comment_created_clientdata(REFS)):
            found = list(find_actions(actions(raw), "List_approval_groups"))
            self.assertTrue(found)
            for action in found:
                self.assertNotIn("statecode", action["inputs"]["parameters"]["$filter"])


@patch.dict(os.environ, {"DECISIONFLOW_APPROVAL_GROUPS": "0"})
class FlagOffParityTest(unittest.TestCase):
    def test_legacy_flows_have_no_group_logic(self):
        grant = access.build_grant_flow_clientdata()
        decision = notice.build_decision_created_clientdata(REFS)
        self.assertNotIn("approvalgroup", grant)
        self.assertNotIn("approvalgroup", decision)
        self.assertIn("Grant_application_access", actions(grant))
        self.assertIn("Grant_decision_access_to_applicant", actions(decision))


if __name__ == "__main__":
    unittest.main()
