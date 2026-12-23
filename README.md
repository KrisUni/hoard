# Hoard

Take a character or prop from concept to finished asset with an AI agent. You approve each step.

**Every version stays on the board. Click one to light its path.**
![Clicking through three versions of a death knight](docs/readme/paths.gif)

**Say what should change. The result lands next to the original.**
![The Alternate window](docs/readme/alternate.png)

**Watch the agent work. Cancel any time.**
![A live texturing run](docs/readme/watch.png)

**Double-click to inspect and edit in 3D.**
![The death knight in 3D Focus](docs/readme/focus.png)

## Try it

```bash
python3 server.py --demo --open
```

Needs Python 3.11 or later. Pair Claude Code, Codex or Antigravity in **Connections** to make drafts.

On a fresh demo map, open **Death Knight**. Click the crowned or horned helm to follow its path to Materials. Double-click a model, select a part, change its scale and save a revision. The original stays in the card’s history.

The demo includes an original low-poly knight with five editable 3D drafts and the Archtree boards. You can try both paths without connecting an agent. The screenshots above show a separate, more detailed project.

Existing workspaces keep their boards. To try the new demo separately, choose an unused workspace folder outside the repository.

```bash
python3 server.py --demo --workspace ~/hoard-knight-demo --open
```
