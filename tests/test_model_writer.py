import base64
import tempfile
import unittest
from pathlib import Path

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
