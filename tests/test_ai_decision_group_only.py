"""AI decisions for the approval group only (2026-12-16, docs/AI_DECISION_GROUP_ONLY.md).

Generated definitions only. No cloud writes or credentials.
"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT))

import deploy_agent_message_flow as chat  # noqa: E402
import deploy_ai_decision as ai  # noqa: E402
import migrate_cascade_delete  # noqa: E402
import migrate_cascade_share  # noqa: E402
from approval_schema import AI_DECISION_CASCADE, extend_schema, group_privileges  # noqa: E402

VERBS = ("Create", "Read", "Write", "Delete", "Append", "AppendTo", "Assign", "Share")


def walk(actions):
    """Every action, including ones nested in If branches."""
    for name, action in actions.items():
        yield name, action
        for branch in (action.get("actions"), (action.get("else") or {}).get("actions")):
            if isinstance(branch, dict):
                yield from walk(branch)


class AiFlowTest(unittest.TestCase):
    def setUp(self):
        raw = ai.build_ai_decision_flow_clientdata({ai.DATAVERSE_CONNECTOR: "ds_dv"}, "model")
        self.data = json.loads(raw)
        self.actions = self.data["properties"]["definition"]["actions"]

    def test_only_connector_call_is_the_prompt(self):
        calls = [(name, a["inputs"]["host"]["operationId"]) for name, a in walk(self.actions)
                 if a.get("type") in ("OpenApiConnection", "ApiConnection")]
        self.assertEqual(calls, [("Run_AI_Prompt", "aibuilderpredict_customprompt")])

    def test_no_reads_of_other_rows_or_writes(self):
        text = json.dumps(self.actions)
        for word in ("ListRecords", "GetItem", "UpdateRecord", "CreateRecord", "DeleteRecord",
                     "ds_applications", "ds_decisions", "EqualUserId"):
            self.assertNotIn(word, text)

    def test_prompt_inputs_come_from_the_app(self):
        params = self.actions["Run_AI_Prompt"]["inputs"]["parameters"]
        for key in ai.PROMPT_INPUT_KEYS:
            self.assertIn(f"outputs('Parse_inputs')?['{key}']", params[f"item/requestv2/{key}"])
        self.assertEqual(self.actions["Parse_inputs"]["inputs"], "@json(triggerBody()?['text'])")

    def test_result_returned_not_stored(self):
        body = self.actions["Respond_success"]["inputs"]["body"]
        self.assertEqual(body["ok"], "true")
        self.assertIn("Build_result", body["message"])
        self.assertEqual(sorted(self.actions["Build_result"]["inputs"]), sorted(ai.RESULT_KEYS))
        failure = self.actions["Respond_failure"]
        self.assertEqual(failure["inputs"]["body"]["ok"], "false")
        # Audit 2026-12-16: several predecessors in runAfter must ALL match, and a failure
        # upstream leaves the later steps Skipped. Wait on the last step only, Skipped included.
        self.assertEqual(failure["runAfter"], {"Build_result": ["Failed", "Skipped", "TimedOut"]})

    def test_single_embedded_reference(self):
        refs = self.data["properties"]["connectionReferences"]
        self.assertEqual(list(refs), [ai.DATAVERSE_CONNECTOR_AI])
        self.assertEqual(refs[ai.DATAVERSE_CONNECTOR_AI]["runtimeSource"], "embedded")


class AgentPostTest(unittest.TestCase):
    def setUp(self):
        data = json.loads(chat.build_post_application_message_clientdata())
        self.actions = data["properties"]["definition"]["actions"]

    def test_grouped_applications_are_left_to_the_approval_plugin(self):
        # 2026-12-16 (docs/plans/2026-12-16_AI機能の整理.md): grouped applications are no longer
        # refused; the caller's own connection lets the plugin judge the real caller.
        self.assertNotIn("Validate_legacy_application", self.actions)
        self.assertIn("_ds_approvalgroupid_value", self.actions["List_application"]["inputs"]["parameters"]["$select"])
        gate = json.dumps(self.actions["Validate_actor_is_participant"]["expression"])
        self.assertIn("@empty(first(outputs('List_application')?['body/value'])?['_ds_approvalgroupid_value'])", gate)
        self.assertEqual(self.actions["Create_message"]["runAfter"], {"Validate_actor_is_participant": ["Succeeded"]})
        self.assertEqual(self.actions["List_actor_participation"]["runAfter"], {"Validate_application_found": ["Succeeded"]})

    def test_a_refusal_by_the_plugin_is_reported_not_raised(self):
        refused = self.actions["Return_forbidden_by_server"]
        self.assertEqual(refused["runAfter"], {"Create_message": ["Failed", "TimedOut"]})
        body = refused["inputs"]["body"]
        self.assertIn("outputs('Create_message')?['statusCode']", body["status"])
        self.assertIn("'403'", body["status"])
        self.assertIn("'unknown'", body["status"])
        self.assertIn("再送", body["message"])
        self.assertEqual(self.actions["Create_message"]["inputs"]["retryPolicy"], {"type": "none"})
        self.assertEqual(self.actions["Stop_after_Return_forbidden_by_server"]["runAfter"],
                         {"Return_forbidden_by_server": ["Succeeded"]})

    def test_a_read_refusal_is_reported_not_raised(self):
        refused = self.actions["Return_forbidden_by_read"]
        self.assertEqual(refused["runAfter"], {"List_application": ["Failed", "TimedOut"]})
        body = refused["inputs"]["body"]
        self.assertIn("outputs('List_application')?['statusCode']", body["status"])
        self.assertIn("'403'", body["status"])
        self.assertIn("'read_failed'", body["status"])
        self.assertIn("時間をおいて", body["message"])
        self.assertEqual(body["messageId"], "")
        self.assertEqual(self.actions["Stop_after_Return_forbidden_by_read"]["runAfter"],
                         {"Return_forbidden_by_read": ["Succeeded"]})
        self.assertEqual(self.actions["List_application"]["inputs"]["retryPolicy"], {"type": "none"})

    def test_legacy_posts_keep_the_caller_binding(self):
        # Audit 2026-12-16: the caller binding (invoker, EqualUserId, fixed application id) stays.
        data = json.loads(chat.build_post_application_message_clientdata())
        refs = data["properties"]["connectionReferences"]
        self.assertEqual(set(refs), {"shared_commondataserviceforapps"})
        ref = refs["shared_commondataserviceforapps"]
        self.assertEqual(ref["runtimeSource"], "embedded")
        self.assertEqual(ref["impersonation"], {"source": "invoker"})
        self.assertIn("EqualUserId", self.actions["List_current_user"]["inputs"]["parameters"]["$filter"])
        user_gate = json.dumps(self.actions["Validate_user_found"]["expression"])
        self.assertIn("actorUpn", user_gate)
        self.assertIn("azureactivedirectoryobjectid", user_gate)
        app_gate = json.dumps(self.actions["Validate_application_found"]["expression"])
        self.assertIn("ds_applicationid", app_gate)
        create = json.dumps(self.actions["Create_message"]["inputs"])
        self.assertNotIn("triggerBody()?['applicationId']", create)
        self.assertEqual(self.actions["Create_message"]["inputs"]["retryPolicy"], {"type": "none"})
        participation = self.actions["List_actor_participation"]["inputs"]["parameters"]["$filter"]
        self.assertIn("statecode eq 0", participation)
        self.assertNotIn("triggerBody()?['applicationId']", participation)


class SchemaTest(unittest.TestCase):
    def setUp(self):
        self.tables = [{"logical": "ds_application", "columns": []}]
        self.lookups = []
        extend_schema(self.tables, self.lookups, "ds")

    def test_table_columns(self):
        table = next(t for t in self.tables if t["logical"] == "ds_aidecision")
        self.assertEqual({c["logical"] for c in table["columns"]}, {
            "ds_applicationsummary", "ds_conversationsummary", "ds_decisionoptiontext",
            "ds_comment", "ds_basis", "ds_inputfingerprint"})

    def test_only_delete_cascades(self):
        link = next(l for l in self.lookups if l["referencing"] == "ds_aidecision")
        self.assertEqual(link["referenced"], "ds_application")
        self.assertEqual(link["cascade"], AI_DECISION_CASCADE)
        self.assertEqual({k for k, v in AI_DECISION_CASCADE.items() if v != "NoCascade"}, {"Delete"})

    def test_migrations_leave_the_relationship_alone(self):
        schema = "ds_aidecision_ds_application"
        share = [entry[0] if isinstance(entry, (list, tuple)) else entry for entry in migrate_cascade_share.RELATIONSHIPS]
        self.assertFalse(any("aidecision" in str(s) for s in share))
        self.assertFalse(any("aidecision" in str(s) for s in migrate_cascade_delete.RELATIONSHIPS))
        self.assertNotIn(schema, share)

    def test_roles(self):
        full = {verb: "Global" for verb in VERBS}
        self.assertEqual(group_privileges("ds_Admin", "ds_aidecision", full, "ds"), full)
        self.assertEqual(group_privileges("ds_Applicant", "ds_aidecision", full, "ds"), dict.fromkeys(VERBS))
        decider = group_privileges("ds_Decider", "ds_aidecision", full, "ds")
        self.assertEqual({k for k, v in decider.items() if v}, {"Create", "Read", "Append"})
        self.assertTrue(all(v in (None, "Basic") for v in decider.values()))


if __name__ == "__main__":
    unittest.main()
