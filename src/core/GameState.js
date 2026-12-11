/**
 * Sunny Stroll — Single Source of Truth GameState Contract
 * Manages game phase, run metrics, speed progression, active power-up timers,
 * cozy upgrade levels, audio toggles, and safe localStorage persistence.
 */

import {
  BASE_SPEED,
  COIN_COMBO_WINDOW,
  COIN_SCORE_VALUE,
  DISTANCE_SCORE_MULT,
  MAX_SPEED,
  POWERUP_TYPES,
  SPEED_ACCEL_PER_SEC,
  SPEED_TIER_STEP,
  STORAGE_KEY,
  UPGRADES,
} from './Config.js';
import { EVENTS, eventBus as defaultEventBus } from './EventBus.js';

export const PHASES = Object.freeze({
  MENU: 'MENU',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  GAMEOVER: 'GAMEOVER',
});

const POWERUP_KEYS = Object.freeze([
  POWERUP_TYPES.MAGNET,
  POWERUP_TYPES.CLOUD_BOOTS,
  POWERUP_TYPES.BUBBLE_SHIELD,
]);

export class GameState {
  /**
   * @param {import('./EventBus.js').EventBus} [bus]
   */
  constructor(bus = defaultEventBus) {
    this.bus = bus;

    // Lifecycle
    this.phase = PHASES.MENU;
    this.pauseReason = null;

    // Run metrics
    this.distance = 0;
    this.score = 0;
    this.runCoins = 0;
    this.speed = BASE_SPEED;
    this.speedTier = 0;
    this.coinCombo = 0;
    this.coinComboTimer = 0;
    this.isNewBest = false;
    this._runBanked = false;

    // Active power-up timers (pre-allocated objects for zero-GC updates)
    this.activePowerups = {
      [POWERUP_TYPES.MAGNET]: { active: false, remaining: 0, duration: 0 },
      [POWERUP_TYPES.CLOUD_BOOTS]: { active: false, remaining: 0, duration: 0 },
      [POWERUP_TYPES.BUBBLE_SHIELD]: { active: false, remaining: 0, duration: 0 },
    };

    // Persisted player progress
    this.highScore = 0;
    this.totalCoins = 0;
    this.upgrades = {
      [POWERUP_TYPES.MAGNET]: 0,
      [POWERUP_TYPES.CLOUD_BOOTS]: 0,
      [POWERUP_TYPES.BUBBLE_SHIELD]: 0,
    };
    this.muted = false;
    this.musicMuted = false;

    // Reusable event payload objects to keep the hot update loop zero-GC
    this._coinPayload = { x: 0, y: 0, z: 0, combo: 0, totalRunCoins: 0 };
    this._powerupExpiredPayload = { type: '' };
    this._speedTierPayload = { tier: 0, speed: BASE_SPEED, distance: 0 };

    this.load();
  }

  /**
   * Safely load persisted progression from localStorage.
   */
  load() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;

      if (Number.isFinite(parsed.highScore) && parsed.highScore >= 0) {
        this.highScore = Math.floor(parsed.highScore);
      }
      if (Number.isFinite(parsed.totalCoins) && parsed.totalCoins >= 0) {
        this.totalCoins = Math.floor(parsed.totalCoins);
      }
      if (parsed.upgrades && typeof parsed.upgrades === 'object') {
        for (let i = 0; i < POWERUP_KEYS.length; i++) {
          const key = POWERUP_KEYS[i];
          const maxLevel = UPGRADES[key].maxLevel;
          const val = Number(parsed.upgrades[key]);
          if (Number.isFinite(val)) {
            this.upgrades[key] = Math.max(0, Math.min(maxLevel, Math.floor(val)));
          }
        }
      }
      if (typeof parsed.muted === 'boolean') {
        this.muted = parsed.muted;
      }
      if (typeof parsed.musicMuted === 'boolean') {
        this.musicMuted = parsed.musicMuted;
      }
    } catch {
      // Ignore storage access errors (private mode / quota restrictions)
    }
  }

  /**
   * Safely persist progression to localStorage.
   */
  save() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const data = {
        highScore: this.highScore,
        totalCoins: this.totalCoins,
        upgrades: {
          [POWERUP_TYPES.MAGNET]: this.upgrades[POWERUP_TYPES.MAGNET],
          [POWERUP_TYPES.CLOUD_BOOTS]: this.upgrades[POWERUP_TYPES.CLOUD_BOOTS],
          [POWERUP_TYPES.BUBBLE_SHIELD]: this.upgrades[POWERUP_TYPES.BUBBLE_SHIELD],
        },
        muted: this.muted,
        musicMuted: this.musicMuted,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore storage write errors
    }
  }

  /**
   * Reset all per-run values and transition to PLAYING.
   */
  startRun() {
    const prevPhase = this.phase;
    this.distance = 0;
    this.score = 0;
    this.runCoins = 0;
    this.speed = BASE_SPEED;
    this.speedTier = 0;
    this.coinCombo = 0;
    this.coinComboTimer = 0;
    this.isNewBest = false;
    this._runBanked = false;
    this.pauseReason = null;

    for (let i = 0; i < POWERUP_KEYS.length; i++) {
      const slot = this.activePowerups[POWERUP_KEYS[i]];
      slot.active = false;
      slot.remaining = 0;
      slot.duration = 0;
    }

    this.phase = PHASES.PLAYING;
    this.bus.emit(EVENTS.STATE_CHANGED, { phase: this.phase, prevPhase });
    this.bus.emit(EVENTS.GAME_START, { speed: this.speed });
  }

  /**
   * Pause the active run.
   * @param {string} [reason='user']
   */
  pauseRun(reason = 'user') {
    if (this.phase !== PHASES.PLAYING) return;
    const prevPhase = this.phase;
    this.phase = PHASES.PAUSED;
    this.pauseReason = reason;
    this.bus.emit(EVENTS.STATE_CHANGED, { phase: this.phase, prevPhase });
    this.bus.emit(EVENTS.GAME_PAUSE, { reason });
  }

  /**
   * Resume a paused run.
   */
  resumeRun() {
    if (this.phase !== PHASES.PAUSED) return;
    const prevPhase = this.phase;
    this.phase = PHASES.PLAYING;
    this.pauseReason = null;
    this.bus.emit(EVENTS.STATE_CHANGED, { phase: this.phase, prevPhase });
    this.bus.emit(EVENTS.GAME_RESUME, {});
  }

  /**
   * End the active run, bank run coins, update high score, persist, and emit GAME_OVER.
   */
  endRun() {
    if (this.phase !== PHASES.PLAYING) return;
    const prevPhase = this.phase;
    this.phase = PHASES.GAMEOVER;

    if (!this._runBanked) {
      this.totalCoins += this.runCoins;
      this._runBanked = true;
    }

    if (this.score > this.highScore) {
      this.highScore = this.score;
      this.isNewBest = true;
    } else {
      this.isNewBest = false;
    }

    for (let i = 0; i < POWERUP_KEYS.length; i++) {
      const slot = this.activePowerups[POWERUP_KEYS[i]];
      slot.active = false;
      slot.remaining = 0;
    }

    this.save();

    this.bus.emit(EVENTS.STATE_CHANGED, { phase: this.phase, prevPhase });
    this.bus.emit(EVENTS.GAME_OVER, {
      score: this.score,
      distance: Math.floor(this.distance),
      runCoins: this.runCoins,
      totalCoins: this.totalCoins,
      highScore: this.highScore,
      isNewBest: this.isNewBest,
    });
  }

  /**
   * Return to the title screen cleanly.
   */
  returnToMenu() {
    const prevPhase = this.phase;
    this.phase = PHASES.MENU;
    this.pauseReason = null;
    this.distance = 0;
    this.score = 0;
    this.runCoins = 0;
    this.speed = BASE_SPEED;
    this.speedTier = 0;
    this.coinCombo = 0;
    this.coinComboTimer = 0;

    for (let i = 0; i < POWERUP_KEYS.length; i++) {
      const slot = this.activePowerups[POWERUP_KEYS[i]];
      slot.active = false;
      slot.remaining = 0;
      slot.duration = 0;
    }

    this.bus.emit(EVENTS.GAME_RESET, {});
    this.bus.emit(EVENTS.STATE_CHANGED, { phase: this.phase, prevPhase });
  }

  /**
   * Per-frame update during PLAYING phase (zero heap allocations).
   * @param {number} dt Clamped delta time in seconds
   */
  update(dt) {
    if (this.phase !== PHASES.PLAYING) return;

    // Speed ramp & distance
    if (this.speed < MAX_SPEED) {
      this.speed = Math.min(MAX_SPEED, this.speed + SPEED_ACCEL_PER_SEC * dt);
    }
    this.distance += this.speed * dt;
    this.score = Math.floor(
      this.distance * DISTANCE_SCORE_MULT + this.runCoins * COIN_SCORE_VALUE
    );

    // Speed tier milestone detection
    const nextTier = Math.floor(this.distance / SPEED_TIER_STEP);
    if (nextTier > this.speedTier) {
      this.speedTier = nextTier;
      this._speedTierPayload.tier = nextTier;
      this._speedTierPayload.speed = this.speed;
      this._speedTierPayload.distance = this.distance;
      this.bus.emit(EVENTS.SPEED_TIER_UP, this._speedTierPayload);
    }

    // Coin combo decay
    if (this.coinComboTimer > 0) {
      this.coinComboTimer -= dt;
      if (this.coinComboTimer <= 0) {
        this.coinComboTimer = 0;
        this.coinCombo = 0;
      }
    }

    // Active power-up countdowns
    for (let i = 0; i < POWERUP_KEYS.length; i++) {
      const key = POWERUP_KEYS[i];
      const slot = this.activePowerups[key];
      if (slot.active) {
        slot.remaining -= dt;
        if (slot.remaining <= 0) {
          slot.active = false;
          slot.remaining = 0;
          this._powerupExpiredPayload.type = key;
          this.bus.emit(EVENTS.POWERUP_EXPIRED, this._powerupExpiredPayload);
        }
      }
    }
  }

  /**
   * Record a collected Golden Star Coin.
   * @param {number} x
   * @param {number} y
   * @param {number} z
   */
  addCoin(x = 0, y = 0, z = 0) {
    if (this.phase !== PHASES.PLAYING) return;
    this.runCoins += 1;
    this.coinCombo += 1;
    this.coinComboTimer = COIN_COMBO_WINDOW;
    this.score = Math.floor(
      this.distance * DISTANCE_SCORE_MULT + this.runCoins * COIN_SCORE_VALUE
    );

    this._coinPayload.x = x;
    this._coinPayload.y = y;
    this._coinPayload.z = z;
    this._coinPayload.combo = this.coinCombo;
    this._coinPayload.totalRunCoins = this.runCoins;
    this.bus.emit(EVENTS.COIN_COLLECTED, this._coinPayload);
  }

  /**
   * Compute upgraded duration in seconds for a power-up type.
   * @param {string} type
   * @returns {number}
   */
  getPowerupDuration(type) {
    const def = UPGRADES[type];
    if (!def) return 8.0;
    const lvl = this.upgrades[type] || 0;
    return def.baseDuration + lvl * def.bonusPerLevel;
  }

  /**
   * Activate or refresh a cozy power-up.
   * @param {string} type
   * @param {number} [x=0]
   * @param {number} [y=1]
   * @param {number} [z=0]
   */
  activatePowerup(type, x = 0, y = 1, z = 0) {
    const slot = this.activePowerups[type];
    if (!slot) return;
    const duration = this.getPowerupDuration(type);
    slot.active = true;
    slot.duration = duration;
    slot.remaining = duration;
    this.bus.emit(EVENTS.POWERUP_ACTIVATED, { type, duration, x, y, z });
  }

  /**
   * Consume active Bubble Shield to absorb one fatal bump.
   * @param {number} [x=0]
   * @param {number} [y=1]
   * @param {number} [z=0]
   * @returns {boolean} true if shield absorbed the hit
   */
  consumeShield(x = 0, y = 1, z = 0) {
    const slot = this.activePowerups[POWERUP_TYPES.BUBBLE_SHIELD];
    if (!slot || !slot.active) return false;
    slot.active = false;
    slot.remaining = 0;
    this.bus.emit(EVENTS.SHIELD_BROKEN, { x, y, z });
    this._powerupExpiredPayload.type = POWERUP_TYPES.BUBBLE_SHIELD;
    this.bus.emit(EVENTS.POWERUP_EXPIRED, this._powerupExpiredPayload);
    return true;
  }

  /**
   * Check whether a power-up is currently active.
   * @param {string} type
   * @returns {boolean}
   */
  isPowerupActive(type) {
    const slot = this.activePowerups[type];
    return Boolean(slot && slot.active && slot.remaining > 0);
  }

  /**
   * Return the coin cost for the next upgrade level, or null if maxed.
   * @param {string} type
   * @returns {number|null}
   */
  getUpgradeCost(type) {
    const def = UPGRADES[type];
    if (!def) return null;
    const lvl = this.upgrades[type] || 0;
    if (lvl >= def.maxLevel) return null;
    return def.costs[lvl] ?? null;
  }

  /**
   * Check whether the player has enough banked coins for an upgrade.
   * @param {string} type
   * @returns {boolean}
   */
  canPurchaseUpgrade(type) {
    const cost = this.getUpgradeCost(type);
    return cost !== null && this.totalCoins >= cost;
  }

  /**
   * Spend banked coins to upgrade a power-up duration.
   * @param {string} type
   * @returns {boolean}
   */
  purchaseUpgrade(type) {
    const cost = this.getUpgradeCost(type);
    if (cost === null || this.totalCoins < cost) return false;

    this.totalCoins -= cost;
    this.upgrades[type] += 1;
    this.save();

    this.bus.emit(EVENTS.UPGRADE_PURCHASED, {
      id: type,
      level: this.upgrades[type],
      cost,
      remainingCoins: this.totalCoins,
      newDuration: this.getPowerupDuration(type),
    });
    return true;
  }

  /**
   * Toggle master mute (persisted).
   * @returns {boolean} new muted value
   */
  toggleMute() {
    this.muted = !this.muted;
    this.save();
    this.bus.emit(EVENTS.AUDIO_TOGGLED, {
      muted: this.muted,
      musicMuted: this.musicMuted,
    });
    return this.muted;
  }

  /**
   * Toggle background lo-fi marimba music loop (persisted).
   * @returns {boolean} new musicMuted value
   */
  toggleMusic() {
    this.musicMuted = !this.musicMuted;
    this.save();
    this.bus.emit(EVENTS.AUDIO_TOGGLED, {
      muted: this.muted,
      musicMuted: this.musicMuted,
    });
    return this.musicMuted;
  }
}

export const gameState = new GameState(defaultEventBus);
export default gameState;
