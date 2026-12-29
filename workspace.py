"""Local Hoard metadata and retained drafts. Indexed sources are read-only."""

from collections import defaultdict
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
from uuid import uuid4


class Conflict(RuntimeError):
    """The document changed after the caller last loaded it."""

    def __init__(self, current):
        super().__init__("This workspace document has changed. Reload before saving.")
        self.current = current


DOCUMENTS = {"library", "boards", "unreal", "proposals"}  # "unreal": the latest level sends (1.24), written only by the server
DRAFT_EXTENSIONS = {
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "tga", "exr", "tif", "tiff",
    "mp4", "webm", "glb", "fbx", "obj", "blend", "zip",
}
# Structured data shared with agent jobs (a 3D review's spatial JSON). Stored like drafts, never a draft result.
DATA_EXTENSIONS = {"json"}
DRAFT_FILENAME = re.compile(r"([0-9a-f]{64})\.([a-z0-9]+)")


def _json(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True)


def _document(row):
    if row is None:
        return {"revision": 0, "data": {}}
    return {"revision": row["revision"], "data": json.loads(row["data"])}


def board_contents(data):
    """Each board by ID, without the open phase and the older saved camera: those only say how someone looks at it."""
    return {b["id"]: {k: v for k, v in b.items() if k not in ("viewport", "stage")}
            for b in data.get("boards") or [] if isinstance(b, dict) and isinstance(b.get("id"), str)}


class Workspace:
    def __init__(self, root, *, read_only=False):
        self.root = Path(root)
        self.database = self.root / "workspace.sqlite3"
        self.blobs = self.root / "drafts"
        self.read_only = read_only
        if read_only:
            if not self.database.is_file():
                raise FileNotFoundError(self.database)
            return
        self.root.mkdir(parents=True, exist_ok=True)
        self.blobs.mkdir(exist_ok=True)
        with self._connect() as db:
            db.execute("PRAGMA journal_mode = WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS documents (
                    key TEXT PRIMARY KEY,
                    revision INTEGER NOT NULL,
                    data TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS assets (
                    uid TEXT PRIMARY KEY,
                    locator TEXT NOT NULL,
                    source TEXT NOT NULL,
                    native_id TEXT,
                    facts TEXT NOT NULL,
                    offline INTEGER NOT NULL,
                    alias_of TEXT REFERENCES assets(uid)
                );
                CREATE TABLE IF NOT EXISTS legacy_ids (
                    locator TEXT PRIMARY KEY,
                    uid TEXT NOT NULL REFERENCES assets(uid)
                );
                CREATE INDEX IF NOT EXISTS assets_alias ON assets(alias_of);
                CREATE TABLE IF NOT EXISTS drafts (
                    filename TEXT PRIMARY KEY,
                    digest TEXT NOT NULL
                );
            """)

    @contextmanager
    def _connect(self, write=False):
        if self.read_only:
            db = sqlite3.connect(self.database.resolve().as_uri() + "?mode=ro", uri=True, timeout=15)
        else:
            db = sqlite3.connect(self.database, timeout=15)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        try:
            with db:
                if write:
                    db.execute("BEGIN IMMEDIATE")
                yield db
        finally:
            db.close()

    def load(self, key):
        if key not in DOCUMENTS:
            raise ValueError("Unknown workspace document.")
        with self._connect() as db:
            return _document(db.execute("SELECT * FROM documents WHERE key = ?", (key,)).fetchone())

    @staticmethod
    def _has_locks(db):
        return (db.execute("SELECT 1 FROM sqlite_master WHERE name='hoard_asset_locks'").fetchone()
                and db.execute("SELECT 1 FROM hoard_asset_locks LIMIT 1").fetchone())

    def save(self, key, revision, data, *, reconcile=False, page=False, on_commit=None):
        """Commit the complete gesture only if it is based on the latest revision. See server_since for page."""
        if key not in DOCUMENTS or type(revision) is not int or not isinstance(data, dict):
            raise ValueError("A known document, integer revision and object data are required.")
        encoded = _json(data)
        with self._connect(write=True) as db:
            current = _document(db.execute("SELECT * FROM documents WHERE key = ?", (key,)).fetchone())
            if revision != current["revision"]:
                if key == "boards":
                    current["serverSince"] = self._server_since(db, current["revision"])
                raise Conflict(current)
            if key == "boards":
                # Standalone import tools may have no registry. Never skip an existing lock.
                if reconcile or self._has_locks(db):
                    from registry import Registry
                    Registry.reconcile(db, current["data"], json.loads(encoded))
            db.execute("""
                INSERT INTO documents VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET revision = excluded.revision, data = excluded.data
            """, (key, revision + 1, encoded))
            saved = json.loads(encoded)
            if on_commit:
                on_commit(db)
            if key == "boards":
                self._track_changes(db, revision, current["data"], saved)
                if not page:
                    db.execute("""
                        INSERT INTO documents VALUES ('server_saves', ?, ?)
                        ON CONFLICT(key) DO UPDATE SET revision = excluded.revision, data = excluded.data
                    """, (revision + 1, _json({"since": self._server_since(db, revision)})))
        return {"revision": revision + 1, "data": saved}

    @staticmethod
    def _server_since(db, revision):
        row = db.execute("SELECT data FROM documents WHERE key='server_saves' AND revision=?", (revision,)).fetchone()
        return json.loads(row["data"])["since"] if row else revision

    def server_since(self):
        """After this revision only Hoard itself saved the boards, for chats and jobs. No page did.

        An open page that has this revision or a later one can therefore merge what changed. Another tab stays a conflict."""
        with self._connect() as db:
            row = db.execute("SELECT revision FROM documents WHERE key='boards'").fetchone()
            return self._server_since(db, row["revision"]) if row else 0

    @staticmethod
    def _track_changes(db, revision, before, after):
        """Keep the revision at which each board last changed. See changed_since."""
        row = db.execute("SELECT data FROM documents WHERE key='board_changes' AND revision=?", (revision,)).fetchone()
        known = json.loads(row["data"]) if row else {}
        old, new = board_contents(before), board_contents(after)
        changes = {board: known.get(board, revision) if old.get(board) == new.get(board) else revision + 1
                   for board in {*known, *old, *new}}  # also the removed ones, which linked boards still name
        db.execute("""
            INSERT INTO documents VALUES ('board_changes', ?, ?)
            ON CONFLICT(key) DO UPDATE SET revision = excluded.revision, data = excluded.data
        """, (revision + 1, _json(changes)))

    def changed_since(self, boards, revision):
        """Whether one of these boards changed after this revision, which must be one the workspace has had.

        Without a record for the saved revision, as after a save by an older Hoard, every board counts as changed."""
        with self._connect() as db:
            row = db.execute("""
                SELECT b.revision, c.data FROM documents b
                LEFT JOIN documents c ON c.key='board_changes' AND c.revision=b.revision
                WHERE b.key='boards'""").fetchone()
        current = row["revision"] if row else 0
        if type(revision) is not int or revision > current:
            return True
        if not row or not row["data"]:
            return revision != current
        changes = json.loads(row["data"])
        return any(changes.get(board, 0) > revision for board in boards)

    @staticmethod
    def _asset(row, canonical=None):
        facts = canonical if canonical is not None else row
        item = json.loads(facts["facts"])
        item.update(uid=row["uid"], offline=bool(facts["offline"]))
        if canonical is not None:
            item["aliasOf"] = canonical["uid"]
        return item

    @classmethod
    def _catalogue(cls, rows):
        items = [cls._asset(row, rows.get(row["alias_of"])) for row in rows.values()]
        fingerprints = defaultdict(list)
        for item in items:
            digest = item.get("digest") or item.get("sha256")
            if not item["offline"] and not item.get("aliasOf") and isinstance(digest, str):
                fingerprints[(item.get("tab"), digest)].append(item["uid"])
        for item in items:
            digest = item.get("digest") or item.get("sha256")
            if item["offline"] and isinstance(digest, str):
                candidates = fingerprints.get((item.get("tab"), digest))
                if candidates:
                    item["relinkCandidates"] = candidates
        return items

    def assets(self):
        """Read the most recent catalogue, including disconnected items and explicit aliases."""
        with self._connect() as db:
            rows = {row["uid"]: row for row in db.execute("SELECT * FROM assets ORDER BY rowid")}
        return self._catalogue(rows)

    def resolve(self, legacy_id):
        """Resolve an old scan key without rewriting old picks, lists or proposals."""
        with self._connect() as db:
            row = db.execute("SELECT uid FROM legacy_ids WHERE locator = ?", (legacy_id,)).fetchone()
        return row["uid"] if row else None

    def reconcile(self, items):
        """Refresh source facts while carrying stable identities across successful rescans.

        Scanner-provided native IDs must be persistent, source-scoped identifiers. A native match
        needs to be unique on both sides. A digest or a shared filename never triggers a merge.
        Without a reliable native ID, an unchanged locator is the identity anchor.
        """
        incoming = {}
        new_by_native = defaultdict(list)
        for item in items:
            locator = item["id"]
            if locator in incoming:
                continue
            source = item.get("source") or locator.partition("/")[0]
            native = item.get("native_id")
            native = native if isinstance(native, str) and native else None
            facts = dict(item)
            facts.setdefault("filename", locator.rsplit("/", 1)[-1].removeprefix("anim:"))
            facts.setdefault("locator", locator)
            incoming[locator] = (source, native, _json(facts))
            if native:
                new_by_native[(source, native)].append(locator)

        with self._connect(write=True) as db:
            existing = list(db.execute("SELECT * FROM assets WHERE alias_of IS NULL"))
            old_by_native = defaultdict(list)
            old_by_locator = defaultdict(list)
            for row in existing:
                old_by_locator[row["locator"]].append(row)
                if row["native_id"]:
                    old_by_native[(row["source"], row["native_id"])].append(row)

            matches = {}
            seen = set()
            for key, locators in new_by_native.items():
                old = old_by_native[key]
                if len(locators) == 1 and len(old) == 1:
                    matches[locators[0]] = old[0]
                    seen.add(old[0]["uid"])

            for locator, (source, native, facts) in incoming.items():
                old = matches.get(locator)
                if old is None:
                    candidates = [row for row in old_by_locator[locator]
                                  if row["uid"] not in seen and row["source"] == source
                                  and (not native or row["native_id"] in (None, native))]
                    online = [row for row in candidates if not row["offline"]]
                    candidates = online or candidates
                    if len(candidates) == 1:
                        old = candidates[0]
                if old is None:
                    uid = str(uuid4())
                    db.execute("INSERT INTO assets VALUES (?, ?, ?, ?, ?, 0, NULL)",
                               (uid, locator, source, native, facts))
                else:
                    uid = old["uid"]
                    native = native or old["native_id"]
                    if (locator, facts, native, 0) != (old["locator"], old["facts"], old["native_id"], old["offline"]):
                        db.execute("UPDATE assets SET locator = ?, native_id = ?, facts = ?, offline = 0 WHERE uid = ?",
                                   (locator, native, facts, uid))
                db.execute("INSERT OR IGNORE INTO legacy_ids VALUES (?, ?)", (locator, uid))
                seen.add(uid)

            for row in existing:
                if row["uid"] not in seen and not row["offline"]:
                    db.execute("UPDATE assets SET offline = 1 WHERE uid = ?", (row["uid"],))
            rows = {row["uid"]: row for row in db.execute("SELECT * FROM assets ORDER BY rowid")}
        return self._catalogue(rows)

    def relink(self, uid, target_uid):
        """Link an offline asset to a confirmed online asset in the same catalogue tab.

        Preserve both UUIDs. The target becomes an alias, keeping any existing board and
        collection references valid. Both UUIDs follow the same confirmed source afterward.
        """
        with self._connect(write=True) as db:
            old = db.execute("SELECT * FROM assets WHERE uid = ?", (uid,)).fetchone()
            target = db.execute("SELECT * FROM assets WHERE uid = ?", (target_uid,)).fetchone()
            if not old or old["alias_of"] or not old["offline"]:
                raise ValueError("Choose an offline asset to relink.")
            if not target or target["alias_of"] or target["offline"]:
                raise ValueError("Choose an online source asset to relink to.")
            if json.loads(old["facts"]).get("tab") != json.loads(target["facts"]).get("tab"):
                raise ValueError("Choose an online asset from the same library tab.")
            if self._has_locks(db):
                from registry import AssetLocked
                protected = db.execute("""SELECT 1 FROM hoard_revisions r
                    JOIN hoard_asset_locks l ON l.asset_id = r.asset_id
                    JOIN assets a ON a.uid = r.source_uid
                    WHERE COALESCE(a.alias_of, a.uid) IN (?, ?) LIMIT 1""", (uid, target_uid)).fetchone()
                if protected:
                    raise AssetLocked("A locked asset uses this source. Unlock it before relinking.")
            db.execute("""
                UPDATE assets SET locator = ?, source = ?, native_id = ?, facts = ?, offline = 0 WHERE uid = ?
            """, (target["locator"], target["source"], target["native_id"], target["facts"], uid))
            db.execute("UPDATE assets SET alias_of = ? WHERE uid = ? OR alias_of = ?", (uid, target_uid, target_uid))
            db.execute("UPDATE legacy_ids SET uid = ? WHERE locator = ?", (uid, target["locator"]))
            linked = db.execute("SELECT * FROM assets WHERE uid = ?", (uid,)).fetchone()
        return self._asset(linked)

    def upload(self, name, data):
        """Keep one immutable blob per SHA-256 digest and register its download suffix."""
        if not isinstance(name, str) or not isinstance(data, bytes) or not data:
            raise ValueError("Provide a file name and non-empty draft contents.")
        name = name.replace("\\", "/").rsplit("/", 1)[-1]
        ext = Path(name).suffix.lower().removeprefix(".")
        if ext not in DRAFT_EXTENSIONS | DATA_EXTENSIONS or any(ord(char) < 32 for char in name):
            raise ValueError("This draft file type is unsupported.")
        if ext in DATA_EXTENSIONS:
            try:
                document = json.loads(data.decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                raise ValueError("Shared data must be valid UTF-8 JSON.") from None
            if not isinstance(document, dict):
                raise ValueError("Shared data must be a JSON object.")
        digest = hashlib.sha256(data).hexdigest()
        filename = f"{digest}.{ext}"
        blob = self.blobs / digest
        if not blob.is_file():
            with tempfile.NamedTemporaryFile(dir=self.blobs, prefix=".upload-", delete=False) as pending:
                temporary = Path(pending.name)
                try:
                    pending.write(data)
                    pending.flush()
                    os.fsync(pending.fileno())
                    pending.close()
                    try:
                        os.link(temporary, blob)
                    except FileExistsError:
                        pass
                finally:
                    temporary.unlink(missing_ok=True)
        with self._connect(write=True) as db:
            db.execute("INSERT OR IGNORE INTO drafts VALUES (?, ?)", (filename, digest))
        result = {"url": f"/drafts/{filename}", "sha256": digest, "name": name}
        if ext == "glb":
            from model_checks import inspect
            result["modelStats"] = inspect(data)
        return result

    def draft(self, filename):
        """Resolve a registered download name to its immutable local blob path."""
        match = DRAFT_FILENAME.fullmatch(filename)
        if not match or match[2] not in DRAFT_EXTENSIONS | DATA_EXTENSIONS:
            raise FileNotFoundError(filename)
        with self._connect() as db:
            row = db.execute("SELECT digest FROM drafts WHERE filename = ?", (filename,)).fetchone()
        blob = self.blobs / match[1]
        if row is None or row["digest"] != match[1] or not blob.is_file():
            raise FileNotFoundError(filename)
        return blob
