/**
 * Sunny Stroll — Stage 2 Lead Integrator (src/main.js)
 * Wires WorldManager, PlayerController, SpawnerManager, UIManager, SoundManager,
 * and VFXManager into a clamped-dt, zero-GC 60fps Three.js loop with mobile-first
 * resize handling and visibilitychange auto-pause.
 */

import * as THREE from 'three';
import './styles/main.css';

import { CONFIG, MAX_DT, MAX_PIXEL_RATIO } from './core/Config.js';
import { eventBus } from './core/EventBus.js';
import { gameState, PHASES } from './core/GameState.js';
import { assetLoader } from './core/AssetLoader.js';

import { WorldManager } from './world/WorldManager.js';
import { PlayerController } from './player/PlayerController.js';
import { SpawnerManager } from './spawner/SpawnerManager.js';
import { UIManager } from './ui/UIManager.js';
import { SoundManager } from './audio/SoundManager.js';
import { VFXManager } from './vfx/VFXManager.js';

export class SunnyStrollApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.viewportEl = document.getElementById('game-viewport');
    this.uiRootEl = document.getElementById('ui-root');

    this.scene = null;
    this.camera = null;
    this.renderer = null;

    this.world = null;
    this.player = null;
    this.spawner = null;
    this.ui = null;
    this.sound = null;
    this.vfx = null;

    this._rafId = 0;
    this._lastTime = 0;
    this._running = false;
    this._resizeObserver = null;

    // Pre-allocated scratch structs for zero-GC hot loop
    this._collider = {
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
      minZ: 0,
      maxZ: 0,
      x: 0,
      y: 0,
      z: 0,
      vy: 0,
      laneIndex: 0,
      prevLaneIndex: 0,
      isRolling: false,
      isGrounded: true,
      isOnRoof: false,
      isInvulnerable: false,
    };

    this._cameraState = {
      x: 0,
      y: 0,
      laneVelocity: 0,
      isRolling: false,
      isGrounded: true,
      isOnRoof: false,
      isCloudBoots: false,
    };

    // Lightweight FPS / frame telemetry (zero allocations)
    this._perf = {
      frames: 0,
      elapsed: 0,
      fps: 60,
      lastDt: 0.016,
      maxDtSeen: 0,
    };

    this._onTickBound = this._tick.bind(this);
    this._onResizeBound = this._handleResize.bind(this);
    this._onVisibilityChangeBound = this._handleVisibilityChange.bind(this);
    this._onFirstGestureBound = this._handleFirstGesture.bind(this);
  }

  /**
   * Initialize renderer, load all 10 runtime assets, mount all subsystems,
   * and start the main animation loop.
   */
  async init() {
    if (!this.canvas || !this.viewportEl || !this.uiRootEl) {
      throw new Error('[SunnyStroll] Missing required DOM containers.');
    }

    // 1. Setup Three.js scene, camera, and mobile-optimized renderer
    this.scene = new THREE.Scene();

    const initW = Math.max(1, this.viewportEl.clientWidth || window.innerWidth);
    const initH = Math.max(1, this.viewportEl.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(56, initW / initH, 0.15, 320);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    this.renderer.setSize(initW, initH, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    // Blob shadows keep mobile GPU draw calls & fillrate crisp at 60fps
    this.renderer.shadowMap.enabled = false;

    // 2. Load all 10 runtime PNG assets (+ automatic procedural fallbacks)
    await assetLoader.loadAll();
    const maxAniso = this.renderer.capabilities?.getMaxAnisotropy?.() || 4;
    assetLoader.setMaxAnisotropy(maxAniso);

    // 3. Instantiate all subsystems strictly against frozen contracts
    this.sound = new SoundManager(gameState, eventBus);
    this.world = new WorldManager(this.scene, this.camera, assetLoader);

    this.player = new PlayerController(
      this.scene,
      assetLoader,
      gameState,
      eventBus,
      this.viewportEl,
      {
        onPauseRequest: () => this._handlePauseHotkey(),
        onFirstGesture: this._onFirstGestureBound,
      }
    );

    this.spawner = new SpawnerManager(this.scene, assetLoader, gameState, eventBus);
    this.spawner.rootGroup.visible = false;

    const vfx = new VFXManager(this.scene, assetLoader, gameState, eventBus, this.player);
    this.attachVFX(vfx);

    this.ui = new UIManager(this.uiRootEl, assetLoader, gameState, eventBus, {
      onStart: () => this.startRun(),
      onPause: () => this.pauseRun('user'),
      onResume: () => this.resumeRun(),
      onRestart: () => this.startRun(),
      onMenu: () => this.returnToMenu(),
      onUserGesture: this._onFirstGestureBound,
      onUiTap: () => this.sound.playUiTap(),
    });
    this.ui.init();

    // 4. Sync initial viewport dimensions and bind lifecycle listeners
    this._handleResize();
    window.addEventListener('resize', this._onResizeBound, { passive: true });
    window.addEventListener('orientationchange', this._onResizeBound, { passive: true });
    document.addEventListener('visibilitychange', this._onVisibilityChangeBound);

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(this._onResizeBound);
      this._resizeObserver.observe(this.viewportEl);
    }

    // 5. Render initial MENU state cleanly
    this.world.reset(PHASES.MENU);
    this.player.reset();
    this._syncSpawnerVisibility();

    // 6. Start main loop
    this._running = true;
    this._lastTime = performance.now();
    this._rafId = requestAnimationFrame(this._onTickBound);

    return this;
  }

  /**
   * Attach an optional VFX subsystem (wired in Stage 3).
   * @param {{ update: (dt: number, speed: number, phase: string) => void, reset?: () => void, getPoolStats?: () => any }} vfxManager
   */
  attachVFX(vfxManager) {
    this.vfx = vfxManager;
  }

  _handleFirstGesture() {
    if (this.sound) {
      this.sound.unlock();
    }
  }

  _handlePauseHotkey() {
    if (this.ui && this.ui.isModalOpen()) {
      // Let native <dialog> handle Escape when Pause/Upgrades/GameOver is open
      return;
    }
    if (gameState.phase === PHASES.PLAYING) {
      this.pauseRun('keyboard');
    } else if (gameState.phase === PHASES.PAUSED) {
      this.resumeRun();
    }
  }

  _handleVisibilityChange() {
    if (document.hidden && gameState.phase === PHASES.PLAYING) {
      this.pauseRun('visibility');
    }
  }

  _handleResize() {
    if (!this.renderer || !this.viewportEl) return;
    const width = Math.max(1, this.viewportEl.clientWidth || window.innerWidth);
    const height = Math.max(1, this.viewportEl.clientHeight || window.innerHeight);

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    this.renderer.setSize(width, height, false);

    if (this.world) {
      this.world.onResize(width, height);
    }
  }

  _syncSpawnerVisibility() {
    if (!this.spawner) return;
    this.spawner.rootGroup.visible = gameState.phase !== PHASES.MENU;
  }

  /**
   * Start or restart an active endless run.
   */
  startRun() {
    this._handleFirstGesture();
    this.world.reset(PHASES.PLAYING);
    this.player.reset();
    this.spawner.reset();
    if (this.vfx && typeof this.vfx.reset === 'function') {
      this.vfx.reset();
    }
    gameState.startRun();
    this._syncSpawnerVisibility();
    this._lastTime = performance.now();
  }

  /**
   * Pause the active run.
   * @param {string} [reason='user']
   */
  pauseRun(reason = 'user') {
    if (gameState.phase !== PHASES.PLAYING) return;
    gameState.pauseRun(reason);
  }

  /**
   * Resume a paused run cleanly without a dt spike.
   */
  resumeRun() {
    this._handleFirstGesture();
    if (gameState.phase !== PHASES.PAUSED) return;
    this._lastTime = performance.now();
    gameState.resumeRun();
  }

  /**
   * Return to the cozy title screen.
   */
  returnToMenu() {
    gameState.returnToMenu();
    this.world.reset(PHASES.MENU);
    this.player.reset();
    this.spawner.reset();
    if (this.vfx && typeof this.vfx.reset === 'function') {
      this.vfx.reset();
    }
    this._syncSpawnerVisibility();
  }

  /**
   * Main 60fps animation frame with clamped dt and zero per-frame allocations.
   * @param {number} now
   */
  _tick(now) {
    if (!this._running) return;
    this._rafId = requestAnimationFrame(this._onTickBound);

    const rawDt = (now - this._lastTime) * 0.001;
    this._lastTime = now;
    const dt = rawDt > 0 ? (rawDt > MAX_DT ? MAX_DT : rawDt) : 0;

    // Update lightweight FPS stats
    this._perf.lastDt = dt;
    if (rawDt > this._perf.maxDtSeen && rawDt < 1) {
      this._perf.maxDtSeen = rawDt;
    }
    this._perf.frames += 1;
    this._perf.elapsed += rawDt > 0 ? rawDt : 0;
    if (this._perf.elapsed >= 0.5) {
      this._perf.fps = Math.round(this._perf.frames / this._perf.elapsed);
      this._perf.frames = 0;
      this._perf.elapsed = 0;
    }

    const phase = gameState.phase;

    if (phase === PHASES.PLAYING) {
      // 1. Advance run metrics, speed ramp, and power-up countdowns
      gameState.update(dt);

      // 2. Move obstacles, coins, power-ups & magnet pull
      this.player.getCollider(this._collider);
      this.spawner.update(dt, gameState.speed, gameState.distance, this._collider);

      // 3. Query exact ground / ramp / tram rooftop elevation under runner
      const supportY = this.spawner.getSupportSurfaceY(
        this.player.x,
        this.player.z,
        this.player.y,
        this.player.vy
      );

      // 4. Advance runner spring physics, jump/roll, rooftop landing, and animation
      this.player.update(dt, supportY);

      // 5. Resolve collectibles, power-up pickups, rooftop rides, rolls & obstacle bumps
      this.player.getCollider(this._collider);
      const hit = this.spawner.checkCollisions(this._collider);

      if (hit.hitType === 'side_bump') {
        const gentleStumble = this.player.bounceBackToPreviousLane();
        if (gentleStumble) {
          this.world.triggerCameraShake(0.32);
        } else if (
          gameState.consumeShield(this._collider.x, this._collider.y + 0.9, 0)
        ) {
          this.spawner.clearHazardsNearPlayer(16);
          this.player.triggerShieldBounce();
          this.world.triggerCameraShake(0.46);
        } else {
          this.player.triggerBonk();
          this.world.triggerCameraShake(0.75);
          gameState.endRun();
        }
      } else if (hit.hitType === 'shield_absorbed') {
        this.player.triggerShieldBounce();
        this.world.triggerCameraShake(0.48);
      } else if (hit.hitType === 'bonk') {
        this.player.triggerBonk();
        this.world.triggerCameraShake(0.78);
        gameState.endRun();
      }
    } else if (phase === PHASES.MENU) {
      this.player.update(dt, 0);
    } else if (phase === PHASES.GAMEOVER) {
      const supportY = this.spawner
        ? this.spawner.getSupportSurfaceY(
            this.player.x,
            this.player.z,
            this.player.y,
            this.player.vy
          )
        : 0;
      this.player.update(dt, supportY);
    }

    // 6. Update world chunks, sky/lighting cycle, camera, VFX, HUD, and audio
    this.player.getCameraState(this._cameraState);
    this.world.update(
      dt,
      gameState.speed,
      gameState.distance,
      this._cameraState,
      gameState.phase
    );

    if (this.vfx) {
      this.vfx.update(dt, gameState.speed, gameState.phase);
    }

    this.ui.update(dt);
    this.sound.update(dt);

    // 7. Render frame
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Read-only diagnostic snapshot for QA & mobile performance audits.
   */
  getDiagnostics() {
    return {
      phase: gameState.phase,
      fps: this._perf.fps,
      pixelRatio: this.renderer ? this.renderer.getPixelRatio() : 1,
      assets: assetLoader.getStatusReport(),
      world: this.world ? this.world.getDebugStats() : null,
      spawnerPools: this.spawner ? this.spawner.getPoolStats() : null,
      vfxPools: this.vfx && this.vfx.getPoolStats ? this.vfx.getPoolStats() : null,
      renderInfo: this.renderer
        ? {
            calls: this.renderer.info.render.calls,
            triangles: this.renderer.info.render.triangles,
            geometries: this.renderer.info.memory.geometries,
            textures: this.renderer.info.memory.textures,
          }
        : null,
    };
  }

  destroy() {
    this._running = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
    window.removeEventListener('resize', this._onResizeBound);
    window.removeEventListener('orientationchange', this._onResizeBound);
    document.removeEventListener('visibilitychange', this._onVisibilityChangeBound);
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (this.vfx && typeof this.vfx.destroy === 'function') this.vfx.destroy();
    if (this.ui) this.ui.destroy();
    if (this.sound) this.sound.destroy();
    if (this.player) this.player.destroy();
    if (this.renderer) this.renderer.dispose();
  }
}

export async function bootstrap() {
  const app = new SunnyStrollApp();
  await app.init();
  if (typeof window !== 'undefined') {
    window.__SUNNY_STROLL__ = {
      app,
      config: CONFIG,
      gameState,
      eventBus,
      assetLoader,
      getDiagnostics: () => app.getDiagnostics(),
    };
  }
  return app;
}

if (typeof document !== 'undefined') {
  const launch = () => {
    bootstrap().catch((err) => {
      console.error('[SunnyStroll] Failed to initialize:', err);
    });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', launch, { once: true });
  } else {
    launch();
  }
}
