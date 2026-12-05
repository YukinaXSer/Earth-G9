import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { cutScanFaces, fillScanHoles, smoothScanBorder } from '../src/cave/cave-scan-holes.js';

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
  const packed = new T.BoxGeometry(.5, .5, .5); packed.setIndex([...packed.index.array].slice(6));
  const source = packed.attributes.position, data = new T.InterleavedBuffer(new Float32Array(source.count * 4), 4);
  for (let i = 0; i < source.count; i++) data.array.set([source.getX(i), source.getY(i), source.getZ(i)], i * 4);
  packed.setAttribute('position', new T.InterleavedBufferAttribute(data, 3, 0));
  const corners = Array.from({ length: source.count }, (_, i) => new T.Vector3().fromBufferAttribute(source, i).toArray());
  assert.equal(fillScanHoles(packed), 1);
  corners.forEach((corner, i) => assert.deepEqual(new T.Vector3().fromBufferAttribute(packed.attributes.position, i).toArray(), corner));
  assert.ok(new T.Vector3().fromBufferAttribute(packed.attributes.position, source.count).length() < .5);
  const plane = new T.PlaneGeometry(10, 10, 4, 4), before = plane.index.count;
  assert.equal(fillScanHoles(plane), 0);
  assert.equal(plane.index.count, before);
});

test('a saw-toothed scan border is relaxed only inside the chosen region', () => {
  const plane = new T.PlaneGeometry(4, 1, 16, 1), p = plane.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) p.setY(i, -.5 - (i % 2) * .3);
  const tooth = () => { let a = 0; for (let i = 0; i < p.count; i++) if (p.getY(i) < -.4 && p.getX(i) > -1 && p.getX(i) < 1) a = Math.max(a, Math.abs(p.getY(i) - p.getY(i - 1 >= 0 ? i - 1 : i + 1))); return a; };
  const before = tooth(), far = [...Array(p.count).keys()].filter(i => p.getX(i) < -1.6).map(i => [p.getX(i), p.getY(i)]);
  assert.ok(smoothScanBorder(plane, new T.Matrix4(), q => Math.abs(q.x) < 1.2) > 0);
  assert.ok(tooth() < before * .5);
  assert.deepEqual([...Array(p.count).keys()].filter(i => p.getX(i) < -1.6).map(i => [p.getX(i), p.getY(i)]), far);
});

test('scan faces past a cut line are removed and the rest kept', () => {
  const sheet = new T.PlaneGeometry(4, 4, 4, 4);
  const removed = cutScanFaces(sheet, new T.Matrix4().makeTranslation(10, 0, 0), (a, b, c) => (a.x + b.x + c.x) / 3 > 11);
  assert.equal(removed, 8);
  assert.equal(sheet.index.count / 3, 24);
  assert.equal(cutScanFaces(sheet, new T.Matrix4(), () => false), 0);
});
