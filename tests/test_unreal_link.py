"""Canvas 1.24: Unreal, read-only. Pairing, the offline level scan, level sends, status, the asset view, and the
editor script driven through a stand-in `unreal` module against a real Hoard server."""
import hashlib
import importlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest import mock
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from config import Config  # noqa: E402
import server  # noqa: E402
import fake_unreal  # noqa: E402
import uasset_fixture  # noqa: E402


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
             "approvalId": "ap1"}
    return {"boards": [{"id": "east", "title": "East", "recipe": "location", "stage": "build", "cameras": [],
                        "frames": {"build": frame}}]}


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
        self.assertEqual(bridge["assets"][0]["status"], "changes_pending")
        place = bridge["assets"][0]["placements"][0]
        self.assertEqual((place["boardTitle"], place["approvedRevision"], place["shownApproved"]), ("East", 1, False))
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
        self.assertEqual([e.label for e in menu.entries], ["Status of selection", "Send level to Hoard", "Check connection"])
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
        self.assertIn("East / Build / Bridge: v2 shown, v1 approved", text)
        # The code in HOARD_PAIRING wins; an unpaired code is refused with a message, not an exception.
        with mock.patch.dict(os.environ, {"HOARD_PAIRING": code.rsplit(":", 1)[0] + ":" + "z" * 43}):
            editor.check()
        self.assertIn("Pair the editor script again", fake.dialogs[-1][1])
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
