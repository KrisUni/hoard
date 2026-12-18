"""Read-only Blender background inspection. See README.md for invocation."""
import argparse
import json
from pathlib import Path
import sys

import bpy

parser = argparse.ArgumentParser()
parser.add_argument("--stage", type=Path, required=True)
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
stage = args.stage.resolve()
project = (stage / "project").resolve()
current = Path(bpy.data.filepath).resolve()
if not (stage / "stage.json").is_file() or project not in current.parents:
    raise RuntimeError("Open a blend file inside the isolated staging project")
objects = []
for obj in bpy.context.scene.objects:
    item = {"name": obj.name, "type": obj.type, "dimensions": list(obj.dimensions),
            "location": list(obj.location)}
    if obj.type == "MESH":
        item.update(vertices=len(obj.data.vertices), polygons=len(obj.data.polygons),
                    material_slots=len(obj.material_slots), uv_layers=len(obj.data.uv_layers))
    objects.append(item)
import uuid
out = stage / ("blender-check-" + uuid.uuid4().hex + ".json")
out.write_text(json.dumps({"blender": bpy.app.version_string, "file": str(current),
                           "unit_scale": bpy.context.scene.unit_settings.scale_length,
                           "objects": objects}, indent=2))
print("Hoard inspection:", out)
