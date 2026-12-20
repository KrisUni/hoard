"""The extension's connection to the local Hoard server. Pure Python (urllib), no bpy.

Only talks to 127.0.0.1 on the port in the pairing code. Every request carries the pairing token.
"""

import base64
import json
import secrets
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener

try:
    from .convert import parse_code
except ImportError:  # loaded outside the package (tests)
    from convert import parse_code

TIMEOUT = 20
# Never route the loopback connection through a system proxy.
_OPENER = build_opener(ProxyHandler({}))


class HoardError(Exception):
    """A request Hoard refused or could not answer, with a message to show in Blender."""


class Hoard:
    def __init__(self, code):
        self.port, self.token = parse_code(code)
        self.base = f"http://127.0.0.1:{self.port}"

    def _call(self, path, body=None, query=None):
        url = self.base + path + ("?" + urlencode(query) if query else "")
        data = None if body is None else json.dumps(body).encode()
        request = Request(url, data=data, headers={"Content-Type": "application/json", "X-Hoard-Token": self.token})
        try:
            with _OPENER.open(request, timeout=TIMEOUT) as response:
                return json.loads(response.read())
        except HTTPError as error:
            try:
                message = json.loads(error.read()).get("error")
            except ValueError:
                message = None
            if error.code == 401:
                raise HoardError(message or "Pair again: Hoard, Connections, Blender.") from None
            raise HoardError(message or f"Hoard refused the request ({error.code}).") from None
        except (URLError, OSError, ValueError, HTTPException):
            raise HoardError(f"Hoard is not reachable on port {self.port}. Start Hoard, or paste a new code "
                             "from Connections if its port changed.") from None

    def hello(self):
        return self._call("/api/blender/hello")

    def status(self, file="", sha256=""):
        return self._call("/api/blender/status", query={"file": file, "sha256": sha256})

    def assets(self):
        return self._call("/api/blender/assets")

    def link(self, asset, file, obj=""):
        return self._call("/api/blender/link", {"asset": asset, "file": file, **({"object": obj} if obj else {})})

    def cameras(self, board):
        return self._call("/api/blender/cameras", query={"board": board})

    def proposals(self, board, stage, card):
        return self._call("/api/blender/proposals", query={"board": board, "stage": stage, "card": card})

    def plans(self):
        """Plans staged for Blender in Hoard (Canvas 1.26)."""
        return self._call("/api/blender/plans")

    def plan_step(self, job_id, op, body=None):
        """claim, result ({"record": ...}), fail or restore for a staged plan."""
        return self._call(f"/api/blender/plans/{job_id}/{op}", body or {})

    def send(self, place, *, glb=None, name="", cameras=(), file="", objects=(), scope="scene", blender="", note="",
             applied=None):
        """Send a GLB and/or cameras for one placement (board, stage, card). Returns the draft job."""
        body = {"requestId": secrets.token_hex(16), "board": place["board"], "stage": place["stage"],
                "card": place["card"], "cameras": list(cameras), "file": file, "objects": list(objects),
                "scope": scope, "blender": blender, "note": note}
        if glb is not None:
            body.update(data=base64.b64encode(glb).decode("ascii"), name=name or "Blender export")
        if applied:
            body["applied"] = applied
        try:
            return self._call("/api/blender/send", body)
        except HoardError as first:
            # One retry with the same request ID cannot duplicate the draft: the server treats it as the same send.
            if "not reachable" not in str(first):
                raise
            return self._call("/api/blender/send", body)
