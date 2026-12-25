"""The demo uses real, editable drafts that keep their part names from gate to gate."""
import tempfile
import unittest

from demo_almos import demo_models
from workspace import Workspace


class AlmosDemoTests(unittest.TestCase):
    def test_models(self):
        with tempfile.TemporaryDirectory() as folder:
            workspace = Workspace(folder)
            models = demo_models(workspace)
            self.assertEqual(workspace.load("boards")["revision"], 0)
            for draft in models.values():
                self.assertTrue(workspace.draft(draft["preview"][8:]).read_bytes().startswith(b"\x89PNG"))
            names = [set(draft["modelStats"]["names"]) for draft in models.values()]
            for before, after in zip(names, names[1:]):
                self.assertLessEqual(before, after)
            self.assertTrue(models["textured"]["modelStats"]["textured"])
            self.assertEqual(models["walk"]["modelStats"]["clips"], ["Casual Walk"])
