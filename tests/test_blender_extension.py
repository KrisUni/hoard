"""Canvas 1.22: the Blender extension end to end in real (headless) Blender.

Needs Blender's Python: set HOARD_BPY_PYTHON to an interpreter with the bpy module (pip install bpy), or
HOARD_BLENDER to a Blender executable. Skipped otherwise. The UI panel itself is not drawn headless.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from blender_link import extension_zip  # noqa: E402
from test_blender_link import HoardFixture  # noqa: E402

PYTHON = os.environ.get("HOARD_BPY_PYTHON")
BLENDER = os.environ.get("HOARD_BLENDER")


@unittest.skipUnless(PYTHON or BLENDER, "Set HOARD_BPY_PYTHON or HOARD_BLENDER to run the Blender extension in Blender.")
class BlenderExtensionTest(HoardFixture):
    def test_every_panel_button_in_blender(self):
        code, _ = self.pair()
        work = Path(self.temp.name) / "blender"
        (work / "home").mkdir(parents=True)
        package = work / "hoard.zip"
        package.write_bytes(extension_zip())
        script = str(ROOT / "tests" / "blender_extension_check.py")
        command = ([PYTHON, script] if PYTHON else
                   [BLENDER, "--background", "--factory-startup", "--python-exit-code", "1", "--python", script])
        env = {**os.environ, "HOME": str(work / "home"), "HOARD_EXTENSION_ZIP": str(package), "HOARD_CODE": code,
               "HOARD_WORK": str(work), "BLENDER_USER_RESOURCES": str(work / "home" / "blender")}
        run = subprocess.run(command, env=env, capture_output=True, text=True, timeout=300)
        lines = [line for line in run.stdout.splitlines() if line.startswith("HOARD-RESULT ")]
        self.assertTrue(lines, run.stdout[-3000:] + run.stderr[-3000:])
        seen = json.loads(lines[-1].removeprefix("HOARD-RESULT "))

        self.assertIn("Not linked", seen["unlinkedMessage"])
        self.assertIn("Bridge", seen["assets"])
        self.assertIn("East · Whitebox · Bridge (Main)", seen["places"])
        self.assertEqual(seen["lines"][1], "Shown: V2 · Draft. Approved: V1")
        self.assertIn("1 saved 3D review", seen["lines"][2])
        # The draft job: routed to the card, never added to the board by itself.
        jobs = [j for j in self.call("/api/jobs")["jobs"] if j["kind"] == "extension"]
        cameras_job, glb_job = jobs  # newest first
        self.assertEqual((glb_job["route"]["card"], glb_job["results"][0]["name"], glb_job["source"]["objects"]),
                         ("bridge", "Pillar_4.5.glb", ["Pillar_4.5"]))
        draft = self.call(glb_job["results"][0]["url"], raw=True)
        self.assertEqual(draft[:4], b"glTF")
        self.assertEqual(len(self.call("/api/workspace/boards")["data"]["boards"][0]["frames"]["whitebox"]["cards"][0]["revisions"]), 2)
        # Board camera "Front" in Blender: (0, -10, 0), rotation (90°, 0°, 0°), 50 mm, sensor fit Auto.
        self.assertEqual(seen["camera"]["location"], [0, -10, 0])
        self.assertEqual([round(v) for v in seen["camera"]["euler"]], [90, 0, 0])
        self.assertEqual((seen["camera"]["lens"], seen["camera"]["sensorFit"], seen["camera"]["collection"]),
                         (50, "AUTO", "Hoard cameras"))
        self.assertEqual(seen["cameraCount"], 1)
        [back] = cameras_job["cameras"]
        self.assertEqual((back["id"], back["position"], back["euler"]), ("cam-1", [1.0, -10.0, 0.0], [90.0, 0.0, 0.0]))
        self.assertEqual(back["target"], [1.0, 0.0, 0.0])  # orbit distance kept, follows the move
        # Proposal: copy at (2.5, 0, -1) with scale Z 2, original untouched, mesh shared.
        proposal = seen["proposal"]
        self.assertEqual((proposal["copy"], proposal["copyScale"], proposal["display"], proposal["original"], proposal["sharesMesh"]),
                         ([2.5, 0, -1], [1, 1, 2], "WIRE", [4.5, 0, -1], True))
        self.assertIn("1 shown", proposal["message"])
        self.assertIn("moved since the review: Pillar_4.5", seen["movedMessage"])
        self.assertEqual(seen["afterClear"], ["Front", "Pillar_4.5"])
        self.assertEqual(seen["meshes"], 1)
        self.assertIn("Pair", seen["wrongCode"])
        print(f"Checked in Blender {seen['blender']}", file=sys.stderr)


if __name__ == "__main__":
    unittest.main()
