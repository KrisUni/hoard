"""Exercise the local runner with inert fake client executables."""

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
                        assert arguments[-1] == "-"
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
                        prompt = sys.stdin.read()
                        assert "configured local tools and MCP servers" in prompt
                        brief = json.loads(prompt.split("Hoard brief:\\n", 1)[1])
                    assert brief["context"] == "private context"
                    assert brief["request"] == "Build the private crossing."
                    assert brief["maxVariants"] == 2
                    assert brief["inputs"] == [
                        {{"name": "../../Source.PNG", "file": "inputs/input-1.png"}},
                        {{"name": "Tower", "file": "inputs/input-2.webp", "role": "spatial-original"}},
                        {{"name": "mask-preserve.png", "file": "inputs/input-3.png", "role": "spatial-attachment"}},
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
                ]}
                inputs = [("../../Source.PNG", b"source"), ("Tower", b"webp original"),
                          ("mask-preserve.png", b"preserve this area")]
                with patch.dict(os.environ, HOARD_TEST_SECRET="local credential"):
                    drafts = cli_runner.run_client(client, job, inputs, lambda: False)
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
                handle.truncate(17 * 1024 * 1024)
            (output / "valid.png").write_bytes(b"valid")
            (output / "other.png").write_bytes(b"other")
        """)
        drafts = cli_runner.run_client(client, {**self.job, "maxVariants": 1, "model": ""}, [], lambda: False)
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

    def test_timeout(self):
        client = self.fixture("""
            import time
            time.sleep(10)
        """)
        with patch.object(cli_runner, "RUN_TIMEOUT", 0.05), self.assertRaisesRegex(ValueError, "timed out"):
            cli_runner.run_client(client, self.job, [], lambda: False)


if __name__ == "__main__":
    unittest.main()
