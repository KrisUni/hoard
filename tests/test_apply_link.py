"""Canvas 1.26: staged application. Plans staged on the board as `apply` jobs, the Blender routes, and the Unreal
editor script's Apply plans and Restore last apply against a real Hoard server and the stand-in `unreal` module."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fake_unreal  # noqa: E402
import test_unreal_link  # noqa: E402
from test_unreal_link import ROOT, UnrealFixture, _module, tree_digest  # noqa: E402

uconvert = _module("hoard_unreal_convert_apply_test", ROOT / "extension" / "unreal" / "convert.py")
bconvert = _module("hoard_blender_convert_apply_test", ROOT / "extension" / "blender" / "convert.py")

IDENTITY = [1.0, 0.0, 0.0, 0.0]
TURN_Z = [0.92388, 0.0, 0.0, 0.382683]   # 45° about Z


def hoard(location, rotation=IDENTITY, scale=(1, 1, 1)):
    return {"location": list(location), "rotation": list(rotation), "scale": list(scale)}


def review(*changes):
    return {"transforms": [{"object": name, "original": a, "proposed": b} for name, a, b in changes]}


BRIDGE_AT = hoard([1, 2, 0.5])
BRIDGE_TO = hoard([3, 2, 0.5], TURN_Z)
TOWER_AT = hoard([-4, 0, 0])
TOWER_TO = hoard([-4, 0, 0], scale=(1, 1, 2))
BRIDGE_LATER = hoard([3, 5, 0.5], TURN_Z)


def plan_boards():
    bridge = {"id": "bridge", "kind": "draft", "caption": "Bridge", "revisionId": "b1",
              "revisions": [{"id": "b1", "title": "Bridge", "url": "/drafts/" + "a" * 64 + ".glb",
                             "spatial3d": review(("Bridge", BRIDGE_AT, BRIDGE_TO))},
                            {"id": "b2", "title": "Bridge notes only", "url": "/drafts/" + "b" * 64 + ".glb"}]}
    tower = {"id": "tower", "kind": "draft", "caption": "Tower", "revisionId": "t1",
             "revisions": [{"id": "t1", "title": "Tower", "url": "/drafts/" + "c" * 64 + ".glb",
                            "spatial3d": review(("Tower", TOWER_AT, TOWER_TO), ("Bridge", BRIDGE_TO, BRIDGE_LATER),
                                                ("Lamp", TOWER_AT, TOWER_TO), ("Ghost", TOWER_AT, TOWER_TO))}]}
    build = {"cards": [bridge, tower], "approvals": [{"id": "ap1", "cardId": "bridge", "revisionId": "b1", "snapshot": {}}],
             "approvalId": "ap1"}
    return {"boards": [{"id": "east", "title": "East", "recipe": "location", "stage": "build", "cameras": [],
                        "frames": {"build": build, "game": {"cards": [], "approvals": [], "approvalId": None}}}]}


def actor(label, transform):
    u = uconvert.actor_from_hoard(transform)
    return fake_unreal.StaticMeshActor(label + "_0", label, location=tuple(u["location"]), rotation=tuple(u["rotation"]),
                                       scale=tuple(u["scale"]))


def at(a):
    return uconvert.actor_to_hoard(list(a.location), list(a.rotation), list(a.scale))


class PlanFixture(UnrealFixture):
    def setUp(self):
        super().setUp()
        revision = self.call("/api/workspace/boards")["revision"]
        self.call("/api/workspace/boards", {"revision": revision, "data": plan_boards()})

    def stage(self, tool="unreal", steps=(("build", "bridge", "b1"), ("build", "tower", "t1")), expected=200):
        return self.call("/api/apply-data/plan", {"board": "east", "stage": "build", "tool": tool, "by": "Sam",
                                                  "steps": [{"stage": s, "card": c, "revision": r} for s, c, r in steps]},
                         expected=expected)

    def assertNear(self, a, b):
        self.assertFalse(bconvert.transform_differs(a, b), (a, b))


class StagingTest(PlanFixture):
    def test_stage_snapshot_and_refusals(self):
        result = self.stage()
        job = result["job"]
        self.assertFalse(result["paired"])
        self.assertIn("choose Hoard, Apply plans", result["message"])
        self.assertEqual((job["kind"], job["status"], job["plan"]["tool"], job["plan"]["by"]), ("apply", "queued", "unreal", "Sam"))
        steps = job["plan"]["steps"]
        self.assertEqual([(s["cardName"], s["version"], s["approved"]) for s in steps], [("Bridge", 1, True), ("Tower", 1, False)])
        self.assertEqual([e["object"] for e in steps[1]["entries"]], ["Tower", "Bridge", "Lamp", "Ghost"])
        # Editing the review afterwards does not change the staged plan.
        doc = self.call("/api/workspace/boards")
        doc["data"]["boards"][0]["frames"]["build"]["cards"][0]["revisions"][0]["spatial3d"] = review(("Bridge", BRIDGE_AT, TOWER_TO))
        self.call("/api/workspace/boards", {"revision": doc["revision"], "data": doc["data"]})
        self.assertEqual(self.call(f"/api/jobs/{job['id']}")["plan"]["steps"][0]["entries"][0]["proposed"]["location"], [3.0, 2.0, 0.5])
        # Refusals: a revision with no proposed changes, a repeated review, an unknown tool, no steps, a missing card.
        self.assertIn("no saved review", self.stage(steps=(("build", "bridge", "b2"),), expected=400)["error"])
        self.assertIn("only once", self.stage(steps=(("build", "bridge", "b1"), ("build", "bridge", "b1")), expected=400)["error"])
        self.assertIn("Blender or Unreal", self.stage(tool="maya", expected=400)["error"])
        self.assertIn("1 to 10", self.stage(steps=(), expected=400)["error"])
        self.assertIn("no longer on the board", self.stage(steps=(("build", "gone", "b1"),), expected=400)["error"])
        # Retry is refused; cancel works while queued; dismiss hides it.
        self.assertIn("Stage the plan again", self.call(f"/api/jobs/{job['id']}/retry", {}, expected=400)["error"])
        self.assertEqual(self.call(f"/api/jobs/{job['id']}/cancel", {})["status"], "cancelled")
        self.assertTrue(self.call(f"/api/jobs/{job['id']}/dismiss", {})["dismissed"])

    def test_blender_routes(self):
        job = self.stage(tool="blender")["job"]
        token = self.call("/api/connections/blender/pair", {})["code"].rsplit(":", 1)[1]
        self.call("/api/blender/plans", expected=401)
        plans = self.call("/api/blender/plans", token=token)["plans"]
        self.assertEqual([(p["id"], p["boardTitle"], p["objects"]) for p in plans],
                         [(job["id"], "East", ["Bridge", "Ghost", "Lamp", "Tower"])])
        self.assertEqual(self.call("/api/unreal/plans", token=self.pair()[1])["plans"], [])   # not Unreal's
        # The extension plans locally with the same functions and reports the record.
        found = {"Bridge": {"world": BRIDGE_AT, "blocked": ""}, "Tower": {"world": TOWER_AT, "blocked": ""},
                 "Lamp": {"world": TOWER_AT, "blocked": "animated"}}
        planned = bconvert.plan_steps(plans[0]["steps"], found)
        self.assertEqual([[r["status"] for r in s["rows"]] for s in planned],
                         [["apply"], ["apply", "apply", "blocked", "missing"]])
        record = bconvert.plan_record(planned, tool="blender", by="Sam", at="2026-12-20T10:00:00Z", file="/p/east.blend")
        base = f"/api/blender/plans/{job['id']}"
        self.call(base + "/result", {"record": {"format": "nope"}}, token=token, expected=400)
        self.assertEqual(self.call(base + "/claim", {}, token=token)["status"], "working")
        self.call(base + "/claim", {}, token=token, expected=400)
        self.assertIn("Wait for it", self.call(f"/api/jobs/{job['id']}/cancel", {}, expected=400)["error"])
        done = self.call(base + "/result", {"record": record}, token=token)
        self.assertEqual((done["status"], done["message"]), ("ready", "Applied 3 changes. Restore is available in the tool."))
        self.assertEqual([[o["object"] for o in s["objects"]] for s in done["applied"]["steps"]], [["Bridge"], ["Tower", "Bridge"]])
        self.assertEqual(done["applied"]["steps"][1]["skipped"], [{"object": "Lamp", "reason": "animated"},
                                                                  {"object": "Ghost", "reason": "not in this file"}])
        self.assertEqual(bconvert.plan_summary(done["applied"]), "2 objects in 2 steps")
        combined = {o["object"]: o for o in bconvert.plan_objects(done["applied"])}
        self.assertNear(combined["Bridge"]["before"], BRIDGE_AT)
        self.assertNear(combined["Bridge"]["after"], BRIDGE_LATER)
        self.assertEqual(self.call("/api/blender/plans", token=token)["plans"], [])
        self.call(base + "/result", {"record": record}, token=token, expected=400)
        restored = self.call(base + "/restore", {"objects": ["Bridge", "Tower"], "by": "Sam"}, token=token)
        self.assertEqual((restored["restored"]["objects"], restored["restored"]["by"]), (["Bridge", "Tower"], "Sam"))
        self.assertIn("already restored", self.call(base + "/restore", {"objects": []}, token=token, expected=400)["error"])

    def test_record_validation(self):
        planned = bconvert.plan_steps(self.stage(tool="blender")["job"]["plan"]["steps"],
                                      {"Bridge": {"world": BRIDGE_AT, "blocked": ""}, "Tower": {"world": TOWER_AT, "blocked": ""}})
        record = bconvert.plan_record(planned, tool="blender", done=1, stopped={"step": 1, "message": "locked"})
        clean = bconvert.normalize_plan_record(record, 2)
        self.assertEqual((len(clean["steps"]), clean["stopped"]), (1, {"step": 1, "message": "locked"}))
        self.assertEqual(bconvert.plan_summary(clean), "1 object in 1 step, stopped at step 2: locked")
        with self.assertRaises(ValueError):       # a full record must report every step
            bconvert.normalize_plan_record({**record, "stopped": None}, 2)
        with self.assertRaises(ValueError):
            bconvert.normalize_plan_record(bconvert.plan_record(planned, tool="blender"), 1)


class UnrealApplyTest(PlanFixture):
    load = test_unreal_link.EditorScriptTest.load

    def level(self):
        lamps = [actor("Lamp", TOWER_AT), actor("Lamp", TOWER_AT)]
        return [actor("Bridge", BRIDGE_AT), actor("Tower", TOWER_AT), *lamps]

    def test_apply_restore_and_menu(self):
        self.pair()
        actors = self.level()
        fake, editor = self.load(actors=actors)
        self.assertEqual([e.label for e in fake.menus["LevelEditor.MainMenu"].subs["Hoard"].entries],
                         ["Status of selection", "Send level to Hoard", "Run captures", "Get board cameras", "Apply plans",
                          "Restore last apply", "Check connection"])
        editor.apply_plans()
        self.assertIn("No plans are waiting", fake.dialogs[-1][1])
        job = self.stage()["job"]
        # No leaves the plan waiting and the level unchanged.
        no, editor = self.load(actors=actors, answer="no")
        editor.apply_plans()
        text = no.dialogs[0][1]
        self.assertIn("Apply the plan from East (2 steps) to /Game/Maps/Harbor.Harbor?", text)
        self.assertIn("Step 1 · Bridge v1: 1 to apply", text)
        self.assertIn("Step 2 · Tower v1: 2 to apply (not approved)", text)
        self.assertIn("Lamp: scaled ×2 along Z · skipped (several actors have this label)", text)
        self.assertIn("Ghost: scaled ×2 along Z · not in this level", text)
        self.assertEqual((self.call(f"/api/jobs/{job['id']}")["status"], no.transactions), ("queued", []))
        # Yes: one transaction per step; the bridge ends where the second step puts it.
        fake, editor = self.load(actors=actors)
        editor.apply_plans()
        self.assertEqual(fake.transactions, ["Hoard: Step 1 · Bridge v1", "Hoard: Step 2 · Tower v1"])
        bridge, tower, lamp = actors[0], actors[1], actors[2]
        self.assertNear(at(bridge), BRIDGE_LATER)
        self.assertNear(at(tower), TOWER_TO)
        self.assertNear(at(lamp), TOWER_AT)
        self.assertEqual(tower.scale, (1.0, 1.0, 2.0))
        self.assertIn("East: Applied 3 changes.", fake.dialogs[-1][1])
        self.assertIn("Hoard does not save the level", fake.dialogs[-1][1])
        done = self.call(f"/api/jobs/{job['id']}")
        self.assertEqual((done["status"], done["applied"]["tool"], done["applied"]["file"], done["applied"]["engine"]),
                         ("ready", "unreal", "/Game/Maps/Harbor", "5.4.4-0+++UE5"))
        self.assertEqual(done["applied"]["steps"][1]["skipped"], [{"object": "Lamp", "reason": "several actors have this label"},
                                                                  {"object": "Ghost", "reason": "not in this level"}])
        # Restore last apply: everything back in one transaction, reported to Hoard.
        fake, editor = self.load(actors=actors)
        editor.restore_last_apply()
        self.assertIn("Put 2 actor(s) back", fake.dialogs[0][1])
        self.assertEqual(fake.transactions, ["Hoard: restore last apply"])
        self.assertNear(at(bridge), BRIDGE_AT)
        self.assertNear(at(tower), TOWER_AT)
        self.assertEqual(sorted(self.call(f"/api/jobs/{job['id']}")["restored"]["objects"]), ["Bridge", "Tower"])
        editor.restore_last_apply()
        self.assertIn("No applied plan to restore", fake.dialogs[-1][1])
        self.assertEqual(tree_digest(self.project), self.before)

    def test_failed_step_and_moved_actors(self):
        self.pair()
        actors = self.level()
        bridge, tower = actors[0], actors[1]
        tower.fail_move = True
        job = self.stage()["job"]
        fake, editor = self.load(actors=actors)
        editor.apply_plans()
        done = self.call(f"/api/jobs/{job['id']}")
        self.assertEqual(done["status"], "ready")
        self.assertIn("Applied steps 1 to 1, stopped at step 2.", done["message"])
        self.assertIn("Tower is locked", done["message"])
        self.assertEqual(len(done["applied"]["steps"]), 1)
        self.assertNear(at(bridge), BRIDGE_TO)            # step 1 kept, step 2's bridge move put back
        self.assertNear(at(tower), TOWER_AT)
        # Restore after a stopped plan undoes step 1.
        tower.fail_move = False
        fake, editor = self.load(actors=actors)
        editor.restore_last_apply()
        self.assertNear(at(bridge), BRIDGE_AT)
        # A bridge moved since the review: left alone unless the second question is answered Yes.
        bridge.location = (bridge.location[0] + 50, bridge.location[1], bridge.location[2])
        job = self.stage(steps=(("build", "bridge", "b1"),))["job"]
        fake, editor = self.load(actors=actors, answer=["yes", "no"])
        editor.apply_plans()
        self.assertIn("1 actor(s) moved since the review", fake.dialogs[1][1])
        self.assertIn("nothing to apply; the plan stays in Hoard", fake.dialogs[-1][1])
        self.assertEqual(self.call(f"/api/jobs/{job['id']}")["status"], "queued")
        fake, editor = self.load(actors=actors, answer=["yes", "yes"])
        editor.apply_plans()
        self.assertNear(at(bridge), BRIDGE_TO)
        self.assertEqual(self.call(f"/api/jobs/{job['id']}")["status"], "ready")


if __name__ == "__main__":
    unittest.main()
