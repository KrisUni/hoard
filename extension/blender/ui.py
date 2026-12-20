"""Preferences, operators and the Hoard sidebar panel (View3D, N panel, Hoard tab).

Operators talk to Hoard only when pressed, or every 30 seconds while "Keep up to date" is on: then a background
thread asks Hoard and a timer copies the answer into the panel, so Blender never waits on the network.
Fetched data is kept as plain Python values (never bpy references), so undo and file loads are safe.
"""

import datetime
import json
import uuid
import os
import threading
import textwrap
from copy import deepcopy

import bpy
from bpy.props import BoolProperty, EnumProperty, IntProperty, PointerProperty, StringProperty

from . import convert, scene
from .client import Hoard, HoardError

CACHE = {"status": None, "assets": [], "proposals": {}, "plans": [], "message": ""}
LIVE_SECONDS = 30.0
_LIVE = {"thread": None, "result": None, "digest": ("", None, "")}
_ITEMS = {}  # Blender requires enum item strings to stay referenced


def _prefs(context):
    return context.preferences.addons[__package__].preferences


def _hoard(context):
    code = _prefs(context).code
    if not code:
        raise HoardError("Paste the pairing code from Hoard in this extension's preferences.")
    return Hoard(code)


def _places():
    return convert.flatten_places((CACHE["status"] or {}).get("matches"))


def _place(context):
    key = context.window_manager.hoard.place
    return next((p for p in _places() if convert.place_key(p) == key), None)


def _place_items(self, context):
    _ITEMS["place"] = [(convert.place_key(p), convert.place_label(p)[:120], "") for p in _places()] or [("", "No card", "")]
    return _ITEMS["place"]


def _asset_items(self, context):
    items = []
    for asset in CACHE["assets"]:
        lanes = ", ".join(sorted({p.get("stageLabel") or "" for p in asset.get("placements") or []}))
        items.append((asset["id"], f"{asset['name']} ({lanes})"[:120], ""))
    _ITEMS["asset"] = items or [("", "Refresh to list cards", "")]
    return _ITEMS["asset"]


def _digest(file):
    """The .blend's SHA-256, recomputed only when the saved file changes."""
    try:
        stamp = (os.path.getmtime(file), os.path.getsize(file)) if file else None
    except OSError:
        stamp = None
    path, known, digest = _LIVE["digest"]
    if path != file or known != stamp:
        digest = scene.file_digest(file)
        _LIVE["digest"] = (file, stamp, digest)
    return digest


def _fetch(hoard, file, digest):
    """Everything the panel shows, from Hoard. Network only (no bpy), so it can run in a thread."""
    status = hoard.status(file=file, sha256=digest)
    proposals = {}
    places = convert.flatten_places(status.get("matches"))
    for place in places:
        if place.get("proposals"):
            proposals[convert.place_key(place)] = hoard.proposals(place["board"], place["stage"], place["card"])["proposals"]
    return {"status": status, "proposals": proposals, "assets": [] if places else hoard.assets()["assets"],
            "plans": hoard.plans()["plans"]}


def _store(result):
    CACHE.update(status=result["status"], proposals=result["proposals"], plans=result.get("plans") or [])
    if result["assets"] or not convert.flatten_places(result["status"].get("matches")):
        CACHE["assets"] = result["assets"]


def _redraw():
    for window in getattr(bpy.context.window_manager, "windows", []):
        for area in window.screen.areas:
            area.tag_redraw()


def _live_tick():
    """Timer callback on Blender's main thread: take a finished answer, start the next request, never wait."""
    wm = bpy.context.window_manager
    if not getattr(wm, "hoard", None) or not wm.hoard.live:
        return None
    thread, result = _LIVE["thread"], _LIVE["result"]
    if thread is not None and thread.is_alive():
        return 1.0
    if result is not None:
        _LIVE["result"] = None
        if isinstance(result, Exception):
            CACHE["message"] = str(result)
        else:
            _store(result)
        _redraw()
        return LIVE_SECONDS
    try:
        hoard = _hoard(bpy.context)
    except HoardError:
        return LIVE_SECONDS
    file = scene.blend_file()
    digest = _digest(file)

    def work():
        try:
            _LIVE["result"] = _fetch(hoard, file, digest)
        except HoardError as error:
            _LIVE["result"] = error

    _LIVE["thread"] = threading.Thread(target=work, name="Hoard status", daemon=True)
    _LIVE["thread"].start()
    return 1.0


def _live_changed(self, context):
    if self.live and not bpy.app.timers.is_registered(_live_tick):
        bpy.app.timers.register(_live_tick, first_interval=.1, persistent=True)
    elif not self.live and bpy.app.timers.is_registered(_live_tick):
        bpy.app.timers.unregister(_live_tick)


def _proposal(context):
    place = _place(context)
    found = CACHE["proposals"].get(convert.place_key(place), []) if place else []
    return place, next((p for p in found if p["revision"] == context.window_manager.hoard.proposal), None)


def _apply_plan(context, include_moved):
    place, proposal = _proposal(context)
    if not proposal or not proposal["transforms"]:
        raise ValueError("Choose a saved review with proposed changes.")
    found = scene.found_objects([e["object"] for e in proposal["transforms"]])
    return place, proposal, convert.plan_apply(proposal["transforms"], found, include_moved)


def _pending_applied(context):
    """The newest apply record not sent to Hoard yet: the next draft carries it. Plans report through their job."""
    return next((r for r in scene.applied_records(context.scene) if not r.get("sent") and not r.get("job")), None)


def _plan(context):
    plans = CACHE["plans"]
    return next((p for p in plans if p["id"] == context.window_manager.hoard.plan), plans[0] if plans else None)


def _plan_items(self, context):
    items = [(p["id"], f"{p['boardTitle'] or 'Board'} · {len(p['steps'])} step{'s' if len(p['steps']) != 1 else ''}"
              + (f" · by {p['by']}" if p.get("by") else ""), p["created"]) for p in CACHE["plans"]]
    _ITEMS["plan"] = items or [("", "No plan waiting", "")]
    return _ITEMS["plan"]


def _planned(context, include_moved):
    plan = _plan(context)
    if not plan:
        raise ValueError("No plan is waiting. Stage one in Hoard: on a phase, choose Stage changes, then Refresh here.")
    return plan, convert.plan_steps(plan["steps"], scene.found_objects(plan["objects"]), include_moved)


REPORTS = "hoard_plan_reports"


def _queue_report(context, job, op, body):
    # A restore may remove the final local undo record before Hoard answers.
    # Keep delivery separate, in order, and include retries in a saved .blend.
    queue = json.loads(context.scene.get(REPORTS, "[]"))
    queue.append([job, op, {**body, "receipt": uuid.uuid4().hex}])
    context.scene[REPORTS] = json.dumps(queue)


def _report_plans(context, hoard):
    records = scene.applied_records(context.scene)
    for record in records:
        if record.get("job") and record.get("unreported"):  # upgrade a pending 1.26 report
            _queue_report(context, record["job"], "result", {"record": record.pop("unreported")})
            scene.save_applied(context.scene, records)
    queue = json.loads(context.scene.get(REPORTS, "[]"))
    last = None
    while queue:
        last = hoard.plan_step(*queue[0])
        queue.pop(0)
        if queue:
            context.scene[REPORTS] = json.dumps(queue)
        else:
            del context.scene[REPORTS]
    return last


def _proposal_items(self, context):
    place = _place(context)
    found = CACHE["proposals"].get(convert.place_key(place), []) if place else []
    items = []
    for p in found:
        count, notes = len(p["transforms"]), convert.annotation_count(p.get("annotations") or {})
        parts = [f"{count} change{'s' if count != 1 else ''}"] if count else []
        parts += [f"{notes} note{'s' if notes != 1 else ''}"] if notes else []
        items.append((p["revision"], f"v{p['version']} · {', '.join(parts)}", p.get("title", "")))
    _ITEMS["proposal"] = items or [("", "No saved review", "")]
    return _ITEMS["proposal"]


class HOARD_AP_preferences(bpy.types.AddonPreferences):
    bl_idname = __package__
    code: StringProperty(name="Pairing code", subtype="PASSWORD",
                         description="From Hoard: Connections, Blender, Pair extension")
    name: StringProperty(name="Your name", maxlen=80,
                         description="Shown on the board when you apply a proposal and send the result")

    def draw(self, context):
        layout = self.layout
        layout.prop(self, "code")
        layout.prop(self, "name")
        layout.label(text="Hoard only accepts this code from this computer. Unpair in Hoard to revoke it.")


class HOARD_PG_state(bpy.types.PropertyGroup):
    place: EnumProperty(name="Card", items=_place_items, description="The card and lane drafts are sent to")
    asset: EnumProperty(name="Link to", items=_asset_items, description="The Hoard asset this .blend belongs to")
    scope: EnumProperty(name="Send", items=[("selection", "Selection", "Selected objects"),
                                            ("scene", "Scene", "Every visible object")], default="selection")
    proposal: EnumProperty(name="Review", items=_proposal_items, description="A saved 3D review: proposed changes and notes")
    plan: EnumProperty(name="Plan", items=_plan_items, description="A plan staged in Hoard: saved 3D reviews applied in order")
    live: BoolProperty(name="Keep up to date", default=False, update=_live_changed,
                       description="Ask Hoard every 30 seconds in the background while Blender is open")


class _HoardOperator(bpy.types.Operator):
    """Shared error handling: a refused or unreachable Hoard is reported, never raised."""

    def execute(self, context):
        try:
            message = self.run(context)
        except (HoardError, ValueError) as error:
            CACHE["message"] = str(error)
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        CACHE["message"] = message or ""
        if message:
            self.report({"INFO"}, message)
        for area in context.screen.areas if context.screen else []:
            area.tag_redraw()
        return {"FINISHED"}


class HOARD_OT_refresh(_HoardOperator):
    bl_idname = "hoard.refresh"
    bl_label = "Refresh"
    bl_description = "Ask Hoard where this .blend stands"

    def run(self, context):
        file = scene.blend_file()
        hoard = _hoard(context)
        _report_plans(context, hoard)
        _store(_fetch(hoard, file, _digest(file)))
        places = _places()
        if not places:
            return "Not linked to a Hoard card yet." if file else "Save the .blend to link it to a card."
        return f"Found {len(places)} card{'s' if len(places) != 1 else ''} in {CACHE['status']['workspace']}."


class HOARD_OT_link(_HoardOperator):
    bl_idname = "hoard.link"
    bl_label = "Link to card"
    bl_description = "Record in Hoard that this .blend (and the active object) belongs to the chosen asset"

    def run(self, context):
        state = context.window_manager.hoard
        if not state.asset:
            raise ValueError("Choose the asset to link.")
        if not scene.blend_file():
            raise ValueError("Save the .blend first.")
        obj = context.active_object
        CACHE["status"] = _hoard(context).link(state.asset, scene.blend_file(), obj.name if obj else "")
        return "Linked. Hoard lists this file under the asset."


class HOARD_OT_send(_HoardOperator):
    bl_idname = "hoard.send"
    bl_label = "Send as draft"
    bl_description = "Export a GLB and send it to the chosen card as a draft. Nothing is approved"

    def run(self, context):
        place = _place(context)
        if not place:
            raise ValueError("Refresh, then choose a card.")
        state = context.window_manager.hoard
        data, names = scene.export_glb(state.scope)
        base = bpy.path.display_name_from_filepath(scene.blend_file()) or place.get("cardName") or "Blender export"
        name = names[0] if state.scope == "selection" and len(names) == 1 else base
        applied = _pending_applied(context)
        job = _hoard(context).send(place, glb=data, name=name, file=scene.blend_file(), objects=names, scope=state.scope,
                                   blender=bpy.app.version_string, applied=applied)
        if applied:
            records = scene.applied_records(context.scene)
            for record in records:
                if record.get("at") == applied.get("at") and record.get("revision") == applied.get("revision"):
                    record["sent"] = job.get("id") or True
            scene.save_applied(context.scene, records)
            return f"Sent to {place.get('cardName')}, noting applied proposal v{applied['version']}. Add it on the board."
        return f"Sent to {place.get('cardName')}. Add it on the board to review it as a draft."


class HOARD_OT_import_cameras(_HoardOperator):
    bl_idname = "hoard.import_cameras"
    bl_label = "Get board cameras"
    bl_description = "Add the board's cameras to the \"Hoard cameras\" collection, or update ones added before"
    bl_options = {"REGISTER", "UNDO"}

    def run(self, context):
        place = _place(context)
        if not place:
            raise ValueError("Refresh, then choose a card.")
        cameras = _hoard(context).cameras(place["board"])["cameras"]
        if not cameras:
            return "This board has no saved cameras."
        added, updated = scene.import_cameras(cameras, context.scene)
        return f"{added} camera(s) added, {updated} updated in \"{scene.CAMERAS}\"."


class HOARD_OT_send_cameras(_HoardOperator):
    bl_idname = "hoard.send_cameras"
    bl_label = "Send selected cameras"
    bl_description = "Send the selected cameras to the board. They wait there until someone adds them"

    def run(self, context):
        place = _place(context)
        if not place:
            raise ValueError("Refresh, then choose a card.")
        records = scene.camera_records(context.selected_objects, context.scene)
        if not records:
            raise ValueError("Select one or more cameras.")
        _hoard(context).send(place, cameras=records, file=scene.blend_file(), blender=bpy.app.version_string)
        return f"Sent {len(records)} camera(s). Add them on the board."


class HOARD_OT_show_proposal(_HoardOperator):
    bl_idname = "hoard.show_proposal"
    bl_label = "Show review"
    bl_description = ("Show the proposed changes as wireframe copies and the review's pins, masks, drawings and "
                      "measurements. Your objects are not changed")
    bl_options = {"REGISTER", "UNDO"}

    def run(self, context):
        _place, proposal = _proposal(context)
        if not proposal:
            raise ValueError("Choose a saved review.")
        result = scene.show_proposal(proposal["transforms"], context.scene, f"v{proposal['version']}")
        count = scene.show_annotations(proposal.get("annotations") or {}, context.scene)
        notes = [f"{len(result['shown'])} shown"]
        if count:
            notes.append(f"{count} note{'s' if count != 1 else ''} and measurement{'s' if count != 1 else ''}")
        if result["missing"]:
            notes.append(f"not in this file: {', '.join(result['missing'][:5])}")
        if result["moved"]:
            notes.append(f"moved since the review: {', '.join(result['moved'][:5])}")
        return "Review: " + "; ".join(notes) + "."


class HOARD_OT_clear_proposal(_HoardOperator):
    bl_idname = "hoard.clear_proposal"
    bl_label = "Clear"
    bl_description = "Remove the wireframe copies and the review's notes from the scene"
    bl_options = {"REGISTER", "UNDO"}

    def run(self, context):
        return f"Removed {scene.clear_proposal()} review objects."


def _draw_review(operator, layout):
    layout.prop(operator, "include_moved")
    lines = [part for line in operator._lines[operator.include_moved] for part in textwrap.wrap(line, 68)]
    pages = max(1, (len(lines) + 15) // 16)
    page = min(operator.page, pages)
    if pages > 1:
        layout.prop(operator, "page", text=f"Review page {page} of {pages}")
    for line in lines[16 * (page - 1):16 * page]:
        layout.label(text=line)


class HOARD_OT_apply_proposal(_HoardOperator):
    bl_idname = "hoard.apply_proposal"
    bl_label = "Apply proposal"
    bl_description = ("Move, rotate and scale your objects as the review proposes, after you check the list. "
                      "Ctrl+Z undoes it; Restore puts them back later. The file is not saved")
    bl_options = {"REGISTER", "UNDO"}

    include_moved: BoolProperty(name="Also apply objects moved since the review", default=False, options={"SKIP_SAVE"})

    page: IntProperty(name="Page", default=1, min=1, options={"SKIP_SAVE"})

    def invoke(self, context, event):
        try:
            self._reviews = {flag: deepcopy(_apply_plan(context, flag)) for flag in (False, True)}
            self._lines = {flag: convert.plan_lines(review[-1]) for flag, review in self._reviews.items()}
        except (HoardError, ValueError) as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        return context.window_manager.invoke_props_dialog(self, width=520, title="Apply proposal",
                                                          confirm_text="Apply")

    def draw(self, context):
        layout = self.layout
        if hasattr(self, "_lines"):
            _draw_review(self, layout)
        layout.label(text="Nothing is saved or sent. Ctrl+Z undoes it.", icon="INFO")

    def run(self, context):
        place, proposal, rows = _apply_plan(context, self.include_moved)
        if hasattr(self, "_reviews") and self._reviews[self.include_moved] != (place, proposal, rows):
            raise ValueError("The scene or review changed. Open the dry run again.")
        if not any(row["apply"] for row in rows):
            moved = [r["object"] for r in rows if r["status"] == "moved"]
            raise ValueError("Nothing to apply" + (f": moved since the review: {', '.join(moved[:5])}. "
                                                    "Tick \"Also apply objects moved since the review\"." if moved else "."))
        changed = scene.set_world(rows, "proposed")
        record = convert.applied_record(proposal, place, rows, by=_prefs(context).name,
                                        at=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
                                        file=scene.blend_file())
        scene.save_applied(context.scene, [record] + scene.applied_records(context.scene))
        skipped = [f"{s['object']} ({s['reason']})" for s in record["skipped"]]
        return (f"Applied v{record['version']} to {len(changed)} object{'s' if len(changed) != 1 else ''}"
                + (f"; left alone: {', '.join(skipped[:5])}" if skipped else "") + ". Save to keep it.")


class HOARD_OT_apply_plan(_HoardOperator):
    bl_idname = "hoard.apply_plan"
    bl_label = "Apply plan"
    bl_description = ("Apply a plan staged in Hoard, step by step, after you check the dry run. Ctrl+Z undoes it; "
                      "Restore puts the objects back later. The file is not saved")
    bl_options = {"REGISTER", "UNDO"}

    include_moved: BoolProperty(name="Also apply objects moved since the review", default=False, options={"SKIP_SAVE"})

    page: IntProperty(name="Page", default=1, min=1, options={"SKIP_SAVE"})

    def invoke(self, context, event):
        try:
            self._reviews = {flag: deepcopy(_planned(context, flag)) for flag in (False, True)}
            self._lines = {flag: convert.plan_step_lines(review[-1]) for flag, review in self._reviews.items()}
        except (HoardError, ValueError) as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        return context.window_manager.invoke_props_dialog(self, width=560, title="Apply plan", confirm_text="Apply")

    def draw(self, context):
        layout = self.layout
        if hasattr(self, "_lines"):
            _draw_review(self, layout)
        layout.label(text="Nothing is saved. Hoard records what was applied.", icon="INFO")

    def run(self, context):
        plan, planned = _planned(context, self.include_moved)
        if hasattr(self, "_reviews") and self._reviews[self.include_moved] != (plan, planned):
            raise ValueError("The scene or review changed. Open the dry run again.")
        counts = convert.plan_counts(planned)
        if not counts["apply"]:
            raise ValueError("Nothing to apply" + (f": {counts['moved']} object(s) moved since the review. Tick \"Also "
                                                    "apply objects moved since the review\"." if counts["moved"] else "."))
        hoard = _hoard(context)
        hoard.plan_step(plan["id"], "claim")
        done, stopped = len(planned), None
        for index, step in enumerate(planned):
            try:
                scene.set_world(step["rows"], "proposed")
            except Exception as error:
                done, stopped = index, {"step": index, "message": f"Blender could not change an object: {error}"}
                break
        at = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
        record = convert.plan_record(planned, tool="blender", by=_prefs(context).name, at=at, file=scene.blend_file(),
                                     engine=bpy.app.version_string, done=done, stopped=stopped)
        local = {"format": convert.APPLIED_FORMAT, "board": plan["board"], "stage": "", "card": "", "revision": "",
                 "version": 0, "title": f"Plan from {plan['boardTitle']}", "by": record["by"], "at": at,
                 "file": record["file"], "objects": convert.plan_objects(record), "skipped": [], "job": plan["id"],
                 "sent": True}
        _queue_report(context, plan["id"], "result", {"record": record})
        try:
            job = _report_plans(context, hoard)
            note = job.get("message") or ""
        except HoardError as error:
            note = f"Hoard was not told ({error}); Refresh sends it."
        if local["objects"]:
            scene.save_applied(context.scene, [local] + scene.applied_records(context.scene))
        CACHE["plans"] = [p for p in CACHE["plans"] if p["id"] != plan["id"]]
        return f"{convert.plan_summary(record).capitalize()}. {note} Save to keep it."


class HOARD_OT_restore(_HoardOperator):
    bl_idname = "hoard.restore"
    bl_label = "Restore"
    bl_description = ("Put the objects of the last applied proposal back where they were. Objects you changed "
                      "since are left alone")
    bl_options = {"REGISTER", "UNDO"}

    def run(self, context):
        records = scene.applied_records(context.scene)
        if not records:
            raise ValueError("No applied proposal is recorded in this file.")
        record = records[0]
        found = scene.found_objects([o["object"] for o in record["objects"]])
        rows = convert.plan_restore(record, found)
        restored = scene.set_world(rows, "before")
        left = [r["object"] for r in rows if not r["apply"]]
        record["objects"] = [o for o in record["objects"] if o["object"] in left]
        scene.save_applied(context.scene, records if left else records[1:])
        told = ""
        if record.get("job"):
            _queue_report(context, record["job"], "restore", {
                "objects": restored, "by": _prefs(context).name,
                "left": [{"object": r["object"], "reason": r.get("reason") or r["status"]} for r in rows if not r["apply"]]})
            try:
                _report_plans(context, _hoard(context))
            except HoardError as error:
                told = f" Report pending ({error}). Refresh sends it."
        what = "the plan" if record.get("job") else f"v{record['version']}"
        return (f"Restored {len(restored)} object{'s' if len(restored) != 1 else ''} from before {what}"
                + (f"; left alone (changed or gone since): {', '.join(left[:5])}" if left else "") + "." + told)


class HOARD_PT_panel(bpy.types.Panel):
    bl_label = "Hoard"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Hoard"

    def draw(self, context):
        layout = self.layout
        state = context.window_manager.hoard
        if not _prefs(context).code:
            layout.label(text="Pair with Hoard first:", icon="INFO")
            layout.label(text="Connections, Blender, Pair extension,")
            layout.label(text="then paste the code in Preferences.")
            layout.operator("preferences.addon_show", text="Open preferences").module = __package__
            return
        row = layout.row()
        row.operator("hoard.refresh", icon="FILE_REFRESH")
        row.prop(state, "live", text="Keep up to date")
        if CACHE["message"]:
            layout.label(text=CACHE["message"][:90])
        if CACHE["plans"]:
            box = layout.box()
            box.label(text=f"Plans from Hoard · {len(CACHE['plans'])}", icon="SEQUENCE")
            box.prop(state, "plan", text="")
            box.operator("hoard.apply_plan", icon="CHECKMARK")
        records = scene.applied_records(context.scene)
        if records and records[0].get("job"):
            layout.operator("hoard.restore", text="Restore before plan", icon="LOOP_BACK")
        places = _places()
        if CACHE["status"] is not None and not places:
            box = layout.box()
            box.label(text="Link this .blend to a card")
            box.prop(state, "asset", text="")
            box.operator("hoard.link", icon="LINKED")
            return
        if not places:
            return
        layout.prop(state, "place", text="")
        place = _place(context)
        if place:
            box = layout.box()
            for line in convert.place_lines(place):
                box.label(text=line)
        box = layout.box()
        box.label(text="Draft", icon="EXPORT")
        box.prop(state, "scope", expand=True)
        applied = _pending_applied(context)
        if applied:
            box.label(text=f"Will note: applied proposal v{applied['version']}", icon="CHECKMARK")
        box.operator("hoard.send", icon="EXPORT")
        box = layout.box()
        box.label(text="Board cameras", icon="CAMERA_DATA")
        box.operator("hoard.import_cameras")
        box.operator("hoard.send_cameras")
        box = layout.box()
        box.label(text="3D review", icon="MODIFIER")
        box.prop(state, "proposal", text="")
        row = box.row()
        row.operator("hoard.show_proposal")
        row.operator("hoard.clear_proposal")
        box.operator("hoard.apply_proposal", icon="CHECKMARK")
        if records and not records[0].get("job"):
            box.operator("hoard.restore", text=f"Restore before v{records[0]['version']}", icon="LOOP_BACK")


CLASSES = (HOARD_AP_preferences, HOARD_PG_state, HOARD_OT_refresh, HOARD_OT_link, HOARD_OT_send,
           HOARD_OT_import_cameras, HOARD_OT_send_cameras, HOARD_OT_show_proposal, HOARD_OT_clear_proposal,
           HOARD_OT_apply_proposal, HOARD_OT_apply_plan, HOARD_OT_restore, HOARD_PT_panel)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.WindowManager.hoard = PointerProperty(type=HOARD_PG_state)


def unregister():
    if bpy.app.timers.is_registered(_live_tick):
        bpy.app.timers.unregister(_live_tick)
    del bpy.types.WindowManager.hoard
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
    CACHE.update(status=None, assets=[], proposals={}, plans=[], message="")
