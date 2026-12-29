"""Serve Hoard on loopback. Keep the workspace separate from all indexed sources."""
import os
import re
import threading
import shutil
import sqlite3
import argparse
import hashlib
import json
import subprocess
import sys
import tomllib
import tempfile
from http.server import SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))    # python3 -I leaves the script's folder off the path
sys.dont_write_bytecode = True   # no __pycache__ next to the scripts
from localdata import prepare
from instance import AlreadyRunning, WorkspaceServer
import workspace_backup
from workspace import Workspace, Conflict
from registry import AssetLocked, Registry, STAGES, STATUSES, TYPES, added_merges
from previews import Previews, blender_path
from jobs import Jobs
from connections import Connections
from blender_link import BlenderLink, extension_zip
from unreal_link import UnrealLink, extension_zip as unreal_zip
from apply_link import ApplyPlans
from snapshots import capture, snapshot
import anims  # noqa: E402
import discover  # noqa: E402
from demo_almos import demo_models  # noqa: E402
import library  # noqa: E402
import proposals  # noqa: E402
import proposal_delivery  # noqa: E402
import proposal_canvas
from parts import edit_glb
from config import Config  # noqa: E402

WEB = HERE / "web"
APP_VERSION = (HERE / "VERSION").read_text(encoding="ascii").strip()
STATIC = {"/": "index.html", **{"/" + p.relative_to(WEB).as_posix(): p.relative_to(WEB).as_posix()
                            for p in WEB.rglob("*") if p.is_file() and p.suffix in
                            {".js", ".css", ".jpg", ".html"}}}
# Make relative module imports share the same content-specific URL prefix.
def ui_prefix():
    digest = hashlib.sha256(APP_VERSION.encode())
    for name in sorted(set(STATIC.values())):
        if name.endswith((".html", ".js", ".css")) and not name.startswith("vendor/"):
            digest.update(name.encode())
            digest.update((WEB / name).read_bytes())
    return f"/ui/{digest.hexdigest()[:16]}/"


UI_PREFIX = ui_prefix()
UI_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
            ".css": "text/css; charset=utf-8"}


MIME = {"mp4": "video/mp4", "webm": "video/webm", "zip": "application/zip", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp", "bmp": "image/bmp",
        "gif": "image/gif", "glb": "model/gltf-binary", "gltf": "model/gltf+json", "obj": "text/plain",
        "fbx": "application/octet-stream", "json": "application/json"}
BROWSER_IMAGES = ("png", "jpg", "jpeg", "webp", "bmp")


def shrink(cfg, path, size, ext="jpg"):
    """A smaller copy of an image, made once by vipsthumbnail (ffmpeg for formats vips can't read) and cached in
    <cache>/thumbs. None when neither tool could make it."""
    thumbs = cfg.cache / "thumbs"
    st = path.stat()
    key = hashlib.sha1(f"{path}|{st.st_size}|{st.st_mtime}|{size}".encode()).hexdigest()
    out = thumbs / f"{key}.{ext}"
    if not out.exists():
        thumbs.mkdir(parents=True, exist_ok=True)
        tmp = thumbs / f"{key}.{threading.get_ident()}.part.{ext}"
        try:
            r = shutil.which("vipsthumbnail") and subprocess.run(["vipsthumbnail", str(path), "-s", f"{size}x{size}", "-o", f"{tmp}[Q=85]"],
                               capture_output=True, timeout=60)
            if (not r or r.returncode != 0 or not tmp.exists()) and shutil.which("ffmpeg"):
                pixels = ",format=yuvj420p" if ext == "jpg" else ""  # a PNG keeps its transparency
                subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(path), "-vf",
                                f"scale='min({size},iw)':-2{pixels}", "-frames:v", "1", str(tmp)],
                               capture_output=True, timeout=60)
            if tmp.exists():
                tmp.replace(out)
        finally:
            tmp.unlink(missing_ok=True)
    return out if out.exists() else None


def make_thumb(cfg, lib, item, size):
    """A JPEG preview of a loose image. Small browser-readable images are served as they are."""
    kind, path = lib.path_of(item["id"])
    if kind is None:
        return None
    if kind == "zip" or (item["ext"] in BROWSER_IMAGES and item["size"] < 400_000):
        return lib.read_file(item["id"]), MIME.get(item["ext"], "image/png")
    out = shrink(cfg, path, size)
    if out:
        return out.read_bytes(), "image/jpeg"
    if item["ext"] in BROWSER_IMAGES and not shutil.which("ffmpeg"):
        return lib.read_file(item["id"]), MIME[item["ext"]]
    return None


def thumb_size(query):
    return max(64, min(4096, int(parse_qs(query).get("s", ["256"])[0] or 256)))


class State:
    """The background scanner owns source facts. Virtual names and order live in SQLite."""
    def __init__(self, cfg, root):
        self.cfg = cfg
        self.workspace = Workspace(root)
        proposals.initialize(cfg, self.workspace)
        self.registry = Registry(self.workspace)
        self.registry.sync()  # gives cards from earlier versions a permanent identity
        self.lib = library.Library(cfg)
        self.lock = threading.RLock()
        self.version = 0
        self.scan_lock = threading.Lock()
        self.anim_index = []
        self.anim_sources = {}
        self.items = []
        self.stopped = threading.Event()
        self.scan()
        self.jobs = Jobs(root, self.workspace, read_input=self.read_input)
        self.previews = Previews(self.workspace, root, self.preview_source, blender_path(cfg.blender))
        self.jobs.preview_index = self.previews.index
        self.jobs.capture_asset = lambda asset: capture(self, asset)

    def scan(self):
        with self.scan_lock:
            changed, _ = self.lib.scan()
            sources = anims.resolve(self.cfg)
            clips = anims.build_index(sources)
            with self.lock:
                if not changed and self.version and sources == self.anim_sources and clips == self.anim_index:
                    return
                self.anim_sources, self.anim_index = sources, clips
                self.clip_paths = {i["path"] for i in clips}
                mapped = []
                for clip in clips:
                    path = clip["path"]
                    sid = path.split("/", 1)[0]
                    mapped.append({**clip, "id": "anim:" + path, "source": "anim:" + sid,
                                   "tab": "anim", "kind": "Animation", "thumb": False,
                                   "name": Path(path).name.removesuffix(".json.gz").removesuffix(".fbx")})
                self.items = self.workspace.reconcile(self.lib.items + mapped)
                self.version += 1
            if getattr(self, "previews", None):
                self.previews.wake()

    def watch(self):
        def loop():
            while not self.stopped.wait(10):
                try:
                    self.scan()
                except Exception as e:
                    print(f"Rescan failed: {e}", file=sys.stderr)
        threading.Thread(target=loop, daemon=True).start()

    def versions(self):
        revision = self.workspace.load("library")["revision"]
        with self.workspace._connect() as db:
            row = db.execute("SELECT revision FROM documents WHERE key='proposals'").fetchone()
        proposals_id = row[0] if row else 0
        return {"lib": f"{self.version}-{revision}", "proposals": proposals_id,
                "replies": getattr(getattr(self,"delivery",None),"version",0)}

    def library_view(self, animation=False):
        with self.lock:
            doc = self.workspace.load("library")
            data = doc["data"]
            archived = set(data.get("archived", []))
            aliases = data.get("aliases", {})
            items = []
            for item in self.items:
                if item["offline"] or item.get("aliasOf") or item["uid"] in archived:
                    continue
                if (item["tab"] == "anim") != animation:
                    continue
                label = aliases.get(item["uid"])
                items.append({**item, "name": label, "originalName": item["name"]} if label else item)
            if animation:
                return {"sources": {k:v["label"] for k,v in self.anim_sources.items()}, "files":items}
            return {"name":self.cfg.name, "version":f"{self.version}-{doc['revision']}",
                    "items":items, "sources":self.lib.labels}

    def lookup(self, url):
        """Read only allowlisted, indexed inputs. Never open caller-provided paths or URLs."""
        parts = urlparse(url)
        if parts.scheme or parts.netloc:
            return None
        path = unquote(parts.path)
        if path.startswith("/storyboard-art/") and path in STATIC:
            return (WEB / STATIC[path]).read_bytes(), "image/jpeg"
        thumb = path.startswith("/thumb/")
        if not thumb and not path.startswith("/file/"):
            return None
        item = self.lib.find(path[7 if thumb else 6:])
        if not item:
            return None
        if thumb and item.get("thumb"):
            size = thumb_size(parts.query)
            if "ue" in item:
                return self.lib.thumb_bytes(item["id"])
            return make_thumb(self.cfg, self.lib, item, size)
        if not thumb and item.get("file"):
            data = self.lib.read_file(item["id"])
            if data:
                return data, MIME.get(item["ext"], "application/octet-stream")

    def preview_source(self, uid):
        """A readable loose catalogue file for the preview worker, never a caller-provided path."""
        with self.lock:
            item = next((a for a in self.items if a["uid"] == uid and not a["offline"]), None)
        if not item or item["tab"] == "anim" or not item.get("file"):
            return None
        kind, path = self.lib.path_of(item["id"])
        if kind not in ("files", "kits") or not path:
            return None
        return {"path": path, "ext": item.get("ext", ""), "url": "/file/" + quote(item["id"])}

    def asset_list(self):
        """Registry summaries with the best available thumbnail for each current revision."""
        generated = self.previews.current_thumbs()
        with self.lock:
            catalogue = {a["uid"]: a for a in self.items if not a["offline"]}
        assets = self.registry.list()
        for asset in assets:
            item = catalogue.get(asset.pop("sourceUid"))
            fallback = "/thumb/" + quote(item["id"]) + "?s=512" if item and item.get("thumb") else None
            asset["thumbnail"] = generated.get(asset["id"]) or asset["thumbnail"] or fallback
        return assets

    def check_merges(self, data):
        """A selective merge saved while an agent job still works on one of its cards is refused (HTTP 423).
        The canvas checks this before confirming; this catches a job queued after that check."""
        previous = self.workspace.load("boards")["data"]
        for board, _stage, cards in added_merges(previous, data):
            busy = cards & self.jobs.active_sources(board)
            if busy:
                raise AssetLocked("An agent job started on a card in this merge. Wait for it or cancel it, then replace again.")

    def asset_detail(self, detail):
        previews = self.previews.for_revisions(detail["id"])
        for revision in detail["revisionHistory"]:
            revision["preview"] = previews.get(revision["id"])
        current = next((r for r in detail["revisionHistory"] if r["number"] == detail["currentRevision"]), None)
        detail["preview"] = current and current["preview"]
        return detail

    def read_input(self, url):
        result = self.lookup(url)
        return result[0] if result else None

    def reveal(self, uid):
        asset = next((a for a in self.items if a["uid"] == uid and not a["offline"]), None)
        if not asset:
            raise ValueError("Source unavailable")
        if asset["tab"] == "anim":
            sid, rel = asset["path"].split("/", 1)
            src = self.anim_sources[sid]
            path = src["path"] if src["kind"] == "zip" else src["path"] / rel
        else:
            kind, path = self.lib.path_of(asset["id"])
            if kind == "zip":
                path = path[0]
        if not path or not path.is_file():
            raise ValueError("Source unavailable")
        folder = str(path.resolve().parent)
        command = "explorer" if os.name == "nt" else "open" if sys.platform == "darwin" else "xdg-open"
        try:
            subprocess.Popen([command, folder], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            opened = True
        except OSError:
            opened = False
        return {"path":folder, "opened":opened}


class Handler(SimpleHTTPRequestHandler):
    cfg = None
    lib = None
    state = None


    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(WEB), **kw)

    def log_message(self, fmt, *args):
        pass

    def send_bytes(self, data, ctype, cache="no-store", status=200):
        self.send_response(status)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(data)

    def send_video(self, file, mime):
        """Browsers seek to a timed comment by requesting a range of the retained clip."""
        total = file.stat().st_size
        start, end = 0, total - 1
        requested = self.headers.get("Range")
        if requested:
            match = re.fullmatch(r"bytes=(\d*)-(\d*)", requested)
            if match and match[1]:
                start = int(match[1])
                if match[2]:
                    end = min(end, int(match[2]))
            elif match and match[2]:
                start = max(0, total - int(match[2]))
            else:
                start = total
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{total}")
                self.end_headers()
                return
        self.send_response(206 if requested else 200)
        if requested:
            self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Type", mime)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "private, max-age=31536000, immutable")
        remaining = end - start + 1
        self.send_header("Content-Length", str(remaining))
        self.end_headers()
        with file.open("rb") as stream:
            stream.seek(start)
            while remaining:
                chunk = stream.read(min(remaining, 256 * 1024))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def send_json(self, obj, status=200):
        self.send_bytes(json.dumps(obj).encode(), "application/json", status=status)

    def read_data(self, name, default):
        try:
            return json.loads(self.cfg.file(name).read_text())
        except (OSError, ValueError):
            return default

    def do_GET(self):
        self.request_handler(self.get)

    def do_POST(self):
        self.request_handler(self.post)

    def do_HEAD(self):
        self.send_error(405)

    def request_handler(self, fn):
        port = self.server.server_port
        hosts = {f"localhost:{port}", f"127.0.0.1:{port}"}
        if self.headers.get("Host") not in hosts or self.headers.get("Origin") not in (None, *("http://" + h for h in hosts)):
            return self.send_json({"error":"Local requests only"}, 403)
        if self.headers.get("Sec-Fetch-Site") == "cross-site":
            return self.send_json({"error":"Cross-site requests refused"}, 403)
        try:
            fn()
        except AssetLocked as e:
            self.send_json({"error": str(e)}, 423)
        except PermissionError as e:
            self.send_json({"error": str(e) or "Not paired"}, 401)
        except Conflict as e:
            self.send_json({"error":str(e), "current":e.current}, 409)
        except (BrokenPipeError, ConnectionResetError):
            return
        except FileNotFoundError:
            self.send_json({"error":"Not found"}, 404)
        except (ValueError, KeyError, TypeError, AttributeError) as e:
            self.send_json({"error":str(e)}, 400)
        except (OSError, sqlite3.Error, subprocess.SubprocessError) as e:
            self.send_json({"error":str(e)}, 500)

    def get(self):
        url = urlparse(self.path)
        path = unquote(url.path)
        cfg, lib = self.cfg, self.lib
        if path == "/api/instance":
            return self.send_json({"id": self.server.instance_id})
        if path.startswith("/api/companion/preview/"):
            return self.send_bytes(*self.state.connections.companion.preview(path))
        if path == "/api/connections":
            return self.send_json(self.state.connections.summary())
        if path.startswith("/api/connections/") and path.endswith("/models"):
            return self.send_json(self.state.connections.models(path.split("/")[3]))
        if path == "/api/blender/extension.zip":
            self.send_response(200)
            data = extension_zip()
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", 'attachment; filename="hoard_blender_extension.zip"')
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return
        if path == "/api/unreal/extension.zip":
            record = self.state.connections.extension("unreal")
            data = unreal_zip(self.state.connections.extension_code(record) if record else None)
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", 'attachment; filename="hoard_unreal_editor_script.zip"')
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return
        if path.startswith("/api/unreal/"):
            return self.send_json(self.state.unreal.handle("GET", path, parse_qs(url.query), None,
                                                           self.headers.get("X-Hoard-Token")))
        if path.startswith("/api/unreal-data/"):
            return self.send_json(self.state.unreal.view(path, parse_qs(url.query)))
        if path.startswith("/api/blender/"):
            return self.send_json(self.state.blender.handle("GET", path, parse_qs(url.query), None,
                                                            self.headers.get("X-Hoard-Token")))
        if path == "/api/lib":
            return self.send_json(self.state.library_view())
        if path == "/api/catalogue":
            with self.state.lock:
                sources = {**lib.labels, **{"anim:"+k:v["label"] for k,v in self.state.anim_sources.items()}}
                return self.send_json({"items":self.state.items, "sources":sources})
        if path == "/api/board-events":
            with self.state.workspace._connect() as db:
                row = db.execute("SELECT revision FROM documents WHERE key='boards'").fetchone()
            with self.state.jobs._connect() as db:
                runs = [dict(zip(("job", "board", "agent", "status", "stage", "started", "card", "launch"), row)) for row
                        in db.execute("""SELECT id,board,json_extract(data,'$.agent'),status,json_extract(data,'$.stage'),
                                        json_extract(data,'$.created'),json_extract(data,'$.route.card'),
                                        json_extract(data,'$.launch') FROM jobs
                                        WHERE status IN ('queued','working') AND json_extract(data,'$._serverRun')=1""")]
            return self.send_json(dict(revision=row[0] if row else 0, runs=runs))
        if path.startswith("/api/workspace/"):
            document = self.state.workspace.load(path[15:])
            if path == "/api/workspace/boards":
                document["serverSince"] = self.state.workspace.server_since()
            if path == "/api/workspace/boards" and not document["revision"] and getattr(self.state, "demo_models", None):
                document["demoModels"] = self.state.demo_models
            return self.send_json(document)
        if path == "/api/assets":
            query = parse_qs(url.query)
            if "card" in query:
                return self.send_json(self.state.asset_detail(self.state.registry.placement(
                    query.get("board", [""])[0], query.get("stage", [""])[0], query["card"][0])))
            return self.send_json({"assets": self.state.asset_list(), "types": TYPES, "stages": STAGES,
                                   "statuses": STATUSES})
        if path.startswith("/api/assets/") and path.count("/") == 3:
            return self.send_json(self.state.asset_detail(self.state.registry.get(path[12:])))
        if path == "/api/previews":
            return self.send_json(self.state.previews.index())
        if path.startswith("/api/previews/") and path.count("/") == 3:
            return self.send_json(self.state.previews.get(path[14:]))
        if path.startswith("/drafts/"):
            f = self.state.workspace.draft(path[8:])
            ext = path.rsplit(".",1)[-1]
            if ext in ("mp4", "webm"):
                return self.send_video(f, MIME[ext])
            # Only still images shrink. A GIF or WebP could lose its animation.
            if "s" in parse_qs(url.query) and ext in ("png", "jpg", "jpeg"):
                f = shrink(cfg, f, thumb_size(url.query), "png" if ext == "png" else "jpg") or f
            return self.send_bytes(f.read_bytes(), MIME.get(ext, "application/octet-stream"), "private, max-age=31536000, immutable")
        if path.startswith("/api/jobs/") and path.endswith("/live.glb"):
            return self.send_bytes(self.state.jobs.live_model(path.split("/")[3]), MIME["glb"])
        if path.startswith("/api/jobs/") and path.endswith("/log"):
            return self.send_json(self.state.jobs.run_log(path.split("/")[3]))
        if path == "/api/jobs" or path.startswith("/api/jobs/"):
            return self.send_json(self.state.jobs.handle("GET", self.path, {}))
        if path in ("/api/version", "/api/lib/version"):
            return self.send_json(self.state.versions())
        if path == "/api/libpicks":
            return self.send_json(self.read_data("library_picks.json", []))
        if path == "/api/picks":
            return self.send_json(self.read_data("picks.json", []))
        if path == "/api/actions":
            return self.send_json([])
        if path == "/api/proposals":
            groups = proposal_canvas.inspect(self.state.workspace)["groups"]
            return self.send_json(proposal_delivery.decorate(self.state.workspace, groups))
        if path == "/api/proposals/activity":
            name = parse_qs(url.query).get("name", [""])[0]
            return self.send_json(proposal_delivery.activity(self.state.workspace, name))
        if path.startswith("/proposal/"):
            name, _, file = path[10:].partition("/")
            f = proposals.image_path(cfg, name, file)
            if not f:
                return self.send_error(404)
            ext = f.suffix[1:].lower()
            if "s" in parse_qs(url.query) and ext in ("png", "jpg", "jpeg"):
                f = shrink(cfg, f, thumb_size(url.query), "png" if ext == "png" else "jpg") or f
            return self.send_bytes(f.read_bytes(), MIME.get(ext, "image/png"), "max-age=60")
        if path.startswith(("/thumb/", "/file/")):
            got = self.state.lookup(self.path)
            return self.send_bytes(*got) if got else self.send_error(404)
        if path == "/api/index":
            return self.send_json(self.state.library_view(animation=True))
        if path.startswith("/fbx/"):
            if path[5:] not in self.state.clip_paths:
                return self.send_error(404)
            data = anims.read_clip(self.state.anim_sources, path[5:])
            if data is None:
                return self.send_error(404)
            if path.endswith(".json.gz"):     # the browser unpacks it
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Encoding", "gzip")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                self.wfile.write(data)
                return
            return self.send_bytes(data, "application/octet-stream", "max-age=3600")
        if path == "/api/lists":
            out = []
            for f in sorted((cfg.data / "lists").glob("*.json"), key=lambda f: -f.stat().st_mtime):
                try:
                    d = json.loads(f.read_text())
                except ValueError:
                    continue
                out.append({"name": f.stem, "title": d.get("title", f.stem), "note": d.get("note", ""),
                            "tab": d.get("tab", "anim"), "clips": d.get("clips", []), "items": d.get("items", [])})
            return self.send_json(out)
        if path.startswith(UI_PREFIX):
            path = "/" + path[len(UI_PREFIX):]
        relative = STATIC.get(path, path.lstrip("/"))
        file = WEB / relative
        if (file.suffix not in {".js", ".css", ".jpg", ".html"} or not file.is_file()
                or not file.resolve().is_relative_to(WEB.resolve()) or ".." in Path(relative).parts):
            return self.send_error(404)
        if file.suffix in UI_TYPES:
            content = file.read_bytes()
            if file.suffix == ".html":
                content = content.replace(b"/__ui__/", UI_PREFIX.encode()).replace(b"__HOARD_VERSION__", APP_VERSION.encode())
            # Ignore conditional requests from older installs, including same-mtime ZIPs.
            return self.send_bytes(content, UI_TYPES[file.suffix])
        self.path = "/" + relative
        return super().do_GET()

    def asset_post(self, parts, body):
        registry = self.state.registry
        if len(parts) == 1:
            return registry.update(parts[0], body)
        if parts[1:] == ["lock"]:
            return registry.set_lock(parts[0], body)
        if parts[1:] == ["representations"]:
            return registry.add_representation(parts[0], body)
        if len(parts) == 3 and parts[1] == "representations":
            return registry.add_representation(parts[0], body, parts[2])
        if len(parts) == 4 and parts[1] == "representations" and parts[3] == "remove":
            return registry.remove_representation(parts[0], parts[2])
        if parts[1:] in (["dependencies"], ["dependencies", "remove"]):
            return registry.set_dependency(parts[0], body, remove=len(parts) == 3)
        raise FileNotFoundError(self.path)

    def post(self):
        url = urlparse(self.path)
        if url.path in ("/api/delete", "/api/actions"):
            return self.send_json({"error":"Original files are read-only. Use Archive or a collection."}, 403)
        length = int(self.headers.get("Content-Length", 0))
        limit = {"/api/upload":100,"/api/transfer/restore":workspace_backup.TRANSFER_LIMIT//1024**2}.get(url.path,32)
        if length < 0 or length > limit * 1024**2:
            return self.send_json({"error": f"Maximum request is {limit} MiB"}, 413)
        if url.path in ("/api/transfer/export","/api/transfer/restore"):
            root = self.state.workspace.root.resolve()
            with tempfile.TemporaryDirectory() as temp:
                archive = Path(temp)/"hoard.zip"
                if url.path.endswith("/export"):
                    workspace_backup.export_workspace(root,archive,portable=True)
                    size = archive.stat().st_size
                    if size > workspace_backup.TRANSFER_LIMIT:
                        raise ValueError("Use offline backup for ZIP files over 512 MiB.")
                    self.send_response(200)
                    self.send_header("Content-Type","application/zip")
                    self.send_header("Cache-Control","no-store")
                    self.send_header("Content-Disposition",'attachment; filename="Hoard.zip"')
                    self.send_header("Content-Length",str(size))
                    self.end_headers()
                    with archive.open("rb") as stream:
                        shutil.copyfileobj(stream,self.wfile)
                    return
                with archive.open("wb") as stream:
                    while length:
                        block = self.rfile.read(min(length,1024**2))
                        if not block:
                            raise ValueError("Incomplete transfer.")
                        stream.write(block)
                        length -= len(block)
                return self.send_json(workspace_backup.bring_back(root,archive))
        raw = self.rfile.read(length)
        if length != len(raw):
            raise ValueError("Incomplete upload")
        if url.path == "/api/upload":
            name = parse_qs(url.query).get("name", [""])[0]
            return self.send_json(self.state.workspace.upload(name, raw))
        cfg = self.cfg
        try:
            body = json.loads(raw) if raw else {}
        except ValueError:
            return self.send_error(400)
        if url.path == "/api/model-edit":
            source = body["url"]
            if not source.startswith("/drafts/") or not source.endswith(".glb"):
                raise ValueError("Edit a GLB draft on the board.")
            original = self.state.workspace.draft(source[8:]).read_bytes()
            edited = self.state.workspace.upload("model.glb", edit_glb(original, body["changes"]))
            self.state.jobs.carry_scripts(source[8:-4], edited["sha256"])
            return self.send_json(edited)
        if url.path.startswith("/api/unreal-data/"):
            return self.send_json(self.state.unreal.view(url.path, parse_qs(url.query), body))
        if url.path == "/api/apply-data/plan":
            return self.send_json(self.state.apply.stage(body))
        if url.path.startswith("/api/unreal/"):
            return self.send_json(self.state.unreal.handle("POST", url.path, parse_qs(url.query), body,
                                                           self.headers.get("X-Hoard-Token")))
        if url.path.startswith("/api/blender/"):
            return self.send_json(self.state.blender.handle("POST", url.path, parse_qs(url.query), body,
                                                            self.headers.get("X-Hoard-Token")))
        if url.path.startswith("/api/connections/"):
            parts = url.path.split("/")
            if len(parts) != 5 or self.headers.get_content_type() != "application/json":
                return self.send_json({"error":"Expected a JSON connection request."}, 400)
            return self.send_json(self.state.connections.handle(parts[3], parts[4], body))
        if url.path.startswith("/api/workspace/"):
            key = url.path[15:]
            if key not in ("library", "boards"):
                return self.send_json({"error": "This workspace document is written by Hoard only."}, 403)
            data = body["data"]
            if key == "library":
                if not isinstance(data.get("aliases", {}), dict) or not isinstance(data.get("archived", []), list):
                    raise ValueError("Invalid catalogue document")
                if not all(isinstance(v,str) for v in [*data.get("aliases",{}).values(), *data.get("archived",[])]):
                    raise ValueError("Invalid alias or archive id")
            if key == "boards":
                self.state.check_merges(data)
            saved = self.state.workspace.save(key, body["revision"], data, reconcile=True, page=True)
            if key == "boards":
                self.state.previews.wake()
            return self.send_json(saved)
        if url.path.startswith("/api/assets/"):
            result = self.asset_post(url.path.split("/")[3:], body)
            return self.send_json(self.state.asset_detail(result))
        if url.path.startswith("/api/previews/") and url.path.endswith("/retry") and url.path.count("/") == 4:
            return self.send_json(self.state.previews.retry(url.path.split("/")[3]))
        if url.path.startswith("/api/previews/") and url.path.endswith("/thumb") and url.path.count("/") == 4:
            return self.send_json(self.state.previews.keep_thumb(url.path.split("/")[3], body["url"]))
        if url.path == "/api/demo":
            return self.send_json(demo_models(self.state.workspace))
        if url.path == "/api/snapshot":
            return self.send_json(snapshot(self.state, body["uid"], body.get("checkOnly", False)))
        if url.path == "/api/relink":
            with self.state.lock:
                asset = self.state.workspace.relink(body["uid"], body["target_uid"])
                self.state.items = self.state.workspace.assets()
                self.state.version += 1
            return self.send_json(asset)
        if url.path == "/api/companion":
            return self.send_json(self.state.connections.companion.poll(body))
        if url.path == "/api/reveal":
            return self.send_json(self.state.reveal(body["uid"]))
        if url.path == "/api/rescan":
            self.state.scan()
            return self.send_json(self.state.versions())
        if url.path == "/api/jobs" or url.path.startswith("/api/jobs/"):
            return self.send_json(self.state.jobs.handle("POST", self.path, body))
        if url.path == "/api/clipdata":
            name = parse_qs(url.query).get("file", [""])[0]
            if not name or any(ch in name for ch in "/\\:") or name.startswith(".") or not name.endswith(".json"):
                return self.send_error(400)
            cfg.clipdata.mkdir(parents=True, exist_ok=True)
            (cfg.clipdata / name).write_bytes(raw)
            return self.send_json({"saved": str(cfg.clipdata / name), "bytes": len(raw)})
        if url.path == "/api/proposals":
            return self.send_json(proposal_canvas.change(self.state.workspace, body))
        if url.path == "/api/proposals/chat":
            proposal_delivery.open_chat(self.state.workspace, body["name"], body["card"],
                                        continue_revision=body.get("continueRevision"), connections=self.state.connections)
            return self.send_json({"opened":True})
        if url.path.startswith("/api/proposals/") and url.path.endswith("/decide"):
            name = url.path[len("/api/proposals/"):-len("/decide")]
            return self.send_json(proposal_canvas.legacy_decide(self.state.workspace, name, body))
        target = {"/api/picks": "picks.json", "/api/libpicks": "library_picks.json"}.get(url.path)
        if not target:
            return self.send_error(404)
        if not isinstance(body, list):
            return self.send_error(400)
        p = cfg.file(target)
        tmp = p.with_suffix(f".{threading.get_ident()}.tmp")
        tmp.write_text(json.dumps(body, indent=1))
        tmp.replace(p)
        self.send_json({"saved": len(body)})


def load_config(args):
    if args.config:
        return Config(args.config)
    folder = Path(args.folder or ".").expanduser().resolve()
    if (folder / "library.toml").exists():
        return Config(folder / "library.toml")
    print(f"no library.toml in {folder}: discovering (discover.py {folder} --write saves it)", flush=True)
    return Config(None, tomllib.loads(discover.to_toml(discover.discover(folder), folder)), base=folder)


def build_server(cfg, port=8765, workspace=None, watch=True):
    root = prepare(cfg, workspace)
    class ProjectHandler(Handler):
        pass
    httpd = WorkspaceServer(root, port, ProjectHandler)
    try:
        # Acquire ownership before recovering jobs or rewriting pairing endpoints.
        state = State(cfg, root)
        ProjectHandler.cfg, ProjectHandler.lib, ProjectHandler.state = cfg, state.lib, state
        configure_server(httpd, state, root, cfg, watch)
        httpd.publish()
        return httpd
    except BaseException:
        httpd.server_close()
        raise


def configure_server(httpd, state, root, cfg, watch):
    state.connections = Connections(root, httpd.server_port, state.jobs, cfg)
    state.jobs.connections = state.connections
    state.blender = BlenderLink(state)
    state.unreal = UnrealLink(state)
    state.apply = ApplyPlans(state)
    state.delivery = proposal_delivery.Delivery(state)
    if watch:
        state.delivery.start()
        state.watch()
        state.previews.start()


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("folder", nargs="?")
    ap.add_argument("--config")
    ap.add_argument("--workspace", help="Private working directory outside the indexed project")
    ap.add_argument("--demo", action="store_true", help="Try the bundled Almos character")
    ap.add_argument("--port", type=int, default=8765, help="Local port, or 0 for an available port")
    ap.add_argument("--open", action="store_true", help="Open this instance in a new browser tab")
    args = ap.parse_args()
    if args.demo:
        # The default workspace is keyed by this folder. Moving it would hide the boards people already have.
        cfg = Config(None, {"name":"Hoard", "libraries":[
            {"id":"examples", "label":"Almos concepts", "path":str(WEB / "storyboard-art"), "kind":"files"}]},
            base=WEB / "storyboard-art")
    else:
        cfg = load_config(args)
    try:
        instance = build_server(cfg, args.port, args.workspace)
    except AlreadyRunning as existing:
        print(existing.url, flush=True)
        if args.open:
            import webbrowser
            webbrowser.open_new_tab(existing.url)
        return
    with instance as server:
        state = server.RequestHandlerClass.state
        if args.demo and not state.workspace.load("boards")["revision"]:
            state.demo_models = demo_models(state.workspace)
        print(f"Workspace: {state.workspace.root} ({len(state.items)} catalogue records)", flush=True)
        url = f"http://127.0.0.1:{server.server_port}/?tab=board&build={UI_PREFIX.split('/')[2]}"
        if args.demo:
            url += "&demo=1"
        name = "" if args.demo else f" · {cfg.name}"
        print(f"Hoard {APP_VERSION}{name} · {HERE}", flush=True)
        print(url, flush=True)
        if args.open:
            def launch():
                import webbrowser
                try:
                    if webbrowser.open_new_tab(url):
                        return
                except (webbrowser.Error, OSError):
                    pass
                print("Open the address printed above in your browser.", flush=True)
            threading.Thread(target=launch, daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            state.stopped.set()
            state.previews.close()
            state.jobs.close()


if __name__ == "__main__":
    main()
