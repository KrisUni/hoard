// 3D Focus: a lightweight spatial review environment for one model.
// Select objects, measure, cut sections, save board cameras and compare against other drafts or concept art.
// It never edits the model or its card. Cameras are saved to the board through onCameras.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { sharedEngine, addLights, modelStats } from './live3d.js';
import * as C from './coords.js';

const ICONS = {
  back: 'M15 18l-6-6 6-6',
  select: 'M5 3l14 10-7 1-3 7L5 3z',
  measure: 'M3 17L17 3l4 4L7 21zM7 13l2 2m1-5l2 2m1-5l2 2',
  section: 'M4 7l8-4 8 4v10l-8 4-8-4zM4 12h16',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 100-8 4 4 0 000 8z',
  compare: 'M12 3v18M4 6h5v12H4zm11 0h5v12h-5z',
  details: 'M12 8h.01M12 11v5m9-4a9 9 0 11-18 0 9 9 0 0118 0z',
  frame: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  remove: 'M5 7h14m-12 0 1 13h8l1-13M9 7V4h6v3m-5 4v5m4-5v5',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zm10 3a3 3 0 100-6 3 3 0 000 6z',
  hidden: 'M3 3l18 18M10.6 5.1A10 10 0 0112 5c6.5 0 10 7 10 7a17 17 0 01-3.2 4.1M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7a9.6 9.6 0 005.4-1.6',
  plus: 'M12 5v14M5 12h14',
  swap: 'M7 7h13l-4-4m4 14H4l4 4',
  sheet: 'M3 5h8v6H3zm10 0h8v6h-8zM3 13h8v6H3zm10 0h8v6h-8z',
};
const TOOLS = [
  ['select', 'Select', 'V'],
  ['measure', 'Measure', 'M'],
  ['section', 'Section', 'S'],
  ['camera', 'Camera', 'C'],
  ['compare', 'Compare', 'K'],
];
const HINTS = {
  select: 'Click an object to inspect it. Drag to orbit, middle-drag or right-drag to pan, scroll to zoom.',
  measure: 'Click two points on the model. Points snap to nearby vertices. Esc cancels the first point.',
  section: 'Cut the model along an axis to look inside. Nothing is changed.',
  camera: 'Frame a view and save it. Saved cameras belong to this board and work for every model on it.',
  compare: 'Compare with another draft or with concept art, from the same viewpoint.',
};
const SHADING = [['shaded', 'Shaded'], ['wireframe', 'Wireframe'], ['orientation', 'Face orientation'], ['slope', 'Walkable slope']];
const OVERLAYS = [
  ['grid', 'Grid', '1 m floor grid'],
  ['bounds', 'Bounds', 'Bounding box with width, depth and height'],
  ['origins', 'Origins', 'Object origins and their axes'],
  ['human', 'Human', 'A 1.8 m figure for scale'],
  ['capsule', 'Player capsule', 'A collision capsule you can size'],
];
const MODES = [['slider', 'Slider'], ['side', 'Side by side'], ['overlay', 'Overlay'], ['difference', 'Difference'], ['ab', 'A/B']];
const VIEWS = [['perspective', 'Persp', '5'], ['front', 'Front', '1'], ['right', 'Right', '3'], ['top', 'Top', '7']];
const MINT = 0x8ef0b9, CORAL = 0xff6b73, AMBER = 0xffdb70, BACKGROUND = 0x161c1c;
const CAPSULE_KEY = 'hoard-focus3d-capsule';
const TOGGLE = 'type="button" aria-pressed="false"';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icon = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const triangles = (mesh) => Math.round((mesh.geometry?.index ? mesh.geometry.index.count : mesh.geometry?.attributes.position?.count || 0) / 3);
const sizeText = (box) => C.dimensions(box.min.toArray(), box.max.toArray()).map((v) => +v.toFixed(2)).join(' × ');

// Face orientation (front blue, back red) and walkable slope, both clipped by the section plane.
const CLIP_VERTEX = '#include <clipping_planes_pars_vertex>\n';
function orientationMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, clipping: true,
    vertexShader: `${CLIP_VERTEX}void main() {
      #include <begin_vertex>
      #include <project_vertex>
      #include <clipping_planes_vertex>
    }`,
    fragmentShader: `#include <clipping_planes_pars_fragment>
    void main() {
      #include <clipping_planes_fragment>
      gl_FragColor = gl_FrontFacing ? vec4(.27, .47, .93, 1.) : vec4(.86, .26, .31, 1.);
    }`,
  });
}
function slopeMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, clipping: true,
    uniforms: { limit: { value: Math.cos(THREE.MathUtils.degToRad(44)) } },
    vertexShader: `${CLIP_VERTEX}varying vec3 vNormal;
    void main() {
      vNormal = normalize(mat3(modelMatrix) * normal);
      #include <begin_vertex>
      #include <project_vertex>
      #include <clipping_planes_vertex>
    }`,
    fragmentShader: `#include <clipping_planes_pars_fragment>
    uniform float limit;
    varying vec3 vNormal;
    void main() {
      #include <clipping_planes_fragment>
      vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1. : -1.);
      float light = .55 + .45 * max(dot(n, normalize(vec3(-.3, 1., .5))), 0.);
      vec3 color = n.y >= limit ? vec3(.45, .86, .6) : n.y > .17 ? vec3(.95, .42, .42) : vec3(.42, .46, .46);
      gl_FragColor = vec4(color * light, 1.);
    }`,
  });
}

// Each Focus works on its own copy: shared geometry, cloned materials. The cached model is never altered.
function cloneModel(source) {
  const model = source.clone(true);
  model.traverse((node) => {
    if (!node.isMesh) return;
    const base = Array.isArray(node.material) ? node.material.map((m) => m.clone()) : node.material.clone();
    [node.material].flat().forEach((source, index) => Object.assign([base].flat()[index].userData, { source: source.uuid, side: source.side, transparent: source.transparent, opacity: source.opacity }));
    node.userData.base = base;
    node.material = base;
  });
  model.updateMatrixWorld(true);
  return model;
}
function disposeClone(model) {
  model?.traverse((node) => { for (const material of [node.userData?.base].flat().filter(Boolean)) material.dispose(); });
  model?.parent?.remove(model);
}

// An object is what Blender exported as one object: a mesh, or a group of primitives of one mesh.
function objectOf(mesh, model) {
  let node = mesh;
  if (node.parent && node.parent !== model && node.parent.isGroup && node.parent.children.every((child) => child.isMesh)) node = node.parent;
  return node;
}
function objectsOf(model) {
  const seen = new Set();
  model.traverse((node) => { if (node.isMesh) seen.add(objectOf(node, model)); });
  return [...seen];
}
function describe(object) {
  let tris = 0;
  const materials = new Set();
  object.traverse((node) => {
    if (!node.isMesh) return;
    tris += triangles(node);
    for (const material of [node.userData.base || node.material].flat()) materials.add(material?.name || 'Unnamed material');
  });
  const box = new THREE.Box3().setFromObject(object);
  const origin = object.getWorldPosition(new THREE.Vector3());
  return { name: object.name || 'Unnamed object', triangles: tris, materials: [...materials], box, origin: C.toZup(origin.toArray()) };
}

function figure(color) {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color, roughness: .8, transparent: true, opacity: .92 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(.19, 1.17, 6, 16), material);
  body.position.y = .775;
  const head = new THREE.Mesh(new THREE.SphereGeometry(.115, 20, 14), material);
  head.position.y = 1.685;
  group.add(body, head);
  return group;
}

export function openFocus3d({ root, title = 'Model', subtitle = '', url, cameras = [], others = [], phases = [], initialTool = 'select', onCameras, onDetails, onClose } = {}) {
  const existing = root.querySelector('.hoard-focus3d[open]');
  if (existing) return existing.focus3d;
  const engine = sharedEngine();  // throws a friendly error without WebGL
  const { renderer, canvas } = engine;
  const doc = root.ownerDocument;
  const dialog = doc.createElement('dialog');
  dialog.className = 'hoard-focus hoard-focus3d';
  dialog.setAttribute('aria-label', '3D Focus');
  const references = others.filter((other) => other.kind === 'image');
  const option = (other) => `<option value="${esc(other.id)}">${esc(other.label)}</option>`;
  const grouped = (list) => [...new Set(list.map((other) => other.group || 'Board'))]
    .map((group) => `<optgroup label="${esc(group)}">${list.filter((other) => (other.group || 'Board') === group).map(option).join('')}</optgroup>`).join('');
  const segmented = (name, entries) => `<div class="f3-segments" role="group">${entries.map(([value, label]) => `<button ${TOGGLE} class="hf-button" data-f3-${name}="${value}">${esc(label)}</button>`).join('')}</div>`;
  dialog.innerHTML = `
    <header class="hf-header">
      <div class="hf-identity">
        <button type="button" data-f3-action="close" class="hf-button hf-icon" title="Close 3D Focus (Esc)" aria-label="Close 3D Focus">${icon('back')}</button>
        <div><h2>3D Focus</h2><p class="hf-title"></p></div>
      </div>
      <p class="f3-status" role="status"></p>
      <div class="hf-header-actions">
        ${onDetails ? `<button type="button" class="hf-button" data-f3-action="details" title="Card details">${icon('details')}<span>Details</span></button>` : ''}
      </div>
    </header>
    <div class="hf-workspace">
      <nav class="hf-toolbar" aria-label="3D Focus tools">
        ${TOOLS.map(([tool, label, key]) => `<button ${TOGGLE} class="hf-tool" data-f3-tool="${tool}" title="${label} (${key})" aria-label="${label}" aria-keyshortcuts="${key}">${icon(tool, 19)}<span>${label}</span></button>`).join('')}
      </nav>
      <div class="hf-stage f3-stage" data-tool="select" tabindex="-1">
        <div class="f3-view"></div>
        <div class="f3-gate" hidden><img class="f3-reference" alt="" hidden></div>
        <div class="f3-labels" aria-hidden="true"></div>
        <div class="f3-cursor" hidden></div>
        <div class="f3-split" hidden role="slider" aria-label="Comparison divider" aria-valuemin="0" aria-valuemax="100" tabindex="0"><span>A</span><span>B</span></div>
        <div class="f3-badge" hidden></div>
        <p class="hf-stage-message" role="status">Loading model…</p>
        <section class="f3-sheet" hidden aria-label="Phases from this camera">
          <header><h3>Phases from <span></span></h3><button type="button" class="hf-button" data-f3-action="closeSheet">Close</button></header>
          <div class="f3-sheet-grid"></div>
        </section>
      </div>
      <aside class="hf-side f3-side" aria-label="Tool settings and view">
        <section class="hf-properties">
          <h3 class="f3-panel-title"></h3>
          <p class="hf-hint"></p>
          <div class="f3-panel" data-panel="select">
            <div class="f3-object" hidden></div>
            <h4>Objects <span class="f3-count"></span></h4>
            <div class="f3-objects" role="group" aria-label="Objects"></div>
          </div>
          <div class="f3-panel" data-panel="measure" hidden>
            <div class="f3-measures"></div>
            <button type="button" class="hf-button" data-f3-action="clearMeasures" hidden>Clear measurements</button>
          </div>
          <div class="f3-panel" data-panel="section" hidden>
            <label>Cut along</label>
            ${segmented('axis', [['off', 'Off'], ['x', 'X'], ['y', 'Y'], ['z', 'Z']])}
            <label class="hf-range">Position <output data-f3-out="section"></output><input type="range" min="0" max="1000" value="500" data-f3-input="section"></label>
            <button ${TOGGLE} class="hf-button" data-f3-action="flipSection">Flip side</button>
          </div>
          <div class="f3-panel" data-panel="camera" hidden>
            ${segmented('projection', [['perspective', 'Perspective'], ['orthographic', 'Orthographic']])}
            <label class="hf-range" data-f3-lens>Lens <output data-f3-out="lens"></output><input type="range" min="12" max="200" step="1" value="35" data-f3-input="lens"></label>
            <p class="f3-meta" data-f3-out="scale" hidden></p>
            <label class="f3-field">Aspect<select data-f3-input="aspect">${C.ASPECTS.map(([label, value]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
            <label class="f3-check"><input type="checkbox" data-f3-input="gate"> Show camera frame</label>
            <button type="button" class="hf-button f3-primary" data-f3-action="saveCamera">${icon('plus', 16)}Save view as camera</button>
            <h4>Board cameras <span class="f3-count" data-f3-out="cameras"></span></h4>
            <div class="f3-cameras" role="group" aria-label="Saved cameras"></div>
            <div class="f3-camera-edit" hidden>
              <label class="f3-field">Name<input data-f3-input="cameraName" maxlength="80"></label>
              <div class="f3-row">
                <button type="button" class="hf-button" data-f3-action="updateCamera" title="Replace this camera with the current view">Update to view</button>
                <button type="button" class="hf-button hf-icon" data-f3-action="deleteCamera" title="Delete camera" aria-label="Delete camera">${icon('remove')}</button>
              </div>
              <label class="f3-field">Reference image<select data-f3-input="reference"><option value="">None</option>${grouped(references)}</select></label>
              <label class="hf-range" data-f3-refopacity hidden>Reference opacity <output data-f3-out="refOpacity"></output><input type="range" min="0" max="100" value="50" data-f3-input="refOpacity"></label>
              <button type="button" class="hf-button" data-f3-action="sheet" ${phases.length ? '' : 'disabled'} title="Show every phase of this board from this camera">${icon('sheet', 16)}Phases from this camera</button>
            </div>
          </div>
          <div class="f3-panel" data-panel="compare" hidden>
            <label class="f3-field">Compare with<select data-f3-input="compare"><option value="">Nothing</option>${grouped(others)}</select></label>
            ${segmented('mode', MODES)}
            <label class="hf-range" data-f3-opacity hidden>Opacity <output data-f3-out="opacity"></output><input type="range" min="5" max="100" value="50" data-f3-input="opacity"></label>
            <button type="button" class="hf-button" data-f3-action="swap" title="Switch between A and B (X)" hidden>${icon('swap', 16)}Show B</button>
            <p class="f3-meta" data-f3-out="compare"></p>
          </div>
        </section>
        <section class="hf-properties f3-view-settings">
          <h3>View</h3>
          <label class="f3-field">Shading<select data-f3-input="shading">${SHADING.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
          <label class="hf-range" data-f3-slope hidden>Walkable up to <output data-f3-out="slope"></output><input type="range" min="10" max="70" value="44" data-f3-input="slope"></label>
          <div class="f3-overlays">${OVERLAYS.map(([key, label, hint]) => `<label class="f3-check" title="${esc(hint)}"><input type="checkbox" data-f3-overlay="${key}"> ${label}</label>`).join('')}</div>
          <div class="f3-capsule" hidden>
            <label class="f3-field">Capsule height (m)<input type="number" min="0.3" max="10" step="0.05" data-f3-input="capsuleHeight"></label>
            <label class="f3-field">Capsule radius (m)<input type="number" min="0.05" max="3" step="0.05" data-f3-input="capsuleRadius"></label>
          </div>
          <button ${TOGGLE} type="button" class="hf-button" data-f3-action="place" hidden title="Click the model to stand the figures there">Place figures on the model</button>
        </section>
      </aside>
    </div>
    <footer class="hf-footer">
      <div class="hf-footer-info"><span class="f3-stats"></span><span class="f3-axes" title="Hoard uses Blender's convention: Z up, metres">Z up · metres</span></div>
      <div class="hf-zoom" role="group" aria-label="Views">
        <button ${TOGGLE} class="hf-button hf-icon hf-side-toggle" data-f3-action="side" aria-label="Show tool settings" title="Show tool settings">${icon('sheet')}</button>
        ${VIEWS.map(([view, label, key]) => `<button type="button" class="hf-button" data-f3-view="${view}" title="${label} view (${key})">${label}</button>`).join('')}
        <button type="button" class="hf-button hf-icon" data-f3-action="frame" title="Frame the selection or model (F)" aria-label="Frame">${icon('frame')}</button>
      </div>
    </footer>`;
  root.append(dialog);

  const query = (selector) => dialog.querySelector(selector);
  const all = (selector) => [...dialog.querySelectorAll(selector)];
  const input = (name) => query(`[data-f3-input="${name}"]`);
  const out = (name) => query(`[data-f3-out="${name}"]`);
  const stage = query('.f3-stage');
  const viewHost = query('.f3-view');
  const gateElement = query('.f3-gate');
  const referenceImage = query('.f3-reference');
  const labelsHost = query('.f3-labels');
  const cursor = query('.f3-cursor');
  const splitter = query('.f3-split');
  const badge = query('.f3-badge');
  const message = query('.hf-stage-message');
  const status = query('.f3-status');
  query('.hf-title').textContent = [title, subtitle].filter(Boolean).join(' · ');

  // ----- scene -----
  const scenes = { a: addLights(new THREE.Scene()), b: addLights(new THREE.Scene()), helpers: addLights(new THREE.Scene()) };
  scenes.a.background = new THREE.Color(BACKGROUND);
  const perspective = new THREE.PerspectiveCamera(40, 1, .01, 1000);
  const orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 1000);
  let camera = perspective;
  const controls = new OrbitControls(camera, canvas);
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
  controls.zoomSpeed = .9;
  controls.rotateSpeed = .7;
  renderer.localClippingEnabled = true;
  const raycaster = new THREE.Raycaster();
  const materials = { orientation: orientationMaterial(), slope: slopeMaterial(),
    diffA: new THREE.MeshLambertMaterial({ color: 0x3fc47c, blending: THREE.AdditiveBlending, transparent: true }),
    diffB: new THREE.MeshLambertMaterial({ color: 0xc8405a, blending: THREE.AdditiveBlending, transparent: true }) };
  const helpers = { grid: null, bounds: null, origins: new THREE.Group(), human: figure(0xd9e4df), capsule: null, selection: null,
    measures: new THREE.Group(), section: null };
  scenes.helpers.add(helpers.origins, helpers.measures, helpers.human);

  let model = null, info = null, fitBox = null, fitSphere = null;
  let tool = TOOLS.some(([key]) => key === initialTool) ? initialTool : 'select';
  let selected = null;
  const hiddenObjects = new Set();
  const measures = [];
  let pending = null, hover = null;
  const section = { axis: 'off', offset: .5, flip: false };
  const plane = new THREE.Plane();
  const view = { projection: 'perspective', lens: 35, aspect: 16 / 9, orthoHeight: 10, gate: false };
  const shading = { mode: 'shaded', slope: 44 };
  const overlays = { grid: true, bounds: false, origins: false, human: false, capsule: false };
  let capsule = { height: 1.8, radius: .4 };
  try { const saved = JSON.parse(globalThis.localStorage?.getItem(CAPSULE_KEY) || 'null'); if (saved?.height > 0 && saved?.radius > 0) capsule = saved; } catch {}
  let figureAt = null, placing = false;
  let cameraList = Array.isArray(cameras) ? structuredClone(cameras) : [];
  let activeCamera = null;
  const compare = { id: '', other: null, model: null, mode: 'slider', opacity: .5, split: .5, showB: false, loading: 0 };
  let frameRequest = 0;
  let closed = false;
  const retained = new Set();
  const labels = [];  // { element, point: Vector3, key }

  function say(text) { status.textContent = text; }
  function request() { if (!frameRequest && !closed) frameRequest = requestAnimationFrame(draw); }
  controls.addEventListener('change', () => { if (activeCamera && !applyingCamera) markCameraMoved(); request(); });

  // ----- projection, frame and camera -----
  const size = () => ({ width: Math.max(1, viewHost.clientWidth), height: Math.max(1, viewHost.clientHeight) });
  function currentGate() { const { width, height } = size(); return C.gate(width, height, view.aspect); }
  function updateProjection(aspectOverride) {
    const { width, height } = size();
    const frameBox = currentGate();
    const aspect = aspectOverride || width / height;
    perspective.fov = C.viewFov(C.fovFromLens(view.lens, view.aspect), height, frameBox.height);
    perspective.aspect = aspect;
    const half = view.orthoHeight * height / frameBox.height / 2;
    orthographic.top = half; orthographic.bottom = -half;
    orthographic.left = -half * aspect; orthographic.right = half * aspect;
    const radius = fitSphere?.radius || 10;
    perspective.near = radius / 500; perspective.far = radius * 400;
    orthographic.near = -radius * 400; orthographic.far = radius * 400;
    perspective.updateProjectionMatrix();
    orthographic.updateProjectionMatrix();
  }
  function placeGate() {
    const side = !!compare.model && compare.mode === 'side';
    const visible = !side && (view.gate || tool === 'camera' && !!referenceFor(activeCamera) || compare.other?.kind === 'image');
    gateElement.hidden = !visible;
    if (!visible) return;
    const g = currentGate();
    Object.assign(gateElement.style, { left: `${g.x}px`, top: `${g.y}px`, width: `${g.width}px`, height: `${g.height}px` });
  }
  function resize() {
    const { width, height } = size();
    renderer.setSize(width, height, false);
    updateProjection();
    placeGate();
    request();
  }
  const observer = new ResizeObserver(resize);

  function useProjection(projection) {
    if (projection === view.projection) return;
    const target = controls.target.clone();
    const direction = camera.position.clone().sub(target);
    const distance = direction.length() || fitSphere?.radius * 3 || 10;
    const halfFov = THREE.MathUtils.degToRad(C.fovFromLens(view.lens, view.aspect)) / 2;
    if (projection === 'orthographic') {
      view.orthoHeight = 2 * distance * Math.tan(halfFov);
      orthographic.zoom = 1;
      orthographic.position.copy(camera.position);
      orthographic.quaternion.copy(camera.quaternion);
      camera = orthographic;
    } else {
      const height = view.orthoHeight / orthographic.zoom;
      const restored = height / 2 / Math.tan(halfFov);
      perspective.position.copy(target).addScaledVector(direction.normalize(), restored);
      perspective.quaternion.copy(camera.quaternion);
      camera = perspective;
    }
    view.projection = projection;
    controls.object = camera;
    updateProjection();
    controls.update();
    syncCameraPanel();
    request();
  }

  function frameObject(object = selected || model) {
    if (!object) return;
    const box = new THREE.Box3().setFromObject(object);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 1e-3);
    const direction = camera.position.clone().sub(controls.target);
    if (direction.lengthSq() < 1e-9) direction.set(1, .7, 1.25);
    direction.normalize();
    const halfFov = THREE.MathUtils.degToRad(C.fovFromLens(view.lens, Math.min(view.aspect, 1))) / 2;
    controls.target.copy(sphere.center);
    if (view.projection === 'orthographic') {
      // Fit the box as seen along the view direction, inside the camera frame.
      camera.position.copy(sphere.center).addScaledVector(direction, radius * 4);
      camera.lookAt(sphere.center);
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      let wide = 0, tall = 0;
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
        const corner = new THREE.Vector3(x, y, z).sub(sphere.center);
        wide = Math.max(wide, Math.abs(corner.dot(right)));
        tall = Math.max(tall, Math.abs(corner.dot(up)));
      }
      view.orthoHeight = Math.max(tall * 2, wide * 2 / view.aspect, 1e-3) * 1.12;
      orthographic.zoom = 1;
    } else {
      camera.position.copy(sphere.center).addScaledVector(direction, radius / Math.sin(halfFov) * 1.08);
    }
    updateProjection();
    controls.update();
    request();
  }

  function standardView(name) {
    if (!fitSphere) return;
    if (name === 'perspective') {
      useProjection('perspective');
      camera.position.copy(controls.target).add(new THREE.Vector3(1, .7, 1.25));
      frameObject(model);
      return;
    }
    // Blender's numpad views: front looks along +Y (glTF -Z), right along -X, top straight down.
    const directions = { front: [0, 0, 1], right: [1, 0, 0], top: [0, 1, 1e-4] };
    useProjection('orthographic');
    controls.target.copy(fitSphere.center);
    camera.position.copy(fitSphere.center).add(new THREE.Vector3(...directions[name]).normalize().multiplyScalar(fitSphere.radius * 4));
    frameObject(model);
    say(`${name[0].toUpperCase()}${name.slice(1)} view, orthographic`);
  }

  // ----- saved cameras -----
  let applyingCamera = false;
  function poseRecord(base = {}) {
    return C.cameraRecord({
      ...base, projection: view.projection, position: camera.position.toArray(), quaternion: camera.quaternion.toArray(),
      target: controls.target.toArray(), lens: view.lens, aspect: view.aspect, height: view.orthoHeight / orthographic.zoom,
    });
  }
  function applyCamera(record) {
    const pose = C.cameraPose(record);
    applyingCamera = true;
    view.aspect = pose.aspect;
    view.lens = pose.lens;
    if (pose.projection === 'orthographic') { view.orthoHeight = pose.height; orthographic.zoom = 1; }
    camera = pose.projection === 'orthographic' ? orthographic : perspective;
    view.projection = pose.projection;
    controls.object = camera;
    camera.position.fromArray(pose.position);
    camera.quaternion.fromArray(pose.quaternion);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const target = pose.target ? new THREE.Vector3(...pose.target)
      : camera.position.clone().addScaledVector(forward, fitSphere ? camera.position.distanceTo(fitSphere.center) : 10);
    controls.target.copy(target);
    updateProjection();
    controls.update();
    // OrbitControls looks at the target; restore the saved orientation in case the target was off-axis.
    camera.quaternion.fromArray(pose.quaternion);
    applyingCamera = false;
    activeCamera = record;
    cameraMoved = false;
    showReference();
    placeGate();
    syncCameraPanel();
    request();
  }
  let cameraMoved = false;
  function markCameraMoved() {
    if (cameraMoved) return;
    cameraMoved = true;
    renderCameraList();
  }
  function commitCameras(text) {
    try {
      onCameras?.(structuredClone(cameraList));
      say(text);
    } catch (error) {
      say(error?.message || 'Hoard could not save the cameras.');
    }
    renderCameraList();
  }
  function saveCamera() {
    let n = cameraList.length + 1;
    while (cameraList.some((entry) => entry.name === `Camera ${n}`)) n += 1;
    const record = poseRecord({ id: uid(), name: `Camera ${n}` });
    cameraList.push(record);
    activeCamera = record;
    cameraMoved = false;
    commitCameras(`${record.name} saved to this board`);
    syncCameraPanel();
    input('cameraName').focus();
    input('cameraName').select?.();
  }
  function updateCamera() {
    if (!activeCamera) return;
    const index = cameraList.findIndex((entry) => entry.id === activeCamera.id);
    if (index < 0) return;
    const record = poseRecord({ id: activeCamera.id, name: activeCamera.name, created: activeCamera.created, reference: activeCamera.reference || null });
    record.updated = new Date().toISOString();
    cameraList[index] = activeCamera = record;
    cameraMoved = false;
    commitCameras(`${record.name} updated`);
  }
  function deleteCamera() {
    if (!activeCamera) return;
    const name = activeCamera.name;
    cameraList = cameraList.filter((entry) => entry.id !== activeCamera.id);
    activeCamera = null;
    showReference();
    placeGate();
    commitCameras(`${name} deleted. Undo on the board restores it.`);
    syncCameraPanel();
  }
  function renameCamera(name) {
    if (!activeCamera) return;
    const clean = String(name || '').trim().slice(0, 80);
    if (!clean || clean === activeCamera.name) return;
    activeCamera.name = clean;
    const stored = cameraList.find((entry) => entry.id === activeCamera.id);
    if (stored) stored.name = clean;
    commitCameras(`Camera renamed to ${clean}`);
  }
  function setReference(id) {
    if (!activeCamera) return;
    const other = references.find((entry) => entry.id === id);
    const stored = cameraList.find((entry) => entry.id === activeCamera.id) || activeCamera;
    if (other) stored.reference = { ...(other.ref || {}), label: other.label };
    else delete stored.reference;
    activeCamera = stored;
    showReference(true);
    commitCameras(other ? `Reference set to ${other.label}. Line the model up with it, then Update to view.` : 'Reference removed');
  }
  function referenceFor(record) {
    const ref = record?.reference;
    if (!ref) return null;
    return references.find((entry) => entry.ref && entry.ref.cardId === ref.cardId && entry.ref.revisionId === ref.revisionId && entry.ref.stage === ref.stage) || null;
  }
  function showReference(matchAspect = false) {
    // Concept art for a camera shows while framing it. A comparison stays on in every tool until cleared.
    const other = tool === 'camera' ? referenceFor(activeCamera) : null;
    const imageCompare = compare.other?.kind === 'image' ? compare.other : null;
    const shown = imageCompare || other;
    referenceImage.hidden = !shown;
    query('[data-f3-refopacity]').hidden = !other;
    if (!shown) { referenceImage.removeAttribute('src'); return; }
    if (referenceImage.getAttribute('src') !== shown.url) referenceImage.src = shown.url;
    referenceImage.onload = () => {
      // Concept art sets the camera's aspect, so the frame matches the painting.
      if (matchAspect && !imageCompare && referenceImage.naturalWidth && referenceImage.naturalHeight) {
        view.aspect = referenceImage.naturalWidth / referenceImage.naturalHeight;
        updateProjection();
        syncCameraPanel();
      }
      placeGate();
      request();
    };
    applyImageCompare();
  }
  function renderCameraList() {
    const list = query('.f3-cameras');
    out('cameras').textContent = cameraList.length || '';
    list.innerHTML = cameraList.length ? cameraList.map((entry) => {
      const active = entry.id === activeCamera?.id;
      const meta = `${entry.projection === 'orthographic' ? 'Ortho' : `${Math.round(entry.lens)} mm`} · ${C.aspectLabel(entry.aspect)}${entry.reference ? ' · reference' : ''}${active && cameraMoved ? ' · moved' : ''}`;
      return `<button type="button" class="hf-layer f3-camera" data-f3-camera="${esc(entry.id)}" aria-pressed="${active}"><span>${esc(entry.name)}</span><small>${esc(meta)}</small></button>`;
    }).join('') : '<p class="hf-layer-empty">No cameras on this board yet.</p>';
  }
  function syncCameraPanel() {
    for (const button of all('[data-f3-projection]')) button.setAttribute('aria-pressed', String(button.dataset.f3Projection === view.projection));
    query('[data-f3-lens]').hidden = view.projection !== 'perspective';
    input('lens').value = String(Math.round(view.lens));
    out('lens').textContent = `${Math.round(view.lens)} mm`;
    const scale = out('scale');
    scale.hidden = view.projection !== 'orthographic';
    scale.textContent = `Orthographic scale ${C.metres(C.orthoScale(view.orthoHeight / orthographic.zoom, view.aspect))}`;
    const aspect = input('aspect');
    if (![...aspect.options].some((entry) => Math.abs(Number(entry.value) - view.aspect) < .005)) {
      aspect.insertAdjacentHTML('beforeend', `<option value="${view.aspect}">${C.aspectLabel(view.aspect)}</option>`);
    }
    for (const entry of aspect.options) entry.selected = Math.abs(Number(entry.value) - view.aspect) < .005;
    input('gate').checked = view.gate;
    const editor = query('.f3-camera-edit');
    editor.hidden = !activeCamera;
    if (activeCamera) {
      if (doc.activeElement !== input('cameraName')) input('cameraName').value = activeCamera.name;
      const ref = referenceFor(activeCamera);
      for (const entry of input('reference').querySelectorAll('option')) entry.selected = ref ? entry.value === ref.id : !entry.value;
    }
    renderCameraList();
  }

  // ----- shading, section and overlays -----
  function eachMesh(target, visit) { target?.traverse((node) => { if (node.isMesh) visit(node); }); }
  function applyShading() {
    const planes = section.axis === 'off' ? [] : [plane];
    materials.orientation.clippingPlanes = materials.slope.clippingPlanes = planes;
    materials.diffA.clippingPlanes = materials.diffB.clippingPlanes = planes;
    materials.slope.uniforms.limit.value = Math.cos(THREE.MathUtils.degToRad(shading.slope));
    for (const [target, isB] of [[model, false], [compare.model, true]]) {
      eachMesh(target, (mesh) => {
        const base = mesh.userData.base;
        for (const material of [base].flat()) {
          material.wireframe = shading.mode === 'wireframe';
          material.clippingPlanes = planes;
          material.side = planes.length ? THREE.DoubleSide : material.userData.side;
          const ghost = isB && compare.mode === 'overlay';
          material.transparent = ghost || !!material.userData.transparent;
          material.opacity = ghost ? compare.opacity : material.userData.opacity ?? 1;
          material.depthWrite = !ghost;
          material.needsUpdate = true;
        }
        mesh.material = shading.mode === 'orientation' ? materials.orientation : shading.mode === 'slope' ? materials.slope : base;
      });
    }
    const difference = compare.model && compare.mode === 'difference';
    scenes.a.overrideMaterial = difference ? materials.diffA : null;
    scenes.b.overrideMaterial = difference ? materials.diffB : null;
    query('[data-f3-slope]').hidden = shading.mode !== 'slope';
    out('slope').textContent = `${shading.slope}°`;
    request();
  }
  function updateSection() {
    const disabled = section.axis === 'off';
    input('section').disabled = disabled;
    query('[data-f3-action="flipSection"]').disabled = disabled;
    query('[data-f3-action="flipSection"]').setAttribute('aria-pressed', String(section.flip));
    for (const button of all('[data-f3-axis]')) button.setAttribute('aria-pressed', String(button.dataset.f3Axis === section.axis));
    if (helpers.section) { scenes.helpers.remove(helpers.section); helpers.section.geometry.dispose(); helpers.section = null; }
    if (disabled || !fitBox) { out('section').textContent = ''; applyShading(); return; }
    const index = { x: 0, y: 1, z: 2 }[section.axis];
    const min = C.toZup(fitBox.min.toArray()), max = C.toZup(fitBox.max.toArray());
    const low = Math.min(min[index], max[index]), high = Math.max(min[index], max[index]);
    const position = low + (high - low) * section.offset;
    const axis = [0, 0, 0];
    axis[index] = 1;
    const normal = new THREE.Vector3(...C.fromZup(axis));
    if (section.flip) plane.set(normal, -position); else plane.set(normal.negate(), position);
    out('section').textContent = `${section.axis.toUpperCase()} = ${C.metres(position)}`;
    // An outline of the cut, sized to the model.
    const corners = [];
    const across = [0, 1, 2].filter((i) => i !== index);
    const lo = [Math.min(min[0], max[0]), Math.min(min[1], max[1]), Math.min(min[2], max[2])];
    const hi = [Math.max(min[0], max[0]), Math.max(min[1], max[1]), Math.max(min[2], max[2])];
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const point = [0, 0, 0];
      point[index] = position;
      point[across[0]] = u ? hi[across[0]] : lo[across[0]];
      point[across[1]] = v ? hi[across[1]] : lo[across[1]];
      corners.push(new THREE.Vector3(...C.fromZup(point)));
    }
    helpers.section = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(corners), new THREE.LineBasicMaterial({ color: MINT, transparent: true, opacity: .8 }));
    scenes.helpers.add(helpers.section);
    applyShading();
  }

  function addLabel(key, point, text, css = '') {
    const element = doc.createElement('span');
    element.className = `f3-label ${css}`;
    element.textContent = text;
    labelsHost.append(element);
    labels.push({ key, point: point.clone(), element });
  }
  function removeLabels(key) {
    for (let i = labels.length - 1; i >= 0; i--) if (labels[i].key === key) { labels[i].element.remove(); labels.splice(i, 1); }
  }

  function rebuildOverlays() {
    if (!fitBox) return;
    const extentBox = fitBox.getSize(new THREE.Vector3());
    const center = fitBox.getCenter(new THREE.Vector3());
    const floor = fitBox.min.y;
    // Grid: 1 m cells, wider steps on very large models.
    if (helpers.grid) { scenes.helpers.remove(helpers.grid); helpers.grid.geometry.dispose(); helpers.grid.material.dispose(); }
    const extent = Math.max(extentBox.x, extentBox.z, 2) * 1.6 + 2;
    const step = extent > 400 ? 10 : 1;
    const cells = Math.ceil(extent / step);
    helpers.grid = new THREE.GridHelper(cells * step, cells, 0x46524f, 0x2b3533);
    helpers.grid.position.set(Math.round(center.x / step) * step, floor, Math.round(center.z / step) * step);
    helpers.grid.material.transparent = true;
    helpers.grid.material.opacity = .75;
    helpers.grid.visible = overlays.grid;
    scenes.helpers.add(helpers.grid);
    // Bounds with dimensions.
    if (helpers.bounds) { scenes.helpers.remove(helpers.bounds); helpers.bounds.geometry.dispose(); helpers.bounds.material.dispose(); }
    helpers.bounds = new THREE.Box3Helper(fitBox, new THREE.Color(0x6fc79a));
    helpers.bounds.visible = overlays.bounds;
    scenes.helpers.add(helpers.bounds);
    removeLabels('bounds');
    if (overlays.bounds) {
      const [width, depth, height] = C.dimensions(fitBox.min.toArray(), fitBox.max.toArray());
      addLabel('bounds', new THREE.Vector3(center.x, floor, fitBox.max.z), `W ${C.metres(width)}`, 'is-bounds');
      addLabel('bounds', new THREE.Vector3(fitBox.max.x, floor, center.z), `D ${C.metres(depth)}`, 'is-bounds');
      addLabel('bounds', new THREE.Vector3(fitBox.max.x, center.y, fitBox.max.z), `H ${C.metres(height)}`, 'is-bounds');
    }
    // Origins, coloured as in Blender: X red, Y green, Z (up) blue.
    for (const child of [...helpers.origins.children]) { helpers.origins.remove(child); child.geometry.dispose(); child.material.dispose(); }
    if (overlays.origins && model) {
      const axisLength = Math.max(fitSphere.radius * .07, .05);
      for (const object of objectsOf(model)) {
        const axes = new THREE.AxesHelper(axisLength);
        axes.setColors(new THREE.Color(0xff5c6c), new THREE.Color(0x5b9dff), new THREE.Color(0x7ee08e));
        axes.material.depthTest = false;
        axes.renderOrder = 5;
        object.getWorldPosition(axes.position);
        helpers.origins.add(axes);
      }
    }
    // Scale figures, beside the model unless placed on it.
    const spot = figureAt || new THREE.Vector3(fitBox.min.x - .6 - capsule.radius, floor, center.z);
    helpers.human.position.copy(spot);
    helpers.human.visible = overlays.human;
    if (helpers.capsule) { scenes.helpers.remove(helpers.capsule); helpers.capsule.geometry.dispose(); helpers.capsule.material.dispose(); }
    const body = Math.max(0, capsule.height - capsule.radius * 2);
    helpers.capsule = new THREE.Mesh(new THREE.CapsuleGeometry(capsule.radius, body, 6, 20),
      new THREE.MeshStandardMaterial({ color: AMBER, transparent: true, opacity: .38, depthWrite: false }));
    helpers.capsule.position.copy(spot).add(new THREE.Vector3(overlays.human ? .25 + capsule.radius : 0, capsule.height / 2, 0));
    helpers.capsule.visible = overlays.capsule;
    scenes.helpers.add(helpers.capsule);
    removeLabels('figures');
    if (overlays.human) addLabel('figures', spot.clone().add(new THREE.Vector3(0, 1.92, 0)), 'Human 1.8 m', 'is-figure');
    // The capsule label sits at its feet so it never covers the human's.
    if (overlays.capsule) addLabel('figures', helpers.capsule.position.clone().add(new THREE.Vector3(0, -capsule.height / 2 - .05, 0)), `Player ${C.metres(capsule.height)} · r ${C.metres(capsule.radius)}`, 'is-capsule is-below');
    query('.f3-capsule').hidden = !overlays.capsule;
    query('[data-f3-action="place"]').hidden = !overlays.human && !overlays.capsule;
    input('capsuleHeight').value = String(capsule.height);
    input('capsuleRadius').value = String(capsule.radius);
    for (const box of all('[data-f3-overlay]')) box.checked = !!overlays[box.dataset.f3Overlay];
    request();
  }

  // ----- selection and objects -----
  function select(object) {
    selected = object || null;
    if (helpers.selection) { scenes.helpers.remove(helpers.selection); helpers.selection.geometry.dispose(); helpers.selection.material.dispose(); helpers.selection = null; }
    const panel = query('.f3-object');
    if (!selected) { panel.hidden = true; renderObjects(); request(); return; }
    helpers.selection = new THREE.BoxHelper(selected, MINT);
    helpers.selection.material.depthTest = false;
    helpers.selection.renderOrder = 6;
    helpers.selection.visible = tool === 'select' || tool === 'measure';
    scenes.helpers.add(helpers.selection);
    const facts = describe(selected);
    panel.hidden = false;
    panel.innerHTML = `<strong>${esc(facts.name)}</strong>
      <dl><dt>Triangles</dt><dd>${facts.triangles.toLocaleString()}</dd>
      <dt>Size</dt><dd>${esc(sizeText(facts.box))} m</dd>
      <dt>Origin</dt><dd>${facts.origin.map((v) => +v.toFixed(2)).join(', ')}</dd>
      <dt>Materials</dt><dd>${esc(facts.materials.join(', '))}</dd></dl>`;
    renderObjects();
    say(`${facts.name} selected`);
    request();
  }
  function renderObjects() {
    if (!model) return;
    const list = objectsOf(model);
    query('.f3-count').textContent = list.length;
    query('.f3-objects').innerHTML = list.map((object, index) => {
      const name = object.name || `Object ${index + 1}`;
      const hidden = hiddenObjects.has(object);
      return `<div class="f3-object-row${hidden ? ' is-hidden' : ''}"><button type="button" class="hf-layer" data-f3-object="${index}" aria-pressed="${object === selected}"><span>${esc(name)}</span></button><button type="button" class="hf-button hf-icon f3-eye" data-f3-visibility="${index}" aria-pressed="${!hidden}" title="${hidden ? 'Show' : 'Hide'} ${esc(name)}" aria-label="${hidden ? 'Show' : 'Hide'} ${esc(name)}">${icon(hidden ? 'hidden' : 'eye', 16)}</button></div>`;
    }).join('');
  }

  // ----- picking and measuring -----
  function pointerNDC(event) {
    const rect = canvas.getBoundingClientRect();
    let x = (event.clientX - rect.left) / rect.width, y = (event.clientY - rect.top) / rect.height;
    if (compare.model && compare.mode === 'side') { if (x > .5) return null; x *= 2; }
    return new THREE.Vector2(x * 2 - 1, -(y * 2 - 1));
  }
  function hit(event) {
    if (!model) return null;
    const ndc = pointerNDC(event);
    if (!ndc) return null;
    if (compare.model && compare.mode === 'side') { updateProjection(size().width / 2 / size().height); }
    raycaster.setFromCamera(ndc, camera);
    const found = raycaster.intersectObject(model, true).find((entry) => entry.object.visible && isVisible(entry.object) &&
      (section.axis === 'off' || plane.distanceToPoint(entry.point) >= -1e-6));
    if (compare.model && compare.mode === 'side') updateProjection();
    return found || null;
  }
  function isVisible(object) {
    for (let node = object; node && node !== model; node = node.parent) if (!node.visible) return false;
    return true;
  }
  function screenOf(point) {
    const rect = canvas.getBoundingClientRect();
    const projected = point.clone().project(camera);
    return [(projected.x + 1) / 2 * rect.width, (1 - projected.y) / 2 * rect.height, projected.z];
  }
  // Snap to the nearest corner of the hit triangle when it is within 12 px.
  function snapped(found, event) {
    const geometry = found.object.geometry;
    const rect = canvas.getBoundingClientRect();
    const mouse = [event.clientX - rect.left, event.clientY - rect.top];
    let best = null, distance = 12;
    if (found.face && geometry?.attributes.position) {
      for (const index of [found.face.a, found.face.b, found.face.c]) {
        const vertex = new THREE.Vector3().fromBufferAttribute(geometry.attributes.position, index).applyMatrix4(found.object.matrixWorld);
        const [x, y] = screenOf(vertex);
        const gap = Math.hypot(x - mouse[0], y - mouse[1]);
        if (gap < distance) { best = vertex; distance = gap; }
      }
    }
    return { point: best || found.point.clone(), snapped: !!best };
  }
  function measureLine(a, b, color = MINT, opacity = 1) {
    const group = new THREE.Group();
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity }));
    const dots = new THREE.Points(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.PointsMaterial({ color, size: 7, sizeAttenuation: false, depthTest: false }));
    line.renderOrder = dots.renderOrder = 8;
    group.add(line, dots);
    return group;
  }
  function disposeGroup(group) {
    group.traverse((node) => { node.geometry?.dispose(); node.material?.dispose(); });
    group.parent?.remove(group);
  }
  function renderMeasures() {
    for (const child of [...helpers.measures.children]) disposeGroup(child);
    removeLabels('measure');
    for (const entry of measures) {
      helpers.measures.add(measureLine(entry.a, entry.b));
      const result = C.measure(C.toZup(entry.a.toArray()), C.toZup(entry.b.toArray()));
      addLabel('measure', entry.a.clone().lerp(entry.b, .5), C.metres(result.distance), 'is-measure');
    }
    if (pending) {
      const end = hover || pending;
      helpers.measures.add(measureLine(pending, end, MINT, .55));
      if (hover) addLabel('measure', pending.clone().lerp(hover, .5), C.metres(pending.distanceTo(hover)), 'is-measure is-pending');
    }
    const list = query('.f3-measures');
    list.innerHTML = measures.length ? measures.map((entry, index) => {
      const result = C.measure(C.toZup(entry.a.toArray()), C.toZup(entry.b.toArray()));
      return `<div class="f3-measure" data-f3-measure-row="${index}"><div><strong>${C.metres(result.distance)}</strong><small>Horizontal ${C.metres(result.horizontal)} · Height ${C.metres(result.vertical)}</small></div><button type="button" class="hf-button hf-icon" data-f3-measure="${index}" title="Remove measurement" aria-label="Remove measurement ${index + 1}">${icon('remove', 16)}</button></div>`;
    }).join('') : `<p class="hf-layer-empty">${pending ? 'Click the second point.' : 'No measurements yet.'}</p>`;
    query('[data-f3-action="clearMeasures"]').hidden = !measures.length;
    request();
  }
  function measureClick(event) {
    const found = hit(event);
    if (!found) { say('Click on the model to measure.'); return; }
    const { point } = snapped(found, event);
    if (!pending) { pending = point; hover = null; renderMeasures(); return; }
    measures.push({ id: uid(), a: pending, b: point });
    pending = hover = null;
    renderMeasures();
    const result = C.measure(C.toZup(measures.at(-1).a.toArray()), C.toZup(point.toArray()));
    say(`Distance ${C.metres(result.distance)}, height ${C.metres(result.vertical)}`);
  }
  function moveCursor(event) {
    if (tool !== 'measure' && !placing) { cursor.hidden = true; return; }
    const found = hit(event);
    if (!found) { cursor.hidden = true; if (pending && hover) { hover = null; renderMeasures(); } return; }
    const { point, snapped: onVertex } = snapped(found, event);
    const [x, y] = screenOf(point);
    cursor.hidden = false;
    cursor.classList.toggle('is-snapped', onVertex);
    cursor.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    if (pending) { hover = point; renderMeasures(); }
  }

  // ----- compare -----
  async function setCompare(id) {
    const other = others.find((entry) => entry.id === id) || null;
    const ticket = ++compare.loading;
    if (compare.model) { disposeClone(compare.model); compare.model = null; }
    if (compare.other?.kind === 'model' && retained.has(compare.other.url)) { engine.release(compare.other.url); retained.delete(compare.other.url); }
    compare.id = other ? id : '';
    compare.other = other;
    compare.showB = false;
    if (other?.kind === 'image' && (compare.mode === 'side' || compare.mode === 'difference')) compare.mode = 'overlay';
    if (other?.kind === 'model') {
      say(`Loading ${other.label}…`);
      engine.retain(other.url);
      retained.add(other.url);
      try {
        const { root: source } = await engine.load(other.url);
        if (ticket !== compare.loading || closed) return;
        compare.model = cloneModel(source);
        scenes.b.add(compare.model);
        say(`Comparing with ${other.label}`);
      } catch {
        if (ticket !== compare.loading) return;
        say(`${other.label} could not be loaded.`);
        compare.other = null;
        compare.id = '';
      }
    } else if (other) say(`Comparing with ${other.label}`);
    syncCompare();
  }
  function syncCompare() {
    const other = compare.other;
    for (const button of all('[data-f3-mode]')) {
      const mode = button.dataset.f3Mode;
      button.disabled = !other || (other.kind === 'image' && (mode === 'side' || mode === 'difference'));
      button.setAttribute('aria-pressed', String(!!other && mode === compare.mode));
    }
    for (const entry of input('compare').options) entry.selected = entry.value === compare.id;
    const opacity = query('[data-f3-opacity]');
    opacity.hidden = !other || compare.mode !== 'overlay';
    input('opacity').value = String(Math.round(compare.opacity * 100));
    out('opacity').textContent = `${Math.round(compare.opacity * 100)}%`;
    const swap = query('[data-f3-action="swap"]');
    swap.hidden = !other || compare.mode !== 'ab';
    swap.lastChild.textContent = compare.showB ? 'Show A' : 'Show B';
    out('compare').textContent = other ? `A is this card. B is ${other.label}.${other.kind === 'model' ? ' Both use the same world coordinates.' : ' Concept art is shown in the camera frame.'}` : '';
    splitter.hidden = !other || compare.mode !== 'slider';
    splitter.style.left = `${compare.split * 100}%`;
    splitter.setAttribute('aria-valuenow', String(Math.round(compare.split * 100)));
    badge.hidden = !other || (compare.mode !== 'ab' && compare.mode !== 'side');
    badge.classList.toggle('is-side', compare.mode === 'side');
    badge.innerHTML = compare.mode === 'side' ? `<span>A · ${esc(title)}</span><span>B · ${esc(other?.label)}</span>` : `<span>${compare.showB ? `B · ${esc(other?.label)}` : `A · ${esc(title)}`}</span>`;
    scenes.b.background = compare.mode === 'overlay' || compare.mode === 'difference' ? null : new THREE.Color(BACKGROUND);
    showReference();
    placeGate();
    applyShading();
  }
  function applyImageCompare() {
    const image = compare.other?.kind === 'image';
    referenceImage.classList.toggle('is-compare', image);
    let opacity = tool === 'camera' && activeCamera?.reference ? Number(input('refOpacity').value) / 100 : 1;
    let clip = 'none';
    if (image) {
      opacity = compare.mode === 'overlay' ? compare.opacity : compare.mode === 'ab' ? (compare.showB ? 1 : 0) : 1;
      if (compare.mode === 'slider') {
        // The divider is placed across the whole stage; clip the frame at the same screen position.
        const g = currentGate();
        const cut = clamp((compare.split * size().width - g.x) / g.width, 0, 1);
        clip = `inset(0 0 0 ${cut * 100}%)`;
      }
    }
    referenceImage.style.opacity = String(opacity);
    referenceImage.style.clipPath = clip;
    out('refOpacity').textContent = `${input('refOpacity').value}%`;
  }

  // ----- phases from a camera -----
  async function phaseSheet() {
    if (!activeCamera || !phases.length) return;
    const sheet = query('.f3-sheet');
    sheet.hidden = false;
    sheet.querySelector('h3 span').textContent = activeCamera.name;
    const grid = sheet.querySelector('.f3-sheet-grid');
    const aspect = view.aspect;
    grid.innerHTML = phases.map((phase, index) => `<figure class="f3-phase" data-f3-phase="${index}"><div class="f3-phase-view" style="aspect-ratio:${aspect}">${phase.kind === 'image'
      ? `<img alt="${esc(phase.caption)}" src="${esc(phase.url)}">` : phase.kind === 'model' ? '<span>Rendering…</span>' : '<span>Nothing to show yet</span>'}</div>
      <figcaption><strong>${esc(phase.label)}</strong><span>${esc([phase.caption, phase.note].filter(Boolean).join(' · '))}</span></figcaption></figure>`).join('');
    say(`Every phase from ${activeCamera.name}`);
    for (const [index, phase] of phases.entries()) {
      if (phase.kind !== 'model') continue;
      const slot = grid.querySelector(`[data-f3-phase="${index}"] .f3-phase-view`);
      try {
        engine.retain(phase.url);
        const { root: source } = await engine.load(phase.url);
        if (closed || sheet.hidden) { engine.release(phase.url); return; }
        slot.replaceChildren(snapshot(source, aspect));
        engine.release(phase.url);
      } catch {
        engine.release(phase.url);
        slot.innerHTML = '<span>This model could not be loaded.</span>';
      }
    }
  }
  // Render a model from the active camera into a still image, using the shared renderer.
  function snapshot(source, aspect) {
    const width = 480, height = Math.round(480 / aspect);
    const temp = addLights(new THREE.Scene());
    temp.background = new THREE.Color(BACKGROUND);
    const copy = source.clone(true);
    temp.add(copy);
    const pose = C.cameraPose(activeCamera);
    const shot = pose.projection === 'orthographic'
      ? new THREE.OrthographicCamera(-pose.height * aspect / 2, pose.height * aspect / 2, pose.height / 2, -pose.height / 2, -1e4, 1e4)
      : new THREE.PerspectiveCamera(C.fovFromLens(pose.lens, aspect), aspect, (fitSphere?.radius || 10) / 500, (fitSphere?.radius || 10) * 400);
    shot.position.fromArray(pose.position);
    shot.quaternion.fromArray(pose.quaternion);
    shot.updateMatrixWorld(true);
    const target = doc.createElement('canvas');
    target.width = width;
    target.height = height;
    const previous = renderer.getSize(new THREE.Vector2());
    renderer.setSize(width, height, false);
    renderer.setScissorTest(false);
    renderer.render(temp, shot);
    target.getContext('2d').drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, width, height);
    renderer.setSize(previous.x, previous.y, false);
    request();
    return target;
  }

  // ----- drawing -----
  function draw() {
    frameRequest = 0;
    if (closed || canvas.parentElement !== viewHost) return;
    const { width, height } = size();
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    renderer.autoClear = true;
    const other = compare.model ? compare.mode : null;
    const helpersPass = () => { renderer.autoClear = false; renderer.render(scenes.helpers, camera); renderer.autoClear = true; };
    if (other === 'side') {
      const half = Math.floor(width / 2);
      updateProjection(half / height);
      renderer.setScissorTest(true);
      for (const [x, w, scene] of [[0, half, scenes.a], [half, width - half, scenes.b]]) {
        renderer.setViewport(x, 0, w, height);
        renderer.setScissor(x, 0, w, height);
        renderer.render(scene, camera);
        helpersPass();
      }
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
      updateProjection();
    } else {
      renderer.render(other === 'ab' && compare.showB ? scenes.b : scenes.a, camera);
      if (other === 'slider') {
        const x = Math.round(compare.split * width);
        renderer.setScissorTest(true);
        renderer.setScissor(x, 0, width - x, height);
        renderer.render(scenes.b, camera);
        renderer.setScissorTest(false);
      } else if (other === 'overlay' || other === 'difference') {
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(scenes.b, camera);
        renderer.autoClear = true;
      }
      helpersPass();
    }
    for (const { element, point } of labels) {
      const [x, y, z] = compare.model && compare.mode === 'side' ? [-1, -1, 2] : screenOf(point);
      element.hidden = z > 1 || x < 0 || y < 0 || x > width || y > height;
      element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -125%)`;
    }
    if (helpers.selection) helpers.selection.update();
  }

  // ----- tools and events -----
  function setTool(next) {
    if (!TOOLS.some(([key]) => key === next)) return;
    tool = next;
    stage.dataset.tool = tool;
    for (const button of all('[data-f3-tool]')) button.setAttribute('aria-pressed', String(button.dataset.f3Tool === tool));
    for (const panel of all('.f3-panel')) panel.hidden = panel.dataset.panel !== tool;
    query('.f3-panel-title').textContent = TOOLS.find(([key]) => key === tool)[1];
    query('.hf-hint').textContent = HINTS[tool];
    if (tool !== 'measure') { pending = hover = null; cursor.hidden = true; renderMeasures(); }
    if (tool === 'camera') syncCameraPanel();
    if (tool === 'compare') syncCompare();
    showReference();
    if (helpers.selection) helpers.selection.visible = tool === 'select' || tool === 'measure';
    placeGate();
    request();
  }

  let press = null;
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointermove', onPointerMove);
  function onPointerDown(event) { if (!closed) press = { x: event.clientX, y: event.clientY, button: event.button, time: performance.now() }; }
  function onPointerMove(event) { if (!closed && !event.buttons) moveCursor(event); }
  function onPointerUp(event) {
    if (closed || !press) return;
    const click = press.button === 0 && event.button === 0 && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5 && performance.now() - press.time < 700;
    press = null;
    if (!click || !model) return;
    if (placing) {
      const found = hit(event);
      if (!found) { say('Click on the model to stand the figures there.'); return; }
      figureAt = found.point.clone();
      placing = false;
      query('[data-f3-action="place"]').setAttribute('aria-pressed', 'false');
      cursor.hidden = tool !== 'measure';
      rebuildOverlays();
      say('Figures placed');
      return;
    }
    if (tool === 'measure') { measureClick(event); return; }
    if (tool === 'select') {
      const found = hit(event);
      select(found ? objectOf(found.object, model) : null);
    }
  }

  // Slider divider.
  splitter.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    splitter.setPointerCapture?.(event.pointerId);
    const move = (next) => {
      const rect = stage.getBoundingClientRect();
      compare.split = clamp((next.clientX - rect.left) / rect.width, .02, .98);
      syncCompare();
    };
    const up = () => { splitter.removeEventListener('pointermove', move); splitter.removeEventListener('pointerup', up); };
    splitter.addEventListener('pointermove', move);
    splitter.addEventListener('pointerup', up);
  });
  splitter.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowLeft' ? -.05 : event.key === 'ArrowRight' ? .05 : 0;
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    compare.split = clamp(compare.split + step, .02, .98);
    syncCompare();
  });

  dialog.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target || target.disabled) return;
    const { f3Tool, f3Action, f3Axis, f3Projection, f3Mode, f3View, f3Camera, f3Object, f3Visibility, f3Measure } = target.dataset;
    if (f3Tool) setTool(f3Tool);
    else if (f3Axis) { section.axis = f3Axis; updateSection(); }
    else if (f3Projection) useProjection(f3Projection);
    else if (f3Mode) { compare.mode = f3Mode; compare.showB = false; syncCompare(); }
    else if (f3View) standardView(f3View);
    else if (f3Camera) { const record = cameraList.find((entry) => entry.id === f3Camera); if (record) { applyCamera(record); say(`Viewing ${record.name}`); } }
    else if (f3Object !== undefined) { const object = objectsOf(model)[Number(f3Object)]; select(object === selected ? null : object); }
    else if (f3Visibility !== undefined) {
      const object = objectsOf(model)[Number(f3Visibility)];
      if (!object) return;
      if (hiddenObjects.has(object)) { hiddenObjects.delete(object); object.visible = true; } else { hiddenObjects.add(object); object.visible = false; if (selected === object) select(null); }
      renderObjects();
      request();
    } else if (f3Measure !== undefined) { measures.splice(Number(f3Measure), 1); renderMeasures(); }
    else if (f3Action) action(f3Action);
  });
  function action(name) {
    if (name === 'close') close();
    else if (name === 'details') { close(); onDetails?.(); }
    else if (name === 'frame') frameObject();
    else if (name === 'side') {
      const open = query('.hf-workspace').classList.toggle('is-side-open');
      query('[data-f3-action="side"]').setAttribute('aria-pressed', String(open));
    }
    else if (name === 'flipSection') { section.flip = !section.flip; updateSection(); }
    else if (name === 'saveCamera') saveCamera();
    else if (name === 'updateCamera') updateCamera();
    else if (name === 'deleteCamera') deleteCamera();
    else if (name === 'clearMeasures') { measures.length = 0; pending = hover = null; renderMeasures(); }
    else if (name === 'swap') { compare.showB = !compare.showB; syncCompare(); }
    else if (name === 'sheet') void phaseSheet();
    else if (name === 'closeSheet') { query('.f3-sheet').hidden = true; say(''); }
    else if (name === 'place') {
      placing = !placing;
      query('[data-f3-action="place"]').setAttribute('aria-pressed', String(placing));
      say(placing ? 'Click the model to stand the figures there. Esc cancels.' : '');
    }
  }
  dialog.addEventListener('input', (event) => {
    const name = event.target.dataset.f3Input;
    if (name === 'section') { section.offset = Number(event.target.value) / 1000; updateSection(); }
    else if (name === 'lens') { view.lens = Number(event.target.value); updateProjection(); syncCameraPanel(); markCameraMoved(); request(); }
    else if (name === 'opacity') { compare.opacity = Number(event.target.value) / 100; syncCompare(); }
    else if (name === 'refOpacity') { applyImageCompare(); }
    else if (name === 'slope') { shading.slope = Number(event.target.value); applyShading(); }
  });
  dialog.addEventListener('change', (event) => {
    const target = event.target;
    const name = target.dataset.f3Input;
    if (target.dataset.f3Overlay) { overlays[target.dataset.f3Overlay] = target.checked; rebuildOverlays(); }
    else if (name === 'aspect') { view.aspect = Number(target.value); updateProjection(); placeGate(); syncCameraPanel(); markCameraMoved(); request(); }
    else if (name === 'gate') { view.gate = target.checked; placeGate(); }
    else if (name === 'cameraName') renameCamera(target.value);
    else if (name === 'reference') setReference(target.value);
    else if (name === 'compare') void setCompare(target.value);
    else if (name === 'shading') { shading.mode = target.value; applyShading(); }
    else if (name === 'capsuleHeight' || name === 'capsuleRadius') {
      const height = clamp(Number(input('capsuleHeight').value) || 1.8, .3, 10);
      const radius = clamp(Number(input('capsuleRadius').value) || .4, .05, Math.min(3, height / 2));
      capsule = { height, radius };
      try { globalThis.localStorage?.setItem(CAPSULE_KEY, JSON.stringify(capsule)); } catch {}
      rebuildOverlays();
    }
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.target.closest?.('select, textarea, input:not([type="checkbox"]):not([type="range"])')) {
      if (event.key === 'Enter' && event.target.dataset.f3Input === 'cameraName') { event.preventDefault(); renameCamera(event.target.value); stage.focus({ preventScroll: true }); }
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    const shortcut = TOOLS.find(([, , letter]) => letter.toLowerCase() === key);
    if (shortcut) { event.preventDefault(); setTool(shortcut[0]); return; }
    const views = { 1: 'front', 3: 'right', 7: 'top' };
    if (views[key]) { event.preventDefault(); standardView(views[key]); }
    else if (key === '5') { event.preventDefault(); useProjection(view.projection === 'perspective' ? 'orthographic' : 'perspective'); }
    else if (key === '0' && activeCamera) { event.preventDefault(); applyCamera(activeCamera); }
    else if (key === 'f') { event.preventDefault(); frameObject(); }
    else if (key === 'x' && compare.other) { event.preventDefault(); compare.mode = 'ab'; compare.showB = !compare.showB; syncCompare(); }
    else if ((key === 'delete' || key === 'backspace') && tool === 'measure' && measures.length) { event.preventDefault(); measures.pop(); renderMeasures(); }
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (pending) { pending = hover = null; renderMeasures(); say('Measurement cancelled'); return; }
    if (placing) { action('place'); return; }
    if (!query('.f3-sheet').hidden) { action('closeSheet'); return; }
    close();
  });
  dialog.addEventListener('close', () => { if (!closed) close(); });

  function close() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(frameRequest);
    observer.disconnect();
    controls.dispose();
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointermove', onPointerMove);
    if (canvas.parentElement === viewHost) canvas.remove();
    renderer.setScissorTest(false);
    renderer.autoClear = true;
    disposeClone(model);
    disposeClone(compare.model);
    for (const url of retained) engine.release(url);
    retained.clear();
    for (const group of [helpers.measures, helpers.origins]) for (const child of [...group.children]) disposeGroup(child);
    for (const key of ['grid', 'bounds', 'capsule', 'selection', 'section']) if (helpers[key]) disposeGroup(helpers[key]);
    disposeGroup(helpers.human);
    for (const material of Object.values(materials)) material.dispose();
    if (dialog.open) dialog.close();
    dialog.remove();
    onClose?.();
  }

  // ----- start -----
  dialog.showModal();
  viewHost.append(canvas);
  canvas.className = 'f3-canvas';
  observer.observe(viewHost);
  setTool(tool);
  syncCameraPanel();
  syncCompare();
  updateSection();
  resize();
  engine.retain(url);
  retained.add(url);
  const ready = engine.load(url).then(({ root: source }) => {
    if (closed) return;
    model = cloneModel(source);
    scenes.a.add(model);
    info = modelStats(model);
    fitBox = new THREE.Box3().setFromObject(model);
    fitSphere = fitBox.isEmpty() ? new THREE.Sphere(new THREE.Vector3(), 1) : fitBox.getBoundingSphere(new THREE.Sphere());
    const materialCount = new Set();
    eachMesh(model, (mesh) => { for (const material of [mesh.userData.base].flat()) materialCount.add(material.userData.source || material); });
    query('.f3-stats').textContent = `${info.triangles.toLocaleString()} triangles · ${objectsOf(model).length} objects · ${materialCount.size} materials · ${fitBox.isEmpty() ? '—' : `${sizeText(fitBox)} m`}`;
    message.hidden = true;
    camera.position.set(1, .7, 1.25);
    controls.target.set(0, 0, 0);
    frameObject(model);
    renderObjects();
    rebuildOverlays();
    updateSection();
    applyShading();
    stage.focus({ preventScroll: true });
  }).catch(() => {
    if (closed) return;
    message.textContent = 'This model could not be loaded. Its card is unchanged.';
  });

  const api = {
    dialog, close, ready,
    setTool, frame: () => frameObject(),
    get tool() { return tool; },
    get cameras() { return structuredClone(cameraList); },
    get measurements() { return measures.map((entry) => ({ a: C.toZup(entry.a.toArray()), b: C.toZup(entry.b.toArray()), ...C.measure(C.toZup(entry.a.toArray()), C.toZup(entry.b.toArray())) })); },
    get pose() { return poseRecord({ id: 'current', name: 'Current view' }); },
    get selected() { return selected?.name || null; },
    // Screen position (client pixels) of a Z-up point, for tests and tools.
    project(point) {
      const rect = canvas.getBoundingClientRect();
      const [x, y] = screenOf(new THREE.Vector3(...C.fromZup(point)));
      return [rect.left + x, rect.top + y];
    },
  };
  dialog.focus3d = api;
  return api;
}
