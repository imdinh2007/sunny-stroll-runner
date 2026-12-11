/**
 * Sunny Stroll — Pattern Spawner, Obstacles, Coins & Power-Ups Manager
 *
 * Pre-allocates all 3D obstacle, coin, and power-up meshes in ObjectPools during
 * construction so runtime update(), getSupportSurfaceY(), and checkCollisions()
 * perform ZERO heap allocations.
 */

import * as THREE from 'three';
import {
  ARCH_CLEARANCE_Y,
  ARCH_DEPTH,
  ARCH_TOP_Y,
  ARCH_WIDTH,
  COIN_PICKUP_RADIUS,
  COIN_RADIUS,
  CRATE_DEPTH,
  CRATE_HEIGHT,
  CRATE_WIDTH,
  ICON_INDEX,
  LANE_X,
  MAGNET_PULL_RADIUS,
  MAGNET_PULL_SPEED,
  PLAYER_HALF_DEPTH,
  PLAYER_HALF_WIDTH,
  PLAYER_ROLL_HEIGHT,
  PLAYER_STAND_HEIGHT,
  PLAYER_Z,
  POWERUP_TYPES,
  RAMP_HEIGHT,
  RAMP_LENGTH,
  RAMP_WIDTH,
  ROOF_LAND_TOLERANCE,
  TRAM_HEIGHT,
  TRAM_LENGTH,
  TRAM_ROOF_Y,
  TRAM_WIDTH,
} from '../core/Config.js';
import { ObjectPool } from '../core/ObjectPool.js';
import { pickPattern } from './PatternLibrary.js';

// Pool capacities (frozen budgets matched to active track window)
const POOL_SIZE_CRATE = 20;
const POOL_SIZE_ARCH = 14;
const POOL_SIZE_TRAM = 16;
const POOL_SIZE_RAMP = 12;
const POOL_SIZE_COIN = 120;
const POOL_SIZE_POWERUP = 8;

// Track spawn / recycle horizon constants
const SAFE_RUNWAY_Z = -32;       // Clean obstacle-free runway from z = 0 to -32 (past -30)
const SPAWN_HORIZON_Z = -180;    // Continuously populate patterns ahead out to -180
const RECYCLE_Z = 18;            // Recycle items once safely past z > 18
const PATTERN_GAP = 7.0;         // Breathing seam between consecutive patterns

// Moving tram tuning
const MOVING_TRAM_EXTRA_SPEED = 5.5;
const MOVING_TRAM_ACTIVATE_Z = -78;
const MOVING_TRAM_SAFE_CLEARANCE = 11.0;

// Power-up pacing & pickup
const POWERUP_MIN_INTERVAL = 105;
const POWERUP_MAX_INTERVAL = 155;
const POWERUP_PICKUP_RADIUS = 1.35;

// Pre-computed half dimensions
const HALF_CRATE_W = CRATE_WIDTH * 0.5;
const HALF_CRATE_D = CRATE_DEPTH * 0.5;
const HALF_ARCH_W = ARCH_WIDTH * 0.5;
const HALF_ARCH_D = ARCH_DEPTH * 0.5;
const HALF_TRAM_W = TRAM_WIDTH * 0.5;
const HALF_TRAM_D = TRAM_LENGTH * 0.5;
const HALF_RAMP_W = RAMP_WIDTH * 0.5;
const HALF_RAMP_D = RAMP_LENGTH * 0.5;

const MAGNET_RADIUS_SQ = MAGNET_PULL_RADIUS * MAGNET_PULL_RADIUS;
const COIN_PICKUP_SQ = (COIN_PICKUP_RADIUS + 0.12) * (COIN_PICKUP_RADIUS + 0.12);
const POWERUP_PICKUP_SQ = POWERUP_PICKUP_RADIUS * POWERUP_PICKUP_RADIUS;

export class SpawnerManager {
  /**
   * @param {THREE.Scene} scene
   * @param {import('../core/AssetLoader.js').AssetLoader} assetLoader
   * @param {import('../core/GameState.js').GameState} gameState
   * @param {import('../core/EventBus.js').EventBus} eventBus
   */
  constructor(scene, assetLoader, gameState, eventBus) {
    this.scene = scene;
    this.assetLoader = assetLoader;
    this.gameState = gameState;
    this.eventBus = eventBus;

    // Single scene container for all pooled spawner objects
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'SpawnerRoot';
    if (this.scene) {
      this.scene.add(this.rootGroup);
    }

    // Track spawning state
    this._spawnCursorZ = SAFE_RUNWAY_Z;
    this._spawnedDistance = Math.abs(SAFE_RUNWAY_Z);
    this._lastPatternId = null;
    this._elapsedTime = 0;

    // Fair 3-bag power-up rotation (Magnet Basket, Cloud Boots, Bubble Shield)
    this._powerupBag = [
      POWERUP_TYPES.MAGNET,
      POWERUP_TYPES.CLOUD_BOOTS,
      POWERUP_TYPES.BUBBLE_SHIELD,
    ];
    this._powerupBagIdx = 0;
    this._nextPowerupAt = 105;

    // Pre-allocated collision return object (zero-GC)
    this._collisionResult = {
      hitType: 'none',
      obstacleType: null,
      x: 0,
      y: 0,
      z: 0,
    };

    // Build shared textures, geometries, and materials once
    this._initSharedResources();

    // Pre-allocate all ObjectPools up front
    this._cratePool = new ObjectPool(
      () => this._createCrateInstance(),
      (item) => this._resetObstacleItem(item),
      POOL_SIZE_CRATE
    );
    this._archPool = new ObjectPool(
      () => this._createArchInstance(),
      (item) => this._resetObstacleItem(item),
      POOL_SIZE_ARCH
    );
    this._tramPool = new ObjectPool(
      () => this._createTramInstance(),
      (item) => this._resetTramItem(item),
      POOL_SIZE_TRAM
    );
    this._rampPool = new ObjectPool(
      () => this._createRampInstance(),
      (item) => this._resetObstacleItem(item),
      POOL_SIZE_RAMP
    );
    this._coinPool = new ObjectPool(
      () => this._createCoinInstance(),
      (item) => this._resetCoinItem(item),
      POOL_SIZE_COIN
    );
    this._powerupPool = new ObjectPool(
      () => this._createPowerupInstance(),
      (item) => this._resetPowerupItem(item),
      POOL_SIZE_POWERUP
    );

    // Pre-allocated array of obstacle pools for zero-GC iteration
    this._obstaclePools = [
      this._cratePool,
      this._archPool,
      this._tramPool,
      this._rampPool,
    ];

    // Pre-populate opening track immediately so title screen & start look lush
    this.reset();
  }

  // =========================================================================
  // Public API
  // =========================================================================

  /**
   * Release all pools back to inactive, reset spawn cursor, and pre-populate opening patterns.
   */
  reset() {
    this._cratePool.releaseAll();
    this._archPool.releaseAll();
    this._tramPool.releaseAll();
    this._rampPool.releaseAll();
    this._coinPool.releaseAll();
    this._powerupPool.releaseAll();

    this._spawnCursorZ = SAFE_RUNWAY_Z;
    this._spawnedDistance = Math.abs(SAFE_RUNWAY_Z);
    this._lastPatternId = null;
    this._elapsedTime = 0;

    this._shufflePowerupBag(null);
    this._powerupBagIdx = 0;
    // First cozy power-up arrives cleanly around 100–130m
    this._nextPowerupAt = 100 + Math.random() * 30;

    // Opening welcoming ribbon of Golden Star Coins on the clean safe runway (z = -14 to -24)
    for (let i = 0; i < 5; i++) {
      this._spawnCoin(0, -14.5 - i * 2.4, 0.95, 0.025);
    }

    this._fillHorizon();
  }

  /**
   * Per-frame spawner update (STRICTLY ZERO heap allocations).
   *
   * @param {number} dt Clamped delta time in seconds
   * @param {number} speed Current forward scroll speed in m/s
   * @param {number} distance Current run distance in meters
   * @param {object | null} [playerCollider] Current player collider snapshot
   */
  update(dt, speed, distance, playerCollider = null) {
    if (dt <= 0) return;

    this._elapsedTime += dt;
    const dz = speed * dt;
    this._spawnCursorZ += dz;

    // 1. Update Crates
    const crates = this._cratePool.activeItems;
    for (let i = crates.length - 1; i >= 0; i--) {
      const item = crates[i];
      item.prevZ = item.z;
      item.z += dz;
      item.mesh.position.z = item.z;
      if (item.z - item.halfDepth > RECYCLE_Z) {
        this._cratePool.release(item);
      }
    }

    // 2. Update Floral Arches
    const arches = this._archPool.activeItems;
    for (let i = arches.length - 1; i >= 0; i--) {
      const item = arches[i];
      item.prevZ = item.z;
      item.z += dz;
      item.mesh.position.z = item.z;
      if (item.z - item.halfDepth > RECYCLE_Z) {
        this._archPool.release(item);
      }
    }

    // 3. Update Wooden Ramps
    const ramps = this._rampPool.activeItems;
    for (let i = ramps.length - 1; i >= 0; i--) {
      const item = ramps[i];
      item.prevZ = item.z;
      item.z += dz;
      item.mesh.position.z = item.z;
      if (item.z - item.halfDepth > RECYCLE_Z) {
        this._rampPool.release(item);
      }
    }

    // 4. Update Pastel Trams (stationary & gently gliding moving commuters)
    const trams = this._tramPool.activeItems;
    const movingDz = (speed + MOVING_TRAM_EXTRA_SPEED) * dt;
    for (let i = trams.length - 1; i >= 0; i--) {
      const item = trams[i];
      item.prevZ = item.z;

      if (item.moving && item.z > MOVING_TRAM_ACTIVATE_Z && this._canMovingTramAdvance(item)) {
        item.z += movingDz;
        if (item.beamGroup) {
          item.beamGroup.visible = true;
          const pulse = 0.88 + Math.sin(this._elapsedTime * 7.5 + item.phase) * 0.12;
          item.beamGroup.scale.set(pulse, pulse, 1);
        }
      } else {
        item.z += dz;
      }

      item.mesh.position.z = item.z;
      if (item.z - item.halfDepth > RECYCLE_Z) {
        this._tramPool.release(item);
      }
    }

    // 5. Update Golden Star Coins (spin, bob, Magnet Basket pull, recycle)
    const magnetActive =
      playerCollider !== null &&
      this.gameState &&
      this.gameState.isPowerupActive(POWERUP_TYPES.MAGNET);
    const targetX = playerCollider ? (playerCollider.x ?? 0) : 0;
    const targetY = playerCollider ? ((playerCollider.y ?? playerCollider.minY ?? 0) + 0.85) : 0.85;
    const targetZ = playerCollider ? (playerCollider.z ?? PLAYER_Z) : PLAYER_Z;
    const pullSpeed = Math.max(MAGNET_PULL_SPEED, speed + 14.0);
    const pullStep = pullSpeed * dt;
    const spinStep = dt * 3.1;
    const elapsed = this._elapsedTime;

    const coins = this._coinPool.activeItems;
    for (let i = coins.length - 1; i >= 0; i--) {
      const coin = coins[i];
      coin.prevZ = coin.z;

      let pulling = false;
      if (magnetActive) {
        const dx = targetX - coin.x;
        const dy = targetY - coin.y;
        const cdz = targetZ - coin.z;
        const distSq = dx * dx + dy * dy + cdz * cdz;
        if (coin.magnetized || (distSq <= MAGNET_RADIUS_SQ && coin.z < 3.5)) {
          coin.magnetized = true;
          pulling = true;
          const dist = Math.sqrt(distSq);
          if (dist <= pullStep || dist < 0.001) {
            coin.x = targetX;
            coin.y = targetY;
            coin.z = targetZ;
          } else {
            const inv = pullStep / dist;
            coin.x += dx * inv;
            coin.y += dy * inv;
            coin.z += cdz * inv;
          }
        }
      }

      if (!pulling) {
        coin.z += dz;
      }

      const bobOffset = pulling ? 0 : Math.sin(elapsed * 4.2 + coin.phase) * 0.11;
      coin.mesh.position.x = coin.x;
      coin.mesh.position.z = coin.z;
      coin.visual.position.y = coin.y + bobOffset;
      coin.visual.rotation.y += spinStep;

      // Keep blob shadow neatly projected on the support surface; hide when flying via magnet
      if (coin.shadow) {
        if (coin.magnetized) {
          coin.shadow.visible = false;
        } else {
          coin.shadow.visible = true;
          coin.shadow.position.y = coin.shadowBaseY;
          const heightAbove = Math.max(0, coin.y - coin.shadowBaseY);
          const s = Math.max(0.45, 1.0 - heightAbove * 0.18);
          coin.shadow.scale.set(s, s, 1);
        }
      }

      if (coin.z > RECYCLE_Z) {
        this._coinPool.release(coin);
      }
    }

    // 6. Update Floating Cozy Power-Ups
    const powerups = this._powerupPool.activeItems;
    for (let i = powerups.length - 1; i >= 0; i--) {
      const pu = powerups[i];
      pu.prevZ = pu.z;
      pu.z += dz;

      const bob = Math.sin(elapsed * 3.4 + pu.phase) * 0.16;
      const breathe = 1.0 + Math.sin(elapsed * 5.0 + pu.phase) * 0.055;
      pu.mesh.position.z = pu.z;
      pu.badgeGroup.position.y = pu.y + bob;
      pu.badgeGroup.scale.set(breathe, breathe, breathe);
      pu.outerRing.rotation.z += dt * 1.9;
      pu.outerRing.rotation.y += dt * 1.4;
      pu.innerRing.rotation.z -= dt * 2.6;
      pu.innerRing.rotation.x += dt * 1.1;

      if (pu.z > RECYCLE_Z) {
        this._powerupPool.release(pu);
      }
    }

    // 7. Spawn upcoming track patterns out to horizon
    this._fillHorizon();
  }

  /**
   * Compute the exact walkable support surface Y under the player (0 = ground,
   * 0..2.55 = ramp slope, 2.55 = tram roof). Zero heap allocations.
   *
   * @param {number} playerX
   * @param {number} playerZ
   * @param {number} playerY
   * @param {number} [playerVy=0]
   * @returns {number}
   */
  getSupportSurfaceY(playerX, playerZ, playerY, playerVy = 0) {
    let supportY = 0;

    // 1. Check Wooden Ramps (generous X overlap + seamless crest handoff onto tram)
    const rampXReach = HALF_RAMP_W + PLAYER_HALF_WIDTH * 0.85;
    const ramps = this._rampPool.activeItems;
    for (let i = 0; i < ramps.length; i++) {
      const ramp = ramps[i];
      if (Math.abs(playerX - ramp.x) > rampXReach) continue;

      const frontZ = ramp.z + HALF_RAMP_D; // entry at y = 0
      const backZ = ramp.z - HALF_RAMP_D;  // crest at y = 2.55
      if (playerZ > frontZ + 0.45 || playerZ < backZ - 0.65) continue;

      let t = (frontZ - playerZ) / RAMP_LENGTH;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;

      const rampY = t * RAMP_HEIGHT;
      // Allow climbing smoothly from front/above without teleporting ground-side swipers
      if (playerY >= rampY - 0.95 && rampY > supportY) {
        supportY = rampY;
      }
    }

    // 2. Check Pastel Tram Rooftops (generous X overlap + seam forgiveness + fast-fall catch)
    const tramXReach = HALF_TRAM_W + PLAYER_HALF_WIDTH * 0.85;
    // Expand downward catch tolerance slightly during fast-fall so high-speed slams never tunnel
    let roofTol = ROOF_LAND_TOLERANCE;
    if (playerVy < -8) {
      const extra = Math.abs(playerVy) * 0.025;
      roofTol = Math.min(1.15, ROOF_LAND_TOLERANCE + extra);
    }
    const minRoofCatchY = TRAM_ROOF_Y - roofTol;

    if (playerY >= minRoofCatchY) {
      const trams = this._tramPool.activeItems;
      for (let i = 0; i < trams.length; i++) {
        const tram = trams[i];
        if (Math.abs(playerX - tram.x) > tramXReach) continue;

        const frontZ = tram.z + HALF_TRAM_D;
        const backZ = tram.z - HALF_TRAM_D;
        if (playerZ <= frontZ + 0.55 && playerZ >= backZ - 0.45) {
          if (TRAM_ROOF_Y > supportY) {
            supportY = TRAM_ROOF_Y;
          }
        }
      }
    }

    return supportY;
  }

  /**
   * Evaluate collectibles (coins & power-ups) and obstacle collisions for the player.
   * Returns a single pre-allocated result object (ZERO heap allocations).
   *
   * @param {object | null} playerCollider
   * @returns {{ hitType: 'none' | 'side_bump' | 'bonk' | 'shield_absorbed', obstacleType: string | null, x: number, y: number, z: number }}
   */
  checkCollisions(playerCollider) {
    const res = this._collisionResult;
    res.hitType = 'none';
    res.obstacleType = null;

    if (!playerCollider) {
      res.x = 0;
      res.y = 0;
      res.z = PLAYER_Z;
      return res;
    }

    const px = playerCollider.x ?? 0;
    const py = playerCollider.y ?? playerCollider.minY ?? 0;
    const pz = playerCollider.z ?? PLAYER_Z;
    const minY = playerCollider.minY ?? py;
    const maxY =
      playerCollider.maxY ??
      (py + (playerCollider.isRolling ? PLAYER_ROLL_HEIGHT : PLAYER_STAND_HEIGHT));
    const halfW = playerCollider.halfWidth ?? PLAYER_HALF_WIDTH;
    const halfD = playerCollider.halfDepth ?? PLAYER_HALF_DEPTH;
    const centerY = (minY + maxY) * 0.5;
    const isInvulnerable = Boolean(playerCollider.isInvulnerable);
    const isSwitchingLane =
      Boolean(playerCollider.isSwitchingLane) ||
      (playerCollider.laneIndex !== undefined &&
        playerCollider.prevLaneIndex !== undefined &&
        playerCollider.laneIndex !== playerCollider.prevLaneIndex);

    res.x = px;
    res.y = py;
    res.z = pz;

    // 1. Collect Golden Star Coins (swept Z distance check so fast speeds never skip coins)
    const coins = this._coinPool.activeItems;
    for (let i = coins.length - 1; i >= 0; i--) {
      const coin = coins[i];
      const dx = px - coin.x;
      const dy = centerY - coin.y;
      // Swept Z distance between [min(prevZ, z), max(prevZ, z)] and pz
      const minZ = coin.prevZ < coin.z ? coin.prevZ : coin.z;
      const maxZ = coin.prevZ > coin.z ? coin.prevZ : coin.z;
      const dz = pz < minZ ? minZ - pz : pz > maxZ ? pz - maxZ : 0;

      if (dx * dx + dy * dy + dz * dz <= COIN_PICKUP_SQ) {
        if (this.gameState) {
          this.gameState.addCoin(coin.x, coin.y, coin.z);
        }
        this._coinPool.release(coin);
      }
    }

    // 2. Collect Cozy Power-Ups (before obstacle checks so grabbing a shield saves you!)
    const powerups = this._powerupPool.activeItems;
    for (let i = powerups.length - 1; i >= 0; i--) {
      const pu = powerups[i];
      const dx = px - pu.x;
      const dy = centerY - pu.y;
      const minZ = pu.prevZ < pu.z ? pu.prevZ : pu.z;
      const maxZ = pu.prevZ > pu.z ? pu.prevZ : pu.z;
      const dz = pz < minZ ? minZ - pz : pz > maxZ ? pz - maxZ : 0;

      if (dx * dx + dy * dy + dz * dz <= POWERUP_PICKUP_SQ) {
        if (this.gameState) {
          this.gameState.activatePowerup(pu.type, pu.x, pu.y, pu.z);
        }
        this._powerupPool.release(pu);
      }
    }

    // Invulnerable grace window (post-shield bounce) skips obstacle harm
    if (isInvulnerable) {
      return res;
    }

    let hitType = 'none';
    let obstacleType = null;
    let hitX = px;
    let hitY = centerY;
    let hitZ = pz;

    // 3. Check Ramps (never hurts from front or top; side-bump only if swiping into thick back half on ground)
    const ramps = this._rampPool.activeItems;
    const rampHitHalfW = HALF_RAMP_W + halfW - 0.08;
    for (let i = 0; i < ramps.length; i++) {
      const ramp = ramps[i];
      const dx = px - ramp.x;
      const absDx = Math.abs(dx);
      if (absDx >= rampHitHalfW) continue;

      const backZ = ramp.z - HALF_RAMP_D;
      // Only thick back half (from mid-ramp to tall rear face) can side-bump
      if (pz > ramp.z + 0.15 || pz < backZ - halfD + 0.15) continue;

      const frontZ = ramp.z + HALF_RAMP_D;
      let t = (frontZ - pz) / RAMP_LENGTH;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const rampSurfaceY = t * RAMP_HEIGHT;

      if (minY < rampSurfaceY - 0.95 && (isSwitchingLane || absDx > HALF_RAMP_W * 0.55)) {
        if (hitType === 'none') {
          hitType = 'side_bump';
          obstacleType = 'ramp';
          hitX = ramp.x;
          hitY = minY + 0.6;
          hitZ = pz;
        }
      }
    }

    // 4. Check Pastel Trams
    const trams = this._tramPool.activeItems;
    const tramHitHalfW = HALF_TRAM_W + halfW - 0.08;
    for (let i = 0; i < trams.length; i++) {
      const tram = trams[i];
      const dx = px - tram.x;
      const absDx = Math.abs(dx);
      if (absDx >= tramHitHalfW) continue;

      const frontZ = tram.z + HALF_TRAM_D;
      const prevBackZ = tram.prevZ - HALF_TRAM_D;

      // Swept Z overlap check
      if (frontZ < pz - halfD + 0.12 || prevBackZ > pz + halfD - 0.12) continue;

      // SAFE if running or landing on rooftop
      if (minY >= TRAM_ROOF_Y - ROOF_LAND_TOLERANCE) continue;
      // Extra seam forgiveness right at the front lip while stepping off a ramp
      if (minY >= TRAM_ROOF_Y - ROOF_LAND_TOLERANCE - 0.18 && pz > frontZ - 0.5) continue;

      // Side-bump vs head-on bonk:
      // If already alongside the tram body in Z (behind front face) and switching lanes or grazing outer strip
      const alongsideInZ = pz < frontZ - 0.35;
      const outerStrip = absDx > HALF_TRAM_W * 0.58;
      if ((alongsideInZ && (isSwitchingLane || outerStrip)) || (isSwitchingLane && absDx > HALF_TRAM_W * 0.72)) {
        if (hitType === 'none') {
          hitType = 'side_bump';
          obstacleType = 'tram';
          hitX = tram.x;
          hitY = centerY;
          hitZ = pz;
        }
      } else {
        hitType = 'bonk';
        obstacleType = 'tram';
        hitX = tram.x;
        hitY = centerY;
        hitZ = frontZ;
        break;
      }
    }

    // 5. Check Wooden Crates
    if (hitType !== 'bonk') {
      const crates = this._cratePool.activeItems;
      const crateHitHalfW = HALF_CRATE_W + halfW - 0.1;
      for (let i = 0; i < crates.length; i++) {
        const crate = crates[i];
        const dx = px - crate.x;
        const absDx = Math.abs(dx);
        if (absDx >= crateHitHalfW) continue;

        const frontZ = crate.z + HALF_CRATE_D;
        const prevBackZ = crate.prevZ - HALF_CRATE_D;
        if (frontZ < pz - halfD + 0.1 || prevBackZ > pz + halfD - 0.1) continue;

        // SAFE if jumped cleanly over crate
        if (minY >= CRATE_HEIGHT - 0.18) continue;

        const outerStrip = absDx > HALF_CRATE_W * 0.65;
        if ((isSwitchingLane && absDx > HALF_CRATE_W * 0.52) || (outerStrip && pz < frontZ - 0.2)) {
          if (hitType === 'none') {
            hitType = 'side_bump';
            obstacleType = 'crate';
            hitX = crate.x;
            hitY = CRATE_HEIGHT * 0.5;
            hitZ = crate.z;
          }
        } else {
          hitType = 'bonk';
          obstacleType = 'crate';
          hitX = crate.x;
          hitY = CRATE_HEIGHT * 0.6;
          hitZ = crate.z;
          break;
        }
      }
    }

    // 6. Check Floral Arches
    if (hitType !== 'bonk') {
      const arches = this._archPool.activeItems;
      const archHitHalfW = HALF_ARCH_W + halfW - 0.12;
      for (let i = 0; i < arches.length; i++) {
        const arch = arches[i];
        const dx = px - arch.x;
        const absDx = Math.abs(dx);
        if (absDx >= archHitHalfW) continue;

        const frontZ = arch.z + HALF_ARCH_D;
        const prevBackZ = arch.prevZ - HALF_ARCH_D;
        if (frontZ < pz - halfD + 0.12 || prevBackZ > pz + halfD - 0.12) continue;

        // SAFE if ducking/rolling underneath!
        if (maxY <= ARCH_CLEARANCE_Y + 0.08) continue;
        // SAFE if soaring over with Cloud Boots!
        if (minY >= ARCH_TOP_Y - 0.15) continue;

        if (isSwitchingLane && absDx > HALF_ARCH_W * 0.68) {
          if (hitType === 'none') {
            hitType = 'side_bump';
            obstacleType = 'arch';
            hitX = arch.x;
            hitY = ARCH_CLEARANCE_Y + 0.4;
            hitZ = arch.z;
          }
        } else {
          hitType = 'bonk';
          obstacleType = 'arch';
          hitX = arch.x;
          hitY = ARCH_CLEARANCE_Y + 0.5;
          hitZ = arch.z;
          break;
        }
      }
    }

    // 7. Bubble Shield Absorption on fatal bonk
    if (hitType === 'bonk' && !isInvulnerable && this.gameState) {
      if (this.gameState.consumeShield(px, py + 0.9, 0)) {
        this.clearHazardsNearPlayer(16);
        hitType = 'shield_absorbed';
      }
    }

    res.hitType = hitType;
    res.obstacleType = obstacleType;
    res.x = hitX;
    res.y = hitY;
    res.z = hitZ;
    return res;
  }

  /**
   * Release all obstacles overlapping the safety corridor [-radius, +6] around z = 0.
   * @param {number} [radius=16]
   */
  clearHazardsNearPlayer(radius = 16) {
    const minZ = -radius;
    const maxZ = 6;

    for (let p = 0; p < this._obstaclePools.length; p++) {
      const pool = this._obstaclePools[p];
      const list = pool.activeItems;
      for (let i = list.length - 1; i >= 0; i--) {
        const item = list[i];
        if (item.z + item.halfDepth >= minZ && item.z - item.halfDepth <= maxZ) {
          pool.release(item);
        }
      }
    }
  }

  /**
   * Return active, available, and totalCreated stats for every object pool (used by QA audit).
   */
  getPoolStats() {
    return {
      crate: {
        active: this._cratePool.activeCount,
        available: this._cratePool.availableCount,
        totalCreated: this._cratePool.totalCreated,
      },
      arch: {
        active: this._archPool.activeCount,
        available: this._archPool.availableCount,
        totalCreated: this._archPool.totalCreated,
      },
      tram: {
        active: this._tramPool.activeCount,
        available: this._tramPool.availableCount,
        totalCreated: this._tramPool.totalCreated,
      },
      ramp: {
        active: this._rampPool.activeCount,
        available: this._rampPool.availableCount,
        totalCreated: this._rampPool.totalCreated,
      },
      coin: {
        active: this._coinPool.activeCount,
        available: this._coinPool.availableCount,
        totalCreated: this._coinPool.totalCreated,
      },
      powerup: {
        active: this._powerupPool.activeCount,
        available: this._powerupPool.availableCount,
        totalCreated: this._powerupPool.totalCreated,
      },
    };
  }

  // =========================================================================
  // Pattern Spawning & Moving Tram Safety
  // =========================================================================

  _fillHorizon() {
    while (this._spawnCursorZ > SPAWN_HORIZON_Z) {
      const pattern = pickPattern(this._spawnedDistance, this._lastPatternId);
      this._spawnPattern(pattern, this._spawnCursorZ, this._spawnedDistance);
      this._lastPatternId = pattern.id;

      const stride = pattern.length + PATTERN_GAP;
      this._spawnCursorZ -= stride;
      this._spawnedDistance += stride;
    }
  }

  /**
   * Spawn a complete curated pattern starting at startZ.
   * @param {object} pattern
   * @param {number} startZ
   * @param {number} startDistance
   */
  _spawnPattern(pattern, startZ, startDistance) {
    const obstacles = pattern.obstacles;
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const worldZ = startZ + obs.zOffset;
      this._spawnObstacle(obs.type, obs.lane, worldZ, Boolean(obs.moving));
    }

    const coins = pattern.coins;
    for (let i = 0; i < coins.length; i++) {
      const c = coins[i];
      const worldZ = startZ + c.zOffset;
      const shadowBaseY = this._computeSurfaceYInPattern(obstacles, c.lane, c.zOffset, c.y);
      this._spawnCoin(c.lane, worldZ, c.y, shadowBaseY);
    }

    // Pace power-ups cleanly every 105–155m, rotating fairly across all 3 cozy power-ups
    if (startDistance >= this._nextPowerupAt && this._powerupPool.availableCount > 0) {
      let lane = 0;
      let zOffset = -pattern.length * 0.5;
      let y = 1.15;
      let requestedType = 'random';

      if (pattern.powerups && pattern.powerups.length > 0) {
        const slot = pattern.powerups[0];
        lane = slot.lane;
        zOffset = slot.zOffset;
        y = slot.y;
        requestedType = slot.type || 'random';
      } else if (coins.length > 0) {
        const midCoin = coins[Math.floor(coins.length * 0.5)];
        lane = midCoin.lane;
        zOffset = midCoin.zOffset;
        y = Math.max(1.15, midCoin.y + 0.15);
      }

      const type =
        requestedType && requestedType !== 'random'
          ? requestedType
          : this._nextPowerupType();
      const shadowBaseY = this._computeSurfaceYInPattern(obstacles, lane, zOffset, y);
      this._spawnPowerup(type, lane, startZ + zOffset, y, shadowBaseY);

      this._nextPowerupAt =
        startDistance +
        POWERUP_MIN_INTERVAL +
        Math.random() * (POWERUP_MAX_INTERVAL - POWERUP_MIN_INTERVAL);
    }
  }

  /**
   * Determine the shadow projection base Y for a collectible spawned inside a pattern.
   */
  _computeSurfaceYInPattern(obstacles, lane, zOffset, itemY) {
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (o.lane !== lane) continue;
      if (o.type === 'tram') {
        if (zOffset <= o.zOffset + HALF_TRAM_D && zOffset >= o.zOffset - HALF_TRAM_D) {
          if (itemY >= TRAM_ROOF_Y) return TRAM_ROOF_Y + 0.025;
        }
      } else if (o.type === 'ramp') {
        const frontZ = o.zOffset + HALF_RAMP_D;
        const backZ = o.zOffset - HALF_RAMP_D;
        if (zOffset <= frontZ && zOffset >= backZ) {
          let t = (frontZ - zOffset) / RAMP_LENGTH;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          return t * RAMP_HEIGHT + 0.03;
        }
      } else if (o.type === 'crate') {
        if (zOffset <= o.zOffset + HALF_CRATE_D && zOffset >= o.zOffset - HALF_CRATE_D) {
          if (itemY >= CRATE_HEIGHT) return CRATE_HEIGHT + 0.02;
        }
      }
    }
    return 0.025;
  }

  _spawnObstacle(type, lane, worldZ, moving) {
    const x = LANE_X[lane + 1];
    let item;

    if (type === 'crate') {
      item = this._cratePool.acquire();
      item.halfDepth = HALF_CRATE_D;
    } else if (type === 'arch') {
      item = this._archPool.acquire();
      item.halfDepth = HALF_ARCH_D;
    } else if (type === 'ramp') {
      item = this._rampPool.acquire();
      item.halfDepth = HALF_RAMP_D;
    } else {
      item = this._tramPool.acquire();
      item.halfDepth = HALF_TRAM_D;
      item.moving = moving;
      item.phase = worldZ * 0.17;
      if (item.beamGroup) {
        item.beamGroup.visible = moving;
      }
    }

    item.type = type;
    item.lane = lane;
    item.x = x;
    item.z = worldZ;
    item.prevZ = worldZ;
    item.mesh.position.set(x, 0, worldZ);
    item.mesh.visible = true;
  }

  _spawnCoin(lane, worldZ, y, shadowBaseY) {
    // Respect strict pre-allocated pool ceiling without runtime allocation
    if (this._coinPool.availableCount === 0) return;

    const coin = this._coinPool.acquire();
    const x = LANE_X[lane + 1];
    coin.lane = lane;
    coin.x = x;
    coin.y = y;
    coin.z = worldZ;
    coin.prevZ = worldZ;
    coin.shadowBaseY = shadowBaseY;
    coin.magnetized = false;
    coin.phase = worldZ * 0.35 + lane * 0.9;

    coin.mesh.position.set(x, 0, worldZ);
    coin.visual.position.y = y;
    coin.visual.rotation.y = coin.phase;
    if (coin.shadow) {
      coin.shadow.visible = true;
      coin.shadow.position.y = shadowBaseY;
      coin.shadow.scale.set(1, 1, 1);
    }
    coin.mesh.visible = true;
  }

  _spawnPowerup(type, lane, worldZ, y, shadowBaseY) {
    if (this._powerupPool.availableCount === 0) return;

    const pu = this._powerupPool.acquire();
    const x = LANE_X[lane + 1];
    pu.type = type;
    pu.lane = lane;
    pu.x = x;
    pu.y = y;
    pu.z = worldZ;
    pu.prevZ = worldZ;
    pu.shadowBaseY = shadowBaseY;
    pu.phase = worldZ * 0.25;

    // Swap pre-allocated materials for this power-up type (zero allocations)
    const matSet = this._powerupMatByType[type] || this._powerupMatByType[POWERUP_TYPES.MAGNET];
    pu.iconSprite.material = matSet.sprite;
    pu.outerRing.material = matSet.halo;
    pu.innerRing.material = matSet.innerHalo;
    pu.glowOrb.material = matSet.orb;

    pu.mesh.position.set(x, 0, worldZ);
    pu.badgeGroup.position.y = y;
    pu.badgeGroup.scale.set(1, 1, 1);
    if (pu.shadow) {
      pu.shadow.position.y = shadowBaseY;
      pu.shadow.visible = true;
    }
    pu.mesh.visible = true;
  }

  /**
   * Ensure a moving tram never clips an obstacle ahead in its own lane and never
   * drifts alongside two static trams to create a 3-lane solid wall. (Zero-GC.)
   */
  _canMovingTramAdvance(tram) {
    const frontZ = tram.z + HALF_TRAM_D;
    const checkMaxZ = frontZ + MOVING_TRAM_SAFE_CLEARANCE;

    // 1. Check no obstacle immediately ahead in the same lane
    for (let p = 0; p < this._obstaclePools.length; p++) {
      const list = this._obstaclePools[p].activeItems;
      for (let i = 0; i < list.length; i++) {
        const other = list[i];
        if (other === tram || other.lane !== tram.lane) continue;
        const otherBackZ = other.z - other.halfDepth;
        if (otherBackZ >= frontZ - 1.0 && otherBackZ <= checkMaxZ) {
          return false;
        }
      }
    }

    // 2. Check that moving forward won't align with static trams in BOTH other lanes
    const trams = this._tramPool.activeItems;
    let blockedOtherMask = 0;
    const wallMinZ = tram.z - TRAM_LENGTH - 2.0;
    const wallMaxZ = tram.z + TRAM_LENGTH + 4.5;

    for (let i = 0; i < trams.length; i++) {
      const other = trams[i];
      if (other === tram || other.lane === tram.lane) continue;
      if (other.z >= wallMinZ && other.z <= wallMaxZ) {
        blockedOtherMask |= 1 << (other.lane + 1);
      }
    }

    // All 3 bits (mask with this tram's lane) === 0b111 means all 3 lanes would be tram-occupied
    if ((blockedOtherMask | (1 << (tram.lane + 1))) === 0b111) {
      return false;
    }

    return true;
  }

  /**
   * Pull next power-up type from fair 3-bag rotation without heap allocation.
   */
  _nextPowerupType() {
    if (this._powerupBagIdx >= this._powerupBag.length) {
      const prevLast = this._powerupBag[this._powerupBag.length - 1];
      this._shufflePowerupBag(prevLast);
      this._powerupBagIdx = 0;
    }
    const next = this._powerupBag[this._powerupBagIdx];
    this._powerupBagIdx += 1;
    return next;
  }

  /**
   * In-place Fisher-Yates shuffle on the 3-element power-up bag.
   */
  _shufflePowerupBag(avoidFirst) {
    const bag = this._powerupBag;
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = bag[i];
      bag[i] = bag[j];
      bag[j] = tmp;
    }
    // Avoid immediate repeat across bag boundary
    if (avoidFirst && bag[0] === avoidFirst) {
      const tmp = bag[0];
      bag[0] = bag[1];
      bag[1] = tmp;
    }
  }

  // =========================================================================
  // Pool Reset Callbacks (Zero-GC)
  // =========================================================================

  _resetObstacleItem(item) {
    item.mesh.visible = false;
    item.mesh.position.set(0, -100, 100);
    item.x = 0;
    item.z = 100;
    item.prevZ = 100;
    item.lane = 0;
  }

  _resetTramItem(item) {
    this._resetObstacleItem(item);
    item.moving = false;
    if (item.beamGroup) {
      item.beamGroup.visible = false;
    }
  }

  _resetCoinItem(item) {
    item.mesh.visible = false;
    item.mesh.position.set(0, -100, 100);
    item.x = 0;
    item.y = 0.95;
    item.z = 100;
    item.prevZ = 100;
    item.magnetized = false;
    if (item.shadow) {
      item.shadow.visible = false;
    }
  }

  _resetPowerupItem(item) {
    item.mesh.visible = false;
    item.mesh.position.set(0, -100, 100);
    item.x = 0;
    item.y = 1.15;
    item.z = 100;
    item.prevZ = 100;
    if (item.shadow) {
      item.shadow.visible = false;
    }
  }

  // =========================================================================
  // Shared Textures, Geometries & Materials (Created ONCE in constructor)
  // =========================================================================

  _initSharedResources() {
    // Fetch asset textures safely (works with real AssetLoader or headless stubs)
    const crateTex = this.assetLoader?.getTexture ? this.assetLoader.getTexture('crateWood') : null;
    const baseTramTex = this.assetLoader?.getTexture ? this.assetLoader.getTexture('tramPaint') : null;
    const blobTex = this.assetLoader?.blobShadowTexture ?? this._createFallbackBlobShadowTexture();

    // Clone tramPaint texture ONCE for crisp 4-bay horizontal tiling on long tram sides
    let tramSideTex = null;
    if (baseTramTex) {
      tramSideTex = baseTramTex.clone();
      tramSideTex.colorSpace = THREE.SRGBColorSpace;
      tramSideTex.wrapS = THREE.RepeatWrapping;
      tramSideTex.wrapT = THREE.ClampToEdgeWrapping;
      tramSideTex.repeat.set(4, 1);
      tramSideTex.needsUpdate = true;
    }

    const rampDeckTex = this._createRampDeckTexture();

    // --- Shared Shadow Material ---
    this._matShadowSoft = new THREE.MeshBasicMaterial({
      map: blobTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this._matShadowHeavy = new THREE.MeshBasicMaterial({
      map: blobTex,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });

    // --- Wooden Crate Materials & Geometries ---
    const crateBoxH = CRATE_HEIGHT - 0.08; // 0.97m
    this._geoCrateBox = new THREE.BoxGeometry(CRATE_WIDTH, crateBoxH, CRATE_DEPTH);
    this._geoCrateRimX = new THREE.BoxGeometry(CRATE_WIDTH + 0.04, 0.08, 0.11);
    this._geoCrateRimZ = new THREE.BoxGeometry(0.11, 0.08, CRATE_DEPTH - 0.14);
    this._geoCrateBurlap = new THREE.BoxGeometry(CRATE_WIDTH - 0.24, 0.03, CRATE_DEPTH - 0.24);
    this._geoFruit = new THREE.IcosahedronGeometry(0.11, 0);
    this._geoLeaf = new THREE.BoxGeometry(0.08, 0.025, 0.05);
    this._geoCrateShadow = new THREE.PlaneGeometry(CRATE_WIDTH * 1.22, CRATE_DEPTH * 1.28);

    this._matCrateWood = new THREE.MeshStandardMaterial({
      map: crateTex,
      color: crateTex ? 0xffffff : 0xc98f50,
      roughness: 0.84,
      metalness: 0.03,
    });
    this._matCrateRim = new THREE.MeshStandardMaterial({
      color: 0xf4e6ca, // Cozy painted cream wood top rim
      roughness: 0.78,
      metalness: 0.02,
    });
    this._matBurlap = new THREE.MeshStandardMaterial({
      color: 0xdcc596,
      roughness: 0.95,
    });
    this._matApple = new THREE.MeshStandardMaterial({
      color: 0xe36258,
      roughness: 0.45,
    });
    this._matPeach = new THREE.MeshStandardMaterial({
      color: 0xf5a17d,
      roughness: 0.52,
    });
    this._matLeaf = new THREE.MeshStandardMaterial({
      color: 0x6ea65b,
      roughness: 0.75,
    });

    // --- Floral Trellis / Village Arch Materials & Geometries ---
    this._geoArchPost = new THREE.BoxGeometry(0.18, ARCH_TOP_Y - 0.26, 0.24);
    this._geoArchPlinth = new THREE.BoxGeometry(0.28, 0.18, 0.34);
    this._geoArchBeamLow = new THREE.BoxGeometry(ARCH_WIDTH, 0.2, 0.36);
    this._geoArchBeamHigh = new THREE.BoxGeometry(ARCH_WIDTH + 0.14, 0.18, 0.42);
    this._geoArchAwning = new THREE.BoxGeometry(ARCH_WIDTH - 0.28, 0.26, ARCH_DEPTH * 0.82);
    this._geoArchSlat = new THREE.BoxGeometry(0.1, 1.12, 0.09);
    this._geoArchRoofSide = new THREE.BoxGeometry(ARCH_WIDTH * 0.56, 0.12, ARCH_DEPTH);
    this._geoArchVine = new THREE.DodecahedronGeometry(0.24, 0);
    this._geoArchFlower = new THREE.IcosahedronGeometry(0.11, 0);
    this._geoArchPostShadow = new THREE.PlaneGeometry(0.62, 0.75);

    // Triangular pennant geometry for hanging village bunting
    const pennantShape = new THREE.Shape();
    pennantShape.moveTo(-0.15, 0);
    pennantShape.lineTo(0.15, 0);
    pennantShape.lineTo(0, -0.24);
    pennantShape.closePath();
    this._geoPennant = new THREE.ShapeGeometry(pennantShape);

    this._matArchWood = new THREE.MeshStandardMaterial({
      color: 0xfaf0dc, // Pastel cream garden trellis
      roughness: 0.72,
    });
    this._matArchPlinth = new THREE.MeshStandardMaterial({
      color: 0xd4b996,
      roughness: 0.88,
    });
    this._matArchTrim = new THREE.MeshStandardMaterial({
      color: 0x92c8b3, // Soft mint cottage roof/trim
      roughness: 0.68,
    });
    this._matArchAwning = new THREE.MeshStandardMaterial({
      color: 0xec8674, // Warm coral canopy band — screams DUCK UNDER!
      roughness: 0.75,
    });
    this._matVineDark = new THREE.MeshStandardMaterial({
      color: 0x629e53,
      roughness: 0.82,
    });
    this._matVineLight = new THREE.MeshStandardMaterial({
      color: 0x86be69,
      roughness: 0.8,
    });
    this._matFlowerPink = new THREE.MeshStandardMaterial({
      color: 0xf7b2c4,
      emissive: 0x451a25,
      emissiveIntensity: 0.15,
      roughness: 0.6,
    });
    this._matFlowerCream = new THREE.MeshStandardMaterial({
      color: 0xfffaf0,
      emissive: 0x383226,
      emissiveIntensity: 0.12,
      roughness: 0.55,
    });
    this._matFlowerYellow = new THREE.MeshStandardMaterial({
      color: 0xfce06c,
      emissive: 0x4a3b0c,
      emissiveIntensity: 0.2,
      roughness: 0.55,
    });
    this._buntingMaterials = [
      new THREE.MeshBasicMaterial({ color: 0xf08a77, side: THREE.DoubleSide }),
      new THREE.MeshBasicMaterial({ color: 0xf7d26a, side: THREE.DoubleSide }),
      new THREE.MeshBasicMaterial({ color: 0x89c5e6, side: THREE.DoubleSide }),
      new THREE.MeshBasicMaterial({ color: 0x8ed4be, side: THREE.DoubleSide }),
      new THREE.MeshBasicMaterial({ color: 0xd4a9e6, side: THREE.DoubleSide }),
    ];

    // --- Cozy Pastel Tram Materials & Geometries ---
    this._geoTramChassis = new THREE.BoxGeometry(TRAM_WIDTH - 0.22, 0.3, TRAM_LENGTH - 0.8);
    this._geoTramWheel = new THREE.CylinderGeometry(0.24, 0.24, 0.14, 12);
    this._geoTramWheel.rotateZ(Math.PI * 0.5);
    this._geoTramBody = new THREE.BoxGeometry(TRAM_WIDTH - 0.04, 1.96, TRAM_LENGTH - 0.9);
    // Rounded end caps extending from ±5.15 to ±5.56
    this._geoTramNoseMint = new THREE.BoxGeometry(TRAM_WIDTH - 0.14, 0.86, 0.44);
    this._geoTramNoseCream = new THREE.BoxGeometry(TRAM_WIDTH - 0.16, 1.08, 0.4);
    this._geoTramBelt = new THREE.BoxGeometry(TRAM_WIDTH + 0.02, 0.12, 0.46);
    this._geoTramWindshield = new THREE.BoxGeometry(TRAM_WIDTH - 0.46, 0.68, 0.08);
    this._geoTramWindFrame = new THREE.BoxGeometry(TRAM_WIDTH - 0.34, 0.78, 0.06);
    this._geoTramSign = new THREE.BoxGeometry(1.1, 0.19, 0.08);
    this._geoTramBumper = new THREE.BoxGeometry(TRAM_WIDTH - 0.12, 0.13, 0.18);
    this._geoTramHeadlightBezel = new THREE.CylinderGeometry(0.16, 0.18, 0.1, 14);
    this._geoTramHeadlightBezel.rotateX(Math.PI * 0.5);
    this._geoTramHeadlightGlass = new THREE.CylinderGeometry(0.125, 0.125, 0.11, 14);
    this._geoTramHeadlightGlass.rotateX(Math.PI * 0.5);
    this._geoTramBrowLamp = new THREE.CylinderGeometry(0.11, 0.12, 0.1, 12);
    this._geoTramBrowLamp.rotateX(Math.PI * 0.5);
    // Headlight glow beam cone for moving trams
    this._geoTramBeam = new THREE.ConeGeometry(0.62, 3.6, 12, 1, true);
    this._geoTramBeam.rotateX(-Math.PI * 0.5);
    // Curved roof shell + inviting wooden rooftop walkway slats
    this._geoTramRoofBase = new THREE.BoxGeometry(TRAM_WIDTH, 0.14, TRAM_LENGTH - 0.25);
    this._geoTramRoofCrown = new THREE.BoxGeometry(TRAM_WIDTH - 0.36, 0.09, TRAM_LENGTH - 0.55);
    this._geoTramWalkwaySlat = new THREE.BoxGeometry(0.28, 0.04, TRAM_LENGTH - 0.9);
    this._geoTramRoofRail = new THREE.BoxGeometry(0.05, 0.05, TRAM_LENGTH - 1.0);
    // Low folded pantograph near rear
    this._geoPantoBar = new THREE.BoxGeometry(0.82, 0.045, 0.06);
    this._geoPantoArm = new THREE.BoxGeometry(0.05, 0.045, 0.95);
    this._geoTramShadow = new THREE.PlaneGeometry(TRAM_WIDTH * 1.24, TRAM_LENGTH * 1.07);

    this._matTramSide = new THREE.MeshStandardMaterial({
      map: tramSideTex,
      color: tramSideTex ? 0xffffff : 0xfaf2dc,
      roughness: 0.56,
      metalness: 0.05,
    });
    this._matTramCream = new THREE.MeshStandardMaterial({
      color: 0xfaf2dc,
      roughness: 0.58,
    });
    this._matTramMint = new THREE.MeshStandardMaterial({
      color: 0x92c8b3,
      roughness: 0.55,
    });
    this._matTramBrass = new THREE.MeshStandardMaterial({
      color: 0xd8ac5c,
      roughness: 0.34,
      metalness: 0.52,
    });
    this._matTramWood = new THREE.MeshStandardMaterial({
      color: 0x9c7043,
      roughness: 0.72,
    });
    this._matTramWalkway = new THREE.MeshStandardMaterial({
      color: 0xd7a76b,
      roughness: 0.78,
    });
    this._matTramWindowGlow = new THREE.MeshStandardMaterial({
      color: 0xfff1ba,
      emissive: 0xffd770,
      emissiveIntensity: 0.42,
      roughness: 0.25,
    });
    this._matTramHeadlight = new THREE.MeshStandardMaterial({
      color: 0xfff9da,
      emissive: 0xffe48a,
      emissiveIntensity: 0.9,
      roughness: 0.15,
    });
    this._matTramBeam = new THREE.MeshBasicMaterial({
      color: 0xfff0b0,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this._matTramIron = new THREE.MeshStandardMaterial({
      color: 0x473d38,
      roughness: 0.85,
      metalness: 0.25,
    });
    this._matTramSign = new THREE.MeshStandardMaterial({
      color: 0x7a5130,
      roughness: 0.7,
    });

    // Multi-material array for BoxGeometry main body: [+X, -X, +Y, -Y, +Z, -Z]
    this._tramBodyMaterials = [
      this._matTramSide,
      this._matTramSide,
      this._matTramCream,
      this._matTramIron,
      this._matTramCream,
      this._matTramCream,
    ];

    // --- Wooden Ramp Materials & Geometries ---
    this._rampSlopeAngle = Math.atan2(RAMP_HEIGHT, RAMP_LENGTH);
    const slopeLen = Math.hypot(RAMP_LENGTH, RAMP_HEIGHT);

    // Solid triangular wedge body extruded cleanly across ramp width
    const wedgeShape = new THREE.Shape();
    // Shape X maps to local +Z after rotateY(-PI/2), or build in XY and rotateY(PI/2):
    // With rotateY(-Math.PI/2): (sx, sy, sz) -> (-sz, sy, sx).
    // So sx = +HALF_RAMP_D maps to z = +HALF_RAMP_D (y = 0, approach side!)
    // and sx = -HALF_RAMP_D maps to z = -HALF_RAMP_D (y = RAMP_HEIGHT, crest side!).
    wedgeShape.moveTo(HALF_RAMP_D, 0);
    wedgeShape.lineTo(-HALF_RAMP_D, 0);
    wedgeShape.lineTo(-HALF_RAMP_D, RAMP_HEIGHT - 0.08);
    wedgeShape.closePath();

    this._geoRampWedge = new THREE.ExtrudeGeometry(wedgeShape, {
      depth: RAMP_WIDTH - 0.2,
      bevelEnabled: false,
    });
    // Center extrusion along Z first, then rotateY(-PI/2) so extrusion runs along X
    this._geoRampWedge.translate(0, 0, -(RAMP_WIDTH - 0.2) * 0.5);
    this._geoRampWedge.rotateY(-Math.PI * 0.5);

    this._geoRampDeck = new THREE.BoxGeometry(RAMP_WIDTH - 0.14, 0.14, slopeLen);
    this._geoRampRail = new THREE.BoxGeometry(0.11, 0.24, slopeLen);
    this._geoRampShadow = new THREE.PlaneGeometry(RAMP_WIDTH * 1.18, RAMP_LENGTH * 1.08);

    this._matRampDeck = new THREE.MeshStandardMaterial({
      map: rampDeckTex,
      color: rampDeckTex ? 0xffffff : 0xd89f5c,
      roughness: 0.72,
    });
    this._matRampSide = new THREE.MeshStandardMaterial({
      map: crateTex,
      color: crateTex ? 0xe5cca8 : 0xc08a4c,
      roughness: 0.85,
    });
    this._matRampRail = new THREE.MeshStandardMaterial({
      color: 0xf7ecd4,
      roughness: 0.65,
    });

    // --- Golden Star Coin Materials & Geometries ---
    this._geoCoinDisc = new THREE.CylinderGeometry(COIN_RADIUS, COIN_RADIUS, 0.11, 20);
    this._geoCoinDisc.rotateX(Math.PI * 0.5);

    this._geoCoinInner = new THREE.CylinderGeometry(
      COIN_RADIUS * 0.8,
      COIN_RADIUS * 0.8,
      0.122,
      18
    );
    this._geoCoinInner.rotateX(Math.PI * 0.5);

    // Embossed 5-point star on both coin faces
    const starShape = new THREE.Shape();
    const starOuter = COIN_RADIUS * 0.56;
    const starInner = COIN_RADIUS * 0.25;
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? starOuter : starInner;
      const a = (i / 10) * Math.PI * 2 + Math.PI * 0.5;
      const sx = Math.cos(a) * r;
      const sy = Math.sin(a) * r;
      if (i === 0) starShape.moveTo(sx, sy);
      else starShape.lineTo(sx, sy);
    }
    starShape.closePath();
    this._geoCoinStar = new THREE.ExtrudeGeometry(starShape, {
      depth: 0.145,
      bevelEnabled: false,
    });
    this._geoCoinStar.translate(0, 0, -0.0725);
    this._geoCoinShadow = new THREE.PlaneGeometry(0.76, 0.76);

    this._matCoinRim = new THREE.MeshStandardMaterial({
      color: 0xffc838,
      emissive: 0x704600,
      emissiveIntensity: 0.36,
      metalness: 0.55,
      roughness: 0.24,
    });
    this._matCoinFace = new THREE.MeshStandardMaterial({
      color: 0xffe066,
      emissive: 0x7a5005,
      emissiveIntensity: 0.32,
      metalness: 0.45,
      roughness: 0.28,
    });
    this._matCoinStar = new THREE.MeshStandardMaterial({
      color: 0xfff3a8,
      emissive: 0xb87d10,
      emissiveIntensity: 0.48,
      metalness: 0.35,
      roughness: 0.2,
    });

    // --- Cozy Power-Up Materials & Geometries ---
    this._geoPuOuterRing = new THREE.TorusGeometry(0.68, 0.062, 10, 26);
    this._geoPuInnerRing = new THREE.TorusGeometry(0.54, 0.032, 8, 22);
    this._geoPuGlowOrb = new THREE.SphereGeometry(0.55, 14, 12);
    this._geoPuShadow = new THREE.PlaneGeometry(1.18, 1.18);

    const makePuMatSet = (iconIdx, hexColor) => {
      const iconTex = this.assetLoader?.getIconTexture
        ? this.assetLoader.getIconTexture(iconIdx)
        : null;
      return {
        sprite: new THREE.SpriteMaterial({
          map: iconTex,
          color: 0xffffff,
          transparent: true,
          depthWrite: false,
        }),
        halo: new THREE.MeshStandardMaterial({
          color: hexColor,
          emissive: hexColor,
          emissiveIntensity: 0.45,
          roughness: 0.3,
          metalness: 0.15,
        }),
        innerHalo: new THREE.MeshStandardMaterial({
          color: 0xfff9e8,
          emissive: hexColor,
          emissiveIntensity: 0.55,
          roughness: 0.25,
        }),
        orb: new THREE.MeshBasicMaterial({
          color: hexColor,
          transparent: true,
          opacity: 0.2,
          depthWrite: false,
        }),
      };
    };

    this._powerupMatByType = {
      [POWERUP_TYPES.MAGNET]: makePuMatSet(ICON_INDEX.MAGNET, 0xe57a67),
      [POWERUP_TYPES.CLOUD_BOOTS]: makePuMatSet(ICON_INDEX.CLOUD_BOOTS, 0x76b7e6),
      [POWERUP_TYPES.BUBBLE_SHIELD]: makePuMatSet(ICON_INDEX.BUBBLE_SHIELD, 0x7fd1c4),
    };
  }

  /**
   * Procedural honey-wood plank + upward pastel chevron texture for wooden ramps.
   * Created ONCE during constructor; safely returns null in headless environments.
   */
  _createRampDeckTexture() {
    if (typeof document === 'undefined') return null;

    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Warm honey-cedar wood base
    ctx.fillStyle = '#D89E5A';
    ctx.fillRect(0, 0, size, size);

    // Horizontal deck planks (running across ramp width)
    const plankCount = 12;
    const plankH = size / plankCount;
    for (let i = 0; i < plankCount; i++) {
      const y = i * plankH;
      ctx.fillStyle = i % 2 === 0 ? '#DCA562' : '#CE934E';
      ctx.fillRect(0, y, size, plankH - 3);
      ctx.fillStyle = '#8F5B2B';
      ctx.fillRect(0, y + plankH - 3, size, 3);
      // Subtle nail dots near edges
      ctx.fillStyle = '#7A4B22';
      ctx.beginPath();
      ctx.arc(26, y + plankH * 0.5, 4, 0, Math.PI * 2);
      ctx.arc(size - 26, y + plankH * 0.5, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp side cream stripe markings
    ctx.fillStyle = '#FAF2DC';
    ctx.fillRect(10, 0, 12, size);
    ctx.fillRect(size - 22, 0, 12, size);

    // 3 bold pastel upward chevron arrows (pointing up canvas = -Z up the ramp!)
    const drawChevron = (cy, fill, stroke) => {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(size * 0.5, cy - 52);
      ctx.lineTo(size * 0.78, cy + 16);
      ctx.lineTo(size * 0.78, cy + 54);
      ctx.lineTo(size * 0.5, cy - 12);
      ctx.lineTo(size * 0.22, cy + 54);
      ctx.lineTo(size * 0.22, cy + 16);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = stroke;
      ctx.stroke();
      ctx.restore();
    };

    drawChevron(108, '#FFF7DF', '#9C622F');
    drawChevron(256, '#FFE07D', '#9C622F');
    drawChevron(404, '#FFF7DF', '#9C622F');

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  _createFallbackBlobShadowTexture() {
    if (typeof document === 'undefined') return null;
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, 'rgba(68, 49, 34, 0.45)');
    grad.addColorStop(0.6, 'rgba(68, 49, 34, 0.22)');
    grad.addColorStop(1, 'rgba(68, 49, 34, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  // =========================================================================
  // Pooled 3D Mesh Factories (Called ONLY during pool prewarm in constructor)
  // =========================================================================

  _createCrateInstance() {
    const group = new THREE.Group();
    const boxH = CRATE_HEIGHT - 0.08;

    // Main wood crate body
    const body = new THREE.Mesh(this._geoCrateBox, this._matCrateWood);
    body.position.y = boxH * 0.5;
    group.add(body);

    // Cozy painted top rim framing the crate (strictly <= CRATE_HEIGHT = 1.05)
    const rimY = CRATE_HEIGHT - 0.04;
    const rimFront = new THREE.Mesh(this._geoCrateRimX, this._matCrateRim);
    rimFront.position.set(0, rimY, CRATE_DEPTH * 0.5 - 0.045);
    group.add(rimFront);

    const rimBack = new THREE.Mesh(this._geoCrateRimX, this._matCrateRim);
    rimBack.position.set(0, rimY, -(CRATE_DEPTH * 0.5 - 0.045));
    group.add(rimBack);

    const rimLeft = new THREE.Mesh(this._geoCrateRimZ, this._matCrateRim);
    rimLeft.position.set(-(CRATE_WIDTH * 0.5 - 0.045), rimY, 0);
    group.add(rimLeft);

    const rimRight = new THREE.Mesh(this._geoCrateRimZ, this._matCrateRim);
    rimRight.position.set(CRATE_WIDTH * 0.5 - 0.045, rimY, 0);
    group.add(rimRight);

    // Burlap market liner nestled inside rim
    const burlap = new THREE.Mesh(this._geoCrateBurlap, this._matBurlap);
    burlap.position.y = boxH - 0.02;
    group.add(burlap);

    // Cozy market apples & peaches tucked inside top rim (tops <= 1.04 < CRATE_HEIGHT)
    const fruitCoords = [
      [-0.42, -0.24, true],
      [-0.12, 0.18, false],
      [0.24, -0.2, false],
      [0.48, 0.22, true],
      [-0.38, 0.26, false],
    ];
    for (let i = 0; i < fruitCoords.length; i++) {
      const [fx, fz, isApple] = fruitCoords[i];
      const fruit = new THREE.Mesh(this._geoFruit, isApple ? this._matApple : this._matPeach);
      fruit.position.set(fx, CRATE_HEIGHT - 0.12, fz);
      group.add(fruit);
      if (i % 2 === 0) {
        const leaf = new THREE.Mesh(this._geoLeaf, this._matLeaf);
        leaf.position.set(fx + 0.06, CRATE_HEIGHT - 0.03, fz - 0.04);
        leaf.rotation.y = i * 0.7;
        group.add(leaf);
      }
    }

    // Ground blob shadow
    const shadow = new THREE.Mesh(this._geoCrateShadow, this._matShadowSoft);
    shadow.rotation.x = -Math.PI * 0.5;
    shadow.position.y = 0.02;
    group.add(shadow);

    this.rootGroup.add(group);
    return {
      type: 'crate',
      mesh: group,
      lane: 0,
      x: 0,
      z: 100,
      prevZ: 100,
      halfDepth: HALF_CRATE_D,
    };
  }

  _createArchInstance() {
    const group = new THREE.Group();
    const postX = HALF_ARCH_W - 0.11;

    // Two pastel wooden side posts + stone plinths
    for (let side = -1; side <= 1; side += 2) {
      const x = side * postX;

      const post = new THREE.Mesh(this._geoArchPost, this._matArchWood);
      post.position.set(x, (ARCH_TOP_Y - 0.26) * 0.5, 0);
      group.add(post);

      const plinth = new THREE.Mesh(this._geoArchPlinth, this._matArchPlinth);
      plinth.position.set(x, 0.09, 0);
      group.add(plinth);

      // Post-only blob shadows keep the roll-under center gap bright and inviting
      const postShadow = new THREE.Mesh(this._geoArchPostShadow, this._matShadowSoft);
      postShadow.rotation.x = -Math.PI * 0.5;
      postShadow.position.set(x, 0.02, 0);
      group.add(postShadow);
    }

    // Lower beam bottom aligns with ARCH_CLEARANCE_Y = 0.98 (center at 1.08)
    const lowBeam = new THREE.Mesh(this._geoArchBeamLow, this._matArchWood);
    lowBeam.position.set(0, ARCH_CLEARANCE_Y + 0.1, 0);
    group.add(lowBeam);

    // Bold pastel coral awning band right above lower beam (clear "DUCK!" visual cue)
    const awning = new THREE.Mesh(this._geoArchAwning, this._matArchAwning);
    awning.position.set(0, ARCH_CLEARANCE_Y + 0.34, 0);
    group.add(awning);

    // Vertical wooden lattice slats spanning the upper trellis zone
    for (let s = -3; s <= 3; s++) {
      const slat = new THREE.Mesh(this._geoArchSlat, this._matArchWood);
      slat.position.set(s * 0.28, ARCH_CLEARANCE_Y + 0.96, 0);
      group.add(slat);
    }

    // Upper header beam
    const highBeam = new THREE.Mesh(this._geoArchBeamHigh, this._matArchWood);
    highBeam.position.set(0, ARCH_TOP_Y - 0.36, 0);
    group.add(highBeam);

    // Gently pitched mint cottage gable eaves topping out at ARCH_TOP_Y = 2.85
    const roofL = new THREE.Mesh(this._geoArchRoofSide, this._matArchTrim);
    roofL.position.set(-ARCH_WIDTH * 0.25, ARCH_TOP_Y - 0.14, 0);
    roofL.rotation.z = 0.24;
    group.add(roofL);

    const roofR = new THREE.Mesh(this._geoArchRoofSide, this._matArchTrim);
    roofR.position.set(ARCH_WIDTH * 0.25, ARCH_TOP_Y - 0.14, 0);
    roofR.rotation.z = -0.24;
    group.add(roofR);

    // Hanging cozy village bunting triangles along upper front face (strictly above 0.98!)
    for (let b = 0; b < 5; b++) {
      const bx = -0.72 + b * 0.36;
      const sag = Math.cos(((b - 2) / 2) * 1.1) * 0.08;
      const pennant = new THREE.Mesh(this._geoPennant, this._buntingMaterials[b]);
      pennant.position.set(bx, ARCH_CLEARANCE_Y + 0.56 - sag, HALF_ARCH_D * 0.72);
      group.add(pennant);
    }

    // Leafy green vine garlands & pastel blossoms draped across the trellis top
    const vineSpots = [
      [-0.95, 2.38, 0.28],
      [-0.52, 2.6, 0.26],
      [0.0, 2.72, 0.28],
      [0.52, 2.6, 0.26],
      [0.95, 2.38, 0.28],
      [-1.02, 1.85, 0.24],
      [1.02, 1.85, 0.24],
    ];
    const flowerMats = [this._matFlowerPink, this._matFlowerCream, this._matFlowerYellow];
    for (let v = 0; v < vineSpots.length; v++) {
      const [vx, vy, vz] = vineSpots[v];
      const vine = new THREE.Mesh(
        this._geoArchVine,
        v % 2 === 0 ? this._matVineDark : this._matVineLight
      );
      vine.position.set(vx, vy, vz);
      vine.scale.set(1.1, 0.85, 0.85);
      group.add(vine);

      const blossom = new THREE.Mesh(this._geoArchFlower, flowerMats[v % 3]);
      blossom.position.set(vx + (v % 2 === 0 ? 0.12 : -0.12), vy - 0.04, vz + 0.18);
      group.add(blossom);
    }

    this.rootGroup.add(group);
    return {
      type: 'arch',
      mesh: group,
      lane: 0,
      x: 0,
      z: 100,
      prevZ: 100,
      halfDepth: HALF_ARCH_D,
    };
  }

  _createTramInstance() {
    const group = new THREE.Group();

    // 1. Dark undercarriage & 4 wheel bogies (y = 0..0.38)
    const chassis = new THREE.Mesh(this._geoTramChassis, this._matTramIron);
    chassis.position.y = 0.26;
    group.add(chassis);

    const wheelZ = [-4.2, -3.2, 3.2, 4.2];
    for (let w = 0; w < wheelZ.length; w++) {
      const wz = wheelZ[w];
      const wL = new THREE.Mesh(this._geoTramWheel, this._matTramIron);
      wL.position.set(-(HALF_TRAM_W - 0.12), 0.24, wz);
      group.add(wL);

      const wR = new THREE.Mesh(this._geoTramWheel, this._matTramIron);
      wR.position.set(HALF_TRAM_W - 0.12, 0.24, wz);
      group.add(wR);
    }

    // 2. Main side-textured tram body (y = 0.36..2.32, tiled 4x crisp arched windows)
    const body = new THREE.Mesh(this._geoTramBody, this._tramBodyMaterials);
    body.position.y = 1.34;
    group.add(body);

    // 3. Sculpted pastel mint-and-cream rounded front (+Z) & rear (-Z) faces
    for (let end = -1; end <= 1; end += 2) {
      const noseZ = end * (HALF_TRAM_D - 0.26);
      const faceZ = end * (HALF_TRAM_D - 0.05);

      const lowerMint = new THREE.Mesh(this._geoTramNoseMint, this._matTramMint);
      lowerMint.position.set(0, 0.79, noseZ);
      group.add(lowerMint);

      const upperCream = new THREE.Mesh(this._geoTramNoseCream, this._matTramCream);
      upperCream.position.set(0, 1.76, noseZ);
      group.add(upperCream);

      // Brass belt-rail wrapping nose at exact height of side brass strip
      const belt = new THREE.Mesh(this._geoTramBelt, this._matTramBrass);
      belt.position.set(0, 1.22, noseZ);
      group.add(belt);

      // Wooden windshield frame + warm glowing curved glass
      const windFrame = new THREE.Mesh(this._geoTramWindFrame, this._matTramWood);
      windFrame.position.set(0, 1.68, faceZ - end * 0.03);
      group.add(windFrame);

      const windshield = new THREE.Mesh(this._geoTramWindshield, this._matTramWindowGlow);
      windshield.position.set(0, 1.68, faceZ);
      group.add(windshield);

      // Cozy coastal village destination sign header
      const sign = new THREE.Mesh(this._geoTramSign, this._matTramSign);
      sign.position.set(0, 2.16, faceZ);
      group.add(sign);

      // Brass bumper bar
      const bumper = new THREE.Mesh(this._geoTramBumper, this._matTramBrass);
      bumper.position.set(0, 0.42, end * (HALF_TRAM_D - 0.02));
      group.add(bumper);

      // Twin warm glowing round headlights with brass bezels
      for (let side = -1; side <= 1; side += 2) {
        const bezel = new THREE.Mesh(this._geoTramHeadlightBezel, this._matTramBrass);
        bezel.position.set(side * 0.58, 0.86, faceZ);
        group.add(bezel);

        const glass = new THREE.Mesh(this._geoTramHeadlightGlass, this._matTramHeadlight);
        glass.position.set(side * 0.58, 0.86, faceZ + end * 0.02);
        group.add(glass);
      }

      // Top center brass brow lamp
      const brow = new THREE.Mesh(this._geoTramBrowLamp, this._matTramHeadlight);
      brow.position.set(0, 2.34, faceZ - end * 0.02);
      group.add(brow);
    }

    // 4. Optional glowing headlight beams (shown ONLY on moving: true trams!)
    const beamGroup = new THREE.Group();
    for (let side = -1; side <= 1; side += 2) {
      const beam = new THREE.Mesh(this._geoTramBeam, this._matTramBeam);
      beam.position.set(side * 0.58, 0.86, HALF_TRAM_D + 1.8);
      beamGroup.add(beam);
    }
    beamGroup.visible = false;
    group.add(beamGroup);

    // 5. Curved cream roof with intentional sunlit wooden rooftop walkway slats (top = TRAM_ROOF_Y = 2.55)
    const roofBase = new THREE.Mesh(this._geoTramRoofBase, this._matTramCream);
    roofBase.position.y = 2.39;
    group.add(roofBase);

    const roofCrown = new THREE.Mesh(this._geoTramRoofCrown, this._matTramCream);
    roofCrown.position.y = 2.48;
    group.add(roofCrown);

    // 3 longitudinal wooden walkway planks down roof center
    for (let s = -1; s <= 1; s++) {
      const slat = new THREE.Mesh(this._geoTramWalkwaySlat, this._matTramWalkway);
      slat.position.set(s * 0.36, TRAM_ROOF_Y - 0.02, 0);
      group.add(slat);
    }

    // Low brass roof edge trim rails
    for (let side = -1; side <= 1; side += 2) {
      const rail = new THREE.Mesh(this._geoTramRoofRail, this._matTramBrass);
      rail.position.set(side * 0.72, TRAM_ROOF_Y - 0.01, 0);
      group.add(rail);
    }

    // Folded low pantograph tucked neatly near the rear roof (unobtrusive to player!)
    const pantoBar = new THREE.Mesh(this._geoPantoBar, this._matTramBrass);
    pantoBar.position.set(0, TRAM_ROOF_Y + 0.03, -4.35);
    group.add(pantoBar);
    const pantoArmL = new THREE.Mesh(this._geoPantoArm, this._matTramIron);
    pantoArmL.position.set(-0.26, TRAM_ROOF_Y + 0.02, -3.9);
    group.add(pantoArmL);
    const pantoArmR = new THREE.Mesh(this._geoPantoArm, this._matTramIron);
    pantoArmR.position.set(0.26, TRAM_ROOF_Y + 0.02, -3.9);
    group.add(pantoArmR);

    // 6. Lightweight blob shadow plane underneath
    const shadow = new THREE.Mesh(this._geoTramShadow, this._matShadowHeavy);
    shadow.rotation.x = -Math.PI * 0.5;
    shadow.position.y = 0.025;
    group.add(shadow);

    this.rootGroup.add(group);
    return {
      type: 'tram',
      mesh: group,
      beamGroup,
      lane: 0,
      x: 0,
      z: 100,
      prevZ: 100,
      halfDepth: HALF_TRAM_D,
      moving: false,
      phase: 0,
    };
  }

  _createRampInstance() {
    const group = new THREE.Group();
    const angle = this._rampSlopeAngle;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    // 1. Sturdy wooden triangular wedge support body underneath
    const wedge = new THREE.Mesh(this._geoRampWedge, this._matRampSide);
    group.add(wedge);

    // 2. Sloped plank deck with upward pastel chevrons (top face lies EXACTLY on y = (3.2 - z)/6.4 * 2.55)
    const deck = new THREE.Mesh(this._geoRampDeck, this._matRampDeck);
    deck.rotation.x = angle;
    deck.position.set(0, RAMP_HEIGHT * 0.5 - 0.07 * cosA, -0.07 * sinA);
    group.add(deck);

    // 3. Twin pastel painted wooden side guide rails along both edges
    const railX = HALF_RAMP_W - 0.06;
    for (let side = -1; side <= 1; side += 2) {
      const rail = new THREE.Mesh(this._geoRampRail, this._matRampRail);
      rail.rotation.x = angle;
      rail.position.set(side * railX, RAMP_HEIGHT * 0.5 + 0.06 * cosA, 0.06 * sinA);
      group.add(rail);
    }

    // 4. Lightweight ground blob shadow
    const shadow = new THREE.Mesh(this._geoRampShadow, this._matShadowSoft);
    shadow.rotation.x = -Math.PI * 0.5;
    shadow.position.y = 0.02;
    group.add(shadow);

    this.rootGroup.add(group);
    return {
      type: 'ramp',
      mesh: group,
      lane: 0,
      x: 0,
      z: 100,
      prevZ: 100,
      halfDepth: HALF_RAMP_D,
    };
  }

  _createCoinInstance() {
    const group = new THREE.Group();
    const visual = new THREE.Group();

    const disc = new THREE.Mesh(this._geoCoinDisc, this._matCoinRim);
    visual.add(disc);

    const inner = new THREE.Mesh(this._geoCoinInner, this._matCoinFace);
    visual.add(inner);

    const star = new THREE.Mesh(this._geoCoinStar, this._matCoinStar);
    visual.add(star);

    group.add(visual);

    const shadow = new THREE.Mesh(this._geoCoinShadow, this._matShadowSoft);
    shadow.rotation.x = -Math.PI * 0.5;
    shadow.position.y = 0.025;
    group.add(shadow);

    this.rootGroup.add(group);
    return {
      mesh: group,
      visual,
      shadow,
      lane: 0,
      x: 0,
      y: 0.95,
      z: 100,
      prevZ: 100,
      shadowBaseY: 0.025,
      magnetized: false,
      phase: 0,
    };
  }

  _createPowerupInstance() {
    const group = new THREE.Group();
    const badgeGroup = new THREE.Group();

    const defaultMats = this._powerupMatByType[POWERUP_TYPES.MAGNET];

    const glowOrb = new THREE.Mesh(this._geoPuGlowOrb, defaultMats.orb);
    badgeGroup.add(glowOrb);

    const outerRing = new THREE.Mesh(this._geoPuOuterRing, defaultMats.halo);
    badgeGroup.add(outerRing);

    const innerRing = new THREE.Mesh(this._geoPuInnerRing, defaultMats.innerHalo);
    innerRing.rotation.x = 0.6;
    badgeGroup.add(innerRing);

    const iconSprite = new THREE.Sprite(defaultMats.sprite);
    iconSprite.scale.set(1.18, 1.18, 1);
    iconSprite.renderOrder = 2;
    badgeGroup.add(iconSprite);

    group.add(badgeGroup);

    const shadow = new THREE.Mesh(this._geoPuShadow, this._matShadowSoft);
    shadow.rotation.x = -Math.PI * 0.5;
    shadow.position.y = 0.025;
    group.add(shadow);

    this.rootGroup.add(group);
    return {
      mesh: group,
      badgeGroup,
      iconSprite,
      outerRing,
      innerRing,
      glowOrb,
      shadow,
      type: POWERUP_TYPES.MAGNET,
      lane: 0,
      x: 0,
      y: 1.15,
      z: 100,
      prevZ: 100,
      shadowBaseY: 0.025,
      phase: 0,
    };
  }
}

export default SpawnerManager;
