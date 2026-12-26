"""Paired operations persist editor-compatible decisions without opening a browser."""
import unittest
from pathlib import Path
import test_gate_control as gates


class BoardCommands(unittest.TestCase):
    def setUp(self):
        gates.GateControlTest.setUp(self)
        self.ws = self.state.workspace
        self.args = dict(revision=self.request["revision"],title="My knight",template="character",brief="Blue cloak")

    def test_create_prompt_work_and_approve(self):
        new = self.codex.call("create_board", self.args)
        self.assertIn("uv", new["gates"])
        with self.assertRaisesRegex(ValueError,"changed"):
            self.codex.call("create_board",self.args)
        scope = dict(board=new["board"],gate="concept")
        original = self.claude.call("gates",dict(scope,details=True))["boards"][0]["gates"][0]
        self.assertTrue(original["prompt"])
        edit = self.claude.call("set_gate_prompt",dict(scope,revision=new["revision"],prompt="Use ink"))
        run = self.codex.call("gate_command",dict(scope,revision=edit["revision"],action="run",request_id="ink"))
        job = dict(job_id=run["job_id"])
        brief = self.codex.call("claim",job)
        self.assertEqual(brief["request"],"Use ink")
        with self.assertRaisesRegex(ValueError,"active job"):
            self.codex.call("set_gate_prompt",dict(scope,revision=edit["revision"],prompt=""))
        path = Path(brief["outputDirectory"])/"knight.png"
        path.write_bytes(b"image")
        self.codex.call("file",dict(job,path=str(path)))
        info = self.claude.call("gates",dict(scope,details=True))
        gate = info["boards"][0]["gates"][0]
        self.assertEqual(gate["prompt"],"Use ink")
        card = gate["cards"][0]
        approve = dict(scope,revision=info["revision"],card=card["id"],revision_id=card["revision_id"],
                       confirmed=True,checks=gate["checks"],rationale="Keep the pose")
        for bad in (dict(confirmed=False),dict(checks=["wrong"]),dict(revision_id="old"),dict(revision=0)):
            with self.assertRaises(ValueError):
                self.claude.call("approve_gate",dict(approve,**bad))
        saved = self.claude.call("approve_gate",approve)
        frame = self.ws.load("boards")["data"]["boards"][-1]["frames"]["concept"]
        self.assertEqual(frame["pick"],card["id"])
        self.assertEqual(frame["approvalId"],saved["approval"])
        self.assertEqual(frame["approvals"][0]["snapshot"]["revision"]["id"],card["revision_id"])
        self.assertEqual(frame["approvals"][0]["rationale"],"Keep the pose")
        reset = self.codex.call("set_gate_prompt",dict(scope,revision=saved["revision"],prompt=""))
        self.assertEqual(reset["prompt"],original["prompt"])

    def test_private_and_failed_checks(self):
        self.board["control"] = ""
        gates.GateControlTest.save_board(self)
        for op in ("set_gate_prompt","approve_gate"):
            with self.assertRaisesRegex(ValueError,"private"):
                self.codex.call(op,dict(board="test",gate="whitebox",revision=self.request["revision"]))
        self.board["control"] = "all"
        frame = self.board["frames"]["whitebox"]
        frame["cards"].append(dict(id="a",revisionId="v1",revisions=[dict(id="v1",assessment=dict(passed=False))]))
        gates.GateControlTest.save_board(self)
        args = dict(board="test",gate="whitebox",revision=self.request["revision"],card="a",revision_id="v1",
                    confirmed=True,checks=[])
        with self.assertRaisesRegex(ValueError,"failed checks"):
            self.codex.call("approve_gate",args)
        self.codex.call("approve_gate",dict(args,override_failed=True))
        result = self.ws.load("boards")["data"]["boards"][0]["frames"]["whitebox"]["approvals"][0]
        self.assertEqual(result["snapshot"]["notes"],[])
        self.assertTrue(result["overriddenChecks"])
