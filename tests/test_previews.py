"""Content-addressed 3D previews run in isolation and never touch the source."""
import copy
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch

from classic_boards import add_gates
from previews import Previews, blender_path
from registry import Registry
from workspace import Workspace

FAKE_BLENDER = r"""#!{python}
import json, sys
from pathlib import Path
spec = json.loads(Path("settings.json").read_text())
source = Path(spec["source"]).read_bytes()
Path("calls.log").write_text(" ".join(sys.argv[1:]))
if b"broken" in source:
    print("Traceback (most recent call last):")
    print("RuntimeError: The source has no visible geometry to preview.")
    print("Error: script failed, file: 'preview_script.py', exiting.")
    sys.exit(1)
if spec["ext"] != "glb":
    Path("preview.glb").write_bytes(b"glTF-from-" + source[:16])
for name in ("thumb", "front", "side", "top"):
    Path(name + ".png").write_bytes(b"\x89PNG-" + name.encode() + source[:8])
Path("report.json").write_text(json.dumps({{"recipe": spec["recipe"], "triangles": 12, "vertices": 8,
    "bounds": {{"dimensions": [6, 2, 3]}}, "blender": "fake", "objects": [{{"name": "Deck"}}]}}))
"""

OBJ = b"""o Deck
v -3 -1 0
v 3 -1 0
v 3 1 0
v -3 1 0
v -3 -1 0.3
v 3 -1 0.3
v 3 1 0.3
v -3 1 0.3
f 1 2 3 4
f 5 8 7 6
f 1 5 6 2
f 2 6 7 3
f 3 7 8 4
f 5 1 4 8
"""


def board(*cards):
    data = {"boards": [{"id": "east", "title": "East", "recipe": "location", "stage": "whitebox",
                        "frames": {"whitebox": {"cards": list(cards), "approvals": [], "approvalId": None}}}]}
    add_gates(data)
    return data


def card(cid, *revisions):
    return {"id": cid, "kind": "draft", "caption": cid, "revisionId": revisions[-1]["id"], "revisions": list(revisions)}


class PreviewTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        self.root = self.base / "workspace"
        self.workspace = Workspace(self.root)
        self.registry = Registry(self.workspace)
        self.revision = 0
        self.catalogue = {}

    def fake_blender(self):
        path = self.base / "fake-blender"
        path.write_text(FAKE_BLENDER.format(python=sys.executable))
        path.chmod(path.stat().st_mode | stat.S_IEXEC)
        return path

    def previews(self, blender=None):
        return Previews(self.workspace, self.root, self.catalogue.get, blender)

    def save(self, data):
        self.revision = self.workspace.save("boards", self.revision, copy.deepcopy(data))["revision"]
        self.registry.sync()

    def draft(self, name, data):
        return self.workspace.upload(name, data)

    def test_without_blender_glb_is_its_own_preview_and_others_wait(self):
        glb, obj = self.draft("bridge.glb", b"glTF-bridge"), self.draft("bridge.obj", OBJ)
        self.save(board(card("a", {"id": "a1", "url": glb["url"]}), card("b", {"id": "b1", "url": obj["url"]}),
                        card("c", {"id": "c1", "url": self.draft("art.png", b"png")["url"]})))
        previews = self.previews()
        self.assertEqual(previews.run_pending(), 0)
        index = previews.index()
        self.assertEqual(set(index["previews"]), {glb["sha256"], obj["sha256"]})  # images are not 3D sources
        self.assertEqual(previews.get(glb["sha256"])["glb"], glb["url"])
        self.assertEqual(previews.get(glb["sha256"])["status"], "ready")
        self.assertEqual(previews.get(obj["sha256"])["status"], "unavailable")
        with self.assertRaises(ValueError):
            previews.retry(obj["sha256"])

        # Once Blender is found, waiting sources and source-only GLB previews are queued.
        blended = self.previews(self.fake_blender())
        blended.recover()
        self.assertEqual(blended.run_pending(), 2)
        ready = blended.get(obj["sha256"])
        self.assertEqual((ready["status"], ready["stats"]["triangles"]), ("ready", 12))
        self.assertEqual(blended.get(glb["sha256"])["glb"], glb["url"])  # a GLB source is never re-exported
        self.assertTrue(blended.get(glb["sha256"])["thumb"])

    def test_a_browser_picture_stays_until_blender_makes_one(self):
        glb = self.draft("bridge.glb", b"glTF-bridge")
        drawn, later = (self.draft(name, name.encode())["url"] for name in ("drawn.png", "later.png"))
        self.save(board(card("a", {"id": "a1", "url": glb["url"]})))
        before = self.workspace.load("boards")
        previews = self.previews()
        # The background worker has not seen this draft yet.
        self.assertEqual(previews.keep_thumb(glb["sha256"], drawn)["thumb"], drawn)
        self.assertEqual(previews.keep_thumb(glb["sha256"], later)["thumb"], drawn)  # a second tab changes nothing
        self.assertEqual(self.workspace.load("boards"), before)
        with self.assertRaises(ValueError):
            previews.keep_thumb(glb["sha256"], glb["url"])
        with self.assertRaises(FileNotFoundError):
            previews.keep_thumb(glb["sha256"], f"/drafts/{'0' * 64}.png")

        blended = self.previews(self.fake_blender())
        blended.recover()
        self.assertEqual(blended.run_pending(), 1)
        self.assertNotIn(blended.get(glb["sha256"])["thumb"], (None, drawn))

    def test_previews_are_shared_by_digest_and_isolated(self):
        obj = self.draft("bridge.obj", OBJ)
        again = self.draft("copy-of-bridge.obj", OBJ)
        self.assertEqual(obj["url"], self.draft("bridge.obj", OBJ)["url"])
        self.save(board(card("a", {"id": "a1", "url": obj["url"]}), card("b", {"id": "b1", "url": again["url"]})))
        previews = self.previews(self.fake_blender())
        self.assertEqual(previews.run_pending(), 1)
        result = previews.get(obj["sha256"])
        self.assertEqual(sorted(result["views"]), ["front", "side", "top"])
        glb_name = result["glb"].removeprefix("/drafts/")
        self.assertEqual(self.workspace.draft(glb_name).read_bytes(), b"glTF-from-" + OBJ[:16])
        self.assertEqual(result["report"]["objects"], [{"name": "Deck"}])
        # Run folders are removed and Blender starts without user scripts or autoexec.
        self.assertEqual(list((self.root / "previews" / "runs").iterdir()), [])
        log = (self.root / "previews" / "logs" / f"{obj['sha256']}.log")
        self.assertTrue(log.is_file())

        asset = self.registry.placement("east", "whitebox", "a")["id"]
        per_revision = previews.for_revisions(asset)
        self.assertEqual(per_revision["a1"]["thumb"], result["thumb"])
        self.assertEqual(previews.run_pending(), 0)  # nothing runs twice

    def test_failures_report_a_reason_and_can_be_retried(self):
        broken = self.draft("broken.fbx", b"broken fbx bytes")
        self.save(board(card("a", {"id": "a1", "url": broken["url"]})))
        previews = self.previews(self.fake_blender())
        previews.run_pending()
        failed = previews.get(broken["sha256"])
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["error"], "The source has no visible geometry to preview.")
        self.assertEqual(previews.retry(broken["sha256"])["status"], "queued")
        with self.assertRaises(ValueError):
            previews.retry(broken["sha256"])

    def test_catalogue_sources_are_hashed_and_follow_changes(self):
        mesh = self.base / "kit" / "pillar.obj"
        mesh.parent.mkdir()
        mesh.write_bytes(OBJ)
        self.catalogue["uid-1"] = {"path": mesh, "ext": "obj", "url": "/file/kit/pillar.obj"}
        source = {"uid": "uid-1", "id": "kit/pillar.obj", "name": "pillar", "tab": "assets"}
        self.save(board(card("p", {"id": "p1", "asset": source})))
        previews = self.previews(self.fake_blender())
        self.assertEqual(previews.run_pending(), 1)
        digest = hashlib.sha256(OBJ).hexdigest()
        self.assertEqual(previews.index()["sources"], {"catalogue:uid-1": digest})
        self.assertEqual(mesh.read_bytes(), OBJ)  # the source is read, never written

        changed = OBJ + b"f 1 2 6 5\n"
        mesh.write_bytes(changed)
        os.utime(mesh, ns=(1, 1))
        self.assertEqual(previews.run_pending(), 1)
        self.assertEqual(previews.index()["sources"]["catalogue:uid-1"], hashlib.sha256(changed).hexdigest())

    def test_registry_upgrade_adds_preview_tables(self):
        with self.workspace._connect() as db:
            names = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        self.assertTrue({"hoard_previews", "hoard_preview_sources"} <= names)


class BlenderPathTest(unittest.TestCase):
    def test_finds_the_mac_app_unless_another_command_is_configured(self):
        with tempfile.TemporaryDirectory() as temporary:
            app = Path(temporary) / "Blender"
            app.write_text("")
            app.chmod(0o700)
            with patch("previews.MAC_APPS", [str(app)]), patch.dict(os.environ, {"PATH": temporary + "/none"}):
                self.assertEqual(blender_path(), str(app))
                self.assertIsNone(blender_path("blender-4.5"))


@unittest.skipUnless(blender_path(), "Blender is not installed")
class RealBlenderTest(unittest.TestCase):
    def test_obj_becomes_glb_with_views_and_report(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "workspace"
            workspace = Workspace(root)
            registry = Registry(workspace)
            obj = workspace.upload("deck.obj", OBJ)
            data = board(card("deck", {"id": "d1", "url": obj["url"]}))
            workspace.save("boards", 0, data)
            registry.sync()
            previews = Previews(workspace, root, None, blender_path())
            previews.run_pending()
            result = previews.get(obj["sha256"])
            self.assertEqual(result["status"], "ready", result["error"])
            self.assertEqual(result["stats"]["triangles"], 12)
            # OBJ is Y-up. Reports use Blender's Z-up metres, so the file's Y extent becomes height.
            self.assertEqual([round(v, 3) for v in result["stats"]["bounds"]["dimensions"]], [6, 0.3, 2])
            self.assertEqual(result["report"]["axes"], "z-up")
            glb = workspace.draft(result["glb"].removeprefix("/drafts/")).read_bytes()
            self.assertEqual(glb[:4], b"glTF")
            thumb = workspace.draft(result["thumb"].removeprefix("/drafts/")).read_bytes()
            self.assertEqual(thumb[:8], b"\x89PNG\r\n\x1a\n")
            self.assertEqual(json.loads(json.dumps(result["report"]))["objects"][0]["triangles"], 12)


if __name__ == "__main__":
    unittest.main()
