"""Both clients use the real local API without an editor tab."""
import base64
import json
from pathlib import Path
import unittest
from unittest.mock import patch

import test_gate_control as gates
import parts
import registry
import server_runs


class BrowserFreeTests(unittest.TestCase):
    def setUp(self):
        gates.GateControlTest.setUp(self)
        self.ws = self.state.workspace
        self.board.pop("control")
        self.board["title"] = "Death Knight"
        self.model = parts.build_glb({"format": parts.FORMAT, "parts": [
            dict(name="Body", shape="box", position=[0, 0, 1], size=[.5, .3, 1.8])]})
        frame = self.board["frames"]["geometry"]
        for key, name, data in [("knight", "knight.glb", self.model), ("walk", "walk.mp4", b"walk")]:
            revision = dict(self.ws.upload(name, data), id="r1", title=key)
            frame["cards"].append(dict(id=key, caption=key, revisionId="r1", revisions=[revision]))
        revision = self.ws.save("boards", self.request["revision"],
                                dict(boards=[self.board], activeBoard="test"), reconcile=True)["revision"]
        self.pin = dict(board="test", stage="geometry", card="knight", revision_id="r1")
        self.create = dict(self.pin, revision=revision, mode="animation_layered")

    def test_card_image_needs_a_current_shared_card_and_no_job(self):
        doc = self.ws.load("boards")
        board = doc["data"]["boards"][0]
        png = b"\x89PNG\r\n\x1a\npreview"
        card = board["frames"]["geometry"]["cards"][0]
        card["revisions"][0]["preview"] = self.ws.upload("preview.png", png)["url"]
        saved = self.ws.save("boards", doc["revision"], doc["data"], reconcile=True)
        args = dict(board="test", gate="geometry", card=card["id"], revision_id=card["revisionId"])
        response = self.codex.respond(dict(jsonrpc="2.0", id=1, method="tools/call",
                                           params=dict(name="get_card_picture", arguments=args)))
        image = response["content"][0]
        self.assertEqual(image["type"], "image")
        self.assertEqual(base64.b64decode(image["data"]), png)
        self.assertFalse(self.codex.call("list", {})["jobs"])
        with self.assertRaises(ValueError):
            self.codex.call("card_picture", dict(args, revision_id="old"))
        board["control"] = ""
        self.ws.save("boards", saved["revision"], doc["data"], reconcile=True)
        with self.assertRaises(ValueError):
            self.codex.call("card_picture", args)

    def test_browser_and_bridge_share_the_saved_graph_and_review(self):
        doc = self.ws.load("boards")
        board = doc["data"]["boards"][0]
        board["gates"].insert(0, dict(id="concept", kind="concept", label="Concept"))
        def image(key):
            revision = dict(self.ws.upload(key + ".png", key.encode()), id=key + "-1", title=key)
            return dict(id=key, caption=key, revisionId=revision["id"], revisions=[revision])
        tower, arches, roof = map(image, ("tower", "arches", "roof"))
        tower["revisions"][0]["markup"] = {"layers":[{"type":"note", "text":"Stone"}]}
        board["frames"]["concept"] = dict(cards=[tower, arches, roof,
            dict(kind="note", id="shared", text="Keep three arches"),
            dict(kind="note", id="secret", text="private note", private=True),
            dict(kind="note", id="other", text="Only ice", branch="ice")],
            pick="tower", groups=[dict(id="g", title="Study", cardIds=["tower","secret"])],
            links=[{"from":"tower", "to":"arches"}, {"from":"secret", "to":"arches"}])
        board["links"] = [{"from":dict(stage="concept", cardId="tower"),
                           "to":dict(stage="geometry", cardId="knight")}]
        revision = self.ws.save("boards", doc["revision"], doc["data"], reconcile=True)["revision"]
        details = self.codex.call("gates", dict(board="test", gate="concept", details=True))
        self.assertEqual(len(details["boards"][0]["gates"]), 1)
        self.assertIn("Keep three arches", json.dumps(details))
        self.assertNotIn("secret", json.dumps(details))
        self.assertNotIn("private note", json.dumps(details))
        self.assertNotIn("Keep three arches", json.dumps(self.codex.call("gates", {})))
        pin = dict(boardId="test", stage="concept", cardId="tower", revisionId="tower-1", cardOnly=True)
        request = dict(board="test", boardRevision=revision, gateIntent=dict(note="At dusk"),
                       dependencies=[pin], stage="whitebox", context="", requestId="a"*32)
        direct = self.state.jobs.handle("POST", "/api/jobs", request)
        self.state.jobs.handle("POST", "/api/jobs/"+direct["id"]+"/cancel", {})
        started = self.codex.call("gate_command", dict(board="test", gate="whitebox", action="run", note="At dusk",
                                                      request_id="same", revision=revision))
        paired = self.codex.call("claim", dict(job_id=started["job_id"]))
        for key in ("inputs", "context", "request", "revision", "route"):
            self.assertEqual(direct[key], paired[key])
        self.assertEqual([i["name"] for i in paired["inputs"]], ["tower", "arches", "knight", "Saved review annotations"])
        for text in ("Keep three arches", "tower -> Concept / arches", "Stone", "Study"):
            self.assertIn(text, paired["context"])
        for text in ("Only ice", "private note", "secret"):
            self.assertNotIn(text, json.dumps(paired))
        with self.assertRaisesRegex(ValueError, "inputs changed"):
            self.state.jobs.handle("POST", "/api/jobs", dict(request, dependencies=[]))

    def test_create_run_submit_and_review(self):
        child = self.codex.call("ensure_workflow", self.create)
        self.assertTrue(child["created"])
        self.assertEqual(self.claude.call("ensure_workflow", self.create), dict(child, created=False))
        cmd = dict(board=child["board"], revision=child["revision"], gate="blocking",
                   action="run", request_id="run1", note="Make a run loop",
                   references=[dict(self.pin, card="walk")])
        started = self.claude.call("gate_command", cmd)
        self.assertEqual(started["status"], "started")
        self.assertEqual(self.claude.call("gate_command", cmd), started)
        job = dict(job_id=started["job_id"])
        self.assertFalse(self.codex.call("list", {})["jobs"])
        with self.assertRaises(ValueError):
            self.codex.call("claim", job)
        with self.assertRaises(ValueError):
            self.codex.call("gate_command", dict(cmd, request_id="race"))
        brief = self.claude.call("claim", job)
        self.assertIn("Make a run loop", brief["request"])
        self.assertNotIn("private note", json.dumps(brief))
        self.assertEqual(len(brief["inputs"]), 2)
        for i, data in enumerate((self.model, b"walk")):
            chunk = self.claude.call("read", dict(job, index=i))
            self.assertEqual(base64.b64decode(chunk["data"]), data)
        path = Path(brief["outputDirectory"]) / "run.glb"
        path.write_bytes(self.model)
        self.claude.call("file", dict(job, path=str(path)))
        result = self.claude.call("finish", job)
        self.assertEqual(result["status"], "ready")
        self.assertEqual(self.claude.call("finish", job), result)
        data = self.ws.load("boards")["data"]
        self.assertEqual(data["activeBoard"], "test")
        frame = data["boards"][1]["frames"]["blocking"]
        self.assertEqual(len(frame["cards"]), 1)
        self.assertFalse(frame["approvals"])
        self.assertFalse(frame["pick"])
        card = frame["cards"][0]
        self.assertEqual(card["id"], result["presentation"]["card"])
        self.assertFalse(card["revisions"][0].get("earlier"))

    def test_reject_stale_and_private_sources(self):
        with self.assertRaises(ValueError):
            self.codex.call("ensure_workflow", dict(self.create, revision_id="old"))
        child = self.codex.call("ensure_workflow", dict(self.create, mode="vfx_layered"))
        doc = self.ws.load("boards")
        doc["data"]["boards"][0]["control"] = ""
        self.ws.save("boards", child["revision"], doc["data"], reconcile=True)
        self.assertFalse(self.codex.call("gates", {})["boards"])
        with self.assertRaises(ValueError):
            self.codex.call("ensure_workflow", self.create)

    def test_a_change_to_another_board_does_not_refuse_a_run_or_a_linked_board(self):
        other = dict(id="other", title="Other", frames={"concept": {"cards": []}})
        run = dict(board="test", revision=self.create["revision"], gate="geometry", action="run", request_id="one")

        def save(**board):
            doc = self.ws.load("boards")
            doc["data"]["boards"] = [{**b, **board} if b["id"] == "test" else b for b in doc["data"]["boards"] if b["id"] != "other"]
            return self.ws.save("boards", doc["revision"], {**doc["data"], "boards": [*doc["data"]["boards"], other]})

        save()
        # Another board also changes between the check and the new job.
        brief = server_runs.brief
        with patch("server_runs.brief", side_effect=lambda *args, **kwargs: (other.update(title="Again"), save(), brief(*args, **kwargs))[-1]):
            self.assertEqual(self.codex.call("gate_command", run)["status"], "started")
        self.assertTrue(self.codex.call("ensure_workflow", self.create)["created"])
        save(title="Renamed")
        with self.assertRaisesRegex(ValueError, "Board changed"):
            self.codex.call("ensure_workflow", dict(self.create, mode="vfx_layered"))

    def test_private_notes_and_sibling_directions_stay_out_of_brief(self):
        doc = self.ws.load("boards")
        frame = doc["data"]["boards"][0]["frames"]["geometry"]
        frame["cards"].extend([
            dict(id="public", kind="note", text="Use a heavy stride"),
            dict(id="secret", kind="note", private=True, text="private note"),
            dict(id="other", kind="note", branch="other", text="other direction")])
        rev = self.ws.save("boards", doc["revision"], doc["data"], reconcile=True)["revision"]
        started = self.codex.call("gate_command", dict(board="test", revision=rev, action="run", gate="geometry",
                                  request_id="notes", card="knight", revision_id="r1"))
        brief = self.codex.call("claim", dict(job_id=started["job_id"]))
        self.assertIn("Use a heavy stride", brief["context"])
        self.assertEqual(brief["route"]["notes"], ["public"])
        self.assertNotIn("private note", json.dumps(brief))
        self.assertNotIn("other direction", json.dumps(brief))

    def test_brief_shares_the_whole_thread_but_pins_only_what_it_is_built_from(self):
        doc = self.ws.load("boards")
        board = doc["data"]["boards"][0]
        for at, kind in enumerate(("concept", "palette")):
            board["gates"].insert(at, dict(id=kind, kind=kind, label=kind))
            revision = dict(self.ws.upload(kind + ".png", kind.encode()), id=kind, title=kind)
            board["frames"][kind] = dict(pick=kind, cards=[dict(id=kind, caption=kind, revisionId=kind, revisions=[revision])])
        brief = server_runs.brief(self.ws, doc, board, dict(gate="geometry"))
        self.assertEqual([item["name"] for item in brief["inputs"]], ["concept", "palette"])
        self.assertEqual([pin["stage"] for pin in brief["dependencies"]], ["concept"])
        board["frames"]["concept"]["pick"] = None
        with self.assertRaisesRegex(ValueError, "Choose a concept"):
            server_runs.brief(self.ws, doc, board, dict(gate="palette"))

    def test_a_referenced_model_replaces_the_picked_card_as_the_source(self):
        doc = self.ws.load("boards")
        board = doc["data"]["boards"][0]
        kinds = ("materials", "texturing", "skinning")
        board["gates"] = [dict(id=kind, kind=kind, label=kind) for kind in kinds]
        board["frames"] = {kind: dict(cards=[]) for kind in kinds}
        for stage, key, suffix in (("materials", "old", ".glb"), ("materials", "new", ".glb"),
                                   ("materials", "clip", ".mp4"), ("texturing", "painted", ".glb")):
            revision = dict(self.ws.upload(key + suffix, self.model if suffix == ".glb" else b"clip"), id=key, title=key)
            board["frames"][stage]["cards"].append(dict(id=key, caption=key, revisionId=key, revisions=[revision]))
        board["frames"]["materials"]["pick"] = "old"
        # The model files are identical here, so the saved sources are compared, not the inputs.
        for gate, stage, key, expected in (("texturing", "materials", "new", ["new"]),
                                           ("skinning", "texturing", "painted", ["painted"]),
                                           ("texturing", "materials", "clip", ["old", "clip"])):
            reference = dict(board="test", stage=stage, card=key, revision_id=key)
            brief = server_runs.brief(self.ws, doc, board, dict(gate=gate, references=[reference]))
            self.assertEqual([pin["cardId"] for pin in brief["dependencies"]], expected)
            self.assertIn("old", brief["context"], "the picked card still travels with the job")

    def test_an_approved_model_runs_after_the_card_it_was_made_from_is_removed(self):
        doc = self.ws.load("boards")
        board = doc["data"]["boards"][0]
        kinds = ("texturing", "skinning", "animation")
        board["gates"] = [dict(id=kind, kind=kind, label=kind) for kind in kinds]
        board["frames"] = {kind: dict(cards=[]) for kind in kinds}
        for kind in ("texturing", "skinning"):
            revision = dict(self.ws.upload(kind + ".glb", self.model), id=kind, title=kind)
            board["frames"][kind] = dict(pick=kind, cards=[dict(id=kind, caption=kind, revisionId=kind, revisions=[revision])])
        pin = lambda card: dict(boardId="test", stage="texturing", cardId=card, revisionId=card, cardOnly=True)
        skinning = board["frames"]["skinning"]
        skinning["cards"][0]["revisions"][0]["dependencies"] = [pin("removed")]
        run = lambda: server_runs.brief(self.ws, doc, board, dict(gate="animation"))
        with self.assertRaisesRegex(ValueError, "Review the changed source"):
            run()
        approval = dict(id="ok", cardId="skinning", revisionId="skinning", dependencies=[pin("texturing")])
        skinning.update(approvals=[approval], approvalId="ok")
        self.assertEqual([item["cardId"] for item in run()["dependencies"]], ["skinning"])
        reference = dict(board="test", stage="skinning", card="skinning", revision_id="skinning")
        for change in (dict(revisionId="other"), dict(dependencies=[pin("removed")])):
            skinning["approvals"] = [dict(approval, **change)]
            with self.assertRaisesRegex(ValueError, "Review the changed source|Source changed"):
                server_runs.brief(self.ws, doc, board, dict(gate="animation", references=[reference]))

    def test_a_mixed_board_pins_the_model_and_the_motion(self):
        doc = self.ws.load("boards")
        board = doc["data"]["boards"][0]
        files = dict(concept="png", skinning="glb", lighting="png", anim_brief="png", refinement="mp4", vfx_concept="png")
        kinds = ["concept", "skinning", "lighting", "anim_brief", "key_poses", "refinement", "vfx_concept", "shape", "in_game"]
        board["gates"] = [dict(id=kind, kind=kind, label=kind) for kind in kinds]
        board["frames"] = {kind: dict(cards=[]) for kind in kinds}
        for kind, extension in files.items():
            revision = dict(self.ws.upload(f"{kind}.{extension}", kind.encode()), id=kind, title=kind)
            board["frames"][kind] = dict(pick=kind, cards=[dict(id=kind, caption=kind, revisionId=kind, revisions=[revision])])
        # The same choices as sources in web/gates.js. See tests/test-gates.mjs.
        pins = lambda stage: [pin["stage"] for pin in server_runs.upstream(board, stage)]
        self.assertEqual(pins("key_poses"), ["anim_brief", "concept", "skinning"])
        self.assertEqual(pins("shape"), ["vfx_concept", "concept", "refinement", "skinning"])
        self.assertIn("Keep the pinned rig", server_runs.brief(self.ws, doc, board, dict(gate="key_poses"))["context"])
        self.assertNotIn("Keep the pinned rig", server_runs.brief(self.ws, doc, board, dict(gate="shape"))["context"])
        self.assertEqual(registry.gate_mode(board, "in_game"), "vfx_layered")
        # A model that the request names replaces the picked one here too.
        revision = dict(self.ws.upload("rig2.glb", b"rig2"), id="rig2", title="rig2")
        board["frames"]["skinning"]["cards"].append(dict(id="rig2", caption="rig2", revisionId="rig2", revisions=[revision]))
        reference = dict(board="test", stage="skinning", card="rig2", revision_id="rig2")
        brief = server_runs.brief(self.ws, doc, board, dict(gate="key_poses", references=[reference]))
        self.assertEqual([pin["cardId"] for pin in brief["dependencies"]], ["anim_brief", "concept", "rig2"])

    def late_gate(self):
        """A character board whose twelve earlier gates each hold one picked file, plus a walk clip nobody picked."""
        doc = self.ws.load("boards")
        board = doc["data"]["boards"][0]
        kinds = ["concept", "palette", "style_sheet", "whitebox", "geometry", "uv", "materials", "texturing", "skinning",
                 "variants", "collision", "optimization"]
        board["gates"] = [dict(id=kind, kind=kind, label=kind) for kind in [*kinds, "lighting"]]
        board["frames"] = {"lighting": dict(cards=[])}
        for kind in [*kinds, "walk"]:
            revision = dict(self.ws.upload(kind + ".png", kind.encode().ljust(20)), id=kind, title=kind)
            card = dict(id=kind, caption=kind, revisionId=kind, revisions=[revision])
            if kind == "walk":
                board["frames"]["skinning"]["cards"].append(card)
            else:
                board["frames"][kind] = dict(pick=kind, cards=[card])
        rev = self.ws.save("boards", doc["revision"], doc["data"], reconcile=True)["revision"]
        reference = lambda stage, card: dict(board="test", stage=stage, card=card, revision_id=card)
        return kinds, dict(board="test", revision=rev, gate="lighting", action="run", request_id="late",
                           references=[reference("skinning", "walk"), reference("uv", "uv")])

    def test_a_late_gate_runs_with_every_earlier_file_and_a_requested_clip(self):
        kinds, command = self.late_gate()
        job = dict(job_id=self.claude.call("gate_command", command)["job_id"])
        inputs = self.claude.call("claim", job)["inputs"]
        self.assertCountEqual([item["name"] for item in inputs], [*kinds, "walk"])
        for index, item in enumerate(inputs):
            chunk = self.claude.call("read", dict(job, index=index))
            self.assertEqual(base64.b64decode(chunk["data"]), item["name"].encode().ljust(20))

    def test_a_full_job_keeps_what_was_requested_and_names_what_was_left_out(self):
        kinds, command = self.late_gate()
        doc = self.ws.load("boards")
        brief = server_runs.brief(self.ws, doc, doc["data"]["boards"][0], command)
        required = [item["name"] for item in brief["inputs"] if not item.get("background")]
        # The UV file was background until the person asked for it.
        self.assertTrue({"walk", "uv", "concept"} <= set(required), required)
        with patch("jobs.MAX_SHARED_BYTES", 20 * (len(required) + 1)):
            job = dict(job_id=self.claude.call("gate_command", command)["job_id"])
        inputs = self.claude.call("claim", job)["inputs"]
        shared = [item["name"] for item in inputs if item["sha256"]]
        self.assertEqual(len(shared), len(required) + 1)
        self.assertTrue(set(required) <= set(shared))
        self.assertTrue(all("Left out" in item["unavailable"] for item in inputs if not item["sha256"]))
        self.assertEqual(len(inputs), len(kinds) + 1)

    def test_classic_board_lock_and_input_change(self):
        doc = self.ws.load("boards")
        board = doc["data"]["boards"][0]
        board["gates"][0]["locked"] = True
        rev = self.ws.save("boards", doc["revision"], doc["data"], reconcile=True)["revision"]
        cmd = dict(board="test", revision=rev, action="run", gate="geometry", request_id="alternate",
                   card="knight", revision_id="r1")
        with self.assertRaisesRegex(ValueError, "locked"):
            self.codex.call("gate_command", cmd)
        del board["gates"]
        cmd["revision"] = self.ws.save("boards", rev, doc["data"], reconcile=True)["revision"]
        job = dict(job_id=self.codex.call("gate_command", cmd)["job_id"])
        card = board["frames"]["geometry"]["cards"][0]
        card["revisions"].append(dict(card["revisions"][0], id="r2"))
        card["revisionId"] = "r2"
        self.ws.save("boards", cmd["revision"], doc["data"], reconcile=True)
        with self.assertRaisesRegex(ValueError, "changed"):
            self.codex.call("claim", job)
