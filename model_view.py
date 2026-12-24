"""Pictures of a GLB for a local Hoard build script, so an agent can look at its own model. Standard library only.

    render("output/model.glb", "view.png")                          # front, three-quarter, side and back
    render("output/model.glb", "head.png", focus=["Helmet", "Visor"])  # the same views, close up on these parts

A front view looks at the side that faces +Z. Views have no perspective, so sizes compare between pictures.
Red faces are inside out. A model with PNG normal, roughness, metal or occlusion maps is lit with them: a key light from
the upper left and a bright sky, so gloss, relief and wear show. Any other model gets plain shading. JPEG maps are not
shown, so check with PNG maps. The first picture of a script reads the maps, about 7 seconds for each 4096 px map.
"""
from functools import lru_cache
import json
import math
from pathlib import Path
import struct
import zlib

VIEWS = (0, 40, 90, 180)  # degrees around the model, from the front
WIDTH, HEIGHT = 400, 600
BACKGROUND = (112, 116, 122)
INSIDE_OUT = (220, 40, 40)
FORMATS = {5121: "B", 5123: "H", 5125: "I", 5126: "f"}
SIZES = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def _open(path):
    data = Path(path).read_bytes()
    if data[:4] != b"glTF":
        raise ValueError(f"{path} is not a GLB file.")
    length = struct.unpack_from("<I", data, 12)[0]
    doc, binary = json.loads(data[20:20 + length]), memoryview(data)[28 + length:]
    if "KHR_draco_mesh_compression" in doc.get("extensionsRequired", []):
        raise ValueError("Save the model without compression to look at it.")
    return doc, binary


def _rows(doc, binary, index):
    entry = doc["accessors"][index]
    view = doc["bufferViews"][entry["bufferView"]]
    row = struct.Struct(f"<{SIZES[entry['type']]}{FORMATS[entry['componentType']]}")
    start = view.get("byteOffset", 0) + entry.get("byteOffset", 0)
    step = view.get("byteStride") or row.size
    return [row.unpack_from(binary, start + i * step) for i in range(entry["count"])]


def _matrix(node):
    """Rows of a 3 x 4 matrix."""
    if "matrix" in node:
        m = node["matrix"]
        return [[m[row], m[row + 4], m[row + 8], m[row + 12]] for row in range(3)]
    x, y, z, w = node.get("rotation", (0, 0, 0, 1))
    a, b, c = node.get("scale", (1, 1, 1))
    tx, ty, tz = node.get("translation", (0, 0, 0))
    return [[(1 - 2 * (y * y + z * z)) * a, 2 * (x * y - z * w) * b, 2 * (x * z + y * w) * c, tx],
            [2 * (x * y + z * w) * a, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z - x * w) * c, ty],
            [2 * (x * z - y * w) * a, 2 * (y * z + x * w) * b, (1 - 2 * (x * x + y * y)) * c, tz]]


def _place(m, point):
    x, y, z = point
    return tuple(a * x + b * y + c * z + d for a, b, c, d in m)


def _join(m, n):
    columns = [[n[row][column] for row in range(3)] for column in range(4)]
    return [[sum(a * b for a, b in zip(row, column)) + (row[3] if i == 3 else 0) for i, column in enumerate(columns)]
            for row in m]


@lru_cache(maxsize=12)  # one script often takes several close-ups of the same maps
def _png(data):
    """(width, height, bytes per pixel, pixels) of an ordinary 8-bit PNG, or None for any other picture."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    width, height, depth, kind, _, _, interlaced = struct.unpack_from(">IIBBBBB", data, 16)
    if depth != 8 or kind not in (0, 2, 4, 6) or interlaced:
        return None
    n = {0: 1, 2: 3, 4: 2, 6: 4}[kind]
    packed, at = b"", 8
    while at < len(data):
        length, name = struct.unpack_from(">I4s", data, at)
        if name == b"IDAT":
            packed += data[at + 8:at + 8 + length]
        at += 12 + length
    raw, size, pixels, above = zlib.decompress(packed), width * n, bytearray(), bytes(width * n)
    for start in range(0, height * (size + 1), size + 1):
        rule, line = raw[start], bytearray(raw[start + 1:start + 1 + size])
        if rule == 1:
            for i in range(n, size):
                line[i] = (line[i] + line[i - n]) & 255
        elif rule == 2:
            line = bytearray([(a + b) & 255 for a, b in zip(line, above)])
        elif rule == 3:
            for i in range(size):
                line[i] = (line[i] + ((line[i - n] if i >= n else 0) + above[i]) // 2) & 255
        elif rule == 4:
            for i in range(size):
                a, b, c = (line[i - n], above[i], above[i - n]) if i >= n else (0, above[i], 0)
                p, q, r = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                line[i] = (line[i] + (a if p <= q and p <= r else b if q <= r else c)) & 255
        pixels += line
        above = line
    return width, height, n, bytes(pixels)


def _parts(doc, binary):
    """[(name, triangles)], each triangle as three world points, their normals and UVs or None, and its material number."""
    nodes, found = doc.get("nodes", []), []
    queue = [(index, None) for index in doc["scenes"][doc.get("scene", 0)]["nodes"]]
    for index, above in queue:
        node = nodes[index]
        place = _join(above, _matrix(node)) if above else _matrix(node)
        queue += [(child, place) for child in node.get("children", [])]
        if "mesh" not in node:
            continue
        # The rest pose of a skinned mesh is its own points. Its node does not move it.
        m = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]] if "skin" in node else place
        (a, b, c, _), (d, e, f, _), (g, h, i, _) = m
        mirrored = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) < 0
        turned = [row[:3] + [0] for row in m]
        triangles = []
        for primitive in doc["meshes"][node["mesh"]]["primitives"]:
            attributes = primitive["attributes"]
            points = [_place(m, point) for point in _rows(doc, binary, attributes["POSITION"])]
            uvs = _rows(doc, binary, attributes["TEXCOORD_0"]) if "TEXCOORD_0" in attributes else None
            normals = None
            if "NORMAL" in attributes:
                normals = [_place(turned, normal) for normal in _rows(doc, binary, attributes["NORMAL"])]
            order = ([i for i, in _rows(doc, binary, primitive["indices"])] if "indices" in primitive
                     else range(len(points)))
            for i, j, k in zip(order[::3], order[1::3], order[2::3]):
                if mirrored:
                    j, k = k, j
                triangles.append(((points[i], points[j], points[k]), normals and (normals[i], normals[j], normals[k]),
                                  uvs and (uvs[i], uvs[j], uvs[k]), primitive.get("material")))
        found.append((node.get("name", ""), triangles))
    return found


def _materials(doc, binary):
    """Material number -> (color, color map or None, seen from both sides, surface). The surface is None in a model
    without other maps, else (normal map, its scale, roughness and metal map, roughness, metal, occlusion map, its strength)."""
    def picture(info):
        source = doc["textures"][info["index"]].get("source") if info else None
        if source is None:
            return None
        view = doc["bufferViews"][doc["images"][source]["bufferView"]]
        start = view.get("byteOffset", 0)
        return _png(bytes(binary[start:start + view["byteLength"]]))

    found, lit = {None: ((205, 205, 205), None, False, (None, 1, None, .8, 0, None, 1))}, False
    for index, material in enumerate(doc.get("materials", [])):
        pbr = material.get("pbrMetallicRoughness", {})
        color = [255 * min(1, max(0, v)) ** (1 / 2.2) for v in pbr.get("baseColorFactor", (1, 1, 1, 1))[:3]]
        bumps, gloss, shadow = material.get("normalTexture"), pbr.get("metallicRoughnessTexture"), material.get("occlusionTexture")
        normal, orm, occlusion = picture(bumps), picture(gloss), picture(shadow)
        rough, metal = pbr.get("roughnessFactor", 1), pbr.get("metallicFactor", 1)
        if gloss and not orm:  # its factors only make sense together with the map
            rough, metal = .8, 0
        lit = lit or bool(normal or orm or occlusion)
        found[index] = (color, picture(pbr.get("baseColorTexture")), material.get("doubleSided", False),
                        (normal, (bumps or {}).get("scale", 1), orm, rough, metal, occlusion, (shadow or {}).get("strength", 1)))
    return found if lit else {index: (*values[:3], None) for index, values in found.items()}


def _texel(texture, u, v):
    width, height, n, data = texture
    at = (int(v % 1 * height) % height * width + int(u % 1 * width) % width) * n
    return data[at:at + 3] if n > 2 else data[at:at + 1] * 3


def _unit(x, y, z):
    length = math.sqrt(x * x + y * y + z * z) or 1
    return x / length, y / length, z / length


def _tangents(points, uvs):
    """The directions on a triangle in which its normal map runs right and up."""
    (ax, ay, az), (bx, by, bz), (cx, cy, cz) = points
    (au, av), (bu, bv), (cu, cv) = uvs
    s, t, p, q = bu - au, bv - av, cu - au, cv - av
    side = 1 if s * q - p * t > 0 else -1
    right = [side * (q * (b - a) - t * (c - a)) for a, b, c in ((ax, bx, cx), (ay, by, cy), (az, bz, cz))]
    up = [side * (p * (b - a) - s * (c - a)) for a, b, c in ((ax, bx, cx), (ay, by, cy), (az, bz, cz))]
    return _unit(*right), _unit(*up)


def _lit(base, normal, eye, light, rough, metal, shadow):
    """The color of one point, 0 to 255: soft light from the sky, one key light and what the surface mirrors of both."""
    nx, ny, nz = normal
    facing = max(.05, nx * eye[0] + ny * eye[1] + nz * eye[2])
    key = max(0, nx * light[0] + ny * light[1] + nz * light[2])
    hx, hy, hz = _unit(*(a + b for a, b in zip(eye, light)))
    a2 = max(.08, rough) ** 4
    spread = max(0, nx * hx + ny * hy + nz * hz) ** 2 * (a2 - 1) + 1
    k = (rough + 1) ** 2 / 8
    glint = a2 / (4 * spread * spread * (facing * (1 - k) + k) * (key * (1 - k) + k)) * key
    # A mirrored horizon: sharp on polished metal, a soft gradient on rough metal.
    sky = min(1, max(0, .5 + (2 * facing * ny - eye[1]) / (.3 + 2 * rough)))
    mirrored = (.06 + .8 * sky * sky * (3 - 2 * sky)) * shadow
    edge = (1 - facing) ** 5 * (1 - rough)
    color = []
    for value in base:
        value = (value / 255) ** 2.2
        shine = .04 + (value - .04) * metal
        shine += (1 - shine) * edge
        light_out = value * (1 - metal) * (.75 * key + (.22 + .12 * ny) * shadow) + shine * (glint + mirrored)
        color.append(int(255 * min(1, light_out) ** (1 / 2.2)))
    return color


def _draw(picture, left, stride, parts, materials, angle, box):
    turn = math.radians(angle)
    sin, cos = math.sin(turn), math.cos(turn)
    low, high = box
    middle = [(a + b) / 2 for a, b in zip(low, high)]
    # One scale for every view, so the model does not change size between them.
    scale = min((WIDTH - 24) / (math.hypot(high[0] - low[0], high[2] - low[2]) or 1),
                (HEIGHT - 24) / (high[1] - low[1] or 1))
    light, eye = (-.4 * cos + .65 * sin, .65, .4 * sin + .65 * cos), (sin, 0, cos)
    depth = [-math.inf] * (WIDTH * HEIGHT)
    for _, triangles in parts:
        for points, normals, uvs, number in triangles:
            (ax, ay, az), (bx, by, bz), (cx, cy, cz) = [
                (WIDTH / 2 + ((x - middle[0]) * cos - (z - middle[2]) * sin) * scale, HEIGHT / 2 - (y - middle[1]) * scale,
                 (x - middle[0]) * sin + (z - middle[2]) * cos) for x, y, z in points]
            area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
            x1, x2 = max(0, math.ceil(min(ax, bx, cx) - .5)), min(WIDTH - 1, math.floor(max(ax, bx, cx) - .5))
            y1, y2 = max(0, math.ceil(min(ay, by, cy) - .5)), min(HEIGHT - 1, math.floor(max(ay, by, cy) - .5))
            if not area or x1 > x2 or y1 > y2:
                continue
            color, texture, both, surface = materials[number]
            back = area > 0  # y runs down in a picture
            if back and not both:
                color, texture, surface = INSIDE_OUT, None, None
            if not normals:
                (px, py, pz), (qx, qy, qz), (rx, ry, rz) = points
                ux, uy, uz, vx, vy, vz = qx - px, qy - py, qz - pz, rx - px, ry - py, rz - pz
                normals = [(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)] * 3
            la, lb, lc = [.3 + .7 * max(0, (-1 if back else 1) * (nx * light[0] + ny * light[1] + nz * light[2])
                                        / (math.sqrt(nx * nx + ny * ny + nz * nz) or 1)) for nx, ny, nz in normals]
            if surface:
                bumps, bump_scale, orm, rough, metal, occlusion, strength = surface
                if bumps and uvs:
                    right, up = _tangents(points, uvs)
            for y in range(y1, y2 + 1):
                for x in range(x1, x2 + 1):
                    b = ((x + .5 - ax) * (cy - ay) - (y + .5 - ay) * (cx - ax)) / area
                    c = ((bx - ax) * (y + .5 - ay) - (by - ay) * (x + .5 - ax)) / area
                    if b < 0 or c < 0 or b + c > 1:
                        continue
                    z = az + b * (bz - az) + c * (cz - az)
                    if z <= depth[y * WIDTH + x]:
                        continue
                    depth[y * WIDTH + x] = z
                    if uvs:
                        u, v = (p + b * (q - p) + c * (r - p) for p, q, r in zip(*uvs))
                    found = _texel(texture, u, v) if texture and uvs else (255, 255, 255)
                    at = (y * stride + left + x) * 3
                    if not surface:
                        shade = la + b * (lb - la) + c * (lc - la)
                        picture[at:at + 3] = [min(255, int(f * shade * t / 255)) for f, t in zip(color, found)]
                        continue
                    normal = _unit(*(p + b * (q - p) + c * (r - p) for p, q, r in zip(*normals)))
                    if bumps and uvs:
                        i, j, k = (t / 127.5 - 1 for t in _texel(bumps, u, v))
                        normal = _unit(*(bump_scale * (i * p + j * q) + k * r for p, q, r in zip(right, up, normal)))
                    if back:
                        normal = [-value for value in normal]
                    _, g, m = _texel(orm, u, v) if orm and uvs else (0, 255, 255)
                    dark = _texel(occlusion, u, v)[0] / 255 if occlusion and uvs else 1
                    picture[at:at + 3] = _lit([f * t / 255 for f, t in zip(color, found)], normal, eye, light,
                                              rough * g / 255, metal * m / 255, 1 + strength * (dark - 1))


def render(path, picture, focus=()):
    doc, binary = _open(path)
    parts = _parts(doc, binary)
    names = [name for name, _ in parts]
    unknown = [name for name in focus if name not in names]
    if unknown:
        raise ValueError(f"No part named {', '.join(unknown)}. This model has: {', '.join(names)}.")
    corners = [point for name, triangles in parts if not focus or name in focus
               for points, *_ in triangles for point in points]
    if not corners:
        raise ValueError("This model has no triangles to look at.")
    box = [min(axis) for axis in zip(*corners)], [max(axis) for axis in zip(*corners)]
    stride = WIDTH * len(VIEWS)
    pixels = bytearray(bytes(BACKGROUND) * (stride * HEIGHT))
    materials = _materials(doc, binary)
    for index, angle in enumerate(VIEWS):
        _draw(pixels, index * WIDTH, stride, parts, materials, angle, box)
    lines = b"".join(b"\0" + pixels[row:row + stride * 3] for row in range(0, len(pixels), stride * 3))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    Path(picture).write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", stride, HEIGHT, 8, 2, 0, 0, 0))
                              + chunk(b"IDAT", zlib.compress(lines)) + chunk(b"IEND", b""))
