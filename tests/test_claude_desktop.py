"""Desktop delivery must never fall back to another process, session, or project."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from uuid import uuid4

import claude_desktop as desktop
import proposal_canvas as canvas
import proposal_delivery as delivery
from workspace import Workspace


@unittest.skipIf(os.name=="nt","Unix listener")
class DesktopTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.ws=Workspace(self.root/"ws")
        self.sid=str(uuid4())
        self.sender=delivery.Delivery(SimpleNamespace(workspace=self.ws))
        self.project=self.root/"project"
        self.project.mkdir()
        desktop.install(self.project,self.ws.root)
        self.change("post",id="a",title="Example",actor="claude",route=delivery.owner("claude",self.sid,self.project))

    def change(self,action,actor="player",route=None,**kwargs):
        body=dict(name="room",action=action,request_id=uuid4().hex,revision=self.ws.load("proposals")["revision"])
        return canvas.change(self.ws,{**body,**kwargs},actor,route=route)

    def send(self):
        self.now=getattr(self,"now",10**11)+15
        with patch("proposal_delivery.time.time",return_value=self.now),patch("proposal_delivery.resume") as run:
            self.sender.tick(synchronous=True)
        run.assert_not_called()
        return delivery.decorate(self.ws,canvas.inspect(self.ws)["groups"])[0]["options"][0]

    def hook(self,sid):
        p=subprocess.Popen([sys.executable,"-I",desktop.__file__,"--workspace",str(self.ws.root)],
                    env={**os.environ,"CLAUDE_CODE_ENTRYPOINT":"claude-desktop"},
                    stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        def cleanup():
            if p.poll() is None:
                p.kill()
            p.communicate()
        self.addCleanup(cleanup)
        p.stdin.write(json.dumps(dict(session_id=sid,hook_event_name="Stop")))
        p.stdin.close()
        p.stdin=None
        path=desktop.address(self.ws.root,sid)
        for _ in range(150):
            if path.exists() or p.poll() is not None:
                break
            time.sleep(.02)
        self.assertTrue(path.exists())
        return p

    def test_exact_session_wakes_once_and_receives_public_reply(self):
        other=self.hook(str(uuid4()))
        self.change("comment",card="a",note="Private pin")
        self.change("comment",card="a",note="Another pin")
        a=self.send()
        self.assertEqual(a["recipient"],"Claude Desktop")
        self.assertEqual(a["delivery"]["state"],"desktop_wait")
        self.assertIsNone(other.poll())
        target=self.hook(self.sid)
        a=self.send()
        self.assertEqual(a["delivery"]["state"],"desktop_sent")
        out,notice=target.communicate(timeout=3)
        self.assertEqual((target.returncode,out),(2,""))
        self.assertIn('[["comment", 2], ["comment", 3]]',notice)
        self.assertNotIn("Private pin",notice)
        self.assertNotIn(self.sid,notice)
        self.assertIn("Do not apply permanent changes",notice)
        self.assertEqual(self.send()["delivery"]["state"],"desktop_sent")
        self.change("comment",actor="claude",card="a",note="A reply")
        self.assertEqual(self.send()["delivery"]["state"],"sent")
        self.assertIsNone(other.poll())

    def test_reopening_while_offline_cancels_the_acceptance(self):
        self.change("accept",card="a")
        self.assertEqual(self.send()["delivery"]["state"],"desktop_wait")
        self.change("reopen",card="a")
        self.assertEqual(self.send()["delivery"]["state"],"cancelled")
        proc=self.hook(self.sid)
        self.change("accept",card="a")
        self.assertEqual(self.send()["delivery"]["state"],"desktop_sent")
        self.assertIn("Implement only this accepted card",proc.communicate(timeout=3)[1])
        self.change("applied",actor="claude",card="a",note="Verified")
        self.assertEqual(self.send()["delivery"]["state"],"sent")

    def test_cancelling_delivered_test_does_not_wait_for_reply(self):
        self.change("test",card="a")
        proc=self.hook(self.sid)
        self.assertEqual(self.send()["delivery"]["state"],"desktop_sent")
        proc.communicate(timeout=3)
        self.change("accept",card="a")
        self.change("cancel",card="a")
        self.assertEqual(self.send()["delivery"]["state"],"cancelled")
        self.change("request_apply",card="a")
        self.assertEqual(self.send()["delivery"]["state"],"desktop_wait")

    def test_cancel_ready_trial_requests_only_restoration(self):
        self.change("accept",card="a")
        self.assertEqual(self.send()["delivery"]["state"],"desktop_wait")
        self.change("test",card="a")
        proc=self.hook(self.sid)
        self.assertEqual(self.send()["delivery"]["action"],"test")
        self.assertIn('[["test", 3]]',proc.communicate(timeout=3)[1])
        self.change("ready",actor="claude",card="a",note="At the gate")
        self.assertTrue(self.send()["needs_approval"])
        self.change("cancel",card="a")
        proc=self.hook(self.sid)
        self.assertEqual(self.send()["delivery"]["state"],"desktop_sent")
        notice=proc.communicate(timeout=3)[1]
        self.assertIn('[["cancel", 5]]',notice)
        self.assertIn("undo only this trial",notice)
        self.assertNotIn("Implement only",notice)
        self.change("restored",actor="claude",card="a",note="Original checked")
        restored=self.send()
        self.assertEqual(restored["delivery"]["state"],"sent")
        self.assertTrue(restored["needs_approval"])

    def test_install_is_local_and_idempotent(self):
        settings=self.project/".claude/settings.local.json"
        config=json.loads(settings.read_text())
        config["env"]={"EXAMPLE":"1"}
        settings.write_text(json.dumps(config))
        desktop.install(self.project,self.ws.root)
        self.assertEqual(json.loads(settings.read_text()),config)
        for event in ("SessionStart","Stop"):
            self.assertTrue(config["hooks"][event][0]["hooks"][0]["asyncRewake"])

    @unittest.skipUnless(sys.platform=="linux","Linux Desktop record layout")
    def test_existing_chat_skill_forwards_first_new_request(self):
        folder=self.root/"Claude/claude-code-sessions/account/project"
        folder.mkdir(parents=True)
        local="local_"+str(uuid4())
        (folder/(local+".json")).write_text(json.dumps(dict(sessionId=local,cliSessionId=self.sid)))
        script=Path(desktop.__file__).parent/"skills/hoard-watch/watch.py"
        with subprocess.Popen([sys.executable,"-I",script,self.sid,"--once"],cwd=self.project,
                    env={**os.environ,"XDG_CONFIG_HOME":str(self.root)},
                    stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True) as proc:
            try:
                for _ in range(150):
                    if desktop.address(self.ws.root,self.sid).exists() or proc.poll() is not None:
                        break
                    time.sleep(.02)
                self.change("test",card="a")
                self.assertEqual(self.send()["delivery"]["state"],"desktop_sent")
                out,err=proc.communicate(timeout=3)
                self.assertEqual((proc.returncode,err),(0,""))
                self.assertIn('[["test", 2]]',out)
            finally:
                if proc.poll() is None:
                    proc.kill()

    @patch("proposal_delivery.subprocess.Popen")
    def test_open_only_matching_desktop_chat(self,popen):
        folder=self.root/"store"/"account"/"project"
        folder.mkdir(parents=True)
        local="local_"+str(uuid4())
        with patch("claude_desktop.records",return_value=self.root/"store"):
            with self.assertRaises(ValueError):
                delivery.open_chat(self.ws,"room","a")
            popen.assert_not_called()
            (folder/(local+".json")).write_text(json.dumps(dict(sessionId=local,cliSessionId=self.sid)))
            delivery.open_chat(self.ws,"room","a")
        self.assertEqual(popen.call_args.args[0][-1],"claude://code/continue?session="+local)
        self.assertNotIn("--resume",popen.call_args.args[0])
