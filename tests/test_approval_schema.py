import unittest
from approval_schema import extend_schema, group_privileges


class ApprovalSchemaTest(unittest.TestCase):
    def test_fields(self):
        tables = [{"logical": "ds_application", "columns": []}]
        lookups = []
        extend_schema(tables, lookups, "ds")
        self.assertIn("ds_regulationsnapshot", [c["logical"] for c in tables[0]["columns"]])
        self.assertEqual(len({(r["referencing"],r["lookup_attr"]) for r in lookups}), 6)
        self.assertEqual(len(tables), 4)

    def test_scope(self):
        original = {"Read":"Global","Share":"Basic","Assign":"Basic","AppendTo":"Global"}
        for role in ("ds_Applicant", "ds_Decider"):
            for table in ("application","message","decision","participant","delegationhistory"):
                actual = group_privileges(role, "ds_"+table, original, "ds")
                self.assertEqual(actual["Read"],"Basic")
                self.assertIsNone(actual["Share"])
                self.assertIsNone(actual["Assign"])
            self.assertIsNone(group_privileges(role,"ds_commentdelivery",original,"ds")["Read"])
            self.assertEqual(group_privileges(role,"ds_approvalgroup",original,"ds")["Read"],"Global")
        self.assertEqual(original["Read"], "Global")
