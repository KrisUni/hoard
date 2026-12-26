"""Revision-bound board operations shared by paired clients, independent of an open tab."""
from copy import deepcopy
from datetime import datetime, timezone
import json
from uuid import uuid4

import gate_control
import server_runs
from registry import _Boards
from workspace import Conflict


def _text(value, label, limit):
    if not isinstance(value, str) or len(value) > limit or "\0" in value:
        raise ValueError(f"{label} must be text of at most {limit} characters.")
    return value.strip()


def _create(data, body):
    name = body.get("template")
    title = _text(body.get("title"), "Board title", 100)
    if not title or not isinstance(name, str) or name not in server_runs.DEFAULTS["templates"]:
        raise ValueError("Choose a title and an editor preset.")
    setup = deepcopy(server_runs.DEFAULTS["templates"][name])
    frames = {g["id"]: dict(cards=[], pick=None, evidence={}, approvals=[], approvalId=None) for g in setup["gates"]}
    board = dict(**setup, id=str(uuid4()), title=title, recipe=setup["mode"], frames=frames,
                 brief=_text(body.get("brief", ""), "Brief", 4000), stage=setup["gates"][0]["id"])
    data.setdefault("boards", []).append(board)
    data.setdefault("activeBoard", board["id"])
    return board


def _freeze(jobs, rev, frame, body):
    frozen = deepcopy(rev)
    if not rev.get("asset"):
        return frozen
    asset = rev["asset"]
    live = jobs.catalogue_item(asset["uid"])
    def version(item):
        return item.get("digest") or item.get("sha256") or item.get("version")
    if not live or live.get("offline") or (version(asset) and version(live) and version(asset)!=version(live)):
        raise ValueError("Reconnect the asset or import its changed version first.")
    capture = jobs.capture_asset(asset["uid"])
    for previous in frame.get("approvals", []):
        if previous["revisionId"] == rev["id"]:
            digest = previous["snapshot"]["revision"].get("sha256")
            if digest and digest != capture["sha256"]:
                raise ValueError("The catalogue source changed. Add a new revision.")
    if capture.get("referenceOnly") and body.get("accept_reference") is not True:
        raise ValueError("Only a fingerprint is available. Confirm reference-only approval.")
    frozen.update(capture)
    return frozen


def _approve(jobs, doc, board, gate, body, client):
    stage = gate["id"]
    frame = board["frames"][stage]
    if body.get("confirmed") is not True:
        raise ValueError("Explicit designer approval is required.")
    _, card, rev = server_runs.source(doc, board["id"], stage, body.get("card"), body.get("revision_id"))
    if rev.get("earlier"):
        raise ValueError("Review and revise the unfinished draft before approval.")
    checks = body.get("checks")
    if (not isinstance(checks, list) or not all(isinstance(c,str) for c in checks)
            or set(checks) != set(gate.get("checks", []))):
        raise ValueError("Complete all the gate checks before approval.")
    assessment = rev.get("assessment") or {}
    failed = assessment.get("passed") is False
    if failed and body.get("override_failed") is not True:
        raise ValueError("Confirm the failed checks to override them.")
    flow = board.get("flow") or {}
    pins = server_runs.upstream(board, stage, skipped=flow.get("skip",[]), previews=jobs.preview_index())
    registry = _Boards(doc["data"])
    for pin in pins:
        server_runs.source(doc, pin["boardId"], pin["stage"], pin["cardId"], pin["revisionId"])
        if not pin.get("cardOnly") and registry.stale(registry.approval(pin["boardId"], pin["stage"], pin["cardId"])):
            raise ValueError("Review changed inputs before approving.")
    gate_control.check_lock(doc, board["id"], stage, pins)
    notes = []
    for note in frame["cards"]:
        if note.get("kind") != "note" or note.get("private"):
            continue
        pin = note.get("pin") or {}
        if pin and (pin.get("from") or pin.get("revisionId") != rev["id"]):
            continue
        owner = next((c for c in frame["cards"] if c.get("id") == pin.get("cardId") and pin.get("cardId")),note)
        if note.get("global") or owner.get("branch") == card.get("branch"):
            notes.append(deepcopy(note))
    snapshot = dict(caption=card.get("caption",""), revision=_freeze(jobs,rev,frame,body),
                    brief=board.get("brief",""), notes=notes)
    decision = dict(id=str(uuid4()), cardId=card["id"], revisionId=rev["id"], dependencies=pins,
                    created=datetime.now(timezone.utc).isoformat(), via="mcp", client=client,
                    checks={c:True for c in checks}, rationale=_text(body.get("rationale",""),"Rationale",4000),
                    snapshot=snapshot)
    if failed:
        decision["overriddenChecks"] = [assessment.get("summary","Failed assessment")]
    frame.setdefault("approvals",[]).append(decision)
    frame.setdefault("evidence",{})[rev["id"]] = decision["checks"]
    frame.setdefault("checkInputs",{})[rev["id"]] = json.dumps(
        [[p["stage"],p["cardId"],p["revisionId"]] for p in pins], separators=(",",":"), ensure_ascii=False)
    frame.update(approvalId=decision["id"],pick=card["id"])
    frame.pop("passed",None)
    if flow:
        flow["reason"] = "Approved in chat. Continue when ready."
    return decision["id"]


def execute(jobs, db, client, body):
    doc = jobs.workspace.load("boards")
    if type(body.get("revision")) is not int or body["revision"] != doc["revision"]:
        raise ValueError("Board changed. Call inspect_gates again.")
    result = {}
    if body["op"] == "create_board":
        board = _create(doc["data"], body)
        result["gates"] = [g["id"] for g in board["gates"]]
    else:
        board = next((b for b in gate_control.shared_boards(doc) if b["id"] == body.get("board")),None)
        if not board:
            raise ValueError("Board is private or unavailable.")
        gate = next((g for g in board.get("gates",[]) if g["id"] == body.get("gate")),None)
        if not gate:
            raise ValueError("Choose an existing modular gate.")
        stage = gate["id"]
        flow = board.get("flow") or {}
        if flow and (body["op"] != "approve_gate" or flow.get("stopping") or flow["path"][0]!=stage or not flow.get("reason")):
            raise ValueError("Stop the gate run before changing it.")
        frame = board["frames"][stage]
        if (any(r and not r.get("error") for r in [frame.get("run"),*frame.get("otherRuns",[])])
                or db.execute("""SELECT 1 FROM jobs WHERE board=? AND json_extract(data,'$.stage')=?
                    AND status IN ('queued','working','stopping')""",(board["id"],stage)).fetchone()):
            raise ValueError("Wait for this gate's active job to finish.")
        if body["op"] == "set_gate_prompt":
            prompt = _text(body.get("prompt"),"Prompt",1500)
            default = server_runs.DEFAULTS["prompts"].get(gate["kind"],"")
            gate["instructions"] = "" if prompt==default else prompt
            result["prompt"] = prompt or default
        else:
            result["approval"] = _approve(jobs, doc, board, gate, body, client)
        result["gate"] = stage
    try:
        saved = jobs.workspace.save("boards",doc["revision"],doc["data"],reconcile=True)
    except Conflict:
        raise ValueError("Board changed. Call inspect_gates again.") from None
    return dict(result,board=board["id"],revision=saved["revision"])
