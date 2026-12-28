"""A pick pins a revision independently of the card's display."""
def picked(frame):
    card = next((c for c in frame.get("cards", []) if c.get("id") == frame.get("pick") and c.get("kind") != "note"), {})
    version = (frame.get("pickInfo") or {}).get("revisionId", card.get("revisionId"))
    return next((r for r in card.get("revisions", []) if r["id"] == version), None)


def set_pick(frame, card, revision, by, **details):
    frame.update(pick=card["id"], pickInfo=dict(revisionId=revision["id"], by=by, **details))
