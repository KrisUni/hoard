import tempfile
import unittest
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


if __name__ == "__main__":
    unittest.main()
