"""Private workspace layout. Import legacy metadata without touching a project."""
import hashlib
import os
from pathlib import Path
import shutil


def workspace_root(cfg, override=None):
    if override:
        return Path(override).expanduser().resolve()
    home = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")
    key = hashlib.sha256(os.fsencode(cfg.base.resolve())).hexdigest()[:20]
    return (home / "hoard" / key).resolve()


def prepare(cfg, override=None):
    root = workspace_root(cfg, override)
    roots = [cfg.base.resolve()]
    for group in cfg.animations + cfg.libraries:
        roots.extend(p.resolve() for p in cfg.expand(group["path"]))
    if any(root == source or root.is_relative_to(source) or source.is_relative_to(root) for source in roots):
        raise ValueError("Choose a --workspace directory separate from the project and source folders.")
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    legacy = cfg.data
    cfg.data = root / "legacy"
    cfg.cache = root / "cache"
    cfg.clipdata = root / "clips"
    cfg.data.mkdir(exist_ok=True)
    # Copy only recognised legacy metadata on first launch. Never execute old commands.
    marker = root / ".migrated"
    if not marker.exists():
        for pattern in ("picks.json", "library_picks.json", "lists/*.json",
                        "proposals/*/proposal.json", "proposals/*/*.png",
                        "proposals/*/*.jpg", "proposals/*/*.jpeg",
                        "proposals/*/*.gif", "proposals/*/*.webp", "actions.json"):
            for src in legacy.glob(pattern):
                if not src.is_file() or src.is_symlink() or not src.resolve().is_relative_to(legacy.resolve()):
                    continue
                dest = (root / "quarantine" if pattern == "actions.json" else cfg.data) / src.relative_to(legacy)
                dest.parent.mkdir(parents=True, exist_ok=True)
                if not dest.exists():
                    shutil.copyfile(src, dest)
        marker.touch()
    return root
