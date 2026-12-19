import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from zipfile import ZipFile

from workspace import Workspace
from workspace_backup import audit_workspace, export_workspace, restore_workspace, snapshot_workspace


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

    def test_incremental_points_reuse_bytes_and_keep_independent_inventories(self):
        store = self.base / "backups"
        draft = self.workspace.upload("bridge.glb", b"bridge")
        self.write("connections/claude.json", {"private": True})
        job = self.write("jobs/a/brief.json", {"status": "draft"})
        with sqlite3.connect(self.root / "jobs/jobs.sqlite3") as db:
            db.execute("CREATE TABLE jobs (id TEXT)")
            db.execute("INSERT INTO jobs VALUES ('one')")
        first = snapshot_workspace(self.root, store)
        original = (store / "objects" / draft["sha256"]).stat()
        job.unlink()
        self.workspace.upload("tower.glb", b"tower")
        second = snapshot_workspace(self.root, store)
        self.assertEqual((store / "objects" / draft["sha256"]).stat().st_ino, original.st_ino)
        self.assertEqual(snapshot_workspace(self.root, store)["addedBytes"], 0)
        for name, point in [("before", first), ("after", second)]:
            root = self.base / name
            restore_workspace(root, point["snapshot"])
            self.assertEqual((root / "jobs/a/brief.json").exists(), name == "before")
            self.assertFalse((root / "connections").exists())
            with sqlite3.connect(root / "jobs/jobs.sqlite3") as db:
                self.assertEqual(db.execute("SELECT id FROM jobs").fetchone()[0], "one")
            self.assertEqual(len(list((root / "drafts").iterdir())), 1 if name == "before" else 2)

    def test_concurrent_save_cancels_the_restore_point(self):
        from unittest.mock import patch
        import workspace_backup
        store = self.base / "points"
        publish = workspace_backup._publish

        def concurrent_save(*args):
            self.workspace.save("boards", 0, {"boards": []})
            return publish(*args)

        with patch("workspace_backup._publish", side_effect=concurrent_save):
            with self.assertRaisesRegex(ValueError, "changed during backup"):
                snapshot_workspace(self.root, store)
        self.assertFalse(list(store.glob("*.json")))

    def test_interruption_and_corruption_do_not_publish_partial_data(self):
        from unittest.mock import patch
        store = self.base / "store"
        first = snapshot_workspace(self.root, store)
        draft = self.workspace.upload("tower.glb", b"tower")
        with patch("workspace_backup._copy_hash", side_effect=OSError("interrupted")):
            with self.assertRaises(OSError):
                snapshot_workspace(self.root, store)
        self.assertEqual(len(list(store.glob("*.json"))), 1)
        point = Path(snapshot_workspace(self.root, store)["snapshot"])
        (store / "objects" / draft["sha256"]).write_bytes(b"wrong")
        with self.assertRaises(ValueError):
            restore_workspace(self.base / "bad", point)
        with self.assertRaises(ValueError):
            snapshot_workspace(self.root, store)
        self.assertFalse((self.base / "bad").exists())
        point.write_text("{}")
        with self.assertRaises(ValueError):
            restore_workspace(self.base / "bad", point)
        restore_workspace(self.base / "good", first["snapshot"])
        with self.assertRaises(ValueError):
            snapshot_workspace(self.root, self.root / "jobs" / "store")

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
