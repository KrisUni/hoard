from pathlib import Path
import tempfile
import unittest
from uuid import uuid4
from zipfile import ZipFile

from jobs import Jobs
from workspace import Workspace
from workspace_backup import export_workspace, bring_back
from test_model_writer import panel


class TransferTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.path = self.root/"laptop"
        self.original = Workspace(self.path)
        self.zip = self.root/"out.zip"

    def test_round_trip_with_two_versions_and_divergence(self):
        first = self.original.upload("banner.glb",panel(self.root/"banner.glb"))
        self.original.upload("review.json",b'{"version":1}')
        board = dict(id="banner",control="claude",cards=[dict(revisions=[first])],approvals=[dict(id="approved")])
        self.original.save("boards",0,{"boards":[board]})
        (self.path/"connections").mkdir()
        (self.path/"connections"/"claude.json").write_text("private")
        export_workspace(self.path,self.zip,portable=True)
        with ZipFile(self.zip) as bundle:
            self.assertFalse(any("connections" in item for item in bundle.namelist()))
        other = Workspace(self.root/"studio")
        imported = Workspace(bring_back(other.root,self.zip)["workspace"])
        copy = imported.load("boards")
        target = copy["data"]["boards"][0]
        self.assertNotIn("control",target)
        self.assertEqual(imported.draft(first["url"][8:]).read_bytes(),(self.root/"banner.glb").read_bytes())
        target["cards"][0]["revisions"].append(dict(name="second"))
        imported.save("boards",copy["revision"],copy["data"])
        back = self.root/"return.zip"
        export_workspace(imported.root,back,portable=True)
        self.assertFalse(bring_back(self.path,back)["diverged"])
        board["title"]="Laptop edit"
        self.original.save("boards",1,dict(boards=[board]))
        result=bring_back(self.path,back)
        self.assertTrue(result["diverged"])
        returned=Workspace(result["workspace"]).load("boards")["data"]["boards"][0]
        self.assertEqual(len(returned["cards"][0]["revisions"]),2)
        self.assertEqual(returned["approvals"],board["approvals"])
        self.assertEqual(self.original.load("boards")["data"]["boards"][0],board)

    def test_active_job_and_bridge_key(self):
        jobs=Jobs(self.path,self.original,start_worker=False)
        self.addCleanup(jobs.close)
        job=jobs.handle("POST","/api/jobs",dict(board="prop",stage="Geometry",request="Make prop",requestId=uuid4().hex))
        with self.assertRaisesRegex(ValueError,"outstanding"):
            export_workspace(self.path,self.zip,portable=True)
        jobs.handle("POST","/api/jobs/"+job["id"]+"/cancel",{})
        export_workspace(self.path,self.zip,portable=True)
        with ZipFile(self.zip) as archive:
            self.assertNotIn(job["bridgeKey"].encode(),archive.read("jobs/jobs.sqlite3"))
        self.assertTrue(bring_back(self.path,self.zip)["identical"])

