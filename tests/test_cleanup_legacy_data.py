"""The one-off cleanup (2026-12-18). Mocked API only; no cloud writes."""
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from scripts import cleanup_legacy_data as cleanup

STEP_ACTIVE = {"sdkmessageprocessingstepid": "s1", "name": "app", "statecode": 0,
               "sdkmessagefilterid": {"primaryobjecttypecode": "ds_application"}}
STEP_CARD = {"sdkmessageprocessingstepid": "s2", "name": "card", "statecode": 0,
             "sdkmessagefilterid": {"primaryobjecttypecode": "ds_decisioncard"}}
STEP_OFF = {"sdkmessageprocessingstepid": "s3", "name": "off", "statecode": 1,
            "sdkmessagefilterid": {"primaryobjecttypecode": "ds_message"}}


def fake_api(fail_delete=False, patch_error=None):
    data = {
        "plugintypes": [{"plugintypeid": "t1"}],
        "sdkmessageprocessingsteps": [STEP_ACTIVE, STEP_CARD, STEP_OFF],
        "ds_applications": [{"ds_applicationid": "a1", "ds_name": "申請1", "ds_stage": 100000004},
                            {"ds_applicationid": "a2", "ds_name": "申請2", "ds_stage": 100000000}],
        "ds_categories": [{"ds_categoryid": "c0", "ds_name": "一般申請", "_ds_approvalgroupid_value": None},
                          {"ds_categoryid": "c1", "ds_name": "顧客案件", "_ds_approvalgroupid_value": "g1"}],
        "ds_approvalgroups": [{"ds_approvalgroupid": "g1", "ds_name": "総務"},
                              {"ds_approvalgroupid": "g2", "ds_name": "経理"}],
        "ds_messages": [{"ds_messageid": "m0"}],
    }
    for table in ("participants", "applicationresources", "decisions", "delegationrequests",
                  "delegationhistories", "aidecisions", "mentions"):
        data[f"ds_{table}"] = []
    api = SimpleNamespace(
        api_get=Mock(side_effect=lambda path: {"value": data[path.split("?")[0]]}),
        api_patch=Mock(side_effect=patch_error), api_post=Mock(),
        api_delete=Mock(side_effect=RuntimeError("denied") if fail_delete else None),
    )
    return api


class CleanupTest(unittest.TestCase):
    def test_dry_run_writes_nothing(self):
        api = fake_api()
        self.assertEqual(cleanup.main([], api=api), 0)
        api.api_patch.assert_not_called()
        api.api_post.assert_not_called()
        api.api_delete.assert_not_called()

    def test_unexpected_count_stops_before_any_write(self):
        api = fake_api()
        self.assertEqual(cleanup.main(["--execute", "--expect-applications", "3"], api=api), 1)
        api.api_patch.assert_not_called()
        api.api_delete.assert_not_called()

    def test_execute_pauses_deletes_restores_and_seeds_missing_categories(self):
        api = fake_api()
        self.assertEqual(cleanup.main(["--execute", "--expect-applications", "2"], api=api), 0)
        patches = [(c.args[0], c.args[1]["statecode"]) for c in api.api_patch.call_args_list]
        # Only the steps that were active are paused and then restored; a disabled one stays off.
        self.assertEqual(patches, [
            ("sdkmessageprocessingsteps(s1)", 1), ("sdkmessageprocessingsteps(s2)", 1),
            ("sdkmessageprocessingsteps(s1)", 0), ("sdkmessageprocessingsteps(s2)", 0),
        ])
        deleted = [c.args[0] for c in api.api_delete.call_args_list]
        self.assertEqual(deleted, ["ds_applications(a1)", "ds_applications(a2)", "ds_messages(m0)", "ds_categories(c0)"])
        created = [(c.args[1]["ds_name"], c.args[1]["ds_approvalgroupid@odata.bind"]) for c in api.api_post.call_args_list]
        self.assertEqual(len([g for _, g in created if g.endswith("(g1)")]), 4)
        self.assertEqual(len([g for _, g in created if g.endswith("(g2)")]), 5)
        self.assertNotIn(("顧客案件", "/ds_approvalgroups(g1)"), created)

    def test_steps_are_restored_even_when_a_delete_fails(self):
        api = fake_api(fail_delete=True)
        with self.assertRaises(RuntimeError):
            cleanup.main(["--execute", "--expect-applications", "2"], api=api)
        states = [c.args[1]["statecode"] for c in api.api_patch.call_args_list]
        self.assertEqual(states, [1, 1, 0, 0])
        api.api_post.assert_not_called()

    def test_a_failed_pause_restores_the_steps_already_paused(self):
        calls = []
        def patch(path, body):
            calls.append((path, body["statecode"]))
            if path.endswith("(s2)") and body["statecode"] == 1:
                raise RuntimeError("throttled")
        api = fake_api(patch_error=patch)
        with self.assertRaises(RuntimeError):
            cleanup.main(["--execute", "--expect-applications", "2"], api=api)
        self.assertEqual(calls, [("sdkmessageprocessingsteps(s1)", 1), ("sdkmessageprocessingsteps(s2)", 1),
                                 ("sdkmessageprocessingsteps(s1)", 0)])
        api.api_delete.assert_not_called()

    def test_a_failed_restore_still_tries_every_step_and_reports(self):
        calls = []
        def patch(path, body):
            calls.append((path, body["statecode"]))
            if path.endswith("(s1)") and body["statecode"] == 0:
                raise RuntimeError("throttled")
        api = fake_api(patch_error=patch)
        with self.assertRaises(RuntimeError) as caught:
            cleanup.main(["--execute", "--expect-applications", "2"], api=api)
        self.assertIn(("sdkmessageprocessingsteps(s2)", 0), calls)
        self.assertIn("戻せなかった", str(caught.exception))

    def test_decision_card_table_is_dropped_only_on_request(self):
        api = fake_api()
        cleanup.main(["--execute", "--expect-applications", "2"], api=api)
        self.assertNotIn("EntityDefinitions(LogicalName='ds_decisioncard')",
                         [c.args[0] for c in api.api_delete.call_args_list])
        api = fake_api()
        cleanup.main(["--execute", "--expect-applications", "2", "--drop-decision-card"], api=api)
        deleted = [c.args[0] for c in api.api_delete.call_args_list]
        self.assertIn("sdkmessageprocessingsteps(s2)", deleted)
        self.assertEqual(deleted[-1], "EntityDefinitions(LogicalName='ds_decisioncard')")

    def test_standard_categories_match_the_app(self):
        rows = cleanup.standard_categories()
        self.assertEqual([r["ds_name"] for r in rows], ["顧客案件", "部内案件", "課内案件", "他部署案件", "事務処理"])
        self.assertEqual([r["ds_sortorder"] for r in rows], [1, 2, 3, 4, 5])


if __name__ == "__main__":
    unittest.main()
