"""Staged application (Canvas 1.26): plans of saved 3D reviews applied in Blender or Unreal on a button press there.

A person stages a plan on the board: one to ten steps, each a saved 3D review with proposed transforms, for one tool.
Hoard keeps it as a job of kind "apply" with a snapshot of each review's transforms, so editing a review later does
not change a staged plan. The tool lists waiting plans, shows a dry run (which objects change, which are left alone
and why), applies only when the person confirms, and reports what it did; Restore in the tool reports back too.

Blender plans locally with its own copy of convert.py. Unreal sends the transforms of the actors whose labels the plan
names; Hoard plans with the same functions and answers with each actor's target in Unreal's units, so the editor
script only moves actors. Nothing here edits a board, approves anything or touches a project file.
"""

import re
import time

from registry import STAGES, _active_approval

TOOLS = ("blender", "unreal")


def _convert():
    from blender_link import convert
    return convert


def _unreal():
    from unreal_link import convert
    return convert


def _text(value, label, maximum, optional=False):
    if value is None and optional:
        return ""
    if not isinstance(value, str) or len(value) > maximum or (not optional and not value.strip()) or "\x00" in value:
        raise ValueError(f"{label} must contain {'at most' if optional else '1 to'} {maximum} characters.")
    return "".join(ch for ch in value if ord(ch) >= 32).strip()


def _now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


class ApplyPlans:
    def __init__(self, state):
        self.state = state

    # Staging on the board ---------------------------------------------------------------------

    def stage(self, body):
        if not isinstance(body, dict):
            raise ValueError("Send a JSON object.")
        convert = _convert()
        boards = self.state.blender._boards()
        board_id, stage = _text(body.get("board"), "Board", 240), _text(body.get("stage"), "Phase", 80)
        if board_id not in boards.boards or not boards.frame(board_id, stage):
            raise ValueError("That phase is no longer on the board.")
        tool = body.get("tool")
        if tool not in TOOLS:
            raise ValueError("Choose Blender or Unreal.")
        requested = body.get("steps")
        if not isinstance(requested, list) or not 1 <= len(requested) <= convert.MAX_STEPS:
            raise ValueError(f"Choose 1 to {convert.MAX_STEPS} reviews.")
        steps, seen = [], set()
        for item in requested:
            if not isinstance(item, dict):
                raise ValueError("Each step names a phase, a card and a revision.")
            step_stage, card_id, revision_id = (_text(item.get(k), k.title(), 240) for k in ("stage", "card", "revision"))
            if revision_id in seen:
                raise ValueError("A review can be a step only once.")
            seen.add(revision_id)
            card = boards.card(board_id, step_stage, card_id)
            if not card:
                raise ValueError("A chosen card is no longer on the board.")
            revisions = [r for r in card.get("revisions") or [] if isinstance(r, dict)]
            index = next((i for i, r in enumerate(revisions) if r.get("id") == revision_id), None)
            if index is None:
                raise ValueError("A chosen revision is no longer on its card.")
            spatial = revisions[index].get("spatial3d")
            entries = convert.proposal_entries(spatial if isinstance(spatial, dict) else {})
            if not entries:
                raise ValueError(f"{card.get('caption') or 'A card'} v{index + 1} has no saved review with proposed changes.")
            approval = _active_approval(boards.frame(board_id, step_stage) or {})
            steps.append({"stage": step_stage, "stageLabel": STAGES.get(step_stage, step_stage), "card": card_id,
                          "cardName": (card.get("caption") or "Card")[:240], "revision": revision_id, "version": index + 1,
                          "title": (revisions[index].get("title") or "")[:200],
                          "approved": bool(approval and approval.get("cardId") == card_id
                                           and approval.get("revisionId") == revision_id),
                          "entries": entries})
        target = None
        if tool == "unreal":
            target = self._destination(body)
            known = self.state.unreal.snapshot()["data"].get("levels") or {}
            if (known.get(target["level"]) or {}).get("project") != target["project"]:
                raise ValueError("Send this level from Unreal again, then choose its project and level.")
        job = self.state.jobs.create_apply(board=board_id, stage=stage, tool=tool, steps=steps, target=target,
                                           by=_text(body.get("by"), "Name", 80, optional=True))
        where = "Blender" if tool == "blender" else "Unreal"
        return {"job": job, "paired": bool(self.state.connections.extension(tool)),
                "message": f"Plan staged for {where}: {len(steps)} step{'s' if len(steps) != 1 else ''}. "
                           + ("In Blender, press Apply plan in the Hoard panel." if tool == "blender"
                              else "In Unreal, choose Hoard, Apply plans.")}

    # For the tools ------------------------------------------------------------------------------

    def pending(self, tool):
        boards = self.state.blender._boards()
        plans = []
        for job in self.state.jobs.applies(tool):
            board = boards.boards.get(job["board"]) or {}
            plans.append({"id": job["id"], "status": job["status"], "board": job["board"],
                          "boardTitle": board.get("title") or "", "created": job["created"],
                          "claimReceipt": job.get("claimReceipt"), "target": job["plan"].get("target"),
                          "by": job["plan"].get("by") or "", "steps": job["plan"]["steps"],
                          "objects": sorted({e["object"] for s in job["plan"]["steps"] for e in s["entries"]})})
        return {"plans": plans}

    @staticmethod
    def _remaining(job):
        restored = set(job.get("partialRestore", {}).get("objects", []))
        return [o for o in _convert().plan_objects(job["applied"]) if o["object"] not in restored]

    def applied(self, tool):
        """Applied plans not restored yet, newest first: what Restore in the tool can undo."""
        jobs = [j for j in self.state.jobs.applies(tool, ("ready",)) if j.get("applied") and not j.get("restored")]
        jobs.sort(key=lambda j: (j.get("applyOrder", 0), j["applied"].get("at", "")))
        return {"plans": [{"id": j["id"], "board": j["board"], "created": j["created"], "applied": j["applied"],
                           "objects": [o["object"] for o in self._remaining(j)]} for j in jobs[::-1]]}

    def _restored(self, body):
        names = body.get("objects") if isinstance(body.get("objects"), list) else []
        left = body.get("left") if isinstance(body.get("left"), list) else []
        return {"by": _text(body.get("by"), "Name", 80, optional=True), "at": _now(),
                "objects": [_text(n, "Object", 120) for n in names[:2000]],
                "left": [{"object": _text(i.get("object"), "Object", 120, optional=True),
                          "reason": _text(i.get("reason"), "Reason", 120, optional=True)} for i in left[:2000] if isinstance(i, dict)]}

    def blender_step(self, job_id, op, body):
        jobs = self.state.jobs
        if op == "claim":
            return jobs.apply_step(job_id, "blender", "claim")
        if op == "fail":
            return jobs.apply_step(job_id, "blender", "fail", message=_text(body.get("message"), "Message", 400, optional=True))
        if op == "result":
            job = jobs.apply_job(job_id, "blender")
            record = _convert().normalize_plan_record(body.get("record"), len(job["plan"]["steps"]))
            record["tool"] = "blender"
            return jobs.apply_step(job_id, "blender", "result", record=record,
                                   receipt=_text(body.get("receipt"), "Report ID", 80, optional=True))
        if op == "restore":
            return jobs.apply_step(job_id, "blender", "restore", restored=self._restored(body),
                                   receipt=_text(body.get("receipt"), "Report ID", 80, optional=True))
        raise FileNotFoundError(op)

    # Unreal: Hoard plans, the editor moves actors ------------------------------------------------

    @staticmethod
    def _destination(body):
        level = _text(body.get("level"), "Level", 400, optional=True)
        project = _text(body.get("project"), "Project", 200, optional=True)
        if not project or not level or _unreal().package_path(level) != level:
            raise ValueError("Choose a project and saved /Game level sent from Unreal.")
        return {"project": project, "level": level}

    def _check_destination(self, job, body):
        target = job["plan"].get("target")
        if not target:
            raise ValueError("This older plan has no target level. Stage a new plan for the intended level.")
        if self._destination(body) != target:
            raise ValueError(f"Open {target['project']} · {target['level']} to use this plan.")

    def _found(self, body, *, require_identity=True):
        """Actors by label in Hoard's convention. Several actors with one label cannot be told apart: left alone."""
        actors = body.get("actors")
        if not isinstance(actors, list) or len(actors) > 2000:
            raise ValueError("Send up to 2000 actors.")
        unreal = _unreal()
        found = {}
        for actor in actors:
            if not isinstance(actor, dict):
                raise ValueError("Each actor must be an object.")
            label = _text(actor.get("label"), "Actor label", 200)
            if label in found:
                found[label] = {**found[label], "blocked": "several actors have this label"}
                continue
            location, rotation, scale = actor.get("location"), actor.get("rotation"), actor.get("scale")
            if not (unreal._finite(location, 3) and unreal._finite(rotation, 3) and unreal._finite(scale, 3)):
                raise ValueError("Each actor needs its location, rotation and scale.")
            identity = _text(actor.get("actorId"), "Actor identity", 80, optional=True)
            reason = _text(actor.get("blocked"), "Reason", 120, optional=True)
            if require_identity and (not re.fullmatch(r"[a-f0-9]{32}:[a-f0-9]{32}", identity)
                                     or "0" * 32 in identity.split(":")):
                reason = "actor identity unavailable"
            found[label] = {"world": unreal.actor_to_hoard(location, rotation, scale),
                            "actorId": identity, "blocked": reason}
        return found

    def _targets(self, rows, key, found):
        unreal = _unreal()
        return [{"label": r["object"], "actorId": found[r["object"]]["actorId"], **unreal.actor_from_hoard(r[key])}
                for r in rows if r["apply"]]

    def unreal_preview(self, job_id, body):
        convert = _convert()
        job = self.state.jobs.apply_job(job_id, "unreal")
        if job["status"] != "queued":
            raise ValueError("This plan was cancelled or already applied in Hoard.")
        self._check_destination(job, body)
        found = self._found(body)
        planned = convert.plan_steps(job["plan"]["steps"], found, bool(body.get("includeMoved")))
        return {"id": job_id, "counts": convert.plan_counts(planned),
                "lines": convert.plan_step_lines(planned, "not in this level"),
                "steps": [{"label": convert.step_label(s, i), "actors": self._targets(s["rows"], "proposed", found)}
                          for i, s in enumerate(planned)]}

    def unreal_result(self, job_id, body):
        """The editor reports the actors as they were before it applied, how many steps it applied and any failure;
        Hoard plans again from the same transforms to write the record, so the record never trusts more than that."""
        convert = _convert()
        job = self.state.jobs.apply_job(job_id, "unreal")
        steps = job["plan"]["steps"]
        # Accept a pending report from an older editor, but never authorize new
        # writes or automatic restores of an unbound plan.
        bound = bool(job["plan"].get("target"))
        if bound:
            self._check_destination(job, body)
        found = self._found(body, require_identity=bound)
        planned = convert.plan_steps(steps, found, bool(body.get("includeMoved")))
        stopped = body.get("stopped")
        if stopped is not None and (not isinstance(stopped, dict) or type(stopped.get("step")) is not int
                                    or not 0 <= stopped["step"] < len(steps)):
            raise ValueError("A stopped plan names the step that failed.")
        record = convert.plan_record(planned, tool="unreal", by=_text(body.get("by"), "Name", 80, optional=True), at=_now(),
                                     file=_unreal().package_path(body.get("level")) or "",
                                     engine=_text(body.get("engine"), "Engine version", 80, optional=True),
                                     done=stopped["step"] if stopped else None,
                                     stopped=stopped and {"step": stopped["step"],
                                                          "message": _text(stopped.get("message"), "Message", 400, optional=True)},
                                     missing="not in this level")
        # A failed reversal can leave an actor between two poses. Only record
        # observed changes to targets from the interrupted step.
        if stopped and body.get("residual"):
            residual = self._found({"actors": body["residual"]})
            step = planned[stopped["step"]]
            rows = {r["object"]: r for r in step["rows"] if r["apply"]}
            if not residual.keys() <= rows.keys():
                raise ValueError("Unexpected actor in the interrupted step.")
            partial = {**step, "rows": [{**rows[name], "proposed": item["world"]} for name, item in residual.items()]}
            record["steps"].extend(convert.plan_record([partial], tool="unreal")["steps"])
        if bound:
            record["project"] = job["plan"]["target"]["project"]
            for step in record["steps"]:
                for item in step["objects"]:
                    item["actorId"] = found[item["object"]]["actorId"]
        return self.state.jobs.apply_step(job_id, "unreal", "result", record=record,
                                          receipt=_text(body.get("receipt"), "Report ID", 80, optional=True))

    def unreal_restore_preview(self, job_id, body):
        convert = _convert()
        job = self.state.jobs.apply_job(job_id, "unreal")
        if job["status"] != "ready" or not job.get("applied") or job.get("restored"):
            raise ValueError("This plan is not applied, or was restored already.")
        self._check_destination(job, body)
        remaining = self._remaining(job)
        found = self._found(body)
        for item in remaining:
            actor = found.get(item["object"])
            if actor and not actor["blocked"] and item.get("actorId") != actor["actorId"]:
                actor["blocked"] = "different actor now has this label"
        rows = convert.plan_restore({"objects": remaining}, found)
        reasons = {"missing": "not in this level", "changed": "changed since the apply"}
        return {"id": job_id, "actors": self._targets(rows, "before", found),
                "left": [{"object": r["object"], "reason": r.get("reason") or reasons.get(r["status"], r["status"])}
                         for r in rows if not r["apply"]]}

    def unreal_step(self, job_id, op, body):
        jobs = self.state.jobs
        if op == "preview":
            return self.unreal_preview(job_id, body)
        if op == "claim":
            self._check_destination(jobs.apply_job(job_id, "unreal"), body)
            return jobs.apply_step(job_id, "unreal", "claim",
                                   receipt=_text(body.get("receipt"), "Report ID", 80, optional=True))
        if op == "result":
            return self.unreal_result(job_id, body)
        if op == "fail":
            return jobs.apply_step(job_id, "unreal", "fail", message=_text(body.get("message"), "Message", 400, optional=True))
        if op == "restore-preview":
            return self.unreal_restore_preview(job_id, body)
        if op == "restore":
            job = jobs.apply_job(job_id, "unreal")
            if job["plan"].get("target"):
                self._check_destination(job, body)
            return jobs.apply_step(job_id, "unreal", "restore", restored=self._restored(body),
                                   receipt=_text(body.get("receipt"), "Report ID", 80, optional=True))
        raise FileNotFoundError(op)
