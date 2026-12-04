import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { createCaveVoid, excludeCaveVoid, measureCaveVoid, shadeCaveCrevices } from '../src/cave/cave-far-terrain.js';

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
    assert.equal(shader.fragmentShader.match(/discard;/g).length, 2);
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
