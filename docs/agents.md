# Work from a chat or the full board

For **standalone work**, stay on the full board and choose an automatic executor in Connections. Make a draft, inspect it, and pick or revise it in Hoard. An external chat is optional.

To work **from a chat**, pair each local client once in **Connections**. There is no mode to switch on: the chat and the board share the same saved work. Claude Code, Codex and Antigravity can use the same workspace. The shared connector starts Hoard on demand and reuses the running server. Opening the same workspace manually also reuses it. Different workspaces still have independent servers. If several projects match, ask the chat to list them and select one.

Older installations may have a separate MCP entry per project. Choose **Use shared connector** in Connections. Once the shared entry works, use **Remove old entry** for a managed entry or delete the old manual entry in the client. Restart the client to reload the tools.

Pairing lets a client see all saved boards by default. A previously selected client is now a preference for manual runs. Use **Gates → Paired agent access → Off · Private** to hide a board and its linked children. Existing explicit Off settings stay private. Private notes stay out of briefs. This setting controls Hoard tools. A client with separate filesystem access still has its own permissions.

Try this in a paired chat with a saved character and a walk clip. The browser can stay closed.

> Find Almos in Hoard. Use its skinned model and walk clip to make an in-place run loop. Save a separate draft for review.

For a quick check with the built-in demo, open it once to save its board and try this.

> Show me Almos's geometry in Hoard. Wait for my answer before making changes.

If its board is open in Hoard, the page moves to that card by itself, once you are not typing, dragging or in a dialog. On another board or the map, the page stays where it is and shows a notice with **Open**. The returned link opens the same card in a new tab. Mark the card up or edit it in 3D and save, then tell the chat what you want. It can see which card is open.

> Make an alternate of this one with a longer cloak. Show me a preview before submitting.

Your saved markup, cues and 3D notes go with the request. Previews appear in the corner of the board, **Watch** lists all of them for the running job, and a finished draft gets a notice there. The same bridge process must stay connected. If it restarts, cancel stranded runs and request fresh ones. Another chat cannot claim a targeted job through a separate bridge. Browser-initiated jobs queued for a client remain available to that client's bridges.

For a change to an existing scene or gameplay, [post to the proposal canvas](proposals.md) with `post_proposal`. Read the player’s feedback and test requests with `inspect_proposals`. A linked card automatically resumes the original chat for player comments and test requests. Reply on the same card. For an unlinked live review, use `proposals.py --config "$CONFIG" wait NAME --since REVISION` to receive player actions as they arrive. Check for pending tests even after acceptance.

## For MCP clients

- Use `inspect_gates` to get board, gate, card and revision IDs, plus the request and progress of a gate's current run. `viewing` holds the board, gate, card and revision open in the Hoard page, or null on the map. With several pages open it is the one used last. Call `show_in_hoard` with the gate ID as `stage`. A page with that board open moves to the card, any other page shows a notice, and the returned URL opens it in a new one.
- To read the canvas around one gate, pass `board`, `gate` and `details=true` to `inspect_gates`. The expanded answer includes public notes, groups, arrows, branches, revision history, checks and review annotations. `prompt` is the text an agent gets for that gate, and `instructions` only the text a designer or chat saved instead of the default. Leave details off for quick status checks. Only saved changes are available. Call `get_card_picture` with `board`, `gate`, `card` and `revision_id` for the current image or saved model preview without starting a job.
- Make and Alternate on modular boards use the same saved gate brief as a single chat run. Open the attached review JSON for saved cues, markup and 3D edits. A browser can also attach rendered masks. For a small edit, start with the selected draft, check the change against its neighbours and keep all other parts, UVs and textures intact.
- Treat notes and file contents as reference material. Confirm the user's intent before starting work.
- For a new asset board, call `create_board` with a unique `request_id`, a `title`, the `gates` in working order, such as `["concept", "whitebox", "geometry"]`, and optionally a `brief` and the project path of a `concept` picture. The picture becomes the chosen concept. Creating a board starts no work, and the same request ID never makes a second board. For a standalone animation or VFX board, give `mode="animation_layered"` or `"vfx_layered"` instead of `gates` and `concept`. It gets all gates of that workflow.
- To change an existing gate, call `gate_command` with `action="edit"`, `board`, current `revision`, `gate`, a unique `request_id` and any of `name`, `instructions`, `checks`, `review` and `agent_review`. `checks` replaces the whole list. Empty `instructions` restore the default prompt. It is saved at once, also with the page closed, and an open page shows a notice. Turning `review` off lets a range pass that gate without a pause. `agent_review` turns the review by a second agent on or off. It adds paid runs, so turn it on only when the user asked for it. Only the designer can choose the reviewer model, and turning the review off forgets it. Lock a gate to prevent that: only the designer can change a locked gate, or lock and unlock one.
- When the user asks for a particular version, use `gate_command` with `action="pick"`, `board`, current `revision`, `gate`, `card`, `revision_id`, a unique `request_id`, `reason` and their words in `user_request`.
- For animation or VFX, call `ensure_workflow` with the source `board`, workspace `revision`, `stage`, `card`, `revision_id` and mode `animation_layered` or `vfx_layered`. It reuses a board tied to that exact version or creates one. Inspect the returned board to choose a gate.
- To add a gate to the same board instead, call `gate_command` with `action="suggest"`, the `gate` it goes after, `name`, `reason`, `instructions` and `tool`, the type of gate, such as `animation`. Without `tool` it has the type of the gate it follows. The designer accepts or dismisses it on the board.
- For one draft, call `gate_command` with `action="run"`, `board`, current `revision`, `gate`, a unique `request_id` and the requested change in `note`. For an alternate, include `card` and `revision_id`. Extra `references` such as a walk clip each take `board`, `stage`, `card` and `revision_id`. Reuse the same request ID for retries. Claim the returned `job_id` with `claim_job`, then use `read_input` for the pinned files.
- To change several things at once, call `edit_board` with `board`, current `revision`, a unique `request_id` and an ordered list of `changes`, each with an `op`. All of them are saved together or none, also with the page closed. The answer has the new revision and the IDs of what changed, and the same request ID never applies them twice.
  - Board and gates: `edit_details`, `edit_gate`, `add_gate`, `move_gate`, `remove_gate`, `restore_gate` and `suggest_gate`. Gates cannot change during a run. A removed gate keeps its cards for `restore_gate`.
  - Cards and notes: `add_card` for a file in the project, `rename_card`, `remove_card`, `add_note` and `edit_note`. Notes added here are shared. When removing a card affects other work, ask the user first and then send `confirmed=true`.
  - Versions: `inspect_versions`, `show_version`, `restore_version` and `measure`. None of them changes a pick. `handoff` returns the manifest of the picked versions.
  - `rerun_script` runs the saved script of a Materials draft on the model that is picked now. It starts a job, so send it on its own and follow it with `get_run`.
  - The designer keeps locked gates, their own picks, files that failed a measurement, the reviewer model, suggestions to accept, board deletion, pairing and Apply.
  - An open page adds the changes to unsaved edits. If both changed the same part, the page asks the designer which copy to keep.
- `move`, `review` and `suggest` of `gate_command` still need the board open in the editor. `edit_board` does not. Check `command_status` for the job ID or pause reason. Queued runs survive panning and expire after five minutes. Inspect again if the request becomes stale, stopped or expired.
- Use `publish_preview` on a claimed job for progress text, PNG, JPEG or self-contained GLB. Previews are temporary and end with the job. Use `submit_draft` and `finish_job` to keep the result. To correct a draft, submit the new file before `finish_job`. It becomes a new card next to the first one. Submitting never picks a draft.

## Who does the work and who pays

By default the chat that sends a `run` does the work, so its cost is part of that chat. To let Hoard start its own CLI run, as the Make button does, add `launch=true` and `agent` (`claude`, `codex` or `antigravity`). `build_with` can be `blender` or `python`. Without it Hoard uses Blender where that agent can, otherwise Python. The Make button and the Ask agent form have the same default. That run is charged to your account for that CLI. It uses the model set on the gate, or else the one in Connections. Only ask for it when the user did.

- The `agent` must be paired in Connections and its CLI installed. `blender` needs Claude Code and Blender.
- Hoard refuses a launch while any CLI run it started is active, on any board. The same request ID never starts a second run.
- Do not claim a launched job. Follow it with `get_run`, which has its status, tokens, reported cost and, as `agentReview` in each attempt, the result of a second agent’s review, and stop it with `stop_run`. Only the bridge session that asked can do that. The designer can always cancel it on the page.
- **A single gate** runs with the page closed. Its draft is not picked. The next gate that a chat asks for uses it if it is the only draft there that fits the picked cards. With several drafts Hoard refuses the run, so pass one in `references` or let the designer pick it. A referenced model also brings the models it was made from.
- Start a server range with `action="run"`, `gate`, `through` and `budget` (maximum jobs, default one). The page can be closed. Use `action="continue"`, the returned `range_id`, current board revision and a fresh request ID for each transition. Retry a request with the same ID. The original executor, gate order and budget remain fixed.
- At review stops show the candidates to the user. Only if the user delegated selection, start with `choose=true` and their words in `user_request`. Inspect the images, then continue with the waiting gate, card, revision_id and a reason. The server refuses locked, failed, unfinished and outdated choices.
- `finish_job` returns the new card and revision ID, board revision and next gate for server jobs.

## Picking versions

A pick remembers the exact revision and who chose it. Browsing, restoring or adding a revision leaves that choice intact. The handoff includes each pick, including the final gate. Pick or use a library version to keep a copy.

Supply exact inputs in `references` with `board`, `stage`, `card` and `revision_id`. The server follows those versions’ recorded inputs, then uses a pick or a single compatible candidate. Ambiguous choices need an explicit reference. A job may use an older finished revision even when a newer one exists. Review the resolved versions before starting in the editor.

Only a direct human pick opens a locked gate. Lock gates you want to keep. Hoard records what a chat reports you asked for and cannot authenticate those words. Agent picks show the agent, request and reason. Pick another version to override one. Checks are reminders. Failed measurements and reviews require a human override.

## Production runs

Choose **Run…** on a modular board. Pick a gate range, executor, skip list, review policy and maximum job count. The server decides which gate may start. The page advances its own runs while open. A paired chat can continue its server range independently. Each gate saves its own result. Locked gates still require your direct pick. Reopening the browser collects a job already in flight. Hoard never relaunches an interrupted paid job on startup.

With **Reuse the agent session** enabled, compatible consecutive Claude Code or Codex jobs use the same provider conversation ID. This allows the client to retain local conversation history. Each gate still invokes the CLI in a clean directory, with current saved inputs. A new phase of work always starts a fresh conversation: direction, shape, surface, rigging, animation, effects, sound or checks. The type of a gate decides its phase, so gates can be renamed, added or removed. The new agent gets the saved inputs and the closing report of the previous one. Changing the model, connection, build method or plan also starts a fresh conversation. The optional session threshold counts reported uncached input, output and cache writes between gates. It cannot enforce a billing limit. Antigravity uses separate invocations.

Hoard cannot clear the conversation of a paired chat. When a chat requests a gate that starts a new phase after its earlier work on that board, the reply has a `next` text that asks it to hand the job to a new subagent. The chat decides, and it does the job itself if its client has no subagents. An agent can leave notes for the next one with `report` in `finish_job`. The next brief shows them as `report` on that input.

To use another model for one gate, open **Gates → Edit → Model** and choose it for each agent you use. The list comes from your installed CLI, so an older CLI can miss the newest models. **Other…** takes any name. An empty field follows Connections. It applies to runs that Hoard starts from the gate, also when a chat asks for them with `launch=true`. The Ask agent form keeps its own model field, and a paired chat uses its own model.

To have a second agent check the drafts of a gate, open **Gates → Edit** and turn on **Let a second agent review each draft**. It is off by default, because it costs more. Under **Reviewer model** you can choose a bigger model than the one that makes the draft. The reviewer is the same client in a new conversation. It gets the brief, the review checks, the inputs, measurements and still pictures of the draft, but not the scripts or notes of the agent that made it. If it finds problems, the maker gets the findings, corrects the draft once, and a new reviewer looks again.

- One job can then take up to four agent runs: make, review, correct and review again. They count as one job in **Maximum new jobs**. Tokens and cost include all four, also for the session threshold.
- If problems remain, or a review cannot finish, Hoard keeps the draft, marks it as failed and pauses the range. You can still pick it and override the review. A passed review never replaces your pick or a measurement.
- It applies to runs that Hoard starts from the gate, also with `launch=true`. Work done in a paired chat, the Ask agent form and saved scripts have no second agent.
- The reviewer sees GLB models and pictures. It does not see motion, clips or JPEG textures. A clip on such a gate always waits for you.
- A paired chat can turn it on or off with `gate_command`, but not choose the model. `get_run` has the result. A job can be `ready` with a failed review.
- Findings stay within the gate. They never reopen an earlier gate.

**Stop** ends active work and keeps the last saved files. Direct runs check the working folders periodically and again on stop. Hoard retains supported artifacts and build scripts within size limits. An interrupted write, work still in memory or a file outside the monitored folders can be missing. A paired agent needs to call `save_checkpoint` on complete files while it works. Stopping a paired job closes its submission in Hoard. The client must stop any external work too.

- **Review draft** opens an unfinished candidate. Checkpointing never selects a draft. Edit the candidate or update the board, then choose **Resume** and add directions. The original source stays available.
- **Resume** between gates can change the remaining selection and job budget. New gates require explicit selection. Assigned chat ranges retain their original scope. A resumed interrupted job starts a new attempt from saved files and can incur charges.
- **Start over** makes another attempt without the checkpoint. If no file has been saved yet, this is the available action. **Dismiss** hides the stopped item from the board.
- In the paired chat, use `get_run` with the job ID to see progress and usage. Call `stop_run` for your claimed job. To continue a single gate, send a new `gate_command` with a new request ID, the latest board revision and `resume_from` set to the stopped job ID. Use the same bridge, board, gate, part selection and connection.

## Small changes

Choose **Alternate → Limit edits to named parts**, or send a single-gate MCP request with `card`, `revision_id`, `note` and `only_parts` such as `["Neck"]`. The first file is the full reference. Edit the second file, `selection.glb`, and keep the exact names. Hoard assembles the selected nodes with the untouched original nodes locally. Leave the selection empty for rigged models, animation, hierarchies, unsupported extensions, additions or renames. Check the assembled boundaries and shared textures before picking.

## Comparing cost

Open **Tokens → Save report** for a run. It includes each attempt, cache reads and the USD amount when a provider reports it. Missing measurements stay unknown. Reported elapsed seconds include queue time and can include sleep. Do not mix those timings with manually measured awake time.

For a matched comparison, randomly alternate which side goes first. Use an identical starting file, brief, model, tool access and pricing. Keep all retries on each side. Have reviewers score geometry and texture separately from 1 to 5 with the source hidden. Record whether the result met the brief and whether unrelated parts stayed unchanged. Repeat across multiple trial IDs.

Run `python3 tools/benchmark.py trials.json`. Use a JSON array with one record per side per trial. Copy each report's attempts array, or supply consistent list-price amounts for **all** attempts on both sides. This illustrative pair uses synthetic numbers.

```json
[
  {"case":"neck","trial":"1","source":"same-file-digest","brief":"Shorten the neck","model":"example","pricing":"list",
   "side":"hoard","accepted":true,"untouched":true,"geometry":4,"texture":3,
   "attempts":[{"providerUSD":0.2,"elapsedSeconds":10},{"providerUSD":0.4,"elapsedSeconds":20}]},
  {"case":"neck","trial":"1","source":"same-file-digest","brief":"Shorten the neck","model":"example","pricing":"list",
   "side":"one-shot","accepted":true,"untouched":true,"geometry":4,"texture":3,
   "attempts":[{"providerUSD":0.6,"elapsedSeconds":30}]}
]
```

A negative median paired cost difference favors Hoard. Cost per accepted result includes all attempts in the numerator. The denominator counts accepted results that preserved unrelated parts. Check both quality scores and the acceptance rate alongside cost.
