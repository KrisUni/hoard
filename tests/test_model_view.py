import struct
import tempfile
import unittest
import zlib
from pathlib import Path

from model_view import BACKGROUND, HEIGHT, INSIDE_OUT, VIEWS, WIDTH, _png, render
from model_writer import Model
from test_model_writer import panel


class ViewTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)

    def look(self, path, **options):
        """The pixel in the middle of each view."""
        render(path, self.root / "view.png", **options)
        width, height, n, pixels = _png((self.root / "view.png").read_bytes())
        self.assertEqual((width, height, n), (WIDTH * len(VIEWS), HEIGHT, 3))
        starts = [((HEIGHT // 2) * width + WIDTH * i + WIDTH // 2) * 3 for i in range(len(VIEWS))]
        return [tuple(pixels[at:at + 3]) for at in starts]

    def test_views_show_depth_and_inside_out_faces(self):
        model = Model()
        square = [(-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0)]
        model.mesh("Back", [(x, y, -1) for x, y, _ in square], [(0, 1, 2), (0, 2, 3)], color=(0, 0, 1, 1))
        model.mesh("Front", square, [(0, 1, 2), (0, 2, 3)], color=(0, 1, 0, 1))
        model.save(self.root / "squares.glb")
        front, _, side, back = self.look(self.root / "squares.glb")
        self.assertTrue(front[1] > 150 and front[0] == front[2] == 0, front)
        self.assertEqual(side, BACKGROUND)
        self.assertTrue(back[0] > back[1] == back[2], back)
        self.assertLess(back[0], INSIDE_OUT[0] + 1)

    def test_color_map_and_close_up(self):
        path = self.root / "banner.glb"
        panel(path)
        self.assertNotEqual(self.look(path, focus=["Banner"])[0], BACKGROUND)
        with self.assertRaisesRegex(ValueError, "No part named Sword. This model has: Banner"):
            self.look(path, focus=["Sword"])

    def test_maps_are_lit(self):
        def strip(name, normal=None, orm=None, mirrored=False):
            pixel = lambda color: b"\x89PNG\r\n\x1a\n" + b"".join(chunk(kind, data) for kind, data in (
                (b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)), (b"IDAT", zlib.compress(b"\0" + bytes(color)))))
            model, u = Model(), int(mirrored)
            model.mesh(name, [(-.1, -1, 0), (.1, -1, 0), (.1, 1, 0), (-.1, 1, 0)], [(0, 1, 2), (0, 2, 3)],
                       uv=[(u, 1), (1 - u, 1), (1 - u, 0), (u, 0)], color=(.5, .5, .5, 1), metallic=1 if orm else 0)
            material = model.doc["materials"][0]
            for color, holder, key in ((normal, material, "normalTexture"),
                                       (orm, material["pbrMetallicRoughness"], "metallicRoughnessTexture")):
                if color:
                    holder[key] = {"index": 0}
                    model.doc["images"] = [dict(bufferView=model._view(pixel(color)), mimeType="image/png")]
                    model.doc["textures"] = [dict(source=0)]
            model.save(self.root / "strip.glb")
            return self.look(self.root / "strip.glb")[0][0]

        def chunk(kind, data):
            return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        left, right, up, down = (40, 128, 220), (215, 128, 220), (128, 215, 220), (128, 40, 220)
        self.assertGreater(strip("Left", left), strip("Right", right) + 20)  # the light comes from the upper left
        self.assertGreater(strip("Up", up), strip("Down", down) + 20)
        self.assertGreater(strip("Mirrored", right, mirrored=True), strip("Mirrored", left, mirrored=True) + 20)
        self.assertNotAlmostEqual(strip("Polished", orm=(255, 20, 255)), strip("Rough", orm=(255, 255, 255)), delta=10)
        self.assertNotAlmostEqual(strip("Metal", orm=(255, 20, 255)), strip("Plastic", orm=(255, 20, 0)), delta=10)


if __name__ == "__main__":
    unittest.main()
