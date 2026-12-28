"""One transition per request. Command handles bind scope, session, executor and job count."""
import json

import gate_control
import picks
from registry import _Boards
from workspace import Conflict


def decision(document, board, gate, policy="default", *, job_id=None, page=False, db=None):
    """Decide whether to pass, pick, pause or start, using only saved board and job data."""
    from server_runs import _fits
    frame = board["frames"][gate["id"]]
    choice = picks.record(frame)
    actor = (choice or {}).get("by")
    locked = gate.get("locked")
    review = policy == "every" or (policy != "none" and (gate.get("review") or
              (board.get("finalReview") and gate == board["gates"][-1])))
    registry = _Boards(document["data"])

    def valid(card, rev):
        if not picks.eligible(rev) or registry.stale(rev) or card["revisions"][-1]["id"] != rev["id"]:
            return False
        if db is not None and rev.get("jobId"):
            row = db.execute("SELECT data FROM jobs WHERE id=?", (rev["jobId"],)).fetchone()
            job = json.loads(row[0]) if row else {}
            if job and (job["status"] != "ready" or job.get("_serverRun") and not job.get("_finished")):
                return False
        return True

    if actor == "person":
        return dict(action="pass")
    if locked:
        return dict(action="pause", reason="Pick a version on this locked gate", candidates=[])
    if choice:
        card = next(c for c in frame["cards"] if c.get("id") == frame["pick"])
        if (actor == "agent" or not review) and valid(card, picks.picked(frame)) and (not page or frame.get("pickInfo")):
            return dict(action="pass")
    options = []
    for card in frame["cards"]:
        if card.get("kind") == "note" or card.get("private") or card.get("branch") not in (None,"","@main"):
            continue
        rev = next((r for r in card.get("revisions",[]) if r["id"] == card.get("revisionId")), None)
        if not rev or (job_id and rev.get("jobId") != job_id) or not _fits(board,rev):
            continue
        options.append(dict(card=card["id"], revision_id=rev["id"], caption=card.get("caption",""),
                            eligible=valid(card,rev) and (not page or not rev.get("asset") or rev.get("retained"))))
    if not options and not job_id and not choice:
        return dict(action="start")
    if not any(item["eligible"] for item in options):
        return dict(action="pause", reason="Pick a finished, current version to continue", candidates=options)
    if review or len(options) != 1 or choice and frame.get("pickInfo"):
        return dict(action="pause", reason="Waiting for your pick", candidates=options)
    return dict(action="pick", **options[0])


def page_step(db, document, body):
    board = next((b for b in document["data"]["boards"] if b["id"] == body.get("board")), None)
    flow = (board or {}).get("flow") or {}
    if not flow.get("path") or flow.get("id") != body.get("flow") or flow["path"][0] != body.get("gate"):
        raise ValueError("The range changed. Refresh the board.")
    gate = next((g for g in board["gates"] if g["id"] == body["gate"]), None)
    if not gate:
        raise ValueError("This gate was removed.")
    # The page checks the job limit when it starts a job, and production.authorize enforces it. A review gate starts none.
    return decision(document,board,gate,flow.get("policy"),page=True,db=db)


def step(db, document, board, identity, worker, revision, payload, encoded, dispatch, workspace, pick):
    client, token, request = identity
    continuing = payload["action"] == "continue"
    ids = [gate["id"] for gate in board["gates"]]
    if continuing:
        root = payload.get("range_id")
        if not isinstance(root,str) or not root:
            raise ValueError("Give the range_id returned by run.")
        row = gate_control.find_command(db,client,token,root)
        route = json.loads(row["routing"]) if row else {}
        if not route.get("serverRange") or route["worker"] != worker or row["board"] != board["id"]:
            raise ValueError("This range is unavailable to this bridge session.")
        if set(payload) - {"action","range_id","gate","card","revision_id","reason"}:
            raise ValueError("Continue cannot change the range, executor or budget.")
        original, handle = json.loads(row["payload"]), row["handle"]
        if route.get("answer",{}).get("status") == "complete":
            return route["answer"]
        if ids != route["order"]:
            raise ValueError("Gate order changed. Start another range.")
    else:
        root, original = request, payload
        if type(original.get("choose",False)) is not bool:
            raise ValueError("Specify choose as a boolean.")
        words = original.get("user_request")
        if original.get("choose") and (not isinstance(words,str) or not 0 < len(words.strip()) <= 500):
            raise ValueError("Give the designer's words in user_request to enable choose.")
        skip = original.get("skip",[])
        path = ids[ids.index(original["gate"]):ids.index(original.get("through",original["gate"]))+1]
        stages = [key for key in path if key not in skip]
        route = dict(serverRange=True,worker=worker,order=ids,stages=stages,jobs={})
        handle = gate_control.record(db,identity,board["id"],revision,encoded,"started",route)

    def answer(status, **details):
        result = dict(status=status,range_id=root,revision=workspace.load("boards")["revision"],**details)
        # bind_run updated the authoritative ledger during dispatch.
        active = json.loads(gate_control.find_command(db,client,token,root)["routing"])
        active.update(answer=result)
        db.execute("UPDATE gate_commands SET routing=? WHERE handle=?", (json.dumps(active),handle))
        if continuing:
            gate_control.record(db,identity,board["id"],revision,encoded,status,dict(worker=worker,answer=result))
        return result

    if board.get("flow") or any(f.get("run") and not f["run"].get("error") for f in board["frames"].values()):
        raise ValueError("The editor is running another job.")
    skip = original.get("skip",[])
    gates = {g["id"]:g for g in board["gates"]}
    if any(gates[k].get("locked") for k in skip):
        raise ValueError("A locked gate cannot be skipped.")
    selecting = "card" in payload or "revision_id" in payload
    if selecting and (not continuing or not original.get("choose")):
        raise ValueError("This range has no permission to choose.")
    for key in route["stages"]:
        gate = gates[key]
        job_id = route["jobs"].get(key)
        if job_id:
            row = db.execute("SELECT data FROM jobs WHERE id=?", (job_id,)).fetchone()
            job = json.loads(row[0]) if row else {}
            if (job.get("status") in {"cancelled","failed","stopped"}
                    and (picks.record(board["frames"][key]) or {}).get("by") == "person"):
                continue  # The designer chose another version after the job ended.
            if job.get("status") != "ready" or not job.get("_finished"):
                if selecting:
                    raise ValueError("Finish the job before choosing.")
                return answer("paused", gate=key, job_id=job_id,reason="Job is unfinished or failed.")
        result = decision(document,board,gate,job_id=job_id,db=db)
        action = result.pop("action")
        if action == "pass":
            continue
        if selecting:
            reason = payload.get("reason")
            if (key != payload.get("gate") or not isinstance(reason,str) or not 0 < len(reason.strip()) <= 500
                    or not any(c["eligible"] and c["card"] == payload.get("card") and c["revision_id"] == payload.get("revision_id")
                                for c in result.get("candidates",[]))):
                raise ValueError("Choose an eligible candidate on the waiting gate and give a reason.")
            pick(db, document, board, dict(payload,user_request=original["user_request"]), client)
            selecting = False
        elif action == "pause":
            return answer("paused",gate=key,choose=bool(original.get("choose") and any(
                c["eligible"] for c in result["candidates"])),**result)
        elif action == "pick":
            # Use the same retention and finished-job validation as an explicit pick.
            pick(db, document, board, dict(result,gate=key,user_request="Automatic range selection"), client)
            board["frames"][key]["pickInfo"] = dict(by="range", revisionId=result["revision_id"])
        else:
            if len(route["jobs"]) >= original.get("budget",1):
                return answer("paused",gate=key,reason="Job limit reached.")
            gate_control._check_launch(db, original)
            command = dict(original,gate=key)
            if route["jobs"]:
                command.pop("references",None)
            job = dispatch(db, document, board, command, client, handle)
            return answer("started",gate=key,job_id=job["id"],versions=job.get("versions",[]))
        try:
            saved = workspace.save("boards",document["revision"],document["data"],reconcile=True)
        except Conflict:
            raise ValueError("Board changed. Inspect the gates again.") from None
        document["revision"] = saved["revision"]
    if selecting:
        raise ValueError("There is no waiting gate in this range.")
    return answer("complete")
