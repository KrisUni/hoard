"""What a running agent is doing, for the person watching the board. Kept in memory only."""

from collections import deque
from datetime import datetime, timezone
import json
from pathlib import PurePosixPath
import threading
import time

MAX_LINES = 30
MAX_PENDING = 64 * 1024 * 1024
PART = '\\"shape\\"'  # one part, as it appears inside a file that is still being written


class Progress:
    def __init__(self):
        self._lock = threading.Lock()
        self._lines = deque(maxlen=MAX_LINES)
        self._seen = time.monotonic()
        self._pending = b""
        self._tool = ""
        self._tail = ""
        self._parts = 0
        self.names = {}  # copied input file -> the name shown on the board
        self.model = b""
        self._version = 0

    def say(self, text, replace=False):
        text = " ".join(str(text).split())[:200]
        with self._lock:
            if not text or (self._lines and self._lines[-1]["text"] == text):
                return
            if replace and self._lines:
                self._lines.pop()
            self._lines.append({"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "text": text})

    def show(self, model):
        with self._lock:
            if model and model != self.model:
                self.model = model
                self._version += 1

    def public(self):
        with self._lock:
            return {"lines": list(self._lines), "idle": round(time.monotonic() - self._seen), "model": self._version}

    def feed(self, data):
        """Client output as it arrives. Claude Code sends JSON lines; other output only shows that it is active."""
        self._seen = time.monotonic()
        *lines, self._pending = (self._pending + data).split(b"\n")
        if len(self._pending) > MAX_PENDING:
            self._pending = b""
        for line in lines:
            try:
                event = json.loads(line)
                if event.get("type") == "stream_event":
                    self._partial(event["event"])
                elif event.get("type") == "assistant":
                    self._message(event["message"])
            except (ValueError, RecursionError, AttributeError, KeyError, TypeError):
                continue

    def _partial(self, event):
        block = event.get("content_block") or {}
        if event["type"] == "content_block_start" and block.get("type") == "thinking":
            self.say("Thinking")
        elif event["type"] == "content_block_start" and block.get("type") == "tool_use":
            self._tool, self._tail, self._parts = block["name"], "", 0
        elif event["type"] == "content_block_delta" and self._tool in ("Write", "Edit"):
            text = self._tail + event["delta"].get("partial_json", "")
            found = text.count(PART)
            self._tail = text[-(len(PART) - 1):]
            if found:
                self.say(f"Writing parts: {self._parts + found}", replace=self._parts > 0)
                self._parts += found

    def _message(self, message):
        for block in message["content"]:
            if block["type"] == "text":
                self.say(block["text"])
            elif block["type"] == "tool_use":
                self.say(self._describe(block["name"], block["input"]))

    def _describe(self, tool, values):
        file = PurePosixPath(str(values.get("file_path", ""))).name
        if tool == "Read":
            return f"Looking at {self.names.get(file, file)}"
        if tool in ("Write", "Edit"):
            return "Saving the model" if file.endswith(".parts.json") else f"Writing {file}"
        if tool == "Bash":
            # The command itself can hold private text, so it is not shown.
            return "Running Blender" if "./blender" in str(values.get("command", "")) else "Running a command"
        if tool.startswith("mcp__"):
            return f"Using {tool.split('__')[-1]}"
        return f"Using {tool}"
