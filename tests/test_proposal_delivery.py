"""Private proposal routing, outbox restart, concurrent clients and provider boundaries."""
from pathlib import Path
import json
import os
import sqlite3
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from uuid import uuid4

import proposal_canvas as pc
import proposal_delivery as delivery
from workspace import Workspace
from workspace_backup import export_workspace, restore_workspace


class DeliveryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.ws = Workspace(self.root/"private")
        self.state = SimpleNamespace(workspace=self.ws, cfg=SimpleNamespace(path=self.root/"project.toml"),
                                     connections=SimpleNamespace(route=lambda provider,launch: "pairing"))
        self.sender = delivery.Delivery(self.state)
        self.sid = str(uuid4())
        self.route = delivery.owner("codex",self.sid,self.root)
        self.change("post", actor="cli", route=self.route, title="Cry", options=[dict(id=k,title=k) for k in "ab"])

    def change(self, action, actor="player", route=None, **kw):
        args = dict(name="cry", request_id=uuid4().hex, action=action, revision=self.ws.load("proposals")["revision"])
        return pc.change(self.ws, {**args,**kw}, actor, route=route)

    def send(self):
        with patch("proposal_delivery.time.time",return_value=10**11):
            self.sender.tick(synchronous=True)

    def cards(self, ws=None):
        ws = ws or self.ws
        return delivery.decorate(ws,pc.inspect(ws)["groups"])[0]["options"]

    @patch("proposal_delivery.resume",return_value="sent")
    def test_exact_session_retry_and_batch(self, resume):
        request = dict(card="b",note="Space them out",request_id="note",revision=1)
        self.change("comment",**request)
        self.change("comment",**request)
        self.change("test",card="a")
        self.change("comment",actor="cli",card="b",note="Agent reply")
        self.sender = delivery.Delivery(self.state)
        self.send()
        self.send()
        resume.assert_called_once()
        provider,sid,cwd,prompt = resume.call_args.args
        self.assertEqual((provider,sid,cwd),self.route[:3])
        self.assertEqual(prompt.count("Space them out"),1)
        self.assertNotIn("Agent reply",prompt)
        self.assertEqual([c["delivery"]["state"] for c in self.cards()],["sent","sent"])
        self.assertNotIn(sid,json.dumps(self.cards()))
        self.assertNotIn(sid,json.dumps(self.ws.load("proposals")))
        export_workspace(self.ws.root,self.root/"backup.zip")
        restore_workspace(self.root/"copy",self.root/"backup.zip")
        self.assertNotIn("recipient",self.cards(Workspace(self.root/"copy"))[0])

    @patch("proposal_delivery.resume",return_value="failed")
    def test_no_loop_no_fallback(self, resume):
        other = delivery.owner("claude",str(uuid4()),self.root,"pairing")
        self.change("post",actor="claude",append=True,id="c",title="third",route=other)
        self.change("comment",card="c",note="More green")
        self.change("test",card="a")
        self.change("cancel",card="a")
        self.change("post",append=True,id="d",title="from player",_posting_session=self.sid)
        self.change("comment",card="d",note="unlinked")
        self.send()
        self.send()
        resume.assert_called_once()
        self.assertEqual(resume.call_args.args[:3],other[:3])
        a,b,c,d=self.cards()
        self.assertEqual(c["delivery"]["state"],"failed")
        self.assertEqual(a["delivery"]["state"],"cancelled")
        self.assertNotIn("recipient",d)
        self.assertNotIn("delivery",d)

    @patch("proposal_delivery.resume")
    def test_unpaired_and_interrupted(self,resume):
        route = delivery.owner("codex",self.sid,self.root,"revoked")
        self.change("post",actor="codex",append=True,id="c",title="third",route=route)
        self.change("comment",card="c",note="green")
        self.change("test",card="b")
        with sqlite3.connect(delivery.database(self.ws)) as db:
            db.execute("UPDATE deliveries SET state='sending' WHERE card='b'")
        self.sender=delivery.Delivery(self.state)
        self.send()
        resume.assert_not_called()
        a,b,c=self.cards()
        self.assertEqual(c["delivery"]["state"],"unavailable")
        self.assertEqual(b["delivery"]["state"],"unconfirmed")

    def test_cli_uses_thread_environment(self):
        with patch.dict(os.environ, {"CODEX_THREAD_ID":self.sid},clear=True):
            self.assertEqual(delivery.posting_session()[1],self.sid)
        with patch.dict(os.environ, {"CODEX_THREAD_ID":"--last"},clear=True):
            self.assertIsNone(delivery.posting_session())

    @patch("proposal_delivery.resume",return_value=("sent","HOARD_REPLY Use the editor menu."))
    def test_only_latest_prop_trial_wakes_and_agent_reply_does_not_loop(self,resume):
        move=dict(project="Fixture",level="/Game/Room",label="Desk",path="actor",actorId="a"*32+":"+"b"*32,
                  instructions="Try the passage",location=[0,0,0],rotation=[0,0,0],scale=[1,1,1],offset=[10,0,0])
        self.change("post",actor="cli",route=self.route,append=True,id="c",title="Desk",move=move)
        self.change("test",card="c")
        self.change("cancel",card="c")
        self.change("test",card="c")
        self.send()
        self.send()
        resume.assert_called_once()
        feedback=json.loads(resume.call_args.args[-1].splitlines()[-1])
        self.assertEqual(len(feedback),1)
        self.assertTrue(feedback[0]["editor_managed"])
        self.assertEqual(self.cards()[2]["comments"][-1]["note"],"Use the editor menu.")
