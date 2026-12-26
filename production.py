"""Production runs are groups of durable jobs. Provider sessions are optional and replaceable."""
from datetime import datetime
import json
import re

TOKEN_FIELDS = ("input", "output", "cacheRead", "cacheWrite")


def flow_for(document, job):
    board = next((b for b in document["data"].get("boards", []) if b["id"] == job["board"]), {})
    return board, board.get("flow") or {}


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
        job.update(runId=flow["id"], remaining=flow["path"], continuous=bool(flow.get("continuous")))
    elif parent and parent.get("runId"):
        job.update(runId=parent["runId"], remaining=parent.get("remaining", [job["stage"]]))
    else:
        job.update(runId=job["id"], remaining=[job["stage"]])


def history(db, job):
    rows = db.execute("""SELECT data FROM jobs WHERE board=? AND json_extract(data, '$.runId')=?
                         ORDER BY rowid""", (job["board"], job.get("runId", job["id"])))
    return [json.loads(row[0]) for row in rows]


def summary(jobs):
    """Missing provider telemetry is unknown. A failed attempt still counts."""
    rows = [{key: job[key] for key in ("id", "stage", "created", "updated", "status", "agent", "model",
             "tokens", "providerUSD", "elapsedSeconds", "checkpoint", "resumedFrom", "continuation", "remaining")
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
        if progress and progress.cost is not None:
            job["providerUSD"] = progress.cost


def restore(job, previous, workspace):
    """Offer the frozen work as inputs. Never execute a recovered script automatically."""
    if previous.get("status") not in ("stopped", "failed", "cancelled"):
        raise ValueError("This attempt is still running or already finished.")
    if any(job.get(k) != previous.get(k) for k in ("board", "stage", "agent", "launch", "_pair", "_targetWorker")):
        raise ValueError("Resume with the original board, gate and connection.")
    if not previous.get("_savedFiles"):
        raise ValueError("No saved checkpoint. Start a new attempt explicitly.")
    job.update(resumedFrom=previous["id"], runId=previous["runId"])
    instructions = [previous["request"], *previous.get("messages", [])]
    job["context"] = ("Resume the unfinished work in the Checkpoint inputs. Use the current brief and any new "
                      "human edits where they differ. Reuse earlier scripts only as reference.\nPrevious directions:\n"
                      + "\n".join(instructions)[-5000:] + "\nCurrent board:\n" + job["context"])
    job["inputs"] = [dict(item) for item in job["inputs"]]
    for entry in previous["_savedFiles"]:
        name = entry["url"].removeprefix("/drafts/")
        size = workspace.draft(name).stat().st_size
        job["inputs"].append(dict(name="Checkpoint · " + entry["name"], index=len(job["inputs"]),
                                  sha256=entry["sha256"], draft=name, bytes=size, checkpoint=True))
    job["_savedFiles"] = previous["_savedFiles"]
    job["checkpoint"] = previous["checkpoint"]
