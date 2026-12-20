"""Canvas 1.22: the extension's pure conversions agree with web/coords.js and known Blender values."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "extension" / "blender"))
import convert  # noqa: E402


class ConvertTest(unittest.TestCase):
    def near(self, a, b, tolerance=1e-3):
        for x, y in zip(a, b):
            self.assertAlmostEqual(x, y, delta=tolerance)

    def test_known_blender_values(self):
        # Front view: at (0, -10, 0), rotation (90°, 0°, 0°), as in tests/test-coords.mjs.
        front = convert.camera_record(name="Front", location=[0, -10, 0], rotation=[0.7071068, 0.7071068, 0, 0])
        self.assertEqual(front["euler"], [90.0, 0.0, 0.0])
        self.assertEqual(front["target"], [0.0, 0.0, 0.0])  # 10 m ahead along the view
        self.assertEqual((front["axes"], front["units"], front["sensor"]), ("z-up", "metres", 36.0))
        # Right view: from +X looking at -X is (90°, 0°, 90°).
        q = [0.5, 0.5, 0.5, 0.5]
        self.assertEqual(convert.euler_xyz(q), [90.0, 0.0, 90.0])
        self.assertAlmostEqual(convert.fov_from_lens(50, 1), 39.5978, places=3)
        top = convert.camera_record(name="Top", location=[0, 0, 20], rotation=[1, 0, 0, 0], projection="orthographic",
                                    ortho=16, aspect=16 / 9)
        self.assertEqual((top["euler"], top["orthoScale"]), ([0.0, 0.0, 0.0], 16.0))
        back = convert.blender_camera(top)
        self.assertEqual((back["type"], back["ortho_scale"], back["sensor_fit"], back["target_distance"]), ("ORTHO", 16.0, "AUTO", 10.0))

    def test_partial_records_fall_back_like_camera_pose(self):
        values = convert.blender_camera({"name": "x"})
        self.assertEqual((values["location"], values["rotation"], values["lens"], values["type"]),
                         ([0.0, 0.0, 10.0], [1.0, 0.0, 0.0, 0.0], 50.0, "PERSP"))
        with self.assertRaises(ValueError):
            convert.normalize_camera({"position": [0, 0], "rotation": [1, 0, 0, 0]})
        with self.assertRaises(ValueError):
            convert.normalize_camera({"position": [0, 0, float("nan")], "rotation": [1, 0, 0, 0]})

    def test_proposals_and_drift(self):
        entries = convert.proposal_entries({"transforms": [
            {"object": "Pillar", "node": 2, "original": {"location": [4.5, 0, -1], "rotation": [2, 0, 0, 0], "scale": [1, 1, 1]},
             "proposed": {"location": [2.5, 0, -1], "rotation": [1, 0, 0, 0], "scale": [1, 1, 2]}},
            {"object": "Broken", "original": {"location": [0, 0]}, "proposed": {}}]})
        self.assertEqual([e["object"] for e in entries], ["Pillar"])
        self.assertEqual(entries[0]["original"]["rotation"], [1.0, 0.0, 0.0, 0.0])
        same = entries[0]["original"]
        self.assertFalse(convert.transform_differs(same, {**same, "location": [4.5004, 0, -1]}))
        self.assertTrue(convert.transform_differs(same, {**same, "location": [4.5, 0, -0.5]}))
        self.assertTrue(convert.transform_differs(same, {**same, "rotation": convert.normalize_quaternion([1, 0.01, 0, 0])}))
        self.assertTrue(convert.transform_differs(same, {**same, "scale": [1, 1, 1.01]}))

    def test_apply_plan_and_restore(self):
        """1.23: what Apply would do, per object, and what Restore puts back."""
        still = {"location": [0, 0, 0], "rotation": [1, 0, 0, 0], "scale": [1, 1, 1]}
        turned = {"location": [2, 0, 0], "rotation": [0.9659258, 0, 0, 0.2588190], "scale": [1, 1, 2]}
        entries = [{"object": name, "original": still, "proposed": turned} for name in ("A", "Moved", "Gone", "Anim", "Done")]
        found = {"A": {"world": still}, "Moved": {"world": {**still, "location": [0, 0, 1]}}, "Anim": {"world": still, "blocked": "animated"},
                 "Done": {"world": turned}}
        rows = convert.plan_apply(entries, found)
        self.assertEqual([(r["status"], r["apply"]) for r in rows],
                         [("apply", True), ("moved", False), ("missing", False), ("blocked", False), ("unchanged", False)])
        self.assertEqual(rows[0]["change"], "moved +2 m along X; rotated +30° about Z; scaled ×2 along Z")
        self.assertEqual(convert.plan_lines(rows)[1], "Moved: moved +2 m along X; rotated +30° about Z; scaled ×2 along Z · "
                                                      "moved since the review, left as it is")
        self.assertIn("skipped (animated)", convert.plan_lines(rows)[3])
        self.assertTrue(convert.plan_apply(entries, found, include_moved=True)[1]["apply"])
        record = convert.applied_record({"revision": "v2", "version": 2, "title": "Review"}, {"board": "b", "stage": "s", "card": "c"},
                                        rows, by="Kris", at="2026-12-20T10:00:00+00:00", file="/p/x.blend")
        self.assertEqual([o["object"] for o in record["objects"]], ["A"])
        self.assertEqual([s["object"] for s in record["skipped"]], ["Moved", "Gone", "Anim"])  # "already there" is not a skip
        self.assertEqual(convert.normalize_applied(json.loads(json.dumps(record)))["objects"], record["objects"])
        for bad in ({**record, "format": "x"}, {**record, "objects": []}, {**record, "objects": [{"object": "A", "before": still}]}):
            with self.assertRaises(ValueError):
                convert.normalize_applied(bad)
        # Restore: A sits where the apply put it and goes back; B was changed again and is left alone.
        record["objects"].append({"object": "B", "before": still, "after": turned})
        back = convert.plan_restore(record, {"A": {"world": turned}, "B": {"world": still}})
        self.assertEqual([(r["object"], r["status"], r["apply"]) for r in back], [("A", "restore", True), ("B", "changed", False)])
        self.assertEqual(back[0]["before"]["location"], [0, 0, 0])

    def test_review_annotations(self):
        notes = convert.review_annotations({
            "pins": [{"point": [1, 2, 3], "text": "Here\x07"}, {"point": [1, 2]}],
            "masks": [{"center": [0, 0, 0], "radius": 2, "intent": "remove"}, {"center": [0, 0, 0], "radius": -1}],
            "strokes": [{"points": [[0, 0, 0], [1, 1, 1]]}, {"points": [[0, 0, 0]]}],
            "measurements": [{"a": [0, 0, 0], "b": [0, 0, 2.5]}]})
        self.assertEqual((notes["pins"][0]["label"], notes["pins"][0]["text"]), ("Pin 1", "Here"))
        self.assertEqual((len(notes["pins"]), len(notes["masks"]), len(notes["strokes"])), (1, 1, 1))
        self.assertEqual(notes["masks"][0]["label"], "Mask 1 (remove)")
        self.assertEqual(notes["measurements"][0]["label"], "Measure 1 · 2.5 m")
        self.assertEqual(convert.annotation_count(notes), 4)
        self.assertEqual(convert.annotation_count(convert.review_annotations(None)), 0)

    def test_pairing_code(self):
        self.assertEqual(convert.parse_code(" hoard:8765:" + "a" * 43 + " "), (8765, "a" * 43))
        for bad in ("", "hoard:0:" + "a" * 43, "hoard:8765:short", "http://127.0.0.1:8765"):
            with self.assertRaises(ValueError):
                convert.parse_code(bad)

    def test_panel_lines(self):
        place = {"boardTitle": "East", "stageLabel": "Whitebox", "cardName": "Bridge", "branch": "Main",
                 "currentRevision": 2, "approvedRevision": 1, "proposals": 1}
        self.assertEqual(convert.place_lines(place), ["East · Whitebox · Bridge (Main)", "Shown: V2 · Draft. Approved: V1",
                                                      "1 saved 3D review with proposed changes"])
        self.assertEqual(convert.place_lines({**place, "shownApproved": True, "proposals": 0})[1:], ["Shown: V2 · Approved"])
        self.assertEqual(convert.place_lines({"currentRevision": 1})[1], "Shown: V1 · Draft. Nothing approved yet")
        places = convert.flatten_places([{"id": "a", "placements": [{"board": "b", "stage": "s", "card": "c"}] * 2}])
        self.assertEqual(len(places), 1)

    @unittest.skipUnless(shutil.which("node"), "node is needed to compare with web/coords.js")
    def test_same_record_as_coords_js(self):
        """A camera saved in 3D Focus and one sent from Blender with the same pose are the same record."""
        script = f"""
            import * as c from {json.dumps((ROOT / 'web' / 'coords.js').as_uri())};
            const poses = [[[3, 2, 9], [-0.2, 0.3, 0.1, 0.92], 35, 2.39, 'perspective', 10],
                           [[0, 20, 0], [-0.7071068, 0, 0, 0.7071068], 50, 0.5625, 'orthographic', 12]];
            console.log(JSON.stringify(poses.map(([position, quaternion, lens, aspect, projection, height]) =>
              c.cameraRecord({{ id: 'x', name: 'Cam', projection, position, quaternion, target: [0, 0, 0], lens, aspect, height, created: 't' }}))));
        """
        records = json.loads(subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True,
                                            text=True, check=True).stdout)
        for record in records:
            ours = convert.normalize_camera(record)
            for key in ("position", "rotation", "target"):
                self.near(ours[key], record[key], 1e-5)
            self.near(ours["euler"], record["euler"], 2e-3)
            for key in ("lens", "fov", "aspect", "projection", "sensor", "id", "name", "created", "orthoScale"):
                self.assertEqual(ours.get(key), record.get(key), key)


if __name__ == "__main__":
    unittest.main()
