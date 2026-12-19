// Live 3D cards: one shared WebGL renderer, used by at most one storyboard card at a time.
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

export function createLiveView({ onExit, onError } = {}) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
  } catch (error) {
    throw new Error('The live 3D view needs WebGL. Thumbnails stay available.');
  }
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.className = 'sb-live3d-canvas';

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUND);
  scene.add(new THREE.HemisphereLight(0xf3f5ef, 0x2a3232, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(-3, 5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xb8efcb, .6);
  rim.position.set(4, 2, -5);
  scene.add(rim);
  const camera = new THREE.PerspectiveCamera(40, 1, .01, 1000);
  const controls = new OrbitControls(camera, canvas);
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
  controls.enableDamping = false;
  controls.zoomSpeed = .9;
  controls.rotateSpeed = .7;

  const loader = new GLTFLoader();
  const cache = new Map();      // url -> Promise<{root, info}>, most recent last
  let session = null;           // { url, overlay, model, fit }
  let frameRequest = 0;

  const draw = () => {
    frameRequest = 0;
    if (session?.overlay.isConnected) renderer.render(scene, camera);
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

  function load(url) {
    if (cache.has(url)) {
      const hit = cache.get(url);
      cache.delete(url);
      cache.set(url, hit);
      return hit;
    }
    const pending = loader.loadAsync(url).then((gltf) => {
      const root = gltf.scene;
      root.updateMatrixWorld(true);
      return { root, info: stats(root) };
    });
    cache.set(url, pending);
    pending.catch(() => cache.delete(url));
    while (cache.size > CACHE_LIMIT) {
      const [oldest, entry] = cache.entries().next().value;
      if (oldest === session?.url) break;
      cache.delete(oldest);
      entry.then(({ root }) => { root.parent?.remove(root); dispose(root); }).catch(() => {});
    }
    return pending;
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
      <button type="button" data-live3d="exit" title="Back to the storyboard (Esc)">Done</button></div>`;
    overlay.addEventListener('click', (event) => {
      const action = event.target.closest('[data-live3d]')?.dataset.live3d;
      if (action === 'frame') frame();
      else if (action === 'exit') close(true);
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
    observer.disconnect();
    observer.observe(session.overlay);
    resize();
  }

  function close(notify = true) {
    if (!session) return;
    const ended = session;
    session = null;
    observer.disconnect();
    if (ended.model) scene.remove(ended.model);  // stays cached for a quick return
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
      for (const entry of cache.values()) entry.then(({ root }) => dispose(root)).catch(() => {});
      cache.clear();
      renderer.dispose();
    },
  };
}
