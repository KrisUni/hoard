"""Bounded snapshots of agent artifacts. Only registered blobs survive the temporary execution folder."""
import hashlib
import json
from pathlib import Path
import time

import draft_review

INTERVAL = 5
MAX_BYTES = 192 * 1024**2
MEDIA = {".png", ".jpg", ".jpeg", ".webp", ".blend", ".glb", ".obj", ".fbx", ".mp4", ".webm", ".exr"}


def save(workspace, files, scripts=()):
    kept = []
    total = 0
    if scripts:
        raw = json.dumps({"scripts": {name: data.decode("utf-8", "replace") for name, data in scripts}}).encode()
        if len(raw) <= 32 * 1024**2:
            kept.append(dict(workspace.upload("scripts.json", raw), bytes=len(raw)))
            total += len(raw)
    for name, data in files:
        if total + len(data) > MAX_BYTES or Path(name).suffix.lower() not in MEDIA:
            continue
        if name.lower().endswith(".glb"):
            try:
                draft_review.document(data)
            except (ValueError, RecursionError, TypeError):
                continue
        item = workspace.upload(name, data)
        if item.get("modelStats", {}).get("error"):
            continue
        kept.append(dict(item, bytes=len(data)))
        total += len(data)
    return kept


def record(job, files, stamp):
    if not files:
        return False
    # A half-written export must not displace a valid earlier model.
    present = {f["name"] for f in files}
    previous = job.get("_savedFiles", [])
    files = files + [f for f in previous if f["name"] not in present]
    bounded = []
    remaining = MAX_BYTES
    for item in files:
        if len(bounded) < 40 and item.get("bytes",0) <= remaining:
            bounded.append(item)
            remaining -= item.get("bytes",0)
    files = bounded
    if files == previous:
        return False
    draft = next((f for f in files if f["name"].lower().endswith(".glb")), None)
    if not draft:
        draft = next((f for f in files if f["name"] != "scripts.json"), None)
    job["_savedFiles"] = files
    job["checkpoint"] = dict(at=stamp, files=len(files), draft=draft)
    return True


class Collector:
    """Throttle reads during execution. After stopping, collect once more before teardown."""
    def __init__(self, callback):
        self.callback = callback
        self.last = None
        self.next = 0

    def capture(self, directory, output, fd, model, scripts, force=False):
        if not self.callback or (not force and time.monotonic() < self.next):
            return
        from cli_runner import _collect
        self.next = time.monotonic() + INTERVAL
        files = [("unfinished.glb", model)] if model else []
        total = len(model or b"")
        for folder, handle in ((output, fd), (directory / "work", None), (directory, None)):
            def wanted(name):
                return Path(name).suffix.lower() in MEDIA and not (model and name.lower().endswith(".glb"))
            for name, data in _collect(folder, handle, 24, draft_review.LIMIT, wanted, budget=MAX_BYTES-total):
                total += len(data)
                files.append((name, data))
        sources = scripts()
        key = [(name, hashlib.sha256(data).digest()) for name, data in files + sources]
        if key and key != self.last:
            self.callback(files, sources)
            self.last = key
