"""The editor script's connection to the local Hoard server. Pure Python (urllib), no `unreal` module.

Only talks to 127.0.0.1 on the port in the pairing code. Every request carries the pairing token.
The code is read from, in order: the HOARD_PAIRING environment variable, ~/.hoard/unreal-pairing.txt, and
pairing.txt beside this package (written into the zip when it is downloaded after pairing).
"""

import base64
import json
import os
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

try:
    from .convert import parse_code
except ImportError:  # loaded outside the package (tests)
    from convert import parse_code

TIMEOUT = 10
_OPENER = build_opener(ProxyHandler({}))   # never route the loopback connection through a system proxy
HOME_FILE = Path("~/.hoard/unreal-pairing.txt")


class HoardError(Exception):
    """A request Hoard refused or could not answer, with a message to show in the editor."""


def find_code(package_dir=None, environ=None):
    """(code, where) for the first pairing code found, or (None, list of places looked)."""
    environ = os.environ if environ is None else environ
    places = []
    if environ.get("HOARD_PAIRING"):
        return environ["HOARD_PAIRING"].strip(), "the HOARD_PAIRING environment variable"
    places.append("the HOARD_PAIRING environment variable")
    files = [HOME_FILE.expanduser()]
    if package_dir:
        files.append(Path(package_dir).resolve().parent / "pairing.txt")
    for path in files:
        places.append(str(path))
        try:
            text = path.read_text(encoding="utf-8").strip()
        except OSError:
            continue
        if text:
            return text, str(path)
    return None, places


class Hoard:
    def __init__(self, code):
        self.port, self.token = parse_code(code)
        self.base = f"http://127.0.0.1:{self.port}"

    def _call(self, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        request = Request(self.base + path, data=data,
                          headers={"Content-Type": "application/json", "X-Hoard-Token": self.token})
        try:
            with _OPENER.open(request, timeout=TIMEOUT) as response:
                return json.loads(response.read())
        except HTTPError as error:
            try:
                message = json.loads(error.read()).get("error")
            except ValueError:
                message = None
            if error.code == 401:
                raise HoardError(message or "Pair again: Hoard, Connections, Unreal.") from None
            raise HoardError(message or f"Hoard refused the request ({error.code}).") from None
        except (URLError, OSError, ValueError, HTTPException):
            raise HoardError(f"Hoard is not reachable on port {self.port}. Start Hoard, or use a new pairing code "
                             "from Connections if its port changed.") from None

    def hello(self):
        return self._call("/api/unreal/hello")

    def status(self, items):
        """items: [{"path": "/Game/...", "actors": [...]}] -> board status per path."""
        return self._call("/api/unreal/status", {"items": items})

    def send_level(self, level):
        return self._call("/api/unreal/level", level)

    def captures(self):
        return self._call("/api/unreal/captures")

    def capture_step(self, job_id, op, message=""):
        return self._call(f"/api/unreal/captures/{job_id}/{op}", {"message": message} if message else {})

    def capture_result(self, job_id, png, report):
        return self._call(f"/api/unreal/captures/{job_id}/result",
                          {"data": base64.b64encode(png).decode("ascii"), "report": report})

    def board_cameras(self):
        return self._call("/api/unreal/cameras")

    def plans(self):
        return self._call("/api/unreal/plans")

    def applied(self):
        return self._call("/api/unreal/applied")

    def plan_step(self, job_id, op, body=None):
        return self._call(f"/api/unreal/plans/{job_id}/{op}", body or {})
