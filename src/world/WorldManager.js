/**
 * Sunny Stroll — Endless Cozy World Orchestrator
 *
 * Manages CHUNK_COUNT (7) recycled TrackChunk instances, the distance-driven
 * SkyLightingController, and the mobile-first CameraController.
 *
 * Strictly zero heap allocations inside update(dt, ...).
 */

import * as THREE from 'three';
import {
  CHUNK_COUNT,
  CHUNK_LENGTH,
  CHUNK_RECYCLE_Z,
} from '../core/Config.js';
import { TrackChunk, createTrackChunkResources } from './TrackChunk.js';
import { SkyLightingController } from './SkyLightingController.js';
import { CameraController } from './CameraController.js';

const MENU_STROLL_SPEED = 4.5;
const VARIANT_SEQUENCE = Object.freeze([0, 1, 3, 2, 0, 1, 3]);

export class WorldManager {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.PerspectiveCamera} camera
   * @param {import('../core/AssetLoader.js').AssetLoader} assetLoader
   */
  constructor(scene, camera, assetLoader) {
    this.scene = scene;
    this.camera = camera;
    this.assetLoader = assetLoader;

    this.worldGroup = new THREE.Group();
    this.worldGroup.name = 'SunnyStrollWorld';
    this.scene.add(this.worldGroup);

    // 1. Shared track & village scenery resources (1 GPU bundle across all 7 chunks)
    this.chunkResources = createTrackChunkResources(assetLoader);

    /** @type {TrackChunk[]} */
    this.chunks = [];
    for (let i = 0; i < CHUNK_COUNT; i++) {
      const variant = VARIANT_SEQUENCE[i % VARIANT_SEQUENCE.length];
      const chunk = new TrackChunk(variant, this.chunkResources);
      chunk.group.position.z = -i * CHUNK_LENGTH;
      this.worldGroup.add(chunk.group);
      this.chunks.push(chunk);
    }

    // 2. Sky dome, sun/moon celestials, clouds, starfield, fog & lights
    this.skyController = new SkyLightingController(scene);

    // 3. Responsive mobile-first chase camera
    this.cameraController = new CameraController(camera);

    // Pre-allocated fallback playerState to keep update() strictly zero-GC
    this._defaultPlayerState = {
      x: 0,
      y: 0,
      laneVelocity: 0,
      isRolling: false,
      isGrounded: true,
      isOnRoof: false,
      isCloudBoots: false,
    };

    this._lastDistance = 0;

    this.reset();
  }

  /**
   * Advance all recycled track chunks toward +Z and wrap any chunk whose trailing
   * back edge passes CHUNK_RECYCLE_Z to the far -Z end of the chain with exact alignment.
   * @param {number} deltaZ
   */
  _scrollAndRecycleChunks(deltaZ) {
    const chunks = this.chunks;
    const count = chunks.length;
    if (count === 0) return;

    let minZ = Infinity;
    for (let i = 0; i < count; i++) {
      const chunk = chunks[i];
      const nextZ = chunk.group.position.z + deltaZ;
      chunk.group.position.z = nextZ;
      if (nextZ < minZ) {
        minZ = nextZ;
      }
    }

    for (let i = 0; i < count; i++) {
      const chunk = chunks[i];
      if (chunk.getBackEdgeZ() >= CHUNK_RECYCLE_Z) {
        minZ -= CHUNK_LENGTH;
        chunk.group.position.z = minZ;
        chunk.onRecycle();
      }
    }
  }

  /**
   * Per-frame world, lighting, scenery sway, and camera update.
   * Strictly zero heap allocations.
   * @param {number} dt Delta time in seconds
   * @param {number} speed Active run speed in m/s
   * @param {number} distance Active run distance in meters
   * @param {{ x: number, y: number, laneVelocity: number, isRolling: boolean, isGrounded: boolean, isOnRoof: boolean, isCloudBoots: boolean }} [playerState]
   * @param {'MENU' | 'PLAYING' | 'PAUSED' | 'GAMEOVER'} [phase='PLAYING']
   */
  update(dt, speed, distance, playerState, phase = 'PLAYING') {
    const safeDt = dt > 0 ? (dt > 0.1 ? 0.1 : dt) : 0;
    const pState = playerState || this._defaultPlayerState;

    if (phase === 'PAUSED') {
      this.cameraController.update(0, pState, speed || 0, phase);
      return;
    }

    let scrollSpeed = 0;
    let skyDistance = this._lastDistance;

    if (phase === 'MENU') {
      scrollSpeed = MENU_STROLL_SPEED;
      skyDistance = 0; // Keep menu bathed in welcoming sunlit Morning
      this._lastDistance = 0;
      this._scrollAndRecycleChunks(scrollSpeed * safeDt);
    } else if (phase === 'PLAYING') {
      scrollSpeed = speed > 0 ? speed : 0;
      skyDistance = distance >= 0 ? distance : 0;
      this._lastDistance = skyDistance;
      this._scrollAndRecycleChunks(scrollSpeed * safeDt);
    } else {
      // GAMEOVER: stop track scrolling, keep gentle coastal breeze & sky mood alive
      scrollSpeed = 0;
      skyDistance = distance >= 0 ? distance : this._lastDistance;
    }

    // Update sky dome, celestials, clouds, starfield, fog & lighting
    this.skyController.update(safeDt, skyDistance, scrollSpeed);

    // Sync shared cottage window & village lantern emissive glow + coastal sea tint (O(1), zero GC)
    const nightFactor = this.skyController.getNightFactor();
    this.chunkResources.setNightGlow(nightFactor);
    this.chunkResources.setSeaMood(
      this.skyController.getSeaColor(),
      this.skyController.getSeaEmissive()
    );

    // Gently sway rounded fruit trees in the coastal breeze & toggle dusk lantern halos
    const chunks = this.chunks;
    for (let i = 0; i < chunks.length; i++) {
      chunks[i].update(safeDt, nightFactor);
    }

    // Update responsive chase / menu camera
    this.cameraController.update(safeDt, pState, scrollSpeed, phase);
  }

  /**
   * Update camera aspect ratio and portrait/landscape framing cleanly on viewport resize.
   * @param {number} width
   * @param {number} height
   */
  onResize(width, height) {
    this.cameraController.onResize(width, height);
  }

  /**
   * Trigger a tactile camera shake on stumble, Bubble Shield bounce, or collision.
   * @param {number} [intensity=0.5]
   */
  triggerCameraShake(intensity = 0.5) {
    this.cameraController.triggerShake(intensity);
  }

  /**
   * Reset all track chunk Z positions, time-of-day lighting (to Morning), and camera pose.
   * @param {'MENU' | 'PLAYING' | 'PAUSED' | 'GAMEOVER'} [phase='MENU']
   */
  reset(phase = 'MENU') {
    this._lastDistance = 0;

    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      chunk.group.position.z = -i * CHUNK_LENGTH;
      chunk.reset();
    }

    this.skyController.reset();
    const nightFactor = this.skyController.getNightFactor();
    this.chunkResources.setNightGlow(nightFactor);
    this.chunkResources.setSeaMood(
      this.skyController.getSeaColor(),
      this.skyController.getSeaEmissive()
    );

    for (let i = 0; i < this.chunks.length; i++) {
      this.chunks[i].update(0, nightFactor);
    }

    this.cameraController.reset(phase);
  }

  /**
   * Expose world debug stats for HUD / diagnostics.
   * @returns {{ chunkCount: number, timeOfDay: string, nightFactor: number }}
   */
  getDebugStats() {
    return {
      chunkCount: this.chunks.length,
      timeOfDay: this.skyController.getTimeOfDayPhase(),
      nightFactor: this.skyController.getNightFactor(),
    };
  }
}

export default WorldManager;
