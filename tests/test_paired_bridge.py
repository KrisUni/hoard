import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "agent_bridge.py"
TOKEN = "stub-pairing-token"
JOB_ID = "a" * 32
THREAD_ID = "aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa"


@contextmanager
def stub_board():
    calls = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            calls.append((self.path, request))
            payload = {"error": "Pairing revoked."} if request["token"] != TOKEN else {"op": request["op"]}
            response = json.dumps(payload).encode()
            self.send_response(403 if "error" in payload else 200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(response)))
            self.end_headers()
            self.wfile.write(response)

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}", calls
        finally:
            server.shutdown()
            thread.join()


class PairedBridgeTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.config = Path(directory.name) / "codex.json"

    def write_config(self, endpoint, token=TOKEN):
        self.config.write_text(json.dumps({"endpoint": endpoint, "client": "codex", "token": token}), encoding="utf-8")

    def start_bridge(self):
        process = subprocess.Popen([sys.executable, str(SCRIPT), "--connection", str(self.config)],
                                   env={**os.environ,"CODEX_THREAD_ID":THREAD_ID},
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

        def stop():
            process.stdin.close()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
            finally:
                process.stdout.close()

        self.addCleanup(stop)

        def exchange(method, **params):
            request = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
            process.stdin.write(json.dumps(request) + "\n")
            process.stdin.flush()
            return json.loads(process.stdout.readline())

        return exchange

    def test_workspace_tools_route_with_job_ids(self):
        with stub_board() as (endpoint, calls):
            self.write_config(endpoint)
            exchange = self.start_bridge()
            self.assertEqual(exchange("initialize", protocolVersion="2025-03-26")["result"]["protocolVersion"], "2025-03-26")
            self.assertEqual(calls[0][1]["op"], "hello")
            tools = {tool["name"]: tool["inputSchema"]["required"] for tool in exchange("tools/list")["result"]["tools"]}
            self.assertEqual(tools, {
                "submit_draft": ["job_id","path"], "review_draft": ["job_id","path"], "get_picture": ["job_id"],
                "show_in_hoard": ["board","stage","card"], "command_status": ["request_id"],
                "publish_preview": ["job_id"],
                "create_board": ["request_id","title"],
                "ensure_workflow": ["board","revision","stage","card","revision_id","mode"],
                "get_run": ["job_id"], "save_checkpoint": ["job_id", "path"], "stop_run": ["job_id"],
                "get_card_picture": ["board", "gate", "card", "revision_id"],
                "inspect_proposals": [], "post_proposal": ["name", "action", "request_id"],
                "inspect_gates": [], "gate_command": ["board","revision","request_id","action"],
                "edit_board": ["board","revision","request_id","changes"],
                "check_connection": [], "list_jobs": [], "get_brief": ["job_id"],
                "read_input": ["job_id", "index"], "claim_job": ["job_id"],
                "submit_result": ["job_id", "name", "data"], "finish_job": ["job_id"],
            })
            self.assertEqual(exchange("tools/call", name="get_brief")["error"]["code"], -32602)
            operations = [
                ("inspect_proposals", "inspect_proposals", {"since": 3}),
                ("post_proposal", "post_proposal", {"name":"room", "action":"post", "request_id":"one"}),
                ("check_connection", "hello", {}), ("list_jobs", "list", {}),
                ("get_brief", "brief", {"job_id": JOB_ID}),
                ("read_input", "read", {"job_id": JOB_ID, "index": 2, "offset": 4}),
                ("claim_job", "claim", {"job_id": JOB_ID}),
                ("submit_result", "submit", {"job_id": JOB_ID, "name": "draft.txt", "data": "aGk="}),
                ("finish_job", "finish", {"job_id": JOB_ID}),
            ]
            for name, operation, arguments in operations:
                response = exchange("tools/call", name=name, arguments=arguments)
                self.assertEqual(json.loads(response["result"]["content"][0]["text"]), {"op": operation})
            worker = calls[0][1]["worker"]
            self.assertTrue(worker)
            expected_operations = [("hello", {})] + [(operation, args) for _, operation, args in operations]
            expected_operations[2][1]["_posting_session"] = THREAD_ID
            self.assertEqual(calls, [
                ("/api/connections/codex/bridge", {**args, "op": operation, "worker": worker, "token": TOKEN})
                for operation, args in expected_operations
            ])

    def test_offline_start_port_change_and_revocation(self):
        with socket.socket() as offline:
            offline.bind(("127.0.0.1", 0))
            self.write_config(f"http://127.0.0.1:{offline.getsockname()[1]}")
            exchange = self.start_bridge()
            self.assertEqual(exchange("initialize")["result"]["serverInfo"]["name"], "hoard")
            self.assertTrue(exchange("tools/call", name="check_connection")["result"]["isError"])

        with stub_board() as (first_endpoint, first_calls), stub_board() as (second_endpoint, second_calls):
            self.write_config(first_endpoint)
            self.assertNotIn("isError", exchange("tools/call", name="list_jobs")["result"])
            self.write_config(second_endpoint)
            self.assertNotIn("isError", exchange("tools/call", name="list_jobs")["result"])
            self.assertEqual(first_calls, second_calls)
            self.assertEqual(len(second_calls), 1)
            self.write_config(second_endpoint, token="replacement-token")
            result = exchange("tools/call", name="list_jobs")["result"]
            self.assertTrue(result["isError"])
            self.assertIn("pairing changed", result["content"][0]["text"])
            self.assertEqual(len(second_calls), 1)
            restarted = self.start_bridge()
            self.assertIn("result", restarted("initialize"))
            result = restarted("tools/call", name="check_connection")["result"]
            self.assertTrue(result["isError"])
            self.assertEqual(result["content"][0]["text"], "Pairing revoked.")


if __name__ == "__main__":
    unittest.main()
