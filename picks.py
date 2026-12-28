"""A pick pins a revision independently of the card's display."""
def picked(frame):
    card = next((c for c in frame.get("cards", []) if isinstance(c, dict) and c.get("id") and c.get("id") == frame.get("pick") and c.get("kind") != "note"), {})
    version = (frame.get("pickInfo") or {}).get("revisionId", card.get("revisionId"))
    return next((r for r in card.get("revisions", []) if isinstance(r,dict) and r.get("id") == version), None)


def set_pick(frame, card, revision, by, **details):
    frame.update(pick=card["id"], pickInfo=dict(revisionId=revision["id"], by=by, **details))


def record(frame):
    version = picked(frame or {})
    if version:
        return dict(cardId=frame["pick"], revisionId=version["id"], dependencies=version.get("dependencies", []),
                    by=(frame.get("pickInfo") or {}).get("by", "legacy"))


def eligible(rev):
    return bool(rev and not rev.get("unfinished") and not rev.get("earlier") and rev.get("kind") != "Checkpoint"
                and (rev.get("assessment") or {}).get("passed") is not False
                and (rev.get("agentReview") or {}).get("passed") is not False)


def retain(rev, capture):
    if not rev.get("asset") or rev.get("retained"):
        return
    frozen = capture(rev["asset"])
    if frozen.get("referenceOnly") or (rev.get("sha256") and frozen["sha256"] != rev["sha256"]):
        raise ValueError("This library version cannot be retained. Add the file as a draft.")
    rev.update(frozen, retained=True)


def migrate(data):
    """Keep earlier decisions only as immutable history. Never invent personal attribution."""
    for board in data.get("boards", []):
        board.pop("chatApprovals", None)
        frames = {**board.get("frames", {}), **{x["gate"]["id"]:x["frame"] for x in board.get("removedGates", [])}}
        for stage, frame in frames.items():
            active = frame.pop("approvalId", None)
            frame.pop("passed", None)
            if frame.get("pick") and not frame.get("pickInfo"):
                version = picked(frame)
                if not version:
                    raise ValueError(f"Unable to identify the pick on {stage}. Restore the card before conversion.")
                frame["pickInfo"] = dict(revisionId=version["id"], by="legacy")
            for card in frame.get("cards", []):
                if card.get("kind") == "note":
                    continue
                history = [a for a in frame.get("approvals", []) if a.get("cardId") == card["id"]]
                if not history:
                    continue
                decision = next((a for a in history if a["id"] == active), history[-1])
                for rev in card.get("revisions", []):
                    snapshot = next((a.get("snapshot", {}).get("revision", {}) for a in reversed(history)
                                     if a.get("revisionId") == rev["id"]), {})
                    if rev.get("asset") and snapshot.get("url") and snapshot.get("sha256"):
                        rev.update({k:snapshot[k] for k in ("url","sha256","preview") if k in snapshot},retained=True)
                    if rev["id"] != card.get("revisionId") or not board.get("gates"):
                        continue
                    def linked(pins):
                        return [p for p in pins or [] if p.get("boardId", board["id"]) == board["id"]
                                and any(c.get("id") == p.get("cardId") for c in frames.get(p.get("stage"),{}).get("cards",[]))]
                    if not linked(rev.get("dependencies")) and not linked(card.get("madeFrom")):
                        links = linked(decision.get("dependencies"))
                        if links:
                            card["madeFrom"] = links
