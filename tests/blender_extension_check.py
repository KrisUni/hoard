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

# 1.23 Show review: the pins, masks, drawings and measurements join the wireframe copies, and stay out of exports.
assert bpy.ops.hoard.show_proposal() == {"FINISHED"}
notes = {o.name: o for o in bpy.data.objects if o.get("hoard_annotation") is not None}
pin = next(o for o in notes.values() if o["hoard_annotation"] == "pin")
result["review"] = {"message": ui.CACHE["message"], "kinds": sorted(o["hoard_annotation"] for o in notes.values()),
                    "pin": [pin.name, [round(v, 4) for v in pin.location], pin.hide_select, pin.hide_render],
                    "measure": next(n for n, o in notes.items() if o["hoard_annotation"] == "measurement"),
                    "collection": sorted({o.users_collection[0].name for o in notes.values()})}
_glb, exported = ui.scene.export_glb("scene")
result["review"]["exported"] = exported

# 1.23 Apply: the pillar moved since the review, so it is left alone unless you tick the box.
result["planLines"] = ui.convert.plan_lines(ui._apply_plan(bpy.context, False)[2])
try:
    bpy.ops.hoard.apply_proposal()
    result["applyRefused"] = False
except RuntimeError:
    result["applyRefused"] = ui.CACHE["message"]
before = [round(v, 4) for v in pillar.matrix_world.translation]
assert bpy.ops.hoard.apply_proposal(include_moved=True) == {"FINISHED"}
result["apply"] = {"message": ui.CACHE["message"], "before": before,
                   "after": [round(v, 4) for v in pillar.matrix_world.translation],
                   "scale": [round(v, 4) for v in pillar.matrix_world.to_scale()],
                   "records": len(ui.scene.applied_records(scene))}
# Objects that cannot simply take a new transform are named, not changed.
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 5, 0))
animated = bpy.context.active_object
animated.name = "Animated"
animated.keyframe_insert("location", frame=1)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 8, 0))
constrained = bpy.context.active_object
constrained.name = "Constrained"
constrained.constraints.new("COPY_LOCATION").target = pillar
found = ui.scene.found_objects(["Animated", "Constrained", "Pillar_4.5", "Nope"])
result["blocked"] = {name: value["blocked"] for name, value in found.items()}
bpy.data.objects.remove(animated)
bpy.data.objects.remove(constrained)

# 1.23 Report back: the next draft notes the apply, once.
bpy.ops.object.select_all(action="DESELECT")
pillar.select_set(True)
assert bpy.ops.hoard.send() == {"FINISHED"}
result["appliedSend"] = ui.CACHE["message"]
assert bpy.ops.hoard.send() == {"FINISHED"}
result["secondSend"] = ui.CACHE["message"]

# The restore record is saved with the file: reopen it, then Restore.
bpy.ops.wm.save_as_mainfile(filepath=blend)
bpy.ops.wm.open_mainfile(filepath=blend)
pillar = bpy.data.objects["Pillar_4.5"]
result["reopened"] = [round(v, 4) for v in pillar.matrix_world.translation]
assert bpy.ops.hoard.restore() == {"FINISHED"}
result["restore"] = {"message": ui.CACHE["message"], "at": [round(v, 4) for v in pillar.matrix_world.translation],
                     "scale": [round(v, 4) for v in pillar.matrix_world.to_scale()],
                     "records": len(ui.scene.applied_records(bpy.context.scene))}
try:
    bpy.ops.hoard.restore()
    result["restoreAgain"] = False
except RuntimeError:
    result["restoreAgain"] = ui.CACHE["message"]

# 1.26 Staged plan: staged in Hoard (as the board does), listed by Refresh, a dry run, applied, reported, restored.
from urllib.request import Request, urlopen  # noqa: E402

port = int(code.split(":")[1])


def hoard_call(path, body=None):
    request = Request(f"http://127.0.0.1:{port}{path}", data=None if body is None else json.dumps(body).encode(),
                      headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=10) as response:
        return json.loads(response.read())


job = hoard_call("/api/apply-data/plan", {"board": "east", "stage": "whitebox", "tool": "blender", "by": "Sam",
                                          "steps": [{"stage": "whitebox", "card": "bridge", "revision": "v2"}]})["job"]
assert bpy.ops.hoard.refresh() == {"FINISHED"}
state = bpy.context.window_manager.hoard
result["plans"] = [p["id"] for p in ui.CACHE["plans"]] == [job["id"]]
result["planDryRun"] = ui.convert.plan_step_lines(ui._planned(bpy.context, False)[1])
try:   # the pillar is still where 1.23's test left it, so the plan leaves it alone
    bpy.ops.hoard.apply_plan()
    result["planRefused"] = False
except RuntimeError:
    result["planRefused"] = ui.CACHE["message"]
pillar.location.z = -1
assert bpy.ops.hoard.apply_plan() == {"FINISHED"}
result["planApplied"] = {"message": ui.CACHE["message"], "at": [round(v, 4) for v in pillar.matrix_world.translation],
                         "scale": [round(v, 4) for v in pillar.matrix_world.to_scale()],
                         "record": {k: ui.scene.applied_records(bpy.context.scene)[0].get(k) for k in ("job", "version")},
                         "job": hoard_call(f"/api/jobs/{job['id']}")}
bpy.ops.wm.save_as_mainfile(filepath=blend)
bpy.ops.wm.open_mainfile(filepath=blend)
pillar = bpy.data.objects["Pillar_4.5"]
assert bpy.ops.hoard.restore() == {"FINISHED"}
result["planRestored"] = {"message": ui.CACHE["message"], "at": [round(v, 4) for v in pillar.matrix_world.translation],
                          "job": hoard_call(f"/api/jobs/{job['id']}").get("restored")}

# Losing the result acknowledgement and the restore request must never replay a scene edit.
offline = hoard_call("/api/apply-data/plan", {"board": "east", "stage": "whitebox", "tool": "blender",
                                              "steps": [{"stage": "whitebox", "card": "bridge", "revision": "v2"}]})["job"]
assert bpy.ops.hoard.refresh() == {"FINISHED"}
original_step = ui.Hoard.plan_step
def lose_reply(self, job_id, op, body=None):
    if op != "restore":
        result_job = original_step(self, job_id, op, body)
        if op == "claim":
            return result_job
    raise ui.HoardError("offline")

ui.Hoard.plan_step = lose_reply
try:
    assert bpy.ops.hoard.apply_plan() == {"FINISHED"}
    assert bpy.ops.hoard.restore() == {"FINISHED"}
    assert len(json.loads(bpy.context.scene[ui.REPORTS])) == 2
finally:
    ui.Hoard.plan_step = original_step
assert bpy.ops.hoard.refresh() == {"FINISHED"}
assert ui.REPORTS not in bpy.context.scene
assert hoard_call(f"/api/jobs/{offline['id']}")["restored"]["objects"] == ["Pillar_4.5"]
assert abs(pillar.matrix_world.translation.x - 4.5) < 1e-5

# 1.23 Keep up to date: a timer starts a background request and takes its answer later, never waiting.
state = bpy.context.window_manager.hoard
ui.CACHE["status"] = None
state.live = True
result["timer"] = bpy.app.timers.is_registered(ui._live_tick)
interval = ui._live_tick()
ui._LIVE["thread"].join(10)
interval_after = ui._live_tick()
result["live"] = {"first": interval, "after": interval_after, "places": len(ui._places())}
state.live = False
result["timerStopped"] = not bpy.app.timers.is_registered(ui._live_tick)

# World targets must survive dependency graph updates, regardless of proposal order.
parent, child = (bpy.data.objects.new(name, None) for name in ("Arch", "Lantern"))
for obj in (parent, child):
    bpy.context.scene.collection.objects.link(obj)
child.parent = parent
child.location.x = 1
parent.rotation_euler.z = .4
parent.scale = (2, 2, 2)
bpy.context.view_layer.update()
for order in ((child, parent), (parent, child)):
    entries = []
    for obj in order:
        original = ui.scene._world(obj)
        target = dict(original, location=[5 if obj == child else 2, 0, 0])
        entries.append(dict(object=obj.name, original=original, proposed=target))
    found = lambda: ui.scene.found_objects([parent.name, child.name])
    rows = ui.convert.plan_apply(entries, found())
    ui.scene.set_world(rows, "proposed")
    assert abs(child.matrix_world.translation.x - 5) < 1e-5
    record = {"objects": [dict(object=e["object"], before=e["original"], after=e["proposed"]) for e in entries]}
    ui.scene.set_world(ui.convert.plan_restore(record, found()), "before")
    assert all(not ui.convert.transform_differs(e["original"], found()[e["object"]]["world"]) for e in entries)

    # Same review split across steps. A later ancestor must not shift the
    # lantern, and the record must describe the actual, restorable world poses.
    planned = ui.convert.plan_steps([{"entries": [e]} for e in entries], found())
    assert ui.scene.apply_steps(planned) == (2, None)
    changes = ui.convert.plan_objects(ui.convert.plan_record(planned, tool="blender"))
    assert len(changes) == 2 and abs(child.matrix_world.translation.x - 5) < 1e-5
    assert all(not ui.convert.transform_differs(o["after"], found()[o["object"]]["world"]) for o in changes)
    restore = ui.convert.plan_restore({"objects": changes}, found())
    assert all(r["apply"] for r in restore)
    ui.scene.set_world(restore, "before")
    assert all(not ui.convert.transform_differs(o["before"], found()[o["object"]]["world"]) for o in changes)

# Do not move a skipped child indirectly through a parent.
child.location.x += 1
bpy.context.view_layer.update()
unchanged = ui.scene._world(child)
try:
    ui.scene.set_world(ui.convert.plan_apply(entries, found()), "proposed")
    raise AssertionError("Skipped child moved")
except ValueError as error:
    assert "skipped object" in str(error)
assert not ui.convert.transform_differs(unchanged, ui.scene._world(child))
planned = ui.convert.plan_steps([{"entries": [e]} for e in entries], found())
done, stopped = ui.scene.apply_steps(planned)
assert done == 0 and "skipped object" in stopped["message"]
assert not ui.convert.transform_differs(unchanged, ui.scene._world(child))
other = bpy.data.scenes.new("Another scene")
foreign = bpy.data.objects.new("Other scene only", None)
other.collection.objects.link(foreign)
assert not ui.scene.found_objects([foreign.name])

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
