"""Permanent asset identities follow the storyboard without changing it."""
import copy
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from gate_control import check_lock
from registry import AssetLocked, MIGRATIONS, Registry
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
        concept = [card("tower", revision("tower-v1", url="/storyboard-art/concept.jpg")),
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
        self.assertEqual(tower["thumbnail"], "/storyboard-art/concept.jpg")
        self.assertEqual(tower["revisionHistory"][0]["image"], "/storyboard-art/concept.jpg")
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

    def dependency_count(self):
        with self.workspace._connect() as db:
            return db.execute("SELECT COUNT(*) FROM hoard_dependencies").fetchone()[0]

    def test_removing_pinned_and_approved_cards_keeps_dependency_links(self):
        """19-B: links from later approvals and from an approval whose card was removed survive the removal."""
        concept = [card("art", revision("c1"))]
        whitebox = [card("bridge", revision("b1")), card("alt", revision("a1"))]
        build = [card("kit", revision("k1"))]
        east = board("east", {"concept": concept, "whitebox": whitebox, "build": build})
        frames = east["frames"]
        approve(frames["concept"], "art", "c1")
        approve(frames["whitebox"], "bridge", "b1", [{"boardId": "east", "stage": "concept", "cardId": "art", "revisionId": "c1"}])
        approve(frames["build"], "kit", "k1", [{"boardId": "east", "stage": "whitebox", "cardId": "bridge", "revisionId": "b1"}])
        data = {"boards": [east]}
        self.save(data)
        before = self.dependency_count()
        self.assertEqual(before, 2)
        frames["whitebox"]["cards"] = [c for c in frames["whitebox"]["cards"] if c["id"] != "bridge"]
        self.save(data)
        self.assertEqual(self.dependency_count(), before)
        kit = self.asset_for("east", "build", "kit")
        self.assertEqual([d["role"] for d in kit["dependencies"]], ["approval_input"])

    def test_alternative_keeps_identity_through_object_after_its_original_was_removed(self):
        """21-A: an alternative saved after its original's removal still joins the original's asset."""
        bridge = card("bridge", revision("v1"))
        east = board("east", {"whitebox": [bridge, card("a", revision("a1"), alternativeOf="bridge", object="bridge", branch="lane")]})
        data = {"boards": [east]}
        self.save(data)
        original = self.asset_for("east", "whitebox", "bridge")["id"]
        east["frames"]["whitebox"]["cards"].remove(bridge)
        self.save(data)
        # A new alternative of the removed original (object only; its alternativeOf points at the survivor's id).
        east["frames"]["whitebox"]["cards"].append(card("b", revision("b1"), alternativeOf="gone", object="bridge", branch="lane2"))
        self.save(data)
        self.assertEqual(self.asset_for("east", "whitebox", "b")["id"], original)

    def test_saved_delete_undo_restores_the_original_even_with_a_surviving_alternative(self):
        bridge = card("bridge", revision("v1"))
        alt = card("wide", revision("v2", parent="v1"), alternativeOf="bridge", branch="lane")
        east = board("east", {"whitebox": [bridge, alt, card("stone", revision("s1"))]})
        data = {"boards": [east]}
        self.save(data)
        original = self.asset_for("east", "whitebox", "bridge")["id"]
        stone = self.asset_for("east", "whitebox", "stone")["id"]
        self.registry.update(original, {"name": "East Approach Bridge"})
        self.registry.set_dependency(original, {"asset": stone})
        self.registry.add_representation(original, {"role": "unreal", "ref": {"path": "/Game/Bridge"}})
        cards = east["frames"]["whitebox"]["cards"]
        cards.remove(bridge)
        self.save(data)
        self.registry = Registry(self.workspace)
        cards.append(bridge)
        self.assertEqual(self.save(data)["created"], 0)
        self.registry = Registry(self.workspace)
        self.registry.sync()
        restored = self.asset_for("east", "whitebox", "bridge")
        self.assertEqual(restored["id"], original)
        self.assertEqual(restored["name"], "East Approach Bridge")
        self.assertEqual(restored["dependencies"][0]["asset"], stone)
        self.assertEqual(restored["representations"], ["unreal"])
        self.assertEqual(len(restored["placements"]), 2)
        self.assertEqual([r["id"] for r in restored["revisionHistory"]], ["v1", "v2"])

    def test_restore_unplaced_and_keep_reused_card_ids_separate(self):
        original = card("deck", revision("old"))
        data = {"boards": [board("east", {"build": [original]})]}
        self.save(data)
        uid = self.asset_for("east", "build", "deck")["id"]
        cards = data["boards"][0]["frames"]["build"]["cards"]
        cards.clear()
        self.save(data)
        cards.append(card("deck", revision("unrelated")))
        self.save(data)
        self.assertNotEqual(self.asset_for("east", "build", "deck")["id"], uid)
        cards.clear()
        self.save(data)
        cards.extend([original, card("copy", revision("new"), copiedFrom="deck")])
        self.save(data)
        self.assertEqual(self.asset_for("east", "build", "deck")["id"], uid)
        self.assertNotEqual(self.asset_for("east", "build", "copy")["id"], uid)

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

    def test_alternatives_share_identity_and_name_the_active_branch(self):
        pillar = card("pillar", revision("p1", url="/drafts/p1.png"))
        concept = [card("bridge", revision("b1")), pillar]
        data = {"boards": [board("east", {"concept": concept})]}
        self.save(data)
        original = self.asset_for("east", "concept", "pillar")
        self.assertIsNone(original["activeBranch"])
        self.assertIsNone(original["placements"][0]["branch"])

        # Canvas 1.19: an alternative, an alternative of that alternative and a plain duplicate.
        frame = data["boards"][0]["frames"]["concept"]
        frame["branches"] = [{"id": "branch-1", "letter": "A", "name": "Ancient stone", "kind": "object", "from": ["pillar"]},
                             {"id": "branch-2", "letter": "B", "name": "Rope", "kind": "object", "from": ["alt-a"]}]
        # Listed before their sources on purpose: the order of cards does not matter.
        frame["cards"][:0] = [
            card("alt-b", revision("p3", parent="p2"), branch="branch-2", alternativeOf="alt-a"),
            card("alt-a", revision("p2", parent="p1"), branch="branch-1", alternativeOf="pillar"),
        ]
        frame["cards"].append(card("dup", revision("p4", copiedFrom={"cardId": "pillar", "revisionId": "p1"}), copiedFrom="pillar"))
        result = self.save(data)
        self.assertEqual(result["created"], 1)  # only the duplicate is a new asset
        for alternative in ("alt-a", "alt-b"):
            self.assertEqual(self.asset_for("east", "concept", alternative)["id"], original["id"])
        self.assertNotEqual(self.asset_for("east", "concept", "dup")["id"], original["id"])

        asset = self.asset_for("east", "concept", "pillar")
        self.assertEqual(asset["activeBranch"], "Main")
        self.assertEqual({p["card"]: p["branch"] for p in asset["placements"]},
                         {"pillar": "Main", "alt-a": "A · Ancient stone", "alt-b": "B · Rope"})
        self.assertEqual([(r["number"], r["parent"]) for r in asset["revisionHistory"]], [(1, None), (2, 1), (3, 2)])
        self.assertEqual(asset["currentRevision"], 1)
        listed = next(item for item in self.registry.list() if item["id"] == original["id"])
        self.assertEqual(listed["activeBranch"], "Main")

        # Approving an alternative makes it speak for the asset; the main direction is unchanged.
        approve(frame, "alt-a", "p2")
        self.save(data)
        asset = self.asset_for("east", "concept", "pillar")
        self.assertEqual((asset["activeBranch"], asset["status"], asset["currentRevision"]),
                         ("A · Ancient stone", "approved", 2))

        # Making it the main direction renames the lanes; identity and history stay.
        frame["approvals"], frame["approvalId"] = [], None
        frame["mainName"] = "Ancient stone"
        frame["branches"][0].update(name="Previous main")
        for entry in frame["cards"]:
            if entry["id"] == "alt-a":
                del entry["branch"]
            elif entry["id"] == "pillar":
                entry["branch"] = "branch-1"
        self.save(data)
        asset = self.asset_for("east", "concept", "pillar")
        self.assertEqual(asset["activeBranch"], "Ancient stone")
        self.assertEqual(asset["currentRevision"], 2)
        self.assertEqual(len(asset["revisionHistory"]), 3)

        # Discarding an alternative releases its placement and keeps its revisions in the history.
        frame["cards"] = [entry for entry in frame["cards"] if entry["id"] != "alt-b"]
        frame["branches"] = frame["branches"][:1]
        self.save(data)
        asset = self.asset_for("east", "concept", "pillar")
        self.assertEqual(len(asset["placements"]), 2)
        self.assertEqual(len(asset["revisionHistory"]), 3)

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

    def test_dependency_impact_includes_pins_and_rejects_transitive_cycles(self):
        data = {"boards": [board("east", {"concept": [card("stone", revision("s1"))],
                                          "whitebox": [card("bridge", revision("b1"))],
                                          "build": [card("gate", revision("g1"))]})]}
        frames = data["boards"][0]["frames"]
        approve(frames["concept"], "stone", "s1")
        pin = {"boardId": "east", "stage": "concept", "cardId": "stone", "revisionId": "s1"}
        approve(frames["whitebox"], "bridge", "b1", [pin])
        self.save(data)
        stone = self.asset_for("east", "concept", "stone")["id"]
        bridge = self.asset_for("east", "whitebox", "bridge")["id"]
        gate = self.asset_for("east", "build", "gate")["id"]
        self.registry.set_dependency(gate, {"asset": bridge})
        manual = {"asset": stone, "role": "material"}
        self.assertEqual(len(self.registry.set_dependency(bridge, manual)["dependencies"]), 2)
        detail = self.registry.set_dependency(bridge, manual, remove=True)
        self.assertEqual(detail["dependencies"], [{"asset": stone, "name": "stone", "role": "approval_input",
                                                   "origin": "derived"}])
        self.assertEqual(self.registry.get(stone)["impact"], [{"asset": bridge, "name": "bridge"},
                                                               {"asset": gate, "name": "gate"}])
        with self.assertRaisesRegex(ValueError, "cycle"):
            self.registry.set_dependency(stone, {"asset": gate})
        with self.assertRaisesRegex(ValueError, "cycle"):
            self.registry.set_dependency(stone, {"asset": bridge})
        with self.assertRaises(ValueError):
            self.registry.set_dependency(gate, {"asset": stone, "role": "approval_input"})
        self.registry.set_dependency(bridge, {"asset": stone, "role": "approval_input"}, remove=True)
        self.assertEqual(self.registry.get(bridge)["dependencies"], detail["dependencies"])
        self.assertEqual(self.workspace.load("boards")["data"], data)
        self.registry.set_dependency(gate, {"asset": bridge}, remove=True)
        self.assertEqual(len(self.registry.get(stone)["impact"]), 1)

    def test_each_path_keeps_its_approval_and_lighting_another_is_not_a_change(self):
        def pin(stage, cid):
            return {"boardId": "b", "stage": stage, "cardId": cid, "revisionId": cid + "-1"}
        frames = {"concept": [card("a", revision("a-1")), card("z", revision("z-1"))],
                  "whitebox": [card("w1", revision("w1-1")), card("w2", revision("w2-1"))]}
        data = {"boards": [board("b", frames, gates=[{"id": k, "kind": k, "label": k} for k in frames])]}
        concept, whitebox = (data["boards"][0]["frames"][k] for k in frames)
        approve(concept, "a", "a-1")
        approve(whitebox, "w1", "w1-1", dependencies=[pin("concept", "a")])
        whitebox["pick"] = "w1"
        self.save(data)
        first = self.asset_for("b", "whitebox", "w1")["id"]
        self.registry.set_lock(first, {"locked": True})
        concept.update(pick="z", approvalId=None)
        whitebox.update(pick="w2", approvalId=None)
        self.save(data)
        self.assertEqual(self.registry.get(first)["status"], "approved")
        # A queued job is judged by the path it was started from, not the one that is lit now.
        data["boards"][0]["gates"][1]["locked"] = True
        data["boards"][0]["gates"].append({"id": "geometry", "kind": "geometry", "label": "geometry"})
        check_lock({"data": data}, "b", "geometry", [pin("whitebox", "w1")])
        with self.assertRaises(ValueError):
            check_lock({"data": data}, "b", "geometry")
        # Changing the input of that path still asks for a review of it.
        concept["approvals"].append(dict(concept["approvals"][0], id="later", revisionId="a-2"))
        self.save(data)
        self.assertEqual(self.registry.get(first)["status"], "needs_review")

    def test_lock_survives_restart_and_guards_all_placements_in_one_transaction(self):
        bridge = card("bridge", revision("v1"))
        data = {"boards": [board("east", {"concept": [bridge, card("tree", revision("t1"))]})]}
        frame = data["boards"][0]["frames"]["concept"]
        approve(frame, "bridge", "v1")
        self.save(data)
        asset = self.asset_for("east", "concept", "bridge")["id"]
        target = self.asset_for("east", "concept", "tree")["id"]
        rep = self.registry.add_representation(asset, {"role": "unreal", "ref": {"path": "/Game/Bridge"}})
        self.registry.set_lock(asset, {"locked": True})
        self.workspace = Workspace(self.workspace.root)
        self.registry = Registry(self.workspace)
        self.registry.sync()
        self.assertTrue(self.registry.get(asset)["locked"])
        self.assertEqual(self.registry.get(asset)["status"], "approved")
        with self.assertRaises(AssetLocked):
            self.registry.update(asset, {"type": "Prop"})
        with self.assertRaises(AssetLocked):
            self.registry.add_representation(asset, {"role": "unreal", "ref": {"path": "/Game/Other"}})
        with self.assertRaises(AssetLocked):
            self.registry.remove_representation(asset, rep["representationList"][0]["id"])
        with self.assertRaises(AssetLocked):
            self.registry.set_dependency(asset, {"asset": target})
        bridge.update(x=350, y=19)
        frame["cards"][1]["caption"] = "New tree"
        frame["cards"].append(card("independent", revision("copy")))
        self.save(data)
        self.assertNotEqual(self.asset_for("east", "concept", "independent")["id"], asset)
        before = self.workspace.load("boards")
        for change in (
                lambda f: f["cards"].pop(0),
                lambda f: f.update(approvalId=None),
                lambda f: f["cards"][0]["revisions"][0].update(url="/drafts/new.glb"),
                lambda f: f["cards"][0]["revisions"].append(revision("agent", jobId="job-1")),
                lambda f: f["cards"][0].update(branch="new"),
                lambda f: f["cards"].append(card("alt", revision("alt"), alternativeOf="bridge"))):
            changed = copy.deepcopy(data)
            change(changed["boards"][0]["frames"]["concept"])
            with self.assertRaises(AssetLocked):
                self.save(changed)
        fork = dict(copy.deepcopy(data["boards"][0]), id="west", forkedFrom="east")
        with self.assertRaises(AssetLocked):
            self.save({"boards": [*data["boards"], fork]})
        self.assertEqual(before, self.workspace.load("boards"))
        self.assertEqual(len(self.registry.get(asset)["revisionHistory"]), 1)
        self.assertEqual(len(self.registry.list()), 3)
        with self.assertRaises(ValueError):
            self.registry.set_lock(asset, {"locked": False, "confirm": "wrong"})
        self.registry.set_lock(asset, {"locked": False, "confirm": "bridge"})
        self.assertEqual(self.registry.get(asset)["status"], "approved")
        bridge["revisions"].append(revision("v2"))
        self.save(data)
        self.assertEqual(len(self.registry.get(asset)["revisionHistory"]), 2)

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
