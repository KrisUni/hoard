---
name: hoard-watch
description: Connect this Claude Desktop Code conversation to its pending Hoard proposals and follow new feedback.
disable-model-invocation: true
---

Start a watch for this chat with the Monitor tool. Use a command watch, a 30 minute timeout and the description "Hoard proposal feedback".

```sh
python3 -I "${CLAUDE_SKILL_DIR}/watch.py" "${CLAUDE_SESSION_ID}"
```

If Monitor is unavailable, run the same command with `--once` using Bash with `run_in_background: true`. Handle its output on completion and rearm it after handling the request. If another listener already owns the session, leave that listener running and do not start another. A watch is silent until a request arrives. Keep the conversation available.

Each Hoard event names one group, card and player event revisions. Read that exact group with inspect_proposals. Confirm the request is current before acting. Answer pins and notes with post_proposal on the card. Only stage reversible tests for still-pending test requests. Only an explicit accept or request_apply event on a currently accepted card authorizes implementation. Stop if needs_approval is true or a newer test intervened. Wait for fresh player approval after the test is ready. For a pending restore, undo only this trial, preserve intervening edits and report restored after verification. Keep editor-managed trials in the editor. Show progress and ask for permissions here. Report verified implementation with applied on the exact current revision and attach fresh captures when available. Comment on the same card if blocked. Never choose on behalf of the player. A timeout, shutdown or duplicate listener is not a request.
