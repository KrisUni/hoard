"""Paired client to editor handoff, with a temporary local server."""
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from agent_bridge import PairedBridge
from config import Config
from registry import _Boards
from gate_control import check_move
import server


class GateControlTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        source = root / "source"
        source.mkdir()
        httpd = server.build_server(Config(None, {"name": "Gate test"}, base=source), port=0,
                                    workspace=root / "project", watch=False)
        self.state = httpd.RequestHandlerClass.state
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.state.jobs.close)
        self.addCleanup(thread.join, 5)
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        for client in ("codex", "claude"):
            self.state.connections.handle(client, "connect", {"automatic": False})
        self.codex = PairedBridge(self.state.connections._path("codex"))
        self.claude = PairedBridge(self.state.connections._path("claude"))
        ids = ["whitebox", "gameplay", "g_copy", "geometry"]
        self.board = {"id": "test", "title": "Crossing", "control": "codex", "mode": "asset", "recipe":"asset",
                      "gates": [{"id": k, "kind": "gameplay" if k == "g_copy" else k, "label": k} for k in ids],
                      "frames": {k: {"cards": []} for k in ids}}
        self.board["frames"]["whitebox"]["cards"].append({"kind":"note", "text":"private note", "private":True})
        ws = self.state.workspace
        rev = ws.save("boards",ws.load("boards")["revision"],{"boards":[self.board]},reconcile=True)["revision"]
        self.request = dict(board="test", revision=rev, request_id="first", action="run", gate="whitebox",
                            through="geometry", skip=["gameplay"], budget=2)

    def test_concept_stays_first(self):
        gates = [{"id": k, "kind": k, "label": k} for k in ("concept", "palette", "geometry")]
        for index, destination in ((2, 0), (0, 1)):
            with self.assertRaisesRegex(ValueError, "stays first"):
                check_move(gates, index, destination)
        check_move(gates, 2, 1)

    def test_scoped_delivery(self):
        snapshot = self.codex.call("gates", {})
        self.assertNotIn("private note", json.dumps(snapshot))
        self.assertEqual(len(snapshot["boards"][0]["gates"]),4)
        self.assertFalse(self.claude.call("gates", {})["boards"])
        with self.assertRaises(ValueError):
            self.claude.call("gate_command", self.request)
        self.assertEqual(self.codex.call("gate_command", self.request)["status"], "queued")
        path = "/api/jobs/gate-command"
        receive = lambda: self.state.jobs.handle("POST",path,self.request)
        self.assertEqual(receive()["command"]["skip"], ["gameplay"])
        self.assertEqual(self.codex.call("gate_command", self.request)["status"], "delivered")
        self.assertFalse(receive())
        self.assertFalse(self.state.jobs.handle("GET","/api/jobs")["jobs"])
        with self.assertRaises(ValueError):
            self.codex.call("gate_command",dict(self.request, budget=3))

    def test_invalid_commands_and_revocation(self):
        for edit in (dict(action="approve"),dict(revision=-1),dict(position=0,action="move"),
                     dict(gate="missing"),dict(skip=["bad"]),dict(budget=0),dict(action="review",review="yes")):
            with self.assertRaises(ValueError):
                self.codex.call("gate_command",{**self.request,**edit})
        self.codex.call("gate_command",self.request)
        self.state.connections.handle("codex","disconnect",{})
        self.assertFalse(self.state.jobs.handle("POST","/api/jobs/gate-command",self.request))

    def test_a_suggested_gate_needs_words_and_waits_for_the_designer(self):
        ask = dict(board="test", revision=self.request["revision"], request_id="pose", action="suggest", gate="geometry",
                   name="Pose", reason="A stance tells more than a T-pose.", instructions="Pose the approved mesh.")
        for edit in (dict(name=" "), dict(reason=None), dict(instructions="x" * 1501), dict(gate="missing")):
            with self.assertRaises(ValueError):
                self.codex.call("gate_command", {**ask, **edit})
        self.assertEqual(self.codex.call("gate_command", ask)["status"], "queued")
        # Panning the board in the meantime saves a new revision.
        ws = self.state.workspace
        moved = ws.save("boards", ask["revision"], {"boards": [{**self.board, "title": "Moved"}]}, reconcile=True)["revision"]
        command = self.state.jobs.handle("POST", "/api/jobs/gate-command", {**ask, "revision": moved})["command"]
        self.assertEqual((command["action"], command["name"], command["gate"]), ("suggest", "Pose", "geometry"))
        self.board["suggestedGates"] = [{"id": str(i), "label": "Pose"} for i in range(3)]
        revision = ws.save("boards", ws.load("boards")["revision"], {"boards": [self.board]}, reconcile=True)["revision"]
        self.assertEqual(self.codex.call("gates", {})["boards"][0]["suggested"], ["Pose"] * 3)
        with self.assertRaisesRegex(ValueError, "already wait"):
            self.codex.call("gate_command", {**ask, "request_id": "more", "revision": revision})

    def test_reorder_and_transitive_pins(self):
        boards = _Boards({"boards":[self.board]})
        self.assertGreater(boards.order("test","g_copy"),boards.order("test","gameplay"))
        frame = self.board["frames"]["g_copy"]
        frame["cards"] = [{"id":"model","revisionId":"r","revisions":[{"id":"r"}]}]
        pin = dict(boardId="test",stage="g_copy",cardId="model",revisionId="r",cardOnly=True)
        frame["passed"] = dict(cardId="model",revisionId="r",dependencies=[])
        self.assertFalse(boards.stale({"dependencies":[pin]}))
        frame["passed"]["dependencies"].append(dict(pin,stage="missing"))
        self.assertTrue(boards.stale({"dependencies":[pin]}))

    def test_lock_blocks_dispatch_skip_and_crossing_in_both_directions(self):
        ws = self.state.workspace
        self.board["gates"][0]["locked"] = True
        def save():
            version = ws.save("boards",ws.load("boards")["revision"],{"boards":[self.board]},reconcile=True)
            self.request["revision"] = version["revision"]
        save()
        request = dict(board="test",stage="geometry",kind="manual",requestId="1"*32,request="Make the mesh")
        with self.assertRaisesRegex(ValueError,"locked"):
            self.state.jobs.handle("POST","/api/jobs",request)
        for args in (dict(skip=["whitebox"]),dict(action="move",gate="whitebox",position=4),
                     dict(action="move",gate="geometry",position=1)):
            with self.assertRaises(ValueError):
                self.codex.call("gate_command",{**self.request,**args})
        f = self.board["frames"]["whitebox"]
        f.update(pick="p",approvalId="ok",approvals=[dict(id="ok",cardId="p",revisionId="r")])
        f["cards"].append(dict(id="p",revisionId="r",revisions=[{"id":"r"}]))
        save()
        self.assertEqual(self.state.jobs.handle("POST","/api/jobs",request)["status"],"queued")
        f["cards"][-1].update(revisionId="s",revisions=[{"id":"r"},{"id":"s"}])
        save()
        with self.assertRaisesRegex(ValueError,"locked"):
            self.state.jobs.handle("POST","/api/jobs",dict(request,requestId="2"*32))
