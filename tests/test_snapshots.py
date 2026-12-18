import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from config import Config
from server import State
from localdata import prepare
from snapshots import snapshot


class ApprovalTest(unittest.TestCase):
    def test_pinned_bytes_do_not_follow_source_or_turn_previews_into_meshes(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            project = root / "data"
            mesh = project / "meshes" / "bridge #1.glb"
            mesh.parent.mkdir(parents=True)
            mesh.write_bytes(b"first")
            kit = project / "kits" / "stone"
            (kit / "previews").mkdir(parents=True)
            (kit / "previews/stone.png").write_bytes(b"kit preview")
            (kit / "stone.blend").write_bytes(b"kit file")
            with ZipFile(project / "clips.zip", "w") as archive:
                archive.writestr("a/walk.fbx", b"walk")
            cfg = Config(None, {"libraries": [
                {"id":"mesh", "path":"meshes", "kind":"files"},
                {"id":"kits", "path":"kits", "kind":"blender-kits"}],
                "animations":[{"id":"clips", "path":"clips.zip"}]}, base=project)
            state = State(cfg, prepare(cfg, root / "ws"))
            self.addCleanup(state.jobs.close)
            ids = {x["name"]: x["uid"] for x in state.items}
            original = snapshot(state, ids["bridge #1"])
            self.assertIn("url", original)
            mesh.write_bytes(b"second")
            self.assertNotEqual(snapshot(state, ids["bridge #1"], True)["sha256"], original["sha256"])
            self.assertEqual(state.workspace.draft(original["url"][8:]).read_bytes(), b"first")
            self.assertTrue(snapshot(state, ids["stone"])["referenceOnly"])
            self.assertIn("url", snapshot(state, ids["walk"]))
