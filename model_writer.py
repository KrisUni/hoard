"""Dependency-free GLB writer for a local Hoard build script. Units are metres, glTF Y up.

    model = Model()
    model.mesh("Panel", [(0,0,0),(1,0,0),(0,1,0)], [(0,1,2)], uv=[(0,0),(1,0),(0,1)])
    model.save("output/model.glb")

Normals are smoothed over shared vertices. Split seams and hard edges.
Optional bones are (name, parent index or -1, absolute rest position) in parent-first
order. Weights are a list of {bone index: weight} dictionaries, one per vertex.
"""
import json
import math
from pathlib import Path
import struct


def chunk(kind, data, fill):
    data += fill * (-len(data) % 4)
    return struct.pack("<I4s", len(data), kind) + data


def normals(vertices, faces):
    sums = [[0.,0.,0.] for _ in vertices]
    for tri in faces:
        a,b,c = (vertices[i] for i in tri)
        x,y,z = (v-u for u,v in zip(a,b))
        i,j,k = (v-u for u,v in zip(a,c))
        normal = (y*k-z*j,z*i-x*k,x*j-y*i)
        for index in tri:
            for axis,v in enumerate(normal):
                sums[index][axis] += v
    for v in sums:
        length = math.hypot(*v)
        yield [a/length for a in v] if length else [0,1,0]


class Model:
    def __init__(self, bones=()):
        self.data = bytearray()
        self.doc = dict(asset=dict(version="2.0"), scene=0, scenes=[dict(nodes=[])],
                        nodes=[], meshes=[], materials=[], accessors=[], bufferViews=[])
        self.roots = self.doc["scenes"][0]["nodes"]
        self.bones = list(bones)
        if self.bones:
            inverse = []
            for index,(name,parent,point) in enumerate(self.bones):
                if not name or not -1 <= parent < index:
                    raise ValueError("Provide named bones in parent-first order.")
                origin = [0,0,0] if parent == -1 else self.bones[parent][2]
                children = self.roots if parent == -1 else self.doc["nodes"][parent].setdefault("children",[])
                children.append(index)
                self.doc["nodes"].append(dict(name=name, translation=[a-b for a,b in zip(point,origin)]))
                x,y,z = point
                inverse.append([1,0,0,0, 0,1,0,0, 0,0,1,0, -x,-y,-z,1])
            self.doc["skins"] = [dict(joints=list(range(len(inverse))),
                                      inverseBindMatrices=self._rows(inverse,"MAT4",16))]

    def _view(self, data):
        self.data.extend(bytes(-len(self.data)%4))
        views = self.doc["bufferViews"]
        views.append(dict(buffer=0,byteOffset=len(self.data),byteLength=len(data)))
        self.data.extend(data)
        return len(views)-1

    def _rows(self, rows, kind, n, code="f", bounds=False):
        fmt = struct.Struct("<"+str(n)+code)
        raw = bytearray()
        for row in rows:
            raw.extend(fmt.pack(*row))
        view = self._view(raw)
        entry = dict(bufferView=view,componentType={"f":5126,"I":5125,"H":5123}[code],
                     count=len(raw)//fmt.size,type=kind)
        if bounds:
            entry["min"] = [min(v) for v in zip(*fmt.iter_unpack(raw))]
            entry["max"] = [max(v) for v in zip(*fmt.iter_unpack(raw))]
        self.doc["accessors"].append(entry)
        return len(self.doc["accessors"])-1

    def mesh(self, name, vertices, faces, *, uv=None, image=None, color=(1,1,1,1),
             metallic=0, roughness=.8, weights=None):
        """Use triangle indices, per-vertex UVs and optional PNG or JPEG bytes."""
        vertices, faces = list(vertices), list(faces)
        if (not name or not vertices or not faces or any(len(t)!=3 or min(t)<0 or max(t)>=len(vertices) for t in faces)
                or not all(math.isfinite(x) for v in vertices for x in v)):
            raise ValueError("Provide a named triangle mesh with valid vertex indices.")
        attrs = dict(POSITION=self._rows(vertices,"VEC3",3,bounds=True),
                     NORMAL=self._rows(normals(vertices,faces),"VEC3",3))
        if uv is not None:
            if len(uv) != len(vertices):
                raise ValueError("Supply one UV per vertex.")
            attrs["TEXCOORD_0"] = self._rows(uv,"VEC2",2)
        pbr = dict(baseColorFactor=color,metallicFactor=metallic,roughnessFactor=roughness)
        if image is not None:
            if uv is None or not image.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")):
                raise ValueError("A texture needs UVs and PNG or JPEG bytes.")
            images = self.doc.setdefault("images",[])
            mime = "image/png" if image.startswith(b"\x89") else "image/jpeg"
            images.append(dict(bufferView=self._view(image),mimeType=mime))
            self.doc.setdefault("textures",[]).append(dict(source=len(images)-1))
            pbr["baseColorTexture"] = dict(index=len(images)-1)
        node = dict(name=name,mesh=len(self.doc["meshes"]))
        if weights is not None:
            if len(weights) != len(vertices):
                raise ValueError("Supply weights for every vertex.")
            joints, values = [], []
            for row in weights:
                if not 1 <= len(row) <= 4 or any(not 0<=i<len(self.bones) or not math.isfinite(w) or w<=0 for i,w in row.items()):
                    raise ValueError("Use one to four valid positive bone weights.")
                joints.append(list(row)+[0]*(4-len(row)))
                values.append([w/sum(row.values()) for w in row.values()]+[0]*(4-len(row)))
            attrs["JOINTS_0"] = self._rows(joints,"VEC4",4,"H")
            attrs["WEIGHTS_0"] = self._rows(values,"VEC4",4)
            node["skin"] = 0
        primitive = dict(attributes=attrs, material=len(self.doc["materials"]),
                         indices=self._rows(((i,) for tri in faces for i in tri),"SCALAR",1,"I"))
        self.doc["materials"].append(dict(name=name,pbrMetallicRoughness=pbr))
        self.doc["meshes"].append(dict(name=name,primitives=[primitive]))
        self.roots.append(len(self.doc["nodes"]))
        self.doc["nodes"].append(node)

    def save(self, path):
        if not self.doc["meshes"]:
            raise ValueError("Add a mesh before saving.")
        self.doc["buffers"] = [dict(byteLength=len(self.data))]
        body = chunk(b"JSON",json.dumps(self.doc,allow_nan=False).encode(),b" ")
        body += chunk(b"BIN\0",bytes(self.data),b"\0")
        Path(path).write_bytes(struct.pack("<4sII",b"glTF",2,12+len(body))+body)
