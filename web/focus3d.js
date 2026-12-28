// 3D Focus: a lightweight spatial review environment for one model.
// Select objects, measure, cut sections, save board cameras and compare against other drafts or concept art.
// Move, rotate and scale objects, draw on the model, pin notes and mask regions as a spatial review.
// Edits and reviews save as new draft revisions through onSave. Cameras belong to the board.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { sharedEngine, addLights, modelStats, movingCopy, startClip, prepare } from './live3d.js';
import { bonesOf, showBones, bendClip, colorByBone, clearBones, strongestBone } from './bones3d.js';
import * as C from './coords.js';
import { normalizeLighting, lightingRig, MAX_LIGHTS } from './lighting3d.js';
import { wheelZoomFactor } from './camera.js';
import { INTENTS, LIMITS, normalizeSpatial3d, describeChange } from './spatial3d.js';
import { groupParts } from './part-groups.js';
import { createOutline } from './outline3d.js';
import { unrealCameraChoices, mergeUnrealCamera, levelName } from './unreal.js';

const ICONS = {
  bones: 'M7 4a3 3 0 100 6 3 3 0 000-6zm10 10a3 3 0 100 6 3 3 0 000-6zM9.2 9.2l5.6 5.6',
  back: 'M15 18l-6-6 6-6',
  select: 'M5 3l14 10-7 1-3 7L5 3z',
  measure: 'M3 17L17 3l4 4L7 21zM7 13l2 2m1-5l2 2m1-5l2 2',
  section: 'M4 7l8-4 8 4v10l-8 4-8-4zM4 12h16',
  lighting: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 11-10 0 5 5 0 0110 0',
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
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3m12-6l3 3-3 3',
  rotate: 'M20 12a8 8 0 11-2.3-5.7M20 4v5h-5',
  scale: 'M4 14v6h6M4 20l7-7M14 4h6v6M20 4l-7 7',
  draw: 'M4 20l5-.8L20 8l-4-4L4.8 15 4 20zM13 7l4 4',
  pin: 'M12 21s-6-6.2-6-11a6 6 0 0112 0c0 4.8-6 11-6 11zM12 12a2 2 0 100-4 2 2 0 000 4z',
  mask: 'M12 20a8 8 0 100-16 8 8 0 000 16zM12 15a3 3 0 100-6 3 3 0 000 6z',
  undo: 'M9 6L4 11l5 5m-5-5h10a5 5 0 010 10',
  redo: 'M15 6l5 5-5 5m5-5H10a5 5 0 000 10',
  ask: 'M12 3l1.9 6.1L20 11l-6.1 1.9L12 19l-1.9-6.1L4 11l6.1-1.9L12 3zm7 13v5m-2.5-2.5h5',
  reset: 'M4 11a8 8 0 118 9M4 6v5h5',
  only: 'M12 15a3 3 0 100-6 3 3 0 000 6zM4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  more: 'M6 9l6 6 6-6',
  snap: 'M6 4v8a6 6 0 0012 0V4h-4v8a2 2 0 01-4 0V4zM6 8h4m4 0h4',
  local: 'M12 13V4m0 9l7 4m-7-4l-7 4M9.5 6.5L12 4l2.5 2.5',
  ghosts: 'M9 9h11v11H9zM15 6V4h-2m-3 0H8M6 4H4v2m0 3v2m0 3v1h2',
  changed: 'M12 16a4 4 0 100-8 4 4 0 000 8z',
};
const TOOLS = [
  ['select', 'Select', 'V'],
  ['move', 'Move', 'G'],
  ['rotate', 'Rotate', 'R'],
  ['scale', 'Scale', 'S'],
  ['measure', 'Measure', 'T'],
  ['draw', 'Draw', 'D'],
  ['pin', 'Pin note', 'P'],
  ['mask', 'Mask', 'M'],
  ['section', 'Section', 'X'],
  ['lighting', 'Lighting', 'L'],
  ['bones', 'Bones', 'J'],
  ['camera', 'Camera', 'C'],
  ['compare', 'Compare', 'K'],
];
const TRANSFORM_TOOLS = { move: 'translate', rotate: 'rotate', scale: 'scale' };
const PART_TOOLS = new Set(['select', 'move', 'rotate', 'scale']);  // Outlines, the bar beside the part and the pictures of the parts
const SELECTION_TOOLS = new Set([...PART_TOOLS, 'measure']);
const NUMBERS = [['move', 'location', 'Location', .01, 'm'], ['rotate', 'rotation', 'Rotation', 1, '°'], ['scale', 'scale', 'Scale', .01, '×']];
// These start from their settings, not from the model. A narrow window hides the settings until they are opened.
const SETTINGS_TOOLS = new Set(['section', 'lighting', 'camera', 'compare']);
const HINTS = {
  bones: 'Click a bone or a spot on the model. That bone bends, and what it moves turns orange.',
  draw: 'Drag on the model to draw. Right-drag orbits, middle-drag pans.',
  pin: 'Click the model to pin a note to that spot.',
  mask: 'Drag from a point on the model to size a region. Right-drag orbits.',
  measure: 'Click two points on the model. Points snap to nearby vertices. Esc cancels the first point.',
  section: 'Cut the model along an axis to look inside. Nothing is changed.',
  lighting: 'Add a point light, then click the model to position it. Save revision keeps lighting in Hoard.',
  camera: 'Frame a view and save it. Saved cameras belong to this board and work for every model on it.',
  compare: 'Compare with another draft or with concept art, from the same viewpoint.',
};
const SHADING = [['shaded', 'Shaded'], ['wireframe', 'Wireframe'], ['orientation', 'Face orientation'], ['slope', 'Walkable slope (geometry estimate)']];
const OVERLAYS = [
  ['grid', 'Grid', '1 m floor grid'],
  ['bounds', 'Bounds', 'Bounding box with width, depth and height'],
  ['origins', 'Origins', 'Object origins and their axes'],
  ['human', 'Human', 'A 1.8 m figure for scale'],
  ['capsule', 'Player capsule', 'A collision capsule you can size'],
];
const MODES = [['slider', 'Slider'], ['side', 'Side by side'], ['overlay', 'Overlay'], ['difference', 'Difference'], ['ab', 'A/B']];
const VIEWS = [['perspective', 'Persp', '5'], ['front', 'Front', '1'], ['right', 'Right', '3'], ['top', 'Top', '7']];
const MINT = 0x8ef0b9, CORAL = 0xff6b73, AMBER = 0xffdb70;
const COLORS = [['#ff6b73', 'Red'], ['#ffdb70', 'Yellow'], ['#8ef0b9', 'Mint'], ['#78baff', 'Blue'], ['#ffffff', 'White'], ['#171b1b', 'Black']];
const MASK_COLORS = { modify: '#79baff', preserve: '#83e7a5', remove: '#f7757e' };
// Blender's axis colours. Three's Y is Blender's Z (up) and Three's Z is Blender's −Y.
const GIZMO_COLORS = { 0xff0000: 0xff5c6c, 0x00ff00: 0x5b9dff, 0x0000ff: 0x7ee08e };
const CAPSULE_KEY = 'hoard-focus3d-capsule';
const THUMB = 240;  // pixels of a part's picture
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
    // Walkability is judged from each triangle's geometric face normal in world space, taken from the world position
    // derivatives: exact under non-uniform scale, rotation and instancing, and the same with smooth or flat normals
    // and from any camera angle. It is a geometry estimate, not Unreal's navigation or collision.
    vertexShader: `${CLIP_VERTEX}varying vec3 vWorld;
    void main() {
      #include <begin_vertex>
      vec4 world = vec4(transformed, 1.);
      #ifdef USE_INSTANCING
        world = instanceMatrix * world;
      #endif
      vWorld = (modelMatrix * world).xyz;
      #include <project_vertex>
      #include <clipping_planes_vertex>
    }`,
    fragmentShader: `#include <clipping_planes_pars_fragment>
    uniform float limit;
    varying vec3 vWorld;
    void main() {
      #include <clipping_planes_fragment>
      // Faces the viewer; flipped for back faces so it is the outward normal.
      vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld))) * (gl_FrontFacing ? 1. : -1.);
      float light = .55 + .45 * max(dot(n, normalize(vec3(-.3, 1., .5))), 0.);
      vec3 color = n.y >= limit ? vec3(.45, .86, .6) : n.y > .17 ? vec3(.95, .42, .42) : vec3(.42, .46, .46);
      gl_FragColor = vec4(color * light, 1.);
    }`,
  });
}

// Each Focus works on its own copy: shared geometry, cloned materials. The cached model is never altered.
export function cloneModel(source) {
  const model = movingCopy(source);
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
export function disposeClone(model) {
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
const nameOf = (object) => object?.userData?.name || object?.name || 'Object';
const nodeOf = (object) => Number.isInteger(object?.userData?.node) ? object.userData.node : null;
const toVector = (list) => new THREE.Vector3(...list);
// Place an object by its world transform (glTF space); its parent keeps its own.
function setWorldMatrix(object, world) {
  object.parent.updateWorldMatrix(true, false);
  new THREE.Matrix4().copy(object.parent.matrixWorld).invert().multiply(world).decompose(object.position, object.quaternion, object.scale);
  object.updateMatrixWorld(true);
}
function setWorld(object, zup) {
  const { position, quaternion, scale } = C.transformFromZup(zup);
  setWorldMatrix(object, new THREE.Matrix4().compose(toVector(position), new THREE.Quaternion(...quaternion), toVector(scale)));
}
// Place the objects of a model where a review proposed them, matched by glTF node, else by name. Returns how many matched.
export function applyTransforms(target, transforms = []) {
  const used = new Set();
  for (const object of objectsOf(target)) {
    const node = nodeOf(object);
    const entry = transforms.find((item) => !used.has(item) && (item.node != null && node != null ? item.node === node : item.object === nameOf(object)));
    if (!entry) continue;
    used.add(entry);
    setWorld(object, entry.proposed);
  }
  return used.size;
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
  return { name: object.userData?.name || object.name || 'Unnamed object', triangles: tris, materials: [...materials], box, origin: C.toZup(origin.toArray()) };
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

export function openFocus3d({ root, title = 'Model', subtitle = '', url, cameras = [], others = [], phases = [], initialTool = 'select', spatial = null, lighting = null,
  compareWith = '', unrealCameras = [], captures = {}, onCapture, onCameras, onDetails, onSave, onAsk, onClose, onStep } = {}) {
  const existing = root.querySelector('.hoard-focus3d[open]');
  if (existing) return existing.focus3d;
  const engine = sharedEngine();  // throws a friendly error without WebGL
  const { renderer, canvas } = engine;
  const doc = root.ownerDocument;
  const BACKGROUND = doc.documentElement.classList.contains('black') ? 0x161616 : 0x161c1c;
  const dialog = doc.createElement('dialog');
  dialog.className = 'hoard-focus hoard-focus3d';
  dialog.setAttribute('aria-label', '3D Focus');
  const references = others.filter((other) => other.kind === 'image');
  const option = (other) => `<option value="${esc(other.id)}"${other.kind === 'missing' ? ' disabled' : ''}>${esc(other.label)}</option>`;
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
        <button type="button" class="hf-button hf-icon" data-f3-action="undo" title="Undo (Ctrl+Z)" aria-label="Undo" disabled>${icon('undo')}</button>
        <button type="button" class="hf-button hf-icon" data-f3-action="redo" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled>${icon('redo')}</button>
        ${onDetails ? `<button type="button" class="hf-button" data-f3-action="details" title="Card details">${icon('details')}<span>Details</span></button>` : ''}
        ${onAsk ? `<button type="button" class="hf-button hf-ask" data-f3-action="ask" title="Save this review and ask an agent for a new revision">${icon('ask')}<span>Ask Agent</span></button>` : ''}
        ${onSave ? '<button type="button" class="hf-button hf-save" data-f3-action="save" title="Save this review as a new draft revision (Ctrl+S)" disabled>Save revision</button>' : ''}
      </div>
    </header>
    <div class="hf-workspace">
      <nav class="hf-toolbar" aria-label="3D Focus tools">
        ${TOOLS.map(([tool, label, key]) => `<button ${TOGGLE} class="hf-tool" data-f3-tool="${tool}" title="${label} (${key})" aria-label="${label}" aria-keyshortcuts="${key}">${icon(tool, 19)}<span>${label}</span></button>`).join('')}
      </nav>
      <div class="hf-stage f3-stage is-parts" data-tool="select" tabindex="-1">
        <div class="f3-view"></div>
        <div class="f3-gate" hidden><img class="f3-reference" alt="" hidden></div>
        <div class="f3-labels" aria-hidden="true"></div>
        <div class="f3-pins"></div>
        <div class="f3-cursor" hidden></div>
        <div class="f3-split" hidden role="slider" aria-label="Comparison divider" aria-valuemin="0" aria-valuemax="100" tabindex="0"><span>A</span><span>B</span></div>
        <div class="f3-badge" hidden></div>
        <div class="f3-tool-options" role="toolbar" aria-label="Handle options">
          ${[['snap', 'Snap to steps of 0.1 m, 15° and 0.1'], ['local', 'Local axes'], ['ghosts', 'Show where changed parts started']].map(([name, label]) => `<button ${TOGGLE} class="hf-button hf-icon" data-f3-action="${name}" title="${label}" aria-label="${label}">${icon(name)}</button>`).join('')}
        </div>
        <div class="f3-part-bar" role="toolbar" aria-label="Selected parts" hidden>
          <div class="f3-row">
            <strong class="f3-part-name"></strong>
            <button type="button" class="hf-button hf-icon" data-f3-action="hidePart"></button>
            <button ${TOGGLE} class="hf-button hf-icon" data-f3-action="onlyPart" title="Show only this" aria-label="Show only this">${icon('only')}</button>
            ${onSave ? `<button type="button" class="hf-button hf-icon" data-f3-action="notePart" title="Note what to change here" aria-label="Note what to change here">${icon('pin')}</button>
            <button type="button" class="hf-button hf-icon f3-delete" data-f3-action="deletePart" aria-keyshortcuts="Backspace Delete" title="Delete (Backspace or Delete)" aria-label="Delete">${icon('remove')}</button>` : ''}
            <button type="button" class="hf-button hf-icon" data-f3-action="resetObject" title="Put back where it started" aria-label="Put back where it started" hidden>${icon('reset')}</button>
            <button type="button" class="hf-button hf-icon f3-more" data-f3-action="partNumbers" aria-expanded="false" aria-controls="f3-part-numbers" title="Size and numbers" aria-label="Size and numbers">${icon('more', 14)}</button>
          </div>
          <div class="f3-part-numbers" id="f3-part-numbers" hidden>
            <div class="f3-object" data-f3-for="select"></div>
            ${NUMBERS.map(([tool, kind, label, step, unit]) => `<div class="f3-xyz" data-f3-for="${tool}">${['X', 'Y', 'Z'].map((axis, i) => `<label><i class="is-${axis.toLowerCase()}">${axis}</i><input type="number" step="${step}" data-f3-tf="${kind}" data-axis="${i}" aria-label="${label} ${axis}"></label>`).join('')}<span title="${label}">${unit}</span></div>`).join('')}
            <p class="f3-meta f3-change" data-f3-for="move rotate scale"></p>
            ${onSave ? `<div class="f3-uniform f3-field" data-f3-for="select scale"><label for="f3-factor">Scale by (%)</label><input id="f3-factor" type="number" value="100" step="1" min="0" max="10000" data-f3-input="factor" aria-label="Scale by percent"><button class="hf-button" type="button" data-f3-action="resizePart">Apply</button></div>
            <button type="button" class="hf-button" data-f3-action="partAxes" data-f3-for="select">${icon('scale', 16)}XYZ scale</button>` : '<p class="f3-meta">Read-only revision</p>'}
          </div>
        </div>
        <div class="f3-parts" hidden>
          <div class="f3-tiles f3-part-tray" role="group" aria-label="Parts in this group" hidden></div>
          <div class="f3-part-strip">
            <input type="search" data-f3-input="findPart" placeholder="Find" aria-label="Find a part by name">
            <div class="f3-part-modes">
              <button type="button" class="hf-button hf-icon f3-tile" data-f3-action="resetAll" data-f3-tip="Put every part back" aria-label="Put every part back" hidden>${icon('reset')}</button>
              <button ${TOGGLE} class="hf-button hf-icon f3-tile" data-f3-action="changed" data-f3-tip="Changed parts" aria-label="Changed parts" hidden>${icon('changed', 24)}<span data-f3-out="changed"></span></button>
              <button ${TOGGLE} class="hf-button hf-icon f3-tile" data-f3-action="whole" data-f3-tip="Whole model" aria-label="Whole model">${icon('section', 24)}</button>
            </div>
            <div class="f3-tiles f3-part-groups" role="group" aria-label="Parts"></div>
          </div>
        </div>
        <span class="f3-label f3-tip" aria-hidden="true" hidden></span>
        <p class="hf-stage-message" role="status">Loading model…</p>
        <div class="f3-confirm" role="alertdialog" aria-label="Unsaved review" hidden>
          <p>This review has unsaved changes.</p>
          <div class="f3-row">
            ${onSave ? '<button type="button" class="hf-button hf-save" data-f3-action="confirmSave">Save revision</button>' : ''}
            <button type="button" class="hf-button" data-f3-action="discard">Discard</button>
            <button type="button" class="hf-button" data-f3-action="keepEditing">Keep editing</button>
          </div>
        </div>
        <section class="f3-sheet" hidden aria-label="Phases from this camera">
          <header><h3>Phases from <span></span></h3><button type="button" class="hf-button" data-f3-action="closeSheet">Close</button></header>
          <div class="f3-sheet-grid"></div>
        </section>
      </div>
      <aside class="hf-side f3-side" aria-label="Tool settings and view">
        <section class="hf-properties">
          <h3 class="f3-panel-title"></h3>
          <p class="hf-hint"></p>
          <div class="f3-panel" data-panel="draw" hidden>
            <label>Colour</label>
            <div class="hf-swatches" role="group" aria-label="Colour">${COLORS.map(([color, label]) => `<button ${TOGGLE} data-f3-color="${color}" style="--swatch:${color}" title="${label}" aria-label="${label}"></button>`).join('')}</div>
            <label class="hf-range">Width <output data-f3-out="width"></output><input type="range" min="1" max="16" value="4" data-f3-input="width"></label>
            <h4>Drawings <span class="f3-count" data-f3-out="strokes"></span></h4>
            <div class="f3-strokes"></div>
          </div>
          <div class="f3-panel" data-panel="pin" hidden>
            <div class="f3-pin-list"></div>
          </div>
          <div class="f3-panel" data-panel="mask" hidden>
            <label>Intent</label>
            <div class="hf-intents f3-intents" role="group" aria-label="Mask intent">${INTENTS.map(([intent, label]) => `<button ${TOGGLE} class="hf-button" data-f3-intent="${intent}"><i style="--dot:${MASK_COLORS[intent]}"></i>${label}</button>`).join('')}</div>
            <h4>Masks <span class="f3-count" data-f3-out="masks"></span></h4>
            <div class="f3-masks"></div>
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
          <div class="f3-panel" data-panel="bones" hidden>
            <button type="button" class="hf-layer" data-f3-bone="-1">All bones</button>
            <h4>Bones <span class="f3-count" data-f3-out="bones"></span></h4>
            <div class="f3-objects f3-bones" role="group" aria-label="Bones"></div>
          </div>
          <div class="f3-panel" data-panel="lighting" hidden></div>
          <div class="f3-panel" data-panel="camera" hidden>
            ${segmented('projection', [['perspective', 'Perspective'], ['orthographic', 'Orthographic']])}
            <label class="hf-range" data-f3-lens>Lens <output data-f3-out="lens"></output><input type="range" min="12" max="200" step="1" value="35" data-f3-input="lens"></label>
            <p class="f3-meta" data-f3-out="scale" hidden></p>
            <label class="f3-field">Aspect<select data-f3-input="aspect">${C.ASPECTS.map(([label, value]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
            <label class="f3-check"><input type="checkbox" data-f3-input="gate"> Show camera frame</label>
            <button type="button" class="hf-button f3-primary" data-f3-action="saveCamera">${icon('plus', 16)}Save view as camera</button>
            <h4>Board cameras <span class="f3-count" data-f3-out="cameras"></span></h4>
            <div class="f3-cameras" role="group" aria-label="Saved cameras"></div>
            <div class="f3-from-unreal" hidden>
              <h4>From Unreal <span class="f3-count" data-f3-out="unrealCount"></span></h4>
              <p class="f3-meta">Cameras sent from the open level in Unreal. Nothing joins the board until you choose Add.</p>
              <div class="f3-unreal-cameras"></div>
            </div>
            <div class="f3-camera-edit" hidden>
              <label class="f3-field">Name<input data-f3-input="cameraName" maxlength="80"></label>
              <div class="f3-row">
                <button type="button" class="hf-button" data-f3-action="updateCamera" title="Replace this camera with the current view">Update to view</button>
                <button type="button" class="hf-button hf-icon" data-f3-action="deleteCamera" title="Delete camera" aria-label="Delete camera">${icon('remove')}</button>
              </div>
              <label class="f3-field">Reference image<select data-f3-input="reference"><option value="">None</option>${grouped(references)}</select></label>
              <label class="hf-range" data-f3-refopacity hidden>Reference opacity <output data-f3-out="refOpacity"></output><input type="range" min="0" max="100" value="50" data-f3-input="refOpacity"></label>
              <button type="button" class="hf-button" data-f3-action="sheet" ${phases.length ? '' : 'disabled'} title="Show every phase of this board from this camera">${icon('sheet', 16)}Phases from this camera</button>
              <details class="f3-unreal"><summary>In Unreal</summary>
                <p class="f3-meta">Set these on a CineCameraActor in Unreal’s Details panel. Hoard does not create cameras in Unreal.</p>
                <pre class="f3-unreal-values" data-f3-out="unreal"></pre>
                <button type="button" class="hf-button" data-f3-action="copyUnreal">Copy for Unreal</button>
              </details>
              ${onCapture ? `<button type="button" class="hf-button" data-f3-action="captureUnreal" title="Ask Unreal to render this camera for this card. It comes back as a draft.">${icon('camera', 16)}Capture in Unreal</button>` : ''}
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
        <button ${TOGGLE} class="hf-button" data-f3-action="play" title="Play the movement in this model" hidden>Play</button>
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
  const rig = lightingRig(scenes.a), compareRig = lightingRig(scenes.b);
  let lights = normalizeLighting(lighting), lightIndex = 0;
  scenes.a.background = new THREE.Color(BACKGROUND);
  const perspective = new THREE.PerspectiveCamera(40, 1, .01, 1000);
  const orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 1000);
  let camera = perspective;
  // OrbitControls divides even tiny CSS-pixel deltas by the screen pixel ratio.
  // Handle wheel/pinch once, before its wheel listener. Keep touch and drag controls.
  function zoomAtPointer(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!loaded || !controls.enabled || !event.deltaY) return;
    const dy = event.deltaY;
    const factor = event.ctrlKey || event.metaKey ? wheelZoomFactor(dy, event.deltaMode) :
      event.deltaMode ? Math.pow(1.25, -Math.sign(dy)) : Math.exp(clamp(-dy * .0045, -.27, .27));
    const { ndc } = pointerView(event);
    const side = compare.model && compare.mode === 'side';
    if (side) updateProjection(size().width / 2 / size().height);
    camera.updateMatrixWorld(true);
    // Keep the point under the pointer fixed on the current focus plane.
    const z = controls.target.clone().project(camera).z;
    const anchor = new THREE.Vector3(ndc.x, ndc.y, z).unproject(camera);
    if (camera.isOrthographicCamera) {
      camera.zoom = clamp(camera.zoom * factor, .01, 1000);
      camera.updateProjectionMatrix();
      const shift = anchor.sub(new THREE.Vector3(ndc.x, ndc.y, z).unproject(camera));
      camera.position.add(shift);
      controls.target.add(shift);
    } else {
      const distance = camera.position.distanceTo(controls.target);
      const next = clamp(distance / factor, camera.near * 2, camera.far / 2);
      const ratio = next / Math.max(distance, 1e-9);
      for (const point of [camera.position, controls.target]) point.sub(anchor).multiplyScalar(ratio).add(anchor);
    }
    if (side) updateProjection();
    controls.update();
    if (activeCamera) markCameraMoved();
    if (tool === 'camera') syncCameraPanel();
    request();
  }
  canvas.addEventListener('wheel', zoomAtPointer, { capture: true, passive: false });
  const controls = new OrbitControls(camera, canvas);
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
  controls.rotateSpeed = .7;
  renderer.localClippingEnabled = true;
  // Move, rotate and scale handles, coloured as in Blender.
  const gizmo = new TransformControls(camera, canvas);
  gizmo.traverse((node) => {
    for (const material of [node.material].flat().filter(Boolean)) {
      const swap = material.color && GIZMO_COLORS[material.color.getHex()];
      if (swap) material.color.setHex(swap);
    }
  });
  gizmo.setSize(.85);
  const raycaster = new THREE.Raycaster();
  const materials = { orientation: orientationMaterial(), slope: slopeMaterial(),
    diffA: new THREE.MeshLambertMaterial({ color: 0x3fc47c, blending: THREE.AdditiveBlending, transparent: true }),
    diffB: new THREE.MeshLambertMaterial({ color: 0xc8405a, blending: THREE.AdditiveBlending, transparent: true }) };
  const helpers = { grid: null, bounds: null, origins: new THREE.Group(), human: figure(0xd9e4df), capsule: null, selection: null,
    measures: new THREE.Group(), section: null };
  scenes.helpers.add(helpers.origins, helpers.measures, helpers.human, gizmo);

  let model = null, fitBox = null, fitSphere = null;
  let tool = TOOLS.some(([key]) => key === initialTool) && initialTool !== 'bones' ? initialTool : 'select';  // bones wait for the model
  const selection = new Set();
  let selected = null; // Last part picked, used for previous/next navigation.
  const pivot = new THREE.Object3D();
  scenes.helpers.add(pivot);
  const selectionName = () => selection.size > 1 ? `${selection.size} parts` : selected ? nameOf(selected) : 'Whole model';
  const boxOf = (parts) => [...parts].reduce((box, part) => box.expandByObject(part), new THREE.Box3());
  const selectionBox = () => boxOf(selection);
  function topLevel(parts) {
    return [...parts].filter((part) => {
      for (let p = part.parent; p && p !== model; p = p.parent) if (parts.has(p)) return false;
      return true;
    });
  }
  const hiddenObjects = new Set();
  const removed = new Set(); // Detached from this clone only. Keep the objects for Undo.
  const childOrder = new Map(); // Original sibling order for parents touched by Delete.
  const measures = [];
  let pending = null, pendingSide = 'a', hover = null;
  const section = { axis: 'off', offset: .5, flip: false };
  const plane = new THREE.Plane();
  const view = { projection: 'perspective', lens: 35, aspect: 16 / 9, orthoHeight: 10, gate: false };
  const shading = { mode: 'shaded', slope: 44 };
  const overlays = { grid: true, bounds: false, origins: false, human: false, capsule: false };
  let capsule = { height: 1.8, radius: .4 };
  try { const saved = JSON.parse(globalThis.localStorage?.getItem(CAPSULE_KEY) || 'null'); if (saved?.height > 0 && saved?.radius > 0) capsule = saved; } catch {}
  let figureAt = null, placing = false;
  let cameraList = Array.isArray(cameras) ? structuredClone(cameras) : [];
  const unrealLevels = Array.isArray(unrealCameras) ? structuredClone(unrealCameras) : [];
  let activeCamera = null;
  // A's label names its phase, revision and approval state, as B's does.
  const labelA = subtitle ? `${title} · ${subtitle}` : title;
  const compare = { id: '', other: null, model: null, mode: 'slider', opacity: .5, split: .5, showB: false, loading: 0 };
  let frameRequest = 0;
  let closed = false;
  const retained = new Set();
  const labels = [];  // { element, point: Vector3, key }
  // Spatial review. Points are kept in glTF world space and stored Z-up.
  const originals = new Map();  // object -> { position, quaternion, scale, matrixWorld, world (Z-up) }
  let pins = [];      // { id, point, normal, node, object, text }
  let strokes = [];   // { id, color, width, points: [[x, y, z]], objects: [name] }
  let masks = [];     // { id, intent, center, radius, objects: [name] }
  const brush = { color: COLORS[0][0], width: 4, intent: 'modify' };
  const transformOptions = { snap: false, local: false, ghosts: false };
  const history = { undo: [], redo: [] };
  let sketch = null;  // the stroke or mask being dragged
  let baseline = '', saving = false, loaded = false, preparing = false;
  let exitAfter = null, exitWhenSaved = false;  // a pending close, Details or Ask Agent
  const pinsHost = query('.f3-pins');
  const annotations = { strokes: new THREE.Group(), masks: new THREE.Group(), ghosts: new THREE.Group(), sketch: null };
  const hiddenShapes = new THREE.Group();
  scenes.helpers.add(annotations.strokes, annotations.masks, annotations.ghosts, hiddenShapes);
  const lineMaterials = new Set();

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
    for (const material of lineMaterials) material.resolution.set(width, height);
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
    gizmo.camera = camera;
    updateProjection();
    controls.update();
    syncCameraPanel();
    request();
  }

  function frameObject(object = null) {
    if (!model) return;
    const box = !object && selected ? selectionBox() : new THREE.Box3().setFromObject(object || model);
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
      camera.updateMatrixWorld(true);  // lookAt changes the rotation only; the fit needs this view's axes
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
      say('Perspective view');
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
    gizmo.camera = camera;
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
  // Cameras are reported saved only when the board's save has reached the server.
  let cameraTicket = 0;
  async function commitCameras(text) {
    const ticket = ++cameraTicket;
    renderCameraList();
    try {
      const stored = onCameras?.(structuredClone(cameraList));
      if (stored?.then) {
        say(`${text} · saving…`);
        await stored;
      }
      if (ticket === cameraTicket && !closed) say(text);
    } catch (error) {
      if (!closed) say(`${error?.message || 'Hoard could not save the cameras.'} The camera list here is not saved yet.`);
    }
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
    const choices = unrealCameraChoices(unrealLevels, cameraList);
    query('.f3-from-unreal').hidden = !choices.length;
    out('unrealCount').textContent = choices.length || '';
    query('.f3-unreal-cameras').innerHTML = choices.map(({ camera, level, state, boardName }) => {
      const meta = `${levelName(level)} · ${camera.projection === 'orthographic' ? 'Ortho' : `${Math.round(camera.lens)} mm`} · ${C.aspectLabel(camera.aspect)}${state === 'changed' ? ` · changed in Unreal${boardName && boardName !== camera.name ? ` (${boardName} here)` : ''}` : ''}`;
      return `<div class="f3-unreal-camera"><button type="button" class="hf-layer" data-f3-unreal-view="${esc(camera.id)}" title="Look through this camera without adding it"><span>${esc(camera.name)}</span><small>${esc(meta)}</small></button><button type="button" class="hf-button" data-f3-unreal-add="${esc(camera.id)}">${state === 'changed' ? 'Update' : 'Add'}</button></div>`;
    }).join('');
  }
  function unrealChoice(id) {
    return unrealCameraChoices(unrealLevels, cameraList).find((entry) => entry.camera.id === id)?.camera || null;
  }
  function addUnrealCamera(id) {
    const camera = unrealChoice(id);
    if (!camera) return;
    const updating = cameraList.some((entry) => entry.id === id);
    cameraList = mergeUnrealCamera(cameraList, structuredClone(camera));
    activeCamera = cameraList.find((entry) => entry.id === id);
    applyCamera(activeCamera);
    cameraMoved = false;
    commitCameras(updating ? `${activeCamera.name} updated from Unreal` : `${activeCamera.name} added from Unreal`);
    syncCameraPanel();
  }
  async function captureUnreal() {
    const stored = activeCamera && cameraList.find((entry) => entry.id === activeCamera.id);
    if (!stored || !onCapture) return;
    if (cameraMoved) { say(`Update ${stored.name} to this view first, or view it again: the capture uses the saved camera.`); return; }
    try {
      say(await onCapture({ camera: structuredClone(stored) }) || 'Capture requested');
    } catch (error) {
      say(error?.message || 'Hoard could not request the capture.');
    }
  }
  async function copyUnreal() {
    const text = query('[data-f3-out="unreal"]').textContent;
    try {
      await doc.defaultView.navigator.clipboard.writeText(text);
      say('Unreal camera values copied');
    } catch {
      const range = doc.createRange();
      range.selectNodeContents(query('[data-f3-out="unreal"]'));
      doc.getSelection()?.removeAllRanges();
      doc.getSelection()?.addRange(range);
      say('Copy the selected values with Ctrl+C');
    }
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
      const stored = cameraList.find((entry) => entry.id === activeCamera.id) || activeCamera;
      out('unreal').textContent = C.unrealCameraText(stored.name, C.unrealCamera(stored));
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
  const partGroups = () => groupParts(objectsOf(model).map(nameOf));
  const wholeSelected = () => selection.size === objectsOf(model).length;
  function updatePartBar() {
    if (!model) return;
    query('.f3-part-bar').hidden = !selected;
    for (const button of all('.f3-delete')) button.disabled = !selected || wholeSelected();
    if (!selected) return;
    const list = objectsOf(model);
    const group = partGroups().find(({ indexes }) => indexes.length === selection.size && indexes.every((index) => selection.has(list[index])));
    query('.f3-part-name').textContent = selection.size === 1 ? nameOf(selected) : wholeSelected() ? 'Whole model' : group ? `${group.label} · ${selection.size}` : selectionName();
    const hidden = [...selection].some((part) => hiddenObjects.has(part));
    const eye = query('[data-f3-action="hidePart"]');
    eye.innerHTML = icon(hidden ? 'hidden' : 'eye');
    eye.title = hidden ? 'Show' : 'Hide';
    eye.setAttribute('aria-label', eye.title);
    const rest = unselectedParts();
    query('[data-f3-action="onlyPart"]').disabled = !rest.length;
    query('[data-f3-action="onlyPart"]').setAttribute('aria-pressed', String(rest.length > 0 && rest.every((part) => hiddenObjects.has(part))));
    const changed = [...selection].filter(isChanged);
    query('[data-f3-action="resetObject"]').hidden = !TRANSFORM_TOOLS[tool] || !changed.length;
    query('.f3-change').textContent = changed.length ? changed.length > 1 ? `${changed.length} parts changed` : changeOf(changed[0]) : '';
    const entries = topLevel(selection).map(describe);
    const facts = entries.length === 1 ? entries[0] : {
      box: selectionBox(), triangles: entries.reduce((sum, item) => sum + item.triangles, 0),
      materials: [...new Set(entries.flatMap((item) => item.materials))],
      origin: C.toZup(pivot.position.toArray()),
    };
    query('.f3-object').innerHTML = `<dl><dt>Size</dt><dd>${esc(sizeText(facts.box))} m</dd>
      <dt>Origin</dt><dd>${facts.origin.map((v) => +v.toFixed(2)).join(', ')}</dd>
      <dt>Triangles</dt><dd>${facts.triangles.toLocaleString()}</dd>
      <dt>Materials</dt><dd>${esc(facts.materials.join(', '))}</dd></dl>`;
  }
  // Beside the selection, kept inside the view and above the row of pictures that a narrow window has.
  function placePartBar() {
    const bar = query('.f3-part-bar');
    if (!PART_TOOLS.has(tool) || bar.hidden) return;
    bar.style.visibility = gizmo.dragging ? 'hidden' : '';  // the change shows at the handle instead
    const { min, max } = selectionBox();
    const corners = [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => screenOf(new THREE.Vector3(x, y, z)))));
    if (gizmo.object) {
      const [x, y] = screenOf(pivot.position), reach = handleReach();
      corners.push([x - reach, y - reach], [x + reach, y + reach]);
    }
    const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y);
    const { width, height } = size(), tray = query('.f3-part-tray').getBoundingClientRect();
    const covered = tray.left < viewHost.getBoundingClientRect().right ? tray.height : 0;
    const right = Math.max(...xs) + 14, left = Math.min(...xs) - 14 - bar.offsetWidth;
    const x = clamp(right + bar.offsetWidth > width - 10 && left > 10 ? left : right, 10, Math.max(10, width - bar.offsetWidth - 10));
    const beside = right + bar.offsetWidth <= width - 10 || left > 10;
    const options = query('.f3-tool-options');  // takes no space in Select
    const top = x < options.offsetLeft + options.offsetWidth ? options.offsetTop + options.offsetHeight + 6 : 10;
    const bottom = Math.max(top, height - bar.offsetHeight - 10 - covered);
    // With no room at either side, the bar goes above or below, so it never covers the handles.
    const above = Math.min(...ys) - bar.offsetHeight - 14, below = Math.max(...ys) + 14;
    const y = clamp(!gizmo.object || beside ? Math.min(...ys) : above >= top ? above : below, top, bottom);
    bar.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  // The parts that "Show only this" hides. Hiding a parent or child of the selection would hide the selection too.
  function unselectedParts() {
    const related = (a, b) => !!a.getObjectById(b.id) || !!b.getObjectById(a.id);
    return objectsOf(model).filter((part) => ![...selection].some((chosen) => related(part, chosen)));
  }
  function setHidden(parts, hide) {
    for (const part of parts) {
      if (hide) hiddenObjects.add(part); else hiddenObjects.delete(part);
      part.visible = !hide;
    }
    updatePartBar();
    renderObjects();
    request();
  }
  function showOnly() {
    const rest = unselectedParts();
    const hide = rest.some((part) => !hiddenObjects.has(part));
    setHidden(rest, hide);
    if (hide) setHidden([...selection], false);
  }
  // Select, Move, Rotate and Scale outline the chosen and hovered parts. Hidden parts keep a faint shape, so they can be clicked and shown again.
  const outline = createOutline(renderer);
  hiddenShapes.userData.material = new THREE.MeshBasicMaterial({ color: 0x9fb3ad, transparent: true, opacity: .01, depthTest: false, depthWrite: false });
  // Fill a group with copies of the parts, drawn in the group's own material.
  function copyParts(group, parts) {
    group.clear();
    const meshes = new Set();
    for (const part of parts) if (!removed.has(part)) eachMesh(part, (mesh) => meshes.add(mesh));
    for (const mesh of meshes) {
      const shape = new THREE.Mesh(mesh.geometry, group.userData.material);
      shape.matrixAutoUpdate = false;
      shape.matrix.copy(mesh.matrixWorld);
      shape.userData.part = objectOf(mesh, model);
      group.add(shape);
    }
    group.updateMatrixWorld(true);
  }
  function updateShapes() {
    copyParts(hiddenShapes, hiddenObjects);
    copyParts(outline.groups.chosen, selection);
  }
  function select(object, toggle = false) { selectParts(object ? [object] : [], toggle); }
  function selectParts(parts, toggle = false) {
    if (gizmo.dragging) return;
    stopWalk();
    const next = new Set(toggle ? selection : []);
    const on = parts.every((part) => next.has(part));
    for (const part of parts) if (on) next.delete(part); else next.add(part);
    setSelection(next);
  }
  function setSelection(parts, savedPivot) {
    selection.clear();
    for (const part of parts) if (part && !removed.has(part)) selection.add(part);
    selected = [...selection].at(-1) || null;
    if (helpers.selection) { disposeGroup(helpers.selection); helpers.selection = null; }
    if (savedPivot) savedPivot.decompose(pivot.position, pivot.quaternion, pivot.scale);
    else if (selected) placePivot();
    pivot.updateMatrixWorld(true);
    if (selected) {
      helpers.selection = new THREE.Group();
      for (const part of selection) {
        const box = new THREE.BoxHelper(part, MINT);
        box.material.depthTest = false;
        box.renderOrder = 6;
        helpers.selection.add(box);
      }
      helpers.selection.visible = tool === 'measure';
      scenes.helpers.add(helpers.selection);
    }
    if (onSave) input('factor').value = '100';
    updatePartBar();
    syncGizmo();
    syncNumbers();
    renderObjects();
    say(selected ? `${selectionName()} selected` : 'Selection cleared');
    request();
  }
  let onlyChanged = false;
  function renderObjects() {
    if (!model) return;
    updateShapes();
    const list = objectsOf(model), groups = partGroups();
    const changed = new Set(TRANSFORM_TOOLS[tool] ? changedObjects() : []);
    onlyChanged &&= changed.size > 0;
    query('[data-f3-action="changed"]').hidden = !changed.size;
    query('[data-f3-action="changed"]').setAttribute('aria-pressed', String(onlyChanged));
    query('[data-f3-action="resetAll"]').hidden = !onlyChanged;
    out('changed').textContent = changed.size;
    const find = input('findPart').value.trim().toLowerCase();
    const open = selected && !wholeSelected() && groups.find(({ indexes }) => indexes.length > 1 && indexes.includes(list.indexOf(selected)));
    const single = (index) => ({ label: nameOf(list[index]), indexes: [index] });
    const tray = query('.f3-part-tray');
    query('.f3-parts').hidden = false;
    query('[data-f3-action="whole"]').setAttribute('aria-pressed', String(wholeSelected()));
    const matches = (part) => nameOf(part).toLowerCase().includes(find) && (!onlyChanged || changed.has(part));
    fillTiles(query('.f3-part-groups'), find || onlyChanged ? list.map((_, index) => single(index)).filter(({ indexes }) => matches(list[indexes[0]])) : groups, list, changed);
    tray.hidden = !open || !!find || onlyChanged;
    fillTiles(tray, tray.hidden ? [] : open.indexes.map(single), list, changed);
  }
  function fillTiles(host, entries, list, changed) {
    host.innerHTML = entries.map(({ label, indexes }) => {
      const chosen = indexes.filter((index) => selection.has(list[index])).length;
      const hidden = indexes.every((index) => hiddenObjects.has(list[index]));
      const count = indexes.length > 1 ? `, ${indexes.length} parts` : '';
      const edits = indexes.filter((index) => changed.has(list[index]));
      const change = !edits.length ? '' : count ? ` · ${edits.length} changed` : ` · ${changeOf(list[edits[0]])}`;
      return `<button type="button" class="hf-button f3-tile${hidden ? ' is-hidden' : ''}${change ? ' is-changed' : ''}" data-f3-object="${indexes.join()}" data-f3-tip="${esc(label + change)}" aria-pressed="${chosen === indexes.length ? 'true' : chosen ? 'mixed' : 'false'}" aria-label="${esc(label)}${count}${esc(change)}${hidden ? ', hidden' : ''}">${count ? `<span>${indexes.length}</span>` : ''}</button>`;
    }).join('');
    entries.forEach(({ indexes }, at) => host.children[at].prepend(pictureOf(indexes.map((index) => list[index]))));
  }

  // Pictures of parts, drawn a few at a time with the main renderer and then kept.
  const pictures = new Map(), waiting = [];  // part ids -> canvas; the pictures still to draw
  const pictureScene = addLights(new THREE.Scene());
  pictureScene.traverse((node) => { if (node.isLight) node.intensity *= 2; });
  pictureScene.background = new THREE.Color(0x2b302f);
  let pictureTimer = 0;
  function pictureOf(parts) {
    const key = parts.map((part) => part.id).join();
    if (!pictures.has(key)) {
      const target = doc.createElement('canvas');
      target.width = target.height = THUMB;
      pictures.set(key, target);
      waiting.push({ target, parts });
      pictureTimer ||= setTimeout(drawPictures);
    }
    return pictures.get(key);
  }
  function drawPictures() {
    pictureTimer = 0;
    if (closed || preparing) return;  // drawn once the model is ready
    const start = performance.now();
    while (waiting.length && performance.now() - start < 12) drawPicture(waiting.shift());
    if (waiting.length) pictureTimer = setTimeout(drawPictures);
    request();
  }
  function drawPicture({ target, parts }) {
    const copies = new THREE.Group(), flat = [];
    // Parts far apart, such as a pair of hands, would be specks. The largest one stands for them.
    const radius = (list) => boxOf(list).getBoundingSphere(new THREE.Sphere()).radius;
    const largest = parts.reduce((a, b) => radius([b]) > radius([a]) ? b : a);
    const drawn = radius(parts) > 2.5 * radius([largest]) ? [largest] : topLevel(new Set(parts));
    for (const part of drawn) eachMesh(part, (mesh) => {
      // Without reflections metal is nearly black, so draw plain colours.
      const plain = [mesh.userData.base].flat().map((base) => new THREE.MeshLambertMaterial(Object.fromEntries(
        ['color', 'map', 'emissive', 'emissiveMap', 'vertexColors', 'alphaTest', 'transparent', 'opacity', 'side'].filter((key) => base[key] !== undefined).map((key) => [key, base[key]]))));
      flat.push(...plain);
      const copy = new THREE.Mesh(mesh.geometry, plain.length > 1 ? plain : plain[0]);
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(mesh.matrixWorld);
      copies.add(copy);
    });
    pictureScene.add(copies);
    const sphere = new THREE.Box3().setFromObject(copies).getBoundingSphere(new THREE.Sphere());
    const r = Math.max(sphere.radius, .001);
    const shot = new THREE.OrthographicCamera(-r, r, r, -r, .01 * r, 10 * r);
    shot.position.copy(sphere.center).addScaledVector(new THREE.Vector3(1, .7, 1.25), 2 * r);
    shot.lookAt(sphere.center);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, THUMB / renderer.getPixelRatio(), THUMB / renderer.getPixelRatio());
    const clipping = renderer.localClippingEnabled;
    renderer.localClippingEnabled = false;
    try { renderer.render(pictureScene, shot); }
    finally { renderer.localClippingEnabled = clipping; pictureScene.remove(copies); for (const material of flat) material.dispose(); }
    target.getContext('2d').drawImage(canvas, 0, canvas.height - THUMB, THUMB, THUMB, 0, 0, THUMB, THUMB);
  }

  // The name of what is under the pointer, on the model or in the pictures, which is outlined in the model.
  const tip = query('.f3-tip');
  let hoverTimer = 0;
  function showTip(text, x, y, parts = []) {
    clearTimeout(hoverTimer);
    copyParts(outline.groups.hover, parts);
    request();
    tip.hidden = !text;
    if (!text) return;
    tip.textContent = text;
    const above = y - tip.offsetHeight - 10;  // at the top edge it goes below the button instead
    const { offsetLeft, offsetWidth } = query('.f3-parts');  // the pictures can sit to the right of the stage
    tip.style.transform = `translate(${clamp(x - tip.offsetWidth / 2, 6, Math.max(6, offsetLeft + offsetWidth - tip.offsetWidth - 6))}px, ${above < 6 ? y + 44 : above}px)`;
  }
  function tipOverModel(event) {
    const { clientX, clientY } = event;
    showTip('');
    if (!PART_TOOLS.has(tool) || !model || moving || gizmo.axis) return;
    // Large models take a while to test, so wait for the pointer to rest.
    hoverTimer = setTimeout(() => {
      if (closed || !PART_TOOLS.has(tool)) return;
      const part = partUnder({ clientX, clientY });
      const rect = stage.getBoundingClientRect();
      if (part) showTip(nameOf(part), clientX - rect.left, clientY - rect.top, [part]);
    }, 60);
  }
  // Visible parts win. The faint shape of a hidden part counts only where nothing else is.
  function partUnder(event, quiet = true) {
    const found = hit(event, { quiet });
    if (found) return objectOf(found.object, model);
    return (PART_TOOLS.has(tool) && pointerNDC(event) && raycaster.intersectObjects(hiddenShapes.children)[0]?.object.userData.part) || null;
  }
  for (const type of ['pointerover', 'focusin']) stage.addEventListener(type, (event) => {
    const button = event.target.closest('[data-f3-tip]');
    if (!button || !model) return;
    const rect = button.getBoundingClientRect(), base = stage.getBoundingClientRect();
    const list = objectsOf(model);
    showTip(button.dataset.f3Tip, rect.left + rect.width / 2 - base.left, rect.top - base.top, (button.dataset.f3Object || '').split(',').filter(Boolean).map((index) => list[index]));
  });
  // A mouse wheel only scrolls up and down. The pictures run sideways.
  query('.f3-parts').addEventListener('wheel', (event) => {
    const row = event.target.closest('.f3-tiles');
    if (row && !event.deltaX) row.scrollLeft += event.deltaY;
  }, { passive: true });
  for (const type of ['pointerout', 'focusout']) stage.addEventListener(type, () => showTip(''));

  function openSide() {
    if (!window.matchMedia?.('(max-width: 760px)').matches) return;
    query('.hf-workspace').classList.add('is-side-open');
    query('[data-f3-action="side"]').setAttribute('aria-pressed', 'true');
  }

  // Show what was clicked in the pictures, without moving the orbit target or taking keyboard focus.
  function revealSelection() {
    if (!selected || !PART_TOOLS.has(tool)) return;
    for (const element of all('.f3-tile:is([aria-pressed="true"], [aria-pressed="mixed"])')) element.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  function deletePart() {
    if (!onSave || !selected || gizmo.dragging || saving || !query('.f3-confirm').hidden || !query('.f3-sheet').hidden) return;
    const objects = objectsOf(model);
    if (selection.size === objects.length) { say('Keep at least one part in the model.'); return; }
    const parts = topLevel(selection);
    if (objects.some((other) => !selection.has(other) && parts.some((part) => part.getObjectById(other.id)))) {
      say('Select the child parts as well to delete this group.');
      return;
    }
    const label = selectionName();
    remember();
    for (const part of parts) {
      if (!childOrder.has(part.parent)) childOrder.set(part.parent, [...part.parent.children]);
      removed.add(part);
      part.removeFromParent();
    }
    select(null);
    afterTransform();
    stage.focus({ preventScroll: true });
    say(`${label} deleted · Undo to restore`);
  }
  function resizePart() {
    if (!onSave || !model || gizmo.dragging || saving) return;
    const field = input('factor');
    const factor = field.valueAsNumber / 100;
    if (!Number.isFinite(factor) || factor < .0001 || factor > 100) {
      say('Enter a percentage from 0.01 to 10,000.');
      return;
    }
    if (factor === 1) { say('100% keeps the current size. Try 150% to make it larger.'); return; }
    const center = (selected ? selectionBox() : fitBox).getCenter(new THREE.Vector3());
    // A selected parent already carries its children with it.
    const targets = topLevel(selected ? selection : new Set(objectsOf(model)));
    remember();
    for (const part of targets) {
      const pivot = part.parent.worldToLocal(center.clone());
      part.position.sub(pivot).multiplyScalar(factor).add(pivot);
      part.scale.multiplyScalar(factor);
      part.updateMatrixWorld(true);
    }
    if (selection.size > 1) {
      pivot.position.copy(center);
      pivot.scale.multiplyScalar(factor);
    } else if (selected) placePivot();
    pivot.updateMatrixWorld(true);
    field.value = '100';
    afterTransform();
    stage.focus({ preventScroll: true });
    say(`${selectionName()} scaled by ${+(factor * 100).toFixed(2)}%`);
  }

  // ----- picking and measuring -----
  // Which model is drawn under the pointer ('a', 'b' or 'both' when B is overlaid) and the pointer in that view.
  function pointerView(event) {
    const rect = canvas.getBoundingClientRect();
    let x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const mode = compare.model ? compare.mode : null;
    let side = 'a';
    if (mode === 'side') { side = x > .5 ? 'b' : 'a'; x = side === 'b' ? (x - .5) * 2 : x * 2; }
    else if (mode === 'slider' && x > compare.split) side = 'b';
    else if (mode === 'ab' && compare.showB) side = 'b';
    else if (mode === 'overlay' || mode === 'difference') side = 'both';
    return { ndc: new THREE.Vector2(x * 2 - 1, -(y * 2 - 1)), side };
  }
  // True, with a message, when the pointer is over B, which only measuring can use.
  function overB(event) {
    if (pointerView(event).side !== 'b') return false;
    say('B is read-only. Switch to A to add notes, drawings, masks or changes.');
    return true;
  }
  // The pointer on model A. Null over B: notes, drawings, masks and changes belong to A, this card.
  function pointerNDC(event) {
    const { ndc, side } = pointerView(event);
    return side === 'b' ? null : ndc;
  }
  // The nearest visible surface under the pointer. Only measuring (compareToo) can hit model B;
  // a hit on B carries found.side = 'b'.
  function hit(event, { compareToo = false, quiet = false } = {}) {
    if (!model) return null;
    const { ndc, side } = pointerView(event);
    const targets = side === 'a' ? [model] : side === 'b' ? (compareToo ? [compare.model] : []) : compareToo ? [model, compare.model] : [model];
    if (!targets.length) { if (!quiet) say('B is read-only. Switch to A to add notes, drawings, masks or changes.'); return null; }
    const halfView = compare.model && compare.mode === 'side';
    if (halfView) updateProjection(size().width / 2 / size().height);
    raycaster.setFromCamera(ndc, camera);
    let found = null;
    for (const target of targets) {
      const entry = raycaster.intersectObject(target, true).find((item) => item.object.visible && isVisible(item.object, target) &&
        (section.axis === 'off' || plane.distanceToPoint(item.point) >= -1e-6));
      if (entry && (!found || entry.distance < found.distance)) found = { ...entry, side: target === model ? 'a' : 'b' };
    }
    if (halfView) updateProjection();
    return found;
  }
  function isVisible(object, owner = model) {
    for (let node = object; node && node !== owner; node = node.parent) if (!node.visible) return false;
    return true;
  }
  // A world point in canvas pixels. In side-by-side compare, side picks the half it is drawn in.
  function screenOf(point, side = 'a') {
    const rect = canvas.getBoundingClientRect();
    const halfView = compare.model && compare.mode === 'side';
    if (halfView) updateProjection(size().width / 2 / size().height);
    const projected = point.clone().project(camera);
    if (halfView) updateProjection();
    const width = halfView ? rect.width / 2 : rect.width, left = halfView && side === 'b' ? rect.width / 2 : 0;
    return [left + (projected.x + 1) / 2 * width, (1 - projected.y) / 2 * rect.height, projected.z];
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
        const [x, y] = screenOf(vertex, found.side);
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
      return `<div class="f3-measure" data-f3-measure-row="${index}"><div><strong>${C.metres(result.distance)}</strong><small>Horizontal ${C.metres(result.horizontal)} · Height ${C.metres(result.vertical)}${entry.against ? ` · ${entry.against.ends?.every((end) => end === 'b') ? 'on' : 'to'} B · ${esc(entry.against.label)}` : ''}</small></div><button type="button" class="hf-button hf-icon" data-f3-measure="${index}" title="Remove measurement" aria-label="Remove measurement ${index + 1}">${icon('remove', 16)}</button></div>`;
    }).join('') : `<p class="hf-layer-empty">${pending ? 'Click the second point.' : 'No measurements yet.'}</p>`;
    query('[data-f3-action="clearMeasures"]').hidden = !measures.length;
    request();
  }
  function measureClick(event) {
    const found = hit(event, { compareToo: true });
    if (!found) { say('Click on the model to measure.'); return; }
    const { point } = snapped(found, event);
    if (!pending && measures.length >= LIMITS.measurements) { say(`This review has as many measurements as it can keep (${LIMITS.measurements}).`); return; }
    if (!pending) { pending = point; pendingSide = found.side; hover = null; renderMeasures(); return; }
    remember();
    const onB = pendingSide === 'b' || found.side === 'b';
    measures.push({ id: uid(), a: pending, b: point, ...(onB && compare.other && { against: { label: compare.other.label, ref: compare.other.ref || null,
      ends: [pendingSide === 'b' ? 'b' : 'a', found.side === 'b' ? 'b' : 'a'] } }) });
    pending = hover = null;
    renderMeasures();
    const result = C.measure(C.toZup(measures.at(-1).a.toArray()), C.toZup(point.toArray()));
    say(`Distance ${C.metres(result.distance)}, height ${C.metres(result.vertical)}`);
    syncDirty();
  }
  function moveCursor(event) {
    if (tool !== 'measure' && tool !== 'pin' && !placing) { cursor.hidden = true; return; }
    const found = hit(event, { compareToo: tool === 'measure' && !placing, quiet: true });
    if (!found) { cursor.hidden = true; if (pending && hover) { hover = null; renderMeasures(); } return; }
    const { point, snapped: onVertex } = snapped(found, event);
    const [x, y] = screenOf(point, found.side);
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
        compareRig.update(compare.model, other.lighting);
        // Revisions of one model share the file; each keeps its proposal as transforms. Show B as proposed.
        const transforms = normalizeSpatial3d(other.spatial)?.transforms || [];
        const matched = transforms.length ? applyTransforms(compare.model, transforms) : 0;
        compare.transforms = transforms.length;
        applyShading();
        say(`Comparing with ${other.label}${transforms.length ? ` · ${matched} of ${transforms.length} proposed transform${transforms.length === 1 ? '' : 's'} applied` : ''}`);
      } catch {
        if (ticket !== compare.loading) return;
        say(`${other.label} could not be loaded.`);
        compare.other = null;
        compare.id = '';
      }
    } else if (other) say(`Comparing with ${other.label}`);
    syncMoving();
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
    out('compare').textContent = other ? `A is this card (${labelA}). B is ${other.label}.${other.kind === 'model' ? ' Both use the same world coordinates.' : ' Concept art is shown in the camera frame.'}` : '';
    splitter.hidden = !other || compare.mode !== 'slider';
    splitter.style.left = `${compare.split * 100}%`;
    splitter.setAttribute('aria-valuenow', String(Math.round(compare.split * 100)));
    badge.hidden = !other || (compare.mode !== 'ab' && compare.mode !== 'side');
    badge.classList.toggle('is-side', compare.mode === 'side');
    badge.innerHTML = compare.mode === 'side' ? `<span>A · ${esc(labelA)}</span><span>B · ${esc(other?.label)}</span>` : `<span>${compare.showB ? `B · ${esc(other?.label)}` : `A · ${esc(labelA)}`}</span>`;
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
      <figcaption><strong>${esc(phase.label)}</strong><span>${esc([phase.caption, phase.note, phase.kind === 'model' && (phase.self ? 'as edited here' : phase.spatial?.transforms?.length ? 'proposal applied' : 'source geometry')].filter(Boolean).join(' · '))}</span></figcaption></figure>`).join('')
      + (captures[activeCamera.id] && !phases.some((phase) => phase.url === captures[activeCamera.id].url) ? `<figure class="f3-phase f3-phase-unreal"><div class="f3-phase-view" style="aspect-ratio:${aspect}"><img alt="In Unreal" src="${esc(captures[activeCamera.id].url)}"></div>
      <figcaption><strong>In Unreal</strong><span>${esc([captures[activeCamera.id].caption, (captures[activeCamera.id].level || '').split('/').pop(), 'newest capture from this camera'].filter(Boolean).join(' · '))}</span></figcaption></figure>` : '');
    say(`Every phase from ${activeCamera.name}`);
    for (const [index, phase] of phases.entries()) {
      if (phase.kind !== 'model') continue;
      const slot = grid.querySelector(`[data-f3-phase="${index}"] .f3-phase-view`);
      try {
        engine.retain(phase.url);
        const { root: source } = await engine.load(phase.url);
        if (closed || sheet.hidden) { engine.release(phase.url); return; }
        // This card shows the review as it is now; other revisions show their saved proposal.
        slot.replaceChildren(phase.self && model ? snapshot(model, aspect) : snapshot(source, aspect, normalizeSpatial3d(phase.spatial)?.transforms));
        engine.release(phase.url);
      } catch {
        engine.release(phase.url);
        slot.innerHTML = '<span>This model could not be loaded.</span>';
      }
    }
  }
  // Render a model from the active camera into a still image, using the shared renderer.
  function snapshot(source, aspect, transforms = []) {
    const width = 480, height = Math.round(480 / aspect);
    const temp = addLights(new THREE.Scene());
    temp.background = new THREE.Color(BACKGROUND);
    const copy = source.clone(true);
    temp.add(copy);
    copy.updateMatrixWorld(true);
    if (transforms.length) applyTransforms(copy, transforms);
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

  // ----- spatial review: identity, transforms, drawings, notes and masks -----
  function worldOf(object) {
    object.updateWorldMatrix(true, false);
    const position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
    object.matrixWorld.decompose(position, quaternion, scale);
    return C.transformToZup({ position: position.toArray(), quaternion: quaternion.toArray(), scale: scale.toArray() });
  }
  function captureOriginals() {
    originals.clear();
    for (const object of objectsOf(model)) {
      originals.set(object, { position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone(),
        matrixWorld: object.matrixWorld.clone(), world: worldOf(object) });
    }
  }
  function isChanged(object) {
    const start = originals.get(object);
    return !!start && (start.position.distanceTo(object.position) > 1e-5 || Math.abs(start.quaternion.dot(object.quaternion)) < 1 - 1e-8 ||
      start.scale.distanceTo(object.scale) > 1e-5);
  }
  const changedObjects = () => model ? objectsOf(model).filter(isChanged) : [];
  // The review in Hoard's Z-up metres, or null when it is empty.
  function reviewData() {
    if (!model) return null;
    return normalizeSpatial3d({
      transforms: changedObjects().map((object) => ({ node: nodeOf(object), object: nameOf(object), original: originals.get(object).world, proposed: worldOf(object) })),
      pins: pins.map((pin) => ({ ...pin, point: C.toZup(pin.point), normal: pin.normal ? C.toZup(pin.normal) : undefined })),
      strokes: strokes.map((stroke) => ({ ...stroke, points: stroke.points.map(C.toZup) })),
      masks: masks.map((mask) => ({ ...mask, center: C.toZup(mask.center) })),
      measurements: measures.map((entry) => ({ id: entry.id, a: C.toZup(entry.a.toArray()), b: C.toZup(entry.b.toArray()), ...(entry.against && { against: entry.against }) })),
    });
  }
  // A resize or deletion commits the displayed assembly to a new GLB. Plain
  // move/rotate reviews still use the existing Blender/Unreal proposal path.
  function modelChanges() {
    const changed = changedObjects();
    if (!removed.size && !changed.some((object) => originals.get(object).scale.distanceTo(object.scale) > 1e-5)) return null;
    return [
      ...Array.from(removed, (object) => ({ node: nodeOf(object), remove: true })),
      ...changed.map((object) => ({ node: nodeOf(object), translation: object.position.toArray(),
        rotation: object.quaternion.toArray(), scale: object.scale.toArray() })),
    ];
  }
  const signature = () => JSON.stringify([reviewData(), modelChanges(), lights]);
  const isDirty = () => loaded && signature() !== baseline;

  // Restore selection, parts, lighting and annotations together.
  function state() {
    return {
      removed: [...removed], selection: [...selection], pivot: selection.size > 1 ? pivot.matrix.clone() : null,
      lights: structuredClone(lights), lightIndex,
      locals: Array.from(originals.keys(), (object) => [object.position.toArray(), object.quaternion.toArray(), object.scale.toArray()]),
      pins: structuredClone(pins), strokes: structuredClone(strokes), masks: structuredClone(masks),
      measures: measures.map((entry) => ({ id: entry.id, a: entry.a.toArray(), b: entry.b.toArray(), against: entry.against })),
    };
  }
  function restore(saved) {
    removed.clear();
    for (const part of saved.removed) removed.add(part);
    for (const [parent, children] of childOrder) {
      for (const child of children) {
        if (removed.has(child)) child.removeFromParent();
        else parent.add(child);
      }
    }
    Array.from(originals.keys()).forEach((object, index) => {
      const local = saved.locals[index];
      if (!local) return;
      object.position.fromArray(local[0]);
      object.quaternion.fromArray(local[1]);
      object.scale.fromArray(local[2]);
      object.updateMatrixWorld(true);
    });
    pins = saved.pins;
    strokes = saved.strokes;
    masks = saved.masks;
    measures.length = 0;
    measures.push(...saved.measures.map((entry) => ({ id: entry.id, a: toVector(entry.a), b: toVector(entry.b), against: entry.against })));
    pending = hover = null;
    lights = saved.lights;
    lightIndex = saved.lightIndex;
    refreshLighting();
    setSelection(saved.selection, saved.pivot);
    updateModelBounds();
    refreshReview();
  }
  function remember(saved = state()) {
    history.undo.push(saved);
    if (history.undo.length > 100) history.undo.shift();
    history.redo.length = 0;
  }
  function undo() {
    if (!history.undo.length || sketch || gizmo.dragging) return;
    history.redo.push(state());
    restore(history.undo.pop());
    say('Undone');
  }
  function redo() {
    if (!history.redo.length || sketch || gizmo.dragging) return;
    history.undo.push(state());
    restore(history.redo.pop());
    say('Redone');
  }
  function refreshReview() {
    renderStrokes();
    renderMasks();
    renderPins();
    renderMeasures();
    renderGhosts();
    if (overlays.origins) rebuildOverlays();
    syncDirty();
  }
  function syncDirty() {
    const dirty = isDirty();
    const save = query('[data-f3-action="save"]');
    if (save) {
      save.disabled = !dirty || saving;
      save.title = `Save ${modelChanges() ? 'the edited model as' : changedObjects().length ? 'the moved and turned parts as proposals in' : 'this review as'} a new draft revision (Ctrl+S)`;
    }
    query('[data-f3-action="undo"]').disabled = !history.undo.length;
    query('[data-f3-action="redo"]').disabled = !history.redo.length;
    const ask = query('[data-f3-action="ask"]');
    if (ask) ask.disabled = saving || !loaded || (!dirty && !reviewData() && !modelChanges());
  }

  // Move, rotate and scale on the working clone.
  // Where the handle holds a part, in the part's own space, so it stays put when the part turns or grows.
  // Many models save every origin on the floor, so an origin outside the part gives way to the part's centre.
  function holdOf(part) {
    part.updateWorldMatrix(true, true);
    const inverse = part.matrixWorld.clone().invert(), box = new THREE.Box3();
    eachMesh(part, (mesh) => {
      const shape = mesh.boundingBox === undefined ? mesh.geometry : mesh;  // skinned and instanced meshes have their own box
      if (!shape.boundingBox) shape.computeBoundingBox();
      box.union(shape.boundingBox.clone().applyMatrix4(inverse.clone().multiply(mesh.matrixWorld)));
    });
    const origin = new THREE.Vector3();
    return box.isEmpty() || box.containsPoint(origin) ? origin : box.getCenter(origin);
  }
  function placePivot() {
    if (selection.size > 1) {
      selectionBox().getCenter(pivot.position);
      pivot.quaternion.identity();
      pivot.scale.setScalar(1);
      return;
    }
    const hold = holdOf(selected);
    selected.matrixWorld.decompose(pivot.position, pivot.quaternion, pivot.scale);
    pivot.position.copy(hold.applyMatrix4(selected.matrixWorld));
  }
  // The gizmo moves the pivot. Apply the same delta to every selected root
  // from its drag-start pose, without changing the model hierarchy.
  function pivotStart() {
    return {
      position: pivot.position.clone(), rotation: pivot.quaternion.clone(), scale: pivot.scale.clone(), world: worldOf(pivot),
      parts: topLevel(selection).map((part) => {
        part.updateWorldMatrix(true, false);
        return { part, world: part.matrixWorld.clone(), rotation: part.quaternion.clone(), scale: part.scale.clone() };
      }),
    };
  }
  function applyPivot(start) {
    pivot.updateMatrixWorld(true);
    const ratio = pivot.scale.clone().divide(start.scale);
    const inverse = start.rotation.clone().invert();
    const turn = new THREE.Matrix4().makeRotationFromQuaternion(pivot.quaternion.clone().multiply(inverse));
    for (const { part, world, rotation, scale } of start.parts) {
      const place = new THREE.Vector3().setFromMatrixPosition(world).sub(start.position)
        .applyQuaternion(inverse).multiply(ratio).applyQuaternion(pivot.quaternion).add(pivot.position);
      // The turn as the parent sees it. The part keeps its own scale, so a mirrored part stays mirrored and a move stays only a move.
      const local = part.parent.matrixWorld.clone().invert().multiply(turn).multiply(part.parent.matrixWorld);
      local.decompose(new THREE.Vector3(), part.quaternion, new THREE.Vector3());
      part.quaternion.multiply(rotation);
      part.position.copy(part.parent.worldToLocal(place));
      part.scale.copy(scale).multiply(ratio);
      part.updateMatrixWorld(true);
    }
  }
  // Whether any part differs from a saved state by more than rounding.
  function movedSince(saved) {
    return state().locals.some((local, index) => local.flat().some((value, at) => Math.abs(value - saved.locals[index].flat()[at]) > 1e-9));
  }
  let dragStart = null, pivotDrag = null;
  gizmo.addEventListener('change', request);
  gizmo.addEventListener('objectChange', () => {
    if (!pivotDrag) return;
    applyPivot(pivotDrag);
    syncNumbers();
    copyParts(outline.groups.chosen, selection);
    const [x, y] = screenOf(pivot.position);
    showTip(describeChange(pivotDrag.world, worldOf(pivot)), x, y - handleReach());
  });
  gizmo.addEventListener('dragging-changed', (event) => {
    controls.enabled = !event.value;
    if (event.value) { dragStart = state(); pivotDrag = pivotStart(); return; }
    pivotDrag = null;
    showTip('');
    const before = dragStart;
    dragStart = null;
    if (before && overTransformLimit(before)) return;
    if (before && movedSince(before)) {
      remember(before);
      if (selection.size > 1) say(`Updated ${selectionName()}`);
      else if (selected && isChanged(selected)) say(`${nameOf(selected)}: ${changeOf(selected)}`);
    }
    afterTransform();
  });
  // How far the handles reach from the pivot, in pixels. The gizmo keeps this size at any distance.
  const handleReach = () => size().height * (tool === 'rotate' ? .16 : .12);
  function syncGizmo() {
    const mode = TRANSFORM_TOOLS[tool];
    if (mode && selected && model && isVisible(selected)) {
      gizmo.setMode(mode);
      if (!gizmo.object) gizmo.attach(pivot);
    } else if (gizmo.object) gizmo.detach();
    gizmo.setSpace(transformOptions.local ? 'local' : 'world');
    gizmo.setTranslationSnap(transformOptions.snap ? .1 : null);
    gizmo.setRotationSnap(transformOptions.snap ? THREE.MathUtils.degToRad(15) : null);
    gizmo.setScaleSnap(transformOptions.snap ? .1 : null);
    request();
  }
  function afterTransform() {
    updateModelBounds();
    updatePartBar();
    renderObjects();
    syncNumbers();
    renderGhosts();
    syncDirty();
    request();
  }
  // Several parts show the pivot's numbers. One part shows its own, so Location is its saved origin, as in Blender.
  const shownWorld = () => worldOf(selection.size > 1 ? pivot : selected);
  function syncNumbers() {
    if (!selected) return;
    const now = shownWorld();
    const values = { location: now.location, rotation: now.euler, scale: now.scale };
    for (const field of all('[data-f3-tf]')) {
      if (doc.activeElement === field) continue;
      field.value = String(+values[field.dataset.f3Tf][Number(field.dataset.axis)].toFixed(field.dataset.f3Tf === 'rotation' ? 2 : 4));
    }
  }
  // What changed, told from where the handle holds the part. Turning a part around its middle is not a move.
  function changeOf(part) {
    const start = originals.get(part), hold = holdOf(part);
    const held = (world, matrix) => ({ ...world, location: C.toZup(hold.clone().applyMatrix4(matrix).toArray()) });
    return describeChange(held(start.world, start.matrixWorld), held(worldOf(part), part.matrixWorld));
  }
  // A review keeps at most LIMITS.transforms changed objects. Going over undoes the change instead of losing one on save.
  function overTransformLimit(before) {
    if (changedObjects().length <= LIMITS.transforms || modelChanges()) return false;
    restore(before);
    say(`A review can propose changes to ${LIMITS.transforms} objects. Reset one before changing another.`);
    return true;
  }
  // Typed values are world space, Z up, as Blender shows them for objects without a parent.
  function setField(field) {
    if (!selected) return;
    const kind = field.dataset.f3Tf, axis = Number(field.dataset.axis), value = Number(field.value);
    if (field.value === '' || !Number.isFinite(value) || kind === 'scale' && Math.abs(value) < 1e-4) { syncNumbers(); return; }
    const start = pivotStart(), before = state();
    if (kind === 'location') {
      const step = [0, 0, 0];
      step[axis] = value - shownWorld().location[axis];
      pivot.position.add(toVector(C.fromZup(step)));
    } else if (kind === 'scale') {
      pivot.scale[['x', 'z', 'y'][axis]] = value;
    } else {
      const euler = C.eulerXYZ(C.objectQuaternionToZup(pivot.quaternion.toArray()));
      euler[axis] = value;
      pivot.quaternion.fromArray(C.objectQuaternionFromZup(C.quaternionFromEuler(euler)));
    }
    applyPivot(start);
    if (overTransformLimit(before)) return;
    if (movedSince(before)) remember(before);
    afterTransform();
  }
  function resetObjects(list) {
    const targets = list.filter(isChanged);
    if (!targets.length) return;
    remember();
    for (const object of targets) {
      const start = originals.get(object);
      object.position.copy(start.position);
      object.quaternion.copy(start.quaternion);
      object.scale.copy(start.scale);
      object.updateMatrixWorld(true);
    }
    afterTransform();
    setSelection([...selection]);
    say(targets.length === 1 ? `${nameOf(targets[0])} is back where it started` : 'Every object is back where it started');
  }
  // Wireframes where changed objects started. They share the model's geometry.
  const ghostMaterial = new THREE.MeshBasicMaterial({ color: MINT, wireframe: true, transparent: true, opacity: .32, depthWrite: false });
  function renderGhosts() {
    for (const child of [...annotations.ghosts.children]) annotations.ghosts.remove(child);
    if (transformOptions.ghosts && model) {
      for (const object of changedObjects()) {
        const inverse = new THREE.Matrix4().copy(object.matrixWorld).invert();
        object.traverse((node) => {
          if (!node.isMesh) return;
          const ghost = new THREE.Mesh(node.geometry, ghostMaterial);
          ghost.matrixAutoUpdate = false;
          ghost.matrix.copy(originals.get(object).matrixWorld).multiply(new THREE.Matrix4().multiplyMatrices(inverse, node.matrixWorld));
          annotations.ghosts.add(ghost);
        });
      }
    }
    request();
  }

  // Drawings: screen-width lines on the model's surface, in world space.
  function lineFor(points, color, width) {
    const geometry = new LineGeometry();
    geometry.setPositions(points.flat());
    const material = new LineMaterial({ color: new THREE.Color(color).getHex(), linewidth: width, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    material.resolution.set(size().width, size().height);
    lineMaterials.add(material);
    const line = new Line2(geometry, material);
    line.renderOrder = 7;
    return line;
  }
  function disposeLine(line) {
    line.geometry.dispose();
    line.material.dispose();
    lineMaterials.delete(line.material);
    line.parent?.remove(line);
  }
  const row = (kind, index, label, detail, dot) => `<div class="f3-measure"><div><strong>${dot ? `<i class="f3-dot" style="--dot:${esc(dot)}"></i>` : ''}${esc(label)}</strong><small>${esc(detail)}</small></div><button type="button" class="hf-button hf-icon" data-f3-remove="${kind}:${index}" title="Remove ${esc(label)}" aria-label="Remove ${esc(label)}">${icon('remove', 16)}</button></div>`;
  function renderStrokes() {
    for (const line of [...annotations.strokes.children]) disposeLine(line);
    for (const stroke of strokes) annotations.strokes.add(lineFor(stroke.points, stroke.color, stroke.width));
    out('strokes').textContent = strokes.length || '';
    query('.f3-strokes').innerHTML = strokes.length ? strokes.map((stroke, index) => row('strokes', index, `Drawing ${index + 1}`, stroke.objects.join(', ') || 'Beside the model', stroke.color)).join('')
      : '<p class="hf-layer-empty">No drawings yet.</p>';
    request();
  }
  // A point under the pointer: on the model, or on a plane facing the view through the anchor.
  function surfacePoint(event, anchor) {
    const found = hit(event);
    if (found) return { point: found.point.clone(), object: objectOf(found.object, model) };
    const ndc = pointerNDC(event);
    if (!ndc) return null;
    raycaster.setFromCamera(ndc, camera);
    const facing = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), anchor);
    const point = raycaster.ray.intersectPlane(facing, new THREE.Vector3());
    return point ? { point, object: null } : null;
  }
  function startSketch(event) {
    if (overB(event)) return;
    const found = hit(event);
    if (tool === 'mask') {
      if (!found) { say('Start a mask on the model.'); return; }
      if (masks.length >= LIMITS.masks) { say('This review has as many masks as it can keep.'); return; }
      sketch = { kind: 'mask', center: found.point.clone(), radius: 0, start: [event.clientX, event.clientY], moved: false, pointer: event.pointerId };
      annotations.sketch = maskMesh(sketch.center, 1e-4, brush.intent, true);
      scenes.helpers.add(annotations.sketch);
    } else {
      if (strokes.length >= LIMITS.strokes) { say('This review has as many drawings as it can keep.'); return; }
      sketch = { kind: 'draw', anchor: found ? found.point.clone() : controls.target.clone(), last: [event.clientX, event.clientY], points: [], objects: new Set(), pointer: event.pointerId };
      addSketchPoint(event);
    }
    canvas.setPointerCapture?.(event.pointerId);
  }
  function addSketchPoint(event) {
    const found = surfacePoint(event, sketch.anchor);
    if (!found) return;
    if (sketch.points.length >= LIMITS.points) { say(`A drawing keeps ${LIMITS.points} points. Release and start a new stroke to continue.`); return; }
    if (found.object) { sketch.objects.add(nameOf(found.object)); sketch.anchor = found.point.clone(); }
    sketch.points.push(found.point.toArray());
    clearSketch();
    if (sketch.points.length > 1) {
      annotations.sketch = lineFor(sketch.points, brush.color, brush.width);
      scenes.helpers.add(annotations.sketch);
    }
    request();
  }
  function clearSketch() {
    const shown = annotations.sketch;
    annotations.sketch = null;
    if (!shown) return;
    if (shown.isLine2) disposeLine(shown); else disposeGroup(shown);
  }
  function continueSketch(event) {
    if (sketch.kind === 'draw') {
      if (Math.hypot(event.clientX - sketch.last[0], event.clientY - sketch.last[1]) < 3) return;
      sketch.last = [event.clientX, event.clientY];
      addSketchPoint(event);
      return;
    }
    sketch.moved ||= Math.hypot(event.clientX - sketch.start[0], event.clientY - sketch.start[1]) > 4;
    const ndc = pointerNDC(event);
    if (!ndc) return;
    raycaster.setFromCamera(ndc, camera);
    const facing = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), sketch.center);
    const point = raycaster.ray.intersectPlane(facing, new THREE.Vector3());
    if (!point) return;
    sketch.radius = point.distanceTo(sketch.center);
    annotations.sketch.scale.setScalar(Math.max(sketch.radius, 1e-4));
    say(`Radius ${C.metres(sketch.radius)}`);
    request();
  }
  function finishSketch() {
    const done = sketch;
    sketch = null;
    canvas.releasePointerCapture?.(done.pointer);
    clearSketch();
    if (done.kind === 'draw') {
      if (done.points.length < 2) { request(); return; }
      remember();
      strokes.push({ id: uid(), color: brush.color, width: brush.width, objects: [...done.objects], points: done.points });
      renderStrokes();
      say(`Drawing ${strokes.length} added`);
    } else {
      const radius = done.moved && done.radius > 1e-4 ? done.radius : Math.max((fitSphere?.radius || 1) * .08, .05);
      const sphere = new THREE.Sphere(done.center, radius);
      const objects = objectsOf(model).filter((object) => isVisible(object) && new THREE.Box3().setFromObject(object).intersectsSphere(sphere)).map(nameOf);
      remember();
      masks.push({ id: uid(), intent: brush.intent, center: done.center.toArray(), radius, objects });
      renderMasks();
      say(`${INTENTS.find(([key]) => key === brush.intent)[1]} mask added, radius ${C.metres(radius)}`);
    }
    syncDirty();
  }
  function cancelSketch() {
    if (!sketch) return;
    canvas.releasePointerCapture?.(sketch.pointer);
    sketch = null;
    clearSketch();
    say('Cancelled');
    request();
  }

  // Masks: spheres that mark a region to modify, preserve or remove.
  function maskMesh(center, radius, intent, preview = false) {
    const color = new THREE.Color(MASK_COLORS[intent] || MASK_COLORS.modify);
    const group = new THREE.Group();
    const fill = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 20), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: preview ? .14 : .2, depthWrite: false }));
    const wire = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 8), new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: .3, depthWrite: false }));
    fill.renderOrder = wire.renderOrder = 4;
    group.add(fill, wire);
    group.position.copy(center);
    group.scale.setScalar(radius);
    return group;
  }
  function renderMasks() {
    for (const child of [...annotations.masks.children]) disposeGroup(child);
    for (const mask of masks) annotations.masks.add(maskMesh(toVector(mask.center), mask.radius, mask.intent));
    out('masks').textContent = masks.length || '';
    query('.f3-masks').innerHTML = masks.length ? masks.map((mask, index) => `<div class="f3-measure"><div><strong><i class="f3-dot" style="--dot:${MASK_COLORS[mask.intent]}"></i>Mask ${index + 1} · r ${esc(C.metres(mask.radius))}</strong><small>${esc(mask.objects.join(', ') || 'No objects inside')}</small>
      <select data-f3-mask-intent="${index}" aria-label="Intent of mask ${index + 1}">${INTENTS.map(([key, label]) => `<option value="${key}"${key === mask.intent ? ' selected' : ''}>${label}</option>`).join('')}</select></div>
      <button type="button" class="hf-button hf-icon" data-f3-remove="masks:${index}" title="Remove mask" aria-label="Remove mask ${index + 1}">${icon('remove', 16)}</button></div>`).join('')
      : '<p class="hf-layer-empty">No masks yet.</p>';
    request();
  }

  // Notes pinned to the model: numbered markers that dim when the model hides them.
  function pinClick(event) {
    if (overB(event)) return;
    const found = hit(event);
    if (!found) { say('Click on the model to pin a note.'); return; }
    addPin(objectOf(found.object, model), found);
  }
  function addPin(object, { point, face, object: mesh }, text = '') {
    if (pins.length >= LIMITS.pins) { say('This review has as many notes as it can keep.'); return; }
    const normal = face ? face.normal.clone().transformDirection(mesh.matrixWorld).toArray() : null;
    remember();
    pins.push({ id: uid(), point: point.toArray(), normal, node: nodeOf(object), object: nameOf(object), text });
    renderPins();
    syncDirty();
    query(`[data-f3-pin-text="${pins.length - 1}"]`)?.focus({ preventScroll: true });
    say(`Note ${pins.length} pinned to ${nameOf(object)}. Type what should change.`);
  }
  // Pin a note to the selection from its own bar: on the surface that faces the camera, else at its centre.
  function notePart() {
    if (!onSave || !selected) return;
    const center = selectionBox().getCenter(new THREE.Vector3());
    raycaster.setFromCamera(center.clone().project(camera), camera);
    const found = raycaster.intersectObjects([...selection])[0];
    const names = [...selection].map(nameOf).join(', ');
    // The pin records one part. Name the others in the note, so the agent sees them too.
    const text = selection.size === 1 ? '' : wholeSelected() ? 'Whole model: ' : names.length < LIMITS.text / 2 ? `${names}: ` : `${selection.size} parts, from ${nameOf([...selection][0])} to ${nameOf(selected)}: `;
    setTool('pin');
    openSide();  // before addPin, which puts the cursor in the note
    addPin(selected, found || { point: center }, text);
  }
  function renderPins() {
    pinsHost.innerHTML = pins.map((pin, index) => `<button type="button" class="f3-pin" data-f3-pin="${index}" title="${esc(pin.text || `Note ${index + 1}`)}" aria-label="Note ${index + 1}">${index + 1}</button>`).join('');
    query('.f3-pin-list').innerHTML = pins.length ? pins.map((pin, index) => `<div class="f3-pin-row"><div class="f3-pin-head"><span class="f3-pin-number">${index + 1}</span><small>${esc(pin.object || 'Model')}</small>
      <button type="button" class="hf-button hf-icon" data-f3-remove="pins:${index}" title="Remove note" aria-label="Remove note ${index + 1}">${icon('remove', 16)}</button></div>
      <textarea data-f3-pin-text="${index}" rows="2" maxlength="${LIMITS.text}" placeholder="What should change here?" aria-label="Note ${index + 1}">${esc(pin.text)}</textarea></div>`).join('')
      : '<p class="hf-layer-empty">No notes yet.</p>';
    request();
  }
  function occluded(point) {
    if (!model || pins.length > 40) return false;
    const projected = point.clone().project(camera);
    raycaster.setFromCamera(new THREE.Vector2(projected.x, projected.y), camera);
    const reach = raycaster.ray.origin.distanceTo(point) - Math.max((fitSphere?.radius || 1) * .01, 1e-3);
    const found = raycaster.intersectObject(model, true).find((entry) => isVisible(entry.object) && (section.axis === 'off' || plane.distanceToPoint(entry.point) >= -1e-6));
    return !!found && found.distance < reach;
  }
  function placePins(width, height, side) {
    const markers = pinsHost.children;
    pins.forEach((pin, index) => {
      const element = markers[index];
      if (!element) return;
      const point = toVector(pin.point);
      const [x, y, z] = side ? [-1, -1, 2] : screenOf(point);
      element.hidden = z > 1 || x < 0 || y < 0 || x > width || y > height;
      element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      if (!element.hidden) element.classList.toggle('is-behind', occluded(point));
    });
  }
  function syncBrush() {
    for (const button of all('[data-f3-color]')) button.setAttribute('aria-pressed', String(button.dataset.f3Color === brush.color));
    for (const button of all('[data-f3-intent]')) button.setAttribute('aria-pressed', String(button.dataset.f3Intent === brush.intent));
    input('width').value = String(brush.width);
    out('width').textContent = `${brush.width} px`;
  }
  function removeItem(spec) {
    const [kind, index] = spec.split(':');
    const lists = { pins, strokes, masks, measures };
    const list = lists[kind];
    if (!list || !list[Number(index)]) return;
    remember();
    list.splice(Number(index), 1);
    refreshReview();
  }

  // The annotated view: what the camera frame shows, with numbered notes and measurements, as a PNG.
  async function captureView() {
    const aspect = view.aspect;
    const width = aspect >= 1 ? 1600 : Math.round(1600 * aspect), height = Math.round(width / aspect);
    const shot = camera.clone();
    if (shot.isPerspectiveCamera) { shot.fov = C.fovFromLens(view.lens, aspect); shot.aspect = aspect; }
    else { const half = view.orthoHeight / 2; Object.assign(shot, { top: half, bottom: -half, left: -half * aspect, right: half * aspect, zoom: orthographic.zoom }); }
    shot.updateProjectionMatrix();
    shot.updateMatrixWorld(true);
    const frameBox = currentGate();
    const hide = [gizmo, helpers.selection, helpers.grid, annotations.ghosts, hiddenShapes].filter(Boolean);
    const visible = hide.map((node) => node.visible);
    for (const node of hide) node.visible = false;
    for (const material of lineMaterials) material.resolution.set(frameBox.width, frameBox.height);
    const previous = renderer.getSize(new THREE.Vector2());
    renderer.setScissorTest(false);
    renderer.setSize(width, height, false);
    renderer.autoClear = true;
    renderer.render(scenes.a, shot);
    renderer.autoClear = false;
    renderer.render(scenes.helpers, shot);
    renderer.autoClear = true;
    const target = doc.createElement('canvas');
    target.width = width;
    target.height = height;
    const context = target.getContext('2d');
    context.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, width, height);
    renderer.setSize(previous.x, previous.y, false);
    hide.forEach((node, index) => { node.visible = visible[index]; });
    for (const material of lineMaterials) material.resolution.set(size().width, size().height);
    const scale = width / 1000;
    const onImage = (point) => {
      const projected = point.clone().project(shot);
      return projected.z > 1 ? null : [(projected.x + 1) / 2 * width, (1 - projected.y) / 2 * height];
    };
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = `600 ${Math.round(13 * scale)}px system-ui, sans-serif`;
    for (const entry of measures) {
      const at = onImage(entry.a.clone().lerp(entry.b, .5));
      if (!at) continue;
      const text = C.metres(entry.a.distanceTo(entry.b));
      const w = context.measureText(text).width + 14 * scale;
      context.fillStyle = 'rgba(14, 20, 19, .86)';
      context.fillRect(at[0] - w / 2, at[1] - 11 * scale, w, 22 * scale);
      context.fillStyle = '#8ef0b9';
      context.fillText(text, at[0], at[1]);
    }
    pins.forEach((pin, index) => {
      const at = onImage(toVector(pin.point));
      if (!at) return;
      context.beginPath();
      context.arc(at[0], at[1], 12 * scale, 0, Math.PI * 2);
      context.fillStyle = '#ffdb70';
      context.fill();
      context.lineWidth = 2 * scale;
      context.strokeStyle = '#151b1a';
      context.stroke();
      context.fillStyle = '#151b1a';
      context.fillText(String(index + 1), at[0], at[1] + scale);
    });
    request();
    return new Promise((resolve, reject) => target.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Hoard could not capture this view.')), 'image/png'));
  }
  async function save() {
    if (!onSave || saving || !loaded) return false;
    saving = true;
    syncDirty();
    say('Saving revision…');
    try {
      const changes = modelChanges();
      const raw = reviewData();
      // The new GLB already includes these transforms. Do not send them to the agent twice.
      const review = changes ? normalizeSpatial3d({ ...raw, transforms: [] }) : raw;
      // What is being saved, captured now: edits made while the save runs stay unsaved.
      const saved = signature();
      const savedLights = lights.lights.length || lights.fill !== 1 || lights.reflections ? structuredClone(lights) : null;
      // Rebuilt parts can have new node numbers. Keep the name as the stable
      // reference, and retain a deleted part’s notes as unassigned world pins.
      if (review && removed.size) {
        const deleted = new Set(Array.from(removed, nodeOf));
        for (const pin of review.pins) {
          if (deleted.has(pin.node)) pin.object = '';
          pin.node = null;
        }
      }
      const image = review ? await captureView() : null;
      await onSave({ changes, lighting: savedLights, spatial: review, camera: poseRecord({ id: 'review', name: 'Review view' }), image });
      baseline = saved;
      say(isDirty() ? 'Saved as a new draft revision. Changes made while saving are not saved yet.' : 'Saved as a new draft revision. The original stays available.');
      return true;
    } catch (error) {
      say(error?.message || 'Hoard could not save this review.');
      exitWhenSaved = false;
      return false;
    } finally {
      saving = false;
      syncDirty();
      // Close, Details or Ask Agent was asked for during the save: carry on now, asking again if anything is unsaved.
      if (exitWhenSaved && !closed) { exitWhenSaved = false; exit(exitAfter); }
    }
  }
  async function ask() {
    if (!onAsk || saving || !loaded) return;
    if (!isDirty() && !reviewData() && !modelChanges()) { say('Add a note, drawing, mask or change first.'); return; }
    if (isDirty() && !(await save())) return;
    exit(onAsk);
  }
  // A review saved earlier: proposed transforms, notes, drawings, masks, measurements and its camera.
  function loadReview(value) {
    const review = normalizeSpatial3d(value);
    if (!review) return;
    const used = applyTransforms(model, review.transforms);
    pins = review.pins.map((pin) => ({ ...pin, point: C.fromZup(pin.point), normal: pin.normal ? C.fromZup(pin.normal) : null }));
    strokes = review.strokes.map((stroke) => ({ ...stroke, points: stroke.points.map(C.fromZup) }));
    masks = review.masks.map((mask) => ({ ...mask, center: C.fromZup(mask.center) }));
    measures.push(...review.measurements.map((entry) => ({ id: entry.id, a: toVector(C.fromZup(entry.a)), b: toVector(C.fromZup(entry.b)), against: entry.against })));
    if (review.camera) {
      applyCamera(review.camera);
      activeCamera = null;
      syncCameraPanel();
      showReference();
      placeGate();
    }
    refreshReview();
    if (used < review.transforms.length) say(`${review.transforms.length - used} proposed transform${review.transforms.length - used === 1 ? '' : 's'} did not match an object in this model.`);
  }

  // ----- movement -----
  // A separate copy moves or shows its bones, so neither ever changes the model under review.
  let playing = false, bone = -1;  // bone: its place in the list, or -1 for all
  let moving = null;  // { root, other, rigged, mixers, clock }  other: the copy of model B in compare
  function syncMoving() {
    if (!model) return;
    if (moving) { moving.root.removeFromParent(); moving.other?.removeFromParent(); if (moving.rigged) clearBones(moving.root); }
    moving = null;
    model.visible = true;  // a copy of a hidden model would be hidden too
    if (compare.model) compare.model.visible = true;
    const rigged = tool === 'bones';
    if (playing || rigged) {
      const root = movingCopy(model), chosen = bonesOf(root)[bone] || null;
      const clip = playing ? root.animations[0] : chosen && bendClip(root, [chosen]);
      if (rigged) { colorByBone(root, chosen); showBones(root, chosen); }
      const other = playing && compare.model?.animations.length ? movingCopy(compare.model) : null;
      moving = { root, other, rigged, clock: new THREE.Clock(),
        mixers: [clip && startClip(root, clip), other && startClip(other, other.animations[0])].filter(Boolean) };
      scenes.a.add(root);
      if (other) { scenes.b.add(other); compare.model.visible = false; }
    }
    model.visible = !moving;
    const play = query('[data-f3-action="play"]');
    play.hidden = !model.animations.length && !compare.model?.animations.length;
    play.textContent = playing ? 'Stop' : 'Play';
    play.setAttribute('aria-pressed', String(playing));
    for (const button of all('[data-f3-bone]')) button.setAttribute('aria-pressed', String(Number(button.dataset.f3Bone) === bone));
    request();
  }

  // ----- drawing -----
  function draw() {
    frameRequest = 0;
    if (closed || preparing || canvas.parentElement !== viewHost) return;
    if (moving?.mixers.length) {
      const passed = moving.clock.getDelta();  // one clock, so A and B stay in step
      for (const mixer of moving.mixers) mixer.update(passed);
      request();
    }
    const { width, height } = size();
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    renderer.autoClear = true;
    const other = compare.model ? compare.mode : null;
    hiddenShapes.visible = PART_TOOLS.has(tool) && !moving;  // they stand still, so a walking model would leave them behind
    for (const box of helpers.selection?.children || []) box.update();
    const helpersPass = (w = width) => {
      renderer.autoClear = false;
      renderer.render(scenes.helpers, camera);
      renderer.autoClear = true;
      if (hiddenShapes.visible) outline.draw(camera, w, height);
    };
    if (other === 'side') {
      const half = Math.floor(width / 2);
      updateProjection(half / height);
      renderer.setScissorTest(true);
      for (const [x, w, scene] of [[0, half, scenes.a], [half, width - half, scenes.b]]) {
        renderer.setViewport(x, 0, w, height);
        renderer.setScissor(x, 0, w, height);
        renderer.render(scene, camera);
        helpersPass(w);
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
    const side = !!compare.model && compare.mode === 'side';
    for (const { element, point } of labels) {
      const [x, y, z] = side ? [-1, -1, 2] : screenOf(point);
      element.hidden = z > 1 || x < 0 || y < 0 || x > width || y > height;
      element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -125%)`;
    }
    placePins(width, height, side);
    placePartBar();
  }

  // ----- tools and events -----
  const lightingPanel = query('[data-panel="lighting"]');
  function labelLight() {
    removeLabels('lighting');
    const active = lights.lights[lightIndex];
    if (tool === 'lighting' && active) {
      addLabel('lighting', toVector(C.fromZup(active.position)), `☀ Light ${lightIndex + 1}`, 'is-light');
    }
  }
  function refreshLighting() {
    labelLight();
    rig.update(model, lights);
    const point = lights.lights[lightIndex];
    const slider = (key, label) => `<label class="f3-field"><span>${label} <output>${lights[key].toFixed(2)}×</output></span>
      <input data-light="${key}" type="range" min="0" max="3" step=".05" value="${lights[key]}"></label>`;
    lightingPanel.innerHTML = `${slider('fill', 'Base lights')}${slider('reflections', 'Studio reflections')}
      <h4>Point lights <span class="f3-count-lights">${lights.lights.length} / ${MAX_LIGHTS}</span></h4>
      ${onSave ? `<button type="button" class="hf-button" data-light-action="add" ${lights.lights.length >= MAX_LIGHTS ? 'disabled' : ''}>+ Add light</button>` : ''}
      ${point ? `<div class="f3-segments">${lights.lights.map((item, i) => `<button type="button" class="hf-button" data-light-index="${i}"
        aria-pressed="${i === lightIndex}"><span class="f3-swatch" style="background:${item.color}"></span>Light ${i+1}</button>`).join('')}</div>
        <div class="f3-light-fields"><label class="f3-field">Color<input type="color" data-light="color" value="${point.color}"></label>
          <label class="f3-field">Intensity (cd)<input type="number" min="0" max="5000" data-light="intensity" value="${point.intensity}"></label></div>
        <h4>Position in metres</h4>
        <div class="f3-light-fields">${['X','Y','Z'].map((axis, i) => `<label class="f3-field">${axis}<input type="number" step=".1" data-light="${i}" value="${+point.position[i].toFixed(3)}"></label>`).join('')}</div>
        ${onSave ? '<button type="button" class="hf-button f3-delete" data-light-action="remove">Remove light</button>' : ''}` : ''}
      ${onSave ? '<button type="button" class="hf-button" data-light-action="reset">Reset lighting</button>' : 'Read-only revision'}`;
    if (!onSave) for (const field of lightingPanel.querySelectorAll('input')) field.disabled = true;
    syncDirty();
    request();
  }
  lightingPanel.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.lightIndex !== undefined) {
      lightIndex = Number(button.dataset.lightIndex);
    } else if (onSave && button.dataset.lightAction) {
      remember();
      if (button.dataset.lightAction === 'add') {
        const position = fitBox.getCenter(new THREE.Vector3());
        position.y += fitBox.getSize(new THREE.Vector3()).y * .35;
        lightIndex = lights.lights.length;
        lights.lights.push({ position: C.toZup(position.toArray()), intensity: 20, color: '#ffdea8' });
      } else if (button.dataset.lightAction === 'remove') {
        lights.lights.splice(lightIndex, 1);
        lightIndex = Math.max(0, lightIndex - 1);
      } else {
        lights = normalizeLighting();
        lightIndex = 0;
      }
    }
    refreshLighting();
    stage.focus({ preventScroll: true });
  });
  function lightInput({ target, type }) {
    const key = target.dataset.light;
    if (!onSave || key === undefined || !target.value || (target.type === 'number' && type === 'input')) return;
    const updated = structuredClone(lights);
    const point = updated.lights[lightIndex];
    if (key === 'color') point.color = target.value;
    else if (key === 'intensity') point.intensity = Number(target.value);
    else if (key === 'fill' || key === 'reflections') updated[key] = Number(target.value);
    else point.position[Number(key)] = Number(target.value);
    if (!target.dataset.changing) remember();
    lights = normalizeLighting(updated);
    if (type === 'change') {
      delete target.dataset.changing;
      if (target.type === 'number') {
        target.value = String(key === 'intensity' ? lights.lights[lightIndex].intensity : lights.lights[lightIndex].position[Number(key)]);
        labelLight();
      }
      if (key === 'color') query(`[data-light-index="${lightIndex}"] .f3-swatch`).style.background = lights.lights[lightIndex].color;
    } else target.dataset.changing = 'true';
    const output = target.closest('label').querySelector('output');
    if (output) output.textContent = lights[key].toFixed(2) + '×';
    rig.update(model, lights);
    syncDirty();
    request();
  }
  lightingPanel.addEventListener('input', lightInput);
  lightingPanel.addEventListener('change', lightInput);

  function stopWalk() { if (playing) { playing = false; syncMoving(); } }
  function setTool(next) {
    if (!TOOLS.some(([key]) => key === next) || (next === 'bones' && query('[data-f3-tool="bones"]').hidden)) return;
    cancelSketch();
    if (next !== 'bones' && next !== 'compare') stopWalk();
    const bonesChanged = (tool === 'bones') !== (next === 'bones');
    tool = next;
    labelLight();
    stage.dataset.tool = tool;
    for (const button of all('[data-f3-tool]')) button.setAttribute('aria-pressed', String(button.dataset.f3Tool === tool));
    stage.classList.toggle('is-parts', PART_TOOLS.has(tool));
    for (const panel of all('.f3-panel')) panel.hidden = panel.dataset.panel !== tool;
    for (const row of all('[data-f3-for]')) row.hidden = !row.dataset.f3For.split(' ').includes(tool);
    // Drawing and masks take the left button; the right button orbits instead.
    const sketching = tool === 'draw' || tool === 'mask';
    controls.mouseButtons = sketching ? { LEFT: -1, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE } : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    controls.touches.ONE = sketching ? -1 : THREE.TOUCH.ROTATE;
    query('.f3-panel-title').textContent = TOOLS.find(([key]) => key === tool)[1];
    query('.hf-hint').textContent = HINTS[tool] || '';
    if (tool !== 'measure') { pending = hover = null; cursor.hidden = true; renderMeasures(); }
    query('.f3-side').scrollTop = 0;
    if (SETTINGS_TOOLS.has(tool)) openSide();
    // These work on the model and the pictures of its parts. Their sidebar holds only the view settings, folded until asked for.
    const side = query('[data-f3-action="side"]');
    side.title = PART_TOOLS.has(tool) ? 'Shading, grid and scale figures' : 'Show tool settings';
    side.setAttribute('aria-label', side.title);
    if (PART_TOOLS.has(tool)) {
      query('.hf-workspace').classList.remove('is-side-open');
      side.setAttribute('aria-pressed', 'false');
    }
    showTip('');
    if (tool === 'camera') syncCameraPanel();
    if (tool === 'compare') syncCompare();
    if (bonesChanged) syncMoving();
    showReference();
    if (helpers.selection) helpers.selection.visible = tool === 'measure';
    syncGizmo();
    updatePartBar();
    renderObjects();
    if (TRANSFORM_TOOLS[tool] && !selected) say(`Pick a part to ${tool}.`);
    placeGate();
    request();
  }

  let press = null;
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointercancel', onPointerCancel);
  function onPointerDown(event) {
    if (closed) return;
    // A press on a transform handle belongs to the handle.
    if (gizmo.dragging || gizmo.axis) { press = null; return; }
    press = { x: event.clientX, y: event.clientY, button: event.button, time: performance.now(), multi: event.metaKey || event.ctrlKey };
    if (event.button === 0 && model && !sketch && !placing && (tool === 'draw' || tool === 'mask')) startSketch(event);
  }
  function onPointerMove(event) {
    if (closed) return;
    if (sketch) { continueSketch(event); return; }
    if (!event.buttons) { moveCursor(event); tipOverModel(event); }
  }
  function onPointerCancel() { if (sketch) cancelSketch(); press = null; }
  function onPointerUp(event) {
    if (closed) return;
    if (sketch) { finishSketch(); press = null; return; }
    if (!press) return;
    const multi = press.multi || event.ctrlKey || event.metaKey;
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
    if (tool === 'lighting' && onSave && lights.lights[lightIndex]) {
      const found = hit(event);
      if (!found) return;
      remember();
      // Leave space between the emitter and the surface it lights.
      const offset = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(-.25);
      lights.lights[lightIndex].position = C.toZup(found.point.clone().add(offset).toArray());
      refreshLighting();
      return;
    }
    if (tool === 'pin') { pinClick(event); return; }
    if (tool === 'bones') {
      const found = hit(event);
      if (!found?.object.isSkinnedMesh) return;
      bone = bonesOf(model).indexOf(strongestBone(found.object, found.face.a));
      syncMoving();
      query(`[data-f3-bone="${bone}"]`).scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (SELECTION_TOOLS.has(tool)) {
      stage.focus({ preventScroll: true });
      select(partUnder(event, false), multi);
      revealSelection();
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
    const { f3Tool, f3Action, f3Axis, f3Projection, f3Mode, f3View, f3Camera, f3Object, f3Measure, f3Remove, f3Pin, f3Color, f3Intent, f3UnrealView, f3UnrealAdd } = target.dataset;
    if (f3Tool) setTool(f3Tool);
    else if (target.dataset.f3Bone) { bone = Number(target.dataset.f3Bone); syncMoving(); }
    else if (f3UnrealAdd) addUnrealCamera(f3UnrealAdd);
    else if (f3UnrealView) { const camera = unrealChoice(f3UnrealView); if (camera) { applyCamera(camera); activeCamera = null; syncCameraPanel(); say(`Looking through ${camera.name} from Unreal. Add keeps it on the board.`); } }
    else if (f3Remove) removeItem(f3Remove);
    else if (f3Pin !== undefined) { setTool('pin'); query(`[data-f3-pin-text="${Number(f3Pin)}"]`)?.focus({ preventScroll: true }); }
    else if (f3Color) { brush.color = f3Color; syncBrush(); }
    else if (f3Intent) { brush.intent = f3Intent; syncBrush(); }
    else if (f3Axis) { section.axis = f3Axis; updateSection(); }
    else if (f3Projection) useProjection(f3Projection);
    else if (f3Mode) { compare.mode = f3Mode; compare.showB = false; syncCompare(); }
    else if (f3View) standardView(f3View);
    else if (f3Camera) { const record = cameraList.find((entry) => entry.id === f3Camera); if (record) { applyCamera(record); say(`Viewing ${record.name}`); } }
    else if (f3Object !== undefined) {
      const list = objectsOf(model), parts = f3Object.split(',').map((index) => list[index]);
      const multi = event.ctrlKey || event.metaKey;
      const same = parts.length === selection.size && parts.every((part) => selection.has(part));
      selectParts(!multi && same ? [] : parts, multi);
      stage.focus({ preventScroll: true });
    }
    else if (f3Measure !== undefined) removeItem(`measures:${Number(f3Measure)}`);
    else if (f3Action) action(f3Action);
  });
  function action(name) {
    if (name === 'close') close();
    else if (name === 'details') exit(onDetails);
    else if (name === 'frame') frameObject();
    else if (name === 'side') {
      const open = query('.hf-workspace').classList.toggle('is-side-open');
      query('[data-f3-action="side"]').setAttribute('aria-pressed', String(open));
    }
    else if (name === 'flipSection') { section.flip = !section.flip; updateSection(); }
    else if (name === 'saveCamera') saveCamera();
    else if (name === 'updateCamera') updateCamera();
    else if (name === 'deleteCamera') deleteCamera();
    else if (name === 'copyUnreal') void copyUnreal();
    else if (name === 'captureUnreal') void captureUnreal();
    else if (name === 'clearMeasures') { remember(); measures.length = 0; pending = hover = null; renderMeasures(); syncDirty(); }
    else if (name === 'whole') { if (model) selectParts(wholeSelected() ? [] : objectsOf(model)); }
    else if (name === 'hidePart') setHidden([...selection], ![...selection].some((part) => hiddenObjects.has(part)));
    else if (name === 'onlyPart') showOnly();
    else if (name === 'notePart') notePart();
    else if (name === 'partNumbers') {
      const numbers = query('.f3-part-numbers');
      numbers.hidden = !numbers.hidden;
      query('[data-f3-action="partNumbers"]').setAttribute('aria-expanded', String(!numbers.hidden));
      placePartBar();
    }
    else if (name === 'play') { playing = !playing; syncMoving(); }
    else if (name === 'resizePart') resizePart();
    else if (name === 'partAxes') { setTool('scale'); stage.focus({ preventScroll: true }); }
    else if (name === 'deletePart') deletePart();
    else if (name === 'undo') undo();
    else if (name === 'redo') redo();
    else if (name === 'save') void save();
    else if (name === 'ask') void ask();
    else if (name === 'confirmSave') { query('.f3-confirm').hidden = true; void save().then((done) => { if (done) exit(exitAfter); }); }
    else if (name === 'discard') { const after = exitAfter; finish(); after?.(); }
    else if (name === 'keepEditing') { query('.f3-confirm').hidden = true; exitAfter = null; exitWhenSaved = false; say(''); stage.focus({ preventScroll: true }); }
    else if (name in transformOptions) {
      transformOptions[name] = !transformOptions[name];
      query(`[data-f3-action="${name}"]`).setAttribute('aria-pressed', String(transformOptions[name]));
      syncGizmo();
      renderGhosts();
    }
    else if (name === 'changed') { onlyChanged = !onlyChanged; renderObjects(); }
    else if (name === 'resetObject') resetObjects([...selection]);
    else if (name === 'resetAll') resetObjects(objectsOf(model));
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
    if (name === 'findPart') renderObjects();
    else if (name === 'section') { section.offset = Number(event.target.value) / 1000; updateSection(); }
    else if (name === 'lens') { view.lens = Number(event.target.value); updateProjection(); syncCameraPanel(); markCameraMoved(); request(); }
    else if (name === 'opacity') { compare.opacity = Number(event.target.value) / 100; syncCompare(); }
    else if (name === 'refOpacity') { applyImageCompare(); }
    else if (name === 'slope') { shading.slope = Number(event.target.value); applyShading(); }
    else if (name === 'width') { brush.width = Number(event.target.value); syncBrush(); }
    else if (event.target.dataset.f3PinText !== undefined) {
      const pin = pins[Number(event.target.dataset.f3PinText)];
      if (!pin) return;
      pin.text = event.target.value.slice(0, LIMITS.text);
      const marker = pinsHost.children[Number(event.target.dataset.f3PinText)];
      if (marker) marker.title = pin.text || marker.getAttribute('aria-label');
      syncDirty();
    }
  });
  // A note's text is one undo step, taken when the field is left.
  let noteBefore = null;
  dialog.addEventListener('focusin', (event) => { if (event.target.dataset?.f3PinText !== undefined) noteBefore = state(); });
  dialog.addEventListener('change', (event) => {
    const target = event.target;
    const name = target.dataset.f3Input;
    if (target.dataset.f3Overlay) { overlays[target.dataset.f3Overlay] = target.checked; rebuildOverlays(); }
    else if (target.dataset.f3Tf) setField(target);
    else if (target.dataset.f3PinText !== undefined) {
      if (noteBefore && JSON.stringify(noteBefore.pins) !== JSON.stringify(pins)) remember(noteBefore);
      noteBefore = state();
      syncDirty();
    } else if (target.dataset.f3MaskIntent !== undefined) {
      const mask = masks[Number(target.dataset.f3MaskIntent)];
      if (!mask || !MASK_COLORS[target.value]) return;
      remember();
      mask.intent = target.value;
      renderMasks();
      syncDirty();
    }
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
  function onDelete(event) {
    if (closed || !dialog.open || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey ||
        event.altKey || event.shiftKey || !['Delete', 'Backspace'].includes(event.key)) return;
    if (!dialog.contains(event.target) && event.target !== doc.body && event.target !== doc) return;
    if (event.target.isContentEditable || event.target.closest?.('input, textarea, select, [contenteditable=true]')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || !onSave || !query('.f3-confirm').hidden || !query('.f3-sheet').hidden) return;
    if (tool === 'select' || TRANSFORM_TOOLS[tool]) { deletePart(); return; }
    const list = { measure: ['measures', measures], pin: ['pins', pins], draw: ['strokes', strokes], mask: ['masks', masks] }[tool];
    if (list?.[1].length) removeItem(`${list[0]}:${list[1].length - 1}`);
  }
  doc.addEventListener('keydown', onDelete, true);
  dialog.addEventListener('keydown', (event) => {
    const command = (event.metaKey || event.ctrlKey) && !event.altKey;
    if (command && event.key.toLowerCase() === 's' && onSave) { event.preventDefault(); void save(); return; }
    if (event.isComposing || event.target.isContentEditable) return;
    if (event.key === 'Enter' && event.target.matches('[data-light]')) { event.preventDefault(); stage.focus({ preventScroll: true }); return; }
    if (event.key === 'Escape' && event.target.dataset.f3Input === 'findPart' && event.target.value) { event.preventDefault(); event.target.value = ''; renderObjects(); return; }
    if (event.key === 'Enter' && event.target.dataset.f3Input === 'factor') { event.preventDefault(); resizePart(); return; }
    if (event.target.closest?.('select, textarea, input:not([type="checkbox"]):not([type="range"])')) {
      if (event.key === 'Enter' && event.target.dataset.f3Input === 'cameraName') { event.preventDefault(); renameCamera(event.target.value); stage.focus({ preventScroll: true }); }
      if (event.key === 'Enter' && event.target.dataset.f3Tf) { event.preventDefault(); setField(event.target); }
      return;
    }
    if (command && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
    if (command && event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); return; }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const next = !sketch && !event.target.matches('input') && onStep?.(event.key);
    if (next) { event.preventDefault(); exit(next); return; }
    const key = event.key.toLowerCase();
    const shortcut = TOOLS.find(([, , letter]) => letter.toLowerCase() === key);
    if (shortcut) { event.preventDefault(); setTool(shortcut[0]); return; }
    const views = { 1: 'front', 3: 'right', 7: 'top' };
    if (views[key]) { event.preventDefault(); standardView(views[key]); }
    else if (key === '5') { event.preventDefault(); useProjection(view.projection === 'perspective' ? 'orthographic' : 'perspective'); say(view.projection === 'perspective' ? 'Perspective' : 'Orthographic'); }
    else if (key === '0' && activeCamera) { event.preventDefault(); applyCamera(activeCamera); }
    else if (key === 'f') { event.preventDefault(); frameObject(); }
    else if (key === 'b' && compare.other) { event.preventDefault(); compare.mode = 'ab'; compare.showB = !compare.showB; syncCompare(); }
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (sketch) { cancelSketch(); return; }
    if (!query('.f3-confirm').hidden) { action('keepEditing'); return; }
    if (pending) { pending = hover = null; renderMeasures(); say('Measurement cancelled'); return; }
    if (placing) { action('place'); return; }
    if (!query('.f3-sheet').hidden) { action('closeSheet'); return; }
    close();
  });
  dialog.addEventListener('close', () => { if (!closed) finish(); });

  // Every way out (Close, Esc, Details, Ask Agent) asks first when the review is unsaved, and waits for a
  // save in progress. after runs once Focus has closed.
  function close() { exit(null); }
  function exit(after) {
    if (closed) return;
    exitAfter = after || null;
    if (saving) { exitWhenSaved = true; say('Saving… 3D Focus closes when the save finishes.'); return; }
    if (onSave && isDirty()) {
      const bar = query('.f3-confirm');
      bar.hidden = false;
      bar.querySelector('button')?.focus({ preventScroll: true });
      say('Save this review before closing?');
      return;
    }
    finish();
    after?.();
  }
  // Leaving the page with an unsaved review or a save in progress asks the browser to confirm.
  function beforeUnload(event) {
    if (closed || !(saving || (onSave && isDirty()))) return;
    event.preventDefault();
    event.returnValue = '';
  }
  globalThis.addEventListener?.('beforeunload', beforeUnload);
  function finish() {
    if (closed) return;
    draw();
    const last = doc.createElement('canvas');  // the closing view shows this frame
    last.className = canvas.className;
    last.width = canvas.width; last.height = canvas.height;
    last.getContext('2d').drawImage(canvas, 0, 0);
    closed = true;
    doc.removeEventListener('keydown', onDelete, true);
    exitAfter = null;
    globalThis.removeEventListener?.('beforeunload', beforeUnload);
    cancelSketch();
    gizmo.detach();
    gizmo.dispose();
    rig.dispose();
    compareRig.dispose();
    for (const line of [...annotations.strokes.children]) disposeLine(line);
    for (const group of [...annotations.masks.children]) disposeGroup(group);
    annotations.ghosts.clear();
    ghostMaterial.dispose();
    hiddenShapes.userData.material.dispose();
    outline.dispose();
    clearTimeout(hoverTimer);
    clearTimeout(pictureTimer);
    cancelAnimationFrame(frameRequest);
    observer.disconnect();
    canvas.removeEventListener('wheel', zoomAtPointer, true);
    controls.dispose();
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointercancel', onPointerCancel);
    if (canvas.parentElement === viewHost) canvas.replaceWith(last);
    renderer.setScissorTest(false);
    renderer.autoClear = true;
    for (const part of removed) disposeClone(part);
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
    onClose?.(dialog);
  }

  function updateModelBounds() {
    if (!model) return;
    const info = modelStats(model);
    fitBox = new THREE.Box3().setFromObject(model);
    fitSphere = fitBox.isEmpty() ? new THREE.Sphere(new THREE.Vector3(), 1) : fitBox.getBoundingSphere(new THREE.Sphere());
    const materialCount = new Set();
    eachMesh(model, (mesh) => { for (const material of [mesh.userData.base].flat()) materialCount.add(material.userData.source || material); });
    query('.f3-stats').textContent = `${info.triangles.toLocaleString()} triangles · ${objectsOf(model).length} objects · ${materialCount.size} materials · ${fitBox.isEmpty() ? '—' : `${sizeText(fitBox)} m`}`;
    if (loaded) {
      updateProjection();
      rebuildOverlays();
      if (section.axis !== 'off') updateSection();
    }
  }

  // ----- start -----
  dialog.showModal();
  viewHost.append(canvas);
  canvas.className = 'f3-canvas';
  observer.observe(viewHost);
  setTool(tool);
  syncBrush();
  syncDirty();
  syncCameraPanel();
  syncCompare();
  updateSection();
  resize();
  engine.retain(url);
  retained.add(url);
  const ready = engine.load(url).then(async ({ root: source }) => {
    if (closed) return;
    model = cloneModel(source);
    scenes.a.add(model);
    updateModelBounds();
    message.hidden = true;
    query('[data-f3-action="play"]').hidden = !source.animations.length;
    const bones = bonesOf(model);
    query('[data-f3-tool="bones"]').hidden = !bones.length;
    out('bones').textContent = bones.length;
    query('.f3-bones').innerHTML = bones.map((entry, index) => `<button type="button" class="hf-layer" data-f3-bone="${index}"><span>${esc(entry.name || `Bone ${index + 1}`)}</span></button>`).join('');
    camera.position.set(1, .7, 1.25);
    controls.target.set(0, 0, 0);
    frameObject(model);
    captureOriginals();
    loadReview(spatial);
    if (spatial?.transforms?.length) updateModelBounds();
    loaded = true;
    refreshLighting();
    updatePartBar();
    baseline = signature();
    // A walk opens moving, until work on the model starts. A rig without one opens on its bones.
    if (source.animations.length && ['select', 'bones'].includes(initialTool) && !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
      playing = true;
      syncMoving();
    } else if (initialTool === 'bones') setTool('bones');
    renderObjects();
    rebuildOverlays();
    updateSection();
    applyShading();
    syncDirty();
    stage.focus({ preventScroll: true });
    preparing = true;
    try { await prepare(renderer, scenes.a, camera); } finally { preparing = false; }
    if (closed) return;
    drawPictures();
    // Opened from the revision timeline: start in Compare with the chosen revision as B.
    if (compareWith && others.some((entry) => entry.id === compareWith)) {
      setTool('compare');
      const select = query('[data-f3-input="compare"]');
      if (select) select.value = compareWith;
      return setCompare(compareWith);
    }
  }).catch(() => {
    if (closed) return;
    message.textContent = 'This model could not be loaded. Its card is unchanged.';
  });

  const api = {
    dialog, close, ready,
    setTool, frame: () => frameObject(),
    get tool() { return tool; },
    get cameras() { return structuredClone(cameraList); },
    get measurements() { return measures.map((entry) => ({ a: C.toZup(entry.a.toArray()), b: C.toZup(entry.b.toArray()), against: entry.against || null, ...C.measure(C.toZup(entry.a.toArray()), C.toZup(entry.b.toArray())) })); },
    get pose() { return poseRecord({ id: 'current', name: 'Current view' }); },
    get selected() { return selected ? nameOf(selected) : null; },
    get selectedParts() { return [...selection].map(nameOf); },
    // Select an object by its Blender name (tests and tools).
    selectObject(name, toggle = false) { const object = model && objectsOf(model).find((entry) => nameOf(entry) === name || entry.name === name); select(object || null, toggle); return !!object; },
    // Where the move, rotate and scale handle sits (Z-up), for tests and tools.
    get handle() { return gizmo.object ? C.toZup(pivot.position.toArray()) : null; },
    get review() { return reviewData(); },
    // Model B in compare: its label and each object's world location (Z-up), for tests and tools.
    get compared() { return compare.model ? { label: compare.other?.label, objects: objectsOf(compare.model).map((object) => ({ name: nameOf(object), location: worldOf(object).location })) } : null; },
    get badge() { return badge.hidden ? '' : badge.textContent; },
    get dirty() { return isDirty(); },
    save, undo, redo,
    // Screen position (client pixels) of a Z-up point, for tests and tools.
    project(point, side = 'a') {
      const rect = canvas.getBoundingClientRect();
      const [x, y] = screenOf(new THREE.Vector3(...C.fromZup(point)), side);
      return [rect.left + x, rect.top + y];
    },
  };
  dialog.focus3d = api;
  return api;
}
