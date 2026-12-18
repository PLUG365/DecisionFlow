import unittest

from scripts.deploy_copilot_v2_agent import (
    build_bot_configuration,
    find_disallowed_write_tools,
    load_agent_assets,
)


class TestCopilotV2Agent(unittest.TestCase):
    def test_loads_agent_assets(self):
        instructions, greeting, starters = load_agent_assets()
        self.assertIn("読み取り専用", instructions)
        self.assertIn("ds_application", instructions)
        self.assertIn("ds_DecisionFlowAppBaseUrl", instructions)
        self.assertIn("?deepLink=%2Fapplications%2F", instructions)
        self.assertTrue(greeting)
        self.assertGreaterEqual(len(starters), 3)

    def test_builds_cliagent_configuration_preserving_existing_keys(self):
        existing = {
            "$kind": "BotConfiguration",
            "channels": [{"$kind": "ChannelDefinition", "id": "MsTeams", "channelId": "MsTeams"}],
            "agentSettings": {
                "model": {"series": "deprecated"},
                "customFlag": True,
            },
        }
        cfg = build_bot_configuration("指示文", "こんにちは", [], existing)
        self.assertEqual(cfg["recognizer"]["$kind"], "CLICopilotRecognizer")
        self.assertNotIn("model", cfg["agentSettings"])
        self.assertTrue(cfg["agentSettings"]["customFlag"])
        self.assertFalse(cfg["agentSettings"]["enableMemory"])
        self.assertEqual(
            cfg["agentSettings"]["instructions"]["segments"][0]["value"],
            "指示文",
        )

    def test_flags_write_tools_and_allows_readonly_components(self):
        safe = [
            {"botcomponentid": "1", "name": "dataverse_read", "data": "kind: McpTool\noperation: list_records"},
        ]
        self.assertEqual(find_disallowed_write_tools(safe), [])

        unsafe = [
            {"botcomponentid": "2", "name": "confirm_decision", "data": "kind: ConnectorTool"},
            {"botcomponentid": "3", "name": "dv_mcp", "data": "allowedTools: [list_records, update_record]"},
        ]
        flagged = find_disallowed_write_tools(unsafe)
        self.assertEqual(len(flagged), 2)


if __name__ == "__main__":
    unittest.main()
