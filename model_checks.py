"""Read bounded, uncompressed GLB geometry without importing it into a DCC."""
from collections import Counter
import hashlib
import math
import struct
from draft_review import document
from model_view import _rows


BUDGET = 10_000_000  # points, normals, UVs, weights and indices that one check reads


class TooLarge(ValueError):
    pass


def inspect(data):
    try:
        return _inspect(data)
    except TooLarge:
        return {"error":f"This GLB is too large for Hoard to check: over {BUDGET:,} vertex values and indices. It is not necessarily broken."}
    except (ValueError, KeyError, TypeError, IndexError, AttributeError, OverflowError, RecursionError, struct.error):
        return {"error":"Could not verify this GLB. Check the mesh or export uncompressed triangles."}


def _open(data):
    return document(data), memoryview(data)[28 + struct.unpack_from("<I", data, 12)[0]:]


def _surface(doc, binary, mesh):
    """Every triangle of a mesh with all the values at its corners. How they are grouped or ordered does not matter."""
    found = Counter()
    for primitive in mesh["primitives"]:
        kinds = tuple(sorted(primitive["attributes"]))
        corners = list(zip(*(_rows(doc, binary, primitive["attributes"][kind]) for kind in kinds)))
        order = [i for i, in _rows(doc, binary, primitive["indices"])] if "indices" in primitive else range(len(corners))
        found.update((kinds, primitive.get("mode", 4), corners[i], corners[j], corners[k])
                     for i, j, k in zip(order[::3], order[1::3], order[2::3], strict=True))
    return found


def materials_only(before, after):
    """What else than its materials changed between two GLB files, as a sentence, or None. Every surface needs a named material."""
    try:
        (old, a), (new, b) = _open(before), _open(after)
        places = [[{**node, "mesh": "mesh" in node} for node in doc["nodes"]] for doc in (old, new)]
        if places[0] != places[1]:
            return "Its parts, their names or their positions changed."
        for was, now in zip(old["nodes"], new["nodes"]):
            if "mesh" not in was:
                continue
            mesh = new["meshes"][now["mesh"]]
            if _surface(old, a, old["meshes"][was["mesh"]]) != _surface(new, b, mesh):
                return f"The shape, normals or UVs of {was.get('name', 'a part')} changed."
            if not all("material" in part and new["materials"][part["material"]].get("name") for part in mesh["primitives"]):
                return f"{was.get('name', 'A part')} has a surface without a named material."
    except (ValueError, KeyError, TypeError, IndexError, AttributeError, struct.error):
        return "Hoard could not compare it with the new model."


def _inspect(data):
    doc = document(data)
    offset = 20 + struct.unpack_from("<I",data,12)[0]
    length, kind = struct.unpack_from("<I4s",data,offset)
    binary = memoryview(data)[offset+8:]
    if kind != b"BIN\0" or length != len(binary):
        raise ValueError()
    budget = BUDGET

    def view(index):
        record = doc["bufferViews"][index]
        start, size = record.get("byteOffset",0), record["byteLength"]
        if min(index,start,size)<0 or start+size>length or record["buffer"]!=0:
            raise ValueError()
        return binary[start:start+size],record.get("byteStride")

    def read(index, expected):
        nonlocal budget
        a = doc["accessors"][index]
        budget -= a["count"]
        if index<0 or "sparse" in a or a["type"]!=expected or a["count"]<=0:
            raise ValueError()
        if budget<0:
            raise TooLarge()
        buf,stride = view(a["bufferView"])
        code = {5121:"B",5123:"H",5125:"I",5126:"f"}[a["componentType"]]
        fmt = struct.Struct("<"+str({"SCALAR":1,"VEC3":3,"VEC2":2,"VEC4":4}[expected])+code)
        stride = stride or fmt.size
        start = a.get("byteOffset",0)
        if stride<fmt.size or start<0:
            raise ValueError()
        for i in range(a["count"]):
            row = fmt.unpack_from(buf,start+i*stride)
            if code=="f" and not all(map(math.isfinite,row)):
                raise ValueError()
            if a.get("normalized") and code in ("B","H"):
                row = tuple(v/(255 if code=="B" else 65535) for v in row)
            yield row

    def image_size(index):
        raw,_ = view(doc["images"][index]["bufferView"])
        if raw[:8] == b"\x89PNG\r\n\x1a\n" and raw[12:16]==b"IHDR":
            return struct.unpack_from(">II",raw,16)
        if raw[:2] == b"\xff\xd8":
            pos = 2
            while pos+9 <= len(raw) and raw[pos]==255:
                if raw[pos+1] in (192,193,194):
                    h,w = struct.unpack_from(">HH",raw,pos+5)
                    return w,h
                pos += 2+struct.unpack_from(">H",raw,pos+2)[0]
        raise ValueError()

    nodes = doc.get("nodes",[])
    objects = [node for node in nodes if "mesh" in node]
    names = [node.get("name","") for node in objects]
    scale_height = None
    local_sizes = {}
    sizes = {}
    geometry = hashlib.sha256()
    bones = set()
    triangles = boundaries = winding = overlaps = 0
    uv = materials = weighted = True
    textured, plain = False, set()
    outside = False
    for node in objects:
        mesh = doc["meshes"][node["mesh"]]
        geometry.update(repr([node.get(k) for k in ("matrix","translation","rotation","scale")]).encode())
        joints = doc["skins"][node["skin"]]["joints"] if "skin" in node else []
        bones.update(nodes[i].get("name","") for i in joints)
        low, high = [math.inf]*3, [-math.inf]*3
        edges, islands = Counter(),set()
        for primitive in mesh["primitives"]:
            attrs = primitive["attributes"]
            if primitive.get("mode",4)!=4:
                raise ValueError()
            points = list(read(attrs["POSITION"],"VEC3"))
            for axis in range(3):
                low[axis] = min(low[axis],min(p[axis] for p in points))
                high[axis] = max(high[axis],max(p[axis] for p in points))
            indices = ([i for i, in read(primitive["indices"],"SCALAR")]
                       if "indices" in primitive else range(len(points)))
            if len(indices)%3:
                raise ValueError()
            triangles += len(indices)//3
            if triangles > 1000000:
                raise ValueError()
            coords = list(read(attrs["TEXCOORD_0"],"VEC2")) if "TEXCOORD_0" in attrs else []
            uv &= len(coords)==len(points)
            outside |= any(min(t)<-.00001 or max(t)>1.00001 for t in coords)
            if not joints or not {"JOINTS_0","WEIGHTS_0"} <= attrs.keys():
                weighted = False
            else:
                ids = read(attrs["JOINTS_0"],"VEC4")
                weights = read(attrs["WEIGHTS_0"],"VEC4")
                for vertex, row, values in zip(points, ids, weights, strict=True):
                    weighted &= max(row)<len(joints) and min(values)>=0 and abs(sum(values)-1)<.01
            material = doc["materials"][primitive["material"]] if "material" in primitive else None
            materials &= material is not None
            pbr = (material or {}).get("pbrMetallicRoughness",{})
            maps = [ref for d in (pbr,material or {}) for key,ref in d.items() if key.endswith("Texture")]
            textured |= bool(maps)
            if material and not maps:
                plain.add(material.get("name","")[:120])
            for ref in maps:
                source = doc["textures"][ref["index"]]["source"]
                if source not in sizes:
                    sizes[source] = image_size(source)
            for i in range(0,len(indices),3):
                tri = indices[i:i+3]
                a,b,c = (points[k] for k in tri)
                geometry.update(struct.pack("<9f",*a,*b,*c))
                for u,v in ((a,b),(b,c),(c,a)):
                    edges[u,v] += 1
                if coords:
                    face = tuple(sorted(coords[k] for k in tri))
                    overlaps += face in islands
                    islands.add(face)
        name = node.get("name","")[:120]
        if "matrix" not in node and len(local_sizes)<500:
            dims = [round(abs((high[i]-low[i])*node.get("scale",[1,1,1])[i]),4) for i in range(3)]
            local_sizes[name] = dims
            if "1.8m" in name.lower().replace(" ","").replace(",","."):
                scale_height = dims[1]
        for (u,v),count in edges.items():
            reverse = edges[v,u]
            boundaries += count+reverse == 1
            winding += count > 1 or u==v
    if not triangles:
        raise ValueError()
    return dict(triangles=triangles,scaleHeight=scale_height,localSizes=local_sizes,geometry=geometry.hexdigest(),parts=len(names),
                named=all(names) and len(set(names))==len(names),names=[n[:120] for n in names[:500]],
                openEdges=boundaries,winding=winding,uv=uv,uvOutside=outside,stackedFaces=overlaps,
                materials=materials,materialCount=len(doc.get("materials",[])),textured=textured,
                untextured=sorted(plain)[:100],
                images=[list(size) for size in list(sizes.values())[:100]],textureBytes=sum(w*h*4 for w,h in sizes.values()),
                weighted=weighted,bones=sorted(bones)[:500],
                clips=[clip.get("name","")[:120] for clip in doc.get("animations",[])[:100]])
