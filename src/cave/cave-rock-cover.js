import { Box3, BufferAttribute, Group, Line3, Ray, Vector3 } from 'three';
import { nearestRoute } from './cave-space.js';

export function rockRouteClearance(box, route) {
  const footprint = box.clone(); footprint.min.y = -1; footprint.max.y = 1;
  const point = new Vector3(), a = new Vector3(), b = new Vector3(), direction = new Vector3(), ray = new Ray(), line = new Line3();
  let clearance = Infinity;
  const corners = [box.min.x, box.max.x].flatMap(x => [box.min.z, box.max.z].map(z => new Vector3(x, 0, z)));
  for (let i = 1; i < route.length; i++) {
    a.set(route[i - 1][0], 0, route[i - 1][2]); b.set(route[i][0], 0, route[i][2]);
    const length = direction.subVectors(b, a).length();
    if (!length) { clearance = Math.min(clearance, a.distanceTo(footprint.clampPoint(a, point))); continue; }
    if (length && ray.set(a, direction.normalize()).intersectBox(footprint, point) && point.distanceTo(a) <= length) return 0;
    clearance = Math.min(clearance, a.distanceTo(footprint.clampPoint(a, point)), b.distanceTo(footprint.clampPoint(b, point)));
    line.set(a, b);
    for (const corner of corners) clearance = Math.min(clearance, corner.distanceTo(line.closestPointToPoint(corner, true, point)));
  }
  return clearance;
}

export function createMountainRockCover(models, mouth, route, groundHeight, material) {
  if (!mouth?.floorCenter || !mouth?.outward || !Array.isArray(route) || route.length < 2 || typeof groundHeight !== 'function' || !material) throw new TypeError('Rock cover requires a mouth, route, terrain and material');
  const group = new Group(); group.name = 'Reused scanned mountain shard cover'; group.userData.caveEnd = 1;
  const source = models?.get('rock')?.[3];
  if (!source) return group;
  const rock = source.clone(true), forward = new Vector3(...mouth.outward), side = new Vector3(-forward.z, 0, forward.x);
  rock.position.fromArray(mouth.floorCenter).addScaledVector(forward, -1.614).addScaledVector(side, 3.072);
  rock.position.y = 0; rock.scale.setScalar(1.3); rock.rotation.set(0, Math.PI / 2, 0);
  rock.updateMatrixWorld(true);
  const box = new Box3().setFromObject(rock), clearance = rockRouteClearance(box, route);
  if (box.isEmpty() || clearance < 1.2) return group;
  const samples = [[rock.position.x, rock.position.z], ...[box.min.x, box.max.x].flatMap(x => [box.min.z, box.max.z].map(z => [x, z]))];
  const heights = samples.map(([x, z]) => groundHeight(x, z));
  if (heights.some(height => !Number.isFinite(height))) return group;
  rock.position.y = Math.min(...heights) - .35 - box.min.y;
  rock.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.geometry = mesh.geometry.clone(); mesh.material = material; mesh.castShadow = true; mesh.receiveShadow = true;
    const count = mesh.geometry.attributes.position.count;
    for (const name of ['caveWallOnly', 'caveGranite', 'caveRoute']) mesh.geometry.setAttribute(name, new BufferAttribute(new Float32Array(count).fill(1), 1));
    mesh.geometry.setAttribute('color', new BufferAttribute(new Float32Array(count * 3).fill(.58), 3));
  });
  group.userData.routeClearance = clearance; group.userData.burialMetres = .35;
  group.add(rock);
  return group;
}

// Inward and sideways offsets from the mountain mouth, scale, and granite: one wide grey rock under the floor seam, one near scanned size under the pit 3 m in that takes the floor's gravel, tint and depth shading.
const FLOOR_SEALS = [[8, -2, 4, 1, .58], [3.1, 1, 1.6, 0, .15]];

export function createMountainFloorSeal(models, mouth, route, floorHeight, material) {
  if (!mouth?.floorCenter || !mouth?.outward || !Array.isArray(route) || route.length < 2 || typeof floorHeight !== 'function' || !material) throw new TypeError('Floor rock requires a mouth, route, floor and material');
  const group = new Group(); group.name = 'Reused buried mountain floor rock'; group.userData.caveEnd = 1;
  const source = models?.get('rock')?.[4];
  if (!source) return group;
  const forward = new Vector3(...mouth.outward), side = new Vector3(-forward.z, 0, forward.x), rocks = [];
  const point = new Vector3();
  let highest = -Infinity;
  const routeLength = nearestRoute(route.at(-1)[0], route.at(-1)[2], route).along;
  for (const [inward, across, scale, granite, tint] of FLOOR_SEALS) {
    const rock = source.clone(true);
    rock.position.fromArray(mouth.floorCenter).addScaledVector(forward, -inward).addScaledVector(side, across);
    rock.position.y = 0; rock.rotation.set(0, 0, 0); rock.scale.setScalar(scale); rock.updateMatrixWorld(true);
    const box = new Box3().setFromObject(rock);
    if (box.isEmpty()) return group;
    // Raise each rock until a vertex meets the floor above it, less the clearance, so it fills the pit without breaking the surface.
    let lift = mouth.floorCenter[1] - .12 - box.max.y;
    let sampled = false;
    rock.traverse(mesh => {
      if (!mesh.isMesh) return;
      const positions = mesh.geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
        const height = floorHeight(point.x, point.z);
        if (Number.isFinite(height)) { lift = Math.min(lift, height - .08 - point.y); sampled = true; }
      }
    });
    if (!sampled) return group;
    rock.position.y = lift; highest = Math.max(highest, box.max.y + lift);
    rock.updateMatrixWorld(true);
    rock.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.geometry = mesh.geometry.clone(); mesh.material = material; mesh.castShadow = true; mesh.receiveShadow = true;
      const count = mesh.geometry.attributes.position.count;
      mesh.geometry.setAttribute('caveGranite', new BufferAttribute(new Float32Array(count).fill(granite), 1));
      const station = new Float32Array(count).fill(1);
      if (!granite) for (let i = 0; i < count; i++) {
        point.fromBufferAttribute(mesh.geometry.attributes.position, i).applyMatrix4(mesh.matrixWorld);
        station[i] = Math.min(1, nearestRoute(point.x, point.z, route).along / routeLength);
      }
      mesh.geometry.setAttribute('caveRoute', new BufferAttribute(station, 1));
      mesh.geometry.setAttribute('caveWallOnly', new BufferAttribute(new Float32Array(count), 1));
      mesh.geometry.setAttribute('color', new BufferAttribute(new Float32Array(count * 3).fill(tint), 3));
    });
    rocks.push(rock);
  }
  group.userData.maximumY = highest; group.userData.minimumFloorClearance = .08; group.add(...rocks);
  return group;
}

// One reused scanned rock, flipped and set into the mountain mouth's roof past the lip, so the roof shows real relief rather than one dark sheet.
export function createMountainRoofRock(models, mouth, route, roofHeight, material, { inward = 6.8, across = 3.5, scale = 1.4, embed = .5 } = {}) {
  if (!mouth?.floorCenter || !mouth?.outward || !Array.isArray(route) || route.length < 2 || typeof roofHeight !== 'function' || !material) throw new TypeError('Roof rock requires a mouth, route, roof and material');
  const group = new Group(); group.name = 'Reused scanned mountain mouth roof rock'; group.userData.caveEnd = 1;
  const source = models?.get('rock')?.[0];
  if (!source) return group;
  const forward = new Vector3(...mouth.outward), side = new Vector3(-forward.z, 0, forward.x);
  const rock = source.clone(true);
  rock.position.fromArray(mouth.floorCenter).addScaledVector(forward, -inward).addScaledVector(side, across);
  const roof = roofHeight(rock.position.x, rock.position.z);
  if (!Number.isFinite(roof)) return group;
  rock.position.y = 0; rock.rotation.set(Math.PI, 0, 0); rock.scale.setScalar(scale); rock.updateMatrixWorld(true);
  const box = new Box3().setFromObject(rock);
  if (box.isEmpty()) return group;
  rock.position.y = roof + embed - box.max.y; rock.updateMatrixWorld(true);
  const routeLength = nearestRoute(route.at(-1)[0], route.at(-1)[2], route).along, point = new Vector3();
  rock.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.geometry = mesh.geometry.clone(); mesh.material = material; mesh.castShadow = true; mesh.receiveShadow = true;
    const count = mesh.geometry.attributes.position.count, station = new Float32Array(count);
    for (let i = 0; i < count; i++) { point.fromBufferAttribute(mesh.geometry.attributes.position, i).applyMatrix4(mesh.matrixWorld); station[i] = Math.min(1, nearestRoute(point.x, point.z, route).along / routeLength); }
    mesh.geometry.setAttribute('caveGranite', new BufferAttribute(new Float32Array(count).fill(1), 1));
    mesh.geometry.setAttribute('caveRoute', new BufferAttribute(station, 1));
    mesh.geometry.setAttribute('caveWallOnly', new BufferAttribute(new Float32Array(count).fill(1), 1));
    mesh.geometry.setAttribute('color', new BufferAttribute(new Float32Array(count * 3).fill(.4), 3));
  });
  group.userData.minimumY = new Box3().setFromObject(rock).min.y;
  group.add(rock);
  return group;
}
