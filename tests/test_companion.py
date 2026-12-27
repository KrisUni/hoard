"""Browser review and paired bridge use the same local server and saved workspace."""
import base64
import json
import unittest
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

import test_gate_control as gates
from agent_bridge import PairedBridge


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

    def browser(self, after=0, viewing=None, used=0):
        """One poll of the open page."""
        data = json.dumps({"after": after, "viewing": viewing, "used": used}).encode()
        url = self.state.connections.endpoint + "/api/companion"
        with urlopen(Request(url, data, {"Content-Type": "application/json"}), timeout=5) as response:
            return json.load(response)

    def job(self):
        body = dict(requestId="1" * 32, board="test", stage="whitebox", agent="codex", request="Build a tower")
        job = self.state.jobs.handle("POST", "/api/jobs", body)
        return dict(job_id=job["id"])

    def test_exact_link_and_visibility(self):
        before = self.state.workspace.load("boards")
        for client, target in [(self.claude, dict(self.target, card="private")), (self.codex, dict(self.target, card="private")),
                               (self.codex, dict(self.target, revision="unknown"))]:
            with self.assertRaises(ValueError):
                client.call("show_in_hoard", target)
        shown = self.codex.call("show_in_hoard", self.target)
        params = parse_qs(urlsplit(shown["url"]).query)
        self.assertEqual(params, {k: [v] for k, v in dict(self.target, tab="board").items()})
        self.assertEqual(self.browser()["target"], self.target)
        self.assertEqual(self.browser(shown["seq"]), {"seq": shown["seq"]})
        self.assertEqual(self.state.workspace.load("boards"), before)
        self.state.connections.handle("codex", "disconnect", {})
        self.assertIsNone(self.browser()["target"])

    def test_the_page_learns_which_gate_a_chat_works_on(self):
        revision = self.state.workspace.load("boards")["revision"]
        job = self.codex.call("gate_command", dict(board="test", revision=revision, request_id="run", action="run",
                                                   gate="whitebox"))["job_id"]
        with urlopen(self.state.connections.endpoint + "/api/board-events", timeout=5) as response:
            run, = json.load(response)["runs"]
        self.assertTrue(run.pop("started"))
        self.assertEqual(run, dict(job=job, board="test", agent="codex", status="queued", stage="whitebox",
                                   card=None, launch=False))

    def test_agents_learn_which_card_is_open(self):
        self.assertIsNone(self.codex.call("gates", {})["viewing"])
        self.browser(viewing=self.target)
        for client in (self.codex, self.claude):
            self.assertEqual(client.call("gates", {})["viewing"], self.target)
        self.board["control"] = ""
        self.save()
        self.assertIsNone(self.codex.call("gates", {})["viewing"])
        self.board["control"] = "all"
        self.save()
        self.browser()  # back on the map
        self.assertIsNone(self.codex.call("gates", {})["viewing"])

    def test_the_page_used_last_says_what_is_open(self):
        self.browser(viewing=self.target, used=2)
        self.browser(used=1)  # another page, still on the map
        self.assertEqual(self.codex.call("gates", {})["viewing"], self.target)
        self.browser(used=3)
        self.assertIsNone(self.codex.call("gates", {})["viewing"])

    def test_every_finished_draft_reaches_a_page_that_was_hidden(self):
        before = self.browser()["seq"]
        jobs = [self.finish(name) for name in ("first", "second")]
        shown = self.codex.call("show_in_hoard", self.target)["seq"]
        news = self.browser(before)
        self.assertEqual([draft["job"] for draft in news["drafts"]], jobs)
        self.assertEqual(news["target"], self.target)
        # A later draft does not open the shown card again.
        jobs = [self.finish("third")]
        news = self.browser(shown)
        self.assertEqual([draft["job"] for draft in news["drafts"]], jobs)
        self.assertIsNone(news["target"])

    def finish(self, name):
        started = self.codex.call("gate_command", dict(
            board="test", gate="whitebox", revision=self.codex.call("gates", {})["revision"],
            request_id=name, action="run", note="Taller"))
        job = dict(job_id=started["job_id"])
        self.codex.call("claim", job)
        self.codex.call("submit", dict(job, name="tower.png", data=base64.b64encode(b"draft").decode()))
        self.codex.call("finish", job)
        return job["job_id"]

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
        # Watch lists every preview of the job, also after the chat shows a card.
        self.codex.call("show_in_hoard", self.target)
        with urlopen(self.state.connections.endpoint + "/api/jobs/" + job["job_id"] + "/log", timeout=5) as response:
            lines = json.load(response)["lines"]
        self.assertEqual([(line["text"], line["url"]) for line in lines], [(progress["text"], None), ("", url)])
        with urlopen(self.state.connections.endpoint + url, timeout=5) as response:
            self.assertEqual(response.headers["Content-Type"], "image/png")
            self.assertEqual(response.read(), picture)
        path = "/api/jobs/" + job["job_id"]
        self.assertEqual(self.state.jobs.handle("GET", path)["status"], "working")
        self.state.jobs.handle("POST", path + "/cancel", {})
        with self.assertRaisesRegex(ValueError, "expired"):
            self.state.connections.companion.preview(url)
        self.assertIsNone(self.browser()["preview"])
