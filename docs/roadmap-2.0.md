# Hoard 2.0 roadmap

Hoard needs to understand what an asset is, where it came from, which version you are looking at and where it is used. The live 3D canvas, visual branching and the Blender and Unreal integrations all build on that.

| Release | Deliverable | Status |
| --- | --- | --- |
| 1.15 | Architecture refactoring and asset identities | In progress |
| 1.16 | Interactive 3D storyboard cards | Planned |
| 1.17 | 3D Focus, measurements and cameras | Planned |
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
