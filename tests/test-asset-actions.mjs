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

asset.representationList = [
  { id: 'm', role: 'blender_object', origin: 'manual', ref: { file: 'East.blend', object: 'Bridge', scene: 'Archtree' } },
  { id: 'd', role: 'preview_3d', origin: 'derived', revision: 1, ref: { url: '/drafts/mesh.glb' } },
];
assert.match(html(), /V1 · Read-only/);
assert.equal(html().split('data-ha-act="edit-link"').length, 2);
click('edit-link', { haIndex: '1' });
assert.ok(!view.dialogOpen);
click('edit-link', { haIndex: '0' });
assert.match(html(), /value="East.blend"/);
await submit({ role: 'blender_object', path: 'West.blend', object: 'Bridge_02', label: 'New' });
assert.deepEqual(posts.at(-1), ['/api/assets/a/representations/m', { role: 'blender_object',
  ref: { file: 'West.blend', object: 'Bridge_02', scene: 'Archtree' }, label: 'New' }]);
click('add-link');
await submit({ role: 'unreal', path: '/Game/Archtree/SM_Bridge' });
assert.deepEqual(posts.at(-1), ['/api/assets/a/representations',
  { role: 'unreal', ref: { path: '/Game/Archtree/SM_Bridge' }, label: '' }]);
click('remove-link', { haIndex: '0' });
assert.match(html(), /source file stays in place/);
await submit();
assert.deepEqual(posts.at(-1), ['/api/assets/a/representations/m/remove', {}]);
