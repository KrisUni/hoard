"""Post and inspect proposals from a terminal. Legacy proposal folders remain read-only."""
import argparse
import json
import re
from uuid import uuid4
import sys
import time

from pathlib import Path

sys.dont_write_bytecode = True
if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))

import proposal_canvas as canvas
import proposal_delivery
from workspace import Workspace

IMAGE = (".png", ".jpg", ".jpeg", ".webp", ".gif")


def folder(cfg):
    return cfg.data / "proposals"


def load_all(cfg):
    out = []
    root = folder(cfg)
    for f in sorted(root.glob("*/proposal.json")) if root.is_dir() else []:
        try:
            d = json.loads(f.read_text())
        except ValueError:
            continue
        d["name"] = f.parent.name
        d["mtime"] = f.stat().st_mtime
        out.append(d)
    out.sort(key=lambda d: (d.get("status", "open") != "open", -d["mtime"]))
    return out


def _path(cfg, name):
    if name in (".", "..") or not re.fullmatch(r"[A-Za-z0-9._-]+", name or ""):
        return None
    p = folder(cfg) / name / "proposal.json"
    return p if p.is_file() else None


def image_path(cfg, name, file):
    p = _path(cfg, name)
    if not p or "/" in file or file.startswith(".") or not file.lower().endswith(IMAGE):
        return None
    f = p.parent / file
    return f if f.is_file() else None


def initialize(cfg, ws):
    canvas.migrate(ws, load_all(cfg))


def summary(g):
    result = {k: g.get(k) for k in ("name", "revision", "status", "decision", "request", "archived")}
    result["cards"] = [{k: c.get(k) for k in ("id", "title", "state", "test", "parents", "comments", "report")}
                       for c in g["options"]]
    return result


def wait_for_feedback(ws, name, since, timeout):
    """Wait for a player action on this group, ignoring layout edits and agent replies."""
    deadline = time.monotonic() + timeout
    while True:
        g = canvas.inspect(ws, name)["groups"][0]
        events = [e for e in g["history"] if e.get("actor") == "player" and e.get("revision", 0) > since]
        remaining = deadline - time.monotonic()
        if events or remaining <= 0:
            return {**summary(g), "events": events}
        time.sleep(min(1, remaining))


def paired(ws, project, endpoint, client, body, pairing=None):
    """Only share the proposal feed. Board-private notes and job files stay private."""
    if body["op"] == "inspect_proposals":
        result = canvas.inspect(ws, body.get("name"), body.get("since", 0), body.get("pending", False))
        for g in result["groups"]:
            g["url"] = endpoint + canvas.url(g["name"])
            if not body.get("name"):
                for key in ("context", "history"):
                    g.pop(key, None)
                for c in g["options"]:
                    c.pop("items", None)
                    c.pop("images", None)
        return result
    import draft_review
    edit = {k: body[k] for k in ("name", "action", "card", "title", "note", "parents", "revision", "request_id",
                                 "append", "exclusive", "caption", "question", "move") if k in body}
    if edit["action"] not in canvas.AGENT_ACTIONS:
        raise ValueError("Only the player can choose revisions.")
    def upload(path):
        if Path(path).suffix.lower() not in canvas.MEDIA:
            raise ValueError("Choose proposal media.")
        name, data = draft_review.candidate(path, project, ws.root, "proposals")
        return ws.upload(name, data)["url"]
    edit["images"] = [upload(path) for path in canvas.strings(body.get("paths", []), 24)]
    if body.get("before"):
        edit["before"] = upload(body["before"])
    route = proposal_delivery.owner(client, body.get("_posting_session"), project, pairing)
    result = canvas.change(ws, edit, client, route=route)
    return {**result, "url": endpoint + result["url"]}


def main():
    from config import Config
    from localdata import prepare
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True)
    ap.add_argument("--workspace", help="Same private workspace as server.py")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for action in ("new", "append", "show", "wait", "pending", "comment", "ready", "restored", "applied"):
        p = sub.add_parser(action)
        if action == "pending":
            p.add_argument("--since", type=int, default=0)
            continue
        p.add_argument("name")
        if action == "wait":
            p.add_argument("--since", type=int, required=True, help="Last group revision already handled")
            p.add_argument("--timeout", type=int, default=300, help="Maximum seconds to wait")
            continue
        if action != "show":
            p.add_argument("--request-id", default=uuid4().hex)
        if action in ("new", "append"):
            p.add_argument("--title", required=action == "new", default="")
            p.add_argument("--question", default="")
            p.add_argument("--context", default="")
            p.add_argument("--before")
            p.add_argument("--move", type=Path, help="Single prop test JSON from Unreal, for one option")
            p.add_argument("--independent", action="store_true")
            p.add_argument("--parent", action="append", default=[])
            p.add_argument("--option", action="append", default=[], help="id|title|note|file1,file2[|item1,item2]")
        elif action != "show":
            p.add_argument("--card")
            p.add_argument("--note", default="")
            p.add_argument("--file", action="append", default=[])
            p.add_argument("--revision", type=int)
    args = ap.parse_args()
    cfg = Config(args.config)
    ws = Workspace(prepare(cfg, args.workspace))
    initialize(cfg, ws)

    def upload(path):
        f = Path(path)
        if f.suffix.lower() not in canvas.MEDIA or f.stat().st_size > 100 * 1024**2:
            raise ValueError("Choose proposal media up to 100 MiB.")
        return ws.upload(f.name, f.read_bytes())["url"]

    if args.cmd == "wait":
        print(json.dumps(wait_for_feedback(ws, args.name, args.since, args.timeout), indent=1))
        return
    if args.cmd == "pending":
        result = canvas.inspect(ws, since=args.since, pending=True)
        result["groups"] = [summary(g) for g in result["groups"]]
        print(json.dumps(result, indent=1))
        return
    if args.cmd in ("new", "append"):
        opts = []
        for spec in args.option:
            parts = (spec.split("|") + ["", "", "", ""])[:5]
            opts.append(dict(id=parts[0], title=parts[1] or parts[0], note=parts[2],
                             images=[upload(i) for i in parts[3].split(",") if i],
                             items=[x for x in parts[4].split(",") if x]))
        if args.move:
            if len(opts) != 1:
                raise ValueError("Use one --option for a prop test.")
            opts[0]["move"] = json.loads(args.move.read_text())
        result = canvas.change(ws, dict(action="post", name=args.name, append=args.cmd == "append",
                               title=args.title, question=args.question, context=args.context,
                               before=upload(args.before) if args.before else None, parents=args.parent,
                               options=opts or [dict(title=args.title)], exclusive=not args.independent,
                               request_id=args.request_id), "cli", route=proposal_delivery.posting_session())
        print(json.dumps(result))
        return
    g = canvas.inspect(ws, args.name)["groups"][0]
    if args.cmd != "show":
        card = args.card or (g.get("decision") or {}).get("option")
        if not card:
            raise ValueError("Specify --card with an exact revision ID.")
        canvas.change(ws, dict(action=args.cmd, name=args.name, card=card, revision=args.revision or g["revision"],
                               note=args.note or ("Marked applied via CLI" if args.cmd == "applied" else ""),
                               images=[upload(f) for f in args.file], request_id=args.request_id), "cli")
        g = canvas.inspect(ws, args.name)["groups"][0]
    print(json.dumps(summary(g), indent=1))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, RuntimeError) as e:
        raise SystemExit(str(e))
