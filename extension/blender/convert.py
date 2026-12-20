"""Pure conversions between Hoard records and Blender values. No bpy, so it runs in tests and on the server.

Hoard stores Blender's convention (web/coords.js): Z up, metres, quaternions as w, x, y, z, XYZ Euler
degrees, lens in millimetres on a 36 mm sensor fitted to the wider image side (sensor fit Auto), and an
orthographic scale that spans the wider side. A board camera therefore maps onto a Blender camera unchanged.
"""

import math
import re

SENSOR_WIDTH = 36.0
CAMERA_FORMAT = "hoard-camera-v1"
DEFAULT_TARGET_DISTANCE = 10.0
MAX_CAMERAS = 50
MAX_NAME = 80


def _round(value, places=5):
    result = round(float(value), places)
    return 0.0 if result == 0 else result


def _finite(values, length):
    return (isinstance(values, (list, tuple)) and len(values) == length
            and all(type(v) in (int, float) and math.isfinite(v) for v in values))


def _text(value, limit):
    return re.sub(r"[\x00-\x1f\x7f]", "", str(value or "")).strip()[:limit]


def normalize_quaternion(q):
    length = math.sqrt(sum(v * v for v in q)) or 1.0
    return [v / length for v in q]


def euler_xyz(rotation):
    """Blender's rotation_euler in XYZ order (matrix Rz·Ry·Rx), in degrees, from w, x, y, z. Mirrors coords.eulerXYZ."""
    w, x, y, z = rotation
    m00 = 1 - 2 * (y * y + z * z)
    m10 = 2 * (x * y + w * z)
    m20 = 2 * (x * z - w * y)
    m21 = 2 * (y * z + w * x)
    m22 = 1 - 2 * (x * x + y * y)
    pitch = math.asin(max(-1.0, min(1.0, -m20)))
    if abs(m20) > .999999:
        m01 = 2 * (x * y - w * z)
        m11 = 1 - 2 * (x * x + z * z)
        sign = 1 if m20 > 0 else -1
        values = [math.degrees(math.atan2(-sign * m01, m11)), math.degrees(pitch), 0.0]
    else:
        values = [math.degrees(math.atan2(m21, m22)), math.degrees(pitch), math.degrees(math.atan2(m10, m00))]
    return [_round(v, 3) for v in values]


def fov_from_lens(lens, aspect, sensor=SENSOR_WIDTH):
    """Vertical field of view in degrees, with the sensor fitted to the wider side (Blender's Auto)."""
    half = sensor / 2 / lens
    return math.degrees(2 * math.atan(half / aspect if aspect >= 1 else half))


def ortho_scale(height, aspect):
    return height * aspect if aspect >= 1 else height


def forward(rotation):
    """A camera looks along its local -Z. Returns that direction in world space for a w, x, y, z rotation."""
    w, x, y, z = rotation
    return [-(2 * (x * z + w * y)), -(2 * (y * z - w * x)), -(1 - 2 * (x * x + y * y))]


def rotate(rotation, vector):
    w, x, y, z = rotation
    vx, vy, vz = vector
    # v' = q v q*, expanded
    tx = 2 * (y * vz - z * vy)
    ty = 2 * (z * vx - x * vz)
    tz = 2 * (x * vy - y * vx)
    return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)]


def camera_record(*, name, location, rotation, lens=50.0, aspect=16 / 9, projection="perspective",
                  ortho=None, target=None, target_distance=None, camera_id=None, created=None, reference=None):
    """A Hoard board camera from Blender values. Same fields and rounding as coords.cameraRecord."""
    if not _finite(location, 3) or not _finite(rotation, 4):
        raise ValueError("A camera needs a finite location and a w, x, y, z rotation.")
    rotation = normalize_quaternion(rotation)
    aspect = float(aspect) if type(aspect) in (int, float) and .1 < aspect < 10 else 16 / 9
    lens = float(lens) if type(lens) in (int, float) and 1 <= lens <= 2000 else 50.0
    projection = "orthographic" if projection == "orthographic" else "perspective"
    if not _finite(target, 3):
        distance = target_distance if type(target_distance) in (int, float) and 0 < target_distance < 1e5 else DEFAULT_TARGET_DISTANCE
        target = [p + d * distance for p, d in zip(location, forward(rotation))]
    record = {
        "name": _text(name, MAX_NAME) or "Camera", "projection": projection,
        "position": [_round(v) for v in location],
        "rotation": [_round(v, 6) for v in rotation],
        "euler": euler_xyz(rotation),
        "target": [_round(v) for v in target],
        "lens": _round(lens, 2), "sensor": SENSOR_WIDTH, "fov": _round(fov_from_lens(lens, aspect), 3),
        "aspect": _round(aspect, 6), "units": "metres", "axes": "z-up",
    }
    if projection == "orthographic":
        scale = ortho if type(ortho) in (int, float) and ortho > 0 else ortho_scale(10, aspect)
        record["orthoScale"] = _round(scale, 4)
    if camera_id:
        record["id"] = _text(camera_id, 80)
    if created:
        record["created"] = _text(created, 40)
    if isinstance(reference, dict):
        record["reference"] = reference
    return record


def normalize_camera(value):
    """Validate a camera sent by the extension. Recomputes Euler angles and field of view, so they always agree."""
    if not isinstance(value, dict):
        raise ValueError("Each camera must be an object.")
    return camera_record(
        name=value.get("name"), location=value.get("position"), rotation=value.get("rotation"),
        lens=value.get("lens", 50.0), aspect=value.get("aspect", 16 / 9), projection=value.get("projection"),
        ortho=value.get("orthoScale"), target=value.get("target"), camera_id=value.get("id"),
        created=value.get("created"))


def blender_camera(record):
    """Blender camera settings for a board camera. Tolerates partial records, as coords.cameraPose does."""
    if not isinstance(record, dict):
        raise ValueError("A board camera must be an object.")
    location = record.get("position") if _finite(record.get("position"), 3) else [0.0, 0.0, 10.0]
    rotation = normalize_quaternion(record["rotation"]) if _finite(record.get("rotation"), 4) else [1.0, 0.0, 0.0, 0.0]
    aspect = record.get("aspect") if type(record.get("aspect")) in (int, float) and .1 < record["aspect"] < 10 else 16 / 9
    lens = record.get("lens") if type(record.get("lens")) in (int, float) and 1 <= record["lens"] <= 2000 else 50.0
    ortho = record.get("projection") == "orthographic"
    target = record.get("target") if _finite(record.get("target"), 3) else None
    distance = math.dist(location, target) if target else DEFAULT_TARGET_DISTANCE
    return {
        "id": _text(record.get("id"), 80), "name": _text(record.get("name"), MAX_NAME) or "Camera",
        "location": [float(v) for v in location], "rotation": rotation, "type": "ORTHO" if ortho else "PERSP",
        "lens": float(lens), "sensor_width": SENSOR_WIDTH, "sensor_fit": "AUTO",
        "ortho_scale": float(record["orthoScale"]) if ortho and type(record.get("orthoScale")) in (int, float) and record["orthoScale"] > 0 else ortho_scale(10, aspect),
        "aspect": float(aspect), "target_distance": distance or DEFAULT_TARGET_DISTANCE,
        "created": _text(record.get("created"), 40),
    }


def _transform(value):
    if not isinstance(value, dict) or not _finite(value.get("location"), 3) or not _finite(value.get("rotation"), 4) \
            or not _finite(value.get("scale"), 3):
        return None
    return {"location": [float(v) for v in value["location"]], "rotation": normalize_quaternion(value["rotation"]),
            "scale": [float(v) for v in value["scale"]]}


def proposal_entries(spatial):
    """The proposed transforms of a saved 3D review (web/spatial3d.js), in world space, Z-up metres."""
    entries = []
    for entry in (spatial or {}).get("transforms") or []:
        if not isinstance(entry, dict):
            continue
        original, proposed = _transform(entry.get("original")), _transform(entry.get("proposed"))
        if original and proposed:
            entries.append({"object": _text(entry.get("object"), 120) or "Object",
                            "node": entry.get("node") if type(entry.get("node")) is int else None,
                            "original": original, "proposed": proposed})
    return entries[:200]


def transform_differs(a, b, *, distance=1e-3, angle=.05, ratio=1e-3):
    """True when two world transforms differ by more than a millimetre, a twentieth of a degree or 0.1 % scale."""
    if math.dist(a["location"], b["location"]) > distance:
        return True
    dot = abs(sum(x * y for x, y in zip(normalize_quaternion(a["rotation"]), normalize_quaternion(b["rotation"]))))
    if math.degrees(2 * math.acos(min(1.0, dot))) > angle:
        return True
    return any(abs((p / q if q else 1) - 1) > ratio for p, q in zip(b["scale"], a["scale"]))


def parse_code(code):
    """A pairing code from Hoard's Connections: hoard:<port>:<token>."""
    match = re.fullmatch(r"\s*hoard:(\d{2,5}):([a-zA-Z0-9_-]{32,100})\s*", code or "")
    if not match or not 0 < int(match.group(1)) < 65536:
        raise ValueError("Paste the pairing code from Hoard: Connections, Blender, Pair extension.")
    return int(match.group(1)), match.group(2)


def place_key(place):
    return "|".join((place.get("board") or "", place.get("stage") or "", place.get("card") or ""))


def place_label(place):
    """"East · Whitebox · Bridge (A · Stone)" for menus."""
    lane = f" ({place['branch']})" if place.get("branch") else ""
    return f"{place.get('boardTitle') or 'Board'} · {place.get('stageLabel') or place.get('stage')} · {place.get('cardName') or 'Card'}{lane}"


def place_lines(place):
    """What the panel says about one card: the version shown on the board and its approval."""
    shown = place.get("currentRevision")
    approved = place.get("approvedRevision")
    lines = [place_label(place)]
    if place.get("shownApproved"):
        lines.append(f"Shown: V{shown} · Approved")
    elif approved:
        lines.append(f"Shown: V{shown} · Draft. Approved: V{approved}")
    elif place.get("approvedHere"):
        lines.append(f"Shown: V{shown} · Draft. An earlier version is approved")
    else:
        lines.append(f"Shown: V{shown} · Draft. Nothing approved yet" if shown else "No revision yet")
    if place.get("proposals"):
        count = place["proposals"]
        lines.append(f"{count} saved 3D review{'s' if count != 1 else ''} with proposed changes")
    return lines


def flatten_places(matches):
    """Every placement of the matched assets, each once, in a stable order."""
    seen, places = set(), []
    for asset in matches or []:
        for place in asset.get("placements") or []:
            key = place_key(place)
            if key not in seen:
                seen.add(key)
                places.append({**place, "asset": asset.get("id"), "assetName": asset.get("name")})
    return places


# Canvas 1.23: applying a proposal, the restore record and the review's annotations ----------------------

APPLIED_FORMAT = "hoard-applied-v1"
MAX_APPLIED = 10  # apply records kept in the .blend, newest first
_AXES = "XYZ"


def _signed(value):
    text = f"{abs(value):.3f}".rstrip("0").rstrip(".")
    return f"{'−' if value < 0 else '+'}{text} m"


def describe_change(original, proposed):
    """"moved −2 m along X; rotated +15° about Z; scaled ×2 along Z", as describeChange in web/spatial3d.js."""
    parts = []
    moves = [(a, p - o) for a, o, p in zip(_AXES, original["location"], proposed["location"]) if abs(p - o) > 5e-4]
    if moves:
        parts.append("moved " + ", ".join(f"{_signed(d)} along {a}" for a, d in moves))
    turns = []
    for axis, o, p in zip(_AXES, euler_xyz(original["rotation"]), euler_xyz(proposed["rotation"])):
        delta = ((p - o + 540) % 360) - 180
        if abs(delta) > .05:
            turns.append(f"{'−' if delta < 0 else '+'}{abs(delta):.1f}".rstrip("0").rstrip(".") + f"° about {axis}")
    if turns:
        parts.append("rotated " + ", ".join(turns))
    scales = [(a, p / o if o else 1) for a, o, p in zip(_AXES, original["scale"], proposed["scale"])]
    scales = [(a, r) for a, r in scales if abs(r - 1) > 5e-4]
    if scales:
        ratio = lambda r: f"{r:.3f}".rstrip("0").rstrip(".")  # noqa: E731
        if len(scales) == 3 and all(abs(r - scales[0][1]) < 5e-4 for _, r in scales):
            parts.append(f"scaled ×{ratio(scales[0][1])}")
        else:
            parts.append("scaled " + ", ".join(f"×{ratio(r)} along {a}" for a, r in scales))
    return "; ".join(parts) or "unchanged"


STATUS_TEXT = {"apply": "will apply", "moved": "moved since the review", "missing": "not in this file",
               "blocked": "skipped", "unchanged": "already there"}


def plan_apply(entries, found, include_moved=False):
    """What applying a proposal would do, one row per reviewed object, without touching anything.

    found maps an object name to {"world": transform} for objects in the file, plus "blocked": reason for objects
    that cannot take a new transform (animated, constrained, linked). Rows with apply=True are the ones to change."""
    rows = []
    for entry in entries:
        name = entry["object"]
        row = {"object": name, "change": describe_change(entry["original"], entry["proposed"]),
               "proposed": entry["proposed"], "apply": False}
        current = found.get(name)
        if current is None:
            row["status"] = "missing"
        elif current.get("blocked"):
            row.update(status="blocked", reason=current["blocked"])
        elif not transform_differs(current["world"], entry["proposed"]):
            row["status"] = "unchanged"
        elif transform_differs(entry["original"], current["world"]):
            row.update(status="moved", apply=bool(include_moved))
        else:
            row.update(status="apply", apply=True)
        if current is not None:
            row["before"] = current["world"]
        rows.append(row)
    return rows


def plan_lines(rows, missing="not in this file"):
    """One readable line per object for the confirmation dialog."""
    lines = []
    for row in rows:
        status = (missing if row["status"] == "missing" else STATUS_TEXT[row["status"]]) \
            + (f" ({row['reason']})" if row.get("reason") else "")
        if row["status"] == "moved":
            status += ", will apply" if row["apply"] else ", left as it is"
        lines.append(f"{row['object']}: {row['change']} · {status}")
    return lines


def _clean_transform(value):
    return {"location": [_round(v) for v in value["location"]], "rotation": [_round(v, 6) for v in value["rotation"]],
            "scale": [_round(v) for v in value["scale"]]}


def applied_record(proposal, place, rows, *, by="", at="", file=""):
    """The restore record kept in the .blend and sent with the next draft: which proposal, what changed from what."""
    return {
        "format": APPLIED_FORMAT, "board": place.get("board") or "", "stage": place.get("stage") or "",
        "card": place.get("card") or "", "revision": _text(proposal.get("revision"), 80),
        "version": proposal.get("version") if type(proposal.get("version")) is int else 0,
        "title": _text(proposal.get("title"), 200), "by": _text(by, MAX_NAME), "at": _text(at, 40),
        "file": _text(file, 1024),
        "objects": [{"object": r["object"], "before": _clean_transform(r["before"]), "after": _clean_transform(r["proposed"])}
                    for r in rows if r["apply"]],
        "skipped": [{"object": r["object"], "reason": STATUS_TEXT[r["status"]]} for r in rows
                    if not r["apply"] and r["status"] != "unchanged"],
    }


def normalize_applied(value):
    """Validate an apply record sent by the extension. Raises ValueError; returns a clean copy."""
    if not isinstance(value, dict) or value.get("format") != APPLIED_FORMAT:
        raise ValueError("The applied proposal record is not in Hoard's format.")
    objects = value.get("objects")
    skipped = value.get("skipped") or []
    if not isinstance(objects, list) or not objects or len(objects) > 200 or not isinstance(skipped, list) or len(skipped) > 200:
        raise ValueError("An applied proposal lists 1 to 200 changed objects.")
    clean = []
    for item in objects:
        before = _transform(item.get("before")) if isinstance(item, dict) else None
        after = _transform(item.get("after")) if isinstance(item, dict) else None
        if not before or not after:
            raise ValueError("Each applied object needs its transform before and after.")
        clean.append({"object": _text(item.get("object"), 120) or "Object",
                      "before": _clean_transform(before), "after": _clean_transform(after)})
    version = value.get("version")
    return {"format": APPLIED_FORMAT, **{k: _text(value.get(k), 240) for k in ("board", "stage", "card", "revision")},
            "version": version if type(version) is int and 0 <= version < 100000 else 0,
            "title": _text(value.get("title"), 200), "by": _text(value.get("by"), MAX_NAME), "at": _text(value.get("at"), 40),
            "objects": clean,
            "skipped": [{"object": _text(s.get("object"), 120), "reason": _text(s.get("reason"), 80)}
                        for s in skipped if isinstance(s, dict)]}


def plan_restore(record, found):
    """Rows for putting applied objects back. An object changed again since the apply, or gone, is left alone."""
    rows = []
    for item in record.get("objects") or []:
        current = found.get(item["object"])
        if current is None:
            rows.append({"object": item["object"], "status": "missing", "apply": False})
        elif current.get("blocked"):
            rows.append({"object": item["object"], "status": "blocked", "reason": current["blocked"], "apply": False})
        elif transform_differs(item["after"], current["world"]):
            rows.append({"object": item["object"], "status": "changed", "apply": False})
        else:
            rows.append({"object": item["object"], "status": "restore", "apply": True, "before": item["before"]})
    return rows


def _point(value):
    return [float(v) for v in value] if _finite(value, 3) else None


def review_annotations(spatial):
    """Pins, masks, drawings and measurements of a saved 3D review, checked, in Z-up metres, for display."""
    spatial = spatial if isinstance(spatial, dict) else {}
    pins, masks, strokes, measurements = [], [], [], []
    for index, pin in enumerate((spatial.get("pins") or [])[:100]):
        point = _point(pin.get("point")) if isinstance(pin, dict) else None
        if point:
            pins.append({"label": f"Pin {index + 1}", "text": _text(pin.get("text"), 400), "point": point})
    for index, mask in enumerate((spatial.get("masks") or [])[:50]):
        center = _point(mask.get("center")) if isinstance(mask, dict) else None
        radius = mask.get("radius") if isinstance(mask, dict) else None
        if center and type(radius) in (int, float) and 0 < radius <= 1e4:
            intent = mask.get("intent") if mask.get("intent") in ("modify", "preserve", "remove") else "modify"
            masks.append({"label": f"Mask {index + 1} ({intent})", "intent": intent, "center": center, "radius": float(radius)})
    for index, stroke in enumerate((spatial.get("strokes") or [])[:200]):
        points = [p for p in (_point(p) for p in (stroke.get("points") or [])[:500]) if p] if isinstance(stroke, dict) else []
        if len(points) > 1:
            strokes.append({"label": f"Drawing {index + 1}", "points": points})
    for index, item in enumerate((spatial.get("measurements") or [])[:100]):
        a, b = (_point(item.get(k)) if isinstance(item, dict) else None for k in ("a", "b"))
        if a and b:
            length = math.dist(a, b)
            measurements.append({"label": f"Measure {index + 1} · {length:.3f}".rstrip("0").rstrip(".") + " m",
                                 "points": [a, b], "length": length})
    return {"pins": pins, "masks": masks, "strokes": strokes, "measurements": measurements}


def annotation_count(annotations):
    return sum(len(annotations.get(k) or []) for k in ("pins", "masks", "strokes", "measurements"))


# Canvas 1.26: staged application. A plan is a list of steps, each one saved 3D review, requested in Hoard and applied
# in Blender or Unreal on a button press. The same functions plan both tools: Unreal sends its actors' transforms in
# Hoard's convention to the server, Blender plans locally. Steps run in order, so a later step sees the objects as an
# earlier one left them. The record keeps every step's transforms before and after; restore goes back step by step.

PLAN_FORMAT = "hoard-plan-v1"
MAX_STEPS = 10


def plan_steps(steps, found, include_moved=False):
    """[{**step without entries, "rows": plan_apply rows}] for each step, as if the earlier steps had been applied."""
    current = {name: dict(value) for name, value in found.items()}
    planned = []
    for step in steps:
        rows = plan_apply(step.get("entries") or [], current, include_moved)
        for row in rows:
            if row["apply"]:
                current[row["object"]] = {**current[row["object"]], "world": row["proposed"]}
        planned.append({**{k: v for k, v in step.items() if k != "entries"}, "rows": rows})
    return planned


def step_label(step, index=None):
    """"Step 2 · Bridge v3" (or without the step number)."""
    name = f"{step.get('cardName') or 'Card'} v{step.get('version') or '?'}"
    return f"Step {index + 1} · {name}" if index is not None else name


def plan_step_lines(planned, missing="not in this file"):
    """The dry run, as lines: a heading per step, then one line per object."""
    lines = []
    for index, step in enumerate(planned):
        count = sum(1 for row in step["rows"] if row["apply"])
        lines.append(f"{step_label(step, index)}: {count} to apply" + ("" if step.get("approved") else " (not approved)"))
        lines += ["  " + line for line in plan_lines(step["rows"], missing)]
    return lines


def plan_counts(planned):
    rows = [row for step in planned for row in step["rows"]]
    return {"apply": sum(1 for r in rows if r["apply"]), "moved": sum(1 for r in rows if r["status"] == "moved"),
            "skipped": sum(1 for r in rows if not r["apply"] and r["status"] != "unchanged")}


def plan_record(planned, *, tool, by="", at="", file="", engine="", done=None, stopped=None, missing="not in this file"):
    """What a plan did: per step the objects with their transforms before and after, and what was left alone.
    done is how many steps were applied (all by default); stopped is {"step": index, "message": why} after a failure."""
    done = len(planned) if done is None else done
    steps = []
    for step in planned[:done]:
        steps.append({**{k: step.get(k) for k in ("stage", "card", "cardName", "revision", "version", "title")},
                      "objects": [{"object": r["object"], "before": _clean_transform(r["before"]),
                                   "after": _clean_transform(r["proposed"])} for r in step["rows"] if r["apply"]],
                      "skipped": [{"object": r["object"],
                                   "reason": missing if r["status"] == "missing" else
                                   (r.get("reason") or STATUS_TEXT[r["status"]])}
                                  for r in step["rows"] if not r["apply"] and r["status"] != "unchanged"]})
    return {"format": PLAN_FORMAT, "tool": tool, "by": _text(by, MAX_NAME), "at": _text(at, 40), "file": _text(file, 1024),
            "engine": _text(engine, 80), "steps": steps,
            "stopped": {"step": int(stopped["step"]), "message": _text(stopped.get("message"), 400)} if stopped else None}


def normalize_plan_record(value, steps_in_plan):
    """Validate a plan record sent by a tool. Raises ValueError; returns a clean copy."""
    if not isinstance(value, dict) or value.get("format") != PLAN_FORMAT or not isinstance(value.get("steps"), list):
        raise ValueError("The applied plan record is not in Hoard's format.")
    if len(value["steps"]) > steps_in_plan:
        raise ValueError("The record lists more steps than the plan has.")
    steps = []
    for step in value["steps"]:
        if not isinstance(step, dict) or not isinstance(step.get("objects"), list) or len(step["objects"]) > 200:
            raise ValueError("Each applied step lists up to 200 objects.")
        objects = []
        for item in step["objects"]:
            before = _transform(item.get("before")) if isinstance(item, dict) else None
            after = _transform(item.get("after")) if isinstance(item, dict) else None
            if not before or not after:
                raise ValueError("Each applied object needs its transform before and after.")
            objects.append({"object": _text(item.get("object"), 120) or "Object",
                            "before": _clean_transform(before), "after": _clean_transform(after)})
        skipped = step.get("skipped") if isinstance(step.get("skipped"), list) else []
        version = step.get("version")
        steps.append({**{k: _text(step.get(k), 240) for k in ("stage", "card", "cardName", "revision", "title")},
                      "version": version if type(version) is int and 0 <= version < 100000 else 0, "objects": objects,
                      "skipped": [{"object": _text(s.get("object"), 120), "reason": _text(s.get("reason"), 80)}
                                  for s in skipped[:200] if isinstance(s, dict)]})
    stopped = value.get("stopped")
    if stopped is not None:
        if not isinstance(stopped, dict) or type(stopped.get("step")) is not int or not 0 <= stopped["step"] < steps_in_plan:
            raise ValueError("A stopped plan names the step that failed.")
        stopped = {"step": stopped["step"], "message": _text(stopped.get("message"), 400)}
    if len(steps) != (stopped["step"] if stopped else steps_in_plan):
        raise ValueError("A plan reports every step it applied, up to the one that stopped it.")
    return {"format": PLAN_FORMAT, "tool": value.get("tool") if value.get("tool") in ("blender", "unreal") else "",
            **{k: _text(value.get(k), n) for k, n in (("by", MAX_NAME), ("at", 40), ("file", 1024), ("engine", 80))},
            "steps": steps, "stopped": stopped}


def plan_objects(record):
    """Every object a plan changed, with its transform before the first step and after the last: what Restore uses."""
    combined = {}
    for step in record.get("steps") or []:
        for item in step.get("objects") or []:
            if item["object"] in combined:
                combined[item["object"]]["after"] = item["after"]
            else:
                combined[item["object"]] = dict(item)
    return list(combined.values())


def plan_summary(record):
    """"3 objects in 2 steps" or "Steps 1–2 of 3, stopped at step 3: why"."""
    steps = record.get("steps") or []
    count = len(plan_objects(record))
    text = f"{count} object{'s' if count != 1 else ''} in {len(steps)} step{'s' if len(steps) != 1 else ''}"
    stopped = record.get("stopped")
    if stopped:
        text += f", stopped at step {stopped['step'] + 1}" + (f": {stopped['message']}" if stopped.get("message") else "")
    return text
