/**
 * Sunny Stroll — Stage 3 Cozy "Juice" VFXManager
 *
 * Manages pooled 3D sprite particle bursts and the iridescent Bubble Shield dome:
 *   1. Pooled Dust Puffs (dust_puff.png, pool size 36): footsteps, landings, rolls, lane switches
 *   2. Pooled Golden Sparkles (sparkle_particle.png, pool size 42): coins, power-ups, speed tiers, shield pop
 *   3. Translucent Iridescent Bubble Shield Dome attached to player.getVisualAnchor().effectsGroup
 *
 * Strictly zero heap allocations inside update(dt, speed, phase) and all event handlers.
 */

import * as THREE from 'three';
import { LANE_X, MAX_DT, POWERUP_TYPES } from '../core/Config.js';
import { EVENTS } from '../core/EventBus.js';
import { PHASES } from '../core/GameState.js';
import { ObjectPool } from '../core/ObjectPool.js';

export const POOL_SIZE_DUST = 36;
export const POOL_SIZE_SPARKLE = 42;

const BUBBLE_RADIUS = 0.96;
const SHIELD_POP_IN_SEC = 0.24;
const SHIELD_POP_OUT_SEC = 0.26;
const SHIELD_EXPIRE_FADE_SEC = 0.22;
const SHIELD_WARN_THRESHOLD_SEC = 2.5;

const ROLL_EMIT_DURATION_SEC = 0.46;
const ROLL_EMIT_INTERVAL_SEC = 0.085;

const TWO_PI = Math.PI * 2;

// Warm cozy hex tint palettes (pre-allocated module constants, mutated via Color.setHex)
const DUST_GROUND_TINTS = Object.freeze([0xfff4e0, 0xf8e5c8, 0xfef0d4]);
const DUST_ROOF_TINTS = Object.freeze([0xfffaf0, 0xf5efe2, 0xfff5e4]);

const COIN_SPARKLE_TINTS = Object.freeze([0xffe678, 0xfff6c4, 0xffd04e, 0xffe2a6]);
const TIER_SPARKLE_TINTS = Object.freeze([0xffe56e, 0xffcaa4, 0x9de6d8, 0xfff8d2]);
const SHIELD_BREAK_TINTS = Object.freeze([0x84e3d4, 0xe5c6ff, 0xffd4b8, 0xffe88c]);

const POWERUP_SPARKLE_TINTS = Object.freeze({
  [POWERUP_TYPES.MAGNET]: Object.freeze([0xffb399, 0xffe478, 0xfff6ca, 0xffc67d]),
  [POWERUP_TYPES.CLOUD_BOOTS]: Object.freeze([0x9fd8ff, 0xedf9ff, 0xffe896, 0xbfe7ff]),
  [POWERUP_TYPES.BUBBLE_SHIELD]: Object.freeze([0x84e3d4, 0xe5c6ff, 0xffd4b8, 0xc8f7ee]),
});

const BUBBLE_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = normalize(position);
    vNormalView = normalize(normalMatrix * normal);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vViewDir = normalize(-mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const BUBBLE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uPulse;
  uniform float uPopFlash;
  uniform vec3 uColorMint;
  uniform vec3 uColorLavender;
  uniform vec3 uColorPeach;

  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    vec3 n = normalize(vNormalView);
    vec3 v = normalize(vViewDir);

    float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 2.25);

    // Gentle soap-bubble iridescence flowing across mint-aqua, pearl lavender, and peach-gold
    float wave = vLocalPos.y * 2.5 + vLocalPos.x * 1.65
      + sin(vLocalPos.z * 3.1 + uTime * 1.9) * 0.45
      + uTime * 0.85;
    float mixA = 0.5 + 0.5 * sin(wave);
    float mixB = 0.5 + 0.5 * sin(wave + 2.0943951);

    vec3 irid = mix(uColorMint, uColorLavender, mixA);
    irid = mix(irid, uColorPeach, mixB * 0.62);

    // Soft glossy soap-bubble highlight + secondary counter-sheen
    vec3 keyLight = normalize(vec3(0.42, 0.74, 0.52));
    vec3 rimLight = normalize(vec3(-0.55, -0.35, 0.75));
    float specKey = pow(max(dot(n, keyLight), 0.0), 18.0) * 0.62;
    float specRim = pow(max(dot(n, rimLight), 0.0), 10.0) * 0.22;

    vec3 color = mix(irid, vec3(1.0, 0.99, 0.96), clamp(specKey * 0.72 + uPopFlash * 0.6, 0.0, 1.0));
    color += uColorPeach * specRim * 0.35;

    float baseAlpha = 0.08 + fresnel * 0.68 + specKey * 0.36 + uPopFlash * 0.25;
    float pulseScale = 1.0 - uPulse * 0.34;
    float finalAlpha = clamp(baseAlpha * uOpacity * pulseScale, 0.0, 0.92);

    gl_FragColor = vec4(color, finalAlpha);
  }
`;

export class VFXManager {
  /**
   * @param {THREE.Scene | null} scene
   * @param {import('../core/AssetLoader.js').AssetLoader | null} assetLoader
   * @param {import('../core/GameState.js').GameState | null} gameState
   * @param {import('../core/EventBus.js').EventBus | null} eventBus
   * @param {import('../player/PlayerController.js').PlayerController | null} [player=null]
   */
  constructor(scene, assetLoader, gameState, eventBus, player = null) {
    this.scene = scene;
    this.assetLoader = assetLoader;
    this.gameState = gameState;
    this.eventBus = eventBus;
    this.player = player;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'VFXRoot';
    if (this.scene && typeof this.scene.add === 'function') {
      this.scene.add(this.rootGroup);
    }

    // Shared particle textures fetched once from AssetLoader
    this._dustTexture = this.assetLoader?.getTexture
      ? this.assetLoader.getTexture('dustPuff')
      : null;
    this._sparkleTexture = this.assetLoader?.getTexture
      ? this.assetLoader.getTexture('sparkleParticle')
      : null;

    /** @type {THREE.Material[]} */
    this._materials = [];
    /** @type {THREE.BufferGeometry[]} */
    this._geometries = [];
    /** @type {Array<() => void>} */
    this._unsubs = [];

    // Deterministic lightweight sequence index for subtle particle variation
    this._seq = 0;
    this._elapsed = 0;
    this._destroyed = false;

    // Continuous dust emitter state during ground rolls
    this._rollEmitRemaining = 0;
    this._rollEmitCooldown = 0;
    this._rollFallbackX = 0;
    this._rollFallbackY = 0;
    this._rollFallbackZ = 0;

    // Pre-allocate Dust Puff pool (36 sprites, each with its own SpriteMaterial sharing dustPuff texture)
    this._dustPool = new ObjectPool(
      () => this._createDustParticle(),
      (p) => this._resetDustParticle(p),
      POOL_SIZE_DUST
    );

    // Pre-allocate Golden Sparkle pool (42 sprites, each with its own SpriteMaterial sharing sparkleParticle texture)
    this._sparklePool = new ObjectPool(
      () => this._createSparkleParticle(),
      (p) => this._resetSparkleParticle(p),
      POOL_SIZE_SPARKLE
    );

    // Build Translucent Iridescent Bubble Shield Dome attached to player.getVisualAnchor().effectsGroup
    this._shieldParent = null;
    this._shieldState = 'hidden'; // 'hidden' | 'pop_in' | 'active' | 'fading' | 'popping'
    this._shieldAnimTime = 0;
    this._shieldScale = 0.2;
    this._shieldOpacity = 0;
    this._buildBubbleShield();

    // Subscribe to gameplay events
    this._bindEvents();
  }

  // =========================================================================
  // Particle Pool Factories & Resets (Called ONLY during constructor prewarm)
  // =========================================================================

  _createDustParticle() {
    const material = new THREE.SpriteMaterial({
      map: this._dustTexture,
      color: 0xfff4e0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this._materials.push(material);

    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    sprite.renderOrder = 3;
    sprite.position.set(0, -100, 0);
    this.rootGroup.add(sprite);

    return {
      sprite,
      material,
      x: 0,
      y: -100,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      drag: 0,
      trackCarry: 0.72,
      age: 0,
      maxAge: 0.4,
      startScale: 0.26,
      endScale: 0.72,
      startOpacity: 0.65,
      rot: 0,
      rotSpeed: 0,
    };
  }

  _resetDustParticle(p) {
    p.sprite.visible = false;
    p.sprite.position.set(0, -100, 0);
    p.sprite.scale.set(0.01, 0.01, 1);
    p.material.opacity = 0;
    p.material.rotation = 0;
    p.age = 0;
    p.x = 0;
    p.y = -100;
    p.z = 0;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
  }

  _createSparkleParticle() {
    const material = new THREE.SpriteMaterial({
      map: this._sparkleTexture,
      color: 0xffe678,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this._materials.push(material);

    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    sprite.renderOrder = 4;
    sprite.position.set(0, -100, 0);
    this.rootGroup.add(sprite);

    return {
      sprite,
      material,
      x: 0,
      y: -100,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      gravity: 0,
      drag: 0,
      trackCarry: 0.25,
      age: 0,
      maxAge: 0.45,
      startScale: 0.25,
      peakScale: 0.68,
      endScale: 0.14,
      startOpacity: 0.98,
      rot: 0,
      rotSpeed: 0,
    };
  }

  _resetSparkleParticle(p) {
    p.sprite.visible = false;
    p.sprite.position.set(0, -100, 0);
    p.sprite.scale.set(0.01, 0.01, 1);
    p.material.opacity = 0;
    p.material.rotation = 0;
    p.age = 0;
    p.x = 0;
    p.y = -100;
    p.z = 0;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
  }

  // =========================================================================
  // Iridescent Bubble Shield Dome Construction
  // =========================================================================

  _buildBubbleShield() {
    const geo = new THREE.SphereGeometry(BUBBLE_RADIUS, 28, 20);
    this._geometries.push(geo);

    this._shieldUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uPulse: { value: 0 },
      uPopFlash: { value: 0 },
      uColorMint: { value: new THREE.Color('#84E3D4') },
      uColorLavender: { value: new THREE.Color('#E5C6FF') },
      uColorPeach: { value: new THREE.Color('#FFD4B8') },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this._shieldUniforms,
      vertexShader: BUBBLE_VERTEX_SHADER,
      fragmentShader: BUBBLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this._materials.push(mat);

    this._shieldMesh = new THREE.Mesh(geo, mat);
    this._shieldMesh.name = 'BubbleShieldDome';
    this._shieldMesh.visible = false;
    this._shieldMesh.renderOrder = 5;
    this._shieldMesh.scale.setScalar(0.2);

    const anchor =
      this.player && typeof this.player.getVisualAnchor === 'function'
        ? this.player.getVisualAnchor()
        : null;

    if (anchor && anchor.effectsGroup && typeof anchor.effectsGroup.add === 'function') {
      this._shieldParent = anchor.effectsGroup;
      this._shieldMesh.position.set(0, 0, 0);
      this._shieldParent.add(this._shieldMesh);
    } else {
      this._shieldParent = this.rootGroup;
      this._shieldMesh.position.set(0, 0.85, 0);
      this._shieldParent.add(this._shieldMesh);
    }
  }

  // =========================================================================
  // EventBus Subscriptions (Zero Heap Allocations)
  // =========================================================================

  _bindEvents() {
    if (!this.eventBus) return;

    this._unsubs.push(
      this.eventBus.on(EVENTS.PLAYER_FOOTSTEP, (p) => this._onFootstep(p)),
      this.eventBus.on(EVENTS.PLAYER_LAND, (p) => this._onLand(p)),
      this.eventBus.on(EVENTS.PLAYER_ROLL, (p) => this._onRoll(p)),
      this.eventBus.on(EVENTS.LANE_CHANGED, (p) => this._onLaneChanged(p)),
      this.eventBus.on(EVENTS.COIN_COLLECTED, (p) => this._onCoinCollected(p)),
      this.eventBus.on(EVENTS.POWERUP_ACTIVATED, (p) => this._onPowerupActivated(p)),
      this.eventBus.on(EVENTS.POWERUP_EXPIRED, (p) => this._onPowerupExpired(p)),
      this.eventBus.on(EVENTS.SPEED_TIER_UP, (p) => this._onSpeedTierUp(p)),
      this.eventBus.on(EVENTS.SHIELD_BROKEN, (p) => this._onShieldBroken(p)),
      this.eventBus.on(EVENTS.GAME_OVER, () => this._onGameOver())
    );
  }

  /**
   * Acquire a particle from pool without ever growing past pre-allocated capacity.
   * When exhausted under extreme bursts, steals the oldest (most-faded) active particle.
   * @param {ObjectPool} pool
   */
  _acquireZeroAlloc(pool) {
    if (pool.availableCount > 0) {
      return pool.acquire();
    }
    const active = pool.activeItems;
    if (active.length === 0) return null;

    let oldest = active[0];
    let maxProg = oldest.maxAge > 0 ? oldest.age / oldest.maxAge : 1;
    for (let i = 1; i < active.length; i++) {
      const candidate = active[i];
      const prog = candidate.maxAge > 0 ? candidate.age / candidate.maxAge : 1;
      if (prog > maxProg) {
        maxProg = prog;
        oldest = candidate;
      }
    }
    pool.release(oldest);
    return pool.acquire();
  }

  /**
   * Deterministic zero-allocation pseudo-random in [0, 1).
   */
  _nextRand() {
    this._seq = (this._seq + 1) & 0x7fffffff;
    const x = Math.sin(this._seq * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  _spawnDust(
    x,
    y,
    z,
    vx,
    vy,
    vz,
    startScale,
    endScale,
    maxAge,
    startOpacity,
    rotSpeed,
    trackCarry,
    tintHex
  ) {
    const p = this._acquireZeroAlloc(this._dustPool);
    if (!p) return;

    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.drag = 3.2;
    p.trackCarry = trackCarry;
    p.age = 0;
    p.maxAge = maxAge;
    p.startScale = startScale;
    p.endScale = endScale;
    p.startOpacity = startOpacity;
    p.rot = this._nextRand() * TWO_PI;
    p.rotSpeed = rotSpeed;

    p.material.color.setHex(tintHex);
    p.material.opacity = startOpacity;
    p.material.rotation = p.rot;
    p.sprite.position.set(x, y, z);
    p.sprite.scale.set(startScale, startScale, 1);
    p.sprite.visible = true;
  }

  _spawnSparkle(
    x,
    y,
    z,
    vx,
    vy,
    vz,
    startScale,
    peakScale,
    endScale,
    maxAge,
    startOpacity,
    rotSpeed,
    trackCarry,
    tintHex,
    gravity = 2.4
  ) {
    const p = this._acquireZeroAlloc(this._sparklePool);
    if (!p) return;

    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.gravity = gravity;
    p.drag = 2.4;
    p.trackCarry = trackCarry;
    p.age = 0;
    p.maxAge = maxAge;
    p.startScale = startScale;
    p.peakScale = peakScale;
    p.endScale = endScale;
    p.startOpacity = startOpacity;
    p.rot = this._nextRand() * TWO_PI;
    p.rotSpeed = rotSpeed;

    p.material.color.setHex(tintHex);
    p.material.opacity = startOpacity;
    p.material.rotation = p.rot;
    p.sprite.position.set(x, y, z);
    p.sprite.scale.set(startScale, startScale, 1);
    p.sprite.visible = true;
  }

  _onFootstep(payload) {
    if (this._destroyed) return;
    const x = payload?.x ?? (this.player ? this.player.x : 0);
    const y = payload?.y ?? (this.player ? this.player.y : 0);
    const z = payload?.z ?? (this.player ? this.player.z : 0);
    const isLeft = payload?.foot === 'left';
    const onRoof = Boolean(payload?.onRoof);
    const sideX = isLeft ? -0.14 : 0.14;
    const jitter = (this._nextRand() - 0.5) * 0.12;
    const palette = onRoof ? DUST_ROOF_TINTS : DUST_GROUND_TINTS;
    const tint = palette[this._seq % palette.length];

    this._spawnDust(
      x + sideX + jitter * 0.5,
      y + 0.12,
      z + 0.24,
      sideX * 1.4 + jitter * 1.2,
      0.62 + this._nextRand() * 0.32,
      0.55 + this._nextRand() * 0.45,
      0.24,
      0.62,
      0.38,
      0.6,
      (isLeft ? 1 : -1) * (1.2 + this._nextRand() * 0.8),
      0.72,
      tint
    );
  }

  _onLand(payload) {
    if (this._destroyed) return;
    const x = payload?.x ?? (this.player ? this.player.x : 0);
    const y = payload?.y ?? (this.player ? this.player.y : 0);
    const z = payload?.z ?? (this.player ? this.player.z : 0);
    const onRoof = Boolean(payload?.onRoof);
    const fastFall = Boolean(payload?.fastFall);

    const count = fastFall ? 7 : 5;
    const radius = fastFall ? 0.34 : 0.22;
    const speedXZ = fastFall ? 2.85 : 1.75;
    const palette = onRoof ? DUST_ROOF_TINTS : DUST_GROUND_TINTS;
    const phaseOffset = this._nextRand() * 0.6;

    for (let i = 0; i < count; i++) {
      const a = (i / count) * TWO_PI + phaseOffset;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const tint = palette[(this._seq + i) % palette.length];

      this._spawnDust(
        x + ca * radius,
        y + 0.1,
        z + sa * radius * 0.85,
        ca * speedXZ,
        (fastFall ? 0.95 : 0.62) + this._nextRand() * 0.45,
        sa * speedXZ * 0.72 + 0.45,
        fastFall ? 0.34 : 0.26,
        fastFall ? 0.98 : 0.76,
        fastFall ? 0.5 : 0.42,
        fastFall ? 0.8 : 0.68,
        (i % 2 === 0 ? 1 : -1) * (1.5 + this._nextRand() * 1.0),
        0.65,
        tint
      );
    }

    // Fast-fall transitions seamlessly into ground roll -> arm brief rolling puff emitter
    if (fastFall) {
      this._rollEmitRemaining = ROLL_EMIT_DURATION_SEC;
      this._rollEmitCooldown = ROLL_EMIT_INTERVAL_SEC;
      this._rollFallbackX = x;
      this._rollFallbackY = y;
      this._rollFallbackZ = z;
    }
  }

  _onRoll(payload) {
    if (this._destroyed) return;
    const x = payload?.x ?? (this.player ? this.player.x : 0);
    const y = payload?.y ?? (this.player ? this.player.y : 0);
    const z = payload?.z ?? (this.player ? this.player.z : 0);
    const isFastFall = Boolean(payload?.isFastFall);
    const palette = y > 0.4 ? DUST_ROOF_TINTS : DUST_GROUND_TINTS;

    // 3 brisk dust puffs on tuck/roll trigger
    for (let i = 0; i < 3; i++) {
      const spread = (i - 1) * 0.24;
      const tint = palette[(this._seq + i) % palette.length];
      this._spawnDust(
        x + spread,
        y + 0.15 + (i === 1 ? 0.06 : 0),
        z + 0.18 + Math.abs(spread) * 0.35,
        spread * 2.4,
        (isFastFall ? 0.45 : 0.85) + this._nextRand() * 0.35,
        1.15 + this._nextRand() * 0.65,
        0.26,
        0.74,
        0.4,
        0.72,
        (i === 0 ? -2.2 : 2.2),
        0.7,
        tint
      );
    }

    // Arm brief continuous rolling puff emitter during ground roll
    if (!isFastFall) {
      this._rollEmitRemaining = ROLL_EMIT_DURATION_SEC;
      this._rollEmitCooldown = ROLL_EMIT_INTERVAL_SEC;
      this._rollFallbackX = x;
      this._rollFallbackY = y;
      this._rollFallbackZ = z;
    }
  }

  _onLaneChanged(payload) {
    if (this._destroyed) return;
    const fromLane = payload?.fromLane ?? 0;
    const toLane = payload?.toLane ?? 0;
    const dir = payload?.direction || Math.sign(toLane - fromLane) || 1;
    const oppDir = -dir;

    const x = this.player ? this.player.x : LANE_X[fromLane + 1] ?? 0;
    const y = this.player ? this.player.y : 0;
    const z = this.player ? this.player.z : 0;
    const palette = y > 0.4 ? DUST_ROOF_TINTS : DUST_GROUND_TINTS;

    // 2 quick lateral side-step puffs opposite the lane-switch direction
    for (let i = 0; i < 2; i++) {
      const tint = palette[(this._seq + i) % palette.length];
      this._spawnDust(
        x + oppDir * (0.14 + i * 0.1),
        y + 0.14 + i * 0.08,
        z + 0.16 + i * 0.14,
        oppDir * (1.85 + i * 0.75),
        0.55 + i * 0.25,
        0.75 + i * 0.35,
        0.24,
        0.64,
        0.34,
        0.64,
        oppDir * (2.0 + i * 0.7),
        0.68,
        tint
      );
    }
  }

  _onCoinCollected(payload) {
    if (this._destroyed) return;
    const x = payload?.x ?? (this.player ? this.player.x : 0);
    const y = payload?.y ?? (this.player ? this.player.y + 0.9 : 0.9);
    const z = payload?.z ?? (this.player ? this.player.z : 0);
    const combo = Math.max(1, Math.floor(payload?.combo || 1));

    // Scale slightly brighter & larger as coin combo climbs; spawn 2-3 star bursts
    const comboBoost = Math.min(0.42, (combo - 1) * 0.055);
    const count = combo >= 3 ? 3 : 2;
    const baseAngle = this._nextRand() * TWO_PI;

    for (let i = 0; i < count; i++) {
      const a = baseAngle + (i / count) * TWO_PI + (this._nextRand() - 0.5) * 0.4;
      const speedOut = 1.45 + this._nextRand() * 1.1 + comboBoost * 1.2;
      const tint = COIN_SPARKLE_TINTS[(this._seq + i) % COIN_SPARKLE_TINTS.length];
      const peakScale = (0.56 + this._nextRand() * 0.18) * (1.0 + comboBoost);

      this._spawnSparkle(
        x + Math.cos(a) * 0.12,
        y + (this._nextRand() - 0.3) * 0.15,
        z + Math.sin(a) * 0.12,
        Math.cos(a) * speedOut,
        1.15 + this._nextRand() * 1.15,
        Math.sin(a) * speedOut * 0.65,
        0.24 * (1 + comboBoost * 0.5),
        peakScale,
        0.12,
        0.4 + this._nextRand() * 0.12,
        Math.min(1.0, 0.88 + comboBoost * 0.3),
        (i % 2 === 0 ? 1 : -1) * (3.2 + this._nextRand() * 2.2),
        0.24,
        tint,
        2.1
      );
    }
  }

  _onPowerupActivated(payload) {
    if (this._destroyed) return;
    const type = payload?.type || POWERUP_TYPES.MAGNET;
    const x = this.player ? this.player.x : (payload?.x ?? 0);
    const y = this.player ? this.player.y + 0.92 : (payload?.y ?? 1.0);
    const z = this.player ? this.player.z : (payload?.z ?? 0);

    const palette = POWERUP_SPARKLE_TINTS[type] || COIN_SPARKLE_TINTS;
    const phase = this._nextRand() * 0.5;

    // 8 radiant star bursts in an expanding celebratory ring around the runner
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TWO_PI + phase;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const speedOut = 2.55 + (i % 2) * 0.55;
      const tint = palette[i % palette.length];

      this._spawnSparkle(
        x + ca * 0.32,
        y + (i % 2 === 0 ? 0.08 : -0.08),
        z + sa * 0.32,
        ca * speedOut,
        1.15 + (i % 3) * 0.38,
        sa * speedOut * 0.85,
        0.3,
        0.84,
        0.16,
        0.58 + (i % 2) * 0.08,
        1.0,
        (i % 2 === 0 ? 1 : -1) * 4.2,
        0.18,
        tint,
        1.8
      );
    }

    if (type === POWERUP_TYPES.BUBBLE_SHIELD) {
      this._activateBubbleShield();
    }
  }

  _onPowerupExpired(payload) {
    if (this._destroyed) return;
    if (payload?.type === POWERUP_TYPES.BUBBLE_SHIELD) {
      // Never override an active shield-break pop burst!
      if (this._shieldState === 'active' || this._shieldState === 'pop_in') {
        this._shieldState = 'fading';
        this._shieldAnimTime = 0;
      }
    }
  }

  _onSpeedTierUp(_payload) {
    if (this._destroyed) return;
    const x = this.player ? this.player.x : 0;
    const y = this.player ? this.player.y + 1.08 : 1.1;
    const z = this.player ? this.player.z : 0;

    // 6 sunny celebratory sparkles around the runner
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TWO_PI + 0.25;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const tint = TIER_SPARKLE_TINTS[i % TIER_SPARKLE_TINTS.length];

      this._spawnSparkle(
        x + ca * 0.42,
        y + (i % 2 === 0 ? 0.16 : -0.06),
        z + sa * 0.34,
        ca * 2.35,
        1.65 + (i % 3) * 0.35,
        sa * 1.9,
        0.28,
        0.8,
        0.14,
        0.56 + (i % 2) * 0.08,
        0.98,
        (i % 2 === 0 ? 1 : -1) * 3.8,
        0.15,
        tint,
        1.5
      );
    }
  }

  _onShieldBroken(payload) {
    if (this._destroyed) return;
    const x = payload?.x ?? (this.player ? this.player.x : 0);
    const y = payload?.y ?? (this.player ? this.player.y + 0.9 : 0.9);
    const z = payload?.z ?? (this.player ? this.player.z : 0);

    // 8 pearlescent-aqua / lavender / gold bubble-pop bursts
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TWO_PI + 0.18;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const elev = (i % 2 === 0 ? 1 : -1) * 0.42;
      const speedOut = 3.25 + (i % 2) * 0.65;
      const tint = SHIELD_BREAK_TINTS[i % SHIELD_BREAK_TINTS.length];

      this._spawnSparkle(
        x + ca * 0.55,
        y + elev * 0.4,
        z + sa * 0.55,
        ca * speedOut,
        1.45 + elev * 1.65,
        sa * speedOut * 0.85,
        0.34,
        0.92,
        0.16,
        0.56 + (i % 2) * 0.1,
        1.0,
        (i % 2 === 0 ? 1 : -1) * 5.0,
        0.16,
        tint,
        2.0
      );
    }

    // Trigger Bubble Shield quick expand-and-fade burst (scale 1.0 -> 1.65, opacity -> 0)
    this._shieldState = 'popping';
    this._shieldAnimTime = 0;
    this._shieldScale = Math.max(1.0, this._shieldScale);
    this._shieldOpacity = 1.0;
    this._shieldMesh.visible = true;
    this._shieldUniforms.uPulse.value = 0;
    this._shieldUniforms.uPopFlash.value = 0.9;
  }

  _onGameOver() {
    this._rollEmitRemaining = 0;
    if (this._shieldState !== 'popping') {
      this._hideBubbleShield();
    }
  }

  _activateBubbleShield() {
    this._shieldState = 'pop_in';
    this._shieldAnimTime = 0;
    this._shieldScale = 0.2;
    this._shieldOpacity = 0.0;
    this._shieldMesh.visible = true;
    this._shieldMesh.scale.setScalar(0.2);
    this._shieldUniforms.uOpacity.value = 0.0;
    this._shieldUniforms.uPulse.value = 0.0;
    this._shieldUniforms.uPopFlash.value = 0.35;
  }

  _hideBubbleShield() {
    this._shieldState = 'hidden';
    this._shieldAnimTime = 0;
    this._shieldScale = 0.2;
    this._shieldOpacity = 0.0;
    this._shieldMesh.visible = false;
    this._shieldMesh.scale.setScalar(0.2);
    this._shieldUniforms.uOpacity.value = 0.0;
    this._shieldUniforms.uPulse.value = 0.0;
    this._shieldUniforms.uPopFlash.value = 0.0;
  }

  // =========================================================================
  // Per-Frame Update (STRICTLY ZERO Heap Allocations)
  // =========================================================================

  /**
   * Advance all pooled dust puffs, golden sparkles, continuous roll emitter,
   * and iridescent Bubble Shield dome. ZERO heap allocations.
   * @param {number} dt Clamped delta time in seconds
   * @param {number} speed Active world scroll speed in m/s
   * @param {string} phase Current GameState phase ('MENU' | 'PLAYING' | 'PAUSED' | 'GAMEOVER')
   */
  update(dt, speed = 0, phase = PHASES.PLAYING) {
    if (this._destroyed || !Number.isFinite(dt) || dt <= 0) return;
    if (phase === PHASES.PAUSED) return;

    const clampedDt = dt > MAX_DT ? MAX_DT : dt;
    this._elapsed += clampedDt;

    const activeTrackSpeed = phase === PHASES.PLAYING && speed > 0 ? speed : 0;

    // 1. Continuous ground-roll dust puff emitter
    if (this._rollEmitRemaining > 0) {
      if (phase !== PHASES.PLAYING) {
        this._rollEmitRemaining = 0;
      } else if (this.player && (!this.player.isRolling || !this.player.isGrounded)) {
        this._rollEmitRemaining = 0;
      } else {
        this._rollEmitRemaining -= clampedDt;
        this._rollEmitCooldown -= clampedDt;
        if (this._rollEmitCooldown <= 0) {
          this._rollEmitCooldown = ROLL_EMIT_INTERVAL_SEC;
          const rx = this.player ? this.player.x : this._rollFallbackX;
          const ry = this.player ? this.player.y : this._rollFallbackY;
          const rz = this.player ? this.player.z : this._rollFallbackZ;
          const jitterX = (this._nextRand() - 0.5) * 0.34;
          const palette = ry > 0.4 ? DUST_ROOF_TINTS : DUST_GROUND_TINTS;
          const tint = palette[this._seq % palette.length];

          this._spawnDust(
            rx + jitterX,
            ry + 0.13,
            rz + 0.28,
            jitterX * 1.8,
            0.72 + this._nextRand() * 0.3,
            0.95 + this._nextRand() * 0.45,
            0.22,
            0.64,
            0.34,
            0.58,
            (jitterX >= 0 ? 1 : -1) * 1.9,
            0.74,
            tint
          );
        }
      }
    }

    // 2. Update pooled Dust Puffs
    const dustItems = this._dustPool.activeItems;
    for (let i = dustItems.length - 1; i >= 0; i--) {
      const p = dustItems[i];
      p.age += clampedDt;
      if (p.age >= p.maxAge) {
        this._dustPool.release(p);
        continue;
      }

      const t = p.age / p.maxAge;
      const damp = Math.exp(-p.drag * clampedDt);
      p.vx *= damp;
      p.vy *= damp;
      p.vz *= damp;

      p.x += p.vx * clampedDt;
      p.y += p.vy * clampedDt;
      p.z += (p.vz + activeTrackSpeed * p.trackCarry) * clampedDt;
      p.rot += p.rotSpeed * clampedDt;

      // Smooth ease-out expansion & soft fade
      const easeOut = 1 - (1 - t) * (1 - t);
      const scale = p.startScale + (p.endScale - p.startScale) * easeOut;
      const fadeIn = t < 0.14 ? t / 0.14 : 1.0;
      const fadeOut = (1 - t) * (1 - t);
      const opacity = p.startOpacity * fadeIn * fadeOut;

      p.sprite.position.set(p.x, p.y, p.z);
      p.sprite.scale.set(scale, scale, 1);
      p.material.opacity = opacity;
      p.material.rotation = p.rot;
    }

    // 3. Update pooled Golden Sparkles
    const sparkleItems = this._sparklePool.activeItems;
    for (let i = sparkleItems.length - 1; i >= 0; i--) {
      const p = sparkleItems[i];
      p.age += clampedDt;
      if (p.age >= p.maxAge) {
        this._sparklePool.release(p);
        continue;
      }

      const t = p.age / p.maxAge;
      const damp = Math.exp(-p.drag * clampedDt);
      p.vx *= damp;
      p.vy = p.vy * damp - p.gravity * clampedDt;
      p.vz *= damp;

      p.x += p.vx * clampedDt;
      p.y += p.vy * clampedDt;
      p.z += (p.vz + activeTrackSpeed * p.trackCarry) * clampedDt;
      p.rot += p.rotSpeed * clampedDt;

      // Snappy pop-out up to peakScale (first 28%), then twinkle shrink & fade
      let scale;
      if (t < 0.28) {
        const u = t / 0.28;
        const ease = 1 - (1 - u) * (1 - u);
        scale = p.startScale + (p.peakScale - p.startScale) * ease;
      } else {
        const u = (t - 0.28) / 0.72;
        scale = p.peakScale + (p.endScale - p.peakScale) * (u * u);
      }

      const fade = t < 0.22 ? 1.0 : 1.0 - (t - 0.22) / 0.78;
      const opacity = p.startOpacity * fade * fade;

      p.sprite.position.set(p.x, p.y, p.z);
      p.sprite.scale.set(scale, scale, 1);
      p.material.opacity = opacity;
      p.material.rotation = p.rot;
    }

    // 4. Update Translucent Iridescent Bubble Shield Dome
    this._updateBubbleShield(clampedDt, phase);
  }

  _updateBubbleShield(dt, phase) {
    const slot = this.gameState?.activePowerups?.[POWERUP_TYPES.BUBBLE_SHIELD];
    const isShieldActiveInState = Boolean(
      phase === PHASES.PLAYING && slot && slot.active && slot.remaining > 0
    );

    // Sync defensively if shield was enabled in GameState directly
    if (isShieldActiveInState && this._shieldState === 'hidden') {
      this._activateBubbleShield();
    }

    if (this._shieldState === 'hidden') return;

    this._shieldUniforms.uTime.value = this._elapsed;
    this._shieldAnimTime += dt;

    if (this._shieldState === 'pop_in') {
      const t = Math.min(1, this._shieldAnimTime / SHIELD_POP_IN_SEC);
      // Soft bouncy ease-out-back from 0.2 -> 1.0
      const inv = 1 - t;
      const overshoot = 1 - inv * inv * inv + Math.sin(t * Math.PI) * 0.08;
      this._shieldScale = 0.2 + 0.8 * Math.min(1.06, overshoot);
      this._shieldOpacity = Math.min(1.0, t * 1.25);

      this._shieldMesh.scale.setScalar(this._shieldScale);
      this._shieldUniforms.uOpacity.value = this._shieldOpacity;
      this._shieldUniforms.uPulse.value = 0;
      this._shieldUniforms.uPopFlash.value = (1 - t) * 0.35;

      if (t >= 1) {
        this._shieldState = 'active';
        this._shieldAnimTime = 0;
        this._shieldScale = 1.0;
        this._shieldOpacity = 1.0;
        this._shieldMesh.scale.setScalar(1.0);
        this._shieldUniforms.uOpacity.value = 1.0;
        this._shieldUniforms.uPopFlash.value = 0;
      }
      return;
    }

    if (this._shieldState === 'active') {
      if (!isShieldActiveInState && this.gameState) {
        this._shieldState = 'fading';
        this._shieldAnimTime = 0;
        return;
      }

      const remaining = slot ? slot.remaining : 10;
      let breath = 1.0 + Math.sin(this._elapsed * 3.4) * 0.028;
      let pulse = 0;

      if (remaining < SHIELD_WARN_THRESHOLD_SEC) {
        const warnSpeed = 7.5 + (SHIELD_WARN_THRESHOLD_SEC - remaining) * 2.2;
        pulse = 0.5 + 0.5 * Math.sin(this._elapsed * warnSpeed);
        breath += pulse * 0.036;
      }

      this._shieldScale = breath;
      this._shieldOpacity = 1.0;
      this._shieldMesh.scale.setScalar(breath);
      this._shieldMesh.rotation.y += dt * 0.45;
      this._shieldUniforms.uOpacity.value = 1.0;
      this._shieldUniforms.uPulse.value = pulse * 0.85;
      this._shieldUniforms.uPopFlash.value = 0;
      return;
    }

    if (this._shieldState === 'fading') {
      const t = Math.min(1, this._shieldAnimTime / SHIELD_EXPIRE_FADE_SEC);
      this._shieldScale = 1.0 - t * 0.25;
      this._shieldOpacity = 1.0 - t;
      this._shieldMesh.scale.setScalar(this._shieldScale);
      this._shieldUniforms.uOpacity.value = this._shieldOpacity;
      this._shieldUniforms.uPulse.value = 0;
      this._shieldUniforms.uPopFlash.value = 0;

      if (t >= 1) {
        this._hideBubbleShield();
      }
      return;
    }

    if (this._shieldState === 'popping') {
      const t = Math.min(1, this._shieldAnimTime / SHIELD_POP_OUT_SEC);
      const inv = 1 - t;
      const easeOut = 1 - inv * inv * inv;
      this._shieldScale = 1.0 + easeOut * 0.65; // Smooth expand 1.0 -> 1.65
      this._shieldOpacity = Math.max(0, 1.0 - t * t); // Smooth fade 1.0 -> 0

      this._shieldMesh.scale.setScalar(this._shieldScale);
      this._shieldUniforms.uOpacity.value = this._shieldOpacity;
      this._shieldUniforms.uPulse.value = 0;
      this._shieldUniforms.uPopFlash.value = (1 - t) * 0.85;

      if (t >= 1) {
        this._hideBubbleShield();
      }
    }
  }

  // =========================================================================
  // Lifecycle, Diagnostics & Cleanup
  // =========================================================================

  /**
   * Release all active particles, stop emitters, and hide Bubble Shield dome.
   */
  reset() {
    this._dustPool.releaseAll();
    this._sparklePool.releaseAll();
    this._rollEmitRemaining = 0;
    this._rollEmitCooldown = 0;
    this._hideBubbleShield();
  }

  /**
   * Return active, available, and totalCreated stats for both VFX ObjectPools.
   */
  getPoolStats() {
    return {
      dustPuff: {
        active: this._dustPool.activeCount,
        available: this._dustPool.availableCount,
        totalCreated: this._dustPool.totalCreated,
      },
      sparkle: {
        active: this._sparklePool.activeCount,
        available: this._sparklePool.availableCount,
        totalCreated: this._sparklePool.totalCreated,
      },
    };
  }

  /**
   * Return read-only Bubble Shield animation state for QA verification.
   */
  getShieldState() {
    return {
      state: this._shieldState,
      visible: this._shieldMesh.visible,
      scale: this._shieldScale,
      opacity: this._shieldOpacity,
      attachedToEffectsGroup: Boolean(
        this.player &&
          typeof this.player.getVisualAnchor === 'function' &&
          this._shieldParent === this.player.getVisualAnchor().effectsGroup
      ),
    };
  }

  /**
   * Unsubscribe all EventBus listeners, detach meshes, and dispose GPU resources.
   */
  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;

    for (let i = 0; i < this._unsubs.length; i++) {
      this._unsubs[i]();
    }
    this._unsubs.length = 0;

    this.reset();

    if (this._shieldParent && this._shieldMesh) {
      this._shieldParent.remove(this._shieldMesh);
    }
    if (this.scene && this.rootGroup) {
      this.scene.remove(this.rootGroup);
    }

    for (let i = 0; i < this._geometries.length; i++) {
      this._geometries[i].dispose();
    }
    for (let i = 0; i < this._materials.length; i++) {
      this._materials[i].dispose();
    }
    this._geometries.length = 0;
    this._materials.length = 0;
  }
}

export default VFXManager;
