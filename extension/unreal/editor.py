"""The only code that uses Unreal's `unreal` module (Canvas 1.24). Read-only: it reads the open level and the
selection on a menu press and never changes, saves or creates anything in the project.

Hoard menu (Level Editor main menu):
  Status of selection   which Hoard card each selected actor's asset belongs to, and its approval state
  Send level to Hoard   the actors that use /Game assets (with transforms) and the level's cameras
  Check connection      where the pairing code came from and whether Hoard answers
"""

import os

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


ENTRIES = (
    ("HoardStatus", "Status of selection", "Which Hoard card each selected actor's asset belongs to", "status"),
    ("HoardSendLevel", "Send level to Hoard", "Send this level's actors and cameras to Hoard. Changes nothing here.", "send_level"),
    ("HoardCheck", "Check connection", "Where the pairing code came from and whether Hoard answers", "check"),
)


def register_menu():
    """Add the Hoard menu to the Level Editor's main menu. Called by init_unreal.py at editor start."""
    menus = unreal.ToolMenus.get()
    main = menus.find_menu("LevelEditor.MainMenu")
    if not main:
        unreal.log_warning("Hoard: the Level Editor menu is not available.")
        return None
    menu = main.add_sub_menu("Hoard", "", "Hoard", "Hoard", "Hoard (read-only)")
    for name, label, tip, function in ENTRIES:
        entry = unreal.ToolMenuEntry(name=name, type=unreal.MultiBlockType.MENU_ENTRY)
        entry.set_label(label)
        entry.set_tool_tip(tip)
        entry.set_string_command(unreal.ToolMenuStringCommandType.PYTHON, "",
                                 f"import hoard_unreal.editor as hoard_editor; hoard_editor.{function}()")
        menu.add_menu_entry("Hoard", entry)
    menus.refresh_all_widgets()
    return menu
