// Live 3D cards: one shared WebGL renderer, used by at most one storyboard card or 3D Focus at a time.
// Inactive cards keep their static thumbnails. Frames render only when the view changes.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const CACHE_LIMIT = 3;            // loaded models kept for quick re-entry; older ones are disposed
const BACKGROUND = 0x202727;

function dispose(object) {
  object.traverse((node) => {
    node.geometry?.dispose?.();
    for (const material of [node.material].flat().filter(Boolean)) {
      for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
      material.dispose?.();
    }
  });
}

// glTF is Y-up. Report width × depth × height, as Hoard's Blender reports do.
function widthDepthHeight(box) {
  const size = box.getSize(new THREE.Vector3());
  return [size.x, size.z, size.y];
}

function stats(object) {
  let triangles = 0, meshes = 0;
  object.traverse((node) => {
    if (!node.isMesh || !node.geometry) return;
    meshes += 1;
    const geometry = node.geometry;
    triangles += (geometry.index ? geometry.index.count : geometry.attributes.position?.count || 0) / 3;
  });
  return { triangles: Math.round(triangles), meshes };
}

// One renderer and model cache for the whole page. Live cards and 3D Focus take turns with its canvas.
let shared = null;

export function sharedEngine() {
  if (shared) return shared;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
  } catch (error) {
    throw new Error('3D views need WebGL. Thumbnails stay available.');
  }
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const loader = new GLTFLoader();
  const cache = new Map();      // url -> Promise<{root, info}>, most recent last
  const retained = new Map();   // url -> number of views using it; never evicted while in use

  function evict() {
    for (const [url, entry] of [...cache]) {
      if (cache.size <= CACHE_LIMIT) break;
      if (retained.get(url)) continue;
      cache.delete(url);
      entry.then(({ root }) => { root.parent?.remove(root); dispose(root); }).catch(() => {});
    }
  }

  function load(url) {
    if (cache.has(url)) {
      const hit = cache.get(url);
      cache.delete(url);
      cache.set(url, hit);
      return hit;
    }
    const pending = loader.loadAsync(url).then((gltf) => {
      const root = gltf.scene;
      // Keep each object's glTF node index: with its Blender name (userData.name) it identifies the object in reviews.
      root.traverse((node) => {
        const index = gltf.parser?.associations?.get(node)?.nodes;
        if (Number.isInteger(index)) node.userData.node = index;
      });
      root.updateMatrixWorld(true);
      return { root, info: stats(root) };
    });
    cache.set(url, pending);
    pending.catch(() => cache.delete(url));
    evict();
    return pending;
  }

  shared = {
    renderer,
    canvas: renderer.domElement,
    load,
    retain(url) { retained.set(url, (retained.get(url) || 0) + 1); },
    release(url) {
      const count = (retained.get(url) || 0) - 1;
      if (count > 0) retained.set(url, count); else retained.delete(url);
      evict();
    },
    cached: () => [...cache.keys()],
    dispose() {
      for (const entry of cache.values()) entry.then(({ root }) => dispose(root)).catch(() => {});
      cache.clear();
      retained.clear();
      renderer.dispose();
      shared = null;
    },
  };
  return shared;
}

export function addLights(scene) {
  scene.add(new THREE.HemisphereLight(0xf3f5ef, 0x2a3232, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(-3, 5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xb8efcb, .6);
  rim.position.set(4, 2, -5);
  scene.add(rim);
  return scene;
}

export { dispose as disposeObject, widthDepthHeight, stats as modelStats };

// A still of a model for its board card. It uses its own renderer, so a live card is never disturbed.
export async function modelSnapshot(url, width = 1120, height = 632) {
  const { scene: root } = await new GLTFLoader().loadAsync(url);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  try {
    renderer.setSize(width, height, false);
    const scene = addLights(new THREE.Scene());
    scene.background = new THREE.Color(BACKGROUND);
    scene.add(root);
    const sphere = new THREE.Box3().setFromObject(root).getBoundingSphere(new THREE.Sphere());
    const camera = new THREE.PerspectiveCamera(40, width / height, sphere.radius / 200, sphere.radius * 200);
    camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(1, .7, 1.25).normalize(),
      sphere.radius / Math.sin(THREE.MathUtils.degToRad(20)) * .85);
    camera.lookAt(sphere.center);
    renderer.render(scene, camera);
    return await new Promise((resolve, reject) => renderer.domElement.toBlob((blob) =>
      blob ? resolve(blob) : reject(new Error('The preview could not be drawn.')), 'image/png'));
  } finally {
    dispose(root);
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

export function createLiveView({ onExit, onError, onFocus } = {}) {
  const engine = sharedEngine();
  const { renderer, canvas, load } = engine;

  const scene = addLights(new THREE.Scene());
  scene.background = new THREE.Color(BACKGROUND);
  const camera = new THREE.PerspectiveCamera(40, 1, .01, 1000);
  const controls = new OrbitControls(camera, canvas);
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
  controls.enableDamping = false;
  controls.zoomSpeed = .9;
  controls.rotateSpeed = .7;
  controls.enabled = false;     // the canvas is shared: listen only while a card is live

  let session = null;           // { url, overlay, model, fit }
  let frameRequest = 0;

  const draw = () => {
    frameRequest = 0;
    if (!session?.overlay.isConnected || canvas.parentElement !== session.overlay) return;
    renderer.setScissorTest(false);
    renderer.render(scene, camera);
  };
  const request = () => { if (!frameRequest) frameRequest = requestAnimationFrame(draw); };
  controls.addEventListener('change', request);

  const observer = new ResizeObserver(() => resize());
  function resize() {
    const box = session?.overlay;
    if (!box?.isConnected) return;
    const width = Math.max(1, box.clientWidth), height = Math.max(1, box.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    request();
  }

  function fit(object) {
    const box = new THREE.Box3().setFromObject(object);
    if (box.isEmpty()) return null;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    return { box, center: sphere.center.clone(), radius: Math.max(sphere.radius, 1e-3) };
  }

  function frame() {
    const target = session?.fit;
    if (!target) return;
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const distance = target.radius / Math.sin(Math.min(fov, fov * camera.aspect) / 2) * 1.05;
    const direction = new THREE.Vector3(1, .7, 1.25).normalize();
    camera.position.copy(target.center).addScaledVector(direction, distance);
    camera.near = target.radius / 200;
    camera.far = target.radius * 200;
    camera.updateProjectionMatrix();
    controls.target.copy(target.center);
    controls.minDistance = target.radius * .05;
    controls.maxDistance = target.radius * 40;
    controls.update();
    request();
  }

  function overlayFor(title) {
    const overlay = document.createElement('div');
    overlay.className = 'sb-live3d';
    overlay.setAttribute('role', 'application');
    overlay.setAttribute('aria-label', `3D view of ${title}. Drag to orbit, middle-drag to pan, scroll to zoom, F frames, Escape returns to the storyboard.`);
    overlay.innerHTML = `<div class="sb-live3d-status">Loading model…</div><div class="sb-live3d-bar">
      <span class="sb-live3d-info"></span>
      <button type="button" data-live3d="frame" title="Frame model (F)">Frame</button>
      ${onFocus ? '<button type="button" data-live3d="focus" title="Open in 3D Focus: measure, section, cameras and compare" aria-label="Open in 3D Focus">Focus</button>' : ''}
      <button type="button" data-live3d="exit" title="Back to the storyboard (Esc)">Done</button></div>`;
    overlay.addEventListener('click', (event) => {
      const action = event.target.closest('[data-live3d]')?.dataset.live3d;
      if (action === 'frame') frame();
      else if (action === 'exit') close(true);
      else if (action === 'focus') onFocus?.();
    });
    // Keep canvas gestures inside the viewport.
    for (const type of ['pointerdown', 'dblclick', 'wheel']) overlay.addEventListener(type, (event) => event.stopPropagation());
    overlay.addEventListener('contextmenu', (event) => event.preventDefault());
    return overlay;
  }

  async function open(host, { url, title = 'Model' }) {
    close(false);
    const overlay = overlayFor(title);
    session = { url, overlay, model: null, fit: null };
    engine.retain(url);
    const current = session;
    attach(host);
    try {
      const { root, info } = await load(url);
      if (session !== current) return;
      scene.add(root);
      current.model = root;
      current.fit = fit(root);
      overlay.querySelector('.sb-live3d-status').remove();
      const readout = overlay.querySelector('.sb-live3d-info');
      const size = current.fit ? widthDepthHeight(current.fit.box).map((v) => String(+v.toFixed(2))).join(' × ') : '';
      readout.textContent = `${info.triangles.toLocaleString()} tris${size ? ` · ${size} m` : ''}`;
      readout.title = `${info.triangles.toLocaleString()} triangles${size ? ` · width × depth × height ${size} m` : ''}`;
      frame();
    } catch (error) {
      if (session !== current) return;
      overlay.querySelector('.sb-live3d-status').textContent = 'This model could not be loaded.';
      onError?.(error);
    }
  }

  function attach(host) {
    if (!session || !host) return;
    const preview = host.querySelector('.sb-preview') || host;
    if (session.overlay.parentElement !== preview) preview.append(session.overlay);
    if (canvas.parentElement !== session.overlay) session.overlay.prepend(canvas);
    canvas.className = 'sb-live3d-canvas';
    controls.enabled = true;
    observer.disconnect();
    observer.observe(session.overlay);
    resize();
  }

  function close(notify = true) {
    if (!session) return;
    const ended = session;
    session = null;
    controls.enabled = false;
    observer.disconnect();
    if (ended.model) scene.remove(ended.model);  // stays cached for a quick return
    engine.release(ended.url);
    ended.overlay.remove();
    cancelAnimationFrame(frameRequest);
    frameRequest = 0;
    if (notify) onExit?.();
  }

  return {
    open, attach, frame, close,
    get url() { return session?.url || null; },
    get canvas() { return canvas; },
    dispose() {
      close(false);
      controls.dispose();
    },
  };
}
