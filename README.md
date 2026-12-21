# Hoard Storyboard

A local workspace for game art direction. Requires Python 3.11+ and a modern browser. Three.js is bundled for offline use. The animation viewer requires WebGL. Blender on PATH enables the optional bridge generator. FFmpeg or vipsthumbnail helps with large previews.

## Try it

From the extracted hoard-canvas-1.20 directory run

```bash
python3 -I start_vertical.py
```

This launches the demo on a free port and opens its address in your browser. If a tab does not open, use the URL printed in the terminal. Check for **Canvas 1.26** on the map or in the browser tab title. Close old Hoard tabs and stop old servers with Ctrl+C before working on the same board. The previous address on port 8765 may still serve an older copy.

A separately extracted demo has its own workspace. To reopen a previous demo, use the Workspace path printed by that earlier server, after stopping it.

```bash
python3 -I start_vertical.py --demo --workspace "/path/to/previous/workspace"
```

For a real project use `python3 -I start_vertical.py ~/Projects/MyGame`. Keep your previous project and workspace paths to continue with the same data. The ordinary `server.py` entry point remains available for a fixed port.

On a fresh demo map, open **East approach** and click **Fit all** to see a single sheet from Concept through Review. Scroll to move down the sheet, or click a card and press **F** to frame that phase. **Fold to map** folds the sheet back into its named map. If your workspace already contains boards, **Add full demo** adds a separate example and preserves the existing boards.

The first five decisions are illustrative. After Whitebox, Build breaks the crossing into mesh parts, Surface and motion tests stone and lantern light, In game shows a placeholder for gameplay footage, and Review leaves the handoff in draft. Replace the examples and repeat the checks before using them in production.

1. Open **Root causeway** or **Pilgrim’s lift** to start with just Concept. Move a card, add a note and choose a draft. Connect Claude Code once in **Connections**, then click **Open whitebox**. That approves the concept, and Claude makes the whitebox from it, your shared notes and arrows. Whitebox opens below Concept, across a dotted divider. Opening an empty step this way uses your Claude usage. Untick **Generate … now** in an approval to only approve.
2. The draft appears on the board by itself. Edit it in 3D Focus, or use **Revise** to change it and keep your edits, **Redo** for another take beside it, or **Use my own file**. **Cancel** stops a run. See [Steps Claude makes](#steps-claude-makes). The fixed **Blender whitebox** template is under **Stage settings › Custom agent request**.
3. Compare takes, choose one, complete the checks and click **Approve & generate** for the next step. Use **New storyboard** on the map to start another board. Material, animation and VFX workflows support human review and external creation.
4. Use **Library** to rename, tag, group, reorder, archive or restore. One asset can belong to several collections. Changing a card caption affects that placement only.

![Two real Blender drafts with matching overview and profile views](docs/whiteboxes.jpg)

The release ZIP includes these editable examples in examples/whiteboxes. The demo concepts in web/storyboard-art are project artwork. Review before redistributing. See web/vendor/LICENSE for Three.js.

## Edit a board without losing an approval

The storyboard map stacks projects as wide, folded strips. Drag a strip up or down to reorder projects, or focus it and use the arrow keys. You can still add notes and link two projects. Scroll to pan and use Ctrl or Cmd with the wheel to zoom. Click a strip to unfold the editable canvas. Each dotted crease follows the height of that phase, including collapsed sections. The sheet opens directly to your saved zoom. Lower phases continue below the window. Choose **Fit all** to see all phases together. Use the wheel or click to skip the motion. **Fold to map** or Escape returns to the map after any active tool or selection is cleared. The animation respects reduced motion.

Each storyboard shares one camera across all its phases. Dotted creases mark phase boundaries. Click a card to select it. **Choose** sets the preferred draft. Approval saves a specific revision and opens the next phase. Stage decisions remain in history even if you remove their cards.

| Task | Gesture |
| --- | --- |
| Move between unlocked phases | Scroll vertically or open **History** and pick a stage. Click the name of an approved phase on its crease to fold or unfold it. |
| Pan and zoom | Drag blank space or hold Space and drag. A two-finger scroll that is mostly vertical or mostly horizontal stays on that axis until you pause; a diagonal swipe pans freely. Ctrl or Cmd + wheel or a trackpad pinch zooms around the pointer. + and − (keys or buttons) zoom 1.5× per step. F fits the stage. Zoom out to see the route from concept to review. Shift + 1 opens the full history. |
| Edit one item | Select and drag its corners to resize. Hold Shift to maintain proportions. Double-click an image to open Focus. Use **Details** for its revision timeline or **Add revision** for a new draft. |
| Select several | Shift + click or Shift + drag a box. Choose **Frame** or Ctrl/Cmd + G to name the group. Drag the label to move all members. The × on the label ungroups them. |
| Draw an arrow | Drag the round arrow handle on a card, note or frame label to another object in any open phase. Hold near the edge to scroll. You can also click the handle and then the destination, or hold Alt and drag the object. Esc cancels. Select the line and press Delete to remove it. Arrows are visual and do not change approvals. |
| Draw | Select an image or image preview and choose **Draw**. Save the overlay as a revision. The source bytes stay untouched. |
| Paste and annotate | Paste an image with Ctrl/Cmd + V. N creates a note. |
| Try alternatives in a phase | Select a card or frame and press Ctrl/Cmd + D, or choose **Alternative**. See [Alternatives](#alternatives). |
| Explore another direction | Choose **Duplicate branch** in History. This copies all phases and nested boards, including pins and approval history. Source files remain shared. Agent jobs are not run or duplicated. |
| Recover a decision | In History, inspect an approval thumbnail. Open the phase and use Stage settings → Decision history to restore a valid earlier approval. |

For example, after a Whitebox and Build approval, draw a new doorway on the preferred Concept. The approved version stays pinned until you approve the new draft. Approving the change flags dependent decisions for review, keeps the later drafts and requires fresh checks. Rearranging, grouping and resizing cards never require reapproval. Stages that were already open remain editable while review is pending. A missing or outdated preceding decision blocks new approvals. The checks are enforced by the local storyboard interface.

## Alternatives

Branch at three levels. Each keeps the main direction prominent and never changes an approval or the current pick.

| Level | Example | How |
| --- | --- | --- |
| Object | Try three different bridge pillars | Select one card and press Ctrl/Cmd + D. |
| Phase | Explore three different whitebox layouts | Select several cards or a frame, or choose **Alternative layout** with nothing selected to branch everything in the main direction. |
| Storyboard | Explore three approaches to the Archtree | **Duplicate branch** in History copies every phase. |

Ctrl/Cmd + D asks whether to duplicate or to **Create alternative**. Enter creates the alternative. Give it a name or leave it empty for Alternative A, B, C and so on. An alternative opens in its own lane to the right of everything in the phase, with copies of the cards, their frames, the arrows between them and the notes pinned to them. Each copy starts as a new draft revision whose parent is the card's current revision. It keeps the card's asset identity, so the asset browser lists one asset with several directions. A duplicate is a separate new asset that stays in the lane it was made in.

Edit, draw on, revise and approve any alternative independently. The storyboard continues vertically. Alternatives expand horizontally within their phase. Drag a lane's header to move it. Its tools appear on hover:

- **Make main** turns the alternative into the main direction. Hoard first lists the cards that become main and the cards that move to an alternative, and changes nothing until you confirm. The former main direction becomes an alternative with the same letter. Cards keep their positions, revisions and approvals. Make main always swaps whole lanes; to bring in single objects, use **Replace in Main** below.
- **Collapse** folds the lane into a small stack of cards. Click the stack to expand it.
- **Rename** names the lane. The main direction can be renamed too.
- **Discard** removes the lane's cards. Undo brings them back. A lane cannot be discarded while it holds the pick or the approval, or while a later phase is approved on one of its cards or another storyboard references one.

**Details** shows the direction a card belongs to, and **Ask agent** tells the agent which alternative it works on. An agent working on an alternative reads only that lane's shared notes and notes marked **Applies to every direction**; Main's notes stay out of an alternative's job, and the reverse. A new note belongs to the lane of the card it is pinned to. The job remembers its lane, so its drafts return there after a rename, a collapse or a restart, whichever lane you open the drawer from. If the lane has been discarded, Hoard asks where the draft goes. In the asset browser each placement shows its direction, and an asset shows its **Active branch**: the direction of its approved, picked or main placement in its latest phase.

### Replace in Main

Bring single objects from an alternative into the main direction without swapping whole lanes. Select one or more cards in an alternative and choose **Replace in Main** in the toolbar or in card **Details**. **Bring into** at the top of the dialog picks another lane instead, so cards can also move between two alternatives; from Main the toolbar offers **Replace in alternative**. The cards they replace move to the lane the chosen cards came from. From a Main card, **Use in Main** next to a lane under **Also in** does the same for that lane's version.

Each chosen card swaps places with the same object in Main. An alternative remembers which object it is (`object`), even after the card it came from was removed. When Hoard cannot tell for sure, because that origin is missing, Main holds several cards for the object, or two chosen cards would replace the same one, the dialog asks what each card replaces: a Main card, **Add as a separate object**, or **Leave it out**. A card is never quietly added as a second copy. The replaced card moves into the alternative's lane, at the spot the incoming card left: nothing is deleted, and doing the same from the other side swaps it back. A card that exists only in the alternative is added under Main's cards. Notes pinned to a card travel with it, and frames and arrows keep their place in each lane. Undo reverses the whole merge.

Before anything changes, Hoard lists what comes in, what moves aside and what depends on the cards it moves:

- **Approvals stay with their card.** If the replaced card holds the phase's approval, it keeps it in the alternative's lane, and later phases approved on it stay valid until you approve this phase again. The phase then shows **Approval pinned · Draft changed**.
- **The pick moves only with your consent.** When the replaced card is the preferred draft, a ticked box makes the incoming card preferred instead. Untick it to keep the pick where it is.
- **Revisions are named.** Each side shows the version on the card, the version that holds the approval and the versions later phases are pinned to, which can all differ. Earlier approvals are listed too.
- **Blocked, with the reason:** a locked asset, an agent job still working on either card, or an agent draft whose inputs (earlier approvals) changed since it was made. Review that draft first. If Hoard cannot read the job list, the merge waits: **Check again** retries.
- **Checked again on Replace.** The board, lanes, shown revisions, pick, approval, jobs and locks are read again when you confirm. If anything changed, Hoard shows the preview again. The server also refuses to save a merge while an agent job works on one of its cards, so a job started at the last moment cannot slip through. All cards merge together or none do.
- **Saved before it says so.** Hoard announces the merge only once the server has saved it. If the save is refused (another tab, a lock, offline), the merge is taken back out and nothing changes; replace again when ready.

An alternative shares its asset with the card it came from, so a merge never adds or removes assets or dependencies in the registry: the asset browser simply shows the placements in their new directions. The merge is recorded on the phase (`merges`) with the exact revisions, and the timeline shows, for example, **v2 brought into Main** and **v3 moved aside**. No registry schema step.

**Agent drafts follow their source card.** A job remembers the card it was asked about. When its draft arrives, it goes to the lane that card is in now, so a Replace in Main or Make main in the meantime does not send it to the wrong direction. If the card is gone, Hoard asks where the draft goes and keeps it in the job until you choose. New lanes never reuse the id of a discarded lane.

**Removing a card** that holds the pick or the phase's approval is refused until you choose or approve another draft. A card with earlier approvals, that a later phase is approved on, that another storyboard references or that alternatives were branched from asks first and names them. The registry keeps the dependency links of a removed card, and an alternative's history still reaches the original through a removed card in between.

## Revision timeline

**Details** on a card shows its revision timeline, newest first. Each revision says who made it (you, or the agent job), when, in which direction, what it changed (a new file, a 3D review and its proposed transforms, a restore, where an alternative or duplicate came from) and exactly which revision is approved: **Approved** for the active approval, **Approved earlier** for an approval that was later replaced. A revision that is no longer on the card but was approved appears as **Kept with approval**, from the copy stored with that approval. An alternative also lists the revisions of the card it branched from, up to the branch point, and **Also in** names the same object in the other lanes. Merges into and out of Main are listed above the revisions.

- Tick two revisions and choose **Compare selected**. Models open in 3D Focus with the newer revision as A and the other as B, already in Compare; images open side by side. Both sides name their version, direction and approval. When A is not the card's current draft, 3D Focus is read-only: reviews are saved from the current draft.
- **Compare** next to a lane in **Also in** opens this card and that lane's version of the same object as A and B. In 3D Focus, the same object in the other lanes is listed first under **Other lanes**.
- **Show this version** puts an earlier revision back on the card. The preferred card and approvals stay as they are.
- **Older files stay older.** A source linked from the catalogue can change under the same name. An older revision, in the timeline, Compare and 3D Focus, then shows the copy retained with its approval, labelled **retained copy**. If no copy was retained, Hoard says only the fingerprint is kept and refuses to restore it, instead of showing today's file in its place. An approved revision whose inputs changed keeps **needs review** in Compare.
- **Restore as new draft** adds a new revision on top that copies the chosen one, including a revision from before a branch or one kept only with an approval. It records which version it restored. Earlier revisions and approvals never change. Undo removes it.

The timeline reads the board as it is: nothing new is stored apart from `restoredRevision` on a restored draft.

## Art direction in Focus

Open an image using its three dots or double-click it. **Details** still opens the card history. For a model, the editable area is the image preview. No vertices in a 3D file are changed.

1. Choose **Draw** or **Arrow** to mark up the image. Choose **Note** and click a point to attach an instruction. Select any layer to adjust it or drag it to another position.
2. Choose **Mask** and pick an intent. Green preserves, red removes, blue modifies and violet moves. Paint over the desired area. Use the eraser to refine it.
3. For a violet mask, select **Move** and drag the painted area. Adjust rotation and scale, or flip the cutout. The preview shows placement and leaves the original location unfilled. Hold **Original** to compare.
4. Choose **Save revision** to keep an editable draft. **Ask Agent** saves pending edits and opens a brief. Review **Include spatial brief** before submitting. It shares the image used in Focus, an annotated PNG, individual masks as applicable, pinned note text and placement instructions. White pixels indicate selected regions. A moved area has separate source and destination masks.
5. The receiving tool determines how closely it follows a mask. Compare a returned image with the saved source before adding it. Generated drafts never advance the gate.

## Asset identities

Every card with revisions now belongs to a permanent Hoard asset. The asset keeps its identity while you rename it, move its card to another phase, change the card caption, add revisions or remove the card from the board. Open **Details** on a card to see the asset name, type, current and approved revision numbers, production phase and what represents it, such as concept art, a GLB preview, a Blender source or an Unreal reference. **Rename asset** changes the display name only. Card captions, files and approvals stay as they are.

Revision numbers (V1, V2 and so on) belong to the asset and never change. An asset shows one of these states.

| State | Meaning |
| --- | --- |
| Approved | The approved revision is the current one. |
| Draft changes | A newer draft exists. The approved revision stays pinned. |
| Needs review | An input that the approval depended on has changed. |
| Draft | Nothing has been approved for this asset yet. |
| Not on a board | Its card was removed. Its history remains. |

**Duplicate branch** now records which storyboard each copy came from. Cards in the copy keep the identity of the cards they were copied from, so one asset can be followed across alternatives. Boards duplicated before 1.15 keep separate identities. Hoard never merges assets because they share a name, file or digest.

The registry lives in the workspace database beside the boards. It follows each board save and never edits the board, its approvals or any source file. The local API exposes it at `/api/assets` for the Blender extension (1.22) and the Unreal editor script (1.24). You can attach a Blender object or Unreal path to an asset with `POST /api/assets/<id>/representations`.

### Browse assets

Open **Library** and choose **Hoard assets** to see every asset across your storyboards. Filter by type, phase or state, or search by name, board or what represents the asset. **Needs attention** sorts assets that need review and draft changes first. Select an asset to see the boards and phases it appears on, its representations, what it depends on and what uses it, its latest revisions and its 3D preview. **Open on board** opens the storyboard at that phase with the card selected. **Rename asset** and **Change type** edit the asset only. Card captions, files and approvals stay as they are.

### Protect assets and manage their links

Select an asset in **Library → Hoard assets**.

- **Lock asset** protects the asset on every board and in tracked alternatives. Approval status stays independent. You can move and resize its cards, view them or make a separate duplicate. A board save that changes protected content fails as a whole. Undo the blocked edit, or choose **Unlock asset**, type its name and retry the save. The lock is a local editing safeguard. Anyone with workspace API access can submit that confirmation.
- **Add link** records a Blender file and object, a source file, an Unreal path or another reference. **Relink** edits a manual entry in place. **Remove** forgets the link. Revision links are read-only. Hoard does not open or modify files through these controls.
- **Add dependency** searches other assets by name, type, board or ID. The dialog lists direct and indirect dependents and disables choices that would create a cycle. The server checks again on save. Removing a manual link preserves any approval pins, draft inputs and parent-board links.
- Undo after a saved deletion can recover the same asset when its board, card and revision history match. This covers deletions recorded by this build. Existing split identities stay separate.

### 3D previews

When a card holds a `.blend`, `.fbx`, `.obj` or `.glb` draft, or a mesh from the catalogue, Hoard prepares a portable preview in the background. With Blender on PATH, or named under `[tools] blender` in library.toml, it exports a GLB and renders a thumbnail with front, side and top views. It also records triangle and vertex counts, dimensions, objects and materials. The card shows the thumbnail as soon as it is ready, and **Details** shows the counts, dimensions in metres, the views and a GLB download. A GLB source is used as it is and never re-exported. Without Blender, a GLB is still its own preview, and other files wait until Blender is found on a later start.

Previews are keyed by file content, so identical files share one preview and a changed file gets a new one. Hoard copies each source into a private folder in the workspace and runs Blender with factory settings and auto-run scripts disabled. Scripts embedded in a .blend never run, and the original file is never opened in place or written. If a preview fails, **Details** gives the reason and a **Retry** button. The Blender log stays under `previews/logs` in the workspace. Dimensions use Blender's Z-up metres. Blender treats OBJ and glTF files as Y-up and converts them.

### 3D cards

Cards holding a GLB draft or a ready 3D preview show a **3D** badge. Double-click one, or select it and press Enter, to explore the model inside the card. The card gets a mint border, and its label shows the triangle count and width × depth × height in metres.

| Action | Result |
| --- | --- |
| Click | Select the card |
| Drag the card border | Move the card |
| Double-click the model | Explore in 3D |
| Drag | Orbit |
| Middle-drag or right-drag | Pan |
| Scroll | Zoom |
| F | Frame the model |
| Escape or **Done** | Return to the storyboard |

Only the card you are exploring renders live. Every other card keeps its static thumbnail. One WebGL viewport is shared across the board, and the three most recent models stay loaded so switching back is instant. Older ones are released. The 3D view is only loaded the first time you explore a model. Orbiting never moves, edits or approves the card.

### 3D Focus

Click the three dots on a 3D card, or **Focus** on a live card, to open the model in 3D Focus. Inspecting never changes the model, its card or any approval. Changes you propose are saved as a new draft revision only when you choose **Save revision** (see 3D review below).

| Tool | Key | What it does |
| --- | --- | --- |
| Select | V | Click an object to see its name, triangles, size, origin and materials. The object list can hide objects to look behind them. |
| Move, Rotate, Scale | G, R, S | Drag the handles or type values. See 3D review. |
| Measure | T | Click two points. Points snap to nearby vertices. Each measurement gives the distance, the horizontal distance and the height difference. |
| Draw | D | Drag on the model to draw on its surface. Right-drag orbits. |
| Pin note | P | Click the model to pin a numbered note to that spot. |
| Mask | M | Drag from a point on the model to mark a sphere to modify, preserve or remove. |
| Section | X | Cut the model along X, Y or Z to look inside. Flip chooses the side that stays. |
| Camera | C | Save the current view as a board camera, with lens, aspect and perspective or orthographic projection. |
| Compare | K | Compare with another revision, a model from another phase or concept art: slider, side by side, overlay, difference or A/B (B switches). Every option names its revision and whether that exact revision is approved. B shows its revision's proposed transforms. Measure works on whichever model is under the pointer and records when an end is on B; notes, drawings, masks and changes stay on A. |

**View** adds a 1 m grid, bounds with width, depth and height, object origins, a 1.8 m human and a player capsule you can size. Shading can show wireframe, face orientation (blue front, red back) or walkable slope (green up to the angle you choose). Walkable slope is a geometry estimate from each triangle's world-space face normal, so scale, rotation, smoothing and the camera angle do not change it; it is not Unreal navigation. **Place figures on the model** stands the figures where you click. The keys 1, 3 and 7 give front, right and top views, as in Blender. 5 switches between perspective and orthographic, 0 returns to the selected camera, F frames the selection or the model and Esc closes.

### 3D review

Move, Rotate and Scale change objects in 3D Focus only. Select an object, then drag a handle or type its location, rotation (Blender's XYZ Euler degrees) and scale. Values are world space, Z up, in metres, as Blender shows them for objects without a parent. **Snap** steps by 0.1 m, 15° and 0.1. **Show originals** draws a wireframe where each changed object started. **Proposed changes** lists every changed object, for example "moved −2 m along X; rotated +12° about Y". Reset puts an object back.

Drawings, notes, masks and measurements stay where you put them on the model. Ctrl or Cmd + Z undoes and Ctrl + Shift + Z redoes any of them, including moves. Delete removes the last item of the current tool.

**Save revision** (Ctrl or Cmd + S) adds a new draft revision to the card. It keeps the same model file and carries the review: proposed transforms, notes, drawings, masks, measurements, the camera you were looking through and an annotated view of the camera frame. The earlier revision and every approval stay as they are. Hoard reports the review saved only once the server has stored it; if the save fails, the review stays unsaved and saving again stores the same revision. Close, Esc, Details and Ask Agent all ask first when the review is unsaved, and closing during a save waits for it. Edits made while a save runs stay unsaved. Each review keeps up to 200 changed objects, 100 notes, 200 drawings of 500 points, 50 masks and 100 measurements; the tools stop at each limit and say so. Reopening the card shows the review again. Objects are identified by their Blender name and glTF node, so the proposal can be applied to the source later.

**Ask Agent** saves the review and opens the agent with it. The agent receives the original model, a readable brief (proposed transforms with their original and proposed values, notes with their positions, masked regions and measurements, up to 40 lines each), **3D review data** as a separate `<card>-spatial-review.json` attachment in the `hoard-spatial-review-v1` format with every entry and exact stroke points, the annotated view and the inherited reference, such as approved concept art. Hoard checks the JSON before and after saving it and never shortens it. If the model or annotated view cannot be shared (missing, or over 16 MiB), Hoard refuses the job before queuing it. Whatever the agent returns enters as a new draft for review.

### Board cameras

Cameras saved in 3D Focus belong to the board, so the same view works for every model and phase on it. Choose a camera and set a concept image as its **Reference image** to line the model up with the painting. The camera frame takes the image's proportions. **Update to view** saves the matched camera. **Phases from this camera** shows each phase of the board from that viewpoint: concept art, then the approved or chosen model of each later phase. Each tile names the revision and says whether it shows a saved proposal, this card as edited, or source geometry. An approved revision no longer on its card is shown from the copy kept with the approval, or marked unavailable.

Cameras use Blender's convention: Z up, metres, a 36 mm sensor fitted to the wider side. Each camera stores its position, rotation as a quaternion (w, x, y, z) and as XYZ Euler degrees, lens in millimetres, field of view, aspect, projection, orthographic scale and the orbit target. Recreated in Blender with those values, a camera frames the model as Hoard does. Undo on the board restores a deleted camera. The Blender extension brings board cameras into Blender and sends Blender cameras back (see below). For Unreal, **In Unreal** under a selected camera in 3D Focus gives the values to set on a CineCameraActor, and cameras sent from an Unreal level wait under **From Unreal** until you add them (see Unreal editor script).

### Blender extension

The Hoard extension for Blender (4.2 or later) shows where the open `.blend` stands on your boards, sends drafts and cameras to Hoard and applies a saved 3D review, or a plan of several (Canvas 1.26), to your objects when you ask. Blender works the same without it, and without Hoard running. The extension never saves your file, changes an object only when you press **Apply proposal** or **Apply plan** and never approves anything.

**Install and pair.** Open **Connections**, find **Blender** and choose **Download extension**. In Blender, open Edit, Preferences, Get Extensions, then the menu at the top right, **Install from Disk**, and choose the zip. Back in Hoard choose **Pair extension** and copy the code. Paste it in Blender under Preferences, Add-ons, Hoard, **Pairing code**. The code names Hoard's port and a token. It only works from this computer. **Unpair** in Hoard revokes it. Pairing is kept out of workspace backups. If Hoard starts on another port, pair again (Show code gives the new one).

**The Hoard panel** is in the 3D Viewport sidebar (N), tab Hoard. **Refresh** asks Hoard which cards this file belongs to: as a card's source (a Blender kit file), through a link, or as an identical copy of a `.blend` on a card. For each card it shows the board, phase, card and lane, the version shown on the board and whether it is approved, and how many saved 3D reviews propose changes. **Keep up to date** repeats Refresh every 30 seconds in the background while it is on (off by default); Blender never waits for Hoard. A file that is not on any card offers **Link to card**, which records the file and the active object on the chosen asset (the same link as **Add link** in Library, Hoard assets).

| Button | What it does |
| --- | --- |
| Send as draft | Exports the selection or the visible scene as GLB (modifiers applied, Y-up like Hoard's previews) and sends it for the chosen card. |
| Get board cameras | Adds the board's cameras to a **Hoard cameras** collection, or updates the ones added before. Lens, sensor fit Auto, orthographic scale, position and rotation match Hoard. |
| Send selected cameras | Sends the selected cameras from their world transform, with the scene's render aspect. A camera that came from Hoard keeps its name on the board. |
| Show review | Shows a saved 3D review in a **Hoard proposal** collection: its proposed moves, rotations and scales as wireframe copies that share the original mesh, its pins as small spheres named after their note, masks as spheres of their radius, drawings as lines and measurements as lines named with their length. The notes cannot be selected or rendered and are left out of Send as draft. It says which objects are not in this file and which moved since the review. |
| Clear | Removes the copies and notes. |
| Apply proposal | Lists every reviewed object with its change and what will happen to it, then, when you confirm, gives the objects their proposed world transforms (parented objects keep their parent). An object moved since the review is left alone unless you tick **Also apply objects moved since the review**. Objects that are not in the file, animated, driven, constrained or linked from a library are named and left alone. |
| Restore before vN | Puts the objects of the last apply back where they were before it. An object you changed again since is left alone. |
| Apply plan | Under **Plans from Hoard**, when a plan is staged for Blender (see Staged application). Lists every step and object with what will happen, then applies the steps in order when you confirm. Objects are matched by name, as for Apply proposal. |
| Restore before plan | Puts the objects of the last applied plan back as they were before its first step, and tells Hoard. An object you changed again since is left alone. |

Get board cameras, Show review, Clear, Apply proposal, Apply plan and Restore can be undone with Ctrl+Z. Apply also keeps a restore record on the scene (`hoard_applied`, the transforms before and after, up to the last 10 applies), which is saved with the file when you save it, so Restore works after closing and reopening Blender. Nothing is saved for you: save the file to keep an apply.

**Report back.** After an apply, the next **Send as draft** notes "applied proposal vN" (the panel says so above the button) and carries the full record. On the board that draft reads "Applied proposal v3 in Blender by Sam" in Details (the name comes from **Your name** in the extension's preferences), and the reviewed revision reads "Applied in Blender → v4". It is an ordinary draft: nothing is approved and the reviewed revision is not changed.

**On the board**, whatever Blender sent waits behind **From Blender** at the top right of its phase. **Add draft** adds the GLB as a new revision of its card, in the card's lane, marked "Sent from Blender" (and "Applied proposal vN in Blender" when it reports one) in Details and credited to you. If the card moved on since the send, the draft is added without being shown; if the card is gone, Hoard asks which lane gets it. **Add cameras** adds the cameras to the board, updating one with the same id in place and keeping its reference image. **Dismiss** hides a send. Undo on the board puts an added draft or camera back in the list. Approvals never change. A locked asset refuses sends.

### Unreal editor script

Hoard reads Unreal (Canvas 1.24), since 1.25 captures board cameras there and creates camera actors when you choose to, and since 1.26 moves actors when you apply a staged plan. It never saves your level or assets. It shows where a card's asset is used in your Unreal project and brings Unreal cameras to the board when you choose to. Unreal works the same without it, and Hoard never opens, saves or changes a file in the project.

**Without the editor.** When Hoard opens a folder with a `.uproject`, it reads the header of every level (`.umap`) and of every World Partition actor package (`Content/__ExternalActors__`) to see which `/Game` assets each level references. In **Library, Hoard assets**, an asset shows an **In Unreal** section with its `/Game` path and the levels that reference it. Editor observations appear separately and cover only loaded actors. **Read the project again** reads saved levels again. An asset is linked to its Unreal path automatically when its card came from the project's Unreal library; otherwise use **Add link**, type Unreal: the path field suggests `/Game` paths used in your levels that are not linked yet.

**Install and pair.** In **Connections**, under Unreal Engine, choose **Pair editor script**, then **Download editor script (with code)**. Unzip it anywhere; it holds a `Hoard` folder with `init_unreal.py`, the `hoard_unreal` package and `pairing.txt`. Put that `Hoard` folder on Unreal's Python path, either with the `UE_PYTHONPATH` environment variable (which leaves the project untouched) or in Edit, Project Settings, Plugins, Python, Additional Paths, and restart the editor. The Python Editor Script Plugin must be enabled (it is by default in Unreal 5). The script reads its code from `HOARD_PAIRING`, then `~/.hoard/unreal-pairing.txt`, then `pairing.txt`. If Hoard starts on another port or you unpair, download it again or save the new code (**Show code**) in `~/.hoard/unreal-pairing.txt`.

**The Hoard menu** is in the Level Editor's main menu bar. Every item runs only when you choose it.

| Menu item | What it does |
| --- | --- |
| Status of selection | For each selected actor's asset: which Hoard asset it is, its state (approved, draft changes, needs review) and, per card, the board, phase, card, version shown and the approved version. |
| Send level to Hoard | Sends the open level's path, the actors that use `/Game` assets with their transforms, and its camera actors. Hoard keeps the latest send of each level (up to 20 levels). Nothing in the level changes. |
| Run captures | Runs the captures requested in Hoard (see below). It lists them and asks first. |
| Get board cameras | Adds a CineCameraActor for every board camera in a **Hoard cameras/<board>** folder of the World Outliner, or updates the ones it added before. Ctrl+Z undoes it. The level changes in memory only: Hoard never saves it, so save it yourself to keep the cameras. |
| Apply plans | Applies the plans staged for Unreal (see Staged application). For each plan it shows Hoard's dry run and asks first, and asks again before changing actors moved since the review. Each step is its own Ctrl+Z. |
| Restore last apply | Puts the actors of the newest applied plan in the open level back as they were before it, and tells Hoard. Actors changed since are left alone. Ctrl+Z undoes it. |
| Check connection | Says where the pairing code came from and whether Hoard answers. |

**Cameras from Unreal.** Open 3D Focus, choose **Camera**: **From Unreal** lists the cameras of the levels you sent that are not on the board, or that changed in Unreal since you added them. Click one to look through it, and **Add** (or **Update**) to put it on the board; a camera updated this way keeps its name on the board and its reference image. Undo on the board removes it again. A CineCamera's focal length and filmback become Hoard's lens on a 36 mm sensor with the same field of view; a plain CameraActor's field of view and aspect ratio do the same.

**Board cameras in Unreal.** Under a selected board camera, **In Unreal** lists its location in centimetres, rotation as Unreal's roll, pitch and yaw, focal length, filmback (36 mm on the wider side), field of view and aspect ratio, and **Copy for Unreal** copies them. **Get board cameras** in Unreal creates them for you (Canvas 1.25).

**Captures (Canvas 1.25).** Ask Unreal for a picture of a board camera and review it as a draft:

- In 3D Focus, choose **Camera**, select a board camera and press **Capture in Unreal**. The capture goes to the **In game** phase as a new card (or the card already holding captures from that camera), or beside the card when In game is not open yet. Hoard checks the asset of the card you were looking at.
- Or in the In game phase, choose **Capture in Unreal**, tick the cameras, the size (the width; the height follows each camera's aspect) and the card.

The request waits until you choose **Hoard › Run captures** in the editor. For each view the script places a temporary scene capture at the board camera's position, rotation and field of view, renders the image, removes the capture actor again and sends the PNG with a report. Nothing is saved in Unreal. On the board, **Unreal · 1 ready** in the phase header lists the image and what Hoard found:

- whether the capture stood where the board camera is, and whether the board camera changed after the request
- whether the card's linked Unreal asset is placed in the level, how often, and its direct dependencies (or that it is missing from the asset registry)
- that a scene capture does not reproduce auto exposure, some lighting features, gameplay or performance

These are findings, not a verdict. **Add draft** adds the image as a new revision credited to you; the timeline reads "Captured in Unreal · Harbor · Shot 010 · 1 to check". Tick the phase's checks yourself; nothing is approved. **Dismiss** hides a capture and **Cancel** withdraws a request Unreal has not run. In 3D Focus, **Phases from this camera** ends with the newest capture from that camera when no phase already shows it.

**Coordinates.** Hoard is right-handed, Z up, metres; Unreal is left-handed, Z up, centimetres. A point (x, y, z) in Hoard is (100x, −100y, 100z) in Unreal, the mirror Blender's FBX export uses. An Unreal camera looks along its +X, a Hoard (Blender) camera along its −Z; the rotator is worked out from both axes, so a Hoard camera at XYZ Euler (90°, 0°, 0°), looking along +Y, is pitch 0°, yaw −90° in Unreal.

### Staged application

Canvas 1.26 applies saved 3D reviews in Blender or Unreal as a plan of steps, only when someone presses Apply in the tool. Nothing on the board changes, nothing is approved, and Hoard never saves the file or level.

**Stage a plan.** On a phase with saved 3D reviews that propose moves, rotations or scales, choose **Stage changes** at the top right. Tick the reviews (from any phase of the board; the shown revisions of this phase are ticked) and choose Blender or Unreal, then **Stage plan**. The steps run in the order listed, so when two reviews move the same object, the later one sees where the earlier one put it. The plan keeps a copy of each review's transforms: editing a review later does not change a staged plan. **Cancel** withdraws a plan the tool has not applied.

**Choose the Unreal destination.** Open the intended saved level in Unreal and choose **Hoard › Send level to Hoard**. In the board’s **Stage changes** dialog, select Unreal and choose the project and level. Hoard checks the project name and the full `/Game` level path before applying. Plans for other destinations stay queued.

**Upgrading to 1.26.2.** Update the Blender extension and Unreal editor script from Connections. Cancel and restage older waiting Unreal plans that have no saved destination. Earlier apply records remain visible in history. They lack actor identities, so restore those changes manually.

**Apply it in the tool.** In Blender, **Refresh** in the Hoard panel lists **Plans from Hoard**; **Apply plan** shows the dry run. In Unreal, choose **Hoard › Apply plans**. The dry run names every object and what will happen: it will apply, it is already there, it moved since the review (left alone unless you say so), it is not in the file or level, or it is skipped (animated, driven, constrained or linked in Blender; several actors with the same label in Unreal). Unreal matches a reviewed object by label and records the actor and instance GUIDs. Actors without verifiable identities are skipped. Restore checks both GUIDs and leaves replacements alone, even at the same pose. Blender keeps earlier world targets fixed when a later step moves their parent. Review all pages of the dry run. The tool checks the resulting transforms and attempts to roll back a failed step. Earlier completed steps remain in place.

**Recovery.** Blender runs the plan as one undoable operation. Unreal creates an undo entry for each step. **Restore before plan** in Blender (its record is kept in the `.blend`, like 1.23's) and **Hoard › Restore last apply** in Unreal (its record is kept in Hoard) put every object of the plan back as it was before the first step, leaving alone anything changed since. The history lists unresolved objects and the reason each was skipped. Restore again after resolving the conflict. Only unresolved objects are retried.

**After a disconnect.** In Blender, choose **Refresh** to deliver pending reports. Save the file to keep reports across sessions. In Unreal, choose **Apply plans** or **Restore last apply** with the same pairing. Hoard retries the report without repeating the edits. The script keeps pending reports and before-state under `~/.hoard/unreal-recovery/` until acknowledged. If the editor stopped partway through a step, reopen the same level and check its actors before continuing. Always confirm the active scene or level and use a disposable copy for a first trial.

**History.** The phase's **Stage changes** sheet lists its plans: waiting, applied (where, by whom, how many objects, what was left alone and why), stopped at a step, restored, or cancelled. The reviewed revision's timeline in Details reads, for example, "Applied in Unreal · Harbor by Sam · 2 objects · restore available". The name comes from **Your name** in Blender's preferences and from the `HOARD_NAME` environment variable in Unreal.

Only object transforms are applied. Adding or removing objects, materials and mesh edits are not covered, and a plan runs on the open Blender scene or selected Unreal level. For an isolated trial on a copy of a Git checkout, see `review_tools/README.md`.

### Upgrade an existing Canvas workspace

**Before the first launch, stop Hoard and its workers and back up the workspace.** For a trial, restore the backup to a new directory and use `--workspace` to open that copy. The first launch upgrades the registry to schema 5. Steps 4 and 5 retain removed card identities and asset locks. Earlier registry builds reject the newer schema. To roll back, restore the pre-upgrade backup into a fresh directory and open that with the older build.

Cards from Canvas 1.14 receive identities and revision numbers in their saved order. Existing boards, drawings and approval history stay intact. Existing 3D drafts receive previews in the background. Canvas 1.18 stores 3D reviews on revisions (`spatial3d`). Canvas 1.19 stores alternatives on phases (`branches`, `mainName`) and cards (`branch`, `alternativeOf`). Canvas 1.20 adds no storage and no registry schema step: a restored draft records `restoredRevision`, and a note copied with an alternative that was pinned to an earlier revision of its source records `pin.from` and stays out of agent context, as it was on the source. In 3D Focus, Measure moved from M to T, Section from S to X and the A/B switch from X to B, so G, R and S match Blender. Canvas 1.22 adds no storage and no registry schema step: what Blender sends is a draft job of kind `extension` in the existing jobs database, a draft added from it records `revision.blender` (job, file, objects), a camera added from it records `fromBlender`, and the extension's pairing is `connections/blender-extension.json`. Canvas 1.23 adds no storage and no registry schema step either: a draft that reports an applied proposal records `revision.blender.applied` (the review's revision and version, who, which objects), its job keeps the full record under `source.applied`, and the restore record lives in the `.blend` (scene property `hoard_applied`). Canvas 1.24 adds no registry schema step and no new table: the latest level sent from Unreal is stored as a new row, `unreal`, in the existing `documents` table (written only by Hoard; the generic workspace route refuses to write it), a camera added from Unreal records `fromUnreal` (level, actor, when added), and the Unreal pairing is `connections/unreal-extension.json`, outside backups. Nothing is written in your Unreal project. Canvas 1.25 adds no storage and no registry schema step either: a capture request is a job of kind `capture` in the existing jobs database (its image and report arrive with the result), an added capture records `revision.unreal` (job, level, engine, camera, findings), and board cameras created in Unreal carry the actor tag `hoard-camera:<board>:<camera>`, saved only if you save the level. Canvas 1.26 adds no storage and no registry schema step either: a staged plan is a job of kind `apply` in the existing jobs database, holding a copy of each review's transforms (`plan`), what the tool applied (`applied`, format `hoard-plan-v1`: per step each object's transform before and after, what was left alone and why, and the step that stopped it) and a restore (`restored`). Blender also keeps its restore record in the `.blend` (`hoard_applied`, with the plan's job id). Nothing is written in your Unreal project beyond the actor moves you apply, and those are saved only if you save the level.

## Browsing the workspace

Use the top tabs to move between the storyboard, Library, Animations, Assets, VFX, Textures, Materials and Proposals. The theme button switches between light and dark backgrounds across tabs. Media previews retain their original colors. In the asset tabs, click a card to open its inspector and press Escape or use the close button to reclaim the space. With a multi-selection, the first Escape clears the selection.

## Open your project

```bash
python3 -I server.py ~/Projects/MyGame
# Or specify a config and a private workspace outside all sources
python3 -I server.py --config ~/Projects/MyGame/library.toml --workspace ~/.local/share/hoard/mygame
```

Use examples/library.toml to configure additional packs. Hoard scans the chosen roots. It stores a virtual catalogue and drafts separately, by default under $XDG_DATA_HOME/hoard or ~/.local/share/hoard keyed by project directory. Keep the path printed at startup. Use a distinct workspace per project. If you move a project, pass the old workspace explicitly and review offline links.

The server copies recognized legacy metadata once. Pending actions go into quarantine. Legacy move and delete endpoints and bundled executors are disabled. Stop any previous version separately. Scanned assets remain in place. Local uploads and eligible approvals retain deduplicated bytes up to 100 MiB per file. Larger and unsupported sources, including Unreal packages, may retain only a digest and preview. Back up your game separately.

## Agents and review

### Pair once per workspace

1. Open **Connections** in the top bar or inside **Ask agent**. Hoard looks for `codex`, `claude` and `agy` on PATH. Use a current client signed in to your account.
2. Click **Connect MCP** for a client. After confirmation, Hoard asks its CLI to register a named user-level MCP server for this workspace. With **Manual setup**, merge the supplied entry into your existing MCP settings. Keep the workspace private.
3. Keep Hoard running. **Test** checks the local bridge and the CLI version if available. Restart your client and ask it to “Call the Hoard check_connection tool.” **Live** means the client contacted Hoard in the past two minutes. A local test cannot verify sign-in, credit or model access.
4. Save an optional default model. Each client can see its own assigned, active MCP jobs. **Disconnect** revokes the pairing and cancels outstanding jobs for that client. Remove manual entries in the client. Pairings survive port changes in the same workspace and are excluded from workspace backups. Pair again after restoring.

### Steps Claude makes

Whitebox, Detail mesh, Base color, Textures & materials, Build and Surface start on their own when you open them empty. Claude writes a list of named parts (`.parts.json`: boxes, cylinders, cones, spheres, wedges and meshes with position, size, rotation, color, roughness and metallic) and Hoard builds the GLB from it, so Blender is not needed. The list stays inside the GLB. The next step and **Revise** read it back, with your 3D Focus moves already applied.

**Build with** chooses Blender instead, for each step. Once Hoard finds Blender on PATH or in the Mac Applications folder, the whitebox still uses the quick parts list, and the later steps use Blender to polish those same named parts. To polish a whitebox itself, choose Blender in **Revise**. Blender needs macOS or Linux. Claude then writes a Blender script, runs it in the background and exports the GLB. A Blender script can do anything your own account can, so only use it with boards and inputs you trust. The choices are kept in the browser and are also in **Stage settings**.

While a step runs, the board shows a clock, what Claude is doing, and the model as it is saved. **No activity for …** means the client has sent nothing for that long. This is kept in memory only and never saved on the board.

- A run uses the model saved for the client in **Connections**, or Opus for Claude Code. A reload keeps waiting for it. Undo does not start or forget one.
- Claude never approves anything. If you change a draft while it is being revised, your version stays in front.
- Materials are one color, roughness and metallic per part. There are no image textures. A model made or edited in Blender has no parts list, so build the next step with Blender too. Without it, Claude sees only the preview.
- Animation, VFX, In-engine QA and Review steps are not made automatically. Use **Ask agent** or add your own work there.

### Request a draft

Open **Ask agent**, select your paired client, review the shared context and files, and enter your request. Each shared file and returned draft is limited to 16 MiB. A job accepts up to 16 inputs and 128 MiB of shared data in total.

- **Queue for MCP** saves the job. Use **Copy MCP prompt** and paste it into your paired client. Choose the active model there. The model in the queued brief is a preference.
- **Run with CLI** launches the local client directly with the specified model or its default. This can send the brief and files to your provider and use credits. Hoard stages the selected inputs in a temporary directory, then imports supported files from its output folder. Client permissions still apply. Use trusted clients with filesystem restrictions. A temporary folder alone provides no security boundary. Older clients may lack the required flags. Direct runs on Windows require a native executable. Hoard never automatically retries an interrupted provider run.
- **Manual brief** still supports copying instructions, importing a draft and setting up a job-specific MCP key. Keep that key private. Copied MCP configurations pass it as `--key=<key>`.

Try asking for a simple low-poly bridge as a single Wavefront OBJ file. Results stay in Draft jobs until you add them to the board. Review each stage before approval. Blender detection checks the installed executable and the local whitebox recipe remains available. Unreal detection checks PATH or `UE_ROOT` only. It does not open or control a running editor.

Review files opens local JSON reports. See [isolated review instructions](review_tools/README.md) for Blender inspection, experimental Unreal capture and preparing changes in an independent Git clone. Board approval never writes to the live game. Unreal editor integration and external client configurations need verification on your setup.

## Backup and tests

Stop the server and workers first. Restore to a new directory and use --workspace to open it.

For incremental backups run `python3 workspace_backup.py --workspace /path/to/workspace snapshot /path/to/backup-store`. Use a separate private folder outside the project. Each run prints the path of a dated JSON inventory and verifies shared files by content. Keep the inventories and the objects directory together. Unchanged files use no additional object storage. Each inventory includes the full file list at that point, so later deletions do not affect earlier restores. Restoring to a fresh directory checks the inventory and file hashes before publishing it.

Run `python3 workspace_backup.py --workspace /path/to/new-workspace restore /path/to/backup-store/POINT.json` with the printed inventory path. Backups exclude connection pairings and external project sources. For a portable ZIP use the existing export command below.

```bash
python3 workspace_backup.py --workspace ~/.local/share/hoard/mygame export backup.zip
python3 workspace_backup.py --workspace ~/.local/share/hoard/restored restore backup.zip
python3 -m unittest discover -s tests -q
# Node 22.12+ with linkedom for DOM checks and @napi-rs/canvas for PNG pixel checks
for suite in tests/test-*.mjs
do
    node "$suite" || exit 1
done
```

`tests/browser-focus3d.mjs`, `tests/browser-alternatives.mjs`, `tests/browser-compare.mjs`, `tests/browser-timeline.mjs`, `tests/browser-merge.mjs` and the other `tests/browser-*.mjs` files are optional checks in a real browser. Each needs Playwright with Chromium, starts its own server on a temporary workspace and skips itself when Playwright is missing.

```bash
node tests/browser-focus3d.mjs
```

```bash
node tests/browser-alternatives.mjs
```

```bash
node tests/browser-timeline.mjs
node tests/browser-merge.mjs
node tests/browser-blender.mjs
```

`tests/test_blender_extension.py` installs the extension zip in real Blender and presses every panel button against a test server. Point it at Blender's Python, for example the `bpy` module from PyPI in a virtual environment (`pip install bpy` needs the Python version that `bpy` release supports), or at a Blender executable. It is skipped otherwise.

```bash
HOARD_BPY_PYTHON=/path/to/venv/bin/python python3 -m unittest tests.test_blender_extension
HOARD_BLENDER=/path/to/blender python3 -m unittest tests.test_blender_extension
```
