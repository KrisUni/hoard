"""Parts of a model can be moved, resized and removed without touching the rest of the file."""

import json
from pathlib import Path
import struct
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from boxes import boxes
import part_revision
import parts


def content(glb):
    size = struct.unpack("<I", glb[12:16])[0]
    return json.loads(glb[20:20 + size]), glb[28 + size:]


class PartsTest(unittest.TestCase):
    def test_edits_keep_binary_data_and_original_node_indices(self):
        data = boxes(Pier=(4, 2, 6), Deck=(4, 2, 6))
        edited = parts.edit_glb(data, [{"node": 0, "remove": True},
                                      {"node": 1, "translation": [2, 3, 4], "rotation": [0, 0, 0, 1],
                                       "scale": [1.5, 1.5, 1.5]}])
        scene, geometry = content(edited)
        self.assertEqual(scene["scenes"][0]["nodes"], [1])
        self.assertEqual(scene["nodes"][1]["scale"], [1.5] * 3)
        self.assertEqual(content(data)[1], geometry)
        self.assertEqual(struct.unpack_from("<I", edited, 8)[0], len(edited))

    def test_the_parts_list_of_older_versions_does_not_outlive_an_edit(self):
        scene, geometry = content(boxes(Pier=(4, 2, 6), Deck=(4, 2, 6)))
        scene["extras"] = {"hoardParts": {"parts": []}, "note": "kept"}
        text = json.dumps(scene).encode()
        text += b" " * (-len(text) % 4)
        old = (struct.pack("<4sIII4s", b"glTF", 2, 28 + len(text) + len(geometry), len(text), b"JSON") + text
               + struct.pack("<I4s", len(geometry), b"BIN\0") + geometry)
        for new in (parts.edit_glb(old, [{"node": 0, "remove": True}]), part_revision.compose(old, ["Deck"])):
            self.assertEqual(content(new)[0]["extras"], {"note": "kept"})

    def test_edits_reject_unknown_parts_and_empty_models(self):
        glb = boxes(Deck=(4, 2, 6))
        for index in (-1, 0, 1, None):
            with self.assertRaises(ValueError):
                parts.edit_glb(glb, [{"node": index, "remove": True}])


if __name__ == "__main__":
    unittest.main()
