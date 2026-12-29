"""The models an installed agent CLI offers, asked from the CLI itself. Starts no conversation, so it costs nothing."""
import json
import re
import subprocess
import tempfile
import threading

TIMEOUT = 20
CLAUDE = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
          "--strict-mcp-config", "--setting-sources", ""]


def _ask(command, messages, answer, cwd):
    """Send JSON lines to a CLI and return what `answer` finds in its first matching reply."""
    process = subprocess.Popen(command, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               text=True, encoding="utf-8", errors="replace")
    timer = threading.Timer(TIMEOUT, process.kill)
    timer.start()
    try:
        process.stdin.write("".join(json.dumps(message) + "\n" for message in messages))
        process.stdin.flush()  # left open: a closed input can end the CLI before it answers
        for line in process.stdout:
            try:
                found = answer(json.loads(line))
            except (ValueError, AttributeError):
                continue
            if found is not None:
                return found
        return []
    finally:
        timer.cancel()
        process.kill()
        process.stdin.close()
        process.stdout.close()
        process.wait()


def _claude(executable, cwd):
    models = _ask([executable, *CLAUDE], [{"type": "control_request", "request_id": "models", "request": {"subtype": "initialize"}}],
                  lambda reply: reply["response"].get("response", {}).get("models", []) if reply.get("type") == "control_response" else None, cwd)
    def label(model):
        name = model.get("displayName") or model.get("value")
        resolved = model.get("resolvedModel")
        if isinstance(resolved, str) and resolved != model.get("value"):
            return f"{name} ({resolved})"
        return name
    return [(model.get("value"), label(model)) for model in models if model.get("value") != "default"]


def _codex(executable, cwd):
    models = _ask([executable, "app-server"], [
        {"method": "initialize", "id": 1, "params": {"clientInfo": {"name": "hoard", "title": "Hoard", "version": "1"}}},
        {"method": "initialized", "params": {}},
        {"method": "model/list", "id": 2, "params": {"limit": 100, "includeHidden": False}}],
                  lambda reply: (reply.get("result") or {}).get("data", []) if reply.get("id") == 2 else None, cwd)
    return [(model.get("model") or model.get("id"), model.get("displayName")) for model in models]


def _antigravity(executable, cwd):
    # The output of `agy models` is not documented. Only lines that are a bare identifier count, so a sentence never becomes a model.
    output = subprocess.run([executable, "models"], cwd=cwd, stdin=subprocess.DEVNULL, capture_output=True, text=True,
                            encoding="utf-8", errors="replace", timeout=TIMEOUT).stdout
    return [(line.strip(), None) for line in output.splitlines() if re.fullmatch(r"\s*[a-z0-9]+(?:[-.][a-z0-9]+)+\s*", line)]


ASK = {"claude": _claude, "codex": _codex, "antigravity": _antigravity}


def client_models(client, executable):
    """[{"id", "name"}] as the CLI orders them, or an empty list when it does not answer. The model can then still be typed."""
    try:
        with tempfile.TemporaryDirectory() as folder:
            found = ASK[client](executable, folder)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError):
        return []
    return [{"id": model, "name": name or model} for model, name in found
            if isinstance(model, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:/+@-]{0,119}", model)]
