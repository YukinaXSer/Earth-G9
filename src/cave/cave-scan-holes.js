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

// Relaxes the scan's open border along itself where `inside` holds, so a cut edge seen up close follows the rock instead of a saw-tooth of triangle tips.
export function smoothScanBorder(geometry, matrix, inside, iterations = 6) {
  const index = geometry.index, position = geometry.attributes.position;
  if (!index || !position || position.isInterleavedBufferAttribute) return 0;
  const world = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(matrix));
  const keys = new Map(), weld = world.map(p => { const key = `${Math.round(p.x * 500)},${Math.round(p.y * 500)},${Math.round(p.z * 500)}`; if (!keys.has(key)) keys.set(key, keys.size); return keys.get(key); });
  const counts = new Map();
  for (let i = 0; i < index.count; i += 3) for (let j = 0; j < 3; j++) {
    const a = weld[index.getX(i + j)], b = weld[index.getX(i + (j + 1) % 3)];
    if (a !== b) { const edge = a < b ? `${a}_${b}` : `${b}_${a}`; counts.set(edge, (counts.get(edge) ?? 0) + 1); }
  }
  const neighbours = new Map();
  for (const [edge, count] of counts) if (count === 1) { const [a, b] = edge.split('_').map(Number); for (const [x, y] of [[a, b], [b, a]]) { if (!neighbours.has(x)) neighbours.set(x, []); neighbours.get(x).push(y); } }
  const members = new Map(); weld.forEach((w, i) => { if (!members.has(w)) members.set(w, []); members.get(w).push(i); });
  const points = new Map([...members].map(([w, list]) => [w, world[list[0]].clone()]));
  const moving = [...neighbours].filter(([w, n]) => n.length === 2 && inside(points.get(w))).map(([w]) => w);
  for (let k = 0; k < iterations; k++) {
    const next = moving.map(w => { const [a, b] = neighbours.get(w); return points.get(w).clone().multiplyScalar(.5).addScaledVector(points.get(a), .25).addScaledVector(points.get(b), .25); });
    moving.forEach((w, i) => points.get(w).copy(next[i]));
  }
  const local = new Matrix4().copy(matrix).invert(), p = new Vector3();
  for (const w of moving) for (const i of members.get(w)) { p.copy(points.get(w)).applyMatrix4(local); position.setXYZ(i, p.x, p.y, p.z); }
  position.needsUpdate = true; geometry.computeBoundingSphere(); geometry.computeBoundingBox();
  return moving.length;
}

// Removes the scan triangles `cut(a, b, c)` selects, given their world-space corners.
export function cutScanFaces(geometry, matrix, cut) {
  const index = geometry.index, position = geometry.attributes.position;
  if (!index || !position) return 0;
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), keep = [];
  for (let i = 0; i < index.count; i += 3) {
    const ia = index.getX(i), ib = index.getX(i + 1), ic = index.getX(i + 2);
    a.fromBufferAttribute(position, ia).applyMatrix4(matrix);
    b.fromBufferAttribute(position, ib).applyMatrix4(matrix);
    c.fromBufferAttribute(position, ic).applyMatrix4(matrix);
    if (!cut(a, b, c)) keep.push(ia, ib, ic);
  }
  const removed = (index.count - keep.length) / 3;
  if (removed) geometry.setIndex(keep);
  return removed;
}
