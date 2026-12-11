/**
 * Sunny Stroll — Mobile-First Responsive Cozy Chase Camera Controller
 *
 * Adapts FOV, elevation, and follow distance smoothly between portrait phones
 * (ensuring all 3 lanes x = -2.4..+2.4 remain comfortably visible with generous
 * forward sightlines) and landscape/desktop screens.
 *
 * Features:
 *   - Smooth damped tracking on player X (~0.45x) and Y (elevates cleanly for
 *     jumps and tram-roof running at TRAM_ROOF_Y = 2.55)
 *   - Subtle lane-change camera banking (optical lens roll)
 *   - Gentle dynamic FOV punch with speed progression and Cloud Boots
 *   - Welcoming Menu-mode showcase sway framing the chibi runner & sunlit village
 *   - Trauma-decayed cozy camera shake for stumble, shield bounce, and bonk feedback
 *
 * Strictly zero heap allocations inside update(dt, ...).
 */

import * as THREE from 'three';
import { BASE_SPEED, MAX_SPEED, TRAM_ROOF_Y } from '../core/Config.js';

const PORTRAIT_BASE_FOV = 62;
const PORTRAIT_NARROW_FOV = 65; // Extra breathing room on tall ~9:19.5 phones
const LANDSCAPE_BASE_FOV = 52;

const MAX_SPEED_FOV_BONUS = 5.5;
const CLOUD_BOOTS_FOV_BONUS = 4.2;

const MAX_BANK_ROLL = 0.052; // ~3 degrees crisp, non-dizzying lane bank
const X_FOLLOW_RATIO = 0.45;

export class CameraController {
  /**
   * @param {THREE.PerspectiveCamera} camera
   */
  constructor(camera) {
    this.camera = camera;

    // Responsive viewport metrics
    this.aspect = camera.aspect || 16 / 9;
    this.isPortrait = this.aspect < 1;
    this._portraitBlend = this.isPortrait ? 1 : 0; // Smooth 0 (landscape) .. 1 (portrait)
    this._baseFov = this.isPortrait ? PORTRAIT_BASE_FOV : LANDSCAPE_BASE_FOV;
    this._currentFov = this._baseFov;

    // Smoothed framing offsets computed from aspect
    this._followY = 4.35;
    this._followZ = 7.8;
    this._lookAtY = 1.45;
    this._lookAtZ = -10.5;

    // Pre-allocated zero-GC vectors
    this._currentPos = new THREE.Vector3(0, 4.4, 8.2);
    this._targetPos = new THREE.Vector3(0, 4.4, 8.2);
    this._currentLookAt = new THREE.Vector3(0, 1.4, -9.0);
    this._targetLookAt = new THREE.Vector3(0, 1.4, -9.0);
    this._finalPos = new THREE.Vector3();
    this._finalLookAt = new THREE.Vector3();

    // Dynamic motion & feedback state
    this._currentRoll = 0;
    this._roofElevate = 0;
    this._rollDip = 0;
    this._menuClock = 0;
    this._shakeIntensity = 0;
    this._shakeClock = 0;
    this._initialized = false;

    this._recomputeResponsiveProfile();
    this.reset('MENU');
  }

  /**
   * Recompute portrait/landscape FOV and framing offsets from current aspect ratio.
   */
  _recomputeResponsiveProfile() {
    const aspect = Math.max(0.38, Math.min(3.0, this.aspect || 1));
    this.isPortrait = aspect < 1;

    // Smooth transition band across aspect 0.85 .. 1.15 so tablets / window resizes never pop
    const rawBlend = (1.12 - aspect) / 0.34;
    const pb = Math.max(0, Math.min(1, rawBlend));
    this._portraitBlend = pb * pb * (3 - 2 * pb);

    // Tall phones (aspect ~0.46) get slightly wider vertical FOV to showcase all 3 lanes + curbs
    const narrowExtra = aspect < 0.6 ? Math.min(1, (0.6 - aspect) / 0.16) : 0;
    const portraitFov = PORTRAIT_BASE_FOV + narrowExtra * (PORTRAIT_NARROW_FOV - PORTRAIT_BASE_FOV);

    this._baseFov = LANDSCAPE_BASE_FOV + (portraitFov - LANDSCAPE_BASE_FOV) * this._portraitBlend;
    this._followY = 4.35 + (5.48 - 4.35) * this._portraitBlend;
    this._followZ = 7.85 + (10.35 - 7.85) * this._portraitBlend;
    this._lookAtY = 1.45 + (1.6 - 1.45) * this._portraitBlend;
    this._lookAtZ = -10.5 + (-8.8 - -10.5) * this._portraitBlend;
  }

  /**
   * Handle viewport resize cleanly for portrait mobile & desktop landscape.
   * @param {number} width
   * @param {number} height
   */
  onResize(width, height) {
    const safeW = Math.max(1, width || 1);
    const safeH = Math.max(1, height || 1);
    this.aspect = safeW / safeH;
    this._recomputeResponsiveProfile();

    this.camera.aspect = this.aspect;
    this._currentFov = this._baseFov;
    this.camera.fov = this._currentFov;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Trigger a tactile decaying camera shake (stumble, Bubble Shield bounce, bonk).
   * @param {number} [intensity=0.5] Suggested range 0.2 (light stumble) .. 1.0 (heavy bonk)
   */
  triggerShake(intensity = 0.5) {
    const clamped = Math.max(0, Math.min(1.5, intensity));
    if (clamped > this._shakeIntensity) {
      this._shakeIntensity = clamped;
    } else {
      this._shakeIntensity = Math.min(1.5, this._shakeIntensity + clamped * 0.35);
    }
  }

  /**
   * Snap camera immediately back to clean Menu or Gameplay pose with zero residual shake.
   * @param {'MENU' | 'PLAYING' | 'PAUSED' | 'GAMEOVER'} [phase='MENU']
   */
  reset(phase = 'MENU') {
    this._currentRoll = 0;
    this._roofElevate = 0;
    this._rollDip = 0;
    this._menuClock = 0;
    this._shakeIntensity = 0;
    this._shakeClock = 0;
    this._currentFov = this._baseFov;

    if (phase === 'MENU') {
      const pb = this._portraitBlend;
      this._currentPos.set(0.85 * (1 - pb * 0.35), 3.1 + pb * 0.65, 6.2 + pb * 1.45);
      this._currentLookAt.set(0, 1.35, -3.8);
    } else {
      this._currentPos.set(0, this._followY, this._followZ);
      this._currentLookAt.set(0, this._lookAtY, this._lookAtZ);
    }

    this._targetPos.copy(this._currentPos);
    this._targetLookAt.copy(this._currentLookAt);

    this.camera.fov = this._currentFov;
    this.camera.position.copy(this._currentPos);
    this.camera.lookAt(this._currentLookAt);
    this.camera.updateProjectionMatrix();
    this._initialized = true;
  }

  /**
   * Per-frame camera update. Strictly zero allocations.
   * @param {number} dt Delta time in seconds
   * @param {{ x: number, y: number, laneVelocity: number, isRolling: boolean, isGrounded: boolean, isOnRoof: boolean, isCloudBoots: boolean }} playerState
   * @param {number} speed Current forward speed (m/s)
   * @param {'MENU' | 'PLAYING' | 'PAUSED' | 'GAMEOVER'} phase
   */
  update(dt, playerState, speed, phase) {
    if (!this._initialized) {
      this.reset(phase);
    }

    const px = playerState ? playerState.x || 0 : 0;
    const py = playerState ? playerState.y || 0 : 0;
    const laneVel = playerState ? playerState.laneVelocity || 0 : 0;
    const isRolling = Boolean(playerState && playerState.isRolling);
    const isOnRoof = Boolean(playerState && playerState.isOnRoof);
    const isCloudBoots = Boolean(playerState && playerState.isCloudBoots);

    // Exponential damping factors (frame-rate independent)
    const safeDt = dt > 0 ? dt : 0;
    let targetRoll = 0;
    let targetFov = this._baseFov;

    if (phase === 'MENU') {
      this._menuClock += safeDt;
      const pb = this._portraitBlend;
      const swayX = Math.sin(this._menuClock * 0.36) * (1.25 - pb * 0.4) + (0.65 - pb * 0.3);
      const bobY = Math.sin(this._menuClock * 0.72) * 0.14;

      this._targetPos.set(
        px * 0.3 + swayX,
        3.15 + pb * 0.65 + bobY,
        6.2 + pb * 1.45
      );
      this._targetLookAt.set(px * 0.25, 1.35 + py * 0.3, -4.0);
      targetRoll = -swayX * 0.008;
      targetFov = this._baseFov - 1.5;
    } else if (phase === 'GAMEOVER') {
      // Gently pull back & settle to frame the cozy village behind the Game Over card
      const pb = this._portraitBlend;
      const roofBias = Math.max(0, py * 0.55);
      this._targetPos.set(
        px * 0.4 + 0.65,
        this._followY + 0.75 + roofBias,
        this._followZ + 1.5 + pb * 0.4
      );
      this._targetLookAt.set(px * 0.35, 1.25 + py * 0.45, -4.5);
      targetRoll = 0;
      targetFov = this._baseFov;
    } else if (phase === 'PAUSED') {
      // Hold framing steady while paused
      this._applyFinalPose();
      return;
    } else {
      // PLAYING: Responsive chase camera with elevation, banking & speed FOV punch
      const roofFactorTarget = isOnRoof || py >= TRAM_ROOF_Y - 0.35 ? 1 : 0;
      const roofLerp = 1 - Math.exp(-6.5 * safeDt);
      this._roofElevate += (roofFactorTarget - this._roofElevate) * roofLerp;

      const rollDipTarget = isRolling ? -0.32 : 0;
      const dipLerp = 1 - Math.exp(-10.0 * safeDt);
      this._rollDip += (rollDipTarget - this._rollDip) * dipLerp;

      // Smoothly lift camera for jumps (0.52x) and full tram-roof running (up to 0.85x)
      const yGain = 0.52 + this._roofElevate * 0.33;
      const elevOffset = Math.max(0, py) * yGain;
      const roofBackZ = this._roofElevate * 0.85;

      this._targetPos.set(
        px * X_FOLLOW_RATIO,
        this._followY + elevOffset + this._rollDip,
        this._followZ + roofBackZ
      );

      this._targetLookAt.set(
        px * 0.56,
        this._lookAtY + elevOffset * 0.85 + this._rollDip * 0.35,
        this._lookAtZ
      );

      // Subtle lane-change camera banking (roll proportional to lateral velocity)
      const rawRoll = -laneVel * 0.0042;
      targetRoll = Math.max(-MAX_BANK_ROLL, Math.min(MAX_BANK_ROLL, rawRoll));

      // Gentle dynamic FOV punch from speed progression & Cloud Boots
      const speedSpan = Math.max(1, MAX_SPEED - BASE_SPEED);
      const speedNorm = Math.max(0, Math.min(1, (speed - BASE_SPEED) / speedSpan));
      targetFov =
        this._baseFov +
        speedNorm * MAX_SPEED_FOV_BONUS +
        (isCloudBoots ? CLOUD_BOOTS_FOV_BONUS : 0);
    }

    // Damped interpolation toward targets
    const posRate = phase === 'MENU' ? 3.5 : 8.8;
    const lookRate = phase === 'MENU' ? 4.2 : 11.0;
    const posAlpha = 1 - Math.exp(-posRate * safeDt);
    const lookAlpha = 1 - Math.exp(-lookRate * safeDt);
    const rollAlpha = 1 - Math.exp(-9.5 * safeDt);
    const fovAlpha = 1 - Math.exp(-5.5 * safeDt);

    this._currentPos.lerp(this._targetPos, posAlpha);
    this._currentLookAt.lerp(this._targetLookAt, lookAlpha);
    this._currentRoll += (targetRoll - this._currentRoll) * rollAlpha;

    const nextFov = this._currentFov + (targetFov - this._currentFov) * fovAlpha;
    if (Math.abs(nextFov - this._currentFov) > 0.008) {
      this._currentFov = nextFov;
      this.camera.fov = this._currentFov;
      this.camera.updateProjectionMatrix();
    }

    // Decay trauma camera shake smoothly
    if (this._shakeIntensity > 0.001) {
      this._shakeClock += safeDt * 38.0;
      this._shakeIntensity *= Math.exp(-6.2 * safeDt);
      if (this._shakeIntensity < 0.004) {
        this._shakeIntensity = 0;
      }
    }

    this._applyFinalPose();
  }

  /**
   * Apply smoothed position, lookAt, shake offset, and optical Z-roll to the Three.js camera.
   */
  _applyFinalPose() {
    this._finalPos.copy(this._currentPos);
    this._finalLookAt.copy(this._currentLookAt);

    let shakeRoll = 0;
    if (this._shakeIntensity > 0) {
      const amp = this._shakeIntensity * this._shakeIntensity * 0.42;
      const t = this._shakeClock;
      const sx = (Math.sin(t * 1.13) + Math.sin(t * 2.37) * 0.45) * amp;
      const sy = (Math.cos(t * 1.47) + Math.sin(t * 2.11) * 0.4) * amp * 0.85;
      this._finalPos.x += sx;
      this._finalPos.y += sy;
      this._finalLookAt.x += sx * 0.35;
      this._finalLookAt.y += sy * 0.35;
      shakeRoll = Math.sin(t * 1.79) * amp * 0.08;
    }

    this.camera.position.copy(this._finalPos);
    this.camera.lookAt(this._finalLookAt);
    const totalRoll = this._currentRoll + shakeRoll;
    if (Math.abs(totalRoll) > 0.0001) {
      this.camera.rotateZ(totalRoll);
    }
  }
}

export default CameraController;
