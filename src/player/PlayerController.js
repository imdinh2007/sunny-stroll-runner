/**
 * Sunny Stroll — PlayerController
 * Integrates RunnerMesh + InputController + responsive 3-lane spring physics,
 * vertical dynamics, rooftop/ramp support, coyote time, fast-fall-to-roll,
 * cozy stumble forgiveness, and Bubble Shield bounce.
 *
 * ZERO heap allocations inside update(dt, supportY), getCollider(outBox),
 * and getCameraState(outState).
 */

import {
  BASE_SPEED,
  CLOUD_BOOTS_FALL_GRAVITY_MULT,
  CLOUD_BOOTS_JUMP_VELOCITY,
  COYOTE_TIME,
  FAST_FALL_VELOCITY,
  GRAVITY,
  JUMP_VELOCITY,
  LANE_MAX,
  LANE_MIN,
  LANE_SPRING_DAMPING,
  LANE_SPRING_STIFFNESS,
  LANE_X,
  MAX_DT,
  PLAYER_HALF_DEPTH,
  PLAYER_HALF_WIDTH,
  PLAYER_ROLL_HEIGHT,
  PLAYER_STAND_HEIGHT,
  PLAYER_Z,
  POWERUP_TYPES,
  ROLL_DURATION,
  ROOF_LAND_TOLERANCE,
  SHIELD_INVULN_DURATION,
  SIDE_BUMP_STUMBLE_WINDOW,
} from '../core/Config.js';
import { EVENTS } from '../core/EventBus.js';
import { PHASES } from '../core/GameState.js';
import { ACTIONS, InputController } from './InputController.js';
import { RunnerMesh } from './RunnerMesh.js';

const RAMP_STEP_TOLERANCE = 0.95; // Max upward surface step while grounded on a ramp
const GROUND_DROP_THRESHOLD = 0.15; // Step down larger than this starts airborne coyote time
const SHIELD_BOUNCE_VELOCITY = 10.5;
const STUMBLE_ANIM_DURATION = 0.48;
const MAX_ACTIONS_PER_TICK = 4;

export class PlayerController {
  /**
   * @param {import('three').Scene | null} scene
   * @param {import('../core/AssetLoader.js').AssetLoader | null} assetLoader
   * @param {import('../core/GameState.js').GameState | null} gameState
   * @param {import('../core/EventBus.js').EventBus | null} eventBus
   * @param {HTMLElement | Window | null} inputElement
   * @param {object} [options]
   */
  constructor(scene, assetLoader, gameState, eventBus, inputElement, options = {}) {
    this.scene = scene;
    this.assetLoader = assetLoader;
    this.gameState = gameState;
    this.eventBus = eventBus;

    this.runnerMesh = new RunnerMesh(assetLoader);
    if (this.scene && typeof this.scene.add === 'function') {
      this.scene.add(this.runnerMesh.group);
    }

    this.inputController = new InputController(inputElement, options);

    // Spatial & physics state
    this.laneIndex = 0; // -1 (Left), 0 (Center), +1 (Right)
    this.prevLaneIndex = 0;
    this.x = 0;
    this.vx = 0;
    this.y = 0;
    this.vy = 0;
    this.z = PLAYER_Z;
    this.surfaceY = 0;

    // Movement & action state
    this.isGrounded = true;
    this.isOnRoof = false;
    this.isRolling = false;
    this.rollTimer = 0;
    this._pendingRollOnLand = false;
    this._isFastFalling = false;
    this.coyoteTimer = 0;
    this.invulnTimer = 0;
    this.stumbleTimer = 0;
    this.stumbleWindowTimer = 0;
    this.stumbleDir = 0;
    this.isBonked = false;

    // Pre-allocated visual anchor & event payloads (zero runtime GC!)
    this._visualAnchor = {
      root: this.runnerMesh.group,
      effectsGroup: this.runnerMesh.effectsGroup,
    };
    this._laneChangedPayload = { fromLane: 0, toLane: 0, direction: 0 };
    this._jumpPayload = { x: 0, y: 0, z: PLAYER_Z, isCloudBoots: false, fromRoof: false };
    this._landPayload = { x: 0, y: 0, z: PLAYER_Z, onRoof: false, fastFall: false };
    this._rollPayload = { isFastFall: false, x: 0, y: 0, z: PLAYER_Z };
    this._stumblePayload = {
      fromLane: 0,
      toLane: 0,
      x: 0,
      y: 0,
      z: PLAYER_Z,
      escalated: false,
    };
    this._footstepPayload = { x: 0, y: 0, z: PLAYER_Z, foot: 'left', onRoof: false };

    // Pre-allocated animation state struct passed to RunnerMesh.updateAnimation
    this._handleFootstep = this._emitFootstep.bind(this);
    this._canExecuteBound = this._canExecuteAction.bind(this);

    this._animState = {
      phase: PHASES.MENU,
      speed: BASE_SPEED,
      y: 0,
      surfaceY: 0,
      vy: 0,
      laneVelocity: 0,
      isGrounded: true,
      isRolling: false,
      rollProgress: 0,
      isCloudBoots: false,
      isMagnet: false,
      isInvulnerable: false,
      invulnTimer: 0,
      stumbleTimer: 0,
      stumbleDir: 0,
      isBonked: false,
      isFastFalling: false,
      onFootstep: this._handleFootstep,
    };

    this.reset();
  }

  /**
   * Per-frame physics, input buffer draining, rooftop/ramp tracking, and animation sync.
   * ZERO heap allocations inside this hot loop!
   * @param {number} dt Delta time in seconds
   * @param {number} [supportY=0] Support surface height at player's (x, z) from SpawnerManager
   */
  update(dt, supportY = 0) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const clampedDt = dt > MAX_DT ? MAX_DT : dt;
    const safeSupportY = Number.isFinite(supportY) && supportY > 0 ? supportY : 0;

    const phase = this.gameState ? this.gameState.phase : PHASES.PLAYING;

    if (phase === PHASES.PAUSED) {
      this.inputController.setEnabled(false);
      return;
    }

    if (phase === PHASES.MENU) {
      this.inputController.setEnabled(false);
      this.surfaceY = safeSupportY;
      this.y = safeSupportY;
      this.vy = 0;
      this.isGrounded = true;
      this.isOnRoof = safeSupportY > 0.4;
      this._syncVisuals(clampedDt, phase, false, false);
      return;
    }

    if (phase === PHASES.GAMEOVER) {
      this.inputController.setEnabled(false);
      this._updateGameOverSettle(clampedDt, safeSupportY);
      this._syncVisuals(clampedDt, phase, false, false);
      return;
    }

    // Active PLAYING phase
    if (this.isBonked) {
      this.isBonked = false;
    }
    this.inputController.setEnabled(true);

    // Tick timers
    if (this.invulnTimer > 0) {
      this.invulnTimer = Math.max(0, this.invulnTimer - clampedDt);
    }
    if (this.stumbleTimer > 0) {
      this.stumbleTimer = Math.max(0, this.stumbleTimer - clampedDt);
    }
    if (this.stumbleWindowTimer > 0) {
      this.stumbleWindowTimer = Math.max(0, this.stumbleWindowTimer - clampedDt);
    }
    if (this.isRolling) {
      this.rollTimer -= clampedDt;
      if (this.rollTimer <= 0) {
        this.isRolling = false;
        this.rollTimer = 0;
      }
    }

    const isCloudBoots = Boolean(
      this.gameState && this.gameState.isPowerupActive(POWERUP_TYPES.CLOUD_BOOTS)
    );
    const isMagnet = Boolean(
      this.gameState && this.gameState.isPowerupActive(POWERUP_TYPES.MAGNET)
    );

    // 1. Drain buffered actions executable right now (lane switches, jumps, rolls, fast-falls)
    this._drainBufferedActions(isCloudBoots);

    // 2. Horizontal 3-lane spring physics (substepped when dt > 0.02s for rock-solid stability)
    const targetX = LANE_X[this.laneIndex + 1];
    const substeps = clampedDt > 0.02 ? 2 : 1;
    const subDt = clampedDt / substeps;
    for (let i = 0; i < substeps; i++) {
      const ax = (targetX - this.x) * LANE_SPRING_STIFFNESS - this.vx * LANE_SPRING_DAMPING;
      this.vx += ax * subDt;
      this.x += this.vx * subDt;
    }
    if (Math.abs(targetX - this.x) < 0.001 && Math.abs(this.vx) < 0.01) {
      this.x = targetX;
      this.vx = 0;
    }

    // 3. Vertical physics, ramp climbing, rooftop edge coyote time, and landing detection
    this._updateVerticalPhysics(clampedDt, safeSupportY, isCloudBoots);

    // 4. Update runner mesh world transform & procedural chibi animation
    this._syncVisuals(clampedDt, phase, isCloudBoots, isMagnet);
  }

  /**
   * Handle grounded ramp riding, rooftop drop-off coyote time, airborne gravity, and landing.
   * @param {number} dt
   * @param {number} supportY
   * @param {boolean} isCloudBoots
   */
  _updateVerticalPhysics(dt, supportY, isCloudBoots) {
    if (this.isGrounded) {
      const deltaSupport = supportY - this.y;

      if (deltaSupport > 0 && deltaSupport <= RAMP_STEP_TOLERANCE) {
        // Ascending a ramp smoothly!
        this.y = supportY;
        this.vy = 0;
        this.isOnRoof = this.y > 0.4;
        this.surfaceY = supportY;
        return;
      }

      if (deltaSupport < -GROUND_DROP_THRESHOLD) {
        // Stepped off a tram roof edge -> enter airborne with generous coyote time!
        this.isGrounded = false;
        this.isOnRoof = false;
        this.coyoteTimer = COYOTE_TIME;
        // Fall cleanly on this same frame below
      } else {
        // Staying level on ground or tram roof (ignore sheer tall wall > RAMP_STEP_TOLERANCE)
        if (deltaSupport <= 0 && deltaSupport >= -GROUND_DROP_THRESHOLD) {
          this.y = supportY;
        }
        this.vy = 0;
        this.isOnRoof = this.y > 0.4;
        this.surfaceY = this.y;
        return;
      }
    }

    // Airborne integration
    if (this.coyoteTimer > 0) {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    const prevY = this.y;
    const gravity =
      this.vy < 0 && isCloudBoots && !this._isFastFalling
        ? GRAVITY * CLOUD_BOOTS_FALL_GRAVITY_MULT
        : GRAVITY;

    this.vy -= gravity * dt;
    this.y += this.vy * dt;

    // Determine valid landing surface:
    // Ground (<= 0.05) always catches; elevated ramp/roof catches when descending within ROOF_LAND_TOLERANCE
    let landed = false;
    let landY = 0;

    if (this.vy <= 0) {
      if (supportY > 0.05) {
        if (this.y <= supportY && prevY >= supportY - ROOF_LAND_TOLERANCE) {
          landed = true;
          landY = supportY;
        } else if (this.y <= 0) {
          // Always catch at ground level so runner never clips below track
          landed = true;
          landY = 0;
        }
      } else if (this.y <= supportY) {
        landed = true;
        landY = supportY;
      }
    } else if (this.y < 0) {
      landed = true;
      landY = 0;
    }

    if (landed) {
      const wasFastFall = this._isFastFalling;
      this.y = landY;
      this.vy = 0;
      this.isGrounded = true;
      this.isOnRoof = landY > 0.4;
      this.surfaceY = landY;
      this.coyoteTimer = 0;
      this._isFastFalling = false;

      if (this.eventBus) {
        this._landPayload.x = this.x;
        this._landPayload.y = this.y;
        this._landPayload.z = this.z;
        this._landPayload.onRoof = this.isOnRoof;
        this._landPayload.fastFall = wasFastFall;
        this.eventBus.emit(EVENTS.PLAYER_LAND, this._landPayload);
      }

      // Transition mid-air fast-fall immediately into ground roll
      if (this._pendingRollOnLand) {
        this._pendingRollOnLand = false;
        this.isRolling = true;
        this.rollTimer = ROLL_DURATION;
      }

      // Immediately drain buffered jump/roll/lane inputs on this exact landing frame!
      this._drainBufferedActions(isCloudBoots);
      return;
    }

    // Track visible shadow surface underneath the airborne runner
    if (supportY > 0.05 && this.y >= supportY - ROOF_LAND_TOLERANCE) {
      this.surfaceY = supportY;
    } else {
      this.surfaceY = 0;
    }
  }

  /**
   * Gently settle runner onto surface if bonked mid-air during GAMEOVER.
   * @param {number} dt
   * @param {number} supportY
   */
  _updateGameOverSettle(dt, supportY) {
    const floorY = supportY > 0.05 && this.y >= supportY - ROOF_LAND_TOLERANCE ? supportY : 0;
    if (this.y > floorY || this.vy > 0) {
      this.vy -= GRAVITY * 0.85 * dt;
      this.y += this.vy * dt;
      if (this.y <= floorY) {
        this.y = floorY;
        this.vy = 0;
        this.isGrounded = true;
      }
    } else {
      this.y = floorY;
      this.vy = 0;
      this.isGrounded = true;
    }
    this.surfaceY = floorY;
    this.isOnRoof = floorY > 0.4;
  }

  /**
   * Predicate passed to InputController.consumeNext (bound once in constructor).
   * @param {string} action
   * @returns {boolean}
   */
  _canExecuteAction(action) {
    if (action === ACTIONS.LEFT || action === ACTIONS.RIGHT) {
      return true;
    }
    if (action === ACTIONS.UP) {
      return this.isGrounded || this.coyoteTimer > 0;
    }
    if (action === ACTIONS.DOWN) {
      if (this.isGrounded) {
        return !this.isRolling || this.rollTimer < ROLL_DURATION * 0.35;
      }
      return !this._isFastFalling;
    }
    return false;
  }

  /**
   * Drain up to MAX_ACTIONS_PER_TICK currently executable actions from the 150ms buffer.
   * @param {boolean} isCloudBoots
   */
  _drainBufferedActions(isCloudBoots) {
    for (let i = 0; i < MAX_ACTIONS_PER_TICK; i++) {
      const action = this.inputController.consumeNext(this._canExecuteBound);
      if (!action) break;
      this._executeAction(action, isCloudBoots);
    }
  }

  /**
   * Execute a single directional gameplay action.
   * @param {string} action
   * @param {boolean} isCloudBoots
   */
  _executeAction(action, isCloudBoots) {
    if (action === ACTIONS.LEFT || action === ACTIONS.RIGHT) {
      const dir = action === ACTIONS.LEFT ? -1 : 1;
      const nextLane = Math.max(LANE_MIN, Math.min(LANE_MAX, this.laneIndex + dir));
      if (nextLane !== this.laneIndex) {
        const fromLane = this.laneIndex;
        this.prevLaneIndex = fromLane;
        this.laneIndex = nextLane;
        if (this.eventBus) {
          this._laneChangedPayload.fromLane = fromLane;
          this._laneChangedPayload.toLane = nextLane;
          this._laneChangedPayload.direction = dir;
          this.eventBus.emit(EVENTS.LANE_CHANGED, this._laneChangedPayload);
        }
      }
      return;
    }

    if (action === ACTIONS.UP) {
      const fromRoof = this.isOnRoof || this.y > 0.4;
      this.isRolling = false;
      this.rollTimer = 0;
      this._pendingRollOnLand = false;
      this._isFastFalling = false;
      this.isGrounded = false;
      this.isOnRoof = false;
      this.coyoteTimer = 0;
      this.vy = isCloudBoots ? CLOUD_BOOTS_JUMP_VELOCITY : JUMP_VELOCITY;

      if (this.eventBus) {
        this._jumpPayload.x = this.x;
        this._jumpPayload.y = this.y;
        this._jumpPayload.z = this.z;
        this._jumpPayload.isCloudBoots = isCloudBoots;
        this._jumpPayload.fromRoof = fromRoof;
        this.eventBus.emit(EVENTS.PLAYER_JUMP, this._jumpPayload);
      }
      return;
    }

    if (action === ACTIONS.DOWN) {
      if (this.isGrounded) {
        this.isRolling = true;
        this.rollTimer = ROLL_DURATION;
        this._pendingRollOnLand = false;
        this._isFastFalling = false;

        if (this.eventBus) {
          this._rollPayload.isFastFall = false;
          this._rollPayload.x = this.x;
          this._rollPayload.y = this.y;
          this._rollPayload.z = this.z;
          this.eventBus.emit(EVENTS.PLAYER_ROLL, this._rollPayload);
        }
      } else {
        // Mid-air swipe down -> crisp fast-fall that immediately rolls upon landing!
        this.vy = Math.min(this.vy, FAST_FALL_VELOCITY);
        this._isFastFalling = true;
        this._pendingRollOnLand = true;

        if (this.eventBus) {
          this._rollPayload.isFastFall = true;
          this._rollPayload.x = this.x;
          this._rollPayload.y = this.y;
          this._rollPayload.z = this.z;
          this.eventBus.emit(EVENTS.PLAYER_ROLL, this._rollPayload);
        }
      }
    }
  }

  /**
   * Synchronize RunnerMesh transform and pre-allocated animation state.
   * @param {number} dt
   * @param {string} phase
   * @param {boolean} isCloudBoots
   * @param {boolean} isMagnet
   */
  _syncVisuals(dt, phase, isCloudBoots, isMagnet) {
    this.runnerMesh.group.position.set(this.x, this.y, this.z);

    const a = this._animState;
    a.phase = phase;
    a.speed = this.gameState ? this.gameState.speed : BASE_SPEED;
    a.y = this.y;
    a.surfaceY = this.surfaceY;
    a.vy = this.vy;
    a.laneVelocity = this.vx;
    a.isGrounded = this.isGrounded;
    a.isRolling = this.isRolling;
    a.rollProgress = this.isRolling ? 1 - this.rollTimer / ROLL_DURATION : 0;
    a.isCloudBoots = isCloudBoots;
    a.isMagnet = isMagnet;
    a.isInvulnerable = this.invulnTimer > 0;
    a.invulnTimer = this.invulnTimer;
    a.stumbleTimer = this.stumbleTimer;
    a.stumbleDir = this.stumbleDir;
    a.isBonked = this.isBonked;
    a.isFastFalling = this._isFastFalling;

    this.runnerMesh.updateAnimation(dt, a);
  }

  /**
   * Bound footstep callback triggered by RunnerMesh on left/right plant phases.
   * @param {'left' | 'right'} foot
   */
  _emitFootstep(foot) {
    if (!this.eventBus || !this.isGrounded || this.isRolling) return;
    this._footstepPayload.x = this.x;
    this._footstepPayload.y = this.y;
    this._footstepPayload.z = this.z;
    this._footstepPayload.foot = foot;
    this._footstepPayload.onRoof = this.isOnRoof;
    this.eventBus.emit(EVENTS.PLAYER_FOOTSTEP, this._footstepPayload);
  }

  /**
   * Write current AABB & physics flags into caller-supplied outBox (zero-GC!).
   * @param {object} [outBox]
   * @returns {object}
   */
  getCollider(outBox = {}) {
    const height = this.isRolling ? PLAYER_ROLL_HEIGHT : PLAYER_STAND_HEIGHT;
    outBox.minX = this.x - PLAYER_HALF_WIDTH;
    outBox.maxX = this.x + PLAYER_HALF_WIDTH;
    outBox.minY = this.y;
    outBox.maxY = this.y + height;
    outBox.minZ = this.z - PLAYER_HALF_DEPTH;
    outBox.maxZ = this.z + PLAYER_HALF_DEPTH;
    outBox.x = this.x;
    outBox.y = this.y;
    outBox.z = this.z;
    outBox.vy = this.vy;
    outBox.laneIndex = this.laneIndex;
    outBox.prevLaneIndex = this.prevLaneIndex;
    outBox.isRolling = this.isRolling;
    outBox.isGrounded = this.isGrounded;
    outBox.isOnRoof = this.isOnRoof;
    outBox.isInvulnerable = this.invulnTimer > 0;
    return outBox;
  }

  /**
   * Write camera follow metrics into caller-supplied outState (zero-GC!).
   * @param {object} [outState]
   * @returns {object}
   */
  getCameraState(outState = {}) {
    outState.x = this.x;
    outState.y = this.y;
    outState.laneVelocity = this.vx;
    outState.isRolling = this.isRolling;
    outState.isGrounded = this.isGrounded;
    outState.isOnRoof = this.isOnRoof;
    outState.isCloudBoots = Boolean(
      this.gameState && this.gameState.isPowerupActive(POWERUP_TYPES.CLOUD_BOOTS)
    );
    return outState;
  }

  /**
   * Gently bounce runner back to prevLaneIndex on a glancing side-bump.
   * Tracks SIDE_BUMP_STUMBLE_WINDOW:
   *   - Returns true when gentle stumble is absorbed
   *   - Returns false when a second stumble occurs inside the window (caller escalates to bonk/shield)
   * @returns {boolean}
   */
  bounceBackToPreviousLane() {
    const isSecondStumble = this.stumbleWindowTimer > 0;
    const fromLane = this.laneIndex;
    let targetLane = this.prevLaneIndex;
    if (targetLane === fromLane) {
      targetLane = fromLane > 0 ? fromLane - 1 : fromLane < 0 ? fromLane + 1 : 0;
    }

    this.laneIndex = targetLane;
    this.prevLaneIndex = fromLane;

    const targetX = LANE_X[targetLane + 1];
    const dir = Math.sign(targetX - this.x) || Math.sign(targetLane - fromLane) || 1;
    this.vx = dir * 8.5;
    this.stumbleTimer = STUMBLE_ANIM_DURATION;
    this.stumbleDir = dir;
    this.inputController.clearBuffer();

    if (this.eventBus) {
      this._stumblePayload.fromLane = fromLane;
      this._stumblePayload.toLane = targetLane;
      this._stumblePayload.x = this.x;
      this._stumblePayload.y = this.y;
      this._stumblePayload.z = this.z;
      this._stumblePayload.escalated = isSecondStumble;
      this.eventBus.emit(EVENTS.PLAYER_STUMBLE, this._stumblePayload);
    }

    if (isSecondStumble) {
      this.stumbleWindowTimer = 0;
      return false;
    }

    this.stumbleWindowTimer = SIDE_BUMP_STUMBLE_WINDOW;
    return true;
  }

  /**
   * Apply a soft celebratory upward bounce and grant temporary invulnerability after Bubble Shield break.
   */
  triggerShieldBounce() {
    this.vy = SHIELD_BOUNCE_VELOCITY;
    this.isGrounded = false;
    this.isOnRoof = false;
    this.isRolling = false;
    this.rollTimer = 0;
    this._pendingRollOnLand = false;
    this._isFastFalling = false;
    this.coyoteTimer = 0;
    this.stumbleWindowTimer = 0;
    this.invulnTimer = SHIELD_INVULN_DURATION;
  }

  /**
   * Trigger cozy Game Over dizzy sit-down bonk pose.
   */
  triggerBonk() {
    this.isBonked = true;
    this.isRolling = false;
    this.rollTimer = 0;
    this._pendingRollOnLand = false;
    this._isFastFalling = false;
    this.vx = 0;
    if (this.isGrounded) {
      this.vy = 3.2;
      this.isGrounded = false;
    }
    this.inputController.clearBuffer();
  }

  /**
   * Expose runner root and torso-centered effectsGroup for external VFX (e.g. Bubble Shield dome).
   * @returns {{ root: import('three').Group, effectsGroup: import('three').Group }}
   */
  getVisualAnchor() {
    return this._visualAnchor;
  }

  /**
   * Expose InputController instance for QA hooks and pause wiring.
   * @returns {InputController}
   */
  getInputController() {
    return this.inputController;
  }

  /**
   * Reset position to center lane (x=0, y=0), clear all timers, input buffer, and pose.
   */
  reset() {
    this.laneIndex = 0;
    this.prevLaneIndex = 0;
    this.x = 0;
    this.vx = 0;
    this.y = 0;
    this.vy = 0;
    this.z = PLAYER_Z;
    this.surfaceY = 0;

    this.isGrounded = true;
    this.isOnRoof = false;
    this.isRolling = false;
    this.rollTimer = 0;
    this._pendingRollOnLand = false;
    this._isFastFalling = false;
    this.coyoteTimer = 0;
    this.invulnTimer = 0;
    this.stumbleTimer = 0;
    this.stumbleWindowTimer = 0;
    this.stumbleDir = 0;
    this.isBonked = false;

    this.inputController.clearBuffer();
    this.runnerMesh.group.position.set(0, 0, PLAYER_Z);
    const phase = this.gameState ? this.gameState.phase : PHASES.MENU;
    this.runnerMesh.resetPose(phase);
  }

  /**
   * Clean up listeners, remove runner mesh from scene, and dispose GPU resources.
   */
  destroy() {
    this.inputController.destroy();
    if (this.scene && typeof this.scene.remove === 'function') {
      this.scene.remove(this.runnerMesh.group);
    }
    this.runnerMesh.dispose();
  }
}

export default PlayerController;
