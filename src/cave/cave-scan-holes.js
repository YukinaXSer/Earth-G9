import { BufferAttribute, Matrix4, Vector3 } from 'three';

// Closes the scan's own small holes with a fan from each hole's centre, so the dark tunnel never shows through a lit rock face.
// Sizes are measured in the space `matrix` maps to, since glTF scans often store quantized positions in a unit box.
export function fillScanHoles(geometry, maxPerimeter = 3, matrix = new Matrix4()) {
  if (!geometry.index || !geometry.attributes.position) return 0;
  // glTF scans often interleave their attributes; the fill works on plain arrays it can extend.
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (!attribute.isInterleavedBufferAttribute) continue;
    const { array, stride } = attribute.data, size = attribute.itemSize, plain = new array.constructor(attribute.count * size);
    for (let i = 0; i < attribute.count; i++) for (let c = 0; c < size; c++) plain[i * size + c] = array[i * stride + attribute.offset + c];
    geometry.setAttribute(name, new BufferAttribute(plain, size, attribute.normalized));
  }
  const index = geometry.index, position = geometry.attributes.position;
  const world = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(matrix));
  const weld = new Int32Array(position.count), keys = new Map();
  for (let i = 0; i < position.count; i++) {
    const key = `${Math.round(world[i].x * 500)},${Math.round(world[i].y * 500)},${Math.round(world[i].z * 500)}`;
    if (!keys.has(key)) keys.set(key, keys.size);
    weld[i] = keys.get(key);
  }
  const directed = new Map(), counts = new Map();
  for (let i = 0; i < index.count; i += 3) for (let j = 0; j < 3; j++) {
    const a = index.getX(i + j), b = index.getX(i + (j + 1) % 3), wa = weld[a], wb = weld[b];
    if (wa === wb) continue;
    const edge = wa < wb ? `${wa}_${wb}` : `${wb}_${wa}`;
    counts.set(edge, (counts.get(edge) ?? 0) + 1);
    directed.set(edge, [a, b]);
  }
  const boundary = [...counts].filter(([, count]) => count === 1).map(([edge]) => directed.get(edge));
  const links = new Map();
  for (const edge of boundary) for (const end of edge) { const w = weld[end]; if (!links.has(w)) links.set(w, []); links.get(w).push(edge); }
  const seen = new Set(), holes = [];
  for (const start of boundary) {
    if (seen.has(start)) continue;
    const hole = [start]; seen.add(start);
    for (let k = 0; k < hole.length; k++) for (const end of hole[k]) for (const next of links.get(weld[end])) if (!seen.has(next)) { seen.add(next); hole.push(next); }
    let perimeter = 0;
    for (const [a, b] of hole) perimeter += world[a].distanceTo(world[b]);
    if (hole.length >= 3 && perimeter <= maxPerimeter) holes.push(hole);
  }
  if (!holes.length) return 0;
  const names = Object.keys(geometry.attributes), base = position.count, total = base + holes.length;
  for (const name of names) {
    const old = geometry.attributes[name], size = old.itemSize, array = new old.array.constructor(total * size);
    array.set(old.array.subarray(0, base * size));
    holes.forEach((hole, h) => {
      const ends = [...new Set(hole.flat())];
      for (let c = 0; c < size; c++) array[(base + h) * size + c] = ends.reduce((sum, v) => sum + old.array[v * size + c], 0) / ends.length;
    });
    const attribute = new BufferAttribute(array, size, old.normalized);
    if (name === 'normal') holes.forEach((hole, h) => {
      const i = base + h;
      let x = attribute.getX(i), y = attribute.getY(i), z = attribute.getZ(i);
      if (Math.hypot(x, y, z) < .3) {
        // Where the rim's normals cancel out, the fill faces the way its own triangles do.
        x = y = z = 0;
        const [cx, cy, cz] = [0, 1, 2].map(c => hole.reduce((sum, [a]) => sum + position.array[a * 3 + c], 0) / hole.length);
        for (const [a, b] of hole) {
          const ux = position.getX(a) - position.getX(b), uy = position.getY(a) - position.getY(b), uz = position.getZ(a) - position.getZ(b);
          const vx = cx - position.getX(b), vy = cy - position.getY(b), vz = cz - position.getZ(b);
          x += uy * vz - uz * vy; y += uz * vx - ux * vz; z += ux * vy - uy * vx;
        }
      }
      const l = Math.hypot(x, y, z) || 1;
      attribute.setXYZ(i, x / l, y / l, z / l);
    });
    geometry.setAttribute(name, attribute);
  }
  const triangles = [...index.array];
  holes.forEach((hole, h) => { for (const [a, b] of hole) triangles.push(b, a, base + h); });
  geometry.setIndex(triangles);
  geometry.computeBoundingSphere(); geometry.computeBoundingBox();
  return holes.length;
}
