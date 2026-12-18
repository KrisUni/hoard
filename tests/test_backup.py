import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from zipfile import ZipFile

from workspace import Workspace
from workspace_backup import audit_workspace, export_workspace, restore_workspace


class WorkspaceBackupTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        self.root = self.base / "workspace"
        self.workspace = Workspace(self.root)

    def write(self, relative, data):
        file = self.root / relative
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(json.dumps(data), encoding="utf-8")
        return file

    def test_backup_restores_sqlite_drafts_job_history_and_legacy_data(self):
        asset, = self.workspace.reconcile([{"id": "pack/bridge.glb", "name": "Bridge", "tab": "assets"}])
        draft = self.workspace.upload("concept.png", b"reference")
        self.workspace.save("boards", 0, {"card": {"asset": asset["uid"], "draft": draft["url"]}})
        self.write("jobs/job-1/brief.json", {"state": "cancelled"})
        self.write("legacy/library_picks.json", [{"id": asset["id"]}])
        self.write("quarantine/actions.json", [{"op": "old destructive request"}])
        self.write("preview-cache/rebuildable.json", {"preview": asset["id"]})
        archive = self.base / "backup.zip"
        restored_root = self.base / "restored"

        active = sqlite3.connect(self.workspace.database)
        self.addCleanup(active.close)
        active.execute("PRAGMA wal_autocheckpoint = 0")
        active.execute("UPDATE documents SET revision = 2 WHERE key = 'boards'")
        active.commit()
        export_workspace(self.root, archive)
        restore_workspace(restored_root, archive)

        restored = Workspace(restored_root, read_only=True)
        self.assertEqual(restored.load("boards")["revision"], 2)
        self.assertEqual(restored.load("boards"), self.workspace.load("boards"))
        self.assertEqual(restored.assets(), [asset])
        self.assertEqual(restored.draft(draft["url"].split("/")[-1]).read_bytes(), b"reference")
        for file in ("jobs/job-1/brief.json", "legacy/library_picks.json", "quarantine/actions.json"):
            self.assertEqual((restored_root / file).read_bytes(), (self.root / file).read_bytes())
        self.assertFalse((restored_root / "preview-cache").exists())
        with self.assertRaises(FileExistsError):
            restore_workspace(restored_root, archive)
        with self.assertRaises(FileExistsError):
            export_workspace(self.root, archive)

    def test_restore_rejects_escaping_paths_and_modified_content(self):
        draft = self.workspace.upload("concept.png", b"reference")
        original = self.base / "backup.zip"
        export_workspace(self.root, original)
        root = self.base / "restored"
        for name, body in (("../outside", b"escape"), (f"drafts/{draft['sha256']}", b"alternate")):
            modified = self.base / "modified.zip"
            with ZipFile(original) as valid, ZipFile(modified, "w") as archive:
                for member in valid.namelist():
                    if member != name:
                        archive.writestr(member, valid.read(member))
                archive.writestr(name, body)
            with self.assertRaises(ValueError):
                restore_workspace(root, modified)
            self.assertFalse(root.exists())
            self.assertFalse((self.base / "outside").exists())

    def test_legacy_audit_reports_resolved_and_unresolved_references(self):
        assets = self.workspace.reconcile([
            {"id": "pack/bridge.glb", "name": "Bridge", "tab": "assets"},
            {"id": "anim:motion/idle.fbx", "name": "Idle", "tab": "anim"},
        ])
        self.workspace.reconcile([])
        files = [
            self.write("legacy/picks.json", [{"path": "motion/idle.fbx"}]),
            self.write("legacy/library_picks.json", [{"id": "pack/bridge.glb"}, {"id": "pack/missing.glb"}]),
            self.write("legacy/lists/shortlist.json", {"clips": [{"path": "motion/idle.fbx"}],
                                                       "items": [{"path": "pack/bridge.glb", "thumbId": "pack/missing.png"}]}),
            self.write("legacy/proposals/bridge/proposal.json", {"options": [{"items": ["pack/bridge.glb"]}]}),
            self.write("legacy/lists/malformed.json", {"items": False}),
        ]
        before = [file.read_bytes() for file in files]
        report = audit_workspace(self.root, self.root / "legacy")
        self.assertEqual(report["files"], 5)
        self.assertEqual(report["references"], 7)
        self.assertEqual(report["resolved"], 5)
        self.assertEqual({mapping["uid"] for mapping in report["mappings"]}, {asset["uid"] for asset in assets})
        self.assertEqual({missing["legacy_id"] for missing in report["unresolved"]}, {"pack/missing.glb", "pack/missing.png"})
        self.assertEqual(len(report["errors"]), 1)
        self.assertEqual([file.read_bytes() for file in files], before)


if __name__ == "__main__":
    unittest.main()
