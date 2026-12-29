"""One revocable MCP pairing per workspace and agent. No provider credentials."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time

from blender_link import extension_zip
from client_models import client_models
from companion import Companion
from gate_control import shared_boards
from previews import blender_path

AGENTS = {"codex": ("Codex", "codex"), "claude": ("Claude Code", "claude"),
          "antigravity": ("Antigravity", "agy")}
ENGINES = {"blender": ("Blender", "blender"), "unreal": ("Unreal Engine", "UnrealEditor")}
CLIENTS = {**AGENTS, **ENGINES}
SCRIPT = Path(__file__).with_name("agent_bridge.py").resolve()
BLENDER_CONNECT = SCRIPT.parent / "executors" / "blender_connect.py"


def model_name(value):
    if not isinstance(value, str) or not re.fullmatch(r"(?:[a-zA-Z0-9][a-zA-Z0-9._:/+@ -]{0,119})?", value.strip()):
        raise ValueError("Enter a model identifier without flags, or leave it empty.")
    return value.strip()


def executable(client):
    found = blender_path() if client == "blender" else shutil.which(CLIENTS[client][1])
    if client == "unreal" and not found and os.environ.get("UE_ROOT"):
        root = Path(os.environ["UE_ROOT"]).expanduser()
        for platform, binary in (("Linux", "UnrealEditor"), ("Win64", "UnrealEditor.exe"),
                                 ("Mac", "UnrealEditor.app/Contents/MacOS/UnrealEditor")):
            found = shutil.which(str(root / "Engine" / "Binaries" / platform / binary))
            if found:
                break
    return os.path.abspath(found) if found else None


def blender_open():
    """Whether a Blender window is open. Hoard's own background renders do not count. Always False on Windows."""
    if os.name != "posix":
        return False
    listing = subprocess.run(["ps", "-axo", "ucomm=,args="], capture_output=True, text=True, errors="replace", timeout=10).stdout
    return any(line.lower().startswith("blender ") and not {"-b", "--background"} & set(line.split())
               for line in listing.splitlines())


def write_private(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        tmp = Path(out.name)
        out.write(content)
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def build_methods(client, blender):
    """Methods the direct runner can actually provide for this client. The first one is used when a run names none."""
    return (["blender"] if client == "claude" and blender and os.name == "posix" else []) + ["python"]


class Connections:
    def __init__(self, root, port, jobs, cfg=None):
        self.cfg = cfg
        self.nonces = {}
        self.shared = Path(os.environ.get("XDG_DATA_HOME") or Path.home()/".local/share").resolve() / "hoard/connectors"
        self.directory = Path(root).resolve() / "connections"
        self.directory.mkdir(mode=0o700, exist_ok=True)
        if self.directory.is_symlink():
            raise ValueError("Use a private connections directory inside the workspace.")
        self.endpoint = f"http://127.0.0.1:{port}"
        self.jobs = jobs
        self.companion = Companion(self)
        self.lock = threading.RLock()
        self.seen = {}
        self.probes = {}
        self.model_lists = {}
        self.script = self.directory / "agent_bridge.py"
        self.name = "hoard_" + hashlib.sha256(os.fsencode(self.directory)).hexdigest()[:10]
        # This folder is deliberately outside backup exports. A restored workspace
        # cannot silently inherit a pairing or replay a paid CLI request.
        write_private(self.script, SCRIPT.read_bytes())
        for client in AGENTS:
            record = self._load(client)
            if record and record.get("shared") and cfg:
                self._publish(client)
            if record and (record.get("endpoint") != self.endpoint or record.get("about") != self._about()):
                self._save(client, record)

    def _about(self):
        """How an agent tells this Hoard from another one. Several can share a project name, so its boards are named too."""
        boards = shared_boards(self.jobs.workspace.load("boards"))
        titles = ", ".join(str(board.get("title", ""))[:60] for board in boards[:5])
        return ": ".join(filter(None, [self.cfg.name if self.cfg else "Hoard", titles]))

    def _index(self, client):
        return self.shared / client / (self.name + ".json")

    def _publish(self, client):
        index = self._index(client)
        index.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        if self.shared.is_symlink() or index.parent.is_symlink():
            raise ValueError("Choose a private connector directory.")
        write_private(self.shared / "agent_bridge.py", SCRIPT.read_bytes())
        cfg = self.cfg
        write_private(index, json.dumps({
            "name": cfg.name, "config":str(self._path(client)), "client":client,
            "server":str(SCRIPT.with_name("server.py")), "source":str(cfg.base.resolve()),
            "toml":str(cfg.path) if cfg.path else None,
            "demo": cfg.base.resolve() == SCRIPT.parent / "web/storyboard-art",
        }).encode())

    def _shared_args(self, client):
        return [sys.executable, "-I", str(self.shared / "agent_bridge.py"), "--projects", str(self.shared / client)]

    def _share(self, client, record, automatic):
        self._publish(client)
        marker = self._index(client).parent / ".registered"
        try:
            if automatic and not marker.exists():
                self._register(client, shared=True)
                write_private(marker, b"hoard")
            record.update(shared=True, signed=True, managed=automatic)
            self._save(client, record)
        except Exception:
            self._index(client).unlink(missing_ok=True)
            raise
        return {} if automatic else {"config": self._config(client)}

    def _signed_call(self, client, body):
        # New connectors authenticate each request without sending their pairing key.
        body = dict(body)
        record = self._load(client)
        if not record or not record.get("signed"):
            raise ValueError("Pair this workspace again.")
        key = record["token"]
        signature = body.pop("signature", None)
        nonce = body.get("nonce")
        expected = hmac.digest(key.encode(), json.dumps(body, sort_keys=True).encode(), "sha256").hex()
        now = time.time()
        if (not isinstance(signature,str) or not hmac.compare_digest(signature, expected)
                or not isinstance(nonce,str) or not re.fullmatch("[a-f0-9]{32}", nonce)
                or type(body.get("timestamp")) is not int or abs(now-body["timestamp"]) > 60):
            raise ValueError("Invalid connector request.")
        with self.lock:
            self.nonces = {n:t for n,t in self.nonces.items() if t > now-125}
            if nonce in self.nonces:
                raise ValueError("Request already received.")
            self.nonces[nonce] = now
        result = self._bridge(client, {**body,"token":key})
        encoded = ("response:" + nonce + json.dumps(result, sort_keys=True)).encode()
        return {**result, "_proof":hmac.digest(key.encode(), encoded, "sha256").hex()}


    def _path(self, client):
        if client not in AGENTS:
            raise ValueError("Select an agent client.")
        return self.directory / (client + ".json")

    def _load(self, client):
        path = self._path(client)
        if not path.is_file() or path.is_symlink():
            return None
        record = json.loads(path.read_text(encoding="utf-8"))
        if record.get("client") != client or not re.fullmatch(r"[a-zA-Z0-9_-]{32,100}", record.get("token", "")):
            raise ValueError("Invalid local pairing. Disconnect and pair again.")
        return record

    def _save(self, client, record):
        record.update(client=client, endpoint=self.endpoint, about=self._about())
        write_private(self._path(client), json.dumps(record).encode())

    # The Blender extension (1.22) and the Unreal editor script (1.24) pair with a one-time code: the local port
    # plus a revocable token, one per tool. Stored beside agent pairings, so also excluded from workspace backups.
    def _extension_path(self, tool="blender"):
        if tool not in ENGINES:
            raise ValueError("Select Blender or Unreal.")
        return self.directory / f"{tool}-extension.json"

    def extension(self, tool="blender"):
        path = self._extension_path(tool)
        if not path.is_file() or path.is_symlink():
            return None
        record = json.loads(path.read_text(encoding="utf-8"))
        return record if re.fullmatch(r"[a-zA-Z0-9_-]{32,100}", record.get("token", "")) else None

    def recent(self, key):
        """Whether a client, or an extension called in the last two minutes."""
        return time.monotonic() - self.seen.get(key, -1000) < 120

    def extension_live(self, tool="blender"):
        return bool(self.extension(tool) and self.recent(f"{tool}-extension"))

    def extension_code(self, record):
        return f"hoard:{self.endpoint.rsplit(':', 1)[1]}:{record['token']}"

    def check_extension(self, token, tool="blender"):
        """True when the token belongs to the paired extension of this tool. Marks it live."""
        record = self.extension(tool)
        if not record or not isinstance(token, str) or not token.isascii() or not hmac.compare_digest(token, record["token"]):
            return False
        self.seen[f"{tool}-extension"] = time.monotonic()
        return True

    def _args(self, path):
        return [sys.executable, "-I", str(self.script), "--connection", str(path)]

    def _config(self, client):
        shared = self._load(client).get("shared")
        name = "hoard" if shared else self.name
        command, *args = self._shared_args(client) if shared else self._args(self._path(client))
        if client == "codex":
            return (f"[mcp_servers.{name}]\ncommand = {json.dumps(command)}\n"
                    f"args = {json.dumps(args)}\n")
        return json.dumps({"mcpServers": {name: {"command": command, "args": args}}}, indent=2)

    def _register(self, client, remove=False, shared=False):
        binary = executable(client)
        if not binary:
            raise ValueError("The client CLI is unavailable. Use manual setup.")
        command = [binary, "mcp", "remove" if remove else "add"]
        if client == "claude":
            command += ["--scope", "user"]
            if not remove:
                command += ["--transport", "stdio"]
        command += ["hoard" if shared else self.name]
        if not remove:
            command += ["--", *(self._shared_args(client) if shared else self._args(self._path(client)))]
        try:
            subprocess.run(command, cwd=self.directory, stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=20)
        except (OSError, subprocess.SubprocessError) as exc:
            raise ValueError(f"{CLIENTS[client][0]} could not update {self.name}. Check its MCP settings or use manual setup.") from exc

    def models(self, client):
        """The models this agent's CLI offers, kept for ten minutes. Asked only when a page shows a model field."""
        if client not in AGENTS:
            raise ValueError("Unknown client or invalid request.")
        asked, models = self.model_lists.get(client, (0, []))
        exe = executable(client)
        if exe and (not models or time.monotonic() - asked > 600):
            models = client_models(client, exe)
            self.model_lists[client] = (time.monotonic(), models)
        return {"models": models if exe else []}

    def describe(self, client):
        name, command = CLIENTS[client]
        exe = executable(client)
        agent = client in AGENTS
        record = self._load(client) if agent else None
        detected = bool(exe)
        if client == "antigravity" and not exe:
            detected = bool(shutil.which("antigravity"))
        live = bool(record and self.recent(client))
        if client == "unreal":
            paired = self.extension("unreal")
            detail = ("Editor script live: Unreal contacted Hoard in the last two minutes. " if self.extension_live("unreal") else
                      "Editor script paired. Download it again after pairing, or save the code where the script reads it. " if paired else
                      "Pair the Hoard editor script for Unreal to see where assets are used and bring cameras in. ")
            detail += "Editor located." if exe else "Editor not located (UE_ROOT or PATH); the script works without it."
        elif client == "blender":
            paired = self.extension()
            extension_live = self.extension_live()
            detail = ("Extension live: Blender contacted Hoard in the last two minutes. " if extension_live else
                      "Paired, but Blender has not contacted Hoard in the last two minutes. " if paired else
                      "Connect the Hoard extension for Blender to send drafts and cameras. ")
            detail += "Local whitebox recipe available." if exe else "Previews need blender on PATH."
        elif live:
            detail = "MCP traffic in the last two minutes."
        elif record:
            detail = "Restart the client if needed. Ask it to call check_connection."
        elif exe:
            detail = f"{command} found. Pair once for this workspace."
        else:
            detail = f"No {command} CLI on PATH. Use manual setup for a compatible app."
        extra = {}
        if agent:
            extra["buildMethods"] = build_methods(client, self.jobs.blender) if exe else []
        if client in ENGINES:
            extra = {"extension": bool(self.extension(client)), "extensionLive": self.extension_live(client)}
        return {**extra, "id":client, "name":name, "kind":"agent" if agent else "engine",
                "detected":detected, "connected":bool(record), "live":live,
                "automatic":agent and bool(exe), "managed":bool(record and record.get("managed")),
                "model":record.get("model", "") if record else "", "detail":detail,
                "shared":bool(record and record.get("shared")), "legacy":bool(record and record.get("legacy")),
                "serverName":("hoard" if record and record.get("shared") else self.name) if agent else ""}

    def summary(self):
        return {"clients":[self.describe(c) for c in CLIENTS], "workspace":str(self.directory.parent)}

    def route(self, client, launch):
        record = self._load(client)
        if not record:
            raise ValueError("Pair this agent in Connections first.")
        if launch and not executable(client):
            raise ValueError("This agent CLI is unavailable. Queue the job for MCP instead.")
        return hashlib.sha256(record["token"].encode()).hexdigest()

    def _bridge(self, client, body):
        token = body.get("token")
        if not isinstance(token, str) or not token.isascii():
            raise ValueError("Invalid MCP connection.")
        if self.probes.get(token) == client and body.get("op") == "hello":
            return {"connected":True, "test":True, "client":client}
        record = self._load(client)
        if not record or not hmac.compare_digest(token, record["token"]):
            raise ValueError("MCP pairing expired. Reconnect in Hoard.")
        self.seen[client] = time.monotonic()
        if body.get("op") == "hello":
            about = self._about()
            with self.lock:  # read again, so a pairing that was just revoked is not written back
                record = self._load(client)
                if record and record.get("about") != about:
                    self._save(client, record)
            return {"connected":True, "client":client, "server":self.name, "project":about}
        signature = hashlib.sha256(token.encode()).hexdigest()
        if body.get("op") in self.companion.operations:
            return self.companion.paired(client, signature, body)
        if body.get("op") in ("inspect_proposals", "post_proposal"):
            import proposals
            return proposals.paired(self.jobs.workspace, self.cfg.base, self.endpoint, client, body, signature)
        result = self.jobs.paired(client, signature, body)
        if body.get("op") == "gates":
            result["viewing"] = self.companion.viewing()
        return result

    def _test(self, client):
        exe = executable(client)
        if client == "unreal":
            if not exe:
                raise ValueError("No editor found. Set UE_ROOT and restart Hoard.")
            return "Unreal Editor executable found. An editor session was not started."
        if exe:
            try:
                subprocess.run([exe, "--version"], check=True, cwd=self.directory, timeout=10,
                               stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except (OSError, subprocess.SubprocessError) as exc:
                raise ValueError("The installed tool did not answer its version check.") from exc
        if client == "blender":
            if not exe:
                raise ValueError("Blender not found on PATH.")
            return "Blender answered its version check."
        # Exercise the actual stdio process, with a temporary hello-only key. A
        # local diagnostic must never count as a real client connection.
        token = secrets.token_urlsafe(32)
        path = self.directory / ("probe-" + secrets.token_hex(12) + ".json")
        self.probes[token] = client
        try:
            write_private(path, json.dumps({"endpoint":self.endpoint, "client":client, "token":token}).encode())
            messages = [
                {"id":1, "method":"initialize", "params":{"protocolVersion":"2025-11-25"}},
                {"method":"notifications/initialized"},
                {"id":2, "method":"tools/call", "params":{"name":"check_connection","arguments":{}}}]
            raw = "".join(json.dumps({"jsonrpc":"2.0", **msg})+"\n" for msg in messages)
            probe = subprocess.run(self._args(path), input=raw, text=True, capture_output=True,
                                   cwd=self.directory, timeout=12, check=True)
            result = json.loads(probe.stdout.splitlines()[-1])["result"]
            if result.get("isError") or not json.loads(result["content"][0]["text"]).get("test"):
                raise ValueError("No response.")
        except (OSError, ValueError, IndexError, KeyError, subprocess.SubprocessError) as exc:
            raise ValueError("MCP self-test failed. Restart Hoard and retry.") from exc
        finally:
            self.probes.pop(token, None)
            path.unlink(missing_ok=True)
        return ("CLI version and " if exe else "") + "MCP loopback test passed. Client sign-in and model access are separate."

    def _extension_action(self, action, tool="blender"):
        what = "Blender extension" if tool == "blender" else "Unreal editor script"
        with self.lock:
            record = self.extension(tool)
            if action == "pair":
                if record:
                    raise ValueError(f"The {what} is already paired. Unpair first to issue a new code.")
                record = {"token": secrets.token_urlsafe(32), "created": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
                write_private(self._extension_path(tool), json.dumps(record).encode())
                message = ("Pairing code created." if tool == "blender" else
                           "Pairing code created. Download the editor script now: it carries the code.")
            elif not record:
                raise ValueError(f"Pair the {what} first.")
            elif action == "code":
                message = "Pairing code for this workspace. Keep it private."
            else:
                self._extension_path(tool).unlink()
                self.seen.pop(f"{tool}-extension", None)
                return {"client": self.describe(tool), "message": f"{what[0].upper() + what[1:]} unpaired. Its code no longer works."}
        return {"client": self.describe(tool), "message": message, "code": self.extension_code(record)}

    def _connect_blender(self):
        """Install the extension in the user's Blender with its code filled in, check that it reaches Hoard, open Blender."""
        exe = executable("blender")
        if not exe:
            raise ValueError("Blender not found. Use Manual setup.")
        if blender_open():
            # An open Blender can save its older preferences on quit, which would drop the extension again.
            raise ValueError("Save your work and quit Blender, then click Connect again. Hoard will reopen it.")
        with self.lock:
            created = not self.extension()
            if created:
                self._extension_action("pair")
            code = self.extension_code(self.extension())
        try:
            with tempfile.TemporaryDirectory() as folder:
                package = Path(folder) / "hoard.zip"
                package.write_bytes(extension_zip())
                subprocess.run([exe, "--background", "--disable-autoexec", "--python-exit-code", "1",
                                "--python", str(BLENDER_CONNECT), "--", str(package)],
                               cwd=folder, env={**os.environ, "HOARD_PAIRING": code}, check=True, timeout=120,
                               stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError) as exc:
            if created:
                self._extension_action("unpair")
            raise ValueError("Blender could not set up the extension (it needs Blender 4.2 or later). Use Manual setup.") from exc
        message = "Connected. In Blender, press N in the 3D view and choose the Hoard tab."
        try:
            subprocess.Popen([exe], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             start_new_session=True)
        except OSError:
            message = "Connected. Open Blender, press N in the 3D view and choose the Hoard tab."
        return {"client": self.describe("blender"), "message": message}

    def handle(self, client, action, body):
        if client not in CLIENTS or not isinstance(body, dict):
            raise ValueError("Unknown client or invalid request.")
        if action == "bridge":
            if "signature" in body:
                return self._signed_call(client,body)
            return self._bridge(client, body)
        if action == "test":
            return {"message":self._test(client), "client":self.describe(client)}
        if client == "blender" and action == "connect":
            return self._connect_blender()
        if client in ENGINES and action in ("pair", "code", "unpair"):
            return self._extension_action(action, client)
        extra = {}
        with self.lock:
            record = self._load(client)
            if action == "connect":
                if record:
                    raise ValueError("Already paired. Disconnect first to change setup method.")
                automatic = body.get("automatic")
                if type(automatic) is not bool:
                    raise ValueError("Choose automatic or manual setup.")
                self._save(client, {"token":secrets.token_urlsafe(32), "managed":automatic,
                                    "model":model_name(body.get("model", ""))})
                if body.get("shared") is True:
                    try:
                        extra = self._share(client,self._load(client),automatic)
                    except Exception:
                        self._path(client).unlink(missing_ok=True)
                        raise
                    message = "Project paired with hoard. Restart the client and call list_projects."
                elif automatic:
                    try:
                        self._register(client)
                    except Exception:
                        self._path(client).unlink(missing_ok=True)
                        raise
                    message = "MCP server registered. Restart your client and call check_connection."
                else:
                    extra["config"] = self._config(client)
                    message = "Pairing created. Add this entry to your client’s MCP settings once."
            elif not record:
                raise ValueError("Pair this client first.")
            elif action == "share" and not record.get("shared"):
                record["legacy"] = True
                extra = self._share(client,record,bool(record.get("managed")))
                message = "Added to hoard. Your old entry is still installed."
            elif action == "remove-legacy" and record.get("legacy"):
                self._register(client,remove=True)
                record.pop("legacy")
                self._save(client,record)
                message = "Removed the old per-project entry."
            elif action == "disconnect":
                self._path(client).unlink()
                self.seen.pop(client, None)
                self.jobs.revoke(client)
                message = f"Access revoked. Remove {self.name} from your client’s settings."
                if record.get("shared"):
                    self._index(client).unlink(missing_ok=True)
                    message = "Project unpaired. The shared connector stays installed."
                elif record["managed"]:
                    try:
                        self._register(client, remove=True)
                        message = "Disconnected and removed the managed MCP server."
                    except ValueError:
                        pass
            elif action == "config":
                extra["config"] = self._config(client)
                message = "Configuration for this workspace."
            elif action == "save":
                record["model"] = model_name(body.get("model", ""))
                self._save(client, record)
                message = "Default model saved."
            else:
                raise ValueError("Unknown connection action.")
        return {"client":self.describe(client), "message":message, **extra}
