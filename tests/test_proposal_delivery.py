"""Private proposal routing, outbox restart, concurrent clients and provider boundaries."""
from contextlib import closing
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
        self.now = getattr(self, "now", 10**11) + 15
        with patch("proposal_delivery.time.time",return_value=self.now):
            self.sender.tick(synchronous=True)

    def cards(self, ws=None):
        ws = ws or self.ws
        return delivery.decorate(ws,pc.inspect(ws)["groups"])[0]["options"]

    @patch("proposal_delivery.resume",return_value="sent")
    def test_pin_set_is_one_atomic_request(self, resume):
        images=[self.ws.upload("shot.png",data)["url"] for data in (b"one",b"two")]
        self.change("post",actor="cli",route=self.route,append=True,id="room",title="Room",images=images)
        first=dict(view=0,pin=[.1,.2],note="Beam")
        for invalid in [[],[first,None],[first,dict(view=2,pin=[.3,.4])],
                        [first,dict(view=1,pin=[.2,1.1])],[first]*51]:
            with self.assertRaises(ValueError):
                self.change("comment",card="room",pins=invalid)
        self.send()
        resume.assert_not_called()
        self.assertEqual(self.cards()[-1]["comments"],[])
        pins=[first,dict(view=0,pin=[.7,.2],note=""),dict(view=1,pin=[.8,.4],note="Wall")]
        body=dict(card="room",request_id="pin-set",revision=2,pins=pins,note="Floating")
        self.assertEqual(self.change("comment",**body),self.change("comment",**body))
        self.send()
        self.send()
        resume.assert_called_once()
        feedback=json.loads(resume.call_args.args[-1].splitlines()[-1])
        self.assertEqual(len(feedback),1)
        self.assertEqual(feedback[0]["event"]["pins"],pins)
        self.assertEqual(self.cards()[-1]["comments"],[feedback[0]["event"]])
        with closing(sqlite3.connect(delivery.database(self.ws))) as db:
            self.assertEqual(db.execute("SELECT action,state FROM deliveries").fetchall(),[("comment","sent")])

    @patch("proposal_delivery.resume",return_value="sent")
    def test_exact_session_retry_and_batch(self, resume):
        request = dict(card="b",note="Space them out",request_id="note",revision=1)
        self.change("comment",**request)
        self.change("comment",**request)
        self.change("test",card="b")
        self.change("comment",actor="cli",card="b",note="Agent reply")
        self.sender = delivery.Delivery(self.state)
        self.send()
        self.send()
        resume.assert_called_once()
        provider,sid,cwd,prompt = resume.call_args.args
        self.assertEqual((provider,sid,cwd),self.route[:3])
        self.assertEqual(prompt.count("Space them out"),1)
        self.assertNotIn("Agent reply",prompt)
        self.assertNotIn("delivery", self.cards()[0])
        self.assertEqual(self.cards()[1]["delivery"]["state"],"sent")
        self.assertNotIn(sid,json.dumps(self.cards()))
        self.assertNotIn(sid,json.dumps(self.ws.load("proposals")))
        export_workspace(self.ws.root,self.root/"backup.zip")
        restore_workspace(self.root/"copy",self.root/"backup.zip")
        self.assertNotIn("recipient",self.cards(Workspace(self.root/"copy"))[0])

    def test_plain_final_answers_stay_on_their_own_card(self):
        self.change("comment",card="a",note="Pin one")
        self.change("comment",card="a",note="Pin two")
        self.change("comment",card="b",note="Different room")
        with patch("proposal_delivery.resume",side_effect=[("sent","Both thorns float."),("sent","Chat summary\n\nHOARD_REPLY Other answer.")]) as run:
            self.send()
            self.send()
        self.assertEqual(run.call_count,2)
        first = run.call_args_list[0].args[-1]
        self.assertIn("Pin two",first)
        self.assertNotIn("Different room",first)
        self.assertIn("Never apply permanent changes",first)
        self.assertEqual([c["comments"][-1]["note"] for c in self.cards()],["Both thorns float.","Other answer."])

    def test_accept_requires_verified_report_and_explicit_retry(self):
        self.change("accept",card="a")
        with self.assertRaises(ValueError):
            self.change("request_apply",card="a")
        with patch("proposal_delivery.resume",return_value=("sent","I could not edit the project.")) as run:
            self.send()
            self.send()
        run.assert_called_once()
        self.assertIn("Implement only this version",run.call_args.args[-1])
        a,b = self.cards()
        self.assertEqual(a["state"],"accepted")
        self.assertEqual(a["delivery"]["action"],"accept")
        self.assertEqual(a["comments"][-1]["note"],"I could not edit the project.")
        self.assertNotIn("delivery",b)
        with self.assertRaises(ValueError):
            self.change("request_apply",card="b")
        self.change("request_apply",card="a")
        def finish(*args,**kwargs):
            self.change("applied",actor="codex",card="a",note="Checked both views.")
            return "sent","Do not duplicate the report"
        with patch("proposal_delivery.resume",side_effect=finish) as run:
            self.send()
            self.send()
        run.assert_called_once()
        a=self.cards()[0]
        self.assertEqual(a["state"],"applied")
        self.assertEqual(len(a["comments"]),1)
        self.assertEqual(a["report"]["note"],"Checked both views.")

    @patch("proposal_delivery.resume",return_value="sent")
    def test_only_current_acceptance_can_wake(self,run):
        self.change("accept",card="a")
        self.change("reopen",card="a")
        self.change("accept",card="a")
        self.send()
        run.assert_called_once()
        self.assertEqual([r["event"]["revision"] for r in json.loads(run.call_args.args[-1].splitlines()[-1])],[4])
        self.change("reopen",card="b")
        self.change("accept",card="b",switch=True)
        self.change("reopen",card="b")
        self.send()
        run.assert_called_once()
        self.assertEqual(self.cards()[1]["delivery"]["state"],"cancelled")

    @patch("proposal_delivery.resume",return_value="sent")
    def test_accept_during_trial_requires_fresh_approval(self,run):
        self.change("test",card="a")
        self.change("accept",card="a")
        self.send()
        run.assert_called_once()
        self.assertIn("Never apply permanent changes",run.call_args.args[-1])
        self.assertEqual(self.cards()[0]["delivery"]["action"],"test")
        with self.assertRaises(ValueError):
            self.change("request_apply",card="a")
        self.change("ready",actor="cli",card="a",note="At the door")
        self.send()
        run.assert_called_once()
        self.assertTrue(self.cards()[0]["needs_approval"])
        with self.assertRaises(ValueError):
            self.change("applied",actor="cli",card="a",note="Too soon")
        self.change("request_apply",card="a")
        self.send()
        self.assertFalse(self.cards()[0]["needs_approval"])
        self.assertEqual(run.call_count,2)
        self.assertIn("Implement only this version",run.call_args.args[-1])

    @patch("proposal_delivery.resume",return_value="sent")
    def test_trial_supersedes_offline_build_even_after_cancel(self,run):
        self.change("accept",card="a")
        with closing(sqlite3.connect(delivery.database(self.ws))) as db, db:
            db.execute("UPDATE deliveries SET state='desktop_wait'")
        self.change("test",card="a")
        self.change("cancel",card="a")
        self.send()
        run.assert_not_called()
        self.assertTrue(self.cards()[0]["needs_approval"])
        self.change("request_apply",card="a")
        self.send()
        run.assert_called_once()

    @patch("proposal_delivery.resume",return_value="sent")
    def test_trial_cancels_build_during_connection(self,run):
        self.change("accept",card="a")
        update = self.sender.update
        def interleave(batch, status):
            if status=="sending":
                self.change("test",card="a")
            return update(batch,status)
        with patch.object(self.sender,"update",side_effect=interleave):
            self.send()
        run.assert_not_called()
        self.send()
        run.assert_called_once()
        self.assertIn("Never apply permanent changes",run.call_args.args[-1])

    @patch("proposal_delivery.resume",return_value="sent")
    def test_accept_after_ready_can_build(self,run):
        self.change("test",card="a")
        self.change("ready",actor="cli",card="a",note="Try the corridor")
        self.change("accept",card="a")
        self.send()
        run.assert_called_once()
        self.assertIn("Implement only this version",run.call_args.args[-1])

    def test_claude_reply_tool_does_not_duplicate_final_answer(self):
        other = delivery.owner("claude",str(uuid4()),self.root,"pairing")
        self.change("post",actor="claude",append=True,id="c",title="third",route=other)
        self.change("comment",card="c",note="Pin")
        def post(*args,**kwargs):
            self.change("comment",actor="claude",card="c",note="On the card")
            return "sent","I posted the answer"
        with patch("proposal_delivery.resume",side_effect=post):
            self.send()
        self.assertEqual([c["note"] for c in self.cards()[-1]["comments"]],["Pin","On the card"])

    @patch("proposal_delivery.claude_sessions")
    @patch("proposal_delivery.command",return_value="claude")
    @patch("proposal_delivery.subprocess.Popen")
    def test_resume_uses_claude_project_and_proposal_permissions(self,popen,command,sessions):
        sessions.return_value=[dict(sessionId=self.sid,cwd=str(self.root),status="idle")]
        proc=popen.return_value.__enter__.return_value
        proc.returncode=0
        proc.stdout=[json.dumps(dict(type="result",session_id=self.sid,result="Public answer"))]
        result=delivery.resume("claude",self.sid,self.root/"deleted-shots","prompt")
        self.assertEqual(result,("sent","Public answer"))
        self.assertEqual(popen.call_args.kwargs["cwd"],str(self.root))
        args=popen.call_args.args[0]
        self.assertEqual(args[args.index("--allowedTools")+1:],["mcp__hoard__inspect_proposals","mcp__hoard__post_proposal"])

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

    def test_activity_is_scoped_and_excludes_private_output(self):
        self.change("comment",card="a",note="Try two")
        def stream(*args,publish):
            delivery._event("codex",dict(type="item.started",item=dict(type="command_execution",command="private")),publish)
            delivery._event("codex",dict(type="item.completed",item=dict(type="agent_message",text="HOARD_PROGRESS Checking the room")),publish)
            delivery._event("claude",dict(type="assistant",message=dict(content=[
                dict(type="thinking",thinking="private"),dict(type="tool_use",name="Read",input="private"),
                dict(type="text",text="HOARD_PROGRESS Testing the lighting")])),publish)
            lines=delivery.activity(self.ws,"cry")
            self.assertEqual(lines[0]["text"],"Testing the lighting")
            self.assertTrue(all(entry["card"]=="a" for entry in lines))
            return "sent"
        with patch("proposal_delivery.resume",side_effect=stream):
            self.send()
        timeline=delivery.activity(self.ws,"cry")
        self.assertEqual(timeline[0]["text"],"Turn finished")
        self.assertIn("Checking the room",[entry["text"] for entry in timeline])
        self.assertNotIn("private",json.dumps(timeline))
        self.assertEqual(delivery.activity(self.ws,"different"),[])

    @patch("proposal_delivery.subprocess.Popen")
    def test_open_only_registered_chat(self,popen):
        with self.assertRaises(ValueError):
            delivery.open_chat(self.ws,"cry","unknown")
        popen.assert_not_called()
        with patch("proposal_delivery.os.name","posix") if os.name!="nt" else patch("proposal_delivery.os.startfile") as launch:
            delivery.open_chat(self.ws,"cry","a")
            target=launch.call_args.args[0] if os.name=="nt" else popen.call_args.args[0][-1]
            self.assertEqual(target,"codex://threads/"+self.sid)

    @patch("proposal_delivery.subprocess.Popen")
    @patch("proposal_delivery.shutil.which",side_effect=lambda name: "/bin/"+name)
    @patch("proposal_delivery.claude_sessions",return_value=[])
    def test_interactive_continuation_checks_the_accepted_card(self,sessions,which,popen):
        other = delivery.owner("claude",str(uuid4()),self.root,"pairing")
        self.change("post",actor="claude",append=True,id="c",title="third",route=other)
        self.change("accept",card="c",note="Private note")
        def launch(revision):
            delivery.open_chat(self.ws,"cry","c",continue_revision=revision,connections=self.state.connections)
        with self.assertRaises(ValueError):
            launch(3)
        with patch("proposal_delivery.resume",return_value=("sent","Needs approval.")):
            self.send()
        with self.assertRaises(ValueError):
            launch(3)
        with patch("proposal_delivery.claude_project",return_value=(self.root,True)):
            with self.assertRaises(ValueError):
                launch(4)
        popen.assert_not_called()
        launch(4)
        args=popen.call_args.args[0]
        self.assertIn(other[1],args)
        self.assertIn("group cry, card c, revision 4",str(args))
        self.assertNotIn("Private note",str(args))
        self.assertNotIn("--dangerously-skip-permissions",args)
        self.change("reopen",card="c")
        with self.assertRaises(ValueError):
            launch(5)
        popen.assert_called_once()
