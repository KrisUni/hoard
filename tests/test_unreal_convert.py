"""Canvas 1.24: Hoard ⇄ Unreal conversions against known values, in Python and in web/coords.js."""
import importlib.util
import json
import math
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
_spec = importlib.util.spec_from_file_location("hoard_unreal_convert_test", ROOT / "extension" / "unreal" / "convert.py")
convert = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(convert)
import uasset  # noqa: E402
import uasset_fixture  # noqa: E402


def euler(ex, ey, ez):
    """Blender XYZ Euler degrees to w, x, y, z (Rz·Ry·Rx), as coords.quaternionFromEuler."""
    x, y, z = (math.radians(v) / 2 for v in (ex, ey, ez))
    cx, cy, cz, sx, sy, sz = math.cos(x), math.cos(y), math.cos(z), math.sin(x), math.sin(y), math.sin(z)
    return [cx * cy * cz + sx * sy * sz, sx * cy * cz - cx * sy * sz, cx * sy * cz + sx * cy * sz, cx * cy * sz - sx * sy * cz]


def same_rotation(a, b):
    return min(sum((x - y) ** 2 for x, y in zip(a, b)), sum((x + y) ** 2 for x, y in zip(a, b))) < 1e-9


# Board camera Euler (Blender) -> Unreal rotator [pitch, yaw, roll]. Worked out by hand from the axes:
# a Blender camera at (90°, 0, 0) looks along +Y, which is Unreal's -Y (yaw -90°).
CAMERAS = [
    ((90, 0, 0), [0, -90, 0]),       # looks along +Y
    ((90, 0, -90), [0, 0, 0]),       # looks along +X, Unreal's forward
    ((90, 0, 90), [0, 180, 0]),      # looks along -X
    ((90, 0, 180), [0, 90, 0]),      # looks along -Y
    ((60, 0, 0), [-30, -90, 0]),     # 30° below the horizon
    ((75, 0, 30), [-15, -120, 0]),   # turned 30° left from +Y, 15° down
    ((0, 0, 0), [-90, -90, 0]),      # straight down, image top towards +Y
    ((90, 20, 0), [0, -90, 20]),     # rolled 20° about the view axis
]
# Object Euler -> rotator: the FBX mirror gives pitch = -Y, yaw = -Z, roll = X for an XYZ Euler.
OBJECTS = [((0, 0, 0), [0, 0, 0]), ((0, 0, 90), [0, -90, 0]), ((30, 10, 45), [-10, -45, 30]), ((0, 20, 0), [-20, 0, 0])]


class UnrealConvertTest(unittest.TestCase):
    def near(self, a, b, tolerance=1e-3):
        self.assertEqual(len(a), len(b))
        for x, y in zip(a, b):
            self.assertAlmostEqual(x, y, delta=tolerance, msg=f"{a} != {b}")

    def test_locations(self):
        self.assertEqual(convert.location_to_unreal([1, 2, 3]), [100.0, -200.0, 300.0])
        self.assertEqual(convert.location_from_unreal([100, -200, 300]), [1.0, 2.0, 3.0])
        self.assertEqual(convert.location_from_unreal([-250.5, 0, 12]), [-2.505, 0.0, 0.12])

    def test_camera_rotators(self):
        for angles, rotator in CAMERAS:
            q = euler(*angles)
            self.near(convert.camera_rotator(q), rotator)
            self.assertTrue(same_rotation(convert.camera_rotation(convert.camera_rotator(q)), q), angles)

    def test_object_rotators(self):
        for angles, rotator in OBJECTS:
            q = euler(*angles)
            self.near(convert.object_rotator(q), rotator)
            self.assertTrue(same_rotation(convert.object_rotation(rotator), q), angles)

    def test_lens_and_filmback(self):
        self.assertEqual(convert.filmback(16 / 9), (36.0, 20.25))
        self.assertEqual(convert.filmback(1), (36.0, 36.0))
        self.assertEqual(convert.filmback(9 / 16), (20.25, 36.0))
        # 35 mm on a 36 mm wide filmback: horizontal FOV 2·atan(18/35) = 54.432°.
        self.assertAlmostEqual(convert.horizontal_fov(35, 16 / 9), 54.4322, places=3)
        # 90° horizontal is 18 mm on a 36 mm-wide frame.
        self.assertAlmostEqual(convert.lens_from_unreal(fov=90, aspect=16 / 9), 18.0, places=6)
        # A CineCamera with Unreal's default filmback (23.76 × 13.365 mm, 16:9 DSLR) at 35 mm is 53.03 mm on 36.
        self.assertAlmostEqual(convert.lens_from_unreal(focal=35, sensor=[23.76, 13.365]), 35 * 36 / 23.76, places=6)
        values = convert.camera_values({"location": [0, 0, 0], "rotation": [0, 0, 0], "focal": 35,
                                        "sensor": [23.76, 13.365]})
        self.assertAlmostEqual(values["aspect"], 23.76 / 13.365, places=6)
        # The same horizontal FOV either way.
        self.assertAlmostEqual(convert.horizontal_fov(values["lens"], values["aspect"]),
                               math.degrees(2 * math.atan(23.76 / 2 / 35)), places=6)

    def test_camera_round_trip(self):
        record = {"position": [3, -12, 1.7], "rotation": euler(82, 0, 20), "lens": 35, "aspect": 2.39,
                  "projection": "perspective"}
        values = convert.unreal_camera(record)
        self.assertEqual(values["location"], [300.0, 1200.0, 170.0])
        self.assertEqual((values["sensorWidth"], values["focalLength"]), (36.0, 35.0))
        back = convert.camera_values({"location": values["location"], "rotation": values["rotation"],
                                      "focal": values["focalLength"], "sensor": [values["sensorWidth"], values["sensorHeight"]]})
        self.near(back["position"], record["position"], 1e-6)
        self.assertTrue(same_rotation(back["rotation"], record["rotation"]) or
                        sum((a - b) ** 2 for a, b in zip(back["rotation"], record["rotation"])) < 1e-6)
        self.assertAlmostEqual(back["lens"], 35, places=6)
        self.assertAlmostEqual(back["aspect"], 2.39, places=3)
        ortho = convert.unreal_camera({"position": [0, 0, 20], "rotation": [1, 0, 0, 0], "projection": "orthographic",
                                       "orthoScale": 16, "aspect": 16 / 9})
        self.assertEqual(ortho["orthoWidth"], 1600.0)
        back = convert.camera_values({"location": [0, 0, 2000], "rotation": ortho["rotation"], "fov": 90,
                                      "aspect": 16 / 9, "projection": "orthographic", "orthoWidth": 1600})
        self.assertEqual((back["projection"], back["orthoScale"]), ("orthographic", 16.0))

    def test_refuses_bad_cameras(self):
        for bad in [None, {}, {"location": [0, 0], "rotation": [0, 0, 0]}, {"location": [0, 0, float("nan")], "rotation": [0, 0, 0]}]:
            with self.assertRaises(ValueError):
                convert.camera_values(bad)

    def test_package_paths_and_code(self):
        self.assertEqual(convert.package_path("/Game/Props/SM_Bridge.SM_Bridge"), "/Game/Props/SM_Bridge")
        self.assertEqual(convert.package_path("StaticMesh'/Game/Props/SM_Bridge.SM_Bridge'"), "/Game/Props/SM_Bridge")
        self.assertEqual(convert.package_path("/Game/BP/BP_Door.BP_Door_C"), "/Game/BP/BP_Door")
        self.assertIsNone(convert.package_path("/Engine/BasicShapes/Cube.Cube"))
        self.assertIsNone(convert.package_path(None))
        self.assertEqual(convert.parse_code("hoard:8765:" + "a" * 43), (8765, "a" * 43))
        with self.assertRaises(ValueError):
            convert.parse_code("hoard:0:" + "a" * 43)

    def test_status_lines(self):
        lines = convert.status_lines({"paths": [
            {"path": "/Game/Props/SM_Bridge", "actors": ["Bridge_1"], "assets": [{"name": "Bridge", "status": "changes_pending", "placements": [
                {"boardTitle": "Harbor", "stageLabel": "Build", "cardName": "Bridge", "currentRevision": 4, "approvedRevision": 3}]}]},
            {"path": "/Game/Props/SM_Rock", "actors": [], "assets": []}]})
        self.assertIn("    Bridge: Draft changes", lines)
        self.assertIn("    · Harbor / Build / Bridge: v4 shown, v3 approved", lines)
        self.assertTrue(any("Not linked" in line for line in lines))
        self.assertEqual(convert.status_lines({}), ["Select actors in the level first."])

    def test_capture_size_and_drift(self):
        """1.25: a capture takes the board camera's own aspect; drift compares view axes, not rotator numbers."""
        self.assertEqual(convert.capture_size(16 / 9, (1920, 1080)), [1920, 1080])
        self.assertEqual(convert.capture_size(2.39, (1920, 1080)), [1920, 804])
        self.assertEqual(convert.capture_size(9 / 16, (1920, 1080)), [608, 1080])
        self.assertEqual(convert.capture_size(None, (1280, 720)), [1280, 720])
        self.assertEqual(convert.capture_size(50, (3840, 2160)), [3840, 2160])     # an absurd aspect falls back to the size
        same = {"location": [0, 0, 0], "rotation": [-90, 0, 0]}
        self.assertEqual(convert.pose_drift(same, {"location": [0, 0, 0], "rotation": [-90, 90, 0]})[1], 90.0)
        # Straight down, yaw 30 and yaw 0 with roll 30 are the same view (pitch -90 folds roll into yaw).
        self.assertLess(convert.pose_drift({"location": [0, 0, 0], "rotation": [-90, 30, 0]},
                                           {"location": [0, 0, 0], "rotation": [-90, 0, 30]})[1], 1e-3)
        self.assertEqual(convert.pose_drift({"location": [0, 0, 0], "rotation": [0, 0, 0]},
                                            {"location": [3, 4, 0], "rotation": [0, 359.99, 0]}), (5.0, 0.01))
        self.assertIsNone(convert.pose_drift({}, {"location": [0, 0, 0], "rotation": [0, 0, 0]}))
        self.assertEqual(convert.capture_lines([{"status": "check", "text": "X"}]), ["Check: X"])

    @unittest.skipUnless(shutil.which("node"), "node is needed to compare with web/coords.js")
    def test_same_values_as_coords_js(self):
        records = [{"position": [3, -12, 1.7], "rotation": euler(82, 0, 20), "lens": 35, "aspect": 2.39},
                   {"position": [0, 0, 20], "rotation": [1, 0, 0, 0], "projection": "orthographic", "orthoScale": 16, "aspect": 0.5625},
                   *({"position": [0, 0, 0], "rotation": euler(*angles), "lens": 50, "aspect": 16 / 9} for angles, _ in CAMERAS)]
        script = f"""
            import * as c from {json.dumps((ROOT / 'web' / 'coords.js').as_uri())};
            const records = {json.dumps(records)};
            console.log(JSON.stringify(records.map((r) => {{ const v = c.unrealCamera(r); return [v, c.unrealCameraText('Cam', v)]; }})));
        """
        results = json.loads(subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True,
                                            text=True, check=True).stdout)
        for record, (values, text) in zip(records, results):
            ours = convert.unreal_camera(record)
            for key in ("location", "rotation"):
                self.near(values[key], ours[key], 1e-3)
            for key in ("focalLength", "sensorWidth", "sensorHeight", "fieldOfView", "aspectRatio", "projection", "orthoWidth"):
                self.assertEqual(values.get(key), ours.get(key), key)
            self.assertEqual(text, convert.text_for_camera("Cam", ours))


class ReferencesTest(unittest.TestCase):
    def test_name_table_references(self):
        names = ["None", "/Script/Engine", "StaticMeshActor", "/Game/Props/SM_Bridge", "/Game/Maps/Harbor",
                 "/Game/Props/SM_Bridge.SM_Bridge", "PersistentLevel", "Ünïcode", "/Game/Props/M_Stone"]
        with tempfile.TemporaryDirectory() as folder:
            for layout in ({}, {"ue5": 1017, "legacy": -9}, {"ue4": 518, "ue5": 0, "legacy": -7}):
                path = Path(folder) / "Harbor.umap"
                path.write_bytes(uasset_fixture.package(names, package_name="/Game/Maps/Harbor", **layout))
                self.assertEqual(uasset.read_references(str(path)),
                                 {"package": "/Game/Maps/Harbor", "refs": {"/Game/Props/SM_Bridge", "/Game/Props/M_Stone"}}, layout)
            # A name table past the first megabyte is read in further chunks.
            many = [f"Name_{i:06d}_" + "x" * 40 for i in range(30000)] + ["/Game/Props/SM_Far"]
            path.write_bytes(uasset_fixture.package(many, package_name="/Game/Maps/Big"))
            self.assertGreater(path.stat().st_size, 1 << 20)
            self.assertEqual(uasset.read_references(str(path))["refs"], {"/Game/Props/SM_Far"})
            # Truncated or foreign files read as None, never raise.
            path.write_bytes(uasset_fixture.package(names)[:120])
            self.assertIsNone(uasset.read_references(str(path)))
            path.write_bytes(b"not a package" * 10)
            self.assertIsNone(uasset.read_references(str(path)))


if __name__ == "__main__":
    unittest.main()
