"""edit_board through the real bridge and server, with the page closed."""
import json
import time
import unittest
from unittest.mock import patch
from urllib.request import Request, urlopen

import test_server_runs
from agent_bridge import PAIRED_TOOLS
from board_edits import FIELDS, RERUN
from boxes import boxes


class BoardEditTests(unittest.TestCase):
    def setUp(self):
        test_server_runs.BrowserFreeTests.setUp(self)
        self.requests = 0

    def edit(self, change):
        return test_server_runs.BrowserFreeTests.edit(self, change)

    def board_now(self):
        return self.ws.load("boards")["data"]["boards"][0]

    def frame(self, gate="geometry"):
        return self.board_now()["frames"][gate]

    def call(self, *changes, agent=None, **kwargs):
        self.requests += 1
        ask = dict(board="test", revision=self.ws.load("boards")["revision"], request_id=f"r{self.requests}", changes=list(changes))
        return (agent or self.codex).call("edit_board", {**ask, **kwargs})

    def refuse(self, reason, *changes, **kwargs):
        before = self.ws.load("boards")
        with self.assertRaisesRegex(ValueError, reason):
            self.call(*changes, **kwargs)
        self.assertEqual(self.ws.load("boards"), before)

    def picked(self, by, **pin):
        self.edit(lambda b: b["frames"]["geometry"].update(pick="knight", pickInfo=dict(by=by, revisionId="r1")))

    def test_a_batch_is_saved_once_and_a_retry_does_nothing(self):
        before = self.ws.load("boards")["revision"]
        ask = dict(board="test", revision=before, request_id="same", changes=[
            dict(op="edit_details", title="Knight", brief="Cold steel", final_review=True),
            dict(op="add_note", gate="geometry", text="Longer cloak", card="knight"),
            dict(op="add_gate", tool="key_poses", after="geometry", name="Poses", models={"claude": "opus"})])
        saved = self.codex.call("edit_board", ask)
        self.assertEqual((saved["status"], saved["revision"]), ("saved", before + 1))
        self.assertEqual(self.codex.call("edit_board", ask), saved)
        self.assertEqual(self.codex.call("command_status", dict(request_id="same")), saved)
        self.assertEqual(self.ws.load("boards")["revision"], before + 1)
        board = self.board_now()
        self.assertEqual((board["title"], board["brief"], board["finalReview"]), ("Knight", "Cold steel", True))
        self.assertEqual(board["gates"][-1], dict(id="key_poses", kind="key_poses", label="Poses", review=False,
                                                  checks=board["gates"][-1]["checks"], models={"claude": "opus"}))
        self.assertEqual(board["frames"]["key_poses"]["cards"], [])
        note = self.frame()["cards"][-1]
        self.assertEqual((note["id"], note["pin"]), (saved["results"][1]["card"], dict(cardId="knight", revisionId="r1")))
        with self.assertRaisesRegex(ValueError, "new command ID"):
            self.codex.call("edit_board", dict(ask, changes=ask["changes"][:1]))
        self.refuse("Board changed", dict(op="edit_details", title="Late"), revision=before)

    def test_the_tool_offers_every_op_and_field(self):
        change = PAIRED_TOOLS["edit_board"][2]["changes"]["items"]["properties"]
        self.assertEqual(change["op"]["enum"], [*FIELDS, RERUN])
        self.assertEqual(change.keys() - {"op"}, {key for fields in FIELDS.values() for part in fields for key in part})

    def test_one_invalid_change_rolls_back_the_batch(self):
        self.state.jobs.connections.cfg.base.joinpath("sword.glb").write_bytes(boxes(Sword=(1, 1, 1)))
        good = [dict(op="edit_details", title="Half done"), dict(op="add_card", gate="geometry", path="sword.glb")]
        files = lambda: sorted(p.name for p in self.ws.blobs.iterdir())
        before = files()
        for bad, reason in ((dict(op="rename_card", gate="geometry", card="gone", name="X"), "Change 3: This card is unavailable"),
                            (dict(op="delete_board"), "Choose an op"), ("text", "Choose an op"),
                            (dict(op="rename_card", gate="geometry", card="knight"), "takes gate, card, name"),
                            (dict(op="edit_gate", gate="geometry", locked=True), "takes gate"),
                            (dict(op="move_gate", gate="geometry", position=9), "one-based"),
                            (dict(op="add_card", gate="geometry", path="../secret.png"), "inside this project"),
                            (dict(op="rerun_script", gate="geometry", card="knight", revision_id="r1"), "on its own")):
            self.refuse(reason, *good, bad)
        self.assertEqual(files(), before, "a refused batch copies no file")
        for changes in ([], [good[0]] * 51):
            self.refuse("1 to 50 changes", *changes)
        added = self.call(*good)["results"][1]
        card = self.frame()["cards"][-1]
        self.assertEqual((card["id"], card["caption"], card["revisions"][0]["agent"]), (added["card"], "sword", "Codex"))
        self.assertTrue(self.ws.draft(card["revisions"][0]["url"].removeprefix("/drafts/")).is_file())
        self.assertIsNone(self.frame().get("pick"))
        asset = self.state.registry.placement("test", "geometry", card["id"])
        self.assertEqual(asset["revisionHistory"][0]["author"], "agent")

    def test_gates_move_leave_and_come_back_with_their_work(self):
        self.edit(lambda b: b.update(links=[{"id": "l", "from": dict(stage="whitebox", cardId="w"), "to": dict(stage="geometry", cardId="knight")}]))
        frame = self.frame()
        self.call(dict(op="move_gate", gate="geometry", position=2), dict(op="remove_gate", gate="geometry"))
        board = self.board_now()
        self.assertEqual([g["id"] for g in board["gates"]], ["whitebox", "gameplay", "g_copy"])
        self.assertEqual((board["links"], "geometry" in board["frames"]), ([], False))
        self.assertEqual(self.codex.call("gates", {})["boards"][0]["removed"], [dict(id="geometry", name="geometry")])
        self.call(dict(op="add_gate", tool="geometry"), dict(op="restore_gate", gate="geometry"))
        board = self.board_now()
        self.assertEqual(board["gates"][1]["id"], "geometry")
        self.assertRegex(board["gates"][-1]["id"], "^g_")
        self.assertEqual((board["frames"]["geometry"], board["links"][0]["id"]), (frame, "l"))
        self.call(dict(op="suggest_gate", gate="geometry", name="Pose", reason="Shows more.", instructions="Pose it.", tool="key_poses"))
        self.assertEqual(self.board_now()["suggestedGates"][0]["kind"], "key_poses")
        self.refuse("Unknown tool", dict(op="add_gate", tool="dance"))
        self.refuse("model identifier", dict(op="edit_gate", gate="geometry", models={"claude": "--flag"}))
        self.edit(lambda b: b["gates"][1].update(locked=True))
        for change in (dict(op="remove_gate", gate="geometry"), dict(op="edit_gate", gate="geometry", review=False),
                       dict(op="move_gate", gate="whitebox", position=3)):
            self.refuse("Only the designer", change)
        self.codex.call("gate_command", dict(board="test", revision=self.ws.load("boards")["revision"], request_id="job",
                                             action="run", gate="whitebox", note="Start"))
        self.refuse("running", dict(op="remove_gate", gate="gameplay"))
        self.call(dict(op="rename_card", gate="geometry", card="knight", name="Sir"))  # cards can change meanwhile

    def test_versions_and_measurements_never_touch_a_pick(self):
        self.edit(lambda b: b["gates"][3].update(kind="optimization"))
        self.picked("person")
        pin = dict(gate="geometry", card="knight", revision_id="r1")
        triangles = self.frame()["cards"][0]["revisions"][0]["modelStats"]["triangles"]
        self.refuse("Leave out value", dict(op="measure", **pin, target=9, value=triangles - 1, source="A guess"))
        self.refuse("positive target", dict(op="measure", **pin, target=0, source="File"))
        done = self.call(dict(op="measure", **pin, target=triangles - 1, source="Counted in the file"))["results"][0]
        self.assertFalse(done["passed"])
        self.refuse("Only the designer can measure", dict(op="measure", **pin, target=triangles, source="Higher budget"))
        restored = self.call(dict(op="restore_version", **pin))["results"][0]
        shown = self.call(dict(op="show_version", **pin), dict(op="inspect_versions", gate="geometry", card="knight"))["results"][1]
        self.assertEqual([(v["revision_id"], v["shown"], v["picked"], v["eligible"]) for v in shown["versions"]],
                         [("r1", True, True, True), (done["revision_id"], False, False, False), (restored["revision_id"], False, False, True)])
        self.assertEqual((shown["versions"][2]["notes"], shown["versions"][2]["agent"]), ("Restored from v1", "Codex"))
        self.assertEqual(self.frame()["pickInfo"], dict(by="person", revisionId="r1"))
        # A pick from before versions were recorded stays on the version it had.
        self.edit(lambda b: b["frames"]["geometry"].pop("pickInfo"))
        self.call(dict(op="show_version", gate="geometry", card="knight", revision_id=done["revision_id"]))
        self.assertEqual(self.frame()["pickInfo"], dict(by="legacy", revisionId="r1"))

    def test_removing_a_card_respects_picks_and_other_work(self):
        remove = dict(op="remove_card", gate="geometry", card="knight")
        for by in ("person", "legacy"):
            self.picked(by)
            self.refuse("designer picked", dict(remove, confirmed=True))
        self.picked("agent")
        self.edit(lambda b: (
            b["frames"]["geometry"].update(links=[{"id": "a", "from": "knight", "to": "walk"}], groups=[dict(id="g", cardIds=["knight"])]),
            b["frames"]["geometry"]["cards"][1].update(alternativeOf="knight")))
        self.refuse("alternative walk. Ask the user", remove)
        self.call(dict(remove, confirmed=True))
        frame = self.frame()
        self.assertEqual([c["id"] for c in frame["cards"]], ["walk"])
        self.assertEqual((frame["pick"], frame.get("pickInfo"), frame["links"], frame["groups"]), (None, None, [], []))

    def test_reading_saves_nothing_and_hides_private_notes(self):
        self.picked("person")
        self.edit(lambda b: b["frames"]["geometry"]["cards"].extend([
            dict(id="mine", kind="note", text="secret plan", private=True), dict(id="ours", kind="note", text="shared", private=False)]))
        revision = self.ws.load("boards")["revision"]
        reply = self.call(dict(op="handoff"))
        self.assertEqual((reply["status"], self.ws.load("boards")["revision"]), ("read", revision))
        decision, = reply["results"][0]["handoff"]["decisions"]
        self.assertEqual((decision["stage"], decision["revisionId"], decision["status"]), ("geometry", "r1", "Picked by you"))
        self.assertEqual([n["text"] for n in decision["snapshot"]["notes"]], ["shared"])
        self.assertNotIn("secret plan", json.dumps(reply))
        self.refuse("note is unavailable", dict(op="edit_note", gate="geometry", card="mine", text="x"))
        self.call(dict(op="edit_note", gate="geometry", card="ours", text="changed"))
        self.edit(lambda b: b.update(control=""))
        self.refuse("private", dict(op="edit_details", title="Mine"))

    def test_the_page_learns_which_saves_were_not_another_tab(self):
        url = f"http://127.0.0.1:{self.codex.read_config()[2]}/api/workspace/boards"
        def page(body=None):
            data = json.dumps(body).encode() if body else None
            with urlopen(Request(url, data=data, headers={"Content-Type": "application/json"})) as response:
                return json.load(response)
        opened = page()
        saved = page(dict(revision=opened["revision"], data=opened["data"]))["revision"]
        self.assertEqual(page()["serverSince"], saved)
        for title in ("One", "Two"):
            self.call(dict(op="edit_details", title=title))
        self.assertEqual((page()["revision"], page()["serverSince"]), (saved + 2, saved))

    def test_a_materials_script_runs_again_on_the_picked_model_once(self):
        def mesh(size):
            return boxes(Blade=(size, 1, 1))
        def model(b, key, size):
            revision = dict(self.ws.upload(key + ".glb", mesh(size)), id=key + "-1", title=key)
            b["frames"]["geometry"]["cards"].append(dict(id=key, caption=key, revisionId=key + "-1", revisions=[revision]))
            b["frames"]["geometry"].update(pick=key, pickInfo=dict(by="person", revisionId=key + "-1"))
        self.edit(lambda b: (b["gates"].append(dict(id="materials", kind="materials", label="Materials", agentReview={"models": {}})),
                             b["frames"].update(materials=dict(cards=[])), model(b, "one", 1)))
        script = b"import shutil\nshutil.copy('inputs/input-1.glb', 'output/sword.glb')\n"
        def finished(job):
            for _ in range(400):
                state = self.claude.call("get_run", dict(job_id=job))
                if state["status"] in ("ready", "failed"):
                    return state
                time.sleep(.025)
        with patch("connections.executable", return_value="/fake/client"), patch("jobs.executable", return_value="/fake/client"), \
                patch("cli_runner.review_client", return_value=dict(passed=True, findings=[])) as review, \
                patch("cli_runner.run_client", return_value=([("sword.glb", mesh(1))], [("build.py", script)])) as run:
            job = self.claude.call("gate_command", dict(board="test", revision=self.ws.load("boards")["revision"], request_id="made",
                                                        action="run", gate="materials", launch=True, agent="claude", build_with="python"))
            self.assertEqual(finished(job["job_id"])["status"], "ready")
            made = self.frame("materials")["cards"][0]
            again = dict(op="rerun_script", gate="materials", card=made["id"], revision_id=made["revisionId"])
            self.refuse("already made from that model", again, agent=self.claude)
            self.edit(lambda b: model(b, "two", 2))
            ask = dict(board="test", revision=self.ws.load("boards")["revision"], request_id="again", changes=[again])
            started = self.claude.call("edit_board", ask)
            self.assertEqual(self.claude.call("edit_board", ask), started)
            state = finished(started["job_id"])
            self.assertEqual(state["status"], "ready", state)
            self.assertEqual((run.call_count, review.call_count), (1, 1), "a rerun has no agent")
            self.assertEqual(self.claude.call("edit_board", ask), started)
        cards = self.frame("materials")["cards"]
        self.assertEqual((len(cards), state["card"]), (2, cards[1]["id"]))
        self.assertEqual([p["revisionId"] for p in cards[1]["revisions"][0]["dependencies"]], ["two-1"])


if __name__ == "__main__":
    unittest.main()
