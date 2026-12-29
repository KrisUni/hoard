"""The model lists that Hoard asks from each agent CLI, with stand-in executables that answer as the real ones do."""
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import client_models as source
from connections import Connections

CLAUDE = '''
request = json.loads(sys.stdin.readline())
assert request["request"]["subtype"] == "initialize"
print("a log line")
print(json.dumps({"type": "control_response", "response": {"response": {"models": [
    {"value": "default", "displayName": "Default"}, {"value": "opus", "displayName": "Opus 5.5"}, {"value": "--flag", "displayName": "Bad"}]}}}), flush=True)
time.sleep(60)
'''
CODEX = '''
assert sys.argv[1:] == ["app-server"]
assert [json.loads(sys.stdin.readline())["method"] for _ in range(3)] == ["initialize", "initialized", "model/list"]
print(json.dumps({"id": 1, "result": {}}))
print(json.dumps({"id": 2, "result": {"data": [{"id": "x", "model": "gpt-6.1-sol", "displayName": "GPT-6.1 Sol"}]}}), flush=True)
time.sleep(60)
'''
ANTIGRAVITY = '''
assert sys.argv[1:] == ["models"]
print("Available models:\\ngemini-helium-high\\nPlease sign in")
'''


@unittest.skipIf(os.name == "nt", "The stand-in clients are scripts.")
class ClientModelsTest(unittest.TestCase):
    def ask(self, client, body):
        with tempfile.TemporaryDirectory() as folder:
            script = Path(folder) / client
            script.write_text(f"#!{sys.executable}\nimport json, sys, time\n{body}")
            script.chmod(0o755)
            return source.client_models(client, str(script))

    def test_each_client(self):
        started = time.monotonic()
        self.assertEqual(self.ask("claude", CLAUDE), [{"id": "opus", "name": "Opus 5.5"}])
        self.assertEqual(self.ask("codex", CODEX), [{"id": "gpt-6.1-sol", "name": "GPT-6.1 Sol"}])
        self.assertEqual(self.ask("antigravity", ANTIGRAVITY), [{"id": "gemini-helium-high", "name": "gemini-helium-high"}])
        self.assertLess(time.monotonic() - started, 15, "does not wait for the client to end")

    def test_claude_displays_resolved_version_but_saves_alias(self):
        script = CLAUDE.replace('"displayName": "Opus 5.5"', '"displayName":"Opus","resolvedModel":"claude-opus-5-6"')
        self.assertEqual(self.ask("claude", script), [{"id":"opus", "name":"Opus (claude-opus-5-6)"}])

    def test_a_client_that_fails_or_hangs_gives_no_models(self):
        self.assertEqual(self.ask("claude", "sys.exit(1)"), [])
        self.assertEqual(source.client_models("codex", "/missing/codex"), [])
        with patch.object(source, "TIMEOUT", 1):
            self.assertEqual(self.ask("codex", "time.sleep(60)"), [])

    def test_connections_keeps_a_list_and_asks_again_after_a_failure(self):
        connections = Mock(model_lists={})
        with patch("connections.executable", return_value="/bin/claude"), \
                patch("connections.client_models", side_effect=[[], [{"id": "opus", "name": "Opus"}]]) as ask:
            self.assertEqual(Connections.models(connections, "claude"), {"models": []})
            for _ in range(2):
                self.assertEqual(Connections.models(connections, "claude"), {"models": [{"id": "opus", "name": "Opus"}]})
            self.assertEqual(ask.call_count, 2)
        with self.assertRaises(ValueError):
            Connections.models(connections, "blender")


if __name__ == "__main__":
    unittest.main()
