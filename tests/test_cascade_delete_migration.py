import unittest
from unittest.mock import Mock, patch

from scripts.migrate_cascade_delete import RELATIONSHIPS, main, needs_update, updated_body


class CascadeDeleteMigrationTests(unittest.TestCase):
    def test_targets_every_child_of_an_application_and_mentions(self):
        self.assertEqual(len(RELATIONSHIPS), 8)
        self.assertIn("ds_mention_ds_message", RELATIONSHIPS)
        for child in ("message", "participant", "applicationresource", "decision", "decisioncard",
                      "delegationrequest", "delegationhistory"):
            self.assertIn(f"ds_{child}_ds_application", RELATIONSHIPS)
        # Replies are self-referential and stay RemoveLink; the plugin handles their unlink.
        self.assertNotIn("ds_message_ds_message_parent", RELATIONSHIPS)

    def test_only_delete_changes(self):
        rel = {
            "@odata.context": "x",
            "SchemaName": "ds_message_ds_application",
            "CascadeConfiguration": {"Delete": "RemoveLink", "Share": "Cascade", "Unshare": "Cascade", "Assign": "NoCascade"},
        }
        self.assertTrue(needs_update(rel))
        body = updated_body(rel)
        self.assertEqual(body["CascadeConfiguration"],
                         {"Delete": "Cascade", "Share": "Cascade", "Unshare": "Cascade", "Assign": "NoCascade"})
        self.assertNotIn("@odata.context", body)
        self.assertEqual(body["@odata.type"], "#Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata")
        self.assertEqual(rel["CascadeConfiguration"]["Delete"], "RemoveLink")
        self.assertFalse(needs_update(body))


class MigrationRunTests(unittest.TestCase):
    def setUp(self):
        self.api = Mock(DATAVERSE_URL="https://example.invalid")
        self.rows = {f"RelationshipDefinitions(SchemaName='{name}')":
                     {"SchemaName": name, "CascadeConfiguration": {"Delete": "RemoveLink"}}
                     for name in RELATIONSHIPS}
        self.api.api_get.side_effect = self.rows.__getitem__
        self.put = self.api.get_session.return_value.put
        self.put.side_effect = self.write
        self.enter_patch(patch.dict("sys.modules", auth_helper=self.api))
        self.enter_patch(patch("builtins.print"))

    def enter_patch(self, p):
        p.start()
        self.addCleanup(p.stop)

    def write(self, url, json, **kwargs):
        self.rows[url.rsplit("/", 1)[1]] = json
        return Mock(ok=True)

    def test_preview_never_writes(self):
        self.assertEqual(main([]), 0)
        self.put.assert_not_called()

    def test_unexpected_last_relationship_blocks_all_writes(self):
        last = list(self.rows.values())[-1]
        for value in ("Restrict", None):
            last["CascadeConfiguration"]["Delete"] = value
            self.assertEqual(main(["--apply"]), 1)
        self.put.assert_not_called()

    def test_failure_stops_then_retry_skips_completed_change(self):
        def fail_second(*args, **kwargs):
            if self.put.call_count == 2:
                return Mock(ok=False, status_code=400, text="error")
            return self.write(*args, **kwargs)
        self.put.side_effect = fail_second
        self.assertEqual(main(["--apply"]), 1)
        self.assertEqual(self.put.call_count, 2)
        self.put.side_effect = self.write
        self.assertEqual(main(["--apply"]), 0)
        self.assertEqual(self.put.call_count, 9)
        self.assertEqual(main(["--apply"]), 0)
        self.assertEqual(self.put.call_count, 9)

    def test_readback_mismatch_stops_immediately(self):
        self.put.side_effect = None
        self.put.return_value = Mock(ok=True)
        self.assertEqual(main(["--apply"]), 1)
        self.assertEqual(self.put.call_count, 1)

    def test_changed_definition_before_put_blocks_write(self):
        def read(path):
            row = self.rows[path]
            if self.api.api_get.call_count > 8:
                return dict(row, IsCustomizable=False)
            return row
        self.api.api_get.side_effect = read
        self.assertEqual(main(["--apply"]), 1)
        self.put.assert_not_called()


if __name__ == "__main__":
    unittest.main()
