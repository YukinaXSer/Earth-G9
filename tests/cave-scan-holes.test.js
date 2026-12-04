import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { fillScanHoles } from '../src/cave/cave-scan-holes.js';

const openEdges = geometry => {
  const counts = new Map(), p = geometry.attributes.position, key = i => [p.getX(i), p.getY(i), p.getZ(i)].map(v => Math.round(v * 500)).join(',');
  for (let i = 0; i < geometry.index.count; i += 3) for (let j = 0; j < 3; j++) {
    const a = key(geometry.index.getX(i + j)), b = key(geometry.index.getX(i + (j + 1) % 3)), e = a < b ? a + '|' + b : b + '|' + a;
    counts.set(e, (counts.get(e) ?? 0) + 1);
  }
  return [...counts.values()].filter(c => c === 1).length;
};

test('small scan holes are closed with matching winding while large open borders stay open', () => {
  const box = new T.BoxGeometry(.5, .5, .5);
  box.setIndex([...box.index.array].slice(6));
  assert.ok(openEdges(box) > 0);
  assert.equal(fillScanHoles(box), 1);
  assert.equal(openEdges(box), 0);
  const normals = box.attributes.normal, last = box.attributes.position.count - 1;
  assert.ok(Math.abs(Math.hypot(normals.getX(last), normals.getY(last), normals.getZ(last)) - 1) < 1e-6);
  const scaled = new T.BoxGeometry(.5, .5, .5); scaled.setIndex([...scaled.index.array].slice(6));
  assert.equal(fillScanHoles(scaled, 3, new T.Matrix4().makeScale(10, 10, 10)), 0);
  const plane = new T.PlaneGeometry(10, 10, 4, 4), before = plane.index.count;
  assert.equal(fillScanHoles(plane), 0);
  assert.equal(plane.index.count, before);
});
