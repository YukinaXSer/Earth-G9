import { Material, Vector2, Vector3, Vector4 } from 'three';

const SAMPLES = 24, up = new Vector3(0, 1, 0);

// The mountain's far terrain tiles are coarse enough to pass through the cave; this cuts them out of the cave's own hollow.
export function createCaveVoid() {
  return {
    caveVoidRoute: { value: Array.from({ length: SAMPLES }, () => new Vector4()) },
    caveVoidSides: { value: Array.from({ length: SAMPLES }, () => new Vector4()) },
    caveVoidBounds: { value: new Vector4(1, 1, -1, -1) },
    caveVoidCount: { value: 0 },
    caveVoidInside: { value: 0 },
    caveVoidKeep: { value: new Vector4() },
    caveVoidKeepZ: { value: Infinity },
    caveVoidSight: { value: new Vector4() },
    caveVoidSightSize: { value: new Vector2(Infinity, Infinity) },
  };
}

// From the rainforest and the cave, the mountain country lies only beyond the mountain mouth, south of the rainforest.
export function keepMountainCountry(uniforms, mouth, forestMinZ) {
  uniforms.caveVoidKeep.value.set(mouth.floorCenter[0], mouth.floorCenter[2], mouth.outward[0], mouth.outward[2]);
  uniforms.caveVoidKeepZ.value = forestMinZ;
}

// From the rainforest the mountain country is seen only through the forest mouth.
export function seeMountainThrough(uniforms, mouth, halfWidth = SIGHT_HALF_WIDTH, height = SIGHT_HEIGHT) {
  uniforms.caveVoidSight.value.set(mouth.floorCenter[0], mouth.floorCenter[2], mouth.outward[0], mouth.outward[2]);
  uniforms.caveVoidSightSize.value.set(halfWidth, mouth.floorCenter[1] + height);
}

export function measureCaveVoid(uniforms, { route, length, pointAt, floorAt, cast, margin = 4 }) {
  const origin = new Vector3(), side = new Vector3(), ahead = new Vector3(), probe = new Vector3(), bounds = uniforms.caveVoidBounds.value.set(Infinity, Infinity, -Infinity, -Infinity);
  const ceiling = (x, z, floor) => { probe.set(x, floor + 1.5, z); const d = cast(probe, up, 40); return Number.isFinite(d) ? probe.y + d : floor; };
  let count = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const along = margin + (length - 2 * margin) * i / (SAMPLES - 1), point = pointAt(route, along), floor = floorAt(point.x, point.z) ?? point.y;
    ahead.copy(pointAt(route, Math.min(length, along + .5))).sub(pointAt(route, Math.max(0, along - .5))).setY(0).normalize();
    side.set(-ahead.z, 0, ahead.x);
    origin.set(point.x, floor + 1.5, point.z);
    const reach = direction => { const d = cast(origin, direction, 12); return Number.isFinite(d) ? d : 0; };
    const left = reach(side.clone().negate()), right = reach(side);
    const centre = ceiling(point.x, point.z, floor);
    const leftCeiling = ceiling(point.x - side.x * left * .6, point.z - side.z * left * .6, floor), rightCeiling = ceiling(point.x + side.x * right * .6, point.z + side.z * right * .6, floor);
    uniforms.caveVoidRoute.value[count].set(point.x, point.z, floor, centre);
    uniforms.caveVoidSides.value[count++].set(left, right, leftCeiling, rightCeiling);
    const reachMax = Math.max(left, right);
    bounds.set(Math.min(bounds.x, point.x - reachMax), Math.min(bounds.y, point.z - reachMax), Math.max(bounds.z, point.x + reachMax), Math.max(bounds.w, point.z + reachMax));
  }
  uniforms.caveVoidCount.value = count;
  return count;
}

export const CREVICE_MARGIN = 16;
export const MOUTH_KEEP_RADIUS = 40;
export const SIGHT_HALF_WIDTH = 5, SIGHT_HEIGHT = 6;

const CORRIDOR = `vec4 a = caveVoidRoute[i], b = caveVoidRoute[i + 1], sa = caveVoidSides[i], sb = caveVoidSides[i + 1];
          vec2 ab = b.xy - a.xy, ap = vCaveVoidWorld.xz - a.xy;
          float t = dot(ap, ab) / max(dot(ab, ab), 1e-6);
          if ((i == 0 && t < 0.) || (i + 2 >= caveVoidCount && t > 1.)) continue;
          t = clamp(t, 0., 1.);
          vec2 offset = ap - ab * t;
          float lateral = dot(offset, normalize(vec2(-ab.y, ab.x)));
          vec4 s = mix(sa, sb, t);
          float reach = lateral < 0. ? s.x : s.y, sideCeiling = lateral < 0. ? s.z : s.w, floor = mix(a.z, b.z, t), centre = mix(a.w, b.w, t);
          float u = abs(lateral) / (max(reach, 1e-3) + 1.);
          if (u > 1.) continue;
          float top = u < .6 ? mix(centre, sideCeiling, u / .6) : mix(sideCeiling, floor + 1.5, (u - .6) / .4);`;

export function inCaveCrevice(uniforms, x, z) {
  const b = uniforms.caveVoidBounds.value;
  return x > b.x - CREVICE_MARGIN && z > b.y - CREVICE_MARGIN && x < b.z + CREVICE_MARGIN && z < b.w + CREVICE_MARGIN;
}

function worldVarying(vertexShader) {
  return 'varying vec3 vCaveVoidWorld;\n' + vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      vec4 caveVoidWorld = vec4(transformed, 1.);
      #ifdef USE_BATCHING
        caveVoidWorld = batchingMatrix * caveVoidWorld;
      #endif
      #ifdef USE_INSTANCING
        caveVoidWorld = instanceMatrix * caveVoidWorld;
      #endif
      vCaveVoidWorld = (modelMatrix * caveVoidWorld).xyz;`);
}

// Around the cave the mountain ground's underside lies inside the rock mass, so it shades like a deep crevice instead of sunlit ground.
export function shadeCaveCrevices(material, uniforms) {
  if (material.userData.caveCrevice) return material;
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey, base = key.call(material);
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer); Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = worldVarying(shader.vertexShader);
    shader.fragmentShader = `varying vec3 vCaveVoidWorld;\nuniform vec4 caveVoidRoute[${SAMPLES}];\nuniform vec4 caveVoidSides[${SAMPLES}];\nuniform vec4 caveVoidBounds;\nuniform int caveVoidCount;\n` + shader.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
      if (!gl_FrontFacing && all(greaterThan(vCaveVoidWorld.xz, caveVoidBounds.xy - ${CREVICE_MARGIN}.)) && all(lessThan(vCaveVoidWorld.xz, caveVoidBounds.zw + ${CREVICE_MARGIN}.))) {
        // Inside the hollow itself the ground's underside shows as dark shards over the cave floor, so it is cut away there.
        for (int i = 0; i < ${SAMPLES - 1}; i++) {
          if (i + 1 >= caveVoidCount) break;
          ${CORRIDOR}
          if (vCaveVoidWorld.y > floor - 1. && vCaveVoidWorld.y < top + 1.) discard;
        }
        gl_FragColor.rgb *= .04;
      }`);
  };
  material.customProgramCacheKey = () => (key === Material.prototype.customProgramCacheKey ? base : key.call(material)) + '-cave-crevice';
  material.userData.caveCrevice = true; material.needsUpdate = true;
  return material;
}

export function excludeCaveVoid(material, uniforms) {
  if (material.userData.caveVoid) return material;
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey, base = key.call(material);
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer); Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = worldVarying(shader.vertexShader);
    shader.fragmentShader = `varying vec3 vCaveVoidWorld;\nuniform vec4 caveVoidRoute[${SAMPLES}];\nuniform vec4 caveVoidSides[${SAMPLES}];\nuniform vec4 caveVoidBounds;\nuniform int caveVoidCount;\nuniform float caveVoidInside;\nuniform vec4 caveVoidKeep;\nuniform float caveVoidKeepZ;\nuniform vec4 caveVoidSight;\nuniform vec2 caveVoidSightSize;\n` + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      if (caveVoidInside > .5) {
        vec2 caveKeepOffset = vCaveVoidWorld.xz - caveVoidKeep.xy;
        // The far tiles repeat in every direction and would otherwise rise through the rainforest floor.
        if ((dot(caveKeepOffset, caveVoidKeep.zw) < 0. || vCaveVoidWorld.z > caveVoidKeepZ) && length(caveKeepOffset) > ${MOUTH_KEEP_RADIUS}.) discard;
      }
      if (caveVoidInside > 1.5) {
        float caveEyeSide = dot(cameraPosition.xz - caveVoidSight.xy, caveVoidSight.zw), caveFarSide = dot(vCaveVoidWorld.xz - caveVoidSight.xy, caveVoidSight.zw);
        if (caveEyeSide <= 0. || caveFarSide >= 0.) discard;
        vec3 caveSightHit = mix(cameraPosition, vCaveVoidWorld, caveEyeSide / (caveEyeSide - caveFarSide));
        if (abs(dot(caveSightHit.xz - caveVoidSight.xy, vec2(-caveVoidSight.w, caveVoidSight.z))) > caveVoidSightSize.x || caveSightHit.y > caveVoidSightSize.y) discard;
      }
      float caveVoidMargin = caveVoidInside > .5 ? 25. : 1.;
      if (all(greaterThan(vCaveVoidWorld.xz, caveVoidBounds.xy - caveVoidMargin)) && all(lessThan(vCaveVoidWorld.xz, caveVoidBounds.zw + caveVoidMargin))) for (int i = 0; i < ${SAMPLES - 1}; i++) {
        if (i + 1 >= caveVoidCount) break;
        vec4 a = caveVoidRoute[i], b = caveVoidRoute[i + 1], sa = caveVoidSides[i], sb = caveVoidSides[i + 1];
        vec2 ab = b.xy - a.xy, ap = vCaveVoidWorld.xz - a.xy;
        float t = dot(ap, ab) / max(dot(ab, ab), 1e-6);
        if ((i == 0 && t < 0.) || (i + 2 >= caveVoidCount && t > 1.)) continue;
        t = clamp(t, 0., 1.);
        vec2 offset = ap - ab * t;
        float lateral = dot(offset, normalize(vec2(-ab.y, ab.x)));
        vec4 s = mix(sa, sb, t);
        float reach = lateral < 0. ? s.x : s.y, sideCeiling = lateral < 0. ? s.z : s.w, floor = mix(a.z, b.z, t), centre = mix(a.w, b.w, t);
        // From the cave or the forest the mountain shows only through the mountain mouth, so its terrain over the corridor is an intrusion.
        if (caveVoidInside > .5 && length(offset) < 25. && vCaveVoidWorld.y > floor - 1.) discard;
        float u = abs(lateral) / (max(reach, 1e-3) + 1.);
        if (u > 1.) continue;
        float top = u < .6 ? mix(centre, sideCeiling, u / .6) : mix(sideCeiling, floor + 1.5, (u - .6) / .4);
        if (vCaveVoidWorld.y > floor - 1. && vCaveVoidWorld.y < top + 1.) discard;
      }`);
  };
  material.customProgramCacheKey = () => (key === Material.prototype.customProgramCacheKey ? base : key.call(material)) + '-cave-void';
  material.userData.caveVoid = true; material.needsUpdate = true;
  return material;
}
