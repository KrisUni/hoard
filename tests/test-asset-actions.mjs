import assert from 'node:assert/strict';
import { createAssetView } from '../web/assets.js';

const asset = { id: 'a', name: 'East Bridge', type: 'Environment', status: 'approved', placements: [],
  revisionHistory: [], dependencies: [], dependents: [], representationList: [] };
const posts = [];
const view = createAssetView({
  esc: (value) => String(value).replaceAll('<', '&lt;'), render() {}, notify() {},
  async request(path, body) {
    if (path === '/api/assets') return { assets: [asset], types: ['Environment', 'Prop'] };
    if (body) {
      posts.push([path, body]);
      if (path.endsWith('/lock')) {
        if (!body.locked && body.confirm !== asset.name) throw new Error('Confirm the name');
        asset.locked = body.locked;
      }
    }
    return asset;
  },
});
const click = (haAct, extra = {}) => view.click({ closest: (selector) =>
  selector === '[data-ha-act]' ? { dataset: { haAct, ...extra } } : null });
async function submit(values = {}) {
  const alert = {};
  await view.submit({ dataset: {}, querySelector(selector) {
    if (selector === '[role=alert]') return alert;
    return { value: values[selector.split('"')[1]] };
  } });
  return alert.textContent;
}
const html = () => view.main('');
await view.load();
view.click({ closest: () => ({ dataset: { haAsset: 'a' } }) });
await Promise.resolve();
click('lock');
assert.match(html(), /Approval stays unchanged/);
await submit();
assert.deepEqual(posts.at(-1), ['/api/assets/a/lock', { locked: true }]);
assert.match(html(), /Unlock asset/);
assert.doesNotMatch(html(), /data-ha-act="rename"/);
click('unlock');
assert.equal(await submit({ confirm: 'wrong' }), 'Confirm the name');
assert.ok(view.dialogOpen);
await submit({ confirm: 'East Bridge' });
assert.match(html(), /Rename asset/);
assert.equal(asset.status, 'approved');
click('type');
await submit({ type: 'Prop' });
assert.deepEqual(posts.at(-1), ['/api/assets/a', { type: 'Prop' }]);
