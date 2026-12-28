import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from zipfile import ZipFile

from registry import MIGRATIONS, Registry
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

    def test_upgrade_and_restore_preserve_placements_locks_and_links(self):
        card = {"id": "span", "caption": "Bridge", "revisions": [{"id": "v1"}]}
        board = {"id": "east", "frames": {"build": {"cards": [card]}}}
        before = self.workspace.save("boards", 0, {"boards": [board]})
        # A previous Canvas 1.19 workspace with a renamed asset.
        with self.workspace._connect(write=True) as db:
            db.executescript("\n".join(MIGRATIONS[:3]))
            db.execute("PRAGMA user_version = 3")
            db.execute("INSERT INTO hoard_assets(id, name, type) VALUES ('old', 'East Bridge', 'Prop')")
            db.execute("""INSERT INTO hoard_placements(board_id, stage, card_id, asset_id)
                          VALUES ('east', 'build', 'span', 'old')""")
        store = self.base / "points"
        original = snapshot_workspace(self.root, store)
        registry = Registry(self.workspace)
        registry.sync()
        saved = self.workspace.load("boards")
        self.assertEqual(saved["revision"], before["revision"] + 1)
        self.assertEqual(saved["data"]["boards"][0]["frames"]["build"], board["frames"]["build"])
        registry.add_representation("old", {"role": "unreal", "ref": {"path": "/Game/Archtree/Bridge"}})
        registry.set_lock("old", {"locked": True})
        upgraded = snapshot_workspace(self.root, store)
        restore_workspace(self.base / "after", upgraded["snapshot"])
        restored = Registry(Workspace(self.base / "after"))
        restored.sync()
        found = restored.placement("east", "build", "span")
        self.assertEqual((found["id"], found["name"], found["locked"]), ("old", "East Bridge", True))
        self.assertEqual(found["representations"], ["unreal"])
        restore_workspace(self.base / "rollback", original["snapshot"])
        prior = Workspace(self.base / "rollback", read_only=True)
        self.assertEqual(prior.load("boards"), before)
        with prior._connect() as db:
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0], 3)

    def test_conversion_requires_backup_and_preserves_choice_and_history(self):
        from unittest.mock import patch
        old = dict(id="old", cardId="c", revisionId="v1")
        frame = dict(pick="c", approvalId="old", approvals=[old], passed=old,
                     cards=[dict(id="c",revisionId="v2",revisions=[dict(id="v1"),dict(id="v2")])])
        lost = dict(pick="gone", cards=[])
        data = dict(boards=[dict(id="b", chatApprovals=True, frames=dict(concept=frame, geometry=lost))])
        self.workspace.save("boards",0,data)
        with patch("workspace_backup.snapshot_workspace",side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                Registry(self.workspace)
        self.assertEqual(self.workspace.load("boards")["data"],data)
        Registry(self.workspace)
        with patch("workspace_backup.snapshot_workspace") as backup:
            Registry(self.workspace)
            backup.assert_not_called()
        board = self.workspace.load("boards")["data"]["boards"][0]
        self.assertNotIn("chatApprovals",board)
        converted = board["frames"]["concept"]
        self.assertEqual(converted["approvals"],[old])
        self.assertEqual(converted["pickInfo"],dict(by="legacy",revisionId="v2"))
        self.assertNotIn("approvalId",converted)
        self.assertNotIn("passed",converted)
        self.assertIsNone(board["frames"]["geometry"]["pick"])

    def test_boards_from_before_gates_get_them_and_keep_their_content(self):
        def card(name, **extra):
            return dict(id=name, revisionId=name + "1", revisions=[dict(id=name + "1")], **extra)
        pin = dict(boardId="old", stage="concept", cardId="art", revisionId="art1")
        approval = dict(id="a", cardId="mesh", revisionId="mesh1", dependencies=[pin])
        lane = dict(id="lane", name="Ruined")
        frames = dict(
            concept=dict(cards=[card("art"), dict(id="n", kind="note", text="Keep it open", private=True)], pick="art",
                         pickInfo=dict(revisionId="art1", by="legacy"), evidence={}),
            build=dict(cards=[card("mesh", branch="lane")], branches=[lane], pick="mesh", approvals=[approval],
                       pickInfo=dict(revisionId="mesh1", by="person"), evidence={"mesh1": {"Collision checked": True}}))
        link = dict(id="l", **{"from": dict(stage="concept", cardId="art"), "to": dict(stage="build", cardId="mesh")})
        old = dict(id="old", title="Gate", recipe="location", stage="build", control="", links=[link], frames=frames)
        child = dict(id="child", recipe="encounter", stage="encounter", parent=dict(boardId="old", stage="build", cardId="mesh"),
                     frames=dict(encounter=dict(cards=[card("take")], pick=None, evidence={})))
        # A link that the designer removed from a board with gates must not come back.
        modern = dict(id="new", mode="asset", stage="concept", gates=[dict(id=k, kind=k, label=k) for k in ("concept", "geometry")],
                      frames=dict(concept=dict(cards=[card("art")], pick=None), geometry=dict(cards=[card("mesh")], pick=None,
                                  approvals=[dict(approval, dependencies=[dict(pin, boardId="new")])])))
        before = dict(boards=[old, child, modern])

        for version in (5, 6):  # before and after picks replaced approvals
            with self.subTest(version=version):
                workspace = Workspace(self.base / f"v{version}")
                workspace.save("boards", 0, before)
                with workspace._connect(write=True) as db:
                    db.executescript("\n".join(MIGRATIONS[:version]))
                    db.execute(f"PRAGMA user_version = {version}")
                Registry(workspace)
                after = workspace.load("boards")
                board, inner, untouched = after["data"]["boards"]
                self.assertEqual([(g["id"], g["kind"]) for g in board["gates"]],
                                 [("concept", "concept"), ("whitebox", "whitebox"), ("build", "geometry"),
                                  ("surface", "materials"), ("game", "integration"), ("review", "evidence")])
                self.assertEqual({g["id"] for g in board["gates"]}, set(board["frames"]))
                self.assertEqual({k: board[k] for k in old if k != "frames"}, {k: old[k] for k in old if k != "frames"})
                self.assertEqual(board["frames"]["concept"], frames["concept"])
                mesh = dict(frames["build"]["cards"][0], madeFrom=[pin])
                self.assertEqual(board["frames"]["build"], dict(frames["build"], cards=[mesh]))
                self.assertEqual([g["kind"] for g in inner["gates"]], ["evidence", "integration", "evidence"])
                self.assertEqual((inner["parent"], inner["frames"]["encounter"]), (child["parent"], child["frames"]["encounter"]))
                if version == 6:
                    self.assertEqual(untouched, modern)
                Registry(workspace)
                self.assertEqual(workspace.load("boards"), after)
                point, = (self.base / f"v{version}-before-picks").glob("*.json")
                restore_workspace(self.base / f"back{version}", point)
                self.assertEqual(Workspace(self.base / f"back{version}", read_only=True).load("boards")["data"], before)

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
