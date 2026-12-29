<div align="center">

# Hoard

**Make game assets with your AI agent, on a board you both work from.**

Point at a version, mark up the model, say what should change. Your agent builds the next one.

Claude Code · Codex · Antigravity · Blender · Unreal Engine

<img src="docs/readme/hero.png" width="100%" alt="An elven lich made with an AI agent in Hoard, from whitebox to the textured model">

<sub>Made with Claude Code and Blender in six gates: whitebox, geometry, sculpt, UVs, materials and texturing.</sub>

</div>

```bash
git clone https://github.com/KrisUni/hoard && cd hoard
python3 server.py --open
```

Python 3.11+. No dependencies. Runs on your machine.

1. Open **Connections** and connect Claude Code, Codex or Antigravity.
2. Click **New storyboard** and name it. Then open **Gates** and add the steps you need: an asset, a character, a prop, animation, VFX or several of them on one board.
3. Drop in your own concept, or ask your agent for one. Keep going from there.

Want to look around first? Add `--demo` to open Almos, a character that also has a walk animation. The lich in these pictures is not in the demo.

### Every version stays on the board. Click one to see how you got there.

![Clicking through versions of the lich on the Hoard storyboard](docs/readme/paths.gif)

### Can't decide? Open several versions side by side.

![Four textured versions of the lich in the Compare window](docs/readme/compare.png)

### Turn the model around and change any part yourself.

![Turning the textured lich around in 3D Focus](docs/readme/orbit.gif)

| Pin notes to the parts you want changed | Move, rotate or scale one part |
|:---:|:---:|
| ![Notes pinned to the brooch, the amber drop and a leaf in 3D Focus](docs/readme/pin-notes.png) | ![The censer on the staff selected on its own with the Move tool](docs/readme/edit-part.png) |

| Say what should change | Watch your agent build it |
|:---:|:---:|
| ![Asking for a blacker robe and a brighter glow in the Alternate window](docs/readme/alternate.png) | ![Live log and preview of a texturing run](docs/readme/watch.png) |

<details><summary>Already have a workspace?</summary>

It keeps its boards. To try the demo separately, pick an unused folder outside the repository.

```bash
python3 server.py --demo --workspace ~/hoard-almos-demo --open
```

</details>

[Work with agents and MCP](docs/agents.md) · [Run the tests](docs/testing.md)

## Reviewing changes in a game

Open **Proposals** and choose a preview to review its options on a dedicated board. A note or test request on a linked card resumes its original Codex or Claude session. [Using the shared canvas and Unreal prop tests](docs/proposals.md)

## Choosing versions

Pick the version to use at each gate. Jobs keep their exact inputs, so you can keep exploring while a job runs. See [agent workflows](docs/agents.md).

Opening a workspace from an earlier release saves a backup beside it in a folder ending in `-before-picks` when its boards need converting. Boards from before gates get a gate for each of their phases. Earlier approvals stay in the saved data, but Hoard no longer shows them. Restore a backup to a separate directory to use an earlier Hoard release.
