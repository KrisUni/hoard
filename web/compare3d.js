// Several models side by side, seen by one camera in the same world coordinates. Clips play in step.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { sharedEngine, cardScene, cardCamera, startClip } from './live3d.js';
import { cloneModel, disposeClone, applyTransforms } from './focus3d.js';
import { normalizeSpatial3d } from './spatial3d.js';

// items: [{url, lighting, spatial, host}]. Each host keeps its still until every model is loaded. Returns a function that ends it.
export function compareModels(items, onError) {
  const engine = sharedEngine();
  const views = [], cleanup = [];
  let frame, stopped = false;
  for (const { url } of items) engine.retain(url);

  async function start() {
    const results = await Promise.allSettled(items.map(({ url }) => engine.load(url)));
    if (stopped) return;
    const bounds = new THREE.Box3();
    results.forEach(({ value }, index) => {
      if (!value) { onError(items[index]); return; }
      const { host, lighting, spatial } = items[index];
      const model = cloneModel(value.root);
      // Revisions of one model can share the file. Each keeps its own proposed moves.
      applyTransforms(model, normalizeSpatial3d(spatial)?.transforms);
      const { scene, rig } = cardScene(model, lighting);
      bounds.expandByObject(model);
      const canvas = document.createElement('canvas');
      host.append(canvas);
      const [clip] = value.root.animations;
      views.push({ model, scene, canvas, mixer: clip && startClip(model, clip) });
      cleanup.push(() => { rig.dispose(); disposeClone(model); });
    });
    if (!views.length) return;
    const { camera, target } = cardCamera(bounds, 1, 1.15);
    const draw = () => {
      for (const { scene, canvas } of views) {
        const { clientWidth: width, clientHeight: height } = canvas;
        if (!width || !height) continue;
        engine.renderer.setSize(width, height, false);
        const { width: w, height: h } = engine.canvas;
        if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        engine.renderer.render(scene, camera);
        canvas.getContext('2d').drawImage(engine.canvas, 0, 0);
      }
    };
    for (const { canvas } of views) {
      const controls = new OrbitControls(camera, canvas);
      controls.target = target;  // shared, so a drag on one model moves all of them
      controls.update();
      controls.addEventListener('change', draw);
      cleanup.push(() => controls.dispose());
    }
    const resized = new ResizeObserver(draw);
    for (const { canvas } of views) resized.observe(canvas);
    cleanup.push(() => resized.disconnect());
    const mixers = views.map(({ mixer }) => mixer).filter(Boolean);
    if (!mixers.length) return;
    const clock = new THREE.Clock();
    const play = () => {
      frame = requestAnimationFrame(play);
      const passed = clock.getDelta();
      for (const mixer of mixers) mixer.update(passed);
      draw();
    };
    play();
  }
  start().catch(() => { if (!stopped) onError(); });

  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    for (const end of cleanup) end();
    for (const { url } of items) engine.release(url);
  };
}
