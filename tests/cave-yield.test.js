import test from 'node:test';
import assert from 'node:assert/strict';
import { createPacer } from '../src/cave/cave-yield.js';

test('cave pacing keeps 4ms slices on fast frames and widens them on slow software frames', async () => {
  let clock = 0, yields = 0, frameCost = 12;
  const pace = createPacer({ now: () => clock, yieldTo: async () => { yields++; clock += frameCost; } });
  const work = async ms => { const start = yields; for (let i = 0; i < ms; i++) { clock += 1; await pace(); } return yields - start; };
  assert.equal(await work(40), 10);
  frameCost = 1500;
  await work(4);
  assert.equal(await work(1500), 10);
  frameCost = 12;
  await work(150);
  assert.equal(await work(40), 10);
});
