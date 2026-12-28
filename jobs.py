"""Persistent, draft-only jobs. MCP access is limited to one job or explicit assignments."""

import base64
import binascii
from contextlib import contextmanager, nullcontext, suppress
from datetime import datetime, timezone
from functools import partial
import hashlib
import hmac
import json
import math
import os
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import subprocess
import sys
import threading
from urllib.parse import unquote, urlsplit

import agent_context
import board_edits
import checkpoints
import draft_review
import gate_control
import model_checks
import production
import server_runs
from connections import AGENTS, build_methods, executable, model_name
from progress import MAX_REPORT, Progress
from workspace import DRAFT_EXTENSIONS, DRAFT_FILENAME

MIB = 1024 * 1024
MAX_INPUT = draft_review.LIMIT
MAX_RESULT = 16 * MIB
MAX_CHUNK = 256 * 1024
# Size decides how much a job can share. The count only stops a runaway list.
MAX_SHARED_BYTES = 128 * MIB
MAX_JOB_INPUTS = 64
JOB_ID = re.compile(r"[a-f0-9]{32}")
TOKEN = re.compile(r"[a-zA-Z0-9_-]{20,128}")
INPUT_ROUTES = ("/thumb/", "/file/", "/storyboard-art/")
METHODS = {"manual", "blender"}
TERMINAL = {"ready", "cancelled", "failed", "stopped"}
STEP_MODEL = "opus"  # for a Claude Code run without a model in Connections, the same as STEP_MODEL in web/agents.js


def _stamp():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _digest(data):
    return hashlib.sha256(data).hexdigest()


def _text(value, label, maximum, optional=False):
    if not isinstance(value, str) or len(value) > maximum or (not optional and not value.strip()):
        raise ValueError(f"{label} must contain {'at most' if optional else '1 to'} {maximum} characters.")
    if "\x00" in value:
        raise ValueError(f"{label} contains an invalid character.")
    return value.strip()


def _route(value):
    """Where a job came from and where its drafts go back: the phase, its lane (alternative) and the source.
    Stored with the job so results return to the same lane after renames, collapses and restarts."""
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError("A job route must describe its lane and source.")
    route = {key: _text(value.get(key) or "", f"Route {key}", 240, optional=True)
             for key in ("lane", "laneName", "card", "cardName", "revision")}
    for key in ("notes", "globalNotes"):
        ids = value.get(key, [])
        if not isinstance(ids, list) or len(ids) > 200:
            raise ValueError("A job route lists up to 200 notes.")
        route[key] = [_text(item, "Note ID", 240) for item in ids]
    return {key: item for key, item in route.items() if item not in ("", [])}


def _number(value, label, low, high):
    if type(value) not in (int, float) or not low <= value <= high or not math.isfinite(value):
        raise ValueError(f"{label} must be between {low} and {high}.")
    return round(value, 2)


def _token(value):
    return isinstance(value, str) and TOKEN.fullmatch(value) is not None


def _image_type(data):
    signatures = {b"\x89PNG\r\n\x1a\n": "image/png", b"\xff\xd8\xff": "image/jpeg",
                  b"GIF87a": "image/gif", b"GIF89a": "image/gif", b"BM": "image/bmp"}
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    return next((kind for signature, kind in signatures.items() if data.startswith(signature)), None)


class Jobs:
    """Store briefs and results independently of board choices and source files."""

    def __init__(self, root, workspace, read_input=None, *, start_worker=True):
        self.root = Path(root).resolve() / "jobs"
        self.root.mkdir(parents=True, exist_ok=True)
        self.workspace = workspace
        self.read_input = read_input
        self.preview_index = dict
        self.capture_asset = None  # server.py sets both
        self.database = self.root / "jobs.sqlite3"
        blender = executable("blender")
        self.blender = str(Path(blender).resolve()) if blender else None
        self.tools = {name: shutil.which(command) is not None for name, command in (
            ("claude", "claude"), ("codex", "codex"), ("antigravity", "agy"),
        )}
        self.tools["antigravity"] |= shutil.which("antigravity") is not None
        self.connections = None
        self._runtime = secrets.token_hex(16)
        self._direct = {}
        self._progress = {}  # job ID -> what its direct run is doing now
        self._logs = {}  # job ID -> what a finished direct run said and did, until Hoard closes
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._worker = None
        with self._connect() as db:
            db.execute("PRAGMA journal_mode = WAL")
            db.execute("""CREATE TABLE IF NOT EXISTS jobs (
                id TEXT PRIMARY KEY, board TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
                requested TEXT NOT NULL, data TEXT NOT NULL
            )""")
            # A request with a lost response may still be on its way to the writer.
            db.execute("CREATE TABLE IF NOT EXISTS abandoned_launches (id TEXT PRIMARY KEY)")
            gate_control.initialize(db)
            db.execute("CREATE INDEX IF NOT EXISTS jobs_next ON jobs(kind, status)")
        # Recover interrupted direct runs without replaying a provider request.
        with self._connect(write=True) as db:
            rows = db.execute("SELECT data FROM jobs WHERE kind='manual' AND status IN ('working','queued','stopping')").fetchall()
            for raw, in rows:
                job = json.loads(raw)
                if job.get("launch") and (job.get("_gateRun") or job.get("customRun")):
                    self._state(db, job, "stopped", "Hoard restarted. Review saved progress before resuming.")
                elif job.get("launch") and os.name == "posix" and job.get("_launchPid"):
                    try:
                        os.kill(job["_launchPid"], 0)
                    except ProcessLookupError:
                        self._state(db, job, "failed", "Hoard stopped during the run. Retry to start a new job.")
                    except PermissionError:
                        pass
        if start_worker:
            self._worker = threading.Thread(target=self._work, name="hoard-blender-jobs", daemon=True)
            self._worker.start()

    @contextmanager
    def _connect(self, write=False):
        db = sqlite3.connect(self.database, timeout=15)
        try:
            with db:
                if write:
                    db.execute("BEGIN IMMEDIATE")
                yield db
        finally:
            db.close()

    def close(self):
        self._stop.set()
        self._wake.set()
        if self._direct:
            with self._connect(write=True) as db:
                for job_id in list(self._direct):
                    job = self._get(db, job_id)
                    if job["status"] not in TERMINAL:
                        self._state(db, job, "stopping" if job.get("_gateRun") or job.get("customRun") else "failed", "Hoard stopped during the run.")
        if self._worker:
            self._worker.join(timeout=1)
        for thread in list(self._direct.values()):
            thread.join(timeout=2)

    def _recover(self):
        # A claimed recipe never resumes automatically. Retained alternatives remain available.
        with self._connect(write=True) as db:
            rows = db.execute("SELECT data FROM jobs WHERE kind = 'blender' AND status = 'working'").fetchall()
            for row in rows:
                job = json.loads(row[0])
                self._state(db, job, "failed", "Hoard stopped while Blender was running. Retry to start a new job.")

    def _get(self, db, job_id):
        row = db.execute("SELECT data FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            raise ValueError("This job could not be found.")
        return json.loads(row[0])

    def _save(self, db, job):
        job["updated"] = _stamp()
        db.execute("UPDATE jobs SET status = ?, data = ? WHERE id = ?",
                   (job["status"], json.dumps(job), job["id"]))

    def _state(self, db, job, status, message=None):
        job["status"] = status
        if status in TERMINAL:
            progress = self._progress.get(job["id"])
            production.finish(job, progress, _stamp())
            if progress and (tokens := progress.tokens()):
                job["tokens"] = tokens
        job["message"] = message
        job["activity"].append({"at": _stamp(), "status": status, "message": message})
        self._save(db, job)

    def _public(self, job):
        public = {key: value for key, value in job.items() if not key.startswith("_")}
        progress = self._progress.get(job["id"])
        if progress and job["status"] == "working":
            public["progress"] = progress.public()
            if tokens := progress.tokens():
                public["tokens"] = tokens
        return public

    def live_model(self, job_id):
        """The model a direct run has saved so far."""
        progress = self._progress.get(job_id)
        if not progress or not progress.model:
            raise ValueError("This run has no model yet.")
        return progress.model

    def run_log(self, job_id):
        progress = self._progress.get(job_id)
        return {"lines": progress.log() if progress else self._logs.get(job_id) or self.connections.companion.log(job_id),
                "listening": bool(progress and progress.listening)}

    def _brief(self, job):
        fields = ("id", "board", "stage", "revision", "context", "request", "inputs", "maxVariants", "status")
        brief = {key: job[key] for key in fields}
        if job.get("runId"):
            brief["runId"] = job["runId"]
        if job.get("route"):
            brief["route"] = job["route"]
        if job.get("agent"):
            brief.update(agent=job["agent"], model=job.get("model", ""))
        if job.get("agent") and not job.get("launch"):
            directory = self.root.parent / "agent-output" / job["id"]
            directory.mkdir(parents=True, exist_ok=True)
            brief["outputDirectory"] = str(directory)
            brief["inputs"] = [{**item, **self._notes(item)} for item in job["inputs"]]
            brief["review"] = dict(limit=job.get("maxReviews",2), used=job.get("reviewCount",0),
                tokenBudget=job.get("reviewTokenBudget",0), blender=bool(self.blender),
                instructions="Use get_picture for references. Review GLB with review_draft, inspect views, compare with the brief, correct within budget, then submit_draft.")
        if job.get("presentation"):
            brief["presentation"] = job["presentation"]
        brief["versions"] = job.get("versions", [])
        brief["destination"] = "Hoard job drafts"
        return brief

    def _snapshots(self, job_id, inputs):
        """Required files must all fit. Background files take what room is left, in order, or are listed by name only."""
        if not isinstance(inputs, list):
            raise ValueError("Shared inputs must be a list.")
        snapshots = []
        shared = 0
        total_bytes = 0
        has_original = False

        def is_background(item):
            return isinstance(item, dict) and item.get("background") is True and item.get("role") is None

        for index, item in sorted(enumerate(inputs), key=lambda entry: is_background(entry[1])):
            if not isinstance(item, dict):
                raise ValueError("Each shared input requires a name and a Hoard reference.")
            name = _text(item.get("name"), "Input name", 240)
            url = _text(item.get("url") or "", "Input URL", 2048, optional=True)
            role = item.get("role")
            if role not in (None, "spatial-original", "spatial-attachment", "spatial-data"):
                raise ValueError("Unknown shared input role.")
            if role == "spatial-data" and not (url.startswith("/drafts/") and url.endswith(".json")):
                raise ValueError("Spatial data must be a JSON file saved in Hoard.")
            if role == "spatial-original":
                if has_original:
                    raise ValueError("Choose one original image for a spatial brief.")
                has_original = True
            record = {"name": name, "index": index, "sha256": None, "bytes": 0}
            if url:
                try:
                    record.update(self._snapshot(job_id, index, url, image=role == "spatial-original"))
                except OSError:
                    record["unavailable"] = "The shared file is unavailable."
            else:
                record["textOnly"] = True
                record["unavailable"] = "Shared as text only."
            if role:
                if record.get("unavailable"):
                    raise ValueError(f"{name} could not be shared. {record['unavailable']}")
                record["role"] = role
            size = 0 if record.get("unavailable") else record["bytes"]
            too_many = shared >= MAX_JOB_INPUTS
            too_large = total_bytes + size > MAX_SHARED_BYTES
            if is_background(item) and (record.get("unavailable") or too_many or too_large):
                (self.root / job_id / "inputs" / str(index)).unlink(missing_ok=True)
                record = {"name": name, "index": index, "sha256": None, "bytes": 0, "textOnly": True,
                          "unavailable": record.get("unavailable") or "Left out because this job is full."}
            elif too_many:
                raise ValueError(f"Share up to {MAX_JOB_INPUTS} files with a job.")
            elif too_large:
                raise ValueError("Share at most 128 MiB of files with a job.")
            else:
                shared += 1
                total_bytes += size
            snapshots.append(record)
        return sorted(snapshots, key=lambda record: record["index"])

    def _snapshot(self, job_id, index, url, *, image=False):
        path = urlsplit(url)
        decoded = unquote(path.path)
        if path.scheme or path.netloc or path.fragment or "\\" in decoded or any(
            part in (".", "..") for part in decoded.split("/")
        ) or any(ord(char) < 32 for char in decoded):
            raise ValueError("Shared inputs must use Hoard's local asset routes.")
        if path.path.startswith("/drafts/") and not path.query:
            filename = path.path.removeprefix("/drafts/")
            if not DRAFT_FILENAME.fullmatch(filename):
                raise ValueError("Invalid local draft reference.")
            file = self.workspace.draft(filename)
            digest = filename.split(".", 1)[0]
            size = file.stat().st_size
            if size > MAX_INPUT:
                return {"sha256": digest, "bytes": size, "unavailable": "This file exceeds the 100 MiB sharing limit."}
            if not file.resolve().is_relative_to(self.workspace.root.resolve()):
                raise ValueError("The draft is outside the workspace.")
            record = {"sha256": digest, "bytes": size, "draft": filename}
            if image:
                with file.open("rb") as stream:
                    record["mediaType"] = _image_type(stream.read(12))
            return record
        if path.path.startswith(INPUT_ROUTES) and self.read_input:
            data = self.read_input(url)
            if data and len(data) <= MAX_INPUT:
                directory = self.root / job_id / "inputs"
                directory.mkdir(parents=True, exist_ok=True)
                (directory / str(index)).write_bytes(data)
                record = {"sha256": _digest(data), "bytes": len(data)}
                if image:
                    record["mediaType"] = _image_type(data)
                return record
            if data:
                return {"bytes": len(data), "unavailable": "This file exceeds the 100 MiB sharing limit."}
        if path.path.startswith(INPUT_ROUTES):
            return {"unavailable": "The shared file is unavailable."}
        raise ValueError("Shared inputs must use Hoard's local asset routes.")

    def _prepare(self, body):
        method = body.get("kind", "manual")
        if not isinstance(method, str) or method not in METHODS:
            raise ValueError("Choose Manual or Blender whitebox.")
        stage = _text(body.get("stage"), "Stage", 100)
        if method == "blender" and (stage.lower() != "whitebox" or not self.blender):
            raise ValueError("The local Blender recipe requires Blender and the Whitebox stage.")
        variants = body.get("maxVariants", 1)
        if type(variants) is not int or not 1 <= variants <= 2:
            raise ValueError("Choose one or two alternatives.")
        dependencies = body.get("dependencies", [])
        if not isinstance(dependencies, list) or len(dependencies) > 16:
            raise ValueError("A brief can pin up to 16 board dependencies.")
        pins = []
        for dependency in dependencies:
            if not isinstance(dependency, dict):
                raise ValueError("A pinned dependency requires board, stage, card and revision IDs.")
            pin = {key: _text(dependency.get(key), "Pinned dependency ID", 240)
                   for key in ("boardId", "stage", "cardId", "revisionId")}
            if dependency.get("cardOnly") is True:
                pin["cardOnly"] = True
            pins.append(pin)
        settings = {}
        if method == "blender":
            spec = body.get("settings", {})
            if not isinstance(spec, dict):
                raise ValueError("Provide numeric whitebox settings.")
            settings = {
                "width": _number(spec.get("width", 2.8), "Crossing width", 1.5, 8),
                "length": _number(spec.get("length", 16), "Crossing length", 6, 60),
            }
        return {
            "stage": stage, "board": _text(body.get("board"), "Board", 240),
            "revision": _text(body.get("revision") or "", "Revision", 240, optional=True),
            "context": _text(body.get("context") or "", "Shared context", 28000, optional=True),
            "request": _text(body.get("request"), "Request", 4000), "maxVariants": variants,
            "kind": method, "settings": settings, "dependencies": pins, "route": _route(body.get("route")),
        }

    def _dispatch(self, launches, db, document, board, command, client, handle):
        """Make the job for a single gate. One that Hoard launches starts only after this transaction."""
        payload = server_runs.brief(self.workspace, document, board, command, previews=self.preview_index(),
                                    skipped=command.get("skip",[]),
                                    capture=self.capture_asset)
        if command.get("resume_from"):
            payload["resumeFrom"] = command["resume_from"]
        payload.update(agent=client, commandHandle=handle, requestId=secrets.token_hex(16), model="")
        if command.get("rerun"):  # The saved script opens its own files. Only the model is new.
            payload.update(rerun=command["rerun"], inputs=payload["inputs"][:1],
                           request="Run the saved script of this gate again on the new model. No agent.")
        if command.get("launch"):
            agent = command["agent"]
            payload.update(agent=agent, launch=True, buildWith=command["build_with"],
                           model=self.connections.describe(agent)["model"] or (STEP_MODEL if agent == "claude" else ""))
        job = self._create(payload, transaction=db, board_revision=document["revision"])
        if job.get("launch"):
            launches.append(self._get(db, job["id"]))
        return job

    def _board_request(self, body, document, preview=False):
        """Rebuild from the saved revision. The browser only contributes rendered overlays."""
        board_id, stage = body.get("board"), body.get("stage")
        local = body.get("launch") is True
        boards = document["data"]["boards"] if local else gate_control.shared_boards(document)
        board = next((b for b in boards if b["id"] == board_id), None)
        if not board or not any(g["id"] == stage for g in board.get("gates", [])):
            raise ValueError("This board or gate is no longer available.")
        intent = body["gateIntent"]
        if not isinstance(intent, dict):
            raise ValueError("Invalid gate request.")
        command = dict(gate=stage, action="run", **{k: intent[k] for k in ("card", "revision_id", "note", "only_parts", "references") if k in intent})
        gate_control._check_alternate(board, command)
        skipped = (board.get("flow") or {}).get("skip", [])
        brief = server_runs.brief(self.workspace, document, board, command, local=local,
                                  previews=self.preview_index(), skipped=skipped, preview=preview, capture=self.capture_asset,
                                  spatial=_text(body.get("context") or "", "Spatial directions", 27000, optional=True))
        if preview:
            return brief
        if intent.get("versions") is not None and intent["versions"] != brief["versions"]:
            raise ValueError("The chosen inputs changed. Review them before starting this gate.")
        if "versions" not in intent and not intent.get("resolve") and body.get("dependencies") != brief["dependencies"]:
            raise ValueError("The chosen inputs changed. Review them before starting this gate.")
        # PNG masks and normalized spatial review files are produced in the browser.
        if not isinstance(body.get("inputs", []), list):
            raise ValueError("Invalid gate attachments.")
        for item in body.get("inputs", []):
            if not isinstance(item, dict) or not item.get("role"):
                raise ValueError("Only rendered review attachments can accompany a gate request.")
            existing = next((v for v in brief["inputs"] if v["url"] == item.get("url")), None)
            if existing is None:
                brief["inputs"].append(item)
            else:
                existing.pop("background", None)
                existing["role"] = item["role"]
        if "onlyParts" in body:
            raise ValueError("Choose parts on the saved gate.")
        return {**body, **brief}

    def _create(self, body, parent=None, *, transaction=None, board_revision=None):
        request_id = body.get("requestId")
        if not isinstance(request_id, str) or not JOB_ID.fullmatch(request_id):
            raise ValueError("A 32-character request ID is required.")
        if "gateIntent" in body and not parent:
            board_revision = body.get("boardRevision")
            if type(board_revision) is not int:
                raise ValueError("Save the board before launching a gate.")
            body = self._board_request(body, self.workspace.load("boards"))
        payload = self._prepare(body) if not parent else {
            key: parent[key] for key in ("stage", "board", "revision", "context", "request", "maxVariants", "kind", "settings")
        }
        document = self.workspace.load("boards")
        if board_revision is not None and self.workspace.changed_since(
                {payload["board"], *(pin["boardId"] for pin in payload["dependencies"])}, board_revision):
            raise ValueError("Board changed. Inspect the gates again.")
        if parent or transaction is not None or "gateIntent" in body:
            payload["versions"] = (parent or body).get("versions", [])
        if parent and parent.get("onlyParts"):
            payload["onlyParts"] = parent["onlyParts"]
        elif body.get("onlyParts") and (transaction is not None or "gateIntent" in body):
            payload["onlyParts"] = body["onlyParts"]
        if transaction is not None or (parent and parent.get("_serverRun")):
            payload["_serverRun"] = True
        gate_control.check_lock(document, payload["board"], payload["stage"],
                                (parent or payload).get("dependencies"))
        if parent and parent.get("route"):
            payload["route"] = parent["route"]
        if parent:
            payload["dependencies"] = parent.get("dependencies", [])
        route = parent or body
        board = next((b for b in document["data"].get("boards", []) if b["id"] == payload["board"]), {"gates": []})
        gate = next((g for g in gate_control.stages(board) if g["id"] == payload["stage"]), {})
        if rerun := route.get("rerun"):
            _, original = self._saved_run(rerun)
            if gate.get("kind") != "materials" or original["stage"] != payload["stage"]:
                raise ValueError("Only a Materials gate can run its saved script again.")
            payload["rerun"] = rerun
            route = {**route, "agent": original["agent"], "launch": True, "buildWith": "python", "model": ""}
        agent = route.get("agent")
        launch = route.get("launch", False)
        if type(launch) is not bool or (launch and not agent):
            raise ValueError("Choose a paired agent for direct execution.")
        if agent:
            if not isinstance(agent, str) or agent not in AGENTS or payload["kind"] != "manual" or self.connections is None:
                raise ValueError("Invalid job destination.")
            fingerprint = self.connections.route(agent, launch)
            # Backups carry scripts but never a pairing, so scripts from another computer do not run here.
            if rerun and original.get("_pair") != fingerprint:
                raise ValueError("This script was not made with the current pairing. Make it with an agent instead.")
            model = route["model"] if "model" in route else self.connections.describe(agent)["model"]
            # A gate can name its own model per agent. The Ask agent form and a repeated job keep the one they were given.
            if launch and not parent and not rerun and ("gateIntent" in body or transaction is not None):
                if (review := gate.get("agentReview")) is not None:
                    payload["agentReview"] = {"model": model_name((review.get("models") or {}).get(agent) or model),
                                              "checks": gate.get("checks", [])}
                model = (gate.get("models") or {}).get(agent) or model
            elif parent and parent.get("agentReview"):
                payload["agentReview"] = {key: parent["agentReview"][key] for key in ("model", "checks")}
            payload.update(agent=agent, launch=launch, model=model_name(model), _pair=fingerprint)
        if agent and route.get("customRun") is True and not rerun and "gateIntent" not in body and not body.get("commandHandle"):
            payload["customRun"] = True
        if agent and not launch:
            for field, default, maximum in (("maxReviews", 2, 5), ("reviewTokenBudget", 0, 1000000)):
                value = route.get(field, default)
                if type(value) is not int or not 0 <= value <= maximum:
                    raise ValueError("Invalid review limit.")
                payload[field] = value
        if launch:
            methods = build_methods(agent, self.blender)
            payload["buildWith"] = route.get("buildWith") or methods[0]
            if payload["buildWith"] == "blender" and agent != "claude":
                raise ValueError("Only a direct Claude Code run can build with Blender.")
            if payload["buildWith"] == "blender" and "blender" not in methods:
                raise ValueError("Blender was not found or is unsupported on this platform. Install it, restart Hoard, or build without Blender.")
            if payload["buildWith"] not in methods:
                raise ValueError(f"Choose a build method: {', '.join(methods)}.")
        elif route.get("buildWith"):
            raise ValueError("Only a direct run has a build method.")
        handle = body.get("commandHandle")
        if "commandHandle" in body and (parent or not agent or not _token(handle)):
            raise ValueError("A gate command requires an assigned job.")
        if parent and parent.get("_targetWorker"):
            if parent["_pair"] != payload.get("_pair"):
                raise ValueError("Pairing changed. Request a new run.")
            payload["_targetWorker"] = parent["_targetWorker"]
            gate_control.check_target(document, payload)
        inputs = body.get("inputs", [])
        resume = body.get("resumeFrom")
        if resume is not None and (not isinstance(resume, str) or not JOB_ID.fullmatch(resume)
                                   or not agent or rerun or (parent and (not parent.get("customRun") or resume != parent["id"]))):
            raise ValueError("Choose a stopped attempt to resume.")
        attempt = body.get("attemptFrom")
        if attempt is not None and (not isinstance(attempt, str) or not JOB_ID.fullmatch(attempt)
                                    or "gateIntent" not in body or parent or resume or (handle and not launch) or rerun or not agent):
            raise ValueError("Choose one earlier gate attempt.")
        identity = [payload, inputs, parent and parent["id"], resume]
        if attempt:
            identity.append(attempt)
        if handle:
            identity.append(handle)
        fingerprint = _digest(json.dumps(identity, sort_keys=True).encode())
        # Server-dispatched commands and their jobs must commit together.
        with (nullcontext(transaction) if transaction is not None else self._connect(write=True)) as db:
            row = db.execute("SELECT data FROM jobs WHERE id = ?", (request_id,)).fetchone()
            if row:
                previous = json.loads(row[0])
                if previous["_fingerprint"] != fingerprint:
                    raise ValueError("This request ID already belongs to a different brief.")
                return self._public(previous)
            if db.execute("SELECT 1 FROM abandoned_launches WHERE id=?", (request_id,)).fetchone():
                raise ValueError("This launch was already confirmed missing. Start a fresh run.")
            if db.execute("""SELECT 1 FROM jobs WHERE board=? AND status IN ('queued','working')
                          AND (json_extract(data,'$._serverRun') = 1 OR ?) AND kind='manual'""",
                          (payload["board"], bool(payload.get("_serverRun")))).fetchone():
                raise ValueError("This board is already running. Finish or cancel the current job first.")
            if handle:
                gate_control.bind_run(db, document, handle, payload, request_id, resume or attempt)
            if parent:
                if parent.get("_targetWorker"):
                    db.execute("""UPDATE gate_commands SET routing=json_set(routing, '$.latest', ?)
                                  WHERE status='started' AND json_extract(routing, '$.latest')=?""",
                               (request_id, parent["id"]))
                snapshots = [item for item in parent["inputs"] if not item.get("checkpoint")]
                input_origin = parent.get("inputOrigin", parent["id"])
            else:
                try:
                    snapshots = self._snapshots(request_id, inputs)
                    if rerun:
                        # The script opens its files by number, so the new model takes the place of the old one.
                        if len(snapshots) != 1 or not snapshots[0].get("draft", "").endswith(".glb"):
                            raise ValueError("Choose one GLB model to run the saved script on.")
                        snapshots += original["inputs"][1:]
                except (ValueError, OSError):
                    shutil.rmtree(self.root / request_id, ignore_errors=True)
                    raise
                input_origin = original["inputOrigin"] if rerun else request_id
                if (payload.get("_serverRun") or "gateIntent" in body) and any(item.get("unavailable") and not item.get("textOnly") for item in snapshots):
                    shutil.rmtree(self.root / request_id, ignore_errors=True)
                    raise ValueError("A pinned file is unavailable. Reconnect its source before running.")
            now = _stamp()
            job = {
                **payload, "id": request_id, "status": "queued", "created": now, "updated": now,
                "inputs": snapshots, "inputOrigin": input_origin, "parent": parent and parent["id"],
                "results": [], "message": None,
                "cost": {"amount": 0, "currency": "USD", "scope": "Hoard"},
                "activity": [{"at": now, "status": "queued", "message": None}],
                "bridgeKey": "k" + secrets.token_urlsafe(32) if payload["kind"] == "manual" and not agent else None,
                "_fingerprint": fingerprint, "_worker": None, "_launchPid": os.getpid() if launch else None,
            }
            production.identify(job, document, parent)
            if job.get("runId") and ("gateIntent" in body or job.get("_serverRun") or (resume and not parent)):
                job["_gateRun"] = True
            if attempt:
                previous = self._get(db, attempt)
                production.link_attempt(job, previous)
            if resume:
                previous = self._get(db, resume)
                if db.execute("SELECT 1 FROM jobs WHERE json_extract(data, '$.resumedFrom')=? AND status IN ('queued','working','stopping')", (resume,)).fetchone():
                    raise ValueError("The checkpoint is already running.")
                production.restore(job, previous, self.workspace)
            if job.get("runId"):
                production.authorize(db, job, document)
                production.session(db, job, self._runtime)
            prior_context = job.pop("_priorContext", None)
            db.execute("INSERT INTO jobs VALUES (?, ?, ?, ?, ?, ?)",
                       (job["id"], job["board"], job["kind"], job["status"], now, json.dumps(job)))
            if job.get("versions") and not parent:
                server_runs.keep_inputs(self.workspace, document, job, db, body.get("_retained", []))
        if launch and transaction is None:
            self._launch(job, prior_context)
        self._wake.set()
        return self._public(job)

    def _launch(self, job, prior_context=None):
        """Only a new explicit request starts an external process. Queue replay,
        idempotent retries, backups and server restarts cannot trigger one."""
        worker = threading.Thread(target=self._run_direct, args=(job, prior_context), daemon=True)
        self._direct[job["id"]] = worker
        worker.start()

    def create_extension(self, *, request_id, board, stage, route, result, cameras, source, note=""):
        """What the Blender extension sends (Canvas 1.22): a ready draft job routed to its card and lane.
        It never touches the board; a person adds the draft or cameras there. The request ID makes a retry idempotent."""
        if not isinstance(request_id, str) or not JOB_ID.fullmatch(request_id):
            raise ValueError("A 32-character request ID is required.")
        digest = _digest(result["data"]) if result else None
        fingerprint = _digest(json.dumps([board, stage, route, digest, cameras, source], sort_keys=True).encode())
        with self._connect(write=True) as db:
            row = db.execute("SELECT data FROM jobs WHERE id = ?", (request_id,)).fetchone()
            if row:
                previous = json.loads(row[0])
                if previous.get("_fingerprint") != fingerprint:
                    raise ValueError("This request ID already belongs to a different send.")
                return self._public(previous)
            uploaded = []
            if result:
                uploaded.append({**self.workspace.upload(result["name"], result["data"]), "earlier": False,
                                 "created": _stamp()})
            what = " and ".join(filter(None, [
                result and f"{result['name']}",
                cameras and (f"{len(cameras)} camera" + ("s" if len(cameras) != 1 else ""))]))
            file = Path(source.get("file") or "").name or "an unsaved file"
            now = _stamp()
            job = {
                "id": request_id, "board": board, "stage": stage, "revision": route.get("revision", ""),
                "context": "", "request": (f"Sent from Blender ({file}): {what}." + (f" {note}" if note else ""))[:4000],
                "maxVariants": 1, "kind": "extension", "settings": {}, "dependencies": [], "route": route,
                "status": "ready", "created": now, "updated": now, "inputs": [], "inputOrigin": request_id,
                "parent": None, "results": uploaded, "cameras": cameras, "source": source,
                "message": "Sent from Blender. Add it on the board to review it as a draft.",
                "cost": {"amount": 0, "currency": "USD", "scope": "Hoard"},
                "activity": [{"at": now, "status": "ready", "message": "Sent from Blender."}],
                "bridgeKey": None, "_fingerprint": fingerprint, "_worker": None, "_launchPid": None,
            }
            db.execute("INSERT INTO jobs VALUES (?, ?, ?, ?, ?, ?)",
                       (job["id"], board, job["kind"], job["status"], now, json.dumps(job)))
        return self._public(job)

    # Unreal captures (Canvas 1.25) ------------------------------------------------------------------
    # A person asks for a capture of a board camera for one card; the job waits (queued) until the Hoard editor script
    # in Unreal runs it (working), then holds the image as a ready draft. Agents never see these jobs: they are not
    # assigned to an agent and the local worker only claims Blender recipes.

    def create_capture(self, *, board, stage, route, camera, resolution, paths, asset=None):
        now = _stamp()
        job_id = secrets.token_hex(16)
        name = camera.get("name") or "Camera"
        job = {
            "id": job_id, "board": board, "stage": stage, "revision": route.get("revision", ""), "context": "",
            "request": f"Capture in Unreal from {name} at {resolution[0]} × {resolution[1]}.",
            "maxVariants": 1, "kind": "capture", "settings": {}, "dependencies": [], "route": route,
            "status": "queued", "created": now, "updated": now, "inputs": [], "inputOrigin": job_id, "parent": None,
            "results": [], "capture": {"camera": camera, "resolution": list(resolution), "paths": list(paths), "asset": asset},
            "message": "Waiting for Unreal: in the editor, choose Hoard, Run captures.",
            "cost": {"amount": 0, "currency": "USD", "scope": "Hoard"},
            "activity": [{"at": now, "status": "queued", "message": "Capture requested."}], "bridgeKey": None,
        }
        with self._connect(write=True) as db:
            db.execute("INSERT INTO jobs VALUES (?, ?, ?, ?, ?, ?)",
                       (job_id, board, "capture", "queued", now, json.dumps(job)))
        return self._public(job)

    def captures(self):
        """Capture requests Unreal can run: queued, or claimed but not finished."""
        with self._connect() as db:
            rows = db.execute("SELECT data FROM jobs WHERE kind = 'capture' AND status IN ('queued','working') "
                              "ORDER BY rowid").fetchall()
        return [self._public(json.loads(raw)) for (raw,) in rows]

    def capture_step(self, job_id, op, *, image=None, name="", source=None, message=""):
        """claim (working), result (ready with the image and report) or fail, for a capture job."""
        if not isinstance(job_id, str) or not JOB_ID.fullmatch(job_id):
            raise FileNotFoundError(job_id)
        with self._connect(write=True) as db:
            try:
                job = self._get(db, job_id)
            except ValueError:
                raise FileNotFoundError(job_id) from None
            if job["kind"] != "capture":
                raise FileNotFoundError(job_id)
            if job["status"] not in ("queued", "working"):
                raise ValueError("This capture was cancelled or already finished in Hoard.")
            if op == "claim":
                self._state(db, job, "working", "Capturing in Unreal.")
            elif op == "fail":
                self._state(db, job, "failed", (message or "Unreal could not capture this view.")[:400])
            elif op == "result":
                if _image_type(image or b"") != "image/png":
                    raise ValueError("Send the capture as a PNG image.")
                job["results"] = [{**self.workspace.upload(name, image), "earlier": False, "created": _stamp()}]
                job["source"] = source or {}
                self._state(db, job, "ready", "Captured in Unreal. Add it on the board to review it as a draft.")
            else:
                raise FileNotFoundError(op)
            return self._public(job)

    # Staged application (Canvas 1.26) ---------------------------------------------------------------
    # A person stages a plan of saved 3D reviews for Blender or Unreal. The job waits (queued) until the tool's
    # Apply plan is pressed (working while it applies), then holds what was done (ready, with plan record "applied")
    # or why nothing was (failed). A restore in the tool adds "restored". Agents never see these jobs.

    def create_apply(self, *, board, stage, tool, steps, by="", target=None):
        now = _stamp()
        job_id = secrets.token_hex(16)
        names = ", ".join(f"{s.get('cardName') or 'Card'} v{s.get('version')}" for s in steps)
        where = "Blender" if tool == "blender" else "Unreal"
        job = {
            "id": job_id, "board": board, "stage": stage, "revision": "", "context": "",
            "request": f"Apply in {where}: {names}."[:4000], "maxVariants": 1, "kind": "apply", "settings": {},
            "dependencies": [], "route": {}, "status": "queued", "created": now, "updated": now, "inputs": [],
            "inputOrigin": job_id, "parent": None, "results": [], "plan": {"tool": tool, "by": by, "steps": steps},
            "message": (f"Waiting for {where}: " + ("in the Hoard panel, press Apply plan." if tool == "blender"
                                                     else "in the editor, choose Hoard, Apply plans.")),
            "cost": {"amount": 0, "currency": "USD", "scope": "Hoard"},
            "activity": [{"at": now, "status": "queued", "message": "Plan staged."}], "bridgeKey": None,
        }
        if target:
            job["plan"]["target"] = target
        with self._connect(write=True) as db:
            db.execute("INSERT INTO jobs VALUES (?, ?, ?, ?, ?, ?)", (job_id, board, "apply", "queued", now, json.dumps(job)))
        return self._public(job)

    def applies(self, tool, statuses=("queued", "working")):
        """Plans for one tool in the given states, oldest first."""
        marks = ",".join("?" * len(statuses))
        with self._connect() as db:
            rows = db.execute(f"SELECT data FROM jobs WHERE kind = 'apply' AND status IN ({marks}) ORDER BY rowid",
                              tuple(statuses)).fetchall()
        return [job for job in (self._public(json.loads(raw)) for (raw,) in rows) if job["plan"]["tool"] == tool]

    def apply_job(self, job_id, tool):
        if not isinstance(job_id, str) or not JOB_ID.fullmatch(job_id):
            raise FileNotFoundError(job_id)
        with self._connect() as db:
            try:
                job = self._get(db, job_id)
            except ValueError:
                raise FileNotFoundError(job_id) from None
        if job["kind"] != "apply" or job["plan"]["tool"] != tool:
            raise FileNotFoundError(job_id)
        return self._public(job)

    def apply_step(self, job_id, tool, op, *, record=None, restored=None, message="", receipt=""):
        """claim (working), result (ready with the record, or failed when nothing was applied), fail, or restore."""
        self.apply_job(job_id, tool)
        with self._connect(write=True) as db:
            job = self._get(db, job_id)
            # Reports can reach SQLite even when the editor never receives the response.
            if receipt:
                key = f"{op}/{receipt}"
                if key in job.get("_receipts", []):
                    return self._public(job)
                job.setdefault("_receipts", []).append(key)
            if op == "restore":
                if job["status"] != "ready" or not job.get("applied"):
                    raise ValueError("Only an applied plan can be restored.")
                if job.get("restored"):
                    raise ValueError("This plan was already restored.")
                names = {o["object"] for step in job["applied"]["steps"] for o in step["objects"]}
                previous = job.get("partialRestore", {}).get("objects", [])
                remaining = names.difference(previous)
                restored_now = set(restored["objects"])
                left = {o["object"] for o in restored["left"]}
                if restored_now & left or restored_now | left != remaining:
                    raise ValueError("Account for every unresolved object exactly once.")
                restored["objects"] = list(dict.fromkeys(previous + restored["objects"]))
                if left:
                    job["partialRestore"] = restored
                    message = f"Partially restored. {len(left)} still unresolved."
                else:
                    job.pop("partialRestore", None)
                    job["restored"] = restored
                    message = "Restored in the tool."
                self._state(db, job, "ready", message)
                return self._public(job)
            if op == "claim":
                if job["status"] != "queued":
                    raise ValueError("This plan was cancelled or already applied in Hoard.")
                if receipt:
                    job["claimReceipt"] = receipt
                self._state(db, job, "working", "Applying.")
                return self._public(job)
            if job["status"] not in ("queued", "working"):
                raise ValueError("This plan was cancelled or already finished in Hoard.")
            if op == "fail":
                self._state(db, job, "failed", (message or "The plan could not be applied.")[:400])
            elif op == "result":
                # BEGIN IMMEDIATE serializes completions, including two in the same second.
                job["applyOrder"] = db.execute(
                    "SELECT COALESCE(MAX(json_extract(data, '$.applyOrder')), 0) + 1 FROM jobs WHERE kind='apply'"
                ).fetchone()[0]
                job["applied"] = record
                changed = sum(len(step["objects"]) for step in record["steps"])
                stopped = record.get("stopped")
                if not changed and stopped:
                    self._state(db, job, "failed", f"Nothing applied: step {stopped['step'] + 1} failed. {stopped['message']}"[:400])
                elif stopped and len(record["steps"]) > stopped["step"]:
                    self._state(db, job, "ready", f"Partial change at step {stopped['step'] + 1}. Restore is available. "
                                                  f"{stopped['message']}"[:400])
                elif stopped:
                    self._state(db, job, "ready", f"Applied steps 1 to {stopped['step']}, stopped at step "
                                                  f"{stopped['step'] + 1}. {stopped['message']}"[:400])
                else:
                    self._state(db, job, "ready", f"Applied {changed} change{'s' if changed != 1 else ''}. "
                                                  "Restore is available in the tool.")
            else:
                raise FileNotFoundError(op)
            return self._public(job)

    def _read(self, job, body):
        index, offset = body.get("index"), body.get("offset", 0)
        if type(index) is not int or not 0 <= index < len(job["inputs"]):
            raise ValueError("Choose an input index listed in this job's brief.")
        item = job["inputs"][index]
        if not item["sha256"] or item.get("unavailable"):
            raise ValueError(item.get("unavailable", "This input has no attached file."))
        if type(offset) is not int or not 0 <= offset <= item["bytes"]:
            raise ValueError("Offset is outside the shared input.")
        path = (self.workspace.draft(item["draft"]) if item.get("draft") else
                self.root / job["inputOrigin"] / "inputs" / str(index))
        with path.open("rb") as file:
            file.seek(offset)
            data = file.read(MAX_CHUNK)
        end = offset + len(data)
        return {"name": item["name"], "sha256": item["sha256"], "offset": offset,
                "nextOffset": end if end < item["bytes"] else None,
                "data": base64.b64encode(data).decode("ascii")}

    def _submit(self, db, job, body):
        name = _text(body.get("name"), "Result filename", 180)
        if "/" in name or "\\" in name or any(ord(char) < 32 for char in name):
            raise ValueError("Use a filename without a directory.")
        if Path(name).suffix.lower().removeprefix(".") not in DRAFT_EXTENSIONS:
            raise ValueError("This draft file type is unsupported.")
        encoded = body.get("data")
        if not isinstance(encoded, str) or len(encoded) > (MAX_RESULT + 2) // 3 * 4:
            raise ValueError("A draft result must be at most 16 MiB.")
        try:
            content = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error):
            raise ValueError("Result data must be valid base64.") from None
        if not content or len(content) > MAX_RESULT:
            raise ValueError("A draft result must be nonempty and at most 16 MiB.")
        return self._attach(db, job, name, content)

    def _combine(self, job, name, content):
        if not job.get("onlyParts"):
            return content
        import part_revision
        from model_checks import inspect
        if not name.lower().endswith(".glb"):
            raise ValueError("Return a GLB with the selected parts.")
        original = self.workspace.draft(job["inputs"][0]["draft"]).read_bytes()
        combined = part_revision.compose(original, job["onlyParts"], content)
        if error := inspect(combined).get("error"):
            raise ValueError(f"The combined model was not accepted. {error}")
        return combined

    @staticmethod
    def _correctable(job):
        """A chat can hand in a corrected draft until it calls finish_job. It becomes a new card next to the first one."""
        return job["status"] == "ready" and bool(job.get("_serverRun")) and not job.get("_finished")

    def _attach(self, db, job, name, content):
        content = self._combine(job, name, content)
        digest = _digest(content)
        prior = next((result for result in job["results"] if result["sha256"] == digest and result["name"] == name), None)
        if prior:
            return prior
        if not self._correctable(job) and (
                job["status"] in {"ready", "failed", "stopped", "stopping"} or len(job["results"]) >= job["maxVariants"]):
            raise ValueError("This job has reached its result limit. Start a new brief to add another alternative.")
        review = job.get("_review")
        if review and name.lower().endswith(".glb"):
            if review["sha256"] != digest or (review["views"] and not review["inspected"]):
                raise ValueError("Review this exact GLB and inspect a rendered view before submitting.")
        result = {**self.workspace.upload(name, content), "earlier": job["status"] == "cancelled",
                  "created": _stamp()}
        if review and review["sha256"] == digest:
            result["review"] = job.pop("_review")
        # A failed review stops a run of several gates until a person decides, like a failed measurement.
        if (job.get("agentReview") or {}).get("passed") is False:
            result["assessment"] = {"passed": False,
                                    "summary": "Independent review · " + " · ".join(job["agentReview"]["findings"])}
        self._record(db, job, result)
        return result

    def _record(self, db, job, result):
        if job.get("_serverRun") and (job["status"] == "working" or self._correctable(job)):
            card = server_runs.attach(self.workspace, job, result)
            job["presentation"] = dict(board=job["board"], stage=job["stage"], card=card["id"],
                                       revision=card["revisionId"], job=job["id"])
            if not card["revisions"][0].get("earlier"):
                self.connections.companion.finished(job["presentation"])
        job["results"].append(result)
        if len(job["results"]) >= job["maxVariants"] and job["status"] != "cancelled":
            self._state(db, job, "ready")
        else:
            self._save(db, job)

    def _bridge(self, db, job, body):
        key = body.get("key")
        if job.get("agent") or job["kind"] != "manual" or not _token(key) or not hmac.compare_digest(job["bridgeKey"], key):
            raise ValueError("The bridge key does not grant access to this job.")
        return self._operate(db, job, body)

    def _operate(self, db, job, body):
        op = body.get("op")
        if op == "brief":
            return self._brief(job)
        if op == "read":
            return self._read(job, body)
        worker = body.get("worker")
        if not _token(worker):
            raise ValueError("A bridge session is required.")
        owner = job["_worker"]
        if op == "claim":
            document = self.workspace.load("boards")
            gate_control.check_target(document, job)
            gate_control.check_lock(document, job["board"], job["stage"], job.get("dependencies"))
            if job["status"] == "queued" and not owner:
                job["_worker"] = worker
                self._state(db, job, "working")
                return self._brief(job)
            if job["status"] == "working" and owner == worker:
                return self._brief(job)
            raise ValueError("This job has already been claimed, completed or cancelled.")
        if owner != worker:
            raise ValueError("Claim the job from this bridge session before submitting.")
        if op == "submit":
            return self._submit(db, job, body)
        if op == "finish":
            report = _text(body.get("report", ""), "Report", MAX_REPORT, True)
            self._finish(db, job)
            if report:
                for result in job["results"]:
                    self._keep_run(job["id"], self.workspace.draft(result["url"].removeprefix("/drafts/")).read_bytes(), (), report)
            reply = self._brief(job)
            if item := job.get("presentation"):
                document = self.workspace.load("boards")
                board = next((b for b in gate_control.shared_boards(document) if b["id"] == item["board"]),None)
                if board:
                    order = job.get("_rangePath") or [g["id"] for g in gate_control.stages(board)]
                    after = order[order.index(item["stage"])+1:] if item["stage"] in order else []
                    reply.update(card=item["card"],revision_id=item["revision"],board_revision=document["revision"],
                                 next_gate=next(iter(after),None))
            return reply
        raise ValueError("Unknown job bridge operation.")

    def _exchange_file(self, body, permitted):
        op, job_id = body["op"], body.get("job_id")
        if not isinstance(job_id, str) or not JOB_ID.fullmatch(job_id):
            raise ValueError("Choose an assigned job ID.")

        def claimed(db):
            job = self._get(db, job_id)
            if (not permitted(job) or not (job["status"] == "working" or self._correctable(job)) or not job.get("_worker")
                    or job["_worker"] != body.get("worker")):
                raise ValueError("Claim the active job with this client session first.")
            return job

        with self._connect(write=True) as db:
            job = claimed(db)
            if op == "picture":
                if "index" in body and "view" not in body:
                    index = body["index"]
                    if type(index) is not int or not 0 <= index < len(job["inputs"]):
                        raise ValueError("Choose a shared input index.")
                    item = job["inputs"][index]
                    if item.get("unavailable") or not item.get("sha256"):
                        raise ValueError("Reference unavailable.")
                    path = (self.workspace.draft(item["draft"]) if item.get("draft") else
                            self.root / job["inputOrigin"] / "inputs" / str(index))
                    data = path.read_bytes()
                    if _digest(data) != item["sha256"]:
                        raise ValueError("Reference changed.")
                    return draft_review.picture(data)
                review, view = job.get("_review"), body.get("view")
                if not review or view not in draft_review.VIEWS or view not in review["views"] or "index" in body:
                    raise ValueError("Choose a rendered view or a shared image index.")
                image = draft_review.picture(self.workspace.draft(review["views"][view]).read_bytes())
                if view not in review["inspected"]:
                    review["inspected"].append(view)
                job["reviewStatus"] = f"Inspecting {view} · review {job['reviewCount']}"
                self._save(db, job)
                return image
            if op == "review":
                self._check_budget(job, body)

        # Rendering and large file reads must leave cancellation and polling responsive.
        name, data = draft_review.candidate(body.get("path"), getattr(self.connections.cfg, "base", self.root.parent), self.root.parent, job_id)
        if op == "checkpoint":
            if name.lower().endswith(".glb"):
                data = self._combine(job, name, data)
            files = checkpoints.save(self.workspace, [(name, data)])
            if not files:
                raise ValueError("Choose a supported complete model or texture for this checkpoint.")
            with self._connect(write=True) as db:
                job = claimed(db)
                if checkpoints.record(job, files, _stamp()):
                    self._save(db, job)
                return job["checkpoint"]
        if op == "file":
            with self._connect(write=True) as db:
                return self._attach(db, claimed(db), name, data)
        if not name.lower().endswith(".glb"):
            raise ValueError("Review requires a GLB.")
        with self._connect(write=True) as db:
            job = claimed(db)
            self._check_budget(job, body)
            count = job.get("reviewCount", 0) + 1
            job.setdefault("maxReviews", 2)
            job.update(reviewCount=count, reviewTokens=body.get("tokens_used", job.get("reviewTokens", 0)),
                       reviewStatus=f"Checking draft · review {count} of {job['maxReviews']}")
            self._save(db, job)
        try:
            from model_checks import inspect
            data = self._combine(job, name, data)
            review = draft_review.render(data, self.blender, self.workspace)
            review["modelStats"] = inspect(data)
        except (ValueError, RecursionError, TypeError) as exc:
            with self._connect(write=True) as db:
                job = claimed(db)
                if job["reviewCount"] == count:
                    job["reviewStatus"] = "Review failed · waiting for the agent"
                    self._save(db, job)
            raise ValueError(f"Could not review the model. {exc}") from exc
        with self._connect(write=True) as db:
            job = claimed(db)
            if job["reviewCount"] != count:
                raise ValueError("A newer review has started.")
            job.update(_review=review, reviewStatus=review.get("message", "Views ready · waiting for the agent"))
            self._save(db, job)
            return {**review, "views":list(review["views"]), "remaining":job["maxReviews"] - count}

    @staticmethod
    def _check_budget(job, body):
        if job.get("reviewCount", 0) >= job.get("maxReviews", 2):
            raise ValueError("Review limit reached.")
        limit = job.get("reviewTokenBudget", 0)
        used = body.get("tokens_used", None if limit else job.get("reviewTokens", 0))
        if type(used) is not int or not job.get("reviewTokens", 0) <= used <= 10**9:
            raise ValueError("Report cumulative tokens_used for this job.")
        if limit and used >= limit:
            raise ValueError("Review token budget reached.")

    def _permitted(self, job, client, signature, body):
        """Keep legacy paired queues shared. Targeted requests stay with their bridge even before claim.
        That bridge can follow and stop a run Hoard launched for it, but never do or change its work."""
        worker = job.get("_targetWorker")
        if job.get("launch"):
            if not worker or body.get("op") not in ("get_run", "stop_run"):
                return False
        elif job.get("agent") != client or job.get("_pair") != signature:
            return False
        if worker and worker != body.get("worker"):
            return False
        document = self.workspace.load("boards")
        visible = {b["id"] for b in gate_control.shared_boards(document)}
        required = {job["board"], *(p["boardId"] for p in job.get("dependencies", []))}
        if worker:
            return required <= visible
        # Older manually assigned briefs may exist independently of any saved board.
        private = {b["id"] for b in document["data"].get("boards", [])} - visible
        return not required.intersection(private)

    def _card_picture(self, body):
        """Read a saved image from a shared card. Clients supply IDs, never a URL."""
        document = self.workspace.load("boards")
        board = next((b for b in gate_control.shared_boards(document) if b["id"] == body.get("board")), None)
        frame = board and board["frames"].get(_text(body.get("gate"), "Gate", 100))
        card = frame and agent_context.public_cards(frame).get(_text(body.get("card"), "Card", 240))
        rev = next((r for r in (card or {}).get("revisions", []) if r["id"] == body.get("revision_id")), None) if card and card.get("kind") != "note" else None
        if not rev or rev["id"] != body.get("revision_id"):
            raise ValueError("This card is unavailable or has changed. Inspect the gates again.")
        source, view = agent_context.media(rev, self.preview_index())
        url = view or source or ""
        try:
            if url.startswith("/drafts/"):
                path = self.workspace.draft(url.removeprefix("/drafts/"))
                if path.resolve().is_relative_to(self.workspace.root.resolve()):
                    with path.open("rb") as stream:
                        return draft_review.picture(stream.read(12 * 1024**2 + 1))
            elif url.startswith(INPUT_ROUTES) and self.read_input:
                if data := self.read_input(url):
                    return draft_review.picture(data)
        except OSError:
            pass
        raise ValueError("No saved picture is available for this card.")

    def paired(self, client, signature, body):
        """Check assignment inside the same transaction used to claim/write."""
        def permitted(job):
            return self._permitted(job, client, signature, body)

        op = body.get("op")
        if op == "card_picture":
            return self._card_picture(body)
        if op in ("review", "picture", "file", "checkpoint"):
            return self._exchange_file(body, permitted)
        if op == "ensure_workflow":
            return server_runs.ensure_workflow(self.workspace, body)
        if op == "create_board":
            with self._connect(write=True) as db:
                return server_runs.create_board(self.workspace, db, client, signature, body,
                                                getattr(self.connections.cfg, "base", self.root.parent))
        if op in ("gates", "gate_command", "command_status", "edit_board"):
            if body.get("launch") is True and body.get("agent") in list(AGENTS):
                body.setdefault("build_with", build_methods(body["agent"], self.blender)[0])
            launches = []
            with self._connect(write=op != "gates") as db:
                result = gate_control.paired(db, self.workspace.load("boards"), client, signature, body,
                                             partial(self._dispatch, launches), self._progress, self.workspace,
                                             partial(server_runs.pick, capture=self.capture_asset),
                                             partial(board_edits.save, capture=self.capture_asset, previews=self.preview_index,
                                                     project=getattr(self.connections.cfg, "base", self.root.parent)))
            for job in launches:
                self._launch(job)
            return result
        with self._connect(write=op not in ("list", "read", "brief")) as db:
            if op == "list":
                rows = db.execute("SELECT data FROM jobs WHERE status IN ('queued','working') ORDER BY rowid DESC")
                return {"jobs": [{k: j[k] for k in ("id","stage","status","model","request","created")}
                                 for (raw,) in rows if permitted(j := json.loads(raw))]}
            job_id = body.get("job_id")
            if not isinstance(job_id, str) or not JOB_ID.fullmatch(job_id):
                raise ValueError("Choose an assigned job ID.")
            job = self._get(db, job_id)
            if op == "get_run" and permitted(job) and job.get("runId"):
                visible = [j for j in production.history(db, job) if permitted(j)]
                result = production.summary(visible)
                latest = visible[-1]
                board, flow = production.flow_for(self.workspace.load("boards"), latest)
                if flow.get("id") == latest["runId"]:
                    result.update(remaining=flow.get("path"), waiting=flow.get("reason"))
                if latest.get("launch"):
                    result.update(startedByHoard=True, status=latest["status"], message=latest["message"])
                elif latest["status"] == "queued":
                    result["next_job_id"] = latest["id"]
                    result.update(production.handover(db, board, latest["id"], body.get("worker")))
                return result
            if op == "get_run" and permitted(job) and job.get("rerun"):
                return dict(startedByHoard=True, status=job["status"], message=job["message"], **job.get("presentation", {}))
            if op == "stop_run" and permitted(job) and (job.get("runId") or job.get("rerun")) and (
                    job.get("launch") or job.get("_worker") == body.get("worker")):
                if job.get("launch"):
                    if job["status"] not in TERMINAL:
                        self._cancel(db, job)
                elif job["status"] == "working":
                    self._state(db, job, "stopped", "Stopped by the paired agent.")
                return dict(status=job["status"], checkpoint=job.get("checkpoint"))
            if not permitted(job) or (job["status"] in TERMINAL and not (
                    job["status"] == "ready" and op == "finish" or op == "submit" and self._correctable(job))):
                raise ValueError("This job is unavailable to this connection.")
            return self._operate(db, job, body)

    def _keep_run(self, job_id, content, scripts, report=""):
        """Keep the scripts of a direct run and the closing report of any agent with the draft it made."""
        if scripts or report:
            digest = _digest(content)
            # A run can return the draft unchanged with only a report. The scripts that built it stay, with their own job.
            earlier = None if scripts else self._scripts(digest)
            kept = earlier or {"job": job_id, "edited": False, "files": {
                script: text.decode("utf-8", "replace") for script, text in scripts}}
            self._save_scripts(digest, {**kept, **({"report": report} if report else {})})

    def _save_scripts(self, digest, kept):
        folder = self.root / "scripts"
        with suppress(OSError):  # the model is worth more than its scripts, so this never fails a run or a save
            folder.mkdir(exist_ok=True)
            pending = folder / f"{digest}-{secrets.token_hex(8)}.tmp"
            pending.write_text(json.dumps(kept), encoding="utf-8")
            os.replace(pending, folder / f"{digest}.json")

    def _scripts(self, digest):
        """The scripts and report of the direct run that built this draft, or None. "edited" means a person changed the model since."""
        try:
            return json.loads((self.root / "scripts" / f"{digest}.json").read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None

    def _notes(self, item):
        """The closing report of the agent that made this input, for a chat's brief."""
        kept = self._scripts(item["sha256"]) if item.get("sha256") else None
        return {"report": kept["report"]} if kept and kept.get("report") else {}

    def _saved_run(self, digest):
        """What was kept of the direct Python run that made this draft, and its job."""
        kept = self._scripts(digest) if isinstance(digest, str) and re.fullmatch(r"[a-f0-9]{64}", digest) else None
        if not kept or kept["edited"] or "build.py" not in kept["files"]:
            raise ValueError("This draft has no saved script that can run again. Make it with an agent instead.")
        with self._connect() as db:
            original = self._get(db, kept["job"])
        if original.get("buildWith") != "python" or not (original["inputs"] and original["inputs"][0].get("draft", "").endswith(".glb")):
            raise ValueError("The saved script was not made for a model. Make it with an agent instead.")
        return kept, original

    def _run_saved(self, job, inputs, cancelled, progress):
        """The run that wrote a saved script, its draft on a new model and the script, if only the materials changed."""
        from cli_runner import run_saved
        kept, original = self._saved_run(job["rerun"])
        # A copied file is named after its input, and the script opens the name it had then.
        inputs = [(original["inputs"][0]["name"], inputs[0][1]), *inputs[1:]]
        progress.say("Running the saved script")
        drafts = [draft for draft in run_saved(kept["files"], job, inputs, cancelled, progress) if draft[0].lower().endswith(".glb")]
        if len(drafts) != 1:
            raise ValueError("The saved script did not make exactly one model. Make it with an agent instead.")
        progress.say("Checking that only the materials changed")
        if problem := model_checks.materials_only(inputs[0][1], drafts[0][1]):
            raise ValueError(f"The saved script does not fit this model. {problem} Make it with an agent instead.")
        progress.report = kept.get("report", "")
        return original["id"], drafts, [(name, text.encode()) for name, text in kept["files"].items()]

    def carry_scripts(self, original, edited):
        """A model saved from 3D Focus is a new file. Keep the scripts of the one it was made from."""
        if original != edited and (kept := self._scripts(original)) and not self._scripts(edited):
            self._save_scripts(edited, {**kept, "edited": True})

    def active_sources(self, board):
        """Cards that queued or working jobs on a board were started from (their route). Used by merge checks."""
        with self._connect() as db:
            rows = db.execute("SELECT data FROM jobs WHERE board = ? AND status IN ('queued','working')", (board,)).fetchall()
        cards = set()
        for (raw,) in rows:
            route = json.loads(raw).get("route")
            if isinstance(route, dict) and isinstance(route.get("card"), str) and route["card"]:
                cards.add(route["card"])
        return cards

    def revoke(self, agent):
        with self._connect(write=True) as db:
            db.execute("DELETE FROM gate_commands WHERE client=?", (agent,))
            for (raw,) in db.execute("SELECT data FROM jobs WHERE status IN ('queued','working')").fetchall():
                job = json.loads(raw)
                if job.get("agent") == agent:
                    self._state(db, job, "cancelled", "Connection revoked. Pair again to retry.")

    def _checkpoint(self, job_id, files, scripts):
        saved = checkpoints.save(self.workspace, files, scripts)
        with self._connect(write=True) as db:
            job = self._get(db, job_id)
            if job["status"] in ("working", "stopping") and checkpoints.record(job, saved, _stamp()):
                self._save(db, job)

    def _run_direct(self, requested, prior_context=None):
        job_id = requested["id"]
        agent = requested["agent"]

        def cancelled():
            if self._stop.is_set():
                return True
            with self._connect() as db:
                return self._get(db, job_id)["status"] in TERMINAL | {"stopping"}

        try:
            from cli_runner import UNFINISHED, UnfinishedRun, run_client
            if cancelled():
                return
            if self.connections.route(agent, True) != requested["_pair"]:
                raise ValueError("Pairing changed before launch. Submit the request again.")
            with self._connect(write=True) as db:
                job = self._get(db, job_id)
                if job["status"] != "queued":
                    return
                self._state(db, job, "working", f"Running the {'saved script' if job.get('rerun') else 'selected CLI'} in a temporary directory.")
            if prior_context is not None:
                job["_priorContext"] = prior_context
            inputs = []
            for item in job["inputs"]:
                if item.get("textOnly"):
                    continue
                if not item.get("sha256") or item.get("unavailable"):
                    raise ValueError("A selected file is unavailable or too large. Deselect it or use a smaller file.")
                path = (self.workspace.draft(item["draft"]) if item.get("draft") else
                        self.root / job["inputOrigin"] / "inputs" / str(item["index"]))
                with path.open("rb") as file:
                    content = file.read(MAX_INPUT + 1)
                if len(content) > MAX_INPUT or _digest(content) != item["sha256"]:
                    raise ValueError("A selected snapshot changed. Save a new brief.")
                inputs.append((item["name"], content))
                if kept := self._scripts(item["sha256"]):
                    item["scripts"] = kept  # for this run only: this copy of the job is never saved
            progress = self._progress[job_id] = Progress()
            if job.get("runId"):
                def save_progress(files, scripts):
                    if job.get("onlyParts"):
                        files = [(n, self._combine(job, n, data) if n.lower().endswith(".glb") else data)
                                 for n, data in files]
                    self._checkpoint(job_id, files, scripts)
                progress.checkpoint = save_progress
            blender = self.blender if job.get("buildWith") == "blender" else None
            writer = job_id  # the agent run that the scripts and their input names belong to
            if job.get("rerun"):
                writer, results, scripts = self._run_saved(job, inputs, cancelled, progress)
            else:
                results, scripts = run_client(executable(agent), job, inputs, cancelled, progress, blender)
            if not results:
                raise ValueError("No draft returned. Check client permissions and sign-in.")
            if job.get("agentReview"):
                results, scripts, reviewed = self._review_direct(job, inputs, results, scripts, cancelled, progress, blender)
            with self._connect(write=True) as db:
                current = self._get(db, job_id)
                if current["status"] != "working" or self._stop.is_set():
                    return
                if job.get("agentReview"):
                    current["agentReview"] = reviewed
                if current.get("continuous") and agent == "codex" and progress.session_id:
                    current["_session"] = progress.session_id
                for name, raw in results:
                    self._attach(db, current, name, raw)
                    self._keep_run(writer, raw, scripts, progress.report)
                self._finish(db, current)
        except Exception as exc:
            with self._connect(write=True) as db:
                job = self._get(db, job_id)
                if job["status"] not in TERMINAL and job["status"] != "stopping":
                    message = str(exc) if isinstance(exc, ValueError) else "Agent run failed. Check CLI setup and sign-in."
                    if job.get("_resumeSession") and not job.get("checkpoint"):
                        message += " Retry to restore the saved gate inputs in a fresh session."
                    if isinstance(exc, UnfinishedRun):
                        with suppress(OSError, ValueError):  # the run still has to end as failed
                            # Not through _attach: a full job would become ready, and a flow would build on this draft.
                            job["results"].append({**self.workspace.upload(UNFINISHED, exc.model), "earlier": False,
                                                   "created": _stamp()})
                            self._keep_run(job_id, exc.model, exc.scripts)
                            message += (" Its last complete model is kept. To use it, open the settings of this gate, "
                                        "choose Custom agent request and add it to the board.")
                    self._state(db, job, "failed", message)
        finally:
            with self._connect(write=True) as db:
                current = self._get(db, job_id)
                if current["status"] == "stopping":
                    self._state(db, current, "stopped", "Stopped. Review the saved work before continuing.")
            self._direct.pop(job_id, None)
            if progress := self._progress.get(job_id):
                self._logs[job_id] = progress.log()
                del self._progress[job_id]

    def _review_direct(self, job, inputs, results, scripts, cancelled, progress, blender):
        """A fresh agent checks the draft. The maker corrects it once and a fresh agent looks again. Any problem on the way
        counts as a failed review, so the paid draft is kept and a person decides."""
        from cli_runner import review_client

        def review():
            progress.say("An independent reviewer is checking the draft")
            drafts = [(name, self._combine(job, name, raw)) for name, raw in results]
            return review_client(executable(job["agent"]), job, inputs, drafts, cancelled, progress)

        verdict, corrected = {"passed": False, "findings": []}, False
        try:
            verdict = review()
            if not verdict["passed"]:
                progress.say("Correcting the draft: " + " ".join(verdict["findings"]), full="\n".join(verdict["findings"]))
                results, scripts = self._correct(job, inputs, results, scripts, verdict["findings"], cancelled, progress,
                                                 blender)
                corrected, verdict = True, {"passed": False, "findings": []}
                verdict = review()
        except ValueError as error:
            if cancelled():
                raise
            verdict["findings"].append(f"The {'second ' if corrected else ''}review or its correction did not finish. {error}")
        progress.say("Independent review passed" if verdict["passed"] else "Independent review found problems")
        return results, scripts, {**job["agentReview"], **verdict, "corrected": corrected}

    @staticmethod
    def _correct(job, inputs, results, scripts, findings, cancelled, progress, blender):
        """The maker continues in its own session if the job has one. Otherwise a new run gets its scripts and report."""
        from cli_runner import run_client
        kept = {"edited": False, "files": {name: text.decode("utf-8", "replace") for name, text in scripts},
                "report": progress.report}
        fix = {**job, "_correcting": True,
               "request": "Fix what an independent review found:\n- " + "\n- ".join(findings) +
                          "\n\nThe original request, which still applies:\n" + job["request"],
               "inputs": [*job["inputs"], *({"name": name, "scripts": kept} for name, _ in results)]}
        if job.get("_folder") and (session := progress.session_id or job.get("_session")):
            fix.update(_session=session, _resumeSession=True, _priorContext=job["context"])
        child = progress.child()
        if checkpoint := getattr(progress, "checkpoint", None):
            child.checkpoint = checkpoint
        corrected = run_client(executable(job["agent"]), fix, [*inputs, *results], cancelled, child, blender)
        progress.report = child.report or progress.report
        return corrected

    def _finish(self, db, job):
        if job["status"] in TERMINAL - {"ready"}:
            return
        if not job["results"]:
            raise ValueError("Add at least one draft result before completing the job.")
        job["_finished"] = True  # see _correctable
        if job["status"] == "ready":
            self._save(db, job)
        else:
            self._state(db, job, "ready")

    def handle(self, method, path, body=None):
        parsed = urlsplit(path)
        parts = parsed.path.strip("/").split("/")
        if parts[:2] != ["api", "jobs"]:
            raise ValueError("Unknown job endpoint.")
        if method == "GET" and len(parts) == 2:
            with self._connect() as db:
                rows = db.execute("SELECT data FROM jobs ORDER BY rowid DESC")
                return {
                    "jobs": [self._public(json.loads(row[0])) for row in rows],
                    "tools": {**self.tools, "blender": bool(self.blender),
                              "unreal":bool(self.connections and self.connections.extension_live("unreal"))},
                    "bridge": {"command": sys.executable, "script": str(Path(__file__).with_name("agent_bridge.py"))},
                }
        if method == "POST" and not isinstance(body, dict):
            raise ValueError("Provide a job request object.")
        if method == "POST" and parts[2:] == ["range-step"]:
            import ranges
            with self._connect() as db:
                return ranges.page_step(db,self.workspace.load("boards"),body)
        if method == "POST" and parts[2:] == ["preview"]:
            return self._board_request(body, self.workspace.load("boards"), preview=True)
        if method == "POST" and parts[2:] == ["gate-command"]:
            with self._connect(write=True) as db:
                return gate_control.receive(db, self.workspace.load("boards"), body)
        if method == "POST" and len(parts) == 2:
            return self._create(body)
        if len(parts) < 3 or not JOB_ID.fullmatch(parts[2]):
            raise ValueError("Unknown job endpoint.")
        job_id = parts[2]
        if method == "GET" and parts[3:] == ["run"]:
            with self._connect() as db:
                job = self._get(db, job_id)
                if not job.get("runId"):
                    raise ValueError("This job has no production history.")
                return production.summary([self._public(j) for j in production.history(db, job)])
        if method == "GET" and len(parts) == 3:
            with self._connect() as db:
                return self._public(self._get(db, job_id))
        if method != "POST" or len(parts) != 4:
            raise ValueError("Unknown job endpoint.")
        op = parts[3]
        if op == "resolve-launch":
            # Serialize with _create. Either the job exists, or this ID can never launch later.
            with self._connect(write=True) as db:
                row = db.execute("SELECT data FROM jobs WHERE id=?", (job_id,)).fetchone()
                if row:
                    return self._public(json.loads(row[0]))
                db.execute("INSERT OR IGNORE INTO abandoned_launches VALUES (?)", (job_id,))
                return {"id": job_id, "status": "missing"}
        if op == "message":
            text, progress = body.get("text"), self._progress.get(job_id)
            if not isinstance(text, str) or not 0 < len(text := text.strip()) <= 4000:
                raise ValueError("Write a message of up to 4,000 characters.")
            if not progress:
                raise ValueError("The agent can no longer take messages.")
            progress.tell(text)
            with self._connect(write=True) as db:  # part of what made the result, so it stays with the prompt
                job = self._get(db, job_id)
                job.setdefault("messages", []).append(text)
                self._save(db, job)
            return self.run_log(job_id)
        if op in ("retry", "resume"):
            with self._connect() as db:
                job = self._get(db, job_id)
            if job["kind"] == "capture":
                raise ValueError("Request a new capture instead of retrying.")
            if job["kind"] == "apply":
                raise ValueError("Stage the plan again instead of retrying.")
            if op == "resume":
                if not job.get("customRun"):
                    raise ValueError("Resume from the original gate or paired chat.")
                return self._create(dict(requestId=body.get("requestId"), resumeFrom=job_id), parent=job)
            if job["status"] not in {"cancelled", "failed"} and not (job.get("customRun") and job["status"]=="stopped"):
                raise ValueError("Only a cancelled or failed job can be retried.")
            return self._create(body, parent=job)
        with self._connect(write=True) as db:
            job = self._get(db, job_id)
            if op == "bridge":
                return self._bridge(db, job, body)
            if op == "input":
                return self._read(job, body)
            if op == "cancel" and job["kind"] == "apply" and job["status"] == "working":
                raise ValueError("The tool is applying this plan. Wait for it to finish, then restore it there if needed.")
            if op == "dismiss" and job["kind"] in ("extension", "capture", "apply"):
                # Hides a Blender send from the board's list. Its files stay in the workspace.
                job["dismissed"] = True
                self._save(db, job)
            elif op == "cancel" and job["status"] not in TERMINAL:
                self._cancel(db, job)
            elif job.get("launch") and op in {"result", "finish"}:
                raise ValueError("This direct run accepts only its own results.")
            elif op == "result" and job["kind"] == "manual":
                self._submit(db, job, body)
            elif op == "finish" and job["kind"] == "manual":
                self._finish(db, job)
            elif op != "cancel":
                raise ValueError("Unknown job action.")
            return self._public(job)

    def _cancel(self, db, job):
        if job.get("_gateRun") or job.get("customRun"):
            waiting = job.get("launch") and job["status"] in ("working", "stopping")
            self._state(db, job, "stopping" if waiting else "stopped",
                        "Stopping and saving work." if waiting else "Stopped. Saved checkpoints are retained.")
        else:
            self._state(db, job, "cancelled", "Cancelled. Existing and late drafts are still available for review.")

    def _claim_local(self):
        with self._connect(write=True) as db:
            row = db.execute("""SELECT data FROM jobs WHERE kind = 'blender' AND status = 'queued'
                                ORDER BY rowid LIMIT 1""").fetchone()
            if not row:
                return None
            job = json.loads(row[0])
            self._state(db, job, "working")
            return job

    def _work(self):
        # A second local server may open the same workspace. Only the worker holding
        # this OS lock can recover interrupted jobs or claim the next recipe.
        with (self.root / "worker.lock").open("a+b") as lock:
            while not self._stop.is_set():
                if self._lock_worker(lock):
                    self._recover()
                    self._run_queue()
                    return
                self._stop.wait(timeout=2)

    @staticmethod
    def _lock_worker(lock):
        try:
            if os.name == "nt":
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except OSError:
            return False

    def _run_queue(self):
        while not self._stop.is_set():
            claimed = self._claim_local()
            if not claimed:
                self._wake.wait(timeout=2)
                self._wake.clear()
                continue
            try:
                self._run_blender(claimed)
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                with self._connect(write=True) as db:
                    job = self._get(db, claimed["id"])
                    if job["status"] == "working":
                        message = str(error) if isinstance(error, ValueError) else "Blender could not finish this draft. See the run log in the jobs folder."
                        self._state(db, job, "failed", message)

    def _run_blender(self, claimed):
        if not self.blender:
            raise ValueError("Blender is unavailable. Install it or create a manual job.")
        run = self.root / claimed["id"] / "run"
        run.mkdir(parents=True, exist_ok=False)
        script = run / "whitebox.py"
        script.write_text(WHITEBOX_SCRIPT, encoding="utf-8")
        env = {key: value for key, value in os.environ.items()
               if key in {"PATH", "SYSTEMROOT", "WINDIR", "LANG", "LC_ALL"}}
        env.update({"HOME": str(run), "USERPROFILE": str(run), "BLENDER_USER_CONFIG": str(run),
                    "BLENDER_USER_SCRIPTS": str(run), "BLENDER_USER_DATAFILES": str(run),
                    "TMPDIR": str(run), "TEMP": str(run), "TMP": str(run)})
        for variant in range(claimed["maxVariants"]):
            with self._connect() as db:
                if self._get(db, claimed["id"])["status"] != "working" or self._stop.is_set():
                    break
            folder = run / f"variant-{variant + 1}"
            folder.mkdir()
            spec = {**claimed["settings"]}
            if variant:
                spec["width"] = round(spec["width"] + (1.2 if spec["width"] <= 6.8 else -1.2), 2)
            spec["overlay"] = ["A", "B"][variant]
            (folder / "settings.json").write_text(json.dumps(spec), encoding="utf-8")
            cmd = [self.blender, "--background", "--factory-startup", "--disable-autoexec", "--threads", "2",
                   "--python-exit-code", "1", "--python", str(script)]
            with (folder / "blender.log").open("wb") as log:
                subprocess.run(cmd, cwd=folder, env=env, stdout=log, stderr=subprocess.STDOUT,
                               check=True, timeout=180)
            label = f"Whitebox {spec['overlay']} - {spec['width']:g} m"
            blend = self.workspace.upload(label + ".blend", (folder / "whitebox.blend").read_bytes())
            previews = [
                self.workspace.upload(label + f" - {angle}.png", (folder / f"{angle}.png").read_bytes())
                for angle in ("overview", "profile")
            ]
            with self._connect(write=True) as db:
                job = self._get(db, claimed["id"])
                result = {**blend, "kind": "Blender whitebox", "preview": previews[0]["url"],
                          "previews": previews, "created": _stamp(), "earlier": job["status"] == "cancelled"}
                self._record(db, job, result)


WHITEBOX_SCRIPT = r"""
import json
from pathlib import Path

import bpy
from mathutils import Vector

spec = json.loads(Path("settings.json").read_text())
width, length = spec["width"], spec["length"]
half = length / 2
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"
scene.render.engine = "CYCLES"
scene.cycles.samples = 20
scene.cycles.device = "CPU"
scene.cycles.use_denoising = False
scene.render.resolution_x = 900
scene.render.resolution_y = 500
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[0].default_value = (.31, .39, .40, 1)
scene.world.node_tree.nodes["Background"].inputs[1].default_value = .55
scene.view_settings.view_transform = "AgX"

def material(name, color):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    return mat

stone = material("Blockout / chalk", (.68, .75, .74))
edges = material("Blockout / landings", (.42, .48, .47))
void = material("Blockout / depth plane", (.21, .29, .30))
grid = material("Blockout / grid", (.30, .40, .40))
human = material("Scale / 1.8 metre", (.95, .53, .16))

def block(name, location, dimensions, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    item = bpy.context.object
    item.name = name
    item.dimensions = dimensions
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    item.data.materials.append(mat)
    return item

walk = block("Walkable crossing", (0, 0, -.26), (length, width, .52), stone)
block("Entry landing", (-half - 2.5, 0, -2.35), (5, 9.2, 4.7), edges)
block("Exit landing", (half + 2.5, 0, -2.35), (5, 9.2, 4.7), edges)
block("Depth plane", (0, 0, -4.8), (length + 45, 50, .09), void)
for axis in range(-10, 11):
    block("Grid / cross", (axis * 2, 0, -4.749), (.022, 38, .006), grid)
    block("Grid / length", (0, axis * 2, -4.747), (length + 38, .022, .006), grid)
for offset in (-.26, .08, .39):
    x = length * offset
    opening = min(width, 2.8)
    for side in (-1, 1):
        block("Portal post", (x, side * (opening / 2 + .14), 1.37), (.38, .28, 2.74), stone)
    block("Portal lintel", (x, 0, 2.86), (.38, opening + .56, .26), stone)
block("Scale figure / body", (-half - 1.9, -.33, .71), (.32, .43, 1.42), human)
block("Scale figure / head", (-half - 1.9, -.33, 1.61), (.29, .29, .38), human)
proxy = walk.copy()
proxy.data = walk.data.copy()
proxy.name = "UCX_Crossing"
proxy.display_type = "WIRE"
proxy.hide_render = True
proxy.hide_viewport = True
scene.collection.objects.link(proxy)
scene["crossing_length_m"] = length
scene["crossing_width_m"] = width
scene["route_start_m"] = [-half - 2.5, 0, 0]
scene["route_end_m"] = [half + 2.5, 0, 0]

def aim(item, point):
    item.rotation_euler = (Vector(point) - item.location).to_track_quat("-Z", "Y").to_euler()

def camera(name, position, target, scale):
    bpy.ops.object.camera_add(location=position)
    item = bpy.context.object
    item.name = name
    item.data.type = "ORTHO"
    item.data.ortho_scale = scale
    aim(item, target)
    return item

overview = camera("Overview", (-.53 * length, -.95 * length - 10, .61 * length + 8),
                  (0, 0, -1.0), length + 11)
profile = camera("Profile", (-.13 * length, -length - 12, 4.2), (0, 0, -.4), length + 12)
bpy.ops.object.light_add(type="SUN", location=(3, -5, 8))
light = bpy.context.object
light.name = "Whitebox lighting"
light.data.energy = 2.0
light.data.angle = .16
aim(light, (0, 0, 0))
bpy.ops.object.select_all(action="DESELECT")
walk.select_set(True)
bpy.context.view_layer.objects.active = walk
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.region_3d.view_perspective = "CAMERA"
            area.spaces.active.shading.color_type = "MATERIAL"
scene.camera = overview
bpy.ops.wm.save_as_mainfile(filepath=str(Path("whitebox.blend").resolve()))
for filename, view in (("overview", overview), ("profile", profile)):
    scene.camera = view
    scene.render.filepath = str(Path(filename + ".png").resolve())
    bpy.ops.render.render(write_still=True)
"""
