"""Gate briefs shared by the browser and paired chats, and browser-free draft delivery."""
import json
from contextlib import suppress
from datetime import datetime, timezone
from pathlib import Path
from uuid import NAMESPACE_OID, uuid4, uuid5

from picks import set_pick
import agent_context
import draft_review
import gate_control
from registry import KIND_MODES, _Boards, gate_mode
from workspace import Conflict


DEFAULTS = json.loads(Path(__file__).with_name("workflow_defaults.json").read_text(encoding="utf-8"))


def source(document, board_id, stage, card_id, revision_id, *, local=False):
    visible = document["data"]["boards"] if local else gate_control.shared_boards(document)
    board = next((b for b in visible if b["id"] == board_id), None)
    if not board or stage not in board.get("frames", {}):
        raise ValueError("Source board or gate is unavailable.")
    card = next((c for c in board["frames"][stage]["cards"]
                 if c.get("id") == card_id and c.get("kind") != "note" and not c.get("private")), None)
    revision = next((r for r in (card or {}).get("revisions", []) if r["id"] == revision_id), None)
    if not revision:
        raise ValueError("Source changed. Inspect the gates again.")
    if revision.get("kind") == "Checkpoint" or revision.get("unfinished"):
        raise ValueError("Finish the draft before using it.")
    return board, card, revision


def _frames(gates):
    return {g["id"]: dict(cards=[], pick=None, evidence={}, approvals=[], approvalId=None) for g in gates}


def _concept(workspace, project, path):
    """A project picture as the first concept card, the way the page adds one."""
    name, data = draft_review.candidate(path, project, workspace.root, "none")  # no job, so no job output folder
    draft_review.picture(data)
    file = workspace.upload(name, data)
    title = Path(name).stem
    revision = dict(id=str(uuid4()), title=title, kind="Concept reference", url=file["url"], sha256=file["sha256"],
                    created=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    return dict(id=str(uuid4()), kind="draft", caption=title, revisionId=revision["id"], revisions=[revision],
                x=0, y=22, w=280, h=158)


def create_board(workspace, db, client, token, body, project):
    """Make one board per request ID: an asset board with chosen gates, or a whole animation or VFX workflow. A concept picture is chosen for the next gates, never approved."""
    worker, request = gate_control.identify(body)
    fields = {k: body[k] for k in ("title", "brief", "gates", "mode", "concept") if k in body}
    payload = json.dumps(dict(fields, action="create_board"), sort_keys=True)
    # The ID follows from the request, so a retry after a crash between the two databases finds the saved board.
    board_id = str(uuid5(NAMESPACE_OID, "/".join((client, token, request))))
    document = workspace.load("boards")
    exists = any(b["id"] == board_id for b in document["data"].get("boards", []))
    old = gate_control.find_command(db, client, token, request)
    if old:
        if old["payload"] != payload:
            raise ValueError("Choose a new command ID for a different request.")
        if not exists:
            raise ValueError("This board was removed. Use a new request ID to make another one.")
        return dict(board=board_id, revision=document["revision"], created=False)
    title, brief, kinds = fields.get("title"), fields.get("brief", ""), fields.get("gates")
    # The same limits as New storyboard in web/storyboard.js.
    if not isinstance(title, str) or not 0 < len(title.strip()) <= 100:
        raise ValueError("Name the board in up to 100 characters.")
    if not isinstance(brief, str) or len(brief) > 4000:
        raise ValueError("Use up to 4000 characters for the brief.")
    mode = fields.get("mode", "asset")
    if mode != "asset":
        if not isinstance(mode, str) or mode not in DEFAULTS["templates"]:
            raise ValueError(f"Choose a mode: asset, {', '.join(DEFAULTS['templates'])}.")
        if "gates" in fields or "concept" in fields:
            raise ValueError("Use gates and concept only for an asset board.")
        gates = DEFAULTS["templates"][mode]["gates"]
    elif (not isinstance(kinds, list) or not kinds or any(not isinstance(k, str) or k not in DEFAULTS["gates"] for k in kinds)
            or len(set(kinds)) != len(kinds)):
        raise ValueError(f"Choose each gate once, in working order, from: {', '.join(DEFAULTS['gates'])}.")
    elif "concept" in kinds[1:]:
        raise ValueError("Concept stays first.")
    elif "concept" in fields and kinds[0] != "concept":
        raise ValueError("Add the concept gate for this picture.")
    else:
        gates = [DEFAULTS["gates"][kind] for kind in kinds]
    board = dict(id=board_id, title=title.strip(), recipe=mode, mode=mode, brief=brief.strip(), parent=None,
                 gates=gates, finalReview=True, stage=gates[0]["id"], frames=_frames(gates))
    if "concept" in fields:
        card = _concept(workspace, project, fields["concept"])
        board["frames"]["concept"]["cards"].append(card)
        set_pick(board["frames"]["concept"], card, card["revisions"][0], "agent", agent=client, user_request=fields.get("brief", ""))
    for _ in range(3):
        if exists:
            break
        document["data"].setdefault("boards", []).append(board)
        try:
            document = workspace.save("boards", document["revision"], document["data"], reconcile=True)
            break
        except Conflict:
            document = workspace.load("boards")
    else:
        raise ValueError("Boards are being saved. Send the same request again.")
    gate_control.record(db, (client, token, request), board_id, document["revision"], payload, "created",
                        dict(worker=worker))
    return dict(board=board_id, revision=document["revision"], created=True)


def _lane_notes(frame, card, revision_id):
    """The notes that apply to a card, kept with its approval. The same rule as laneNotes in web/alternatives.js."""
    cards = {c.get("id"): c for c in frame["cards"]}

    def applies(note):
        pin = note.get("pin") or {}
        if pin and (pin.get("revisionId") != revision_id or pin.get("from")):
            return False
        return note.get("global") is True or cards.get(pin.get("cardId"), note).get("branch") == card.get("branch")
    return [c for c in frame["cards"] if c.get("kind") == "note" and applies(c)]


def _fits(board, revision, chosen=None):
    """Whether a draft was made from the cards that are picked, or in chosen (gate -> card id), in earlier gates."""
    path = {**{stage: frame.get("pick") for stage, frame in board["frames"].items()}, **(chosen or {})}
    return all(pin.get("boardId") != board["id"] or path.get(pin["stage"]) in (None, pin["cardId"])
               for pin in revision.get("dependencies") or [])


def approve(db, document, board, command, client, *, previews, capture):
    """Approve one exact draft for a person who asked their chat to. The record always says that a chat made it.

    Hoard cannot check what the person said, so their switch on the board decides, and nothing is overridden here."""
    from connections import AGENTS
    stage, card_id, revision_id = command["gate"], command.get("card"), command.get("revision_id")
    gate = next(g for g in board["gates"] if g["id"] == stage)
    frame = board["frames"][stage]
    if board.get("chatApprovals") is not True:
        raise ValueError("Approvals from a chat are off for this board. The designer can approve in Hoard or turn them on under Gates.")
    if gate.get("locked"):
        raise ValueError(f'Only the designer can approve {gate["label"]}. This gate is locked.')
    if gate_control.launched(db) or (frame.get("run") and not frame["run"].get("error")):
        raise ValueError("Wait for the current job before approving.")
    asked = command.get("user_request")
    if not isinstance(asked, str) or not 0 < len(asked.strip()) <= 500:
        raise ValueError("Give what the user asked for in user_request, in up to 500 characters.")
    _, card, revision = source(document, board["id"], stage, card_id, revision_id)
    if card["revisionId"] != revision_id or _Boards(document["data"]).stale(revision):
        raise ValueError("Review the changed source first.")
    if frame.get("pick") not in (None, card_id):
        raise ValueError("Another draft is chosen for this gate. The designer can choose this one on the board.")
    if not frame.get("pick") and not _fits(board, revision):
        raise ValueError("This draft was made from other cards than the chosen ones. The designer can choose it on the board.")
    if (revision.get("assessment") or {}).get("passed") is False:
        raise ValueError(f'A check failed. {revision["assessment"].get("summary", "")} Only the designer can override it.')
    required, confirmed = gate.get("checks", []), command.get("checks", [])
    if not isinstance(confirmed, list) or any(check not in confirmed for check in required):
        raise ValueError("Confirm every check of this gate in checks: " + json.dumps(required, ensure_ascii=False))
    boards = _Boards(document["data"])
    earlier = boards.approval(board["id"], stage, card_id)
    if earlier and earlier["revisionId"] == revision_id and not boards.stale(earlier):
        raise ValueError("This draft is already approved.")
    approval = dict(id=str(uuid4()), cardId=card_id, revisionId=revision_id, rationale="",
                    by=dict(agent=AGENTS[client][0], request=asked.strip()), checks={check: True for check in required},
                    dependencies=upstream(board, stage, skipped=(board.get("flow") or {}).get("skip", ()), previews=previews()),
                    created=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    snapshot=dict(caption=card.get("caption", ""), revision=revision, brief=board.get("brief", ""),
                                  notes=_lane_notes(frame, card, revision_id)))
    if boards.stale(approval):
        raise ValueError("An earlier gate changed. Review that one first.")
    if revision.get("asset"):
        frozen = capture(revision["asset"])
        if frozen.get("referenceOnly"):
            raise ValueError("Hoard cannot keep a copy of this library file, only its fingerprint. The designer can accept that in Hoard.")
        known = next((a["snapshot"]["revision"].get("sha256") for a in frame.get("approvals", []) if a["revisionId"] == revision_id), None)
        if known and known != frozen["sha256"]:
            raise ValueError("The library file changed. The designer can add its current version as a new revision.")
        approval["snapshot"]["revision"] = {**revision, **frozen}
    frame.setdefault("approvals", []).append(approval)
    frame["approvalId"] = approval["id"]
    if not frame.get("pick"):
        set_pick(frame, card, revision, "agent", agent=AGENTS[client][0], user_request=asked.strip())
    frame.pop("passed", None)


def ensure_workflow(workspace, body):
    """Reuse a linked board for the exact parent version. Never retarget an existing board."""
    mode = body.get("mode")
    if not isinstance(mode, str) or mode not in DEFAULTS["templates"]:
        raise ValueError("Choose animation_layered or vfx_layered.")
    fields = ("board", "stage", "card", "revision_id")
    if any(not isinstance(body.get(key), str) or not body[key] for key in fields):
        raise ValueError("Choose a saved board, gate, card and revision.")
    pin = dict(boardId=body["board"], stage=body["stage"], cardId=body["card"], revisionId=body["revision_id"])
    for _ in range(3):
        document = workspace.load("boards")
        parent, card, revision = source(document, body["board"], body["stage"], body["card"], body["revision_id"])
        matches = [b for b in gate_control.shared_boards(document) if b.get("mode") == mode
                   and all((b.get("parent") or {}).get(k) == v for k, v in pin.items())]
        if len(matches) > 1:
            raise ValueError("Several linked boards match. Choose one from inspect_gates.")
        if matches:
            return dict(board=matches[0]["id"], revision=document["revision"], created=False)
        if workspace.changed_since({parent["id"]}, body.get("revision")):
            raise ValueError("Board changed. Inspect the gates again.")
        setup = DEFAULTS["templates"][mode]
        title = card.get("caption") or parent["title"]
        frames = _frames(setup["gates"])
        child = dict(**setup, id=str(uuid4()), title=title[:80] + (" · Animation" if mode == "animation_layered" else " · VFX"),
                     recipe=mode, brief=parent.get("brief", ""), parent=dict(pin, snapshot=revision),
                     stage=setup["gates"][0]["id"], frames=frames)
        document["data"]["boards"].append(child)
        try:
            saved = workspace.save("boards", document["revision"], document["data"], reconcile=True)
            return dict(board=child["id"], revision=saved["revision"], created=True)
        except Conflict:
            continue
    raise ValueError("Board changed. Inspect the gates again.")


def is_model(rev, index=None):
    url, _ = agent_context.media(rev, index or {})
    return str(url).lower().endswith((".glb", ".gltf", ".obj", ".fbx", ".blend"))


def _current(card):
    return next((r for r in card.get("revisions", []) if r["id"] == card.get("revisionId")), {})


def _references(command):
    return [dict(boardId=r["board"], stage=r["stage"], cardId=r["card"], revisionId=r["revision_id"], cardOnly=True)
            for r in command.get("references", [])]


def _behind(board, pins, skipped=()):
    """Breadth first. Two conflicting pins at the same distance need an explicit choice."""
    found = {}
    pending = list(pins)
    while pending:
        level, pending = pending, []
        here = {}
        for pin in level:
            stage = pin["stage"]
            if pin.get("boardId") != board["id"] or stage in skipped or stage in found:
                continue
            card = next((c for c in board["frames"].get(stage, {}).get("cards", [])
                         if c.get("id") == pin["cardId"] and c.get("kind") != "note" and not c.get("private")), None)
            version = next((r for r in (card or {}).get("revisions", []) if r["id"] == pin["revisionId"]), None)
            if not version:
                continue
            exact = dict(boardId=board["id"], stage=stage, cardId=card["id"], revisionId=version["id"], cardOnly=True)
            if stage in here and here[stage] != exact:
                raise ValueError(f"Several versions fit {stage}. Pass one in references.")
            if stage not in here:
                here[stage] = exact
                pending.extend(p for p in version.get("dependencies") or [] if p.get("role") != "context")
        found.update(here)
    return found


def unpicked(document, board, command, skipped=(), previews=None, local=False):
    """Resolve named sources before picks and unambiguous draft fallbacks."""
    refs = _references(command)
    roots = []
    for pin in refs:
        _, _, rev = source(document, pin["boardId"], pin["stage"], pin["cardId"], pin["revisionId"], local=local)
        if pin["boardId"] == board["id"] and pin["stage"] in skipped:
            raise ValueError("A skipped gate cannot supply an input.")
        # Extra motion clips supplied alongside a model stay separate.
        if (pin["boardId"] == board["id"] and rev.get("url","").lower().endswith((".mp4",".webm"))
                and any(g["id"] == pin["stage"] and KIND_MODES.get(g["kind"]) == "asset"
                        for g in gate_control.stages(board))):
            continue
        roots.append(pin)
    if command.get("card"):
        roots.append(dict(boardId=board["id"], stage=command["gate"], cardId=command["card"],
                          revisionId=command["revision_id"]))
    chosen = _behind(board, roots, skipped)
    gates = gate_control.stages(board)
    index = next(i for i,g in enumerate(gates) if g["id"] == command["gate"])
    for gate in reversed(gates[:index]):
        stage = gate["id"]
        frame = board["frames"][stage]
        if stage in chosen or stage in skipped:
            continue
        card = next((c for c in frame["cards"] if c.get("id") == frame.get("pick") and c.get("kind") != "note"), None)
        if card:
            revision_id = (frame.get("pickInfo") or {}).get("revisionId", card["revisionId"])
        else:
            drafts = {}
            for candidate in frame["cards"]:
                rev = _current(candidate)
                if (rev and not candidate.get("private") and candidate.get("kind") != "note"
                        and not rev.get("earlier") and rev.get("kind") != "Checkpoint" and not rev.get("unfinished")
                        and (candidate.get("branch") or "@main") == "@main"
                        and (rev.get("assessment") or {}).get("passed") is not False
                        and _fits(board, rev, {k:v["cardId"] for k,v in chosen.items()})):
                    drafts[rev.get("jobId") or candidate["id"]] = candidate
            if len(drafts) > 1:
                raise ValueError(f'{gate["label"]} has {len(drafts)} drafts and none is picked. Pass one in references.')
            if not drafts:
                continue
            card = next(iter(drafts.values()))
            revision_id = card["revisionId"]
        pin = dict(boardId=board["id"],stage=stage,cardId=card["id"],revisionId=revision_id,cardOnly=True)
        for key, ancestor in _behind(board, [pin], skipped).items():
            chosen.setdefault(key, ancestor)
    return chosen


def thread(board, stage, models=None, skipped=()):
    gates = gate_control.stages(board)
    index = next(i for i,g in enumerate(gates) if g["id"] == stage)
    choices = []
    for gate in reversed(gates[:index]):
        key = gate["id"]
        if key in skipped:
            continue
        frame = board["frames"][key]
        pin = (models or {}).get(key)
        if not pin:
            from picks import picked
            rev = picked(frame)
            if not rev:
                continue
            pin = dict(boardId=board["id"],stage=key,cardId=frame["pick"],revisionId=rev["id"],cardOnly=True)
        card = next(c for c in frame["cards"] if c.get("id") == pin["cardId"])
        rev = next(r for r in card["revisions"] if r["id"] == pin["revisionId"])
        choices.append((gate["kind"],pin,rev))
    if parent := board.get("parent"):
        pin = {k: parent[k] for k in ("boardId","stage","cardId","revisionId")}
        choices.append((None,dict(pin,cardOnly=True),parent.get("snapshot") or {}))
    return choices


def upstream(board, stage, models=None, skipped=(), previews=None):
    """The part of the thread a job is pinned to: when it changes, the result needs review."""
    gates = gate_control.stages(board)
    index = next(i for i, g in enumerate(gates) if g["id"] == stage)
    choices = thread(board, stage, models, skipped)

    # Match web/gates.js sources. A palette is a reference, never a base model.
    def first(kind):
        return next((pin for key, pin, _ in choices if key == kind), None)

    kind = gates[index]["kind"]
    direction = first("concept")
    primary = next((pin for key, pin, _ in choices if key != "palette"), None)
    mode = gate_mode(board, stage)
    meshes = [(key, pin) for key, pin, rev in choices if is_model(rev, previews)]
    motion = model = None
    bake = first("sculpt") if kind == "uv" else None
    if mode == "asset":
        mesh = next((pin for _, pin in meshes if pin != bake), bake)  # UVs go on the geometry. The sculpt is baked onto it.
        primary = (direction if kind == "whitebox" else mesh) or primary
    elif mode:  # Classic boards have no mode.
        model = next((pin for key, pin in meshes if KIND_MODES.get(key) == "asset"), None)
        if mode == "vfx_layered":
            motion = next((pin for key, pin, _ in choices if KIND_MODES.get(key) == "animation_layered"), None)
    palette = first("palette") if kind in ("style_sheet", "materials", "texturing", "variants") else None
    selected = []
    for pin in (primary, direction, first("style_sheet"), palette, bake, motion, model, first(None)):
        if pin and pin not in selected:
            selected.append(pin)
    return selected


def brief(workspace, document, board, command, *, local=False, previews=None, skipped=(), spatial="", chosen=None, preview=False, capture=None):
    """Canonical saved gate brief. Local direct runs may also use the person's private boards.

    `chosen` is gate -> card id for cards to use where nobody picked one. See unpicked."""
    previews = previews or {}
    stage = command["gate"]
    gate = next(g for g in gate_control.stages(board) if g["id"] == stage)
    prompt = gate.get("instructions") or DEFAULTS["prompts"].get(gate["kind"]) or gate["label"]
    note = command.get("note", "").strip()
    context = [board["title"], board.get("brief", ""), gate["label"]]
    versions = []
    inputs, pins, reviews, route = [], [], [], {"lane": "@main"}

    def add_file(name, url, background=False, role=None):
        if not url:
            return
        shared = next((item for item in inputs if item["url"] == url), None)
        if shared is None:
            shared = dict(name=name[:240], url=url)
            if background:
                shared["background"] = True
            inputs.append(shared)
        if not background:
            shared.pop("background", None)
        if role:
            shared["role"] = role

    revision_id = command.get("revision_id") or f"stage:{board['id']}:{stage}"

    def include(pin, direct=False, pinned=True):
        owner, card, rev = source(document, pin["boardId"], pin["stage"], pin["cardId"], pin["revisionId"], local=local)
        label = card.get("caption") or rev.get("title") or "Reference"
        if not any(all(v[k] == pin[k] for k in ("boardId","stage","cardId","revisionId")) for v in versions):
            versions.append({**pin, "caption":label, "version":card["revisions"].index(rev)+1,
                             "role":"edit" if direct else "build" if pinned else "context"})
        if capture and rev.get("asset") and not rev.get("retained") and not preview:
            frozen = capture(rev["asset"])
            if frozen.get("referenceOnly") or (rev.get("sha256") and frozen["sha256"] != rev["sha256"]):
                raise ValueError("This library version cannot be retained. Add the file as a draft.")
            rev = dict(rev, **frozen, retained=True)
        if direct:
            route.update(card=card["id"], revision=rev["id"], cardName=card.get("caption", ""),
                         lane=card.get("branch") or "@main")
        elif pinned and pin not in pins:
            pins.append(pin)
        label = card.get("caption") or rev.get("title") or "Reference"
        context.append(f"{owner['title']} / {pin['stage']} / {label}")
        url, view = agent_context.media(rev, previews)
        spatial = rev.get("spatial3d") or {}
        if direct and not url:
            raise ValueError("The selected draft has no file. Reconnect its source or start a fresh take.")
        add_file(label, url, not pinned, "spatial-attachment" if spatial and pinned else None)
        if view and view != url:
            add_file(label + " · view", view, True)
        if not pinned:
            return
        if spatial:
            add_file(label + " · 3D review", spatial.get("view"), role="spatial-attachment")
        detail = agent_context.fields(rev, "notes", "time", "cues", "markup", "spatial3d", "lighting", "assessment")
        if detail:
            reviews.append(dict(source=pin, file=url, **detail))
            for text in [rev.get("notes"), (rev.get("assessment") or {}).get("summary")]:
                if text:
                    context.append(text)
            for cue in rev.get("cues") or []:
                context.append(f"{cue.get('time')} s · {cue.get('label')}")
            for item in [*spatial.get("pins", []), *(rev.get("markup") or {}).get("layers", [])]:
                if item.get("text"):
                    context.append(f"{item.get('object') or label}: {item['text']}")
        approval = _Boards(document["data"]).approval(owner["id"], pin["stage"], card["id"])
        if approval and approval.get("revisionId") == rev["id"] and approval.get("rationale"):
            context.append(approval["rationale"])

    if command.get("card"):
        include(dict(boardId=board["id"], stage=stage, cardId=command["card"], revisionId=revision_id), True)
    references = _references(command)
    models = unpicked(document,board,command,skipped,previews,local) if chosen is None else chosen
    behind = upstream(board, stage, models, skipped, previews)
    if gate["id"] != gate_control.stages(board)[0]["id"] and not (behind or references or route.get("card")):
        raise ValueError("Choose at least one finished version to build from.")
    for pin in behind:
        include(pin)

    def linked(pin):
        with suppress(ValueError):
            include(pin, pinned=False)

    context.extend(agent_context.describe(board, stage, route, pins, linked, skipped))
    # The rest of the thread is reference only, so an outdated one is left out instead of stopping the run.
    for _, pin, _ in thread(board, stage, models, skipped):
        if pin not in behind and pin not in references:
            with suppress(ValueError):
                include(pin, pinned=False)
    if len(inputs) > 1:
        context.append("Build on the first input. The others are the rest of its thread, as reference.")
    for pin in references:
        if pin not in pins:
            include(pin)
    gate_control.check_lock(document, board["id"],stage,versions)
    if preview:
        return dict(versions=versions, dependencies=pins)
    if reviews:
        attachment = workspace.upload("reviews.json", json.dumps({"reviews": reviews}).encode())
        add_file("Saved review annotations", attachment["url"], role="spatial-data")
        context.append("Use reviews.json for saved annotations, masks, cues and transforms (Z up, metres).")
    if route.get("card"):
        prompt += ("\n\nRevise the selected draft in the first input. Preserve human edits and every unmentioned part. "
                   "Reuse existing parts and scripts where helpful. Check the change and its boundaries.")
        lane = _Boards(document["data"]).lane_name(board["id"], stage, route["card"])
        if lane:
            route["laneName"] = lane
            context.append(f"Work only on the {lane} alternative.")
    mode = gate_mode(board, stage)
    kind = gate["kind"]
    if mode in ("animation_layered", "vfx_layered") and kind not in (
            "anim_brief", "vfx_concept", "anim_integration", "vfx_integration", "in_game", "sound_cue",
            "evidence", "vfx_optimization"):
        output = ("a rigged GLB" if kind == "rig" else "a pose or preview sheet as PNG, or a playback clip"
                  if kind in ("key_poses", "shape", "vfx_color") else "an MP4 or WebM playback clip")
        prompt += f" Use the pinned inputs and event markers. Return {output}. Keep earlier work intact."
    if mode == "animation_layered":
        context.append("Keep the pinned rig and bone names. For a playable animation return an animated GLB. "
                       "Use MP4 or WebM for a requested playback preview.")
    if "only_parts" in command:
        import part_revision
        url = inputs[0]["url"]
        if not url.startswith("/drafts/") or not url.endswith(".glb"):
            raise ValueError("Select parts on a saved GLB draft.")
        original = workspace.draft(url.removeprefix("/drafts/")).read_bytes()
        subset = part_revision.compose(original, command["only_parts"])
        selected = workspace.upload("selection.glb", subset)
        if error := selected["modelStats"].get("error"):
            raise ValueError(error)
        inputs.insert(1, dict(name="selection.glb", url=selected["url"]))
        prompt = ("Edit only selection.glb (input 2). The full first input is for alignment and reference. "
                  "Return just the selected nodes in their original coordinate system with the same exact names. "
                  "Hoard combines them locally with every untouched part. Preserve existing texture maps.\n" +
                  (note or "Follow the saved review notes and spatial annotations."))
    context.append(spatial)
    summary = "\n".join(dict.fromkeys(line for line in context if line))
    if len(summary) > 27000:
        full = workspace.upload("context.json", json.dumps({"context": summary}).encode())
        add_file("Full board context.json", full["url"], role="spatial-data")
        summary = summary[:26500] + "\nFull context continues in the attached context.json."
    return dict(board=board["id"], stage=stage, revision=revision_id, route=route, dependencies=pins, versions=versions,
                **({"onlyParts":command["only_parts"]} if "only_parts" in command else {}),
                inputs=inputs, context=summary, request=prompt + ("\n\nChange this: " + note if note and "only_parts" not in command else ""))


def attach(workspace, job, result):
    """Append once with optimistic concurrency. Preserve every existing pick and approval."""
    for _ in range(3):
        doc = workspace.load("boards")
        board = next((b for b in gate_control.shared_boards(doc) if b["id"] == job["board"]), None)
        if not board or job["stage"] not in board["frames"]:
            raise ValueError("The destination is unavailable. Restore the board before resubmitting.")
        frame = board["frames"][job["stage"]]
        cards = frame["cards"]
        made = [card for card in cards if any(r.get("jobId") == job["id"] for r in card.get("revisions", []))]
        for card in made:
            if any(r.get("jobId") == job["id"] and r.get("sha256") == result["sha256"] for r in card["revisions"]):
                return card
        title = Path(result["name"]).stem
        revision = dict(result, id=str(uuid4()), jobId=job["id"], title=title, kind="Agent draft",
                        dependencies=job["dependencies"], sourceRevision=job["revision"])
        try:
            gate_control.check_target(doc, job)
            gate_control.check_lock(doc, board["id"], job["stage"], job["dependencies"])
        except ValueError:
            revision["earlier"] = True
        lane = job["route"].get("lane")
        siblings = [c for c in cards if (c.get("branch") or "@main") == (lane or "@main")]
        x = min((c.get("x", 0) for c in siblings), default=0)
        y = max((c.get("y", 0) + c.get("h", 220) + 30 for c in siblings), default=0)
        card = dict(id=str(uuid4()), kind="draft", caption=title, revisionId=revision["id"],
                    revisions=[revision], x=x, y=y, w=320, h=220)
        if original := job["route"].get("card") or (made and made[0]["id"]):
            card["alternativeOf"] = original
        if lane and any(b["id"] == lane for b in frame.get("branches", [])):
            card["branch"] = lane
        cards.append(card)
        try:
            workspace.save("boards", doc["revision"], doc["data"], reconcile=True)
            return card
        except Conflict:
            continue
    raise ValueError("Board busy. Submit this draft again.")
