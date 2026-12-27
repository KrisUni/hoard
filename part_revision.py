"""Compose static, named GLB parts locally. Never accept changes to unselected nodes."""
from copy import deepcopy
import hashlib
import json
import struct

from draft_review import document, LIMIT
import parts

SUPPORTED = {"KHR_materials_emissive_strength", "KHR_materials_unlit", "KHR_texture_transform"}
UNSUPPORTED = "Part selection requires a flat, static GLB with unique mesh names and embedded resources."


def _source(data):
    doc = document(data)
    if (len(doc.get("scenes", [])) != 1 or len(doc.get("buffers", [])) != 1
            or doc.get("animations") or doc.get("skins") or doc.get("cameras")
            or set(doc.get("extensionsUsed", [])) - SUPPORTED or doc.get("extensionsRequired")
            or any("sparse" in a for a in doc["accessors"])
            or any(p.get("targets") or p.get("extensions") for m in doc["meshes"] for p in m["primitives"])):
        raise ValueError(UNSUPPORTED)
    nodes = doc["nodes"]
    named = {n.get("name"): n for n in nodes}
    if (len(named) != len(nodes) or not all(isinstance(k, str) and k for k in named)
            or sorted(doc["scenes"][0]["nodes"]) != list(range(len(nodes)))
            or any("mesh" not in n or n.get("children") or n.get("extensions") for n in nodes)):
        raise ValueError(UNSUPPORTED)
    start = 20 + struct.unpack_from("<I", data, 12)[0]
    length, kind = struct.unpack_from("<I4s", data, start)
    if kind != b"BIN\0" or length != len(data)-start-8:
        raise ValueError(UNSUPPORTED)
    return doc, named, memoryview(data)[start+8:]


def _compose(original, names, patch=None):
    """Copy reachable resources once per source. Repack offsets so repeated edits do not accumulate dead meshes."""
    sources = [_source(original)]
    if patch is not None:
        sources.append(_source(patch))
    doc, nodes, _ = sources[0]
    selected = set(names)
    if not selected or len(selected) != len(names) or not all(selected <= m.keys() for _, m, _ in sources):
        raise ValueError("Keep the exact selected part names in the GLB.")
    # Hoard-parts GLBs also need their editable source of truth updated.
    base = parts.read_parts(original)
    if base:
        if parts.build_glb(base) != original:
            raise ValueError("The embedded parts are out of date. Use a full-model revision.")
        edits = parts.read_parts(patch) if patch is not None else base
        if not edits or (patch is not None and parts.build_glb(edits) != patch):
            raise ValueError("Return the selected parts in a .parts.json file.")
        changed = {p["name"].strip():p for p in edits["parts"]}
        return parts.build_glb({**base, "parts":[changed[p["name"].strip()] if p["name"].strip() in selected else p
                               for p in base["parts"] if patch is not None or p["name"].strip() in selected]})
    out = {k:deepcopy(doc[k]) for k in ("asset","extras","scenes") if k in doc}
    out.update(scene=0, nodes=[])
    extensions = sorted({k for d,_,_ in sources for k in d.get("extensionsUsed",[])})
    if extensions:
        out["extensionsUsed"] = extensions
    binary, indices, shared = bytearray(), {}, {}

    def copy(src, kind, i):
        if type(i) is not int or i < 0:
            raise ValueError(UNSUPPORTED)
        key = src, kind, i
        if key in indices:
            return indices[key]
        source, _, data = sources[src]
        item = deepcopy(source[kind][i])

        def move(parent, field, target):
            if field in parent:
                parent[field] = copy(src, target, parent[field])

        if kind == "meshes":
            for prim in item["primitives"]:
                move(prim,"indices","accessors")
                move(prim,"material","materials")
                for attr in prim["attributes"]:
                    move(prim["attributes"],attr,"accessors")
        elif kind == "materials":
            for group in (item, item.get("pbrMetallicRoughness",{})):
                for name, ref in group.items():
                    if name.endswith("Texture"):
                        move(ref,"index","textures")
        elif kind == "textures":
            move(item,"source","images")
            move(item,"sampler","samplers")
        elif kind in ("accessors","images"):
            move(item,"bufferView","bufferViews")
        elif kind == "bufferViews":
            offset, length = item.get("byteOffset",0), item["byteLength"]
            if item["buffer"] != 0 or offset < 0 or length <= 0 or offset+length > len(data):
                raise ValueError(UNSUPPORTED)
            item.pop("byteOffset", None)
        result = out.setdefault(kind,[])
        # Reuse a texture shared by the patch and the rest of the model, including its material.
        if kind in ("bufferViews", "images", "textures", "samplers", "materials"):
            digest = hashlib.sha256(data[offset:offset+length]).digest() if kind == "bufferViews" else None
            signature = kind, json.dumps(item, sort_keys=True), digest
            if signature in shared:
                indices[key] = shared[signature]
                return indices[key]
            shared[signature] = len(result)
        if kind == "bufferViews":
            if len(binary)+length > LIMIT:
                raise ValueError("Combined GLB exceeds the draft limit.")
            item["byteOffset"] = len(binary)
            binary.extend(data[offset:offset+length])
            binary.extend(bytes(-len(binary)%4))
        indices[key] = len(result)
        result.append(item)
        return indices[key]

    for name in nodes:
        if patch is None and name not in selected:
            continue
        src = int(patch is not None and name in selected)
        node = deepcopy(sources[src][1][name])
        node["mesh"] = copy(src, "meshes", node["mesh"])
        out["nodes"].append(node)
    if patch is None:
        out["scenes"][0]["nodes"] = list(range(len(out["nodes"])))
    out["buffers"] = [{"byteLength":len(binary)}]
    header = json.dumps(out,separators=(",",":"),allow_nan=False).encode()
    header += b" " * (-len(header)%4)
    if len(header)>16*1024**2 or len(header)+len(binary)+28 > LIMIT:
        raise ValueError("Combined GLB exceeds the draft limit.")
    return (struct.pack("<4sIII4s",b"glTF",2,28+len(header)+len(binary),len(header),b"JSON") +
            header + struct.pack("<I4s",len(binary),b"BIN\0") + binary)


def compose(original, names, patch=None):
    try:
        return _compose(original, names, patch)
    except (KeyError, TypeError, IndexError, AttributeError, OverflowError, RecursionError, struct.error):
        raise ValueError(UNSUPPORTED) from None
