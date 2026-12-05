import { MeshStandardMaterial, DoubleSide, Matrix4, Vector3 } from 'three';

export const CAVE_TEXTURE_SETS = ['rock_face_03', 'rock_surface', 'rock_face_04', 'rock_ground_02'];
export const CAVE_REPEAT_METRES = 1.8;

const uniforms = /* glsl */`
varying vec3 vCavePosition;
varying vec3 vCaveNormal;
varying float vCaveRoute;
varying float vCaveWallOnly;
varying float vCaveGranite;
uniform float caveRepeat;
uniform float caveNormalStrength;
uniform float caveRouteLength;
uniform float caveViewerBrightness;
uniform float caveViewerDepth;
uniform vec3 caveMouthOutward[2];
uniform float caveGroundEnabled;
uniform float caveGroundMetres;
uniform float caveGroundReflectance;
uniform mat4 caveGroundWorldToLocal;
uniform sampler2D caveMountainGround;
uniform sampler2D caveColor0;
uniform sampler2D caveColor1;
uniform sampler2D caveColor2;
uniform sampler2D caveColor3;
uniform sampler2D caveNormal0;
uniform sampler2D caveNormal1;
uniform sampler2D caveNormal2;
uniform sampler2D caveNormal3;
uniform sampler2D caveRough0;
uniform sampler2D caveRough1;
uniform sampler2D caveRough2;
uniform sampler2D caveRough3;
`;

export const CAVE_TRIPLANAR_GLSL = /* glsl */`
vec3 caveSigns(vec3 n) { return step(vec3(0.0), n) * 2.0 - 1.0; }
vec3 caveGranitePosition(vec3 p) { return p * 0.231 + vec3(7.13, -3.71, 11.29); }
vec3 caveWeights(vec3 n) {
  // Weighted by the smooth normal only: per-facet weights switch projection at every triangle edge and stair-step the scan.
  vec3 w = pow(abs(n), vec3(8.0));
  return w / max(dot(w, vec3(1.0)), 0.0001);
}
vec3 caveSample(sampler2D map, vec3 p, vec3 n) {
  vec3 s = caveSigns(n), w = caveWeights(n);
  return texture2D(map, vec2(-p.z * s.x, p.y)).rgb * w.x
       + texture2D(map, vec2(p.x, -p.z * s.y)).rgb * w.y
       + texture2D(map, vec2(p.x * s.z, p.y)).rgb * w.z;
}
vec3 caveMappedNormal(sampler2D map, vec3 p, vec3 n) {
  vec3 s = caveSigns(n), w = caveWeights(n);
  vec3 x = texture2D(map, vec2(-p.z * s.x, p.y)).xyz * 2.0 - 1.0;
  vec3 y = texture2D(map, vec2(p.x, -p.z * s.y)).xyz * 2.0 - 1.0;
  vec3 z = texture2D(map, vec2(p.x * s.z, p.y)).xyz * 2.0 - 1.0;
  x.xy *= caveNormalStrength; y.xy *= caveNormalStrength; z.xy *= caveNormalStrength;
  // Whiteout in each signed projection basis: a flat map reproduces n exactly.
  vec3 nx = normalize(vec3(x.z * n.x, x.y + n.y, -x.x * s.x + n.z));
  vec3 ny = normalize(vec3(y.x + n.x, y.z * n.y, -y.y * s.y + n.z));
  vec3 nz = normalize(vec3(z.x * s.z + n.x, z.y + n.y, z.z * n.z));
  return normalize(nx * w.x + ny * w.y + nz * w.z);
}
`;

export function caveBlendWeights(t, normalY) {
  const smooth = (a, b, x) => { const q = Math.max(0, Math.min(1, (x - a) / (b - a))); return q * q * (3 - 2 * q); };
  const interior = smooth(.04, .28, t), mountain = smooth(.72, .96, t), floor = smooth(.45, .78, normalY);
  return [(1 - interior) * (1 - floor), (interior - mountain) * (1 - floor), mountain * (1 - floor), floor];
}

export function caveDepthOcclusion(depth) {
  if (!Number.isFinite(depth)) throw new RangeError('Invalid cave depth');
  const t = Math.max(0, depth);
  return t < 4 ? 1 - .5 * t / 4 : .5 - .17 * Math.min(1, (t - 4) / 6);
}

export function setMountainFloorGround(material, { texture, worldToLocal, metres, reflectance = .35 }) {
  if (!material?.userData?.mountainFloor || !texture?.isTexture || !worldToLocal?.isMatrix4 || !Number.isFinite(metres) || metres <= 0 || !Number.isFinite(reflectance) || reflectance < 0) throw new TypeError('Mountain floor fade requires photographed ground and its coordinate frame');
  const uniforms = material.userData.mountainFloor;
  uniforms.caveMountainGround.value = texture; uniforms.caveGroundWorldToLocal.value.copy(worldToLocal);
  uniforms.caveGroundMetres.value = metres; uniforms.caveGroundReflectance.value = reflectance; uniforms.caveGroundEnabled.value = 1;
}

export function createCaveMaterial(sets, { repeatMetres = CAVE_REPEAT_METRES, normalStrength = .65, routeLength = 105.37 } = {}) {
  if (!Number.isFinite(repeatMetres) || repeatMetres <= 0 || !Number.isFinite(normalStrength) || normalStrength < 0 || !Number.isFinite(routeLength) || routeLength <= 0) {
    throw new RangeError('Invalid cave texture scale or normal strength');
  }
  if (!Array.isArray(sets) || sets.length !== 4 || sets.some(s => !s?.color || !s?.normal || !s?.roughness)) {
    throw new TypeError('Cave material requires four complete photographed PBR sets');
  }
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: DoubleSide });
  material.name = 'Photographed cave triplanar';
  material.defaultAttributeValues = { ...material.defaultAttributeValues, caveWallOnly: [0], caveGranite: [0], caveShade: [1] };
  const viewerBrightness = { value: 1 };
  material.userData.viewerBrightness = viewerBrightness;
  const viewerDepth = material.userData.viewerDepth = { value: 0 };
  const mouthOutward = material.userData.mouthOutward = { value: [new Vector3(), new Vector3()] };
  const mountainFloor = material.userData.mountainFloor = {
    caveGroundEnabled: { value: 0 }, caveGroundMetres: { value: 1 }, caveGroundReflectance: { value: .35 },
    caveGroundWorldToLocal: { value: new Matrix4() }, caveMountainGround: { value: sets[3].color }
  };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, mountainFloor);
    shader.uniforms.caveRepeat = { value: repeatMetres };
    shader.uniforms.caveNormalStrength = { value: normalStrength };
    shader.uniforms.caveRouteLength = { value: routeLength };
    shader.uniforms.caveViewerBrightness = viewerBrightness;
    shader.uniforms.caveViewerDepth = viewerDepth;
    shader.uniforms.caveMouthOutward = mouthOutward;
    sets.forEach((set, i) => {
      for (const [name, key] of [['Color', 'color'], ['Normal', 'normal'], ['Rough', 'roughness']]) {
        shader.uniforms['cave' + name + i] = { value: set[key] };
      }
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float caveShade;\nvarying float vCaveShade;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvCaveShade = caveShade;')
      .replace('#include <common>', '#include <common>\nattribute float caveRoute;\nattribute float caveWallOnly;\nattribute float caveGranite;\nvarying vec3 vCavePosition;\nvarying vec3 vCaveNormal;\nvarying float vCaveRoute;\nvarying float vCaveWallOnly;\nvarying float vCaveGranite;')
      .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\nvCaveNormal = inverseTransformDirection(transformedNormal, viewMatrix);')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvCavePosition = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvCaveRoute = caveRoute;\nvCaveWallOnly = caveWallOnly;\nvCaveGranite = caveGranite;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vCaveShade;')
      .replace('#include <common>', '#include <common>\n' + uniforms + CAVE_TRIPLANAR_GLSL)
      .replace('#include <map_fragment>', /* glsl */`
        vec3 caveN = normalize(vCaveNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 caveP = vCavePosition / caveRepeat;
        float caveInterior = smoothstep(0.04, 0.28, vCaveRoute);
        float caveMountain = smoothstep(0.72, 0.96, vCaveRoute);
        float caveFloor = smoothstep(0.45, 0.78, caveN.y) * (1.0 - vCaveWallOnly) * (gl_FrontFacing ? 1.0 : 0.0);
        vec4 caveMix = vec4(1.0 - caveInterior, caveInterior - caveMountain, caveMountain, 0.0);
        caveMix *= 1.0 - caveFloor; caveMix.w = caveFloor;
        if (vCaveGranite > 0.5) caveMix = vec4(0.0, 0.0, 1.0, 0.0);
        vec3 caveAlbedo = vec3(0.0);
        if (caveMix.x > 0.0001) caveAlbedo += caveSample(caveColor0, caveP, caveN) * caveMix.x;
        if (caveMix.y > 0.0001) caveAlbedo += caveSample(caveColor1, caveP, caveN) * caveMix.y;
        if (caveMix.z > 0.0001) {
          vec3 graniteFine = caveSample(caveColor2, caveP, caveN);
          if (vCaveGranite > 0.5) {
            vec3 graniteMacro = caveSample(caveColor2, caveGranitePosition(caveP), caveN);
            graniteFine = mix(graniteFine, graniteMacro, 0.62 * vCaveGranite);
          }
          caveAlbedo += graniteFine * caveMix.z;
        }
        if (caveMix.w > 0.0001) caveAlbedo += caveSample(caveColor3, caveP, caveN) * caveMix.w;
        // The last metres of tunnel take on the grey of the mountain cliff they open into.
        float caveGrey = max(vCaveGranite, smoothstep(0.86, 0.99, vCaveRoute) * (1.0 - caveFloor));
        caveAlbedo = mix(caveAlbedo, vec3(dot(caveAlbedo, vec3(0.2126, 0.7152, 0.0722))), caveGrey);
        diffuseColor.rgb *= caveAlbedo;
      `)
      .replace('#include <color_fragment>', /* glsl */`
        #ifdef USE_COLOR
          vec3 macroTint = clamp(vColor.rgb, vec3(0.3), vec3(0.85));
          macroTint = mix(macroTint, vec3(dot(macroTint, vec3(0.2126, 0.7152, 0.0722))), vCaveGranite);
          // The mouth outcrops are scans enlarged many times, so their vertex tint lands in metre-wide blocks; keep it faint there.
          diffuseColor.rgb *= mix(vec3(0.7), macroTint, 0.45 * (1.0 - 0.85 * vCaveWallOnly));
        #endif
        float caveGroundFade = caveGroundEnabled * caveFloor * smoothstep(caveRouteLength - 1.0, caveRouteLength, vCaveRoute * caveRouteLength);
        if (caveGroundFade > 0.0001) {
          vec3 groundPoint = (caveGroundWorldToLocal * vec4(vCavePosition, 1.0)).xyz / caveGroundMetres;
          vec3 groundAlbedo = texture2D(caveMountainGround, vec2(groundPoint.x, -groundPoint.z)).rgb * caveGroundReflectance;
          diffuseColor.rgb = mix(diffuseColor.rgb, groundAlbedo, caveGroundFade);
        }
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */`
        float roughnessFactor = 0.0;
        if (caveMix.x > 0.0001) roughnessFactor += caveSample(caveRough0, caveP, caveN).r * caveMix.x;
        if (caveMix.y > 0.0001) roughnessFactor += caveSample(caveRough1, caveP, caveN).r * caveMix.y;
        if (caveMix.z > 0.0001) {
          float graniteRough = caveSample(caveRough2, caveP, caveN).r;
          if (vCaveGranite > 0.5) graniteRough = mix(graniteRough, caveSample(caveRough2, caveGranitePosition(caveP), caveN).r, 0.62);
          roughnessFactor += graniteRough * caveMix.z;
        }
        if (caveMix.w > 0.0001) roughnessFactor += caveSample(caveRough3, caveP, caveN).r * caveMix.w;
        roughnessFactor *= roughness;
        // Loose gravel stays matte so the floor doesn't mirror the sky at grazing angles.
        roughnessFactor = clamp(roughnessFactor, mix(0.35, 0.8, caveMix.w), 1.0);
      `)
      .replace('#include <normal_fragment_maps>', /* glsl */`
        vec3 caveWorldNormal = vec3(0.0);
        if (caveMix.x > 0.0001) caveWorldNormal += caveMappedNormal(caveNormal0, caveP, caveN) * caveMix.x;
        if (caveMix.y > 0.0001) caveWorldNormal += caveMappedNormal(caveNormal1, caveP, caveN) * caveMix.y;
        if (caveMix.z > 0.0001) {
          vec3 graniteNormal = caveMappedNormal(caveNormal2, caveP, caveN);
          if (vCaveGranite > 0.5) graniteNormal = normalize(mix(graniteNormal, caveMappedNormal(caveNormal2, caveGranitePosition(caveP), caveN), 0.62));
          caveWorldNormal += graniteNormal * caveMix.z;
        }
        if (caveMix.w > 0.0001) caveWorldNormal += caveMappedNormal(caveNormal3, caveP, caveN) * caveMix.w;
        caveWorldNormal = normalize(caveWorldNormal);
        normal = normalize(mat3(viewMatrix) * caveWorldNormal);
      `)
      .replace('#include <opaque_fragment>', /* glsl */`
        float caveDepth = min(vCaveRoute, 1.0 - vCaveRoute) * caveRouteLength;
        float caveOcclusion = caveDepth < 4.0 ? 1.0 - 0.5 * max(0.0, caveDepth) / 4.0 : 0.5 - 0.17 * clamp((caveDepth - 4.0) / 6.0, 0.0, 1.0);
        // A mouth scan's underside past the lip is the hollow's roof, so it darkens with depth like the cave rather than holding one flat level.
        float caveRoof = gl_FrontFacing ? 0.0 : smoothstep(1.0, 4.0, caveDepth);
        caveOcclusion = mix(caveOcclusion, 1.0, vCaveWallOnly * (1.0 - caveRoof));
        // From outside, the shell's outer face is sunlit rock, not the shaded interior.
        float caveExterior = gl_FrontFacing ? 0.0 : (1.0 - step(0.5, caveViewerDepth)) * (1.0 - vCaveWallOnly);
        // The entrance scan's baked shade under its lip is kept as shading, never as a black cut-out.
        float caveInteriorLight = min(1.0, caveOcclusion / max(0.25, caveViewerBrightness)) * max(vCaveShade, 0.45);
        // Daylight fades past the viewer until their eyes adapt deeper in, but the tunnel ahead never drops to black.
        float caveReach = mix(0.4, 1.0, exp(-max(0.0, caveDepth - caveViewerDepth - 4.0) / 8.0));
        // Seen from outside, the hollow dims with depth so the mouth reads as a way in, yet its rock stays visible rather than a black cut-out.
        caveReach = mix(mix(0.35, 1.0, exp(-max(0.0, caveDepth - 1.0) / 4.0)), caveReach, smoothstep(0.0, 3.0, caveViewerDepth));
        caveInteriorLight *= mix(caveReach, 1.0, smoothstep(8.0, 30.0, caveViewerDepth));
        // Seen from inside, the back of the forest mouth scan is the hidden inner face of its lip, which the sky cannot reach, so it reads dark against the opening.
        caveInteriorLight *= gl_FrontFacing || vCaveRoute > 0.5 ? 1.0 : mix(1.0, 0.4, vCaveWallOnly * step(0.5, caveViewerDepth));
        outgoingLight *= mix(caveInteriorLight, 1.0, caveExterior);
        // Past the mouth the rock is lit by light bounced off rock, not by the open sky, so the sky's tint fades out.
        vec3 caveLightColour = outgoingLight / max(diffuseColor.rgb, vec3(0.02));
        vec3 caveBounced = diffuseColor.rgb * dot(caveLightColour, vec3(0.2126, 0.7152, 0.0722)) * vec3(1.04, 1.0, 0.93);
        outgoingLight = mix(outgoingLight, caveBounced, 0.85 * smoothstep(0.0, 3.0, caveDepth) * (1.0 - caveExterior) * (1.0 - vCaveWallOnly));
        // Daylight bounced off the sunlit ground outside a mouth lights the hollow's roof, which faces away from sun and sky, so its relief still reads.
        vec3 caveBounceFrom = normalize((vCaveRoute > 0.5 ? caveMouthOutward[1] : caveMouthOutward[0]) - vec3(0.0, 0.75, 0.0));
        float caveBounceLight = max(0.0, dot(caveWorldNormal, caveBounceFrom)) * exp(-max(0.0, caveDepth - 1.0) / 7.0) * smoothstep(0.0, 1.5, caveDepth) * (1.0 - caveExterior);
        outgoingLight += diffuseColor.rgb * vec3(0.55, 0.52, 0.47) * caveBounceLight * mix(caveReach, 1.0, smoothstep(8.0, 30.0, caveViewerDepth));
        #include <opaque_fragment>
      `);
  };
  material.customProgramCacheKey = () => 'cave-triplanar-mountain-floor-fade';
  return material;
}
