# Review changes on the proposal canvas

Open **Proposals**. Click **+ Post** to start a group or the plus by a group title to add an alternative. Drop media on empty space or on an existing group. A post can be just a note. Leave **Choose one version** checked for alternatives. Clear it for several changes you can keep together.

The review list shows one preview per proposal. Choose a preview to open a board containing only those options. **← Proposals** returns to the list. **All** includes past decisions and the archive. Use the group menu for history, related proposals, links and archiving.

On an open board or enlarged image, scroll up to zoom in at the pointer and down to zoom out. Pinching works too. Drag empty space to pan the board. Drag a card title or a bottom corner to move or resize it. **Fit** brings all the options back into view. Narrow windows wrap the default row of options without changing the saved positions.

Use **Before** to wipe across the matching first view. Use the arrows on a card to change views. **Compare** opens the current views side by side. Click an image for a large preview and again for zoom. Drag a GLB to orbit it. Click **Comment** to pin feedback on an image or attach the current time of a video. Animated WebP and GIF files play as images.

Click the small badges beside two or more card titles and choose **Combine**. The resulting request names the exact source cards. Use **Try again** on one card for a revision. **Accept & apply** records a choice and asks the original chat to implement that version. On unlinked cards, **Accept** only records the choice. **Reject** dismisses that version. **Reopen** keeps the previous history. The agent reports **Applied** after checking the actual change. The card opens the first result capture when available. Use the arrows to revisit original views and their pins. **No result capture** means you are still looking at the proposal.

Click **Pin on image** once, then mark as many spots as you need across the views of that card. Each numbered pin has an optional note. Click its view number to jump back or × to remove it. Use the main comment for feedback that applies to all pins. **Done pinning** returns to zooming without sending anything. **Send 3 pins** (the count changes as you go) saves all the pins as one comment and sends one agent request. A draft stays on that card if you close and reopen it in the same page. Refreshing the page clears unsent drafts. Accepting a version keeps a pending test active. Open **Test status** to cancel it explicitly.

## Automatic replies

On a linked card, a comment, test request or **Accept & apply** wakes the session that posted it. All pins sent together share one request. Separate cards use separate turns so each final answer goes to the right card. In terminal mode Claude gets permission for Hoard’s proposal inspection and posting tools for this turn. If a terminal agent cannot post directly, Hoard saves its public final answer as a comment. Each turn uses the corresponding signed-in account and can consume its normal usage allowance. A new message can reopen an archived Codex thread. Hoard waits if Claude reports the session is busy. Unreal prop moves use the editor menu below. Cancelling, rejecting or reopening a ready agent trial asks the original chat to restore the previous setup. Ordinary rejections, new posts, card moves and agent replies do not start a turn.

Requesting a test cancels any queued build for that card. **Accept** during a pending trial saves your choice. When the trial is ready, play it and choose **Approve build** on an accepted card or **Accept & apply** on an open linked card. Cancelling a trial also leaves the build paused until you explicitly approve it. On an unlinked card, approval records your decision locally.

Use **Send to apply** to retry after resolving a blocker. Reopening or switching away cancels queued implementation. It cannot undo changes already made. The agent must check the current decision before editing and report the verified result on the accepted card. **Not applied** means there is no verified application report. Check the latest reply for any partial work before retrying.

Hoard saves feedback first and shows the delivery state. A delivered message and a ready test are separate events. Look for **Ready to test** and the agent's instructions before playing. If there is no verified posting session, the note stays on the card. **Copy for chat** remains available if automatic delivery is unavailable or unconfirmed.

Open **Agent activity** on a proposal to see the latest request for each option. The panel opens when you send a linked note, test or implementation request. It shows elapsed time, public progress messages, brief tool actions and the agent’s reply. A turn that ends with a requested test still waiting for a playable version shows **Test blocked**. For Claude Desktop, **Delivery time** measures how long the request took to reach the original session. **Response time** runs from delivery to the first public reply on that card. The timeline includes test readiness, restoration and application reports. Earlier requests may have only the saved reply. Open the original Codex chat from the panel, or resume the linked Claude Code chat in a supported local terminal.

In terminal mode, when a background Claude turn needs interactive permission, choose **Continue in Claude Code** under **Agent activity**. This starts a turn in the original session in a local terminal with the accepted card already specified. Review the commands there. The application report or blocker returns to the card.

The posting command captures the session ID supplied by the local client. The paired bridge passes the ID when available. Start the bridge again if it predates this feature. Session addresses and the delivery queue stay local to the workspace's private connections directory. Backups exclude them. Hoard never replays old feedback when an address is added. A delivery interrupted mid-turn is marked unconfirmed to prevent a duplicate billable turn.

## Claude Desktop delivery

On Linux or macOS with Claude Code in Desktop, run `python3 -I claude_desktop.py --workspace /path/to/private/workspace --install /path/to/project` from this checkout. This adds two project-local [Claude Code hooks](https://code.claude.com/docs/en/hooks#run-hooks-in-the-background) and enables Desktop delivery for Claude cards in this workspace. To support chats that predate setup, link this checkout’s `skills/hoard-watch` directory as `~/.claude/skills/hoard-watch`. Keep the checkout in place.

The chat starts listening at session start and after a turn. A single listener waits for up to twelve hours. If the original chat is already open or the listener expired, run `/hoard-watch` in it to start a [Monitor watch](https://code.claude.com/docs/en/tools-reference#monitor-tool). Allow the local watch command if prompted. Reopen the Code session if it has not loaded the new skill or hooks.

**Waiting for Desktop** means the request is queued for that session. **Open Claude Desktop chat** uses its exact local chat link. **Sent to Desktop** means the session listener received the request. Review progress and permission prompts there. The agent reads the referenced card through the paired proposal tools and posts its response back to Hoard. Desktop delivery never starts a terminal turn. To disable it, remove the two matching commands from the project's `.claude/settings.local.json` and the private workspace's `connections/claude-desktop.enabled` marker. Pending Desktop requests do not move to a terminal.

## Working from a chat

Paired agents can see the shared proposal canvas. They can post and report results. Only the player chooses cards through the page. A new post never launches an agent or edits the project. Restart a previously connected client if it cached the old tool list.

1. Call `inspect_proposals` with `pending=true` or the group's `name`. Save the returned revision and use `since` for later updates. Use the group revision when reporting a result.
2. Call `post_proposal` with `action="post"`, a unique `request_id`, a new group `name`, a title, an optional caption and note, and optional media `paths`. Files must be inside the paired project folder or workspace exports. The returned URL opens the exact card. Reuse a request ID only to retry an identical call.
3. For an alternative, set `append=true`. For a revision, also pass `parents` with the source IDs. Answer a combination request with all the requested parents. For feedback alone use `action="comment"`, `card` and `note`.
4. Read the player's decisions before changing anything. Treat notes as context. Wait for a new player decision if `needs_approval` is true. Only an accepted revision with current approval is eligible for an application report. Use `action="applied"` with the exact `card`, `revision`, a check in `note` and optionally new captures in `paths`.

## Working from a terminal

Use the same config and workspace as the server. These examples assume captures in the working directory.

```bash
python3 -I proposals.py --config "$CONFIG" new pierce --title "Pierce" --before current.webp \
    --option 'a|Four recoils|Watch the last hit|four.webp'
python3 -I proposals.py --config "$CONFIG" pending --since 0
python3 -I proposals.py --config "$CONFIG" append pierce --parent a \
    --option 'b|Three front recoils|Same damage and spin|front.webp'
python3 -I proposals.py --config "$CONFIG" show pierce
python3 -I proposals.py --config "$CONFIG" comment pierce --card b --note "Ready for review"
```

For a live review with an unlinked agent, run `python3 -I proposals.py --config "$CONFIG" wait pierce --since "$REVISION"` using the revision returned by the post. It returns new player events together with current card states. Moving cards and agent replies do not interrupt the wait. Read the new revision before waiting again. An empty events list means the timeout expired (300 seconds by default). This only watches while the command is running.

Use repeated `--option` flags for choices, comma-separated files for views and repeated `--parent` flags for a combination. For independent changes use `new --independent`. The output of `show` includes all card states. For multiple choices and pending revisions, the legacy decision can be null. After a confirmed application use `applied pierce --card b --note "Verified in play" --file result.webp`. New records live in the private workspace database. The old proposal folders remain available for their media and initial import. Editing their JSON after import has no effect.

## Testing in Unreal

**Test** queues a request. For gameplay, lighting and other agent-assisted changes, stage a reversible setup first. Report `ready` with the card, current revision and a note telling the player where to start and what to try. If the card requests restoration, return to the previous setup, check it and report `restored`. The terminal commands use the same names, with `--card`, `--revision` and `--note`. A screenshot alone is insufficient to mark a test ready.

For a single unattached static mesh prop, pair Unreal in Connections and install the updated editor script. The editor helper captures an actor's identity and current transform. For example, in the intended editor level, with play stopped, an agent can construct a movement in centimetres.

```python
from hoard_unreal import editor
move = editor.proposal_move("Chair", [15, 0, 0], "Walk between the chair and the wall.")
```

Send that object as `move` with a post, or save it as JSON and pass `--move FILE` with a single terminal option. After the player clicks **Test**, choose **Hoard → Proposal tests** in Unreal. Review and confirm the move. The editor verifies the actor and reports the result. Play the level, then stop play. **Do not save while testing.** Cancel or reject the trial and run the same menu command to restore it. If the connection drops, reconnect and run that command again. If the prop has been edited independently, inspect it before proceeding. Hoard leaves intervening edits alone. Accepting still requires a separate save and application report.
