"""Permanent Hoard asset identities, kept beside the storyboard document.

A Hoard asset is the thing a team talks about ("East Approach Bridge"). It keeps one
identity while its cards move, its files are renamed and its revisions accumulate. The
storyboard document stays the source of truth for placements, revisions and approvals.
The registry follows it: each board save is reconciled into SQLite tables that record

* the asset itself (display name, type, production phase and cached approval state),
* placements, which bind a card on a board phase to an asset,
* revisions with stable per-asset numbers (V1, V2, ...),
* representations such as concept art, the Blender source, a GLB preview or an Unreal
  reference, either derived from revisions or added explicitly,
* dependencies between assets.

Reconciliation never edits the storyboard document, its approvals or any source file.
Identities are only carried over when the evidence is unambiguous: the same card on the
same board, or the same card on a board duplicated from it (``forkedFrom``). A shared
filename, caption or digest never merges two assets.
"""

import json
from pathlib import Path, PurePosixPath
import threading
from uuid import uuid4

# Ordered schema migrations. Append new steps; never edit a released one.
MIGRATIONS = [
    """
    CREATE TABLE IF NOT EXISTS hoard_assets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        phase TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        current_revision TEXT,
        approved_revision TEXT,
        active_board TEXT,
        created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE IF NOT EXISTS hoard_placements (
        board_id TEXT NOT NULL,
        stage TEXT NOT NULL,
        card_id TEXT NOT NULL,
        asset_id TEXT NOT NULL REFERENCES hoard_assets(id),
        current_revision TEXT,
        approved_revision TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        PRIMARY KEY (board_id, stage, card_id)
    );
    CREATE INDEX IF NOT EXISTS hoard_placements_asset ON hoard_placements(asset_id);
    CREATE TABLE IF NOT EXISTS hoard_revisions (
        asset_id TEXT NOT NULL REFERENCES hoard_assets(id),
        revision_id TEXT NOT NULL,
        number INTEGER NOT NULL,
        parent_id TEXT,
        board_id TEXT,
        title TEXT,
        kind TEXT,
        digest TEXT,
        url TEXT,
        source_uid TEXT,
        job_id TEXT,
        created TEXT,
        PRIMARY KEY (asset_id, revision_id),
        UNIQUE (asset_id, number)
    );
    CREATE TABLE IF NOT EXISTS hoard_representations (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL REFERENCES hoard_assets(id),
        role TEXT NOT NULL,
        ref TEXT NOT NULL,
        label TEXT,
        revision_id TEXT,
        origin TEXT NOT NULL CHECK (origin IN ('derived', 'manual')),
        UNIQUE (asset_id, role, ref, origin)
    );
    CREATE TABLE IF NOT EXISTS hoard_dependencies (
        asset_id TEXT NOT NULL REFERENCES hoard_assets(id),
        depends_on TEXT NOT NULL REFERENCES hoard_assets(id),
        role TEXT NOT NULL,
        origin TEXT NOT NULL CHECK (origin IN ('derived', 'manual')),
        PRIMARY KEY (asset_id, depends_on, role, origin),
        CHECK (asset_id != depends_on)
    );
    CREATE INDEX IF NOT EXISTS hoard_dependencies_target ON hoard_dependencies(depends_on);
    """,
    # 2: content-addressed 3D previews (see previews.py)
    """
    CREATE TABLE IF NOT EXISTS hoard_preview_sources (
        kind TEXT NOT NULL CHECK (kind IN ('draft', 'catalogue')),
        ref TEXT NOT NULL,
        digest TEXT NOT NULL,
        ext TEXT NOT NULL,
        stamp TEXT,
        PRIMARY KEY (kind, ref)
    );
    CREATE INDEX IF NOT EXISTS hoard_preview_sources_digest ON hoard_preview_sources(digest);
    CREATE TABLE IF NOT EXISTS hoard_previews (
        digest TEXT NOT NULL,
        recipe INTEGER NOT NULL,
        ext TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued', 'working', 'ready', 'failed', 'unavailable')),
        source TEXT NOT NULL,
        glb TEXT,
        thumb TEXT,
        views TEXT,
        report TEXT,
        error TEXT,
        tool TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        updated TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (digest, recipe)
    );
    """,
    # 3: the image a revision shows on its card, for asset browsing
    """
    ALTER TABLE hoard_revisions ADD COLUMN preview TEXT;
    """,
    # 4: a saved deletion removes the placement, but undo can bring it back.
    """
    CREATE TABLE hoard_removed_cards (
        board_id TEXT NOT NULL,
        card_id TEXT NOT NULL,
        asset_id TEXT NOT NULL REFERENCES hoard_assets(id),
        PRIMARY KEY (board_id, card_id, asset_id)
    );
    """,
    # 5: independent of approval status and of the currently displayed direction.
    """
    CREATE TABLE hoard_asset_locks (
        asset_id TEXT PRIMARY KEY REFERENCES hoard_assets(id)
    );
    """,
]

TYPES = ("Environment", "Prop", "Character", "Material", "Texture", "Animation", "VFX",
         "Encounter", "Concept", "Capture", "Other")
RECIPE_TYPES = {"asset": "Prop", "animation_layered": "Animation", "vfx_layered": "VFX",
                "location": "Environment", "concept": "Concept", "material": "Material",
                "animation": "Animation", "effect": "VFX", "encounter": "Encounter"}
KIND_MODES = json.loads(Path(__file__).with_name("workflow_defaults.json").read_text(encoding="utf-8"))["kindModes"]
STAGES = {"concept": "Concept", "whitebox": "Whitebox", "detail": "Detail mesh",
          "base_color": "Base color", "textures": "Textures & materials",
          "anim_brief": "Brief & reference", "key_poses": "Key poses",
          "timing": "Timing & motion", "anim_polish": "Polish & contacts",
          "vfx_concept": "Concept & timing", "vfx_shape": "Shape & motion",
          "vfx_color": "Color & value", "vfx_shaders": "Textures & shaders",
          "build": "Build", "surface": "Surface and motion", "material": "Material",
          "animation": "Animation", "effect": "VFX", "encounter": "Encounter",
          "game": "In-engine QA", "review": "Review"}
RECIPE_STAGES = {
    "asset": ["concept", "whitebox", "detail", "base_color", "textures", "game"],
    "animation_layered": ["anim_brief", "key_poses", "timing", "anim_polish", "game"],
    "vfx_layered": ["vfx_concept", "vfx_shape", "vfx_color", "vfx_shaders", "game"],
    "location": ["concept", "whitebox", "build", "surface", "game", "review"],
    "concept": ["concept"],
    "material": ["material", "game", "review"],
    "animation": ["animation", "game", "review"],
    "effect": ["effect", "game", "review"],
    "encounter": ["encounter", "game", "review"],
}
# Roles that a person can attach explicitly, beside those derived from revisions.
ROLES = {"concept_art", "image", "blender_source", "blender_object", "source_mesh", "preview_3d",
         "unreal", "material", "texture", "animation", "vfx", "capture", "archive", "other"}
MANUAL_ROLES = {"uses", "material", "other"}
DEPENDENCY_ROLES = MANUAL_ROLES | {"approval_input", "draft_input", "parent_board"}
STATUSES = ("approved", "changes_pending", "needs_review", "draft", "unplaced")
EXTENSION_ROLES = {
    "blend": "blender_source", "fbx": "source_mesh", "obj": "source_mesh",
    "glb": "preview_3d", "gltf": "preview_3d", "uasset": "unreal", "umap": "unreal",
    "mp4": "capture", "webm": "capture", "zip": "archive",
}
IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "gif", "webp", "bmp", "tga", "exr", "tif", "tiff"}
TAB_ROLES = {"textures": "texture", "materials": "material", "vfx": "vfx", "anim": "animation"}
MAX_TEXT = 200


def gate_mode(board, stage):
    """Match gateMode in web/gates.js: a shared gate looks at the work before it."""
    mode = board.get("mode")
    for gate in board.get("gates") or []:
        mode = KIND_MODES.get(gate.get("kind"), mode)
        if gate.get("id") == stage:
            break
    return mode


def _json(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True)


def _text(value):
    return value if isinstance(value, str) and value else None


def _extension(*names):
    for name in names:
        if isinstance(name, str) and name:
            suffix = PurePosixPath(name.split("?", 1)[0].split("#", 1)[0]).suffix.lower()
            if suffix:
                return suffix[1:]
    return ""


def _clean(value, field, allowed=None):
    if not isinstance(value, str) or not value.strip() or len(value) > MAX_TEXT \
            or any(ord(ch) < 32 for ch in value):
        raise ValueError(f"Enter a valid {field}.")
    value = value.strip()
    if allowed is not None and value not in allowed:
        raise ValueError(f"Choose a known {field}.")
    return value


STAGE_ORDER = {stage: i for stages in RECIPE_STAGES.values() for i, stage in enumerate(stages)}


def _lead(rows, boards):
    """The placement that speaks for an asset among rows on one board (rows in creation order)."""
    return max(enumerate(rows), key=lambda item: (
        boards.order(item[1]["board_id"], item[1]["stage"]),
        *boards.preference(item[1]["board_id"], item[1]["stage"], item[1]["card_id"]), -item[0]))[1]


def _active_approval(frame):
    if not isinstance(frame, dict):
        return None
    approval_id = frame.get("approvalId")
    return next((a for a in frame.get("approvals") or [] if isinstance(a, dict) and a.get("id") == approval_id
                 and approval_id is not None), None)


def added_merges(previous, proposed):
    """Selective merges (frame.merges) present in `proposed` but not in `previous`: [(board_id, stage, card_ids)]."""
    def records(data):
        out = {}
        for board_id, board in _Boards(data).boards.items():
            for stage, frame in (board.get("frames") or {}).items():
                for merge in (frame or {}).get("merges") or [] if isinstance(frame, dict) else []:
                    if isinstance(merge, dict) and _text(merge.get("id")):
                        cards = {c.get(k) for c in merge.get("cards") or [] if isinstance(c, dict) for k in ("in", "out")}
                        out[(board_id, stage, merge["id"])] = {c for c in cards if isinstance(c, str) and c}
        return out
    before = records(previous)
    return [(key[0], key[1], cards) for key, cards in records(proposed).items() if key not in before]


class _Boards:
    """Read-only helpers over one storyboard document, mirroring the canvas rules."""

    def __init__(self, data):
        boards = data.get("boards") if isinstance(data, dict) else None
        self.boards = {b["id"]: b for b in boards or [] if isinstance(b, dict) and _text(b.get("id"))}

    def label(self, board_id, stage):
        gates = self.boards.get(board_id, {}).get("gates") or []
        return next((g.get("label") for g in gates if g.get("id") == stage), STAGES.get(stage))

    def order(self, board_id, stage):
        gates = self.boards.get(board_id, {}).get("gates")
        if gates:
            return next((i for i, g in enumerate(gates) if g.get("id") == stage), -1)
        return STAGE_ORDER.get(stage, -1)

    def frame(self, board_id, stage):
        board = self.boards.get(board_id)
        frames = board.get("frames") if board else None
        return frames.get(stage) if isinstance(frames, dict) else None

    def card(self, board_id, stage, card_id):
        frame = self.frame(board_id, stage)
        return next((c for c in (frame or {}).get("cards") or []
                     if isinstance(c, dict) and c.get("id") == card_id), None)

    def placements(self):
        for board_id, board in self.boards.items():
            frames = board.get("frames")
            if not isinstance(frames, dict):
                continue
            for stage, frame in frames.items():
                if not isinstance(frame, dict):
                    continue
                for card in frame.get("cards") or []:
                    if (isinstance(card, dict) and card.get("kind") != "note" and _text(card.get("id"))
                            and isinstance(card.get("revisions"), list) and card["revisions"]):
                        yield board_id, stage, card

    def lane(self, board_id, stage, card_id):
        """The alternative (Canvas 1.19) a card sits in: its branch record, or None for the main direction."""
        frame = self.frame(board_id, stage)
        card = self.card(board_id, stage, card_id)
        branch_id = (card or {}).get("branch")
        if not branch_id:
            return None
        return next((b for b in (frame or {}).get("branches") or []
                     if isinstance(b, dict) and b.get("id") == branch_id), None)

    def lane_name(self, board_id, stage, card_id):
        """The direction's name when the phase has alternatives, else None."""
        frame = self.frame(board_id, stage)
        if not isinstance(frame, dict) or not any(isinstance(b, dict) for b in frame.get("branches") or []):
            return None
        branch = self.lane(board_id, stage, card_id)
        if branch:
            name = _text(branch.get("name")) or "Alternative"
            letter = _text(branch.get("letter"))
            return f"{letter} · {name}"[:MAX_TEXT] if letter else name[:MAX_TEXT]
        return ((_text(frame.get("mainName")) or "").strip() or "Main")[:MAX_TEXT]

    def approval(self, board_id, stage, card_id):
        """The approval that speaks for one card. With gates each card keeps its own, whichever path is lit
        (decisionOn in web/paths.js); classic boards have one per phase."""
        frame = self.frame(board_id, stage)
        active = _active_approval(frame)
        if active and active.get("cardId") == card_id:
            return active
        if not (self.boards.get(board_id) or {}).get("gates") or not self.card(board_id, stage, card_id):
            return None
        return next((a for a in reversed((frame or {}).get("approvals") or [])
                     if isinstance(a, dict) and a.get("cardId") == card_id), None)

    def preference(self, board_id, stage, card_id):
        """How strongly a placement speaks for its asset within one phase: approved, picked, main direction."""
        frame = self.frame(board_id, stage) or {}
        return (bool(self.approval(board_id, stage, card_id)), frame.get("pick") == card_id,
                self.lane(board_id, stage, card_id) is None)

    def alternative_depth(self, board_id, stage, card):
        """How many alternatives deep a card is: 0 for an original, 1 for its alternative, and so on."""
        depth, seen = 0, {card.get("id")}
        while _text(card.get("alternativeOf")) and card["alternativeOf"] not in seen and depth < 64:
            seen.add(card["alternativeOf"])
            depth += 1
            card = self.card(board_id, stage, card["alternativeOf"]) or {}
        return depth

    def ordered(self, current):
        """Placement keys with sources first: boards before their duplicates, cards before their alternatives."""
        depth = {b: len(list(self.lineage(b))) for b in self.boards}
        return sorted(current, key=lambda k: (depth.get(k[0], 0), self.alternative_depth(k[0], k[1], current[k])))

    def lineage(self, board_id):
        """Boards this one was duplicated from, nearest first. Stops at cycles."""
        seen = {board_id}
        board = self.boards.get(board_id)
        while board and _text(board.get("forkedFrom")) and board["forkedFrom"] not in seen:
            seen.add(board["forkedFrom"])
            yield board["forkedFrom"]
            board = self.boards.get(board["forkedFrom"])

    def parent_revision(self, pin):
        """The revision a cardOnly pin should have. The same rule as parentRevision in web/storyboard.js."""
        current = _current_revision(self.card(pin.get("boardId"), pin.get("stage"), pin.get("cardId")))
        accepted = self.approval(pin.get("boardId"), pin.get("stage"), pin.get("cardId"))
        # A pin to the card as it is now is up to date, even if only an older revision was approved.
        if not accepted or current and current == pin.get("revisionId"):
            return current
        snapshot = accepted.get("snapshot") or {}
        return (snapshot.get("revision") or {}).get("id")

    def stale(self, approval, seen=None):
        """True when an approval's pinned inputs have since changed (see storyboard.js)."""
        seen = seen if seen is not None else set()
        if not isinstance(approval, dict) or id(approval) in seen:
            return False
        seen.add(id(approval))
        for pin in approval.get("dependencies") or []:
            if not isinstance(pin, dict):
                continue
            if pin.get("boardId") not in self.boards:
                return True
            if pin.get("cardOnly"):
                source = self.frame(pin["boardId"], pin.get("stage")) or {}
                passed = source.get("passed") or {}
                if passed.get("cardId") == pin.get("cardId"):
                    card = self.card(pin["boardId"], pin.get("stage"), pin.get("cardId"))
                    if (_current_revision(card) != pin.get("revisionId") or self.stale(passed, seen)):
                        return True
                    continue
                if self.parent_revision(pin) != pin.get("revisionId"):
                    return True
                continue
            accepted = self.approval(pin["boardId"], pin.get("stage"), pin.get("cardId"))
            if (not accepted
                    or accepted.get("revisionId") != pin.get("revisionId") or self.stale(accepted, seen)):
                return True
        return False


def _preview_image(revision):
    """The image a card shows for a revision, as storyboard.js mediaURL chooses it."""
    if _text(revision.get("preview")):
        return revision["preview"]
    first = (revision.get("previews") or [None])[0]
    if isinstance(first, dict):
        first = first.get("url")
    if _text(first):
        return first
    url = _text(revision.get("url"))
    return url if url and _extension(url) in IMAGE_EXTENSIONS else None


def _safe_url(url):
    return url if isinstance(url, str) and url.startswith("/") and not url.startswith("//") and "\\" not in url else None


def _current_revision(card):
    if not isinstance(card, dict):
        return None
    revisions = [r for r in card.get("revisions") or [] if isinstance(r, dict) and _text(r.get("id"))]
    chosen = next((r for r in revisions if r["id"] == card.get("revisionId")), None)
    chosen = chosen or (revisions[-1] if revisions else None)
    return chosen["id"] if chosen else None


def _representations(stage, revision):
    """Infer what a revision represents from its retained file or catalogue source."""
    found = []
    asset = revision.get("asset") if isinstance(revision.get("asset"), dict) else None
    if asset and _text(asset.get("uid")):
        ext = _extension(asset.get("id"), asset.get("path"), asset.get("name"))
        role = EXTENSION_ROLES.get(ext) or TAB_ROLES.get(asset.get("tab"))
        if not role:
            role = ("concept_art" if stage == "concept" else "image") if ext in IMAGE_EXTENSIONS else "other"
        found.append((role, {"catalogue": asset["uid"], "locator": asset.get("id")},
                      asset.get("name") or asset.get("id")))
    url = _text(revision.get("url"))
    if url and url.startswith("/"):
        ext = _extension(url, revision.get("name"))
        role = EXTENSION_ROLES.get(ext)
        if not role:
            role = ("concept_art" if stage == "concept" else "image") if ext in IMAGE_EXTENSIONS else "other"
        found.append((role, {"url": url, **({"sha256": revision["sha256"]} if _text(revision.get("sha256")) else {})},
                      revision.get("title")))
    return found


class AssetLocked(ValueError):
    pass


def _protected(db, boards):
    """Compare protected content by placement, ignoring canvas layout and folding."""
    result = {}
    for row in db.execute("""SELECT p.* FROM hoard_placements p
                             JOIN hoard_asset_locks l ON l.asset_id = p.asset_id"""):
        key = row["board_id"], row["stage"], row["card_id"]
        frame = boards.frame(*key[:2]) or {}
        cards = [{k: v for k, v in card.items() if k not in ("x", "y", "w", "h")}
                 for card in frame.get("cards", []) if isinstance(card, dict) and card.get("id") == key[2]]
        approvals = [a for a in frame.get("approvals") or [] if isinstance(a, dict) and a.get("cardId") == key[2]]
        # Lighting another path moves the pick, which is not a change to the asset. Classic boards have no paths.
        view = (None, None) if (boards.boards.get(key[0]) or {}).get("gates") else (boards.approval(*key), boards.preference(*key))
        result[(row["asset_id"], *key)] = (cards, approvals, *view, boards.boards[key[0]].get("parent"))
    return result


class Registry:
    def __init__(self, workspace):
        self.workspace = workspace
        self.lock = threading.Lock()
        if workspace.read_only:
            return
        with workspace._connect(write=True) as db:
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if version > len(MIGRATIONS):
                raise RuntimeError("This workspace was created by a newer Hoard. Upgrade before opening it.")
            for step in MIGRATIONS[version:]:
                for statement in step.split(";"):
                    if statement.strip():
                        db.execute(statement)
            if version < len(MIGRATIONS):
                db.execute(f"PRAGMA user_version = {len(MIGRATIONS)}")

    # Reconciliation ---------------------------------------------------------------------

    def sync(self):
        """Reconcile the registry with the latest saved storyboard document."""
        with self.lock, self.workspace._connect(write=True) as db:
            row = db.execute("SELECT data FROM documents WHERE key = 'boards'").fetchone()
            boards = _Boards(json.loads(row["data"]) if row else {})
            return self._sync(db, boards)

    @classmethod
    def reconcile(cls, db, previous, proposed):
        """Use the board writer's transaction so a rejected branch leaves no partial history."""
        before = _protected(db, _Boards(previous))
        boards = _Boards(proposed)
        cls._sync(db, boards)
        after = _protected(db, boards)
        for key in before.keys() | after.keys():
            if before.get(key) != after.get(key):
                cls._editable(db, key[0])

    @classmethod
    def _sync(cls, db, boards):
        existing = {(r["board_id"], r["stage"], r["card_id"]): r["asset_id"]
                    for r in db.execute("SELECT board_id, stage, card_id, asset_id FROM hoard_placements")}
        current = {}
        for board_id, stage, card in boards.placements():
            current.setdefault((board_id, stage, card["id"]), card)
        released = {key: asset for key, asset in existing.items() if key not in current}
        bound = {key: asset for key, asset in existing.items() if key in current}
        created = 0

        def only(assets):
            assets = set(assets)
            return assets.pop() if len(assets) == 1 else None

        def inherited(ancestor, stage, card_id):
            pool = {**released, **bound}
            return pool.get((ancestor, stage, card_id)) or only(
                v for k, v in pool.items() if k[0] == ancestor and k[2] == card_id)

        # Boards without a duplicate source first, so a fork can inherit from them, and originals before
        # their alternatives, so an alternative can inherit from the card it was branched from.
        for key in boards.ordered(current):
            if key in bound:
                continue
            board_id, stage, card_id = key
            card = current[key]
            # The same card moved to another phase of its board.
            asset = only(v for k, v in released.items() if k[0] == board_id and k[2] == card_id)
            # Match both the board-local card ID and an actual historical revision.
            # A reused ID or another board with the same sample cards is insufficient.
            if not asset:
                revisions = {_text(r.get("id")) for r in card["revisions"] if isinstance(r, dict)}
                asset = only(r["asset_id"] for r in db.execute("""
                    SELECT h.asset_id, r.revision_id FROM hoard_removed_cards h
                    JOIN hoard_revisions r ON r.asset_id = h.asset_id
                    WHERE h.board_id = ? AND h.card_id = ?""", (board_id, card_id))
                             if r["revision_id"] in revisions)
            # An alternative of a card in the same phase is another direction for the same asset.
            source = _text(card.get("alternativeOf"))
            if not asset and source:
                asset = bound.get((board_id, stage, source)) or released.get((board_id, stage, source))
            # Canvas 1.21: `object` names the first card of the line, also after that card was removed.
            obj = _text(card.get("object"))
            if not asset and obj and obj != card_id:
                asset = bound.get((board_id, stage, obj)) or released.get((board_id, stage, obj)) or only(
                    r["asset_id"] for r in db.execute(
                        "SELECT asset_id FROM hoard_removed_cards WHERE board_id = ? AND card_id = ?", (board_id, obj)))
            for ancestor in ([] if asset else boards.lineage(board_id)):
                asset = inherited(ancestor, stage, card_id)
                if asset:
                    break
            if not asset:
                asset = str(uuid4())
                board = boards.boards[board_id]
                revision = next((r for r in card["revisions"] if isinstance(r, dict)), {})
                name = (_text(card.get("caption")) or _text(revision.get("title")) or "Untitled asset")[:MAX_TEXT]
                kind = RECIPE_TYPES.get(gate_mode(board, stage) or board.get("recipe"), "Other")
                db.execute("INSERT INTO hoard_assets (id, name, type) VALUES (?, ?, ?)", (asset, name, kind))
                created += 1
            bound[key] = asset
            db.execute("INSERT INTO hoard_placements (board_id, stage, card_id, asset_id) VALUES (?, ?, ?, ?)",
                       (*key, asset))

        for key, asset in released.items():
            db.execute("INSERT OR IGNORE INTO hoard_removed_cards VALUES (?, ?, ?)", (key[0], key[2], asset))
            db.execute("DELETE FROM hoard_placements WHERE board_id = ? AND stage = ? AND card_id = ?", key)

        new_revisions = cls._revisions(db, boards, current, bound)
        cls._states(db, boards, current, bound)
        cls._derived(db, boards, current, bound)
        return {"assets": len(set(bound.values())), "created": created, "revisions": new_revisions}

    @staticmethod
    def _revisions(db, boards, current, bound):
        known = {(r["asset_id"], r["revision_id"]): r["preview"]
                 for r in db.execute("SELECT asset_id, revision_id, preview FROM hoard_revisions")}
        numbers = {r["asset_id"]: r["n"] for r in db.execute(
            "SELECT asset_id, MAX(number) AS n FROM hoard_revisions GROUP BY asset_id")}
        added = 0
        touched = set()
        for key in boards.ordered(current):
            card, asset = current[key], bound[key]
            for revision in card["revisions"]:
                if not isinstance(revision, dict) or not _text(revision.get("id")):
                    continue
                image = _safe_url(_preview_image(revision))
                if (asset, revision["id"]) in known:
                    if known[(asset, revision["id"])] != image:
                        db.execute("UPDATE hoard_revisions SET preview = ? WHERE asset_id = ? AND revision_id = ?",
                                   (image, asset, revision["id"]))
                        known[(asset, revision["id"])] = image
                    continue
                source = revision.get("asset") if isinstance(revision.get("asset"), dict) else {}
                numbers[asset] = numbers.get(asset, 0) + 1
                digest = _text(revision.get("sha256")) or _text(source.get("digest")) or _text(source.get("sha256"))
                db.execute("""
                    INSERT INTO hoard_revisions (asset_id, revision_id, number, parent_id, board_id, title, kind,
                        digest, url, source_uid, job_id, created, preview) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (asset, revision["id"], numbers[asset], _text(revision.get("parent")), key[0],
                      _text(revision.get("title")), _text(revision.get("kind")), digest, _text(revision.get("url")),
                      _text(source.get("uid")), _text(revision.get("jobId")), _text(revision.get("created")), image))
                known[(asset, revision["id"])] = image
                touched.add(asset)
                added += 1
        for asset in touched:
            db.execute("UPDATE hoard_assets SET updated = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?", (asset,))
        return added

    @staticmethod
    def _states(db, boards, current, bound):
        for key, card in current.items():
            board_id, stage, card_id = key
            approval = boards.approval(board_id, stage, card_id)
            current_revision = _current_revision(card)
            approved = None
            status = "draft"
            if approval:
                approved = approval.get("revisionId")
                if boards.stale(approval):
                    status = "needs_review"
                elif current_revision == approved:
                    status = "approved"
                else:
                    status = "changes_pending"
            db.execute("""UPDATE hoard_placements SET current_revision = ?, approved_revision = ?, status = ?
                          WHERE board_id = ? AND stage = ? AND card_id = ?""",
                       (current_revision, approved, status, *key))

        # The first board, in creation order, speaks for the asset as a whole: its latest phase and there the
        # approved, picked or main-direction placement.
        primary = {}
        for row in db.execute("SELECT rowid, * FROM hoard_placements ORDER BY rowid"):
            primary.setdefault(row["asset_id"], []).append(row)
        for asset in [r["id"] for r in db.execute("SELECT id FROM hoard_assets")]:
            rows = primary.get(asset)
            if not rows:
                db.execute("""UPDATE hoard_assets SET status = 'unplaced', current_revision = NULL,
                              approved_revision = NULL, active_board = NULL WHERE id = ? AND status != 'unplaced'""",
                           (asset,))
                continue
            board_id = rows[0]["board_id"]
            lead = _lead([r for r in rows if r["board_id"] == board_id], boards)
            db.execute("""UPDATE hoard_assets SET status = ?, current_revision = ?, approved_revision = ?, phase = ?,
                          active_board = ? WHERE id = ?""",
                       (lead["status"], lead["current_revision"], lead["approved_revision"], lead["stage"],
                        board_id, asset))

    @staticmethod
    def _derived(db, boards, current, bound):
        db.execute("DELETE FROM hoard_representations WHERE origin = 'derived'")
        db.execute("DELETE FROM hoard_dependencies WHERE origin = 'derived'")
        reps = {}
        for key, card in current.items():
            asset = bound[key]
            for revision in card["revisions"]:
                if not isinstance(revision, dict) or not _text(revision.get("id")):
                    continue
                for role, ref, label in _representations(key[1], revision):
                    reps[(asset, role, _json(ref))] = (_text(label), revision["id"])
        for (asset, role, ref), (label, revision) in reps.items():
            db.execute("""INSERT INTO hoard_representations (id, asset_id, role, ref, label, revision_id, origin)
                          VALUES (?, ?, ?, ?, ?, ?, 'derived')""", (str(uuid4()), asset, role, ref, label, revision))

        # A pin on a removed card still names its asset, so removing a card never silently drops the inputs of
        # approvals that depend on it (19-B).
        removed = {}
        for r in db.execute("SELECT board_id, card_id, asset_id FROM hoard_removed_cards"):
            removed.setdefault((r["board_id"], r["card_id"]), set()).add(r["asset_id"])

        def target(pin):
            if not isinstance(pin, dict):
                return None
            found = bound.get((pin.get("boardId"), pin.get("stage"), pin.get("cardId")))
            if found:
                return found
            assets = removed.get((pin.get("boardId"), pin.get("cardId"))) or set()
            return next(iter(assets)) if len(assets) == 1 else None

        deps = set()
        for key, card in current.items():
            asset = bound[key]
            approval = boards.approval(*key)
            if approval:
                deps.update((asset, target(pin), "approval_input") for pin in approval.get("dependencies") or [])
            for revision in card["revisions"]:
                if isinstance(revision, dict):
                    deps.update((asset, target(pin), "draft_input") for pin in revision.get("dependencies") or [])
            parent = boards.boards[key[0]].get("parent")
            deps.add((asset, target(parent), "parent_board"))
        # An active approval whose card is no longer on the board keeps its inputs on the card's asset.
        for board_id, board in boards.boards.items():
            for stage, frame in (board.get("frames") or {}).items():
                approval = _active_approval(frame) if isinstance(frame, dict) else None
                if not approval or (board_id, stage, approval.get("cardId")) in current:
                    continue
                asset = target({"boardId": board_id, "stage": stage, "cardId": approval.get("cardId")})
                if asset:
                    deps.update((asset, target(pin), "approval_input") for pin in approval.get("dependencies") or [])
        for asset, depends_on, role in deps:
            if depends_on and depends_on != asset:
                db.execute("INSERT OR IGNORE INTO hoard_dependencies VALUES (?, ?, ?, 'derived')",
                           (asset, depends_on, role))

    # Queries ----------------------------------------------------------------------------

    @staticmethod
    def _boards(db):
        row = db.execute("SELECT data FROM documents WHERE key = 'boards'").fetchone()
        return _Boards(json.loads(row["data"]) if row else {})

    def _board_titles(self, db, boards=None):
        return {k: v.get("title") for k, v in (boards or self._boards(db)).boards.items()}

    @staticmethod
    def _active_branch(db, row, boards):
        """The direction the asset's lead placement sits in, when its phase has alternatives."""
        rows = db.execute("SELECT rowid, * FROM hoard_placements WHERE asset_id = ? AND board_id = ? ORDER BY rowid",
                          (row["id"], row["active_board"])).fetchall()
        if not rows:
            return None
        lead = _lead(rows, boards)
        return boards.lane_name(lead["board_id"], lead["stage"], lead["card_id"])

    @staticmethod
    def _numbers(db, asset):
        return {r["revision_id"]: r["number"] for r in db.execute(
            "SELECT revision_id, number FROM hoard_revisions WHERE asset_id = ?", (asset,))}

    def _summary(self, db, row, titles, boards=None):
        numbers = self._numbers(db, row["id"])
        current = db.execute("SELECT preview, source_uid, url FROM hoard_revisions WHERE asset_id = ? AND revision_id = ?",
                             (row["id"], row["current_revision"])).fetchone()
        placements = db.execute("SELECT COUNT(*) FROM hoard_placements WHERE asset_id = ?", (row["id"],)).fetchone()[0]
        roles = sorted({r["role"] for r in db.execute(
            "SELECT role FROM hoard_representations WHERE asset_id = ?", (row["id"],))})
        return {
            "id": row["id"], "name": row["name"], "type": row["type"], "status": row["status"],
            "locked": bool(db.execute("SELECT 1 FROM hoard_asset_locks WHERE asset_id = ?", (row["id"],)).fetchone()),
            "phase": row["phase"], "phaseLabel": boards.label(row["active_board"], row["phase"]) if boards else STAGES.get(row["phase"]),
            "currentRevision": numbers.get(row["current_revision"]),
            "approvedRevision": numbers.get(row["approved_revision"]),
            "revisions": len(numbers), "placements": placements, "representations": roles,
            "board": row["active_board"], "boardTitle": titles.get(row["active_board"]),
            "created": row["created"], "updated": row["updated"],
            "thumbnail": current["preview"] if current else None,
            "sourceUid": current["source_uid"] if current else None,
            "activeBranch": self._active_branch(db, row, boards) if boards else None,
        }

    def list(self):
        with self.workspace._connect() as db:
            boards = self._boards(db)
            titles = self._board_titles(db, boards)
            return [self._summary(db, row, titles, boards)
                    for row in db.execute("SELECT * FROM hoard_assets ORDER BY created, rowid")]

    def get(self, asset_id):
        with self.workspace._connect() as db:
            row = db.execute("SELECT * FROM hoard_assets WHERE id = ?", (asset_id,)).fetchone()
            if not row:
                raise FileNotFoundError(asset_id)
            boards = self._boards(db)
            titles = self._board_titles(db, boards)
            numbers = self._numbers(db, asset_id)
            result = self._summary(db, row, titles, boards)
            result["placements"] = [{
                "board": r["board_id"], "boardTitle": titles.get(r["board_id"]), "stage": r["stage"],
                "stageLabel": boards.label(r["board_id"], r["stage"]), "card": r["card_id"], "status": r["status"],
                "branch": boards.lane_name(r["board_id"], r["stage"], r["card_id"]),
                "currentRevision": numbers.get(r["current_revision"]),
                "approvedRevision": numbers.get(r["approved_revision"]),
            } for r in db.execute("SELECT * FROM hoard_placements WHERE asset_id = ? ORDER BY rowid", (asset_id,))]
            result["revisionHistory"] = [{
                "id": r["revision_id"], "number": r["number"], "title": r["title"], "kind": r["kind"],
                "parent": numbers.get(r["parent_id"]), "board": r["board_id"], "boardTitle": titles.get(r["board_id"]),
                "sha256": r["digest"], "url": r["url"], "sourceUid": r["source_uid"], "jobId": r["job_id"],
                "author": "agent" if r["job_id"] else "person", "created": r["created"], "image": r["preview"],
            } for r in db.execute("SELECT * FROM hoard_revisions WHERE asset_id = ? ORDER BY number", (asset_id,))]
            result["representationList"] = [{
                "id": r["id"], "role": r["role"], "ref": json.loads(r["ref"]), "label": r["label"],
                "revision": numbers.get(r["revision_id"]), "origin": r["origin"],
            } for r in db.execute("SELECT * FROM hoard_representations WHERE asset_id = ? ORDER BY origin, role, rowid",
                                  (asset_id,))]
            names = {r["id"]: r["name"] for r in db.execute("SELECT id, name FROM hoard_assets")}
            result["dependencies"] = [{"asset": r["depends_on"], "name": names.get(r["depends_on"]),
                                       "role": r["role"], "origin": r["origin"]}
                                      for r in db.execute("SELECT * FROM hoard_dependencies WHERE asset_id = ?",
                                                          (asset_id,))]
            result["dependents"] = [{"asset": r["asset_id"], "name": names.get(r["asset_id"]),
                                     "role": r["role"], "origin": r["origin"]}
                                    for r in db.execute("SELECT * FROM hoard_dependencies WHERE depends_on = ?",
                                                        (asset_id,))]
            result["impact"] = [{"asset": other, "name": names[other]}
                                for other in self._downstream(db, asset_id)]
            return result

    @staticmethod
    def _downstream(db, asset_id):
        # UNION deduplicates diamonds and terminates even on cyclic legacy graphs.
        return [r[0] for r in db.execute("""
            WITH RECURSIVE affected(id) AS (
                SELECT asset_id FROM hoard_dependencies WHERE depends_on = ?
                UNION
                SELECT d.asset_id FROM hoard_dependencies d JOIN affected a ON d.depends_on = a.id
            )
            SELECT a.id FROM affected a JOIN hoard_assets h ON h.id = a.id
            WHERE a.id != ? ORDER BY h.name COLLATE NOCASE, a.id""", (asset_id, asset_id))]

    def placement(self, board_id, stage, card_id):
        with self.workspace._connect() as db:
            row = db.execute("SELECT asset_id FROM hoard_placements WHERE board_id = ? AND stage = ? AND card_id = ?",
                             (board_id, stage, card_id)).fetchone()
        if not row:
            raise FileNotFoundError(card_id)
        return self.get(row["asset_id"])

    # Explicit edits ---------------------------------------------------------------------

    def _require(self, db, asset_id):
        if not db.execute("SELECT 1 FROM hoard_assets WHERE id = ?", (asset_id,)).fetchone():
            raise FileNotFoundError(asset_id)

    @staticmethod
    def _editable(db, asset_id):
        row = db.execute("""SELECT a.name, l.asset_id FROM hoard_assets a
                            LEFT JOIN hoard_asset_locks l ON a.id = l.asset_id WHERE a.id = ?""",
                         (asset_id,)).fetchone()
        if not row:
            raise FileNotFoundError(asset_id)
        if row["asset_id"]:
            raise AssetLocked(f'{row["name"]} is locked. Undo the edit or unlock it in Library → Hoard assets.')

    def set_lock(self, asset_id, body):
        if not isinstance(body, dict) or type(body.get("locked")) is not bool:
            raise ValueError("Choose lock or unlock.")
        with self.lock, self.workspace._connect(write=True) as db:
            self._require(db, asset_id)
            if body["locked"]:
                db.execute("INSERT OR IGNORE INTO hoard_asset_locks VALUES (?)", (asset_id,))
            else:
                name = db.execute("SELECT name FROM hoard_assets WHERE id = ?", (asset_id,)).fetchone()[0]
                if body.get("confirm") != name:
                    raise ValueError("Type the asset name to confirm unlocking.")
                db.execute("DELETE FROM hoard_asset_locks WHERE asset_id = ?", (asset_id,))
        return self.get(asset_id)

    def update(self, asset_id, changes):
        """Rename the display name or set the type. Files and card captions stay as they are."""
        if not isinstance(changes, dict) or not set(changes) <= {"name", "type"} or not changes:
            raise ValueError("Change the asset name or type.")
        fields = {}
        if "name" in changes:
            fields["name"] = _clean(changes["name"], "asset name")
        if "type" in changes:
            fields["type"] = _clean(changes["type"], "asset type", TYPES)
        with self.lock, self.workspace._connect(write=True) as db:
            self._editable(db, asset_id)
            for field, value in fields.items():
                db.execute(f"UPDATE hoard_assets SET {field} = ?, updated = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') "
                           "WHERE id = ?", (value, asset_id))
        return self.get(asset_id)

    def add_representation(self, asset_id, body, representation_id=None):
        """Record a source that Hoard cannot infer, such as a Blender object or Unreal path."""
        if not isinstance(body, dict):
            raise ValueError("Describe the representation.")
        role = _clean(body.get("role"), "representation role", ROLES)
        ref = body.get("ref")
        if not isinstance(ref, dict) or not ref or len(ref) > 8 or not all(
                isinstance(k, str) and k and isinstance(v, str) and v.strip() and len(v) <= 1024
                and not any(ord(ch) < 32 for ch in v) for k, v in ref.items()):
            raise ValueError("A representation needs a reference of short text fields, such as file and object.")
        label = _clean(body["label"], "label") if body.get("label") else None
        with self.lock, self.workspace._connect(write=True) as db:
            self._editable(db, asset_id)
            if representation_id is not None:
                self._manual(db, asset_id, representation_id)
                # Preserve the ID, and leave the old link intact on a duplicate or failed edit.
                changed = db.execute("""UPDATE OR IGNORE hoard_representations SET role = ?, ref = ?, label = ?
                                        WHERE id = ? AND asset_id = ? AND origin = 'manual'""",
                                     (role, _json(ref), label, representation_id, asset_id))
                if not changed.rowcount:
                    raise ValueError("This asset already has that link.")
            else:
                db.execute("""INSERT OR IGNORE INTO hoard_representations (id, asset_id, role, ref, label, origin)
                              VALUES (?, ?, ?, ?, ?, 'manual')""", (str(uuid4()), asset_id, role, _json(ref), label))
        return self.get(asset_id)

    @staticmethod
    def _manual(db, asset_id, representation_id):
        row = db.execute("SELECT origin FROM hoard_representations WHERE id = ? AND asset_id = ?",
                         (representation_id, asset_id)).fetchone()
        if not row:
            raise FileNotFoundError(representation_id)
        if row["origin"] != "manual":
            raise ValueError("Revision links are read-only. Add a new revision to change the source.")

    def remove_representation(self, asset_id, representation_id):
        with self.lock, self.workspace._connect(write=True) as db:
            self._editable(db, asset_id)
            self._manual(db, asset_id, representation_id)
            db.execute("DELETE FROM hoard_representations WHERE id = ?", (representation_id,))
        return self.get(asset_id)

    def set_dependency(self, asset_id, body, remove=False):
        if not isinstance(body, dict):
            raise ValueError("Choose a dependency.")
        target = _clean(body.get("asset"), "dependency")
        # Legacy manual entries using reserved roles can still be removed.
        role = _clean(body.get("role", "uses"), "dependency role", DEPENDENCY_ROLES if remove else MANUAL_ROLES)
        if target == asset_id:
            raise ValueError("An asset cannot depend on itself.")
        with self.lock, self.workspace._connect(write=True) as db:
            self._editable(db, asset_id)
            self._require(db, target)
            if remove:
                db.execute("DELETE FROM hoard_dependencies WHERE asset_id = ? AND depends_on = ? AND role = ? "
                           "AND origin = 'manual'", (asset_id, target, role))
            else:
                if target in self._downstream(db, asset_id):
                    raise ValueError("That asset already depends on this one. Adding it would create a cycle.")
                db.execute("INSERT OR IGNORE INTO hoard_dependencies VALUES (?, ?, ?, 'manual')",
                           (asset_id, target, role))
        return self.get(asset_id)

