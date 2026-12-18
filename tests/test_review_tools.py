import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("stage", Path(__file__).resolve().parents[1] / "review_tools" / "stage.py")
stage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stage)


class StageTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.source = self.root / "source"
        self.source.mkdir()
        def run(*args):
            subprocess.run(["git", "-C", str(self.source), *args], check=True, capture_output=True)
        run("init")
        run("config", "user.email", "test@example.invalid")
        run("config", "user.name", "Test")
        (self.source / "mesh").write_bytes(b"old\x00mesh")
        (self.source / "material").write_bytes(b"locked")
        run("add", ".")
        run("commit", "-m", "base")
        self.stage = self.root / "stage"
        stage.prepare(self.source, self.stage, {"editable": ["mesh", "new"], "dependencies": ["material"]})

    def test_roundtrip(self):
        (self.stage / "project" / "mesh").write_bytes(b"new\x00mesh")
        (self.stage / "project" / "new").write_text("addition")
        result = stage.export(self.stage)
        dest = self.root / "published"
        stage.publish(self.source, self.stage, Path(result["review"]), result["approval_digest"], dest)
        self.assertEqual((dest / "mesh").read_bytes(), b"new\x00mesh")
        self.assertEqual((self.source / "mesh").read_bytes(), b"old\x00mesh")
        self.assertEqual((dest / "new").read_text(), "addition")
        subprocess.run(["git", "-C", str(dest), "apply", "--reverse", "--index",
                        str(Path(result["review"]) / "change.patch")], check=True)
        self.assertEqual((dest / "mesh").read_bytes(), b"old\x00mesh")
        self.assertFalse((dest / "new").exists())

    def test_locked_and_unrelated(self):
        path = self.stage / "project" / "material"
        path.write_text("changed")
        with self.assertRaisesRegex(ValueError, "Locked"):
            stage.review(self.stage)
        path.write_bytes(b"locked")
        (self.stage / "project" / "other").write_text("unrelated")
        with self.assertRaisesRegex(ValueError, "outside"):
            stage.review(self.stage)

    def test_stale_review_and_base(self):
        (self.stage / "project" / "mesh").write_bytes(b"v2")
        result = stage.export(self.stage)
        args = (self.source, self.stage, Path(result["review"]), result["approval_digest"], self.root / "dest")
        (self.stage / "project" / "mesh").write_bytes(b"v3")
        with self.assertRaisesRegex(ValueError, "changed"):
            stage.publish(*args)
        (self.stage / "project" / "mesh").write_bytes(b"v2")
        (self.source / "mesh").write_bytes(b"dirty")
        with self.assertRaisesRegex(ValueError, "clean"):
            stage.publish(*args)
        self.assertFalse((self.root / "dest").exists())

    def test_bad_scope(self):
        with self.assertRaisesRegex(ValueError, "Unsafe"):
            stage.relative("../escape")
        with self.assertRaisesRegex(ValueError, "separate"):
            stage.prepare(self.source, self.source / "nested", {"editable": ["mesh"], "dependencies": []})

    def test_patch_tampering(self):
        (self.stage / "project" / "mesh").write_bytes(b"new")
        result = stage.export(self.stage)
        (Path(result["review"]) / "change.patch").write_bytes(b"bad")
        with self.assertRaisesRegex(ValueError, "changed"):
            stage.publish(self.source, self.stage, Path(result["review"]), result["approval_digest"], self.root / "dest")


if __name__ == "__main__":
    unittest.main()
