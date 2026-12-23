<div align="center">

# Hoard

**Concept to animated 3D game character, with an AI agent. You approve every step.**

Claude Code · Codex · Antigravity · Blender · Unreal Engine

<img src="docs/readme/hero.gif" width="100%" alt="A death knight made with an AI agent in Hoard: whitebox, geometry, texturing and a run animation">

</div>

```bash
git clone https://github.com/KrisUni/hoard && cd hoard
python3 server.py --demo --open
```

Python 3.11+. No dependencies. Runs on your machine.

### Every version stays. Click one to light its path.

![Clicking through versions of a death knight on the Hoard storyboard](docs/readme/paths.gif)

### Inspect and edit every part in 3D.

![Turning the textured death knight around in 3D Focus](docs/readme/orbit.gif)

| Say what should change | Watch the agent work |
|:---:|:---:|
| ![Asking for a longer, torn cloak in the Alternate window](docs/readme/alternate.png) | ![Live log and preview of a texturing run](docs/readme/watch.png) |

<sub>The demo opens with a simpler knight. Pair your agent in **Connections** to make your own.</sub>

<details><summary>Already have a workspace?</summary>

It keeps its boards. To try the demo separately, pick an unused folder outside the repository.

```bash
python3 server.py --demo --workspace ~/hoard-knight-demo --open
```

</details>

[Work with agents and MCP](docs/agents.md) · [Run the tests](docs/testing.md)
