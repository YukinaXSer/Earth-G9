import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { Habitat } from './habitat.js';
import { Wildlife } from './wildlife.js';
import { createRiverWater } from './river-water.js';
import { TERRAIN } from './ground-relief.js';
import { colliderContains, createColliderIndex } from './captured-collisions.js';
import { DEFAULT_FOV, setFov, scaleView, bindLookControls } from './view-controls.js';
import { ENTRANCE_YAW } from './wayfinding.js';
import { SPECIES, PLANT_SITES, VIEWPOINTS, START, BOUNDS, distanceToTrail, isWalkableGround, groundHeight, riverX, RIVER_LEVEL } from './data.js';
const CAVE_FILL = 3;

function seededRandom(seed = 2718) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

export class Rainforest {
  constructor(container, onUpdate, onLoading) {
    this.container = container;
    this.onUpdate = onUpdate;
    this.onLoading = onLoading;
    this.initializing = true;
    this.loadingManager = new THREE.LoadingManager();
    this.loadingManager.onStart = this.loadingManager.onProgress = (url, loaded, total) => onLoading?.({ phase: 'download', loaded, total });
    this.random = seededRandom();
    this.keys = new Set();
    this.position = new THREE.Vector3(START.x, 0, START.z);
    this.yaw = ENTRANCE_YAW;
    this.pitch = 0.035;
    this.active = false;
    this.paused = false;
    this.rainy = false;
    this.moisture = 0;
    this.elapsed = 0;
    this.colliders = [];
    this.markers = [];
    this.seedlings = new Map();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#496c59');
    this.scene.fog = new THREE.FogExp2('#8ca18c', 0.0045);
    this.camera = new THREE.PerspectiveCamera(DEFAULT_FOV, innerWidth / innerHeight, 0.1, 220);
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    const gl = this.renderer.getContext();
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : '';
    const preference = new URLSearchParams(location.search).get('quality');
    this.lowDetail = preference === 'low' || (preference !== 'high' && (/swiftshader|llvmpipe|software/i.test(gpu) || innerWidth < 700));
    this.renderer.setSize(innerWidth, innerHeight);
    this.pixelRatio = () => this.lowDetail ? Math.min(0.8, Math.sqrt(600000 / (innerWidth * innerHeight))) : Math.min(devicePixelRatio, 1.4);
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.renderer.shadowMap.enabled = !this.lowDetail;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);
    this.canvas = this.renderer.domElement;
    this.canvas.setAttribute('aria-label', '雨林场景：使用 WASD 移动，拖动环顾，滚轮或双指缩放视野');
    this.canvas.tabIndex = 0;
    this.makeMaterials();
    this.makeLighting();
    this.makeTerrain();
    this.habitat = new Habitat(this);
    this.wildlife = new Wildlife(this);
    this.ready = this.loadHabitat();
    this.makeParticles();
    this.setupControls();
    this.clock = new THREE.Clock();
    this.animate();
  }

  rand(a, b) { return a + this.random() * (b - a); }

  makeMaterials() {
    this.textureLoads = [];
    const loader = new THREE.TextureLoader(this.loadingManager);
    const texture = (name, color = false) => {
      let resolve, reject;
      this.textureLoads.push(new Promise((yes, no) => { resolve = yes; reject = no; }));
      const map = loader.load('/textures/' + name, resolve, undefined, reject);
      if (color) map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.repeat.set(TERRAIN.width / 8, TERRAIN.depth / 8);
      map.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
      return map;
    };
    this.floorMap = texture('wet-floor.jpg', true);
    this.floorNormal = texture('wet-floor-normal.jpg');
    this.floorRoughness = texture('forest-litter-roughness.jpg');
    this.waterNormals = texture('water-normals.jpg');
    this.waterNormals.repeat.set(1, 1);
  }

  async loadHabitat() {
    await Promise.all([this.habitat.load(), this.wildlife.load(), this.environmentReady, ...this.textureLoads]);
    this.onLoading?.({ phase: 'compose' });
    await new Promise(resolve => setTimeout(resolve, 0));
    this.habitat.compose();
    this.habitat.flush();
    this.makeLandmarks();
    this.colliderIndex = createColliderIndex(this.colliders ?? []);
    this.makeGroundShadows();
    this.habitat.updateVisibility(this.position);
    this.onLoading?.({ phase: 'prepare' });
    await this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);
    this.initializing = false;
    this.wildlife.startAdditional?.();
    this.scheduleCave?.();
  }

  scheduleCave(start = () => import('./cave/cave-link.js').then(({ streamCave }) => streamCave(this))) {
    requestAnimationFrame(() => {
      const idle = window.requestIdleCallback ?? (callback => setTimeout(callback, 1));
      idle(() => Promise.resolve().then(start).catch(error => console.error('Cave initialization failed:', error)), { timeout: 1500 });
    });
  }

  makeLighting() {
    this.hemisphere = new THREE.HemisphereLight('#b8cda4', '#65503b', this.lowDetail ? 1.35 : .85);
    this.scene.add(this.hemisphere);
    if (this.lowDetail) { this.ambient = new THREE.AmbientLight('#dbe2d3', 1.1); this.scene.add(this.ambient); }
    this.sun = new THREE.DirectionalLight('#fff0ce', 3);
    this.sun.position.set(-24, 30, 12);
    this.sunOffset = this.sun.position.clone();
    this.sun.castShadow = !this.lowDetail;
    Object.assign(this.sun.shadow.camera, { left: -50, right: 50, top: 55, bottom: -70, near: 1, far: 150 });
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.bias = -0.001;
    this.scene.add(this.sun, this.sun.target);
    this.mouthLights = Array.from({ length: 2 }, () => {
      const light = new THREE.SpotLight('#ffffff', 0, 24, .85, .8, 1.5);
      light.position.set(10000, 10000, 10000); this.scene.add(light, light.target); return light;
    });
    const hdrLoader = new HDRLoader(this.loadingManager);
    this.environmentReady = Promise.all([
      hdrLoader.loadAsync('/textures/rainforest-light.hdr'),
      hdrLoader.loadAsync('/textures/overcast-sky.hdr'),
      hdrLoader.loadAsync('/textures/sunny-sky.hdr'),
    ]).then(([hdr, sky, sunnySky]) => {
      this.waterMaterial.uniforms.environmentSampler.value = hdr;
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      this.scene.environment = hdr; this.scene.environmentIntensity = this.rainy ? .45 : .85;
      sky.mapping = THREE.EquirectangularReflectionMapping;
      sunnySky.mapping = THREE.EquirectangularReflectionMapping;
      this.rainySky = sky; this.sunnySky = sunnySky;
      this.updateSky();
    });
    const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 256;
    const ctx = canvas.getContext('2d');
    const beam = ctx.createLinearGradient(0, 0, 64, 0);
    beam.addColorStop(0, '#ffffff00'); beam.addColorStop(0.45, '#ffffff'); beam.addColorStop(1, '#ffffff00');
    ctx.fillStyle = beam; ctx.fillRect(0, 0, 64, 256);
    ctx.globalCompositeOperation = 'destination-in';
    const fade = ctx.createLinearGradient(0, 0, 0, 256);
    fade.addColorStop(0, '#ffffff00'); fade.addColorStop(0.4, '#ffffffff'); fade.addColorStop(1, '#ffffff00');
    ctx.fillStyle = fade; ctx.fillRect(0, 0, 64, 256);
    const rayMaterial = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), color: '#f7edcc', transparent: true, opacity: 0.13, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    this.sunRays = new THREE.Group();
    this.sunRays.visible = !this.lowDetail;
    for (let i = 0; i < (this.lowDetail ? 5 : 9); i++) {
      const ray = new THREE.Mesh(new THREE.PlaneGeometry(this.rand(1.2, 2.8), 32), rayMaterial);
      ray.position.set(this.rand(-9, 14), 10, this.rand(-50, 26));
      ray.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.sun.position.clone().normalize());
      ray.rotateY(.15);
      this.sunRays.add(ray);
    }
    this.scene.add(this.sunRays);
  }

  makeTerrain() {
    const step = TERRAIN.step;
    const geometry = new THREE.PlaneGeometry(TERRAIN.width, TERRAIN.depth, TERRAIN.width / step, TERRAIN.depth / step);
    geometry.rotateX(-Math.PI / 2);
    const positions = geometry.attributes.position;
    const colors = [];
    const forest = new THREE.Color('#ded2b6'), path = new THREE.Color('#b69c76'), colorRandom = seededRandom(61491);
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i), z = positions.getZ(i) + TERRAIN.centerZ;
      positions.setZ(i, z); positions.setY(i, groundHeight(x, z));
      const mix = Math.max(0, 1 - distanceToTrail(x, z) / 2.4);
      const color = forest.clone().lerp(path, mix).multiplyScalar(.9 + colorRandom() * .15);
      colors.push(color.r, color.g, color.b);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); geometry.computeVertexNormals();
    this.ground = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: this.floorMap, normalMap: this.floorNormal, roughnessMap: this.floorRoughness, normalScale: new THREE.Vector2(1.2, 1.2), vertexColors: true, roughness: .9, envMapIntensity: .22 }));
    this.ground.receiveShadow = true; this.scene.add(this.ground);
    const vertices = [], indices = [], waterUvs = [], depths = [], segments = Math.ceil(TERRAIN.depth / 1.7), across = 20;
    for (let i = 0; i <= segments; i++) {
      const z = TERRAIN.centerZ + TERRAIN.depth / 2 - i / segments * TERRAIN.depth;
      for (let column = 0; column <= across; column++) {
        const x = riverX(z) + (column / across - .5) * 20;
        vertices.push(x, RIVER_LEVEL, z); waterUvs.push(column / across, z);
        depths.push(RIVER_LEVEL - groundHeight(x, z));
        if (i < segments && column < across) {
          const j = i * (across + 1) + column;
          indices.push(j, j + 1, j + across + 1, j + 1, j + across + 2, j + across + 1);
        }
      }
    }
    const waterGeometry = new THREE.BufferGeometry();
    waterGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    waterGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(waterUvs, 2));
    waterGeometry.setAttribute('waterDepth', new THREE.Float32BufferAttribute(depths, 1));
    waterGeometry.setIndex(indices); waterGeometry.computeVertexNormals();
    this.water = createRiverWater(waterGeometry, this.waterNormals, this.lowDetail, render => this.habitat.renderWaterReflection(render));
    this.waterMaterial = this.water.material;
    this.scene.add(this.water);
  }

  makeGroundShadows() {
    const canvas = document.createElement('canvas'), size = 2048; canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#d9d9d9'; ctx.fillRect(0, 0, size, size);
    const random = seededRandom(42);
    const shade = (x, z, radius, opacity) => {
      const px = (x + TERRAIN.width / 2) / TERRAIN.width * size;
      const py = (z - TERRAIN.centerZ + TERRAIN.depth / 2) / TERRAIN.depth * size, r = radius / TERRAIN.width * size;
      const gradient = ctx.createRadialGradient(px, py, 0, px, py, r);
      gradient.addColorStop(0, `rgba(5,12,7,${opacity})`); gradient.addColorStop(1, 'rgba(5,12,7,0)');
      ctx.fillStyle = gradient; ctx.fillRect(px - r, py - r, r * 2, r * 2);
    };
    for (const tree of [...this.colliders, ...this.habitat.groundOccluders]) {
      if (tree.collisionOnly) continue;
      shade(tree.x, tree.z, (tree.shadeRadius ?? tree.radius) * 3 + 0.7, 0.85);
      for (let i = 0; i < 8; i++) shade(tree.x + 4 + (random() - 0.5) * 12, tree.z - 6 + (random() - 0.5) * 14, 2 + random() * 4, 0.24);
    }
    const shadow = new THREE.CanvasTexture(canvas);
    this.ground.material.onBeforeCompile = shader => {
      shader.uniforms.forestShade = { value: shadow };
      shader.vertexShader = 'varying vec2 vForestUv; varying vec3 vForestGround;\n' + shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvForestUv = uv; vForestGround = position;');
      shader.fragmentShader = 'uniform sampler2D forestShade; varying vec2 vForestUv; varying vec3 vForestGround;\n' + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        float riverDistance = abs(vForestGround.x - (24. + sin(vForestGround.z * .036) * 8.));
        float shoreWetness = (1. - smoothstep(10., 12., riverDistance)) * (1. - smoothstep(.02, .48, vForestGround.y - (${RIVER_LEVEL})));
        diffuseColor.rgb *= mix(vec3(1.), vec3(.62, .58, .48), shoreWetness);
        float submerged = shoreWetness * smoothstep(0., .18, (${RIVER_LEVEL}) - vForestGround.y);
        float bedLuminance = dot(diffuseColor.rgb, vec3(.2126, .7152, .0722));
        vec3 saturatedBed = max(vec3(0.), mix(vec3(bedLuminance), diffuseColor.rgb, 1.2));
        diffuseColor.rgb = mix(diffuseColor.rgb, saturatedBed * vec3(.48, .56, .38), submerged);
        float forestOcclusion = clamp(texture2D(forestShade, vForestUv).r, 0.55, 1.0);
        diffuseColor.rgb *= forestOcclusion;`).replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, clamp(roughnessFactor * .85, .62, .85), shoreWetness);\nroughnessFactor = mix(roughnessFactor, .98, submerged);')
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.indirectSpecular *= forestOcclusion * mix(1., .08, submerged);
        reflectedLight.directSpecular *= mix(1., .08, submerged);
        ${this.lowDetail ? 'reflectedLight.directSpecular *= forestOcclusion;' : ''}`);
    };
  }

  makeLandmarks() {
    for (const point of SPECIES.filter(s => ['fern', 'flower'].includes(s.id))) this.colliders.push({ x: point.x, z: point.z, radius: 1.1 });
    for (const point of [...SPECIES, ...PLANT_SITES, ...VIEWPOINTS]) {
      const isSeed = point.id.startsWith('seed');
      const group = new THREE.Group();
      group.position.set(point.x, groundHeight(point.x, point.z), point.z);
      const ring = new THREE.Mesh(new THREE.RingGeometry(isSeed ? 0.55 : 0.8, isSeed ? 0.61 : 0.85, 40), new THREE.MeshBasicMaterial({ color: isSeed ? '#e4ca86' : '#def1bb', transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06; group.add(ring);
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(isSeed ? 0.12 : 0.17), new THREE.MeshBasicMaterial({ color: isSeed ? '#edd59b' : '#e9ffcd', transparent: true, opacity: 0.9 }));
      gem.position.y = isSeed ? 0.8 : 2.4; group.add(gem);
      this.scene.add(group); this.markers.push({ id: point.id, group, gem, ring, isSeed });
      if (isSeed) {
        const seedling = this.habitat.seedling();
        seedling.position.copy(group.position);
        seedling.visible = false; this.seedlings.set(point.id, seedling); this.scene.add(seedling);
      }
    }
  }

  makeParticles() {
    const points = [];
    for (let i = 0; i < 150; i++) points.push(this.rand(-45, 45), this.rand(0.7, 14), this.rand(-110, 50));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    this.motes = new THREE.Points(g, new THREE.PointsMaterial({ color: '#f6e9a6', size: 0.065, transparent: true, opacity: 0.7 })); this.scene.add(this.motes);
    const drops = [];
    for (let i = 0; i < 1800; i++) {
      const x = this.rand(-22, 22), y = this.rand(0, 24), z = this.rand(-22, 22);
      drops.push(x, y, z, x - 0.03, y - 0.5, z);
    }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(drops, 3));
    this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: '#c4d9ce', transparent: true, opacity: 0.3 }));
    this.rain.visible = false; this.scene.add(this.rain);
  }

  setupControls() {
    window.addEventListener('resize', () => {
      this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); this.renderer.setPixelRatio(this.pixelRatio()); this.renderer.setSize(innerWidth, innerHeight);
    });
    window.addEventListener('keydown', event => {
      if (!this.active || this.paused || event.ctrlKey || event.metaKey || event.altKey || event.target.isContentEditable || event.target.closest?.('input,textarea,select')) return;
      if (event.target.closest?.('button') && event.code === 'Space') return;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)) {
        event.preventDefault(); this.keys.add(event.code); return;
      }
      if (['KeyE', 'KeyM', 'KeyJ', 'KeyP', 'Escape', 'Tab'].includes(event.code)) return;
      const factor = { '+': .85, '=': .85, '-': 1 / .85 }[event.key];
      if (factor) { event.preventDefault(); this.zoomView(factor); return; }
      if (event.key === '0') { event.preventDefault(); this.resetZoom(); return; }
      this.keys.add(event.code);
    });
    window.addEventListener('keyup', event => this.keys.delete(event.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.cancelLook(); this.touchMove = null; });
    this.cancelLook = bindLookControls(this.canvas, this);
    this.canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); this.onUpdate?.({ error: '画面暂时中断，请刷新页面恢复；已记录的探索进度不会丢失。' }); });
  }

  zoomView(factor) {
    if (this.active && !this.paused && !this.contextFailed) scaleView(this.camera, factor);
  }

  resetZoom() {
    if (this.active && !this.paused && !this.contextFailed) setFov(this.camera, DEFAULT_FOV);
  }

  setProgress(progress) {
    for (const marker of this.markers) {
      const done = marker.isSeed ? progress.planted.includes(marker.id) : progress.discovered.includes(marker.id);
      marker.gem.visible = !done; marker.ring.material.opacity = done ? 0.12 : 0.65;
    }
    for (const [id, mesh] of this.seedlings) mesh.visible = progress.planted.includes(id);
  }

  updateSky() {
    const sky = this.rainy ? this.rainySky : this.sunnySky;
    if (sky) this.scene.background = sky;
    else if (this.scene.background.isColor) this.scene.background.copy(this.scene.fog.color);
    this.scene.backgroundIntensity = this.rainy ? .45 : 1;
    this.scene.backgroundRotation.y = this.rainy ? 1.7 : -2.083;
  }

  setWeather(rainy) {
    this.rainy = rainy; this.rain.visible = rainy;
    if (rainy) this.moisture = 1;
    this.scene.fog.color.set(rainy ? '#65776d' : '#8ca18c');
    this.scene.fog.density = (rainy ? .007 : .0045) + this.moisture * .006;
    this.updateSky();
    this.scene.environmentIntensity = rainy ? .45 : .85;
    this.sun.intensity = rainy ? .75 : 3;
    this.sunRays.visible = !rainy && !this.lowDetail;
    this.waterMaterial.uniforms.fogColor.value.copy(this.scene.fog.color);
    this.waterMaterial.uniforms.rain.value = Number(rainy);
    this.waterMaterial.uniforms.sunColor?.value.set(rainy ? '#8eaa99' : '#fff0ce');
    if (this.waterMaterial.uniforms.reflectionGain) this.waterMaterial.uniforms.reflectionGain.value = rainy ? .45 : .85;
    this.ground.material.roughness = rainy ? .55 : .9;
    this.ground.material.envMapIntensity = rainy ? .4 : .22;
    this.ground.material.color.set(rainy ? '#a1aaa0' : '#ffffff');
    this.habitat.setWet(rainy);
  }

  travelTo(point) {
    const landmark = this.colliders.find(c => !c.parts && !c.collisionOnly && Math.hypot(point.x - c.x, point.z - c.z) < c.radius && c.radius > 1.5);
    const distance = Math.min(5, Math.max(4, (landmark?.radius ?? 0) * 2.7));
    this.position.set(point.x, 0, Math.min(BOUNDS.maxZ, point.z + distance)); this.yaw = 0; this.pitch = landmark ? 0.16 : -0.02;
    this.recoverPosition();
    this.notifyPosition();
  }

  resetPosition() { this.position.set(START.x, 0, START.z); this.yaw = ENTRANCE_YAW; this.pitch = 0.035; this.notifyPosition(); }

  addCollider(collider) {
    this.colliders.push(collider);
    this.colliderIndex = createColliderIndex(this.colliders);
    this.recoverPosition();
  }

  recoverPosition() {
    const free = (x, z) => {
      const floor = groundHeight(x, z);
      return x >= BOUNDS.minX && x <= BOUNDS.maxX && z >= BOUNDS.minZ && z <= BOUNDS.maxZ && isWalkableGround(x, z) && !(this.colliderIndex?.query(x, z) ?? this.colliders).some(c => colliderContains(c, x, z, .4, floor));
    };
    if (free(this.position.x, this.position.z)) return;
    for (let radius = .5; radius <= 12; radius += .5) for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 12) {
      const x = this.position.x + Math.sin(angle) * radius, z = this.position.z + Math.cos(angle) * radius;
      if (!free(x, z)) continue;
      this.position.set(x, 0, z); return;
    }
    this.resetPosition();
  }

  notifyPosition() { this.onUpdate?.({ x: this.position.x, z: this.position.z, yaw: this.yaw, pitch: this.pitch, moving: false }); }

  groundHeight(x, z) { return this.worldLink?.groundHeight(x, z) ?? groundHeight(x, z); }

  canMove(fromX, fromZ, x, z) {
    const linked = this.worldLink?.canMove(fromX, fromZ, x, z);
    if (linked != null) return linked;
    if (x < BOUNDS.minX || x > BOUNDS.maxX || z < BOUNDS.minZ || z > BOUNDS.maxZ) return false;
    const floor = groundHeight(x, z);
    return isWalkableGround(x, z) && !this.colliderIndex.query(x, z).some(c => colliderContains(c, x, z, .4, floor));
  }

  movePlayer(dt, forward, side) {
    const length = Math.max(1, Math.hypot(forward, side));
    const speed = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 8 : 4.3) * dt / length;
    const steps = Math.max(Math.ceil(dt / 0.035), Math.ceil(speed * Math.hypot(forward, side) / 0.075));
    for (let step = 0; step < steps; step++) {
      const nx = this.position.x + (-Math.sin(this.yaw) * forward + Math.cos(this.yaw) * side) * speed / steps;
      const nz = this.position.z + (-Math.cos(this.yaw) * forward - Math.sin(this.yaw) * side) * speed / steps;
      const { x, z } = this.position;
      // Slide along whichever axis stays free when the straight step meets a wall.
      if (this.canMove(x, z, nx, nz)) { this.position.x = nx; this.position.z = nz; }
      else if (this.canMove(x, z, nx, z)) this.position.x = nx;
      else if (this.canMove(x, z, x, nz)) this.position.z = nz;
    }
  }

  applyLinkLighting(dt) {
    const profile = this.worldLink?.lighting;
    if (!profile) return;
    const { brightness: light, blend, mountain: m } = profile, mix = THREE.MathUtils.lerp;
    this.scene.fog.color.set(this.rainy ? '#65776d' : '#8ca18c').lerp(new THREE.Color(this.rainy ? m.fog.rainyColor : m.fog.sunnyColor), blend);
    this.scene.fog.density = mix((this.rainy ? .007 : .0045) + this.moisture * .006, (this.rainy ? m.fog.rainyDensity : m.fog.sunnyDensity) + this.moisture * .006, blend) + (1 - light) * .008;
    this.scene.environmentIntensity = mix(this.rainy ? .45 : .85, this.rainy ? m.environment.rainy : m.environment.sunny, blend) * light;
    this.sun.intensity = mix(this.rainy ? .75 : 3, this.rainy ? m.sun.rainy : m.sun.sunny, blend) * light;
    this.sun.color.set('#fff0ce').lerp(new THREE.Color(m.sun.color), blend);
    this.hemisphere.color.set('#b8cda4').lerp(new THREE.Color(m.hemisphere.sky), blend);
    this.hemisphere.groundColor.set('#65503b').lerp(new THREE.Color(m.hemisphere.ground), blend);
    // The high tier has no ambient fill, so its sky light is topped up with the cave's depth and the dimming stays gradual.
    this.hemisphere.intensity = mix(this.lowDetail ? 1.35 : .85, this.lowDetail ? m.hemisphere.low : m.hemisphere.high, blend) * light + (this.lowDetail ? 0 : CAVE_FILL * (1 - light));
    if (this.ambient) { this.ambient.color.set('#dbe2d3').lerp(new THREE.Color(m.ambient.color), blend); this.ambient.intensity = mix(1.1, m.ambient.low, blend) * light; }
    this.scene.backgroundIntensity = mix(this.rainy ? .45 : 1, this.rainy ? m.background.rainyIntensity : m.background.sunnyIntensity, blend) * light;
    this.scene.backgroundRotation.y = mix(this.rainy ? 1.7 : -2.083, this.rainy ? m.background.rainyRotation : m.background.sunnyRotation, blend);
    this.renderer.toneMappingExposure = mix(this.renderer.toneMappingExposure, mix(.96, m.exposure, blend) + (1 - light) * .25, 1 - Math.exp(-dt / 2));
    this.waterMaterial.uniforms.fogColor.value.copy(this.scene.fog.color);
    this.sunRays.visible = !this.rainy && !this.lowDetail && light > .85;
  }

  targetDirection(point) {
    const angle = Math.atan2(-(point.x - this.position.x), -(point.z - this.position.z));
    const delta = Math.atan2(Math.sin(angle - this.yaw), Math.cos(angle - this.yaw));
    return Math.abs(delta) < 0.55 ? '' : delta > 0 ? '向左看 · ' : '向右看 · ';
  }

  animate = () => {
    requestAnimationFrame(this.animate);
    const delta = this.clock.getDelta();
    if (document.hidden || this.contextFailed) return;
    const dt = Math.min(delta, 0.75);
    this.elapsed += dt; const t = this.elapsed;
    if (!this.rainy && this.moisture > 0) this.moisture = Math.max(0, this.moisture - dt * 0.008);
    this.scene.fog.density = (this.rainy ? .007 : .0045) + this.moisture * .006;
    let moving = false;
    if (this.active && !this.paused) {
      const forward = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) + (this.touchMove?.y ?? 0);
      const side = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0) + (this.touchMove?.x ?? 0);
      if (this.keys.has('ArrowLeft')) this.yaw += dt * 1.3;
      if (this.keys.has('ArrowRight')) this.yaw -= dt * 1.3;
      this.movePlayer(dt, forward, side);
      moving = !!(forward || side);
    }
    this.sun.position.copy(this.position).add(this.sunOffset);
    this.sun.target.position.copy(this.position);
    this.camera.position.set(this.position.x, this.groundHeight(this.position.x, this.position.z) + 1.85 + (moving ? Math.sin(t * 9) * 0.035 : Math.sin(t * 0.8) * 0.012), this.position.z);
    const introYaw = !this.active ? Math.sin(t * 0.09) * 0.075 : 0;
    this.camera.rotation.set(this.pitch, this.yaw + introYaw, 0, 'YXZ');
    this.waterMaterial.uniforms.time.value = t;
    this.motes.rotation.y = Math.sin(t * 0.05) * 0.03;
    if (this.rainy) { this.rain.position.set(this.position.x, -(t * 11 % 12), this.position.z); }
    for (const marker of this.markers) { marker.gem.position.y = (marker.isSeed ? 0.8 : 2.4) + Math.sin(t * 1.5 + marker.group.position.z) * 0.13; marker.gem.rotation.y = t * 0.5; }
    this.wildlife.update(t);
    if (!this.lastUpdate || t - this.lastUpdate > 0.12) {
      this.habitat.updateVisibility(this.camera.position);
      this.onUpdate?.({ x: this.position.x, z: this.position.z, yaw: this.yaw, pitch: this.pitch, moving }); this.lastUpdate = t;
    }
    this.worldLink?.update(dt); this.applyLinkLighting(dt);
    if (!this.initializing) this.renderer.render(this.scene, this.camera);
  };
}
