"""One shared review canvas per workspace. Only the player can choose a revision."""
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import re
from urllib.parse import urlencode
from uuid import uuid4

from workspace import Conflict
import proposal_delivery

MEDIA = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".mp4", ".webm", ".glb"}
AGENT_ACTIONS = {"post", "comment", "ready", "restored", "applied"}
PLAYER_ACTIONS = {"post", "comment", "test", "cancel", "accept", "request_apply", "reject", "reopen", "combine",
                  "again", "choose", "layout", "archive", "link", "clear_request"}


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def text(value, limit=4000, required=False):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError(f"Expected {'nonempty ' if required else ''}text up to {limit} characters.")
    return value.strip()


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,159}", value):
        raise ValueError("Use letters, numbers, underscores, dots or hyphens for identifiers.")
    return value


def strings(values, limit=50):
    if not isinstance(values, list) or len(values) > limit:
        raise ValueError(f"Expected a list of up to {limit} items.")
    return [text(v, 1024, True) for v in values]


def url(name, card=None):
    query = dict(tab="proposals", proposal=name)
    if card:
        query["card"] = card
    return "/?" + urlencode(query)


def location(groups, count):
    """Place a group in the next free space. Keep the overview roughly square."""
    bounds = []
    for g in groups.values():
        left = min([g["x"]] + [g["x"]+c["x"] for c in g["options"]])
        top = min([g["y"]] + [g["y"]+c["y"] for c in g["options"]])
        right = max([g["x"]+520] + [g["x"]+c["x"]+c["w"] for c in g["options"]])
        bottom = max([g["y"]+240] + [g["y"]+c["y"]+math.ceil(c["w"]*9/16)+238 for c in g["options"]])
        bounds.append((left-100, top-90, right+100, bottom+90))
    width = max(count, 1)*544 - 24
    for y in sorted({0, *(b for _, _, _, b in bounds if b > 0)}):
        x = 0
        for left, top, right, bottom in sorted(bounds):
            if y+531 > top and y < bottom and x < right and x+width > left:
                x = right
        if x+width <= 5600 or x == 0:
            return x, y
    return 0, max(b for _, _, _, b in bounds)


def place(cards, card, parents=()):
    # Leave existing positions alone, even when a row was arranged by hand.
    anchor = next((c for c in cards if c["id"] in parents), None)
    x, y = (anchor["x"] + anchor["w"] + 24, anchor["y"]) if anchor else (0, 0)
    w = 520
    occupied = sorted(cards, key=lambda c: c["x"])
    for other in occupied:
        if (other["y"] < y + 500 and y < other["y"] + other["w"] * .5625 + 200
                and x < other["x"] + other["w"] + 24 and x + w + 24 > other["x"]):
            x = other["x"] + other["w"] + 24
    card.update(x=x, y=y, w=w, parents=list(parents), comments=[], state="open")
    cards.append(card)


def migrate(ws, records):
    """Import once per name. Old paths stay usable, including after offline restore."""
    for attempt in range(5):
        doc = ws.load("proposals")
        groups = doc["data"].setdefault("groups", {})
        dirty = False
        for g in records:
            name = g["name"]
            if name in groups:
                continue
            x, y = location(groups, len(g.get("options", [])))
            group = dict(g, x=x, y=y, options=[], revision=doc["revision"]+1,
                         exclusive=True, history=[], related=[], archived=False)
            decision = g.get("decision") or {}
            if decision:
                group["history"].append(dict(action=g["status"], actor="legacy", card=decision.get("option"),
                                             at=decision.get("at"), note=decision.get("note", "")))
            for option in g.get("options", []):
                c = dict(option)
                place(group["options"], c)
                if decision.get("option") == c["id"]:
                    c["state"] = "applied" if g["status"] == "applied" else "accepted"
                elif g.get("status", "open") != "open":
                    c["state"] = "previous"
            groups[name] = group
            dirty = True
        if not dirty:
            return
        try:
            ws.save("proposals", doc["revision"], doc["data"])
            return
        except Conflict:
            if attempt == 4:
                raise


def include_results(group):
    """Keep original view indices stable, including pins created before a result was posted."""
    cards = {c["id"]: c for c in group["options"]}
    for event in group["history"]:
        if event["action"] != "applied" or not event.get("images"):
            continue
        images = cards[event["card"]].setdefault("images", [])
        for url in event["images"]:
            if url not in images:
                images.append(url)


def inspect(ws, name=None, since=0, pending=False):
    doc = ws.load("proposals")
    groups = doc["data"].get("groups", {})
    if name and name not in groups:
        raise ValueError("No such proposal.")
    if type(since) is not int or since < 0:
        raise ValueError("Invalid change cursor.")
    rows = [g for g in groups.values() if (not name or name == g["name"]) and g["revision"] > since
            and (not pending or (not g["archived"] and (g["status"] == "open" or
                any(c.get("test") or c["state"] == "accepted" for c in g["options"]))))]
    for group in rows:
        include_results(group)
        for option in group["options"]:
            if option["state"] == "accepted":
                option["needs_approval"] = proposal_delivery.needs_approval(group, option)
    return dict(revision=doc["revision"], groups=sorted(rows, key=lambda g: (g["status"] != "open", -g["revision"], g["y"], g["x"])))


def media(ws, values):
    paths = strings(values, 24)
    for path in paths:
        if not path.startswith("/drafts/") or Path(path).suffix not in MEDIA:
            raise ValueError("Upload an image, MP4, WebM or self-contained GLB first.")
        file = ws.draft(path[8:])
        if file.stat().st_size > 100 * 1024**2:
            raise ValueError("File exceeds 100 MiB.")
    return paths


def movement(plan):
    """Trials can translate one identified prop. No commands or file paths are executed."""
    if not isinstance(plan, dict):
        raise ValueError("Expected a single prop trial.")
    clean = {k: text(plan[k], 512, True) for k in ("project", "level", "label", "actorId", "path", "instructions")}
    if not re.fullmatch(r"[a-f0-9]{32}:[a-f0-9]{32}", clean["actorId"]):
        raise ValueError("Use the identity from the Unreal editor.")
    for key in ("location", "rotation", "scale", "offset"):
        v = plan[key]
        if not isinstance(v, list) or len(v) != 3 or not all(type(n) in (float, int) and math.isfinite(n) for n in v):
            raise ValueError("Expected three finite numbers.")
        clean[key] = v
    if not .1 < math.hypot(*clean["offset"]) <= 1000:
        raise ValueError("The test translation must be over 1 mm and at most 10 metres.")
    return clean


def trials(ws):
    return [dict(name=g["name"], card=c["id"], revision=g["revision"], state=c["test"]["state"],
                 title=c["title"], move=c["move"]) for g in inspect(ws)["groups"] for c in g["options"]
            if c.get("move") and c.get("test") and c["test"]["state"] != "ready"]


def change(ws, body, actor="player", *, route=None):
    action = body["action"]
    permitted = {"stage", "ready", "restored"} if actor == "unreal" else (
        PLAYER_ACTIONS if actor == "player" else AGENT_ACTIONS)
    if action not in permitted:
        raise ValueError("This action is unavailable.")
    request = text(body.get("request_id"), 180, True)
    signature = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
    key = actor + "/" + request
    for attempt in range(5):
        doc = ws.load("proposals")
        data = doc["data"]
        receipts = data.setdefault("receipts", {})
        if key in receipts:
            if receipts[key]["signature"] != signature:
                raise ValueError("Use a new request ID for different changes.")
            return receipts[key]["result"]
        groups = data.setdefault("groups", {})
        name = identifier(body.get("name") or uuid4().hex)
        g = groups.get(name)
        if g is None:
            if action != "post" or body.get("append"):
                raise ValueError("No such proposal.")
            title = text(body.get("title", ""), 240) or text(body.get("note", ""))[:70] or "Untitled"
            x, y = location(groups, len(body.get("options", [body])))
            g = groups[name] = dict(name=name, title=title, created=now(), options=[], status="open",
                                    question=text(body.get("question", "")), context=text(body.get("context", "")),
                                    decision=None, exclusive=body.get("exclusive", True) is not False,
                                    archived=False, x=x, y=y, related=[], history=[], revision=0)
            if body.get("before"):
                g["before"] = media(ws, [body["before"]])[0]
        elif action == "post" and not body.get("append"):
            raise ValueError("That proposal exists. Append to it or choose a new name.")
        if action not in ("comment", "post") and body.get("revision") != g["revision"]:
            raise Conflict({"name": name, "revision": g["revision"]})
        include_results(g)
        previous = next((c for c in g["options"] if c["id"] == body.get("card")), None)
        restore = (action in ("cancel", "reject", "reopen") and previous and not previous.get("move")
                   and previous.get("test", {}).get("state") == "ready")
        first = len(g["options"])
        card = edit(ws, groups, g, action, actor, body, doc["revision"] + 1)
        g["revision"] = doc["revision"] + 1
        result = dict(name=name, card=card, revision=g["revision"], url=url(name, card))
        receipts[key] = dict(signature=signature, result=result)
        try:
            notify = actor == "player" and (restore or action in ("comment", "test", "request_apply"))
            if action == "accept":
                trial = previous.get("test")
                notify = not trial or trial["state"] == "ready"
            event = g["history"][-1] if notify else None
            delivery = proposal_delivery.record(ws, route if action=="post" and actor!="player" else None,
                                                name, [c["id"] for c in g["options"][first:]], event)
            ws.save("proposals", doc["revision"], data, on_commit=delivery)
            return result
        except Conflict:
            if attempt == 4:
                raise


def image_pin(card, item):
    if not isinstance(item, dict):
        raise ValueError("Expected an image pin.")
    view, point = item.get("view"), item.get("pin")
    if type(view) is not int or not 0 <= view < len(card["images"]):
        raise ValueError("Unknown view.")
    if Path(card["images"][view]).suffix.lower() in (".mp4", ".webm", ".glb"):
        raise ValueError("Choose an image for each pin.")
    if not isinstance(point, list) or len(point) != 2 or not all(type(n) in (float, int) and 0 <= n <= 1 for n in point):
        raise ValueError("Choose a point inside the image.")
    return dict(view=view, pin=point, note=text(item.get("note", ""), 500))


def edit(ws, groups, g, action, actor, b, revision):
    cards = {c["id"]: c for c in g["options"]}
    note = text(b.get("note", ""))
    at = now()
    card = b.get("card")
    event = dict(action=action, actor=actor, at=at, note=note, card=card, revision=revision)
    if action == "layout":
        target = cards[card] if card else g
        for field in ("x", "y", "w") if card else ("x", "y"):
            value = b[field]
            low, high = (360, 1100) if field == "w" else (-1000000, 1000000)
            if type(value) is not int or not low <= value <= high:
                raise ValueError("Invalid canvas position or size.")
            target[field] = value
        return card
    if action == "choose":
        if not g["exclusive"] or g.get("request") or any(c["parents"] or c.get("test") for c in cards.values()):
            raise ValueError("Review this group on the canvas.")
        if card is not None and card not in cards:
            raise ValueError("Unknown option.")
        for candidate in cards.values():
            candidate["state"] = "accepted" if candidate["id"] == card else "previous"
        g.update(decision=dict(option=card, at=at, note=note), status="decided")
    elif action == "archive":
        if any(c.get("test") for c in cards.values()):
            raise ValueError("Finish the current test before archiving.")
        g["archived"] = not g["archived"]
    elif action == "link":
        other = groups[identifier(b["other"])]
        if g is other:
            raise ValueError("Choose another group.")
        for source, dest in ((g, other), (other, g)):
            if dest["name"] not in source["related"]:
                source["related"].append(dest["name"])
            source["revision"] = revision
    elif action == "post":
        parents = strings(b.get("parents", []))
        if not set(parents) <= cards.keys():
            raise ValueError("Unknown source card.")
        options = b.get("options", [b])
        if not isinstance(options, list) or not 1 <= len(options) <= 32:
            raise ValueError("Post one to 32 cards.")
        for o in options:
            card = identifier(o.get("id") or uuid4().hex[:12])
            if card in cards:
                raise ValueError("That card already exists. Give the revision a new ID.")
            title = text(o.get("caption", o.get("title", "")), 240)
            images = media(ws, o.get("images", []))
            caption = text(o.get("note", ""))
            if not (images or title or caption):
                raise ValueError("Add a file or a thought.")
            c = dict(id=card, title=title or caption[:60] or "Untitled", images=images,
                     items=strings(o.get("items", []), 200), note=caption, created=at, actor=actor)
            if o.get("move"):
                c["move"] = movement(o["move"])
            place(g["options"], c, parents)
            cards[card] = c
        event.update(card=card, parents=parents)
        g.update(status="open", decision=None, archived=False)
        if g.get("request") and set(g["request"]["parents"]) <= set(parents):
            g.pop("request")
    elif action in ("combine", "again"):
        parents = list(dict.fromkeys(strings(b.get("parents", []))))
        if len(parents) < (2 if action == "combine" else 1) or not set(parents) <= cards.keys():
            raise ValueError("Choose source cards from this group.")
        event["parents"] = parents
        g.update(request=event, decision=None, status="open")
    elif action == "clear_request":
        g.pop("request", None)
        if not any(o["state"] == "open" for o in cards.values()):
            g["status"] = "applied" if any(o["state"] == "applied" for o in cards.values()) else "decided"
    else:
        if card not in cards:
            raise ValueError("Choose an existing revision.")
        c = cards[card]
        if action == "comment":
            if "pins" in b:
                pins = b["pins"]
                if not isinstance(pins, list) or not 1 <= len(pins) <= 50:
                    raise ValueError("Send between 1 and 50 pins at a time.")
                if any(k in b for k in ("view", "pin", "seconds")):
                    raise ValueError("Use one set of image pins or a single attachment.")
                # One history event and one delivery, even when the pins span several views.
                event["pins"] = [image_pin(c, item) for item in pins]
            elif not note:
                raise ValueError("Write a comment first.")
            elif "view" in b:
                view = b["view"]
                if type(view) is not int or not 0 <= view < len(c["images"]):
                    raise ValueError("Unknown view.")
                event["view"] = view
                if "pin" in b:
                    pin = b["pin"]
                    if not isinstance(pin, list) or len(pin) != 2 or not all(type(n) in (float, int) and 0 <= n <= 1 for n in pin):
                        raise ValueError("Choose a point inside the image.")
                    event["pin"] = pin
                if "seconds" in b:
                    t = b["seconds"]
                    if type(t) not in (int, float) or not 0 <= t <= 86400:
                        raise ValueError("Invalid playback time.")
                    event["seconds"] = t
            c["comments"].append(event)
        elif action in ("test", "cancel", "stage", "ready", "restored"):
            trial = c.get("test", {}).get("state")
            if action in ("stage", "ready", "restored") and (actor == "unreal") != bool(c.get("move")):
                raise ValueError("Use the test provider attached to this card.")
            if trial not in {"test": (None,), "cancel": ("requested", "staging", "ready"), "stage": ("requested",),
                             "ready": ("staging" if c.get("move") else "requested",), "restored": ("restore",)}[action]:
                raise ValueError("This test has changed.")
            if action in ("ready", "restored") and not note:
                raise ValueError("Describe where to test or what was restored.")
            if action == "test":
                if c["state"] not in ("open", "accepted"):
                    raise ValueError("Reopen this card before testing it.")
                if c.get("move") and any(o.get("move") and o.get("test") for group in groups.values()
                                         for o in group["options"]):
                    raise ValueError("Finish the current prop test first.")
                c["test"] = dict(state="requested", note=note)
            elif action == "stage":
                c["test"]["state"] = "staging"
            elif action == "ready":
                c["test"] = dict(state="ready", note=note)
            elif action == "cancel" and trial in ("ready", "staging"):
                c["test"]["state"] = "restore"
            else:
                c.pop("test")
        elif action == "request_apply":
            if g["archived"] or g.get("request") or c["state"] != "accepted":
                raise ValueError("Choose a current version before requesting implementation.")
            if c.get("test") and c["test"]["state"] != "ready":
                raise ValueError("Finish or cancel the pending test before requesting implementation.")
        elif action == "applied":
            if proposal_delivery.needs_approval(g, c):
                raise ValueError("Wait for the player to approve the playable test before reporting this change applied.")
            if g["archived"] or g.get("request") or c["state"] != "accepted" or not note:
                raise ValueError("Report a completed change on the exact accepted revision.")
            event["images"] = media(ws, b.get("images", []))
            c.update(state="applied", report=event)
            c.pop("test", None)
        else:
            if action in ("accept", "reject") and c["state"] != "open":
                raise ValueError("Reopen that version to review it again.")
            if action == "accept" and any(o.get("test", {}).get("state") in ("restore", "staging")
                    or (o is not c and g["exclusive"] and o.get("test")) for o in cards.values()):
                raise ValueError("Finish or cancel the other test before accepting.")
            if action == "accept" and g.get("request"):
                raise ValueError("Finish or dismiss the revision request first.")
            if action == "accept" and g["exclusive"]:
                for other in cards.values():
                    if other is not c and other["state"] in ("accepted", "applied"):
                        if not b.get("switch"):
                            raise ValueError("Confirm switching the chosen version.")
                        other["state"] = "previous"
                    if other is not c and other["state"] == "open":
                        other["state"] = "previous"
            c["state"] = {"accept": "accepted", "reject": "rejected", "reopen": "open"}[action]
            trial = c.get("test", {}).get("state")
            if trial == "requested" and action == "reject":
                c.pop("test")
            elif trial in ("ready", "staging") and action != "accept":
                c["test"]["state"] = "restore"
        if action in ("accept", "reject", "reopen", "applied"):
            chosen = [o for o in cards.values() if o["state"] in ("accepted", "applied")]
            unsettled = g.get("request") or any(o["state"] == "open" for o in cards.values())
            g["status"] = "open" if unsettled else (
                "applied" if chosen and all(o["state"] == "applied" for o in chosen) else "decided")
            if unsettled or len(chosen) > 1:
                g["decision"] = None
            elif action != "applied" or not g["decision"]:
                g["decision"] = dict(option=chosen[0]["id"] if chosen else None, at=at, note=note)
    g["history"].append(event)
    return card


def legacy_decide(ws, name, body):
    """Older clients can only express one choice or None on a simple group."""
    g = inspect(ws, name)["groups"][0]
    change(ws, dict(action="choose", name=name, card=body["option"], note=body.get("note", ""),
                    revision=g["revision"], request_id=uuid4().hex))
    return inspect(ws, name)["groups"][0]
