import * as T from 'three';

const corner = new T.Vector3(), view = new T.Vector3();
const sphere = new T.Sphere();

function mouthRect(mouth, camera, transform, pad) {
  const [[ax, ay, az], [bx, by, bz]] = mouth.bounds, rect = [Infinity, Infinity, -Infinity, -Infinity];
  let behind = 0;
  for (const x of [ax, bx]) for (const y of [ay, by]) for (const z of [az, bz]) {
    corner.set(x, y, z).applyMatrix4(transform);
    view.copy(corner).applyMatrix4(camera.matrixWorldInverse);
    if (view.z > -camera.near) { behind++; continue; }
    corner.project(camera);
    rect[0] = Math.min(rect[0], corner.x); rect[1] = Math.min(rect[1], corner.y);
    rect[2] = Math.max(rect[2], corner.x); rect[3] = Math.max(rect[3], corner.y);
  }
  if (behind === 8) return false;
  if (behind) return true;
  if (rect[2] < -1 - pad || rect[0] > 1 + pad || rect[3] < -1 - pad || rect[1] > 1 + pad) return false;
  return [rect[0] - pad, rect[1] - pad, rect[2] + pad, rect[3] + pad];
}

function worldSphere(mesh) {
  if (mesh.isInstancedMesh || mesh.isBatchedMesh) {
    if (!mesh.boundingSphere) mesh.computeBoundingSphere();
    sphere.copy(mesh.boundingSphere);
  } else {
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    sphere.copy(mesh.geometry.boundingSphere);
  }
  return sphere.applyMatrix4(mesh.matrixWorld);
}

function seenThrough(rect, camera) {
  view.copy(sphere.center).applyMatrix4(camera.matrixWorldInverse);
  const depth = -view.z - sphere.radius;
  if (depth <= camera.near) return true;
  const p = camera.projectionMatrix.elements;
  const x = p[0] * view.x / -view.z, y = p[5] * view.y / -view.z;
  const rx = p[0] * sphere.radius / depth, ry = p[5] * sphere.radius / depth;
  return x + rx >= rect[0] && x - rx <= rect[2] && y + ry >= rect[1] && y - ry <= rect[3];
}

const segment = new T.Line3(), closest = new T.Vector3();

function mouthSamples(mouth, transform) {
  const [[ax, ay, az], [bx, by, bz]] = mouth.bounds, points = [];
  for (let i = 0; i <= 5; i++) for (let j = 0; j <= 4; j++) for (let k = 0; k <= 3; k++)
    points.push(new T.Vector3(ax + (bx - ax) * i / 5, ay + (by - ay) * (.05 + .9 * j / 4), az + (bz - az) * k / 3).applyMatrix4(transform));
  return points;
}

export function createPortalCull({ scene, interior, mouths, transform, route, occluder: given = null, corridor = 10, pad = .12, inset = .5 }) {
  const occluder = typeof given === 'function' ? given : () => given;
  const samples = mouths.map(m => mouthSamples(m, transform)), ray = new T.Vector3();
  let sightFrom = null, sight = mouths.map(() => true);
  const mouthInSight = (i, eye) => samples[i].some(point => {
    const distance = ray.subVectors(point, eye).length();
    if (distance < .01) return true;
    return !(occluder().cast(eye, ray.multiplyScalar(1 / distance), distance) < distance - .05);
  });
  let hidden = [];
  const outward = mouths.map(m => new T.Vector3(...m.outward)), floor = mouths.map(m => new T.Vector3(...m.floorCenter));
  const beyond = (point, i) => point.clone().sub(floor[i]).dot(outward[i]);
  const points = route.map(p => new T.Vector3(...p)), reach = new WeakMap();
  const nearRoute = s => {
    for (let i = 1; i < points.length; i++) {
      segment.set(points[i - 1], points[i]).closestPointToPoint(s.center, true, closest);
      if (closest.distanceTo(s.center) < s.radius + corridor) return true;
    }
    return false;
  };
  const inCorridor = (mesh, s) => {
    const known = reach.get(mesh);
    if (known && known.center.equals(s.center) && known.radius === s.radius) return known.near;
    const near = nearRoute(s);
    reach.set(mesh, { center: s.center.clone(), radius: s.radius, near });
    return near;
  };
  return {
    get hidden() { return hidden.length; },
    restore() { for (const mesh of hidden) mesh.visible = true; hidden = []; },
    update(camera) {
      this.restore();
      camera.updateMatrixWorld();
      if (mouths.some((_, i) => beyond(camera.position, i) > -inset)) return 0;
      if (occluder() && (!sightFrom || sightFrom.distanceToSquared(camera.position) > .0625)) {
        sightFrom = camera.position.clone(); sight = mouths.map((_, i) => mouthInSight(i, camera.position));
      }
      const rects = mouths.map((m, i) => sight[i] && mouthRect(m, camera, transform, pad));
      scene.traverseVisible(mesh => {
        if (!(mesh.isMesh || mesh.isInstancedMesh || mesh.isBatchedMesh) || !mesh.geometry) return;
        for (let a = mesh; a; a = a.parent) if (a === interior) return;
        const s = worldSphere(mesh);
        if (inCorridor(mesh, s)) return;
        if (rects.some(rect => rect === true || (rect && seenThrough(rect, camera)))) return;
        hidden.push(mesh);
      });
      for (const mesh of hidden) mesh.visible = false;
      this.last = hidden.length;
      return hidden.length;
    },
  };
}
