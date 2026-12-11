"""Index of the Animations tab: every .fbx (or Unreal export .json.gz) in the config's [[animations]] sources, folders
or zips read in place so nothing is unpacked.

A clip's path is "<source id>/<path inside the source>". A file with the same name and size as one in an earlier source
is a duplicate and is left out (a Lite zip that repeats most of the full one); within a source all files stay, since
two Paragon heroes' clips can share a name and byte size.
"""
import os
import zipfile
from pathlib import Path

SKIP = {"x bot.fbx"}   # Mixamo's T-pose character, no animation
CLIP_EXT = (".fbx", ".json.gz")


def resolve(cfg):
    """{id: {label, kind, path, prefix}} for each [[animations]] entry that exists (the first glob match)."""
    found = {}
    for a in cfg.animations:
        hits = cfg.expand(a["path"])
        if not hits:
            continue
        p = hits[0]
        kind = "zip" if p.suffix.lower() == ".zip" else "dir"
        if (kind == "dir") == p.is_dir():
            found[a["id"]] = {"label": a.get("label", a["id"]), "kind": kind, "path": p, "prefix": a.get("prefix", "")}
    return found


def build_index(sources):
    files, seen = [], set()
    for sid, src in sources.items():
        entries = []
        if src["kind"] == "dir":
            for dirpath, _, names in os.walk(src["path"]):
                for n in names:
                    p = Path(dirpath) / n
                    entries.append((p.relative_to(src["path"]).as_posix(), p.stat().st_size))
        else:
            with zipfile.ZipFile(src["path"]) as z:
                for info in z.infolist():
                    if info.filename.startswith(src["prefix"]) and not info.is_dir():
                        entries.append((info.filename[len(src["prefix"]):], info.file_size))
        mine = set()
        for rel, size in sorted(entries, key=lambda e: e[0].lower()):
            name = rel.rsplit("/", 1)[-1].lower()
            if not name.endswith(CLIP_EXT) or name in SKIP or (name, size) in seen:
                continue
            mine.add((name, size))
            files.append({"path": f"{sid}/{rel}", "size": size})
        seen |= mine
    return files


def read_clip(sources, path):
    sid, _, rel = path.partition("/")
    src = sources.get(sid)
    if not src or not rel.lower().endswith(CLIP_EXT) or ".." in rel.split("/"):
        return None
    if src["kind"] == "zip":
        with zipfile.ZipFile(src["path"]) as z:
            try:
                return z.read(src["prefix"] + rel)
            except KeyError:
                return None
    target = src["path"] / rel
    return target.read_bytes() if target.is_file() else None


def delete_clips(sources, clip_paths, trash_fn, drop_empty_fn):
    """Delete animation clip files directly from the PC."""
    deleted, failed = [], []
    freed = 0
    for path in clip_paths:
        sid, _, rel = path.partition("/")
        src = sources.get(sid)
        if not src or not rel or ".." in rel.split("/"):
            failed.append({"path": path, "error": "invalid clip path"})
            continue
        if src["kind"] == "zip":
            failed.append({"path": path, "error": "clip is inside a zip archive"})
            continue
        target = src["path"] / rel
        if not target.is_file():
            failed.append({"path": path, "error": "file missing on disk"})
            continue
        try:
            freed += trash_fn(target)
            drop_empty_fn(target.parent, src["path"])
            deleted.append(path)
        except OSError as e:
            failed.append({"path": path, "error": str(e)})
    return {"deleted": deleted, "failed": failed, "freed_bytes": freed}


def delete_folder(sources, sid, prefix, trash_fn, drop_empty_fn):
    """Delete a subfolder (e.g. a hero or category folder) inside an animation source directly from the PC."""
    src = sources.get(sid)
    if not src or src["kind"] == "zip":
        return {"error": "cannot delete folder in this source"}
    prefix = (prefix or "").strip("/")
    if not prefix or ".." in Path(prefix).parts:
        return {"error": "pick a subfolder to delete"}
    target = src["path"] / prefix
    if not target.is_dir():
        return {"error": "folder not found"}
    try:
        freed = trash_fn(target)
        drop_empty_fn(target.parent, src["path"])
        return {"deleted": str(target), "freed_bytes": freed}
    except OSError as e:
        return {"error": str(e)}
