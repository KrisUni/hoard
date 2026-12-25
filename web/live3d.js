// The shared WebGL renderer and model cache for 3D Focus, and still images of models for board cards.
import * as THREE from 'three';
import { lightingRig } from './lighting3d.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { bonesOf, showBones, bendClip } from './bones3d.js';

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

// One renderer and model cache for the whole page.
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
      root.animations = gltf.animations;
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

export { dispose as disposeObject, stats as modelStats };

// Compiles the materials and uploads the textures of a scene in small steps. Left to the first drawing, a large model
// froze the page for most of a second.
export async function prepare(renderer, scene, camera) {
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Not compileAsync: it never finishes when a material is disposed while it waits.
  const compiling = [...renderer.compile(scene, camera)];
  while (compiling.some((material) => renderer.properties.get(material).currentProgram?.isReady() === false)) await pause(10);
  const textures = new Set();
  scene.traverse((node) => {
    for (const material of [node.material].flat().filter(Boolean))
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
  });
  for (const texture of textures) {
    renderer.initTexture(texture);
    await pause();
  }
}

// Loops a clip. The original must not move, so give this a copy from movingCopy or a fresh load.
export function startClip(root, clip) {
  root.traverse((node) => { node.frustumCulled = false; });  // limbs leave the bounds of the rest pose
  const mixer = new THREE.AnimationMixer(root);
  mixer.clipAction(clip).play();
  return mixer;
}

// A plain clone still follows the bones of its source, so each skin is tied to the bones of the copy.
export function movingCopy(source) {
  const nodes = [], notes = [], twins = new Map();
  // clone() turns userData into text. In 3D Focus it holds materials, and writing out their textures took seconds.
  source.traverse((node) => { nodes.push(node); notes.push(node.userData); node.userData = {}; });
  const copy = source.clone(true);
  nodes.forEach((node, index) => { node.userData = notes[index]; });
  copy.traverse((node) => {
    const original = nodes[twins.size];
    node.userData = { ...original.userData };
    twins.set(original, node);
  });
  for (const [node, twin] of twins) if (node.isSkinnedMesh)
    twin.bind(new THREE.Skeleton(node.skeleton.bones.map((bone) => twins.get(bone)), node.skeleton.boneInverses), node.bindMatrix);
  return copy;
}

export function cardScene(root, lighting) {
  const scene = addLights(new THREE.Scene());
  scene.background = new THREE.Color(BACKGROUND);
  scene.add(root);
  const rig = lightingRig(scene);
  rig.update(root, lighting);
  return { scene, rig };
}

// A card crops a little. A room of 1 just fits the model at rest.
export function cardCamera(bounds, aspect, room = .85) {
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const camera = new THREE.PerspectiveCamera(40, aspect, sphere.radius / 200, sphere.radius * 200);
  camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(1, .7, 1.25).normalize(),
    sphere.radius / Math.sin(THREE.MathUtils.degToRad(20)) * room);
  camera.lookAt(sphere.center);
  return { camera, target: sphere.center };
}

// The lit scene and camera of a board card.
function cardView(root, renderer, width, height, lighting) {
  renderer.setSize(width, height, false);
  const { scene, rig } = cardScene(root, lighting);
  root.updateMatrixWorld(true);  // a skinned model is measured through its bones
  const { camera } = cardCamera(new THREE.Box3().setFromObject(root), width / height);
  return { rig, prepare: () => prepare(renderer, scene, camera), draw: () => renderer.render(scene, camera) };
}

// Plays a model on its board card until the returned function is called. A rig without a clip bends its bones in turn.
export async function playModel(url, canvas, lighting = null, clipOnly = false) {
  const { scene: root, animations } = await new GLTFLoader().loadAsync(url);
  let renderer, view, frame;
  const stop = () => {
    cancelAnimationFrame(frame);
    view?.rig.dispose();
    dispose(root);
    renderer?.dispose();
    renderer?.forceContextLoss();
  };
  try {
    const bones = bonesOf(root);
    if (!animations.length && (clipOnly || !bones.length)) throw new Error('This model has no movement yet.');
    const clip = animations[0] || bendClip(root, bones.filter((bone) => bones.includes(bone.parent)));
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });  // card-flight.js copies the picture
    view = cardView(root, renderer, 1120, 632, lighting);
    if (!animations.length) showBones(root);
    await view.prepare();
    const mixer = startClip(root, clip), clock = new THREE.Clock();
    const next = () => {
      frame = requestAnimationFrame(next);
      mixer.update(clock.getDelta());
      const { top, bottom, left, right } = canvas.getBoundingClientRect();
      if (bottom > 0 && right > 0 && top < innerHeight && left < innerWidth) view.draw();  // a card scrolled out of view costs nothing
    };
    next();
    return stop;
  } catch (error) { stop(); throw error; }
}

// A still of a model for its board card. A rig that does not move yet shows its bones. It uses its own renderer, so an open 3D Focus is never disturbed.
export async function modelSnapshot(url, width = 1120, height = 632, lighting = null) {
  const { scene: root, animations } = await new GLTFLoader().loadAsync(url);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  let view;
  try {
    view = cardView(root, renderer, width, height, lighting);
    if (!animations.length) showBones(root);
    view.draw();
    return await new Promise((resolve, reject) => renderer.domElement.toBlob((blob) =>
      blob ? resolve(blob) : reject(new Error('The preview could not be drawn.')), 'image/png'));
  } finally {
    view?.rig.dispose();
    dispose(root);
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
