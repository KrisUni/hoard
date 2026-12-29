"""Unreal (Canvas 1.24 read-only; captures since 1.25; staged plans since 1.26, see apply_link.py).

Reading, in two ways (the only writes are the capture actors and cameras of 1.25 and the plans of 1.26, all on a menu press):

* Without the editor: the name tables of the project's levels (.umap) and World Partition actor packages
  (Content/__ExternalActors__) list the /Game packages referenced by each level (uasset.read_references).
* With the editor: the Hoard editor script (extension/unreal) sends the open level on a menu press: the actors that
  use /Game assets with their transforms, and the level's cameras. Hoard keeps the latest send per level in the
  workspace document "unreal". Cameras reach a board only when a person adds them in 3D Focus.

The script authenticates with the token from Connections, Unreal, Pair (X-Hoard-Token), like the Blender extension.
Nothing here edits a board, approves anything or writes under a project folder.
"""

import base64
import binascii
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import struct
import threading
import time
import zipfile

import uasset
from registry import STAGES
from workspace import Conflict

EXTENSION = Path(__file__).resolve().with_name("extension") / "unreal"
EXTENSION_FILES = ("convert.py", "client.py", "editor.py", "__init__.py")
MAX_LEVELS = 20
SCAN_SECONDS = 30
SKIP = {"Developers", "Collections", "__ExternalObjects__"}


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


convert = _load("hoard_unreal_convert", EXTENSION / "convert.py")


def _text(value, label, maximum, optional=False):
    if value is None and optional:
        return ""
    if not isinstance(value, str) or len(value) > maximum or (not optional and not value.strip()) or "\x00" in value:
        raise ValueError(f"{label} must contain {'at most' if optional else '1 to'} {maximum} characters.")
    return "".join(ch for ch in value if ord(ch) >= 32).strip()


def extension_zip(code=None):
    """The editor script as a folder to put on Unreal's Python path: Hoard/init_unreal.py adds the Hoard menu at
    editor start, Hoard/hoard_unreal/ holds the code. With a pairing code, Hoard/pairing.txt carries it."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(EXTENSION / "init_unreal.py", "Hoard/init_unreal.py")
        for name in EXTENSION_FILES:
            archive.write(EXTENSION / name, f"Hoard/hoard_unreal/{name}")
        if code:
            archive.writestr("Hoard/pairing.txt", code + "\n")
    return buffer.getvalue()


class UnrealLink:
    def __init__(self, state):
        self.state = state
        self.lock = threading.Lock()
        self.cache = {}            # file -> (size, mtime_ns, references or None)
        self.usage = {}            # /Game package -> {level: packages naming it}
        self.scanned = 0.0
        self.scanned_at = ""

    # Linked Hoard assets ---------------------------------------------------------------------

    def _project_sources(self):
        lib = self.state.lib
        return [(root, opts.get("mount", "/Game")) for kind, root, opts in getattr(lib, "opts", {}).values()
                if kind == "ue" and opts.get("project")]

    def linked_paths(self):
        """{/Game package: {asset id}}: an `unreal` link (Add link) or a card made from the project's Unreal library."""
        with self.state.lock:
            items = {a["uid"]: a.get("ue") for a in self.state.items if a.get("ue")}
        found = {}
        with self.state.workspace._connect() as db:
            rows = db.execute("SELECT asset_id, role, ref FROM hoard_representations").fetchall()
        for row in rows:
            ref = json.loads(row["ref"])
            paths = []
            if row["role"] == "unreal":
                paths += [ref.get(key) for key in ("path", "object", "file")]
            if isinstance(ref.get("catalogue"), str):
                paths.append(items.get(ref["catalogue"]))
            for path in filter(None, map(convert.package_path, paths)):
                found.setdefault(path, set()).add(row["asset_id"])
        return found

    # Reading the project without the editor ------------------------------------------------------

    def scan(self, force=False):
        """Which levels name which /Game packages, from the project's level and external actor packages."""
        with self.lock:
            if not force and time.monotonic() - self.scanned < SCAN_SECONDS:
                return self.usage
            usage, seen = {}, set()
            for root, mount in self._project_sources():
                root = Path(root)
                for dirpath, dirs, files in os.walk(root, followlinks=False):
                    dirs[:] = [d for d in dirs if d not in SKIP and not d.startswith(".")]
                    rel_dir = Path(dirpath).relative_to(root)
                    external = rel_dir.parts[:1] == ("__ExternalActors__",)
                    for name in files:
                        if not (name.endswith(".umap") or (external and name.endswith(".uasset"))):
                            continue
                        path = os.path.join(dirpath, name)
                        level = self._level_of(root, mount, rel_dir, name, external)
                        if not level:
                            continue
                        seen.add(path)
                        refs = self._references(path)
                        for ref in (refs or {}).get("refs", ()):
                            if ref != level:
                                usage.setdefault(ref, {}).setdefault(level, 0)
                                usage[ref][level] += 1
            for path in [p for p in self.cache if p not in seen]:
                del self.cache[path]
            self.usage, self.scanned = usage, time.monotonic()
            self.scanned_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            return usage

    @staticmethod
    def _level_of(root, mount, rel_dir, name, external):
        if not external:
            return f"{mount}/{(rel_dir / name[:-5]).as_posix()}".replace("/./", "/").rstrip("/")
        # Content/__ExternalActors__/Maps/Harbor/<hash folders>/<actor>.uasset belongs to Content/Maps/Harbor.umap.
        parts = rel_dir.parts[1:]
        for end in range(len(parts), 0, -1):
            if (root / Path(*parts[:end])).with_suffix(".umap").is_file():
                return f"{mount}/{'/'.join(parts[:end])}"
        return None

    def _references(self, path):
        try:
            st = os.stat(path)
        except OSError:
            return None
        hit = self.cache.get(path)
        if hit and hit[0] == st.st_size and hit[1] == st.st_mtime_ns:
            return hit[2]
        try:
            refs = uasset.read_references(path)
        except OSError:
            refs = None
        self.cache[path] = (st.st_size, st.st_mtime_ns, refs)
        return refs

    # The latest level sends ---------------------------------------------------------------------

    def snapshot(self):
        return self.state.workspace.load("unreal")

    def _store(self, level, entry):
        for _ in range(5):
            current = self.snapshot()
            levels = dict(current["data"].get("levels") or {})
            levels[level] = entry
            if len(levels) > MAX_LEVELS:
                for old in sorted(levels, key=lambda key: levels[key].get("at") or "")[:len(levels) - MAX_LEVELS]:
                    levels.pop(old)
            try:
                return self.state.workspace.save("unreal", current["revision"], {"levels": levels})
            except Conflict:
                continue
        raise ValueError("Hoard was busy saving another send. Send the level again.")

    def level(self, body):
        """What the editor script read from the open level: actors with /Game assets, and cameras."""
        level = convert.package_path(_text(body.get("level"), "Level", 400))
        if not level:
            raise ValueError("Save the level under /Game first, then send it.")
        actors_in, cameras_in = body.get("actors") or [], body.get("cameras") or []
        if not isinstance(actors_in, list) or len(actors_in) > convert.MAX_ACTORS:
            raise ValueError(f"Send up to {convert.MAX_ACTORS} actors at once.")
        if not isinstance(cameras_in, list) or len(cameras_in) > convert.MAX_CAMERAS:
            raise ValueError(f"Send up to {convert.MAX_CAMERAS} cameras at once.")
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        actors = []
        for actor in actors_in:
            if not isinstance(actor, dict):
                raise ValueError("Each actor must be an object.")
            paths = sorted({p for p in map(convert.package_path, actor.get("assets") or []) if p})[:16]
            if not paths:
                continue
            entry = {"name": _text(actor.get("name"), "Actor name", 200), "label": _text(actor.get("label"), "Actor label", 200, optional=True),
                     "class": _text(actor.get("class"), "Actor class", 200, optional=True), "assets": paths}
            location, rotation, scale = actor.get("location"), actor.get("rotation"), actor.get("scale")
            if convert._finite(location, 3) and convert._finite(rotation, 3):
                entry["unreal"] = {"location": [convert._round(v, 3) for v in location],
                                   "rotation": [convert._round(v, 4) for v in rotation],
                                   "scale": [convert._round(v, 5) for v in scale] if convert._finite(scale, 3) else [1.0, 1.0, 1.0]}
                entry["location"] = convert.location_from_unreal(location)
                entry["rotation"] = [convert._round(v, 6) for v in convert.object_rotation(rotation)]
            actors.append(entry)
        cameras = []
        for value in cameras_in:
            if not isinstance(value, dict):
                raise ValueError("Each camera must be an object.")
            name = _text(value.get("name"), "Camera name", 200)
            label = _text(value.get("label"), "Camera label", 80, optional=True) or name
            hoard = convert.camera_values(value)
            record = blender_convert().camera_record(
                name=label, location=hoard["position"], rotation=hoard["rotation"], lens=hoard["lens"],
                aspect=hoard["aspect"], projection=hoard["projection"], ortho=hoard["orthoScale"],
                camera_id="ue-" + hashlib.sha256(f"{level}\n{name}".encode()).hexdigest()[:16], created=now)
            record["fromUnreal"] = {"level": level, "actor": name}
            cameras.append(record)
        linked = self.linked_paths()
        entry = {"level": level, "at": now, "actors": actors, "cameras": cameras,
                 "project": _text(body.get("project"), "Project", 200, optional=True),
                 "engine": _text(body.get("engine"), "Engine version", 80, optional=True),
                 "by": _text(body.get("by"), "Name", 80, optional=True)}
        self._store(level, entry)
        used = {p for a in actors for p in a["assets"]}
        return {"level": level, "actors": len(actors), "linkedActors": sum(1 for a in actors if set(a["assets"]) & set(linked)),
                "cameras": len(cameras), "unlinkedPaths": len(used - set(linked)),
                "message": f"Sent {level.rsplit('/', 1)[-1]}: {len(actors)} actors with project assets, "
                           f"{len(cameras)} camera{'s' if len(cameras) != 1 else ''}. Nothing changed in Unreal."}

    def status(self, body):
        """Board status of the assets behind the selected actors: [{path, actors, assets}]."""
        items = body.get("items")
        if not isinstance(items, list) or len(items) > 200:
            raise ValueError("Send up to 200 selected asset paths.")
        linked = self.linked_paths()
        boards = self.state.blender._boards()
        result = []
        for item in items:
            if not isinstance(item, dict):
                raise ValueError("Each item must be an object.")
            path = convert.package_path(item.get("path"))
            if not path:
                continue
            actors = [_text(a, "Actor", 200) for a in (item.get("actors") or [])[:20] if isinstance(a, str)]
            assets = [self.state.blender._asset(asset, boards) for asset in sorted(linked.get(path, ()))]
            result.append({"path": path, "actors": actors, "assets": assets})
        return {"workspace": self.state.cfg.name, "paths": result}

    # What the board and the asset browser show ------------------------------------------------------

    def cameras(self):
        levels = self.snapshot()["data"].get("levels") or {}
        return {"levels": [{k: entry.get(k) for k in ("level", "project", "at", "by", "engine", "cameras")}
                           for entry in sorted(levels.values(), key=lambda e: e.get("at") or "", reverse=True)]}

    def asset(self, asset_id):
        """Where an asset is used in Unreal: its linked /Game paths, the levels naming them (scan) and the actors in
        the latest level sends."""
        self.state.registry.get(asset_id)        # FileNotFoundError for an unknown asset
        paths = sorted(p for p, assets in self.linked_paths().items() if asset_id in assets)
        usage = self.scan()
        levels = sorted({(level, count) for p in paths for level, count in usage.get(p, {}).items()})
        sends = self.snapshot()["data"].get("levels") or {}
        actors = []
        for entry in sorted(sends.values(), key=lambda e: e.get("level") or ""):
            for actor in entry.get("actors") or []:
                if set(actor.get("assets") or ()) & set(paths):
                    actors.append({"level": entry["level"], "at": entry.get("at"), **actor})
        return {"asset": asset_id, "paths": paths, "projects": len(self._project_sources()),
                "levels": [{"level": level, "packages": count} for level, count in levels],
                "editorSends": {level: sends[level].get("at") for level, _ in levels if level in sends},
                "actors": actors[:500], "scanned": self.scanned_at}

    def suggestions(self):
        """/Game paths a person can link: used in a scanned level or in a sent level, not linked yet."""
        linked = set(self.linked_paths())
        seen = set(self.scan())
        for entry in (self.snapshot()["data"].get("levels") or {}).values():
            for actor in entry.get("actors") or []:
                seen.update(actor.get("assets") or ())
        return {"paths": sorted(seen - linked)[:convert.MAX_PATHS]}

    # Captures (Canvas 1.25) ------------------------------------------------------------------------

    def _boards(self):
        return self.state.blender._boards()

    def request_capture(self, body):
        """A person asks Unreal for a capture of board cameras for one card (or a new card in a phase)."""
        if not isinstance(body, dict):
            raise ValueError("Send a JSON object.")
        boards = self._boards()
        board_id, stage = _text(body.get("board"), "Board", 240), _text(body.get("stage"), "Phase", 80)
        board = boards.boards.get(board_id)
        if not board or not boards.frame(board_id, stage):
            raise ValueError("That phase is no longer on the board.")
        ids = body.get("cameras")
        if not isinstance(ids, list) or not 1 <= len(ids) <= 10:
            raise ValueError("Choose 1 to 10 board cameras.")
        cameras = {c.get("id"): c for c in board.get("cameras") or [] if isinstance(c, dict)}
        chosen = [cameras.get(i) for i in ids]
        if not all(chosen):
            raise ValueError("A chosen camera is no longer on this board.")
        resolution = body.get("resolution") or [1920, 1080]
        if tuple(resolution) not in convert.RESOLUTIONS:
            raise ValueError("Choose one of the offered capture sizes.")
        route, paths, asset = {"cardName": "", "revision": ""}, [], None
        if body.get("card"):
            card_id = _text(body["card"], "Card", 240)
            card = boards.card(board_id, stage, card_id)
            if not card or card.get("kind") == "note":
                raise ValueError("That card is no longer on this phase.")
            try:
                detail = self.state.registry.placement(board_id, stage, card_id)
            except FileNotFoundError:
                detail = None
            if detail:
                if detail.get("locked"):
                    from registry import AssetLocked
                    raise AssetLocked(f"{detail['name']} is locked in Hoard. Unlock it there before capturing a new draft.")
                asset = detail["id"]
                paths = sorted(p for p, assets in self.linked_paths().items() if asset in assets)
            from registry import _current_revision
            route = {"card": card_id, "cardName": (card.get("caption") or "Card")[:240], "revision": _current_revision(card) or "",
                     "lane": card.get("branch") or "", "laneName": boards.lane_name(board_id, stage, card_id) or ""}
            if boards.lane(board_id, stage, card_id) is None:
                route.pop("lane")
        # The capture can be for another card's asset: 3D Focus on a Build card files it under In game but checks the
        # Build card's asset in the level.
        source = body.get("source")
        if isinstance(source, dict) and source.get("card"):
            source_stage, source_card = _text(source.get("stage"), "Phase", 80), _text(source.get("card"), "Card", 240)
            if not boards.card(board_id, source_stage, source_card):
                raise ValueError("The card this capture is for is no longer on the board.")
            try:
                detail = self.state.registry.placement(board_id, source_stage, source_card)
            except FileNotFoundError:
                detail = None
            if detail:
                asset = detail["id"]
                paths = sorted(p for p, assets in self.linked_paths().items() if asset in assets)
            route["for"] = {"stage": source_stage, "card": source_card}
        jobs = [self.state.jobs.create_capture(board=board_id, stage=stage, route=route, camera=camera,
                                               resolution=resolution, paths=paths, asset=asset) for camera in chosen]
        return {"jobs": jobs, "paired": bool(self.state.connections.extension("unreal")),
                "message": f"{len(jobs)} capture{'s' if len(jobs) != 1 else ''} waiting for Unreal. In the editor, choose Hoard, Run captures."}

    def pending_captures(self):
        boards = self._boards()
        result = []
        for job in self.state.jobs.captures():
            capture = job.get("capture") or {}
            camera = capture.get("camera") or {}
            board = boards.boards.get(job["board"]) or {}
            values = convert.unreal_camera(camera)
            result.append({"id": job["id"], "status": job["status"], "board": job["board"], "boardTitle": board.get("title") or "",
                           "stage": job["stage"], "stageLabel": STAGES.get(job["stage"], job["stage"]),
                           "cardName": (job.get("route") or {}).get("cardName") or "", "camera": camera.get("name") or "Camera",
                           "unreal": values, "size": convert.capture_size(camera.get("aspect"), capture.get("resolution") or [1920, 1080]),
                           "paths": capture.get("paths") or []})
        return {"captures": result}

    def capture_step(self, job_id, op, body):
        if op in ("claim", "fail"):
            return self.state.jobs.capture_step(job_id, op, message=_text(body.get("message"), "Message", 400, optional=True))
        if op != "result":
            raise FileNotFoundError(op)
        encoded = body.get("data")
        if not isinstance(encoded, str) or len(encoded) > (convert.MAX_CAPTURE + 2) // 3 * 4:
            raise ValueError("A capture must be a PNG of at most 16 MiB.")
        try:
            image = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error):
            raise ValueError("The capture must be base64.") from None
        with self.state.jobs._connect() as db:
            try:
                job = self.state.jobs._get(db, job_id)
            except ValueError:
                raise FileNotFoundError(job_id) from None
        if job.get("kind") != "capture":
            raise FileNotFoundError(job_id)
        capture = job.get("capture") or {}
        requested = capture.get("camera") or {}
        raw = body.get("report") if isinstance(body.get("report"), dict) else {}
        level = convert.package_path(raw.get("level")) or ""
        pose = raw.get("pose") if isinstance(raw.get("pose"), dict) else {}
        used = {k: [convert._round(v, 4) for v in pose[k]] for k in ("location", "rotation") if convert._finite(pose.get(k), 3)}
        paths = capture.get("paths") or []
        actors = []
        for actor in (raw.get("actors") or [])[:200] if isinstance(raw.get("actors"), list) else []:
            if isinstance(actor, dict):
                actors.append({"name": _text(actor.get("name"), "Actor", 200, optional=True),
                               "label": _text(actor.get("label"), "Actor", 200, optional=True),
                               "assets": sorted({p for p in map(convert.package_path, actor.get("assets") or []) if p})[:16]})
        dependencies = {}
        raw_deps = raw.get("dependencies") if isinstance(raw.get("dependencies"), dict) else {}
        for path in paths:
            if path in raw_deps:
                refs = raw_deps[path]
                dependencies[path] = None if refs is None else sorted({r for r in refs if isinstance(r, str)})[:500]
        board = self._boards().boards.get(job["board"]) or {}
        board_now = next((c for c in board.get("cameras") or [] if isinstance(c, dict) and c.get("id") == requested.get("id")), None)
        findings = convert.capture_findings(level=level, requested=requested, used=used, board_now=board_now,
                                            paths=paths, actors=actors, dependencies=dependencies)
        if len(image) < 33 or image[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR":
            raise ValueError("Send a PNG with a complete image header.")
        width, height = struct.unpack_from(">II", image, 16)
        if not width or not height:
            raise ValueError("Invalid PNG dimensions.")
        expected = convert.capture_size(requested.get("aspect"), capture.get("resolution") or [1920, 1080])
        if [width, height] != expected:
            findings.append({"status": "check", "text": f"Received {width}×{height} px. Requested {expected[0]}×{expected[1]} px."})
        report = {"level": level, "project": _text(raw.get("project"), "Project", 200, optional=True),
                  "engine": _text(raw.get("engine"), "Engine version", 80, optional=True),
                  "by": _text(raw.get("by"), "Name", 80, optional=True), "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                  "camera": {"id": requested.get("id"), "name": requested.get("name")}, "pose": used,
                  "size": [width, height], "requestedSize": expected,
                  "actors": actors[:50], "dependencies": dependencies, "findings": findings}
        name = f"{(requested.get('name') or 'capture')[:60]} - {level.rsplit('/', 1)[-1] or 'Unreal'}.png"
        name = "".join(ch if ch.isalnum() or ch in " ._()-" else "_" for ch in name)
        return self.state.jobs.capture_step(job_id, "result", image=image, name=name, source={"report": report})

    def board_cameras(self):
        """Every board's cameras with their Unreal values, for Hoard, Get board cameras in the editor."""
        boards = self._boards()
        result = []
        for board_id, board in boards.boards.items():
            cameras = [c for c in board.get("cameras") or [] if isinstance(c, dict) and c.get("id")]
            if cameras:
                result.append({"id": board_id, "title": board.get("title") or "Board",
                               "cameras": [{"id": c["id"], "name": c.get("name") or "Camera", "unreal": convert.unreal_camera(c)}
                                           for c in cameras[:convert.MAX_CAMERAS]]})
        return {"boards": result[:20]}

    # Routing ------------------------------------------------------------------------------------

    def handle(self, method, path, query, body, token):
        if not self.state.connections.check_extension(token, "unreal"):
            raise PermissionError("Pair the editor script again: Hoard, Connections, Unreal.")
        name = path.removeprefix("/api/unreal/")
        if method == "GET" and name == "hello":
            return {"connected": True, "workspace": self.state.cfg.name}
        if method == "GET" and name == "captures":
            return self.pending_captures()
        if method == "GET" and name == "cameras":
            return self.board_cameras()
        if name == "proposal-tests":
            import proposal_canvas
            if method == "GET":
                return {"tests": proposal_canvas.trials(self.state.workspace)}
            return proposal_canvas.change(self.state.workspace, body, "unreal")
        if method == "GET" and name == "plans":
            return self.state.apply.pending("unreal")
        if method == "GET" and name == "applied":
            return self.state.apply.applied("unreal")
        parts = name.split("/")
        if method == "POST" and len(parts) == 3 and parts[0] == "plans":
            if not isinstance(body, dict):
                raise ValueError("Send a JSON object.")
            return self.state.apply.unreal_step(parts[1], parts[2], body)
        if method == "POST" and len(parts) == 3 and parts[0] == "captures":
            if not isinstance(body, dict):
                raise ValueError("Send a JSON object.")
            return self.capture_step(parts[1], parts[2], body)
        if method == "POST":
            if not isinstance(body, dict):
                raise ValueError("Send a JSON object.")
            if name == "status":
                return self.status(body)
            if name == "level":
                return self.level(body)
        raise FileNotFoundError(path)

    def view(self, path, query, body=None):
        """The board's and asset browser's read-only routes (/api/unreal-data/...)."""
        name = path.removeprefix("/api/unreal-data/")
        if body is not None:
            if name == "capture":
                return self.request_capture(body)
            raise FileNotFoundError(path)
        if name == "cameras":
            return self.cameras()
        if name == "paths":
            return self.suggestions()
        if name.startswith("asset/") and name.count("/") == 1:
            if query.get("rescan", [""])[0] == "1":
                self.scan(force=True)
            return self.asset(name.split("/", 1)[1])
        raise FileNotFoundError(path)


def blender_convert():
    from blender_link import convert as module
    return module
