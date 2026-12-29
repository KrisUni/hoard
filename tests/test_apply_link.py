"""Canvas 1.26: staged application. Plans staged on the board as `apply` jobs, the Blender routes, and the Unreal
editor script's Apply plans and Restore last apply against a real Hoard server and the stand-in `unreal` module."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from classic_boards import add_gates  # noqa: E402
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
             "pick": "bridge", "pickInfo": {"by": "person", "revisionId": "b1"}}
    data = {"boards": [{"id": "east", "title": "East", "recipe": "location", "stage": "build", "cameras": [],
                        "frames": {"build": build, "game": {"cards": [], "approvals": [], "approvalId": None}}}]}
    add_gates(data)
    return data


def actor(label, transform):
    u = uconvert.actor_from_hoard(transform)
    return fake_unreal.StaticMeshActor(label + "_0", label, location=tuple(u["location"]), rotation=tuple(u["rotation"]),
                                       scale=tuple(u["scale"]))


def at(a):
    return uconvert.actor_to_hoard(list(a.location), list(a.rotation), list(a.scale))


DESTINATION = {"project": "Harbor", "level": "/Game/Maps/Harbor"}


class PlanFixture(UnrealFixture):
    def setUp(self):
        super().setUp()
        self.state.unreal.level({**DESTINATION, "actors": [], "cameras": []})
        revision = self.call("/api/workspace/boards")["revision"]
        self.call("/api/workspace/boards", {"revision": revision, "data": plan_boards()})

    def stage(self, tool="unreal", steps=(("build", "bridge", "b1"), ("build", "tower", "t1")), expected=200):
        return self.call("/api/apply-data/plan", {**(DESTINATION if tool == "unreal" else {}), "board": "east", "stage": "build", "tool": tool, "by": "Sam",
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
        self.assertEqual([(s["cardName"], s["version"], s["picked"]) for s in steps], [("Bridge", 1, True), ("Tower", 1, False)])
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

    def test_unreal_requires_a_sent_destination(self):
        plan = {"board": "east", "stage": "build", "tool": "unreal",
                "steps": [{"stage": "build", "card": "bridge", "revision": "b1"}]}
        for target in ({}, {**DESTINATION, "level": "/Game/Maps/Other"}, {**DESTINATION, "project": "Wrong"}):
            self.call("/api/apply-data/plan", {**plan, **target}, expected=400)
        _, token = self.pair()
        job = self.stage()["job"]
        self.assertEqual(job["plan"]["target"], DESTINATION)
        for op in ("preview", "claim", "result"):
            for wrong in ({}, {**DESTINATION, "level": "/Game/Maps/Other"}, {**DESTINATION, "project": "Other"}):
                self.call(f"/api/unreal/plans/{job['id']}/{op}", {**wrong, "actors": []}, token=token, expected=400)
        self.assertEqual(self.call(f"/api/jobs/{job['id']}")["status"], "queued")

    def test_pre_upgrade_plan_cannot_be_claimed_or_auto_restored(self):
        _, token = self.pair()
        steps = self.stage()["job"]["plan"]["steps"]
        old = self.state.jobs.create_apply(board="east", stage="build", tool="unreal", steps=steps)
        route = f"/api/unreal/plans/{old['id']}"
        self.call(route + "/claim", DESTINATION, token=token, expected=400)
        self.call(route + "/preview", {**DESTINATION, "actors": []}, token=token, expected=400)
        # Keep a late result from an earlier editor visible in history.
        actor_row = {"label": "Bridge", **uconvert.actor_from_hoard(BRIDGE_AT)}
        result = self.call(route + "/result", {**DESTINATION, "actors": [actor_row]}, token=token)
        self.assertEqual(result["status"], "ready")
        self.call(route + "/restore-preview", {**DESTINATION, "actors": [actor_row]}, token=token, expected=400)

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
                          "Restore last apply", "Proposal tests", "Check connection"])
        editor.apply_plans()
        self.assertIn("No plans are waiting", fake.dialogs[-1][1])
        job = self.stage()["job"]
        # No leaves the plan waiting and the level unchanged.
        no, editor = self.load(actors=actors, answer="no")
        editor.apply_plans()
        text = no.dialogs[0][1]
        self.assertIn("Apply the plan from East (2 steps) to /Game/Maps/Harbor.Harbor?", text)
        self.assertIn("Step 1 · Bridge v1: 1 to apply", text)
        self.assertIn("Step 2 · Tower v1: 2 to apply (not picked)", text)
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


class ApplyFailures(PlanFixture):
    load = test_unreal_link.EditorScriptTest.load
    level = UnrealApplyTest.level

    def begin(self):
        self.pair()
        self.actors = self.level()
        self.fake, self.editor = self.load(actors=self.actors)
        self.job_id = self.stage()['job']['id']

    def job(self):
        return self.call('/api/jobs/' + self.job_id)

    def test_other_project_or_level_cannot_consume_plan(self):
        self.begin()
        for level in ("/Game/Maps/Other.Other", "/Temp/Untitled_1.Untitled_1", "/Game/Maps/Harbor.Harbor"):
            fake, editor = self.load(actors=self.actors, world_path=level)
            if level == "/Game/Maps/Harbor.Harbor":
                fake.SystemLibrary.get_game_name = lambda: "Different project"
            editor.apply_plans()
            self.assertEqual(fake.transactions, [])
            self.assertIn("waiting for Harbor", fake.dialogs[-1][1])
            self.assertEqual(self.job()["status"], "queued")
            self.assertNear(at(self.actors[0]), BRIDGE_AT)

    def test_same_label_and_transform_do_not_authorize_restore(self):
        self.begin()
        self.editor.apply_plans()
        old = self.actors[0]
        replacement = actor("Bridge", BRIDGE_LATER)
        self.assertEqual(old.get_name(), replacement.get_name())
        replacement.actor_guid = old.actor_guid  # another instance of the same streamed level
        self.actors[0] = replacement
        _, editor = self.load(actors=self.actors)
        editor.restore_last_apply()
        self.assertEqual(replacement.modified, 0)
        self.assertNear(at(replacement), BRIDGE_LATER)
        self.assertNear(at(self.actors[1]), TOWER_AT)
        self.assertIn("different actor", self.job()["partialRestore"]["left"][0]["reason"])
        self.actors[0] = old
        _, editor = self.load(actors=self.actors)
        editor.restore_last_apply()
        self.assertNear(at(old), BRIDGE_AT)
        self.assertIn("restored", self.job())

    def test_unavailable_identity_is_skipped(self):
        self.begin()
        self.actors[0].actor_instance_guid = "0" * 32
        self.editor.apply_plans()
        self.assertEqual(self.actors[0].modified, 0)
        self.assertIn("identity unavailable", self.fake.dialogs[0][1])
        self.assertNear(at(self.actors[1]), TOWER_TO)

    def test_replacement_during_confirmation_aborts(self):
        self.begin()
        def replace(*_):
            self.actors[0].actor_instance_guid = "1" * 32
            return True
        with patch.object(self.editor, "_confirm", replace):
            self.editor.apply_plans()
        self.assertEqual(self.job()["status"], "queued")
        self.assertEqual(self.fake.transactions, [])

    def test_replacement_during_restore_confirmation_aborts(self):
        self.begin()
        self.editor.apply_plans()
        def replace(*_):
            self.actors[0].actor_guid = "1" * 32
            return True
        with patch.object(self.editor, "_confirm", replace):
            self.editor.restore_last_apply()
        self.assertNotIn("restored", self.job())
        self.assertNear(at(self.actors[0]), BRIDGE_LATER)
        self.assertNear(at(self.actors[1]), TOWER_TO)

    def test_same_level_in_another_project_cannot_restore(self):
        self.begin()
        self.editor.apply_plans()
        self.fake.SystemLibrary.get_game_name = lambda: "Another project"
        self.editor.restore_last_apply()
        self.assertNotIn("restored", self.job())
        self.assertNear(at(self.actors[0]), BRIDGE_LATER)

    def test_scale_failure_leaves_no_partial_transform(self):
        self.begin()
        bridge = self.actors[0]
        setter = bridge.set_actor_scale3d
        attempts = 0

        def fail_once(value):
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise RuntimeError('Simulated scale failure')
            return setter(value)

        with patch.object(bridge, 'set_actor_scale3d', fail_once):
            self.editor.apply_plans()
        self.assertNear(at(bridge), BRIDGE_AT)

    def test_refused_move_cannot_be_recorded_as_success(self):
        self.begin()
        with patch.object(self.actors[0], 'set_actor_location_and_rotation', return_value=False):
            self.editor.apply_plans()
        job = self.job()
        records = [o for step in (job.get('applied') or {}).get('steps', [])
                   for o in step['objects'] if o['object'] == 'Bridge']
        if records:
            self.assertNear(records[-1]['after'], at(self.actors[0]))
        else:
            self.assertNear(at(self.actors[0]), BRIDGE_AT)

    def test_restore_after_result_delivery_failure(self):
        self.begin()
        original = self.editor.client.Hoard.plan_step

        def interrupted(client, job_id, op, body=None):
            if op == 'result':
                raise self.editor.client.HoardError('Simulated disconnect')
            return original(client, job_id, op, body)

        with patch.object(self.editor.client.Hoard, 'plan_step', interrupted):
            self.editor.apply_plans()
        self.editor.apply_plans()
        self.editor.restore_last_apply()
        self.assertNear(at(self.actors[0]), BRIDGE_AT)

    def test_readback_detects_silent_failure(self):
        self.begin()
        with patch.object(self.actors[0], "set_actor_location_and_rotation", return_value=True):
            self.editor.apply_plans()
        self.assertEqual(self.job()["status"], "failed")
        self.assertNear(at(self.actors[0]), BRIDGE_AT)

    def test_failed_rollback_records_the_observed_pose(self):
        self.begin()
        bridge = self.actors[0]
        setter = bridge.set_actor_location_and_rotation
        def refuse_rollback(*args):
            if bridge.modified > 1:
                return False
            return setter(*args)
        with patch.object(bridge, "set_actor_location_and_rotation", refuse_rollback), \
                patch.object(bridge, "set_actor_scale3d", side_effect=RuntimeError("locked scale")):
            self.editor.apply_plans()
        self.assertEqual(self.job()["status"], "ready")
        self.assertNear(self.job()["applied"]["steps"][0]["objects"][0]["after"], at(bridge))
        self.editor.restore_last_apply()
        self.assertNear(at(bridge), BRIDGE_AT)

    def test_lost_acknowledgements_do_not_repeat_writes(self):
        self.begin()
        for op, action in [("result", "apply_plans"), ("restore", "restore_last_apply")]:
            original = self.editor.client.Hoard.plan_step
            def lose_reply(client, job, operation, body=None):
                response = original(client, job, operation, body)
                if operation == op:
                    raise self.editor.client.HoardError("lost reply")
                return response
            with patch.object(self.editor.client.Hoard, "plan_step", lose_reply):
                getattr(self.editor, action)()
            activity = self.job()["activity"]
            writes = [a.modified for a in self.actors]
            self.fake, self.editor = self.load(actors=self.actors)
            self.editor.apply_plans()
            self.assertEqual(self.job()["activity"], activity)
            self.assertEqual([a.modified for a in self.actors], writes)
            self.assertFalse(list(self.editor._outbox(self.editor._hoard()[0]).glob("*.json")))
        self.assertIn("restored", self.job())

    def test_restore_retry_skips_later_edits_and_completed_actors(self):
        self.begin()
        self.editor.apply_plans()
        bridge, tower = self.actors[:2]
        saved = bridge.location
        bridge.location = (800, 700, 600)
        self.editor.restore_last_apply()
        self.assertEqual(bridge.location, (800, 700, 600))
        self.assertNear(at(tower), TOWER_AT)
        self.assertNotIn("restored", self.job())
        self.assertEqual(self.job()["partialRestore"]["left"][0]["object"], "Bridge")
        self.assertEqual(self.editor._hoard()[0].applied()["plans"][0]["objects"], ["Bridge"])
        bridge.location = saved
        tower.location = (200, 200, 200)
        self.editor.restore_last_apply()
        self.assertNear(at(bridge), BRIDGE_AT)
        self.assertEqual(tower.location, (200, 200, 200))
        self.assertCountEqual(self.job()["restored"]["objects"], ["Bridge", "Tower"])

    def test_restore_refused_and_disconnected(self):
        self.begin()
        self.editor.apply_plans()
        self.actors[0].fail_move = True
        self.editor.restore_last_apply()
        self.assertNotIn("restored", self.job())
        self.assertNear(at(self.actors[1]), TOWER_TO)
        self.actors[0].fail_move = False
        original = self.editor.client.Hoard.plan_step
        def interrupt(client, job, op, body=None):
            if op == "restore":
                raise self.editor.client.HoardError("offline")
            return original(client, job, op, body)
        with patch.object(self.editor.client.Hoard, "plan_step", interrupt):
            self.editor.restore_last_apply()
        self.assertNear(at(self.actors[0]), BRIDGE_AT)
        self.assertNotIn("restored", self.job())
        writes = self.actors[0].modified
        self.editor.restore_last_apply()
        self.assertIn("restored", self.job())
        self.assertEqual(self.actors[0].modified, writes)

    def test_interruption_between_setters(self):
        self.begin()
        bridge = self.actors[0]
        with patch.object(bridge, "set_actor_scale3d", side_effect=SystemExit), self.assertRaises(SystemExit):
            self.editor.apply_plans()
        self.assertEqual(self.job()["status"], "working")
        self.fake, self.editor = self.load(actors=self.actors)
        self.editor.restore_last_apply()
        self.assertNear(at(bridge), BRIDGE_AT)
        self.assertIn("restored", self.job())

    def test_interruption_during_step(self):
        self.begin()
        write = self.editor._write_step
        def interrupt(*args):
            write(*args)
            raise SystemExit
        with patch.object(self.editor, "_write_step", interrupt), self.assertRaises(SystemExit):
            self.editor.apply_plans()
        self.assertEqual(self.job()["status"], "working")
        self.fake, self.editor = self.load(actors=self.actors)
        self.editor.restore_last_apply()
        self.assertNear(at(self.actors[0]), BRIDGE_AT)
        self.assertIn("restored", self.job())

    def test_dry_run_shows_every_page_and_allows_cancellation(self):
        self.begin()
        fake, editor = self.load(actors=self.actors, answer=["yes", "no"])
        self.assertFalse(editor._confirm("Confirm?", [f"Actor {i}" for i in range(45)], "Apply?"))
        self.assertIn("Actor 44", fake.dialogs[-1][1])
        self.assertEqual(fake.transactions, [])

    def test_restore_order_follows_application(self):
        self.begin()
        self.stage()
        client = self.editor._hoard()[0]
        first, second = client.plans()['plans']
        self.editor.apply_plan(client, second)
        self.actors[0].location = (100, -200, 50)
        self.editor.apply_plan(client, first)
        plans = client.applied()['plans']
        self.assertEqual(len(plans), 2)
        self.assertEqual(plans[0]['id'], first['id'], 'The last applied plan should come first.')



if __name__ == "__main__":
    unittest.main()
