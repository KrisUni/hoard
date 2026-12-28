<div align="center">

# Hoard

**Make game assets with your AI agent, on a board you both work from.**

Point at a version, mark up the model, say what should change. Your agent builds the next one.

Claude Code · Codex · Antigravity · Blender · Unreal Engine

<img src="docs/readme/hero.png" width="100%" alt="Almos, a character made with an AI agent in Hoard: whitebox, geometry, texturing and animation">

</div>

```bash
git clone https://github.com/KrisUni/hoard && cd hoard
python3 server.py --open
```

Python 3.11+. No dependencies. Runs on your machine.

1. Open **Connections** and connect Claude Code, Codex or Antigravity.
2. Click **New storyboard** and name it. Then open **Gates** and add the steps you need: an asset, a character, a prop, animation, VFX or several of them on one board.
3. Drop in your own concept, or ask your agent for one. Keep going from there.

Want to look around first? Add `--demo` to open Almos, the character in most of these pictures.

### Start from a concept, end with a textured model.

![An elven lich made in Hoard: whitebox, geometry and texturing](docs/readme/lich.png)

<sub>Made with Claude Code and Blender in six gates: whitebox, geometry, sculpt, UVs, materials and texturing. The lich is not in the demo.</sub>

### Every version stays on the board. Click one to see how you got there.

![Clicking through versions of Almos on the Hoard storyboard](docs/readme/paths.gif)

### Can't decide? Open several versions side by side.

![Four textured versions of Almos in the Compare window](docs/readme/compare.png)

### Turn the model around and change any part yourself.

![Turning the textured Almos around in 3D Focus](docs/readme/orbit.gif)

| Pin notes to the parts you want changed | Move, rotate or scale one part |
|:---:|:---:|
| ![Notes pinned to the satchel, the vial and the cloak in 3D Focus](docs/readme/pin-notes.png) | ![The satchel selected on its own with the Move tool](docs/readme/edit-part.png) |

| Say what should change | Watch your agent build it |
|:---:|:---:|
| ![Asking for older cloth and darker boots in the Alternate window](docs/readme/alternate.png) | ![Live log and preview of a texturing run](docs/readme/watch.png) |

<sub>The demo has lighter copies of the Almos models in these pictures.</sub>

<details><summary>Already have a workspace?</summary>

It keeps its boards. To try the demo separately, pick an unused folder outside the repository.

```bash
python3 server.py --demo --workspace ~/hoard-almos-demo --open
```

</details>

[Work with agents and MCP](docs/agents.md) · [Run the tests](docs/testing.md)
