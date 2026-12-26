"""Offline gate range with one simulated Codex thread, a human pause and a replanned tail."""
from unittest.mock import patch
from uuid import uuid4

import browser_companion as bc


def exercise_range(page, state):
    connections = state.connections
    connections.handle("codex", "connect", {"automatic": False})
    calls = []
    session = str(uuid4())

    def client(executable, job, inputs, cancelled, progress, blender):
        calls.append(job)
        progress.feed(('{"type":"thread.started","thread_id":"'+session+'"}\n').encode())
        file = "geometry.glb" if job["stage"]=="geometry" else "textured.glb"
        return [(file,(bc.demo_almos.FOLDER/file).read_bytes())], []

    def board():
        return state.workspace.load("boards")["data"]["boards"][0]

    def wait_for(check):
        for _ in range(300):
            if check():
                return
            page.wait_for_timeout(100)
        raise AssertionError((page.locator("body").inner_text()[:750], board().get("flow")))

    page.set_default_timeout(20000)
    with patch("connections.executable",return_value="/fake/client"), patch("jobs.executable",return_value="/fake/client"), \
            patch("cli_runner.run_client",side_effect=client):
        page.goto(connections.endpoint+"/?tab=board&demo=1")
        with page.expect_response(lambda r:r.url.endswith("/api/workspace/boards") and r.request.method=="POST"):
            page.locator('[data-map-board="demo-almos"]').click()
        doc = state.workspace.load("boards")
        b = doc["data"]["boards"][0]
        for stage in ("geometry","texturing","animation"):
            b["frames"][stage] = dict(cards=[],pick=None,approvals=[],approvalId=None,evidence={})
        for gate in b["gates"]:
            gate["review"] = gate["id"]=="texturing"
        b["stage"] = "geometry"
        state.workspace.save("boards",doc["revision"],doc["data"],reconcile=True)
        page.reload()
        page.locator('[data-map-board="demo-almos"]').click()
        page.locator('[data-sb-action="gate-run"]').first.click()
        page.locator('dialog[open] [name="start"]').select_option("geometry")
        page.locator('dialog[open] [name="executor"]').select_option("codex")
        page.locator('dialog[open] button[type="submit"]').last.click()
        wait_for(lambda: board().get("flow",{}).get("reason")=="Waiting for your review")
        assert [j["stage"] for j in calls]==["geometry","texturing"]
        assert calls[1]["_session"]==session and calls[1]["_resumeSession"]
        assert not board()["frames"]["texturing"]["approvalId"]
        page.locator('[data-sb-action="flow-stop"]').first.click()
        wait_for(lambda: board().get("stops"))
        page.locator('[data-sb-action="resume-stop"]').first.click()
        page.locator('dialog[open] [name="remaining"][value="animation"]').evaluate("(el) => {el.checked=false}")
        page.locator('dialog[open] button[type="submit"]').last.click()
        wait_for(lambda: board().get("flow",{}).get("path")==["texturing"])
        assert len(calls)==2 and not board()["frames"]["texturing"]["approvalId"]
        agent = bc.PairedBridge(connections._path("codex"))
        scope = dict(board="demo-almos",gate="texturing")
        info = agent.call("gates",dict(scope,details=True))
        gate = info["boards"][0]["gates"][0]
        agent.call("approve_gate",dict(scope,revision=info["revision"],card=gate["picked"],
                   revision_id=gate["revision_id"],confirmed=True,checks=gate["checks"]))
        page.get_by_text("Approved in chat.", exact=False).first.wait_for()
        assert len(calls)==2
        page.locator('[data-sb-action="flow-resume"]').first.click()
        wait_for(lambda: not board().get("flow"))
        assert board()["frames"]["texturing"]["approvalId"] and len(calls)==2


if __name__ == "__main__":
    bc.main(exercise_range)
