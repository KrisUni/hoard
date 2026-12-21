// Lighting belongs to the Hoard revision. All positions are in metres, Z up.
import * as THREE from 'three';
import { fromZup } from './coords.js';

const limit = (v, min, max, fallback) => Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
export const MAX_LIGHTS = 8;
export function normalizeLighting(value) {
  const lights = Array.isArray(value?.lights) ? value.lights.slice(0, MAX_LIGHTS) : [];
  return {
    fill: limit(value?.fill, 0, 3, 1),
    reflections: limit(value?.reflections, 0, 3, 0),
    lights: lights.map(light => ({
      color: typeof light?.color === 'string' && /^#[0-9a-f]{6}$/i.test(light.color) ? light.color : '#ffdea8',
      intensity: limit(light?.intensity, 0, 5000, 20),
      position: [0, 1, 2].map(i => limit(light?.position?.[i], -1e6, 1e6, 0)),
    })),
  };
}

// A small HDR studio environment with two softboxes and an overhead strip.
// Three prefilters this locally for each material's roughness. No network assets.
function studioMap() {
  const width = 256, height = width / 2;
  const pixels = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width, v = y / height;
      const left = Math.abs(u - .2) < .055 && Math.abs(v - .58) < .13;
      const right = Math.abs(u - .75) < .025 && Math.abs(v - .54) < .12;
      const top = Math.abs(v - .83) < .032;
      const light = left ? 5 : right ? 8 : top ? 2 : .03 + .13 * v;
      pixels.set([light, light, light, 1], (y * width + x) * 4);
    }
  }
  const map = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.FloatType);
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.needsUpdate = true;
  return map;
}

export function lightingRig(scene) {
  const base = scene.children.filter(node => node.isLight).map(light => [light, light.intensity]);
  const points = new THREE.Group();
  scene.add(points);
  let environment;
  return {
    update(root, value) {
      const settings = normalizeLighting(value);
      for (const [light, intensity] of base) light.intensity = intensity * settings.fill;
      while (points.children.length > settings.lights.length) points.remove(points.children.at(-1));
      settings.lights.forEach(({ color, intensity, position }, i) => {
        if (!points.children[i]) points.add(new THREE.PointLight());
        const light = points.children[i];
        light.color.set(color);
        light.intensity = intensity;
        light.position.fromArray(fromZup(position));
      });
      scene.environment = settings.reflections ? (environment ||= studioMap()) : null;
      root.traverse(node => {
        if (!node.isMesh) return;
        for (const material of [node.userData.base || node.material].flat()) {
          if (material?.isMeshStandardMaterial) material.envMapIntensity = settings.reflections || 1;
        }
      });
    },
    dispose() {
      scene.environment = null;
      environment?.dispose();
      points.removeFromParent();
    },
  };
}
