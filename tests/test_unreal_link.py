"""Canvas 1.24: Unreal, read-only. Pairing, the offline level scan, level sends, status, the asset view, and the
editor script driven through a stand-in `unreal` module against a real Hoard server."""
import base64
import hashlib
import importlib
import importlib.util
import io
import json
import os
from pathlib import Path
import struct
import sys
import tempfile
import threading
import unittest
from unittest import mock
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import zipfile
import zlib

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from classic_boards import add_gates  # noqa: E402
from config import Config  # noqa: E402
import server  # noqa: E402
import fake_unreal  # noqa: E402
import uasset_fixture  # noqa: E402


def blank_png(width, height):
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))

    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    pixels = zlib.compress(bytes((width + 1) * height))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", pixels) + chunk(b"IEND", b"")


def _module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


convert = _module("hoard_unreal_convert_link_test", ROOT / "extension" / "unreal" / "convert.py")


def boards():
    cards = [{"id": "bridge", "kind": "draft", "caption": "Bridge", "revisionId": "v2",
              "revisions": [{"id": "v1", "title": "Bridge", "url": "/drafts/" + "a" * 64 + ".glb"},
                            {"id": "v2", "title": "Bridge v2", "url": "/drafts/" + "b" * 64 + ".glb"}]}]
    frame = {"cards": cards, "approvals": [{"id": "ap1", "cardId": "bridge", "revisionId": "v1", "snapshot": {}}],
             "pick": "bridge", "pickInfo": {"by": "person", "revisionId": "v1"}}
    camera = {"id": "cam-1", "name": "Shot 010", "projection": "perspective", "position": [0, -10, 1.7],
              "rotation": [0.766044, 0.642788, 0, 0], "euler": [80, 0, 0], "target": [0, 0, 0], "lens": 35, "sensor": 36,
              "fov": 32.269, "aspect": 1.777778, "units": "metres", "axes": "z-up"}
    game = {"cards": [], "approvals": [], "approvalId": None}
    data = {"boards": [{"id": "east", "title": "East", "recipe": "location", "stage": "build", "cameras": [camera],
                        "frames": {"build": frame, "game": game}}]}
    add_gates(data)
    return data


def tree_digest(folder):
    digest = hashlib.sha256()
    for path in sorted(Path(folder).rglob("*")):
        digest.update(str(path.relative_to(folder)).encode())
        if path.is_file():
            digest.update(path.read_bytes())
    return digest.hexdigest()


class UnrealFixture(unittest.TestCase):
    """Hoard over an Unreal project: Maps/Harbor.umap names SM_Bridge and SM_Rock; Maps/Open is a World Partition
    level whose external actor package names SM_Bridge."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.project = base / "project" / "Harbor"
        content = self.project / "Content"
        (content / "Maps").mkdir(parents=True)
        (self.project / "Harbor.uproject").write_text("{}")
        (content / "Maps" / "Harbor.umap").write_bytes(uasset_fixture.package(
            ["None", "/Script/Engine", "/Game/Props/SM_Bridge", "/Game/Props/SM_Rock", "StaticMeshActor"],
            package_name="/Game/Maps/Harbor"))
        (content / "Maps" / "Open.umap").write_bytes(uasset_fixture.package(["None", "/Script/Engine"], package_name="/Game/Maps/Open"))
        external = content / "__ExternalActors__" / "Maps" / "Open" / "4" / "AB"
        external.mkdir(parents=True)
        (external / "KX0Y8C2Q.uasset").write_bytes(uasset_fixture.package(
            ["None", "/Game/Props/SM_Bridge", "/Game/Maps/Open"], package_name="/Game/__ExternalActors__/Maps/Open/4/AB/KX0Y8C2Q",
            ue5=1017, legacy=-9))
        (content / "Props").mkdir()
        (content / "Props" / "SM_Bridge.uasset").write_bytes(uasset_fixture.package(["None"], package_name="/Game/Props/SM_Bridge"))
        cfg = Config(None, {"name": "Fixture", "libraries": [
            {"id": "project", "kind": "unreal", "path": "Harbor/Content", "project": True}]}, base=base / "project")
        self.httpd = server.build_server(cfg, port=0, workspace=base / "private", watch=False)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop)
        self.state = self.httpd.RequestHandlerClass.state
        self.url = "http://127.0.0.1:" + str(self.httpd.server_port)
        self.call("/api/workspace/boards", {"revision": 0, "data": boards()})
        self.asset = next(a["id"] for a in self.state.registry.list() if a["placements"])
        self.before = tree_digest(self.project)

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)
        self.state.jobs.close()

    def call(self, path, body=None, expected=200, token=None, raw=False):
        headers = {"Content-Type": "application/json", **({"X-Hoard-Token": token} if token else {})}
        request = Request(self.url + path, data=None if body is None else json.dumps(body).encode(), headers=headers)
        try:
            with urlopen(request, timeout=10) as response:
                status, data = response.status, response.read()
        except HTTPError as error:
            status, data = error.code, error.read()
        self.assertEqual(status, expected, data[:300])
        return data if raw else json.loads(data)

    def pair(self):
        code = self.call("/api/connections/unreal/pair", {})["code"]
        port, token = convert.parse_code(code)
        self.assertEqual(port, self.httpd.server_port)
        return code, token

    def link(self, path="/Game/Props/SM_Bridge"):
        self.call(f"/api/assets/{self.asset}/representations", {"role": "unreal", "ref": {"path": path}})


class UnrealLinkTest(UnrealFixture):
    def test_pairing_is_required_separate_and_revocable(self):
        self.call("/api/unreal/hello", expected=401)
        blender = self.call("/api/connections/blender/pair", {})["code"]
        self.call("/api/unreal/hello", token=blender.rsplit(":", 1)[1], expected=401)   # Blender's code is not Unreal's
        code, token = self.pair()
        self.assertEqual(self.call("/api/unreal/hello", token=token)["workspace"], "Fixture")
        self.call("/api/unreal/hello", token="x" * 43, expected=401)
        clients = {c["id"]: c for c in self.call("/api/connections")["clients"]}
        self.assertTrue(clients["unreal"]["extension"] and clients["unreal"]["extensionLive"])
        self.assertTrue(clients["blender"]["extension"])
        self.call("/api/connections/unreal/pair", {}, expected=400)        # already paired
        archive = zipfile.ZipFile(io.BytesIO(self.call("/api/unreal/extension.zip", raw=True)))
        self.assertEqual(sorted(archive.namelist()), ["Hoard/hoard_unreal/__init__.py", "Hoard/hoard_unreal/client.py",
                                                      "Hoard/hoard_unreal/convert.py", "Hoard/hoard_unreal/editor.py",
                                                      "Hoard/init_unreal.py", "Hoard/pairing.txt"])
        self.assertEqual(archive.read("Hoard/pairing.txt").decode().strip(), code)
        self.call("/api/connections/unreal/unpair", {})
        self.call("/api/unreal/hello", token=token, expected=401)
        archive = zipfile.ZipFile(io.BytesIO(self.call("/api/unreal/extension.zip", raw=True)))
        self.assertNotIn("Hoard/pairing.txt", archive.namelist())
        self.assertTrue(self.call("/api/blender/hello", token=blender.rsplit(":", 1)[1])["connected"])

    def test_offline_scan_finds_levels(self):
        self.link()
        view = self.call(f"/api/unreal-data/asset/{self.asset}")
        self.assertEqual(view["paths"], ["/Game/Props/SM_Bridge"])
        self.assertEqual(view["levels"], [{"level": "/Game/Maps/Harbor", "packages": 1}, {"level": "/Game/Maps/Open", "packages": 1}])
        self.assertEqual(view["actors"], [])
        self.assertEqual(self.call("/api/unreal-data/paths")["paths"], ["/Game/Props/SM_Rock"])
        # A level saved again is read again (rescan=1 skips the 30-second cache).
        (self.project / "Content" / "Maps" / "Harbor.umap").write_bytes(uasset_fixture.package(
            ["None", "/Game/Props/SM_Rock"], package_name="/Game/Maps/Harbor"))
        self.before = tree_digest(self.project)
        view = self.call(f"/api/unreal-data/asset/{self.asset}?rescan=1")
        self.assertEqual([level["level"] for level in view["levels"]], ["/Game/Maps/Open"])
        self.call("/api/unreal-data/asset/nope", expected=404)

    def test_empty_send_does_not_confirm_a_reference(self):
        _, token = self.pair()
        self.link()
        self.call("/api/unreal/level", {"level": "/Game/Maps/Harbor.Harbor", "actors": [], "cameras": []}, token=token)
        view = self.call(f"/api/unreal-data/asset/{self.asset}")
        self.assertTrue(view["editorSends"]["/Game/Maps/Harbor"])
        self.assertEqual(view["actors"], [])

    def test_level_send_status_and_cameras(self):
        _, token = self.pair()
        self.link()
        boards_before = self.call("/api/workspace/boards")
        level = {"level": "/Game/Maps/Harbor.Harbor", "project": "Harbor", "engine": "5.4.4", "by": "Sam",
                 "actors": [{"name": "StaticMeshActor_3", "label": "Bridge_1", "class": "StaticMeshActor",
                             "assets": ["/Game/Props/SM_Bridge.SM_Bridge", "/Engine/BasicShapes/Cube.Cube"],
                             "location": [100, -200, 50], "rotation": [0, -90, 0], "scale": [1, 1, 2]},
                            {"name": "Light", "label": "Sun", "assets": ["/Script/Engine.DirectionalLight"]},
                            {"name": "Rock_2", "label": "Rock", "assets": ["/Game/Props/SM_Rock.SM_Rock"]}],
                 "cameras": [{"name": "CineCameraActor_1", "label": "Shot 010", "location": [0, 1000, 170],
                              "rotation": [-10, -90, 0], "focal": 35, "sensor": [36, 20.25]}]}
        answer = self.call("/api/unreal/level", level, token=token)
        self.assertEqual((answer["level"], answer["actors"], answer["linkedActors"], answer["cameras"], answer["unlinkedPaths"]),
                         ("/Game/Maps/Harbor", 2, 1, 1, 1))
        view = self.call(f"/api/unreal-data/asset/{self.asset}")
        self.assertEqual([a["label"] for a in view["actors"]], ["Bridge_1"])
        actor = view["actors"][0]
        self.assertEqual(actor["location"], [1.0, 2.0, 0.5])            # Unreal cm, left-handed -> Hoard metres
        self.assertEqual(actor["unreal"]["scale"], [1.0, 1.0, 2.0])
        cameras = self.call("/api/unreal-data/cameras")["levels"]
        self.assertEqual(len(cameras), 1)
        camera = cameras[0]["cameras"][0]
        self.assertEqual((camera["name"], camera["lens"], camera["position"]), ("Shot 010", 35.0, [0.0, -10.0, 1.7]))
        self.assertEqual(camera["euler"], [80.0, 0.0, 0.0])               # looks along +Y, 10° down
        self.assertTrue(camera["id"].startswith("ue-") and camera["fromUnreal"]["actor"] == "CineCameraActor_1")
        # Sending again replaces the level's record; the camera keeps its id.
        self.call("/api/unreal/level", level, token=token)
        self.assertEqual(self.call("/api/unreal-data/cameras")["levels"][0]["cameras"][0]["id"], camera["id"])
        # Status of the selection.
        status = self.call("/api/unreal/status", {"items": [{"path": "/Game/Props/SM_Bridge.SM_Bridge", "actors": ["Bridge_1"]},
                                                            {"path": "/Game/Props/SM_Rock", "actors": ["Rock"]}]}, token=token)
        bridge, rock = status["paths"]
        self.assertEqual(bridge["assets"][0]["status"], "draft")
        place = bridge["assets"][0]["placements"][0]
        self.assertEqual((place["boardTitle"], place["pickedRevision"], place["shownPicked"]), ("East", 1, False))
        self.assertEqual(rock["assets"], [])
        # Nothing on the board changed, and the workspace document cannot be written from outside.
        self.assertEqual(self.call("/api/workspace/boards"), boards_before)
        self.call("/api/workspace/unreal", {"revision": 2, "data": {}}, expected=403)
        self.assertEqual(tree_digest(self.project), self.before)

    def test_refusals(self):
        _, token = self.pair()
        self.call("/api/unreal/level", {"level": "/Temp/Untitled_1.Untitled_1"}, token=token, expected=400)
        self.call("/api/unreal/level", {"level": "/Game/Maps/Harbor", "actors": [{}] * 2001}, token=token, expected=400)
        self.call("/api/unreal/level", {"level": "/Game/Maps/Harbor", "cameras": [{"name": "C", "location": [0, 0], "rotation": [0, 0, 0]}]},
                  token=token, expected=400)
        self.call("/api/unreal/status", {"items": "x"}, token=token, expected=400)
        self.call("/api/unreal/nothing", {}, token=token, expected=404)

    def test_library_items_link_automatically(self):
        """A card made from the project's Unreal library is linked to its /Game path without Add link."""
        with self.state.lock:
            self.state.items.append({"uid": "u-bridge", "id": "project/Props/SM_Bridge.uasset", "ue": "/Game/Props/SM_Bridge.SM_Bridge",
                                     "offline": False})
        self.call(f"/api/assets/{self.asset}/representations", {"role": "other", "ref": {"catalogue": "u-bridge"}})
        self.assertEqual(self.state.unreal.linked_paths(), {"/Game/Props/SM_Bridge": {self.asset}})

    def test_keeps_the_newest_levels(self):
        _, token = self.pair()
        for n in range(22):
            self.call("/api/unreal/level", {"level": f"/Game/Maps/L{n:02d}"}, token=token)
        levels = self.call("/api/unreal-data/cameras")["levels"]
        self.assertEqual(len(levels), 20)


class CaptureTest(UnrealFixture):
    """Canvas 1.25: a capture requested in Hoard, run by Unreal, returned as a ready draft with a report."""

    def request(self, expected=200, **extra):
        body = {"board": "east", "stage": "build", "card": "bridge", "cameras": ["cam-1"], "resolution": [1280, 720], **extra}
        return self.call("/api/unreal-data/capture", body, expected=expected)

    def test_request_run_and_report(self):
        _, token = self.pair()
        self.link()
        boards_before = self.call("/api/workspace/boards")
        made = self.request()
        self.assertTrue(made["paired"])
        job = made["jobs"][0]
        self.assertEqual((job["kind"], job["status"], job["route"]["card"], job["capture"]["paths"]),
                         ("capture", "queued", "bridge", ["/Game/Props/SM_Bridge"]))
        waiting = self.call("/api/unreal/captures", token=token)["captures"]
        self.assertEqual(len(waiting), 1)
        item = waiting[0]
        self.assertEqual((item["camera"], item["cardName"], item["stageLabel"], item["size"]), ("Shot 010", "Bridge", "Build", [1280, 720]))
        self.assertEqual(item["unreal"]["location"], [0.0, 1000.0, 170.0])
        self.assertEqual(item["unreal"]["rotation"], [-10.0, -90.0, 0.0])
        self.call("/api/unreal/captures", expected=401)
        self.call(f"/api/unreal/captures/{job['id']}/claim", {}, token=token)
        self.assertEqual(self.call(f"/api/jobs/{job['id']}")["status"], "working")
        report = {"level": "/Game/Maps/Harbor.Harbor", "engine": "5.4.4", "project": "Harbor",
                  "pose": {"location": [0, 1000, 170], "rotation": [-10, -90, 0]},
                  "actors": [{"name": "SM_3", "label": "Bridge_1", "assets": ["/Game/Props/SM_Bridge.SM_Bridge"]}],
                  "dependencies": {"/Game/Props/SM_Bridge": ["/Game/Props/M_Stone", "/Script/Engine"]}}
        done = self.call(f"/api/unreal/captures/{job['id']}/result",
                         {"data": base64.b64encode(blank_png(1280, 720)).decode(), "report": report}, token=token)
        self.assertEqual(done["status"], "ready")
        self.assertTrue(done["results"][0]["url"].endswith(".png"))
        findings = done["source"]["report"]["findings"]
        self.assertEqual(done["source"]["report"]["size"], [1280, 720])
        self.assertEqual(done["source"]["report"]["requestedSize"], [1280, 720])
        self.assertEqual([f["status"] for f in findings], ["ok", "ok", "ok", "info"])
        self.assertIn("/Game/Props/SM_Bridge is placed 1 time in Harbor.", [f["text"] for f in findings])
        self.assertIn("2 direct dependencies", findings[2]["text"])
        self.assertEqual(done["source"]["report"]["level"], "/Game/Maps/Harbor")
        # Finished: no longer offered to Unreal, and a second result is refused.
        self.assertEqual(self.call("/api/unreal/captures", token=token)["captures"], [])
        self.call(f"/api/unreal/captures/{job['id']}/result", {"data": base64.b64encode(fake_unreal.PNG).decode()}, token=token, expected=400)
        self.call(f"/api/jobs/{job['id']}/retry", {}, expected=400)
        self.call(f"/api/jobs/{job['id']}/dismiss", {})
        self.assertTrue(self.call(f"/api/jobs/{job['id']}")["dismissed"])
        # Nothing on the board changed; nothing was picked; no agent can see the job.
        self.assertEqual(self.call("/api/workspace/boards"), boards_before)
        self.assertNotIn(job["id"], json.dumps(self.state.jobs.paired("claude", "x", {"op": "list"})))
        self.assertEqual(tree_digest(self.project), self.before)

    def test_findings_when_things_differ(self):
        _, token = self.pair()
        job = self.request()["jobs"][0]        # not linked to Unreal yet
        # The board camera moves after the request, and Unreal reports a different pose.
        data = self.call("/api/workspace/boards")
        data["data"]["boards"][0]["cameras"][0]["position"] = [3, -10, 1.7]
        self.call("/api/workspace/boards", {"revision": data["revision"], "data": data["data"]})
        done = self.call(f"/api/unreal/captures/{job['id']}/result", {"data": base64.b64encode(fake_unreal.PNG).decode(),
                         "report": {"level": "/Game/Maps/Harbor", "pose": {"location": [0, 1010, 170], "rotation": [-10, -90, 0]}}}, token=token)
        texts = [f"{f['status']}: {f['text']}" for f in done["source"]["report"]["findings"]]
        self.assertIn("check: The capture camera was 10 cm and 0° away from Shot 010.", texts)
        self.assertIn("check: Shot 010 changed on the board after this capture was requested. Capture again to match.", texts)
        self.assertTrue(any(t.startswith("info: This card's asset is not linked") for t in texts))
        # Linked but not placed, and missing from the asset registry.
        self.link()
        job = self.request()["jobs"][0]
        done = self.call(f"/api/unreal/captures/{job['id']}/result", {"data": base64.b64encode(fake_unreal.PNG).decode(),
                         "report": {"level": "/Game/Maps/Open", "pose": {"location": [300, 1000, 170], "rotation": [-10, -90, 0]},
                                    "actors": [], "dependencies": {"/Game/Props/SM_Bridge": None}}}, token=token)
        statuses = {f["status"] for f in done["source"]["report"]["findings"]}
        self.assertTrue({"check", "blocked"} <= statuses)

    def test_refusals_cancel_and_fail(self):
        _, token = self.pair()
        self.request(cameras=["nope"], expected=400)
        self.request(resolution=[999, 999], expected=400)
        self.request(card="gone", expected=400)
        self.request(stage="nowhere", expected=400)
        # A new card in the In game phase: no card yet, so the draft asks for its lane when added.
        job = self.request(stage="game", card=None)["jobs"][0]
        self.assertEqual(job["route"], {"cardName": "", "revision": ""})
        self.call(f"/api/jobs/{job['id']}/cancel", {})
        self.assertEqual(self.call("/api/unreal/captures", token=token)["captures"], [])
        self.call(f"/api/unreal/captures/{job['id']}/claim", {}, token=token, expected=400)
        job = self.request()["jobs"][0]
        failed = self.call(f"/api/unreal/captures/{job['id']}/fail", {"message": "No render target"}, token=token)
        self.assertEqual((failed["status"], failed["message"]), ("failed", "No render target"))
        job = self.request()["jobs"][0]
        self.call(f"/api/unreal/captures/{job['id']}/result", {"data": base64.b64encode(b"GIF89a....").decode()}, token=token, expected=400)
        self.call("/api/unreal/captures/" + "f" * 32 + "/claim", {}, token=token, expected=404)
        # From 3D Focus: filed under In game, checked against the Build card's linked asset.
        self.link()
        job = self.request(stage="game", card=None, source={"stage": "build", "card": "bridge"})["jobs"][0]
        self.assertEqual((job["stage"], job["route"]["for"], job["capture"]["paths"]),
                         ("game", {"stage": "build", "card": "bridge"}, ["/Game/Props/SM_Bridge"]))
        self.request(stage="game", card=None, source={"stage": "build", "card": "gone"}, expected=400)
        # A locked asset takes no new drafts.
        self.call(f"/api/assets/{self.asset}/lock", {"locked": True})
        self.request(expected=423)

    def test_board_cameras_for_unreal(self):
        _, token = self.pair()
        boards = self.call("/api/unreal/cameras", token=token)["boards"]
        self.assertEqual([(b["id"], b["title"], [c["name"] for c in b["cameras"]]) for b in boards], [("east", "East", ["Shot 010"])])
        values = boards[0]["cameras"][0]["unreal"]
        self.assertEqual((values["focalLength"], values["sensorWidth"], values["sensorHeight"]), (35.0, 36.0, 20.25))


class EditorScriptTest(UnrealFixture):
    """extension/unreal/editor.py, installed from the downloaded zip, run against a stand-in `unreal` module."""

    def load(self, **world):
        folder = Path(self.temp.name) / "ue-python"
        zipfile.ZipFile(io.BytesIO(self.call("/api/unreal/extension.zip", raw=True))).extractall(folder)
        fake = fake_unreal.install(**world)
        for name in [m for m in sys.modules if m == "hoard_unreal" or m.startswith("hoard_unreal.")]:
            del sys.modules[name]
        patcher = mock.patch.dict(sys.modules, {"unreal": fake})
        patcher.start()
        self.addCleanup(patcher.stop)
        sys.path.insert(0, str(folder / "Hoard"))
        self.addCleanup(sys.path.remove, str(folder / "Hoard"))
        home = mock.patch.dict(os.environ, {"HOME": str(Path(self.temp.name) / "home"), "USERPROFILE": str(Path(self.temp.name) / "home")})
        home.start()
        self.addCleanup(home.stop)
        os.environ.pop("HOARD_PAIRING", None)
        _module("init_unreal_test", folder / "Hoard" / "init_unreal.py")    # what the editor runs at start
        return fake, importlib.import_module("hoard_unreal.editor")

    def scene(self):
        um = fake_unreal
        bridge = um.StaticMeshActor("StaticMeshActor_3", "Bridge_1", components=[
            um.StaticMeshComponent(static_mesh=um.Object("/Game/Props/SM_Bridge.SM_Bridge"))],
            location=(100, -200, 50), rotation=(0, -90, 0))
        door = um.Actor("BP_Door_C_1", "Door", cls="/Game/BP/BP_Door.BP_Door_C", components=[
            um.SkeletalMeshComponent(skeletal_mesh_asset=um.Object("/Game/Chars/SK_Door.SK_Door"))])
        cube = um.StaticMeshActor("Cube", "Cube", components=[um.StaticMeshComponent(static_mesh=um.Object("/Engine/BasicShapes/Cube.Cube"))])
        cine = um.CineCameraActor("CineCameraActor_1", "Shot 010", components=[um.CineCameraComponent(
            location=(0, 1000, 170), rotation=(-10, -90, 0), current_focal_length=35.0,
            filmback=um.Object("", sensor_width=36.0, sensor_height=20.25), projection_mode=um.CameraProjectionMode.PERSPECTIVE)])
        plain = um.CameraActor("CameraActor_2", "Top", components=[um.CameraComponent(
            location=(0, 0, 2000), rotation=(-90, 0, 0), field_of_view=90.0, aspect_ratio=16 / 9,
            projection_mode=um.CameraProjectionMode.ORTHOGRAPHIC, ortho_width=1600.0)])
        return [bridge, door, cube, cine, plain], [bridge, cube]

    def test_menu_send_and_status(self):
        self.link()
        actors, selected = self.scene()
        unpaired, editor = self.load(actors=actors, selected=selected)
        menu = unpaired.menus["LevelEditor.MainMenu"].subs["Hoard"]
        self.assertEqual([e.label for e in menu.entries], ["Status of selection", "Send level to Hoard", "Run captures",
                                                         "Get board cameras", "Apply plans", "Restore last apply",
                                                         "Proposal tests", "Check connection"])
        self.assertTrue(all(e.command[1].startswith("import hoard_unreal.editor") for e in menu.entries))
        editor.send_level()
        self.assertIn("No pairing code", unpaired.dialogs[-1][1])
        # Paired before downloading: the zip carries the code.
        code, _ = self.pair()
        fake, editor = self.load(actors=actors, selected=selected)
        editor.check()
        self.assertIn("Connected to Hoard workspace Fixture", fake.dialogs[-1][1])
        self.assertIn("pairing.txt", fake.dialogs[-1][1])
        editor.send_level()
        self.assertIn("Sent Harbor: 2 actors with project assets, 2 cameras. Nothing changed in Unreal.", fake.dialogs[-1][1])
        self.assertIn("3D Focus", fake.dialogs[-1][1])
        cameras = {c["name"]: c for c in self.call("/api/unreal-data/cameras")["levels"][0]["cameras"]}
        self.assertEqual(cameras["Shot 010"]["euler"], [80.0, 0.0, 0.0])
        self.assertEqual((cameras["Top"]["projection"], cameras["Top"]["orthoScale"], cameras["Top"]["position"]),
                         ("orthographic", 16.0, [0.0, 0.0, 20.0]))
        self.assertEqual(cameras["Top"]["euler"][:2], [0.0, 0.0])          # straight down
        view = self.call(f"/api/unreal-data/asset/{self.asset}")
        self.assertEqual([a["label"] for a in view["actors"]], ["Bridge_1"])
        self.assertIn("/Game/BP/BP_Door", self.call("/api/unreal-data/paths")["paths"])
        editor.status()
        title, text = fake.dialogs[-1]
        self.assertEqual(title, "Hoard · Fixture")
        self.assertIn("/Game/Props/SM_Bridge  (Bridge_1)", text)
        self.assertIn("East / Build / Bridge: v2 shown, v1 picked", text)
        # The code in HOARD_PAIRING wins; an unpaired code is refused with a message, not an exception.
        with mock.patch.dict(os.environ, {"HOARD_PAIRING": code.rsplit(":", 1)[0] + ":" + "z" * 43}):
            editor.check()
        self.assertIn("Pair the editor script again", fake.dialogs[-1][1])
        self.assertEqual(tree_digest(self.project), self.before)

    def test_ortho_scale_changed_while_waiting(self):
        self.pair()
        _, editor = self.load(actors=[])
        for scale in (8, 16):
            doc = self.call("/api/workspace/boards")
            doc["data"]["boards"][0]["cameras"][0].update(projection="orthographic", orthoScale=scale)
            self.call("/api/workspace/boards", {"revision": doc["revision"], "data": doc["data"]})
            if scale == 8:
                job = self.call("/api/unreal-data/capture", {"board": "east", "stage": "game", "cameras": ["cam-1"]})["jobs"][0]
        editor.run_captures()
        report = self.call("/api/jobs/" + job["id"])["source"]["report"]
        self.assertTrue(any("changed on the board" in f["text"] for f in report["findings"]))
        self.assertIn("1×1 px", report["findings"][-1]["text"])
        self.assertEqual((report["size"], report["requestedSize"]), ([1, 1], [1920, 1080]))

    def test_run_captures_and_get_board_cameras(self):
        self.link()
        self.pair()
        actors, _ = self.scene()
        fake, editor = self.load(actors=actors, dependencies={"/Game/Props/SM_Bridge": ["/Game/Props/M_Stone"]})
        menu = fake.menus["LevelEditor.MainMenu"].subs["Hoard"]
        self.assertIn("Run captures", [e.label for e in menu.entries])
        editor.run_captures()
        self.assertIn("No captures are waiting", fake.dialogs[-1][1])
        job = self.call("/api/unreal-data/capture", {"board": "east", "stage": "build", "card": "bridge", "cameras": ["cam-1"],
                                                     "resolution": [1920, 1080]})["jobs"][0]
        # Saying No leaves the request waiting.
        no, editor = self.load(actors=actors, answer="no")
        editor.run_captures()
        self.assertIn("Capture 1 view in /Game/Maps/Harbor.Harbor?", no.dialogs[-1][1])
        self.assertEqual(self.call(f"/api/jobs/{job['id']}")["status"], "queued")
        fake, editor = self.load(actors=actors, dependencies={"/Game/Props/SM_Bridge": ["/Game/Props/M_Stone"]})
        editor.run_captures()
        self.assertIn("Shot 010 for Bridge (East / Build), 1920 × 1080", fake.dialogs[0][1])
        self.assertIn("Shot 010: sent", fake.dialogs[-1][1])
        done = self.call(f"/api/jobs/{job['id']}")
        self.assertEqual(done["status"], "ready")
        self.assertEqual([f["status"] for f in done["source"]["report"]["findings"]], ["ok", "ok", "ok", "info", "check"])
        capture = fake.spawned[0]
        self.assertTrue(capture.transient)
        self.assertEqual(fake.destroyed, [capture], "the capture actor is removed again")
        self.assertEqual(capture.location, (0.0, 1000.0, 170.0))
        component = capture.components[0]
        self.assertEqual((component.get_editor_property("fov_angle"), component.get_editor_property("capture_source")),
                         (54.432, "final-color-ldr"))
        self.assertEqual(fake.targets[0]["size"], (1920, 1080))
        # An engine error is reported to Hoard as a failed capture, and the actor is still removed.
        job = self.call("/api/unreal-data/capture", {"board": "east", "stage": "build", "card": "bridge", "cameras": ["cam-1"],
                                                     "resolution": [1280, 720]})["jobs"][0]
        broken, editor = self.load(actors=actors, fail_render=True)
        editor.run_captures()
        self.assertEqual(self.call(f"/api/jobs/{job['id']}")["status"], "failed")
        self.assertEqual(len(broken.destroyed), 1)
        # Board cameras as CineCameraActors, in a transaction; a second run updates in place.
        fake, editor = self.load(actors=actors)
        editor.get_board_cameras()
        self.assertEqual(fake.transactions, ["Hoard: get board cameras"])
        camera = fake.spawned[0]
        self.assertEqual((camera.label, camera.folder, [str(t) for t in camera.tags]),
                         ("Shot 010", "Hoard cameras/East", ["hoard-camera:east:cam-1"]))
        self.assertEqual((camera.location, camera.rotation), ((0.0, 1000.0, 170.0), (-10.0, -90.0, 0.0)))
        film = camera.components[0].get_editor_property("filmback")
        self.assertEqual((film.get_editor_property("sensor_width"), film.get_editor_property("sensor_height"),
                          camera.components[0].get_editor_property("current_focal_length")), (36.0, 20.25, 35.0))
        self.assertIn("1 added, 0 updated", fake.dialogs[-1][1])
        editor.get_board_cameras()
        self.assertEqual(len(fake.spawned), 1)
        self.assertIn("0 added, 1 updated", fake.dialogs[-1][1])
        self.assertEqual(tree_digest(self.project), self.before)

    def test_unsaved_level_and_empty_selection(self):
        self.pair()
        fake, editor = self.load(world_path="/Temp/Untitled_1.Untitled_1")
        editor.send_level()
        self.assertIn("Save the level under /Game first", fake.dialogs[-1][1])
        editor.status()
        self.assertIn("Select actors", fake.dialogs[-1][1])


if __name__ == "__main__":
    unittest.main()
