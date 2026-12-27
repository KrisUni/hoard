"""What paired agents show in the open board, and what is open there. Nothing here is saved."""
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
import secrets
import threading
import time
from urllib.parse import urlencode

import draft_review
from gate_control import shared_boards

MAX_MEDIA = 256 * 1024**2  # all previews together, since they stay in memory


def _resolve(board, body):
    frame = board["frames"].get(body["stage"], {})
    card = next((c for c in frame.get("cards", []) if c.get("id") == body["card"] and c.get("kind") != "note"), None)
    if not card:
        raise ValueError("This card is unavailable.")
    revisions = {r["id"]: r for r in card["revisions"]}
    revision = body.get("revision", card["revisionId"])
    if revision not in revisions:
        raise ValueError("Save the revision in Hoard before sharing it.")
    return revision


def _media(jobs, job_id, path):
    root = jobs.root.parent
    name, data = draft_review.candidate(path, getattr(jobs.connections.cfg, "base", root), root, job_id)
    ext = Path(name).suffix.lower()
    if ext == ".glb" and len(data) <= 24 * 1024**2:
        draft_review.document(data)
        return ext, data, "model/gltf-binary"
    if ext in (".png", ".jpg", ".jpeg"):
        mime = draft_review.picture(data)["mimeType"]
        if mime == ("image/png" if ext == ".png" else "image/jpeg"):
            return ext, data, mime
    raise ValueError("Preview a PNG or JPEG up to 12 MiB, or a self-contained GLB up to 24 MiB.")


class Companion:
    operations = {"show_in_hoard", "publish_preview"}

    def __init__(self, connections):
        self.connections = connections
        self.jobs = connections.jobs
        self.lock = threading.RLock()
        self.seq = time.time_ns() // 1000000
        self.target = self.progress = self.owner = self.open = None
        self.shown = self.used = 0
        self.drafts = deque(maxlen=50)
        self.previews = []  # every preview of the jobs that chats work on now, for Watch

    def _boards(self):
        return {b["id"]: b for b in shared_boards(self.jobs.workspace.load("boards"))}

    def _publish(self, owner, *, target=None, progress=None):
        with self.lock:
            self.seq += 1
            self.owner, self.target, self.progress = owner, target, progress
            self.shown = self.seq
            return self.seq

    def finished(self, draft):
        """Every finished draft is kept, since a hidden page asks for news only when the person returns."""
        with self.lock:
            self.seq += 1
            self.drafts.append((self.seq, draft))

    def _working(self, owner, job_id):
        client, pairing, worker = owner
        with self.jobs._connect() as db:
            job = self.jobs._get(db, job_id)
        if (self.connections.route(client, False) != pairing
                or job["status"] != "working" or job.get("_worker") != worker
                or not self.jobs._permitted(job, client, pairing, {"worker": worker})
                or job["board"] not in self._boards()):
            raise ValueError("Claim an active job on a shared board first.")
        return job

    def _expire(self):
        """Previews last as long as their job is worked on. The oldest go first when they take too much memory."""
        for job_id, owner in {p["job"]: p["owner"] for p in self.previews}.items():
            try:
                self._working(owner, job_id)
            except ValueError:
                self.previews = [p for p in self.previews if p["job"] != job_id]
        while sum(len(p["media"][0]) for p in self.previews if p["media"]) > MAX_MEDIA:
            self.previews.pop(0)

    def log(self, job_id):
        """What the chat has sent for its job, as lines for Watch."""
        with self.lock:
            self._expire()
            return [{"at": p["at"], "text": p["text"], "url": p["url"], "said": True}
                    for p in self.previews if p["job"] == job_id]

    def poll(self, body):
        """The open board reports what it shows and asks for news."""
        with self.lock:
            # With several pages open, the one the person used last says what is open.
            if body["used"] >= self.used:
                self.used, self.open = body["used"], body["viewing"]
        return self.state(body["after"])

    def viewing(self):
        """The gate and card last open in the browser. None on the map or for a private board."""
        shown = self.open
        return shown if shown and shown["board"] in self._boards() else None

    def state(self, after):
        with self.lock:
            self._expire()
            if self.owner:
                client, pairing, _ = self.owner
                try:
                    if self.progress:
                        self._working(self.owner, self.progress["job"])
                    elif self.connections.route(client, False) != pairing or self.target["board"] not in self._boards():
                        raise ValueError("Pairing changed or board unshared.")
                except ValueError:
                    self._publish(None)
            if self.seq == after:
                return {"seq": self.seq}
            return {"seq": self.seq, "target": self.target if self.shown > after else None, "preview": self.progress,
                    "drafts": [draft for seq, draft in self.drafts if seq > after]}

    def preview(self, path):
        with self.lock:
            self._expire()
            media = next((p["media"] for p in self.previews if p["url"] == path), None)
            if not media:
                raise ValueError("Preview expired.")
            return media

    def paired(self, client, pairing, body):
        worker = body.get("worker")
        if not isinstance(worker, str) or not 1 <= len(worker) <= 128:
            raise ValueError("A bridge session is required.")
        owner = (client, pairing, worker)
        op = body["op"]
        if op == "publish_preview":
            job = self._working(owner, body["job_id"])
            text = body.get("text", "")
            if not isinstance(text, str) or len(text) > 500 or not (text.strip() or body.get("path")):
                raise ValueError("Provide a preview file or up to 500 characters of progress.")
            url = media = None
            if body.get("path"):
                ext, data, mime = _media(self.jobs, job["id"], body["path"])
                url = "/api/companion/preview/" + secrets.token_hex(16) + ext
                media = (data, mime)
                self._working(owner, job["id"])
            progress = dict(job=job["id"], board=job["board"], stage=job["stage"], text=text, url=url)
            with self.lock:
                self.previews.append(dict(job=job["id"], owner=owner, text=text, url=url, media=media,
                                          at=datetime.now(timezone.utc).isoformat(timespec="seconds")))
                self._expire()
                return {"seq": self._publish(owner, progress=progress)}
        board = self._boards().get(body["board"])
        if not board:
            raise ValueError("Choose a shared board.")
        target = dict(board=body["board"], stage=body["stage"], card=body["card"], revision=_resolve(board, body))
        seq = self._publish(owner, target=target)
        query = urlencode(dict(tab="board", **target))
        return {"url": self.connections.endpoint + "/?" + query, "seq": seq, **target}
