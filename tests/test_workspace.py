import concurrent.futures
import tempfile
import unittest
from pathlib import Path

from workspace import Conflict, Workspace


def asset(locator, **facts):
    return {"id": locator, "source": "kit", "name": Path(locator).stem, "tab": "assets", **facts}


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / "workspace"
        self.workspace = Workspace(self.root)

    def test_virtual_edits_and_cards_survive_disconnect_and_rescan(self):
        source = self.root.parent / "kit"
        source.mkdir()
        mesh = source / "bridge.glb"
        mesh.write_bytes(b"bridge model")
        original = asset("kit/bridge.glb", path=str(mesh))
        added, = self.workspace.reconcile([original])
        uid = added["uid"]
        library = {
            "labels": {uid: "Crossing"}, "archived": [uid],
            "collections": [{"id": "kit", "members": [uid]}, {"id": "level", "members": [uid]}],
        }
        boards = {"boards": [{"cards": [{"asset": uid, "caption": "Wide crossing", "x": 1, "y": 2}]}]}
        self.workspace.save("library", 0, library)
        self.workspace.save("boards", 0, boards)

        restarted = Workspace(self.root)
        self.assertEqual(restarted.assets(), [added])
        disconnected, = restarted.reconcile([])
        self.assertTrue(disconnected["offline"])
        self.assertEqual(disconnected["uid"], uid)
        self.assertEqual(restarted.resolve(original["id"]), uid)
        restored, = restarted.reconcile([original])
        self.assertEqual(restored, added)
        self.assertEqual(restarted.load("library"), {"revision": 1, "data": library})
        self.assertEqual(restarted.load("boards"), {"revision": 1, "data": boards})
        self.assertEqual(mesh.read_bytes(), b"bridge model")

    def test_unique_native_id_moves_while_digest_only_requires_relink(self):
        native, manual = self.workspace.reconcile([
            asset("kit/stair.glb", native_id="persistent/a"),
            asset("kit/bridge.glb", digest="identical bytes"),
        ])
        results = self.workspace.reconcile([
            asset("kit/causeway.glb", native_id="persistent/a"),
            asset("kit/stair.glb", native_id="persistent/b"),
            asset("kit/new/bridge.glb", digest="identical bytes"),
        ])
        self.assertEqual(results[0]["uid"], native["uid"])
        self.assertEqual(results[0]["id"], "kit/causeway.glb")
        self.assertEqual(self.workspace.resolve("kit/stair.glb"), native["uid"])
        self.assertEqual(self.workspace.resolve("kit/causeway.glb"), native["uid"])
        self.assertTrue(results[1]["offline"])
        self.assertEqual(results[1]["uid"], manual["uid"])
        other = results[-1]
        self.assertNotEqual(other["uid"], manual["uid"])
        self.assertEqual(results[1]["relinkCandidates"], [other["uid"]])
        self.workspace.relink(manual["uid"], other["uid"])
        final = {item["uid"]: item for item in self.workspace.reconcile([
            asset("kit/new/bridge.glb", digest="identical bytes"),
        ])}
        self.assertEqual(final[manual["uid"]]["id"], other["id"])
        self.assertFalse(final[manual["uid"]]["offline"])
        self.assertEqual(final[other["uid"]]["aliasOf"], manual["uid"])
        self.assertEqual(self.workspace.resolve("kit/bridge.glb"), manual["uid"])
        self.assertEqual(self.workspace.resolve("kit/new/bridge.glb"), manual["uid"])

    def test_duplicated_native_id_does_not_merge_new_candidates(self):
        original, = self.workspace.reconcile([asset("kit/arch.glb", native_id="reused")])
        results = self.workspace.reconcile([
            asset("kit/left/arch.glb", native_id="reused"),
            asset("kit/right/arch.glb", native_id="reused"),
        ])
        self.assertEqual(len({row["uid"] for row in results}), 3)
        self.assertTrue(next(row for row in results if row["uid"] == original["uid"])["offline"])
        with self.assertRaises(ValueError):
            self.workspace.relink(original["uid"], original["uid"])

    def test_conflicting_writers_preserve_first_complete_save(self):
        def save(value):
            try:
                return Workspace(self.root).save("boards", 0, {"value": value})
            except Conflict as error:
                return error

        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            first, second = pool.map(save, (1, 2))
        winner = self.workspace.load("boards")
        self.assertEqual(winner["revision"], 1)
        self.assertIn(winner, (first, second))
        stale = second if isinstance(second, Conflict) else first
        self.assertIsInstance(stale, Conflict)
        self.assertEqual(stale.current, {**winner, "serverSince": 0})
        with self.assertRaises(ValueError):
            self.workspace.save("boards", 1, {"x": float("nan")})
        self.assertEqual(self.workspace.load("boards"), winner)

    def test_upload_deduplicates_and_only_registered_suffixes_resolve(self):
        content = b"draft payload"
        png = self.workspace.upload(r"C:\drafts\bridge.PNG", content)
        zip_draft = self.workspace.upload("handoff.zip", content)
        self.assertEqual(png["name"], "bridge.PNG")
        self.assertEqual(png["sha256"], zip_draft["sha256"])
        restarted = Workspace(self.root)
        png_blob = restarted.draft(png["url"].split("/")[-1])
        self.assertEqual(png_blob, restarted.draft(zip_draft["url"].split("/")[-1]))
        self.assertEqual(png_blob.read_bytes(), content)
        with self.assertRaises(FileNotFoundError):
            restarted.draft(f"{png['sha256']}.gif")
        with self.assertRaises(FileNotFoundError):
            restarted.draft("../workspace.sqlite3")
        with self.assertRaises(ValueError):
            self.workspace.upload("bridge.svg", content)


if __name__ == "__main__":
    unittest.main()
