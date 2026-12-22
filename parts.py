"""Build a GLB from a list of named parts, and read the list back from a GLB that Hoard built.

Agents write this list instead of a binary model. The list travels inside the GLB, so a later
step or a redo starts from the same named parts. Positions are metres, Z up, as in Blender.
"""

import json
import math
import struct

FORMAT = "hoard-parts-v1"
SUFFIX = ".parts.json"
MAX_PARTS = 2000
MAX_VERTICES = 60000
SIDES = 20
GUIDE = (
    "For a 3D draft, write one file named output/<short-title>.parts.json and Hoard builds the GLB from it. "
    'Format: {"format": "hoard-parts-v1", "parts": [{"name": "Arch left", "shape": "box", "position": [x, y, z], '
    '"size": [x, y, z], "rotation": [x, y, z], "color": "#8a8f8c", "roughness": 0.9, "metallic": 0}]}. '
    "Units are metres, Z is up, position is the centre of the part, size is its full extent and rotation is XYZ "
    "degrees. Shapes are box, cylinder, cone (both along Z), sphere, wedge (a box whose top slopes down to zero "
    'towards +X) and mesh. A mesh replaces size with "vertices": [[x, y, z], ...] relative to position and '
    '"faces": [[0, 1, 2], ...] wound counter-clockwise seen from outside. '
    "Give every part a unique, meaningful name. "
    "An input with a parts file was built this way: read that file, keep the names, and change only what is asked. "
    "If that input says editsApplied, the proposed transforms of its 3D review are already in the file: keep them and do not apply them again."
)


def _vector(value, label, low=-10000, high=10000):
    if (not isinstance(value, list) or len(value) != 3
            or any(type(item) not in (int, float) or not low <= item <= high for item in value)):
        raise ValueError(f"{label} must be three numbers between {low} and {high}.")
    return [float(item) for item in value]


def _unit(part, key, default, name):
    value = part.get(key, default)
    if type(value) not in (int, float) or not 0 <= value <= 1:
        raise ValueError(f"{name}: {key} must be between 0 and 1.")
    return float(value)


def _color(value, name):
    if not isinstance(value, str) or len(value) != 7 or value[0] != "#":
        raise ValueError(f"{name}: color must look like #8a8f8c.")
    try:
        channels = [int(value[index:index + 2], 16) / 255 for index in (1, 3, 5)]
    except ValueError:
        raise ValueError(f"{name}: color must look like #8a8f8c.") from None
    return [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in channels] + [1.0]


def _prism(bottom, top):
    count = len(bottom)
    sides = [[i, (i + 1) % count, count + (i + 1) % count, count + i] for i in range(count)]
    return bottom + top, [list(range(count))[::-1], list(range(count, 2 * count)), *sides]


def _shape(part, name):
    kind = part.get("shape", "box")
    if kind == "mesh":
        vertices, faces = part.get("vertices"), part.get("faces")
        if not isinstance(vertices, list) or not isinstance(faces, list) or not vertices or not faces:
            raise ValueError(f"{name}: a mesh needs vertices and faces.")
        vertices = [_vector(vertex, f"{name}: each vertex") for vertex in vertices]
        for face in faces:
            if (not isinstance(face, list) or len(face) < 3
                    or any(type(index) is not int or not 0 <= index < len(vertices) for index in face)):
                raise ValueError(f"{name}: each face needs three or more valid vertex numbers.")
        return vertices, faces
    x, y, z = (extent / 2 for extent in _vector(part.get("size"), f"{name}: size", .001))
    corners = [(-x, -y), (x, -y), (x, y), (-x, y)]
    ring = [(math.cos(2 * math.pi * i / SIDES) * x, math.sin(2 * math.pi * i / SIDES) * y) for i in range(SIDES)]
    if kind == "box":
        return _prism([[a, b, -z] for a, b in corners], [[a, b, z] for a, b in corners])
    if kind == "cylinder":
        return _prism([[a, b, -z] for a, b in ring], [[a, b, z] for a, b in ring])
    if kind == "cone":
        return ([[a, b, -z] for a, b in ring] + [[0, 0, z]],
                [list(range(SIDES))[::-1], *([i, (i + 1) % SIDES, SIDES] for i in range(SIDES))])
    if kind == "wedge":
        return ([[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z], [-x, -y, z], [-x, y, z]],
                [[3, 2, 1, 0], [0, 1, 4], [2, 3, 5], [1, 2, 5, 4], [3, 0, 4, 5]])
    if kind == "sphere":
        rows = SIDES // 2
        vertices = [[0, 0, -z]]
        for row in range(1, rows):
            angle = math.pi * row / rows
            vertices += [[a * math.sin(angle), b * math.sin(angle), -z * math.cos(angle)] for a, b in ring]
        vertices.append([0, 0, z])
        last, start = len(vertices) - 1, len(vertices) - 1 - SIDES
        faces = [[0, 1 + (i + 1) % SIDES, 1 + i] for i in range(SIDES)]
        for row in range(rows - 2):
            low, high = 1 + row * SIDES, 1 + (row + 1) * SIDES
            faces += [[low + i, low + (i + 1) % SIDES, high + (i + 1) % SIDES, high + i] for i in range(SIDES)]
        return vertices, faces + [[start + i, start + (i + 1) % SIDES, last] for i in range(SIDES)]
    raise ValueError(f"{name}: unknown shape {str(kind)[:40]!r}.")


def _flat(vertices, faces, shape=None):
    """Smooth curved sides, retaining flat end caps and crisp planar faces."""
    if shape in ("sphere","cylinder","cone"):
        scale = [max(abs(v[i]) for v in vertices) for i in range(3)]
    positions, normals = [], []
    for face in faces:
        a = vertices[face[0]]
        for second, third in zip(face[1:], face[2:]):
            b, c = vertices[second], vertices[third]
            u, v = [b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)]
            normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
            length = math.sqrt(sum(item * item for item in normal))
            if length < 1e-12:
                continue
            # glTF is Y-up: (x, y, z) becomes (x, z, -y).
            positions += [(p[0], p[2], -p[1]) for p in (a, b, c)]
            for point in (a,b,c):
                x,y,z = normal
                if shape == "sphere":
                    x,y,z = [point[i] / scale[i]**2 for i in range(3)]
                elif shape in ("cylinder","cone") and (x or y) and (point[0] or point[1]):
                    x,y = point[0]/scale[0]**2, point[1]/scale[1]**2
                    z = .5/scale[2] if shape == "cone" else 0
                size = math.hypot(x,y,z)
                normals.append((x/size,z/size,-y/size))
    return positions, normals


def _quaternion(degrees):
    (sx, cx), (sy, cy), (sz, cz) = ((math.sin(math.radians(d) / 2), math.cos(math.radians(d) / 2)) for d in degrees)
    x, y, z = sx * cy * cz - cx * sy * sz, cx * sy * cz + sx * cy * sz, cx * cy * sz - sx * sy * cz
    return [x, z, -y, cx * cy * cz + sx * sy * sz]


def build_glb(document):
    """Return GLB bytes for a parts list, or raise ValueError naming the part that is wrong."""
    if not isinstance(document, dict) or document.get("format") != FORMAT:
        raise ValueError(f"The parts file must use the {FORMAT} format.")
    parts = document.get("parts")
    if not isinstance(parts, list) or not 1 <= len(parts) <= MAX_PARTS:
        raise ValueError(f"A parts file needs 1 to {MAX_PARTS} parts.")
    nodes, meshes, materials, views, accessors, binary, names, total = [], [], [], [], [], bytearray(), set(), 0
    for part in parts:
        name = part.get("name").strip() if isinstance(part, dict) and isinstance(part.get("name"), str) else ""
        if not name or len(name) > 120 or name in names:
            raise ValueError(f"Every part needs its own name of up to 120 characters ({name[:40] or 'missing'}).")
        names.add(name)
        positions, normals = _flat(*_shape(part, name), part.get("shape"))
        total += len(positions)
        if not positions or total > MAX_VERTICES * 3:
            raise ValueError(f"{name}: no visible faces." if not positions else "The parts file has too many faces.")
        x, y, z = _vector(part.get("position", [0, 0, 0]), f"{name}: position")
        material = {"pbrMetallicRoughness": {"baseColorFactor": _color(part.get("color", "#a9b5b2"), name),
                    "roughnessFactor": _unit(part, "roughness", .9, name), "metallicFactor": _unit(part, "metallic", 0, name)}}
        if material not in materials:
            materials.append(material)
        first = len(accessors)
        for rows, bounds in ((positions, True), (normals, False)):
            data = b"".join(struct.pack("<3f", *row) for row in rows)
            views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data), "target": 34962})
            # Bounds must match the stored 32-bit values exactly.
            stored = list(struct.iter_unpack("<3f", data))
            accessors.append({"bufferView": len(views) - 1, "componentType": 5126, "count": len(rows), "type": "VEC3",
                              **({"min": [min(axis) for axis in zip(*stored)], "max": [max(axis) for axis in zip(*stored)]}
                                 if bounds else {})})
            binary += data
        meshes.append({"name": name, "primitives": [{"attributes": {"POSITION": first, "NORMAL": first + 1},
                                                     "material": materials.index(material)}]})
        nodes.append({"name": name, "mesh": len(meshes) - 1, "translation": [x, z, -y], "extras": {"name": name},
                      "rotation": _quaternion(_vector(part.get("rotation", [0, 0, 0]), f"{name}: rotation"))})
    content = json.dumps({
        "asset": {"version": "2.0", "generator": "Hoard parts"}, "extras": {"hoardParts": document},
        "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": meshes,
        "materials": materials, "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(binary)}],
    }, separators=(",", ":"), allow_nan=False).encode()
    content += b" " * (-len(content) % 4)
    return (struct.pack("<4sII", b"glTF", 2, 28 + len(content) + len(binary))
            + struct.pack("<I4s", len(content), b"JSON") + content
            + struct.pack("<I4s", len(binary), b"BIN\0") + bytes(binary))


def apply_edits(document, transforms):
    """The parts list with a person's 3D Focus edits in it. Edits are final positions, so a repeat changes nothing."""
    document = json.loads(json.dumps(document))
    named = {part["name"].strip(): part for part in document["parts"]}
    for edit in transforms:
        part, proposed = named.get(edit.get("object")), edit["proposed"]
        if part is None or "euler" not in proposed:
            raise ValueError(f"A 3D edit of {str(edit.get('object'))[:80]} does not match this model. Save the 3D review again.")
        part["position"], part["rotation"] = proposed["location"], proposed["euler"]
        scale = proposed["scale"]
        if part.get("shape") == "mesh":
            part["vertices"] = [[value * factor for value, factor in zip(vertex, scale)] for vertex in part["vertices"]]
        else:
            part["size"] = [abs(value * factor) for value, factor in zip(part["size"], scale)]
    return document


def read_parts(data):
    """The parts list stored in a GLB that Hoard built, or None for any other file."""
    if len(data) < 20 or data[:4] != b"glTF" or data[16:20] != b"JSON":
        return None
    try:
        size = struct.unpack("<I", data[12:16])[0]
        document = json.loads(data[20:20 + size])["extras"]["hoardParts"]
    except (ValueError, KeyError, TypeError):
        return None
    return document if isinstance(document, dict) and document.get("format") == FORMAT else None


def edit_glb(data, changes):
    """Make a new model from node edits, keeping the agent's parts and the visible geometry in sync."""
    if len(data) < 20 or data[:8] != b"glTF\x02\0\0\0" or data[16:20] != b"JSON":
        raise ValueError("Editing needs a GLB 2.0 model.")
    end = 20 + struct.unpack_from("<I", data, 12)[0]
    scene = json.loads(data[20:end])
    nodes = scene["nodes"]
    document = scene.get("extras", {}).get("hoardParts")
    if document and document.get("format") != FORMAT:
        document = None
    removed, moved, seen = set(), [], set()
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
        if document:
            if min(scale) <= 0:
                raise ValueError("Hoard parts need a positive scale on each axis.")
            moved.append({"object": node["name"], "proposed": {
                "location": [position[0], -position[2], position[1]],
                "euler": _vector(change["euler"], "Rotation"),
                "scale": [scale[0], scale[2], scale[1]]}})
        else:
            node.pop("matrix", None)
            node.update(translation=position, rotation=rotation, scale=scale)

    if document:
        if (len(document["parts"]) != len(nodes)
                or any(part["name"].strip() != node["name"] for part, node in zip(document["parts"], nodes))):
            raise ValueError("The embedded parts do not match the model.")
        document["parts"] = [part for i, part in enumerate(document["parts"]) if i not in removed]
        return build_glb(apply_edits(document, moved))

    # Imported GLBs can share meshes, textures, and animation targets. Keep indices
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
