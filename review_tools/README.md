# Isolated review tools

These tools operate on a separate Git checkout of a project. They never apply a patch to the source repository. Use a clean, fully versioned project containing its required assets. Git submodules, symlinks and LFS pointer checkouts are rejected. The complete checkout is copied, so estimate available disk space first. Ignored and untracked source files are not copied. Projects needing external files or LFS must first be prepared as a self-contained, versioned checkout.

## Prepare and review

Create a scope JSON file with exact project-relative paths. Include every file to edit and list required unchanged dependencies separately. New files can be listed under editable. Paths are case sensitive. Include Unreal sidecars where relevant. Check the engine's asset references and add required dependencies before editing.

```json
{
  "editable": ["Content/Bridge/SM_Bridge.uasset"],
  "dependencies": ["Content/Bridge/M_Stone.uasset"]
}
```

```sh
python review_tools/stage.py prepare /projects/game /scratch/bridge-stage scope.json
# Edit only /scratch/bridge-stage/project in your editor.
python review_tools/stage.py review /scratch/bridge-stage
```

The review command prints a directory and an approval digest. Inspect its manifest and binary patch, and inspect the actual assets in the editor. Each review creates a new directory. Changes outside the editable list, locked dependencies, or altered base revisions stop publication. This is a local integrity workflow, not an operating-system sandbox. Do not give an untrusted worker access to the source, Git credentials or the staging metadata. Use a restricted OS account or container with only the staged project writable. If you cannot enforce isolation, use manual draft import.

After a human has reviewed the exact patch and evidence, publish to a **new independent clone**:

```sh
python review_tools/stage.py publish /projects/game /scratch/bridge-stage /scratch/bridge-stage/review-XXXX /scratch/bridge-published --approved-digest DIGEST
```

The resulting clone has the patch staged in Git. Inspect `git diff --cached --stat` and `git diff --cached`, run the project checks, and commit using your normal version-control process. Transfer that commit through your normal reviewed integration process. The source and live project remain untouched. Revalidate imported dependencies and capture again in the destination before integrating. A changed base requires a new stage and review. A failed operation may leave a newly created destination or stage for inspection; do not reuse it.

## Recovery

Before committing, the new clone can be discarded after inspecting its contents. To undo an integrated commit, use `git revert <published-commit>` on a clean integration branch, resolve any conflicts through normal review, and revalidate. Do not reset a shared branch. If applying a reviewed patch fails, inspect the new clone and retain the original review and base revision. Test rollback in a disposable clone before using the workflow for a production project.

## Unreal evidence

Open the staged .uproject in Unreal Editor with Python scripting enabled. Set these environment variables before launching the editor:

```sh
HOARD_REVIEW_STAGE=/scratch/bridge-stage
HOARD_REVIEW_SPEC=/scratch/bridge-cameras.json
```

Export both variables in the editor's launch environment. Example specification

```json
{
  "cameras": ["Bridge Entry", "Bridge Exit"],
  "packages": ["/Game/Bridge/SM_Bridge", "/Game/Bridge/M_Stone"],
  "resolution": [1280, 720],
  "conditions": "Daylight, fixed level and exposure"
}
```

Use uniquely named Camera Actors in the loaded level. Run `review_tools/unreal_capture.py` from the editor's Python console using the absolute script path. It checks the open project location, captures scene images and writes a JSON report into a new evidence directory under the stage. The report records the stage review digest, camera transforms, engine version, declared package dependencies and findings. Keep the report with the corresponding review. Changes to stage files require new evidence. Save intended project edits before capture. Scene capture creates and destroys temporary actors and may mark the level dirty. Avoid saving capture actors. Camera post-processing and gameplay are not reproduced by this capture. Record traversal, collision, exposure, timing and performance separately in the editor or game. Asset registry references are direct references for the supplied packages, so inspect the complete dependency list and include relevant plugin content manually. This script has not been validated against every Unreal version.

## Blender inspection

Run Blender with a staged file and the inspection script

```sh
blender --disable-autoexec -b /scratch/bridge-stage/project/bridge.blend --python /absolute/path/review_tools/blender_inspect.py -- --stage /scratch/bridge-stage
```

The script reports object dimensions, mesh counts, material slots and UV layers under the stage. It does not save the .blend file. Inspect pivots, collision, visual quality and project budgets separately. Upload evidence to Hoard using the board's manual draft import. Include the review manifest and explain any checks performed manually.
