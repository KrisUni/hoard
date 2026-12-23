"""One loopback HTTP server per resolved workspace, across CLI and MCP launches."""
import http.client
from http.server import ThreadingHTTPServer
import json
import os
import secrets
import time

from connections import write_private


class AlreadyRunning(Exception):
    def __init__(self, port):
        self.url = f"http://127.0.0.1:{port}/?tab=board"
        super().__init__(f"Hoard is already running at {self.url}")


def try_lock(stream):
    """The OS releases this lock even when the owner crashes."""
    stream.seek(0)
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except (BlockingIOError, PermissionError):
        return False


def existing_port(path):
    try:
        info = json.loads(path.read_text())
        port = info["port"]
        if type(port) is not int or not 1 <= port <= 65535:
            return None
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=0.5)
        try:
            connection.request("GET", "/api/instance")
            reply = connection.getresponse()
            if reply.status == 200 and json.loads(reply.read(512))["id"] == info["id"]:
                return port
        finally:
            connection.close()
    except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException):
        return None


class WorkspaceServer(ThreadingHTTPServer):
    def __init__(self, root, port, handler):
        folder = root / "connections"
        folder.mkdir(mode=0o700, exist_ok=True)
        if folder.is_symlink():
            raise ValueError("Use a private connections directory inside the workspace.")
        self.record = folder / ".server.json"
        self.instance_id = secrets.token_hex(16)
        self.guard = (folder / ".server.lock").open("a+b")
        try:
            deadline = time.monotonic() + 30
            while not try_lock(self.guard):
                existing = existing_port(self.record)
                if existing:
                    raise AlreadyRunning(existing)
                if time.monotonic() > deadline:
                    raise RuntimeError("Hoard holds this workspace but is not responding.")
                time.sleep(.1)
            self.record.unlink(missing_ok=True)
            super().__init__(("127.0.0.1", port), handler)
        except BaseException:
            self.guard.close()
            raise

    def publish(self):
        write_private(self.record, json.dumps(dict(id=self.instance_id, port=self.server_port)).encode())

    def server_close(self):
        try:
            super().server_close()
        finally:
            if not self.guard.closed:
                try:
                    self.record.unlink(missing_ok=True)
                finally:
                    self.guard.close()
