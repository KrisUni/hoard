"""Pure conversions between Hoard and Unreal values (Canvas 1.24). No `unreal` module, so it runs in tests,
on the Hoard server and inside the editor.

Hoard (web/coords.js) uses Blender's convention: right-handed, Z up, metres, rotations as w, x, y, z quaternions,
a camera looks along its local -Z with +Y up, and the lens is in millimetres on a 36 mm sensor fitted to the
wider image side. Unreal is left-handed, Z up, centimetres; an actor looks along its +X with +Y to its right and
+Z up, and a rotation is a rotator (pitch, yaw, roll in degrees, FRotationMatrix). The two share X and Z, so a
point maps as (x, y, z) m -> (100 x, -100 y, 100 z) cm, the usual mirror between the two tools.

A CineCameraActor's filmback is set so its field of view matches the board camera: on a landscape frame the
filmback is 36 mm wide and 36 / aspect high and the focal length is the lens; on a portrait frame the filmback is
36 mm high. A plain CameraActor's horizontal field of view comes from the same frame.
"""

import math
import re

SENSOR = 36.0
CM = 100.0
MAX_ACTORS = 2000
MAX_CAMERAS = 50
MAX_PATHS = 4000
CODE = re.compile(r"hoard:(\d{2,5}):([A-Za-z0-9_-]{32,100})")
PACKAGE = re.compile(r"/Game(?:/[^/\x00-\x1f.:'\"]+)+")


def parse_code(code):
    """The port and token from a pairing code `hoard:<port>:<token>` (Connections, Unreal, Pair)."""
    match = CODE.fullmatch((code or "").strip())
    if not match or not 0 < int(match.group(1)) < 65536:
        raise ValueError("Paste the pairing code from Hoard: Connections, Unreal, Pair (hoard:<port>:<token>).")
    return int(match.group(1)), match.group(2)


def package_path(value):
    """/Game/Props/SM_Bridge from an object path ('/Game/Props/SM_Bridge.SM_Bridge', "StaticMesh'/Game/...'",
    a Blueprint class '/Game/BP/BP_Door.BP_Door_C') or a package path. None for engine or plugin content."""
    if not isinstance(value, str):
        return None
    match = PACKAGE.search(value.strip())
    return match.group(0).rstrip("/") if match else None


def _round(value, places=5):
    result = round(float(value), places)
    return 0.0 if result == 0 else result


def _finite(values, length):
    return (isinstance(values, (list, tuple)) and len(values) == length
            and all(type(v) in (int, float) and math.isfinite(v) for v in values))


# Points ----------------------------------------------------------------------------------------

def location_to_unreal(position):
    x, y, z = position
    return [_round(x * CM, 3), _round(-y * CM, 3), _round(z * CM, 3)]


def location_from_unreal(location):
    x, y, z = location
    return [_round(x / CM), _round(-y / CM), _round(z / CM)]


# Rotations -------------------------------------------------------------------------------------

def _rotate(q, v):
    w, x, y, z = q
    vx, vy, vz = v
    tx, ty, tz = 2 * (y * vz - z * vy), 2 * (z * vx - x * vz), 2 * (x * vy - y * vx)
    return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)]


def _mirror(v):
    return [v[0], -v[1], v[2]]


def _axes(pitch, yaw, roll):
    """Forward, right and up of an Unreal rotator in Unreal world space (the rows of FRotationMatrix)."""
    p, y, r = (math.radians(a) for a in (pitch, yaw, roll))
    sp, cp, sy, cy, sr, cr = math.sin(p), math.cos(p), math.sin(y), math.cos(y), math.sin(r), math.cos(r)
    forward = [cp * cy, cp * sy, sp]
    right = [sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, -sr * cp]
    up = [-(cr * sp * cy + sr * sy), cy * sr - cr * sp * sy, cr * cp]
    return forward, right, up


def _dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def _rotator(forward, up):
    """Pitch, yaw and roll (degrees) of an Unreal frame looking along `forward` with `up` (Unreal space)."""
    fx, fy, fz = forward
    flat = math.hypot(fx, fy)
    pitch = math.degrees(math.atan2(fz, flat))
    if flat < 1e-9:
        # Straight up or down: fold roll into yaw, as Unreal does.
        sp = 1.0 if fz > 0 else -1.0
        yaw = math.degrees(math.atan2(-sp * up[1], -sp * up[0]))
        roll = 0.0
    else:
        yaw = math.degrees(math.atan2(fy, fx))
        _, right0, up0 = _axes(pitch, yaw, 0.0)
        roll = math.degrees(math.atan2(_dot(up, right0), _dot(up, up0)))
    angles = [_round(pitch, 3), _round(yaw, 3), _round(roll, 3)]
    return [180.0 if a == -180.0 else a for a in angles]       # one spelling for the half turn


def _quaternion(matrix):
    """w, x, y, z from a 3×3 rotation matrix given as columns."""
    (m00, m10, m20), (m01, m11, m21), (m02, m12, m22) = matrix
    trace = m00 + m11 + m22
    if trace > 0:
        s = math.sqrt(trace + 1.0) * 2
        q = [.25 * s, (m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s]
    elif m00 > m11 and m00 > m22:
        s = math.sqrt(1.0 + m00 - m11 - m22) * 2
        q = [(m21 - m12) / s, .25 * s, (m01 + m10) / s, (m02 + m20) / s]
    elif m11 > m22:
        s = math.sqrt(1.0 + m11 - m00 - m22) * 2
        q = [(m02 - m20) / s, (m01 + m10) / s, .25 * s, (m12 + m21) / s]
    else:
        s = math.sqrt(1.0 + m22 - m00 - m11) * 2
        q = [(m10 - m01) / s, (m02 + m20) / s, (m12 + m21) / s, .25 * s]
    length = math.sqrt(sum(v * v for v in q)) or 1.0
    q = [v / length for v in q]
    return [-v for v in q] if q[0] < 0 else q


def _cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def camera_rotator(rotation):
    """The Unreal rotator [pitch, yaw, roll] of a board camera's w, x, y, z rotation."""
    forward = _mirror(_rotate(rotation, [0, 0, -1]))
    up = _mirror(_rotate(rotation, [0, 1, 0]))
    return _rotator(forward, up)


def camera_rotation(rotator):
    """A board camera's w, x, y, z rotation from an Unreal camera's rotator [pitch, yaw, roll]."""
    forward, _, up = _axes(*rotator)
    forward, up = _mirror(forward), _mirror(up)
    right = _cross(forward, up)                      # Hoard is right-handed: right = forward × up
    return _quaternion([right, up, [-v for v in forward]])


def object_rotator(rotation):
    """The Unreal rotator of an object rotation (w, x, y, z). Mirrors across XZ, as the FBX path does: an object's
    +X stays forward-ish, +Y flips, so the rotator describes the same placement in the mirrored world."""
    x_axis = _mirror(_rotate(rotation, [1, 0, 0]))
    z_axis = _mirror(_rotate(rotation, [0, 0, 1]))
    return _rotator(x_axis, z_axis)


def object_rotation(rotator):
    forward, _, up = _axes(*rotator)
    x_axis, z_axis = _mirror(forward), _mirror(up)
    y_axis = _cross(z_axis, x_axis)
    return _quaternion([x_axis, y_axis, z_axis])


# Actor transforms (Canvas 1.26) ---------------------------------------------------------------

def actor_to_hoard(location, rotator, scale):
    """An actor's world transform (cm, rotator [pitch, yaw, roll], scale) as Hoard's {location, rotation, scale}."""
    return {"location": location_from_unreal(location), "rotation": [_round(v, 6) for v in object_rotation(rotator)],
            "scale": [_round(v, 6) for v in scale]}


def actor_from_hoard(transform):
    """Hoard's world transform as an actor's location (cm), rotator and scale. The mirror keeps scale as it is."""
    return {"location": location_to_unreal(transform["location"]),
            "rotation": [_round(v, 4) for v in object_rotator(transform["rotation"])],
            "scale": [_round(v, 6) for v in transform["scale"]]}


# Lenses ----------------------------------------------------------------------------------------

def filmback(aspect):
    """Sensor width and height (mm) that give a board camera's framing: 36 mm on the wider side."""
    return (SENSOR, _round(SENSOR / aspect, 4)) if aspect >= 1 else (_round(SENSOR * aspect, 4), SENSOR)


def horizontal_fov(lens, aspect):
    width, _ = filmback(aspect)
    return math.degrees(2 * math.atan(width / 2 / lens))


def lens_from_unreal(*, focal=None, sensor=None, fov=None, aspect=16 / 9):
    """Hoard lens (mm on 36 mm, wider side) from a CineCamera focal length and filmback, or a horizontal FOV."""
    if focal and _finite(sensor, 2) and sensor[0] > 0 and sensor[1] > 0:
        return focal * SENSOR / max(sensor)
    if fov and 0 < fov < 180:
        width = filmback(aspect)[0]
        return width / 2 / math.tan(math.radians(fov) / 2)
    return 50.0


def unreal_camera(record):
    """The values to type into an Unreal CineCameraActor for a board camera (Details panel units)."""
    location = record.get("position") if _finite(record.get("position"), 3) else [0.0, 0.0, 10.0]
    rotation = record.get("rotation") if _finite(record.get("rotation"), 4) else [1.0, 0.0, 0.0, 0.0]
    aspect = record.get("aspect") if type(record.get("aspect")) in (int, float) and .1 < record["aspect"] < 10 else 16 / 9
    lens = record.get("lens") if type(record.get("lens")) in (int, float) and 1 <= record["lens"] <= 2000 else 50.0
    width, height = filmback(aspect)
    result = {"location": location_to_unreal(location), "rotation": camera_rotator(rotation),
              "focalLength": _round(lens, 3), "sensorWidth": width, "sensorHeight": height,
              "fieldOfView": _round(horizontal_fov(lens, aspect), 3), "aspectRatio": _round(aspect, 6),
              "projection": "orthographic" if record.get("projection") == "orthographic" else "perspective"}
    if result["projection"] == "orthographic":
        scale = record.get("orthoScale") if type(record.get("orthoScale")) in (int, float) and record["orthoScale"] > 0 else 10.0
        result["orthoWidth"] = _round((scale if aspect >= 1 else scale * aspect) * CM, 3)
    return result


def camera_values(value):
    """Validate one camera as the editor reads it: location (cm), rotation [pitch, yaw, roll], and either a focal
    length with a filmback (CineCamera) or a horizontal field of view, an aspect ratio and a projection."""
    if not isinstance(value, dict) or not _finite(value.get("location"), 3) or not _finite(value.get("rotation"), 3):
        raise ValueError("Each Unreal camera needs a finite location and rotation.")
    sensor = value.get("sensor") if _finite(value.get("sensor"), 2) and min(value["sensor"]) > 0 else None
    aspect = value.get("aspect")
    if not (type(aspect) in (int, float) and .1 < aspect < 10):
        aspect = sensor[0] / sensor[1] if sensor else 16 / 9
    focal = value.get("focal") if type(value.get("focal")) in (int, float) and 1 <= value["focal"] <= 5000 else None
    fov = value.get("fov") if type(value.get("fov")) in (int, float) and 0 < value["fov"] < 180 else None
    lens = lens_from_unreal(focal=focal, sensor=sensor, fov=fov, aspect=aspect)
    lens = min(2000.0, max(1.0, lens))
    ortho = value.get("orthoWidth") if value.get("projection") == "orthographic" else None
    scale = None
    if type(ortho) in (int, float) and ortho > 0:
        scale = ortho / CM if aspect >= 1 else ortho / CM / aspect
    return {"position": location_from_unreal(value["location"]), "rotation": camera_rotation(value["rotation"]),
            "lens": lens, "aspect": aspect, "projection": "orthographic" if scale else "perspective", "orthoScale": scale}


def text_for_camera(name, values):
    """Plain text for Copy: what to set on a CineCameraActor (and a CameraActor) in Unreal's Details panel."""
    x, y, z = values["location"]
    p, yw, r = values["rotation"]
    lines = [f"{name} (Hoard board camera)",
             f"Location  X={x:g} Y={y:g} Z={z:g}  (cm)",
             f"Rotation  Roll={r:g} Pitch={p:g} Yaw={yw:g}  (degrees)"]
    if values["projection"] == "orthographic":
        lines.append(f"Projection Orthographic  Ortho Width={values['orthoWidth']:g}  Aspect Ratio={values['aspectRatio']:g}")
    else:
        lines += [f"CineCamera  Current Focal Length={values['focalLength']:g} mm  Sensor Width={values['sensorWidth']:g} mm"
                  f"  Sensor Height={values['sensorHeight']:g} mm",
                  f"CameraActor  Field of View={values['fieldOfView']:g}  Aspect Ratio={values['aspectRatio']:g}"]
    return "\n".join(lines)


# What the editor shows -------------------------------------------------------------------------

def status_lines(answer):
    """The status dialog's text for the selected actors, from /api/unreal/status."""
    lines = []
    for item in (answer or {}).get("paths") or []:
        path = item.get("path") or "?"
        actors = ", ".join(item.get("actors") or [])
        lines.append(f"{path}" + (f"  ({actors})" if actors else ""))
        if not item.get("assets"):
            lines.append("    Not linked to a Hoard asset. In Hoard: Library, Hoard assets, the asset, Add link (Unreal).")
        for asset in item.get("assets") or []:
            lock = " · locked" if asset.get("locked") else ""
            lines.append(f"    {asset.get('name')}: {STATUS_TEXT.get(asset.get('status'), asset.get('status') or '')}{lock}")
            for place in asset.get("placements") or []:
                shown = place.get("currentRevision")
                approved = place.get("approvedRevision")
                state = "approved" if place.get("shownApproved") else (f"v{approved} approved" if approved else "nothing approved")
                lines.append(f"    · {place.get('boardTitle') or 'Board'} / {place.get('stageLabel')} / {place.get('cardName')}"
                             f"{' (' + place['laneName'] + ')' if place.get('laneName') else ''}: v{shown or '?'} shown, {state}")
    if not lines:
        lines.append("Select actors in the level first.")
    return lines


STATUS_TEXT = {"approved": "Approved", "changes_pending": "Draft changes", "needs_review": "Needs review",
               "draft": "Draft", "unplaced": "Not on a board"}


# Captures and QA (Canvas 1.25) ------------------------------------------------------------------

RESOLUTIONS = ((1280, 720), (1920, 1080), (2560, 1440), (3840, 2160), (1080, 1920), (1024, 1024))
MAX_CAPTURE = 16 * 1024 * 1024


def capture_size(aspect, resolution):
    """The render target for a board camera: the requested width, the height from the camera's own aspect, so the
    capture frames what the board camera frames. Even sizes between 64 and 4096."""
    width, height = resolution
    aspect = aspect if type(aspect) in (int, float) and .1 < aspect < 10 else width / height
    if aspect >= 1:
        width, height = width, width / aspect
    else:
        width, height = height * aspect, height
    clamp = lambda v: max(64, min(4096, int(round(v / 2)) * 2))
    return [clamp(width), clamp(height)]


def _angle(a, b):
    return abs((a - b + 180) % 360 - 180)


def pose_drift(expected, used):
    """Distance (cm) and largest angle (degrees) between two Unreal poses {location, rotation}."""
    if not (_finite(expected.get("location"), 3) and _finite(used.get("location"), 3)
            and _finite(expected.get("rotation"), 3) and _finite(used.get("rotation"), 3)):
        return None
    distance = math.dist(expected["location"], used["location"])
    # Compare view axes rather than rotator numbers: two rotators can describe the same view.
    fa, _, ua = _axes(*expected["rotation"])
    fb, _, ub = _axes(*used["rotation"])
    angle = max(math.degrees(math.acos(max(-1.0, min(1.0, _dot(fa, fb))))),
                math.degrees(math.acos(max(-1.0, min(1.0, _dot(ua, ub))))))
    return _round(distance, 3), _round(angle, 3)


def _same_view(a, b):
    near = lambda x, y, t: _finite(x, len(y or [])) and _finite(y, len(x or [])) and all(abs(p - q) <= t for p, q in zip(x, y))
    return (near(a.get("position"), b.get("position"), 1e-4) and near(a.get("rotation"), b.get("rotation"), 1e-5)
            and abs((a.get("lens") or 0) - (b.get("lens") or 0)) < .01 and abs((a.get("aspect") or 0) - (b.get("aspect") or 0)) < 1e-4
            and (a.get("projection") or "perspective") == (b.get("projection") or "perspective")
            and (a.get("projection") != "orthographic" or near([a.get("orthoScale")], [b.get("orthoScale")], 1e-4)))


def capture_findings(*, level, requested, used, board_now, paths, actors, dependencies):
    """What a capture report says, as [{status, text}] with status ok, info, check or blocked. Never a verdict:
    a person reads them and ticks the phase's checks."""
    findings = []
    name = requested.get("name") or "The camera"
    level_name = (level or "the level").rsplit("/", 1)[-1]
    drift = pose_drift(unreal_camera(requested), used or {})
    if drift is None:
        findings.append({"status": "check", "text": "Unreal did not report where the capture camera stood."})
    elif drift[0] > .5 or drift[1] > .05:
        findings.append({"status": "check", "text": f"The capture camera was {drift[0]:g} cm and {drift[1]:g}° away from {name}."})
    else:
        findings.append({"status": "ok", "text": f"Camera pose matched the request for {name}."})
    if board_now is None:
        findings.append({"status": "check", "text": f"{name} was removed from the board after this capture was requested."})
    elif not _same_view(board_now, requested):
        findings.append({"status": "check", "text": f"{name} changed on the board after this capture was requested. Capture again to match."})
    if not paths:
        findings.append({"status": "info", "text": "This card's asset is not linked to an Unreal path, so Hoard cannot tell whether it is in this level."})
    for path in paths:
        placed = [a.get("label") or a.get("name") for a in actors if path in (a.get("assets") or [])]
        if placed:
            findings.append({"status": "ok", "text": f"{path} is placed {len(placed)} time{'s' if len(placed) != 1 else ''} in {level_name}."})
        else:
            findings.append({"status": "check", "text": f"{path} is not placed in {level_name}. The capture may not show this card's asset."})
        refs = dependencies.get(path, False)
        if refs is None:
            findings.append({"status": "blocked", "text": f"{path} was not found in the project's asset registry."})
        elif refs is not False:
            findings.append({"status": "ok", "text": f"{path} has {len(refs)} direct dependenc{'ies' if len(refs) != 1 else 'y'}."})
    findings.append({"status": "info", "text": "A scene capture uses the camera's view and post-process settings. Auto exposure, "
                                               "some lighting features, gameplay and performance are not reproduced: check them in the game."})
    return findings


def capture_lines(findings):
    marks = {"ok": "OK", "info": "Note", "check": "Check", "blocked": "Blocked"}
    return [f"{marks.get(f['status'], f['status'])}: {f['text']}" for f in findings]
