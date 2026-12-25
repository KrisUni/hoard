// Test fixture: a GLB of named boxes, given in Hoard's Z-up metres and written Y-up as glTF requires.
// Optional per box: { rotation: glTF quaternion [x, y, z, w], parentScale: glTF [x, y, z] } puts the box under a scaled parent;
// slide: metres along X in one second, as an animation clip;
// normal: glTF [x, y, z] writes that vertex normal everywhere instead of the face normals (smooth or wrong normals).
export function glb(boxes) {
  const chunks = [], accessors = [], views = [], meshes = [], nodes = [], animations = [];
  let offset = 0;
  const push = (array, target) => {
    const bytes = Buffer.from(array.buffer);
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target });
    chunks.push(bytes, Buffer.alloc((4 - bytes.length % 4) % 4));
    offset += bytes.length + (4 - bytes.length % 4) % 4;
    return views.length - 1;
  };
  const roots = [];
  for (const [name, min, max, options = {}] of boxes) {
    const corners = [];
    for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) corners.push([x, z, -y]);
    // Corner index = ix*4 + iy*2 + iz (Z-up). Six outward quads, each with its own four vertices and a flat normal.
    const faces = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
    const sub = (a, b) => a.map((v, i) => v - b[i]);
    const vertices = [], normals = [], indices = [];
    for (const quad of faces) {
      const [a, b, c] = quad.map((i) => corners[i]);
      const u = sub(b, a), v = sub(c, a);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(...n) || 1;
      const base = vertices.length;
      for (const i of quad) { vertices.push(corners[i]); normals.push(options.normal || n.map((value) => value / length)); }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const lo = [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i])));
    const hi = [0, 1, 2].map((i) => Math.max(...corners.map((c) => c[i])));
    accessors.push({ bufferView: push(new Float32Array(vertices.flat()), 34962), componentType: 5126, count: vertices.length, type: 'VEC3', min: lo, max: hi });
    accessors.push({ bufferView: push(new Float32Array(normals.flat()), 34962), componentType: 5126, count: normals.length, type: 'VEC3' });
    accessors.push({ bufferView: push(new Uint16Array(indices), 34963), componentType: 5123, count: indices.length, type: 'SCALAR' });
    meshes.push({ name, primitives: [{ attributes: { POSITION: accessors.length - 3, NORMAL: accessors.length - 2 }, indices: accessors.length - 1 }] });
    nodes.push({ name, mesh: meshes.length - 1, ...(options.rotation && { rotation: options.rotation }) });
    if (options.slide) {
      accessors.push({ bufferView: push(new Float32Array([0, 1])), componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] });
      accessors.push({ bufferView: push(new Float32Array([0, 0, 0, options.slide, 0, 0])), componentType: 5126, count: 2, type: 'VEC3' });
      animations.push({ name: 'Slide', samplers: [{ input: accessors.length - 2, output: accessors.length - 1 }],
        channels: [{ sampler: 0, target: { node: nodes.length - 1, path: 'translation' } }] });
    }
    if (options.parentScale) { nodes.push({ name: `${name}_parent`, scale: options.parentScale, children: [nodes.length - 1] }); }
    roots.push(nodes.length - 1);
  }
  const bin = Buffer.concat(chunks);
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: roots }],
    nodes, meshes, ...(animations.length && { animations }), accessors, bufferViews: views, buffers: [{ byteLength: bin.length }] }));
  const jsonPadded = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonPadded.length + 8 + bin.length, 8);
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32LE(data.length, 0); head.writeUInt32LE(type, 4); return Buffer.concat([head, data]); };
  return Buffer.concat([header, chunk(0x4e4f534a, jsonPadded), chunk(0x004e4942, bin)]);
}

