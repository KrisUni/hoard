# Hoard 2.0 roadmap

Hoard needs to understand what an asset is, where it came from, which version you are looking at and where it is used. The live 3D canvas, visual branching and the Blender and Unreal integrations all build on that.

| Release | Deliverable | Status |
| --- | --- | --- |
| 1.15 | Architecture refactoring and asset identities | In progress |
| 1.16 | Interactive 3D storyboard cards | Done, LOD pending |
| 1.17 | 3D Focus, measurements and cameras | In progress |
| 1.18 | Spatial annotations and transform drafts | Planned, first major milestone |
| 1.19 | Object and phase branching | Planned |
| 1.20 | Revision timeline and comparison | Planned |
| 1.21 | Selective merging and dependency validation | Planned |
| 1.22 | Blender extension and export | Planned |
| 1.23 | Bidirectional Blender editing | Planned |
| 1.24 | Unreal read-only integration | Planned |
| 1.25 | Unreal camera capture and QA | Planned |
| 1.26 | Staged application and recovery | Planned |
| 2.0 | Integration testing, optimization and polish | Planned |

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

Still to do for 1.15

- Incremental backups. Whole-workspace export already includes the registry because it lives in the same database.
- Locked state for assets, and editing representations and dependencies in the interface.

## 1.16 interactive 3D cards

Done so far

- `web/live3d.js` holds one shared WebGL renderer, scene and orbit camera (Three.js r160, vendored). It renders on demand and loads only the first time a model is explored. The three most recent GLBs stay in an LRU cache and evicted models release their geometry and textures.
- A card whose revision has a ready generated GLB, or is itself a `.glb` draft, shows a **3D** chip. Double-click or Enter mounts the live view inside the card. The active card gets a mint border. Left drag orbits, middle or right drag pans, scroll zooms, F frames and Escape or Done returns to the board with the card still selected. Other cards keep their static thumbnails.
- The view leaves on its own when the card is removed, its revision changes, the board changes or the map opens. Load failures keep the thumbnail and say so.
- The readout gives triangles and width × depth × height in metres. It matches Blender's Z-up report.
- `tests/test-live3d.mjs` covers the interaction with a stand-in 3D module.

Still to do for 1.16

- LOD for heavy models and pausing the live view when the card scrolls out of sight.

## 1.17 3D Focus, measurements and cameras

Done so far

- `web/focus3d.js`: 3D Focus opens from the three dots on a 3D card, the live card's **Focus** button or card Details. It shares the WebGL renderer and model cache with live cards (`sharedEngine()` in `web/live3d.js`; models in use are never evicted). It works on a copy of the model's materials and never edits the model, card or approvals.
- Tools: Select (object name, triangles, size, origin, materials, object list with hide), Measure (two points, vertex snapping, distance, horizontal and height), Section (X, Y or Z clipping with flip), Camera and Compare.
- Spatial QA overlays: 1 m grid, bounds with W × D × H labels, object origins in Blender colours, a 1.8 m human, a sizable player capsule (kept in browser storage), and wireframe, face orientation and walkable-slope shading. Figures can be placed on the model.
- Board cameras (`board.cameras` in the storyboard document): Z-up metres, position, quaternion (w, x, y, z), XYZ Euler degrees, lens on a 36 mm sensor with Auto fit, field of view, aspect, projection, orthographic scale, orbit target and an optional concept-art reference. The camera frame (gate) shows the saved aspect. A reference image sets the aspect and overlays the frame for matching. Saving, renaming and deleting go through the board's undo. Checked against Blender 4.0: the saved Euler angles and framing match.
- `web/coords.js` holds the convention (glTF Y-up to Hoard Z-up, quaternions, lens and FOV, orthographic scale, gate) and is tested in `tests/test-coords.mjs` against known Blender values.
- Compare with other revisions of the card, models in other phases or concept art: slider, side by side, overlay with opacity, difference (mint only in A, coral only in B) and A/B with X. **Phases from this camera** renders each phase's approved or chosen model from a saved camera next to the concept art.
- Blender's numpad views: 1 front, 3 right, 7 top, 5 perspective or orthographic, 0 the selected camera.
- Tests: `tests/test-coords.mjs`, 3D Focus wiring in `tests/test-live3d.mjs`, and the optional browser check `tests/browser-focus3d.mjs`.

Still to do for 1.17

- Export and import cameras for Blender (arrives with the 1.22 extension) and Unreal (1.24). The stored values already follow their conventions.
- Persisting measurements. They last for the Focus session today. Spatial annotations that persist arrive with 1.18.
- Camera roll. Orbit controls keep the horizon level, so a camera imported with roll loses it when moved.

Planned for 1.18 in the same view: Move, Rotate and Scale as transform drafts, Draw and Pin annotations, Mask, and Ask Agent with the selected object, transforms, annotated camera view and notes.
