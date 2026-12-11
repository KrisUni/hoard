"""Delete and move, queued from the page into <data>/actions.json and carried out by whoever owns the file:

  exec "files"    loose images and meshes: the server, when the user presses Apply in the page. A file is only touched
                  after no reference file ([actions] reference_files, e.g. every .blend) names it; delete goes to the
                  desktop Trash (gio trash), move stays inside the same library.
  exec "unreal"   project .uasset files: executors/unreal_actions.py inside the open editor (reference check, rename
                  with redirectors and fix-up, delete only when nothing refers to the asset). Never by moving files.
  exec "blender"  Blender kit assets: executors/blender_run.py, headless Blender on the kit's .blend, after a backup.
  no exec         Fab downloads and zips are read-only; the request is refused.

An action: {"n", "op": "delete" | "move", "id", "name", "exec", "dest", "status": "pending" | "done" | "refused" |
"failed", "result", "at"}. Executors only take "pending" actions, write the outcome back, and leave the rest alone.
"""
import json
import os
import shutil
import subprocess
import threading
import time
from collections import defaultdict
from pathlib import Path

_lock = threading.Lock()
ZSTD, GZIP = b"\x28\xb5\x2f\xfd", b"\x1f\x8b"


def load(cfg):
    try:
        return json.loads(cfg.file("actions.json").read_text())
    except (OSError, ValueError):
        return []


def save(cfg, actions):
    p = cfg.file("actions.json")
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(actions, indent=1))
    tmp.replace(p)


def queue(cfg, lib, requests):
    """requests: [{"op", "id", "dest"}]. Each becomes a pending action, or a refused one saying why."""
    with _lock:
        actions = load(cfg)
        n = max([a["n"] for a in actions] + [0])
        added = []
        for r in requests:
            item = lib.find(r.get("id", ""))
            n += 1
            a = {"n": n, "op": r.get("op"), "id": r.get("id"), "name": item["name"] if item else r.get("id"),
                 "exec": item.get("exec") if item else None, "dest": (r.get("dest") or "").strip().strip("/"),
                 "status": "pending", "result": "", "at": time.strftime("%Y-%m-%d %H:%M")}
            if item and item.get("ue"):
                a["ue"] = item["ue"]
            why = None
            if a["op"] not in ("delete", "move"):
                why = "unknown operation"
            elif not item:
                why = "not in the library any more"
            elif not a["exec"]:
                why = "read-only source (Fab download or zip): import it into the project first"
            elif a["op"] == "move" and not a["dest"]:
                why = "no destination folder"
            elif a["op"] == "move" and a["exec"] == "blender":
                why = "Blender kit assets move between catalogs in Blender, not here"
            elif any(x["id"] == a["id"] and x["status"] == "pending" for x in actions):
                why = "already queued"
            if why:
                a["status"], a["result"] = "refused", why
            actions.append(a)
            added.append(a)
        save(cfg, actions)
        return added


def update(cfg, n, **fields):
    with _lock:
        actions = load(cfg)
        for a in actions:
            if a["n"] == n:
                a.update(fields)
        save(cfg, actions)


def cancel(cfg, numbers):
    with _lock:
        actions = [a for a in load(cfg) if not (a["n"] in numbers and a["status"] == "pending")]
        save(cfg, actions)


def clear_finished(cfg):
    with _lock:
        save(cfg, [a for a in load(cfg) if a["status"] == "pending"])


def _open_blend(f):
    """A reader over the file's uncompressed bytes: Blender saves .blend files zstd- (or, older, gzip-) compressed."""
    with open(f, "rb") as fh:
        head = fh.read(4)
    if head == ZSTD:
        from compression import zstd          # Python 3.14+
        return zstd.open(f, "rb")
    if head.startswith(GZIP):
        import gzip
        return gzip.open(f, "rb")
    return open(f, "rb")


def references(cfg, path):
    """Reference files that name this file (by its file name), plus those that couldn't be read."""
    name = path.name.encode()
    hits, unknown = [], []
    for pattern in cfg.reference_files:
        for f in cfg.expand(pattern):
            if not f.is_file() or f.resolve() == path.resolve():
                continue
            try:
                with _open_blend(f) as fh:
                    tail = b""
                    while chunk := fh.read(1 << 22):
                        if name in tail + chunk:
                            hits.append(f)
                            break
                        tail = chunk[-len(name):]
            except (OSError, ImportError, EOFError) as e:
                unknown.append(f)
                print(f"reference check could not read {f}: {e}", flush=True)
    return hits, unknown


def _short(cfg, paths):
    home = str(Path.home())
    out = ["~" + str(p)[len(home):] if str(p).startswith(home) else str(p) for p in paths[:4]]
    return ", ".join(out) + (f" and {len(paths) - 4} more" if len(paths) > 4 else "")


def _drop_empty(folder, root):
    cur = Path(folder)
    stop = Path(root).resolve()
    while cur.resolve() != stop and cur.is_dir():
        try:
            if any(cur.iterdir()):
                break
            cur.rmdir()
            cur = cur.parent
        except OSError:
            break


def _path_size(p):
    p = Path(p)
    if p.is_file() or p.is_symlink():
        try:
            return p.stat().st_size
        except OSError:
            return 0
    total = 0
    for root, _, files in os.walk(p):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return total


def trash_path(path):
    """Move file or directory to desktop Trash (gio trash), falling back to direct removal. Returns freed bytes."""
    p = Path(path)
    if not p.exists() and not p.is_symlink():
        return 0
    sz = _path_size(p)
    try:
        r = subprocess.run(["gio", "trash", str(p)], capture_output=True, text=True, timeout=60)
        if r.returncode == 0 and not p.exists():
            return sz
    except (OSError, subprocess.SubprocessError):
        pass
    if p.is_dir() and not p.is_symlink():
        shutil.rmtree(p)
    else:
        p.unlink(missing_ok=True)
    return sz


def delete_items(cfg, lib, ids):
    """Delete library items directly from the PC (files, Unreal .uasset + sidecars, Fab packs, Blender kit assets)."""
    deleted, failed = [], []
    freed = 0
    blender_jobs = defaultdict(list)   # blend_path -> [(item_id, name, preview_path, root)]

    for item_id in ids:
        item = lib.find(item_id)
        if not item:
            failed.append({"id": item_id, "error": "not found"})
            continue
        kind, path = lib.path_of(item_id)
        if kind == "zip":
            failed.append({"id": item_id, "name": item["name"], "error": "inside a zip archive"})
            continue
        if not path or not path.exists():
            failed.append({"id": item_id, "name": item["name"], "error": "file missing on disk"})
            continue
        sid = item_id.split("/", 1)[0]
        _, root = lib.roots[sid]
        if kind == "kits" and item.get("blend"):
            blend_path = root / item["blend"]
            blender_jobs[blend_path].append((item_id, item["name"], path, root))
            continue
        try:
            if kind == "ue":
                # Delete .uasset plus any .uexp / .ubulk sidecars
                stem = path.with_suffix("")
                targets = [path] + [stem.with_suffix(ext) for ext in (".uexp", ".ubulk") if stem.with_suffix(ext).exists()]
                for t in targets:
                    freed += trash_path(t)
            else:
                freed += trash_path(path)
            _drop_empty(path.parent, root)
            deleted.append({"id": item_id, "name": item["name"]})
        except OSError as e:
            failed.append({"id": item_id, "name": item["name"], "error": str(e)})

    # Batch Blender kit deletions (one headless Blender call per .blend file)
    if blender_jobs:
        blender_cfg = getattr(cfg, "blender", "blender") or "blender"
        blender_bin = shutil.which(blender_cfg) or (str(Path(blender_cfg).expanduser()) if Path(blender_cfg).expanduser().exists() else None)
        script = Path(__file__).resolve().parent / "executors" / "blender_actions.py"
        for blend_path, entries in blender_jobs.items():
            names = [e[1] for e in entries]
            ok_blend = False
            err_msg = ""
            if blender_bin and blend_path.exists():
                try:
                    cmd = [blender_bin, "-b", str(blend_path), "--factory-startup",
                           "-P", str(script), "--", json.dumps({"names": names, "apply": True})]
                    r = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
                    ok_blend = (r.returncode == 0 and "LIBRESULT " in r.stdout)
                    if not ok_blend:
                        err_msg = (r.stderr or r.stdout or "blender failed")[-200:].strip()
                except (OSError, subprocess.SubprocessError) as e:
                    err_msg = str(e)
            else:
                err_msg = "blender binary or .blend not found"
            for item_id, name, prev_path, root in entries:
                if ok_blend:
                    try:
                        freed += trash_path(prev_path)
                        _drop_empty(prev_path.parent, root)
                    except OSError:
                        pass
                    deleted.append({"id": item_id, "name": name})
                else:
                    failed.append({"id": item_id, "name": name, "error": err_msg})

    if deleted:
        lib.scan()
    return {"deleted": deleted, "failed": failed, "freed_bytes": freed}


def delete_folder(cfg, lib, source_id, prefix=""):
    """Delete an entire folder (or whole Fab pack when source_id starts with 'fab-' and prefix is empty) from the PC."""
    if source_id not in lib.roots:
        return {"error": "unknown source"}
    kind, root = lib.roots[source_id]
    if kind == "zip":
        return {"error": "cannot delete folder inside zip"}
    prefix = (prefix or "").strip("/")
    if ".." in Path(prefix).parts:
        return {"error": "invalid folder path"}
    is_project = lib.opts.get(source_id, (None, None, {}))[2].get("project", False)
    if not prefix:
        if source_id.startswith("fab-"):
            # For Fab UE packs, root is <Pack>/Content -> delete the whole <Pack> directory!
            target = root.parent if root.name == "Content" else root
        elif is_project or kind == "kits":
            return {"error": "refusing to delete entire project or kit root; pick a subfolder"}
        else:
            return {"error": "pick a subfolder to delete"}
    else:
        target = root / prefix
    if not target.exists() or not target.is_dir():
        return {"error": "folder not found on disk"}
    try:
        freed = trash_path(target)
        if prefix:
            _drop_empty(target.parent, root)
        lib.scan()
        return {"deleted": str(target), "freed_bytes": freed}
    except OSError as e:
        return {"error": str(e)}


def apply_files(cfg, lib):
    """Carry out the pending "files" actions. Returns the actions it touched."""
    done = []
    for a in [x for x in load(cfg) if x["status"] == "pending" and x["exec"] == "files"]:
        kind, path = lib.path_of(a["id"])
        if kind not in ("files", "kits") or path is None:
            update(cfg, a["n"], status="failed", result="file not found")
            continue
        hits, unknown = references(cfg, path)
        if hits:
            update(cfg, a["n"], status="refused", result="still used by " + _short(cfg, hits))
            continue
        if unknown:
            update(cfg, a["n"], status="refused", result="couldn't read " + _short(cfg, unknown) + " to check")
            continue
        try:
            if a["op"] == "delete":
                r = subprocess.run(["gio", "trash", str(path)], capture_output=True, text=True, timeout=60)
                if r.returncode:
                    raise OSError(r.stderr.strip() or "gio trash failed")
                _drop_empty(path.parent, lib.roots[a["id"].split("/", 1)[0]][1])
                update(cfg, a["n"], status="done", result="moved to the Trash")
            else:
                root = lib.roots[a["id"].split("/", 1)[0]][1]
                dest_dir = root / a["dest"]
                if ".." in Path(a["dest"]).parts:
                    raise OSError("destination leaves the library")
                target = dest_dir / path.name
                if target.exists():
                    raise OSError(f"{os.path.relpath(target, root)} already exists")
                dest_dir.mkdir(parents=True, exist_ok=True)
                os.rename(path, target)
                _drop_empty(path.parent, root)
                update(cfg, a["n"], status="done", result="moved to " + os.path.relpath(target, root))
        except OSError as e:
            update(cfg, a["n"], status="failed", result=str(e))
        done.append(a["n"])
    if done:
        lib.scan()
    return done
