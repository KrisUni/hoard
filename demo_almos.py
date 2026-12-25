"""Almos, one finished character for the demo workspace. The models are light copies of the originals."""
from pathlib import Path

FOLDER = Path(__file__).parent / "examples" / "almos"


def demo_models(workspace):
    """Store real drafts so inspection, edits and exports use the regular paths."""
    models = {}
    for key in ("whitebox", "geometry", "textured", "walk"):
        draft = workspace.upload(f"almos-{key}.glb", (FOLDER / f"{key}.glb").read_bytes())
        draft["preview"] = workspace.upload(f"{key}.png", (FOLDER / f"{key}.png").read_bytes())["url"]
        models[key] = draft
    return models
