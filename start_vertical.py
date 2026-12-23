"""Open the workspace, reusing its local server when available."""
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import server
    if len(sys.argv) == 1:
        sys.argv.append("--demo")
    sys.argv[1:1] = ["--open", "--port", "0"]
    server.main()
