"""Which workspace start_vertical.py opens. Without --demo it is keyed by the current folder, which hides the usual boards."""
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import Mock, patch

SCRIPT = str(Path(__file__).resolve().parents[1] / "start_vertical.py")


class StartTest(unittest.TestCase):
    def started_with(self, *options):
        with patch.object(sys, "argv", [SCRIPT, *options]), patch.object(sys, "path", list(sys.path)), \
                patch.object(sys, "dont_write_bytecode", True), patch.dict(sys.modules, server=Mock()):
            runpy.run_path(SCRIPT, run_name="__main__")
            return sys.argv[1:]

    def test_serving_options_keep_the_usual_boards(self):
        for options in ([], ["--port", "8931"], ["--port=8931"], ["--open"]):
            self.assertEqual(self.started_with(*options), ["--open", "--port", "0", *options, "--demo"])

    def test_another_project_or_workspace_is_opened_as_asked(self):
        for options in (["game"], ["--config", "library.toml"], ["--port", "8931", "--workspace", "copy"], ["--demo"]):
            self.assertEqual(self.started_with(*options), ["--open", "--port", "0", *options])


if __name__ == "__main__":
    unittest.main()
