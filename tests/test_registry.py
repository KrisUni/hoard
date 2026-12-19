"""Permanent asset identities follow the storyboard without changing it."""
import copy
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from registry import MIGRATIONS, Registry
from workspace import Workspace


def revision(rid, **extra):
    return {"id": rid, "title": rid, "kind": "Manual draft", "created": "2026-01-01T00:00:00Z", **extra}


def card(cid, *revisions, current=None, caption=None, **extra):
    return {"id": cid, "kind": "draft", "caption": caption or cid, "x": 0, "y": 0, "w": 280, "h": 158,
            "revisions": list(revisions), "revisionId": current or revisions[-1]["id"], **extra}


def board(bid, frames, **extra):
    return {"id": bid, "title": bid.title(), "recipe": "location", "stage": "concept",
            "frames": {stage: {"cards": cards, "approvals": [], "approvalId": None}
                       for stage, cards in frames.items()}, **extra}


def approve(frame, card_id, revision_id, dependencies=()):
    entry = {"id": f"approval-{card_id}-{revision_id}", "cardId": card_id, "revisionId": revision_id,
             "dependencies": list(dependencies), "snapshot": {"revision": {"id": revision_id}}}
    frame["approvals"].append(entry)
    frame["approvalId"] = entry["id"]


class RegistryTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.workspace = Workspace(Path(temporary.name) / "workspace")
        self.registry = Registry(self.workspace)
        self.document = {"revision": 0, "data": {}}

    def save(self, data):
        self.document = self.workspace.save("boards", self.document["revision"], copy.deepcopy(data))
        return self.registry.sync()

    def asset_for(self, board_id, stage, card_id):
        return self.registry.placement(board_id, stage, card_id)

    def test_migration_assigns_identities_without_touching_the_document(self):
        concept = [card("tower", revision("tower-v1", url="/storyboard-art/tower.jpg")),
                   {"id": "keep", "kind": "note", "caption": "Keep", "text": "Visible doorway"}]
        data = {"activeBoard": "east", "boards": [board("east", {"concept": concept, "whitebox": []})]}
        self.document = self.workspace.save("boards", 0, data)
        before = self.workspace.load("boards")

        result = Registry(self.workspace).sync()  # what a server start does for an older workspace

        self.assertEqual(result, {"assets": 1, "created": 1, "revisions": 1})
        self.assertEqual(self.workspace.load("boards"), before)
        tower = self.asset_for("east", "concept", "tower")
        self.assertEqual((tower["name"], tower["type"], tower["status"]), ("tower", "Environment", "draft"))
        self.assertEqual(tower["currentRevision"], 1)
        self.assertEqual(tower["representationList"][0]["role"], "concept_art")
        self.assertEqual(tower["thumbnail"], "/storyboard-art/tower.jpg")
        self.assertEqual(tower["revisionHistory"][0]["image"], "/storyboard-art/tower.jpg")
        with self.assertRaises(FileNotFoundError):
            self.asset_for("east", "concept", "keep")  # notes are not assets
        # Running again is a no-op.
        self.assertEqual(self.registry.sync(), {"assets": 1, "created": 0, "revisions": 0})

    def test_identity_survives_rename_move_caption_and_new_revisions(self):
        data = {"boards": [board("east", {"concept": [card("bridge", revision("v1", url="/drafts/a.png"))],
                                          "whitebox": []})]}
        self.save(data)
        original = self.asset_for("east", "concept", "bridge")
        renamed = self.registry.update(original["id"], {"name": "East Approach Bridge"})
        self.assertEqual(renamed["name"], "East Approach Bridge")

        # The caption is per placement. A new revision gets the next number.
        bridge = data["boards"][0]["frames"]["concept"]["cards"][0]
        bridge["caption"] = "Something else"
        bridge["x"] = 900
        bridge["revisions"].append(revision("v2", parent="v1", url="/drafts/b.glb", jobId="job-7"))
        bridge["revisionId"] = "v2"
        self.save(data)
        same = self.asset_for("east", "concept", "bridge")
        self.assertEqual(same["id"], original["id"])
        self.assertEqual(same["name"], "East Approach Bridge")
        self.assertEqual([(r["number"], r["parent"], r["author"]) for r in same["revisionHistory"]],
                         [(1, None, "person"), (2, 1, "agent")])
        self.assertIn("preview_3d", same["representations"])

        # Moving the card to another phase keeps the identity.
        data["boards"][0]["frames"]["whitebox"]["cards"].append(
            data["boards"][0]["frames"]["concept"]["cards"].pop())
        self.save(data)
        moved = self.asset_for("east", "whitebox", "bridge")
        self.assertEqual(moved["id"], original["id"])
        self.assertEqual(moved["phase"], "whitebox")

    def test_removed_card_keeps_its_asset_and_history(self):
        data = {"boards": [board("east", {"concept": [card("bridge", revision("v1"))]})]}
        self.save(data)
        asset = self.asset_for("east", "concept", "bridge")
        data["boards"][0]["frames"]["concept"]["cards"] = []
        self.save(data)
        kept = self.registry.get(asset["id"])
        self.assertEqual((kept["status"], kept["placements"], len(kept["revisionHistory"])), ("unplaced", [], 1))

    def test_approval_states(self):
        data = {"boards": [board("east", {"concept": [card("a", revision("a1")), card("b", revision("b1"))],
                                          "whitebox": [card("w", revision("w1"))]})]}
        concept = data["boards"][0]["frames"]["concept"]
        whitebox = data["boards"][0]["frames"]["whitebox"]
        approve(concept, "a", "a1")
        approve(whitebox, "w", "w1", [{"boardId": "east", "stage": "concept", "cardId": "a", "revisionId": "a1"}])
        self.save(data)
        status = lambda stage, cid: self.asset_for("east", stage, cid)["status"]
        self.assertEqual((status("concept", "a"), status("concept", "b"), status("whitebox", "w")),
                         ("approved", "draft", "approved"))
        w = self.asset_for("east", "whitebox", "w")
        self.assertEqual(w["dependencies"][0]["role"], "approval_input")
        self.assertEqual(w["dependencies"][0]["asset"], self.asset_for("east", "concept", "a")["id"])

        # A new draft of the concept leaves the pinned approval in place.
        concept["cards"][0]["revisions"].append(revision("a2"))
        concept["cards"][0]["revisionId"] = "a2"
        self.save(data)
        a = self.asset_for("east", "concept", "a")
        self.assertEqual((a["status"], a["currentRevision"], a["approvedRevision"]), ("changes_pending", 2, 1))
        self.assertEqual(status("whitebox", "w"), "approved")

        # Approving the new draft flags the dependent whitebox decision for review.
        approve(concept, "a", "a2")
        self.save(data)
        self.assertEqual((status("concept", "a"), status("whitebox", "w")), ("approved", "needs_review"))

    def test_duplicated_board_shares_identities_only_with_its_source(self):
        source = board("east", {"concept": [card("tower", revision("t1"))]})
        unrelated = board("demo-copy", {"concept": [card("tower", revision("t1"))]})
        fork = copy.deepcopy(source)
        fork.update(id="east-alt", title="East · Ancient stone", forkedFrom="east")
        fork["frames"]["concept"]["cards"][0]["revisions"].append(revision("t2"))
        fork["frames"]["concept"]["cards"][0]["revisionId"] = "t2"
        self.save({"boards": [source, unrelated]})
        self.save({"boards": [source, unrelated, fork]})

        original = self.asset_for("east", "concept", "tower")
        branch = self.asset_for("east-alt", "concept", "tower")
        other = self.asset_for("demo-copy", "concept", "tower")
        self.assertEqual(branch["id"], original["id"])
        self.assertNotEqual(other["id"], original["id"])  # a shared card id alone never merges
        self.assertEqual([(p["board"], p["currentRevision"]) for p in branch["placements"]],
                         [("east", 1), ("east-alt", 2)])
        self.assertEqual([r["boardTitle"] for r in branch["revisionHistory"]], ["East", "East · Ancient stone"])

    def test_explicit_representations_and_dependencies(self):
        data = {"boards": [board("east", {"concept": [card("bridge", revision("b1")), card("moss", revision("m1"))]})]}
        self.save(data)
        bridge = self.asset_for("east", "concept", "bridge")["id"]
        moss = self.asset_for("east", "concept", "moss")["id"]
        result = self.registry.add_representation(bridge, {"role": "blender_object", "label": "Bridge_Main",
                                                           "ref": {"file": "EastBridge.blend", "object": "Bridge_Main"}})
        self.registry.add_representation(bridge, {"role": "unreal", "ref": {"path": "/Game/Env/SM_EastBridge"}})
        manual = [r for r in result["representationList"] if r["origin"] == "manual"]
        self.assertEqual(manual[0]["ref"], {"file": "EastBridge.blend", "object": "Bridge_Main"})
        self.registry.set_dependency(bridge, {"asset": moss, "role": "material"})
        self.save(data)  # a later sync keeps explicit entries
        detail = self.registry.get(bridge)
        self.assertEqual(sorted(detail["representations"]), ["blender_object", "unreal"])
        self.assertEqual(detail["dependencies"], [{"asset": moss, "name": "moss", "role": "material", "origin": "manual"}])
        self.assertEqual(self.registry.get(moss)["dependents"][0]["asset"], bridge)

        with self.assertRaises(ValueError):
            self.registry.add_representation(bridge, {"role": "nonsense", "ref": {"a": "b"}})
        with self.assertRaises(ValueError):
            self.registry.set_dependency(bridge, {"asset": bridge})
        with self.assertRaises(ValueError):
            self.registry.update(bridge, {"type": "Spaceship"})
        removed = self.registry.remove_representation(bridge, manual[0]["id"])
        self.assertEqual(removed["representations"], ["unreal"])

    def test_schema_version_and_newer_workspace(self):
        with sqlite3.connect(self.workspace.database) as db:
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0], len(MIGRATIONS))
            db.execute(f"PRAGMA user_version = {len(MIGRATIONS) + 1}")
        with self.assertRaises(RuntimeError):
            Registry(self.workspace)

    def test_malformed_documents_are_ignored(self):
        data = {"boards": [None, {"id": "x", "frames": None}, {"id": "y", "frames": {"concept": {"cards": [
            None, {"id": "c"}, {"id": "d", "revisions": []}, {"id": "e", "revisions": [None, {"id": "e1"}]}]}}}]}
        self.assertEqual(self.save(data), {"assets": 1, "created": 1, "revisions": 1})
        self.assertEqual(json.loads(json.dumps(self.registry.list()))[0]["name"], "Untitled asset")


if __name__ == "__main__":
    unittest.main()
