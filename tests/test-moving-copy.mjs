// A moving copy follows its own bones, and copying never writes out what 3D Focus keeps on the model.
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const vendor = new URL('../web/vendor/', import.meta.url).href;
registerHooks({resolve: (name, context, next) => next(name === 'three' ? vendor + 'build/three.module.min.js' :
  name.startsWith('three/addons/') ? vendor + 'examples/jsm/' + name.slice(13) : name, context)});
const THREE = await import('three');
const {movingCopy} = await import('../web/live3d.js');

const root = new THREE.Group(), bone = new THREE.Bone();
const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
root.add(bone, mesh);
mesh.bind(new THREE.Skeleton([bone]));
// Textures in here once made opening a rig take nine seconds.
const base = {toJSON() { throw Error('the material was written out'); }};
mesh.userData = {name: 'Cape', base};

const copy = movingCopy(root), [copiedBone, copiedMesh] = copy.children;
assert.equal(copiedMesh.skeleton.bones[0], copiedBone);
assert.notEqual(copiedBone, bone);
assert.deepEqual(Object.keys(copiedMesh.userData), ['name', 'base']);
assert.equal(mesh.userData.base, base, 'the model keeps its own notes');
copiedMesh.userData.base = null;
assert.equal(mesh.userData.base, base, 'changing the copy leaves the model alone');
console.log('moving copy ok');
