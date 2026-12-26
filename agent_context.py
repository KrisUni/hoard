"""The saved canvas visible to a paired chat and to the gate runner.

Keep discovery small. Detailed inspection is opt-in. Generation follows pins and
explicit connections, with private notes removed before resolving any edge.
"""
from urllib.parse import quote


def current(card):
    return next((r for r in card.get("revisions", []) if r["id"] == card.get("revisionId")), {})


def media(rev, index):
    asset = rev.get("asset") or {}
    url = rev.get("url") or asset.get("url")
    digest = index.get("sources", {}).get(f"draft:{url}")
    if not digest and asset.get("uid") and not rev.get("retained") and not rev.get("unverified"):
        digest = index.get("sources", {}).get("catalogue:" + asset["uid"])
    generated = index.get("previews", {}).get(digest, {})
    if not url and generated.get("status") == "ready":
        url = generated.get("glb")
    first = (rev.get("previews") or [None])[0]
    view = rev.get("preview") or (first.get("url") if isinstance(first, dict) else first)
    if not view and not url and asset.get("thumb") and asset.get("id") and not asset.get("offline"):
        view = "/thumb/" + quote(asset["id"], safe="") + "?s=1024"
    return url or view, view or generated.get("thumb")


def fields(item, *keys):
    return {key: item[key] for key in keys if key in item}


def public_cards(frame):
    return {c["id"]: c for c in frame["cards"] if c.get("id") and not c.get("private")}


def details(frame):
    cards = public_cards(frame)
    groups = [{**fields(g, "id", "title"), "cardIds": [i for i in g.get("cardIds", []) if i in cards]}
              for g in frame.get("groups", [])]
    ids = set(cards) | {"@frame/" + g["id"] for g in groups if g.get("id")}
    return dict(notes=[fields(c, "id", "text", "caption", "branch", "global", "pin", "x", "y")
                       for c in cards.values() if c.get("kind") == "note"],
                groups=groups, branches=[fields(b, "id", "letter", "name") for b in frame.get("branches", [])],
                links=[fields(link, "from", "to") for link in frame.get("links", [])
                       if link.get("from") in ids and link.get("to") in ids])


def cross_links(board):
    ids = {stage: set(public_cards(frame)) | {"@frame/" + g["id"] for g in frame.get("groups", []) if g.get("id")}
           for stage, frame in board["frames"].items()}
    for link in board.get("links", []):
        ends = [link["from"], link["to"]]
        if all(e.get("cardId") in ids.get(e.get("stage"), ()) for e in ends):
            yield tuple((e["stage"], e["cardId"]) for e in ends)


def describe(board, stage, route, pins, include_link, skipped):
    """Notes for the chosen paths, named groups and arrows, plus their linked media."""
    selected = {pin["stage"]: (pin["cardId"], pin["revisionId"]) for pin in pins
                if pin["boardId"] == board["id"]}
    selected[stage] = (route.get("card"), route.get("revision"))
    labels = {g["id"]: g["label"] for g in board.get("gates", [])}
    names, files, lines, edges, roots = {}, {}, [], [], set()
    for key, frame in board["frames"].items():
        if key in skipped:
            continue
        cards = public_cards(frame)
        chosen, revision = selected.get(key, (None, None))
        lane = cards.get(chosen, {}).get("branch") or "@main"
        label = labels.get(key, key)
        if chosen:
            roots.add((key, chosen))
        for cid, item in cards.items():
            ref = (key, cid)
            if item.get("kind") != "note":
                names[ref] = f"{label} / {item.get('caption') or cid}"
                files[ref] = item
                continue
            pin = item.get("pin") or {}
            if pin.get("from") or pin and (pin.get("cardId"), pin.get("revisionId")) != (chosen, revision):
                continue
            owner = cards.get(pin.get("cardId"), item)
            if not item.get("global") and (owner.get("branch") or "@main") != lane:
                continue
            if key == stage:
                route.setdefault("globalNotes" if item.get("global") else "notes", []).append(cid)
            text = item.get("text", "")
            names[ref] = f"{label} / {item.get('caption') or 'Note'} [{cid}]"
            lines.append(f"{names[ref]}: {text}")
            if key in selected:
                roots.add(ref)
        for group in frame.get("groups", []):
            members = [names[key, cid] for cid in group.get("cardIds", []) if (key, cid) in names]
            if members:
                title = group.get("title", "")
                names[key, "@frame/" + group["id"]] = f"{label} / {title}"
                lines.append(f"{label} / {title}: " + ", ".join(members))
        edges.extend(((key, link["from"]), (key, link["to"])) for link in frame.get("links", []))
    edges.extend(cross_links(board))
    for a, b in edges:
        if a not in names or b not in names:
            continue
        lines.append(f"{names[a]} -> {names[b]}")
        for src, dst in ((a, b), (b, a)):
            if src in roots and dst in files and dst not in roots:
                item = files[dst]
                if item.get("revisionId"):
                    include_link(dict(boardId=board["id"], stage=dst[0], cardId=dst[1],
                                      revisionId=item["revisionId"], cardOnly=True))
    return lines
