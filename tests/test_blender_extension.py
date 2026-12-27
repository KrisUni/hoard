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
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from blender_link import extension_zip  # noqa: E402
from test_blender_link import HoardFixture  # noqa: E402

PYTHON = os.environ.get("HOARD_BPY_PYTHON")
BLENDER = os.environ.get("HOARD_BLENDER")


@unittest.skipUnless(BLENDER, "Set HOARD_BLENDER to run Connect in Blender.")
class BlenderConnectTest(HoardFixture):
    def test_connect_installs_and_pairs_the_extension(self):
        # Opens a no-op instead of the Blender window; the setup itself runs in the real Blender with its own profile.
        wrapper = Path(self.temp.name) / "blender"
        wrapper.write_text(f'#!/bin/sh\ncase "$*" in *--background*) exec "{BLENDER}" "$@";; esac\n')
        wrapper.chmod(0o755)
        profile = {"BLENDER_USER_RESOURCES": str(Path(self.temp.name) / "profile")}
        with patch.dict(os.environ, profile), patch("connections.executable", return_value=str(wrapper)), \
                patch("connections.blender_open", return_value=False):
            result = self.state.connections.handle("blender", "connect", {})
            self.assertTrue(result["client"]["extensionLive"])
            code = self.call("/api/connections/blender/code", {})["code"]
            # A new Blender start still has the extension on, with the code.
            check = 'import bpy; print("CODE", bpy.context.preferences.addons["bl_ext.user_default.hoard"].preferences.code)'
            run = subprocess.run([BLENDER, "--background", "--python-expr", check], capture_output=True, text=True, timeout=120)
        self.assertIn(f"CODE {code}\n", run.stdout)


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
        cameras_job, glb_job = jobs[-2:]  # oldest last; 1.23 sends come first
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
        self.check_123(seen)
        self.check_126(seen)
        print(f"Checked in Blender {seen['blender']}", file=sys.stderr)


    def check_123(self, seen):
        """Canvas 1.23: Show review with notes, Apply with drift, the applied send, Restore after reopening, live status."""
        review = seen["review"]
        self.assertEqual(review["kinds"], ["drawing", "mask", "measurement", "pin"])
        self.assertEqual(review["pin"], ["Pin 1: Too tall here", [4.5, 0, -0.5], True, True])
        self.assertEqual(review["measure"], "Measure 1 · 5 m")
        self.assertEqual(review["collection"], ["Hoard proposal"])
        self.assertEqual(review["exported"], ["Front", "Pillar_4.5"])  # no copies, no notes
        self.assertIn("4 notes", review["message"])
        self.assertEqual(seen["planLines"], ["Pillar_4.5: moved −2 m along X; scaled ×2 along Z · moved since the review, left as it is"])
        self.assertIn("moved since the review: Pillar_4.5", seen["applyRefused"])
        apply = seen["apply"]
        self.assertEqual((apply["before"], apply["after"], apply["scale"], apply["records"]),
                         ([4.5, 0, -0.5], [2.5, 0, -1], [1, 1, 2], 1))
        self.assertIn("Applied v2 to 1 object", apply["message"])
        self.assertEqual(seen["blocked"], {"Animated": "animated", "Constrained": "has constraints", "Pillar_4.5": ""})
        self.assertIn("noting applied proposal v2", seen["appliedSend"])
        self.assertNotIn("applied", seen["secondSend"])
        jobs = [j for j in self.call("/api/jobs")["jobs"] if j["kind"] == "extension"]
        second, first = jobs[:2]
        applied = first["source"]["applied"]
        self.assertEqual((applied["revision"], applied["version"], applied["card"], [o["object"] for o in applied["objects"]]),
                         ("v2", 2, "bridge", ["Pillar_4.5"]))
        self.assertEqual(applied["objects"][0]["before"]["location"], [4.5, 0, -0.5])
        self.assertNotIn("applied", second["source"])
        self.assertEqual(seen["reopened"], [2.5, 0, -1])
        restore = seen["restore"]
        self.assertEqual((restore["at"], restore["scale"], restore["records"]), ([4.5, 0, -0.5], [1, 1, 1], 0))
        self.assertIn("Restored 1 object from before v2", restore["message"])
        self.assertIn("No applied proposal", seen["restoreAgain"])
        self.assertTrue(seen["timer"] and seen["timerStopped"])
        self.assertEqual(seen["live"], {"first": 1.0, "after": 30.0, "places": 2})

    def check_126(self, seen):
        """Canvas 1.26: a plan staged in Hoard, refused while the object moved, applied, reported, reopened, restored."""
        self.assertTrue(seen["plans"])
        self.assertEqual(seen["planDryRun"], ["Step 1 · Bridge v2: 0 to apply (not approved)",
                                              "  Pillar_4.5: moved −2 m along X; scaled ×2 along Z · moved since the review, left as it is"])
        self.assertIn("1 object(s) moved since the review", seen["planRefused"])
        applied = seen["planApplied"]
        self.assertEqual((applied["at"], applied["scale"]), ([2.5, 0, -1], [1, 1, 2]))
        self.assertIn("1 object in 1 step. Applied 1 change.", applied["message"])
        job = applied["job"]
        self.assertEqual((applied["record"]["job"], job["status"], job["applied"]["tool"], job["applied"]["by"]),
                         (job["id"], "ready", "blender", ""))
        self.assertEqual(job["applied"]["steps"][0]["objects"][0]["before"]["location"], [4.5, 0, -1])
        self.assertTrue(job["applied"]["file"].endswith("Bridge.blend"))
        restored = seen["planRestored"]
        self.assertEqual(restored["at"], [4.5, 0, -1])
        self.assertIn("Restored 1 object from before the plan", restored["message"])
        self.assertEqual(restored["job"]["objects"], ["Pillar_4.5"])


if __name__ == "__main__":
    unittest.main()
