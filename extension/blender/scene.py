"""The thin bpy layer: everything that reads or writes Blender data lives here, and only runs on a button press.

Nothing here saves the .blend. Cameras and proposals go into their own collections ("Hoard cameras",
"Hoard proposal") so they are easy to see and remove, and Ctrl+Z undoes them. Applying a proposal (1.23) changes
only the listed objects' transforms and keeps a restore record on the scene ("hoard_applied"), which is saved
with the file when you save it.
"""

import hashlib
import json
import os
import tempfile

import bpy
from mathutils import Matrix, Quaternion, Vector

from . import convert

CAMERAS = "Hoard cameras"
PROPOSAL = "Hoard proposal"
APPLIED = "hoard_applied"  # scene property: JSON list of apply records, newest first
MAX_DIGEST_BYTES = 1024 ** 3


def blend_file():
    return bpy.data.filepath or ""


def file_digest(path):
    """SHA-256 of the saved .blend on disk, so Hoard can recognise a copy it already holds. Skips huge files."""
    if not path or not os.path.isfile(path) or os.path.getsize(path) > MAX_DIGEST_BYTES:
        return ""
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _collection(name, scene):
    collection = bpy.data.collections.get(name)
    if collection is None:
        collection = bpy.data.collections.new(name)
    if collection.name not in scene.collection.children:
        scene.collection.children.link(collection)
    return collection


def _proposal_objects():
    collection = bpy.data.collections.get(PROPOSAL)
    return list(collection.objects) if collection else []


def export_glb(scope="selection"):
    """Export the selection or the visible scene as GLB bytes, with the settings Hoard's previews use (Y-up GLB,
    modifiers applied). Hoard's proposal copies are left out. Returns (bytes, object names)."""
    names = [o.name for o in (bpy.context.selected_objects if scope == "selection" else bpy.context.scene.objects)
             if o.name not in {p.name for p in _proposal_objects()}]
    if not names:
        raise ValueError("Select the objects to send." if scope == "selection" else "The scene is empty.")
    hidden = [o for o in _proposal_objects() if not o.hide_get()]
    for obj in hidden:
        obj.hide_set(True)  # keep proposal copies out of a scene export
    handle, path = tempfile.mkstemp(suffix=".glb")
    os.close(handle)
    try:
        bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=scope == "selection",
                                  use_visible=scope != "selection", export_apply=True, export_yup=True,
                                  export_cameras=False, export_lights=False)
        with open(path, "rb") as stream:
            return stream.read(), sorted(names)
    finally:
        os.unlink(path)
        for obj in hidden:
            obj.hide_set(False)


def scene_aspect(scene):
    render = scene.render
    width = render.resolution_x * render.pixel_aspect_x
    height = render.resolution_y * render.pixel_aspect_y
    return width / height if height else 16 / 9


def import_cameras(records, scene):
    """Add or update board cameras as Blender cameras in "Hoard cameras". A camera that came from Hoard before
    (same id) is updated in place. Returns (added, updated)."""
    collection = _collection(CAMERAS, scene)
    existing = {o.get("hoard_camera_id"): o for o in bpy.data.objects
                if o.type == "CAMERA" and o.get("hoard_camera_id")}
    added = updated = 0
    for record in records:
        values = convert.blender_camera(record)
        obj = existing.get(values["id"]) if values["id"] else None
        if obj is None:
            data = bpy.data.cameras.new(values["name"])
            obj = bpy.data.objects.new(values["name"], data)
            collection.objects.link(obj)
            added += 1
        else:
            updated += 1
        cam = obj.data
        cam.type = values["type"]
        cam.lens = values["lens"]
        cam.sensor_width = values["sensor_width"]
        cam.sensor_fit = values["sensor_fit"]
        cam.ortho_scale = values["ortho_scale"]
        obj.parent = None
        obj.rotation_mode = "QUATERNION"
        obj.location = values["location"]
        obj.rotation_quaternion = values["rotation"]
        obj.scale = (1, 1, 1)
        if values["id"]:
            obj["hoard_camera_id"] = values["id"]
        obj["hoard_aspect"] = values["aspect"]
        obj["hoard_target_distance"] = values["target_distance"]
        if values["created"]:
            obj["hoard_created"] = values["created"]
    return added, updated


def camera_records(objects, scene):
    """Board camera records for Blender cameras, from their world transform. The aspect is the scene's render
    aspect, which is what Blender frames. A camera that came from Hoard keeps its id, so the board updates it."""
    records = []
    for obj in objects:
        if obj.type != "CAMERA":
            continue
        location, rotation, _scale = obj.matrix_world.decompose()
        cam = obj.data
        records.append(convert.camera_record(
            name=obj.name, location=list(location), rotation=list(rotation), lens=cam.lens,
            aspect=scene_aspect(scene), projection="orthographic" if cam.type == "ORTHO" else "perspective",
            ortho=cam.ortho_scale, target_distance=obj.get("hoard_target_distance"),
            camera_id=obj.get("hoard_camera_id"), created=obj.get("hoard_created")))
    return records


def _matrix(transform):
    return Matrix.LocRotScale(Vector(transform["location"]), Quaternion(transform["rotation"]), Vector(transform["scale"]))


def _world(obj):
    location, rotation, scale = obj.matrix_world.decompose()
    return {"location": list(location), "rotation": list(rotation), "scale": list(scale)}


def show_proposal(entries, scene, label=""):
    """Wireframe copies of the reviewed objects at their proposed world transforms, in "Hoard proposal".
    The originals are not touched. Returns what was shown, what is missing and what moved since the review."""
    clear_proposal()
    collection = _collection(PROPOSAL, scene)
    collection["hoard_proposal"] = label
    shown, missing, moved = [], [], []
    for entry in entries:
        source = bpy.context.scene.objects.get(entry["object"])
        if source is None:
            missing.append(entry["object"])
            continue
        if convert.transform_differs(entry["original"], _world(source)):
            moved.append(source.name)
        copy = source.copy()  # shares mesh data: nothing is duplicated or changed
        copy.name = f"{source.name} (proposed)"
        copy.parent = None
        copy.matrix_world = _matrix(entry["proposed"])
        copy.display_type = "WIRE"
        copy.show_in_front = True
        copy.hide_render = True
        copy["hoard_proposal_of"] = source.name
        for slot in list(copy.users_collection):
            slot.objects.unlink(copy)
        collection.objects.link(copy)
        shown.append(source.name)
    return {"shown": shown, "missing": missing, "moved": moved}


def clear_proposal():
    """Remove the proposal copies (their shared mesh data stays with the originals) and the review annotations."""
    collection = bpy.data.collections.get(PROPOSAL)
    if collection is None:
        return 0
    count = 0
    for obj in list(collection.objects):
        if obj.get("hoard_proposal_of") is not None:
            bpy.data.objects.remove(obj)
            count += 1
        elif obj.get("hoard_annotation") is not None:
            data = obj.data
            bpy.data.objects.remove(obj)
            if data is not None and data.users == 0:
                bpy.data.curves.remove(data)
            count += 1
    if not collection.objects:
        bpy.data.collections.remove(collection)
    return count


# Canvas 1.23: annotations, applying a proposal and restoring ---------------------------------------------

def _annotation(obj, collection, kind, text=""):
    obj["hoard_annotation"] = kind
    if text:
        obj["hoard_note"] = text
    obj.hide_render = True
    obj.hide_select = True  # reference only: replaced on the next Show review, removed by Clear
    obj.show_in_front = True
    obj.show_name = kind in ("pin", "mask", "measurement")
    collection.objects.link(obj)
    return obj


def _empty(name, location, display, size):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = display
    obj.empty_display_size = size
    obj.location = location
    return obj


def _line(name, points):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    spline = curve.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for point, value in zip(spline.points, points):
        point.co = (*value, 1.0)
    return bpy.data.objects.new(name, curve)


def show_annotations(annotations, scene):
    """The review's pins, masks, drawings and measurements as empties and lines in "Hoard proposal"."""
    collection = _collection(PROPOSAL, scene)
    for pin in annotations.get("pins") or []:
        name = f"{pin['label']}: {pin['text']}" if pin["text"] else pin["label"]
        _annotation(_empty(name[:60], pin["point"], "SPHERE", .08), collection, "pin", pin["text"])
    for mask in annotations.get("masks") or []:
        _annotation(_empty(mask["label"], mask["center"], "SPHERE", mask["radius"]), collection, "mask", mask["intent"])
    for stroke in annotations.get("strokes") or []:
        _annotation(_line(stroke["label"], stroke["points"]), collection, "drawing")
    for item in annotations.get("measurements") or []:
        _annotation(_line(item["label"], item["points"]), collection, "measurement")
    return convert.annotation_count(annotations)


def _blocked(obj):
    """Why an object cannot simply take a new transform, or ""."""
    if obj.library is not None or obj.override_library is not None:
        return "linked from a library"
    animation = obj.animation_data
    if animation and animation.action is not None:
        return "animated"
    if animation and any(d.data_path.split("[")[0] in ("location", "rotation_euler", "rotation_quaternion",
                                                          "rotation_axis_angle", "scale") for d in animation.drivers):
        return "driven"
    if any(not c.mute for c in obj.constraints):
        return "has constraints"
    return ""


def found_objects(names):
    """{name: {"world": transform, "blocked": reason}} for the named objects in this file (Hoard's copies excluded)."""
    found = {}
    for name in names:
        obj = bpy.context.scene.objects.get(name)
        if obj is None or obj.get("hoard_proposal_of") is not None or obj.get("hoard_annotation") is not None:
            continue
        found[name] = {"world": _world(obj), "blocked": _blocked(obj)}
    return found


def set_world(rows, key):
    """Write a step in world space, evaluating ancestors before descendants."""
    layer = bpy.context.view_layer
    layer.update()
    targets = {row["object"]: row[key] for row in rows if row["apply"]}
    objects = bpy.context.scene.objects
    levels = {}
    for row in rows:
        obj = objects.get(row["object"])
        if not obj:
            if row["apply"]:
                raise ValueError(f"{row['object']} is no longer in this scene.")
            continue
        parent, depth = obj.parent, 0
        while parent:
            if not row["apply"] and parent.name in targets:
                raise ValueError(f"Moving {parent.name} would also move skipped object {obj.name}.")
            depth += 1
            parent = parent.parent
        if row["apply"]:
            levels.setdefault(depth, []).append(obj)
    before = {name: objects[name].matrix_basis.copy() for name in targets}
    try:
        for depth in sorted(levels):
            for obj in levels[depth]:
                obj.matrix_world = _matrix(targets[obj.name])
            layer.update()
        for name, target in targets.items():
            if convert.transform_differs(target, _world(objects[name])):
                raise ValueError(f"{name} could not take the requested world transform.")
    except Exception:
        for name, basis in before.items():
            objects[name].matrix_basis = basis
        layer.update()
        raise
    return list(targets)


def apply_steps(planned):
    """Keep earlier world-space targets fixed when a later step moves an ancestor.

    Corrections belong to the same rollback batch as the ancestor. They do not
    add another review to the record or replace the original restore pose.
    """
    reviewed = {r["object"]: r for step in planned for r in step["rows"]}
    scheduled = {r["object"] for step in planned for r in step["rows"] if r["apply"]}
    skipped = [row for name, row in reviewed.items() if name not in scheduled]
    applied = {}
    for index, step in enumerate(planned):
        targets = {r["object"]: r for r in step["rows"] if r["apply"]}
        if not targets:
            continue
        batch = dict(targets)
        for name, earlier in applied.items():
            if name in targets:
                continue
            obj = bpy.context.scene.objects.get(name)
            parent = obj.parent if obj else None
            while parent:
                if parent.name in targets:
                    batch[name] = earlier
                    break
                parent = parent.parent
        try:
            set_world([*batch.values(), *skipped], "proposed")
        except Exception as error:
            return index, {"step": index, "message": f"Blender could not change an object: {error}"}
        applied.update(targets)
    return len(planned), None


def applied_records(scene):
    try:
        records = json.loads(scene.get(APPLIED) or "[]")
    except ValueError:
        return []
    return [r for r in records if isinstance(r, dict) and r.get("format") == convert.APPLIED_FORMAT]


def save_applied(scene, records):
    if records:
        scene[APPLIED] = json.dumps(records[:convert.MAX_APPLIED])
    elif APPLIED in scene:
        del scene[APPLIED]
