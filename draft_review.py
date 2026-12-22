"""Paired job file exchange. A candidate is never a board approval."""
import base64
import hashlib
import json
import os
from pathlib import Path
import stat
import struct
import subprocess
import tempfile
import threading

from workspace import DRAFT_EXTENSIONS

LIMIT = 100 * 1024**2
RENDER = threading.BoundedSemaphore(1)
VIEWS = ("thumb", "front", "side", "top")


def candidate(path, project, workspace, job_id):
    if not isinstance(path, str) or not path or len(path) > 4096:
        raise ValueError("Provide a draft path.")
    source = Path(path)
    if ".." in source.parts or source.suffix.lower()[1:] not in DRAFT_EXTENSIONS:
        raise ValueError("Choose a supported draft inside this project.")
    project, workspace = Path(project).resolve(), workspace.resolve()
    source = project / source
    root = workspace / "agent-output" / job_id
    if not source.is_relative_to(workspace):
        root = project
    elif source.is_relative_to(workspace / "exports"):
        root = workspace / "exports"
    try:
        if (not source.is_relative_to(root) or source.resolve(strict=True) != source
                or any(p.startswith(".") for p in source.relative_to(root).parts)
                or not source.is_file()):
            raise ValueError("Choose a regular non-linked draft inside the project or job output folder.")
        fd = os.open(source, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(fd)
            if info.st_nlink != 1 or not stat.S_ISREG(info.st_mode) or source.resolve() != source:
                raise ValueError("Choose a regular non-linked draft.")
            data = stream.read(LIMIT+1)
    except OSError as exc:
        raise ValueError("Cannot open this project draft.") from exc
    if not 0 < len(data) <= LIMIT:
        raise ValueError("Drafts must be nonempty and at most 100 MiB.")
    return source.name, data


def picture(data):
    if len(data) > 12 * 1024**2:
        raise ValueError("Choose a reference under 12 MiB.")
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    elif data.startswith(b"\xff\xd8\xff"):
        mime = "image/jpeg"
    elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        mime = "image/webp"
    else:
        raise ValueError("Choose a PNG, JPEG or WebP reference.")
    return dict(type="image", mimeType=mime, data=base64.b64encode(data).decode())


def document(data):
    if len(data) < 20:
        raise ValueError("Incomplete GLB.")
    magic, version, size, length, kind = struct.unpack_from("<4sIII4s", data)
    if (magic, version, size, kind) != (b"glTF", 2, len(data), b"JSON") or length > 16*1024**2:
        raise ValueError("Provide a GLB 2.0 model.")
    doc = json.loads(data[20:20+length])
    if not isinstance(doc, dict) or not doc.get("meshes"):
        raise ValueError("The GLB needs visible geometry.")
    for key in ("buffers", "images"):
        if not isinstance(doc.get(key, []), list) or any(
                not isinstance(item, dict) or "uri" in item for item in doc.get(key, [])):
            raise ValueError("Embed all images and buffers in the GLB.")
    return doc


def render(data, blender, workspace):
    document(data)
    result = dict(sha256=hashlib.sha256(data).hexdigest(), views={}, inspected=[])
    if not blender:
        result["message"] = "Waiting for Blender. No visual review available."
        return result
    if not RENDER.acquire(blocking=False):
        raise ValueError("Another review is rendering. Try again shortly.")
    try:
        with tempfile.TemporaryDirectory() as directory:
            run = Path(directory)
            (run/"model.glb").write_bytes(data)
            (run/"settings.json").write_text(json.dumps(dict(source="model.glb", ext="glb", size=512)))
            script = Path(__file__).with_name("preview_script.py").resolve()
            env = {k:v for k,v in os.environ.items() if k in {"PATH","SYSTEMROOT","WINDIR","LANG","LC_ALL"}}
            env.update(HOME=directory, USERPROFILE=directory, TMPDIR=directory, TEMP=directory, TMP=directory)
            subprocess.run([blender,"--background","--factory-startup","--disable-autoexec","--threads","2",
                            "--python-exit-code","1","--python",str(script)], env=env, cwd=run,
                           stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, timeout=100, check=True)
            report = json.loads((run/"report.json").read_text())
            result["stats"] = {k:report[k] for k in ("triangles","bounds","vertices")}
            for view in VIEWS:
                image = workspace.upload(view+".png", (run/(view+".png")).read_bytes())
                result["views"][view] = image["url"].split("/")[-1]
    except (OSError, KeyError, subprocess.SubprocessError) as exc:
        raise ValueError("Blender could not render this draft. Check the GLB and retry.") from exc
    finally:
        RENDER.release()
    return result
