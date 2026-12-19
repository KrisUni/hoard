"""Blender background recipe: GLB preview, thumbnail, orthographic views and a report.

Hoard runs this with --factory-startup and --disable-autoexec in a private folder that
holds a copy of the source. Scripts embedded in a .blend file never run. The script
reads settings.json and writes preview.glb, thumb.png, front.png, side.png, top.png and
report.json beside it. It never saves the opened file.
"""
import json
import math
from pathlib import Path

import bpy
from mathutils import Vector

spec = json.loads(Path("settings.json").read_text())
RECIPE = spec.get("recipe", 1)
source = Path(spec["source"]).resolve()
ext = spec["ext"]
size = int(spec.get("size", 640))
scene = bpy.context.scene

if ext == "blend":
    bpy.ops.wm.open_mainfile(filepath=str(source), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
else:
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    if ext == "obj":
        bpy.ops.wm.obj_import(filepath=str(source))
    elif ext == "fbx":
        bpy.ops.import_scene.fbx(filepath=str(source))
    elif ext in ("glb", "gltf"):
        bpy.ops.import_scene.gltf(filepath=str(source))
    else:
        raise RuntimeError(f"Unsupported source type: {ext}")

depsgraph = bpy.context.evaluated_depsgraph_get()
visible = [obj for obj in scene.objects if obj.visible_get() and not obj.hide_render]
meshes = [obj for obj in visible if obj.type in {"MESH", "CURVE", "SURFACE", "META", "FONT"}]

objects, materials = [], {}
triangles = vertices = 0
low, high = Vector((math.inf,) * 3), Vector((-math.inf,) * 3)
for obj in scene.objects:
    entry = {"name": obj.name, "type": obj.type, "parent": obj.parent.name if obj.parent else None,
             "location": [round(v, 5) for v in obj.matrix_world.translation],
             "rotation": [round(v, 5) for v in obj.matrix_world.to_euler()],
             "scale": [round(v, 5) for v in obj.matrix_world.to_scale()],
             "dimensions": [round(v, 5) for v in obj.dimensions], "visible": obj in visible}
    if obj in meshes:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        entry.update(triangles=len(mesh.loop_triangles), vertices=len(mesh.vertices),
                     materials=[slot.material.name if slot.material else None for slot in obj.material_slots])
        triangles += len(mesh.loop_triangles)
        vertices += len(mesh.vertices)
        for vertex in mesh.vertices:
            world = obj.matrix_world @ vertex.co
            low = Vector(map(min, low, world))
            high = Vector(map(max, high, world))
        evaluated.to_mesh_clear()
        for slot in obj.material_slots:
            if slot.material:
                materials.setdefault(slot.material.name, []).append(obj.name)
    objects.append(entry)

if not meshes or triangles == 0:
    raise RuntimeError("The source has no visible geometry to preview.")

center, extent = (low + high) / 2, high - low
report = {
    "recipe": RECIPE, "blender": bpy.app.version_string, "source": ext,
    # Blender world space: metres scaled by unitScale, Z up, -Y forward. The GLB is Y up.
    "axes": "z-up",
    "unitScale": scene.unit_settings.scale_length, "triangles": triangles, "vertices": vertices,
    "objects": objects, "materials": [{"name": k, "objects": v} for k, v in sorted(materials.items())],
    "bounds": {"min": [round(v, 5) for v in low], "max": [round(v, 5) for v in high],
               "dimensions": [round(v, 5) for v in extent]},
}

# Export before adding any preview camera or light.
if ext != "glb":
    for obj in scene.objects:
        obj.select_set(obj in meshes)
    bpy.ops.export_scene.gltf(filepath=str(Path("preview.glb").resolve()), export_format="GLB",
                              use_selection=True, export_apply=True, export_yup=True,
                              export_cameras=False, export_lights=False)
    report["glb"] = True

# Neutral, fast studio renders in Cycles on the CPU, which works without a display.
for obj in scene.objects:
    if obj.type in {"LIGHT", "CAMERA"}:
        obj.hide_render = True
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = int(spec.get("samples", 16))
scene.cycles.use_denoising = False
scene.render.film_transparent = False
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
world = bpy.data.worlds.new("HoardPreviewWorld")
world.use_nodes = True
background = world.node_tree.nodes["Background"]
background.inputs[0].default_value = (.09, .105, .105, 1)
background.inputs[1].default_value = .9
scene.world = world
radius = max(extent.length / 2, 1e-3)

for name, energy, direction in (("Key", 3.0, (-.5, -.8, .9)), ("Fill", 1.0, (.9, -.2, .4)), ("Rim", 1.5, (.2, .9, .6))):
    light = bpy.data.lights.new("HoardPreview" + name, "SUN")
    light.energy = energy
    holder = bpy.data.objects.new("HoardPreview" + name, light)
    scene.collection.objects.link(holder)
    holder.rotation_euler = Vector(direction).to_track_quat("Z", "Y").to_euler()

camera_data = bpy.data.cameras.new("HoardPreviewCamera")
camera = bpy.data.objects.new("HoardPreviewCamera", camera_data)
scene.collection.objects.link(camera)
scene.camera = camera
camera_data.clip_start = radius / 1000
camera_data.clip_end = radius * 100

views = {
    "thumb": (Vector((1, -1.25, .8)), None, (size, round(size * .5625))),
    "front": (Vector((0, -1, 0)), (extent.x, extent.z), (size, round(size * .75))),
    "side": (Vector((1, 0, 0)), (extent.y, extent.z), (size, round(size * .75))),
    "top": (Vector((0, 0, 1)), (extent.x, extent.y), (size, round(size * .75))),
}
for name, (direction, span, (width, height)) in views.items():
    direction.normalize()
    scene.render.resolution_x, scene.render.resolution_y = width, height
    if span is None:
        camera_data.type = "PERSP"
        camera_data.lens = 50
        fov = min(camera_data.angle_x, camera_data.angle_y)
        distance = radius / math.sin(fov / 2) * .9
    else:
        camera_data.type = "ORTHO"
        aspect = width / height
        camera_data.ortho_scale = max(span[0], span[1] * aspect, 1e-3) * 1.12
        distance = radius * 3
    camera.location = center + direction * distance
    camera.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = str(Path(f"{name}.png").resolve())
    bpy.ops.render.render(write_still=True)

report["views"] = list(views)
Path("report.json").write_text(json.dumps(report, indent=1))
print("Hoard preview: done")
