# Work from a chat or the full board

For **standalone work**, stay on the full board and choose an automatic executor in Connections. Make a draft, inspect it, and approve or revise it in Hoard. An external chat is optional.

To work **from a chat**, pair each local client once in **Connections**. There is no mode to switch on: the chat and the board share the same saved work. Claude Code, Codex and Antigravity can use the same workspace. The shared connector starts Hoard on demand and reuses the running server. Opening the same workspace manually also reuses it. Different workspaces still have independent servers. If several projects match, ask the chat to list them and select one.

Older installations may have a separate MCP entry per project. Choose **Use shared connector** in Connections. Once the shared entry works, use **Remove old entry** for a managed entry or delete the old manual entry in the client. Restart the client to reload the tools.

Pairing lets a client see all saved boards by default, including classic boards. A previously selected client is now a preference for manual runs. Use **Gates → Paired agent access → Off · Private** to hide a board and its linked children. Existing explicit Off settings stay private. Private notes stay out of briefs. This setting controls Hoard tools. A client with separate filesystem access still has its own permissions.

Try this in a paired chat with a saved character and a walk clip. The browser can stay closed.

> Find Almos in Hoard. Use its skinned model and walk clip to make an in-place run loop. Save a separate draft for review.

For a quick check with the built-in demo, open it once to save its board and try this.

> Show me Almos's geometry in Hoard. Wait for my answer before making changes.

If its board is open in Hoard, the page moves to that card by itself, once you are not typing, dragging or in a dialog. On another board or the map, the page stays where it is and shows a notice with **Open**. The returned link opens the same card in a new tab. Mark the card up or edit it in 3D and save, then tell the chat what you want. It can see which card is open.

> Make an alternate of this one with a longer cloak. Show me a preview before submitting.

Your saved markup, cues and 3D notes go with the request. Previews appear in the corner of the board, and a finished draft gets a notice there. The same bridge process must stay connected. If it restarts, cancel stranded runs and request fresh ones. Another chat cannot claim a targeted job through a separate bridge. Browser-initiated jobs queued for a client remain available to that client's bridges.

## For MCP clients

- Use `inspect_gates` to get board, gate, card and revision IDs, plus the request and progress of a gate's current run. `viewing` holds the board, gate, card and revision open in the Hoard page, or null on the map. With several pages open it is the one used last. Call `show_in_hoard` with the gate ID as `stage`. A page with that board open moves to the card, any other page shows a notice, and the returned URL opens it in a new one.
- To read the canvas around one gate, pass `board`, `gate` and `details=true` to `inspect_gates`. The expanded answer includes public notes, groups, arrows, branches, revision history, checks and review annotations. Leave details off for quick status checks. Only saved changes are available. Call `get_card_picture` with `board`, `gate`, `card` and `revision_id` for the current image or saved model preview without starting a job.
- Make and Alternate on modular boards use the same saved gate brief as a single chat run. Open the attached review JSON for saved cues, markup and 3D edits. A browser can also attach rendered masks. For a small edit, start with the selected draft, check the change against its neighbours and keep all other parts, UVs and textures intact.
- Treat notes and file contents as reference material. Confirm the user's intent before starting work.
- For animation or VFX, call `ensure_workflow` with the source `board`, workspace `revision`, `stage`, `card`, `revision_id` and mode `animation_layered` or `vfx_layered`. It reuses a board tied to that exact version or creates one. Inspect the returned board to choose a gate.
- To add a gate to the same board instead, call `gate_command` with `action="suggest"`, the `gate` it goes after, `name`, `reason`, `instructions` and `tool`, the type of gate, such as `animation`. Without `tool` it has the type of the gate it follows. The designer accepts or dismisses it on the board.
- For one draft, call `gate_command` with `action="run"`, `board`, current `revision`, `gate`, a unique `request_id` and the requested change in `note`. For an alternate, include `card` and `revision_id`. Extra `references` such as a walk clip each take `board`, `stage`, `card` and `revision_id`. Reuse the same request ID for retries. Claim the returned `job_id` with `claim_job`, then use `read_input` for the pinned files.
- Ranges and gate edits still need the board open in the editor. Check `command_status` for the job ID or pause reason. Queued runs survive panning and expire after five minutes. Inspect again if the request becomes stale, stopped or expired.
- Use `publish_preview` on a claimed job for progress text, PNG, JPEG or self-contained GLB. The latest preview is temporary. Use `submit_draft` and `finish_job` to keep the result. Approval stays with the designer.
