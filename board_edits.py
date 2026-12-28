"""edit_board: an ordered batch of board changes from a paired chat. All of them are saved at once, or none.

The rules are those of the page, in web/gates.js, web/shapes.js and web/storyboard.js. A chat gets less where a
person has decided something: a locked gate, a personal pick and a failed measurement stay theirs."""
from copy import deepcopy
from datetime import datetime, timezone
import json
import math
from pathlib import Path
from uuid import uuid4

import draft_review
import gate_control
import picks
import server_runs
from workspace import Conflict

MAX_CHANGES, MAX_FILES = 50, 8
GATE_FIELDS = ("name", "instructions", "checks", "review", "agent_review", "models")
# Each operation is a method of Batch: its required fields, then its optional ones.
FIELDS = {
    "edit_details": ((), ("title", "brief", "final_review")),
    "edit_gate": (("gate",), GATE_FIELDS),
    "add_gate": (("tool",), ("after", *GATE_FIELDS)),
    "move_gate": (("gate", "position"), ()),
    "remove_gate": (("gate",), ()),
    "restore_gate": (("gate",), ()),
    "suggest_gate": (("gate", "name", "reason", "instructions"), ("tool",)),
    "add_card": (("gate", "path"), ("name",)),
    "rename_card": (("gate", "card", "name"), ()),
    "remove_card": (("gate", "card"), ("confirmed",)),
    "add_note": (("gate", "text"), ("card",)),
    "edit_note": (("gate", "card", "text"), ()),
    "show_version": (("gate", "card", "revision_id"), ()),
    "restore_version": (("gate", "card", "revision_id"), ()),
    "measure": (("gate", "card", "revision_id", "target", "source"), ("value",)),
    "inspect_versions": (("gate", "card"), ()),
    "handoff": ((), ()),
}
READS = {"inspect_versions", "handoff"}
RERUN = "rerun_script"  # makes a job, so it never shares a batch with unsaved changes
RERUN_FIELDS = {"op", "gate", "card", "revision_id"}
MEASUREMENTS = server_runs.DEFAULTS["measurements"]


def _text(change, key, limit, empty=False):
    value = change[key]
    if not isinstance(value, str) or len(value) > limit or "\x00" in value or not (empty or value.strip()):
        raise ValueError(f"Use {'up to' if empty else '1 to'} {limit} characters for {key}.")
    return value.strip()


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def handoff(board):
    """The same manifest as handoff in web/storyboard.js. It holds only notes that someone chose to share."""
    decisions = []
    for gate in gate_control.stages(board):
        frame = board["frames"][gate["id"]]
        choice = picks.record(frame)
        if not choice:
            continue
        info = {"by": "legacy", **(frame.get("pickInfo") or {})}
        card = next(c for c in frame["cards"] if c.get("id") == choice["cardId"])
        notes = [n for n in server_runs._lane_notes(frame, card, choice["revisionId"]) if n.get("private") is False]
        status = {"agent": f"Chosen by {info.get('agent')}", "range": "Picked by range", "person": "Picked by you"}
        decisions.append(dict(info, **choice, stage=gate["id"], automatic=info["by"] not in ("agent", "person"),
                              checks=frame.get("evidence", {}).get(choice["revisionId"], {}),
                              snapshot=dict(caption=card.get("caption", ""), revision=picks.picked(frame), notes=notes),
                              status=status.get(info["by"], "Picked")))
    return dict(format="hoard-handoff-v2", created=_now(), decisions=decisions,
                board={k: board.get(k) for k in ("id", "title", "recipe", "brief", "parent")},
                status=board["frames"].get("review", {}).get("reviewStatus") or "Draft")


class Batch:
    def __init__(self, db, document, board, agent, workspace, project, previews, capture):
        self.db, self.document, self.board, self.agent = db, document, board, agent
        self.workspace, self.project, self.previews, self.capture = workspace, project, previews, capture
        self.files = []  # Writes that cannot be taken back. They run after every change turned out valid.

    def run(self, change):
        if not isinstance(change, dict) or change.get("op") not in FIELDS:
            raise ValueError(f"Choose an op: {', '.join([*FIELDS, RERUN])}.")
        required, optional = FIELDS[change["op"]]
        given = change.keys() - {"op"}
        if set(required) - given or given - {*required, *optional}:
            raise ValueError(f"{change['op']} takes {', '.join([*required, *(f'{k} (optional)' for k in optional)]) or 'no fields'}.")
        return {"op": change["op"], **getattr(self, change["op"])(change)}

    # Lookups. A private card or note is answered like one that does not exist.
    def _frame(self, change):
        frame = self.board["frames"].get(change["gate"]) if isinstance(change["gate"], str) else None
        if frame is None:
            raise ValueError("Choose an existing gate ID. Call inspect_gates again.")
        return frame

    def _card(self, change, note=False):
        card = next((c for c in self._frame(change)["cards"] if c.get("id") and c["id"] == change["card"]
                     and not c.get("private") and (c.get("kind") == "note") == note), None)
        if not card:
            raise ValueError(f"This {'note' if note else 'card'} is unavailable. Call inspect_gates again.")
        return card

    def _version(self, change):
        card = self._card(change)
        revision = next((r for r in card["revisions"] if r["id"] == change["revision_id"]), None)
        if not revision:
            raise ValueError("This version is not on the card. Use inspect_versions.")
        return card, revision

    def _gate(self, change, key="gate"):
        """The index of a gate whose sequence may change now."""
        gates = self.board.get("gates")
        if not gates:
            raise ValueError("Classic boards have no gates to change.")
        if (self.board.get("flow") or any(f.get("run") and not f["run"].get("error") for f in self.board["frames"].values())
                or self.db.execute("""SELECT 1 FROM jobs WHERE board=? AND status IN ('queued','working','stopping')
                                      AND json_extract(data, '$._serverRun')=1""", (self.board["id"],)).fetchone()):
            raise ValueError("This board is running. Finish or stop the run before changing its gates.")
        index = next((i for i, g in enumerate(gates) if g["id"] == change.get(key)), None)
        if index is None and key in change:
            raise ValueError("Choose an existing gate ID. Call inspect_gates again.")
        return index

    def _show(self, change, card, revision_id):
        """Change what a card shows. A pick from before versions were recorded keeps the version it had."""
        frame = self._frame(change)
        if frame.get("pick") == card["id"] and not frame.get("pickInfo") and picks.picked(frame):
            picks.set_pick(frame, card, picks.picked(frame), "legacy")
        card["revisionId"] = revision_id

    def _copy(self, change, card, revision, **fields):
        """A new version on top. It keeps the job and the outdated mark, so it is no easier to pick than its source."""
        origin = ("branchedFrom", "copiedFrom", "restoredRevision", "restoredFrom", "lineage")
        made = {**{k: deepcopy(v) for k, v in revision.items() if k not in origin},
                "id": str(uuid4()), "created": _now(), "agent": self.agent, **fields}
        card["revisions"].append(made)
        self._show(change, card, made["id"])
        return dict(gate=change["gate"], card=card["id"], revision_id=made["id"]), made

    # Board and gates
    def edit_details(self, change):
        if len(change) == 1:
            raise ValueError("Change at least one of title, brief or final_review.")
        if "title" in change:
            self.board["title"] = _text(change, "title", 100)
        if "brief" in change:
            self.board["brief"] = _text(change, "brief", 4000, empty=True)
        if "final_review" in change:
            self._gate({})
            if type(change["final_review"]) is not bool:
                raise ValueError("Specify final_review as true or false.")
            self.board["finalReview"] = change["final_review"]
        return {}

    def edit_gate(self, change):
        index = self._gate(change)
        self.board["gates"][index] = gate_control._edited(self.board["gates"][index], change)
        return dict(gate=change["gate"])

    def add_gate(self, change):
        index = self._gate(change, "after")
        kinds = server_runs.DEFAULTS["allGates"]
        tool = change["tool"]
        if not isinstance(tool, str) or tool not in kinds:
            raise ValueError(f"Unknown tool. Choose one of: {', '.join(kinds)}.")
        used = {*self.board["frames"], *(r["gate"]["id"] for r in self.board.get("removedGates", []))}
        gate = dict(deepcopy(kinds[tool]), id=tool if tool not in used else "g_" + uuid4().hex)
        if change.keys() & set(GATE_FIELDS):
            gate = gate_control._edited(gate, change)
        self.board["gates"].insert(len(self.board["gates"]) if index is None else index + 1, gate)
        self.board["frames"].update(server_runs._frames([gate]))
        return dict(gate=gate["id"])

    def move_gate(self, change):
        index, gates, position = self._gate(change), self.board["gates"], change["position"]
        if type(position) is not int or not 1 <= position <= len(gates):
            raise ValueError("Position must be a one-based gate index.")
        gate_control.check_move(gates, index, position - 1)
        gates.insert(position - 1, gates.pop(index))
        return dict(gate=change["gate"])

    def remove_gate(self, change):
        """The gate leaves with its cards and arrows, so restore_gate can bring them back."""
        index, board, stage = self._gate(change), self.board, change["gate"]
        gate = board["gates"][index]
        if gate.get("locked"):
            raise ValueError(f'Only the designer can remove {gate["label"]}. This gate is locked.')
        if len(board["gates"]) == 1:
            raise ValueError("A board keeps at least one gate.")
        links = [link for link in board.get("links", []) if stage in (link["from"]["stage"], link["to"]["stage"])]
        board.setdefault("removedGates", []).append(dict(gate=gate, frame=board["frames"].pop(stage), index=index, links=links))
        if links:
            board["links"] = [link for link in board["links"] if link not in links]
        del board["gates"][index]
        if board.get("stage") == stage:
            board["stage"] = board["gates"][min(index, len(board["gates"]) - 1)]["id"]
        return dict(gate=stage)

    def restore_gate(self, change):
        self._gate({})
        board, removed = self.board, self.board.get("removedGates", [])
        item = next((r for r in removed if r["gate"]["id"] == change["gate"]), None)
        if not item:
            raise ValueError("Choose a gate from removed in inspect_gates.")
        removed.remove(item)
        board["gates"].insert(item["index"], item["gate"])
        board["frames"][change["gate"]] = item["frame"]
        links = [link for link in item["links"] if {link["from"]["stage"], link["to"]["stage"]} <= board["frames"].keys()]
        if links:
            board.setdefault("links", []).extend(links)
        return dict(gate=change["gate"])

    def suggest_gate(self, change):
        self._gate(change)
        gate_control.check_suggestion(self.board, change)
        suggestion = dict(id="g_" + uuid4().hex, after=change["gate"], label=change["name"].strip(),
                          reason=change["reason"].strip(), instructions=change["instructions"].strip(),
                          **({"kind": change["tool"]} if "tool" in change else {}))
        self.board.setdefault("suggestedGates", []).append(suggestion)
        return dict(suggestion=suggestion["id"])

    # Cards and notes
    def _place(self, frame, w, h):
        return dict(x=max([0, *(c.get("x", 0) + c.get("w", 0) + 23 for c in frame["cards"])]), y=22, w=w, h=h)

    def add_card(self, change):
        frame, stage = self._frame(change), change["gate"]
        if len(self.files) >= MAX_FILES:
            raise ValueError(f"Add up to {MAX_FILES} files in one batch.")
        name, data = draft_review.candidate(change["path"], self.project, self.workspace.root, "none")  # no job, so no job output folder
        title = _text(change, "name", 120) if "name" in change else Path(name).stem[:120]
        revision = dict(id=str(uuid4()), title=title, kind="Agent draft", created=_now(), agent=self.agent)
        self.files.append(lambda: revision.update(self.workspace.upload(name, data)))
        card = dict(id=str(uuid4()), kind="draft", caption=title, revisionId=revision["id"], revisions=[revision],
                    **self._place(frame, 280, 158))
        if self.board.get("gates"):  # A file has no inputs of its own, so it joins the picked path, as on the page.
            card["madeFrom"] = [{k: pin[k] for k in ("stage", "cardId", "revisionId")}
                                for pin in server_runs.upstream(self.board, stage, previews=self.previews())
                                if pin["boardId"] == self.board["id"]]
        frame["cards"].append(card)
        return dict(gate=stage, card=card["id"], revision_id=revision["id"])

    def rename_card(self, change):
        card = self._card(change)
        card["caption"] = _text(change, "name", 120)
        return dict(gate=change["gate"], card=card["id"])

    def _dependents(self, stage, card_id):
        """The other work that names a card. The same list as removalAffectsOthers in web/merge.js."""
        def is_card(pin):
            return (pin.get("boardId"), pin.get("stage"), pin.get("cardId")) == (self.board["id"], stage, card_id)
        for gate in gate_control.stages(self.board):
            frame = self.board["frames"][gate["id"]]
            if gate["id"] != stage and any(map(is_card, (picks.record(frame) or {}).get("dependencies", []))):
                yield f'the pick in {gate["label"]}'
        shared = [b["id"] for b in gate_control.shared_boards(self.document)]
        for board in self.document["data"]["boards"]:
            if is_card(board.get("parent") or {}):
                yield f'the board {board["title"]}' if board["id"] in shared else "a private board"
        for card in self.board["frames"][stage]["cards"]:
            if card.get("alternativeOf") == card_id:
                yield f'its alternative {card.get("caption") or "Untitled"}'

    def remove_card(self, change):
        frame, stage, card = self._frame(change), change["gate"], self._card(change)
        if type(change.get("confirmed", False)) is not bool:
            raise ValueError("Specify confirmed as true or false.")
        picked = frame.get("pick") == card["id"]
        if picked and (frame.get("pickInfo") or {}).get("by") not in ("agent", "range", "automatic"):
            raise ValueError("The designer picked this card. Only they can remove it.")
        if self.db.execute("""SELECT 1 FROM jobs WHERE board=? AND status IN ('queued','working','stopping')
                              AND json_extract(data, '$.route.card')=?""", (self.board["id"], card["id"])).fetchone():
            raise ValueError("An agent job is working on this card. Finish or stop it first.")
        affected = list(self._dependents(stage, card["id"]))
        if affected and not change.get("confirmed"):
            raise ValueError(f"Removing this card affects {', '.join(affected)}. Ask the user, then send confirmed=true.")
        frame["cards"].remove(card)
        if picked:
            frame["pick"] = None
            frame.pop("pickInfo", None)
        self._prune(frame, stage, card)
        return dict(gate=stage, card=card["id"])

    def _prune(self, frame, stage, card):
        """Take the arrows, group membership and empty lane of a removed card along."""
        gone = {card["id"]}
        for group in frame.get("groups", []):
            if card["id"] in group.get("cardIds", []):
                group["cardIds"].remove(card["id"])
                if not group["cardIds"]:
                    gone.add("@frame/" + group["id"])
        if len(gone) > 1:
            frame["groups"] = [g for g in frame["groups"] if "@frame/" + g["id"] not in gone]
        if frame.get("links"):
            frame["links"] = [link for link in frame["links"] if not gone & {link["from"], link["to"]}]
        if self.board.get("links"):
            self.board["links"] = [link for link in self.board["links"] if not any(
                end["stage"] == stage and end["cardId"] in gone for end in (link["from"], link["to"]))]
        lane = card.get("branch")
        if lane and not any(c.get("branch") == lane for c in frame["cards"]):
            frame["branches"] = [b for b in frame.get("branches", []) if b["id"] != lane]
            for branch in frame["branches"]:
                if branch.get("parent") == lane:
                    branch["parent"] = None

    def add_note(self, change):
        frame = self._frame(change)
        note = dict(id=str(uuid4()), kind="note", caption="Note", text=_text(change, "text", 1200), private=False,
                    **self._place(frame, 227, 150))
        if "card" in change:
            card = self._card(change)
            note["pin"] = dict(cardId=card["id"], revisionId=card["revisionId"])
            if card.get("branch"):
                note["branch"] = card["branch"]
        frame["cards"].append(note)
        return dict(gate=change["gate"], card=note["id"])

    def edit_note(self, change):
        note = self._card(change, note=True)
        note["text"] = _text(change, "text", 1200, empty=True)
        return dict(gate=change["gate"], card=note["id"])

    # Versions
    def show_version(self, change):
        card, revision = self._version(change)
        self._show(change, card, revision["id"])
        return dict(gate=change["gate"], card=card["id"], revision_id=revision["id"])

    def restore_version(self, change):
        card, revision = self._version(change)
        number = card["revisions"].index(revision) + 1
        answer, made = self._copy(change, card, revision, parent=card["revisionId"], restoredRevision=revision["id"],
                                  restoredFrom=dict(cardId=card["id"], revisionId=revision["id"]), notes=f"Restored from v{number}")
        # Keep a library file as it was. This refuses one that changed since instead of taking today's.
        self.files.append(lambda: picks.retain(made, self.capture))
        return answer

    def measure(self, change):
        card, revision = self._version(change)
        kind = next(g["kind"] for g in gate_control.stages(self.board) if g["id"] == change["gate"])
        if kind not in MEASUREMENTS:
            raise ValueError(f"Measure on one of these gates: {', '.join(MEASUREMENTS)}.")
        if revision.get("unfinished") or revision.get("kind") == "Checkpoint":
            raise ValueError("Finish the draft before measuring it.")
        same_file = [r for r in card["revisions"] if (r.get("url"), r.get("asset")) == (revision.get("url"), revision.get("asset"))]
        if any((r.get("assessment") or {}).get("passed") is False for r in same_file):
            raise ValueError("This file failed a measurement or review. Only the designer can measure it again.")
        value, target = change.get("value"), change["target"]
        if kind == "optimization" and (counted := (revision.get("modelStats") or {}).get("triangles")) is not None:
            if value not in (None, counted):
                raise ValueError(f"This file has {counted} triangles. Leave out value to use that.")
            value = counted
        if any(type(n) not in (int, float) or not math.isfinite(n) for n in (target, value)) or target <= 0 or value < 0:
            raise ValueError("Give a positive target and the measured value.")
        spec = MEASUREMENTS[kind]
        unit = spec["unit"]
        passed = value >= target if spec.get("min") else value <= target
        summary = f"{spec['title']} · {value} {unit} · {spec['target']} {target} {unit} · {'Pass' if passed else 'Failed'}"
        answer, _ = self._copy(change, card, revision, parent=revision["id"], assessment=dict(
            kind=kind, target=target, value=value, passed=passed, summary=summary, source=_text(change, "source", 300)))
        return dict(answer, passed=passed, summary=summary)

    # Reads
    def inspect_versions(self, change):
        card, pick = self._card(change), picks.record(self._frame(change)) or {}
        return dict(gate=change["gate"], card=card["id"], versions=[dict(
            {k: r[k] for k in ("title", "kind", "created", "notes", "agent", "jobId", "parent", "restoredRevision", "assessment", "earlier")
             if k in r}, version=number, revision_id=r["id"], shown=r["id"] == card["revisionId"],
            picked=(pick.get("cardId"), pick.get("revisionId")) == (card["id"], r["id"]), eligible=picks.eligible(r))
            for number, r in enumerate(card["revisions"], 1)])

    def handoff(self, change):
        return dict(handoff=handoff(self.board))


def _rerun(db, document, board, change, identity, worker, revision, encoded, dispatch, workspace, previews):
    """Run the saved script of a Materials draft on the model that is picked now. The same conditions as rerunCard in
    web/storyboard.js. The request row and the job commit together, so a retry returns the same job."""
    if change.keys() != RERUN_FIELDS:
        raise ValueError("rerun_script takes gate, card and revision_id.")
    gate = next((g for g in board.get("gates") or [] if g["id"] == change["gate"]), None)
    if not gate or gate["kind"] != "materials":
        raise ValueError("Only a Materials gate can run its saved script again.")
    _, _, made = server_runs.source(document, board["id"], gate["id"], change["card"], change["revision_id"])
    if not made.get("sha256"):
        raise ValueError("This draft has no saved script that can run again. Make it with an agent instead.")
    command = dict(gate=gate["id"], action="run", rerun=made["sha256"])
    pins = server_runs.brief(workspace, document, board, command, previews=previews(), preview=True)["dependencies"]
    if not pins:
        raise ValueError("Pick a model in an earlier gate first.")
    _, _, model = server_runs.source(document, *(pins[0][k] for k in ("boardId", "stage", "cardId", "revisionId")))
    if model.get("spatial3d"):
        raise ValueError("The model has 3D edits that only an agent can apply. Run the gate instead.")
    used = {pin["revisionId"] for pin in made.get("dependencies") or []}
    if pins[0]["revisionId"] in used:
        raise ValueError("This draft was already made from that model.")
    if any(pin["revisionId"] not in used for pin in pins[1:]):
        raise ValueError("Another input changed since this script was written. Run the gate instead.")
    if gate_control.launched(db):
        raise ValueError("Hoard is already running a job it launched. Wait for it or stop it first.")
    handle = gate_control.record(db, identity, board["id"], revision, encoded, "delivered",
                                 dict(worker=worker, stages=[gate["id"]], jobs={}), gate_control.RUN_TTL)
    job = dispatch(db, document, board, command, identity[0], handle)
    answer = dict(status="started", job_id=job["id"], revision=workspace.load("boards")["revision"],
                  next="Hoard runs the script itself. Follow it with get_run and do not claim it.")
    routing = json.loads(gate_control.find_command(db, *identity)["routing"])
    db.execute("UPDATE gate_commands SET routing=? WHERE handle=?", (json.dumps(dict(routing, answer=answer)), handle))
    return answer


def save(db, document, board, identity, worker, revision, changes, encoded, dispatch, workspace, *, project, previews, capture):
    """The document is a fresh copy, so a refused change leaves nothing behind."""
    from connections import AGENTS
    if not isinstance(changes, list) or not 1 <= len(changes) <= MAX_CHANGES:
        raise ValueError(f"Give 1 to {MAX_CHANGES} changes.")
    if workspace.changed_since({board["id"]}, revision):
        raise ValueError("Board changed. Call inspect_gates again.")
    if any(isinstance(change, dict) and change.get("op") == RERUN for change in changes):
        if len(changes) > 1:
            raise ValueError("Send rerun_script on its own, after the other changes are saved.")
        return _rerun(db, document, board, changes[0], identity, worker, revision, encoded, dispatch, workspace, previews)
    batch = Batch(db, document, board, AGENTS[identity[0]][0], workspace, project, previews, capture)
    results = []
    for number, change in enumerate(changes, 1):
        try:
            results.append(batch.run(change))
        except ValueError as error:
            raise ValueError(f"Change {number}: {error} Nothing was saved.") from None
    if all(change["op"] in READS for change in changes):
        return dict(status="read", revision=document["revision"], results=results)
    for write in batch.files:
        write()
    try:
        saved = workspace.save("boards", document["revision"], document["data"], reconcile=True)
    except Conflict:
        raise ValueError("Board changed. Call inspect_gates again.") from None
    answer = dict(status="saved", revision=saved["revision"], results=results)
    gate_control.record(db, identity, board["id"], revision, encoded, "saved", dict(worker=worker, answer=answer))
    return answer
