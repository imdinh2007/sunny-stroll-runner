/**
 * Sunny Stroll — Frozen Pub-Sub EventBus Contract
 * Decouples World, Player, Spawner, UI, Audio, and VFX subsystems.
 */

export const EVENTS = Object.freeze({
  // Lifecycle
  GAME_START: 'GAME_START',
  GAME_PAUSE: 'GAME_PAUSE',
  GAME_RESUME: 'GAME_RESUME',
  GAME_OVER: 'GAME_OVER',
  GAME_RESET: 'GAME_RESET',
  STATE_CHANGED: 'STATE_CHANGED',

  // Player Actions & Feedback
  LANE_CHANGED: 'LANE_CHANGED',
  PLAYER_JUMP: 'PLAYER_JUMP',
  PLAYER_LAND: 'PLAYER_LAND',
  PLAYER_ROLL: 'PLAYER_ROLL',
  PLAYER_STUMBLE: 'PLAYER_STUMBLE',
  PLAYER_FOOTSTEP: 'PLAYER_FOOTSTEP',

  // Collectibles, Power-Ups & Progression
  COIN_COLLECTED: 'COIN_COLLECTED',
  POWERUP_ACTIVATED: 'POWERUP_ACTIVATED',
  POWERUP_EXPIRED: 'POWERUP_EXPIRED',
  SHIELD_BROKEN: 'SHIELD_BROKEN',
  SPEED_TIER_UP: 'SPEED_TIER_UP',
  UPGRADE_PURCHASED: 'UPGRADE_PURCHASED',

  // Settings
  AUDIO_TOGGLED: 'AUDIO_TOGGLED',
});

export class EventBus {
  constructor() {
    /** @type {Map<string, Array<Function>>} */
    this._listeners = new Map();
  }

  /**
   * Subscribe to an event.
   * @param {string} eventName
   * @param {(payload?: any) => void} handler
   * @returns {() => void} unsubscribe callback
   */
  on(eventName, handler) {
    if (typeof handler !== 'function') return () => {};
    let list = this._listeners.get(eventName);
    if (!list) {
      list = [];
      this._listeners.set(eventName, list);
    }
    if (!list.includes(handler)) {
      list.push(handler);
    }
    return () => this.off(eventName, handler);
  }

  /**
   * Subscribe to an event for a single emission.
   * @param {string} eventName
   * @param {(payload?: any) => void} handler
   * @returns {() => void}
   */
  once(eventName, handler) {
    const wrapper = (payload) => {
      this.off(eventName, wrapper);
      handler(payload);
    };
    return this.on(eventName, wrapper);
  }

  /**
   * Unsubscribe a handler from an event.
   * @param {string} eventName
   * @param {Function} handler
   */
  off(eventName, handler) {
    const list = this._listeners.get(eventName);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx !== -1) {
      list.splice(idx, 1);
    }
  }

  /**
   * Emit an event synchronously to all current listeners.
   * Iterates index-wise without allocating a copy in the hot path unless removed.
   * @param {string} eventName
   * @param {any} [payload]
   */
  emit(eventName, payload) {
    const list = this._listeners.get(eventName);
    if (!list || list.length === 0) return;
    for (let i = 0; i < list.length; i++) {
      const fn = list[i];
      if (fn) {
        fn(payload);
      }
    }
  }

  /**
   * Remove all listeners (or all for a single event).
   * @param {string} [eventName]
   */
  clear(eventName) {
    if (eventName) {
      this._listeners.delete(eventName);
    } else {
      this._listeners.clear();
    }
  }
}

export const eventBus = new EventBus();
export default eventBus;
