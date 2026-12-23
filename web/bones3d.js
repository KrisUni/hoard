// The skeleton of a skinned model: markers for its bones, test bends, and colors that show what each bone moves.
// All of it changes the model it is given, so pass a copy (movingCopy in live3d.js) or a fresh load.
import * as THREE from 'three';

export function bonesOf(root) {
  const bones = new Set();
  root.traverse((node) => { if (node.isSkinnedMesh) node.skeleton.bones.forEach((bone) => bones.add(bone)); });
  return [...bones];
}

// Each marker hangs from a bone, so it follows the pose. It is drawn over the model.
export function showBones(root, selected = null) {
  const material = (color) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: .85 });
  const plain = material(0xffffff), marked = material(0xffb23e);
  const bones = bonesOf(root);
  const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3()).length() / 220;
  const add = (bone, geometry, owner) => {
    const mesh = new THREE.Mesh(geometry, owner === selected ? marked : plain);
    mesh.renderOrder = 10;
    mesh.userData.marker = true;
    bone.add(mesh);
    return mesh;
  };
  for (const bone of bones) {
    add(bone, new THREE.SphereGeometry(size, 10, 8), bone);
    if (!bones.includes(bone.parent)) continue;
    const length = bone.position.length();
    if (!length) continue;
    const link = add(bone.parent, new THREE.ConeGeometry(size * .8, length, 6), bone.parent);
    link.position.copy(bone.position).multiplyScalar(.5);
    link.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), bone.position.clone().normalize());
  }
}

// Swings the given bones 30° both ways, one after another. A limb bends forward and back, whichever way it points.
export function bendClip(root, bones) {
  const second = 1.4, steps = 12, tracks = [];
  const all = bonesOf(root), forward = new THREE.Vector3(0, 0, 1);
  root.updateMatrixWorld(true);
  bones.forEach((bone, index) => {
    const end = bone.children.find((child) => all.includes(child));
    const at = (node) => node.getWorldPosition(new THREE.Vector3());
    const axis = (end ? at(end).sub(at(bone)) : at(bone).sub(at(bone.parent))).normalize().cross(forward);
    if (axis.length() < .2) axis.set(1, 0, 0);
    // The axis is in world space; the bone turns in the space of its parent.
    axis.normalize().applyQuaternion(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert());
    const times = [], values = [];
    for (let step = 0; step <= steps; step++) {
      times.push((index + step / steps) * second);
      new THREE.Quaternion().setFromAxisAngle(axis, Math.PI / 6 * Math.sin(2 * Math.PI * step / steps))
        .multiply(bone.quaternion).toArray(values, values.length);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone.uuid}.quaternion`, times, values));
  });
  return new THREE.AnimationClip('Bend', bones.length * second, tracks);
}

export function strongestBone(mesh, point) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  let best = 0;
  for (let slot = 1; slot < 4; slot++) if (skinWeight.getComponent(point, slot) > skinWeight.getComponent(point, best)) best = slot;
  return mesh.skeleton.bones[skinIndex.getComponent(point, best)];
}

// With a bone: orange where it pulls, grey where it does not. Without one: every point in the color of its strongest bone.
export function colorByBone(root, selected = null) {
  const bones = bonesOf(root), color = new THREE.Color(), pulled = new THREE.Color(0xff9a2e);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8 });
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const { skinIndex, skinWeight } = mesh.geometry.attributes, colors = [];
    for (let point = 0; point < skinIndex.count; point++) {
      if (selected) {
        let pull = 0;
        for (let slot = 0; slot < 4; slot++)
          if (mesh.skeleton.bones[skinIndex.getComponent(point, slot)] === selected) pull += skinWeight.getComponent(point, slot);
        color.setHex(0x59625f).lerp(pulled, pull);
      } else color.setHSL(bones.indexOf(strongestBone(mesh, point)) * .618 % 1, .55, .5);
      colors.push(color.r, color.g, color.b);
    }
    // Shares every other attribute with the original geometry, which keeps its own colors.
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(mesh.geometry.index);
    for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) geometry.setAttribute(name, attribute);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    mesh.geometry = geometry;
    mesh.material = material;
  });
}

// Frees what showBones and colorByBone made. The shared attributes belong to the original geometry and stay.
export function clearBones(root) {
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh && !mesh.userData.marker) return;
    if (mesh.isSkinnedMesh) {
      mesh.geometry.setIndex(null);
      for (const name of Object.keys(mesh.geometry.attributes)) if (name !== 'color') mesh.geometry.deleteAttribute(name);
    }
    mesh.geometry.dispose();
    mesh.material.dispose();
  });
}
