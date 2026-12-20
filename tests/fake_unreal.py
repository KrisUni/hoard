"""A stand-in for the editor's `unreal` module: only the calls extension/unreal/editor.py makes, with the same
names and shapes as Unreal 5's Python API. It checks the script's logic and wiring; it says nothing about the
real API, which only the editor can confirm."""
import types
import uuid


class _Props:
    def __init__(self, **props):
        self._props = props

    def get_editor_property(self, name):
        if name not in self._props:
            raise Exception(f"Failed to find property '{name}'")
        return self._props[name]

    def set_editor_property(self, name, value):
        self._props[name] = value

    def modify(self):
        pass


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


class SceneCaptureComponent2D(SceneComponent):
    def capture_scene(self):
        self._props["captured"] = True


class SceneCapture2D:
    """Spawned as a class marker; see install() for the actor it becomes."""


class SceneCaptureSource:
    SCS_FINAL_COLOR_LDR = "final-color-ldr"


class TextureRenderTargetFormat:
    RTF_RGBA8_SRGB = "rgba8-srgb"


class Name(str):
    pass


class AppReturnType:
    YES, NO = "yes", "no"


class AssetRegistryDependencyOptions:
    def __init__(self, **options):
        self.options = options


# A 1×1 PNG, as RenderingLibrary.export_render_target would write for an RGBA8 target.
PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                    "1f15c4890000000d49444154789c63f8cfc0f01f0005000201a0f0a8b60000000049454e44ae426082")


class Actor:
    def __init__(self, name, label, cls="/Script/Engine.StaticMeshActor", components=(), location=(0, 0, 0),
                 rotation=(0, 0, 0), scale=(1, 1, 1)):
        self.name, self.label, self.cls, self.components = name, label, cls, list(components)
        self.location, self.rotation, self.scale = location, rotation, scale
        self.tags, self.folder, self.modified = [], "", 0
        self.actor_guid = uuid.uuid4().hex
        self.actor_instance_guid = uuid.uuid4().hex
        self.fail_move = False      # Canvas 1.26: an actor the engine refuses to move

    def get_editor_property(self, name):
        if name in ("actor_guid", "actor_instance_guid"):
            return types.SimpleNamespace(to_string=lambda: getattr(self, name))
        if name == "tags":
            return list(self.tags)
        if name == "capture_component2d":
            return self.components[0]
        raise Exception(f"Failed to find property '{name}'")

    def set_editor_property(self, name, value):
        if name != "tags":
            raise Exception(f"Failed to find property '{name}'")
        self.tags = list(value)

    def set_actor_label(self, label):
        self.label = label

    def set_folder_path(self, path):
        self.folder = path

    def modify(self):
        self.modified += 1

    def set_actor_location_and_rotation(self, location, rotation, sweep, teleport):
        if self.fail_move:
            raise Exception(f"{self.label} is locked")
        self.location = (location.x, location.y, location.z)
        self.rotation = (rotation.pitch, rotation.yaw, rotation.roll)

    def set_actor_scale3d(self, scale):
        self.scale = (scale.x, scale.y, scale.z)

    def get_cine_camera_component(self):
        return self.components[0]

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
    OK, YES_NO = "ok", "yes-no"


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


def install(world_path="/Game/Maps/Harbor.Harbor", actors=(), selected=(), answer="yes", dependencies=None, fail_render=False):
    """A fresh module object, with a level, its actors and a selection. Dialogs, spawned and destroyed actors,
    transactions and render targets are recorded on the module."""
    module = types.ModuleType("unreal")
    dialogs, logs = [], []
    actors = list(actors)
    spawned, destroyed, transactions, targets = [], [], [], []
    menus = {"LevelEditor.MainMenu": ToolMenu("LevelEditor.MainMenu")}
    for cls in (Vector, Rotator, Object, StaticMeshComponent, SkeletalMeshComponent, CameraComponent, CineCameraComponent,
                CameraProjectionMode, Actor, StaticMeshActor, CameraActor, CineCameraActor, EditorActorSubsystem,
                UnrealEditorSubsystem, AppMsgType, MultiBlockType, ToolMenuStringCommandType, ToolMenuEntry,
                SceneCapture2D, SceneCaptureSource, TextureRenderTargetFormat, Name, AppReturnType, AssetRegistryDependencyOptions):
        setattr(module, cls.__name__, cls)
    world = Object(world_path)
    actor_sub, editor_sub = EditorActorSubsystem(), UnrealEditorSubsystem()
    actor_sub.get_all_level_actors = lambda: list(actors)

    def spawn(cls, location, rotation, transient=False):
        pose = dict(location=(location.x, location.y, location.z), rotation=(rotation.pitch, rotation.yaw, rotation.roll))
        if cls is SceneCapture2D:
            actor = Actor("SceneCapture2D_0", "SceneCapture2D", "/Script/Engine.SceneCapture2D",
                          components=[SceneCaptureComponent2D()], **pose)
            actor.transient = transient
        elif cls is CineCameraActor:
            filmback = Object("", sensor_width=23.76, sensor_height=13.365)
            actor = CineCameraActor(f"CineCameraActor_{len(spawned)}", "CineCameraActor", "/Script/CinematicCamera.CineCameraActor",
                                    components=[CineCameraComponent(filmback=filmback, current_focal_length=35.0,
                                                                    projection_mode=CameraProjectionMode.PERSPECTIVE)], **pose)
        else:
            raise Exception("unexpected spawn")
        spawned.append(actor)
        actors.append(actor)
        return actor

    def destroy(actor):
        destroyed.append(actor)
        actors.remove(actor)
        return True

    actor_sub.spawn_actor_from_class = spawn
    actor_sub.destroy_actor = destroy
    actor_sub.get_selected_level_actors = lambda: list(selected)
    editor_sub.get_editor_world = lambda: world
    module.get_editor_subsystem = lambda cls: {EditorActorSubsystem: actor_sub, UnrealEditorSubsystem: editor_sub}[cls]
    answers = list(answer) if isinstance(answer, (list, tuple)) else None

    def show(title, text, kind):
        dialogs.append((title, text))
        reply = (answers.pop(0) if answers else "yes") if answers is not None else answer
        return AppReturnType.YES if reply == "yes" else AppReturnType.NO
    module.EditorDialog = types.SimpleNamespace(show_message=show)

    def create_target(world_context, width, height, fmt):
        target = {"size": (width, height), "format": fmt}
        targets.append(target)
        return target

    def export(world_context, target, folder, name):
        if fail_render:
            raise Exception("render target export failed")
        with open(f"{folder}/{name}", "wb") as handle:
            handle.write(PNG)
    module.RenderingLibrary = types.SimpleNamespace(create_render_target2d=create_target, export_render_target=export)
    deps = dependencies or {}
    module.AssetRegistryHelpers = types.SimpleNamespace(get_asset_registry=lambda: types.SimpleNamespace(
        get_dependencies=lambda path, options: deps.get(path)))

    class ScopedEditorTransaction:
        def __init__(self, text):
            self.text = text

        def __enter__(self):
            transactions.append(self.text)
            return self

        def __exit__(self, *exc):
            return False
    module.ScopedEditorTransaction = ScopedEditorTransaction
    module.spawned, module.destroyed, module.transactions, module.targets, module.level_actors = spawned, destroyed, transactions, targets, actors
    module.SystemLibrary = types.SimpleNamespace(get_game_name=lambda: "Harbor", get_engine_version=lambda: "5.4.4-0+++UE5")
    module.ToolMenus = types.SimpleNamespace(get=lambda: types.SimpleNamespace(
        find_menu=lambda name: menus.get(name), refresh_all_widgets=lambda: None))
    module.log = logs.append
    module.log_warning = logs.append
    module.menus = menus
    module.dialogs = dialogs
    return module
