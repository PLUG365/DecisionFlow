"""Step registration for the approval plugin. Mocked API only; no cloud writes."""
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from scripts import register_approval_steps as steps


class RegisterStepsTest(unittest.TestCase):
    def test_every_table_gets_six_synchronous_steps_and_decision_cards_none(self):
        wanted = steps.wanted()
        self.assertEqual(len(wanted), 6 * len(steps.TABLES))
        self.assertIn("ds_category", steps.TABLES)
        self.assertNotIn("ds_decisioncard", steps.TABLES)
        body = steps.step_body("t", "m", "f", "Update", "ds_category", 20)
        self.assertEqual(body["name"], "DecisionFlow.Approval: Update of ds_category (Pre)")
        self.assertEqual((body["mode"], body["rank"], body["stage"]), (0, 1, 20))
        self.assertNotIn("filteringattributes", body)
        self.assertNotIn("impersonatinguserid@odata.bind", body)

    def test_only_missing_steps_are_created(self):
        existing = {steps.step_name(*item) for item in steps.wanted() if item[1] != "ds_category"}
        missing = steps.plan(existing)
        self.assertEqual({item[1] for item in missing}, {"ds_category"})
        self.assertEqual(len(missing), 6)

    def test_a_stopped_step_blocks_the_run(self):
        stopped = {"name": steps.step_name("Update", "ds_application", 20), "statecode": 1}
        api = SimpleNamespace(api_get=Mock(side_effect=[{"value": [{"plugintypeid": "t"}]}, {"value": [stopped]}]),
                              api_post=Mock())
        self.assertEqual(steps.main(["--execute"], api=api), 1)
        api.api_post.assert_not_called()

    def test_dry_run_writes_nothing(self):
        api = SimpleNamespace(api_get=Mock(side_effect=[{"value": [{"plugintypeid": "t"}]}, {"value": []}]),
                              api_post=Mock())
        self.assertEqual(steps.main([], api=api), 0)
        api.api_post.assert_not_called()


if __name__ == "__main__":
    unittest.main()
