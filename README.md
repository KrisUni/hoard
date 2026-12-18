# Hoard Storyboard

A local workspace for game art direction. Requires Python 3.11+ and a modern browser. Three.js is bundled for offline use. The animation viewer requires WebGL. Blender on PATH enables the optional bridge generator. FFmpeg or vipsthumbnail helps with large previews.

## Try it

From the extracted hoard-canvas-1.3 directory run

```bash
python3 -I start_vertical.py
```

This launches the demo on a free port and opens its address in your browser. If a tab does not open, use the URL printed in the terminal. Check for **Canvas 1.3** beside the board name on desktop or in the browser tab title. Close old Hoard tabs and stop old servers with Ctrl+C before working on the same board. The previous address on port 8765 may still serve an older copy.

A separately extracted demo has its own workspace. To reopen a previous demo, use the Workspace path printed by that earlier server, after stopping it.

```bash
python3 -I start_vertical.py --demo --workspace "/path/to/previous/workspace"
```

For a real project use `python3 -I start_vertical.py ~/Projects/MyGame`. Keep your previous project and workspace paths to continue with the same data. The ordinary `server.py` entry point remains available for a fixed port.

1. Move the Archtree concepts, add a note and choose a draft. Click **Open whitebox** and confirm the direction. Whitebox opens below Concept, across a dotted divider. Scroll back up to see the concepts at any time. Approval spends no credits and runs no tools.
2. Open **Ask agent**. Choose **Blender whitebox**, set dimensions and queue drafts. The fixed crossing recipe uses the dimensions. It retains the text as a brief and does not infer a 3D model from art. You can also import your own draft.
3. Add a result to the board. Compare alternatives, choose one and complete the checks before moving on. Use the board menu to start another board. Material, animation and VFX workflows support human review and external creation.
4. Use **Library** to rename, tag, group, reorder, archive or restore. One asset can belong to several collections. Changing a card caption affects that placement only.

![Two real Blender drafts with matching overview and profile views](docs/whiteboxes.jpg)

The release ZIP includes these editable examples in examples/whiteboxes. The demo concepts in web/storyboard-art are project artwork. Review before redistributing. See web/vendor/LICENSE for Three.js.

## Edit a board without losing an approval

Each unlocked stage is a separate, unbounded canvas in a vertical storyboard. Click a card to select it. **Choose** sets the preferred draft. Approval saves a specific revision and opens the next phase. Stage decisions remain in history even if you remove their cards.

| Task | Gesture |
| --- | --- |
| Move between unlocked phases | Scroll vertically or open **Overview** and pick a stage. Collapse an approved stage with its chevron. |
| Pan and zoom | Drag blank space or hold Space and drag. Ctrl or Cmd + wheel zooms around the pointer. F fits the stage. Zoom out past the minimum or use Shift + 1 for the full history. |
| Edit one item | Select and drag its corners to resize. Hold Shift to maintain proportions. Double-click for details or select **Add revision** to replace its contents as a draft. |
| Select several | Shift + click or Shift + drag a box. Choose **Frame** or Ctrl/Cmd + G to name the group. Drag the label to move all members. The × on the label ungroups them. |
| Connect an input to an output | Select a card, choose **Arrow**, then click another card in the same stage. Click the line and press Delete to remove it. Arrows are visual and do not bypass approvals. |
| Draw | Select an image or image preview and choose **Draw**. Saving stores an editable overlay in a new revision. It leaves the source bytes untouched. Agent file attachments contain the original image, so describe important annotations in the brief. |
| Paste and annotate | Paste an image with Ctrl/Cmd + V. N creates a note. |
| Explore another direction | Choose **Duplicate branch** in the board menu or Overview. This copies all phases and nested boards, including pins and approval history. Source files remain shared. Agent jobs are not run or duplicated. |
| Recover a decision | In Overview, inspect an approval thumbnail. Open the phase and use Stage settings → Decision history to restore a valid earlier approval. |

For example, after a Whitebox and Build approval, draw a new doorway on the preferred Concept. The approved version stays pinned until you approve the new draft. Approving the change flags dependent decisions for review, keeps the later drafts and requires fresh checks. Rearranging, grouping and resizing cards never require reapproval. Stages that were already open remain editable while review is pending. A missing or outdated preceding decision blocks new approvals. The checks are enforced by the local storyboard interface.

### Upgrade from Vertical 1.2

Stop the old server first. Existing boards load directly. For the demo, use the same explicit workspace path as before when running from a new folder. Alternatively, apply the included release's separate incremental patch from inside an unmodified 1.2 directory with `git apply --check /path/to/Hoard-1.2-to-1.3.patch` followed by `git apply /path/to/Hoard-1.2-to-1.3.patch`. Install the full ZIP or apply the patch once. The ZIP already contains the changes.

## Open your project

```bash
python3 -I server.py ~/Projects/MyGame
# Or specify a config and a private workspace outside all sources
python3 -I server.py --config ~/Projects/MyGame/library.toml --workspace ~/.local/share/hoard/mygame
```

Use examples/library.toml to configure additional packs. Hoard scans the chosen roots. It stores a virtual catalogue and drafts separately, by default under $XDG_DATA_HOME/hoard or ~/.local/share/hoard keyed by project directory. Keep the path printed at startup. Use a distinct workspace per project. If you move a project, pass the old workspace explicitly and review offline links.

The server copies recognized legacy metadata once. Pending actions go into quarantine. Legacy move and delete endpoints and bundled executors are disabled. Stop any previous version separately. Scanned assets remain in place. Local uploads and eligible approvals retain deduplicated bytes up to 100 MiB per file. Larger and unsupported sources, including Unreal packages, may retain only a digest and preview. Back up your game separately.

## Agents and review

Save a brief to copy it manually or use the job-specific MCP settings in the drawer with Claude Code, Codex or Antigravity. Configure the client yourself, keep the server running and protect the job key. The bridge exposes one job and limits shared files to 16 MiB each. External clients need their own filesystem and command restrictions. Use a trusted local machine and isolate clients from your game. Hoard does not launch paid AI services.

Review files opens local JSON reports. See [isolated review instructions](review_tools/README.md) for Blender inspection, experimental Unreal capture and preparing changes in an independent Git clone. Board approval never writes to the live game. Unreal editor integration and external client configurations need verification on your setup.

## Backup and tests

Stop the server and workers first. Restore to a new directory and use --workspace to open it.

```bash
python3 workspace_backup.py --workspace ~/.local/share/hoard/mygame export backup.zip
python3 workspace_backup.py --workspace ~/.local/share/hoard/restored restore backup.zip
python3 -m unittest discover -s tests -q
# Optional DOM checks with recent Node and linkedom installed
node tests/test-branches.mjs
node tests/test-shapes.mjs
node tests/test-board.mjs
node tests/test-library.mjs
```
