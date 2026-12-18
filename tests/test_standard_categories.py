"""The plugin seeds every new approval group with the app's five standard categories.

2026-12-18 decision. The plugin (C#) and the app (TypeScript) hold the same texts; this keeps
them from drifting apart. Reads source files only.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def app_categories():
    source = (ROOT / "src/lib/initial-data.ts").read_text(encoding="utf-8")
    block = source[source.index("export const DEFAULT_CATEGORIES"):source.index("export const DEFAULT_DECISION_OPTIONS")]
    rows = []
    for item in re.findall(r"\{(.*?)\n  \}", block, re.S):
        def field(name):
            match = re.search(name + r':\s*\n?\s*"([^"]*)"', item)
            return match.group(1) if match else None
        rows.append([field("ds_name"), field("ds_description"), field("ds_template"), field("ds_regulationtext")])
    return rows


def plugin_categories():
    source = (ROOT / "server/approval/Approval.cs").read_text(encoding="utf-8")
    block = source[source.index("StandardCategories = {"):]
    block = block[:block.index("};")]
    return [re.findall(r'"([^"]*)"', row) for row in re.findall(r"new\[\] \{(.*?)\}", block, re.S)]


class StandardCategoriesTest(unittest.TestCase):
    def test_plugin_seeds_the_same_five_categories_as_the_app(self):
        app = app_categories()
        self.assertEqual(len(app), 5)
        for row in app:
            self.assertTrue(all(row), row)
            self.assertIn("確認", row[3])
        self.assertEqual(plugin_categories(), app)


if __name__ == "__main__":
    unittest.main()
