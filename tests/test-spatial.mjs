import assert from 'node:assert/strict';
import {
  moveBounds, normalizeSpatial, spatialBounds, spatialFileNames, spatialFiles, spatialInstructions, spatialLayer,
} from '../web/spatial.js';

const legacy = {
  width: 200, height: 100,
  paths: [{ color: '#78baff', points: [[0, 0], [, .3], [1.01, .5], [1, 1]] }],
};
assert.deepEqual(normalizeSpatial(legacy), {
  width: 200, height: 100, version: 2,
  layers: [{ id: 'layer-1', type: 'draw', color: '#78baff', points: [[0, 0], [1, 1]], width: .008 }],
});
assert.deepEqual(spatialFileNames(legacy), ['annotated.png']);
assert.deepEqual(await spatialFiles('', { layers: [{ type: 'erase', points: [[0, 0]] }] }), []);
assert.equal(moveBounds(null, {}), null);

const markup = {
  version: 2, width: 200, height: 100,
  layers: [
    { id: 'source', type: 'mask', intent: 'move', width: .2, points: [[.2, .3], [.4, .3]] },
    { type: 'mask', intent: 'preserve', width: .1, points: [[.15, .75]] },
    { type: 'mask', intent: 'remove', width: .1, points: [[.35, .75]] },
    { type: 'mask', intent: 'modify', width: .1, points: [[.9, .7]] },
    { type: 'draw', color: '#ffdb70', width: .05, points: [[.05, .52], [.25, .52]] },
    { type: 'arrow', color: '#ff6b73', width: .02, points: [[.1, .95], [.35, .95]] },
    { type: 'note', color: '#ffdb70', x: .95, y: .92, text: 'Keep <sign> & light.' },
    { type: 'erase', width: .06, points: [[.3, .3]] },
    { type: 'erase', width: .1, points: [[.15, .52]] },
    { type: 'move', sourceId: 'source', dx: .35, dy: .3, scale: 1.5, rotation: Math.PI / 2, flipX: true },
    { type: 'move', sourceId: 'missing' },
  ],
};
const names = [
  'annotated.png', 'mask-preserve.png', 'mask-remove.png', 'mask-modify.png', 'mask-move-source.png', 'mask-move-destination.png',
];
assert.deepEqual(spatialFileNames(markup), names);
assert.deepEqual(spatialFileNames({ layers: [markup.layers[0]] }), ['annotated.png', 'mask-move-source.png']);
assert.equal(normalizeSpatial(markup).layers.length, markup.layers.length - 1);
const bounds = moveBounds(markup.layers[0], markup.layers[9], 200, 100);
for (const [actual, expected] of [[bounds.minX, .575], [bounds.maxX, .725], [bounds.minY, .15], [bounds.maxY, 1.05]]) {
  assert.ok(Math.abs(actual - expected) < 1e-10);
}
const note = spatialBounds(markup.layers[6], 200, 100);
assert.ok(note.maxX < markup.layers[6].x);
assert.ok(note.minX >= 0 && note.minY >= 0 && note.maxY <= 1);
const directions = spatialInstructions(markup);
for (const name of names) assert.ok(directions.includes(name));
assert.match(directions, /Note pinned at \(95%, 92%\)\nKeep <sign> & light\./);
assert.match(directions, /Arrow from \(10%, 95%\) to \(35%, 95%\)/);
assert.match(directions, /source center \(30%, 30%\) to destination center \(65%, 60%\).*150%.*horizontal.*90°/);
const overlay = spatialLayer(markup, { url: '/drafts/source.png?first=1&second=2', fit: 'contain' });
assert.match(overlay, /xMidYMid meet/);
assert.match(overlay, /translate\(130 60\) rotate\(90\) scale\(-1\.5 1\.5\)/);
assert.ok(overlay.includes('Keep &lt;sign&gt; &amp; light.'));
assert.ok(overlay.includes('first=1&amp;second=2'));
assert.ok(!spatialLayer(markup, { url: '//remote.example/image.png' }).includes('<image'));
assert.notEqual(overlay, spatialLayer(markup, { url: '/drafts/source.png?first=1&second=2', fit: 'contain' }));
console.log('PASS legacy strokes, notes, arrows, mask intent, transforms, attachment names and directions');

let canvasLibrary;
try {
  canvasLibrary = await import(process.env.HOARD_TEST_CANVAS || '@napi-rs/canvas');
} catch (error) {
  if (process.env.HOARD_TEST_CANVAS || error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  console.log('SKIP PNG pixel checks because @napi-rs/canvas is unavailable');
}

if (canvasLibrary) {
  const { Canvas, Image, loadImage } = canvasLibrary;
  const source = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">
    <path fill="#24304b" d="M0 0h200v100H0z"/>
    <path fill="#e43e24" d="M25 15h35v30H25z"/>
    <path fill="#21bb70" d="M60 15h35v30H60z"/>
  </svg>`);
  globalThis.Image = class extends Image {
    set src(url) {
      if (url === '/source.svg') super.src = source;
      else fetch(url).then((response) => response.arrayBuffer()).then((bytes) => {
        super.src = Buffer.from(bytes);
      }).catch(this.onerror);
    }
  };
  globalThis.OffscreenCanvas = class extends Canvas {
    async convertToBlob({ type }) {
      return new Blob([this.toBuffer(type)], { type });
    }
  };
  const canvas = new Canvas(200, 100);
  const ctx = canvas.getContext('2d');
  const white = [255, 255, 255, 255];
  const black = [0, 0, 0, 255];
  const original = [36, 48, 75, 255];
  async function read(file) {
    assert.equal(file.blob.type, 'image/png', file.name);
    const image = await loadImage(Buffer.from(await file.blob.arrayBuffer()));
    assert.deepEqual([image.width, image.height], [200, 100], file.name + ' dimensions');
    ctx.clearRect(0, 0, 200, 100);
    ctx.drawImage(image, 0, 0);
  }
  const pixel = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
  const files = await spatialFiles('/source.svg', markup);
  assert.deepEqual(files.map(({ name }) => name), names);
  await read(files[0]);
  assert.ok(Math.abs(pixel(45, 30)[3] - 92) <= 1, 'translucent source annotation over the cut-out hole');
  assert.deepEqual(pixel(60, 30), [33, 187, 112, 255], 'source pixel left intact by an eraser');
  assert.deepEqual(pixel(130, 82), [228, 62, 36, 255], 'flipped, rotated left source');
  assert.deepEqual(pixel(130, 37), [33, 187, 112, 255], 'flipped, rotated right source');
  assert.deepEqual(pixel(130, 60), original, 'erased source part excluded from placement');
  assert.deepEqual(pixel(20, 52), [255, 219, 112, 255], 'drawing');
  assert.deepEqual(pixel(30, 52), original, 'eraser exposes original under drawing');
  assert.deepEqual(pixel(69, 95), [255, 107, 115, 255], 'arrow');
  assert.ok(pixel(189, 92)[0] > 100, 'note anchor');
  for (const [index, x, y] of [[1, 30, 75], [2, 70, 75], [3, 180, 70], [4, 45, 30], [5, 130, 82]]) {
    await read(files[index]);
    assert.deepEqual(pixel(x, y), white, files[index].name + ' selected area');
    assert.deepEqual(pixel(0, 0), black, files[index].name + ' background');
  }
  await read(files[4]);
  assert.deepEqual(pixel(60, 30), black, 'erased source mask');
  await read(files[5]);
  assert.deepEqual(pixel(130, 60), black, 'erased area transformed with destination mask');
  assert.deepEqual(pixel(45, 30), black, 'destination excludes original placement');

  delete globalThis.OffscreenCanvas;
  globalThis.document = {
    createElement() {
      const fallbackCanvas = new Canvas(1, 1);
      fallbackCanvas.toBlob = (callback, type) => callback(new Blob([fallbackCanvas.toBuffer(type)], { type }));
      return fallbackCanvas;
    },
  };
  const imageBlob = new Blob([source], { type: 'image/svg+xml' });
  const fallback = await spatialFiles(imageBlob, { ...markup, width: 10, height: 10, layers: markup.layers.slice(0, 1) });
  await read(fallback[1]);
  assert.deepEqual(pixel(45, 30), white, 'Blob input and HTML canvas PNG encoding');
  console.log('PASS annotated PNG, each mask PNG, erased areas, affine cutout pixels and Blob export');
}
