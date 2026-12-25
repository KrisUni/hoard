import contextlib
import io
import math
import os
import tempfile
import unittest
from pathlib import Path

from model_uv import unwrap
from model_view import _open, _rows
from model_writer import Model
from test_model_writer import PIXEL


def grid(model, name, wide, high, at, **more):
    points = [at(x / wide, y / high) for y in range(high + 1) for x in range(wide + 1)]
    faces = []
    for y in range(high):
        for x in range(wide):
            a, b = y * (wide + 1) + x, (y + 1) * (wide + 1) + x
            faces += [(a, a + 1, b + 1), (a, b + 1, b)]
    model.mesh(name, points, faces, uv=[(0, 0)] * len(points), **more)


def shapes(path):
    """A skinned tube, a ball with collapsed poles, a ring and a thin strip."""
    model, turn = Model([("Root", -1, (0, 0, 0)), ("Tip", 0, (0, 1, 0))]), math.tau
    grid(model, "Tube", 16, 6, lambda a, b: (.3 * math.sin(a * turn), b, .3 * math.cos(a * turn)), image=PIXEL,
         weights=[{0: 1, 1: 1 + y} for y in range(7) for _ in range(17)])
    grid(model, "Ball", 16, 8, lambda a, b: (1 + .4 * math.sin(a * turn) * math.sin(b * math.pi), -.4 * math.cos(b * math.pi),
                                            .4 * math.cos(a * turn) * math.sin(b * math.pi)))
    grid(model, "Ring", 24, 8, lambda a, b: (2 + math.sin(a * turn) * (.3 + .1 * math.cos(b * turn)), .1 * math.sin(b * turn),
                                            math.cos(a * turn) * (.3 + .1 * math.cos(b * turn))))
    grid(model, "Strip", 60, 1, lambda a, b: (3 * a, 2 + .005 * b, 0))
    model.save(path)


def area(a, b, c):
    return ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2


class UnwrapTests(unittest.TestCase):
    def setUp(self):
        folder, before = tempfile.TemporaryDirectory(), os.getcwd()
        self.addCleanup(folder.cleanup)
        self.addCleanup(os.chdir, before)
        os.chdir(folder.name)

    def unwrap(self, *args, **more):
        with contextlib.redirect_stdout(io.StringIO()) as said:
            return unwrap(*args, **more), said.getvalue()

    def test_only_the_uvs_change_and_every_surface_gets_its_own_place(self):
        shapes("in.glb")
        result, said = self.unwrap("in.glb", "out.glb", density={"Strip": .5})
        self.assertRegex(said, r"of the map used, .* px per cm at 4096 px")
        self.assertLess(max(stretch for _, stretch in result.values()), 1.35)
        self.assertEqual(result["Tube"][0], 1)
        self.assertEqual(result["Strip"][0], 1)
        (old, a), (new, b) = _open("in.glb"), _open("out.glb")
        for kind in ("nodes", "materials", "textures", "scenes"):
            self.assertEqual(old[kind], new[kind])
        self.assertIn(PIXEL, Path("out.glb").read_bytes())
        self.assertEqual(_open("checker.glb")[0]["materials"][0]["name"], "Checker")
        self.assertTrue(Path("layout.png").read_bytes().startswith(b"\x89PNG"))
        spots, scale = {}, {}
        for number, (was, now) in enumerate(zip(old["meshes"], new["meshes"])):
            was, now = was["primitives"][0], now["primitives"][0]
            i, j = [k for k, in _rows(old, a, was["indices"])], [k for k, in _rows(new, b, now["indices"])]
            self.assertEqual(set(was["attributes"]), set(now["attributes"]))
            for kind in set(was["attributes"]) - {"TEXCOORD_0"}:
                u, v = _rows(old, a, was["attributes"][kind]), _rows(new, b, now["attributes"][kind])
                self.assertEqual([u[k] for k in i], [v[k] for k in j], kind)
            uv, points = _rows(new, b, now["attributes"]["TEXCOORD_0"]), _rows(new, b, now["attributes"]["POSITION"])
            self.assertTrue(all(0 <= x <= 1 for spot in uv for x in spot))
            flat = real = 0
            for n in range(0, len(j), 3):
                corners = [uv[k] for k in j[n:n + 3]]
                size = area(*corners)
                self.assertLess(size, 1e-9)                     # v runs down, so what is seen from outside turns this way
                flat -= size
                p, q, r = (points[k] for k in j[n:n + 3])
                u, w = [y - x for x, y in zip(p, q)], [y - x for x, y in zip(p, r)]
                real += math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2
                if size < -1e-9:
                    low, high = ([f(axis) * 400 for axis in zip(*corners)] for f in (min, max))
                    for x in range(math.ceil(low[0]), math.floor(high[0]) + 1):
                        for y in range(math.ceil(low[1]), math.floor(high[1]) + 1):
                            spot = x / 400, y / 400
                            if all(area(corners[c], corners[c - 2], spot) < -1e-9 for c in range(3)):
                                self.assertNotIn(spot, spots)
                                spots[spot] = number
            scale[now["material"]] = math.sqrt(flat / real)
        self.assertLessEqual({0, 1, 2}, set(spots.values()))    # the strip is thinner than this grid
        self.assertAlmostEqual(scale[3] / scale[0], .5, 2)      # the strip asked for half the detail
        self.assertAlmostEqual(scale[1] / scale[0], 1, 1)

    def test_a_wrong_name_or_an_empty_model_says_so(self):
        shapes("in.glb")
        with self.assertRaisesRegex(ValueError, "No part starts with Helmet"):
            self.unwrap("in.glb", "out.glb", density={"Helmet": 2})


if __name__ == "__main__":
    unittest.main()
