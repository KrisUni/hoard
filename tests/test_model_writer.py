import base64
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from model_writer import Model
from draft_review import document

PIXEL = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")


def panel(path):
    model = Model([("Root",-1,(0,0,0)),("Tip",0,(0,1,0))])
    model.mesh("Banner", [(0,0,0),(1,0,0),(1,1,0),(0,1,0)], [(0,1,2),(0,2,3)],
               uv=[(0,0),(1,0),(1,1),(0,1)], image=PIXEL,
               weights=[{0:1},{0:1},{1:1},{0:1,1:3}])
    model.save(path)
    return path.read_bytes()


class WriterTests(unittest.TestCase):
    def test_textured_skinned_panel(self):
        with tempfile.TemporaryDirectory() as root:
            data = panel(Path(root)/"banner.glb")
            from model_checks import inspect
            report = inspect(data)
            self.assertEqual(report["triangles"],2)
            self.assertEqual(report["images"],[[1,1]])
            self.assertEqual(report["openEdges"],4)
            self.assertTrue(report["uv"] and report["weighted"] and report["textured"])
            self.assertIn("error",inspect(data[:-1]))
            doc = document(data)
            self.assertEqual(doc["skins"][0]["joints"],[0,1])
            self.assertIn(PIXEL,data)
            self.assertEqual(set(doc["meshes"][0]["primitives"][0]["attributes"]),
                             {"POSITION","NORMAL","TEXCOORD_0","WEIGHTS_0","JOINTS_0"})

    def test_a_model_over_the_check_limit_is_not_called_broken(self):
        from model_checks import inspect
        with tempfile.TemporaryDirectory() as root:
            data = panel(Path(root)/"banner.glb")
        with patch("model_checks.BUDGET", 5):
            self.assertRegex(inspect(data)["error"], "too large for Hoard to check: over 5 .* not necessarily broken")
        self.assertIn("Could not verify", inspect(data[:-1])["error"])

    def test_a_plain_material_is_named_and_the_model_still_counts_as_textured(self):
        from model_checks import inspect
        corners, faces = [(0,0,0),(1,0,0),(1,1,0),(0,1,0)], [(0,1,2),(0,2,3)]
        model = Model()
        model.mesh("Eye", corners, faces)
        with tempfile.TemporaryDirectory() as root:
            path = Path(root)/"eye.glb"
            model.save(path)
            plain = inspect(path.read_bytes())
            self.assertFalse(plain["textured"])
            model.mesh("Skull", corners, faces, uv=[(0,0),(1,0),(1,1),(0,1)], image=PIXEL)
            model.save(path)
            report = inspect(path.read_bytes())
        self.assertTrue(report["textured"])
        self.assertEqual(report["untextured"], plain["untextured"])
        self.assertEqual(len(report["untextured"]), 1)

    def test_only_new_materials_pass_as_the_same_model(self):
        from model_checks import materials_only
        def model(change=lambda doc, data: None):
            made = Model()
            made.mesh("Panel", [(0,0,0),(1,0,0),(1,1,0),(0,1,0)], [(0,1,2),(0,2,3)], uv=[(0,0),(1,0),(1,1),(0,1)])
            change(made.doc, made.data)
            with tempfile.TemporaryDirectory() as root:
                made.save(Path(root)/"panel.glb")
                return (Path(root)/"panel.glb").read_bytes()
        def split(doc, data):
            part, = doc["meshes"][0]["primitives"]
            whole = doc["accessors"][part["indices"]]
            whole["count"] = 3
            doc["accessors"].append(dict(whole, byteOffset=12))
            doc["materials"].append(dict(name="Gold"))
            # The second triangle comes first now.
            doc["meshes"][0]["primitives"] = [dict(part, indices=len(doc["accessors"])-1, material=1), part]
        self.assertIsNone(materials_only(model(), model(split)))
        for change, reason in (
                (lambda doc, data: doc["nodes"][0].update(name="Door"), "names"),
                (lambda doc, data: data.__setitem__(slice(0,4), b"\0\0\0\x3f"), "shape"),
                (lambda doc, data: doc["meshes"][0]["primitives"][0]["attributes"].pop("TEXCOORD_0"), "UVs"),
                (lambda doc, data: doc["meshes"][0]["primitives"][0].pop("material"), "without a named material")):
            self.assertIn(reason, materials_only(model(), model(change)))
        self.assertIn("could not compare", materials_only(model(), b"glTF"))

    def test_clips_are_listed(self):
        with tempfile.TemporaryDirectory() as root:
            from model_checks import inspect
            path = Path(root)/"banner.glb"
            self.assertEqual(inspect(panel(path))["clips"],[])
            model = Model()
            model.mesh("Door",[(0,0,0),(0,1,0),(0,0,1)],[(0,1,2)])
            model.doc["animations"] = [dict(name="Open",channels=[],samplers=[]),dict(channels=[],samplers=[])]
            model.save(path)
            self.assertEqual(inspect(path.read_bytes())["clips"],["Open",""])

    def test_missing_weights(self):
        with self.assertRaises(ValueError):
            Model().mesh("Banner",[(0,0,0),(0,1,0),(0,0,1)],[(0,1,2)],weights=[{}, {}, {}])
