"""Move, resize and remove the named parts of a GLB, as a person does in 3D Focus."""

import json
import math
import struct


def _vector(value, label, low=-10000, high=10000):
    if (not isinstance(value, list) or len(value) != 3
            or any(type(item) not in (int, float) or not low <= item <= high for item in value)):
        raise ValueError(f"{label} must be three numbers between {low} and {high}.")
    return [float(item) for item in value]


def edit_glb(data, changes):
    """Make a new model from node edits."""
    if len(data) < 20 or data[:8] != b"glTF\x02\0\0\0" or data[16:20] != b"JSON":
        raise ValueError("Editing needs a GLB 2.0 model.")
    end = 20 + struct.unpack_from("<I", data, 12)[0]
    scene = json.loads(data[20:end])
    scene.get("extras", {}).pop("hoardParts", None)  # older versions kept a list of the shapes here, now out of date
    nodes = scene["nodes"]
    removed, seen = set(), set()
    for change in changes:
        index = change["node"]
        if (type(index) is not int or not 0 <= index < len(nodes) or index in seen
                or "mesh" not in nodes[index]):
            raise ValueError("A part no longer matches this model. Reopen the card.")
        seen.add(index)
        node = nodes[index]
        if change.get("remove") is True:
            removed.add(index)
            continue
        position = _vector(change["translation"], "Position")
        scale = _vector(change["scale"], "Scale")
        rotation = change["rotation"]
        if (not all(scale) or not isinstance(rotation, list) or len(rotation) != 4
                or not all(type(v) in (float, int) and -1 <= v <= 1 for v in rotation)
                or not math.isclose(sum(v * v for v in rotation), 1, abs_tol=1e-5)):
            raise ValueError("Invalid rotation or scale.")
        node.pop("matrix", None)
        node.update(translation=position, rotation=rotation, scale=scale)

    # GLBs can share meshes, textures, and animation targets. Keep indices
    # stable and detach removed nodes without rewriting unrelated binary chunks.
    if not any("mesh" in node and i not in removed for i, node in enumerate(nodes)):
        raise ValueError("Keep at least one part in the model.")
    for item in scene["scenes"]:
        item["nodes"] = [i for i in item.get("nodes", []) if i not in removed]
    for node in nodes:
        if "children" in node:
            node["children"] = [i for i in node["children"] if i not in removed]
            if not node["children"]:
                del node["children"]
    content = json.dumps(scene, separators=(",", ":"), allow_nan=False).encode()
    content += b" " * (-len(content) % 4)
    return (struct.pack("<4sIII4s", b"glTF", 2, 20 + len(content) + len(data) - end, len(content), b"JSON")
            + content + data[end:])
