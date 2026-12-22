"""Exercise multi-project routing with isolated local client configuration."""
import json
import os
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
