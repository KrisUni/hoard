"""Small GLB models of named boxes, for tests."""

from pathlib import Path
import tempfile

from model_writer import Model

CORNERS = [(x, y, z) for x in (-.5, .5) for y in (-.5, .5) for z in (-.5, .5)]
FACES = [(0, 1, 3), (0, 3, 2), (4, 6, 7), (4, 7, 5), (0, 4, 5), (0, 5, 1),
         (2, 3, 7), (2, 7, 6), (0, 2, 6), (0, 6, 4), (1, 5, 7), (1, 7, 3)]


def boxes(**sizes):
    """One box per name, around the origin: boxes(Deck=(6, .4, 2)). Metres, Y up."""
    model = Model()
    for name, size in sizes.items():
        model.mesh(name, [[c * s for c, s in zip(corner, size)] for corner in CORNERS], FACES)
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "boxes.glb"
        model.save(path)
        return path.read_bytes()
