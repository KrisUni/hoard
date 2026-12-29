"""Review decisions, concurrent posting and restore requests in private workspaces."""
from pathlib import Path
import tempfile
import unittest
from uuid import uuid4

import proposal_canvas as pc
from proposals import wait_for_feedback
from workspace import Workspace, Conflict
from workspace_backup import export_workspace, restore_workspace


class CanvasTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.ws = Workspace(self.root / "ws")

    def change(self, action, actor="player", **params):
        body = dict(action=action, request_id=uuid4().hex, name="pierce",
                    revision=pc.inspect(self.ws)["revision"])
        return pc.change(self.ws, {**body, **params}, actor)

    def group(self):
        return pc.inspect(self.ws, "pierce")["groups"][0]

    def test_followup(self):
        clip = self.ws.upload("play.webp", b"first")["url"]
        new = self.ws.upload("play.webp", b"second")["url"]
        self.assertNotEqual(clip, new)
        post = dict(action="post", name="pierce", title="Recoil", id="a", request_id="first", images=[clip])
        result = pc.change(self.ws, post, "codex")
        self.assertEqual(pc.change(self.ws, post, "codex"), result)
        with self.assertRaises(ValueError):
            pc.change(self.ws, dict(post, title="Changed"), "codex")
        self.change("comment", card="a", note="Keep the spin", pin=[.2,.7], view=0)
        self.change("again", parents=["a"], note="Try front hits")
        self.change("post", "codex", append=True, id="b", parents=["a"], images=[new])
        with self.assertRaises(Conflict):
            self.change("accept", card="a", revision=result["revision"])
        with self.assertRaises(ValueError):
            self.change("accept", "codex", card="b")
        with self.assertRaises(ValueError):
            self.change("applied", "codex", card="b", note="no")
        self.change("accept", card="b")
        self.change("applied", "codex", card="b", note="Verified in play")
        g = self.group()
        self.assertEqual((g["status"], g["decision"]["option"]), ("applied", "b"))
        self.assertEqual(g["options"][0]["comments"][0]["pin"], [.2, .7])
        self.assertEqual(pc.inspect(self.ws, since=g["revision"])["groups"], [])
        self.change("reopen", card="b")
        self.assertEqual(self.group()["options"][1]["report"]["note"], "Verified in play")
        archive = self.root / "backup.zip"
        export_workspace(self.ws.root, archive)
        restore_workspace(self.root / "restore", archive)
        self.ws = Workspace(self.root / "restore")
        self.assertEqual(self.group()["options"][1]["parents"], ["a"])
        self.assertEqual(self.ws.draft(new[8:]).read_bytes(), b"second")

    def test_combination(self):
        self.change("post", title="Choir", options=[dict(id=k,title=k) for k in "abcd"])
        self.change("combine", parents=["b","d"], note="Blend these")
        self.assertIsNone(self.group()["decision"])
        with self.assertRaises(ValueError):
            pc.legacy_decide(self.ws, "pierce", {"option":"d"})
        self.change("post", "cli", append=True, id="e", parents=["b","d"], note="Both")
        self.assertNotIn("request", self.group())
        self.change("accept", card="e")
        self.assertEqual(self.group()["decision"]["option"], "e")
        with self.assertRaises(ValueError):
            self.change("accept", card="a")
        self.change("reopen", card="a")
        self.change("accept", card="a", switch=True)
        self.assertEqual(self.group()["decision"]["option"], "a")

    def test_test_and_restore(self):
        self.change("post", note="Timing", id="a")
        self.change("test", card="a")
        self.change("ready", "cli", card="a", note="Start in arena")
        self.change("reject", card="a")
        self.assertEqual(self.group()["options"][0]["test"]["state"],"restore")
        self.change("restored", "cli", card="a", note="Back to original")
        self.assertNotIn("test", self.group()["options"][0])

    def test_accept_keeps_test_and_agent_sees_feedback(self):
        first = self.change("post", "cli", note="Room", id="a")["revision"]
        self.change("layout", card="a", x=1, y=2, w=480)
        self.change("comment", "cli", card="a", note="Watch the doorway")
        self.assertEqual(wait_for_feedback(self.ws, "pierce", first, 0)["events"], [])
        self.change("comment", card="a", note="Give them space")
        self.change("test", card="a")
        self.change("accept", card="a")
        reply = wait_for_feedback(self.ws, "pierce", first, 0)
        self.assertEqual([e["action"] for e in reply["events"]], ["comment","test","accept"])
        self.assertEqual(reply["cards"][0]["test"]["state"], "requested")
        self.assertEqual(reply["cards"][0]["state"], "accepted")
        with self.assertRaises(ValueError):
            self.change("applied", "cli", card="a", note="Verified")
        self.change("cancel", card="a")
        self.change("test", card="a")
        self.change("ready", "cli", card="a", note="Try the corridor")
        self.assertEqual(self.group()["options"][0]["test"]["state"], "ready")

    def test_result_views_keep_original_pin_indices(self):
        before, after = [self.ws.upload("play.webp", data)["url"] for data in (b"old", b"new")]
        self.change("post", "cli", id="a", images=[before])
        self.change("comment", card="a", view=0, pin=[.2,.3], note="Original")
        self.change("accept", card="a")
        self.change("applied", "cli", card="a", images=[after], note="Checked in play")
        self.assertEqual(self.group()["options"][0]["images"], [before, after])
        self.change("comment", card="a", view=1, pin=[.5,.4], note="Result")
        self.change("reopen", card="a")
        card = self.group()["options"][0]
        self.assertEqual([card["images"][m["view"]] for m in card["comments"]], [before, after])

    def test_prop_trial(self):
        plan = dict(project="Demo", level="/Game/Room", path="actor", label="Chair", actorId="a"*32+":"+"b"*32,
                    instructions="Check path", location=[0,0,0], rotation=[0,0,0], scale=[1,1,1], offset=[1,0,0])
        self.change("post", title="Chair", id="a", move=plan)
        self.change("test", card="a")
        self.assertEqual(pc.trials(self.ws)[0]["move"], plan)
        with self.assertRaises(ValueError):
            self.change("ready","cli", card="a",note="ready")
        self.change("stage", "unreal", card="a")
        self.change("cancel", card="a")
        self.assertEqual(pc.trials(self.ws)[0]["state"],"restore")
        self.change("restored", "unreal", card="a", note="Verified")
        self.assertFalse(pc.trials(self.ws))

    def test_legacy_and_layout(self):
        old = [dict(name="pierce", title="Recoil", options=[dict(id="a",title="Hit",images=["test.webp"])],
                    status="open",decision=None)]
        pc.migrate(self.ws,old)
        self.change("layout", card="a", x=-52, y=92, w=480)
        pc.migrate(self.ws,old)
        g = pc.legacy_decide(self.ws,"pierce",dict(option="a",note="Yes"))
        self.assertEqual(g["decision"]["note"],"Yes")
        self.assertEqual(g["options"][0]["x"],-52)
        self.assertEqual(len(g["options"]),1)

    def test_independent_and_failed_upload(self):
        self.change("post", title="Room", exclusive=False, options=[dict(id=k,title=k) for k in "ab"])
        self.change("accept",card="a")
        self.change("accept",card="b")
        self.assertIsNone(self.group()["decision"])
        self.assertEqual([c["state"] for c in self.group()["options"]],["accepted","accepted"])
        with self.assertRaises(FileNotFoundError):
            self.change("post",append=True,images=["/drafts/"+"a"*64+".png"])
        self.assertEqual(len(self.group()["options"]),2)
