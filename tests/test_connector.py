"""Exercise multi-project routing with isolated local client configuration."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
import subprocess
import sys
from pathlib import Path
import tempfile
import threading
import tomllib
import unittest
from unittest.mock import patch

from agent_bridge import ProjectBridge
from config import Config
from server import build_server


class ConnectorTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        env = patch.dict(os.environ, XDG_DATA_HOME=str(self.root/"home"))
        env.start()
        self.addCleanup(env.stop)

    def serve(self, name):
        project = self.root/name
        project.mkdir(exist_ok=True)
        httpd = build_server(Config(None,{"name":name},base=project),port=0,workspace=self.root/(name+"-db"),watch=False)
        thread = threading.Thread(target=httpd.serve_forever,daemon=True)
        thread.start()
        state = httpd.RequestHandlerClass.state
        def close():
            httpd.shutdown()
            thread.join(3)
            httpd.server_close()
            state.jobs.close()
        self.addCleanup(close)
        return state.connections,close

    def test_manual_launch_reuses_live_workspace_without_republishing_endpoints(self):
        instance, _ = self.serve("knight")
        for client in ("codex", "claude"):
            instance.handle(client, "connect", {"automatic": False, "shared": True})
        command = [sys.executable, "-I", str(Path(__file__).resolve().parents[1] / "server.py"),
                   str(self.root / "knight"), "--workspace", str(self.root / "knight-db"), "--port", "0"]
        result = subprocess.run(command, timeout=10, capture_output=True, text=True, check=True)
        self.assertIn(instance.endpoint + "/?tab=board", result.stdout)
        for client in ("codex", "claude"):
            self.assertEqual(instance._load(client)["endpoint"], instance.endpoint)
            bridge = ProjectBridge(instance.shared / client)
            self.assertEqual(bridge.call("hello", {})["project"], instance.name)

    def test_concurrent_cold_start_uses_one_server(self):
        instance, close = self.serve("cold")
        clients = ("codex", "claude")
        for client in clients:
            instance.handle(client, "connect", {"automatic": False, "shared": True})
        close()
        bridges = [ProjectBridge(instance.shared / client) for client in clients]
        launch = subprocess.Popen
        processes = []

        def start(*args, **kwargs):
            child = launch(*args, **kwargs)
            processes.append(child)
            return child

        try:
            with patch("agent_bridge.subprocess.Popen", side_effect=start), ThreadPoolExecutor(2) as pool:
                results = list(pool.map(lambda bridge: bridge.call("hello", {}), bridges))
            self.assertEqual([r["project"] for r in results], [instance.name] * 2)
            self.assertEqual(len(processes), 1)
            self.assertEqual(instance._load("codex")["endpoint"], instance._load("claude")["endpoint"])
        finally:
            for process in processes:
                process.terminate()
                process.wait(timeout=10)

    def test_multiple_projects_and_restart(self):
        a,close = self.serve("bridge")
        b,_ = self.serve("tower")
        for c in (a,b):
            result = c.handle("codex","connect",{"automatic":False,"shared":True})
            args = tomllib.loads(result["config"])["mcp_servers"]["hoard"]["args"]
            self.assertNotIn(c._load("codex")["token"],result["config"])
        bridge = ProjectBridge(args[-1])
        self.assertEqual(len(bridge.call("projects",{})["projects"]),2)
        with self.assertRaisesRegex(ValueError,"Choose"):
            bridge.call("list",{})
        bridge.call("select",{"project":a.name})
        with patch.object(a, "handle", wraps=a.handle) as handler:
            self.assertEqual(bridge.call("hello",{})["project"],a.name)
            for call in handler.call_args_list:
                self.assertNotIn("token",call.args[2])
                self.assertIn("signature",call.args[2])
            with self.assertRaisesRegex(ValueError,"already received"):
                a.handle(*handler.call_args.args)
        close()
        with patch("agent_bridge.subprocess.Popen",side_effect=lambda *a,**kw:self.serve("bridge") and None) as launch:
            self.assertEqual(bridge.call("hello",{})["queued"],0)
            self.assertIn("--workspace",launch.call_args.args[0])
            self.assertNotIn("--open", launch.call_args.args[0])
        b.handle("codex","disconnect",{})
        self.assertEqual(len(bridge.projects()),1)

    def test_single_registration_and_legacy_opt_in(self):
        a,_ = self.serve("bridge")
        b,_ = self.serve("tower")
        with patch("connections.executable",return_value="/fake/client"), patch("connections.subprocess.run") as run:
            for c in (a,b):
                c.handle("claude","connect",{"automatic":True,"shared":True})
            self.assertEqual(run.call_count,1)
            self.assertIn("hoard",run.call_args.args[0])
            a.handle("claude","disconnect",{})
            self.assertEqual(run.call_count,1)
            a.handle("codex","connect",{"automatic":True})
            a.handle("codex","share",{})
            self.assertTrue(a._load("codex")["legacy"])
            a.handle("codex","remove-legacy",{})
            self.assertIn(a.name,run.call_args.args[0])

    def draft_job(self, **options):
        from uuid import uuid4
        import parts
        client, _ = self.serve("studio")
        config = client.handle("codex","connect",{"automatic":False,"shared":True})
        bridge = ProjectBridge(tomllib.loads(config["config"])["mcp_servers"]["hoard"]["args"][-1])
        job = client.jobs.handle("POST","/api/jobs",dict(board="prop", stage="Geometry", agent="codex",
            request="Refine the deck", requestId=uuid4().hex, **options))
        path = self.root/"studio"/"deck.glb"
        path.write_bytes(parts.build_glb(dict(format=parts.FORMAT, parts=[dict(name="Deck", size=[6,2,.4])])))
        return client, bridge, dict(job_id=job["id"]), path

    def test_scoped_submission(self):
        client, bridge, args, path = self.draft_job(reviewTokenBudget=300)
        with self.assertRaisesRegex(ValueError,"Claim"):
            bridge.call("file",dict(args,path=path.name))
        brief = bridge.call("claim",args)
        other = self.root/"private.glb"
        other.write_bytes(b"private")
        (path.parent/"link.glb").symlink_to(other)
        for invalid in [str(other), "../private.glb", "link.glb", "missing.glb", "keys.json"]:
            with self.assertRaises(ValueError):
                bridge.call("file",dict(args,path=invalid))
        staged = Path(brief["outputDirectory"])/path.name
        staged.write_bytes(path.read_bytes())
        for count in (None,300,-1):
            with self.assertRaisesRegex(ValueError,"token"):
                bridge.call("review",dict(args,path=path.name,tokens_used=count))
        client.jobs.blender = None
        review = bridge.call("review",dict(args,path=path.name,tokens_used=10))
        self.assertIn("Waiting",review["message"])
        result = bridge.call("file",dict(args,path=str(staged)))
        self.assertEqual(result["review"]["sha256"],result["sha256"])

    def test_blender_review_and_correction(self):
        import base64
        import parts
        client, bridge, args, path = self.draft_job()
        if not client.jobs.blender:
            self.skipTest("Requires Blender")
        bridge.call("claim",args)
        for width in (2,3):
            path.write_bytes(parts.build_glb(dict(format=parts.FORMAT, parts=[dict(name="Deck",size=[6,width,.4])])))
            review = bridge.call("review",dict(args,path=path.name))
            self.assertEqual(review["stats"]["triangles"],12)
            self.assertEqual(len(review["views"]),4)
            with self.assertRaisesRegex(ValueError,"inspect"):
                bridge.call("file",dict(args,path=path.name))
            for view in review["views"]:
                response = bridge.respond(dict(jsonrpc="2.0",id=1,method="tools/call",params=dict(name="get_picture",arguments=dict(args,view=view))))
                image = response["content"][0]
                self.assertEqual(image["type"],"image")
                self.assertTrue(base64.b64decode(image["data"]).startswith(b"\x89PNG"))
        with self.assertRaisesRegex(ValueError,"limit"):
            bridge.call("review",dict(args,path=path.name))
        result = bridge.call("file",dict(args,path=path.name))
        self.assertEqual(client.jobs.workspace.draft(result["url"].split("/")[-1]).read_bytes(),path.read_bytes())
        self.assertEqual(client.jobs.handle("GET","/api/jobs/"+args["job_id"])["status"],"ready")
