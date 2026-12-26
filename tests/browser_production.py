"""Offline Playwright regression for stopping, reopening and revising a gate."""
import threading
import time
from unittest.mock import patch

import browser_companion as bc
import part_revision


def exercise(page, state):
    connections = state.connections
    connections.handle("codex", "connect", {"automatic": False})
    agent = bc.PairedBridge(connections._path("codex"))
    raw = (bc.demo_almos.FOLDER / "geometry.glb").read_bytes()
    neck = part_revision.compose(raw, ["Neck"])
    combined = part_revision.compose(raw, ["Neck"], neck)
    saved = threading.Event()
    calls = []

    def client(executable, job, inputs, cancelled, progress, blender):
        calls.append((job, inputs))
        if len(calls) == 1:
            progress.checkpoint([("unfinished.glb", neck)], [("build.py", b"# unfinished")])
            saved.set()
            while not cancelled():
                time.sleep(.05)
            return [], []
        return [("longer.glb", neck)], []

    def board():
        return next(b for b in state.workspace.load("boards")["data"]["boards"] if b["id"] == "demo-almos")

    def persisted(r):
        return r.url.endswith("/api/workspace/boards") and r.request.method == "POST"

    page.set_default_timeout(18000)
    page.on("pageerror", lambda e: print(e))
    with patch("connections.executable", return_value="/fake/client"), patch("jobs.executable", return_value="/fake/client"), \
            patch("cli_runner.run_client", side_effect=client):
        page.goto(connections.endpoint + "/?tab=board&demo=1")
        with page.expect_response(persisted):
            page.locator('[data-map-board="demo-almos"]').click()
        agent.call("show_in_hoard", dict(board="demo-almos",stage="geometry",card="almos-geometry",revision="almos-geometry-1"))
        page.locator('.sb-card.is-selected[data-sb-card="almos-geometry"]').wait_for()
        page.locator('[data-sb-section="geometry"] [data-sb-action="revise-step"]').first.click()
        page.locator('dialog[open] [name="note"]').fill("Longer neck")
        field = page.locator('dialog[open] [name="part"][value="Neck"]')
        field.evaluate("(element) => { element.checked = true }")
        submit = page.locator('dialog[open] button[type="submit"]').last
        submit.click()
        assert saved.wait(10), page.locator('body').inner_text()[:600]
        page.locator('.sb-run-bar [data-sb-action="cancel-step"]').first.click()
        resume = page.locator('[data-sb-action="resume-stop"]')
        resume.wait_for()
        for _ in range(60):
            if board().get("stops"):
                break
            page.wait_for_timeout(100)
        assert board()["stops"][0]["job"] == calls[0][0]["id"]
        page.reload()
        if page.locator('[data-map-board="demo-almos"]').is_visible():
            page.locator('[data-map-board="demo-almos"]').click()
        page.locator('[data-sb-action="review-stop"]').click()
        resume.click()
        page.locator('dialog[open] [name="note"]').fill("Thinner neck")
        submit.click()
        page.locator('[data-sb-notice]').first.wait_for()
        for _ in range(200):
            current = board()
            if len(calls)==2 and not current.get("stops") and any(
                    c["revisions"][0].get("jobId")==calls[1][0]["id"]
                    for c in current["frames"]["geometry"]["cards"]):
                break
            page.wait_for_timeout(100)
        job, inputs = calls[1]
        assert job["onlyParts"] == ["Neck"] and calls[0][0]["onlyParts"] == ["Neck"]
        assert "Thinner neck" in job["request"] and "Longer neck" in job["context"]
        assert any("Checkpoint" in name and data==combined for name,data in inputs)
        assert not board().get("stops")
        frame = board()["frames"]["geometry"]
        assert frame["approvalId"] == "example-geometry"
        assert any(c["revisions"][0].get("earlier") for c in frame["cards"])
        assert any(c["revisions"][0].get("jobId")==job["id"] for c in frame["cards"])


if __name__ == "__main__":
    bc.main(exercise)
