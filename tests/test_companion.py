"""Browser review and paired bridge use the same local server and saved workspace."""
import base64
from contextlib import closing
import json
import sqlite3
import unittest
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

import test_gate_control as gates
from agent_bridge import PairedBridge
from companion import Companion
from workspace_backup import _prepare_copy


class CompanionTest(unittest.TestCase):
    def setUp(self):
        gates.GateControlTest.setUp(self)
        self.other = PairedBridge(self.state.connections._path("codex"))
        self.card = dict(kind="draft", id="tower", caption="Tower", revisionId="r1",
                         revisions=[dict(id="r1", notes="Keep the arch")])
        cards = self.board["frames"]["whitebox"]["cards"]
        cards[0]["id"] = "private"
        cards.append(self.card)
        self.save()
        self.target = dict(board="test", stage="whitebox", card="tower", revision="r1")

    def save(self):
        workspace = self.state.workspace
        workspace.save("boards", workspace.load("boards")["revision"], {"boards": [self.board]}, reconcile=True)

    def browser(self, path="", body=None):
        data = json.dumps(body).encode() if body is not None else None
        url = self.state.connections.endpoint + "/api/companion" + path
        with urlopen(Request(url, data, {"Content-Type": "application/json"}), timeout=5) as response:
            return json.load(response)

    def job(self):
        body = dict(requestId="1" * 32, board="test", stage="whitebox", agent="codex", request="Build a tower")
        job = self.state.jobs.handle("POST", "/api/jobs", body)
        return dict(job_id=job["id"])

    def test_feedback_for_a_manual_card_follows_the_presenting_client(self):
        seq = self.claude.call("show_in_hoard", self.target)["seq"]
        self.browser("/feedback", dict(self.target, seq=seq, id="msg", text="Taller"))
        self.assertFalse(self.codex.call("check_feedback", {})["feedback"])
        self.assertEqual(self.claude.call("check_feedback", {})["feedback"][0]["text"], "Taller")

    def test_exact_link_and_visibility(self):
        before = self.state.workspace.load("boards")
        for client, target in [(self.claude, dict(self.target, card="private")), (self.codex, dict(self.target, card="private")),
                               (self.codex, dict(self.target, revision="unknown"))]:
            with self.assertRaises(ValueError):
                client.call("show_in_hoard", target)
        shown = self.codex.call("show_in_hoard", self.target)
        params = parse_qs(urlsplit(shown["url"]).query)
        self.assertEqual(params, {k: [v] for k, v in dict(self.target, companion="1", tab="board",
                                                         seq=str(shown["seq"])).items()})
        self.assertEqual(self.browser()["target"], self.target)
        self.assertEqual(self.browser("?after=" + str(shown["seq"])), {"seq": shown["seq"]})
        self.assertEqual(self.state.workspace.load("boards"), before)
        self.state.connections.handle("codex", "disconnect", {})
        self.assertIsNone(self.browser()["target"])

    def test_manual_card_feedback_stays_with_presenter_until_explicit_receipt(self):
        seq = self.codex.call("show_in_hoard", self.target)["seq"]
        self.other.call("show_in_hoard", self.target)
        message = dict(self.target, seq=seq, id="first", text="Widen this")
        review = self.browser("/feedback", message)
        self.assertEqual(review["history"], [{"text": "Widen this", "received": False}])
        self.assertEqual(self.browser("/feedback", message), review)
        with self.assertRaisesRegex(ValueError, "already used"):
            self.state.connections.companion.editor("feedback", dict(message, text="Different"))
        receipt = {"feedback_id": "first"}
        for client in (self.other, self.claude):
            self.assertFalse(client.call("check_feedback", {})["feedback"])
            with self.assertRaises(ValueError):
                client.call("acknowledge_feedback", receipt)
        pending = self.codex.call("check_feedback", {})
        self.assertEqual(len(pending["feedback"]), 1)
        self.assertEqual(pending["feedback"][0]["annotations"], {"notes": "Keep the arch"})
        self.assertNotIn("private note", json.dumps(pending))
        self.assertNotIn(self.codex.worker, json.dumps([pending, review, self.browser()]))
        self.assertEqual(self.codex.call("check_feedback", {}), pending)
        for _ in range(2):
            self.assertTrue(self.codex.call("acknowledge_feedback", receipt)["received"])
        self.assertFalse(self.codex.call("check_feedback", {})["feedback"])
        self.assertTrue(self.browser("/review", message)["history"][0]["received"])

    def test_finished_job_routes_child_revision_to_its_author_across_restart(self):
        job = self.job()
        self.codex.call("claim", job)
        self.codex.call("submit", dict(job, name="tower.png", data=base64.b64encode(b"draft").decode()))
        self.codex.call("finish", job)
        self.card["revisions"][0]["jobId"] = job["job_id"]
        annotations = dict(time=1.5, cues=[dict(time=1.5, label="Impact")], spatial3d={"pins": [{"x": 1}]})
        self.card["revisions"].append(dict(id="r2", parent="r1", **annotations))
        self.card["revisionId"] = "r2"
        self.save()
        self.browser("/result", dict(self.target, job=job["job_id"]))
        self.assertEqual(self.browser()["target"]["job"], job["job_id"])
        target = dict(self.target, revision="r2")
        seq = self.other.call("show_in_hoard", target)["seq"]
        self.browser("/feedback", dict(target, seq=seq, id="second", text="Follow the pin"))
        self.state.connections.companion = Companion(self.state.connections)
        self.assertFalse(self.other.call("check_feedback", {})["feedback"])
        self.assertFalse(self.codex.call("check_feedback", {"job_id": "2" * 32})["feedback"])
        message, = self.codex.call("check_feedback", job)["feedback"]
        self.assertEqual(message["revision_id"], "r2")
        self.assertEqual(message["annotations"], annotations)
        self.assertTrue(self.browser("/review", target)["history"])
        self.assertFalse(self.browser("/review", self.target)["history"])
        self.board["control"] = ""
        self.save()
        self.assertFalse(self.codex.call("check_feedback", job)["feedback"])
        with self.assertRaises(ValueError):
            self.codex.call("acknowledge_feedback", {"feedback_id": "second"})

    def test_feedback_reaches_a_new_chat_that_shows_the_card_once_its_author_is_silent(self):
        job = self.job()
        self.codex.call("claim", job)
        self.codex.call("submit", dict(job, name="tower.png", data=base64.b64encode(b"draft").decode()))
        self.codex.call("finish", job)
        self.card["revisions"][0]["jobId"] = job["job_id"]
        self.save()
        self.browser("/feedback", dict(self.target, id="stranded", text="Widen this"))
        receipt = {"feedback_id": "stranded"}
        seen = self.state.connections.seen
        seen["codex", self.codex.worker] -= 121
        # Another chat of the same client that never showed this card must not take it.
        self.assertFalse(self.other.call("check_feedback", {})["feedback"])
        with self.assertRaises(ValueError):
            self.other.call("acknowledge_feedback", receipt)
        self.other.call("show_in_hoard", self.target)
        message, = self.other.call("check_feedback", job)["feedback"]
        self.assertEqual(message["text"], "Widen this")
        # The author still comes first when it returns.
        self.assertTrue(self.codex.call("check_feedback", {})["feedback"])
        self.assertFalse(self.other.call("check_feedback", {})["feedback"])
        seen["codex", self.codex.worker] -= 121
        self.assertTrue(self.other.call("acknowledge_feedback", receipt)["received"])
        self.assertFalse(self.codex.call("check_feedback", {})["feedback"])
        self.assertTrue(self.browser("/review", self.target)["history"][0]["received"])

    def test_only_claimant_can_preview_and_media_expires_on_cancel(self):
        job = self.job()
        progress = dict(job, text="Checking the roof")
        with self.assertRaises(ValueError):
            self.codex.call("publish_preview", progress)
        self.codex.call("claim", job)
        with self.assertRaises(ValueError):
            self.other.call("publish_preview", progress)
        self.codex.call("publish_preview", progress)
        self.assertEqual(self.browser()["preview"]["text"], progress["text"])
        source = self.state.connections.cfg.base / "tower.png"
        source.write_bytes(b"bad")
        for name in ("tower.png", "../outside.png"):
            with self.assertRaises(ValueError):
                self.codex.call("publish_preview", dict(job, path=name))
        picture = b"\x89PNG\r\n\x1a\npreview"
        source.write_bytes(picture)
        self.codex.call("publish_preview", dict(job, path="tower.png"))
        url = self.browser()["preview"]["url"]
        source.unlink()
        with urlopen(self.state.connections.endpoint + url, timeout=5) as response:
            self.assertEqual(response.headers["Content-Type"], "image/png")
            self.assertEqual(response.read(), picture)
        path = "/api/jobs/" + job["job_id"]
        self.assertEqual(self.state.jobs.handle("GET", path)["status"], "working")
        self.state.jobs.handle("POST", path + "/cancel", {})
        with self.assertRaisesRegex(ValueError, "expired"):
            self.state.connections.companion.preview(url)
        self.assertIsNone(self.browser()["preview"])

    def test_portable_copy_drops_messages_without_changing_inbox(self):
        seq = self.codex.call("show_in_hoard", self.target)["seq"]
        self.browser("/feedback", dict(self.target, seq=seq, id="private", text="Local feedback"))
        path = self.state.jobs.root.parent / "portable.sqlite3"
        with self.state.jobs._connect() as db, closing(sqlite3.connect(path)) as copy:
            db.backup(copy)
        _prepare_copy(path, jobs=True)
        self.assertNotIn(b"Local feedback", path.read_bytes())
        self.assertNotIn(self.codex.worker.encode(), path.read_bytes())
        self.assertEqual(len(self.codex.call("check_feedback", {})["feedback"]), 1)
