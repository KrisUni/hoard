"""Runs inside Blender (the bpy module or `blender --background --python`). Driven by tests/test_blender_extension.py.

Installs the extension zip, pairs it with the running test server and presses every button the panel offers.
Prints one JSON line with what Blender saw, prefixed with HOARD-RESULT.
"""
import json
import math
import os
import sys

import bpy

zip_path, code, work = os.environ["HOARD_EXTENSION_ZIP"], os.environ["HOARD_CODE"], os.environ["HOARD_WORK"]
result = {}

# A clean scene with the reviewed object at its original place (location (4.5, 0, -1), no rotation).
bpy.ops.wm.read_factory_settings(use_empty=True)
assert bpy.ops.extensions.package_install_files(filepath=zip_path, repo="user_default", enable_on_install=True) == {"FINISHED"}
module = next(a.module for a in bpy.context.preferences.addons if a.module.endswith(".hoard"))
ui = sys.modules[module + ".ui"]
bpy.context.preferences.addons[module].preferences.code = code
scene = bpy.context.scene
bpy.ops.mesh.primitive_cube_add(size=1, location=(4.5, 0, -1))
pillar = bpy.context.active_object
pillar.name = "Pillar_4.5"
blend = os.path.join(work, "Bridge.blend")
bpy.ops.wm.save_as_mainfile(filepath=blend)
wm = bpy.context.window_manager
state = wm.hoard

# Not linked yet: Refresh lists the cards to link to.
assert bpy.ops.hoard.refresh() == {"FINISHED"}
result["unlinkedMessage"] = ui.CACHE["message"]
result["assets"] = [a["name"] for a in ui.CACHE["assets"]]
state.asset = next(a["id"] for a in ui.CACHE["assets"] if a["name"] == "Bridge")
assert bpy.ops.hoard.link() == {"FINISHED"}
assert bpy.ops.hoard.refresh() == {"FINISHED"}
places = ui._places()
result["places"] = [ui.convert.place_label(p) for p in places]
state.place = next(ui.convert.place_key(p) for p in places if p["card"] == "bridge")
result["lines"] = ui.convert.place_lines(ui._place(bpy.context))

# Send the selection as a GLB draft.
bpy.ops.object.select_all(action="DESELECT")
pillar.select_set(True)
state.scope = "selection"
assert bpy.ops.hoard.send() == {"FINISHED"}
result["sendMessage"] = ui.CACHE["message"]

# Board cameras into Blender and back.
assert bpy.ops.hoard.import_cameras() == {"FINISHED"}
camera = next(o for o in bpy.data.objects if o.type == "CAMERA")
result["camera"] = {"name": camera.name, "location": [round(v, 4) for v in camera.location],
                    "euler": [round(math.degrees(v), 3) for v in camera.matrix_world.to_euler("XYZ")],
                    "lens": camera.data.lens, "sensorFit": camera.data.sensor_fit, "collection": camera.users_collection[0].name}
assert bpy.ops.hoard.import_cameras() == {"FINISHED"}  # same id: updated, not duplicated
result["cameraCount"] = sum(1 for o in bpy.data.objects if o.type == "CAMERA")
camera.location.x += 1
bpy.ops.object.select_all(action="DESELECT")
camera.select_set(True)
assert bpy.ops.hoard.send_cameras() == {"FINISHED"}

# Show the saved proposal as wireframe copies; the original stays put.
state.proposal = ui._proposal_items(None, bpy.context)[0][0]
assert bpy.ops.hoard.show_proposal() == {"FINISHED"}
copy = bpy.data.objects["Pillar_4.5 (proposed)"]
result["proposal"] = {"message": ui.CACHE["message"], "copy": [round(v, 4) for v in copy.matrix_world.translation],
                      "copyScale": [round(v, 4) for v in copy.matrix_world.to_scale()], "display": copy.display_type,
                      "original": [round(v, 4) for v in pillar.matrix_world.translation],
                      "sharesMesh": copy.data == pillar.data}
pillar.location.z += 0.5  # the source moved since the review
assert bpy.ops.hoard.show_proposal() == {"FINISHED"}
result["movedMessage"] = ui.CACHE["message"]
assert bpy.ops.hoard.clear_proposal() == {"FINISHED"}
result["afterClear"] = sorted(o.name for o in bpy.data.objects)
result["meshes"] = len(bpy.data.meshes)

# A wrong code is reported in Blender, not raised.
bpy.context.preferences.addons[module].preferences.code = code.rsplit(":", 1)[0] + ":" + "z" * 43
try:  # an operator that reports an error raises when called from a script
    bpy.ops.hoard.refresh()
    result["wrongCode"] = False
except RuntimeError:
    result["wrongCode"] = ui.CACHE["message"]
result["blender"] = bpy.app.version_string
result["dirtyNotSaved"] = os.path.getmtime(blend)
print("HOARD-RESULT " + json.dumps(result))
