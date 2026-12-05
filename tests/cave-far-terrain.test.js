import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { createCaveVoid, excludeCaveVoid, keepMountainCountry, measureCaveVoid, MOUTH_KEEP_RADIUS, seeMountainThrough, shadeCaveCrevices } from '../src/cave/cave-far-terrain.js';

const route = [[0, 0, 0], [0, 0, -50]].map(p => new T.Vector3(...p));
const pointAt = (points, along) => points[0].clone().lerp(points[1], along / 50);

test('the cave hollow is measured from the scanned body along the whole route', () => {
  const uniforms = createCaveVoid();
  const cast = (origin, direction) => direction.y > .5 ? 4 : Math.abs(direction.x) > .5 ? 3 : Infinity;
  assert.equal(measureCaveVoid(uniforms, { route, length: 50, pointAt, floorAt: () => 0, cast }), 24);
  const [first] = uniforms.caveVoidRoute.value, last = uniforms.caveVoidRoute.value[23];
  assert.deepEqual([first.x, first.y, first.z, first.w], [0, -4, 0, 5.5]);
  assert.equal(last.y, -46);
  assert.deepEqual(uniforms.caveVoidSides.value[0].toArray(), [3, 3, 5.5, 5.5]);
  assert.deepEqual(uniforms.caveVoidBounds.value.toArray(), [-3, -49, 3, -1]);
});

test('far mountain terrain is cut only inside the cave hollow and keeps its own shader', () => {
  const uniforms = createCaveVoid();
  for (const Material of [T.MeshStandardMaterial, T.MeshLambertMaterial, T.MeshBasicMaterial]) {
    const material = new Material(); let original = 0;
    material.onBeforeCompile = () => original++;
    const key = material.customProgramCacheKey();
    assert.equal(excludeCaveVoid(material, uniforms), material);
    assert.equal(excludeCaveVoid(material, uniforms), material);
    const name = { MeshStandardMaterial: 'physical', MeshLambertMaterial: 'lambert', MeshBasicMaterial: 'basic' }[material.type];
    const shader = { uniforms: {}, vertexShader: T.ShaderLib[name === 'physical' ? 'standard' : name].vertexShader, fragmentShader: T.ShaderLib[name === 'physical' ? 'standard' : name].fragmentShader };
    material.onBeforeCompile(shader);
    assert.equal(original, 1);
    assert.equal(shader.uniforms.caveVoidRoute, uniforms.caveVoidRoute);
    assert.match(shader.vertexShader, /batchingMatrix \* caveVoidWorld/);
    assert.equal(shader.fragmentShader.match(/discard;/g).length, 5);
    assert.equal(shader.uniforms.caveVoidKeep, uniforms.caveVoidKeep);
    assert.equal(material.customProgramCacheKey(), key + '-cave-void');
  }
});

test('the near mountain ground shades only its underside near the cave as a crevice', () => {
  const uniforms = createCaveVoid(), material = new T.MeshStandardMaterial(), key = material.customProgramCacheKey();
  assert.equal(shadeCaveCrevices(material, uniforms), shadeCaveCrevices(material, uniforms));
  const shader = { uniforms: {}, vertexShader: T.ShaderLib.standard.vertexShader, fragmentShader: T.ShaderLib.standard.fragmentShader };
  material.onBeforeCompile(shader);
  assert.equal(shader.uniforms.caveVoidBounds, uniforms.caveVoidBounds);
  assert.match(shader.fragmentShader, /!gl_FrontFacing && all\(greaterThan/);
  assert.equal(material.customProgramCacheKey(), key + '-cave-crevice');
});

test('from the rainforest and the cave, far mountain terrain is kept only beyond the mountain mouth', () => {
  const uniforms = createCaveVoid();
  assert.equal(uniforms.caveVoidKeepZ.value, Infinity);
  keepMountainCountry(uniforms, { floorCenter: [72, 0, -346], outward: [-.96, 0, -.28] }, -273);
  assert.deepEqual(uniforms.caveVoidKeep.value.toArray(), [72, -346, -.96, -.28]);
  assert.equal(uniforms.caveVoidKeepZ.value, -273);
  const material = new T.MeshStandardMaterial(); excludeCaveVoid(material, uniforms);
  const shader = { uniforms: {}, vertexShader: T.ShaderLib.standard.vertexShader, fragmentShader: T.ShaderLib.standard.fragmentShader };
  material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader, /caveVoidInside > \.5\) \{\s*vec2 caveKeepOffset/);
  const [cx, cz, ox, oz] = uniforms.caveVoidKeep.value.toArray(), zMax = uniforms.caveVoidKeepZ.value;
  const kept = (x, z) => !((x - cx) * ox + (z - cz) * oz < 0 || z > zMax) || Math.hypot(x - cx, z - cz) <= MOUTH_KEEP_RADIUS;
  assert.equal(kept(0, 35), false, 'rainforest spawn');
  assert.equal(kept(53, -234), false, 'rainforest beside the cave');
  assert.equal(kept(-150, -250), false, 'rainforest west edge');
  assert.equal(kept(40, -360), true, 'just outside the mountain mouth');
  assert.equal(kept(-100, -500), true, 'mountain country');
});

test('from the rainforest, far mountain terrain shows only through the forest mouth opening', () => {
  const uniforms = createCaveVoid();
  seeMountainThrough(uniforms, { floorCenter: [72, 0, -250], outward: [-.51, 0, .86] });
  assert.deepEqual(uniforms.caveVoidSight.value.toArray(), [72, -250, -.51, .86]);
  assert.deepEqual(uniforms.caveVoidSightSize.value.toArray(), [5, 6]);
  const material = new T.MeshStandardMaterial(); excludeCaveVoid(material, uniforms);
  const shader = { uniforms: {}, vertexShader: T.ShaderLib.standard.vertexShader, fragmentShader: T.ShaderLib.standard.fragmentShader };
  material.onBeforeCompile(shader);
  assert.equal(shader.uniforms.caveVoidSight, uniforms.caveVoidSight);
  assert.match(shader.fragmentShader, /caveVoidInside > 1\.5\) \{[^}]*cameraPosition/);
});
