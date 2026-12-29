"""Connect a running Code chat that predates the project hooks."""
import json
from pathlib import Path
import shlex
import sys
from uuid import UUID

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import claude_desktop


def installed_workspace():
    # Resolve the same private workspace as the hook, including explicit --workspace overrides.
    for directory in (Path.cwd(), *Path.cwd().parents):
        path = directory / ".claude/settings.local.json"
        if not path.is_file():
            continue
        config = json.loads(path.read_bytes())
        for entry in config.get("hooks",{}).get("SessionStart",[]):
            for hook in entry.get("hooks",[]):
                command = shlex.split(hook.get("command",""))
                if len(command)==5 and command[1:4]==["-I",claude_desktop.__file__,"--workspace"]:
                    return Path(command[4])
    sys.exit("Run this command inside the project configured for Hoard Desktop.")


root = installed_workspace()
sid = str(UUID(sys.argv[1]))
if not claude_desktop.enabled(root) or sid not in claude_desktop.destinations({sid}):
    sys.exit("Open the original Claude Desktop Code chat in a Hoard project configured for Desktop.")
claude_desktop.listen(root, sid, monitor=True, once="--once" in sys.argv[2:])
