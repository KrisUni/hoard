"""Paired client to editor handoff, with a temporary local server."""
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from agent_bridge import PairedBridge
from classic_boards import add_gates
from config import Config
from registry import _Boards
import gate_control
from gate_control import check_move
from progress import Progress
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
                            through="geometry", skip=["gameplay"], budget=2,dispatch="editor")

    def test_concept_stays_first(self):
        gates = [{"id": k, "kind": k, "label": k} for k in ("concept", "palette", "geometry")]
        for index, destination in ((2, 0), (0, 1)):
            with self.assertRaisesRegex(ValueError, "stays first"):
                check_move(gates, index, destination)
        check_move(gates, 2, 1)

    def test_all_paired_clients_see_boards_but_private_subtrees_stay_hidden(self):
        ws = self.state.workspace
        public = dict(id="walk", title="Walk", frames={"concept": {"cards": []}})
        add_gates({"boards": [public]})
        private = dict(self.board, id="hidden", title="Hidden", control="")
        child = dict(public, id="linked", title="Child", parent={"boardId": "hidden"})
        ws.save("boards", self.request["revision"], {"boards": [public, private, child]})
        for agent in (self.codex, self.claude):
            boards = agent.call("gates", {})["boards"]
            self.assertEqual([b["board"] for b in boards], ["walk"])
            self.assertNotIn("Hidden", agent.call("hello", {})["project"])

    def test_scoped_delivery(self):
        snapshot = self.codex.call("gates", {})
        self.assertNotIn("private note", json.dumps(snapshot))
        self.assertEqual(len(snapshot["boards"][0]["gates"]),4)
        self.assertEqual(self.claude.call("gates", {})["boards"], snapshot["boards"])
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
        for edit in (dict(name=" "), dict(reason=None), dict(instructions="x" * 1501), dict(gate="missing"), dict(tool=None), dict(tool=[])):
            with self.assertRaises(ValueError):
                self.codex.call("gate_command", {**ask, **edit})
        with self.assertRaisesRegex(ValueError, "skinning, .*blocking, .*vfx_timing, .*evidence"):
            self.codex.call("gate_command", {**ask, "tool": "dance"})
        ask["tool"] = "key_poses"
        self.assertEqual(self.codex.call("gate_command", ask)["status"], "queued")
        # Panning the board in the meantime saves a new revision.
        ws = self.state.workspace
        moved = ws.save("boards", ask["revision"], {"boards": [{**self.board, "title": "Moved"}]}, reconcile=True)["revision"]
        command = self.state.jobs.handle("POST", "/api/jobs/gate-command", {**ask, "revision": moved})["command"]
        self.assertEqual((command["action"], command["name"], command["gate"], command["tool"]),
                         ("suggest", "Pose", "geometry", "key_poses"))
        self.board["suggestedGates"] = [{"id": str(i), "label": "Pose"} for i in range(3)]
        revision = ws.save("boards", ws.load("boards")["revision"], {"boards": [self.board]}, reconcile=True)["revision"]
        self.assertEqual(self.codex.call("gates", {})["boards"][0]["suggested"], ["Pose"] * 3)
        with self.assertRaisesRegex(ValueError, "already wait"):
            self.codex.call("gate_command", {**ask, "request_id": "more", "revision": revision})

    def test_edit_a_gate_without_the_page(self):
        ask = dict(board="test", revision=self.request["revision"], request_id="edit", action="edit", gate="geometry",
                   name="Final mesh", instructions="Keep it under 5000 triangles.", checks=["Triangles counted"], review=True)
        for edit in (dict(name=" "), dict(instructions="x" * 1501), dict(checks="one"), dict(checks=["a\nb"]), dict(review="yes"), dict(agent_review="yes"),
                     dict(gate="missing"), dict(revision=-1), dict(launch=True)):
            with self.assertRaises(ValueError):
                self.codex.call("gate_command", {**ask, **edit})
        with self.assertRaisesRegex(ValueError, "at least one"):
            self.codex.call("gate_command", {k: ask[k] for k in ("board", "revision", "request_id", "action", "gate")})
        saved = self.codex.call("gate_command", ask)
        self.assertEqual(saved["status"], "saved")
        self.assertEqual(self.codex.call("gate_command", ask), {"status": "saved"})  # a retry changes nothing
        ws = self.state.workspace
        document = ws.load("boards")
        self.assertEqual(document["revision"], saved["revision"])
        board = document["data"]["boards"][0]
        self.assertEqual(board["gates"][3], dict(id="geometry", kind="geometry", label="Final mesh", review=True,
                                                 instructions="Keep it under 5000 triangles.", checks=["Triangles counted"]))
        self.assertEqual(board["gates"][:3], self.board["gates"][:3])
        with self.assertRaisesRegex(ValueError, "Board changed"):
            self.codex.call("gate_command", dict(ask, request_id="late", name="Old"))
        board["gates"][3]["locked"] = True
        ask["revision"] = ws.save("boards", document["revision"], document["data"], reconcile=True)["revision"]
        with self.assertRaisesRegex(ValueError, "Only the designer"):
            self.codex.call("gate_command", dict(ask, request_id="locked"))

    def test_a_chat_can_turn_the_second_agent_on_and_off(self):
        ws = self.state.workspace
        calls = []
        def switch(on):
            calls.append(on)
            self.codex.call("gate_command", dict(board="test", revision=ws.load("boards")["revision"], request_id=str(len(calls)),
                                                 action="edit", gate="geometry", agent_review=on))
            shown = next(g for g in self.codex.call("gates", {})["boards"][0]["gates"] if g["id"] == "geometry")
            self.assertEqual(shown["agentReview"], on)
            return ws.load("boards")["data"]["boards"][0]["gates"][3]
        self.assertEqual(switch(True), {**self.board["gates"][3], "agentReview": {"models": {}}})
        # The reviewer model is the designer's, so turning it on again keeps it.
        document = ws.load("boards")
        document["data"]["boards"][0]["gates"][3]["agentReview"]["models"]["claude"] = "big"
        ws.save("boards", document["revision"], document["data"], reconcile=True)
        self.assertEqual(switch(True)["agentReview"], {"models": {"claude": "big"}})
        self.assertEqual(switch(False), self.board["gates"][3])

    def test_reorder_and_transitive_pins(self):
        boards = _Boards({"boards":[self.board]})
        self.assertGreater(boards.order("test","g_copy"),boards.order("test","gameplay"))
        frame = self.board["frames"]["g_copy"]
        frame["cards"] = [{"id":"model","revisionId":"r","revisions":[{"id":"r"}]}]
        pin = dict(boardId="test",stage="g_copy",cardId="model",revisionId="r",cardOnly=True)
        frame["pick"] = "model"
        self.assertFalse(boards.stale({"dependencies":[pin]}))
        frame["cards"][0]["revisions"].append({"id":"new"})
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
        f.update(pick="p",pickInfo=dict(by="person",revisionId="r"))
        f["cards"].append(dict(id="p",revisionId="r",revisions=[{"id":"r"}]))
        save()
        self.assertEqual(self.state.jobs.handle("POST","/api/jobs",request)["status"],"queued")
        f["cards"][-1].update(revisionId="s",revisions=[{"id":"r"},{"id":"s"}])
        save()
        with self.assertRaisesRegex(ValueError,"locked"):
            self.state.jobs.handle("POST","/api/jobs",dict(request,requestId="2"*32,dependencies=[dict(boardId="test",stage="whitebox",cardId="p",revisionId="s")]))

    def save_board(self):
        ws = self.state.workspace
        saved = ws.save("boards", self.request["revision"], {"boards": [self.board]}, reconcile=True)
        self.request["revision"] = saved["revision"]

    def receive(self):
        return self.state.jobs.handle("POST", "/api/jobs/gate-command", self.request)

    def status(self):
        return self.codex.call("command_status", {"request_id": self.request["request_id"]})

    def test_run_survives_viewport_changes_and_throttled_polling_only(self):
        self.codex.call("gate_command", self.request)
        self.board.update(viewport={"x": 100, "y": -10, "z": 1.2}, stage="geometry")
        self.save_board()
        with self.state.jobs._connect(write=True) as db:
            db.execute("UPDATE gate_commands SET expires=expires-90")
        self.assertEqual(self.status()["status"], "queued")
        handle = self.receive()["commandHandle"]
        self.assertEqual(self.status()["status"], "delivered")
        # If the editor changed between requesting and receiving, it explicitly declines.
        self.state.jobs.handle("POST", "/api/jobs/gate-command", {"declineHandle": handle})
        self.assertEqual(self.status()["status"], "stale")

        self.request["request_id"] = "changed"
        self.codex.call("gate_command", self.request)
        self.board["gates"][0]["instructions"] = "New instructions"
        self.save_board()
        self.assertFalse(self.receive())
        self.assertEqual(self.status()["status"], "stale")
        self.request["request_id"] = "timeout"
        self.codex.call("gate_command", self.request)
        with self.state.jobs._connect(write=True) as db:
            db.execute("UPDATE gate_commands SET expires=0")
        self.assertEqual(self.status()["status"], "expired")
        self.assertFalse(self.receive())

    def test_only_a_change_to_the_boards_behind_a_command_refuses_it(self):
        ws = self.state.workspace
        boards = {"test": self.board, **{key: dict(id=key, title=key, frames={"concept": {"cards": []}})
                                         for key in ("source", "reference", "other")}}
        add_gates({"boards": list(boards.values())})
        self.board["parent"] = dict(boardId="source", stage="concept", cardId="c", revisionId="r")
        reference = dict(board="reference", stage="concept", card="c", revision_id="r")

        def change(board):
            boards[board]["brief"] = boards[board].get("brief", "") + "."
            return ws.save("boards", ws.load("boards")["revision"], {"boards": list(boards.values())})["revision"]

        def ask(request_id, **fields):
            self.request = dict(board="test", revision=revision, request_id=request_id, **fields)
            return self.codex.call("gate_command", self.request)

        move = dict(action="move", gate="geometry", position=1)
        revision = change("test")
        change("other")
        self.assertEqual(ask("move", **move)["status"], "queued")
        change("other")
        self.assertEqual(self.status()["status"], "queued")
        change("source")
        self.assertEqual(self.status()["status"], "stale")
        # The source has no such card. That answer means the command got past the revision check.
        run = dict(action="run", gate="geometry", references=[reference])
        revision = ws.load("boards")["revision"]
        change("other")
        with self.assertRaisesRegex(ValueError, "Source"):
            ask("run", **run)
        for board in ("test", "source", "reference"):
            revision = ws.load("boards")["revision"]
            change(board)
            with self.assertRaisesRegex(ValueError, "Board changed"):
                ask("run", **run)
        revision = ws.load("boards")["revision"] + 1
        with self.assertRaisesRegex(ValueError, "Board changed"):
            ask("future", **move)
        # An older Hoard saves without recording what changed, so any board may have.
        revision -= 1
        with ws._connect(write=True) as db:
            db.execute("UPDATE documents SET revision=revision+1 WHERE key='boards'")
        with self.assertRaisesRegex(ValueError, "Board changed"):
            ask("older", **move)

    def test_delivered_run_reports_its_pause_and_ends_if_the_editor_dropped_it(self):
        def elapse(seconds):
            with self.state.jobs._connect(write=True) as db:
                db.execute("UPDATE gate_commands SET expires=expires-?", (seconds,))
        self.codex.call("gate_command", self.request)
        elapse(290)
        handle = self.receive()["commandHandle"]
        elapse(30)  # a late delivery still leaves the editor time to save the run
        self.assertEqual(self.status(), {"status": "delivered"})
        self.board["flow"] = dict(commandHandle=handle, path=["whitebox"], skip=[], reason="Choose one draft")
        self.save_board()
        elapse(30)
        self.assertEqual(self.status(), {"status": "delivered", "reason": "Choose one draft"})
        self.board["frames"]["whitebox"]["run"] = {"job": "1" * 32, "error": "The input changed."}
        self.save_board()
        self.assertEqual(self.status()["reason"], "The input changed.")
        del self.board["flow"]
        self.save_board()
        self.assertEqual(self.status(), {"status": "stopped"})
        with self.assertRaisesRegex(ValueError, "unavailable"):
            self.state.jobs.handle("POST", "/api/jobs", dict(requestId="1" * 32, board="test", stage="whitebox",
                                   agent="codex", request="Make the mesh", commandHandle=handle))

    def test_only_originating_bridge_can_find_read_claim_or_retry_targeted_work(self):
        other = PairedBridge(self.state.connections._path("codex"))
        self.codex.call("gate_command", self.request)
        handle = self.receive()["commandHandle"]
        with self.assertRaises(ValueError):
            other.call("command_status", {"request_id": "first"})
        job_id = "1" * 32
        body = dict(requestId=job_id, board="test", stage="whitebox", agent="codex",
                    request="Make the mesh", commandHandle=handle)
        post = self.state.jobs.handle
        for change in (dict(stage="gameplay"), dict(agent="claude"), dict(commandHandle="x" * 32)):
            with self.assertRaises(ValueError):
                post("POST", "/api/jobs", dict(body, **change))
        job = post("POST", "/api/jobs", body)
        self.assertEqual(post("POST", "/api/jobs", body), job)
        self.assertNotIn(handle, json.dumps(job))
        self.assertNotIn(self.codex.worker, json.dumps(job))
        with self.assertRaises(ValueError):
            post("POST", "/api/jobs", dict(body, requestId="2" * 32))
        self.assertEqual(self.status(), {"status": "started", "job_id": job_id})
        self.board["frames"]["whitebox"]["run"] = {"job": job_id}
        self.save_board()
        self.assertNotIn(job_id, json.dumps(other.call("gates", {})))
        self.assertIn(job_id, json.dumps(self.codex.call("gates", {})))
        self.assertFalse(other.call("list", {})["jobs"])
        for operation in ("brief", "read", "claim"):
            with self.assertRaisesRegex(ValueError, "unavailable"):
                other.call(operation, {"job_id": job_id})
        self.assertEqual(self.codex.call("claim", {"job_id": job_id})["status"], "working")
        post("POST", f"/api/jobs/{job_id}/cancel", {})
        retry = post("POST", f"/api/jobs/{job_id}/retry", {"requestId": "3" * 32})
        self.assertFalse(other.call("list", {})["jobs"])
        self.assertEqual(self.codex.call("list", {})["jobs"][0]["id"], retry["id"])
        self.assertEqual(self.status()["job_id"], retry["id"])
        self.board["control"] = ""
        self.save_board()
        self.assertFalse(self.codex.call("list", {})["jobs"])
        with self.assertRaises(ValueError):
            self.codex.call("claim", {"job_id": retry["id"]})

    def test_shared_board_shows_a_run_hoard_started_but_does_not_hand_it_over(self):
        job_id = "4" * 32
        self.state.jobs.handle("POST", "/api/jobs", dict(requestId=job_id, board="test", stage="whitebox", agent="claude",
                                                         context="private context", request="Turn the sword around"))
        with self.state.jobs._connect(write=True) as db:  # as if launched from the board, without starting a CLI
            db.execute("UPDATE jobs SET data=json_set(data, '$.launch', json('true'), '$.status', 'working')")
        progress = self.state.jobs._progress[job_id] = Progress()
        progress.say("Saving the model")
        self.board["frames"]["whitebox"]["run"] = {"job": job_id}
        self.save_board()
        snapshot = self.codex.call("gates", {})
        run = snapshot["boards"][0]["gates"][0]["run"]
        self.assertEqual((run["id"], run["status"], run["agent"], run["request"], run["startedByHoard"]),
                         (job_id, "working", "claude", "Turn the sword around", True))
        self.assertEqual(run["activity"][0]["text"], "Saving the model")
        self.assertNotIn("private context", json.dumps(snapshot))
        for client in (self.codex, self.claude):
            with self.assertRaisesRegex(ValueError, "unavailable"):
                client.call("claim", {"job_id": job_id})
        self.board["control"] = ""
        self.save_board()
        self.assertFalse(self.codex.call("gates", {})["boards"])

    def test_gate_lists_every_parallel_run_the_client_may_see(self):
        ids = [digit * 32 for digit in "567"]
        for job_id in ids:
            self.state.jobs.handle("POST", "/api/jobs", dict(requestId=job_id, board="test", stage="whitebox",
                                                             agent="claude", context="", request="Version " + job_id[0]))
        with self.state.jobs._connect(write=True) as db:  # the last one belongs to another chat
            db.execute("UPDATE jobs SET data=json_set(data, '$._targetWorker', 'elsewhere') WHERE id=?", (ids[2],))
        frame = self.board["frames"]["whitebox"]
        frame.update(run={"job": ids[0]}, otherRuns=[{"job": ids[1]}, {"job": ids[2]}])
        self.save_board()
        gate = self.codex.call("gates", {})["boards"][0]["gates"][0]
        self.assertEqual(gate["run"]["id"], ids[0])
        self.assertEqual([(r["id"], r["request"]) for r in gate["otherRuns"]], [(ids[1], "Version 6")])

    def test_directed_run_checks_revision_on_request_dispatch_and_claim(self):
        frame = self.board["frames"]["whitebox"]
        frame["cards"].append(dict(id="block", revisionId="r", revisions=[{"id": "r"}]))
        frame["pick"] = "block"
        self.save_board()
        summary = self.codex.call("gates", {})["boards"][0]["gates"][0]
        self.assertEqual(summary["revision_id"], "r")
        self.assertEqual([c["id"] for c in summary["cards"]], ["block"])
        self.request.update(dispatch="editor", card="block", revision_id="r", note="Raise the bridge", through="whitebox", skip=[], budget=1)
        for change in (dict(card="other"), dict(revision_id="old"), dict(through="geometry"), dict(note=42)):
            with self.assertRaises(ValueError):
                self.codex.call("gate_command", dict(self.request, **change))
        self.codex.call("gate_command", self.request)
        handle = self.receive()["commandHandle"]
        job_id = "2" * 32
        body = dict(requestId=job_id, board="test", stage="whitebox", agent="codex", commandHandle=handle,
                    request="Raise the bridge", revision="r", route={"card": "block", "revision": "r"})
        with self.assertRaises(ValueError):
            self.state.jobs.handle("POST", "/api/jobs", dict(body, revision="old"))
        self.state.jobs.handle("POST", "/api/jobs", body)
        frame["cards"][-1].update(revisionId="s", revisions=[{"id": "r"}, {"id": "s"}])
        self.save_board()
        self.codex.call("claim", {"job_id": job_id})  # the named draft is still available
