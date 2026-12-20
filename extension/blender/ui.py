"""Preferences, operators and the Hoard sidebar panel (View3D, N panel, Hoard tab).

Operators talk to Hoard only when pressed. Fetched data is kept as plain Python values (never bpy references),
so undo and file loads are safe.
"""


import bpy
from bpy.props import EnumProperty, PointerProperty, StringProperty

from . import convert, scene
from .client import Hoard, HoardError

CACHE = {"status": None, "assets": [], "proposals": {}, "message": ""}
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


def _proposal_items(self, context):
    place = _place(context)
    found = CACHE["proposals"].get(convert.place_key(place), []) if place else []
    _ITEMS["proposal"] = [(p["revision"], f"v{p['version']} · {len(p['transforms'])} change{'s' if len(p['transforms']) != 1 else ''}", p.get("title", ""))
                          for p in found] or [("", "No saved proposal", "")]
    return _ITEMS["proposal"]


class HOARD_AP_preferences(bpy.types.AddonPreferences):
    bl_idname = __package__
    code: StringProperty(name="Pairing code", subtype="PASSWORD",
                         description="From Hoard: Connections, Blender, Pair extension")

    def draw(self, context):
        layout = self.layout
        layout.prop(self, "code")
        layout.label(text="Hoard only accepts this code from this computer. Unpair in Hoard to revoke it.")


class HOARD_PG_state(bpy.types.PropertyGroup):
    place: EnumProperty(name="Card", items=_place_items, description="The card and lane drafts are sent to")
    asset: EnumProperty(name="Link to", items=_asset_items, description="The Hoard asset this .blend belongs to")
    scope: EnumProperty(name="Send", items=[("selection", "Selection", "Selected objects"),
                                            ("scene", "Scene", "Every visible object")], default="selection")
    proposal: EnumProperty(name="Proposal", items=_proposal_items, description="A saved 3D review with proposed changes")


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
        hoard = _hoard(context)
        file = scene.blend_file()
        CACHE["status"] = hoard.status(file=file, sha256=scene.file_digest(file))
        CACHE["proposals"] = {}
        places = _places()
        for place in places:
            if place.get("proposals"):
                CACHE["proposals"][convert.place_key(place)] = hoard.proposals(place["board"], place["stage"], place["card"])["proposals"]
        if not places:
            CACHE["assets"] = hoard.assets()["assets"]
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
        _hoard(context).send(place, glb=data, name=name, file=scene.blend_file(), objects=names, scope=state.scope,
                             blender=bpy.app.version_string)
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
    bl_label = "Show proposal"
    bl_description = "Show the proposed changes as wireframe copies. Your objects are not changed"
    bl_options = {"REGISTER", "UNDO"}

    def run(self, context):
        place = _place(context)
        state = context.window_manager.hoard
        found = CACHE["proposals"].get(convert.place_key(place), []) if place else []
        proposal = next((p for p in found if p["revision"] == state.proposal), None)
        if not proposal:
            raise ValueError("Choose a saved proposal.")
        result = scene.show_proposal(proposal["transforms"], context.scene, f"v{proposal['version']}")
        notes = [f"{len(result['shown'])} shown"]
        if result["missing"]:
            notes.append(f"not in this file: {', '.join(result['missing'][:5])}")
        if result["moved"]:
            notes.append(f"moved since the review: {', '.join(result['moved'][:5])}")
        return "Proposal: " + "; ".join(notes) + "."


class HOARD_OT_clear_proposal(_HoardOperator):
    bl_idname = "hoard.clear_proposal"
    bl_label = "Clear proposal"
    bl_description = "Remove the wireframe proposal copies"
    bl_options = {"REGISTER", "UNDO"}

    def run(self, context):
        return f"Removed {scene.clear_proposal()} proposal copies."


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
        if CACHE["message"]:
            layout.label(text=CACHE["message"][:90])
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


CLASSES = (HOARD_AP_preferences, HOARD_PG_state, HOARD_OT_refresh, HOARD_OT_link, HOARD_OT_send,
           HOARD_OT_import_cameras, HOARD_OT_send_cameras, HOARD_OT_show_proposal, HOARD_OT_clear_proposal,
           HOARD_PT_panel)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.WindowManager.hoard = PointerProperty(type=HOARD_PG_state)


def unregister():
    del bpy.types.WindowManager.hoard
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
    CACHE.update(status=None, assets=[], proposals={}, message="")
