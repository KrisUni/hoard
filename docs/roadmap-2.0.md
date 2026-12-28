# Hoard 2.0 roadmap

Hoard needs to understand what an asset is, where it came from, which version you are looking at and where it is used. The live 3D canvas, visual branching and the Blender and Unreal integrations all build on that.

| Release | Deliverable | Status |
| --- | --- | --- |
| 1.15 | Architecture refactoring and asset identities | Implemented · pending Arch Linux verification |
| 1.16 | Interactive 3D storyboard cards | Done, LOD pending |
| 1.17 | 3D Focus, measurements and cameras | In progress |
| 1.18 | Spatial annotations and transform drafts | In progress, first major milestone |
| 1.19 | Object and phase branching | In progress · stabilization released as 1.19.1 |
| 1.20 | Revision timeline and comparison | In progress |
| 1.21 | Selective merging and dependency validation | Done |
| 1.22 | Blender extension and export | Usable, pending real Blender UI verification |
| 1.23 | Bidirectional Blender editing | Usable, pending real Blender UI verification |
| 1.24 | Unreal read-only integration | Usable, pending real Unreal Editor verification |
| 1.25 | Unreal camera capture and QA | Usable, pending real Unreal Editor verification |
| 1.26 | Staged application and recovery | Usable, pending real Blender UI and Unreal Editor verification |
| 2.0 | Integration testing, optimization and polish | In progress, continues in 2.1 |
| 2.1 | Storyboard refactor: separate owners for saving, undo, agent runs, camera, gestures and rendering | Done |

## Design principles

1. Existing approvals cannot silently change.
2. No AI agent can approve its own work.
3. No live project modification without explicit application.
4. Every generated result enters as a draft.
5. Every supported application operation has a recovery strategy.
6. Existing Hoard workspaces remain usable.
7. The canvas remains responsive with large projects.
8. The dark minimalist visual identity stays consistent.
9. Advanced controls appear contextually.
10. Blender and Unreal remain usable independently of Hoard.

## 1.15 foundation

Done so far

- `registry.py` keeps permanent asset identities in the workspace SQLite database: assets, placements (card on a board phase), per-asset revision numbers, representations and dependencies. Schema steps are versioned with `PRAGMA user_version`. A newer schema refuses to open in an older Hoard.
- The registry follows the storyboard document. It is reconciled on server start, which migrates existing workspaces, and after every board save. It never writes to the board document, approvals or source files.
- Identities carry over only on unambiguous evidence: the same card on the same board, including a move to another phase, or the same card on a board duplicated from it. `forkBranch` records `forkedFrom` for this. A shared name, caption or digest never merges assets.
- Approval state per placement and per asset: approved, changes pending, needs review (a pinned input changed) or draft. Unplaced assets keep their history.
- Representations are derived from revisions (concept art, image, Blender source, source mesh, GLB preview, Unreal, capture and so on) or attached explicitly (`blender_object`, Unreal path).
- Dependencies are derived from approval pins, draft inputs and parent boards, or attached explicitly.
- Local API: `GET /api/assets`, `GET /api/assets?board=&stage=&card=`, `GET /api/assets/<id>`, `POST /api/assets/<id>` (name, type), `POST /api/assets/<id>/representations`, `POST /api/assets/<id>/representations/<rid>/remove`, `POST /api/assets/<id>/dependencies[/remove]`.
- Card Details shows the asset identity and can rename the asset.
- `previews.py` and `preview_script.py` generate content-addressed 3D previews: a GLB (the source itself for GLB), a 16:9 thumbnail, front, side and top orthographic views and a report (triangles, vertices, Z-up bounds, objects, materials). Each preview runs in a private copy with Blender `--factory-startup --disable-autoexec`, one at a time, behind the same worker lock as local jobs. Cards show thumbnails, and Details shows stats, views, a GLB link and Retry. Routes: `GET /api/previews`, `GET /api/previews/<digest>`, `POST /api/previews/<digest>/retry`. Asset detail includes `preview` per revision.
- Library → **Hoard assets** (`web/assets.js`): filters by type, phase and state, search, sort by recent change, name or attention. Details list placements with Open on board, representations, dependencies both ways, recent revisions and the 3D preview, and offer rename and type changes. List thumbnails come from the revision image, the generated 3D thumbnail or the catalogue thumbnail (schema step 3 stores each revision's card image).

### 1.15 follow-up on Canvas 1.19

- Incremental backups use `workspace_backup.py snapshot` with a separate store. A verified inventory for each restore point reuses unchanged objects. Stop the server and workers first. ZIP export and restore remain available.
- Schema 4 retains removed placements for identity recovery on undo. Schema 5 adds persistent locks. Schema 7 gives boards from before gates a gate for each phase (`classic_boards.py`). Back up before upgrading. Use a pre-upgrade restore point to return to a previous build.
- **Lock asset** and **Unlock asset** use `POST /api/assets/<id>/lock` with a boolean `locked`. Unlock also requires the asset name in `confirm`. Board saves reconcile and check locked placements in one transaction. Rejected edits return HTTP 423. Agents can still produce independent drafts.
- The asset browser edits manual references in place through `POST /api/assets/<id>/representations/<rid>`. Generated and revision-derived links remain read-only.
- Dependency edits show downstream impact. The server rejects new manual cycles across both explicit and derived edges. Approval-derived inputs survive manual removal. Merge-time validation arrived with 1.21.

### 1.15–1.19 stabilization (released as 1.19.1)

Fixes from an external review of 1.19 and two reported canvas issues. Each has a regression test.

- **Canvas input.** A mostly vertical or horizontal trackpad scroll keeps its axis until a short pause; diagonal pans and real turns stay free (`web/camera.js`). Pinch zoom follows deltas faster and continuously, a Ctrl + wheel notch is one 1.4× step, and +/− zoom 1.5× with a 140 ms eased animation that respects reduced motion. `tests/test-camera.mjs`, `tests/browser-camera.mjs`.
- **1.15.5 identity.** Verified through the UI: rename the shared bridge, remove its original card, save, undo, restart; both placements keep the original asset, name, links and history, and a plain duplicate gets a new asset. `tests/browser-identity.mjs`.
- **1.17.1 approval labels.** Compare options, the phase sheet and the Focus subtitle name the revision and whether that exact revision is approved. An approved revision missing from its card comes from the approval snapshot, else shows "Approved revision unavailable".
- **1.17.2 picking.** Picking follows what is drawn under the pointer in slider, side by side, A/B and overlay. Measurements can use B and record it (`against`); notes, drawings, masks and changes cannot touch B. Snapping and the cursor use the correct half in side by side.
- **1.17.3 walkable slope.** World-space geometric face normals from position derivatives: exact under non-uniform scale and independent of vertex normals and camera; labelled a geometry estimate. Orthographic standard views now fit the whole model.
- **1.18.1 unsaved work.** Close, Esc, Details and Ask Agent share one guard; closing during a save waits; edits made during a save stay dirty. Reviews and cameras are reported saved only once the server accepts the board (`persisted()`); a retry after a failed save reuses the revision already on the board. The page warns before unloading unsaved work.
- **1.18.2 agent handoff.** A `hoard-spatial-review-v1` JSON attachment (role `spatial-data`) carries every transform, exact stroke points, masks, measurements and the camera; validated before upload and re-read after. The readable brief has no JSON and at most 40 rows per section. The model and annotated view must be shareable or the job is refused before queuing. The editor enforces every limit. The server stores JSON only as shared data, never as a draft result.
- **1.18.3 proposals in compare.** B and the phase sheet apply each revision's saved transforms.
- **1.19.1 lane isolation.** Agent context and approval snapshots take only the lane's notes plus notes marked global. Each job stores a `route` (lane, source card and revision, note ids); results return to that lane after renames, collapses, retries and restarts, and a discarded lane asks for a destination.
- Bridge keys never start with `-`, and copied MCP configurations use `--key=<key>`.

Still to verify on the Arch Linux target machine: the Archtree regression cases, Firefox, real trackpad feel (scroll lock and pinch speed), and the 16 MiB per-file limit with real assets.

## 1.16 interactive 3D cards

Done so far

- `web/live3d.js` holds one shared WebGL renderer, scene and orbit camera (Three.js r160, vendored). It renders on demand and loads only the first time a model is explored. The three most recent GLBs stay in an LRU cache and evicted models release their geometry and textures.
- A card whose revision has a ready generated GLB, or is itself a `.glb` draft, shows a **3D** chip. Double-click or Enter mounts the live view inside the card. The active card gets a mint border. Left drag orbits, middle or right drag pans, scroll zooms, F frames and Escape or Done returns to the board with the card still selected. Other cards keep their static thumbnails.
- The view leaves on its own when the card is removed, its revision changes, the board changes or the map opens. Load failures keep the thumbnail and say so.
- The readout gives triangles and width × depth × height in metres. It matches Blender's Z-up report.
- `tests/test-live3d.mjs` covers the interaction with a stand-in 3D module.
- Changed after 1.26: double-click and Enter open 3D Focus directly. The live view inside the card and the three dots are gone.

Still to do for 1.16

- LOD for heavy models and pausing the live view when the card scrolls out of sight.

## 1.17 3D Focus, measurements and cameras

Done so far

- `web/focus3d.js`: 3D Focus opens from a double-click or Enter on a 3D card, or from card Details. It uses the WebGL renderer and model cache in `web/live3d.js` (`sharedEngine()`; models in use are never evicted). It works on a copy of the model's materials and never edits the model, card or approvals.
- Tools: Select (object name, triangles, size, origin, materials, object list with hide), Measure (two points, vertex snapping, distance, horizontal and height), Section (X, Y or Z clipping with flip), Camera and Compare.
- Changed 28 December 2026: Select's sidebar shows the parts as pictures instead of a list, or as a row under the model in a narrow window. Its actions sit beside the part, and the numbers are folded behind an arrow there. Parts are grouped by the first word of their names (`web/part-groups.js`). The selection is outlined (`web/outline3d.js`). View settings open from the footer.
- Spatial QA overlays: 1 m grid, bounds with W × D × H labels, object origins in Blender colours, a 1.8 m human, a sizable player capsule (kept in browser storage), and wireframe, face orientation and walkable-slope shading. Figures can be placed on the model.
- Board cameras (`board.cameras` in the storyboard document): Z-up metres, position, quaternion (w, x, y, z), XYZ Euler degrees, lens on a 36 mm sensor with Auto fit, field of view, aspect, projection, orthographic scale, orbit target and an optional concept-art reference. The camera frame (gate) shows the saved aspect. A reference image sets the aspect and overlays the frame for matching. Saving, renaming and deleting go through the board's undo. Checked against Blender 4.0: the saved Euler angles and framing match.
- `web/coords.js` holds the convention (glTF Y-up to Hoard Z-up, quaternions, lens and FOV, orthographic scale, gate) and is tested in `tests/test-coords.mjs` against known Blender values.
- Compare with other revisions of the card, models in other phases or concept art: slider, side by side, overlay with opacity, difference (mint only in A, coral only in B) and A/B with B (X until 1.18). **Phases from this camera** renders each phase's approved or chosen model from a saved camera next to the concept art.
- Blender's numpad views: 1 front, 3 right, 7 top, 5 perspective or orthographic, 0 the selected camera.
- Tests: `tests/test-coords.mjs`, 3D Focus wiring in `tests/test-live3d.mjs`, and the optional browser check `tests/browser-focus3d.mjs`.

Still to do for 1.17

- Cameras for Unreal: import done in 1.24 (From Unreal in 3D Focus), export as values to copy (In Unreal) in 1.24 and as CineCameraActors (Get board cameras) in 1.25. Blender: done in 1.22 (Get board cameras, Send selected cameras).
- Camera roll. Orbit controls keep the horizon level, so a camera imported with roll loses it when moved.

Measurements persist with the 1.18 review.

## 1.18 spatial annotations and transform drafts

Done so far

- Move (G), Rotate (R) and Scale (S) in 3D Focus with handles coloured as in Blender (`TransformControls`, vendored from Three.js r160), world or local axes, snapping (0.1 m, 15°, 0.1) and typed world values in Z-up metres and XYZ Euler degrees. **Show originals** draws wireframes where changed objects started, and **Proposed changes** describes each change in words. The model file and the cached model are never changed.
- Objects are identified by glTF node index (stamped at load from the loader's associations) and the original Blender name (`userData.name`; Three.js sanitizes `name`).
- Draw (D) with screen-width lines on the surface (`Line2`, vendored), Pin note (P) with numbered markers that dim when hidden, and Mask (M) as spheres with Modify, Preserve or Remove intent and the objects they touch.
- Undo and redo across transforms, notes, drawings, masks and measurements. Closing with unsaved changes asks first.
- **Save revision** adds a new draft revision with the same model file and a `spatial3d` record: version, Z-up axes, metres, transforms (`node`, `object`, `original` and `proposed`, each with location, rotation as w, x, y, z, Euler degrees and scale), pins, strokes, masks, measurements, the review camera and an annotated view PNG of the camera frame in drafts. Earlier revisions and approvals are untouched. `web/spatial3d.js` validates the record, summarizes it and writes the agent brief.
- **Ask Agent** saves, then opens the agent with a readable brief in the shared context, the complete review as a separate JSON attachment, the original model, the annotated view and the inherited reference such as approved concept art.
- Checked against Blender 4.0: a saved proposal and review camera recreated in Blender give the same picture as the annotated view.
- Tests: `tests/test-spatial3d.mjs`, object transforms in `tests/test-coords.mjs`, the storyboard side in `tests/test-live3d.mjs` and the whole flow in `tests/browser-focus3d.mjs`.

Still to do for 1.18

- Applying a proposal back to the Blender source: done in 1.23 (Apply proposal and Restore in the extension).
- Annotations that follow an object when it is moved. They stay in world space today.

## 1.19 object and phase branching

Done so far

- An alternative is a tracked branch inside one phase. `frame.branches` holds the lanes (`id`, `letter`, `name`, `kind` object or phase, `from` source cards, `parent` lane, `created`, `collapsed`), `frame.mainName` names the main direction and cards carry `branch` and `alternativeOf`. Cards without a lane are the main direction. `web/alternatives.js` holds the rules and markup.
- Ctrl/Cmd + D on a selection asks Duplicate or **Create alternative** (the default). **Alternative layout** with nothing selected branches the whole main direction. Copies take the card's frames, arrows among copied objects and pinned notes, and start a new revision whose parent is the source revision (`branchedFrom`). A duplicate records `copiedFrom` instead and is a new asset.
- Lanes are drawn behind the cards: the main direction solid with a mint accent, alternatives dashed to the right. Each lane can be dragged by its header, made the main direction, collapsed into a stack, renamed or discarded with undo. Picks and approvals are never changed; a lane holding either cannot be discarded.
- The registry gives an alternative the asset of the card it came from (chains included, in any card order) and numbers revisions sources first. Each placement reports its `branch` and each asset its `activeBranch`, read from the board document. The separate 1.15 follow-up requires registry schema 5.
- Details, the agent context and the asset browser name the direction.
- Tests: `tests/test-alternatives.mjs`, `tests/test-storyboard-alternatives.mjs`, the registry case in `tests/test_registry.py` and `tests/browser-alternatives.mjs`.

Still to do for 1.19

- Alternatives across phases: an alternative of an approved whitebox that carries through Build. Each phase branches on its own today.
- After **Make main** the main lane can sit on the right, because cards keep their positions.
- 1.19.5, decided: **Make main** keeps promoting the whole lane and will show which cards it moves before it does. Replacing a single object belongs to 1.21.
- 1.19.2, decided: an approved whitebox alternative reaches Build only through an explicit **Carry to Build**, never automatically.
- Lane discard versus card deletion and dependency protection (1.19.6), and lifecycle tests (1.19.7): done in 1.21.

## 1.20 revision timeline and comparison

Built on data the board already has: revisions with `parent`, `branchedFrom` and `copiedFrom`, agent `jobId`s, `spatial3d` reviews, every approval with its snapshot, and lanes. No new storage and no registry schema step. `web/timeline.js` derives the timeline and never writes to the board.

Done so far

- **Timeline in Details.** Newest first: version, who made it (you or the agent job), when, lane, what changed (new file, 3D review, review cleared, restore, alternative or duplicate origin) and the exact approval state (approved, approved earlier, needs review). Approved revisions no longer on the card appear from their approval snapshot. An alternative shows its source's revisions up to the branch point, through chains of alternatives. **Also in** lists the same object in other lanes.
- **Compare two revisions.** Tick two; models open in 3D Focus with the newer as A, already comparing with B; images open side by side. Both sides carry version, lane and approval. A revision other than the active draft opens read-only (no Save or Ask Agent).
- **Restore as new draft.** A copy of the chosen revision (also from before a branch or from an approval snapshot) goes on top with `restoredRevision`; it drops the agent job and branch origin of the original. Earlier revisions and approvals never change; undo removes it. **Show this version** (formerly Choose) only switches the displayed revision and no longer changes the preferred card.
- **1.19.3 lane compare.** In 3D Focus the same object in the other lanes comes first under **Other lanes**; **Compare** in **Also in** opens A/B between lanes in one click.
- **1.19.4 ancestry.** A copy records only its own origin, so a duplicate of an alternative keeps `copiedFrom` without `branchedFrom`. A note pinned to an earlier revision of a copied card pins the copy's revision with `pin.from` (card, revision, version), shows "from v1 of the source" and stays out of agent context, as on the source.
- **1.19.5 Make main preview.** Make main lists the cards on both sides and waits for confirmation.
- Tests: `tests/test-timeline.mjs`, `tests/test-storyboard-timeline.mjs`, the copy cases in `tests/test-alternatives.mjs`, the Make main confirmation in `tests/test-storyboard-alternatives.mjs` and `tests/browser-alternatives.mjs`, and `tests/browser-timeline.mjs` in Chromium.

Still to do for 1.20

- A cross-phase timeline for an asset (the asset browser lists its recent revisions today).
- Timeline entry points from the asset browser and from 3D Focus itself.
- Agent names on agent revisions (the job id is shown today).


## 1.21 selective merging and dependency validation

Decided with the user: replacing single objects is a per-card swap; the replaced card moves into the alternative's lane (moved aside, never deleted); approvals stay with their card and the pick moves only with an explicit, pre-ticked choice; Carry to Build (1.19.2) stays out of 1.21. Built on lanes, `alternativeOf`, approvals with their pins and `web/timeline.js`. No registry schema step: an alternative shares its asset with its source, so a merge never changes the asset dependency graph or creates a cycle.

Done so far

- `web/merge.js`: `replacePlan` (counterpart in Main through the `alternativeOf` chain, else the same root; one lane at a time), `applyReplace` (swap positions and lanes, pinned notes travel, frames and arrows swap references, optional pick move, a `frame.merges` record), and `mergeImpact` / `mergeBlockers` shared with removal and discard.
- **Replace in Main** from the selection toolbar, card Details and **Use in Main** under **Also in**. The preview lists incoming and outgoing cards and what depends on them: the pick, the active and earlier approvals, later phases approved on the card, child storyboards, running agent jobs and locks.
- Blocks with a reason: a locked asset (checked through `GET /api/assets?board=&stage=&card=`, and the board save still refuses with HTTP 423), a running agent job routed to either card, and an incoming agent draft whose pinned inputs changed.
- The timeline lists **Brought into Main** and **Moved aside** for each card.
- **1.19.6** Removing a card that holds the pick or approval, that a later phase is approved on or that a child storyboard references asks first. Discarding a lane is also refused when a later phase or a child storyboard depends on one of its cards.
- **1.19.7** `tests/browser-merge.mjs` runs the lifecycle in Chromium: branch, replace one object, registry placements, undo and redo, reload, timeline, lock blocker, removal confirmation, Make main and protected discard. Unit cases in `tests/test-merge.mjs` and the dialogs in `tests/test-storyboard-merge.mjs`.

Audit fixes (19 December 2026, after the 1.21 and 1.19/1.20 gap audits)

- **21-A** Stable object identity: alternatives store `object` and each copied revision a `lineage` of branch points. `replacePlan` marks a pair `replace`, `new` (made in the lane, no ancestry) or `choose` (missing or ambiguous ancestry, or two cards claiming one target); `resolvePlan` requires a unique target. The registry also resolves identity through `object`.
- **21-B** `planKey` covers board, phase, lanes, cards, shown revisions, pick and approval; jobs and locks are read again at confirmation; unreadable job status blocks with **Check again**. `server.py` refuses a board save that adds a merge while a queued or working job is routed to one of its cards (HTTP 423, `Jobs.active_sources`, `registry.added_merges`).
- **21-C / 19-A** Results follow `route.card` to its current lane; a missing source asks and keeps the draft in the job. Lane ids come from `frame.laneSeq` and are never reused, also after Make main.
- **21-D** The preview names the shown, approved and pinned versions for both sides, and earlier approvals. Merge lines in the timeline use the stored revision ids.
- **21-E** Make main lists drafts whose inputs changed and needs an explicit review tick; it never approves.
- **21-F** The merge is announced after the save; a refused save (409, 423, offline) takes it back out.
- **21-G** Frames and arrows are reconciled after a swap so each stays inside its lane.
- **19-B** The pick and the active approval cannot be removed. Removal confirms for earlier approvals, downstream pins, child boards and branched alternatives. The registry keeps dependency links through `hoard_removed_cards` and an active approval whose card is gone. Nested ancestry uses `lineage`.
- **19-C** Unpinned global notes are not copied into alternatives.
- **20-A** Timeline, Compare and Restore resolve a UID-linked revision to the bytes retained with its approval; without them, after the source changed, the revision is unverified and cannot be restored.
- **20-B** Snapshot rows are keyed by approval id; Compare and Restore use that exact snapshot; only the active approval reads as approved.
- **20-C** The phase sheet in 3D Focus uses the revision open in Focus.
- **20-D** Person-made revisions (3D review, markup) drop the agent credit; restores record `restoredFrom`.
- **20-E** Asset revisions read **Asset V2**, card versions v2, and the timeline explains the two scopes when an object has several directions.
- Tests: `tests/test-merge.mjs`, `tests/test-storyboard-merge.mjs`, `tests/test-storyboard-history.mjs`, the registry and server cases, and the updated browser suites. No registry schema step.

Finished

- **Merge into any lane.** `replacePlan(frame, ids, target)` takes the destination lane. The dialog has a **Bring into** picker when there is a choice, the toolbar offers **Replace in alternative** from Main, and the merge record stores `target` and `targetName`. The cards it replaces move to the source lane, as with Main.
- **3D Focus uses older files too (20-A).** For an older UID-linked revision, Focus and its Compare list load the model retained with its approval, never the generated preview of today's source. A fingerprint-only revision is not offered.

Carry to Build (1.19.2) stays a 1.19 item: decided, deliberately not part of 1.21.

## 1.22 Blender extension and export

Decided with the user (20 December 2026): pair like agents with a one-time code; what Blender sends reuses the job pipeline as a draft routed to its card and lane; proposals are shown in Blender as separate wireframe copies and applying them stays in 1.23; a `.blend` is matched automatically when it is a card's source and can be linked by hand otherwise. Built on board cameras, `spatial3d` reviews, registry representations and jobs. No SQLite schema change and no registry schema step.

Done so far

- `extension/blender`: a Blender 4.2+ extension (`blender_manifest.toml`, network permission for 127.0.0.1 only). `convert.py` (pure: camera and proposal conversions, pairing code, panel text), `client.py` (pure: urllib to 127.0.0.1 with the pairing token), `scene.py` (the only bpy code: GLB export, cameras, proposal copies) and `ui.py` (preferences, operators, the Hoard sidebar panel). Nothing runs at import; every network call is a button press.
- Pairing: **Connections → Blender → Connect** installs the extension in the user’s Blender with its code filled in, checks that it reaches Hoard and opens Blender (`executors/blender_connect.py`). Blender must be closed first. **Manual setup** gives `hoard:<port>:<token>` and Download extension (`/api/blender/extension.zip`, built from the folder); Unpair revokes the code. Stored in `connections/blender-extension.json`, outside backups. `/api/blender/*` requires the token (`X-Hoard-Token`, HTTP 401 otherwise) on top of the local-only Host and Origin checks.
- `blender_link.py`: `status` (matches the open file as a card's source, through a `blender_source` or `blender_object` link, or by SHA-256 of an uploaded `.blend`), `assets`, `link` (the registry's representation API), `cameras`, `proposals` and `send`. `send` validates the GLB header (16 MiB), recomputes camera Euler angles and field of view, refuses a locked asset (HTTP 423) and creates a ready job of kind `extension` with the card's route (`Jobs.create_extension`, idempotent by request id). It never edits a board.
- Board: **From Blender · N** in the phase header lists pending sends (`web/blender.js`). **Add draft** adds a revision to the routed card with `blender` (job, file, objects) and no `jobId`, so the timeline credits the person and says "Sent from Blender"; a missing card asks for the lane. **Add cameras** merges by id and keeps reference images (`fromBlender`). **Dismiss** marks the job. Undo makes a send pending again. Approvals never change. Agent drawers do not list extension jobs.
- Demo: pairing Blender in Connections makes a stand-in Blender send a draft and a camera.
- Tests: `tests/test_blender_link.py` (server, using the extension's own client), `tests/test_blender_convert.py` (against `web/coords.js` through Node), `tests/test_blender_extension.py` (installs the zip in real Blender 5.2.6 through the `bpy` module and presses every button: link, send, cameras both ways, proposal with drift, clear, wrong code), `tests/test-blender.mjs`, `tests/test-storyboard-blender.mjs` and `tests/browser-blender.mjs` (Chromium: pair in Connections, send with the code, add on the board, timeline, unpair).

Verified only headless

- Checked in Blender 5.2.6 LTS as a Python module, not in the Blender application: the panel's drawing, the preferences page, Install from Disk in the UI and Blender 4.2 to 5.1 are unverified. The extension's GLB export uses the same settings as previews.

Still to do for 1.22

- Verify in the Blender application on 4.2 LTS and the current release.
- Large scenes: sends over 16 MiB are refused; chunked upload if real projects need it.
- Camera roll after editing in Hoard (1.17 item) and render aspect: Blender cameras take the scene's render aspect when sent, and a board camera's aspect is kept as `hoard_aspect` on import without changing the scene.

## 1.23 Bidirectional Blender editing

Decided with the user (20 December 2026): apply on the live objects with Ctrl+Z plus a restore record kept in the `.blend`, not on a copy of the file; objects moved since the review are listed and left alone unless the person ticks a box; the next Send as draft reports the apply (the person still presses Send); review notes are shown in Blender; an optional background refresh. Only object transforms, only in Blender, only on the open file and only on a button press. Built on `spatial3d` reviews, extension jobs and the job's `source`. No SQLite schema change and no registry schema step.

Done so far

- `convert.py` (pure): `describe_change` (the board's wording), `plan_apply` (per object: will apply, moved since the review, not in this file, skipped as animated, driven, constrained or linked, already there), `plan_lines`, `applied_record` and `normalize_applied` (format `hoard-applied-v1`: board, stage, card, review revision and version, by, at, each object's transform before and after, skipped objects), `plan_restore` (an object changed again since the apply is left alone) and `review_annotations` (pins, masks, drawings, measurements).
- `scene.py`: `found_objects` and `_blocked`, `set_world` (world transform, so parented objects keep their parent), the restore records on the scene property `hoard_applied` (newest first, up to 10, saved with the file), and `show_annotations` (pins and masks as sphere empties, drawings and measurements as poly curves, unselectable and unrendered, in "Hoard proposal" and left out of exports).
- `ui.py`: **Apply proposal** (a confirmation dialog listing every object and its status, with "Also apply objects moved since the review"), **Restore before vN**, **Show review** (copies plus notes; it replaces Show proposal), "Your name" in the preferences, the "Will note: applied proposal vN" line above Send as draft, and **Keep up to date** (a `bpy.app.timers` tick every 30 s starts a background thread; the next tick takes its answer; draw code never touches the network).
- Report back: Send as draft carries the newest unsent apply record once. `blender_link.send` validates it (only with a GLB) and keeps it in the job's `source.applied`. `/api/blender/proposals` also lists reviews with notes but no transforms and returns their `annotations`.
- Board: `web/blender.js` (`appliedSummary`, `appliedText`): an added draft records `revision.blender.applied` (review revision and version, card, who, object names). The timeline says "Applied proposal v3 in Blender by Sam" on the draft and, derived from later drafts and with nothing stored on it, "Applied in Blender → v4" on the reviewed revision. The From Blender list names it. Nothing is approved.
- Demo: the stand-in Blender's draft reports that it applied Bridge's latest review.
- Tests: `tests/test_blender_convert.py` (plan, record, restore, annotations), `tests/test_blender_link.py` (annotations, send with an applied record, refusals, a review with only notes), `tests/test_blender_extension.py` in real Blender 5.2.6 (Show review with notes and the export leaving them out, Apply refused for a moved object and then applied with the box ticked, animated and constrained objects named, the applied send once, save and reopen, Restore, the live timer and thread), `tests/test-blender.mjs` (summary and timeline lines) and `tests/browser-blender.mjs` (an applied send in the From Blender list and the timeline).

Verified only headless

- The confirmation dialog (`invoke_props_dialog`), the panel, Ctrl+Z in the application and the live timer firing inside a running Blender are unverified: in the `bpy` module operators run without a window, and the test calls the timer function directly. Blender 4.2 to 5.1 and a `HOARD_BLENDER` executable are unverified too.

Still to do for 1.23

- Verify in the Blender application on 4.2 LTS and the current release, including the dialog title and confirm text (Blender 4.1+ arguments).
- Objects are matched by Blender name; an object renamed since the review is reported as not in this file.

Left for 1.26: plans in several steps, Unreal, other kinds of change (materials, mesh edits, adding or removing objects), trial runs on copies and an application history in Hoard across tools.

## 1.24 Unreal read-only integration

Decided with the user (20 December 2026): read-only means Hoard reads Unreal and never writes to a project. Two ways in, both small: the project's level headers without the editor, and a paired editor script that sends only when a menu item is chosen (no background polling). Board cameras go to Unreal as values to copy; creating actors in Unreal is 1.25. Linking uses registry `unreal` representations: automatic for cards made from the project's Unreal library, by hand with Add link otherwise. No SQLite schema change and no registry schema step.

Done so far

- `uasset.read_references`: the name table of an editor-saved package lists the `/Game` package of every import. A level (`.umap`) and each World Partition actor package (`Content/__ExternalActors__/<level>/…`, matched to the level's `.umap`) give which assets a level places. Reads in chunks past the first megabyte; anything unreadable is None.
- `extension/unreal`: `convert.py` (pure: points, camera and object rotators, lens and filmback, the values and text for a board camera, the status lines, the pairing code), `client.py` (pure: urllib to 127.0.0.1 with the token; the code from `HOARD_PAIRING`, `~/.hoard/unreal-pairing.txt` or `pairing.txt` beside the package), `editor.py` (the only code using the `unreal` module: reads the level, its actors' static and skeletal meshes and Blueprint classes, CineCamera and Camera actors, and the selection; adds the Hoard menu with Status of selection, Send level to Hoard and Check connection) and `init_unreal.py` (adds the menu at editor start, never stops the editor from starting).
- Pairing: Connections → Unreal Engine → Pair editor script, Show code, Unpair, Download editor script (`/api/unreal/extension.zip`, with `pairing.txt` when paired). `connections/unreal-extension.json`, outside backups; a separate token from Blender's.
- `unreal_link.py`: `/api/unreal/hello`, `/api/unreal/status` (the board status of the selected actors' assets, through the Blender link's placement view) and `/api/unreal/level` (validates and keeps the latest send per level, up to 20, in the workspace document `unreal`; converts actor transforms and cameras to Hoard's convention; camera ids `ue-` + a hash of level and actor so a send again updates in place). UI routes `/api/unreal-data/cameras`, `/api/unreal-data/asset/<id>` (linked paths, scanned levels, actors from sends; `?rescan=1`) and `/api/unreal-data/paths` (unlinked `/Game` paths for Add link). The generic workspace route refuses to write `unreal`.
- 3D Focus: **From Unreal** in the Camera tool lists sent cameras not on the board or changed since (`web/unreal.js`); a click looks through one, **Add** or **Update** puts it on the board through the board's undo, keeping the board's name and reference image (`fromUnreal`). **In Unreal** under a board camera shows its Unreal values with **Copy for Unreal** (`coords.unrealCamera`, `unrealCameraText`).
- Library, Hoard assets: **In Unreal** (paths, one line per level with its actors and the first actor's position, **Read the project again**); Add link suggests unlinked `/Game` paths.
- Demo: pairing Unreal in Connections makes a stand-in Unreal send a level with the bridge actor and “Shot 010”.
- Tests: `tests/test_unreal_convert.py` (known rotators for cameras along each axis, pitched and rolled, the FBX object mirror, lens and filmback including Unreal's default 23.76 × 13.365 mm filmback, round trips, and the same values and text as `web/coords.js` through Node; name tables in UE 4.27-style, 5.3-style and 5.6-style headers, a table past 1 MiB, truncated files), `tests/test_unreal_link.py` (a real server over a fixture project: pairing kept apart from Blender's, the zip, the offline scan including World Partition, a level send, status, refusals, the 20-level limit, automatic links from library items, board and project files unchanged; and the editor script installed from the zip and run against `tests/fake_unreal.py`: menu, send, status, check, no code, unsaved level), `tests/test-unreal.mjs`, `tests/test-coords.mjs` and `tests/browser-unreal.mjs` (Chromium: pair, send, add the camera in 3D Focus, its values, In Unreal in the asset browser).

Verified only without Unreal

- No Unreal Editor ran: `editor.py` was exercised against a stand-in `unreal` module written from Unreal 5's Python API, so the menu registration (`ToolMenus`, `add_sub_menu`, `set_string_command`), `EditorDialog.show_message`, the property names (`static_mesh`, `skeletal_mesh_asset`/`skeletal_mesh`, `current_focal_length`, `filmback`, `projection_mode`, `ortho_width`), `get_world_rotation` and `init_unreal.py` through `UE_PYTHONPATH` are unverified in the editor. Target: Unreal 5.3 to 5.7; Unreal 4 is not supported by the script.
- The level headers were read from packages built in the tests to the published `FPackageFileSummary` layout, not from files saved by Unreal. The existing library reader was checked against real packages earlier; the name table and World Partition folder layout are unverified on real projects.
- The rotator and filmback conversions follow `FRotationMatrix` and the CineCamera filmback; they agree with the FBX convention for objects (pitch −Y, yaw −Z, roll X) but were not checked against a camera in the editor.

Still to do for 1.24

- Verify in the Unreal Editor, 5.3 and the current release: the menu, Status of selection, Send level (World Partition and a classic level), a CineCamera round trip (In Unreal values typed in, sent back unchanged) and the level scan on a real project.
- Actors are matched by their meshes and Blueprint class; materials, sublevels and level instances are not followed yet. Unsaved changes in the editor reach Hoard only through Send level.

Left for 1.25: creating camera actors in Unreal from board cameras, captures from Unreal cameras and QA. Left for 1.26: any change applied to a live Unreal project.

## 1.25 Unreal camera capture and QA

Decided with the user (20 December 2026): a capture is requested in Hoard and run in Unreal from the menu, as a job routed to its card; board cameras become CineCameraActors on a menu press with Ctrl+Z and are never saved by Hoard; QA is a report of findings kept with the draft, no automatic verdict and no image scoring; requests come from 3D Focus and from the In game phase. No SQLite schema change and no registry schema step.

Done so far

- Jobs: kind `capture` (`Jobs.create_capture`, `captures`, `capture_step`: claim, result, fail). Queued until Unreal claims it, working while it renders, ready with one PNG and the report. Never assigned to an agent, never claimed by the local worker, not listed in agent drawers; retry is refused (request again), cancel and dismiss work as for other jobs.
- `unreal_link.py`: `POST /api/unreal-data/capture` (board, phase, optional card, 1 to 10 board cameras, an offered size, optional `source` card whose asset is checked; a locked asset refuses; one job per camera). Token routes `GET /api/unreal/captures` (with each camera's Unreal values and the render size from its aspect), `POST /api/unreal/captures/<id>/{claim,result,fail}` and `GET /api/unreal/cameras`.
- `convert.py`: `capture_size`, `pose_drift` (compares view axes, so equivalent rotators agree), `capture_findings` (pose, board camera changed or removed since the request, linked asset placed or not, direct dependencies or missing, and the scene-capture limits) and `capture_lines`.
- `editor.py`: **Run captures** (lists and asks; a transient SceneCapture2D with final colour LDR at the pose and field of view or orthographic width, an RGBA8 sRGB render target exported to a temporary folder, the actor always removed; actors using the card's paths and their asset-registry dependencies; an engine error marks the job failed and goes on) and **Get board cameras** (CineCameraActors tagged `hoard-camera:<board>:<camera>` in `Hoard cameras/<board>`, filmback and focal length set, updated in place, inside one `ScopedEditorTransaction`).
- Board (`web/unreal.js`, `storyboard.js`): **Unreal · N ready / waiting** in the phase header lists requests (Cancel), failures (Dismiss) and images with their findings (Add draft, Dismiss); **Capture in Unreal** in the In game header. An added capture is a revision of kind "Unreal capture" with `unreal` (job, level, engine, camera, findings) and no `jobId`; the timeline reads "Captured in Unreal · level · camera · n to check". Undo puts it back in the list.
- 3D Focus: **Capture in Unreal** for the selected board camera (to In game when that phase is open, otherwise a new card beside the card, checked against the card's asset); **Phases from this camera** adds an In Unreal tile with the newest capture when no phase shows it.
- Demo: with Unreal paired, the stand-in runs a requested capture after a few seconds.
- Tests: `tests/test_unreal_link.py` (request, claim, result, report and findings including drift and a camera changed after the request, refusals, cancel, fail, a locked asset, the Focus routing to In game, board cameras; the editor script's Run captures with Yes and No, a render error, and Get board cameras twice, against `tests/fake_unreal.py`), `tests/test_unreal_convert.py` (sizes, drift), `tests/test-unreal.mjs` and `tests/browser-unreal.mjs` (Chromium: request from Focus, Unreal's result, the list, Add draft, the timeline, a request from In game and its cancel, the phase sheet).

Verified only without Unreal

- No Unreal Editor ran. `SceneCapture2D` (`capture_source`, `fov_angle`, orthographic settings), `RenderingLibrary.create_render_target2d` and `export_render_target` (file name and format), `spawn_actor_from_class` with transient actors, `EditorDialog` Yes/No, `ScopedEditorTransaction` undo, actor tags and folders, and the CineCamera filmback setters were exercised only against the stand-in module written from the Unreal 5 Python API. Target Unreal 5.3 to 5.7.
- Image fidelity: a scene capture differs from the game (auto exposure, some Lumen and post-process behaviour, gameplay). The report says so on every capture.

Still to do for 1.25

- Verify in the Unreal Editor 5.3 and the current release: a capture matching the board camera's framing (perspective and orthographic), the exported PNG, the actor removed and the level not dirtied beyond the editor's own marking, Get board cameras and Ctrl+Z.
- Captures are one still per camera; sequences, Movie Render Queue and gameplay recordings are not covered.

Left for 1.26: staged application to a live Unreal project and recovery.

## 1.26 Staged application and recovery

Decided with the user (20 December 2026): a plan of one to ten saved 3D reviews is staged in Hoard for Blender or Unreal and applied only when someone presses Apply in the tool, after a dry run there; the trial is that dry run plus a live apply with undo and a restore record, not a copy of the file or level; only object transforms; Unreal matches reviewed objects to actors by label; Unreal's restore record is kept in Hoard (on the job), Blender's in the `.blend` as in 1.23; any saved review with proposed transforms can be a step, approved or not, and the plan says which are approved; Blender's 1.23 Apply proposal stays for quick one-review applies. The history lives on the existing jobs (kind `apply`). No SQLite schema change and no registry schema step.

Done so far

- Plans: `apply_link.py` (`POST /api/apply-data/plan` from the board; `GET /api/blender/plans`, `POST /api/blender/plans/<id>/{claim,result,fail,restore}`; `GET /api/unreal/plans`, `GET /api/unreal/applied`, `POST /api/unreal/plans/<id>/{preview,claim,result,fail,restore-preview,restore}`), `Jobs.create_apply`, `applies` and `apply_step`. A plan keeps a copy of each review's transforms, so editing a review later changes nothing staged. Queued until the tool claims it, working while it applies (cancel refused then), ready with the record, failed when nothing was applied. Retry is refused (stage again); cancel and dismiss work. Never assigned to an agent.
- Pure planning in `extension/blender/convert.py`, used by the Blender extension and by Hoard for Unreal: `plan_steps` (each step sees the objects as the earlier steps left them), `plan_step_lines`, `plan_counts`, `plan_record` and `normalize_plan_record` (format `hoard-plan-v1`), `plan_objects` (before the first step, after the last) and `plan_summary`. `extension/unreal/convert.py`: `actor_to_hoard` and `actor_from_hoard` (the FBX mirror, centimetres, rotators).
- Unreal (`editor.py`): **Apply plans** sends the labelled actors' transforms, shows Hoard's dry run, asks again for actors moved since the review, then moves the actors one `ScopedEditorTransaction` per step; an engine error puts that step back and reports where it stopped. Hoard writes the record from the same transforms it planned with. **Restore last apply** puts the newest applied plan of the open level back in one transaction and reports it. Several actors with one label are left alone.
- Blender (`ui.py`): **Plans from Hoard** after Refresh, **Apply plan** (dialog with the dry run and "Also apply objects moved since the review"), a local restore record with the job id, **Restore before plan** (tells Hoard); a record Hoard did not receive is sent on the next Refresh.
- Board (`web/apply.js`, `storyboard.js`, `timeline.js`): **Apply** in the phase header (with "· N waiting"): the plans with a step in the phase and what happened to them, and Stage a plan (reviews from the whole board, Blender or Unreal). The reviewed revision's timeline reads "Applied in Unreal · Harbor by Sam · 2 objects · restore available", derived from the jobs.
- Demo: staging a plan with the stand-in Blender or Unreal paired applies it after a few seconds.
- Tests: `tests/test_apply_link.py` (staging, the snapshot, refusals, cancel, retry, dismiss, the Blender routes and record validation; the editor script against `tests/fake_unreal.py`: menu, No, Yes with two steps and one transaction each, duplicate labels and missing actors, restore, a step failing halfway, actors moved since the review with both answers), `tests/test_blender_extension.py` in Blender 5.2.6 (a plan refused while the object moved, applied, reported, saved, reopened and restored, Hoard told), `tests/test-apply.mjs` and `tests/browser-apply.mjs` (Chromium: stage for Unreal, the tool's dry run, apply and restore through the token routes, the history and the timeline, a Blender plan cancelled and dismissed, an empty plan refused).

Verified only headless and without Unreal

- No Unreal Editor ran: `set_actor_location_and_rotation`, `set_actor_scale3d`, `modify`, `get_actor_label` and `ScopedEditorTransaction` undo per step were exercised against the stand-in module. The object rotator conversion follows the FBX mirror already used for 1.24 actor reads and was checked by round trips, not against an actor in the editor. Target Unreal 5.3 to 5.7.
- Blender ran as the 5.2.6 `bpy` module: the Apply plan dialog, the panel and Ctrl+Z in the application are unverified, as are Blender 4.2 to 5.1.

Still to do for 1.26

- Verify in the Unreal Editor (5.3 and current): Apply plans on a World Partition and a classic level, one Ctrl+Z per step, Restore last apply, attached actors (world transform) and actors in level instances.
- Verify in the Blender application (4.2 LTS and current): the Apply plan dialog and Ctrl+Z.
- Objects are matched by Blender name and Unreal actor label; a renamed object is reported as missing.

Left for 2.0 or later: adding or removing objects, materials and mesh edits, and trial runs on copies of a file or level.
