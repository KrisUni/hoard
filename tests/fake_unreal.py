"""A stand-in for the editor's `unreal` module: only the calls extension/unreal/editor.py makes, with the same
names and shapes as Unreal 5's Python API. It checks the script's logic and wiring; it says nothing about the
real API, which only the editor can confirm."""
import types


class _Props:
    def __init__(self, **props):
        self._props = props

    def get_editor_property(self, name):
        if name not in self._props:
            raise Exception(f"Failed to find property '{name}'")
        return self._props[name]


class Vector:
    def __init__(self, x, y, z):
        self.x, self.y, self.z = x, y, z


class Rotator:
    def __init__(self, roll=0.0, pitch=0.0, yaw=0.0):     # Unreal's Python constructor order
        self.roll, self.pitch, self.yaw = roll, pitch, yaw


class Object(_Props):
    def __init__(self, path="", **props):
        super().__init__(**props)
        self._path = path

    def get_path_name(self):
        return self._path

    def get_name(self):
        return self._path.rsplit(".", 1)[-1]


class Class(Object):
    pass


class SceneComponent(_Props):
    def __init__(self, location=(0, 0, 0), rotation=(0, 0, 0), **props):
        super().__init__(**props)
        self._location, self._rotation = location, rotation

    def get_world_location(self):
        return Vector(*self._location)

    def get_world_rotation(self):
        pitch, yaw, roll = self._rotation
        return Rotator(roll, pitch, yaw)


class StaticMeshComponent(SceneComponent):
    pass


class SkeletalMeshComponent(SceneComponent):
    pass


class CameraComponent(SceneComponent):
    pass


class CineCameraComponent(CameraComponent):
    pass


class CameraProjectionMode:
    PERSPECTIVE, ORTHOGRAPHIC = "perspective", "orthographic"


class Actor:
    def __init__(self, name, label, cls="/Script/Engine.StaticMeshActor", components=(), location=(0, 0, 0),
                 rotation=(0, 0, 0), scale=(1, 1, 1)):
        self.name, self.label, self.cls, self.components = name, label, cls, list(components)
        self.location, self.rotation, self.scale = location, rotation, scale

    def get_name(self):
        return self.name

    def get_actor_label(self):
        return self.label

    def get_class(self):
        return Class(self.cls)

    def get_components_by_class(self, cls):
        return [c for c in self.components if isinstance(c, cls)]

    def get_component_by_class(self, cls):
        found = self.get_components_by_class(cls)
        return found[0] if found else None

    def get_actor_location(self):
        return Vector(*self.location)

    def get_actor_rotation(self):
        pitch, yaw, roll = self.rotation
        return Rotator(roll, pitch, yaw)

    def get_actor_scale3d(self):
        return Vector(*self.scale)


class StaticMeshActor(Actor):
    pass


class CameraActor(Actor):
    pass


class CineCameraActor(CameraActor):
    pass


class _Subsystem:
    pass


class EditorActorSubsystem(_Subsystem):
    pass


class UnrealEditorSubsystem(_Subsystem):
    pass


class AppMsgType:
    OK = "ok"


class MultiBlockType:
    MENU_ENTRY = "menu-entry"


class ToolMenuStringCommandType:
    PYTHON = "python"


class ToolMenuEntry:
    def __init__(self, name, type):
        self.name, self.type, self.label, self.tip, self.command = name, type, "", "", None

    def set_label(self, label):
        self.label = label

    def set_tool_tip(self, tip):
        self.tip = tip

    def set_string_command(self, kind, custom, command):
        self.command = (kind, command)


class ToolMenu:
    def __init__(self, name):
        self.name, self.entries, self.subs = name, [], {}

    def add_sub_menu(self, owner, section, name, label, tool_tip=""):
        self.subs[name] = ToolMenu(name)
        self.subs[name].label = label
        return self.subs[name]

    def add_menu_entry(self, section, entry):
        self.entries.append(entry)


def install(world_path="/Game/Maps/Harbor.Harbor", actors=(), selected=()):
    """A fresh module object, with a level, its actors and a selection. Returns (module, record of dialogs)."""
    module = types.ModuleType("unreal")
    dialogs, logs = [], []
    menus = {"LevelEditor.MainMenu": ToolMenu("LevelEditor.MainMenu")}
    for cls in (Vector, Rotator, Object, StaticMeshComponent, SkeletalMeshComponent, CameraComponent, CineCameraComponent,
                CameraProjectionMode, Actor, StaticMeshActor, CameraActor, CineCameraActor, EditorActorSubsystem,
                UnrealEditorSubsystem, AppMsgType, MultiBlockType, ToolMenuStringCommandType, ToolMenuEntry):
        setattr(module, cls.__name__, cls)
    world = Object(world_path)
    actor_sub, editor_sub = EditorActorSubsystem(), UnrealEditorSubsystem()
    actor_sub.get_all_level_actors = lambda: list(actors)
    actor_sub.get_selected_level_actors = lambda: list(selected)
    editor_sub.get_editor_world = lambda: world
    module.get_editor_subsystem = lambda cls: {EditorActorSubsystem: actor_sub, UnrealEditorSubsystem: editor_sub}[cls]
    module.EditorDialog = types.SimpleNamespace(show_message=lambda title, text, kind: dialogs.append((title, text)))
    module.SystemLibrary = types.SimpleNamespace(get_game_name=lambda: "Harbor", get_engine_version=lambda: "5.4.4-0+++UE5")
    module.ToolMenus = types.SimpleNamespace(get=lambda: types.SimpleNamespace(
        find_menu=lambda name: menus.get(name), refresh_all_widgets=lambda: None))
    module.log = logs.append
    module.log_warning = logs.append
    module.menus = menus
    module.dialogs = dialogs
    return module
