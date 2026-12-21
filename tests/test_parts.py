"""Named parts become a GLB, and the list survives the round trip."""

import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import cli_runner
import parts


def document(*items):
    return {"format": parts.FORMAT, "parts": list(items)}


def box(name="Deck", **extra):
    return {"name": name, "shape": "box", "position": [1, 2, 3], "size": [4, 6, 2], **extra}


def content(glb):
    size = struct.unpack("<I", glb[12:16])[0]
    return json.loads(glb[20:20 + size]), glb[28 + size:]


class PartsTest(unittest.TestCase):
    def test_parts_keep_names_place_and_size_in_gltf_axes(self):
        source = document(box(), box("Tower", shape="cylinder", color="#ff0000", metallic=1))
        glb = parts.build_glb(source)
        self.assertEqual(struct.unpack("<I", glb[8:12])[0], len(glb))
        scene, _ = content(glb)
        self.assertEqual([node["name"] for node in scene["nodes"]], ["Deck", "Tower"])
        self.assertEqual(scene["nodes"][0]["translation"], [1, 3, -2])
        self.assertEqual((scene["accessors"][0]["min"], scene["accessors"][0]["max"]), ([-2, -1, -3], [2, 1, 3]))
        self.assertEqual(scene["materials"][1]["pbrMetallicRoughness"]["baseColorFactor"], [1, 0, 0, 1])
        self.assertEqual(parts.read_parts(glb), source)

    def test_every_shape_faces_outwards(self):
        tetra = {"vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], "faces": [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]]}
        for shape in ("box", "cylinder", "cone", "sphere", "wedge", "mesh"):
            with self.subTest(shape=shape):
                scene, binary = content(parts.build_glb(document(box(shape=shape, **(tetra if shape == "mesh" else {})))))
                points = list(struct.iter_unpack("<3f", binary[:scene["bufferViews"][0]["byteLength"]]))
                # The signed volume of a closed shape is positive only when its faces wind outwards.
                volume = sum(a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])
                             for a, b, c in zip(points[::3], points[1::3], points[2::3])) / 6
                self.assertGreater(volume, .1)

    def test_a_bad_part_is_named(self):
        for bad in (box(size=[1, 0, 1]), box(color="grey"), box(shape="torus"), box(position=[1, 2, float("nan")]),
                    box(shape="mesh", vertices=[[0, 0, 0]], faces=[[0, 1, 2]])):
            with self.assertRaisesRegex(ValueError, "Deck"):
                parts.build_glb(document(bad))
        with self.assertRaisesRegex(ValueError, "own name"):
            parts.build_glb(document(box(), box()))
        self.assertIsNone(parts.read_parts(b"glTF" + b"\0" * 40))

    def test_model_edits_rebuild_the_glb_and_agent_inputs(self):
        original = parts.build_glb(document(box("Pier"), box()))
        changes = [{"node": 0, "remove": True},
                   {"node": 1, "translation": [3, 5, -4], "scale": [2, 4, 3],
                    "rotation": [0, 0, 0, 1], "euler": [0, 0, 0]}]
        edited = parts.edit_glb(original, changes)
        scene, _ = content(edited)
        self.assertEqual([node["name"] for node in scene["nodes"]], ["Deck"])
        self.assertEqual(scene["accessors"][0]["max"], [4, 4, 9])
        self.assertEqual(len(parts.read_parts(original)["parts"]), 2)
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            entry, = cli_runner._copy_inputs(root / "inputs", [("edited.glb", edited)], 1 << 24)
            deck, = json.loads((root / entry["parts"]).read_text())["parts"]
        self.assertEqual(deck["position"], [3, 4, 5])
        self.assertEqual(deck["size"], [8, 18, 8])
        self.assertEqual(edited, parts.edit_glb(original, changes))

    def test_imported_model_keeps_binary_data_and_original_node_indices(self):
        data = parts.build_glb(document(box("Pier"), box()))
        data = data.replace(b'"hoardParts"', b'"otherParts"')
        edited = parts.edit_glb(data, [{"node": 0, "remove": True},
                                      {"node": 1, "translation": [2, 3, 4], "rotation": [0, 0, 0, 1],
                                       "scale": [1.5, 1.5, 1.5]}])
        scene, geometry = content(edited)
        self.assertEqual(scene["scenes"][0]["nodes"], [1])
        self.assertEqual(scene["nodes"][1]["scale"], [1.5] * 3)
        self.assertEqual(content(data)[1], geometry)
        self.assertEqual(struct.unpack_from("<I", edited, 8)[0], len(edited))

    def test_model_edits_reject_unknown_parts_and_empty_models(self):
        glb = parts.build_glb(document(box()))
        for index in (-1, 0, 1, None):
            with self.assertRaises(ValueError):
                parts.edit_glb(glb, [{"node": index, "remove": True}])

    def test_runner_builds_returned_parts_and_shares_them_with_the_next_step(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            (root / "Crossing.parts.json").write_text(json.dumps(document(box())), encoding="utf-8")
            ((name, glb),) = cli_runner._collect(root, None, 1, 1 << 24)
            self.assertEqual(name, "Crossing.glb")
            (entry,) = cli_runner._copy_inputs(root / "inputs", [(name, glb)], 1 << 24)
            self.assertEqual(json.loads((root / entry["parts"]).read_text()), document(box()))
            (root / "Crossing.parts.json").write_text("{}", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "could not build Crossing.parts.json"):
                cli_runner._collect(root, None, 1, 1 << 24)

    def test_manual_3d_edits_are_in_the_parts_the_next_step_reads(self):
        edit = {"object": "Deck", "proposed": {"location": [9, 2, 3], "euler": [0, 0, 90], "scale": [2, 1, 1]}}
        review = {"model": {"file": "/drafts/deck.glb"}, "transforms": [edit]}
        files = [("Deck", parts.build_glb(document(box(), box("Pier")))), ("review.json", json.dumps(review).encode())]
        records = [{"draft": "deck.glb"}, {"draft": "review.json", "role": "spatial-data"}]
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            entry = cli_runner._copy_inputs(root / "inputs", files, 1 << 24, records)[0]
            deck, pier = json.loads((root / entry["parts"]).read_text())["parts"]
        self.assertTrue(entry["editsApplied"])
        self.assertEqual((deck["position"], deck["rotation"], deck["size"]), ([9, 2, 3], [0, 0, 90], [8, 6, 2]))
        self.assertEqual(pier, box("Pier"))
        with self.assertRaisesRegex(ValueError, "does not match"):
            parts.apply_edits(document(box("Other")), [edit])


if __name__ == "__main__":
    unittest.main()
