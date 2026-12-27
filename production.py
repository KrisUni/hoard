"""Production runs are groups of durable jobs. Provider sessions are optional and replaceable."""
from datetime import datetime
import json
import re

TOKEN_FIELDS = ("input", "output", "cacheRead", "cacheWrite")
NEW_PHASE = ("This gate starts a new phase of work. Your earlier work on this board would be read again at every step. "
             "If you can start a subagent, let a new one claim and finish this job. Give it the job ID and what the user asked for. "
             "The brief has the files and the notes of the previous agent. Let it also do the next gates, until you see this again. "
             "If you cannot start one, do the job yourself.")


def flow_for(document, job):
    board = next((b for b in document["data"].get("boards", []) if b["id"] == job["board"]), {})
    return board, board.get("flow") or {}


def phase(board, stage):
    """Follows the type of the gate, so renamed, added and removed gates need no setup."""
    from server_runs import DEFAULTS
    return next((DEFAULTS["kindPhases"].get(g["kind"]) for g in board.get("gates") or [] if g["id"] == stage), None)


def handover(db, board, job_id, worker):
    """Hoard cannot clear the context of a chat, so it tells the chat when its next job is a new phase of work."""
    row = db.execute("""SELECT job.stage, (SELECT json_extract(data, '$.stage') FROM jobs
                                           WHERE board=job.board AND rowid<job.rowid AND json_extract(data, '$._worker')=?
                                           ORDER BY rowid DESC LIMIT 1)
                        FROM (SELECT rowid, board, json_extract(data, '$.stage') AS stage FROM jobs
                              WHERE id=? AND status='queued' AND json_extract(data, '$.launch') IS NOT 1) job""",
                     (worker, job_id)).fetchone()
    return {"next": NEW_PHASE} if row and row[1] and phase(board, row[0]) != phase(board, row[1]) else {}


def identify(job, document, parent=None):
    if not job.get("agent") or job.get("rerun"):
        return
    board, flow = flow_for(document, job)
    frame = board.get("frames", {}).get(job["stage"], {})
    active = frame.get("run") or {}
    # Only join a range via its saved, current job. Standalone takes never share context.
    if flow and active.get("job") == job["id"] and active.get("flowId") == flow.get("id"):
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", str(flow.get("id", ""))):
            raise ValueError("Invalid production run.")
        limit = flow.get("sessionLimit", 0)
        if type(limit) is not int or not 0 <= limit <= 100000000:
            raise ValueError("Invalid session token threshold.")
        job.update(runId=flow["id"], remaining=flow["path"], continuous=flow.get("continuous") is True,
                   sessionLimit=limit)
        job["_phase"] = phase(board, job["stage"])
    elif parent and parent.get("runId"):
        job.update(runId=parent["runId"], remaining=parent.get("remaining", [job["stage"]]))
    else:
        job.update(runId=job["id"], remaining=[job["stage"]])


def history(db, job):
    rows = db.execute("""SELECT data FROM jobs WHERE board=? AND json_extract(data, '$.runId')=?
                         ORDER BY rowid""", (job["board"], job["runId"]))
    return [json.loads(row[0]) for row in rows]


def summary(jobs):
    """Missing provider telemetry is unknown. A failed attempt still counts."""
    rows = [{key: job[key] for key in ("id", "stage", "created", "updated", "status", "agent", "model",
             "tokens", "providerUSD", "elapsedSeconds", "checkpoint", "attemptFrom", "resumedFrom", "continuation", "remaining", "agentReview")
             if key in job} for job in jobs]
    totals = {key: sum((j.get("tokens") or {}).get(key, 0) for j in rows) for key in TOKEN_FIELDS}
    amounts = [j["providerUSD"] for j in rows if "providerUSD" in j]
    return dict(runId=jobs[-1]["runId"], attempts=rows, tokens=totals,
                tokensReported=sum(bool(j.get("tokens")) for j in rows),
                reportedUSD=round(sum(amounts), 8) if amounts else None, costsReported=len(amounts),
                elapsedSeconds=sum(j.get("elapsedSeconds", 0) for j in rows))


def finish(job, progress, now):
    if job.get("runId"):
        job["elapsedSeconds"] = max(0, int((datetime.fromisoformat(now) - datetime.fromisoformat(job["created"])).total_seconds()))
        if progress and (spent := progress.spent()) is not None:
            job["providerUSD"] = spent


def link_attempt(job, previous):
    """Keep the original cost history even when the user explicitly starts over."""
    if not previous.get("runId") or job.get("runId") not in (job["id"], previous["runId"]):
        raise ValueError("This attempt belongs to a different production run.")
    if previous.get("status") not in ("stopped", "failed", "cancelled"):
        raise ValueError("This attempt is still running or already finished.")
    if any(job.get(k) != previous.get(k) for k in ("board", "stage", "agent", "launch", "_pair", "_targetWorker")):
        raise ValueError("Resume with the original board, gate and connection.")
    job.update(attemptFrom=previous["id"], runId=previous["runId"])


def restore(job, previous, workspace):
    """Offer the frozen work as inputs. Never execute a recovered script automatically."""
    link_attempt(job, previous)
    if previous.get("onlyParts") != job.get("onlyParts"):
        raise ValueError("Keep the original part selection when resuming.")
    if not previous.get("_savedFiles"):
        raise ValueError("No saved checkpoint. Start a new attempt explicitly.")
    job["resumedFrom"] = previous["id"]
    instructions = [previous.get("_directions", ""), previous["request"], *previous.get("messages", [])]
    job["_directions"] = "\n".join(instructions)[-5000:]
    job["context"] = ("Resume the unfinished work in the Checkpoint inputs. Use the current brief and any new "
                      "human edits where they differ. Reuse earlier scripts only as reference.\nPrevious directions:\n"
                      + job["_directions"] + "\nCurrent board:\n" + job["context"])
    job["inputs"] = [dict(item) for item in job["inputs"]]
    for entry in previous["_savedFiles"]:
        name = entry["url"].removeprefix("/drafts/")
        size = workspace.draft(name).stat().st_size
        job["inputs"].append(dict(name="Checkpoint · " + entry["name"], index=len(job["inputs"]),
                                  sha256=entry["sha256"], draft=name, bytes=size, checkpoint=True))
    job["_savedFiles"] = previous["_savedFiles"]
    job["checkpoint"] = previous["checkpoint"]


def authorize(db, job, document):
    """The editor proposes a transition. Only a saved, permitted, reviewed path can launch it."""
    from registry import _Boards
    board, flow = flow_for(document, job)
    if not flow or not job.get("_gateRun"):
        return
    stage = job["stage"]
    if (job["runId"] != flow.get("id") or not flow.get("path") or flow["path"][0] != stage
            or flow.get("stopping") or flow.get("budget", -1) < 0):
        raise ValueError("This gate is not the next authorized step. Refresh the board.")
    if flow.get("client") and job["agent"] != flow["client"]:
        raise ValueError("The executor changed. Check the remaining gates.")
    gates = {gate["id"]: gate for gate in board["gates"]}
    path = flow.get("plan", flow["path"])
    if stage not in path or len(set(path)) != len(path) or not all(i in gates for i in path):
        raise ValueError("The workflow changed. Review the remaining gates.")
    previous = history(db, job)
    if any(row["status"] in ("queued", "working", "stopping") for row in previous):
        raise ValueError("A production attempt is still running.")
    order = [key for key in gates if key in path]
    if path != order or flow["path"] != path[path.index(stage):]:
        raise ValueError("The workflow order changed. Review the remaining gates.")
    span = list(gates)[list(gates).index(path[0]):list(gates).index(path[-1])+1]
    if any(gates[k].get("locked") and (k not in path or k in flow.get("skip", [])) for k in span):
        raise ValueError("A locked gate cannot be skipped.")
    if len(previous) >= flow.get("limit", len(path)):
        raise ValueError("Production job budget reached. Review the remaining gates.")
    registry = _Boards(document["data"])
    for key in path[:path.index(stage)]:
        gate = gates[key]
        if key in flow.get("skip", []) and not gate.get("locked"):
            continue
        frame = board["frames"][key]
        approval = next((a for a in frame.get("approvals", []) if a.get("id") == frame.get("approvalId")), None)
        required = (gate.get("locked") or flow.get("policy") == "every" or
                    (gate.get("review") and flow.get("policy") != "none"))
        decision = approval if required else frame.get("passed") or approval
        person = gate.get("locked") or flow.get("policy") == "every"  # an approval by a chat is not enough here
        if not decision or (required and decision.get("automatic")) or (person and decision.get("by")):
            raise ValueError(f"Review {gate['label']} before continuing.")
        card = registry.card(board["id"], key, decision["cardId"])
        if (not card or card.get("revisionId") != decision["revisionId"] or registry.stale(decision)
                or (required and frame.get("pick") != card["id"])):
            raise ValueError(f"The source for {gate['label']} changed. Review it first.")
        revision = next((r for r in card["revisions"] if r["id"] == decision["revisionId"]), {})
        if revision.get("earlier") or (revision.get("assessment") or {}).get("passed") is False:
            raise ValueError("An unfinished or failed assessment cannot advance this run.")
    job["plan"] = path


def session(db, job, runtime):
    """Reuse only the immediate predecessor, in the same phase of work, with the same connection and execution permissions."""
    import uuid
    if not job.get("continuous") or not job.get("launch") or job["agent"] not in ("codex", "claude"):
        return
    earlier = history(db, job)
    last = earlier[-1] if earlier else None
    job["_runtime"] = runtime
    same = ("agent", "model", "_pair", "buildWith", "plan", "_runtime")
    reusable = (last and last.get("_session") and last.get("status") == "ready" and
                last.get("continuous") and all(job.get(k) == last.get(k) for k in same)
                and job["stage"] in last.get("remaining", [])[1:] and not job.get("resumedFrom"))
    if reusable and job.get("_phase") != last.get("_phase"):
        reusable = False
        job["continuation"] = "New phase"
    if reusable and job.get("sessionLimit"):
        used = sum(sum((row.get("tokens") or {}).get(key, 0) for key in ("input", "cacheWrite", "output"))
                   for row in earlier if row.get("_session") == last["_session"])
        if used >= job["sessionLimit"]:
            reusable = False
            job["continuation"] = "Context reset"
    if reusable:
        job["_priorContext"] = last["context"]
        job.update(_session=last["_session"], _folder=last["_folder"], _resumeSession=True, continuation="Same session")
    else:
        job["_folder"] = str(uuid.uuid4())
        job.setdefault("continuation", "Restored files" if earlier or job.get("resumedFrom") else "New session")
        if job["agent"] == "claude":
            job["_session"] = str(uuid.uuid4())
