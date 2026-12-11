/**
 * Sunny Stroll — Distance-Driven Sky, Atmospheric Fog & Cozy Lighting Controller
 *
 * Cycles smoothly across TIME_CYCLE_DISTANCE (800m):
 *   0.00 - 0.25: Morning (pastel sky blue, sunlit cream horizon)
 *   0.25 - 0.50: Afternoon (crisp coastal azure, golden-white sun)
 *   0.50 - 0.75: Golden Sunset (apricot-peach horizon, rosy-lavender zenith, low amber sun)
 *   0.75 - 1.00: Starlit Evening (storybook twilight indigo-periwinkle, twinkling stars, glowing lanterns)
 *   1.00 -> 0.00: Seamless rosy-dawn wrap back into Morning
 *
 * Strictly zero heap allocations inside update(dt, distance).
 */

import * as THREE from 'three';
import { TIME_CYCLE_DISTANCE } from '../core/Config.js';

const SKY_DOME_RADIUS = 210;
const CELESTIAL_DIST = 175;
const STAR_COUNT = 260;
const CLOUD_COUNT = 14;

/**
 * Create one time-of-day keyframe entry with pre-allocated THREE.Color objects.
 */
function makeKeyframe(cfg) {
  return {
    t: cfg.t,
    skyTop: new THREE.Color(cfg.skyTop),
    skyMid: new THREE.Color(cfg.skyMid),
    horizon: new THREE.Color(cfg.horizon),
    sunGlow: new THREE.Color(cfg.sunGlow),
    sunLight: new THREE.Color(cfg.sunLight),
    sunIntensity: cfg.sunIntensity,
    hemiSky: new THREE.Color(cfg.hemiSky),
    hemiGround: new THREE.Color(cfg.hemiGround),
    hemiIntensity: cfg.hemiIntensity,
    ambient: new THREE.Color(cfg.ambient),
    ambientIntensity: cfg.ambientIntensity,
    cloudColor: new THREE.Color(cfg.cloudColor),
    cloudEmissive: new THREE.Color(cfg.cloudEmissive),
    cloudEmissiveIntensity: cfg.cloudEmissiveIntensity,
    seaColor: new THREE.Color(cfg.seaColor),
    seaEmissive: new THREE.Color(cfg.seaEmissive),
    fogNear: cfg.fogNear,
    fogFar: cfg.fogFar,
    nightFactor: cfg.nightFactor,
    sunGlowStrength: cfg.sunGlowStrength,
  };
}

/**
 * Six hand-tuned pastel keyframes looping smoothly over [0, 1).
 */
const TIME_KEYFRAMES = [
  // 0.00: Early Sunlit Morning
  makeKeyframe({
    t: 0.0,
    skyTop: 0x6bbbe8,
    skyMid: 0xabe0f4,
    horizon: 0xfff1d6,
    sunGlow: 0xffe9b5,
    sunLight: 0xfff2d2,
    sunIntensity: 1.55,
    hemiSky: 0xcbeeff,
    hemiGround: 0xd9c69e,
    hemiIntensity: 0.96,
    ambient: 0xffefd4,
    ambientIntensity: 0.38,
    cloudColor: 0xfffdf6,
    cloudEmissive: 0xffeccf,
    cloudEmissiveIntensity: 0.16,
    seaColor: 0x6ec6d9,
    seaEmissive: 0x164a59,
    fogNear: 66,
    fogFar: 150,
    nightFactor: 0.0,
    sunGlowStrength: 0.42,
  }),
  // 0.22: Late Morning Bright Sun
  makeKeyframe({
    t: 0.22,
    skyTop: 0x5ab3eb,
    skyMid: 0x9cdaf5,
    horizon: 0xf4f3de,
    sunGlow: 0xfff2c9,
    sunLight: 0xfff7e2,
    sunIntensity: 1.66,
    hemiSky: 0xc2e9ff,
    hemiGround: 0xcfd19c,
    hemiIntensity: 0.94,
    ambient: 0xf7f5e4,
    ambientIntensity: 0.36,
    cloudColor: 0xffffff,
    cloudEmissive: 0xf4f7ff,
    cloudEmissiveIntensity: 0.12,
    seaColor: 0x62c2d9,
    seaEmissive: 0x14495a,
    fogNear: 68,
    fogFar: 152,
    nightFactor: 0.0,
    sunGlowStrength: 0.34,
  }),
  // 0.42: Crisp Coastal Afternoon
  makeKeyframe({
    t: 0.42,
    skyTop: 0x439de4,
    skyMid: 0x86ccf2,
    horizon: 0xe3f4f9,
    sunGlow: 0xfff5d4,
    sunLight: 0xfff9ee,
    sunIntensity: 1.72,
    hemiSky: 0xbae4ff,
    hemiGround: 0xc5ce98,
    hemiIntensity: 0.92,
    ambient: 0xf0f6ee,
    ambientIntensity: 0.34,
    cloudColor: 0xffffff,
    cloudEmissive: 0xeaf6ff,
    cloudEmissiveIntensity: 0.12,
    seaColor: 0x54b8d8,
    seaEmissive: 0x134459,
    fogNear: 68,
    fogFar: 152,
    nightFactor: 0.0,
    sunGlowStrength: 0.32,
  }),
  // 0.62: Golden Sunset (Apricot-Peach Horizon & Rosy-Lavender Zenith)
  makeKeyframe({
    t: 0.62,
    skyTop: 0x8b74b6,
    skyMid: 0xed9882,
    horizon: 0xffbe86,
    sunGlow: 0xffaa5c,
    sunLight: 0xffa654,
    sunIntensity: 1.48,
    hemiSky: 0xffc098,
    hemiGround: 0xba8b74,
    hemiIntensity: 0.9,
    ambient: 0xffd0ad,
    ambientIntensity: 0.4,
    cloudColor: 0xffd5b8,
    cloudEmissive: 0xff926b,
    cloudEmissiveIntensity: 0.28,
    seaColor: 0xb78c98,
    seaEmissive: 0x4d3448,
    fogNear: 60,
    fogFar: 146,
    nightFactor: 0.45,
    sunGlowStrength: 0.68,
  }),
  // 0.82: Starlit Evening (Cozy Storybook Twilight Indigo-Periwinkle)
  makeKeyframe({
    t: 0.82,
    skyTop: 0x242e5e,
    skyMid: 0x3d4e86,
    horizon: 0x5c71a0,
    sunGlow: 0xb7ccff,
    sunLight: 0xc6dcff,
    sunIntensity: 0.98,
    hemiSky: 0x8299da,
    hemiGround: 0x5d5c78,
    hemiIntensity: 0.88,
    ambient: 0x8092c8,
    ambientIntensity: 0.5,
    cloudColor: 0x6b77ab,
    cloudEmissive: 0x323d6b,
    cloudEmissiveIntensity: 0.22,
    seaColor: 0x355a7c,
    seaEmissive: 0x142640,
    fogNear: 58,
    fogFar: 144,
    nightFactor: 1.0,
    sunGlowStrength: 0.3,
  }),
  // 0.94: Pre-Dawn Rosy Lavender Transition back into Morning
  makeKeyframe({
    t: 0.94,
    skyTop: 0x51609c,
    skyMid: 0x9995c4,
    horizon: 0xf2c5b0,
    sunGlow: 0xffd6b0,
    sunLight: 0xffdab4,
    sunIntensity: 1.24,
    hemiSky: 0xd9c2e8,
    hemiGround: 0xa4948c,
    hemiIntensity: 0.92,
    ambient: 0xe6c8c0,
    ambientIntensity: 0.44,
    cloudColor: 0xf4d4cb,
    cloudEmissive: 0xd49da8,
    cloudEmissiveIntensity: 0.2,
    seaColor: 0x6d99b4,
    seaEmissive: 0x253e54,
    fogNear: 63,
    fogFar: 148,
    nightFactor: 0.34,
    sunGlowStrength: 0.44,
  }),
];

/**
 * Build one merged low-poly fluffy pastel cloud geometry (5 overlapping puffs = 1 draw call).
 * @returns {THREE.BufferGeometry}
 */
function buildFluffyCloudGeometry() {
  const puff = new THREE.IcosahedronGeometry(1, 1);
  const specs = [
    { pos: [0, 0.35, 0], scale: [2.4, 1.45, 1.6] },
    { pos: [-1.85, 0.0, 0.18], scale: [1.65, 1.15, 1.35] },
    { pos: [1.9, -0.05, -0.1], scale: [1.75, 1.12, 1.3] },
    { pos: [-0.7, 0.72, -0.32], scale: [1.45, 1.18, 1.25] },
    { pos: [0.95, 0.62, 0.28], scale: [1.35, 1.05, 1.15] },
  ];

  const nonIndexed = puff.index ? puff.toNonIndexed() : puff;
  const countPer = nonIndexed.attributes.position.count;
  const total = countPer * specs.length;

  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);

  const m4 = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const clone = nonIndexed.clone();
    p.set(spec.pos[0], spec.pos[1], spec.pos[2]);
    s.set(spec.scale[0], spec.scale[1], spec.scale[2]);
    m4.compose(p, q, s);
    clone.applyMatrix4(m4);
    positions.set(clone.attributes.position.array, i * countPer * 3);
    normals.set(clone.attributes.normal.array, i * countPer * 3);
    clone.dispose();
  }

  if (nonIndexed !== puff) nonIndexed.dispose();
  puff.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Build a crisp storybook crescent moon ShapeGeometry.
 * @returns {THREE.ShapeGeometry}
 */
function buildCrescentMoonGeometry() {
  const outerR = 5.6;
  const innerR = 4.75;
  const offsetX = 2.05;
  const offsetY = 0.7;

  // Approximate crescent silhouette cleanly using parametric points along outer & carved inner arcs
  const shape = new THREE.Shape();
  const steps = 28;
  // Intersection angles between outer circle (0,0,outerR) and inner circle (offsetX, offsetY, innerR)
  const d = Math.hypot(offsetX, offsetY);
  const baseAngle = Math.atan2(offsetY, offsetX);
  const cosAlpha = (outerR * outerR + d * d - innerR * innerR) / (2 * outerR * d);
  const alpha = Math.acos(Math.max(-1, Math.min(1, cosAlpha)));

  const startOuter = baseAngle + alpha;
  const endOuter = baseAngle + Math.PI * 2 - alpha;

  for (let i = 0; i <= steps; i++) {
    const a = startOuter + (endOuter - startOuter) * (i / steps);
    const x = Math.cos(a) * outerR;
    const y = Math.sin(a) * outerR;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }

  // Return along the inner carved circle arc from the bottom cusp back to the top cusp
  const cuspEndX = Math.cos(endOuter) * outerR;
  const cuspEndY = Math.sin(endOuter) * outerR;
  const cuspStartX = Math.cos(startOuter) * outerR;
  const cuspStartY = Math.sin(startOuter) * outerR;

  let aInnerStart = Math.atan2(cuspEndY - offsetY, cuspEndX - offsetX);
  let aInnerEnd = Math.atan2(cuspStartY - offsetY, cuspStartX - offsetX);
  if (aInnerEnd > aInnerStart) {
    aInnerEnd -= Math.PI * 2;
  }

  for (let i = 1; i < steps; i++) {
    const a = aInnerStart + (aInnerEnd - aInnerStart) * (i / steps);
    shape.lineTo(offsetX + Math.cos(a) * innerR, offsetY + Math.sin(a) * innerR);
  }

  shape.closePath();
  return new THREE.ShapeGeometry(shape, 12);
}

/**
 * Create a lightweight soft radial glow disc material (zero external texture needed).
 * @param {number} hexColor
 * @returns {THREE.ShaderMaterial}
 */
function createGlowHaloMaterial(hexColor) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(hexColor) },
      uOpacity: { value: 0.45 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float dist = length(vUv - vec2(0.5)) * 2.0;
        float glow = pow(clamp(1.0 - dist, 0.0, 1.0), 2.3);
        gl_FragColor = vec4(uColor, glow * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    side: THREE.DoubleSide,
  });
}

export class SkyLightingController {
  /**
   * @param {THREE.Scene} scene
   */
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'SkyAndLighting';
    this.scene.add(this.group);

    // State
    this._cycle = 0; // 0..1 across TIME_CYCLE_DISTANCE
    this._nightFactor = 0;
    this._elapsed = 0;
    this._phaseName = 'Morning';

    // Pre-allocated zero-GC scratch objects
    this._horizonColor = new THREE.Color(0xfff1d6);
    this._seaColor = new THREE.Color(0x6ec6d9);
    this._seaEmissive = new THREE.Color(0x164a59);
    this._sunDir = new THREE.Vector3(0.4, 0.55, -0.73).normalize();
    this._moonDir = new THREE.Vector3(-0.35, 0.45, -0.82).normalize();
    this._lightDir = new THREE.Vector3(0.4, 0.55, -0.73);
    this._lookTarget = new THREE.Vector3(0, 4, 8);

    // 1. Lights & Atmospheric Fog
    this.hemiLight = new THREE.HemisphereLight(0xcbeeff, 0xd9c69e, 0.96);
    this.hemiLight.position.set(0, 50, 0);
    this.group.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight(0xffefd4, 0.38);
    this.group.add(this.ambientLight);

    this.sunLight = new THREE.DirectionalLight(0xfff2d2, 1.55);
    this.sunLight.position.set(22, 32, -16);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 1024;
    this.sunLight.shadow.mapSize.height = 1024;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 96;
    this.sunLight.shadow.camera.left = -22;
    this.sunLight.shadow.camera.right = 22;
    this.sunLight.shadow.camera.top = 24;
    this.sunLight.shadow.camera.bottom = -20;
    this.sunLight.shadow.bias = -0.0007;
    this.sunLight.shadow.normalBias = 0.03;
    this.group.add(this.sunLight);
    this.group.add(this.sunLight.target);
    this.sunLight.target.position.set(0, 0, -10);

    this.fog = new THREE.Fog(0xfff1d6, 66, 150);
    this.scene.fog = this.fog;
    this.scene.background = this._horizonColor;

    // 2. Custom Lightweight Gradient Sky Dome
    this._buildSkyDome();

    // 3. Sun & Crescent Moon Celestial Orbs
    this._buildCelestials();

    // 4. Twinkling Starfield Points
    this._buildStarfield();

    // 5. Drifting Fluffy Pastel Low-Poly Clouds
    this._buildClouds();

    // Apply initial Morning state immediately
    this.reset();
  }

  _buildSkyDome() {
    const geo = new THREE.SphereGeometry(SKY_DOME_RADIUS, 24, 16);
    this.skyUniforms = {
      uTopColor: { value: new THREE.Color(0x6bbbe8) },
      uMidColor: { value: new THREE.Color(0xabe0f4) },
      uHorizonColor: { value: new THREE.Color(0xfff1d6) },
      uSunGlowColor: { value: new THREE.Color(0xffe9b5) },
      uSunDir: { value: new THREE.Vector3(0.4, 0.55, -0.73).normalize() },
      uSunGlowStrength: { value: 0.42 },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTopColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunGlowColor;
        uniform vec3 uSunDir;
        uniform float uSunGlowStrength;
        varying vec3 vDir;
        void main() {
          vec3 dir = normalize(vDir);
          float h = clamp(dir.y, 0.0, 1.0);
          float lowMix = smoothstep(0.0, 0.28, h);
          float highMix = smoothstep(0.22, 0.82, h);
          vec3 sky = mix(uHorizonColor, uMidColor, lowMix);
          sky = mix(sky, uTopColor, highMix);

          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float glow = pow(sunDot, 7.0) * 0.45 + pow(sunDot, 36.0) * 0.65;
          sky += uSunGlowColor * glow * uSunGlowStrength;

          gl_FragColor = vec4(sky, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });

    this.skyDome = new THREE.Mesh(geo, mat);
    this.skyDome.position.set(0, -4, 0);
    this.skyDome.renderOrder = -10;
    this.group.add(this.skyDome);
  }

  _buildCelestials() {
    // Sun Orb + Soft Radial Glow Halo
    this.sunGroup = new THREE.Group();
    const sunCoreGeo = new THREE.SphereGeometry(6.5, 16, 12);
    this.sunCoreMat = new THREE.MeshBasicMaterial({
      color: 0xfff6d2,
      fog: false,
      depthWrite: false,
    });
    const sunCore = new THREE.Mesh(sunCoreGeo, this.sunCoreMat);
    this.sunGroup.add(sunCore);

    const haloGeo = new THREE.PlaneGeometry(36, 36);
    this.sunHaloMat = createGlowHaloMaterial(0xffdc8a);
    const sunHalo = new THREE.Mesh(haloGeo, this.sunHaloMat);
    sunHalo.position.z = 0.5;
    this.sunGroup.add(sunHalo);
    this.sunGroup.renderOrder = -8;
    this.group.add(this.sunGroup);

    // Crescent Moon + Soft Pearlescent Halo
    this.moonGroup = new THREE.Group();
    const crescentGeo = buildCrescentMoonGeometry();
    this.moonMat = new THREE.MeshBasicMaterial({
      color: 0xfff7dc,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const crescentMesh = new THREE.Mesh(crescentGeo, this.moonMat);
    this.moonGroup.add(crescentMesh);

    const moonHaloGeo = new THREE.PlaneGeometry(26, 26);
    this.moonHaloMat = createGlowHaloMaterial(0xcbdcff);
    this.moonHaloMat.uniforms.uOpacity.value = 0;
    const moonHalo = new THREE.Mesh(moonHaloGeo, this.moonHaloMat);
    moonHalo.position.z = -0.3;
    this.moonGroup.add(moonHalo);
    this.moonGroup.visible = false;
    this.moonGroup.renderOrder = -8;
    this.group.add(this.moonGroup);
  }

  _buildStarfield() {
    const positions = new Float32Array(STAR_COUNT * 3);
    const sizes = new Float32Array(STAR_COUNT);
    const phases = new Float32Array(STAR_COUNT);
    const colors = new Float32Array(STAR_COUNT * 3);

    const starPalette = [
      [1.0, 0.98, 0.88], // Warm cream star
      [0.86, 0.94, 1.0], // Soft pastel sky-white star
      [1.0, 0.91, 0.72], // Gentle golden star
    ];

    // Deterministic golden-ratio sphere distribution over upper sky hemisphere
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const radius = 188;
    for (let i = 0; i < STAR_COUNT; i++) {
      const t = (i + 0.5) / STAR_COUNT;
      const yNorm = 0.14 + t * 0.84; // Keep stars comfortably above horizon
      const rHoriz = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
      const theta = i * goldenAngle * 2.3;

      positions[i * 3] = Math.cos(theta) * rHoriz * radius;
      positions[i * 3 + 1] = yNorm * radius;
      positions[i * 3 + 2] = Math.sin(theta) * rHoriz * radius;

      sizes[i] = 2.4 + ((i * 37) % 10) * 0.32;
      phases[i] = (i * 1.91) % (Math.PI * 2);

      const c = starPalette[i % starPalette.length];
      colors[i * 3] = c[0];
      colors[i * 3 + 1] = c[1];
      colors[i * 3 + 2] = c[2];
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.starUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uPixelRatio: { value: dpr },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.starUniforms,
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aPhase;
        attribute vec3 aColor;
        uniform float uTime;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vTwinkle;
        void main() {
          vColor = aColor;
          vTwinkle = 0.58 + 0.42 * sin(uTime * 2.3 + aPhase);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uPixelRatio * (0.82 + 0.24 * vTwinkle);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying vec3 vColor;
        varying float vTwinkle;
        void main() {
          float dist = length(gl_PointCoord - vec2(0.5));
          float alpha = smoothstep(0.5, 0.08, dist) * vTwinkle * uOpacity;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(vColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });

    this.starPoints = new THREE.Points(geo, mat);
    this.starPoints.visible = false;
    this.starPoints.renderOrder = -9;
    this.group.add(this.starPoints);
  }

  _buildClouds() {
    const cloudGeo = buildFluffyCloudGeometry();
    this.cloudMat = new THREE.MeshLambertMaterial({
      color: 0xfffdf6,
      emissive: 0xffeccf,
      emissiveIntensity: 0.16,
      fog: true,
    });

    /**
     * @type {Array<{ mesh: THREE.Mesh, driftX: number, bobPhase: number, baseY: number }>}
     */
    this.clouds = [];

    for (let i = 0; i < CLOUD_COUNT; i++) {
      const mesh = new THREE.Mesh(cloudGeo, this.cloudMat);
      const laneSide = i % 2 === 0 ? -1 : 1;
      const x = laneSide * (14 + ((i * 29) % 74));
      const baseY = 27 + ((i * 11) % 21);
      const z = -170 + (i / CLOUD_COUNT) * 192;
      const scale = 2.0 + ((i * 7) % 5) * 0.42;

      mesh.position.set(x, baseY, z);
      mesh.scale.set(scale, scale * 0.72, scale * 0.85);
      mesh.rotation.y = (i * 0.83) % (Math.PI * 2);
      this.group.add(mesh);

      this.clouds.push({
        mesh,
        driftX: (0.45 + (i % 4) * 0.22) * (i % 3 === 0 ? -1 : 1),
        bobPhase: i * 1.17,
        baseY,
      });
    }
  }

  /**
   * Smoothly update sky gradient, sun/moon arcs, lighting, fog, clouds, and starfield.
   * Strictly zero heap allocations.
   * @param {number} dt Delta time in seconds
   * @param {number} distance Current run distance in meters
   * @param {number} [scrollSpeed=0] Current world scroll speed for parallax cloud drift
   */
  update(dt, distance, scrollSpeed = 0) {
    this._elapsed += dt;

    // 1. Compute cyclic progress [0, 1) over TIME_CYCLE_DISTANCE (800m)
    const wrappedDist = ((distance % TIME_CYCLE_DISTANCE) + TIME_CYCLE_DISTANCE) % TIME_CYCLE_DISTANCE;
    const cycle = wrappedDist / TIME_CYCLE_DISTANCE;
    this._cycle = cycle;

    if (cycle < 0.25) {
      this._phaseName = 'Morning';
    } else if (cycle < 0.5) {
      this._phaseName = 'Afternoon';
    } else if (cycle < 0.75) {
      this._phaseName = 'Golden Sunset';
    } else {
      this._phaseName = 'Starlit Evening';
    }

    // 2. Locate surrounding keyframes in the looping palette table
    const frames = TIME_KEYFRAMES;
    const len = frames.length;
    let idxA = len - 1;
    let idxB = 0;
    let span = 1.0 - frames[len - 1].t;
    let localT = cycle - frames[len - 1].t;

    for (let i = 0; i < len - 1; i++) {
      if (cycle >= frames[i].t && cycle < frames[i + 1].t) {
        idxA = i;
        idxB = i + 1;
        span = frames[i + 1].t - frames[i].t;
        localT = cycle - frames[i].t;
        break;
      }
    }

    const u = span > 0 ? Math.max(0, Math.min(1, localT / span)) : 0;
    const s = u * u * (3 - 2 * u); // Smoothstep easing
    const a = frames[idxA];
    const b = frames[idxB];

    // 3. Interpolate sky dome uniforms & atmospheric fog (zero GC)
    const uSky = this.skyUniforms;
    uSky.uTopColor.value.lerpColors(a.skyTop, b.skyTop, s);
    uSky.uMidColor.value.lerpColors(a.skyMid, b.skyMid, s);
    uSky.uHorizonColor.value.lerpColors(a.horizon, b.horizon, s);
    uSky.uSunGlowColor.value.lerpColors(a.sunGlow, b.sunGlow, s);
    uSky.uSunGlowStrength.value = a.sunGlowStrength + (b.sunGlowStrength - a.sunGlowStrength) * s;

    this._horizonColor.copy(uSky.uHorizonColor.value);
    this.fog.color.copy(this._horizonColor);
    this.fog.near = a.fogNear + (b.fogNear - a.fogNear) * s;
    this.fog.far = a.fogFar + (b.fogFar - a.fogFar) * s;

    // 4. Interpolate lighting
    this.sunLight.color.lerpColors(a.sunLight, b.sunLight, s);
    this.sunLight.intensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * s;

    this.hemiLight.color.lerpColors(a.hemiSky, b.hemiSky, s);
    this.hemiLight.groundColor.lerpColors(a.hemiGround, b.hemiGround, s);
    this.hemiLight.intensity = a.hemiIntensity + (b.hemiIntensity - a.hemiIntensity) * s;

    this.ambientLight.color.lerpColors(a.ambient, b.ambient, s);
    this.ambientLight.intensity = a.ambientIntensity + (b.ambientIntensity - a.ambientIntensity) * s;

    // 5. Interpolate clouds & sea mood
    this.cloudMat.color.lerpColors(a.cloudColor, b.cloudColor, s);
    this.cloudMat.emissive.lerpColors(a.cloudEmissive, b.cloudEmissive, s);
    this.cloudMat.emissiveIntensity =
      a.cloudEmissiveIntensity + (b.cloudEmissiveIntensity - a.cloudEmissiveIntensity) * s;

    this._seaColor.lerpColors(a.seaColor, b.seaColor, s);
    this._seaEmissive.lerpColors(a.seaEmissive, b.seaEmissive, s);

    // 6. Night factor (0 = daylight, 1 = Starlit Evening)
    const nightFactor = a.nightFactor + (b.nightFactor - a.nightFactor) * s;
    this._nightFactor = nightFactor;

    // 7. Arc Sun & Crescent Moon smoothly across the forward coastal sky (-Z)
    // Peak Afternoon at cycle 0.30; Morning rises over the right sea; Golden Sunset kisses left horizon (~0.64)
    const sunPhase = (cycle - 0.3) * Math.PI * 2;
    const sunY = Math.cos(sunPhase) * 0.4 + 0.26;
    const sunX = -Math.sin(sunPhase) * 0.58;
    const sunZ = -0.82;
    this._sunDir.set(sunX, sunY, sunZ).normalize();

    this.sunGroup.position.set(
      this._sunDir.x * CELESTIAL_DIST,
      this._sunDir.y * CELESTIAL_DIST,
      this._sunDir.z * CELESTIAL_DIST
    );
    this.sunGroup.lookAt(this._lookTarget);
    const sunVisible = this._sunDir.y > -0.05;
    this.sunGroup.visible = sunVisible;
    if (sunVisible) {
      const horizonFade = Math.max(0, Math.min(1, (this._sunDir.y + 0.04) / 0.14));
      this.sunCoreMat.color.copy(this.sunLight.color);
      this.sunHaloMat.uniforms.uColor.value.copy(uSky.uSunGlowColor.value);
      this.sunHaloMat.uniforms.uOpacity.value = (0.42 + (1 - Math.max(0, this._sunDir.y)) * 0.26) * horizonFade;
    }

    // Crescent Moon peaks high over the coastal bay during Starlit Evening (cycle ~ 0.82)
    const moonPhase = (cycle - 0.82) * Math.PI * 2;
    const moonY = Math.cos(moonPhase) * 0.42 + 0.04;
    const moonX = -Math.sin(moonPhase) * 0.48 + 0.14;
    this._moonDir.set(moonX, moonY, -0.84).normalize();

    const moonAlpha = Math.max(0, Math.min(1, (nightFactor - 0.18) / 0.42));
    this.moonGroup.visible = moonAlpha > 0.01 && this._moonDir.y > -0.04;
    if (this.moonGroup.visible) {
      this.moonGroup.position.set(
        this._moonDir.x * (CELESTIAL_DIST - 6),
        this._moonDir.y * (CELESTIAL_DIST - 6),
        this._moonDir.z * (CELESTIAL_DIST - 6)
      );
      this.moonGroup.lookAt(this._lookTarget);
      this.moonMat.opacity = moonAlpha;
      this.moonHaloMat.uniforms.uOpacity.value = moonAlpha * 0.42;
    }

    // Update sky dome solar/lunar bloom direction & primary DirectionalLight direction
    if (nightFactor > 0.65) {
      uSky.uSunDir.value.copy(this._moonDir);
    } else {
      uSky.uSunDir.value.copy(this._sunDir);
    }

    // Keep DirectionalLight always comfortably above horizon so shadows stay clean & cozy
    const lightX = sunX * (1 - nightFactor) + moonX * nightFactor;
    const lightY = Math.max(0.32, Math.abs(sunY) * (1 - nightFactor) + Math.max(0.45, moonY) * nightFactor);
    const lightZ = -0.45;
    this._lightDir.set(lightX, lightY, lightZ).normalize();
    this.sunLight.position.set(
      this._lightDir.x * 42,
      this._lightDir.y * 42,
      this._lightDir.z * 42 - 6
    );

    // 8. Twinkling Starfield fade-in during Dusk / Starlit Evening
    const starOpacity = Math.max(0, Math.min(1, (nightFactor - 0.22) / 0.55));
    this.starUniforms.uTime.value = this._elapsed;
    this.starUniforms.uOpacity.value = starOpacity;
    this.starPoints.visible = starOpacity > 0.01;

    // 9. Drift fluffy pastel clouds gently across the coastal sky
    const cloudScrollZ = (2.1 + scrollSpeed * 0.14) * dt;
    const clouds = this.clouds;
    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i];
      const pos = c.mesh.position;
      pos.x += c.driftX * dt;
      pos.z += cloudScrollZ;
      pos.y = c.baseY + Math.sin(this._elapsed * 0.45 + c.bobPhase) * 0.45;

      if (pos.z > 28) {
        pos.z -= 204;
      }
      if (pos.x > 108) {
        pos.x = -108;
      } else if (pos.x < -108) {
        pos.x = 108;
      }
    }
  }

  /**
   * Return the current human-readable time-of-day phase.
   * @returns {'Morning' | 'Afternoon' | 'Golden Sunset' | 'Starlit Evening'}
   */
  getTimeOfDayPhase() {
    return this._phaseName;
  }

  /**
   * Return current twilight/evening intensity in [0, 1] for cottage windows & trail lanterns.
   * @returns {number}
   */
  getNightFactor() {
    return this._nightFactor;
  }

  /**
   * Return normalized cycle progress in [0, 1).
   * @returns {number}
   */
  getCycleProgress() {
    return this._cycle;
  }

  /**
   * Read-only references to current interpolated sea tint colors (zero-GC sync with TrackChunks).
   */
  getSeaColor() {
    return this._seaColor;
  }

  getSeaEmissive() {
    return this._seaEmissive;
  }

  /**
   * Reset lighting, sky dome, and celestials back to crisp sunlit Morning.
   */
  reset() {
    this._elapsed = 0;
    this.update(0, 0, 0);
  }
}

export default SkyLightingController;
