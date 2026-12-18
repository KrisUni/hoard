"""Git-backed isolated review. Run python review_tools/stage.py --help."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import tempfile


def fail(message):
    raise ValueError(message)


def git(root, *args, env=None, binary=False):
    result = subprocess.run(
        ["git", "-c", "core.hooksPath=" + os.devnull, "-C", str(root), *args],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, check=False,
    )
    if result.returncode:
        fail(result.stderr.decode(errors="replace").strip() or "Git command failed")
    return result.stdout if binary else result.stdout.decode().strip()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(data):
    return (json.dumps(data, sort_keys=True, indent=2) + "\n").encode()


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, data):
    path.write_bytes(encode(data))


def relative(name):
    p = PurePosixPath(name)
    if not name or p.is_absolute() or "\\" in name or ":" in name or any(
        part in (".", "..", ".git") for part in name.split("/")
    ) or str(p) != name:
        fail("Unsafe project path: " + name)
    return name


def inside(path, parent):
    return path == parent or parent in path.parents


def clean_repo(path):
    path = path.resolve()
    if Path(git(path, "rev-parse", "--show-toplevel")).resolve() != path:
        fail("Supply the repository root")
    if git(path, "status", "--porcelain", "--untracked-files=all"):
        fail("Repository must have a clean working tree")
    entries = git(path, "ls-files", "--stage", "-z", binary=True).split(b"\0")
    for entry in filter(None, entries):
        mode = entry.split(b" ", 1)[0]
        if mode not in (b"100644", b"100755"):
            fail("Symlinks and submodules are unsupported")
    return git(path, "rev-parse", "HEAD")


def clone(source, dest, revision):
    if dest.exists():
        fail("Destination must not exist")
    git(source, "clone", "--no-local", "--no-checkout", "--", str(source), str(dest))
    git(dest, "remote", "remove", "origin")
    git(dest, "checkout", "--detach", revision)
    if clean_repo(dest) != revision:
        fail("Clone revision mismatch")


def file_hash(root, name):
    p = root / relative(name)
    if p.is_symlink() or not p.is_file() or not inside(p.resolve(), root.resolve()):
        fail("Missing or unsafe file: " + name)
    h = hashlib.sha256()
    with p.open("rb") as stream:
        first = stream.read(1024 * 1024)
        if first.startswith(b"version https://git-lfs.github.com/spec/v1"):
            fail("Git LFS pointer requires a fully hydrated versioned checkout: " + name)
        h.update(first)
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def check_pointer(root, name):
    with (root / relative(name)).open("rb") as stream:
        if stream.read(128).startswith(b"version https://git-lfs.github.com/spec/v1"):
            fail("Git LFS pointer cannot be staged: " + name)


def prepare(source, dest, scope):
    source, dest = source.resolve(), dest.resolve()
    if inside(dest, source) or inside(source, dest):
        fail("Stage must be separate from source")
    revision = clean_repo(source)
    allowed = sorted(set(relative(n) for n in scope["editable"]))
    deps = sorted(set(relative(n) for n in scope["dependencies"]))
    if not allowed or set(allowed) & set(deps):
        fail("Editable paths must be nonempty and separate from locked dependencies")
    tracked = set(git(source, "ls-files", "-z", binary=True).decode().split("\0")) - {""}
    if not set(deps) <= tracked:
        fail("Dependencies must be tracked")
    # New editable files may be absent from the base.
    base = {n: file_hash(source, n) if n in tracked else None for n in allowed}
    # A clone of a pointer-only checkout cannot provide a usable project.
    for name in tracked:
        check_pointer(source, name)
    locks = {n: file_hash(source, n) for n in deps}
    dest.mkdir(parents=True, exist_ok=False)
    clone(source, dest / "project", revision)
    for name in tracked:
        check_pointer(dest / "project", name)
    for name, expected in {**base, **locks}.items():
        if expected is not None and file_hash(dest / "project", name) != expected:
            fail("Clone content differs from source: " + name)
    write(dest / "stage.json", {"revision": revision, "editable": base, "dependencies": locks})


def review(stage):
    meta = read(stage / "stage.json")
    project = stage / "project"
    if git(project, "rev-parse", "HEAD") != meta["revision"]:
        fail("Stage HEAD changed")
    for name, expected in meta["dependencies"].items():
        if file_hash(project, name) != expected:
            fail("Locked dependency changed: " + name)
    ignored = set(git(project, "ls-files", "--others", "--ignored", "--exclude-standard", "-z", binary=True).decode().split("\0"))
    if ignored & set(meta["editable"]):
        fail("Editable paths are ignored: " + ", ".join(sorted(ignored & set(meta["editable"]))))
    # Temporary index leaves the worker's index untouched.
    with tempfile.TemporaryDirectory() as tmp:
        env = dict(os.environ, GIT_INDEX_FILE=str(Path(tmp) / "index"))
        git(project, "read-tree", meta["revision"], env=env)
        git(project, "add", "-A", "--", ".", env=env)
        raw = git(project, "diff", "--cached", "--no-renames", "--name-only", "-z", meta["revision"], env=env, binary=True)
        changed = sorted(filter(None, raw.decode().split("\0")))
        if not set(changed) <= set(meta["editable"]):
            fail("Changes outside editable scope: " + ", ".join(sorted(set(changed) - set(meta["editable"]))))
        files = {}
        for name in changed:
            path = project / name
            files[name] = {"before": meta["editable"][name],
                           "after": file_hash(project, name) if path.exists() else None}
        patch = git(project, "diff", "--cached", "--binary", "--full-index", "--no-renames",
                    meta["revision"], env=env, binary=True)
    report = {"revision": meta["revision"], "files": files, "dependencies": meta["dependencies"],
              "patch_sha256": digest(patch)}
    return report, patch


def export(stage):
    report, patch = review(stage)
    # Create a new evidence directory each time, preserving earlier reviews.
    out = Path(tempfile.mkdtemp(prefix="review-", dir=stage))
    write(out / "manifest.json", report)
    (out / "change.patch").write_bytes(patch)
    return {"review": str(out), "approval_digest": digest(encode(report))}


def publish(source, stage, review_dir, approved_digest, destination):
    source, stage, review_dir, destination = (p.resolve() for p in (source, stage, review_dir, destination))
    if any(inside(destination, p) or inside(p, destination) for p in (source, stage)):
        fail("Publication destination must be separate from source and stage")
    report = read(review_dir / "manifest.json")
    if digest(encode(report)) != approved_digest:
        fail("Approval digest does not match manifest")
    current, patch = review(stage)
    if current != report or (review_dir / "change.patch").read_bytes() != patch:
        fail("Stage or reviewed patch changed; review again")
    if not report["files"]:
        fail("Nothing to publish")
    if clean_repo(source) != report["revision"]:
        fail("Source base changed; prepare a new stage")
    clone(source, destination, report["revision"])
    # The destination is newly created and independent. No live project is written.
    patch_path = review_dir / "change.patch"
    git(destination, "apply", "--check", "--index", str(patch_path))
    git(destination, "apply", "--index", str(patch_path))
    return {"destination": str(destination), "base": report["revision"],
            "status": git(destination, "status", "--short")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest="command", required=True)
    p = subs.add_parser("prepare")
    for arg in ("source", "stage", "scope"):
        p.add_argument(arg, type=Path)
    p = subs.add_parser("review")
    p.add_argument("stage", type=Path)
    p = subs.add_parser("publish")
    for arg in ("source", "stage", "review", "destination"):
        p.add_argument(arg, type=Path)
    p.add_argument("--approved-digest", required=True)
    a = parser.parse_args()
    try:
        if a.command == "prepare":
            prepare(a.source, a.stage, read(a.scope))
            result = {"stage": str(a.stage.resolve())}
        elif a.command == "review":
            result = export(a.stage.resolve())
        else:
            result = publish(a.source, a.stage, a.review, a.approved_digest, a.destination)
        print(json.dumps(result, indent=2))
    except (ValueError, OSError, KeyError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
