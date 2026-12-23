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
import demo_knight
import server


def exercise(page, state):
    connections = state.connections
    connections.handle("codex", "connect", {"automatic": False})
    agent = PairedBridge(connections._path("codex"))
    other = PairedBridge(connections._path("codex"))
    page.goto(connections.endpoint + "/?tab=board&demo=1")
    with page.expect_response(lambda r: r.url.endswith("/api/workspace/boards") and r.request.method == "POST"):
        page.locator('[data-map-board="demo-knight"]').click()
    target = dict(board="demo-knight", stage="geometry", card="crown", revision="crown-1")
    page.set_viewport_size({"width": 390, "height": 800})
    page.goto(agent.call("show_in_hoard", target)["url"])

    def feedback(note):
        page.locator("[data-feedback]").click()
        page.locator(".cp-feedback textarea").fill(note)
        page.locator(".cp-feedback [type=submit]").click()
        page.get_by_text("Pending · " + note).wait_for()
        assert not other.call("check_feedback", {})["feedback"]
        message, = agent.call("check_feedback", {})["feedback"]
        assert message["text"] == note
        agent.call("acknowledge_feedback", {"feedback_id": message["feedback_id"]})
        page.locator(".cp-feedback [type=button]").click()
        return message

    message = feedback("Make a frosty alternate")
    gates = agent.call("gates", {})
    command = dict(board=message["board"], gate=message["stage"], revision=gates["revision"],
                   card=message["card"], revision_id=message["revision_id"], request_id="first",
                   action="run", note=message["text"])
    assert agent.call("gate_command", command)["status"] == "started"
    status = agent.call("command_status", {"request_id": "first"})
    job = dict(job_id=status["job_id"])
    assert not other.call("list", {})["jobs"]
    brief = agent.call("claim", job)
    assert message["text"] in brief["request"]

    draft = Path(brief["outputDirectory"]) / "alternate.glb"
    draft.write_bytes(demo_knight.knight("frost", True))
    agent.call("publish_preview", dict(job, path=str(draft), text="Checking the crown"))
    page.get_by_text("Checking the crown").wait_for()
    page.wait_for_selector(".cp-media img")
    agent.call("file", dict(job, path=str(draft)))
    agent.call("finish", job)
    page.locator(".cp-title h2").filter(has_text="alternate").wait_for()
    boards = state.workspace.load("boards")["data"]["boards"]
    phase = next(b for b in boards if b["id"] == "demo-knight")["frames"]["geometry"]
    assert phase["approvalId"] == "example-crown" and phase["pick"] == "crown"
    response = feedback("Shorten horns")
    assert response["job_id"] == job["job_id"] and response["card"] != "crown"
    # The companion can also follow a linked board that did not exist when the tab opened.
    child = agent.call("ensure_workflow", dict(board="demo-knight", stage="geometry", card="crown",
                       revision_id="crown-1", mode="animation_layered", revision=agent.call("gates", {})["revision"]))
    started = agent.call("gate_command", dict(board=child["board"], gate="blocking", revision=child["revision"],
                         request_id="block", action="run", note="Block the run"))
    job = dict(job_id=started["job_id"])
    brief = agent.call("claim", job)
    block = Path(brief["outputDirectory"]) / "run-block.glb"
    block.write_bytes(draft.read_bytes())
    agent.call("file", dict(job, path=str(block)))
    agent.call("finish", job)
    page.locator(".cp-title h2").filter(has_text="run-block").wait_for()
    page.locator("[data-full]").click()
    page.wait_for_selector("#companionBtn")


def main():
    with tempfile.TemporaryDirectory() as directory, sync_playwright() as pw:
        root = Path(directory)
        os.environ["XDG_DATA_HOME"] = str(root / "home")
        source = root / "source"
        source.mkdir()
        config = Config(None, {"name": "Companion test"}, base=source)
        with server.build_server(config, port=0, workspace=root / "project", watch=False) as httpd:
            state = httpd.RequestHandlerClass.state
            state.demo_models = demo_knight.demo_models(state.workspace)
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"), args=["--enable-unsafe-swiftshader"])
            try:
                exercise(browser.new_page(reduced_motion="reduce"), state)
            finally:
                browser.close()
                httpd.shutdown()
                state.jobs.close()
    print("PASS companion → feedback → directed run → preview → separate draft → feedback")


if __name__ == "__main__":
    main()
