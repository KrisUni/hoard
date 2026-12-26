"""Optional end-to-end check. Run python tests/browser_companion.py with Playwright and Chromium."""
import os
from pathlib import Path
import sys
import tempfile
import threading

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from agent_bridge import PairedBridge
from config import Config
import demo_almos
import server


def exercise(page, state):
    connections = state.connections
    connections.handle("codex", "connect", {"automatic": False})
    agent = PairedBridge(connections._path("codex"))
    other = PairedBridge(connections._path("codex"))
    page.goto(connections.endpoint + "/?tab=board&demo=1")
    with page.expect_response(lambda r: r.url.endswith("/api/workspace/boards") and r.request.method == "POST"):
        page.locator('[data-map-board="demo-almos"]').click()
    target = dict(board="demo-almos", stage="geometry", card="almos-geometry", revision="almos-geometry-1")
    agent.call("show_in_hoard", target)
    page.locator('.sb-card.is-selected[data-sb-card="almos-geometry"]').wait_for()
    page.wait_for_timeout(2500)  # the next poll reports the open card
    assert other.call("gates", {})["viewing"] == target
    with page.expect_response(lambda r: r.url.endswith("/api/workspace/boards") and r.request.method == "POST"):
        page.locator('[data-sb-action="note"]').first.click()
    page.keyboard.press("Tab")
    undo = page.locator('[data-sb-action="undo"]').first
    assert undo.is_enabled()
    gates = agent.call("gates", {})
    command = dict(board="demo-almos", gate="geometry", revision=gates["revision"],
                   card="almos-geometry", revision_id="almos-geometry-1", request_id="first",
                   action="run", note="Make a longer cloak")
    assert agent.call("gate_command", command)["status"] == "started"
    status = agent.call("command_status", {"request_id": "first"})
    job = dict(job_id=status["job_id"])
    assert not other.call("list", {})["jobs"]
    brief = agent.call("claim", job)
    assert "Make a longer cloak" in brief["request"]

    draft = Path(brief["outputDirectory"]) / "alternate.glb"
    draft.write_bytes((demo_almos.FOLDER / "geometry.glb").read_bytes())
    agent.call("publish_preview", dict(job, path=str(draft), text="Checking the cloak"))
    page.get_by_text("Checking the cloak").wait_for()
    page.wait_for_selector(".companion-preview img")
    agent.call("file", dict(job, path=str(draft)))
    agent.call("finish", job)
    page.locator(f'[data-sb-notice="{job["job_id"]}"]').wait_for()
    assert undo.is_enabled()
    with page.expect_response(lambda r: r.url.endswith("/api/workspace/boards") and r.request.method == "POST"):
        undo.click()
    boards = state.workspace.load("boards")["data"]["boards"]
    phase = next(b for b in boards if b["id"] == "demo-almos")["frames"]["geometry"]
    assert phase["approvalId"] == "example-geometry" and phase["pick"] == "almos-geometry"
    assert any(any(r.get("jobId") == job["job_id"] for r in c.get("revisions", [])) for c in phase["cards"])
    # A linked board that did not exist when the tab opened gets its notice too.
    child = agent.call("ensure_workflow", dict(board="demo-almos", stage="geometry", card="almos-geometry",
                       revision_id="almos-geometry-1", mode="animation_layered", revision=agent.call("gates", {})["revision"]))
    started = agent.call("gate_command", dict(board=child["board"], gate="blocking", revision=child["revision"],
                         request_id="block", action="run", note="Block the run"))
    job = dict(job_id=started["job_id"])
    brief = agent.call("claim", job)
    block = Path(brief["outputDirectory"]) / "run-block.glb"
    block.write_bytes(draft.read_bytes())
    agent.call("file", dict(job, path=str(block)))
    agent.call("finish", job)
    page.locator(f'[data-sb-notice="{job["job_id"]}"]').wait_for()


def main():
    with tempfile.TemporaryDirectory() as directory, sync_playwright() as pw:
        root = Path(directory)
        os.environ["XDG_DATA_HOME"] = str(root / "home")
        source = root / "source"
        source.mkdir()
        config = Config(None, {"name": "Companion test"}, base=source)
        with server.build_server(config, port=0, workspace=root / "project", watch=False) as httpd:
            state = httpd.RequestHandlerClass.state
            state.demo_models = demo_almos.demo_models(state.workspace)
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"), args=["--enable-unsafe-swiftshader"])
            try:
                exercise(browser.new_page(reduced_motion="reduce"), state)
            finally:
                browser.close()
                httpd.shutdown()
                state.jobs.close()
    print("PASS shown card → open card → directed run → preview → separate draft → notices")


if __name__ == "__main__":
    main()
