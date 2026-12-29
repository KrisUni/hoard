"""Export and restore Hoard metadata and retained work, or audit legacy links.

Stop the local server and any worker before exporting a workspace. This keeps the
separate job files and retained workspace database at the same point in time.

    python workspace_backup.py --workspace HOARD_DIR export backup.zip
    python workspace_backup.py --workspace HOARD_DIR snapshot BACKUP_STORE
    python workspace_backup.py --workspace NEW_HOARD_DIR restore backup.zip
    python workspace_backup.py --workspace HOARD_DIR audit --legacy-data OLD_DATA_DIR

Restore creates a new directory. It never writes to the original workspace or source
roots. Audit reports mappings and unresolved links without updating the old files.
"""

import argparse
from contextlib import ExitStack, closing
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import sqlite3
import stat
import tempfile
import zipfile
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile

from workspace import DATA_EXTENSIONS, DRAFT_EXTENSIONS, DRAFT_FILENAME, Workspace

DATABASE = "workspace.sqlite3"
MANIFEST = "manifest.json"
DIGEST = re.compile(r"[0-9a-f]{64}")
RETAINED_FOLDERS = {"jobs", "legacy", "quarantine", "clips"}
MIGRATION_MARKER = ".migrated"
CHUNK = 1024 * 1024


def _database(path):
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)


def _workspace_digests(path):
    with closing(_database(path)) as db:
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("The archived database failed SQLite's integrity check.")
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("The archived workspace database has broken references.")
        for table in ("documents", "assets", "legacy_ids"):
            db.execute(f"SELECT 1 FROM {table} LIMIT 1")
        digests = set()
        for filename, digest in db.execute("SELECT filename, digest FROM drafts"):
            match = DRAFT_FILENAME.fullmatch(filename)
            if not match or match[1] != digest or match[2] not in DRAFT_EXTENSIONS | DATA_EXTENSIONS:
                raise ValueError("The archived workspace has an invalid draft reference.")
            digests.add(digest)
    return digests


def _snapshot(source, target):
    with closing(_database(source)) as live, closing(sqlite3.connect(target)) as copy:
        live.backup(copy)
        copy.execute("PRAGMA journal_mode = DELETE")


def _allowed(name):
    parts = name.split("/")
    if any(not p or p in (".", "..") or "\\" in p or ":" in p or any(ord(c) < 32 for c in p) for p in parts):
        return False
    if name in (DATABASE, MIGRATION_MARKER):
        return True
    if parts[0] == "drafts":
        return len(parts) == 2 and bool(DIGEST.fullmatch(parts[1]))
    return len(parts) > 1 and parts[0] in RETAINED_FOLDERS


def _copy_hash(source, target):
    digest = hashlib.sha256()
    count = 0
    while block := source.read(CHUNK):
        target.write(block)
        digest.update(block)
        count += len(block)
    return {"sha256": digest.hexdigest(), "bytes": count}


def _retained_paths(root):
    marker = root / MIGRATION_MARKER
    if marker.is_file() or marker.is_symlink():
        yield marker
    for folder in sorted(RETAINED_FOLDERS):
        retained = root / folder
        if retained.is_symlink():
            raise ValueError(f"Workspace storage must be a local directory: {folder}")
        for path in sorted(retained.rglob("*")):
            if path.is_symlink():
                raise ValueError(f"Workspace storage contains a symlink: {path.relative_to(root)}")
            if path.is_file() and not path.name.endswith(("-wal", "-shm", "-journal", ".tmp")):
                yield path



# Portable copies are snapshots of saved work. Routing and pending actions are machine-local.
TRANSFER_LIMIT = 512 * 1024**2


def _identity(db):
    payload = [(key,json.loads(data)) for key,data in db.execute(
        "SELECT key,data FROM documents WHERE key IN ('boards','library','proposals') ORDER BY key")]
    for key,doc in payload:
        if key == "boards":
            for board in doc.get("boards",[]):
                board.pop("control",None)
                board.pop("flow",None)
    return hashlib.sha256(json.dumps(payload,sort_keys=True).encode()).hexdigest()


def _prepare_copy(path, jobs=False):
    with closing(sqlite3.connect(path)) as db:
        db.execute("PRAGMA secure_delete=ON")
        if jobs:
            db.execute("DELETE FROM gate_commands")
            db.execute("DROP TABLE IF EXISTS companion_feedback")
            for key,raw in db.execute("SELECT id,data FROM jobs").fetchall():
                job = json.loads(raw)
                if job["status"] not in ("ready","failed","cancelled","stopped"):
                    raise ValueError("Finish or cancel outstanding jobs before taking a copy.")
                job.update(bridgeKey=None,_worker=None,_pair=None)
                for field in ("_targetWorker", "_session", "_folder", "_runtime", "_resumeSession"):
                    job.pop(field, None)
                db.execute("UPDATE jobs SET data=? WHERE id=?", (json.dumps(job), key))
        else:
            db.execute("CREATE TABLE IF NOT EXISTS transfer_history (digest TEXT PRIMARY KEY)")
            db.execute("INSERT OR IGNORE INTO transfer_history VALUES (?)",(_identity(db),))
            row = db.execute("SELECT data FROM documents WHERE key='boards'").fetchone()
            if row:
                document = json.loads(row[0])
                for board in document.get("boards",[]):
                    if board.get("flow"):
                        raise ValueError("Stop the gate run before taking a copy.")
                    if board.get("control"):
                        board.pop("control", None)
                db.execute("UPDATE documents SET data=? WHERE key='boards'",(json.dumps(document),))
        db.commit()
        db.execute("VACUUM")


def bring_back(root, archive):
    from uuid import uuid4
    root, archive = Path(root), Path(archive)
    try:
        with ZipFile(archive) as bundle:
            entries = bundle.infolist()
            if len(entries)>50000 or sum(item.file_size for item in entries)>2*1024**3:
                raise ValueError("Use the offline restore command for workspaces above 2 GiB.")
            if bundle.getinfo(MANIFEST).file_size>8*1024**2:
                raise ValueError("This transfer manifest is too large.")
        with tempfile.TemporaryDirectory(dir=root.parent) as temp:
            path = Path(temp)/"copy"
            restore_workspace(path,archive)
            with closing(_database(root/DATABASE)) as current, closing(_database(path/DATABASE)) as incoming:
                incoming.execute("PRAGMA trusted_schema=OFF")
                if not incoming.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='transfer_history'").fetchone():
                    raise ValueError("Use a ZIP created with Take with me.")
                old,new = _identity(current),_identity(incoming)
                history = {d for d, in incoming.execute("SELECT digest FROM transfer_history")}
                if new not in history:
                    raise ValueError("The transferred board has changed since export.")
                row = incoming.execute("SELECT data FROM documents WHERE key='boards'").fetchone()
                if row and any(b.get("control") or b.get("flow") for b in json.loads(row[0]).get("boards",[])):
                    raise ValueError("Transferred boards cannot include active runs or pairings.")
            destination = root.parent / ("Hoard-copy-"+uuid4().hex[:12])
            destination.mkdir()
            os.replace(path,destination)
            return dict(workspace=str(destination),diverged=old not in history,identical=old==new)
    except (BadZipFile, KeyError) as error:
        raise ValueError("Choose a valid Hoard transfer ZIP.") from error



def export_workspace(root, archive, *, portable=False):
    root, archive = Path(root), Path(archive)
    database = root / DATABASE
    if not database.is_file() or database.is_symlink() or (root / "drafts").is_symlink():
        raise ValueError("Choose an existing Hoard workspace with local SQLite and draft storage.")
    if archive.exists() or archive.is_symlink():
        raise FileExistsError(archive)
    retained_files = list(_retained_paths(root))
    with tempfile.TemporaryDirectory(dir=archive.parent, prefix=".hoard-backup-") as temporary:
        staging = Path(temporary)
        snapshot = staging / DATABASE
        _snapshot(database, snapshot)
        if portable:
            _prepare_copy(snapshot)
        draft_files = [root / "drafts" / digest for digest in sorted(_workspace_digests(snapshot))]
        output = staging / "backup.zip"
        entries = {}
        with ZipFile(output, "w", compression=ZIP_DEFLATED) as bundle:
            files = [(snapshot, DATABASE)]
            files.extend((path, path.relative_to(root).as_posix()) for path in draft_files + retained_files)
            for path, name in files:
                if not _allowed(name) or not path.is_file() or path.is_symlink():
                    raise ValueError(f"Missing or invalid workspace file: {name}")
                if name.startswith("jobs/") and path.suffix in (".sqlite3", ".sqlite", ".db"):
                    job_snapshot = staging / "job-snapshot.sqlite3"
                    _snapshot(path, job_snapshot)
                    if portable and name == "jobs/jobs.sqlite3":
                        _prepare_copy(job_snapshot, jobs=True)
                    path = job_snapshot
                with path.open("rb") as source, bundle.open(name, "w", force_zip64=True) as target:
                    entries[name] = _copy_hash(source, target)
                if name.startswith("drafts/") and entries[name]["sha256"] != path.name:
                    raise ValueError(f"Draft content does not match its stored hash: {name}")
            if portable and (len(entries)>=50000 or sum(item["bytes"] for item in entries.values())>2*1024**3-8*1024**2):
                raise ValueError("Use the offline backup command for larger workspaces.")
            bundle.writestr(MANIFEST, json.dumps({"version": 1, "files": entries}, sort_keys=True))
        os.link(output, archive)
    return {"archive": str(archive), "files": len(entries)}


def _file_state(root):
    paths = [root / DATABASE, *_retained_paths(root)]
    state = {}
    for path in paths:
        info = path.stat()
        state[path] = (info.st_ino, info.st_size, info.st_mtime_ns)
    return state


def _publish(source, target, digest):
    """Publish immutable bytes without ever replacing a previous restore point."""
    if target.is_symlink():
        raise ValueError(f"Unexpected symlink in backup: {target}")
    if not target.exists():
        with tempfile.TemporaryDirectory(dir=target.parent, prefix=".pending-") as folder:
            temp = Path(folder) / "copy"
            with source.open("rb") as src, temp.open("xb") as dest:
                copied = _copy_hash(src, dest)
                dest.flush()
                os.fsync(dest.fileno())
            if copied["sha256"] != digest:
                raise ValueError(f"Source changed while backing up: {source}")
            try:
                os.link(temp, target)
                return True
            except FileExistsError:
                pass
    if not target.is_file() or target.is_symlink() or _digest(target) != digest:
        raise ValueError(f"Damaged backup object: {target.name}")
    return False


def _digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def snapshot_workspace(root, store):
    """An offline restore point references a complete inventory of shared objects."""
    root, store = Path(root).resolve(), Path(store).resolve()
    if store.is_relative_to(root) or root.is_relative_to(store):
        raise ValueError("Keep the backup store separate from the workspace.")
    database = root / DATABASE
    if not database.is_file() or database.is_symlink() or (root / "drafts").is_symlink():
        raise ValueError("Choose an existing Hoard workspace with local SQLite and draft storage.")
    objects = store / "objects"
    if objects.is_symlink():
        raise ValueError("Use a local backup object directory.")
    store.mkdir(mode=0o700, parents=True, exist_ok=True)
    objects.mkdir(mode=0o700, exist_ok=True)
    entries = {}
    added = 0
    before = _file_state(root)
    with tempfile.TemporaryDirectory(dir=store, prefix=".snapshot-") as folder, ExitStack() as stack:
        # Watch for concurrent SQLite commits, including commits still in a WAL.
        databases = {}
        for path in before:
            if path == database or (path.is_relative_to(root / "jobs") and
                                    path.suffix in (".sqlite3", ".sqlite", ".db")):
                conn = stack.enter_context(closing(_database(path)))
                databases[path] = (conn, conn.execute("PRAGMA data_version").fetchone()[0])
        files = list(before)
        for path in files:
            name = path.relative_to(root).as_posix()
            if not _allowed(name) or path.is_symlink() or not path.is_file():
                raise ValueError(f"Missing or invalid workspace file: {name}")
            source = path
            if path in databases:
                source = Path(folder) / f"db-{len(entries)}"
                _snapshot(path, source)
                if path == database:
                    files.extend(root / "drafts" / d for d in sorted(_workspace_digests(source)))
                else:
                    with closing(_database(source)) as db:
                        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                            raise ValueError(f"Invalid database: {name}")
            digest = _digest(source)
            if name.startswith("drafts/") and digest != path.name:
                raise ValueError(f"Draft content does not match its stored hash: {name}")
            length = source.stat().st_size
            if _publish(source, objects / digest, digest):
                added += length
            entries[name] = {"sha256": digest, "bytes": length}
        if before != _file_state(root) or any(db.execute("PRAGMA data_version").fetchone()[0] != version
                                              for db, version in databases.values()):
            raise ValueError("Workspace changed during backup. Stop Hoard and retry.")
        manifest = Path(folder) / MANIFEST
        manifest.write_text(json.dumps({"version": 2, "files": entries}, sort_keys=True), encoding="utf-8")
        checksum = _digest(manifest)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S.%fZ")
        point = store / f"{stamp}-{checksum}.json"
        _publish(manifest, point, checksum)
    return {"snapshot": str(point), "files": len(entries), "addedBytes": added}


def _restore_snapshot(staging, archive):
    if archive.is_symlink() or not archive.name.endswith(f"-{_digest(archive)}.json"):
        raise ValueError("Incorrect snapshot manifest checksum.")
    manifest = json.loads(archive.read_bytes())
    files = manifest.get("files") if isinstance(manifest, dict) and manifest.get("version") == 2 else None
    if not isinstance(files, dict) or DATABASE not in files:
        raise ValueError("Invalid snapshot inventory.")
    objects = archive.parent / "objects"
    for name, info in files.items():
        digest = info.get("sha256") if isinstance(info, dict) else None
        if not _allowed(name) or not isinstance(digest, str) or not DIGEST.fullmatch(digest):
            raise ValueError(f"Invalid snapshot entry: {name}")
        blob = objects / digest
        if objects.is_symlink() or blob.is_symlink() or not blob.is_file():
            raise ValueError(f"Missing or invalid backup object for {name}")
        target = staging / name
        target.parent.mkdir(parents=True, exist_ok=True)
        with blob.open("rb") as source, target.open("xb") as output:
            copied = _copy_hash(source, output)
        if copied != info or (name.startswith("drafts/") and digest != target.name):
            raise ValueError(f"Incorrect snapshot content: {name}")
    return files


def restore_workspace(root, archive):
    root, archive = Path(root), Path(archive)
    if root.exists() or root.is_symlink():
        raise FileExistsError("Restore requires a new workspace directory.")
    with tempfile.TemporaryDirectory(dir=root.parent, prefix=".hoard-restore-") as temporary:
        staging = Path(temporary) / "workspace"
        staging.mkdir()
        if archive.suffix == ".json" and not zipfile.is_zipfile(archive):
            files = _restore_snapshot(staging, archive)
        else:
            with ZipFile(archive) as bundle:
                members = bundle.infolist()
                names = [entry.filename for entry in members]
                if len(names) != len(set(names)) or MANIFEST not in names or DATABASE not in names:
                    raise ValueError("The archive has missing or repeated workspace entries.")
                for entry in members:
                    if entry.filename != MANIFEST and not _allowed(entry.filename):
                        raise ValueError(f"Invalid workspace archive path: {entry.filename}")
                    if entry.is_dir() or stat.S_ISLNK(entry.external_attr >> 16) or entry.flag_bits & 1:
                        raise ValueError(f"Invalid workspace archive entry: {entry.filename}")
                manifest = json.loads(bundle.read(MANIFEST))
                if not isinstance(manifest, dict) or manifest.get("version") != 1:
                    raise ValueError("Unsupported workspace archive version.")
                files = manifest.get("files")
                if not isinstance(files, dict) or files.keys() != set(names) - {MANIFEST}:
                    raise ValueError("The archive manifest does not match its files.")
                for entry in members:
                    name = entry.filename
                    if name == MANIFEST:
                        continue
                    if not isinstance(files[name], dict) or files[name].get("bytes") != entry.file_size:
                        raise ValueError(f"Incorrect archived size: {name}")
                    target = staging.joinpath(*PurePosixPath(name).parts)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with bundle.open(entry) as source, target.open("xb") as output:
                        copied = _copy_hash(source, output)
                    if copied != files[name] or (name.startswith("drafts/") and copied["sha256"] != target.name):
                        raise ValueError(f"Incorrect archived digest: {name}")
        if {f"drafts/{digest}" for digest in _workspace_digests(staging / DATABASE)} != {
            name for name in files if name.startswith("drafts/")
        }:
            raise ValueError("The workspace database does not match the retained drafts.")
        (staging / "drafts").mkdir(exist_ok=True)
        root.mkdir()
        try:
            os.replace(staging, root)
        except OSError:
            root.rmdir()
            raise
    return {"workspace": str(root), "files": len(files)}


def _list(value, where):
    if not isinstance(value, list):
        raise ValueError(f"Expected a list at {where}.")
    return value


def _object(value, where):
    if not isinstance(value, dict):
        raise ValueError(f"Expected an object at {where}.")
    return value


def _references(data, name):
    if name in ("picks.json", "library_picks.json"):
        animation = name == "picks.json"
        field = "path" if animation else "id"
        for index, pick in enumerate(_list(data, "root")):
            yield f"[{index}].{field}", _object(pick, f"[{index}]").get(field), animation
    elif name.startswith("lists/"):
        data = _object(data, "root")
        for key in ("clips", "items"):
            for index, entry in enumerate(_list(data.get(key, []), key)):
                where = f"{key}[{index}]"
                row = _object(entry, where)
                yield f"{where}.path", row.get("path"), key == "clips"
                if key == "items" and row.get("thumbId"):
                    yield f"{where}.thumbId", row["thumbId"], False
    else:
        data = _object(data, "root")
        for index, option in enumerate(_list(data.get("options", []), "options")):
            where = f"options[{index}]"
            for member, identity in enumerate(_list(_object(option, where).get("items", []), f"{where}.items")):
                yield f"{where}.items[{member}]", identity, False


def audit_workspace(root, legacy_data):
    workspace = Workspace(root, read_only=True)
    legacy_data = Path(legacy_data)
    if not legacy_data.is_dir():
        raise FileNotFoundError(legacy_data)
    paths = [legacy_data / name for name in ("picks.json", "library_picks.json") if (legacy_data / name).is_file()]
    paths += sorted((legacy_data / "lists").glob("*.json"))
    paths += sorted((legacy_data / "proposals").glob("*/proposal.json"))
    refs, errors, cache = [], [], {}
    for path in paths:
        name = path.relative_to(legacy_data).as_posix()
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            for field, legacy_id, animation in _references(data, name):
                if not isinstance(legacy_id, str) or not legacy_id:
                    errors.append({"file": name, "field": field, "error": "Expected a non-empty legacy ID."})
                    continue
                locator = f"anim:{legacy_id}" if animation else legacy_id
                if locator not in cache:
                    cache[locator] = workspace.resolve(locator)
                refs.append({"file": name, "field": field, "legacy_id": legacy_id, "uid": cache[locator]})
        except (OSError, ValueError) as error:
            errors.append({"file": name, "error": str(error)})
    unresolved = [link for link in refs if link["uid"] is None]
    return {"files": len(paths), "references": len(refs), "resolved": len(refs) - len(unresolved),
            "unresolved": unresolved, "mappings": [link for link in refs if link["uid"] is not None], "errors": errors}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--workspace", required=True, type=Path)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("export").add_argument("archive", type=Path)
    commands.add_parser("snapshot").add_argument("store", type=Path)
    commands.add_parser("restore").add_argument("archive", type=Path)
    commands.add_parser("audit").add_argument("--legacy-data", required=True, type=Path)
    args = parser.parse_args()
    try:
        if args.command == "export":
            result = export_workspace(args.workspace, args.archive)
        elif args.command == "snapshot":
            result = snapshot_workspace(args.workspace, args.store)
        elif args.command == "restore":
            result = restore_workspace(args.workspace, args.archive)
        else:
            result = audit_workspace(args.workspace, args.legacy_data)
    except (OSError, ValueError, sqlite3.Error, BadZipFile) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
