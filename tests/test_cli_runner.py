"""Exercise the local runner with inert fake client executables."""

import json
import os
from pathlib import Path
import sys
import tempfile
from textwrap import dedent
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import cli_runner
import parts
from jobs import MAX_INPUT
from progress import Progress


@unittest.skipUnless(os.name == "posix", "fake client executables use a POSIX shebang")
class LocalAgentRunnerTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.job = {"id": "fixture", "request": "Build the private crossing.", "context": "private context",
                    "stage": "Whitebox", "maxVariants": 2, "model": "model sample", "agent": "codex"}

    def fixture(self, code):
        executable = self.root / "fake-client"
        executable.write_text(f"#!{sys.executable}\n" + dedent(code), encoding="utf-8")
        executable.chmod(0o700)
        return executable

    def test_a_signed_out_client_says_so_and_receives_the_user_name(self):
        client = self.fixture("""
            import os
            import sys
            print("Starting")
            assert os.environ["USER"] == "sample"
            print("Not logged in. private detail")
            sys.exit(1)
        """)
        with patch.dict(os.environ, {"USER": "sample"}):
            with self.assertRaisesRegex(ValueError, "code 1. It is not signed in") as failure:
                cli_runner.run_client(client, self.job, [], lambda: False)
        self.assertNotIn("private", str(failure.exception))

    def test_clients_receive_only_the_brief_and_copied_inputs(self):
        for agent in ("codex", "claude", "antigravity"):
            with self.subTest(agent=agent):
                client = self.fixture(f"""
                    import json
                    import os
                    from pathlib import Path
                    import sys

                    agent = {agent!r}
                    arguments = sys.argv[1:]
                    assert "--model=model sample" in arguments
                    assert not any("private" in argument for argument in arguments)
                    assert "HOARD_TEST_SECRET" not in os.environ
                    assert Path(os.environ["TMPDIR"]) == Path.cwd()
                    assert not (Path.cwd() / ".git").exists()
                    if agent == "codex":
                        assert arguments[:3] == ["exec", "--sandbox", "workspace-write"]
                        assert "--ignore-user-config" not in arguments
                        assert "--json" in arguments and arguments[-1] == "-"
                    elif agent == "claude":
                        assert "-p" in arguments and "--permission-mode=acceptEdits" in arguments
                        assert "--restricted" not in arguments and "--strict-mcp-config" not in arguments
                    else:
                        assert "-p" in arguments and "--sandbox" in arguments
                        assert "--settings" not in arguments
                        assert "configured local tools and MCP servers" in arguments[-1]
                    if agent == "antigravity":
                        brief = json.loads(Path("brief.json").read_text())
                    else:
                        prompt = json.loads(sys.stdin.readline())["message"]["content"][0]["text"] if agent == "claude" else sys.stdin.read()
                        assert "configured local tools and MCP servers" in prompt
                        brief = json.loads(prompt.split("Hoard brief:\\n", 1)[1])
                    assert brief["context"] == "private context"
                    assert brief["request"] == "Build the private crossing."
                    assert brief["maxVariants"] == 2
                    assert brief["inputs"] == [
                        {{"name": "../../Source.PNG", "file": "inputs/input-1.png"}},
                        {{"name": "Tower", "file": "inputs/input-2.webp", "role": "spatial-original"}},
                        {{"name": "mask-preserve.png", "file": "inputs/input-3.png", "role": "spatial-attachment"}},
                        {{"name": "Old view", "unavailable": "Left out because this job is full."}},
                    ]
                    assert Path("inputs/input-1.png").read_bytes() == b"source"
                    assert Path("inputs/input-2.webp").read_bytes() == b"webp original"
                    assert Path("inputs/input-3.png").read_bytes() == b"preserve this area"
                    Path("output/crossing.png").write_bytes(b"first variant")
                    Path("output/alternate.blend").write_bytes(b"second variant")
                    Path("output/raw.txt").write_text("no draft")
                """)
                job = {**self.job, "agent": agent, "inputs": [
                    {"name": "../../Source.PNG"},
                    {"name": "Tower", "role": "spatial-original", "mediaType": "image/webp"},
                    {"name": "mask-preserve.png", "role": "spatial-attachment"},
                    {"name": "Old view", "textOnly": True, "unavailable": "Left out because this job is full."},
                ]}
                inputs = [("../../Source.PNG", b"source"), ("Tower", b"webp original"),
                          ("mask-preserve.png", b"preserve this area")]
                with patch.dict(os.environ, HOARD_TEST_SECRET="local credential"):
                    drafts, _ = cli_runner.run_client(client, job, inputs, lambda: False)
                self.assertEqual(drafts, [("alternate.blend", b"second variant"), ("crossing.png", b"first variant")])

    def test_ignores_unsafe_outputs_and_respects_variant_limit(self):
        original = self.root / "source.png"
        original.write_bytes(b"outside the draft")
        client = self.fixture(f"""
            import os
            from pathlib import Path
            import sys

            assert not any(argument.startswith("--model") for argument in sys.argv)
            output = Path("output")
            (output / "linked.png").symlink_to({str(original)!r})
            os.link({str(original)!r}, output / "hard-link.png")
            os.mkfifo(output / "pipe.png")
            (output / "nested").mkdir()
            (output / "nested/hidden.png").write_bytes(b"nested")
            (output / "outside.png").touch()
            with (output / "huge.png").open("wb") as handle:
                handle.truncate({MAX_INPUT + 1})
            (output / "valid.png").write_bytes(b"valid")
            (output / "other.png").write_bytes(b"other")
        """)
        drafts, _ = cli_runner.run_client(client, {**self.job, "maxVariants": 1, "model": ""}, [], lambda: False)
        self.assertIn(drafts, [[("valid.png", b"valid")], [("other.png", b"other")]])
        self.assertEqual(original.read_bytes(), b"outside the draft")

    def test_rejects_replaced_output_directory(self):
        original = self.root / "private"
        original.mkdir()
        (original / "source.png").write_bytes(b"outside the draft")
        client = self.fixture(f"""
            from pathlib import Path
            output = Path("output")
            output.rmdir()
            output.symlink_to({str(original)!r}, target_is_directory=True)
        """)
        with self.assertRaisesRegex(ValueError, "no supported draft files"):
            cli_runner.run_client(client, self.job, [], lambda: False)

    def test_reports_only_safe_failure_messages(self):
        client = self.fixture("""
            import sys
            print("stderr with private credential", file=sys.stderr)
            print("stdout with private credential")
            sys.exit(7)
        """)
        with self.assertRaisesRegex(ValueError, "exited with code 7") as failure:
            cli_runner.run_client(client, self.job, [], lambda: False)
        self.assertNotIn("private", str(failure.exception))
        with self.assertRaisesRegex(ValueError, "could not start Codex"):
            cli_runner.run_client(self.root / "missing", self.job, [], lambda: False)

    def test_cancellation_kills_client_and_child(self):
        started = self.root / "started"
        completed = self.root / "completed"
        client = self.fixture(f"""
            import subprocess
            import sys
            import time

            subprocess.Popen([sys.executable, "-c", {('import time; from pathlib import Path; time.sleep(0.7); Path(' + repr(str(completed)) + ').touch()')!r}])
            from pathlib import Path
            Path({str(started)!r}).touch()
            time.sleep(10)
        """)
        with self.assertRaisesRegex(ValueError, "cancelled"):
            cli_runner.run_client(client, self.job, [], started.is_file)
        time.sleep(0.8)
        self.assertFalse(completed.exists())

    def test_token_reports_replace_cumulative_deltas_and_ignore_duplicate_tool_blocks(self):
        progress = Progress()

        def feed(event):
            data = json.dumps(event).encode() + b"\n"
            progress.feed(data[:10])
            progress.feed(data[10:])

        self.assertIsNone(progress.tokens())
        message = {"id": "m1", "usage": {"input_tokens": 15, "cache_read_input_tokens": 20,
                   "cache_creation_input_tokens": 10, "output_tokens": 1}, "content": []}
        feed({"type": "stream_event", "event": {"type": "message_start", "message": message}})
        for n in (2, 9):
            feed({"type": "stream_event", "event": {"type": "message_delta", "usage": {"output_tokens": n}}})
        for _ in range(2):
            feed({"type": "assistant", "message": message})
        feed({"type": "assistant", "message": {"id": "m2", "usage": {"input_tokens": 5, "output_tokens": 1}, "content": []}})
        self.assertEqual(progress.tokens(), {"input": 20, "cacheRead": 20, "cacheWrite": 10, "output": 10, "final": False})
        feed({"type": "result", "usage": {"input_tokens": 20}, "modelUsage": {
            "first": {"inputTokens": 20, "cacheReadInputTokens": 20, "cacheCreationInputTokens": 10, "outputTokens": 18},
            "second": {"inputTokens": 1, "outputTokens": 2}}})
        self.assertEqual(progress.tokens(), {"input": 21, "cacheRead": 20, "cacheWrite": 10, "output": 20, "final": True})

    def test_codex_cache_hits_are_already_in_input(self):
        progress = Progress()
        progress.feed(b'{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":75,"output_tokens":12}}\n')
        self.assertEqual(progress.tokens(), {"input": 25, "cacheRead": 75, "cacheWrite": 0, "output": 12, "final": True})

    def test_a_claude_run_reports_each_action_and_its_model_so_far(self):
        seen = self.root / "seen"
        client = self.fixture(f"""
            import json, time
            from pathlib import Path
            part = {{"name": "Deck", "shape": "box", "position": [0, 0, 0], "size": [1, 1, 1]}}
            text = json.dumps({{"file_path": "/x/output/deck.parts.json", "content": json.dumps({{"format": "hoard-parts-v1", "parts": [part] * 2}})}})
            send = lambda event: print(json.dumps(event), flush=True)
            partial = lambda event: send({{"type": "stream_event", "event": event}})
            use = lambda name, values: send({{"type": "assistant", "message": {{"content": [{{"type": "tool_use", "name": name, "input": values}}]}}}})
            send({{"type": "assistant", "message": {{"content": [{{"type": "text", "text": "Blocking out the deck."}}]}}}})
            use("Read", {{"file_path": "/x/inputs/input-1.png"}})
            partial({{"type": "content_block_start", "content_block": {{"type": "tool_use", "name": "Write"}}}})
            for start in range(0, len(text), 7):
                partial({{"type": "content_block_delta", "delta": {{"type": "input_json_delta", "partial_json": text[start:start + 7]}}}})
            use("Bash", {{"command": "echo private-token", "description": "Render the deck"}})
            output = Path("output/deck.parts.json")
            output.write_text('{{"format": "hoard-parts-v1", "parts": [')
            output.write_text(json.dumps({{"format": "hoard-parts-v1", "parts": [part]}}))
            while not Path({str(seen)!r}).exists():
                time.sleep(.02)
            print(json.dumps({{"type":"result","usage":{{"input_tokens":123,"output_tokens":45}}}}), end="")
        """)
        progress = Progress()

        def cancelled():
            if progress.model:
                seen.touch()
            return False
        with patch.object(cli_runner, "MODEL_INTERVAL", 0):
            drafts, _ = cli_runner.run_client(client, {**self.job, "agent": "claude"}, [("Bell tower", b"\x89PNG\r\n\x1a\n")],
                                              cancelled, progress)
        self.assertEqual(drafts, [("deck.glb", progress.model)])
        public = progress.public()
        self.assertEqual([line["text"] for line in public["lines"]],
                         ["Blocking out the deck.", "Looking at Bell tower", "Writing parts: 2", "Running a command"])
        self.assertEqual([(line["text"], line["said"]) for line in progress.log()][::3],
                         [("Blocking out the deck.", True), ("Render the deck", False)])
        self.assertEqual(public["model"], 1)
        self.assertEqual(progress.tokens(), {"input": 123, "output": 45, "cacheRead": 0, "cacheWrite": 0, "final": True})

    def test_a_message_reaches_a_claude_run_and_shows_when_it_was_read(self):
        client = self.fixture("""
            import json, sys, time
            from pathlib import Path
            def hear():
                event = json.loads(sys.stdin.readline())
                print(json.dumps({**event, "isReplay": True}), flush=True)
                return event["message"]["content"][0]["text"]
            hear()
            Path("output/word.png").write_text(hear())
            print(json.dumps({"type": "result"}), flush=True)
            assert sys.stdin.read() == ""  # the input ends once the agent has answered
        """)
        progress = Progress()
        told = []

        def cancelled():
            if progress.listening and not told:
                told.append(progress.tell("Make it green."))
                self.assertTrue(progress.log()[-1]["waiting"])
            return False
        drafts, _ = cli_runner.run_client(client, {**self.job, "agent": "claude"}, [], cancelled, progress)
        self.assertEqual(drafts, [("word.png", b"Make it green.")])
        self.assertEqual([(line["text"], line["waiting"]) for line in progress.log()], [("Make it green.", False)])
        with self.assertRaisesRegex(ValueError, "no longer take messages"):
            progress.tell("Too late.")

    def test_final_result_with_lingering_process_and_new_turn(self):
        client = self.fixture("""
            import json, sys, time
            from pathlib import Path
            print(sys.stdin.readline().strip(), flush=True)
            print(json.dumps({"type":"result"}), flush=True)
            print(json.dumps({"type":"assistant","message":{"content":[]}}), flush=True)
            time.sleep(.65)
            Path("output/result.png").write_bytes(b"second turn")
            print(json.dumps({"type":"result"}), flush=True)
            time.sleep(8)
            sys.exit(2)
        """)
        with patch("cli_runner.RESULT_GRACE", .25):
            result, _ = cli_runner.run_client(client, dict(self.job, agent="claude"), [], lambda: False)
        self.assertEqual(result, [("result.png", b"second turn")])

    def test_error_result_never_promotes_a_draft(self):
        client = self.fixture("""
            import json, sys, time
            print(sys.stdin.readline().strip(), flush=True)
            print(json.dumps({"type":"result", "is_error":True, "result":"usage limit"}), flush=True)
            time.sleep(8)
        """)
        with patch("cli_runner.RESULT_GRACE", .15), self.assertRaisesRegex(ValueError, "usage limit"):
            cli_runner.run_client(client, dict(self.job, agent="claude"), [], lambda: False)

    def test_a_message_sent_near_the_end_keeps_the_run_open(self):
        progress = Progress()
        progress.start("Build it.")
        first = json.loads(progress.outbox.get())
        progress.feed(json.dumps(first).encode() + b"\n")
        progress.tell("One more thing.")
        progress.feed(b'{"type": "result"}\n')
        self.assertTrue(progress.listening)
        second = json.loads(progress.outbox.get())
        progress.feed(json.dumps(second).encode() + b'\n{"type": "result"}\n')
        self.assertFalse(progress.listening)
        self.assertIsNone(progress.outbox.get())

    def test_blender_runs_only_through_its_background_command(self):
        blender = self.root / "Blender app"
        blender.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > output/args.txt\nprintf glTF-model > output/deck.glb\n')
        blender.chmod(0o700)
        client = self.fixture("""
            import json, subprocess, sys
            prompt = json.loads(sys.stdin.readline())["message"]["content"][0]["text"]
            assert "--allowedTools=Bash(./blender:*)" in sys.argv
            assert "./blender --python work/build.py" in prompt and "hoard-parts-v1" not in prompt
            subprocess.run(["./blender", "--python", "work/build.py"], check=True)
            from pathlib import Path
            Path("work/build.py").write_text("spikes = 8")
            Path("work/shapes.py").write_text("bevel = 2")
            Path("work/scene.blend").write_bytes(b"large")
            Path("work/linked.py").symlink_to(Path("brief.json"))
            assert Path("output/args.txt").read_text().split() == [
                "--background", "--factory-startup", "--disable-autoexec", "--python", "work/build.py"]
        """)
        drafts, scripts = cli_runner.run_client(client, {**self.job, "agent": "claude"}, [], lambda: False, None, str(blender))
        self.assertEqual(drafts, [("deck.glb", b"glTF-model")])
        self.assertEqual(scripts, [("build.py", b"spikes = 8"), ("shapes.py", b"bevel = 2")])

    def test_python_model(self):
        client = self.fixture("""
            import json, subprocess, sys
            from pathlib import Path
            prompt = json.loads(sys.stdin.readline())["message"]["content"][0]["text"]
            assert "model_writer.py" in prompt and "model_view.py" in prompt and "model_uv.py" in prompt
            assert "Never use tail -f" in prompt
            assert "--allowedTools=Bash(./python-model)" in sys.argv
            Path("build.py").write_text("from model_writer import Model; m=Model(); m.mesh('Tile',[(0,0,0),(1,0,0),(0,1,0)],[(0,1,2)]); m.save('output/tile.glb'); from model_view import render; render('output/tile.glb', 'view.png'); from model_uv import unwrap; unwrap('output/tile.glb', 'output/tile.glb')")
            subprocess.run(["./python-model"], check=True)
            assert Path("view.png").read_bytes().startswith(b"\\x89PNG")
        """)
        drafts, scripts = cli_runner.run_client(client, {**self.job,"agent":"claude","buildWith":"python"}, [], lambda: False)
        self.assertEqual([name for name, _ in scripts], ["build.py"])
        self.assertEqual(len(drafts), 1)
        self.assertEqual(drafts[0][0], "tile.glb")
        self.assertEqual(drafts[0][1][:4], b"glTF")

    def test_a_failed_run_hands_over_its_last_complete_model(self):
        client = self.fixture("""
            import struct, sys, time
            from pathlib import Path
            if "glb" in sys.stdin.readline():
                Path("build.py").write_text("stage = 1")
                model = b"glTF" + struct.pack("<II", 2, 16) + b"mesh"
                Path("output/knight.glb").write_bytes(model)
                time.sleep(.5)
                Path("output/knight.glb").write_bytes(model[:14])  # the limit was reached while it was saving stage 2
            print("You've hit your 5-hour limit")
            sys.exit(1)
        """)
        job = {**self.job, "agent": "claude", "buildWith": "python"}
        with patch.object(cli_runner, "MODEL_INTERVAL", 0):
            with self.assertRaisesRegex(cli_runner.UnfinishedRun, "usage limit is reached") as failure:
                cli_runner.run_client(client, job, [], lambda: False)
        self.assertEqual(failure.exception.model[-4:], b"mesh")
        self.assertEqual(failure.exception.scripts, [("build.py", b"stage = 1")])

    def test_a_review_passes_only_without_findings(self):
        def decide(**verdict):
            return cli_runner._verdict([("review.json", json.dumps(verdict).encode())])
        self.assertEqual(decide(passed=True, findings=[]), {"passed": True, "findings": []})
        self.assertEqual(decide(passed=True, findings=[" "]), {"passed": True, "findings": []})
        failed = {"passed": False, "findings": ["Left hand missing"]}
        self.assertEqual(decide(**failed), failed)
        self.assertEqual(decide(passed=True, findings=["Left hand missing"]), failed)
        for verdict in (dict(passed=False, findings="Helmet too narrow"), dict(passed=True, findings=""),
                        dict(passed=False, findings=[{"part": "hand"}]), dict(passed=False, findings=[]),
                        dict(passed="yes", findings=[]), dict(passed=True)):
            with self.subTest(verdict), self.assertRaisesRegex(ValueError, "no readable decision"):
                decide(**verdict)

    def test_a_report_reaches_the_next_agent_without_scripts(self):
        progress = Progress()
        for event in ({"result": "The web lines are a guess."}, {"result": "Made it darker, as you asked."},
                      {"result": "You've hit your limit", "is_error": True}):
            progress.feed(json.dumps({"type": "result", **event}).encode() + b"\n")
        self.assertEqual(progress.report, "The web lines are a guess.\n\nMade it darker, as you asked.")
        client = self.fixture("""
            import json, sys
            from pathlib import Path
            guide, brief = sys.stdin.read().split("Hoard brief:\\n", 1)
            Path("output/seen.png").write_text(json.dumps([json.loads(brief)["inputs"], "input with a report" in guide]))
        """)
        records = [{"name": "Sheet", "scripts": {"edited": False, "files": {}, "report": progress.report}}, {"name": "Plain"}]
        inputs = [("Sheet", b"sheet"), ("Plain", b"plain")]
        drafts, _ = cli_runner.run_client(client, {**self.job, "inputs": records}, inputs, lambda: False)
        (sheet, plain), guided = json.loads(drafts[0][1])
        self.assertTrue(guided)
        self.assertEqual(sheet, {"name": "Sheet", "file": "inputs/input-1", "report": progress.report})
        self.assertNotIn("report", plain)

    def test_revision_keeps_only_the_selected_report_inline(self):
        client = self.fixture("""
            import json, sys
            from pathlib import Path
            prompt = sys.stdin.read()
            assert "in one pass" in prompt and "two or three stages" not in prompt
            assert "Old geometry report" not in prompt
            selected, previous = json.loads(prompt.split("Hoard brief:\\n")[1])["inputs"]
            assert selected["report"] == "Preserve the ring"
            assert Path(previous["reportFile"]).read_text() == "Old geometry report"
            Path("output/seen.png").write_bytes(b"ok")
        """)
        records = [{"name": "Cloak", "scripts": {"report": "Preserve the ring"}},
                   {"name": "Base", "scripts": {"report": "Old geometry report"}}]
        job = dict(self.job, route={"card": "cloak"}, inputs=records)
        drafts, _ = cli_runner.run_client(client, job, [("Cloak", b"one"), ("Base", b"two")], lambda: False)
        self.assertEqual(drafts, [("seen.png", b"ok")])

    def test_a_revision_gets_the_scripts_of_its_input_and_the_edited_model(self):
        client = self.fixture("""
            import json, sys
            from pathlib import Path
            guide, brief = sys.stdin.read().split("Hoard brief:\\n", 1)
            brief = json.loads(brief)
            Path("output/seen.png").write_text(json.dumps([brief["inputs"], "editedSinceScripts" in guide]))
            for entry in brief["inputs"]:
                for script in entry.get("scripts", []):
                    assert Path(script).read_text() == "spikes = 8"
            assert not Path("outside.py").exists()
        """)
        part = {"name": "Spike", "shape": "box", "position": [0, 0, 0], "size": [1, 1, 1]}
        model = parts.build_glb({"format": parts.FORMAT, "parts": [part]})
        moved = {"object": "Spike", "proposed": {"location": [0, 0, 5], "euler": [0, 0, 0], "scale": [1, 1, 1]}}
        review = json.dumps({"model": {"file": "/drafts/mace.glb"}, "transforms": [moved]}).encode()

        def seen(edited, inputs, name="build.py", **session):
            kept = {"edited": edited, "files": {name: "spikes = 8"}}
            records = [{"name": "Mace", "draft": "mace.glb", "scripts": kept}, {"name": "Sword", "draft": "sword.glb"},
                       {"name": "Review", "role": "spatial-data"}][:len(inputs)]
            drafts, _ = cli_runner.run_client(client, {**self.job, "inputs": records, **session}, inputs, lambda: False)
            return json.loads(drafts[0][1])

        inputs = [("Mace", model), ("Sword", b"glTF-sword")]
        (mace, sword), guided = seen(False, inputs)
        self.assertTrue(guided)
        self.assertEqual(mace["scripts"], ["inputs/input-1-scripts/build.py"])
        (mace, _), guided = seen(False, inputs, _resumeSession=True, _priorContext="", _session="earlier")
        self.assertTrue(guided and mace["scripts"], "A gate in the same session extends the earlier scripts too.")
        self.assertNotIn("editedSinceScripts", mace)
        self.assertNotIn("scripts", sword)
        self.assertTrue(seen(True, inputs)[0][0]["editedSinceScripts"])
        moved_by_hand = seen(False, [*inputs, ("Review", review)])[0][0]
        self.assertTrue(moved_by_hand["editedSinceScripts"] and moved_by_hand["editsApplied"])
        self.assertEqual(seen(False, inputs, "../../outside.py")[0][0]["scripts"], ["inputs/input-1-scripts/outside.py"])


if __name__ == "__main__":
    unittest.main()
