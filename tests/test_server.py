"""Loopback integration tests for the read-only source boundary."""
import hashlib
import json
import os
import runpy
import shutil
import struct
from unittest.mock import patch
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
import zlib
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from classic_boards import add_gates
from config import Config
import server


class ServerIntegrationTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.source = base / "project"
        self.source.mkdir()
        (self.source / "textures").mkdir()
        (self.source / "animations").mkdir()
        (self.source / "textures" / "Stone.png").write_bytes(b"stone-original")
        (self.source / "textures" / "Moss.png").write_bytes(b"moss-original")
        (self.source / "animations" / "Walk.fbx").write_bytes(b"animation-original")
        (self.source / "picks.json").write_text('[{"path":"motion/Walk.fbx"}]')
        (self.source / "library_picks.json").write_text('[{"id":"tex/Stone.png"}]')
        (self.source / "lists").mkdir()
        (self.source / "lists" / "old.json").write_text('{"title":"Old"}')
        (self.source / "actions.json").write_text('[{"n":1,"op":"delete","status":"pending"}]')
        self.workspace = base / "private"
        self.cfg = Config(None, {
            "name": "Fixture",
            "libraries": [{"id": "tex", "kind": "files", "path": "textures", "tab": "textures"}],
            "animations": [{"id": "motion", "path": "animations"}],
        }, base=self.source)
        self.original = self.snapshot()
        self.httpd = server.build_server(self.cfg, port=0, workspace=self.workspace, watch=False)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop)
        self.url = "http://127.0.0.1:" + str(self.httpd.server_port)

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)
        self.httpd.RequestHandlerClass.state.jobs.close()

    def snapshot(self):
        return {str(p.relative_to(self.source)): hashlib.sha256(p.read_bytes()).hexdigest()
                for p in self.source.rglob("*") if p.is_file()}

    def request(self, path, body=None, raw=None, headers=None):
        data = raw if raw is not None else json.dumps(body).encode() if body is not None else None
        h = {"Content-Type": "application/json", **(headers or {})}
        req = Request(self.url + path, data=data, headers=h)
        try:
            with urlopen(req, timeout=5) as response:
                return response.status, response.read()
        except HTTPError as e:
            return e.code, e.read()

    def json(self, path, body=None, expected=200):
        status, raw = self.request(path, body)
        self.assertEqual(status, expected, raw)
        return json.loads(raw)

    def test_portable_buttons(self):
        status, archive = self.request("/api/transfer/export", raw=b"")
        self.assertEqual(status,200,archive[:120])
        self.assertTrue(archive.startswith(b"PK"))
        status, raw = self.request("/api/transfer/restore", raw=archive)
        self.assertEqual(status,200,raw)
        restored = Path(json.loads(raw)["workspace"])
        self.assertNotEqual(restored,self.workspace)
        self.assertTrue((restored/"workspace.sqlite3").is_file())
        self.assertFalse((restored/"connections").exists())
        self.assertEqual(self.request("/api/transfer/restore",raw=b"invalid")[0],400)

    def test_vertical_ui_bypasses_cached_files(self):
        headers = {"If-Modified-Since": "Fri, 01 Jan 2100 00:00:00 GMT"}
        prefix = server.UI_PREFIX
        for path, match in [
            ("/?tab=board", (prefix + "studio.js").encode()),
            ("/index.html", (prefix + "storyboard.css").encode()),
            (prefix + "studio.js", b"./storyboard.js"),
            (prefix + "storyboard.js", b"./version.js"),
            (prefix + "version.js", b"appTitle"),
            ("/", f"<title>Hoard {server.APP_VERSION}</title>".encode()),
            ("/", f'data-version="{server.APP_VERSION}"'.encode()),
            (prefix + "storyboard.css", b".sb-viewport"),
            (prefix + "canvas.css", b".sb-divider"),
            (prefix + "canvas.css", b".sb-resize"),
            (prefix + "shapes.js", b"shapesMarkup"),
            (prefix + "arrows.js", b"startArrow"),
            (prefix + "workspace.css", b".workspace-head"),
            (prefix + "history.js", b"historyMarkup"),
            (prefix + "markup.js", b"markupLayer"),
            (prefix + "branches.js", b"forkBranch"),
            ("/storyboard.js", b"mountStoryboard"),
            (prefix + "board-markup.js", b"canvasMarkup"),
            (prefix + "map.js", b"mountMap"),
            (prefix + "map.css", b".hm-cover"),
            (prefix + "folds.js", b"foldMap"),
            (prefix + "folds.css", b".sb-unfolding .sb-world"),
            (prefix + "focus.js", b"openFocus"),
            (prefix + "focus.css", b".hoard-focus"),
            (prefix + "spatial.js", b"spatialFiles"),
        ]:
            with self.subTest(path=path):
                with urlopen(Request(self.url + path, headers=headers), timeout=5) as res:
                    self.assertEqual(res.status, 200)
                    self.assertEqual(res.headers["Cache-Control"], "no-store")
                    content = res.read()
                    self.assertIn(match, content)
                    self.assertNotIn(b"/__ui__/", content)
                    self.assertNotIn(b"sb-steps", content)
        self.assertEqual(self.request(prefix + "../server.py")[0], 404)

    def test_migration_and_retired_routes(self):
        legacy = self.workspace / "legacy"
        for name in ("picks.json", "library_picks.json", "lists/old.json"):
            self.assertEqual((legacy / name).read_bytes(), (self.source / name).read_bytes())
        self.assertEqual((self.workspace / "quarantine/actions.json").read_bytes(),
                         (self.source / "actions.json").read_bytes())
        self.assertFalse((legacy / "actions.json").exists())
        self.assertEqual(self.json("/api/actions"), [])
        for route, payloads in {
            "/api/actions": [{"queue": [{"op": "move", "id": "tex/Stone.png", "dest": "Else"}]},
                             {"apply": "files"}, {"cancel": [1]}, {"clear": True}],
            "/api/delete": [{"ids": ["tex/Stone.png"]}, {"folder": {"source": "tex", "prefix": ""}},
                            {"clips": ["motion/Walk.fbx"]},
                            {"anim_folder": {"source": "motion", "prefix": ""}}],
        }.items():
            for payload in payloads:
                with self.subTest(route=route, payload=payload):
                    self.json(route, payload, expected=403)
        self.assertEqual(self.snapshot(), self.original)
        for script in ("blender_actions.py", "blender_run.py", "unreal_actions.py"):
            p = Path(server.__file__).parent / "executors" / script
            result = subprocess.run([sys.executable, str(p)], capture_output=True, timeout=5)
            self.assertNotEqual(result.returncode, 0)
            namespace = runpy.run_path(str(p))
            with self.assertRaises(PermissionError):
                namespace["run"](str(self.source / "actions.json"), apply=True)
        self.assertEqual(self.snapshot(), self.original)

    def test_default_workspace_and_overlap_protection(self):
        default_home = Path(self.temp.name) / "xdg"
        cfg = Config(None, {"libraries": [{"id": "tex", "kind": "files", "path": "textures"}]},
                     base=self.source)
        with patch.dict(os.environ, {"XDG_DATA_HOME": str(default_home)}):
            with server.build_server(cfg, port=0, watch=False) as httpd:
                state = httpd.RequestHandlerClass.state
                try:
                    self.assertTrue(state.workspace.root.is_relative_to(default_home.resolve()))
                    self.assertEqual((state.workspace.root / "quarantine/actions.json").read_bytes(),
                                     (self.source / "actions.json").read_bytes())
                    self.assertEqual((cfg.data / "picks.json").read_bytes(), (self.source / "picks.json").read_bytes())
                finally:
                    state.jobs.close()
        bad_cfg = Config(None, {}, base=self.source)
        with self.assertRaises(ValueError):
            server.build_server(bad_cfg, port=0, workspace=self.source / "private", watch=False)
        self.assertEqual(self.snapshot(), self.original)

    def test_origin_and_host_restrictions(self):
        for headers in ({"Origin": "https://evil.example"}, {"Host": "evil.example"},
                        {"Sec-Fetch-Site": "cross-site"}):
            with self.subTest(headers=headers):
                self.assertEqual(self.request("/api/workspace/library", {"revision": 0, "data": {}},
                                              headers=headers)[0], 403)
                self.assertEqual(self.request("/api/catalogue", headers=headers)[0], 403)
        port = self.httpd.server_port
        self.assertEqual(self.request("/api/catalogue", headers={"Origin": f"http://127.0.0.1:{port}"})[0], 200)
        self.assertEqual(self.snapshot(), self.original)

    def test_alias_archive_rescan_and_conflict(self):
        catalogue = self.json("/api/catalogue")["items"]
        stone = next(x for x in catalogue if x["id"] == "tex/Stone.png")
        uid = stone["uid"]
        initial = self.json("/api/workspace/library")
        data = {"aliases": {uid: "Granite"}, "archived": [uid], "collections": []}
        saved = self.json("/api/workspace/library", {"revision": initial["revision"], "data": data})
        conflict = self.json("/api/workspace/library", {"revision": initial["revision"], "data": {}}, expected=409)
        self.assertEqual(conflict["current"], saved)
        self.json("/api/rescan", {})
        self.assertNotIn(uid, [x["uid"] for x in self.json("/api/lib")["items"]])
        self.assertIn(uid, [x["uid"] for x in self.json("/api/catalogue")["items"]])
        data["archived"] = []
        self.json("/api/workspace/library", {"revision": saved["revision"], "data": data})
        restored = next(x for x in self.json("/api/lib")["items"] if x["uid"] == uid)
        self.assertEqual(restored["name"], "Granite")
        self.assertEqual(restored["originalName"], "Stone")
        self.assertEqual(self.snapshot(), self.original)

    def test_merge_refused_while_a_job_works_on_one_of_its_cards(self):
        """21-B: a job queued after the canvas checked is still caught when the merge is saved."""
        def frame(cards, merges=()):
            return {"cards": cards, "approvals": [], "approvalId": None, "merges": list(merges),
                    "branches": [{"id": "branch-1", "letter": "A", "name": "Stone"}]}
        main = {"id": "bridge", "kind": "draft", "caption": "Bridge", "revisionId": "v1", "revisions": [{"id": "v1"}]}
        alt = {"id": "stone", "kind": "draft", "caption": "Stone", "revisionId": "s1", "revisions": [{"id": "s1"}],
               "branch": "branch-1", "alternativeOf": "bridge"}
        def boards(merges=()):
            data = {"boards": [{"id": "east", "title": "East", "recipe": "location", "stage": "concept",
                                "frames": {"concept": frame([dict(main), dict(alt)], merges)}}]}
            add_gates(data)
            return data
        self.json("/api/workspace/boards", {"revision": 0, "data": boards()})
        jobs = self.httpd.RequestHandlerClass.state.jobs
        job = {"id": "job-late", "board": "east", "status": "queued", "route": {"lane": "branch-1", "card": "stone"}}
        with jobs._connect(write=True) as db:
            db.execute("INSERT INTO jobs VALUES (?, ?, ?, ?, ?, ?)", ("job-late", "east", "manual", "queued", "now", json.dumps(job)))
        merge = {"id": "m1", "cards": [{"in": "stone", "inRevision": "s1", "out": "bridge", "outRevision": "v1"}]}
        refused = self.json("/api/workspace/boards", {"revision": 1, "data": boards([merge])}, expected=423)
        self.assertIn("agent job", refused["error"])
        self.assertEqual(self.json("/api/workspace/boards")["data"]["boards"][0]["frames"]["concept"]["merges"], [])
        # Other edits still save while the job runs, and the merge saves once the job is finished.
        self.json("/api/workspace/boards", {"revision": 1, "data": boards()})
        with jobs._connect(write=True) as db:
            db.execute("UPDATE jobs SET status = 'ready' WHERE id = 'job-late'")
        self.json("/api/workspace/boards", {"revision": 2, "data": boards([merge])})

    def test_asset_registry_routes(self):
        cards = [{"id": "bridge", "kind": "draft", "caption": "Bridge", "revisionId": "v1",
                  "revisions": [{"id": "v1", "title": "Bridge", "url": "/drafts/x.glb"}]}]
        boards = {"boards": [{"id": "east", "title": "East", "recipe": "location", "stage": "concept",
                              "frames": {"concept": {"cards": cards, "approvals": [], "approvalId": None}}}]}
        add_gates(boards)
        self.json("/api/workspace/boards", {"revision": 0, "data": boards})
        response = self.json("/api/assets")
        self.assertIn("Environment", response["types"])
        self.assertEqual(response["stages"]["whitebox"], "Whitebox")
        listed = response["assets"]
        self.assertIsNone(listed[0]["thumbnail"])  # a GLB draft has no image until its preview is rendered
        self.assertEqual([(a["name"], a["currentRevision"], a["representations"]) for a in listed],
                         [("Bridge", 1, ["preview_3d"])])
        asset = self.json("/api/assets?board=east&stage=concept&card=bridge")
        self.assertEqual(asset["id"], listed[0]["id"])
        renamed = self.json("/api/assets/" + asset["id"], {"name": "East Approach Bridge"})
        self.assertEqual(renamed["name"], "East Approach Bridge")
        linked = self.json(f"/api/assets/{asset['id']}/representations",
                           {"role": "unreal", "ref": {"path": "/Game/Env/SM_EastBridge"}})
        self.assertIn("unreal", linked["representations"])
        route = "/api/assets/" + asset["id"]
        manual = next(r for r in linked["representationList"] if r["origin"] == "manual")
        derived = next(r for r in linked["representationList"] if r["origin"] == "derived")
        links = route + "/representations/"
        updated = {"role": "blender_object", "ref": {"file": "EastBridge.blend", "object": "Main"}}
        self.json(links + derived["id"], updated, expected=400)
        self.json(links + derived["id"] + "/remove", {}, expected=400)
        result = self.json(links + manual["id"], updated)
        self.assertEqual(next(r for r in result["representationList"] if r["id"] == manual["id"])["ref"],
                         updated["ref"])
        other = {"role": "blender_source", "ref": {"file": "Original.blend"}}
        self.json(route + "/representations", other)
        self.json(links + manual["id"], other, expected=400)
        self.assertIn("blender_object", self.json(route)["representations"])
        self.assertTrue(self.json(route + "/lock", {"locked": True})["locked"])
        self.json(route, {"name": "Changed"}, expected=423)
        self.json(links + manual["id"], updated, expected=423)
        self.json("/api/workspace/boards", {"revision": 1, "data": {}}, expected=423)
        self.json(route + "/lock", {"locked": False}, expected=400)
        self.assertFalse(self.json(route + "/lock", {"locked": False, "confirm": renamed["name"]})["locked"])
        self.assertNotIn("blender_object", self.json(links + manual["id"] + "/remove", {})["representations"])
        self.json("/api/assets/missing", expected=404)
        self.json("/api/assets/" + asset["id"], {"name": ""}, expected=400)
        self.assertEqual(self.json("/api/workspace/boards")["data"], boards)
        self.assertEqual(self.snapshot(), self.original)

    def test_draft_images_shrink_for_cards(self):
        def upload(name, data):
            return json.loads(self.request("/api/upload?name=" + name, raw=data)[1])["url"]
        broken = upload("broken.png", b"draft-image")
        self.assertEqual(self.request(broken + "?s=256"), (200, b"draft-image"))  # nothing to shrink: the original
        if not (shutil.which("vipsthumbnail") or shutil.which("ffmpeg")):
            self.skipTest("Needs vipsthumbnail or ffmpeg")
        chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        clear = (b"\0" + b"\xff\0\0\0" * 600) * 400
        image = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 600, 400, 8, 6, 0, 0, 0)) +
                 chunk(b"IDAT", zlib.compress(clear)) + chunk(b"IEND", b""))
        url = upload("clear.png", image)
        small = self.request(url + "?s=300")[1]
        self.assertEqual(struct.unpack(">II", small[16:24]), (300, 200))
        self.assertEqual(small[25], 6)  # still has an alpha channel
        self.assertEqual(self.request(url), (200, image))

    def test_upload_and_relink(self):
        status, raw = self.request("/api/upload?name=../../draft.png", raw=b"draft-image")
        self.assertEqual(status, 200, raw)
        uploaded = json.loads(raw)
        self.assertEqual(uploaded["name"], "draft.png")
        self.assertEqual(self.request(uploaded["url"]), (200, b"draft-image"))
        self.assertEqual(self.request("/api/upload?name=bad.py", raw=b"print(1)")[0], 400)
        self.assertEqual(self.request("/drafts/../../picks.json")[0], 404)
        self.assertEqual(self.snapshot(), self.original)
        items = self.json("/api/catalogue")["items"]
        stone = next(x for x in items if x["id"] == "tex/Stone.png")
        # Simulate the external source becoming unavailable.
        (self.source / "textures/Stone.png").rename(self.source / "textures/NewStone.png")
        after_external_change = self.snapshot()
        self.json("/api/rescan", {})
        items = self.json("/api/catalogue")["items"]
        self.assertTrue(next(x for x in items if x["uid"] == stone["uid"])["offline"])
        target = next(x for x in items if x["id"] == "tex/NewStone.png")
        card = {"id": "stone", "caption": "Stone", "revisions": [{"id": "s1", "asset": stone}]}
        boards = {"boards": [{"id": "east", "frames": {"concept": {"cards": [card]}}}]}
        add_gates(boards)
        self.json("/api/workspace/boards", {"revision": 0, "data": boards})
        lock = "/api/assets/" + self.json("/api/assets")["assets"][0]["id"] + "/lock"
        self.json(lock, {"locked": True})
        self.json("/api/relink", {"uid": stone["uid"], "target_uid": target["uid"]}, expected=423)
        self.json(lock, {"locked": False, "confirm": "Stone"})
        linked = self.json("/api/relink", {"uid": stone["uid"], "target_uid": target["uid"]})
        self.assertEqual(linked["uid"], stone["uid"])
        self.assertFalse(linked["offline"])
        self.json("/api/rescan", {})
        self.assertEqual(self.snapshot(), after_external_change)


if __name__ == "__main__":
    unittest.main()
