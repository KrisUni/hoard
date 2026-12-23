# Running tests

From the repository root, run the Python suite with `python3 -m unittest discover -s tests -p 'test_*.py'`. Set `HOARD_BLENDER` to the Blender executable if needed.

The board tests were checked with Node.js 24. The polling test runs on its own. For the full suite, install the DOM helper in a temporary directory.

```bash
node tests/test-run-monitor.mjs
deps=$(mktemp -d)
npm install --prefix "$deps" --no-save linkedom@0.18.15
export HOARD_TEST_DOM="$deps/node_modules/linkedom/worker.js"
(for test in tests/test-*.mjs; do node "$test" || exit 1; done)
```

For the optional browser check, install Python Playwright and its Chromium browser, then run `python3 tests/browser_companion.py`. It uses a temporary workspace, two local bridges and a demo model. No provider account is needed.
