"""The only code that uses Unreal's `unreal` module (Canvas 1.24, captures and board cameras since 1.25).
Nothing runs until a menu item is chosen, and nothing here saves a level or an asset.

Hoard menu (Level Editor main menu):
  Status of selection   which Hoard card each selected actor's asset belongs to, and its pick state
  Send level to Hoard   the actors that use /Game assets (with transforms) and the level's cameras
  Run captures          the captures requested in Hoard: a temporary scene capture at each board camera, sent back
                        as a draft image with a report; the capture actor is removed again
  Get board cameras     CineCameraActors for the board cameras in a "Hoard cameras" folder (Ctrl+Z undoes; the
                        level is changed in memory only until you save it)
  Apply plans           plans staged in Hoard (1.26): a dry run, then on Yes the actors named by the reviewed objects
                        move step by step, one undo entry per step; Hoard keeps the record
  Restore last apply    puts the actors of the newest applied plan in this level back; actors changed since are left
  Check connection      where the pairing code came from and whether Hoard answers
"""

import base64
import glob
import hashlib
import json
from pathlib import Path
import os
import shutil
import tempfile
import uuid

import unreal

from . import client, convert

TITLE = "Hoard"
PACKAGE_DIR = os.path.dirname(os.path.abspath(__file__))


def _dialog(lines, title=TITLE):
    text = "\n".join(lines)
    unreal.log(f"{title}: {text}")
    unreal.EditorDialog.show_message(title, text, unreal.AppMsgType.OK)


def _hoard():
    code, where = client.find_code(PACKAGE_DIR)
    if not code:
        raise client.HoardError("No pairing code. In Hoard: Connections, Unreal, Pair, then download the editor "
                                "script again, or save the code in " + str(client.HOME_FILE))
    try:
        return client.Hoard(code), where
    except ValueError as error:
        raise client.HoardError(f"{error} (read from {where})") from None


def _prop(obj, *names):
    for name in names:
        try:
            return obj.get_editor_property(name)
        except Exception:      # the property was renamed between engine versions
            continue
    return None


def asset_paths(actor):
    """The /Game packages an actor uses: its static and skeletal meshes and its Blueprint class."""
    paths = []
    for component in actor.get_components_by_class(unreal.StaticMeshComponent):
        mesh = _prop(component, "static_mesh")
        if mesh:
            paths.append(mesh.get_path_name())
    for component in actor.get_components_by_class(unreal.SkeletalMeshComponent):
        mesh = _prop(component, "skeletal_mesh_asset", "skeletal_mesh")
        if mesh:
            paths.append(mesh.get_path_name())
    paths.append(actor.get_class().get_path_name())
    return sorted({p for p in map(convert.package_path, paths) if p})


def _vector(v):
    return [float(v.x), float(v.y), float(v.z)]


def _rotator(r):
    return [float(r.pitch), float(r.yaw), float(r.roll)]


def camera_values(actor):
    """A camera actor's view as plain numbers (cm, degrees, mm), or None for other actors."""
    if not isinstance(actor, unreal.CameraActor):
        return None
    component = actor.get_component_by_class(unreal.CameraComponent)
    if not component:
        return None
    value = {"name": actor.get_name(), "label": actor.get_actor_label(),
             "location": _vector(component.get_world_location()), "rotation": _rotator(component.get_world_rotation())}
    if isinstance(component, unreal.CineCameraComponent):
        filmback = _prop(component, "filmback")
        value["focal"] = float(_prop(component, "current_focal_length") or 35.0)
        if filmback:
            value["sensor"] = [float(_prop(filmback, "sensor_width")), float(_prop(filmback, "sensor_height"))]
    else:
        value["fov"] = float(_prop(component, "field_of_view") or 90.0)
        value["aspect"] = float(_prop(component, "aspect_ratio") or 16 / 9)
    if _prop(component, "projection_mode") == unreal.CameraProjectionMode.ORTHOGRAPHIC:
        value["projection"] = "orthographic"
        value["orthoWidth"] = float(_prop(component, "ortho_width") or 512.0)
    return value


def read_level():
    """The open level as Hoard's /api/unreal/level body."""
    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    actors, cameras = [], []
    for actor in unreal.get_editor_subsystem(unreal.EditorActorSubsystem).get_all_level_actors():
        camera = camera_values(actor)
        if camera:
            if len(cameras) < convert.MAX_CAMERAS:
                cameras.append(camera)
            continue
        paths = asset_paths(actor)
        if paths and len(actors) < convert.MAX_ACTORS:
            actors.append({"name": actor.get_name(), "label": actor.get_actor_label(), "class": actor.get_class().get_name(),
                           "assets": paths, "location": _vector(actor.get_actor_location()),
                           "rotation": _rotator(actor.get_actor_rotation()), "scale": _vector(actor.get_actor_scale3d())})
    return {"level": world.get_path_name() if world else "", "project": unreal.SystemLibrary.get_game_name(),
            "engine": unreal.SystemLibrary.get_engine_version(), "by": os.environ.get("HOARD_NAME", ""),
            "actors": actors, "cameras": cameras}


def status():
    selected = unreal.get_editor_subsystem(unreal.EditorActorSubsystem).get_selected_level_actors()
    by_path = {}
    for actor in selected:
        for path in asset_paths(actor):
            by_path.setdefault(path, []).append(actor.get_actor_label())
    if not by_path:
        _dialog(["Select actors that use assets from this project's Content folder."])
        return
    try:
        hoard, _ = _hoard()
        answer = hoard.status([{"path": p, "actors": a} for p, a in sorted(by_path.items())])
    except client.HoardError as error:
        _dialog([str(error)])
        return
    _dialog(convert.status_lines(answer), f"Hoard · {answer.get('workspace') or 'workspace'}")


def send_level():
    try:
        level = read_level()
        hoard, _ = _hoard()
        answer = hoard.send_level(level)
    except client.HoardError as error:
        _dialog([str(error)])
        return
    lines = [answer.get("message") or "Sent."]
    if answer.get("unlinkedPaths"):
        lines.append(f"{answer['unlinkedPaths']} asset paths are not linked to a Hoard asset yet. Link them in Hoard: "
                     "Library, Hoard assets, the asset, Add link.")
    if answer.get("cameras"):
        lines.append("The cameras wait in Hoard's 3D Focus, Camera, From Unreal. Nothing is added until you choose Add.")
    _dialog(lines)


def check():
    try:
        hoard, where = _hoard()
        answer = hoard.hello()
    except client.HoardError as error:
        _dialog([str(error)])
        return
    _dialog([f"Connected to Hoard workspace {answer.get('workspace')} on port {hoard.port}.",
             f"Pairing code read from {where}."])


# Captures (1.25) ------------------------------------------------------------------------------

def _actors():
    return unreal.get_editor_subsystem(unreal.EditorActorSubsystem)


def _world():
    return unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()


def _make_rotator(values):
    pitch, yaw, roll = values
    return unreal.Rotator(roll=roll, pitch=pitch, yaw=yaw)


def render(values, size):
    """PNG bytes and the pose used, from a temporary SceneCapture2D at an Unreal camera pose. Always removed again."""
    world = _world()
    actors = _actors()
    capture = actors.spawn_actor_from_class(unreal.SceneCapture2D, unreal.Vector(*values["location"]),
                                            _make_rotator(values["rotation"]), True)
    folder = tempfile.mkdtemp(prefix="hoard-capture-")
    try:
        component = capture.get_editor_property("capture_component2d")
        component.set_editor_property("capture_source", unreal.SceneCaptureSource.SCS_FINAL_COLOR_LDR)
        component.set_editor_property("capture_every_frame", False)
        component.set_editor_property("capture_on_movement", False)
        if values["projection"] == "orthographic":
            component.set_editor_property("projection_type", unreal.CameraProjectionMode.ORTHOGRAPHIC)
            component.set_editor_property("ortho_width", values["orthoWidth"])
        else:
            component.set_editor_property("fov_angle", values["fieldOfView"])
        target = unreal.RenderingLibrary.create_render_target2d(world, size[0], size[1],
                                                                unreal.TextureRenderTargetFormat.RTF_RGBA8_SRGB)
        component.set_editor_property("texture_target", target)
        component.capture_scene()
        unreal.RenderingLibrary.export_render_target(world, target, folder, "capture.png")
        files = sorted(glob.glob(os.path.join(folder, "capture*")))
        if not files:
            raise RuntimeError("Unreal wrote no image for the capture.")
        with open(files[0], "rb") as handle:
            data = handle.read()
        pose = {"location": _vector(capture.get_actor_location()), "rotation": _rotator(capture.get_actor_rotation())}
        return data, pose
    finally:
        actors.destroy_actor(capture)
        shutil.rmtree(folder, ignore_errors=True)


def report(paths, pose):
    """What Hoard checks a capture against: the level, the actors using the card's assets, their direct dependencies."""
    world = _world()
    wanted = set(paths)
    actors = []
    for actor in _actors().get_all_level_actors():
        used = [p for p in asset_paths(actor) if p in wanted]
        if used:
            actors.append({"name": actor.get_name(), "label": actor.get_actor_label(), "assets": used})
    dependencies = {}
    if paths:
        registry = unreal.AssetRegistryHelpers.get_asset_registry()
        options = unreal.AssetRegistryDependencyOptions(
            include_soft_package_references=True, include_hard_package_references=True, include_searchable_names=False,
            include_soft_management_references=False, include_hard_management_references=False)
        for path in paths:
            refs = registry.get_dependencies(path, options)
            dependencies[path] = None if refs is None else sorted(str(ref) for ref in refs)
    return {"level": world.get_path_name() if world else "", "project": unreal.SystemLibrary.get_game_name(),
            "engine": unreal.SystemLibrary.get_engine_version(), "by": os.environ.get("HOARD_NAME", ""),
            "pose": pose, "actors": actors, "dependencies": dependencies}


def run_captures():
    try:
        hoard, _ = _hoard()
        waiting = hoard.captures().get("captures") or []
    except client.HoardError as error:
        _dialog([str(error)])
        return
    if not waiting:
        _dialog(["No captures are waiting. Request one in Hoard: 3D Focus, Camera, Capture in Unreal, or the In-engine QA phase."])
        return
    world = _world()
    lines = [f"Capture {len(waiting)} view{'s' if len(waiting) != 1 else ''} in {world.get_path_name() if world else 'this level'}?", ""]
    lines += [f"· {c['camera']} for {c['cardName'] or 'a new card'} ({c['boardTitle']} / {c['stageLabel']}), "
              f"{c['size'][0]} × {c['size'][1]}" for c in waiting]
    lines += ["", "Each view uses a temporary capture actor that is removed again. Nothing is saved."]
    answer = unreal.EditorDialog.show_message(TITLE, "\n".join(lines), unreal.AppMsgType.YES_NO)
    if answer != unreal.AppReturnType.YES:
        return
    done, failed = [], []
    for item in waiting:
        try:
            hoard.capture_step(item["id"], "claim")
            data, pose = render(item["unreal"], item["size"])
            job = hoard.capture_result(item["id"], data, report(item["paths"], pose))
            checks = [f for f in (job.get("source") or {}).get("report", {}).get("findings", []) if f["status"] in ("check", "blocked")]
            done.append(f"{item['camera']}: sent" + (f", {len(checks)} to check" if checks else ""))
        except client.HoardError as error:
            failed.append(f"{item['camera']}: {error}")
        except Exception as error:      # an engine error: tell Hoard, keep going with the next view
            failed.append(f"{item['camera']}: {error}")
            try:
                hoard.capture_step(item["id"], "fail", message=f"Unreal could not capture: {error}")
            except client.HoardError:
                pass
    _dialog(done + failed + ["", "The images wait in Hoard under Unreal captures on their phase. Nothing is added until you choose Add."])


# Board cameras as actors (1.25) ---------------------------------------------------------------

TAG = "hoard-camera"


def _tag(board, camera):
    return f"{TAG}:{board}:{camera}"


def get_board_cameras():
    try:
        hoard, _ = _hoard()
        boards = hoard.board_cameras().get("boards") or []
    except client.HoardError as error:
        _dialog([str(error)])
        return
    if not boards:
        _dialog(["No board has cameras yet. Save one in Hoard: 3D Focus, Camera, Save view as camera."])
        return
    actors = _actors()
    existing = {}
    for actor in actors.get_all_level_actors():
        for tag in actor.get_editor_property("tags") or []:
            if str(tag).startswith(TAG + ":"):
                existing[str(tag)] = actor
    added = updated = 0
    with unreal.ScopedEditorTransaction("Hoard: get board cameras"):
        for board in boards:
            for camera in board["cameras"]:
                values = camera["unreal"]
                tag = _tag(board["id"], camera["id"])
                actor = existing.get(tag)
                location, rotation = unreal.Vector(*values["location"]), _make_rotator(values["rotation"])
                if actor:
                    actor.modify()
                    actor.set_actor_location_and_rotation(location, rotation, False, False)
                    updated += 1
                else:
                    actor = actors.spawn_actor_from_class(unreal.CineCameraActor, location, rotation)
                    actor.set_editor_property("tags", [unreal.Name(tag)])
                    added += 1
                actor.set_actor_label(camera["name"])
                actor.set_folder_path(f"Hoard cameras/{board['title']}")
                component = actor.get_cine_camera_component()
                component.modify()
                filmback = component.get_editor_property("filmback")
                filmback.set_editor_property("sensor_width", values["sensorWidth"])
                filmback.set_editor_property("sensor_height", values["sensorHeight"])
                component.set_editor_property("filmback", filmback)
                component.set_editor_property("current_focal_length", values["focalLength"])
                if values["projection"] == "orthographic":
                    component.set_editor_property("projection_mode", unreal.CameraProjectionMode.ORTHOGRAPHIC)
                    component.set_editor_property("ortho_width", values["orthoWidth"])
                else:
                    component.set_editor_property("projection_mode", unreal.CameraProjectionMode.PERSPECTIVE)
    _dialog([f"Board cameras: {added} added, {updated} updated in the Hoard cameras folder.",
             "Ctrl+Z undoes this. Hoard does not save the level; save it yourself to keep them."])


# Staged application (1.26) --------------------------------------------------------------------
# Hoard plans; the script reads the actors the plan names (by label), shows Hoard's dry run, and on Yes moves them.

def _actor_id(actor):
    """Labels can be reused. Instance GUIDs distinguish copies of a streaming level."""
    parts = []
    for key in ("actor_guid", "actor_instance_guid"):
        guid = _prop(actor, key)
        if guid is None:
            return ""
        try:
            value = guid.to_string().replace("-", "").lower()
        except (AttributeError, RuntimeError):
            return ""
        if key == "actor_instance_guid" and value == "0" * 32 and hasattr(actor, "get_path_name"):
            # UE 5.9 can leave the instance GUID empty on persistent, non-streamed actors.
            # Bind the fallback to the full actor path as well as the nonzero actor GUID.
            path = actor.get_path_name()
            if _level_path() and path.startswith(_level_path() + ":PersistentLevel."):
                value = hashlib.sha256(path.encode()).hexdigest()[:32]
        if len(value) != 32 or value == "0" * 32:
            return ""
        parts.append(value)
    return ":".join(parts)


def _same_actor(actors, target):
    return len(actors) == 1 and bool(target.get("actorId")) and _actor_id(actors[0]) == target["actorId"]


def _labelled(labels):
    """The actors whose label is in labels, in Unreal's units, and the actors themselves by label."""
    wanted, values, by_label = set(labels), [], {}
    for actor in _actors().get_all_level_actors():
        label = actor.get_actor_label()
        if label in wanted:
            values.append({"label": label, "actorId": _actor_id(actor), **_transform(actor)})
            by_label.setdefault(label, []).append(actor)
    return values, by_label


def _transform(actor):
    return {"location": _vector(actor.get_actor_location()), "rotation": _rotator(actor.get_actor_rotation()),
            "scale": _vector(actor.get_actor_scale3d())}


def _move(actor, target):
    actor.modify()
    if actor.set_actor_location_and_rotation(unreal.Vector(*target["location"]),
                                             _make_rotator(target["rotation"]), False, False) is False:
        raise RuntimeError(f"{actor.get_actor_label()} refused the move.")
    if actor.set_actor_scale3d(unreal.Vector(*target["scale"])) is False:
        raise RuntimeError(f"{actor.get_actor_label()} refused the scale.")


def _matches(expected, actual):
    drift = convert.pose_drift(expected, actual)
    return (drift is not None and drift[0] <= .1 and drift[1] <= .05
            and all(abs(x - y) <= .001 for x, y in zip(expected["scale"], actual["scale"])))


def _depth(actor):
    depth = 0
    while actor:
        actor = getattr(actor, "get_attach_parent_actor", lambda: None)()
        depth += 1
    return depth


def _write_step(title, targets, by_label):
    """Snapshot the entire step before the first setter, including the actor that might fail."""
    for target in targets:
        if not _same_actor(by_label.get(target["label"], []), target):
            return f"{target['label']} changed identity. Review the level again.", []
    writes = [(by_label[t["label"]][0], t) for t in targets]
    writes.sort(key=lambda pair: _depth(pair[0]))
    before = [(actor, _transform(actor)) for actor, _ in writes]
    with unreal.ScopedEditorTransaction(title):
        try:
            for actor, target in writes:
                _move(actor, target)
            for actor, target in writes:
                if not _matches(target, _transform(actor)):
                    raise RuntimeError(f"{target['label']} did not reach its target.")
        except Exception as error:
            for actor, previous in before:
                if not _matches(previous, _transform(actor)):
                    try:
                        _move(actor, previous)
                    except Exception:
                        # A setter can throw even after changing the actor. Check the actual result below.
                        continue
            residual = [{"label": actor.get_actor_label(), **_transform(actor)} for actor, previous in before
                        if not _matches(previous, _transform(actor))]
            return str(error), residual
    return "", []


def _ask(lines):
    return unreal.EditorDialog.show_message(TITLE, "\n".join(lines), unreal.AppMsgType.YES_NO) == unreal.AppReturnType.YES


def _confirm(title, lines, note):
    pages = max(1, (len(lines) + 29) // 30)
    for page in range(pages):
        heading = title if pages == 1 else f"{title} ({page + 1}/{pages})"
        footer = note if page == pages - 1 else "Continue reviewing? No cancels."
        if not _ask([heading, ""] + lines[page * 30:(page + 1) * 30] + ["", footer]):
            return False
    return True


def _outbox(hoard):
    # A different pairing must never receive this workspace's actor data.
    pairing = hashlib.sha256(hoard.token.encode()).hexdigest()
    return Path.home() / ".hoard" / "unreal-recovery" / pairing


def _checkpoint(hoard, job, op, body, pending=None):
    """Write before changing actors, then replace with the exact report before sending."""
    folder = _outbox(hoard)
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = folder / (body["receipt"] + ".json")
    with tempfile.NamedTemporaryFile(mode="w", dir=folder, delete=False) as out:
        json.dump(dict(job=job, op=op, body=body, pending=pending), out)
        out.flush()
        os.fsync(out.fileno())
    os.replace(out.name, path)
    return path


def _deliver(hoard, job, op, body):
    path = _checkpoint(hoard, job, op, body)
    try:
        result = hoard.plan_step(job, op, body)
    except client.HoardError as error:
        raise client.HoardError(f"{error} Report saved locally. Reconnect and choose Apply plans or Restore last apply.") from error
    path.unlink()
    return result


def _restore_report(body, targets, by_label, reason):
    for target in targets:
        name = target["label"]
        actors = by_label.get(name, [])
        if _same_actor(actors, target) and _matches(target, _transform(actors[0])):
            body["objects"].append(name)
        else:
            body["left"].append({"object": name, "reason": reason[:120]})


def _reconnect(hoard):
    """Send reports only. Never replay a setter after an interrupted request."""
    for path in sorted(_outbox(hoard).glob("*.json"), key=lambda p: p.stat().st_mtime_ns):
        item = json.loads(path.read_text())
        pending, body = item["pending"], item["body"]
        if pending:
            if item["op"] == "result":
                claimed = next((p for p in hoard.plans()["plans"] if p["id"] == item["job"]), None)
                if not claimed or claimed.get("claimReceipt") != body["receipt"]:
                    path.unlink()  # No claim, so no edits were started by this attempt.
                    continue
            level, targets = pending["level"], pending["targets"]
            if level != _level_path() or (body.get("project") and body["project"] != unreal.SystemLibrary.get_game_name()):
                raise client.HoardError(f"Open {level} to reconcile an interrupted {item['op']}.")
            _, by_label = _labelled([t["label"] for t in targets])
            if item["op"] == "restore":
                _restore_report(body, targets, by_label, "Restore interrupted")
            else:
                # A crash can land between the location and scale setters. Ask before
                # attributing an intermediate pose to Hoard rather than a later user edit.
                body["stopped"] = {"step": pending["step"], "message": "Editor interrupted. Inspect the level."}
                body["residual"] = []
                for target in targets:
                    name = target["label"]
                    matches = by_label.get(name, [])
                    if not _same_actor(matches, target):
                        continue
                    actual = _transform(matches[0])
                    if _matches(pending["before"][name], actual):
                        continue
                    if not _matches(target, actual) and not _ask([
                            f"{name} moved during an interrupted step in {level}.",
                            "Record this pose for Restore? Choose No if you edited it yourself."]):
                        continue
                    body["residual"].append({"label": name, **actual})
        _deliver(hoard, item["job"], item["op"], body)


def _level_path():
    world = _world()
    return world.get_path_name() if world else ""


def _destination():
    return {"level": convert.package_path(_level_path()), "project": unreal.SystemLibrary.get_game_name()}


def apply_plan(hoard, plan):
    """One plan: dry run, confirmation, then each step in its own transaction. Returns a line for the summary."""
    target = plan.get("target")
    if not target:
        return f"{plan['boardTitle']}: no destination recorded. Cancel this plan and stage it again."
    if target != _destination():
        return f"{plan['boardTitle']}: waiting for {target['project']} · {target['level']}."
    actors, by_label = _labelled(plan["objects"])
    level = _level_path()
    preview = hoard.plan_step(plan["id"], "preview", {**target, "actors": actors})
    include = False
    title = f"Apply the plan from {plan['boardTitle'] or 'Hoard'} ({len(plan['steps'])} step{'s' if len(plan['steps']) != 1 else ''}) to {level or 'this level'}?"
    note = "Each step has its own undo entry. Nothing is saved."
    if not _confirm(title, preview["lines"], note):
        return f"{plan['boardTitle']}: not applied."
    if preview["counts"]["moved"]:
        include = _ask([f"{preview['counts']['moved']} actor(s) moved since the review.", "Apply the plan to them too?"])
        if include:
            preview = hoard.plan_step(plan["id"], "preview", {**target, "actors": actors, "includeMoved": True})
            if not _confirm(title, preview["lines"], note):
                return f"{plan['boardTitle']}: not applied."
    if not preview["counts"]["apply"]:
        return f"{plan['boardTitle']}: nothing to apply; the plan stays in Hoard."
    if target != _destination() or level != _level_path() or _labelled(plan["objects"]) != (actors, by_label):
        return "Level or actors changed. Review the plan again."
    report = {**target, "actors": actors, "includeMoved": include, "receipt": uuid.uuid4().hex,
              "engine": unreal.SystemLibrary.get_engine_version(), "by": os.environ.get("HOARD_NAME", "")[:80]}
    for index, step in enumerate(preview["steps"]):
        before = {t["label"]: _transform(by_label[t["label"]][0]) for t in step["actors"]}
        _checkpoint(hoard, plan["id"], "result", report,
                    {"level": level, "targets": step["actors"], "step": index, "before": before})
        if index == 0:
            hoard.plan_step(plan["id"], "claim", {**target, "receipt": report["receipt"]})
        error, residual = _write_step(f"Hoard: {step['label']}", step["actors"], by_label)
        if error:
            report["stopped"] = {"step": index, "message": f"Unreal could not move an actor: {error}"[:400]}
            report["residual"] = residual
            break
    job = _deliver(hoard, plan["id"], "result", report)
    return f"{plan['boardTitle']}: {job.get('message') or job['status']}"


def apply_plans():
    try:
        hoard, _ = _hoard()
        _reconnect(hoard)
        plans = [p for p in hoard.plans().get("plans") or [] if p["status"] == "queued"]
    except (client.HoardError, OSError, ValueError, RuntimeError) as error:
        _dialog([str(error)])
        return
    if not plans:
        _dialog(["No plans are waiting. Choose Stage changes on a Hoard phase, then stage a plan for Unreal."])
        return
    lines = []
    for plan in plans:
        try:
            lines.append(apply_plan(hoard, plan))
        except (client.HoardError, OSError, ValueError, RuntimeError) as error:
            lines.append(f"{plan['boardTitle']}: {error}")
            break
    _dialog(lines + ["", "Hoard does not save the level; save it yourself to keep the changes. "
                     "Hoard, Restore last apply puts the actors back."])


def restore_last_apply():
    try:
        hoard, _ = _hoard()
        _reconnect(hoard)
        level = _level_path()
        target = _destination()
        records = hoard.applied().get("plans") or []
        here = [p for p in records if p["applied"].get("file") == target["level"]]
        applied = [p for p in here if p["applied"].get("project") == target["project"]]
        if not applied and any(not p["applied"].get("project") for p in here):
            _dialog(["Older apply records lack verified actor identities. Inspect the level and restore manually."])
            return
        if not applied:
            _dialog([f"No applied plan to restore in {level or 'this level'}."])
            return
        plan = applied[0]
        actors, by_label = _labelled(plan["objects"])
        preview = hoard.plan_step(plan["id"], "restore-preview", {**target, "actors": actors})
        targets = preview["actors"]
        title = f"Put {len(targets)} actor(s) back in {level}? Plan {plan['id'][:8]}, applied {plan['applied']['at']}"
        lines = [f"· {a['label']}" for a in targets]
        lines += [f"Left alone: {item['object']} ({item['reason']})" for item in preview["left"]]
        if not _confirm(title, lines, "Confirm restore report. Nothing is saved."):
            return
        if target != _destination() or level != _level_path() or _labelled(plan["objects"]) != (actors, by_label):
            raise client.HoardError("Level or actors changed. Review the restore again.")
        report = {**target, "objects": [], "left": preview["left"], "by": os.environ.get("HOARD_NAME", "")[:80],
                  "receipt": uuid.uuid4().hex}
        _checkpoint(hoard, plan["id"], "restore", report, {"level": level, "targets": targets})
        error, _ = _write_step("Hoard: restore last apply", targets, by_label) if targets else ("", [])
        _restore_report(report, targets, by_label, error or "Could not verify restore")
        _deliver(hoard, plan["id"], "restore", report)
    except (client.HoardError, OSError, ValueError, RuntimeError) as error:
        _dialog([str(error)])
        return
    _dialog([f"Restored {len(report['objects'])} actor(s). {len(report['left'])} unresolved. Save the level yourself to keep it.", error])


def _trial_actor(label):
    if unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).is_in_play_in_editor():
        raise ValueError("Stop play before testing or restoring.")
    _, found = _labelled([label])
    actors = found.get(label, [])
    if len(actors) != 1 or not isinstance(actors[0], unreal.StaticMeshActor):
        raise ValueError("Choose one uniquely named static mesh actor.")
    actor = actors[0]
    if not _actor_id(actor) or actor.get_attach_parent_actor() or actor.get_attached_actors():
        raise ValueError("Choose an identified, unattached prop with no children.")
    return actor


def proposal_move(label, offset, instructions):
    """Capture a prop's baseline in the open level. Offset is in Unreal centimetres."""
    actor = _trial_actor(label)
    return dict(**_destination(), **_transform(actor), label=label, path=actor.get_path_name(),
                actorId=_actor_id(actor), offset=list(offset), instructions=instructions)


def _run_trial(hoard, test):
    plan = test["move"]
    label = plan["label"]
    target = {**plan, "location": [v+d for v, d in zip(plan["location"], plan["offset"])]}
    restore = test["state"] == "restore"
    start, end = (target, plan) if restore else (plan, target)
    title = ("Restore " if restore else "Test ") + label

    def verify():
        if any(plan[k] != v for k, v in _destination().items()):
            raise ValueError("Open the original project and level.")
        actor = _trial_actor(label)
        if actor.get_path_name() != plan["path"] or _actor_id(actor) != plan["actorId"]:
            raise ValueError("The prop has changed identity.")
        return actor

    def report(action, note):
        payload = {k: test[k] for k in ("name", "card", "revision")}
        payload.update(action=action, note=note, request_id=uuid.uuid4().hex)
        return hoard._call("/api/unreal/proposal-tests", payload)["revision"]

    actor = verify()
    current = _transform(actor)
    # A previous write may have succeeded before its acknowledgement reached Hoard.
    recovered = test["state"] != "requested" and _matches(end, current)
    if not recovered and not _matches(start, current):
        raise ValueError("The prop moved since review. Leaving it unchanged.")
    if not _ask([title, plan["level"], test["title"], f"Position in cm: {end['location']}",
                 "Confirm in memory only. Do not save while testing."]):
        return "Cancelled. No changes made."
    if test not in hoard._call("/api/unreal/proposal-tests")["tests"]:
        raise ValueError("The request changed. Check the canvas.")
    if test["state"] == "requested":
        test["revision"] = report("stage", "Staging in Unreal")
    actor = verify()
    if not _matches(current, _transform(actor)):
        raise ValueError("The prop moved during review. Leaving it unchanged.")
    if not recovered:
        error, residual = _write_step(title, [end], {label: [actor]})
        if error or residual:
            raise RuntimeError(error or "Could not verify the prop. Inspect before continuing.")
    if not _matches(end, _transform(verify())):
        raise ValueError("The prop did not reach its target. Check the level.")
    message = f"Restored {label} in {plan['level']}." if restore else plan["instructions"]
    report("restored" if restore else "ready", message)
    return message


def proposal_tests():
    try:
        hoard, _ = _hoard()
        tests = hoard._call("/api/unreal/proposal-tests")["tests"]
        message = _run_trial(hoard, tests[0]) if tests else "No prop tests or restores are waiting."
    except (client.HoardError, OSError, ValueError, RuntimeError) as error:
        message = str(error) + " Check the canvas and run Proposal tests again before saving."
    _dialog([message])


ENTRIES = (
    ("HoardStatus", "Status of selection", "Which Hoard card each selected actor's asset belongs to", "status"),
    ("HoardSendLevel", "Send level to Hoard", "Send this level's actors and cameras to Hoard. Changes nothing here.", "send_level"),
    ("HoardRunCaptures", "Run captures", "Capture the views requested in Hoard and send them back as drafts", "run_captures"),
    ("HoardGetCameras", "Get board cameras", "Add or update CineCameraActors for Hoard's board cameras (Ctrl+Z undoes)", "get_board_cameras"),
    ("HoardApplyPlans", "Apply plans", "Apply the plans staged in Hoard after a dry run (Ctrl+Z undoes each step)", "apply_plans"),
    ("HoardRestore", "Restore last apply", "Put the actors of the last applied plan in this level back", "restore_last_apply"),
    ("HoardTrials", "Proposal tests", "Try or restore one prop movement without saving", "proposal_tests"),
    ("HoardCheck", "Check connection", "Where the pairing code came from and whether Hoard answers", "check"),
)


def register_menu():
    """Add the Hoard menu to the Level Editor's main menu. Called by init_unreal.py at editor start."""
    menus = unreal.ToolMenus.get()
    main = menus.find_menu("LevelEditor.MainMenu")
    if not main:
        unreal.log_warning("Hoard: the Level Editor menu is not available.")
        return None
    menu = main.add_sub_menu("Hoard", "", "Hoard", "Hoard", "Hoard")
    for name, label, tip, function in ENTRIES:
        entry = unreal.ToolMenuEntry(name=name, type=unreal.MultiBlockType.MENU_ENTRY)
        entry.set_label(label)
        entry.set_tool_tip(tip)
        entry.set_string_command(unreal.ToolMenuStringCommandType.PYTHON, "",
                                 f"import hoard_unreal.editor as hoard_editor; hoard_editor.{function}()")
        menu.add_menu_entry("Hoard", entry)
    menus.refresh_all_widgets()
    return menu
