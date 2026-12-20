"""Unreal, read-only (Canvas 1.24).

Two ways in, neither of which writes to an Unreal project:

* Without the editor: the name tables of the project's levels (.umap) and World Partition actor packages
  (Content/__ExternalActors__) list the /Game packages placed in each level (uasset.read_references).
* With the editor: the Hoard editor script (extension/unreal) sends the open level on a menu press: the actors that
  use /Game assets with their transforms, and the level's cameras. Hoard keeps the latest send per level in the
  workspace document "unreal". Cameras reach a board only when a person adds them in 3D Focus.

The script authenticates with the token from Connections, Unreal, Pair (X-Hoard-Token), like the Blender extension.
Nothing here edits a board, approves anything or writes under a project folder.
"""

import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import threading
import time
import zipfile

import uasset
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
                "actors": actors[:500], "scanned": self.scanned_at}

    def suggestions(self):
        """/Game paths a person can link: used in a scanned level or in a sent level, not linked yet."""
        linked = set(self.linked_paths())
        seen = set(self.scan())
        for entry in (self.snapshot()["data"].get("levels") or {}).values():
            for actor in entry.get("actors") or []:
                seen.update(actor.get("assets") or ())
        return {"paths": sorted(seen - linked)[:convert.MAX_PATHS]}

    # Routing ------------------------------------------------------------------------------------

    def handle(self, method, path, query, body, token):
        if not self.state.connections.check_extension(token, "unreal"):
            raise PermissionError("Pair the editor script again: Hoard, Connections, Unreal.")
        name = path.removeprefix("/api/unreal/")
        if method == "GET" and name == "hello":
            return {"connected": True, "workspace": self.state.cfg.name}
        if method == "POST":
            if not isinstance(body, dict):
                raise ValueError("Send a JSON object.")
            if name == "status":
                return self.status(body)
            if name == "level":
                return self.level(body)
        raise FileNotFoundError(path)

    def view(self, path, query):
        """The board's and asset browser's read-only routes (/api/unreal-data/...)."""
        name = path.removeprefix("/api/unreal-data/")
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
