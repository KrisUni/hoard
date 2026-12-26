"""Regression tests for the draft queue and its one-job MCP boundary."""

from base64 import b64decode, b64encode
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.request import Request, urlopen
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from agent_bridge import Bridge
from config import Config
from jobs import Jobs, MAX_CHUNK
from progress import Progress
import server
from workspace import Workspace


def token():
    return uuid4().hex


def brief(**overrides):
    return {"board": "archtree", "stage": "Whitebox", "revision": "bell-tower",
            "request": "Widen the crossing. Keep both landings fixed.",
            "requestId": token(), **overrides}


def file_bytes(data=b"editable draft"):
    return {"name": "Crossing.blend", "data": b64encode(data).decode()}


class JobQueueTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.workspace = Workspace(self.root)
        self.source = b"reference" * MAX_CHUNK
        self.jobs = Jobs(self.root, self.workspace, read_input=lambda _: self.source, start_worker=False)
        self.addCleanup(self.jobs.close)

    def call(self, job, action, body=None):
        return self.jobs.handle("POST", f"/api/jobs/{job['id']}/{action}", body or {})

    def test_resolving_a_lost_launch_fences_late_arrivals(self):
        missing = brief()
        lookup = lambda request: self.call({"id": request["requestId"]}, "resolve-launch")
        self.assertEqual(lookup(missing)["status"], "missing")
        self.assertEqual(lookup(missing)["status"], "missing")
        with self.assertRaisesRegex(ValueError, "confirmed missing"):
            self.jobs.handle("POST", "/api/jobs", missing)
        accepted = brief()
        created = self.jobs.handle("POST", "/api/jobs", accepted)
        self.assertEqual(lookup(accepted), created)
        self.assertEqual(self.jobs.handle("POST", "/api/jobs", accepted), created)

    def test_spatial_review_data_travels_complete_and_attachments_must_be_available(self):
        document = {"format": "hoard-spatial-review-v1", "axes": "z-up", "units": "metres",
                    "transforms": [{"object": f"Object_{i}"} for i in range(120)]}
        data = json.dumps(document).encode()
        stored = self.workspace.upload("Bridge-spatial-review.json", data)
        model = self.workspace.upload("bridge.glb", b"glTF model")
        job = self.jobs.handle("POST", "/api/jobs", brief(inputs=[
            {"name": "Bridge", "url": model["url"], "role": "spatial-attachment"},
            {"name": "Bridge-spatial-review.json", "url": stored["url"], "role": "spatial-data"},
        ]))
        record = job["inputs"][1]
        self.assertEqual(record["role"], "spatial-data")
        self.assertEqual(record["sha256"], sha256(data).hexdigest())
        self.assertEqual(json.loads(self.workspace.draft(record["draft"]).read_bytes()), document)
        # A model that cannot be shared refuses the job before it is queued.
        with self.assertRaisesRegex(ValueError, "could not be shared"):
            self.jobs.handle("POST", "/api/jobs", brief(inputs=[
                {"name": "Missing", "url": "/drafts/" + "a" * 64 + ".glb", "role": "spatial-attachment"}]))
        with self.assertRaisesRegex(ValueError, "JSON file"):
            self.jobs.handle("POST", "/api/jobs", brief(inputs=[{"name": "x", "url": model["url"], "role": "spatial-data"}]))
        for bad in (b"not json", b"[1, 2]", b"\xff\xfe"):
            with self.assertRaisesRegex(ValueError, "JSON"):
                self.workspace.upload("review.json", bad)

    def test_size_limits_a_job_and_background_files_are_left_out_first(self):
        def upload(name, size=10):
            return {"name": name, "url": self.workspace.upload(name + ".png", name.encode().ljust(size, b"."))["url"]}

        def create(*inputs):
            return self.jobs.handle("POST", "/api/jobs", brief(inputs=list(inputs)))["inputs"]

        self.assertFalse(any(item.get("unavailable") for item in create(*(upload(f"ref{i}") for i in range(30)))))
        near, large, small = (dict(upload(name, size), background=True) for name, size in (("near", 10), ("large", 60), ("small", 10)))
        clip = upload("clip", 40)
        with patch("jobs.MAX_SHARED_BYTES", 80):
            # The requested clip comes last and still gets its place. A small background file can use what is left.
            kept = create(near, large, small, clip)
            self.assertEqual([item["name"] for item in kept if item["sha256"]], ["near", "small", "clip"])
            self.assertEqual([item["index"] for item in kept], [0, 1, 2, 3])
            self.assertIn("Left out", kept[1]["unavailable"])
            self.assertTrue(kept[1]["textOnly"])
            with self.assertRaisesRegex(ValueError, "at most 128 MiB"):
                create(clip, upload("walk", 41))
        # A background file that is gone does not stop the job either.
        gone = create(clip, {"name": "Gone", "url": "/drafts/" + "a" * 64 + ".glb", "background": True})[1]
        self.assertEqual((gone["textOnly"], gone["unavailable"]), (True, "The shared file is unavailable."))
        with patch("jobs.MAX_JOB_INPUTS", 2):
            self.assertEqual([bool(item["sha256"]) for item in create(near, small, clip)], [True, False, True])
            with self.assertRaisesRegex(ValueError, "up to 2 files"):
                create(clip, upload("a"), upload("b"))
        self.assertEqual(len(self.jobs.handle("GET", "/api/jobs")["jobs"]), 4)

    def test_a_left_out_library_file_is_not_kept_with_the_job(self):
        with patch("jobs.MAX_SHARED_BYTES", len(self.source)):
            job = self.jobs.handle("POST", "/api/jobs", brief(inputs=[
                {"name": "Old", "url": "/thumb/old.png", "background": True}, {"name": "New", "url": "/thumb/new.png"}]))
        self.assertEqual([path.name for path in (self.root / "jobs" / job["id"] / "inputs").iterdir()], ["1"])

    def test_a_message_reaches_only_a_listening_run_and_stays_with_its_prompt(self):
        job = self.jobs.handle("POST", "/api/jobs", brief())
        with self.assertRaisesRegex(ValueError, "no longer take messages"):
            self.call(job, "message", {"text": "Wider."})
        progress = self.jobs._progress[job["id"]] = Progress()
        progress.start("Build the bridge.")
        for text in (None, "  ", "x" * 4001):
            with self.assertRaisesRegex(ValueError, "up to 4,000 characters"):
                self.call(job, "message", {"text": text})
        sent = self.call(job, "message", {"text": " Wider. "})
        self.assertTrue(sent["listening"])
        self.assertEqual([(line["text"], line["waiting"]) for line in sent["lines"]], [("Wider.", True)])
        self.assertEqual(self.jobs.handle("GET", f"/api/jobs/{job['id']}")["messages"], ["Wider."])

    def test_a_run_with_only_a_report_keeps_the_scripts_of_an_unchanged_draft(self):
        digest = sha256(b"model").hexdigest()
        self.jobs._keep_run("maker", b"model", [("build.py", b"size = 1")], "The size is a guess.")
        self.jobs._keep_run("checker", b"model", [], "The size is right.")
        # The script names the job that made it, because running it again needs that job's inputs.
        self.assertEqual(self.jobs._scripts(digest), {"job": "maker", "edited": False, "files": {"build.py": "size = 1"},
                                                      "report": "The size is right."})
        self.jobs._keep_run("rebuilder", b"model", [("build.py", b"size = 1.0")])
        self.assertEqual(self.jobs._scripts(digest), {"job": "rebuilder", "edited": False, "files": {"build.py": "size = 1.0"}})

    def test_token_counts_survive_job_completion_but_are_not_copied_to_retries(self):
        job = self.jobs.handle("POST", "/api/jobs", brief())
        progress = self.jobs._progress[job["id"]] = Progress()
        progress.feed(b'{"type":"result","usage":{"input_tokens":42,"output_tokens":7}}\n')
        with self.jobs._connect(write=True) as db:
            self.jobs._state(db, job, "working")
        self.assertEqual(self.jobs.handle("GET", "/api/jobs")["jobs"][0]["tokens"], progress.tokens())
        self.call(job, "cancel")
        self.jobs._progress.clear()
        stored = self.jobs.handle("GET", "/api/jobs/" + job["id"])
        self.assertEqual(stored["tokens"], progress.tokens())
        self.assertNotIn("tokens", self.call(job, "retry", {"requestId": token()}))

    def test_route_is_kept_for_results_and_retries(self):
        route = {"lane": "branch-1", "laneName": "A · Wide", "card": "deckA", "cardName": "Deck",
                 "revision": "a1", "notes": ["widen"], "globalNotes": ["all"]}
        job = self.jobs.handle("POST", "/api/jobs", brief(route=route))
        self.assertEqual(job["route"], route)
        restart = Jobs(self.root, Workspace(self.root), start_worker=False)
        self.addCleanup(restart.close)
        stored = restart.handle("GET", f"/api/jobs/{job['id']}", {})
        self.assertEqual(stored["route"], route, "the lane survives a restart")
        self.call(job, "cancel")
        retry = self.call(job, "retry", {"requestId": token()})
        self.assertEqual(retry["route"], route, "a retry returns to the same lane")
        self.assertEqual(self.jobs.handle("POST", "/api/jobs", brief())["route"], {})
        with self.assertRaisesRegex(ValueError, "route"):
            self.jobs.handle("POST", "/api/jobs", brief(route="lane A"))

    def test_persistence_idempotency_and_manual_result(self):
        request = brief()
        with ThreadPoolExecutor(max_workers=4) as executor:
            jobs = list(executor.map(lambda _: self.jobs.handle("POST", "/api/jobs", request), range(6)))
        self.assertEqual(len({job["id"] for job in jobs}), 1)
        self.assertEqual(len({job["bridgeKey"] for job in jobs}), 1)
        job = jobs[0]
        with self.assertRaisesRegex(ValueError, "different brief"):
            self.jobs.handle("POST", "/api/jobs", {**request, "request": "Different"})
        result = self.call(job, "result", file_bytes())
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["results"], self.call(job, "result", file_bytes())["results"])
        saved = result["results"][0]
        self.assertEqual(self.workspace.draft(saved["url"].split("/")[-1]).read_bytes(), b"editable draft")
        restart = Jobs(self.root, Workspace(self.root), start_worker=False)
        self.assertEqual(restart.handle("GET", "/api/jobs")["jobs"], [result])
        self.assertEqual(self.workspace.load("boards"), {"revision": 0, "data": {}})

    def test_bridge_scope_cancel_and_late_results(self):
        job = self.jobs.handle("POST", "/api/jobs", brief(maxVariants=2))
        other = self.jobs.handle("POST", "/api/jobs", brief(stage="Build"))
        worker = token()
        bridge = {"key": job["bridgeKey"], "worker": worker}
        with self.assertRaisesRegex(ValueError, "does not grant access"):
            self.call(other, "bridge", {**bridge, "op": "brief"})
        with self.assertRaisesRegex(ValueError, "Claim"):
            self.call(job, "bridge", {**bridge, "op": "submit", **file_bytes()})
        scoped = self.call(job, "bridge", {**bridge, "op": "claim"})
        self.assertEqual(scoped["status"], "working")
        self.assertNotIn("bridgeKey", scoped)
        self.assertEqual(self.call(job, "bridge", {**bridge, "op": "claim"}), scoped)
        with self.assertRaisesRegex(ValueError, "already been claimed"):
            self.call(job, "bridge", {**bridge, "worker": token(), "op": "claim"})
        with self.assertRaisesRegex(ValueError, "Unknown"):
            self.call(job, "bridge", {**bridge, "op": "publish"})
        first = self.call(job, "bridge", {**bridge, "op": "submit", **file_bytes()})
        self.assertFalse(first["earlier"])
        cancelled = self.call(job, "cancel")
        self.assertEqual(cancelled["status"], "cancelled")
        late = self.call(job, "bridge", {**bridge, "op": "submit", **file_bytes(b"late draft")})
        self.assertTrue(late["earlier"])
        stored = self.jobs.handle("GET", f"/api/jobs/{job['id']}")
        self.assertEqual(stored["status"], "cancelled")
        self.assertEqual(stored["results"], [first, late])
        with self.assertRaisesRegex(ValueError, "result limit"):
            self.call(job, "result", file_bytes(b"extra draft"))
        self.assertEqual(self.workspace.load("boards")["revision"], 0)

    def test_selected_input_snapshot_and_retry(self):
        old = self.source
        artifact = self.workspace.upload("Old crossing.blend", b"selected version")
        pins = [{"boardId": "archtree", "stage": "concept", "cardId": "tower", "revisionId": "tower-v2"}]
        job = self.jobs.handle("POST", "/api/jobs", brief(dependencies=pins, inputs=[
            {"name": "Reference", "url": "/thumb/fixture/reference.png?s=256"},
            {"name": artifact["name"], "url": artifact["url"]},
        ]))
        self.source = b"new source contents"
        self.call(job, "cancel")
        retry = self.call(job, "retry", {"requestId": token()})
        self.assertEqual(retry["parent"], job["id"])
        self.assertEqual(retry["inputs"], job["inputs"])
        self.assertEqual(retry["dependencies"], pins)
        bridge = {"key": retry["bridgeKey"], "worker": token()}
        data = self.call(retry, "bridge", {**bridge, "op": "read", "index": 0})
        self.assertEqual(data["sha256"], sha256(old).hexdigest())
        self.assertEqual(data["nextOffset"], MAX_CHUNK)
        self.assertEqual(b64decode(data["data"]), old[:MAX_CHUNK])
        data = self.call(retry, "bridge", {**bridge, "op": "read", "index": 1})
        self.assertEqual(b64decode(data["data"]), b"selected version")
        for url in ("file:///tmp/private", "//otherhost/thumb/id", "/thumb/../private", "/file/%2e%2e/private"):
            with self.subTest(url=url), self.assertRaisesRegex(ValueError, "local asset routes"):
                self.jobs.handle("POST", "/api/jobs", brief(inputs=[{"name": "Invalid", "url": url}]))
        with self.assertRaisesRegex(ValueError, "input index"):
            self.call(retry, "bridge", {**bridge, "op": "read", "index": -1, "path": str(self.root)})

    def test_spatial_brief_is_reviewable_after_manual_result_and_preserves_input_origin(self):
        self.source = b"\x89PNG\r\n\x1a\noriginal image"
        attached = self.workspace.upload("annotated.png", b"annotated image")
        context = "Spatial brief\nPin a note at (40%, 30%)."
        job = self.jobs.handle("POST", "/api/jobs", brief(context=context, inputs=[
            {"name": "Original", "url": "/file/fixture.png", "role": "spatial-original"},
            {"name": "annotated.png", "url": attached["url"], "role": "spatial-attachment"},
        ]))
        old_source = self.source
        self.source = b"new content at the original location"
        self.call(job, "cancel")
        retry = self.call(job, "retry", {"requestId": token()})
        draft = self.call(retry, "result", {"name": "Updated.png", "data": b64encode(b"draft").decode()})
        self.assertEqual(draft["status"], "ready")
        self.assertEqual(draft["context"], context)
        self.assertEqual(draft["inputOrigin"], job["id"])
        self.assertEqual(draft["inputs"][0]["role"], "spatial-original")
        self.assertEqual(draft["inputs"][0]["mediaType"], "image/png")
        self.assertEqual(b64decode(self.call(draft, "input", {"index": 0})["data"]), old_source)
        self.assertEqual(b64decode(self.call(draft, "input", {"index": 1})["data"]), b"annotated image")

    def test_rejects_spatial_brief_if_an_attachment_cannot_be_snapshotted(self):
        body = brief(inputs=[
            {"name": "Original", "url": "/file/fixture.png", "role": "spatial-original"},
            {"name": "annotated.png", "url": f"/drafts/{'a' * 64}.png", "role": "spatial-attachment"},
        ])
        with self.assertRaisesRegex(ValueError, "annotated.png could not be shared"):
            self.jobs.handle("POST", "/api/jobs", body)
        self.assertFalse((self.jobs.root / body["requestId"]).exists())
        self.assertEqual(self.jobs.handle("GET", "/api/jobs")["jobs"], [])

    def test_recover_interrupted_recipe_without_starting_again(self):
        self.jobs.blender = "blender"
        job = self.jobs.handle("POST", "/api/jobs", brief(kind="blender"))
        self.assertEqual(self.jobs._claim_local()["id"], job["id"])
        self.assertIsNone(self.jobs._claim_local())
        restart = Jobs(self.root, self.workspace, start_worker=False)
        restart._recover()
        restored = restart.handle("GET", f"/api/jobs/{job['id']}")
        self.assertEqual(restored["status"], "failed")
        self.assertIsNone(restart._claim_local())


class MCPIntegrationTest(unittest.TestCase):
    def test_stdio_copy_and_return_draft_against_local_server(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            source = directory / "source"
            source.mkdir()
            cfg = Config(None, {"name": "Bridge fixture"}, base=source)
            httpd = server.build_server(cfg, port=0, workspace=directory / "hoard", watch=False)
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:
                self.exercise_bridge(httpd)
            finally:
                httpd.shutdown()
                httpd.server_close()
                thread.join(timeout=5)
                httpd.RequestHandlerClass.state.jobs.close()

    def exercise_bridge(self, httpd):
        endpoint = f"http://127.0.0.1:{httpd.server_port}"
        request = Request(endpoint + "/api/jobs", data=json.dumps(brief()).encode(),
                          headers={"Content-Type": "application/json"})
        with urlopen(request, timeout=5) as response:
            job = json.load(response)
        script = Path(__file__).resolve().parents[1] / "agent_bridge.py"
        messages = [
            ("initialize", {"protocolVersion": "2025-03-26"}),
            ("tools/list", {}),
            ("tools/call", {"name": "get_brief"}),
            ("tools/call", {"name": "claim_job"}),
            ("tools/call", {"name": "submit_result", "arguments": file_bytes()}),
        ]
        lines = "\n".join(json.dumps({"jsonrpc": "2.0", "id": index, "method": method, "params": params})
                          for index, (method, params) in enumerate(messages)) + "\n"
        run = subprocess.run([sys.executable, str(script), "--endpoint", endpoint, "--job", job["id"],
                              f"--key={job['bridgeKey']}"], input=lines, text=True, capture_output=True,
                             timeout=10, check=True)
        replies = [json.loads(line)["result"] for line in run.stdout.splitlines()]
        self.assertEqual(replies[0]["protocolVersion"], "2025-03-26")
        self.assertEqual({tool["name"] for tool in replies[1]["tools"]},
                         {"get_brief", "read_input", "claim_job", "submit_result", "finish_job"})
        self.assertEqual(json.loads(replies[2]["content"][0]["text"])["request"], job["request"])
        self.assertEqual(json.loads(replies[3]["content"][0]["text"])["status"], "working")
        result = json.loads(replies[4]["content"][0]["text"])
        with urlopen(endpoint + result["url"], timeout=5) as draft:
            self.assertEqual(draft.read(), b"editable draft")
        with self.assertRaisesRegex(ValueError, "endpoint"):
            Bridge("https://other.invalid:8765", job["id"], job["bridgeKey"])


if __name__ == "__main__":
    unittest.main()
