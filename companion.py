"""Ephemeral browser presentations and durable, explicitly acknowledged review messages."""
import json
from pathlib import Path
import secrets
import threading
import time
from urllib.parse import urlencode

import draft_review
from gate_control import shared_boards


def _resolve(board, body):
    frame = board["frames"].get(body["stage"], {})
    card = next((c for c in frame.get("cards", []) if c.get("id") == body["card"] and c.get("kind") != "note"), None)
    if not card:
        raise ValueError("This card is unavailable.")
    revisions = {r["id"]: r for r in card["revisions"]}
    current = revisions.get(body.get("revision", card["revisionId"]))
    if not current:
        raise ValueError("Save the revision in Hoard before sharing it.")
    # Edits such as a new spatial pin can create a child of the generated revision.
    origin = current
    seen = set()
    while origin and not origin.get("jobId") and origin["id"] not in seen:
        seen.add(origin["id"])
        origin = revisions.get(origin.get("parent"))
    return current, origin and origin.get("jobId")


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
    operations = {"show_in_hoard", "check_feedback", "acknowledge_feedback", "publish_preview"}

    def __init__(self, connections):
        self.connections = connections
        self.jobs = connections.jobs
        self.lock = threading.RLock()
        self.seq = time.time_ns() // 1000000
        self.target = self.progress = self.media = self.owner = None
        self.presentations = {}
        with self.jobs._connect(write=True) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS companion_feedback (
                id TEXT PRIMARY KEY, client TEXT, pairing TEXT, worker TEXT,
                board TEXT, job TEXT, payload TEXT, received INTEGER DEFAULT 0)""")

    def _boards(self):
        return {b["id"]: b for b in shared_boards(self.jobs.workspace.load("boards"))}

    def _publish(self, owner, *, target=None, progress=None, media=None):
        with self.lock:
            self.seq += 1
            self.owner, self.target, self.progress, self.media = owner, target, progress, media
            if target:
                self.presentations[self.seq] = (target, owner)
                if len(self.presentations) > 128:
                    self.presentations.pop(next(iter(self.presentations)))
            return self.seq

    def _working(self, owner, job_id):
        client, pairing, worker = owner
        with self.jobs._connect() as db:
            job = self.jobs._get(db, job_id)
        if (job["status"] != "working" or job.get("_worker") != worker
                or not self.jobs._permitted(job, client, pairing, {"worker": worker})
                or job["board"] not in self._boards()):
            raise ValueError("Claim an active job on a shared board first.")
        return job

    def state(self, after):
        with self.lock:
            if self.owner:
                client, pairing, _ = self.owner
                try:
                    if self.connections.route(client, False) != pairing:
                        raise ValueError("Pairing changed.")
                    if self.progress:
                        self._working(self.owner, self.progress["job"])
                    elif self.target["board"] not in self._boards():
                        raise ValueError("Board unshared.")
                except ValueError:
                    self._publish(None)
            if self.seq == after:
                return {"seq": self.seq}
            return {"seq": self.seq, "target": self.target, "preview": self.progress}

    def preview(self, path):
        with self.lock:
            self.state(0)
            if not self.media or self.progress["url"] != path:
                raise ValueError("Preview expired.")
            return self.media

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
            return {"seq": self._publish(owner, progress=progress, media=media)}
        boards = self._boards()
        if op == "show_in_hoard":
            if body["board"] not in boards:
                raise ValueError("Choose a shared board.")
            revision, _ = _resolve(boards[body["board"]], body)
            target = dict(board=body["board"], stage=body["stage"], card=body["card"], revision=revision["id"])
            seq = self._publish(owner, target=target)
            query = urlencode(dict(tab="board", companion=1, seq=seq, **target))
            return {"url": self.connections.endpoint + "/?" + query, "seq": seq, **target}
        return self._inbox(owner, boards, body)

    def _inbox(self, owner, boards, body):
        """Feedback goes to its author. Once that chat falls silent, one that has shown the card can take it."""
        client, pairing, worker = owner
        with self.lock:
            shown = [target for target, presenter in self.presentations.values() if presenter == owner]

        def available(author, message):
            return message["board"] in boards and (author == worker or not self.connections.recent((client, author)) and any(
                all(target[k] == message[k] for k in ("board", "stage", "card")) for target in shown))

        ack = body["op"] == "acknowledge_feedback"
        with self.jobs._connect(write=ack) as db:
            query = "SELECT id,worker,payload FROM companion_feedback WHERE client=? AND pairing=?"
            if ack:
                row = db.execute(query + " AND id=?", (client, pairing, body["feedback_id"])).fetchone()
                if not row or not available(row[1], json.loads(row[2])):
                    raise ValueError("Feedback unavailable.")
                db.execute("UPDATE companion_feedback SET received=1 WHERE id=?", (row[0],))
                return {"received": True}
            rows = db.execute(query + " AND received=0 AND (? IS NULL OR job=?) ORDER BY rowid",
                              (client, pairing, body.get("job_id"), body.get("job_id")))
            messages = []
            for key, author, payload in rows:
                message = json.loads(payload)
                if available(author, message):
                    messages.append(dict(feedback_id=key, **message))
                    if len(messages) == 10:
                        break
            return {"feedback": messages}

    def _recipient(self, target, job_id, seq):
        # A board can be open to multiple clients. Its preferred executor does
        # not tell us who submitted a particular draft or presented a manual card.
        if job_id:
            with self.jobs._connect() as db:
                job = self.jobs._get(db, job_id)
            if (job["board"] == target["board"] and job["stage"] == target["stage"]
                    and job.get("_worker") and job.get("_pair") and not job.get("launch")):
                client = job["agent"]
                if self.connections.route(client, False) == job["_pair"]:
                    return (client, job["_pair"], job["_worker"]), job_id
        with self.lock:
            shown, owner = self.presentations.get(seq, ({}, None))
        if (owner and all(shown[k] == target[k] for k in ("board","stage","card"))
                and self.connections.route(owner[0], False) == owner[1]):
            return owner, None
        raise ValueError("Ask your paired chat to show this card in Hoard, then open Feedback again.")

    def editor(self, action, body):
        board = self._boards().get(body["board"])
        if not board:
            raise ValueError("This board is private or unavailable.")
        revision, source = _resolve(board, body)
        target = {k: body[k] for k in ("board", "stage", "card", "revision")}
        owner, job_id = self._recipient(target, source, body.get("seq"))
        client = owner[0]
        if action == "result":
            if not job_id or job_id != body.get("job") or revision.get("earlier"):
                raise ValueError("Save the completed draft first.")
            return {"seq": self._publish(owner, target=dict(target, job=job_id))}
        annotations = {k: revision[k] for k in ("spatial3d","markup","time","cues","notes") if k in revision}
        message = dict(board=board["id"], stage=body["stage"], card=body["card"], revision_id=revision["id"],
                       job_id=job_id, annotations=annotations)
        with self.jobs._connect(write=action == "feedback") as db:
            if action == "feedback":
                key, text = body["id"], body["text"].strip()
                if not text or len(text) > 2000 or not isinstance(key, str) or not 1 <= len(key) <= 64:
                    raise ValueError("Write a message up to 2000 characters.")
                payload = json.dumps(dict(message, text=text), sort_keys=True)
                if len(payload) > 128 * 1024:
                    raise ValueError("The saved annotations are too large to share. Simplify the markup first.")
                db.execute("""INSERT OR IGNORE INTO companion_feedback
                              (id,client,pairing,worker,board,job,payload) VALUES(?,?,?,?,?,?,?)""",
                           (key, *owner, board["id"], job_id, payload))
                existing = db.execute("SELECT client,pairing,worker,payload FROM companion_feedback WHERE id=?", (key,)).fetchone()
                if existing != (*owner, payload):
                    raise ValueError("This message ID was already used.")
            history = []
            rows = db.execute("""SELECT payload,received FROM companion_feedback
                                 WHERE client=? AND pairing=? AND worker=? AND board=? ORDER BY rowid DESC""",
                              (*owner, board["id"]))
            for payload, received in rows:
                entry = json.loads(payload)
                if all(entry[k] == message[k] for k in ("stage","card","revision_id")):
                    history.append(dict(text=entry["text"], received=bool(received)))
                    if len(history) == 5:
                        break
            return dict(client=client, annotations=list(annotations), history=history)
