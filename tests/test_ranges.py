import unittest
from pathlib import Path
from uuid import uuid4

import test_server_runs
import ranges


class RangeTests(unittest.TestCase):
    def setUp(self):
        test_server_runs.BrowserFreeTests.setUp(self)
        self.edit = lambda change: test_server_runs.BrowserFreeTests.edit(self,change)
        def setup(b):
            b["gates"] = [dict(id=k,kind=k,label=k,review=k=="geometry") for k in ("geometry","materials","texturing")]
            b["frames"] = {k:b["frames"].get(k,dict(cards=[])) for k in ("geometry","materials","texturing")}
            b["frames"]["geometry"]["cards"].pop()
        self.edit(setup)

    def call(self,action="continue",**kwargs):
        ask = dict(board="test",revision=self.ws.load("boards")["revision"],request_id=uuid4().hex,action=action)
        if action=="run":
            ask.update(gate="geometry",through="texturing",request_id="range",budget=1)
        else:
            ask.update(range_id="range")
        return self.codex.call("gate_command",{**ask,**kwargs})

    def test_scoped_delegate_finish_retry_and_limit(self):
        with self.assertRaisesRegex(ValueError,"user_request"):
            self.call("run",choose=True)
        reply = self.call("run",choose=True,user_request="Pick the best looking mesh")
        self.assertTrue(reply["choose"])
        select = dict(gate="geometry",card="knight",revision_id="r1",reason="Silhouette")
        for change in (dict(gate="materials"),dict(revision_id="bad"),dict(reason=""),dict(budget=2)):
            with self.assertRaises(ValueError):
                self.call(**{**select,**change})
        started = self.call(**select,request_id="decision")
        self.assertEqual(self.call(**select,request_id="decision"),started)
        self.assertEqual(started["gate"],"materials")
        self.assertEqual(self.call()["status"],"paused")
        job = dict(job_id=started["job_id"])
        path = Path(self.codex.call("claim",job)["outputDirectory"])/"knight.glb"
        path.write_bytes(self.model)
        self.codex.call("file",dict(job,path=str(path)))
        self.assertEqual(self.call()["status"],"paused")
        done = self.codex.call("finish",job)
        self.assertEqual(done["next_gate"],"texturing")
        self.assertEqual(done["revision_id"],done["presentation"]["revision"])
        self.assertEqual(done["board_revision"],self.ws.load("boards")["revision"])
        self.assertIn("limit",self.call()["reason"])
        frames = self.ws.load("boards")["data"]["boards"][0]["frames"]
        self.assertEqual(frames["materials"]["pick"],done["card"])
        self.assertEqual(frames["materials"]["pickInfo"]["by"],"range")
        self.assertEqual(frames["geometry"]["pickInfo"]["user_request"],"Pick the best looking mesh")
        self.assertEqual(frames["geometry"]["pickInfo"]["reason"],"Silhouette")

    def test_without_delegation_wait_for_explicit_pick(self):
        result = self.call("run")
        self.assertFalse(result["choose"])
        with self.assertRaisesRegex(ValueError,"no permission"):
            self.call(gate="geometry",card="knight",revision_id="r1",reason="Good")
        self.call("pick",gate="geometry",card="knight",revision_id="r1",user_request="Use the knight")
        self.assertEqual(self.call()["gate"],"materials")

    def test_designer_pick_continues_after_cancelled_job(self):
        self.call("run")
        self.call("pick",gate="geometry",card="knight",revision_id="r1",user_request="Use the knight")
        started = self.call()
        self.state.jobs.handle("POST",f"/api/jobs/{started['job_id']}/cancel",{})
        self.assertIn("failed",self.call()["reason"])
        def mine(b):
            card = dict(b["frames"]["geometry"]["cards"][0],id="mine")
            b["frames"]["materials"].update(cards=[card],pick="mine",pickInfo=dict(by="person",revisionId="r1"))
        self.edit(mine)
        self.assertEqual(self.call()["gate"],"texturing")

    def test_review_gate_opens_without_jobs_left(self):
        def setup(b):
            b["gates"].append(dict(id="optimization",kind="optimization",label="Optimization"))
            b["frames"]["optimization"] = dict(cards=[])
            b["flow"] = dict(id="page",path=["optimization"],budget=0)
        self.edit(setup)
        reply = ranges.page_step(None,self.ws.load("boards"),dict(board="test",flow="page",gate="optimization"))
        self.assertEqual(reply["action"],"start")

    def test_eligibility_shared_with_editor(self):
        self.call("run",choose=True,user_request="Choose")
        for reason in ("failed","outdated","unfinished","locked"):
            def change(b):
                b["gates"][0]["locked"] = reason=="locked"
                card=b["frames"]["geometry"]["cards"][0]
                rev=card["revisions"][0]
                rev.update(assessment=dict(passed=reason!="failed"),unfinished=reason=="unfinished")
                card["revisions"]=[rev]+([dict(rev,id="r2")] if reason=="outdated" else [])
            self.edit(change)
            paused=self.call()
            self.assertFalse(paused["choose"])
            doc=self.ws.load("boards")
            board=doc["data"]["boards"][0]
            board.update(flow=dict(id="page",path=["geometry"],budget=1))
            self.assertEqual(ranges.page_step(None,doc,dict(board="test",flow="page",gate="geometry"))["reason"],paused["reason"])
            with self.assertRaisesRegex(ValueError,"eligible"):
                self.call(gate="geometry",card="knight",revision_id="r1",reason="Looks good")
