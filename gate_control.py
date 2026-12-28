"""Board commands for paired clients. Locked gates require a direct personal pick."""
import hashlib
import json
import re
import secrets
import sqlite3
import time

import agent_context
import production
from workspace import Conflict, board_contents

# Hidden tabs may poll only once per minute. A run is still bound to its inputs.
RUN_TTL = 300
EDIT_TTL = 45
SUGGESTION = {"name": 60, "reason": 200, "instructions": 1500}
LAUNCH = ("launch", "agent", "build_with")


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS gate_commands (
        client TEXT, token TEXT, request TEXT, board TEXT, revision INTEGER,
        expires REAL, payload TEXT, status TEXT, PRIMARY KEY(client,token,request))""")
    # Earlier workspaces have a queue without origin or revision snapshots.
    columns = {row[1] for row in db.execute("PRAGMA table_info(gate_commands)")}
    for name in ("handle", "routing"):
        if name not in columns:
            db.execute(f"ALTER TABLE gate_commands ADD COLUMN {name} TEXT")
    db.execute("CREATE UNIQUE INDEX IF NOT EXISTS gate_handles ON gate_commands(handle)")
    db.execute("UPDATE gate_commands SET status='stale' WHERE routing IS NULL AND status='queued'")


def shared_boards(document):
    """Pairing grants workspace access. Explicit Off hides a board and its linked descendants."""
    boards = document["data"].get("boards", [])
    private = {b["id"] for b in boards if b.get("control", "all") == ""}
    while True:
        children = {b["id"] for b in boards if (b.get("parent") or {}).get("boardId") in private}
        if children <= private:
            return [b for b in boards if b["id"] not in private]
        private.update(children)


def stages(board):
    return board.get("gates") or [
        {"id": key, "kind": key, "label": key.replace("_", " ").title()}
        for key in board.get("frames", {})]


def _summary(board, db, worker, progress, *, details=False, gate=None):
    from server_runs import DEFAULTS
    gates = stages(board)
    active = {stage: job for stage, job in db.execute("""
        SELECT json_extract(data, '$.stage'), id FROM jobs
        WHERE board=? AND status IN ('queued','working') AND json_extract(data, '$._serverRun')=1
    """, (board["id"],))}

    def visible_run(job_id):
        """What a run is doing, also one this client cannot claim. A targeted run stays with its bridge."""
        row = job_id and db.execute("SELECT data FROM jobs WHERE id=?", (job_id,)).fetchone()
        job = json.loads(row[0]) if row else {}
        if not job or job.get("_targetWorker") not in (None, worker):
            return None
        live = progress.get(job_id)
        return {**{k: job.get(k) for k in ("id", "status", "agent", "request", "message", "updated")},
                "startedByHoard": bool(job.get("launch")), "activity": live.public()["lines"] if live else []}

    def describe(g):
        f = board["frames"][g["id"]]
        run = f.get("run") or {}
        cards = []
        for card in f["cards"]:
            if card.get("kind") == "note" or card.get("private") or not card.get("id"):
                continue
            rev = next((r for r in card.get("revisions", []) if r["id"] == card.get("revisionId")), {})
            entry = dict(id=card["id"], revision_id=card.get("revisionId"), caption=card.get("caption", ""))
            if rev.get("kind"):
                entry["kind"] = rev["kind"]
            if rev.get("url"):
                entry["format"] = rev["url"].split("?")[0].rsplit(".", 1)[-1][:12]
            if rev.get("modelStats"):
                entry["model"] = {k:v for k,v in rev["modelStats"].items() if k in
                                  ("weighted", "bones", "clips", "parts")}
            if details:
                entry.update(agent_context.fields(card, "x", "y", "w", "h", "branch", "alternativeOf"))
                entry["history"] = [agent_context.fields(r, "id", "title", "kind", "created", "parent", "earlier")
                                    for r in card.get("revisions", [])]
                entry["review"] = agent_context.fields(rev, "notes", "cues", "time", "assessment", "spatial3d",
                                                        "lighting", "markup", "dependencies", "modelStats")
            cards.append(entry)
        revision = (f.get("pickInfo") or {}).get("revisionId") or next((c["revision_id"] for c in cards if c["id"] == f.get("pick")), None)
        visible = visible_run(run.get("job") or active.get(g["id"]))
        others = [visible_run(other.get("job")) for other in f.get("otherRuns", [])]
        extra = {}
        if details:
            extra = agent_context.details(f)
            extra.update(agent_context.fields(g, "instructions", "checks", "models"))
            # What an agent gets for this gate. instructions is empty while it follows the default.
            extra["prompt"] = g.get("instructions") or DEFAULTS["prompts"].get(g["kind"], "")
        return {**extra, "id": g["id"], "locked": bool(g.get("locked")), "name": g["label"], "tool": g["kind"],
                "review": g.get("review") or bool(board.get("finalReview") and g == gates[-1]),
                "agentReview": bool(g.get("agentReview")),
                "picked": f.get("pick"), "pickInfo": f.get("pickInfo"),
                "drafts": len(cards), "cards": cards, "revision_id": revision,
                "busy": g["id"] in active or bool(run and not run.get("error")),
                "job": visible and visible["id"], "run": visible, "otherRuns": [o for o in others if o],
                "failed": bool(run.get("error"))}

    flow = board.get("flow") or {}
    parent = board.get("parent") or {}
    extra = {}
    if details:
        extra = dict(brief=board.get("brief", ""), links=[{"from": a, "to": b} for a,b in agent_context.cross_links(board)
                     if gate is None or gate in (a[0], b[0])])
    return {**extra, "parent": {k: parent[k] for k in ("boardId","stage","cardId","revisionId") if k in parent},
            "board": board["id"], "title": board["title"], "mode": board.get("mode") or board.get("recipe", "classic"),
            "classic": not bool(board.get("gates")), "gates": [describe(g) for g in gates if gate is None or gate == g["id"]],
            "suggested": [s["label"] for s in board.get("suggestedGates", [])],
            "removed": [dict(id=r["gate"]["id"], name=r["gate"]["label"]) for r in board.get("removedGates", [])],
            "finalReview": bool(board.get("finalReview")),
            "remaining": flow.get("path", []), "status": flow.get("reason") or board.get("runMessage")}


def _depends_on(board, payload):
    """The boards behind a command: its own, the one it was linked from and any it references."""
    parent = (board.get("parent") or {}).get("boardId")
    return sorted({board["id"], *filter(None, [parent]), *(ref["board"] for ref in payload.get("references", []))})


def _snapshot(document, boards):
    contents = board_contents(document["data"])
    return hashlib.sha256(json.dumps([contents.get(board) for board in boards], sort_keys=True).encode()).hexdigest()


def _commands(db, condition, params):
    cursor = db.cursor()
    cursor.row_factory = sqlite3.Row
    return cursor.execute("SELECT rowid, * FROM gate_commands WHERE " + condition, params)


def identify(body):
    """The bridge session, and the request ID that makes a retry safe."""
    worker, request = body.get("worker"), body.get("request_id")
    if not isinstance(worker, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{20,128}", worker):
        raise ValueError("A bridge session is required.")
    if not isinstance(request, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", request):
        raise ValueError("Use a unique command ID of 1–80 letters, digits, underscores or dashes.")
    return worker, request


def find_command(db, client, token, request):
    return _commands(db, "client=? AND token=? AND request=?", (client, token, request)).fetchone()


def record(db, identity, board, revision, payload, status, routing, ttl=0):
    """Store a request once under its client, pairing and request ID. Returns the handle that authorizes its jobs."""
    handle = secrets.token_urlsafe(24)
    db.execute("""INSERT INTO gate_commands
                  (client,token,request,board,revision,expires,payload,status,handle,routing)
                  VALUES (?,?,?,?,?,?,?,?,?,?)""",
               (*identity, board, revision, time.time()+ttl, payload, status, handle, json.dumps(routing)))
    return handle


def _held(document, row):
    """The run the editor saved for this command. It may be paused for the designer."""
    board = next((b for b in document["data"]["boards"] if b["id"] == row["board"]), {})
    flow = board.get("flow") or {}
    return flow if flow.get("commandHandle") == row["handle"] else None


def _status(db, document, row):
    status = row["status"]
    action = json.loads(row["payload"])["action"]
    late = row["expires"] <= time.time()
    if status == "delivered" and action == "run" and late and not _held(document, row):
        status = "stopped"
    elif status == "queued" and late:
        status = "expired"
    elif status == "queued" and row["revision"] != document["revision"]:
        routing = json.loads(row["routing"])
        if action != "suggest" and routing.get("snapshot") != _snapshot(document, routing.get("boards", [])):
            status = "stale"
    if status != row["status"]:
        db.execute("UPDATE gate_commands SET status=? WHERE rowid=?", (status, row["rowid"]))
    return status


def _check_alternate(board, payload):
    if "only_parts" in payload:
        names = payload["only_parts"]
        if (not payload.get("card") or not isinstance(names, list) or not 1 <= len(names) <= 500
                or not all(isinstance(n, str) and 0 < len(n) <= 120 for n in names)):
            raise ValueError("Choose a saved card and named parts.")
    if not any(k in payload for k in ("card", "revision_id", "note")):
        return
    gate = payload["gate"]
    if payload["action"] != "run" or payload.get("through", gate) != gate or payload.get("budget", 1) != 1:
        raise ValueError("Choose one gate for a directed run.")
    if "note" in payload and (not isinstance(payload["note"], str) or not payload["note"].strip()
                              or len(payload["note"]) > 2000 or "\x00" in payload["note"]):
        raise ValueError("Use up to 2000 characters for the change.")
    if "card" in payload or "revision_id" in payload:
        if not payload.get("card") or not payload.get("revision_id"):
            raise ValueError("Provide both a card and its revision ID.")
        card = next((c for c in board["frames"][gate]["cards"] if c.get("id") == payload.get("card")), None)
        if not card or card.get("kind") == "note" or not any(r["id"] == payload["revision_id"] for r in card.get("revisions", [])):
            raise ValueError("Choose an existing revision. Inspect the gates again.")


def launched(db):
    """Whether a CLI that Hoard started is active, on any board."""
    return db.execute("""SELECT 1 FROM jobs WHERE status IN ('queued','working','stopping')
                         AND json_extract(data, '$.launch')=1""").fetchone()


def _check_launch(db, payload):
    """A run that Hoard starts itself costs extra, so the agent that is charged is never assumed. jobs.py fills in build_with.

    One at a time also keeps a launched CLI, which may load this connector too, from starting another."""
    if "launch" in payload and type(payload["launch"]) is not bool:
        raise ValueError("Specify launch as true or false.")
    if not payload.get("launch"):
        if any(k in payload for k in LAUNCH[1:]):
            raise ValueError("Use agent and build_with only with launch=true.")
        return
    from connections import AGENTS
    if payload.get("agent") not in list(AGENTS) or payload.get("build_with") not in ("blender", "python"):
        raise ValueError(f"To launch, choose an agent ({', '.join(AGENTS)}). build_with can be blender or python.")
    if payload["build_with"] == "blender" and payload["agent"] != "claude":
        raise ValueError("Only a direct Claude Code run can build with Blender.")
    if launched(db):
        raise ValueError("Hoard is already running a job it launched. Wait for it or stop it first.")


def _edited(gate, payload):
    """The gate with the requested fields changed. The same limits as Edit gate in web/gate-panel.js."""
    if gate.get("locked"):
        raise ValueError(f'Only the designer can change {gate["label"]}. This gate is locked.')
    changes = {}
    if "name" in payload:
        if not isinstance(payload["name"], str) or not 0 < len(payload["name"].strip()) <= 60:
            raise ValueError("Use 1 to 60 characters for the name.")
        changes["label"] = payload["name"].strip()
    if "instructions" in payload:
        if not isinstance(payload["instructions"], str) or len(payload["instructions"]) > 1500:
            raise ValueError("Use up to 1500 characters for the instructions.")
        from server_runs import DEFAULTS
        text = payload["instructions"].strip()
        changes["instructions"] = "" if text == DEFAULTS["prompts"].get(gate["kind"]) else text
    if "checks" in payload:
        checks = payload["checks"]
        if (not isinstance(checks, list) or any(not isinstance(c, str) or not c.strip() or "\n" in c for c in checks)
                or len("\n".join(checks)) > 1000):
            raise ValueError("Give the checks as a list of single lines, up to 1000 characters in all.")
        changes["checks"] = [c.strip() for c in checks]
    if "review" in payload:
        if type(payload["review"]) is not bool:
            raise ValueError("Specify review as true or false.")
        changes["review"] = payload["review"]
    if "models" in payload:  # only edit_board passes it
        from connections import AGENTS, model_name
        if not isinstance(payload["models"], dict) or payload["models"].keys() - AGENTS.keys():
            raise ValueError(f"Give models as an object with a model name for {', '.join(AGENTS)}.")
        models = {**gate.get("models", {}), **{agent: model_name(name) for agent, name in payload["models"].items()}}
        changes["models"] = {agent: name for agent, name in models.items() if name}
    edited = {**gate, **changes}
    if "agent_review" in payload:
        if type(payload["agent_review"]) is not bool:
            raise ValueError("Specify agent_review as true or false.")
        # As in the panel: off forgets the reviewer models, which only the designer sets.
        if payload["agent_review"]:
            edited.setdefault("agentReview", {"models": {}})
        else:
            edited.pop("agentReview", None)
    elif not changes:
        raise ValueError("Change at least one of name, instructions, checks, review or agent_review.")
    return edited


def check_suggestion(board, payload):
    for field, limit in SUGGESTION.items():
        if not isinstance(payload.get(field), str) or not 0 < len(payload[field].strip()) <= limit:
            raise ValueError(f"A suggested gate needs {field} of up to {limit} characters.")
    from server_runs import DEFAULTS
    tools = DEFAULTS["prompts"]  # every gate type has a default prompt
    if "tool" in payload and (not isinstance(payload["tool"], str) or payload["tool"] not in tools):
        raise ValueError(f"Unknown tool. Choose one of: {', '.join(tools)}.")
    if len(board.get("suggestedGates", [])) >= 3:
        raise ValueError("Three suggestions already wait for the designer. Let them decide first.")


def paired(db, document, client, token, body, dispatch, progress, workspace, pick, edit):
    boards = shared_boards(document)
    if body["op"] == "gates":
        return {"revision": document["revision"], "boards": [
            _summary(b, db, body.get("worker"), progress, details=body.get("details") is True, gate=body.get("gate"))
            for b in boards if "board" not in body or b["id"] == body["board"]]}
    worker, request = identify(body)
    payload = {k: body[k] for k in ("action", "gate", "through", "skip", "position", "review", "agent_review", "budget",
                                    "name", "reason", "instructions", "tool", "card", "revision_id", "note", "dispatch", "references", "resume_from", "only_parts",
                                    "checks", "user_request", "choose", "range_id", *LAUNCH)
               if k in body}
    if body["op"] == "edit_board":
        payload = dict(action="edit_board", changes=body.get("changes"))
    encoded = json.dumps(payload, sort_keys=True)
    identity = client, token, request
    old = find_command(db, *identity)
    query = body["op"] == "command_status"
    if query and not old:
        raise ValueError("Unknown request ID.")
    board_id = old["board"] if query else body.get("board")
    board = next((b for b in boards if b["id"] == board_id), None)
    if not board:
        raise ValueError("Board is private or unavailable in this workspace.")
    if old:
        routing = json.loads(old["routing"] or "{}")
        if routing.get("worker") != worker:
            raise ValueError("This request is unavailable to this bridge session.")
        if not query and (old["board"] != board_id or old["payload"] != encoded):
            raise ValueError("Choose a new command ID for a different request.")
        if "answer" in routing:
            return routing["answer"]
        status = _status(db, document, old)
        result = {"status": status}
        if routing.get("latest"):
            result["job_id"] = routing["latest"]
            if not query:
                job = db.execute("SELECT data FROM jobs WHERE id=?", (routing["latest"],)).fetchone()
                if job:
                    result["versions"] = json.loads(job[0]).get("versions", [])
            result.update(production.handover(db, board, routing["latest"], worker))
        elif flow := _held(document, old):
            run = board["frames"][flow["path"][0]].get("run") or {}
            if reason := run.get("error") or flow.get("reason"):
                result["reason"] = reason
        return result
    if body["op"] == "edit_board":
        return edit(db, document, board, identity, worker, body.get("revision"), payload["changes"], encoded, dispatch, workspace)
    if "references" in payload:
        refs = payload["references"]
        if not isinstance(refs, list) or len(refs) > 8 or any(
                not isinstance(ref, dict) or not all(isinstance(ref.get(key), str) and ref[key]
                for key in ("board", "stage", "card", "revision_id")) for ref in refs):
            raise ValueError("Use up to eight pinned card references.")
    revision, inputs = body.get("revision"), _depends_on(board, payload)
    if workspace.changed_since(inputs, revision):
        raise ValueError("Board changed. Call inspect_gates again.")
    ids = [g["id"] for g in stages(board)]
    action = payload.get("action")
    if not board.get("gates") and action not in ("run","pick"):
        raise ValueError("Classic boards support runs and picks.")
    gate = payload.get("gate")
    if action == "continue":
        if board.get("flow"):
            raise ValueError("The editor is running another range.")
        import ranges
        return ranges.step(db,document,board,identity,worker,revision,payload,encoded,dispatch,workspace,pick)
    if "choose" in payload and (action != "run" or payload.get("dispatch") == "editor"):
        raise ValueError("Use choose with a server range.")
    if action not in ("run", "move", "review", "suggest", "edit", "pick") or gate not in ids:
        raise ValueError("Choose run, move, review, suggest, edit or pick and an existing gate ID.")
    if action != "pick":
        _check_alternate(board, payload)
    if action != "run" and any(k in payload for k in LAUNCH):
        raise ValueError("Only a run can be launched.")
    # A range that waits for review can receive a pick while the editor is closed.
    if action != "pick" and (board.get("flow") or any(f.get("run") and not f["run"].get("error") for f in board["frames"].values())):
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
        if (end != gate or "choose" in payload) and payload.get("dispatch","server") == "server":
            if not board.get("gates") or any(k in payload for k in ("only_parts","resume_from","note","card","revision_id")):
                raise ValueError("Choose a modular gate range without a directed edit.")
            import ranges
            return ranges.step(db,document,board,identity,worker,revision,payload,encoded,dispatch,workspace,pick)
        check_lock(document, board["id"], next(i for i in path if i not in skip))
        _check_launch(db, payload)
    elif action == "move":
        if type(payload.get("position")) is not int or not 1 <= payload["position"] <= len(ids):
            raise ValueError("Position must be a one-based gate index.")
        check_move(board["gates"], ids.index(gate), payload["position"]-1)
    elif action == "suggest":
        check_suggestion(board, payload)
    elif action in ("edit", "pick"):
        if action == "edit":
            board["gates"][ids.index(gate)] = _edited(board["gates"][ids.index(gate)], payload)
        else:
            pick(db, document, board, payload, client)
        status = "saved" if action == "edit" else "picked"
        try:
            saved = workspace.save("boards", document["revision"], document["data"], reconcile=True)
        except Conflict:
            raise ValueError("Board changed. Call inspect_gates again.") from None
        record(db, identity, board["id"], revision, encoded, status, dict(worker=worker))
        return {"status": status, "revision": saved["revision"]}
    elif type(payload.get("review")) is not bool:
        raise ValueError("Specify review as true or false.")
    if payload.get("dispatch", "server") not in ("server", "editor"):
        raise ValueError("Choose server or editor dispatch.")
    direct = action == "run" and end == gate and payload.get("dispatch") != "editor"
    if "only_parts" in payload and not direct:
        raise ValueError("Revise named parts in one server gate.")
    if "resume_from" in payload and not direct:
        raise ValueError("Resume one gate at a time.")
    if not direct and (not board.get("gates") or "references" in payload):
        raise ValueError("Use a single server gate for classic boards or extra references.")
    routing = {"worker": worker, "boards": inputs, "snapshot": _snapshot(document, inputs)}
    if action == "run":
        routing.update(stages=[s for s in path if s not in skip], jobs={})
    ttl = RUN_TTL if action == "run" else EDIT_TTL
    handle = record(db, identity, board["id"], revision, encoded, "delivered" if direct else "queued", routing, ttl)
    if direct:
        job = dispatch(db, document, board, payload, client, handle)
        return {"status": "started", "job_id": job["id"], "versions":job.get("versions", []), **production.handover(db, board, job["id"], worker)}
    return {"status": "queued", "next": f"Keep this board open. Check command_status within {ttl} seconds."}


def receive(db, document, body):
    """Claim once under the same writer lock. The editor must still save before dispatch."""
    if "declineHandle" in body:
        handle = body["declineHandle"]
        if not isinstance(handle, str):
            raise ValueError("Provide the original run handle.")
        db.execute("UPDATE gate_commands SET status='stale' WHERE handle=? AND status='delivered'", (handle,))
        return {}
    # The editor saves its whole document, so it first loads what changed. The command waits for that.
    if type(body.get("revision")) is not int or body["revision"] != document["revision"]:
        return {}
    board = next((b for b in shared_boards(document) if b["id"] == body.get("board")), None)
    if not board:
        return {}
    rows = _commands(db, "board=? AND status='queued' ORDER BY rowid", (board["id"],))
    for row in rows:
        if _status(db, document, row) != "queued":
            continue
        command = json.loads(row["payload"])
        # The editor now has this long to save the run. See _status.
        db.execute("UPDATE gate_commands SET status='delivered',expires=? WHERE rowid=?",
                   (time.time() + EDIT_TTL, row["rowid"]))
        result = {"request": row["request"], "command": command, "client": row["client"]}
        if command["action"] == "run":
            result["commandHandle"] = row["handle"]
        return result
    return {}


def bind_run(db, document, handle, job, job_id, replaces=None):
    """Consume one authorized stage in the very transaction inserting its job."""
    row = db.execute("""SELECT payload,routing,client,token FROM gate_commands WHERE handle=?
                        AND board=? AND status IN ('delivered','started')""", (handle, job["board"])).fetchone()
    command, routing = map(json.loads, row[:2]) if row else ({}, {})
    if job.get("rerun"):  # A saved script. No agent works on it, so nobody claims it.
        allowed = command.get("action") == "edit_board"
    elif command.get("launch"):  # Hoard launches exactly what was asked for.
        allowed = [job.get(k) for k in ("launch", "agent", "buildWith")] == [command[k] for k in LAUNCH]
    else:  # Any other job goes to the client that asked, and never becomes a paid run.
        allowed = row and not job.get("launch") and (job.get("agent"), job.get("_pair")) == row[2:]
    if not allowed:
        raise ValueError("This command is unavailable for this job.")
    stage = job["stage"]
    replacing = replaces and routing["jobs"].get(stage) == replaces
    if stage not in routing.get("stages", []) or (stage in routing["jobs"] and not replacing):
        raise ValueError("This gate was not requested or already has a job.")
    if not replacing and len(routing["jobs"]) >= command.get("budget", 1):
        raise ValueError("This command has reached its job limit.")
    if command.get("card") and (job.get("route", {}).get("card") != command["card"]
                                or job["revision"] != command["revision_id"]):
        raise ValueError("This job must use the requested card and revision.")
    if routing.get("serverRange"):
        job["_rangePath"] = routing["stages"]
    job["_targetWorker"] = routing["worker"]
    check_target(document, job)
    routing["jobs"][stage] = job_id
    routing["latest"] = job_id
    db.execute("UPDATE gate_commands SET status='started',routing=? WHERE handle=?", (json.dumps(routing), handle))


def check_target(document, job):
    if not job.get("_targetWorker"):
        return
    from registry import _Boards, _current_revision
    boards = _Boards(document["data"])
    board, stage = job["board"], job["stage"]
    visible = {b["id"]: b for b in shared_boards(document)}
    if board not in visible or any(p["boardId"] not in visible for p in job.get("dependencies", [])):
        raise ValueError("The board is no longer shared with this client.")
    if not any(g["id"] == stage for g in stages(visible[board])):
        raise ValueError("The requested gate no longer exists.")
    card = job.get("route", {}).get("card")
    from server_runs import source
    if card:
        source(document, board, stage, card, job["revision"])
    for pin in job.get("versions") or job.get("dependencies", []):
        source(document, pin["boardId"], pin["stage"], pin["cardId"], pin["revisionId"])


def check_lock(document, board_id, stage, pins=()):
    """Guard dispatch and claim, including retries that outlive a gate edit.

    The cards a job pinned decide, so lighting another path while it waits does not refuse it."""
    from picks import record
    boards = {b["id"]:b for b in document["data"].get("boards", [])}
    board = boards.get(board_id, {})
    if not board.get("gates"):
        return
    for gate in board["gates"]:
        if gate["id"] == stage:
            return
        if gate.get("locked"):
            choice = record(board["frames"][gate["id"]])
            if not choice or choice["by"] != "person" or any(
                    (p["cardId"],p["revisionId"]) != (choice["cardId"],choice["revisionId"])
                    for p in pins or () if p.get("boardId") == board_id and p["stage"] == gate["id"]):
                raise ValueError(f'Pick the exact {gate["label"]} version yourself first. This gate is locked.')
    raise ValueError("This gate is no longer on the board.")


def check_move(gates, index, destination):
    lo, hi = sorted((index, destination))
    # The same rule as startsWithConcept in web/gates.js.
    if lo == 0 and gates[0].get("kind") in ("concept", "anim_brief", "vfx_concept"):
        raise ValueError(f'{gates[0]["label"]} stays first.')
    if any(g.get("locked") for g in gates[lo:hi+1]):
        raise ValueError("Only the designer can move a gate across a lock.")
