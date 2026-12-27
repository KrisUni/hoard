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

    def test_paired_checkpoint_stop_and_restore_stays_with_its_owner(self):
        from agent_bridge import PairedBridge
        other = PairedBridge(self.state.connections._path("codex"))
        command = {**self.request, "through":"whitebox", "skip":[], "budget":1}
        first = self.codex.call("gate_command", command)
        job = dict(job_id=first["job_id"])
        brief = self.codex.call("claim", job)
        path = Path(brief["outputDirectory"]) / "work.glb"
        path.write_bytes(model())
        checkpoint = self.codex.call("checkpoint", dict(job, path=str(path)))
        self.assertEqual(self.codex.call("stop_run", job)["status"], "stopped")
        self.assertEqual(self.codex.call("get_run", job)["attempts"][0]["checkpoint"], checkpoint)
        with self.assertRaises(ValueError):
            other.call("get_run", job)
        follow = dict(command, request_id="second", resume_from=first["job_id"])
        with self.assertRaises(ValueError):
            other.call("gate_command", follow)
        new = self.codex.call("gate_command", follow)
        restored = self.codex.call("claim", dict(job_id=new["job_id"]))
        self.assertEqual(restored["runId"], brief["runId"])
        self.assertTrue(restored["inputs"][-1]["checkpoint"])
        self.assertFalse(self.ws.load("boards")["data"]["boards"][0]["frames"]["whitebox"].get("approvalId"))

    def test_a_chat_corrects_its_draft_until_it_finishes_the_job(self):
        job = dict(job_id=self.codex.call("gate_command", {**self.request, "through":"whitebox", "skip":[], "budget":1})["job_id"])
        path = Path(self.codex.call("claim", job)["outputDirectory"]) / "work.glb"
        def submit(size):
            path.write_bytes(model(size))
            return self.codex.call("file", dict(job, path=str(path)))
        cards = lambda: [c for c in self.ws.load("boards")["data"]["boards"][0]["frames"]["whitebox"]["cards"] if c["kind"] == "draft"]
        first, fixed = submit(1), submit(2)
        self.assertEqual(submit(2), fixed, "sending the same file again adds nothing")
        self.assertEqual([c["revisions"][0]["sha256"] for c in cards()], [first["sha256"], fixed["sha256"]])
        self.assertEqual(cards()[1]["alternativeOf"], cards()[0]["id"])
        done = self.codex.call("finish", job)
        self.assertEqual((done["status"], done["presentation"]["card"]), ("ready", cards()[1]["id"]))
        with self.assertRaisesRegex(ValueError, "Claim the active job"):
            submit(3)
        self.assertEqual(len(cards()), 2)

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_a_chat_launches_one_explicit_run_and_follows_it(self):
        from agent_bridge import PairedBridge
        starts = self.root / "starts"
        self.fake(f"""
with open({str(starts)!r}, 'a') as log: log.write(' '.join(sys.argv[1:]) + '\\n')
sys.stdin.readline()
while not Path({str(self.root / "go")!r}).exists(): time.sleep(.02)
Path('output/model.glb').write_bytes({model()!r})
print(json.dumps(dict(type='result', result='Done', total_cost_usd=.5)), flush=True)
""")
        ask = dict(board="test", revision=self.request["revision"], request_id="paid", action="run", gate="whitebox",
                   launch=True, agent="claude", build_with="python")
        for edit in (dict(launch="yes"), dict(launch=False), dict(agent=[]), dict(agent="codex", build_with="blender"),
                     dict(build_with="hoard"), dict(action="review", review=True)):
            with self.assertRaises(ValueError):
                self.codex.call("gate_command", {**ask, **edit})
        started = self.codex.call("gate_command", ask)
        job = dict(job_id=started["job_id"])
        self.assertEqual(self.codex.call("gate_command", ask), started)  # a retry never pays twice
        # Not to be done or read by a chat, and followed only by the one that asked.
        self.assertFalse(self.codex.call("list", {})["jobs"])
        self.assertFalse(self.claude.call("list", {})["jobs"])
        for bridge, op in ((self.codex, "claim"), (self.codex, "brief"), (self.claude, "get_run"),
                           (PairedBridge(self.state.connections._path("codex")), "stop_run")):
            with self.assertRaises(ValueError):
                bridge.call(op, job)
        # One paid run at a time, on any board, also when the launched CLI itself asks.
        with self.assertRaisesRegex(ValueError, "already running a job it launched"):
            self.claude.call("gate_command", dict(ask, request_id="more", gate="geometry"))
        (self.root / "go").touch()
        self.assertEqual(self.wait(dict(id=job["job_id"]), lambda j: j["status"] not in ("queued", "working"))["status"], "ready")
        run = self.codex.call("get_run", job)
        self.assertEqual((run["startedByHoard"], run["status"], run["reportedUSD"]), (True, "ready", .5))
        self.assertEqual(len(starts.read_text().splitlines()), 1)
        self.assertIn("--model=opus", starts.read_text())
        frame = self.ws.load("boards")["data"]["boards"][0]["frames"]["whitebox"]
        self.assertEqual(sum(c["kind"] == "draft" for c in frame["cards"]), 1)
        self.assertFalse(frame.get("approvals") or frame.get("pick"))

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_a_chat_stops_and_resumes_a_launched_run(self):
        self.fake(f"Path('output/hat.glb').write_bytes({model()!r})\ntime.sleep(30)")
        ask = dict(board="test", revision=self.request["revision"], request_id="paid", action="run", gate="whitebox",
                   launch=True, agent="codex", build_with="python")
        job = dict(job_id=self.claude.call("gate_command", ask)["job_id"])
        self.wait(dict(id=job["job_id"]), lambda j: j.get("checkpoint"))
        self.claude.call("stop_run", job)
        self.wait(dict(id=job["job_id"]), lambda j: j["status"] == "stopped")
        self.assertEqual(self.claude.call("stop_run", job)["status"], "stopped")
        self.fake(f"Path('output/hat.glb').write_bytes({model(2)!r})")
        again = self.claude.call("gate_command", dict(ask, request_id="again", resume_from=job["job_id"]))
        self.assertEqual(self.wait(dict(id=again["job_id"]), lambda j: j["status"] not in ("queued", "working"))["status"], "ready")
        self.assertEqual(len(self.claude.call("get_run", dict(job_id=again["job_id"]))["attempts"]), 2)

    def test_a_queued_command_only_launches_what_it_asked_for(self):
        paired = dict(self.request, request_id="paired")
        launched = dict(self.request, request_id="launched", launch=True, agent="claude", build_with="python")
        job = dict(board="test", stage="whitebox", revision="")
        cli = dict(launch=True, agent="claude", buildWith="python")
        document = self.ws.load("boards")
        for ask, refused in ((paired, [cli, dict(agent="claude")]),
                             (launched, [dict(agent="codex"), dict(cli, agent="codex"), dict(cli, buildWith="blender")])):
            self.assertEqual(self.codex.call("gate_command", ask)["status"], "queued")
            handle = self.jobs.handle("POST", "/api/jobs/gate-command", ask)["commandHandle"]
            for other in refused:
                with self.jobs._connect(write=True) as db, self.assertRaisesRegex(ValueError, "unavailable for this job"):
                    gates.gate_control.bind_run(db, document, handle, {**job, **other}, "a" * 32)
        with self.jobs._connect(write=True) as db:
            gates.gate_control.bind_run(db, document, handle, {**job, **cli}, "a" * 32)
            with self.assertRaisesRegex(ValueError, "already has a job"):
                gates.gate_control.bind_run(db, document, handle, {**job, **cli}, "b" * 32)
            # A person's retry replaces the failed attempt and stays within the limit.
            gates.gate_control.bind_run(db, document, handle, {**job, **cli}, "b" * 32, "a" * 32)

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_a_person_can_retry_a_failed_step_of_a_launched_range(self):
        ask = dict(self.request, launch=True, agent="claude", build_with="python", budget=1)
        self.codex.call("gate_command", ask)
        handle = self.jobs.handle("POST", "/api/jobs/gate-command", ask)["commandHandle"]
        path = ["whitebox", "g_copy", "geometry"]
        flow = dict(id="range", commandHandle=handle, client="claude", path=path, plan=path, skip=["gameplay"],
                    budget=0, limit=1, continuous=True, policy="default")

        def step(**options):
            """What the page does: save the run on the gate, then start it."""
            job = uuid4().hex
            document = self.ws.load("boards")
            board = document["data"]["boards"][0]
            board["flow"] = flow
            board["frames"]["whitebox"]["run"] = dict(job=job, flowId="range")
            self.ws.save("boards", document["revision"], document["data"], reconcile=True)
            job = self.post(requestId=job, agent="claude", commandHandle=handle, **options)
            return self.wait(job, lambda j: j["status"] not in ("queued", "working"))
        self.fake("sys.exit(1)")
        failed = step()
        self.assertEqual(failed["status"], "failed")
        self.fake(f"""
sys.stdin.readline()
Path('output/model.glb').write_bytes({model()!r})
print(json.dumps(dict(type='result', result='Done')), flush=True)
""")
        with self.assertRaisesRegex(ValueError, "already has a job"):
            step()
        flow["limit"] = 2  # The page adds one job for the person's Retry.
        again = step(attemptFrom=failed["id"])
        self.assertEqual((again["status"], again["runId"]), ("ready", "range"), again.get("message"))
        self.assertEqual(self.codex.call("command_status", dict(request_id="first"))["job_id"], again["id"])

    def test_server_enforces_path_and_review_even_if_client_advances(self):
        board = self.board
        board["gates"][0]["review"] = True
        frame = board["frames"]["whitebox"]
        frame.update(pick="first", passed=dict(cardId="first", revisionId="v1", automatic=True))
        frame["cards"].append(dict(id="first", revisionId="v1", revisions=[dict(id="v1")]))
        board["flow"] = dict(id="range", path=["geometry"], plan=["whitebox","geometry"], budget=1)
        job = dict(stage="geometry", board="test", runId="range", _gateRun=True)
        doc = dict(data=dict(boards=[board]))
        with self.jobs._connect() as db:
            with self.assertRaisesRegex(ValueError, "Review whitebox"):
                production.authorize(db, job, doc)
            frame.update(approvalId="ok", approvals=[dict(id="ok", cardId="first", revisionId="v1")])
            production.authorize(db, job, doc)
            frame["cards"][-1]["revisionId"] = "v2"
            with self.assertRaisesRegex(ValueError, "source"):
                production.authorize(db, job, doc)
            with self.assertRaisesRegex(ValueError, "authorized"):
                production.authorize(db, dict(job, stage="g_copy"), doc)

    def range_step(self, agent, second=False, **options):
        request = uuid4().hex
        current = self.ws.load("boards")
        board = current["data"]["boards"][0]
        path = ["whitebox", "geometry"]
        stage = path[int(second)]
        flow = dict(id="range-"+agent, path=path[int(second):], plan=path, budget=int(not second),
                    limit=2, continuous=True, client=agent, policy="default", **options)
        board["flow"] = flow
        board["frames"][stage]["run"] = dict(job=request, flowId=flow["id"])
        deps = []
        if second:
            first = board["frames"]["whitebox"]
            first.pop("run")
            revision = dict(self.ws.upload("first.glb", model()), id="r1")
            first["cards"].append(dict(id="hat", revisionId="r1", revisions=[revision]))
            first.update(pick="hat", passed=dict(cardId="hat", revisionId="r1", automatic=True))
            deps.append(dict(boardId="test", stage="whitebox", cardId="hat", revisionId="r1", cardOnly=True))
        self.ws.save("boards", current["revision"], current["data"], reconcile=True)
        job = self.post(agent=agent, requestId=request, stage=stage, dependencies=deps)
        result = self.wait(job, lambda j: j["status"] in ("failed", "ready"))
        self.assertEqual(result["status"], "ready", result.get("message"))
        self.assertNotIn("_session", result)
        return result

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_codex_resumes_the_exact_thread_after_an_authorized_gate(self):
        session = str(uuid4())
        self.fake(f"""
text = sys.stdin.read()
assert '--ephemeral' not in sys.argv and 'workspace-write' in sys.argv
if 'geometry' in json.loads(text.split('Hoard brief:\\n')[-1])['stage']:
    assert sys.argv[-3:] == ['resume', '{session}', '-']
else:
    assert 'resume' not in sys.argv
print(json.dumps(dict(type='thread.started', thread_id='{session}')))
Path('output/model.glb').write_bytes({model()!r})
""")
        a = self.range_step("codex")
        b = self.range_step("codex", True)
        self.assertEqual(b["continuation"], "Same session")
        self.assertEqual(a["runId"], b["runId"])

    def set_gates(self, **gates):
        current = self.ws.load("boards")
        for gate in current["data"]["boards"][0]["gates"]:
            gate.update(gates.get(gate["id"], {}))
        self.ws.save("boards", current["revision"], current["data"], reconcile=True)

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_a_new_phase_of_work_starts_a_new_session(self):
        # The type of the gate decides, not its ID or name. Both gates have the same model.
        small = {"models": {"codex": "small", "claude": "other"}}
        self.set_gates(whitebox=small, geometry={**small, "kind": "texturing", "label": "My own step"})
        self.fake(f"""
sys.stdin.read()
assert 'resume' not in sys.argv and '--model=small' in sys.argv
print(json.dumps(dict(type='thread.started', thread_id='{uuid4()}')))
print(json.dumps(dict(type='item.completed', item=dict(type='agent_message', text='Keep the wide helmet.'))))
Path('output/model.glb').write_bytes({model()!r})
""")
        self.range_step("codex")
        b = self.range_step("codex", True)
        self.assertEqual((b["continuation"], b["model"]), ("New phase", "small"))
        kept = self.jobs._scripts(b["inputs"][0]["sha256"])
        self.assertEqual(kept["report"], "Keep the wide helmet.")

    def test_a_chat_hears_of_a_new_phase_and_hands_its_notes_on(self):
        def ask(gate, bridge=self.codex, **kw):
            return bridge.call("gate_command", dict(board="test", revision=self.ws.load("boards")["revision"],
                                                    request_id=uuid4().hex, action="run", gate=gate, **kw))

        def work(started, bridge=self.codex, **kw):
            job = dict(job_id=started["job_id"])
            brief = bridge.call("claim", job)
            path = Path(brief["outputDirectory"]) / "model.glb"
            path.write_bytes(model())
            bridge.call("file", dict(job, path=str(path)))
            bridge.call("finish", dict(job, **kw))
            return brief

        first = ask("whitebox")
        self.assertNotIn("next", first)  # nothing to leave behind yet
        with self.assertRaisesRegex(ValueError, "at most 4000"):
            work(first, report="x" * 4001)
        self.codex.call("finish", dict(job_id=first["job_id"], report="Keep the wide helmet."))
        card = next(c for c in self.ws.load("boards")["data"]["boards"][0]["frames"]["whitebox"]["cards"] if c["kind"] == "draft")
        source = dict(board="test", stage="whitebox", card=card["id"], revision_id=card["revisionId"])

        same = ask("geometry", references=[source])
        self.assertNotIn("next", same)  # still shape
        self.assertIn("Keep the wide helmet.", [item.get("report") for item in work(same)["inputs"]])

        new = ask("gameplay")
        self.assertEqual(new["next"], production.NEW_PHASE)
        self.assertEqual(self.codex.call("get_run", dict(job_id=new["job_id"]))["next"], production.NEW_PHASE)
        work(new)
        self.assertNotIn("next", ask("g_copy"))  # the type of the gate decides, not its ID
        self.jobs.handle("POST", "/api/jobs/" + self.codex.call("list", {})["jobs"][0]["id"] + "/cancel", {})
        self.assertNotIn("next", ask("geometry", self.claude))  # another chat has no earlier work here

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_a_chat_launch_uses_the_model_of_the_gate(self):
        self.set_gates(whitebox={"models": {"claude": "small"}}, geometry={"models": {"codex": "other"}})
        self.fake(f"Path('output/hat.glb').write_bytes({model()!r})")
        for gate, name in (("whitebox", "small"), ("geometry", "opus")):
            ask = dict(board="test", revision=self.ws.load("boards")["revision"], request_id=gate, action="run", gate=gate,
                       launch=True, agent="claude", build_with="python")
            job = self.wait(dict(id=self.claude.call("gate_command", ask)["job_id"]), lambda j: j["status"] in ("ready", "failed"))
            self.assertEqual((job["status"], job["model"]), ("ready", name), job.get("message"))

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_claude_resumes_at_same_cwd_with_clean_output(self):
        receipt = self.root / "receipt"
        self.fake(f"""
line = sys.stdin.readline()
print(line.strip(),flush=True)
proof = Path({str(receipt)!r})
assert '--no-session-persistence' not in sys.argv
if proof.exists():
    assert not list(Path('output').iterdir())
    assert proof.read_text() == str(Path.cwd()) + sys.argv[sys.argv.index('--resume')+1]
else:
    proof.write_text(str(Path.cwd()) + sys.argv[sys.argv.index('--session-id')+1])
Path('output/model.glb').write_bytes({model()!r})
print(json.dumps(dict(type='result', total_cost_usd=.12)),flush=True)
""")
        a = self.range_step("claude")
        b = self.range_step("claude", True)
        self.assertEqual(b["continuation"], "Same session")
        stats = self.jobs.handle("GET", "/api/jobs/"+b["id"]+"/run")
        self.assertEqual(stats["reportedUSD"], .24)

    def reviewed_range(self, *decisions):
        """One gate whose reviewer gives these decisions in turn. Returns the job and what each run was given."""
        log = self.root / "runs"
        self.set_gates(whitebox={"checks": ["Helmet reads first"], "models": {"claude": "small"},
                                 "agentReview": {"models": {"claude": "big"}}})
        self.fake(f"""
line = sys.stdin.readline()
print(line.strip(), flush=True)
prompt = json.loads(line)["message"]["content"][0]["text"]
guide, brief = prompt.split("Hoard brief:\\n", 1)
brief = json.loads(brief)
log = Path({str(log)!r})
runs = [json.loads(row) for row in log.read_text().splitlines()] if log.exists() else []
reviewing = "independent reviewer. Another" in guide
seen = dict(review=reviewing, args=sys.argv, brief=brief, prompt=prompt)
if reviewing:
    draft = brief["drafts"][0]
    assert Path(draft["picture"]).read_bytes().startswith(b"\\x89PNG")
    Path("output/review.json").write_text({list(decisions)!r}[sum(run["review"] for run in runs)])
else:
    size = 1 + sum(not run["review"] for run in runs)
    Path("build.py").write_text(f"size = {{size}}")
    Path("output/model.glb").write_bytes([{model(1)!r}, {model(2)!r}][size - 1])
with log.open("a") as file:
    file.write(json.dumps(seen) + "\\n")
print(json.dumps(dict(type="result", result="MAKER NOTE", total_cost_usd=.1, usage=dict(output_tokens=10))), flush=True)
""")
        job = self.range_step("claude")
        return job, [json.loads(row) for row in log.read_text().splitlines()]

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_findings_of_an_independent_review_go_back_to_the_maker_once(self):
        failed = json.dumps({"passed": False, "findings": ["The helmet is too narrow."]})
        job, runs = self.reviewed_range(failed, json.dumps({"passed": True, "findings": []}))
        make, review, correct, again = runs
        self.assertEqual([run["review"] for run in runs], [False, True, False, True])
        self.assertEqual([next(arg for arg in run["args"] if arg.startswith("--model=")) for run in runs],
                         ["--model=small", "--model=big", "--model=small", "--model=big"])
        # The reviewer starts without the maker's session, notes and scripts, and cannot run commands.
        for run in (review, again):
            self.assertIn("--no-session-persistence", run["args"])
            self.assertFalse([arg for arg in run["args"] if "allowedTools" in arg])
            self.assertNotIn("MAKER NOTE", run["prompt"])
            self.assertNotIn("scripts", run["brief"]["drafts"][0])
        self.assertEqual(review["brief"]["checks"], ["Helmet reads first"])
        self.assertEqual(review["brief"]["drafts"][0]["measured"]["names"], ["Helmet", "Cloak"])
        # The maker goes on in its own session, from its own draft.
        session = make["args"][make["args"].index("--session-id") + 1]
        self.assertEqual(correct["args"][correct["args"].index("--resume") + 1], session)
        self.assertIn("- The helmet is too narrow.", correct["brief"]["request"])
        self.assertEqual(correct["brief"]["inputs"][-1]["name"], "model.glb")
        self.assertTrue(correct["brief"]["inputs"][-1]["scripts"])
        self.assertEqual(job["agentReview"], {"model": "big", "checks": ["Helmet reads first"], "passed": True,
                                              "findings": [], "corrected": True})
        self.assertNotIn("assessment", job["results"][0])
        self.assertEqual(self.ws.draft(job["results"][0]["url"].removeprefix("/drafts/")).read_bytes(), model(2))
        self.assertEqual(self.jobs._scripts(job["results"][0]["sha256"])["files"], {"build.py": "size = 2"})
        self.assertEqual((job["providerUSD"], job["tokens"]["output"]), (.4, 40))

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_a_review_that_still_fails_keeps_the_draft_for_a_person(self):
        failed = json.dumps({"passed": False, "findings": ["The helmet is too narrow."]})
        job, runs = self.reviewed_range(failed, failed)
        self.assertEqual(len(runs), 4)
        self.assertEqual(job["results"][0]["assessment"],
                         {"passed": False, "summary": "Independent review · The helmet is too narrow."})
        # A ready job can have a failed review, so the run says so.
        run = self.jobs.handle("GET", "/api/jobs/"+job["id"]+"/run")["attempts"][0]
        self.assertEqual((run["status"], run["agentReview"]["passed"], run["agentReview"]["findings"]),
                         ("ready", False, ["The helmet is too narrow."]))

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_an_unreadable_review_never_counts_as_passed(self):
        job, runs = self.reviewed_range("Looks great!")
        self.assertEqual(len(runs), 2)
        self.assertEqual(self.ws.draft(job["results"][0]["url"].removeprefix("/drafts/")).read_bytes(), model(1))
        self.assertFalse(job["results"][0]["assessment"]["passed"])
        self.assertIn("no readable decision", job["results"][0]["assessment"]["summary"])

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_stopping_during_a_review_ends_the_job_and_keeps_the_checkpoint(self):
        self.set_gates(whitebox={"agentReview": {"models": {}}})
        self.fake(f"""
if "independent reviewer. Another" in sys.stdin.read():
    time.sleep(30)
Path('output/model.glb').write_bytes({model()!r})
""")
        job = self.post()
        self.wait(job, lambda j: any("independent reviewer" in line["text"] for line in (j.get("progress") or {}).get("lines", [])))
        self.jobs.handle("POST", "/api/jobs/"+job["id"]+"/cancel", {})
        saved = self.wait(job, lambda j: j["status"] == "stopped")
        self.assertEqual(saved["results"], [])
        self.assertTrue(saved["checkpoint"]["draft"]["url"].endswith(".glb"))

    def test_incompatible_session_or_token_limit_restores_files(self):
        import sqlite3
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE jobs (board TEXT, data TEXT)")
        first = dict(board="b", runId="r", stage="first", continuous=True, launch=True, agent="codex",
                     _runtime="local", _session=str(uuid4()), _folder=str(uuid4()), context="old",
                     status="ready", remaining=["first", "second"], tokens={"input":10}, buildWith="python")
        db.execute("INSERT INTO jobs VALUES ('b',?)", (json.dumps(first),))
        for options, label in [({"sessionLimit":10},"Context reset"), ({"model":"new"},"Restored files"),
                               ({"buildWith":"blender"},"Restored files"), ({"sessionLimit":11},"Same session")]:
            job = dict(board="b", runId="r", stage="second", continuous=True, launch=True, agent="codex")
            job.update({"buildWith":"python", **options})
            production.session(db, job, "local")
            self.assertEqual(job["continuation"], label)
            self.assertEqual(bool(job.get("_resumeSession")), label == "Same session")

    def select_parts(self):
        frame = self.board["frames"]["whitebox"]
        frame.update(pick="unit")
        frame["cards"].append(dict(id="unit", kind="draft", caption="Knight", revisionId="v1",
                                   revisions=[dict(self.ws.upload("unit.glb", model()), id="v1")]))
        gates.GateControlTest.save_board(self)
        return dict(card="unit", revision_id="v1", note="Wider", only_parts=["Helmet"])

    @unittest.skipUnless(os.name == "posix", "uses an executable script")
    def test_scoped_cli_reassembles_locally(self):
        intent = self.select_parts()
        with self.assertRaisesRegex(ValueError, "exact selected"):
            self.post(gateIntent=dict(intent,only_parts=["Helmet 2"]))
        self.fake("""
prompt = sys.stdin.read()
file = json.loads(prompt.split('Hoard brief:\\n')[-1])['inputs'][1]['parts']
doc = json.loads(Path(file).read_text())
assert len(doc['parts'])==1 and doc['parts'][0]['name']=='Helmet'
doc['parts'][0]['size'][0] = 4
Path('output/wider.parts.json').write_text(json.dumps(doc))
""")
        result = self.wait(self.post(gateIntent=intent),lambda x:x["status"] in ("failed","ready"))
        self.assertEqual(result["status"],"ready", result.get("message"))
        self.assertEqual(result["results"][0]["modelStats"]["names"],["Helmet","Cloak"])
        self.assertEqual(self.ws.draft(result["results"][0]["url"].split("/")[-1]).read_bytes(), model(4))

    def test_scoped_bridge_discards_unrequested_changes(self):
        intent = self.select_parts()
        command = dict(self.request,through="whitebox",budget=1,skip=[],**intent)
        job = dict(job_id=self.codex.call("gate_command",command)["job_id"])
        brief = self.codex.call("claim", job)
        self.assertEqual(brief["inputs"][1]["name"],"selection.glb")
        path = Path(brief["outputDirectory"]) / "work.glb"
        draft = parts.read_parts(model(2))
        draft["parts"][1]["size"][0] = 10
        path.write_bytes(parts.build_glb(draft))
        self.codex.call("file",dict(job,path=str(path)))
        result = self.jobs.handle("GET","/api/jobs/"+job["job_id"])["results"][0]
        self.assertEqual(self.ws.draft(result["url"].split("/")[-1]).read_bytes(),model(2))

    def test_almos_neck_round_trip(self):
        import demo_almos
        import model_checks
        import part_revision
        for file in ("geometry.glb","textured.glb"):
            original = (demo_almos.FOLDER/file).read_bytes()
            part = part_revision.compose(original,["Neck"])
            self.assertLess(len(part),len(original))
            self.assertEqual(model_checks.inspect(part)["names"],["Neck"])
            final = part_revision.compose(original,["Neck"],part)
            self.assertEqual(model_checks.inspect(original),model_checks.inspect(final))

    def test_a_shared_texture_counts_once_towards_the_size_limit(self):
        import demo_almos
        import part_revision
        original = (demo_almos.FOLDER/"textured.glb").read_bytes()
        part = part_revision.compose(original, ["Neck"])
        with patch("part_revision.LIMIT", len(original) + 1024):
            part_revision.compose(original, ["Neck"], part)
        with patch("part_revision.LIMIT", len(original) // 2), self.assertRaisesRegex(ValueError, "exceeds the draft limit"):
            part_revision.compose(original, ["Neck"], part)

    def test_custom_stop_resume_is_explicit_and_idempotent(self):
        calls = []
        def client(exe, job, inputs, cancelled, progress, blender):
            calls.append(job["id"])
            if len(calls)==1:
                progress.checkpoint([("work.glb",model())],[])
                while not cancelled():
                    time.sleep(.02)
                return [],[]
            assert inputs == [("Checkpoint · work.glb", model())]
            return [("final.glb",model(2))],[]
        with patch("cli_runner.run_client",side_effect=client):
            job = self.jobs.handle("POST","/api/jobs",dict(requestId=uuid4().hex,agent="codex",launch=True,
                                board="test",stage="whitebox",customRun=True,request="Make a knight"))
            self.wait(job,lambda x:x.get("checkpoint"))
            path = "/api/jobs/"+job["id"]
            self.jobs.handle("POST",path+"/cancel",{})
            self.wait(job,lambda x:x["status"]=="stopped")
            request = dict(requestId=uuid4().hex)
            new = self.jobs.handle("POST",path+"/resume",request)
            self.assertEqual(self.jobs.handle("POST",path+"/resume",request)["id"],new["id"])
            result = self.wait(new,lambda x:x["status"] in ("failed","ready"))
            self.assertEqual(result["status"],"ready",result.get("message"))
            self.assertEqual(calls, [job["id"],new["id"]])

    def test_start_over_groups_cost_without_reading_checkpoint(self):
        started = self.post(launch=False,buildWith="")
        self.jobs.handle("POST","/api/jobs/"+started["id"]+"/cancel",{})
        new = self.post(launch=False,buildWith="",attemptFrom=started["id"])
        self.assertEqual(new["runId"],started["runId"])
        self.assertNotIn("resumedFrom",new)
        self.assertEqual(len(self.jobs.handle("GET","/api/jobs/"+new["id"]+"/run")["attempts"]),2)
        with self.assertRaisesRegex(ValueError,"original board"):
            self.post(launch=False,buildWith="",agent="claude",attemptFrom=started["id"])
