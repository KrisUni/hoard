<div align="center">

# Hoard

**Make game assets with your AI agent, on a board you both work from.**

Point at a version, mark up the model, say what should change. Your agent builds the next one.

Claude Code · Codex · Antigravity · Blender · Unreal Engine

<img src="docs/readme/hero.gif" width="100%" alt="A death knight made with an AI agent in Hoard: whitebox, geometry, texturing and a run animation">

</div>

```bash
git clone https://github.com/KrisUni/hoard && cd hoard
python3 server.py --open
```

Python 3.11+. No dependencies. Runs on your machine.

1. Open **Connections** and connect Claude Code, Codex or Antigravity.
2. Click **New storyboard** and choose what you are making: a character, a prop, an animation or an effect.
3. Drop in your own concept, or ask your agent for one. Keep going from there.

Want to look around first? Add `--demo` to open a finished knight.

### Every version stays on the board. Click one to see how you got there.

![Clicking through versions of a death knight on the Hoard storyboard](docs/readme/paths.gif)

### Turn the model around and change any part yourself.

![Turning the textured death knight around in 3D Focus](docs/readme/orbit.gif)

| Say what should change | Watch your agent build it |
|:---:|:---:|
| ![Asking for a longer, torn cloak in the Alternate window](docs/readme/alternate.png) | ![Live log and preview of a texturing run](docs/readme/watch.png) |

<sub>The knight in the demo is simpler than the one in these pictures.</sub>

<details><summary>Already have a workspace?</summary>

It keeps its boards. To try the demo separately, pick an unused folder outside the repository.

```bash
python3 server.py --demo --workspace ~/hoard-knight-demo --open
```

</details>

[Work with agents and MCP](docs/agents.md) · [Run the tests](docs/testing.md)
