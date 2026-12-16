import json
import sys
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

AGENT_OUTPUT_SCHEMA = json.loads(
    (
        ROOT
        / "artifacts"
        / "agent-flows"
        / "DecisionFlow_Phase3_AgentNode_Harness"
        / "decision-output.schema.json"
    ).read_text(encoding="utf-8")
)

import deploy_ai_decision as ai_decision  # noqa: E402
import migrate_cleanup_old_ai_summary as old_ai_summary_cleanup  # noqa: E402
import setup_dataverse as setup_dataverse  # noqa: E402


class AiDecisionDataverseMetadataTests(unittest.TestCase):
    def test_category_table_defines_regulation_text_column(self):
        category_table = next(
            table
            for table in setup_dataverse.TABLES
            if table["logical"] == "ds_category"
        )
        columns = {column["logical"]: column for column in category_table["columns"]}

        self.assertEqual(columns["ds_regulationtext"]["type"], "Memo")
        self.assertEqual(columns["ds_regulationtext"]["display"], "レギュレーション")
        self.assertGreaterEqual(columns["ds_regulationtext"]["maxLength"], 50000)

    def test_decision_table_snapshots_ai_suggestion(self):
        decision_table = next(
            table
            for table in setup_dataverse.TABLES
            if table["logical"] == "ds_decision"
        )
        columns = {column["logical"]: column for column in decision_table["columns"]}

        # ds_application.ds_aidecisionoptiontext は AI 再生成で上書きされるため、
        # 判断時点の推奨を ds_decision 側へ控えないと採否率を後から測れない。
        self.assertEqual(columns["ds_aisuggestionatdecision"]["type"], "String")
        self.assertEqual(columns["ds_aisuggestionatdecision"]["display"], "判断時のAI推奨")

    def test_prompt_forbids_inventing_past_decision_reasons(self):
        constraints = "".join(
            segment["text"]
            for segment in ai_decision.PROMPT_SEGMENTS
            if segment["type"] == "literal"
        )

        self.assertIn("原文のまま引用", constraints)
        self.assertIn("推測した理由を書いてはならない", constraints)

    def test_application_table_defines_ai_decision_columns(self):
        application_table = next(
            table
            for table in setup_dataverse.TABLES
            if table["logical"] == "ds_application"
        )
        columns = {column["logical"]: column for column in application_table["columns"]}

        self.assertEqual(columns["ds_aiapplicationsummary"]["type"], "Memo")
        self.assertEqual(columns["ds_aiconversationsummary"]["type"], "Memo")
        self.assertEqual(columns["ds_aidecisionoptiontext"]["type"], "String")
        self.assertEqual(columns["ds_aidecisioncomment"]["type"], "Memo")
        self.assertEqual(columns["ds_aidecisionbasis"]["type"], "Memo")
        self.assertEqual(columns["ds_aidecisionupdatedat"]["type"], "DateTime")

    def test_application_table_does_not_define_legacy_ai_summary_columns(self):
        application_table = next(
            table
            for table in setup_dataverse.TABLES
            if table["logical"] == "ds_application"
        )
        columns = {column["logical"] for column in application_table["columns"]}

        self.assertNotIn("ds_aisummary", columns)
        self.assertNotIn("ds_summaryupdatedat", columns)

    def test_message_kind_options_do_not_include_legacy_ai_summary(self):
        values = {value for value, _label in setup_dataverse.MESSAGE_KIND_OPTIONS}
        labels = {label for _value, label in setup_dataverse.MESSAGE_KIND_OPTIONS}

        self.assertNotIn(100000004, values)
        self.assertNotIn("AISummary", labels)

    def test_old_ai_summary_cleanup_targets_legacy_metadata(self):
        self.assertEqual(
            old_ai_summary_cleanup.OBSOLETE_APPLICATION_COLUMNS,
            ["ds_aisummary", "ds_summaryupdatedat"],
        )
        self.assertEqual(old_ai_summary_cleanup.OBSOLETE_MESSAGE_KIND_VALUE, 100000004)


class AiDecisionPromptDefinitionTests(unittest.TestCase):
    def test_prompt_outputs_application_and_conversation_summary(self):
        output = ai_decision.AI_OUTPUT_DEFINITION
        properties = output["jsonSchema"]["properties"]

        self.assertIn("applicationSummary", properties)
        self.assertIn("conversationSummary", properties)
        self.assertIn("recommendedOption", properties)
        self.assertIn("comment", properties)
        self.assertIn("risks", properties)
        self.assertIn("similarCases", properties)

        risks = properties["risks"]
        self.assertEqual(risks["type"], "array")
        self.assertEqual(risks["items"]["type"], "object")
        self.assertIn("category", risks["items"]["properties"])
        self.assertIn("detail", risks["items"]["properties"])

        example_risk = output["jsonExamples"][0]["risks"][0]
        self.assertIsInstance(example_risk, dict)
        self.assertIn("detail", example_risk)

    def test_agent_output_schema_matches_ai_builder_contract_and_is_strict(self):
        ai_properties = ai_decision.AI_OUTPUT_DEFINITION["jsonSchema"]["properties"]
        agent_properties = AGENT_OUTPUT_SCHEMA["properties"]

        self.assertEqual(set(agent_properties), set(ai_properties))
        self.assertEqual(set(AGENT_OUTPUT_SCHEMA["required"]), set(ai_properties))
        self.assertFalse(AGENT_OUTPUT_SCHEMA["additionalProperties"])

        for collection, required_fields in (
            ("risks", {"category", "detail"}),
            ("similarCases", {"title", "decision", "reason"}),
        ):
            agent_items = agent_properties[collection]["items"]
            ai_items = ai_properties[collection]["items"]
            self.assertEqual(
                set(agent_items["properties"]),
                set(ai_items["properties"]),
            )
            self.assertEqual(set(agent_items["required"]), required_fields)
            self.assertFalse(agent_items["additionalProperties"])

    def test_flow_uses_powerapp_v2_trigger_and_ai_builder_action(self):
        clientdata = json.loads(
            ai_decision.build_ai_decision_flow_clientdata(
                {"shared_commondataserviceforapps": "ds_shared_commondataserviceforapps"},
                "model-id",
                "ds",
            )
        )
        definition = clientdata["properties"]["definition"]

        self.assertEqual(definition["triggers"]["manual"]["kind"], "PowerAppV2")
        trigger_schema = definition["triggers"]["manual"]["inputs"]["schema"]
        self.assertEqual(trigger_schema["properties"]["text"]["title"], "promptInputs")

        run_ai = definition["actions"]["Run_AI_Prompt"]
        self.assertEqual(run_ai["inputs"]["host"]["operationId"], "aibuilderpredict_customprompt")
        self.assertEqual(run_ai["inputs"]["parameters"]["recordId"], "model-id")
        self.assertIn("item/requestv2/application", run_ai["inputs"]["parameters"])
        self.assertIn("item/requestv2/categoryRegulation", run_ai["inputs"]["parameters"])

        # 2026-12-16: the flow returns the result; the app stores it as the caller.
        result = definition["actions"]["Build_result"]["inputs"]
        self.assertIn("json('[]')", result["risks"])
        self.assertNotIn("createArray()", json.dumps(result))
        self.assertIn("structuredOutput/recommendation/risks", result["risks"])
        self.assertIn("structuredOutput/recommendation/similarCases", result["similarCases"])
        self.assertIn("structuredOutput/recommendation/applicationSummary", result["applicationSummary"])
        self.assertIn("structuredOutput/recommendation/recommendedDecision", result["recommendedOption"])
        self.assertIn("structuredOutput/recommendation/suggestedDecision", result["recommendedOption"])
        self.assertIn("structuredOutput/recommendation/recommendationReason", result["comment"])
        self.assertNotIn("Update_application_ai_decision", definition["actions"])

    def test_flow_does_not_create_regulation_history_or_snapshot_fields(self):
        application_table = next(
            table
            for table in setup_dataverse.TABLES
            if table["logical"] == "ds_application"
        )
        columns = {column["logical"] for column in application_table["columns"]}

        self.assertNotIn("ds_regulationhistory", columns)
        self.assertNotIn("ds_regulationsnapshot", columns)
        self.assertNotIn("ds_regulationtextsnapshot", columns)

    def test_default_categories_include_regulation_text_seed(self):
        categories = setup_dataverse.DEFAULT_CATEGORIES

        self.assertEqual(len(categories), 5)
        self.assertEqual(categories[0][0], "顧客案件")
        self.assertIn("顧客影響", categories[0][3])
        for category in categories:
            self.assertTrue(category[3].strip())
            self.assertIn("確認", category[3])


if __name__ == "__main__":
    unittest.main()
