"""The Blender extension's view of Hoard (Canvas 1.22, applied proposals since 1.23).

Every request carries the token from the pairing code (X-Hoard-Token). The extension can read where the open
.blend stands, link a card to a Blender file or object, read board cameras and saved 3D reviews, and send a GLB
or cameras. A GLB can carry the record of a proposal applied in Blender (1.23). What it sends becomes a draft job
routed to its card and lane; the board adds it only when a person chooses Add, as with agent drafts. Nothing here approves, edits a board or opens a source file.
"""

import base64
import binascii
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import struct
import zipfile

from registry import STAGES, _active_approval, _current_revision, _Boards

EXTENSION = Path(__file__).resolve().with_name("extension") / "blender"
EXTENSION_FILES = ("blender_manifest.toml", "__init__.py", "client.py", "convert.py", "scene.py", "ui.py")
MAX_GLB = 16 * 1024 * 1024
BLENDER_ROLES = {"blender_source", "blender_object"}


def _load_convert():
    spec = importlib.util.spec_from_file_location("hoard_blender_convert", EXTENSION / "convert.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


convert = _load_convert()


def _text(value, label, maximum, optional=False):
    if value is None and optional:
        return ""
    if not isinstance(value, str) or len(value) > maximum or (not optional and not value.strip()) or "\x00" in value:
        raise ValueError(f"{label} must contain {'at most' if optional else '1 to'} {maximum} characters.")
    return value.strip()


def _same_file(a, b):
    try:
        return os.path.normcase(os.path.realpath(a)) == os.path.normcase(os.path.realpath(b))
    except (OSError, TypeError, ValueError):
        return False


def check_glb(data):
    """A binary glTF 2.0 file whose header length matches its size."""
    if len(data) < 20 or data[:4] != b"glTF":
        raise ValueError("Send a binary glTF (.glb) file.")
    version, length = struct.unpack_from("<II", data, 4)
    if version != 2 or length != len(data):
        raise ValueError("The GLB header does not match its contents. Export again.")


def extension_zip():
    """The installable extension, built from extension/blender (Blender: Preferences, Add-ons, Install from Disk)."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in EXTENSION_FILES:
            archive.write(EXTENSION / name, name)
    return buffer.getvalue()


def _review_of(revision):
    """The proposed transforms and annotations of a revision's saved 3D review, or None when it has neither."""
    spatial = revision.get("spatial3d") if isinstance(revision, dict) else None
    if not isinstance(spatial, dict):
        return None
    entries, notes = convert.proposal_entries(spatial), convert.review_annotations(spatial)
    return (entries, notes) if entries or convert.annotation_count(notes) else None


class BlenderLink:
    def __init__(self, state):
        self.state = state

    # Board reading ------------------------------------------------------------------------

    def _boards(self):
        return _Boards(self.state.workspace.load("boards")["data"])

    def _placement(self, boards, entry):
        card = boards.card(entry["board"], entry["stage"], entry["card"]) or {}
        frame = boards.frame(entry["board"], entry["stage"]) or {}
        shown = _current_revision(card)
        revisions = [r for r in card.get("revisions") or [] if isinstance(r, dict)]
        approval = _active_approval(frame)
        approved = approval and approval.get("cardId") == entry["card"]
        revision = next((r for r in revisions if r.get("id") == shown), {})
        return {
            **{k: entry.get(k) for k in ("board", "boardTitle", "stage", "card", "status", "branch",
                                        "currentRevision", "approvedRevision")},
            "stageLabel": STAGES.get(entry["stage"], entry["stage"]),
            "cardName": card.get("caption") or revision.get("title") or "Card",
            "lane": card.get("branch") or "",
            "shownRevision": shown, "shownTitle": revision.get("title") or "",
            "shownApproved": bool(approved and approval.get("revisionId") == shown),
            "approvedHere": bool(approved),
            "proposals": sum(1 for r in revisions if _review_of(r)),
        }

    def _asset(self, asset_id, boards=None, how=None, objects=()):
        detail = self.state.registry.get(asset_id)
        boards = boards or self._boards()
        result = {k: detail.get(k) for k in ("id", "name", "type", "status", "locked", "phase", "phaseLabel",
                                              "currentRevision", "approvedRevision")}
        result["placements"] = [self._placement(boards, p) for p in detail["placements"]]
        if how:
            result["match"] = how
        if objects:
            result["objects"] = sorted(objects)
        return result

    def _source_path(self, ref):
        """The .blend behind a catalogue reference: a loose file, or the kit .blend beside a Blender kit preview."""
        uid = ref.get("catalogue")
        if not isinstance(uid, str):
            return None
        with self.state.lock:
            item = next((a for a in self.state.items if a["uid"] == uid and not a["offline"]), None)
        if not item:
            return None
        kind, path = self.state.lib.path_of(item["id"])
        if kind not in ("files", "kits") or not path:
            return None
        if item.get("blend"):
            root = self.state.lib.roots[item["id"].split("/", 1)[0]][1]
            return Path(root) / item["blend"]
        return path if str(path).lower().endswith(".blend") else None

    def status(self, query):
        """Assets that the open .blend represents: as a card's source, by a manual link, or as an identical copy."""
        file = _text(query.get("file", [""])[0], "File", 4096, optional=True)
        digest = (query.get("sha256", [""])[0] or "").lower()
        digest = digest if re.fullmatch(r"[0-9a-f]{64}", digest) else ""
        found = {}
        with self.state.workspace._connect() as db:
            rows = db.execute("SELECT asset_id, role, ref FROM hoard_representations").fetchall()
        for row in rows:
            ref = json.loads(row["ref"])
            if row["role"] not in BLENDER_ROLES and not ref.get("catalogue"):
                continue
            how = None
            if file and isinstance(ref.get("file"), str) and _same_file(ref["file"], file):
                how = "linked"
            elif file and ref.get("catalogue") and (path := self._source_path(ref)) and _same_file(path, file):
                how = "source"
            elif digest and row["role"] in BLENDER_ROLES and ref.get("sha256") == digest:
                how = "copy"
            if how:
                entry = found.setdefault(row["asset_id"], {"how": how, "objects": set()})
                if isinstance(ref.get("object"), str):
                    entry["objects"].add(ref["object"])
                if how == "source" or (how == "linked" and entry["how"] == "copy"):
                    entry["how"] = how
        boards = self._boards()
        matches = [self._asset(asset, boards, entry["how"], entry["objects"]) for asset, entry in found.items()]
        return {"workspace": self.state.cfg.name, "file": file, "matches": matches}

    def assets(self):
        boards = self._boards()
        return {"assets": [self._asset(a["id"], boards) for a in self.state.registry.list()
                           if a["placements"] and a["type"] != "note"][:500]}

    def proposals(self, query):
        board, stage, card_id = (query.get(k, [""])[0] for k in ("board", "stage", "card"))
        card = self._boards().card(board, stage, card_id)
        if not card:
            raise FileNotFoundError(card_id)
        result = []
        for index, revision in enumerate(card.get("revisions") or []):
            review = _review_of(revision)
            if review:
                result.append({"revision": revision.get("id"), "version": index + 1, "title": revision.get("title") or "",
                               "created": revision.get("created") or "", "transforms": review[0], "annotations": review[1]})
        return {"board": board, "stage": stage, "card": card_id, "cardName": card.get("caption") or "Card",
                "proposals": result[::-1]}

    def cameras(self, query):
        board_id = query.get("board", [""])[0]
        board = self._boards().boards.get(board_id)
        if not board:
            raise FileNotFoundError(board_id)
        cameras = [c for c in board.get("cameras") or [] if isinstance(c, dict)]
        return {"format": convert.CAMERA_FORMAT, "board": board_id, "boardTitle": board.get("title") or "",
                "cameras": cameras}

    # Explicit writes ----------------------------------------------------------------------

    def link(self, body):
        """Record that a card's asset lives in a Blender file, optionally as one object. Uses the registry's link API."""
        asset = _text(body.get("asset"), "Asset", 80)
        file = _text(body.get("file"), "Blender file", 1024)
        if not file.lower().endswith(".blend") or not os.path.isabs(file):
            raise ValueError("Save the .blend file first, then link it.")
        ref = {"file": file}
        role = "blender_source"
        if body.get("object"):
            ref["object"] = _text(body["object"], "Object name", 120)
            role = "blender_object"
        label = f"{Path(file).name} · {ref['object']}" if "object" in ref else Path(file).name
        self.state.registry.add_representation(asset, {"role": role, "ref": ref, "label": label[:200]})
        return self.status({"file": [file]})

    def send(self, body):
        """A GLB and/or cameras from Blender, as a ready draft job routed to its card and lane."""
        board_id, stage, card_id = (_text(body.get(k), k.title(), 240) for k in ("board", "stage", "card"))
        boards = self._boards()
        card = boards.card(board_id, stage, card_id)
        if not card:
            raise ValueError("That card is no longer on the board. Refresh in Blender and choose it again.")
        detail = self.state.registry.placement(board_id, stage, card_id)
        if detail.get("locked"):
            from registry import AssetLocked
            raise AssetLocked(f"{detail['name']} is locked in Hoard. Unlock it there before sending a new draft.")
        result = None
        if body.get("data") is not None:
            encoded = body["data"]
            if not isinstance(encoded, str) or len(encoded) > (MAX_GLB + 2) // 3 * 4:
                raise ValueError("A GLB sent from Blender must be at most 16 MiB.")
            try:
                data = base64.b64decode(encoded, validate=True)
            except (ValueError, binascii.Error):
                raise ValueError("The GLB must be base64.") from None
            check_glb(data)
            name = re.sub(r"[^\w .()-]", "_", _text(body.get("name") or "Blender export", "Name", 120))
            result = {"name": name if name.lower().endswith(".glb") else name + ".glb", "data": data}
        cameras = body.get("cameras") or []
        if not isinstance(cameras, list) or len(cameras) > convert.MAX_CAMERAS:
            raise ValueError(f"Send up to {convert.MAX_CAMERAS} cameras at once.")
        cameras = [convert.normalize_camera(c) for c in cameras]
        if not result and not cameras:
            raise ValueError("Send a GLB, cameras or both.")
        objects = body.get("objects") or []
        if not isinstance(objects, list) or len(objects) > 500:
            raise ValueError("List up to 500 object names.")
        source = {"file": _text(body.get("file"), "Blender file", 1024, optional=True),
                  "objects": [_text(o, "Object name", 120) for o in objects],
                  "scope": "selection" if body.get("scope") == "selection" else "scene",
                  "blender": _text(body.get("blender"), "Blender version", 40, optional=True)}
        if body.get("applied") is not None:
            if not result:
                raise ValueError("Send the applied proposal with the exported GLB.")
            source["applied"] = convert.normalize_applied(body["applied"])
        branch = boards.lane(board_id, stage, card_id)
        route = {"card": card_id, "cardName": (card.get("caption") or "Card")[:240],
                 "revision": _current_revision(card) or "",
                 "lane": card.get("branch") or "",
                 "laneName": boards.lane_name(board_id, stage, card_id) or ""}
        if branch is None:
            route.pop("lane")
        return self.state.jobs.create_extension(
            request_id=body.get("requestId"), board=board_id, stage=stage, route=route,
            result=result, cameras=cameras, source=source, note=_text(body.get("note"), "Note", 400, optional=True))

    # Routing ------------------------------------------------------------------------------

    def handle(self, method, path, query, body, token):
        if not self.state.connections.check_extension(token):
            raise PermissionError("Pair the extension again: Hoard, Connections, Blender.")
        name = path.removeprefix("/api/blender/")
        if method == "GET":
            if name == "hello":
                return {"connected": True, "workspace": self.state.cfg.name}
            if name == "status":
                return self.status(query)
            if name == "assets":
                return self.assets()
            if name == "proposals":
                return self.proposals(query)
            if name == "cameras":
                return self.cameras(query)
            if name == "plans":
                return self.state.apply.pending("blender")
        elif method == "POST":
            if not isinstance(body, dict):
                raise ValueError("Send a JSON object.")
            parts = name.split("/")
            if len(parts) == 3 and parts[0] == "plans":
                return self.state.apply.blender_step(parts[1], parts[2], body)
            if name == "link":
                return self.link(body)
            if name == "send":
                return self.send(body)
        raise FileNotFoundError(path)
