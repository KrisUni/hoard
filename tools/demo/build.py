"""Package the real Hoard front end with the in-browser server stand-in, for the interactive demo artifact.
Usage: python3 tools/demo/build.py [recording dir] [output dir]   (record first with record.mjs)"""
import json, shutil, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
WEB = HERE.parent.parent / 'web'
VERSION = (WEB.parent / 'VERSION').read_text(encoding='ascii').strip()
REC = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / 'build' / 'rec'
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / 'build' / 'site'
shutil.rmtree(OUT, ignore_errors=True)
(OUT / 'ui').mkdir(parents=True)

for file in WEB.iterdir():
    if file.suffix in ('.js', '.css'):
        text = file.read_text()
        text = text.replace("'/vendor/", "'../vendor/")
        (OUT / 'ui' / file.name).write_text(text)
shutil.copytree(WEB / 'vendor', OUT / 'vendor', ignore=shutil.ignore_patterns('LICENSE'))
(OUT / 'vendor' / 'LICENSE.txt').write_text((WEB / 'vendor' / 'LICENSE').read_text())
shutil.copytree(WEB / 'storyboard-art', OUT / 'storyboard-art')
shutil.copytree(REC / 'files' / 'thumb', OUT / 'thumb')
import base64
(OUT / 'drafts').mkdir()
for model in (REC / 'files' / 'drafts').iterdir():
    (OUT / 'drafts' / f'{model.name}.txt').write_text(base64.b64encode(model.read_bytes()).decode())

recorded = json.loads((REC / 'recorded.json').read_text())
rec = recorded['recorded']
uploads = recorded['uploads']
jobs_meta = {k: v for k, v in rec['/api/jobs']['body'].items() if k != 'jobs'}
assets = rec['/api/assets']['body']
details = {k.split('/')[-1]: v['body'] for k, v in rec.items() if k.startswith('/api/assets/')}
get = {k: v for k, v in rec.items() if k.startswith('/api/') and not k.startswith('/api/assets') and k not in ('/api/jobs', '/api/workspace/boards', '/api/workspace/library')}
boards = rec['/api/workspace/boards']['body']['data']
fixtures = {'boards': boards, 'assets': assets['assets'], 'assetsMeta': {k: v for k, v in assets.items() if k != 'assets'},
            'details': details, 'jobsMeta': jobs_meta, 'get': get, 'agentDraft': uploads['wide']}
server = (HERE / 'mock-server.js').read_text().replace('/*FIXTURES*/null', json.dumps(fixtures))
(OUT / 'ui' / 'mock-server.js').write_text(server)

html = (WEB / 'index.html').read_text()
html = html.replace('/__ui__/', 'ui/').replace('"/vendor/', '"./vendor/')
html = html.replace('__HOARD_VERSION__', VERSION)
html = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<script src="ui/mock-server.js"></script>', 1)
banner = '''<div id="demoPill" style="position:fixed;right:14px;bottom:14px;z-index:50;display:flex;gap:8px;align-items:center;background:#1d2524;color:#cfe0d8;border:1px solid #2f3b39;border-radius:999px;padding:6px 8px 6px 14px;font:12px/1.3 system-ui,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.35)">
<span>Demo · changes stay in this browser</span>
<button type="button" onclick="hoardDemoReset()" style="font:inherit;color:#8ee6b4;background:transparent;border:1px solid #2f3b39;border-radius:999px;padding:4px 10px;cursor:pointer">Reset</button></div>
</body>'''
html = html.replace('</body>', banner, 1)
(OUT / 'app.html').write_text(html)
(OUT / 'index.html').write_text((HERE / 'launcher.html').read_text().replace('__HOARD_VERSION__', VERSION))
assert '/__ui__' not in html
print('files', sum(1 for p in OUT.rglob('*') if p.is_file()), 'bytes', sum(p.stat().st_size for p in OUT.rglob('*') if p.is_file()))
