"""Open the workspace, reusing its local server when available."""
import argparse
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import server
    # --port and --open say how to serve, not what. Without a folder, --config or --workspace, open the usual boards.
    how = argparse.ArgumentParser(add_help=False)
    how.add_argument("--port")
    how.add_argument("--open", action="store_true")
    if not how.parse_known_args()[1]:
        sys.argv.append("--demo")
    sys.argv[1:1] = ["--open", "--port", "0"]
    server.main()
