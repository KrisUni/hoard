"""The demo uses real, editable drafts and matching geometry in Materials."""
import tempfile
import unittest

from demo_knight import demo_models
from parts import read_parts
from workspace import Workspace


class KnightDemoTests(unittest.TestCase):
    def test_editable_models(self):
        with tempfile.TemporaryDirectory() as folder:
            workspace = Workspace(folder)
            models = demo_models(workspace)
            self.assertEqual(workspace.load("boards")["revision"], 0)
            for draft in models.values():
                data = workspace.draft(draft["url"][8:]).read_bytes()
                parts = read_parts(data)["parts"]
                names = [item["name"] for item in parts]
                self.assertEqual(names, draft["modelStats"]["names"])
                self.assertIn("Sword", names)
                self.assertIn("Cloak", names)
                self.assertTrue(workspace.draft(draft["preview"][8:]).read_bytes().startswith(b"\x89PNG"))
            stats = {key: draft["modelStats"] for key, draft in models.items()}
            self.assertNotEqual(stats["crown"]["geometry"], stats["frost"]["geometry"])
            for mesh, material in (("crown", "ember"), ("frost", "ice")):
                self.assertEqual(stats[mesh]["geometry"], stats[material]["geometry"])
                self.assertTrue(set(stats["block"]["names"]) <= set(stats[mesh]["names"]))
