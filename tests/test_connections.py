"""Integration tests for workspace-scoped MCP and opt-in client runs."""
import base64
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import tomllib
import unittest
from unittest.mock import patch
from urllib.request import urlopen, Request
from urllib.error import HTTPError
from uuid import uuid4
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from agent_bridge import PairedBridge
from classic_boards import add_gates
from cli_runner import UnfinishedRun
from config import Config
from boxes import boxes
from server import build_server
from workspace_backup import export_workspace


class ConnectionTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.project = self.root / "game"
        self.project.mkdir()
        self.data = self.root / "private workspace"
        self.start()
        self.addCleanup(self.stop)

    def start(self):
        self.httpd = build_server(Config(None, {}, base=self.project), port=0, workspace=self.data, watch=False)
        self.url = f"http://127.0.0.1:{self.httpd.server_port}"
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def stop(self):
        if self.httpd is not None:
            self.httpd.shutdown()
            self.httpd.RequestHandlerClass.state.jobs.close()
            self.httpd.server_close()
            self.thread.join(3)
            self.httpd = None

    def request(self, route, payload=None):
        data = json.dumps(payload).encode() if payload is not None else None
        req = Request(self.url + "/api/" + route, data=data, headers={"Content-Type":"application/json"})
        with urlopen(req, timeout=15) as result:
            return json.load(result)

    def connect(self, client):
        created = self.request(f"connections/{client}/connect", {"automatic":False})
        config = created["config"]
        server = created["client"]["serverName"]
        entry = (tomllib.loads(config)["mcp_servers"][server] if client == "codex" else
                 json.loads(config)["mcpServers"][server])
        path = Path(entry["args"][-1])
        self.assertNotIn(json.loads(path.read_text())["token"], config)
        self.assertTrue(path.is_file())
        if os.name == 'posix':
            self.assertEqual(path.stat().st_mode & 0o077, 0)
        return PairedBridge(str(path))

    def brief(self, **kw):
        return {"board":"bridge","stage":"concept","agent":"codex","request":"Review the bridge",
                "requestId":uuid4().hex,**kw}

    def spatial_inputs(self):
        png = b"\x89PNG\r\n\x1a\n"
        workspace = self.httpd.RequestHandlerClass.state.workspace
        files = {name: png + name.encode() for name in ("annotated.png", "mask-move-source.png", "mask-move-destination.png")}
        original = {"name": "Tower", "url": "/storyboard-art/concept.jpg", "role": "spatial-original"}
        attachments = [{**workspace.upload(name, data), "role": "spatial-attachment"} for name, data in files.items()]
        return [original, *attachments], files

    def test_shared_proposal_round_trip(self):
        bridge = self.connect("codex")
        (self.project / "room.png").write_bytes(b"image")
        post = dict(action="post", name="room", title="Table", paths=["room.png"], request_id="first")
        result = bridge.call("post_proposal", post)
        self.assertIn("proposal=room&card=", result["url"])
        self.assertEqual(bridge.call("post_proposal", post), result)
        with self.assertRaises(ValueError):
            bridge.call("post_proposal", dict(post, action="accept", card=result["card"]))
        self.request("proposals", dict(action="test", name="room", card=result["card"],
                                       revision=result["revision"], request_id="test"))
        g, = bridge.call("inspect_proposals", {"since":result["revision"]})["groups"]
        self.assertEqual(g["options"][0]["test"]["state"], "requested")
        bridge.call("post_proposal", dict(action="ready", name="room", card=result["card"],
                                           note="Try the corridor", revision=g["revision"], request_id="staged"))
        self.assertEqual(self.request("proposals")[0]["options"][0]["test"]["state"], "ready")
        self.stop()
        self.start()
        self.assertEqual(self.request("proposals")[0]["options"][0]["test"]["note"], "Try the corridor")

    def test_scope_revocation_and_new_port(self):
        bridge = self.connect("codex")
        other = self.connect("claude")
        self.request("connections/codex/save", {"model":"test-model"})
        inputs, files = self.spatial_inputs()
        context = "Spatial brief\nMove the cutout from (20%, 30%) to (50%, 80%)."
        task = self.request("jobs", self.brief(inputs=inputs, context=context))
        self.assertEqual(task["model"],"test-model")
        self.assertNotIn("_pair",task)
        self.assertIsNone(task["bridgeKey"])
        unassigned = self.request("jobs",self.brief(agent=None))
        self.assertEqual(other.call("list",{}), {"jobs":[]})
        with self.assertRaises(ValueError):
            other.call("brief", {"job_id":task["id"]})
        with self.assertRaises(ValueError):
            bridge.call("brief", {"job_id":unassigned["id"]})
        self.assertEqual([j["id"] for j in bridge.call("list",{})["jobs"]], [task["id"]])
        self.stop()
        self.start()
        self.assertEqual(bridge.call("hello",{})["client"], "codex")
        self.assertTrue(self.request("connections")["clients"][0]["live"])
        shared = bridge.call("brief", {"job_id": task["id"]})
        self.assertEqual(shared["context"], context)
        self.assertEqual([item["role"] for item in shared["inputs"]], [item["role"] for item in inputs])
        self.assertEqual(shared["inputs"][0]["mediaType"], "image/jpeg")
        for item in shared["inputs"][1:]:
            chunk = bridge.call("read", {"job_id": task["id"], "index": item["index"]})
            self.assertEqual(base64.b64decode(chunk["data"]), files[item["name"]])
        self.assertEqual(bridge.call("claim", {"job_id":task["id"]})["status"],"working")
        submitted = bridge.call("submit", {"job_id":task["id"],"name":"test.png",
                                           "data":base64.b64encode(b"draft").decode()})
        self.assertEqual(submitted["name"],"test.png")
        self.assertEqual(bridge.call("finish",{"job_id":task["id"]})["status"],"ready")
        self.assertEqual(self.request("workspace/boards")["revision"],0)
        waiting = self.request("jobs",self.brief())
        self.request("connections/codex/disconnect",{})
        self.assertEqual(self.request("jobs/"+waiting["id"])["status"],"cancelled")
        with self.assertRaises(ValueError):
            bridge.call("list",{})
        new = self.connect("codex")
        with self.assertRaises(ValueError):
            bridge.call("hello",{})
        self.assertEqual(new.call("list",{}),{"jobs":[]})
        self.assertFalse(any(self.project.iterdir()))

    def test_an_agent_can_tell_two_hoards_apart(self):
        bridge = self.connect("claude")
        workspace = self.httpd.RequestHandlerClass.state.workspace
        boards = {"boards": [{"id": "knight", "title": "Death Knight", "frames": {}}]}
        add_gates(boards)
        workspace.save("boards", 0, boards, reconcile=True)
        self.assertEqual(bridge.call("hello", {})["project"], "game: Death Knight")
        self.assertIn("This Hoard holds game: Death Knight.", bridge.initialize({})["instructions"])
        self.stop()
        with self.assertRaisesRegex(ValueError, "The Hoard that holds game: Death Knight is not running"):
            bridge.call("list", {})

    def test_probe_is_not_live_and_pairing_excluded_from_backup(self):
        with patch("connections.executable",return_value=None):
            self.connect("antigravity")
            probe = self.request("connections/antigravity/test",{})
            self.assertFalse(probe["client"]["live"])
            self.assertIn("passed",probe["message"])
            self.assertFalse(list((self.data/"connections").glob("probe-*")))
            with self.assertRaises(HTTPError):
                self.request("connections/claude/connect",{"automatic":True})
            self.assertFalse((self.data/"connections/claude.json").exists())
            with self.assertRaises(HTTPError):
                self.request("connections/antigravity/save",{"model":"--config=test"})
            with self.assertRaises(HTTPError):
                self.request("jobs",self.brief(agent="antigravity",launch=True))
        self.stop()
        backup=self.root/"backup.zip"
        export_workspace(self.data,backup)
        with ZipFile(backup) as z:
            self.assertFalse(any(path.startswith("connections/") for path in z.namelist()))

    def test_direct_is_explicit_isolated_and_idempotent(self):
        with self.assertRaises(HTTPError):
            self.request("jobs",self.brief(launch=True))
        with patch("connections.executable",return_value="/fake/client"), patch("jobs.executable",return_value="/fake/client"), \
                patch("cli_runner.run_client",return_value=([("draft.png",b"draft")], [])) as run:
            bridge = self.connect("codex")
            inputs, files = self.spatial_inputs()
            request = self.brief(launch=True, model="example", inputs=inputs, context="Compare the draft to Tower.")
            task=self.request("jobs",request)
            self.request("jobs",request)
            for _ in range(120):
                task=self.request("jobs/"+task["id"])
                if task["status"] in ("failed","ready"):
                    break
                time.sleep(.025)
            self.assertEqual(task["status"],"ready",task)
            self.assertEqual(task["results"][0]["name"],"draft.png")
            self.assertEqual(run.call_count,1)
            self.assertEqual(run.call_args.args[1]["model"], "example")
            self.assertEqual(run.call_args.args[1]["context"], request["context"])
            copied = dict(run.call_args.args[2])
            self.assertTrue(copied.pop("Tower").startswith(b"\xff\xd8\xff"))
            self.assertEqual(copied, files)
            self.assertEqual(bridge.call("list",{})["jobs"],[])
            with self.assertRaises(ValueError):
                bridge.call("brief",{"job_id":task["id"]})
            self.stop()
            self.start()
            self.assertEqual(run.call_count,1)

    def test_a_run_uses_blender_when_it_can_unless_told_otherwise(self):
        with patch("connections.executable", return_value="/fake/client"), patch("jobs.executable", return_value="/fake/client"), \
                patch("cli_runner.run_client", return_value=([("draft.png", b"draft")], [])) as run:
            self.connect("claude")
            jobs = self.httpd.RequestHandlerClass.state.jobs
            jobs.blender = None
            with self.assertRaises(HTTPError):
                self.request("jobs", self.brief(agent="claude", launch=True, buildWith="blender"))
            self.connect("codex")
            for agent, choice, found, used in (
                    ("claude", {}, "/fake/blender", "blender"), ("claude", {}, None, "python"),
                    ("claude", {"buildWith": "python"}, "/fake/blender", "python"),
                    ("codex", {}, "/fake/blender", "python")):
                jobs.blender = found
                task = self.request("jobs", self.brief(agent=agent, launch=True, **choice))
                self.assertEqual(task["buildWith"], used)
                for _ in range(120):
                    if self.request("jobs/" + task["id"])["status"] == "ready":
                        break
                    time.sleep(.025)
                self.assertEqual(run.call_args.args[5], "/fake/blender" if used == "blender" else None)
            # Runs of earlier versions can have no method. A retry gets the current default.
            with jobs._connect(write=True) as db:
                old = jobs._get(db, task["id"])
                del old["buildWith"]
                jobs._save(db, {**old, "status": "failed"})
            self.assertEqual(self.request(f"jobs/{task['id']}/retry", {"requestId": "f" * 32})["buildWith"], "python")

    def test_scripts_stay_with_their_draft_and_its_hand_edited_copy(self):
        model = boxes(Head=(1, 1, 1), Handle=(1, 1, 1))
        with patch("connections.executable", return_value="/fake/client"), patch("jobs.executable", return_value="/fake/client"), \
                patch("cli_runner.run_client", return_value=([("mace.glb", model)], [("build.py", b"spikes = 8")])) as run:
            self.connect("claude")

            def finish(*inputs):
                brief = self.brief(agent="claude", launch=True, buildWith="python",
                                   inputs=[{"name": "Model", "url": url} for url in inputs])
                task = self.request("jobs", brief)
                for _ in range(120):
                    if (task := self.request("jobs/" + task["id"]))["status"] in ("failed", "ready"):
                        break
                    time.sleep(.025)
                self.assertEqual(task["status"], "ready", task)
                self.assertNotIn("spikes", json.dumps(task))
                return task, [item.get("scripts") for item in run.call_args.args[1]["inputs"]]

            task, _ = finish()
            self.assertEqual([result["name"] for result in task["results"]], ["mace.glb"])
            made = task["results"][0]["url"]
            edited = self.request("model-edit", {"url": made, "changes": [{"node": 0, "remove": True}]})["url"]
            other = self.httpd.RequestHandlerClass.state.workspace.upload("sword.glb", boxes(Blade=(1, 1, 1)))["url"]
            self.stop()
            self.start()
            original, changed, unrelated = finish(made, edited, other)[1]
            self.assertEqual(original, {"job": task["id"], "edited": False, "files": {"build.py": "spikes = 8"}})
            self.assertEqual(changed, {**original, "edited": True})
            self.assertIsNone(unrelated)

    def test_a_materials_script_runs_again_on_a_new_mesh_without_an_agent(self):
        def mesh(size, name="Blade"):
            return boxes(**{name: (size, 1, 1)})
        script = b"""
from pathlib import Path
from model_view import _open, render
from model_writer import Model
model = Model()
model.doc, binary = _open('inputs/input-1.glb')
model.data = bytearray(binary)
assert Path('inputs/input-2.png').read_bytes().endswith(b'colors')
names = {'Blade': 'Steel', 'Thin': 'Steel'}
model.doc['materials'] = [dict(name=names[node['name']]) for node in model.doc['nodes'] if 'mesh' in node]
for part in model.doc['meshes'][0]['primitives']:
    part['material'] = 0
if 'Thin' in str(model.doc['nodes']):
    model.doc['nodes'][-1]['translation'] = [1, 0, 0]
model.save('output/sword.glb')
render('output/sword.glb', 'view.png')
"""
        with patch("connections.executable", return_value="/fake/client"), patch("jobs.executable", return_value="/fake/client"), \
                patch("cli_runner.run_client", return_value=([("sword.glb", mesh(1))], [("build.py", script)])) as run:
            self.connect("claude")
            workspace = self.httpd.RequestHandlerClass.state.workspace
            gates = [{"id": kind, "kind": kind, "label": kind} for kind in ("materials", "texturing")]
            frame = {"cards": [], "pick": None, "evidence": {}, "approvals": [], "approvalId": None}
            workspace.save("boards", workspace.load("boards")["revision"], {"boards": [
                {"id": "sword", "title": "Sword", "gates": gates, "frames": {gate["id"]: frame for gate in gates}}]})

            def finish(url, stage="materials", **choice):
                task = self.request("jobs", self.brief(board="sword", stage=stage, inputs=[{"name": "Mesh v1.2" if "rerun" in choice else "Mesh", "url": url},
                    *([] if "rerun" in choice else [{"name": "Colors", "url": colors}])], **choice))
                for _ in range(400):
                    if (task := self.request("jobs/" + task["id"]))["status"] in ("failed", "ready"):
                        break
                    time.sleep(.025)
                return task

            def upload(data, name="mesh.glb"):
                return workspace.upload(name, data)["url"]
            colors = upload(b"\x89PNG\r\n\x1a\ncolors", "colors.png")
            made = finish(upload(mesh(1)), agent="claude", launch=True, buildWith="python")["results"][0]["sha256"]
            again = finish(upload(mesh(2)), rerun=made)
            self.assertEqual(again["status"], "ready", again)
            self.assertEqual(run.call_count, 1)
            self.assertEqual(again["results"][0]["modelStats"]["localSizes"], {"Blade": [2, 1, 1]})
            # The same mesh gives the same file. Its script still belongs to the agent's run.
            self.assertEqual(finish(upload(mesh(2)), rerun=again["results"][0]["sha256"])["results"][0]["sha256"], again["results"][0]["sha256"])
            # Its own draft has the script too, so the next mesh can start from either.
            self.assertEqual(finish(upload(mesh(3)), rerun=again["results"][0]["sha256"])["status"], "ready")

            for data, reason in ((mesh(2, "Handle"), "KeyError: 'Handle'"), (mesh(2, "Thin"), "positions changed")):
                refused = finish(upload(data), rerun=made)
                self.assertEqual((refused["status"], refused["results"]), ("failed", []))
                self.assertIn(reason, refused["message"])
            with self.assertRaises(HTTPError):
                finish(upload(mesh(2)), "texturing", rerun=made)
            self.request("connections/claude/disconnect", {})
            self.connect("claude")  # a new pairing, as after restoring a backup from another computer
            with self.assertRaises(HTTPError):
                finish(upload(mesh(2)), rerun=made)
            self.assertEqual(run.call_count, 1)

    def test_a_report_stays_with_its_draft_and_a_failed_run_keeps_its_model(self):
        model = boxes(Head=(1, 1, 1))
        def done(exe, job, inputs, cancelled, progress, blender):
            progress.report = "The eyes are a guess."
            return [("mace.glb", model)], []
        failed = UnfinishedRun("Your usage limit is reached.", model + b"more", [("build.py", b"stage = 1")])
        with patch("connections.executable", return_value="/fake/client"), patch("jobs.executable", return_value="/fake/client"), \
                patch("cli_runner.run_client", ) as run:
            self.connect("claude")

            def finish(outcome, *inputs):
                run.side_effect = outcome
                task = self.request("jobs", self.brief(agent="claude", launch=True, buildWith="python",
                                                       inputs=[{"name": "Model", "url": url} for url in inputs]))
                for _ in range(120):
                    if (task := self.request("jobs/" + task["id"]))["status"] in ("failed", "ready"):
                        break
                    time.sleep(.025)
                return task, [item.get("scripts") for item in run.call_args.args[1]["inputs"]]

            made, _ = finish(done)
            self.stop()
            self.start()
            stopped, (seen,) = finish(failed, made["results"][0]["url"])
            self.assertEqual(seen["report"], "The eyes are a guess.")
            self.assertEqual(stopped["status"], "failed")
            self.assertRegex(stopped["message"], "usage limit is reached.*last complete model is kept")
            self.assertEqual([result["name"] for result in stopped["results"]], ["unfinished-draft.glb"])
            _, (seen,) = finish(done, stopped["results"][0]["url"])
            self.assertEqual(seen["files"], {"build.py": "stage = 1"})

    def test_direct_runs_do_not_wait_for_each_other(self):
        together = threading.Barrier(3)
        def fake_run(*_):
            together.wait(5)  # breaks, and fails the run, unless all three are here at once
            return [("draft.png", b"draft")], []
        with patch("connections.executable", return_value="/fake/client"), patch("jobs.executable", return_value="/fake/client"), \
                patch("cli_runner.run_client", side_effect=fake_run):
            self.connect("codex")
            tasks = [self.request("jobs", self.brief(launch=True))["id"] for _ in range(3)]
            for _ in range(240):
                done = [self.request("jobs/" + task)["status"] for task in tasks]
                if not {"queued", "working"} & set(done):
                    break
                time.sleep(.025)
            self.assertEqual(done, ["ready"] * 3)

    def test_shutdown_marks_direct_run_failed_without_replaying(self):
        started = threading.Event()
        def fake_run(exe, job, inputs, cancelled, progress, blender):
            started.set()
            while not cancelled():
                time.sleep(.01)
            return [], []
        with patch("connections.executable", return_value="/fake/client"), patch("jobs.executable", return_value="/fake/client"), \
                patch("cli_runner.run_client", side_effect=fake_run) as run:
            self.connect("codex")
            task = self.request("jobs", self.brief(launch=True, model="Model One", inputs=[{"name":"Bridge"}]))
            self.assertTrue(started.wait(2))
            self.stop()
            self.start()
            self.assertEqual(self.request("jobs/" + task["id"])["status"], "failed")
            self.assertEqual(run.call_count, 1)

    def test_user_configuration_commands(self):
        for agent in ("codex","claude","antigravity"):
            with patch("connections.executable",return_value="/fake/cli"), patch("connections.subprocess.run") as run:
                result=self.request("connections/"+agent+"/connect", {"automatic":True})
                command=run.call_args.args[0]
                self.assertEqual(command[:3],["/fake/cli","mcp","add"])
                self.assertIn(result["client"]["serverName"],command)
                self.assertIn("--connection",command)
                self.assertNotIn(json.loads(Path(command[-1]).read_text())["token"],command)
                if agent=="claude":
                    self.assertIn("user",command)
                self.request("connections/"+agent+"/disconnect",{})
                self.assertEqual(run.call_args.args[0][:3],["/fake/cli","mcp","remove"])
