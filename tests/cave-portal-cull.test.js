import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { createPortalCull } from '../src/cave/cave-portal-cull.js';

const box = (x, z, name) => { const m = new T.Mesh(new T.BoxGeometry(2, 2, 2)); m.position.set(x, 1, z); m.name = name; return m; };

function setup() {
  const scene = new T.Scene(), interior = new T.Group(), wall = box(0, -10, 'wall');
  interior.add(wall);
  const ahead = box(0, -40, 'ahead'), aside = box(60, -40, 'aside'), rock = box(14, -30, 'rock'), behind = box(0, 30, 'behind'), inMouth = box(0, -21, 'inMouth');
  scene.add(interior, ahead, aside, behind, inMouth, rock);
  scene.updateMatrixWorld(true);
  const mouths = [
    { floorCenter: [0, 0, 0], outward: [0, 0, 1], bounds: [[-2, 0, -1], [2, 3, 1]] },
    { floorCenter: [0, 0, -20], outward: [0, 0, -1], bounds: [[-2, 0, -21], [2, 3, -19]] },
  ];
  const cull = createPortalCull({ scene, interior, mouths, transform: new T.Matrix4(), route: [[0, 0, 0], [0, 0, -10], [0, 0, -20]], corridor: 3 });
  const camera = new T.PerspectiveCamera(70, 16 / 9, .05, 220);
  return { scene, cull, camera, wall, ahead, aside, behind, inMouth, rock };
}

test('inside the cave only outside meshes framed by a mouth are drawn', () => {
  const { cull, camera, wall, ahead, aside, behind, inMouth, rock } = setup();
  camera.position.set(0, 1.8, -10);
  assert.equal(cull.update(camera), 2);
  assert.equal(rock.visible, false);
  assert.equal(ahead.visible, true);
  assert.equal(inMouth.visible, true);
  assert.equal(wall.visible, true);
  assert.equal(aside.visible, false);
  assert.equal(behind.visible, true);
  camera.lookAt(0, 1.8, 10); camera.position.x = .5;
  cull.update(camera);
  assert.equal(behind.visible, true);
  assert.equal(ahead.visible, true);
  behind.position.x = 40; behind.updateMatrixWorld();
  cull.update(camera);
  assert.equal(behind.visible, false);
  cull.restore();
  assert.equal(aside.visible && rock.visible, true);
});

test('a mouth behind the camera keeps its side drawn and nothing is culled outside the cave', () => {
  const { cull, camera, behind } = setup();
  camera.position.set(0, 1.8, -.2);
  cull.update(camera);
  assert.equal(behind.visible, true);
  camera.position.set(0, 1.8, 5);
  assert.equal(cull.update(camera), 0);
});
