# Interactive demo artifact

Packages the real Hoard front end (`web/`) with `mock-server.js`, an in-browser stand-in for `server.py`, so Hoard can be clicked through without a server, Blender or Unreal. The stand-in keeps the board in `localStorage`, stores uploads in memory and plays a demo agent that returns a fixed draft a few seconds after a job is queued.

1. `NODE_PATH=<global node_modules> node tools/demo/record.mjs` starts Hoard on a temporary workspace with the East Approach demo board, drives it in Chromium and records the API responses and assets into `tools/demo/build/rec`.
2. `python3 tools/demo/build.py` writes the site to `tools/demo/build/site`: `index.html` (start page with things to try), `app.html` (Hoard), `ui/`, `vendor/`, art, thumbnails and the demo models as base64 `.glb.txt` (artifact hosts do not serve `.glb`).
3. Serve `build/site` with any static server to check it (`python3 -m http.server`), then publish `index.html` with every other file as supporting files.

When new endpoints are added to `server.py`, extend `api()` in `mock-server.js`. Update the "Things to try" list in `launcher.html` for new features.
