import test from 'node:test';
import assert from 'node:assert/strict';
import { HILL, hillHeight } from '../src/cave/cave-hill.js';

const mouth = { floorCenter: [72, 0.04, -250], outward: [-0.51, 0, 0.86] };
const at = (depth, side) => {
  const sx = -mouth.outward[2], sz = mouth.outward[0];
  return [mouth.floorCenter[0] - mouth.outward[0] * depth + sx * side, mouth.floorCenter[2] - mouth.outward[2] * depth + sz * side];
};

test('the forest floor stays flat in front of the cave mouth', () => {
  for (const depth of [-30, -5, 0, HILL.front]) for (const side of [-20, 0, 20]) assert.equal(hillHeight(...at(depth, side), mouth), 0);
});

test('the hill rises over the cave behind the mouth rock and fades out', () => {
  const crest = hillHeight(...at(HILL.crest + 4, 0), mouth);
  assert.ok(crest > 11 && crest < 16, `crest ${crest}`);
  assert.ok(hillHeight(...at(6, 0), mouth) < crest);
  assert.equal(hillHeight(...at(HILL.fall + 1, 0), mouth), 0);
  assert.equal(hillHeight(...at(HILL.crest + 4, HILL.halfWidth + HILL.shoulder + 1), mouth), 0);
  assert.ok(hillHeight(...at(HILL.crest + 4, HILL.halfWidth + 6), mouth) < crest);
});

test('the forest ground follows the hill and the player cannot climb onto it', async () => {
  const { CaveLink } = await import('../src/cave/cave-link.js');
  const { groundHeight } = await import('../src/data.js');
  const link = Object.assign(Object.create(CaveLink.prototype), { caveAttached: true, mouths: [mouth, { floorCenter: [72, 0, -346], outward: [-0.96, 0, -0.28] }], regionAt: () => 'forest' });
  const [x, z] = at(HILL.crest + 4, HILL.halfWidth + 4), [fx, fz] = at(HILL.crest + 4, HILL.halfWidth + 30);
  assert.ok(link.forestGround(x, z) - groundHeight(x, z) > 5);
  const [ax, az] = at(HILL.crest + 4, HILL.halfWidth + HILL.shoulder - 1), [bx, bz] = at(HILL.crest + 4, HILL.halfWidth + 6);
  assert.equal(link.canMove(ax, az, bx, bz), false);
  assert.equal(link.forestGround(fx, fz), groundHeight(fx, fz));
});
