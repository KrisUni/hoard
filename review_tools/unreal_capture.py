"""Run inside Unreal Editor's Python console in a prepared staging project.

Set HOARD_REVIEW_STAGE to the stage directory and HOARD_REVIEW_SPEC to a
JSON specification before starting the editor. See README.md.
"""
import json
import hashlib
import importlib.util
import os
from pathlib import Path
import uuid

import unreal


def run():
    stage = Path(os.environ["HOARD_REVIEW_STAGE"]).resolve()
    meta = json.loads((stage / "stage.json").read_text())
    project = (stage / "project").resolve()
    actual = Path(unreal.Paths.get_project_file_path()).resolve()
    if project not in actual.parents or actual.suffix.lower() != ".uproject":
        raise RuntimeError("Editor must open the isolated staging project")
    loader = importlib.util.spec_from_file_location("hoard_stage", Path(__file__).with_name("stage.py"))
    stage_tool = importlib.util.module_from_spec(loader)
    loader.loader.exec_module(stage_tool)
    reviewed, _ = stage_tool.review(stage)
    review_digest = hashlib.sha256(stage_tool.encode(reviewed)).hexdigest()
    spec = json.loads(Path(os.environ["HOARD_REVIEW_SPEC"]).read_text())
    labels = spec["cameras"]
    if not labels or len(set(labels)) != len(labels):
        raise ValueError("Provide unique camera actor labels")
    width, height = spec.get("resolution", [1280, 720])
    if not (1 <= width <= 8192 and 1 <= height <= 8192):
        raise ValueError("Invalid resolution")
    out = stage / ("capture-" + uuid.uuid4().hex)
    out.mkdir()
    editor = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    actors = editor.get_all_level_actors()
    registry = unreal.AssetRegistryHelpers.get_asset_registry()
    findings = []
    dependencies = {}
    packages = set(spec.get("packages", []))
    options = unreal.AssetRegistryDependencyOptions(
        include_soft_package_references=True, include_hard_package_references=True,
        include_searchable_names=False, include_soft_management_references=False,
        include_hard_management_references=False)
    for package in sorted(packages):
        refs = registry.get_dependencies(package, options)
        if refs is None:
            findings.append({"status": "Blocked", "reason": "Package unavailable", "package": package})
            continue
        refs = sorted(str(ref) for ref in refs)
        dependencies[package] = refs
        for ref in refs:
            if ref.startswith("/Game/") and ref not in packages:
                findings.append({"status": "Needs judgement", "reason": "Dependency outside declared packages",
                                 "package": package, "dependency": ref})
    captures = []
    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    for i, label in enumerate(labels):
        matches = [a for a in actors if a.get_actor_label() == label and isinstance(a, unreal.CameraActor)]
        if len(matches) != 1:
            findings.append({"status": "Blocked", "reason": "Camera missing or ambiguous", "camera": label})
            continue
        camera = matches[0]
        location, rotation = camera.get_actor_location(), camera.get_actor_rotation()
        component = camera.get_camera_component()
        capture = editor.spawn_actor_from_class(unreal.SceneCapture2D, location, rotation)
        try:
            comp = capture.get_editor_property("capture_component2d")
            comp.set_editor_property("capture_every_frame", False)
            comp.set_editor_property("capture_on_movement", False)
            comp.set_editor_property("fov_angle", component.get_editor_property("field_of_view"))
            target = unreal.RenderingLibrary.create_render_target2d(world, width, height)
            comp.set_editor_property("texture_target", target)
            comp.capture_scene()
            filename = "camera-%02d.png" % i
            unreal.RenderingLibrary.export_render_target(world, target, str(out), filename)
            captures.append({"camera": label, "file": filename, "location": str(location),
                             "rotation": str(rotation), "field_of_view": component.get_editor_property("field_of_view")})
        finally:
            editor.destroy_actor(capture)
    findings.append({"status": "Needs judgement", "reason": "Inspect lighting, collision, traversal and visual quality manually"})
    report = {"base_revision": meta["revision"], "review_digest": review_digest, "engine": unreal.SystemLibrary.get_engine_version(),
              "level": world.get_path_name(), "resolution": [width, height], "captures": captures,
              "dependencies": dependencies, "findings": findings,
              "conditions": spec.get("conditions", "Not recorded"),
              "note": "Scene capture uses camera transform and FOV. Camera post-process and gameplay are not reproduced."}
    (out / "report.json").write_text(json.dumps(report, indent=2))
    unreal.log("Hoard review evidence: " + str(out))
    return str(out)


run()
