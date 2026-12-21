// The shared WebGL renderer and model cache for 3D Focus, and still images of models for board cards.
import * as THREE from 'three';
import { lightingRig } from './lighting3d.js';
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

// A still of a model for its board card. It uses its own renderer, so an open 3D Focus is never disturbed.
export async function modelSnapshot(url, width = 1120, height = 632, lighting = null) {
  const { scene: root } = await new GLTFLoader().loadAsync(url);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  let rig;
  try {
    renderer.setSize(width, height, false);
    const scene = addLights(new THREE.Scene());
    scene.background = new THREE.Color(BACKGROUND);
    scene.add(root);
    rig = lightingRig(scene);
    rig.update(root, lighting);
    const sphere = new THREE.Box3().setFromObject(root).getBoundingSphere(new THREE.Sphere());
    const camera = new THREE.PerspectiveCamera(40, width / height, sphere.radius / 200, sphere.radius * 200);
    camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(1, .7, 1.25).normalize(),
      sphere.radius / Math.sin(THREE.MathUtils.degToRad(20)) * .85);
    camera.lookAt(sphere.center);
    renderer.render(scene, camera);
    return await new Promise((resolve, reject) => renderer.domElement.toBlob((blob) =>
      blob ? resolve(blob) : reject(new Error('The preview could not be drawn.')), 'image/png'));
  } finally {
    rig?.dispose();
    dispose(root);
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
