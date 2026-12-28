"""Canvas 1.22: the Blender extension's server side (pairing, status, links, sends, cameras, proposals)."""
import base64
import io
import json
import os
from pathlib import Path
import struct
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "extension" / "blender"))
from config import Config
from classic_boards import add_gates
import connections
import server
import client as extension_client  # the extension's own HTTP client, pure Python


def glb(payload=b'{"asset":{"version":"2.0"}}  '):
    while len(payload) % 4:
        payload += b" "
    body = struct.pack("<II", len(payload), 0x4E4F534A) + payload
    return b"glTF" + struct.pack("<II", 2, 12 + len(body)) + body


def boards(blend_url="/drafts/" + "a" * 64 + ".blend", locked_caption="Bridge"):
    review = {"version": 1, "axes": "z-up", "units": "metres",
              "pins": [{"id": "p1", "point": [4.5, 0, -0.5], "text": "Too tall here"}],
              "strokes": [{"id": "s1", "points": [[0, 0, 0], [1, 0, 0], [1, 1, 0]]}],
              "masks": [{"id": "m1", "intent": "preserve", "center": [0, 0, 0], "radius": 1.5}],
              "measurements": [{"id": "d1", "a": [0, 0, 0], "b": [3, 4, 0]}],
              "transforms": [{"node": 2, "object": "Pillar_4.5",
                              "original": {"location": [4.5, 0, -1], "rotation": [1, 0, 0, 0], "scale": [1, 1, 1]},
                              "proposed": {"location": [2.5, 0, -1], "rotation": [1, 0, 0, 0], "scale": [1, 1, 2]}}]}
    cards = [
        {"id": "bridge", "kind": "draft", "caption": locked_caption, "revisionId": "v2",
         "revisions": [{"id": "v1", "title": "Bridge", "url": blend_url, "sha256": "a" * 64},
                       {"id": "v2", "title": "Bridge review", "url": blend_url, "sha256": "a" * 64, "spatial3d": review}]},
        {"id": "stone", "kind": "draft", "caption": "Stone bridge", "revisionId": "s1", "branch": "branch-1",
         "alternativeOf": "bridge", "revisions": [{"id": "s1", "title": "Stone", "url": "/drafts/" + "b" * 64 + ".glb"}]},
    ]
    frame = {"cards": cards, "approvals": [{"id": "ap1", "cardId": "bridge", "revisionId": "v1", "snapshot": {}}],
             "pick": "bridge", "pickInfo": {"by": "person", "revisionId": "v1"}, "branches": [{"id": "branch-1", "letter": "A", "name": "Stone"}]}
    camera = {"id": "cam-1", "name": "Front", "projection": "perspective", "position": [0, -10, 0],
              "rotation": [0.707107, 0.707107, 0, 0], "euler": [90, 0, 0], "target": [0, 0, 0], "lens": 50,
              "sensor": 36, "fov": 22.895, "aspect": 1.777778, "units": "metres", "axes": "z-up"}
    data = {"boards": [{"id": "east", "title": "East", "recipe": "location", "stage": "whitebox", "cameras": [camera],
                        "frames": {"whitebox": frame}}]}
    add_gates(data)
    return data


class HoardFixture(unittest.TestCase):
    """A running Hoard with one board: Bridge (picked v1, v2 with a 3D review) and its alternative Stone."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        source = base / "project"
        (source / "kit" / "Bridge" / "previews").mkdir(parents=True)
        self.blend = source / "kit" / "Bridge" / "Bridge.blend"
        self.blend.write_bytes(b"BLENDER-v402 fixture")
        (source / "kit" / "Bridge" / "previews" / "Bridge.png").write_bytes(b"\x89PNG\r\n\x1a\n")
        cfg = Config(None, {"name": "Fixture", "libraries": [{"id": "kit", "kind": "blender-kits", "path": "kit"}]},
                     base=source)
        self.httpd = server.build_server(cfg, port=0, workspace=base / "private", watch=False)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop)
        self.state = self.httpd.RequestHandlerClass.state
        self.url = "http://127.0.0.1:" + str(self.httpd.server_port)
        self.call("/api/workspace/boards", {"revision": 0, "data": boards()})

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
        code = self.call("/api/connections/blender/pair", {})["code"]
        port, token = extension_client.parse_code(code)
        self.assertEqual(port, self.httpd.server_port)
        return code, token


class BlenderLinkTest(HoardFixture):
    def test_pairing_is_required_and_revocable(self):
        self.call("/api/blender/hello", expected=401)
        code, token = self.pair()
        self.call("/api/blender/hello", expected=401, token="x" * 40)
        self.assertTrue(self.call("/api/blender/hello", token=token)["connected"])
        blender = next(c for c in self.call("/api/connections")["clients"] if c["id"] == "blender")
        self.assertTrue(blender["extension"] and blender["extensionLive"])
        self.call("/api/connections/blender/pair", {}, expected=400)  # unpair first
        self.assertEqual(self.call("/api/connections/blender/code", {})["code"], code)
        self.call("/api/connections/blender/unpair", {})
        self.call("/api/blender/hello", expected=401, token=token)
        # The pairing never enters a workspace backup (connections/ is excluded like agent pairings).
        self.assertTrue((self.state.connections.directory).name == "connections")

    def fake_blender(self, background):
        """A stand-in executable: runs a shell line for the background setup, and notes when it is opened normally."""
        exe, opened = Path(self.temp.name) / "blender", Path(self.temp.name) / "opened"
        exe.write_text(f'#!/bin/sh\ncase "$*" in *--background*) {background};; *) touch "{opened}";; esac\n')
        exe.chmod(0o755)
        self.enterContext(patch("connections.executable", return_value=str(exe)))
        return opened

    @unittest.skipIf(os.name == "nt", "The stand-in Blender is a shell script.")
    def test_connect_sets_up_blender_in_one_step(self):
        received = Path(self.temp.name) / "code"
        opened = self.fake_blender(f'printf %s "$HOARD_PAIRING" > "{received}"')
        with patch("connections.blender_open", return_value=True):
            self.assertIn("quit Blender", self.call("/api/connections/blender/connect", {}, expected=400)["error"])
        self.assertFalse(received.exists())
        self.assertIsNone(self.state.connections.extension())
        with patch("connections.blender_open", return_value=False):
            self.call("/api/connections/blender/connect", {})
            code = received.read_text()
            self.assertEqual(self.call("/api/connections/blender/code", {})["code"], code)
            self.call("/api/connections/blender/connect", {})  # again: repairs the setup with the same code
            self.assertEqual(received.read_text(), code)
        deadline = time.monotonic() + 5
        while not opened.exists() and time.monotonic() < deadline:
            time.sleep(.02)
        self.assertTrue(opened.exists())

    @unittest.skipIf(os.name == "nt", "The stand-in Blender is a shell script.")
    def test_failed_connect_leaves_no_pairing(self):
        opened = self.fake_blender("exit 1")
        with patch("connections.blender_open", return_value=False):
            self.assertIn("Manual setup", self.call("/api/connections/blender/connect", {}, expected=400)["error"])
        self.assertIsNone(self.state.connections.extension())
        self.assertFalse(opened.exists())

    def test_open_blender_ignores_background_renders(self):
        app = "/Applications/Blender.app/Contents/MacOS/Blender"
        for listing, expected in ((f"Blender {app}\n", True), (f"Blender {app} --background --python x.py\n", False),
                                  ("zsh grep blender\n", False)):
            with patch("connections.subprocess.run", return_value=Mock(stdout=listing)), patch("connections.os.name", "posix"):
                self.assertIs(connections.blender_open(), expected)

    def test_extension_client_against_the_server(self):
        code, _ = self.pair()
        hoard = extension_client.Hoard(code)
        self.assertEqual(hoard.hello()["workspace"], "Fixture")
        status = hoard.status(file="/nowhere/Other.blend", sha256="a" * 64)
        [match] = status["matches"]
        self.assertEqual(match["match"], "copy")  # identical bytes to the uploaded .blend revision
        place = match["placements"][0]
        self.assertEqual((place["cardName"], place["shownRevision"], place["shownPicked"], place["pickedHere"]),
                         ("Bridge", "v2", False, True))
        self.assertEqual(place["proposals"], 1)
        with self.assertRaises(extension_client.HoardError) as refused:
            extension_client.Hoard(code.rsplit(":", 1)[0] + ":" + "z" * 43).hello()
        self.assertIn("Pair", str(refused.exception))

    def test_status_link_and_assets(self):
        _, token = self.pair()
        # The catalogue file is a card's source once it is on the board.
        uid = next(i["uid"] for i in self.state.items if i.get("blend"))
        data = boards()
        data["boards"][0]["frames"]["whitebox"]["cards"].append(
            {"id": "kit", "kind": "asset", "caption": "Kit bridge", "revisionId": "k1",
             "revisions": [{"id": "k1", "title": "Kit", "asset": {"uid": uid, "id": "kit/Bridge/previews/Bridge.png", "name": "Bridge"}}]})
        self.call("/api/workspace/boards", {"revision": 1, "data": data})
        found = self.call("/api/blender/status?file=" + str(self.blend), token=token)["matches"]
        self.assertEqual([(m["match"], m["placements"][0]["cardName"]) for m in found], [("source", "Kit bridge")])
        assets = self.call("/api/blender/assets", token=token)["assets"]
        # An alternative shares its source's asset (1.19), so one asset lists both lanes.
        stone = next(a for a in assets if any(p["card"] == "stone" for p in a["placements"]))
        self.assertEqual(sorted((p["cardName"], p["branch"]) for p in stone["placements"]),
                         [("Bridge", "Main"), ("Stone bridge", "A · Stone")])
        elsewhere = Path(self.temp.name) / "Elsewhere.blend"
        self.call("/api/blender/link", {"asset": stone["id"], "file": "relative.blend"}, expected=400, token=token)
        linked = self.call("/api/blender/link", {"asset": stone["id"], "file": str(elsewhere), "object": "Arch"}, token=token)
        match = next(m for m in linked["matches"] if m["id"] == stone["id"])
        self.assertEqual((match["match"], match["objects"]), ("linked", ["Arch"]))
        detail = self.call("/api/assets/" + stone["id"])
        self.assertIn({"file": str(elsewhere), "object": "Arch"}, [r["ref"] for r in detail["representationList"]])

    def test_send_creates_a_routed_draft_job_and_never_edits_the_board(self):
        _, token = self.pair()
        before = self.call("/api/workspace/boards")
        body = {"requestId": "1" * 32, "board": "east", "stage": "whitebox", "card": "stone", "name": "Stone bridge",
                "data": base64.b64encode(glb()).decode(), "file": "/p/Bridge.blend", "objects": ["Arch"], "scope": "selection"}
        job = self.call("/api/blender/send", body, token=token)
        self.assertEqual((job["kind"], job["status"], job["route"]["card"], job["route"]["lane"], job["route"]["laneName"]),
                         ("extension", "ready", "stone", "branch-1", "A · Stone"))
        self.assertEqual(job["results"][0]["name"], "Stone bridge.glb")
        self.assertTrue(job["results"][0]["url"].endswith(".glb"))
        self.assertNotIn("bridgeKey", [k for k, v in job.items() if v])
        self.assertEqual(self.call("/api/blender/send", body, token=token)["id"], job["id"])  # idempotent retry
        self.call("/api/blender/send", {**body, "card": "bridge"}, expected=400, token=token)  # same ID, other send
        self.call("/api/blender/send", {**body, "requestId": "2" * 32, "data": base64.b64encode(b"not a glb").decode()},
                  expected=400, token=token)
        self.call("/api/blender/send", {**body, "requestId": "3" * 32, "card": "gone"}, expected=400, token=token)
        self.call("/api/blender/send", {**body, "requestId": "4" * 32, "data": None}, expected=400, token=token)
        self.assertEqual(self.call("/api/workspace/boards"), before)
        listed = self.call("/api/jobs")["jobs"]
        self.assertEqual([j["id"] for j in listed if j["kind"] == "extension"], ["1" * 32])
        self.call(f"/api/jobs/{'1' * 32}/dismiss", {})
        self.assertTrue(self.call(f"/api/jobs/{'1' * 32}")["dismissed"])

    def test_send_refused_for_a_locked_asset(self):
        _, token = self.pair()
        asset = self.call("/api/assets?board=east&stage=whitebox&card=bridge")
        self.call(f"/api/assets/{asset['id']}/lock", {"locked": True})
        body = {"requestId": "5" * 32, "board": "east", "stage": "whitebox", "card": "bridge",
                "data": base64.b64encode(glb()).decode()}
        self.assertIn("locked", self.call("/api/blender/send", body, expected=423, token=token)["error"])

    def test_cameras_round_trip_and_proposals(self):
        _, token = self.pair()
        cameras = self.call("/api/blender/cameras?board=east", token=token)
        self.assertEqual(cameras["format"], "hoard-camera-v1")
        self.assertEqual(cameras["cameras"][0]["name"], "Front")
        sent = dict(cameras["cameras"][0], euler=[1, 2, 3], fov=1)  # recomputed by the server
        job = self.call("/api/blender/send", {"requestId": "6" * 32, "board": "east", "stage": "whitebox", "card": "bridge",
                                              "cameras": [sent]}, token=token)
        [camera] = job["cameras"]
        self.assertEqual((camera["id"], camera["euler"], camera["fov"]), ("cam-1", [90.0, 0.0, 0.0], 22.895))
        self.assertEqual(job["results"], [])
        proposals = self.call("/api/blender/proposals?board=east&stage=whitebox&card=bridge", token=token)
        [proposal] = proposals["proposals"]
        self.assertEqual((proposal["revision"], proposal["version"], proposal["transforms"][0]["object"]),
                         ("v2", 2, "Pillar_4.5"))
        self.call("/api/blender/proposals?board=east&stage=whitebox&card=gone", expected=404, token=token)
        # 1.23: the review's notes come along for Show review in Blender.
        notes = proposal["annotations"]
        self.assertEqual((notes["pins"][0]["text"], notes["masks"][0]["intent"], notes["measurements"][0]["length"],
                          len(notes["strokes"][0]["points"])), ("Too tall here", "preserve", 5.0, 3))

    def test_send_with_an_applied_proposal(self):
        """1.23: a draft can carry the record of a proposal applied in Blender. It is stored with the job, nothing more."""
        _, token = self.pair()
        before = self.call("/api/workspace/boards")
        moved = {"location": [4.5, 0, -1], "rotation": [1, 0, 0, 0], "scale": [1, 1, 1]}
        applied = {"format": "hoard-applied-v1", "board": "east", "stage": "whitebox", "card": "bridge", "revision": "v2",
                   "version": 2, "title": "Bridge review", "by": "Sam", "at": "2026-12-20T10:00:00+00:00",
                   "objects": [{"object": "Pillar_4.5", "before": moved,
                                "after": {**moved, "location": [2.5, 0, -1], "scale": [1, 1, 2]}}],
                   "skipped": [{"object": "Rail", "reason": "not in this file"}]}
        body = {"requestId": "7" * 32, "board": "east", "stage": "whitebox", "card": "bridge", "name": "Bridge",
                "data": base64.b64encode(glb()).decode(), "file": "/p/Bridge.blend", "applied": applied}
        job = self.call("/api/blender/send", body, token=token)
        stored = job["source"]["applied"]
        self.assertEqual((stored["revision"], stored["version"], stored["by"], stored["objects"][0]["after"]["scale"]),
                         ("v2", 2, "Sam", [1.0, 1.0, 2.0]))
        self.assertEqual(self.call("/api/workspace/boards"), before)  # never edits the board, never approves
        bad = {**body, "requestId": "8" * 32}
        self.call("/api/blender/send", {**bad, "applied": {**applied, "format": "other"}}, expected=400, token=token)
        self.call("/api/blender/send", {**bad, "applied": {**applied, "objects": []}}, expected=400, token=token)
        self.call("/api/blender/send", {**bad, "applied": {**applied, "objects": [{"object": "X", "before": moved}]}},
                  expected=400, token=token)
        self.call("/api/blender/send", {**bad, "data": None, "cameras": [], "applied": applied}, expected=400, token=token)

    def test_a_review_with_only_notes_is_listed(self):
        _, token = self.pair()
        stored = self.state.workspace.load("boards")
        data = stored["data"]
        data["boards"][0]["frames"]["whitebox"]["cards"][0]["revisions"][1]["spatial3d"]["transforms"] = []
        self.state.workspace.save("boards", stored["revision"], data)
        proposals = self.call("/api/blender/proposals?board=east&stage=whitebox&card=bridge", token=token)["proposals"]
        self.assertEqual(len(proposals), 1)
        self.assertEqual(proposals[0]["transforms"], [])
        self.assertEqual(len(proposals[0]["annotations"]["pins"]), 1)

    def test_extension_zip_is_installable(self):
        data = self.call("/api/blender/extension.zip", raw=True)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = set(archive.namelist())
            manifest = archive.read("blender_manifest.toml").decode()
        self.assertTrue({"blender_manifest.toml", "__init__.py", "client.py", "convert.py", "scene.py", "ui.py"} <= names)
        import tomllib
        parsed = tomllib.loads(manifest)
        self.assertEqual((parsed["schema_version"], parsed["id"], parsed["type"]), ("1.0.0", "hoard", "add-on"))
        self.assertEqual(parsed["blender_version_min"], "4.2.0")
        self.assertIn("network", parsed["permissions"])


if __name__ == "__main__":
    unittest.main()
