"""Paired clients can request work only on an explicitly shared board.

Only the open editor builds briefs and submits jobs. Commands expire rather
than take effect on a future visit. No agent operation can sign off a review.
A suggested gate waits on the board until the designer accepts or dismisses it.
"""
import json
import re
import time

SUGGESTION = {"name": 60, "reason": 200, "instructions": 1500}


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS gate_commands (
        client TEXT, token TEXT, request TEXT, board TEXT, revision INTEGER,
        expires REAL, payload TEXT, status TEXT, PRIMARY KEY(client,token,request))""")


def _shared(document, client):
    return [b for b in document["data"].get("boards", [])
            if b.get("control") == client and b.get("gates")]


def _summary(board):
    def describe(g):
        f = board["frames"][g["id"]]
        run = f.get("run") or {}
        return {"id": g["id"], "locked": bool(g.get("locked")), "name": g["label"], "tool": g["kind"],
                "review": g.get("review") or bool(board.get("finalReview") and g == board["gates"][-1]),
                "picked": f.get("pick"), "approval": f.get("approvalId"),
                "drafts": sum(c.get("kind") != "note" for c in f["cards"]),
                "job": run.get("job"), "failed": bool(run.get("error"))}

    flow = board.get("flow") or {}
    return {"board": board["id"], "title": board["title"], "mode": board["mode"],
            "gates": [describe(g) for g in board["gates"]],
            "suggested": [s["label"] for s in board.get("suggestedGates", [])],
            "remaining": flow.get("path", []), "status": flow.get("reason") or board.get("runMessage")}


def paired(db, document, client, token, body):
    boards = _shared(document, client)
    if body["op"] == "gates":
        return {"revision": document["revision"], "boards": [_summary(b) for b in boards]}
    board = next((b for b in boards if b["id"] == body.get("board")), None)
    if not board:
        raise ValueError("Enable this client in Gates on the open board first.")
    request = body.get("request_id")
    if not isinstance(request, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", request):
        raise ValueError("Use a unique command ID of 1–80 letters, digits, underscores or dashes.")
    payload = {k: body[k] for k in ("action", "gate", "through", "skip", "position", "review", "budget",
                                    "name", "reason", "instructions")
               if k in body}
    encoded = json.dumps(payload, sort_keys=True)
    identity = client, token, request
    old = db.execute("""SELECT board,payload,status,expires FROM gate_commands
                        WHERE client=? AND token=? AND request=?""", identity).fetchone()
    if old:
        if old[:2] != (board["id"], encoded):
            raise ValueError("Choose a new command ID for a different request.")
        return {"status": "expired" if old[2] == "queued" and old[3] < time.time() else old[2]}
    revision = body.get("revision")
    if type(revision) is not int or document["revision"] != revision:
        raise ValueError("Board changed. Call inspect_gates again.")
    ids = [g["id"] for g in board["gates"]]
    action = payload.get("action")
    gate = payload.get("gate")
    if action not in ("run", "move", "review", "suggest") or gate not in ids:
        raise ValueError("Choose run, move, review or suggest and an existing gate ID.")
    if board.get("flow") or any(f.get("run") and not f["run"].get("error") for f in board["frames"].values()):
        raise ValueError("This board is already running. Check the current job or review pause.")
    if action == "run":
        skip = payload.get("skip", [])
        end = payload.get("through", gate)
        budget = payload.get("budget", 1)
        if end not in ids or ids.index(gate) > ids.index(end) or type(budget) is not int or not 1 <= budget <= len(ids):
            raise ValueError("Check the run range and maximum job count.")
        path = ids[ids.index(gate):ids.index(end)+1]
        if not isinstance(skip, list) or any(id_ not in path for id_ in skip) or all(id_ in skip for id_ in path):
            raise ValueError("Choose at least one enabled gate within this run.")
        check_lock(document, board["id"], next(i for i in path if i not in skip))
    elif action == "move":
        if type(payload.get("position")) is not int or not 1 <= payload["position"] <= len(ids):
            raise ValueError("Position must be a one-based gate index.")
        check_move(board["gates"], ids.index(gate), payload["position"]-1)
    elif action == "suggest":
        for field, limit in SUGGESTION.items():
            if not isinstance(payload.get(field), str) or not 0 < len(payload[field].strip()) <= limit:
                raise ValueError(f"A suggested gate needs {field} of up to {limit} characters.")
        if len(board.get("suggestedGates", [])) >= 3:
            raise ValueError("Three suggestions already wait for the designer. Let them decide first.")
    elif type(payload.get("review")) is not bool:
        raise ValueError("Specify review as true or false.")
    db.execute("INSERT INTO gate_commands VALUES (?,?,?,?,?,?,?,?)",
               (*identity, board["id"], revision, time.time()+45, encoded, "queued"))
    return {"status": "queued", "next": "Keep this board open. Check inspect_gates and list_jobs."}


def receive(db, document, body):
    """Claim once under the same writer lock. The editor must still save before dispatch."""
    if type(body.get("revision")) is not int or body["revision"] != document["revision"]:
        return {}
    board = next((b for b in document["data"].get("boards", []) if b.get("id") == body.get("board")), None)
    if not board or not board.get("control"):
        return {}
    # Even a pan saves a new revision. A suggestion changes no work, so it still arrives after one.
    row = db.execute("""SELECT rowid,request,payload FROM gate_commands
        WHERE client=? AND board=? AND (revision=? OR json_extract(payload,'$.action')='suggest')
            AND expires>? AND status='queued'
        ORDER BY rowid LIMIT 1""", (board["control"], board["id"], body["revision"], time.time())).fetchone()
    if not row:
        return {}
    db.execute("UPDATE gate_commands SET status='delivered' WHERE rowid=?", (row[0],))
    return {"request": row[1], "command": json.loads(row[2])}

def check_lock(document, board_id, stage, pins=()):
    """Guard dispatch and claim, including retries that outlive a gate edit.

    The cards a job pinned decide, so lighting another path while it waits does not refuse it."""
    from registry import _Boards, _current_revision
    boards = _Boards(document["data"])
    board = boards.boards.get(board_id, {})
    if not board.get("gates"):
        return
    pinned = {pin.get("stage"): pin.get("cardId") for pin in pins or () if pin.get("boardId") == board_id}
    for gate in board["gates"]:
        if gate["id"] == stage:
            return
        if gate.get("locked"):
            card_id = pinned.get(gate["id"]) or board["frames"][gate["id"]].get("pick")
            approval = boards.approval(board_id, gate["id"], card_id)
            card = boards.card(board_id, gate["id"], card_id)
            if (not approval or
                    approval.get("revisionId") != _current_revision(card) or boards.stale(approval)):
                raise ValueError(f'Approve the current {gate["label"]} revision first. This gate is locked.')
    raise ValueError("This gate is no longer on the board.")


def check_move(gates, index, destination):
    lo, hi = sorted((index, destination))
    # The same rule as startsWithConcept in web/gates.js.
    if lo == 0 and gates[0].get("kind") in ("concept", "anim_brief", "vfx_concept"):
        raise ValueError(f'{gates[0]["label"]} stays first.')
    if any(g.get("locked") for g in gates[lo:hi+1]):
        raise ValueError("Only the designer can move a gate across a lock.")
