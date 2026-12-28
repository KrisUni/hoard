// White outlines around parts of a model, drawn over everything so a buried part still shows.
// The parts are drawn flat into a hidden picture, and its edges are then painted onto the view.
import * as THREE from 'three';

const GROUPS = { chosen: { mask: 0xff0000, width: 1.5, strength: .6 }, hover: { mask: 0x00ff00, width: 1, strength: .3 } };

export function createOutline(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const groups = {};
  for (const [name, { mask }] of Object.entries(GROUPS)) {
    groups[name] = new THREE.Group();
    // Added together, so a part that is chosen and hovered keeps both outlines.
    groups[name].userData.material = new THREE.MeshBasicMaterial({ color: mask, blending: THREE.AdditiveBlending, transparent: true, depthTest: false, side: THREE.DoubleSide });
    scene.add(groups[name]);
  }
  const target = new THREE.WebGLRenderTarget(1, 1, { samples: 4, depthBuffer: false });
  const material = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { mask: { value: target.texture }, pixel: { value: new THREE.Vector2() } },
    vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `uniform sampler2D mask; uniform vec2 pixel; varying vec2 at;
    void main() {
      vec2 near = vec2(0.);
      for (int i = 0; i < 16; i++) {
        vec2 way = vec2(cos(float(i) * .3927), sin(float(i) * .3927)) * pixel;
        near.r = max(near.r, texture2D(mask, at + way * ${GROUPS.chosen.width.toFixed(1)}).r);
        near.g = max(near.g, texture2D(mask, at + way * ${GROUPS.hover.width.toFixed(1)}).g);
      }
      vec2 edge = near * (1. - texture2D(mask, at).rg);
      gl_FragColor = vec4(vec3(1.), max(edge.r * ${GROUPS.chosen.strength.toFixed(2)}, edge.g * ${GROUPS.hover.strength.toFixed(2)}));
    }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const flat = new THREE.Camera();

  return {
    groups,
    // Over what is already drawn in the current viewport, which is width x height CSS pixels.
    draw(camera, width, height) {
      if (!Object.values(groups).some((group) => group.children.length)) return;
      const ratio = renderer.getPixelRatio();
      target.setSize(Math.max(1, Math.floor(width * ratio)), Math.max(1, Math.floor(height * ratio)));
      material.uniforms.pixel.value.set(1 / width, 1 / height);
      const { autoClear } = renderer;
      renderer.setRenderTarget(target);
      renderer.autoClear = true;
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.autoClear = false;
      renderer.render(quad, flat);
      renderer.autoClear = autoClear;
    },
    dispose() {
      for (const group of Object.values(groups)) group.userData.material.dispose();
      target.dispose();
      material.dispose();
      quad.geometry.dispose();
    },
  };
}
