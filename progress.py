"""Live agent activity stays in memory. Jobs save only the numeric token summary and the agent's closing report."""

from collections import deque
from datetime import datetime, timezone
import json
import math
from pathlib import PurePosixPath
import queue
import threading
import time
import uuid

MAX_LINES = 30
MAX_LOG = 2000
MAX_REPORT = 4000
MAX_PENDING = 64 * 1024 * 1024
PART = '\\"shape\\"'  # one part, as it appears inside a file that is still being written


# Keep disjoint counts. Claude reports cache reads and writes separately.
_TOKEN_FIELDS = {"input": "input_tokens", "output": "output_tokens",
                 "cacheRead": "cache_read_input_tokens", "cacheWrite": "cache_creation_input_tokens"}
_MODEL_FIELDS = {"input": "inputTokens", "output": "outputTokens",
                 "cacheRead": "cacheReadInputTokens", "cacheWrite": "cacheCreationInputTokens"}


def _counts(usage, model=False):
    if not isinstance(usage, dict):
        return {}
    fields = _MODEL_FIELDS if model else _TOKEN_FIELDS
    return {key: value for key, name in fields.items()
            if type(value := usage.get(name)) is int and 0 <= value < 2**53}


def _sum_counts(rows):
    return {key: sum(row.get(key, 0) for row in rows) for key in _TOKEN_FIELDS}


class Progress:
    def __init__(self, parent=None):
        self._parent = parent
        self._children = []
        self._lock = threading.Lock()
        self._lines = deque(maxlen=MAX_LINES)  # short, sent with every job list
        self._log = deque(maxlen=MAX_LOG)  # in full, for the person watching this run
        self._seen = time.monotonic()
        self._pending = b""
        self._tool = ""
        self._tail = ""
        self._parts = 0
        self.names = {}  # copied input file -> the name shown on the board
        self.model = b""
        self.report = ""  # what the agent said when it was done, for the agents that use its draft
        self._version = 0
        self._messages = {}
        self._streams = {}
        self._result = None
        self.cost = None
        self.session_id = None
        # What a client that reads messages while it works still has to get, as lines for its input. None ends the input.
        self.outbox = queue.SimpleQueue()
        self.listening = False
        self._unread = {}
        self._answered = False
        self.final_result = None  # monotonic time and success of the last completed Claude turn

    def child(self):
        """Another run for the same job, such as a review. Its log, draft and usage show here. Its session, report and
        messages stay apart."""
        child = Progress(self)
        child.say, child.show = self.say, self.show
        self._children.append(child)
        return child

    def start(self, prompt):
        """The request itself. From here on the person watching can add messages."""
        with self._lock:
            self.listening = True
            self._post(prompt, {})

    def tell(self, text):
        """A message from the person watching. The client reads it after its current step."""
        with self._lock:
            if not self.listening:
                raise ValueError("The agent can no longer take messages.")
            entry = {"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "text": text, "said": True,
                     "you": True, "waiting": True}
            self._log.append(entry)
            self._post(text, entry)

    def _post(self, text, entry):
        key = str(uuid.uuid4())
        self._unread[key] = entry
        self.outbox.put(json.dumps({"type": "user", "uuid": key, "message": {
            "role": "user", "content": [{"type": "text", "text": text}]}}).encode() + b"\n")

    def _heard(self, event):
        """The client repeats each message when it reads it. It ends once it has answered and nothing is unread."""
        if event.get("type") in ("user", "assistant", "stream_event"):
            self.final_result = None
            self._answered = False
        if event.get("type") == "user" and event.get("uuid") in self._unread:
            self._unread.pop(event["uuid"])["waiting"] = False
            self._answered = False
        elif event.get("type") == "result":
            self._answered = True
            if not event.get("is_error") and isinstance(text := event.get("result"), str):
                # An answer to a late message adds to the report. It does not replace it.
                self.report = f"{self.report}\n\n{text}".strip()[-MAX_REPORT:]
        elif event.get("type") == "item.completed" and event["item"].get("type") == "agent_message":
            self.report = event["item"]["text"][-MAX_REPORT:]  # Codex. Its last message is the closing one.
        if self._answered and not self._unread:
            if event.get("type") == "result":
                self.final_result = (time.monotonic(), not event.get("is_error"))
            self._hang_up()

    def _hang_up(self):
        self.listening = False
        self.outbox.put(None)

    def stop(self):
        """The client is gone, so nothing more can reach it."""
        with self._lock:
            self._hang_up()

    def say(self, text, replace=False, full=None, said=False):
        text = " ".join(str(text).split())[:200]
        at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        with self._lock:
            self._add(self._lines, {"at": at, "text": text}, replace)
            self._add(self._log, {"at": at, "text": str(full or text).strip()[:20000], "said": said}, replace)

    @staticmethod
    def _add(lines, entry, replace):
        if not entry["text"] or (lines and lines[-1]["text"] == entry["text"]):
            return
        if replace and lines and not lines[-1].get("you"):
            lines.pop()
        lines.append(entry)

    def log(self):
        with self._lock:
            return [dict(line) for line in self._log]

    def show(self, model):
        with self._lock:
            if model and model != self.model:
                self.model = model
                self._version += 1

    def public(self):
        with self._lock:
            return {"lines": list(self._lines), "idle": round(time.monotonic() - self._seen), "model": self._version,
                    **({"finalizing": True} if self.final_result and not self._children else {})}

    def spent(self):
        """USD of every run of this job. One run without a reported cost makes the total unknown."""
        costs = [self.cost, *(child.spent() for child in self._children)]
        return None if None in costs else sum(costs)

    def tokens(self):
        rows = [row for row in (self._own_tokens(), *(child.tokens() for child in self._children)) if row]
        return {**_sum_counts(rows), "final": all(row["final"] for row in rows)} if rows else None

    def _own_tokens(self):
        with self._lock:
            if self._result is not None:
                return {**self._result, "final": True}
            if self._messages:
                return {**_sum_counts(self._messages.values()), "final": False}
            return None

    def _usage(self, event):
        kind = event.get("type")
        if kind == "thread.started" and isinstance(event.get("thread_id"), str):
            self.session_id = str(uuid.UUID(event["thread_id"]))
        if kind == "result":
            amount = event.get("total_cost_usd")
            if type(amount) in (float, int) and 0 <= amount < 10**9 and math.isfinite(amount):
                self.cost = amount
            # The final model totals cover the whole Claude run. Never add
            # them to the provisional stream counts for the same messages.
            models = event.get("modelUsage")
            rows = [_counts(value, model=True) for value in models.values()] if isinstance(models, dict) else []
            counts = _sum_counts(rows) if any(rows) else _counts(event.get("usage"))
            if counts:
                self._result = _sum_counts([counts])
            return
        if kind == "turn.completed":
            # Codex includes cache hits in its input count.
            usage = event.get("usage")
            counts = _counts(usage)
            if counts:
                cached = usage.get("cached_input_tokens")
                if type(cached) is int and 0 <= cached <= counts.get("input", 0):
                    counts["cacheRead"] = cached
                    counts["input"] = counts.get("input", 0) - cached
                self._result = _sum_counts([counts])
            return
        if kind not in ("assistant", "stream_event"):
            return
        stream = event.get("event") or {}
        parent = event.get("parent_tool_use_id")
        if kind == "assistant" or stream.get("type") == "message_start":
            message = (event if kind == "assistant" else stream)["message"]
            message_id = message.get("id")
            if kind == "stream_event":
                self._streams[parent] = message_id
            usage = message.get("usage")
        elif stream.get("type") == "message_delta":
            message_id = self._streams.get(parent)
            usage = stream.get("usage")
        else:
            return
        counts = _counts(usage)
        if isinstance(message_id, str) and message_id and counts:
            # Several tool blocks can share one message. Deltas are cumulative.
            row = self._messages.setdefault(message_id, {})
            for key, value in counts.items():
                row[key] = max(row.get(key, 0), value)

    def feed(self, data):
        """Consume JSON lines from the local CLI, including split writes."""
        self._seen = time.monotonic()
        if self._parent:
            self._parent._seen = self._seen
        *lines, self._pending = (self._pending + data).split(b"\n")
        if len(self._pending) > MAX_PENDING:
            self._pending = b""
        for line in lines:
            try:
                event = json.loads(line)
                with self._lock:
                    self._usage(event)
                    self._heard(event)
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
                self.say(block["text"], full=block["text"], said=True)
            elif block["type"] == "tool_use":
                # The agent's own summary of a command. The command itself can hold private text.
                self.say(self._describe(block["name"], block["input"]),
                         full=block["input"].get("description") if block["name"] == "Bash" else None)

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
