"""Background GLB previews, thumbnails and reports for 3D sources.

Previews are keyed by the SHA-256 of the source bytes, so identical files share one
preview and a changed file gets a new one. Sources are found through the asset registry:
retained drafts (``/drafts/<digest>.<ext>``) and catalogue files. Hoard copies each source
into a private run folder and runs Blender with ``--factory-startup --disable-autoexec``.
Scripts embedded in a .blend never run, and the original file is never opened in place.

Without Blender, a GLB source is still its own preview and an open board draws its thumbnail.
Other sources wait as ``unavailable`` until Blender is found on a later start.
"""

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
from uuid import uuid4

RECIPE = 1
MAC_APPS = [str(root / "Applications/Blender.app/Contents/MacOS/Blender") for root in (Path("/"), Path.home())]
EXTENSIONS = {"blend", "fbx", "obj", "glb", "gltf"}
DRAFT_URL = re.compile(r"/drafts/([0-9a-f]{64})\.([a-z0-9]+)")
MAX_SOURCE = 512 * 1024**2
MAX_REPORT = 4 * 1024**2
TIMEOUT = 300
VIEWS = ("thumb", "front", "side", "top")
SCRIPT = Path(__file__).resolve().parent / "preview_script.py"
CHUNK = 1024**2


def _stamp_now():
    return "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"


def _hash_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as f:
        while block := f.read(CHUNK):
            digest.update(block)
    return digest.hexdigest()


def _public(row):
    if row is None:
        return None
    report = json.loads(row["report"]) if row["report"] else None
    return {
        "digest": row["digest"], "source": row["ext"], "status": row["status"], "glb": row["glb"],
        "thumb": row["thumb"], "views": json.loads(row["views"]) if row["views"] else {},
        "stats": {key: report[key] for key in ("triangles", "vertices", "bounds", "unitScale", "blender")
                  if key in report} if report else None,
        "error": row["error"], "tool": row["tool"], "updated": row["updated"],
    }


class Previews:
    def __init__(self, workspace, root, resolve_catalogue=None, blender=None):
        """resolve_catalogue(uid) returns {"path", "ext", "url"} for a readable catalogue file, or None."""
        self.workspace = workspace
        self.folder = Path(root) / "previews"
        self.folder.mkdir(parents=True, exist_ok=True)
        self.resolve_catalogue = resolve_catalogue or (lambda uid: None)
        self.blender = str(Path(blender).resolve()) if blender else None
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._thread = None
        self._hashes = {}

    # Discovery --------------------------------------------------------------------------

    def discover(self):
        """Register every 3D source that the registry's revisions point at."""
        with self.workspace._connect() as db:
            rows = db.execute("SELECT DISTINCT url, source_uid FROM hoard_revisions").fetchall()
            known = {(r["kind"], r["ref"]): r for r in db.execute("SELECT * FROM hoard_preview_sources")}
        found = []
        for row in rows:
            match = DRAFT_URL.fullmatch(row["url"] or "")
            if match and match[2] in EXTENSIONS:
                found.append(("draft", row["url"], match[1], match[2], None, {"draft": row["url"][8:]}))
            uid = row["source_uid"]
            item = self.resolve_catalogue(uid) if uid else None
            if not item or item.get("ext") not in EXTENSIONS:
                continue
            path = Path(item["path"])
            try:
                info = path.stat()
            except OSError:
                continue
            if info.st_size > MAX_SOURCE:
                continue
            stamp = f"{path}:{info.st_size}:{info.st_mtime_ns}"
            old = known.get(("catalogue", uid))
            digest = old["digest"] if old and old["stamp"] == stamp else self._hashes.get(stamp)
            if not digest:
                digest = self._hashes[stamp] = _hash_file(path)
            found.append(("catalogue", uid, digest, item["ext"], stamp, {"catalogue": uid, "url": item.get("url")}))

        added = 0
        with self.workspace._connect(write=True) as db:
            for kind, ref, digest, ext, stamp, source in found:
                db.execute("""INSERT INTO hoard_preview_sources VALUES (?, ?, ?, ?, ?)
                              ON CONFLICT(kind, ref) DO UPDATE SET digest = excluded.digest, ext = excluded.ext,
                              stamp = excluded.stamp""", (kind, ref, digest, ext, stamp))
                url = ("/drafts/" + source["draft"]) if "draft" in source else source.get("url")
                if self.blender:
                    status, glb, tool = "queued", None, None
                elif ext == "glb":
                    status, glb, tool = "ready", url, "none"
                else:
                    status, glb, tool = "unavailable", None, None
                added += db.execute("""INSERT OR IGNORE INTO hoard_previews (digest, recipe, ext, status, source, glb,
                                       tool) VALUES (?, ?, ?, ?, ?, ?, ?)""",
                                    (digest, RECIPE, ext, status, json.dumps(source), glb, tool)).rowcount
        return added

    def recover(self):
        """Requeue interrupted runs, and sources that waited for Blender."""
        with self.workspace._connect(write=True) as db:
            db.execute(f"UPDATE hoard_previews SET status = 'queued', updated = {_stamp_now()} WHERE status = 'working'")
            if self.blender:
                db.execute(f"""UPDATE hoard_previews SET status = 'queued', updated = {_stamp_now()}
                               WHERE status = 'unavailable' OR (status = 'ready' AND tool = 'none')""")

    # Worker -----------------------------------------------------------------------------

    def start(self):
        if self._thread:
            return
        self._thread = threading.Thread(target=self._work, name="hoard-previews", daemon=True)
        self._thread.start()

    def wake(self):
        self._wake.set()

    def close(self):
        self._stop.set()
        self._wake.set()
        if self._thread:
            self._thread.join(timeout=5)

    def _work(self):
        from jobs import Jobs  # the same single-worker lock as local agent jobs
        with (self.folder / "worker.lock").open("a+b") as lock:
            while not self._stop.is_set():
                if Jobs._lock_worker(lock):
                    self.recover()
                    while not self._stop.is_set():
                        try:
                            self.run_pending()
                        except Exception as error:  # keep the worker alive; the row records failures
                            print(f"Preview worker: {error}", flush=True)
                        self._wake.wait(timeout=10)
                        self._wake.clear()
                    return
                self._stop.wait(timeout=5)

    def run_pending(self, limit=None):
        """Discover sources, then run queued previews one at a time. Returns how many ran."""
        self.discover()
        done = 0
        while not self._stop.is_set() and (limit is None or done < limit):
            with self.workspace._connect(write=True) as db:
                row = db.execute("SELECT * FROM hoard_previews WHERE status = 'queued' AND recipe = ? ORDER BY rowid LIMIT 1",
                                 (RECIPE,)).fetchone()
                if not row:
                    return done
                db.execute(f"""UPDATE hoard_previews SET status = 'working', attempts = attempts + 1,
                               updated = {_stamp_now()} WHERE digest = ? AND recipe = ?""", (row["digest"], RECIPE))
            self._run(row)
            done += 1
        return done

    def _source_path(self, source):
        if "draft" in source:
            return self.workspace.draft(source["draft"])
        item = self.resolve_catalogue(source["catalogue"])
        if not item:
            raise ValueError("The source file is offline.")
        return Path(item["path"])

    def _finish(self, digest, **fields):
        fields.setdefault("error", None)
        names = ", ".join(f"{key} = ?" for key in fields)
        with self.workspace._connect(write=True) as db:
            db.execute(f"UPDATE hoard_previews SET {names}, updated = {_stamp_now()} WHERE digest = ? AND recipe = ?",
                       (*fields.values(), digest, RECIPE))

    def _run(self, row):
        digest, ext = row["digest"], row["ext"]
        source = json.loads(row["source"])
        if not self.blender:
            return self._finish(digest, status="unavailable")
        run = self.folder / "runs" / uuid4().hex
        log = self.folder / "logs" / f"{digest}.log"
        log.parent.mkdir(parents=True, exist_ok=True)
        try:
            run.mkdir(parents=True)
            copy = run / f"source.{ext}"
            shutil.copyfile(self._source_path(source), copy)
            if _hash_file(copy) != digest:
                with self.workspace._connect(write=True) as db:
                    db.execute("DELETE FROM hoard_preview_sources WHERE digest = ?", (digest,))
                return self._finish(digest, status="failed", error="The source changed while it was queued. "
                                    "Hoard will preview the new version.")
            (run / "settings.json").write_text(json.dumps({"source": copy.name, "ext": ext, "recipe": RECIPE}))
            env = {key: value for key, value in os.environ.items()
                   if key in {"PATH", "SYSTEMROOT", "WINDIR", "LANG", "LC_ALL"}}
            env.update({"HOME": str(run), "USERPROFILE": str(run), "BLENDER_USER_CONFIG": str(run),
                        "BLENDER_USER_SCRIPTS": str(run), "BLENDER_USER_DATAFILES": str(run),
                        "TMPDIR": str(run), "TEMP": str(run), "TMP": str(run)})
            cmd = [self.blender, "--background", "--factory-startup", "--disable-autoexec", "--threads", "2",
                   "--python-exit-code", "1", "--python", str(SCRIPT)]
            with log.open("wb") as output:
                result = subprocess.run(cmd, cwd=run, env=env, stdout=output, stderr=subprocess.STDOUT,
                                        timeout=TIMEOUT)
            report_file = run / "report.json"
            if result.returncode or not report_file.is_file():
                return self._finish(digest, status="failed", tool="blender", error=self._reason(log))
            if report_file.stat().st_size > MAX_REPORT:
                return self._finish(digest, status="failed", tool="blender", error="The preview report was too large.")
            report = json.loads(report_file.read_text())
            if ext == "glb":
                glb = ("/drafts/" + source["draft"]) if "draft" in source else source.get("url")
            else:
                glb = self.workspace.upload("preview.glb", (run / "preview.glb").read_bytes())["url"]
            views = {name: self.workspace.upload(f"{name}.png", (run / f"{name}.png").read_bytes())["url"]
                     for name in VIEWS if (run / f"{name}.png").is_file()}
            self._finish(digest, status="ready", tool="blender", glb=glb, thumb=views.get("thumb"),
                         views=json.dumps({k: v for k, v in views.items() if k != "thumb"}),
                         report=json.dumps(report))
        except subprocess.TimeoutExpired:
            self._finish(digest, status="failed", tool="blender",
                         error=f"Blender took longer than {TIMEOUT // 60} minutes. Retry or simplify the source.")
        except (OSError, ValueError) as error:
            self._finish(digest, status="failed", error=str(error) or "The preview could not be generated.")
        finally:
            shutil.rmtree(run, ignore_errors=True)

    @staticmethod
    def _reason(log):
        """The most useful line of a Blender log for a person."""
        try:
            lines = log.read_text(errors="replace").splitlines()
        except OSError:
            return "Blender could not finish this preview."
        for line in reversed(lines):
            line = line.strip()
            if line.startswith(("RuntimeError:", "ModuleNotFoundError:", "Error:")) and "script failed" not in line:
                return line.split(":", 1)[1].strip()[:300] or "Blender could not finish this preview."
        return "Blender could not finish this preview. See the preview log in the workspace."

    # Queries ----------------------------------------------------------------------------

    def get(self, digest):
        with self.workspace._connect() as db:
            row = db.execute("SELECT * FROM hoard_previews WHERE digest = ? AND recipe = ?", (digest, RECIPE)).fetchone()
        if not row:
            raise FileNotFoundError(digest)
        result = _public(row)
        result["report"] = json.loads(row["report"]) if row["report"] else None
        return result

    def retry(self, digest):
        with self.workspace._connect(write=True) as db:
            row = db.execute("SELECT status FROM hoard_previews WHERE digest = ? AND recipe = ?", (digest, RECIPE)).fetchone()
            if not row:
                raise FileNotFoundError(digest)
            if row["status"] not in ("failed", "unavailable"):
                raise ValueError("Only a failed preview can be retried.")
            if not self.blender:
                raise ValueError("Install Blender and restart Hoard to generate this preview.")
            db.execute(f"UPDATE hoard_previews SET status = 'queued', error = NULL, updated = {_stamp_now()} "
                       "WHERE digest = ? AND recipe = ?", (digest, RECIPE))
        self.wake()
        return self.get(digest)

    def keep_thumb(self, digest, url):
        """Keep the picture a browser drew of a GLB. The first one stays until Blender makes its own."""
        match = DRAFT_URL.fullmatch(url)
        if not match or match[2] != "png":
            raise ValueError("Provide an uploaded PNG.")
        self.workspace.draft(url[8:])  # the upload must exist
        self.discover()  # a draft that just arrived may not be registered yet
        with self.workspace._connect(write=True) as db:
            db.execute(f"""UPDATE hoard_previews SET thumb = ?, updated = {_stamp_now()}
                           WHERE digest = ? AND recipe = ? AND status = 'ready' AND thumb IS NULL""",
                       (url, digest, RECIPE))
        return self.get(digest)

    def index(self):
        """Source references and preview states, for drawing cards."""
        with self.workspace._connect() as db:
            sources = {f"{r['kind']}:{r['ref']}": r["digest"] for r in db.execute("SELECT * FROM hoard_preview_sources")}
            previews = {r["digest"]: {"status": r["status"], "thumb": r["thumb"], "glb": r["glb"]}
                        for r in db.execute("SELECT * FROM hoard_previews WHERE recipe = ?", (RECIPE,))}
        return {"sources": sources, "previews": previews, "blender": bool(self.blender)}

    def current_thumbs(self):
        """{asset_id: thumbnail} for assets whose current revision has a generated preview."""
        with self.workspace._connect() as db:
            rows = db.execute("""
                SELECT a.id, p.thumb FROM hoard_assets a
                JOIN hoard_revisions r ON r.asset_id = a.id AND r.revision_id = a.current_revision
                JOIN hoard_preview_sources s ON (s.kind = 'draft' AND s.ref = r.url)
                                             OR (s.kind = 'catalogue' AND s.ref = r.source_uid)
                JOIN hoard_previews p ON p.digest = s.digest AND p.recipe = ?
                WHERE p.thumb IS NOT NULL
            """, (RECIPE,)).fetchall()
        return {row["id"]: row["thumb"] for row in rows}

    def for_revisions(self, asset_id):
        """{revision_id: preview} for an asset's revisions that point at a 3D source."""
        with self.workspace._connect() as db:
            rows = db.execute("""
                SELECT r.revision_id, p.* FROM hoard_revisions r
                JOIN hoard_preview_sources s ON (s.kind = 'draft' AND s.ref = r.url)
                                             OR (s.kind = 'catalogue' AND s.ref = r.source_uid)
                JOIN hoard_previews p ON p.digest = s.digest AND p.recipe = ?
                WHERE r.asset_id = ? ORDER BY s.kind = 'draft' DESC
            """, (RECIPE, asset_id)).fetchall()
        result = {}
        for row in rows:
            result.setdefault(row["revision_id"], _public(row))
        return result



def blender_path(configured="blender"):
    """The Blender executable named in library.toml (tools.blender), found on PATH, or installed as a Mac app."""
    found = shutil.which(configured) if configured else None
    if not found and configured == "blender":
        found = next(filter(None, map(shutil.which, MAC_APPS)), None)
    return found
