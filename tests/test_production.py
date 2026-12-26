"""Offline production lifecycle and accounting."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import production
from progress import Progress


class Accounting(unittest.TestCase):
    def test_partial_cost_and_cache_reads(self):
        progress = Progress()
        progress.feed(b'{"type":"result","total_cost_usd":0.42,"usage":{"cache_read_input_tokens":9}}\n')
        job = dict(runId="one", created="2026-01-01T10:00:00+00:00", tokens=progress.tokens())
        production.finish(job, progress, "2026-01-01T10:00:09+00:00")
        stats = production.summary([job, dict(runId="one", status="failed")])
        self.assertEqual(stats["reportedUSD"], .42)
        self.assertEqual(stats["costsReported"], 1)
        self.assertEqual(stats["elapsedSeconds"], 9)
        self.assertEqual(stats["tokens"]["cacheRead"], 9)
        self.assertIsNone(production.summary([dict(runId="one")])["reportedUSD"])


import json
import os
import tempfile
import time
from unittest.mock import patch
from uuid import uuid4

import parts
import test_gate_control as gates


def model(size=1):
    return parts.build_glb({"format": parts.FORMAT, "parts": [
        dict(name="Helmet", shape="box", position=[0,0,1], size=[size,1,1]),
        dict(name="Cloak", shape="box", position=[0,1,0], size=[2,2,2])]})


class ProductionTest(unittest.TestCase):
    def setUp(self):
        gates.GateControlTest.setUp(self)
        self.jobs = self.state.jobs
        self.ws = self.state.workspace
        self.root = self.ws.root
        self.cli = self.root / "example-client"
        for name in ("jobs.executable", "connections.executable"):
            p = patch(name, return_value=str(self.cli))
            p.start()
            self.addCleanup(p.stop)

    def fake(self, code):
        self.cli.write_text(f"#!{sys.executable}\nimport sys, time, json\nfrom pathlib import Path\n" + code)
        self.cli.chmod(0o700)

    def post(self, **kw):
        request = dict(board="test", stage="whitebox", dependencies=[], gateIntent={},
                       requestId=uuid4().hex, launch=True, agent="codex", buildWith="python",
                       boardRevision=self.ws.load("boards")["revision"])
        return self.jobs.handle("POST", "/api/jobs", {**request, **kw})

    def wait(self, job, condition):
        for _ in range(160):
            current = self.jobs.handle("GET", "/api/jobs/"+job["id"])
            if condition(current):
                return current
            time.sleep(.05)
        self.fail(str(current)[:1000])

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_stop_and_cold_resume(self):
        self.fake(f"""
Path('build.py').write_text('helmet = 3')
Path('output/helmet.glb').write_bytes({model()!r})
Path('cloak.png').write_bytes(b'texture')
time.sleep(30)
""")
        j = self.post()
        check = self.wait(j, lambda x: x.get("checkpoint"))
        self.assertEqual(check["checkpoint"]["files"], 3)
        self.jobs.handle("POST", "/api/jobs/"+j["id"]+"/cancel", {})
        saved = self.wait(j, lambda x: x["status"] == "stopped")
        self.assertEqual(saved["results"], [])
        self.assertTrue(saved["checkpoint"]["draft"]["url"].endswith(".glb"))
        self.assertFalse(self.ws.load("boards")["data"]["boards"][0]["frames"]["whitebox"].get("approvalId"))
        self.fake("""
prompt = sys.stdin.read()
assert 'shorter' in prompt
files = [Path(i['file']) for i in json.loads(prompt.split('Hoard brief:\\n')[-1])['inputs']]
assert any(b'helmet = 3' in f.read_bytes() for f in files)
assert any(f.read_bytes()==b'texture' for f in files)
Path('output/final.glb').write_bytes(next(f.read_bytes() for f in files if f.read_bytes().startswith(b'glTF')))
""")
        from jobs import Jobs
        self.jobs.close()
        self.jobs = Jobs(self.root, self.ws, start_worker=False)
        self.jobs.connections = self.state.connections
        self.addCleanup(self.jobs.close)
        new = self.post(resumeFrom=j["id"], gateIntent={"note":"shorter"})
        result = self.wait(new, lambda x: x["status"] in ("failed", "ready"))
        self.assertEqual(result["status"], "ready", result.get("message"))
        self.assertEqual(result["runId"], saved["runId"])
        self.assertEqual(len(self.jobs.handle("GET", "/api/jobs/"+new["id"]+"/run")["attempts"]), 2)
