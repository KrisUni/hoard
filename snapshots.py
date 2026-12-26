"""Read-only approval captures for the live catalogue."""
from contextlib import contextmanager
import hashlib
from pathlib import Path
from urllib.parse import quote
from zipfile import ZipFile

from workspace import DRAFT_EXTENSIONS

MAX_RETAINED = 100 * 1024**2


@contextmanager
def _stream(state, item):
    if item["tab"] == "anim":
        sid, member = item["path"].split("/", 1)
        source = state.anim_sources[sid]
        if source["kind"] == "zip":
            with ZipFile(source["path"]) as archive, archive.open(source["prefix"] + member) as f:
                yield f, Path(member).name
            return
        path = source["path"] / member
    else:
        kind, path = state.lib.path_of(item["id"])
        if kind == "zip":
            with ZipFile(path[0]) as archive, archive.open(path[1]) as f:
                yield f, Path(path[1]).name
            return
        if not kind:
            raise FileNotFoundError()
        if item.get("blend"):
            path = state.lib.roots[item["source"]][1] / item["blend"]
    with path.open("rb") as f:
        yield f, path.name


def capture(state, asset):
    """Freeze a revision's library file for an approval without the page. The same check as assetChanged in web/storyboard.js."""
    live = next((a for a in state.items if a["uid"] == asset["uid"]), {})
    expected, found = ((a.get("digest") or a.get("sha256") or a.get("version")) for a in (asset, live))
    if expected and found and expected != found:
        raise ValueError("The library file changed. The designer can add its current version as a new revision.")
    return snapshot(state, asset["uid"])


def snapshot(state, uid, check_only=False):
    item = next((a for a in state.items if a["uid"] == uid and not a["offline"]), None)
    if not item:
        raise ValueError("This asset is offline. Relink it before approval.")
    h = hashlib.sha256()
    with _stream(state, item) as (stream, name):
        retain = not check_only and not item.get("blend") and Path(name).suffix[1:].lower() in DRAFT_EXTENSIONS
        data = bytearray()
        while chunk := stream.read(1024**2):
            h.update(chunk)
            if retain and len(data) + len(chunk) <= MAX_RETAINED:
                data.extend(chunk)
            else:
                retain = False
                data.clear()
    result = {"sha256": h.hexdigest(), "name": name, "referenceOnly": True}
    if check_only:
        return result
    if retain and data:
        result = state.workspace.upload(name, bytes(data))
    if item.get("thumb"):
        if result.get("url") and Path(name).suffix.lower() in {".png", ".jpg", ".jpeg", ".gif", ".webp"}:
            result["preview"] = result["url"]
        else:
            preview = state.lookup("/thumb/" + quote(item["id"]) + "?s=1024")
            if preview and preview[1] in {"image/jpeg", "image/png", "image/webp"}:
                result["preview"] = state.workspace.upload("preview." + preview[1].split("/")[1], preview[0])["url"]
    return result
