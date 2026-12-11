/**
 * Sunny Stroll — Cozy Mobile-First UIManager
 * Renders and manages the Title Screen, In-Game HUD (with zero-allocation updates
 * and SVG circular power-up countdown rings), Cozy Upgrades Drawer, Pause Modal,
 * and Game Over Modal using native <dialog> elements and WCAG AA accessibility.
 */

import './ui.css';
import { ICON_INDEX, POWERUP_TYPES, UPGRADES } from '../core/Config.js';
import { EVENTS } from '../core/EventBus.js';
import { PHASES } from '../core/GameState.js';

const POWERUP_ORDER = Object.freeze([
  POWERUP_TYPES.MAGNET,
  POWERUP_TYPES.CLOUD_BOOTS,
  POWERUP_TYPES.BUBBLE_SHIELD,
]);

const RING_RADIUS = 24;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const EXPIRING_THRESHOLD_SEC = 2.5;
const TOAST_DURATION_SEC = 2.5;

const SPEED_TIER_MESSAGES = Object.freeze([
  'Breezy Pace! Speed Up',
  'Sunny Stride! Speed Up',
  'Coastal Dash! Speed Up',
  'Golden Breeze! Speed Up',
]);

// Cozy rounded inline SVG icons (decorative — parent buttons provide accessible names)
const SVG_ICONS = Object.freeze({
  soundOn: `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.8a9 9 0 0 1 0 12.4"/></svg>`,
  soundOff: `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H3v6h3l5 4V5z"/><line x1="21" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="21" y2="15"/></svg>`,
  musicOn: `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l11-2v12"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>`,
  musicOff: `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l11-2v9"/><circle cx="6" cy="18" r="3"/><line x1="3" y1="3" x2="21" y2="21"/></svg>`,
  pause: `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4.4" height="15" rx="2.2"/><rect x="13.6" y="4.5" width="4.4" height="15" rx="2.2"/></svg>`,
  play: `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M7.5 5.4c0-1.2 1.3-1.9 2.3-1.3l9.4 6.6c.9.6.9 2 0 2.6l-9.4 6.6c-1 .7-2.3-.1-2.3-1.3V5.4z"/></svg>`,
  close: `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>`,
  sparkles: `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l2.1 5.9 5.9 2.1-5.9 2.1L12 18.5l-2.1-5.9L4 10.5l5.9-2.1L12 2.5z"/><path d="M19 15l1 2.7 2.7 1-2.7 1L19 22.4l-1-2.7-2.7-1 2.7-1L19 15z"/></svg>`,
  restart: `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`,
  home: `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9"/></svg>`,
  bag: `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8h12l1 12H5L6 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>`,
});

// Lazy discrete-display transition feature probe (Modern Web Guidance)
let cachedDisplayTransitionSupport;
function canTransitionDisplay() {
  if (cachedDisplayTransitionSupport !== undefined) return cachedDisplayTransitionSupport;
  if (
    typeof window === 'undefined' ||
    !window.CSS?.supports?.('transition-behavior', 'allow-discrete') ||
    !document.body
  ) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  cachedDisplayTransitionSupport = getComputedStyle(probe).display === 'block';
  probe.remove();
  return cachedDisplayTransitionSupport;
}

function supportsTopLayerExit() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.CSS?.supports?.('overlay', 'auto')) &&
    canTransitionDisplay()
  );
}

function formatInt(n) {
  return Math.floor(Math.max(0, Number(n) || 0)).toLocaleString('en-US');
}

function formatDuration(sec) {
  return `${Number(sec).toFixed(1)}s`;
}

export class UIManager {
  /**
   * @param {HTMLElement} rootEl
   * @param {import('../core/AssetLoader.js').AssetLoader} assetLoader
   * @param {import('../core/GameState.js').GameState} gameState
   * @param {import('../core/EventBus.js').EventBus} eventBus
   * @param {{
   *   onStart?: () => void,
   *   onPause?: () => void,
   *   onResume?: () => void,
   *   onRestart?: () => void,
   *   onMenu?: () => void,
   *   onUserGesture?: () => void,
   *   onUiTap?: () => void
   * }} [callbacks]
   */
  constructor(rootEl, assetLoader, gameState, eventBus, callbacks = {}) {
    this.rootEl = rootEl;
    this.assetLoader = assetLoader;
    this.gameState = gameState;
    this.eventBus = eventBus;
    this.callbacks = callbacks || {};

    this._initialized = false;
    this._unsubs = [];
    this._domCleanups = [];

    // Cached integer HUD metrics for zero-allocation update(dt)
    this._lastScore = -1;
    this._lastDistance = -1;
    this._lastRunCoins = -1;

    // Pre-allocated power-up UI state to avoid allocations in update(dt)
    this._powerupSlots = {
      [POWERUP_TYPES.MAGNET]: {
        el: null,
        circleEl: null,
        secsEl: null,
        active: false,
        secsText: '',
        expiring: false,
        lastOffset: -1,
      },
      [POWERUP_TYPES.CLOUD_BOOTS]: {
        el: null,
        circleEl: null,
        secsEl: null,
        active: false,
        secsText: '',
        expiring: false,
        lastOffset: -1,
      },
      [POWERUP_TYPES.BUBBLE_SHIELD]: {
        el: null,
        circleEl: null,
        secsEl: null,
        active: false,
        secsText: '',
        expiring: false,
        lastOffset: -1,
      },
    };

    // Upgrade card DOM cache
    this._upgradeCards = {};

    // Timers
    this._toastTimer = 0;
    this._toastVisible = false;
    this._coinPopTimer = null;
    this._drawerCoinPopTimer = null;
    this._cardPopTimers = new Map();
    this._srClearTimer = null;
    this._upgradesSrTimer = null;

    // DOM refs populated during init()
    this._srAnnouncer = null;
    this._upgradesSrStatus = null;
    this._titleLayer = null;
    this._hudLayer = null;
    this._toastEl = null;
    this._toastTextEl = null;

    this._upgradesDialog = null;
    this._pauseDialog = null;
    this._gameoverDialog = null;
  }

  /**
   * Build UI shell, bind DOM & EventBus listeners, and sync initial game phase.
   */
  init() {
    if (this._initialized || !this.rootEl) return;
    this._initialized = true;

    this._srAnnouncer = document.getElementById('sr-announcer');
    this._renderShell();
    this._cacheElements();
    this._bindDomEvents();
    this._bindEventBus();

    this._syncAudioControls();
    this._refreshMenuStats();
    this._refreshUpgradeCards();
    this._syncPhase(this.gameState.phase);
  }

  /**
   * Per-frame update (zero DOM reconstruction, zero heap allocations).
   * @param {number} dt Delta time in seconds
   */
  update(dt) {
    if (!this._initialized) return;

    // Toast auto-hide countdown
    if (this._toastVisible && this._toastTimer > 0) {
      this._toastTimer -= dt;
      if (this._toastTimer <= 0) {
        this._toastTimer = 0;
        this._toastVisible = false;
        if (this._toastEl) {
          this._toastEl.classList.remove('is-visible');
        }
      }
    }

    if (this.gameState.phase !== PHASES.PLAYING) return;

    // Update score, distance, and coins ONLY when integer values change
    const score = Math.floor(this.gameState.score);
    if (score !== this._lastScore) {
      this._lastScore = score;
      if (this._hudScoreEl) {
        this._hudScoreEl.textContent = formatInt(score);
      }
    }

    const dist = Math.floor(this.gameState.distance);
    if (dist !== this._lastDistance) {
      this._lastDistance = dist;
      if (this._hudDistanceEl) {
        this._hudDistanceEl.textContent = `${formatInt(dist)}m`;
      }
    }

    const coins = Math.floor(this.gameState.runCoins);
    if (coins !== this._lastRunCoins) {
      this._lastRunCoins = coins;
      if (this._hudCoinsValEl) {
        this._hudCoinsValEl.textContent = formatInt(coins);
      }
    }

    // Update active power-up circular countdown rings without DOM reconstruction
    for (let i = 0; i < POWERUP_ORDER.length; i++) {
      const key = POWERUP_ORDER[i];
      const stateSlot = this.gameState.activePowerups[key];
      const uiSlot = this._powerupSlots[key];
      if (!uiSlot || !uiSlot.el) continue;

      const isActive = Boolean(stateSlot && stateSlot.active && stateSlot.remaining > 0);
      if (isActive !== uiSlot.active) {
        uiSlot.active = isActive;
        uiSlot.el.hidden = !isActive;
        if (!isActive) {
          uiSlot.expiring = false;
          uiSlot.el.classList.remove('is-expiring');
          uiSlot.secsText = '';
          uiSlot.lastOffset = -1;
        }
      }

      if (!isActive) continue;

      const duration = stateSlot.duration > 0.01 ? stateSlot.duration : 1;
      const remaining = stateSlot.remaining > 0 ? stateSlot.remaining : 0;
      const ratio = remaining < duration ? remaining / duration : 1;
      const offset = Math.round(RING_CIRCUMFERENCE * (1 - ratio) * 10) / 10;

      if (offset !== uiSlot.lastOffset) {
        uiSlot.lastOffset = offset;
        uiSlot.circleEl.style.strokeDashoffset = `${offset}`;
      }

      const secsText =
        remaining < EXPIRING_THRESHOLD_SEC
          ? `${remaining.toFixed(1)}s`
          : `${Math.ceil(remaining)}s`;
      if (secsText !== uiSlot.secsText) {
        uiSlot.secsText = secsText;
        uiSlot.secsEl.textContent = secsText;
      }

      const isExpiring = remaining < EXPIRING_THRESHOLD_SEC;
      if (isExpiring !== uiSlot.expiring) {
        uiSlot.expiring = isExpiring;
        uiSlot.el.classList.toggle('is-expiring', isExpiring);
      }
    }
  }

  /**
   * Open the Cozy Upgrades Drawer as a native modal <dialog>.
   */
  openUpgradesDrawer() {
    if (!this._upgradesDialog) return;
    this._refreshUpgradeCards();
    this._upgradesDialog.removeAttribute('data-closing');
    if (!this._upgradesDialog.open) {
      this._upgradesDialog.showModal();
    }
  }

  /**
   * Close the Cozy Upgrades Drawer cleanly.
   * @param {boolean} [immediate=false]
   */
  closeUpgradesDrawer(immediate = false) {
    if (!this._upgradesDialog || !this._upgradesDialog.open) return;
    if (immediate) {
      this._upgradesDialog.removeAttribute('data-closing');
      this._upgradesDialog.close('close');
    } else {
      this._closeDialog(this._upgradesDialog, 'close');
    }
  }

  /**
   * Returns true if any native modal <dialog> is currently open.
   * Useful so global keyboard shortcuts do not conflict with modal interaction.
   * @returns {boolean}
   */
  isModalOpen() {
    return Boolean(
      (this._upgradesDialog?.open && !this._upgradesDialog.hasAttribute('data-closing')) ||
        (this._pauseDialog?.open && !this._pauseDialog.hasAttribute('data-closing')) ||
        (this._gameoverDialog?.open && !this._gameoverDialog.hasAttribute('data-closing'))
    );
  }

  /**
   * Tear down all listeners, timers, dialogs, and rendered DOM.
   */
  destroy() {
    if (!this._initialized) return;
    this._initialized = false;

    for (let i = 0; i < this._unsubs.length; i++) {
      this._unsubs[i]();
    }
    this._unsubs.length = 0;

    for (let i = 0; i < this._domCleanups.length; i++) {
      this._domCleanups[i]();
    }
    this._domCleanups.length = 0;

    if (this._coinPopTimer) clearTimeout(this._coinPopTimer);
    if (this._drawerCoinPopTimer) clearTimeout(this._drawerCoinPopTimer);
    if (this._srClearTimer) clearTimeout(this._srClearTimer);
    if (this._upgradesSrTimer) clearTimeout(this._upgradesSrTimer);
    for (const timer of this._cardPopTimers.values()) {
      clearTimeout(timer);
    }
    this._cardPopTimers.clear();

    if (this._upgradesDialog?.open) this._upgradesDialog.close();
    if (this._pauseDialog?.open) this._pauseDialog.close();
    if (this._gameoverDialog?.open) this._gameoverDialog.close();

    if (this.rootEl) {
      this.rootEl.innerHTML = '';
    }
  }

  /* ------------------------------------------------------------------------
     Shell Rendering
     ------------------------------------------------------------------------ */

  _renderShell() {
    const titleLogoUrl = this.assetLoader?.getTitleLogoUrl?.() || '';
    const coinIconUrl = this.assetLoader?.getIconDataUrl?.(ICON_INDEX.COIN) || '';

    const powerupSlotsMarkup = POWERUP_ORDER.map((type) => {
      const def = UPGRADES[type];
      const iconUrl = this.assetLoader?.getIconDataUrl?.(def.iconIndex) || '';
      return `
        <div
          class="ss-powerup-badge"
          data-powerup-slot="${type}"
          style="--ring-accent: ${def.accentColor};"
          hidden
        >
          <div class="ss-powerup-ring-wrap">
            <svg class="ss-powerup-ring-svg" viewBox="0 0 56 56" aria-hidden="true">
              <circle class="ss-ring-track" cx="28" cy="28" r="${RING_RADIUS}" />
              <circle
                class="ss-ring-progress"
                data-ring-circle
                cx="28"
                cy="28"
                r="${RING_RADIUS}"
                stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
                stroke-dashoffset="0"
              />
            </svg>
            <img class="ss-powerup-icon" src="${iconUrl}" alt="" draggable="false" />
          </div>
          <div class="ss-powerup-meta">
            <span class="ss-powerup-name">${def.shortName}</span>
            <span class="ss-powerup-secs" data-ring-secs>0s</span>
          </div>
        </div>
      `;
    }).join('');

    const upgradeCardsMarkup = POWERUP_ORDER.map((type) => {
      const def = UPGRADES[type];
      const iconUrl = this.assetLoader?.getIconDataUrl?.(def.iconIndex) || '';
      const pipsMarkup = Array.from({ length: def.maxLevel }, (_, idx) => {
        return `<span class="ss-pip" data-pip="${idx}" aria-hidden="true"></span>`;
      }).join('');

      return `
        <li
          class="ss-upgrade-card"
          data-upgrade-card="${type}"
          style="--card-accent: ${def.accentColor};"
        >
          <div class="ss-upgrade-top">
            <div class="ss-upgrade-medallion">
              <img src="${iconUrl}" alt="" draggable="false" />
            </div>
            <div class="ss-upgrade-info">
              <div class="ss-upgrade-title-row">
                <h2 class="ss-upgrade-name">${def.name}</h2>
                <span class="ss-upgrade-lvl" data-upgrade-lvl>Lv 0/${def.maxLevel}</span>
              </div>
              <p class="ss-upgrade-desc">${def.description}</p>
              <span class="ss-upgrade-duration" data-upgrade-duration>
                ${formatDuration(def.baseDuration)} → ${formatDuration(def.baseDuration + def.bonusPerLevel)}
              </span>
            </div>
          </div>
          <div class="ss-upgrade-bottom">
            <div class="ss-pips" data-upgrade-pips>
              ${pipsMarkup}
              <span class="visually-hidden" data-upgrade-pips-sr>Level 0 of ${def.maxLevel}</span>
            </div>
            <button
              type="button"
              class="ss-btn ss-btn--gold ss-upgrade-btn"
              data-upgrade-buy="${type}"
            >
              <span data-upgrade-btn-label>Upgrade</span>
              <span class="visually-hidden">${def.name}</span>
              <span class="ss-btn-cost" data-upgrade-cost-wrap>
                <img class="ss-coin-img ss-coin-img--sm" src="${coinIconUrl}" alt="" draggable="false" />
                <span data-upgrade-cost>0</span>
              </span>
            </button>
          </div>
        </li>
      `;
    }).join('');

    this.rootEl.innerHTML = `
      <!-- Title Screen Overlay (MENU) -->
      <section id="title-screen" class="ss-layer ss-title-screen" aria-label="Sunny Stroll title screen">
        <div class="ss-top-bar">
          <div class="ss-pill ss-menu-stats-pill" aria-label="Player progress">
            <span class="ss-menu-stat">
              <span class="ss-menu-stat__label">Best</span>
              <span id="menu-high-score" class="ss-menu-stat__value">0</span>
            </span>
            <span class="ss-menu-stat-divider" aria-hidden="true"></span>
            <span class="ss-menu-stat">
              <img class="ss-coin-img" src="${coinIconUrl}" alt="" draggable="false" />
              <span class="visually-hidden">Banked coins</span>
              <span id="menu-total-coins" class="ss-menu-stat__value">0</span>
            </span>
          </div>

          <div class="ss-top-actions">
            <button
              type="button"
              id="btn-menu-mute"
              class="ss-btn ss-icon-btn"
              aria-label="Mute sound"
              aria-pressed="false"
            >${SVG_ICONS.soundOn}</button>
            <button
              type="button"
              id="btn-menu-music"
              class="ss-btn ss-icon-btn"
              aria-label="Marimba music"
              aria-pressed="true"
            >${SVG_ICONS.musicOn}</button>
          </div>
        </div>

        <div class="ss-title-hero">
          <img
            id="title-logo-img"
            class="ss-title-logo"
            src="${titleLogoUrl}"
            alt="Sunny Stroll"
            draggable="false"
          />
        </div>

        <div class="ss-title-footer">
          <div class="ss-title-cta-group">
            <button type="button" id="btn-start-play" class="ss-btn ss-btn--mint ss-btn--hero">
              ${SVG_ICONS.play}
              <span>Start Stroll</span>
            </button>
            <button type="button" id="btn-open-upgrades" class="ss-btn ss-btn--cream">
              ${SVG_ICONS.bag}
              <span>Cozy Upgrades</span>
              <span id="menu-upgrade-dot" class="ss-upgrade-dot" hidden aria-hidden="true"></span>
            </button>
          </div>

          <p class="ss-controls-guide">
            Swipe to Dodge, Jump &amp; Roll &bull; Keys: Arrows / WASD / Space
          </p>
        </div>
      </section>

      <!-- In-Game HUD (PLAYING) -->
      <section id="game-hud" class="ss-layer ss-hud" aria-label="Game status" hidden>
        <div class="ss-top-bar">
          <div class="ss-hud-stats">
            <div class="ss-hud-score-block">
              <span class="ss-hud-label">Score</span>
              <span id="hud-score" class="ss-hud-score">0</span>
            </div>
            <span class="ss-hud-divider" aria-hidden="true"></span>
            <div class="ss-hud-submetrics">
              <span id="hud-distance" class="ss-hud-distance">0m</span>
              <span id="hud-coins-wrap" class="ss-hud-coins">
                <img class="ss-coin-img ss-coin-img--sm" src="${coinIconUrl}" alt="" draggable="false" />
                <span class="visually-hidden">Run coins</span>
                <span id="hud-run-coins">0</span>
              </span>
            </div>
          </div>

          <div class="ss-top-actions">
            <button
              type="button"
              id="btn-hud-mute"
              class="ss-btn ss-icon-btn"
              aria-label="Mute sound"
              aria-pressed="false"
            >${SVG_ICONS.soundOn}</button>
            <button
              type="button"
              id="btn-hud-pause"
              class="ss-btn ss-icon-btn"
              aria-label="Pause game"
            >${SVG_ICONS.pause}</button>
          </div>
        </div>

        <div id="hud-toast" class="ss-toast" aria-hidden="true">
          ${SVG_ICONS.sparkles}
          <span id="hud-toast-text">Breezy Pace! Speed Up</span>
        </div>

        <div class="ss-powerup-stack" aria-label="Active power-ups">
          ${powerupSlotsMarkup}
        </div>
      </section>

      <!-- Cozy Upgrades Drawer (<dialog> opened via showModal, light-dismiss via closedby="any") -->
      <dialog
        id="upgrades-dialog"
        class="ss-dialog ss-drawer"
        closedby="any"
        aria-labelledby="upgrades-dialog-title"
      >
        <div class="ss-awning-trim ss-awning-trim--peach" aria-hidden="true"></div>
        <div class="ss-drawer-handle" aria-hidden="true"></div>
        <header class="ss-dialog-header">
          <div>
            <h1 id="upgrades-dialog-title" class="ss-dialog-title">Cozy Upgrades</h1>
            <p class="ss-dialog-subtitle">Extend your favorite stroll charms</p>
          </div>
          <div class="ss-drawer-header-right">
            <div id="drawer-coin-pill" class="ss-coin-pill" aria-label="Banked coins">
              <img class="ss-coin-img ss-coin-img--sm" src="${coinIconUrl}" alt="" draggable="false" />
              <span id="drawer-total-coins">0</span>
            </div>
            <button
              type="button"
              id="btn-close-upgrades"
              class="ss-btn ss-icon-btn"
              aria-label="Close cozy upgrades"
              autofocus
            >${SVG_ICONS.close}</button>
          </div>
        </header>
        <div class="ss-dialog-body">
          <ul class="ss-upgrade-list" role="list">
            ${upgradeCardsMarkup}
          </ul>
          <div id="upgrades-sr-status" class="visually-hidden" aria-live="polite" aria-atomic="true"></div>
        </div>
      </dialog>

      <!-- Pause Modal (<dialog> opened via showModal) -->
      <dialog
        id="pause-dialog"
        class="ss-dialog ss-modal"
        aria-labelledby="pause-dialog-title"
      >
        <div class="ss-awning-trim" aria-hidden="true"></div>
        <header class="ss-dialog-header ss-dialog-header--centered">
          <h1 id="pause-dialog-title" class="ss-dialog-title">Taking a Breather</h1>
          <p class="ss-dialog-subtitle">The coastal breeze will wait for you</p>
        </header>
        <div class="ss-dialog-body">
          <div class="ss-summary-grid">
            <div class="ss-stat-card">
              <span class="ss-stat-card__label">Score</span>
              <span id="pause-score" class="ss-stat-card__val">0</span>
            </div>
            <div class="ss-stat-card">
              <span class="ss-stat-card__label">Distance</span>
              <span id="pause-distance" class="ss-stat-card__val">0m</span>
            </div>
            <div class="ss-stat-card">
              <span class="ss-stat-card__label">Coins</span>
              <span class="ss-stat-card__val">
                <img class="ss-coin-img ss-coin-img--sm" src="${coinIconUrl}" alt="" draggable="false" />
                <span id="pause-coins">0</span>
              </span>
            </div>
          </div>

          <div class="ss-modal-actions">
            <button type="button" id="btn-resume" class="ss-btn ss-btn--mint ss-btn--hero" autofocus>
              ${SVG_ICONS.play}
              <span>Resume</span>
            </button>

            <div class="ss-toggle-row">
              <button
                type="button"
                id="btn-pause-sound"
                class="ss-btn ss-btn--cream ss-toggle-btn"
                aria-pressed="true"
              >
                <span class="ss-toggle-btn__left">
                  <span data-toggle-icon>${SVG_ICONS.soundOn}</span>
                  <span>Sound</span>
                </span>
                <span class="ss-toggle-pill" data-toggle-pill aria-hidden="true">On</span>
              </button>

              <button
                type="button"
                id="btn-pause-music"
                class="ss-btn ss-btn--cream ss-toggle-btn"
                aria-pressed="true"
              >
                <span class="ss-toggle-btn__left">
                  <span data-toggle-icon>${SVG_ICONS.musicOn}</span>
                  <span>Music</span>
                </span>
                <span class="ss-toggle-pill" data-toggle-pill aria-hidden="true">On</span>
              </button>
            </div>

            <button type="button" id="btn-pause-restart" class="ss-btn ss-btn--peach">
              ${SVG_ICONS.restart}
              <span>Restart Run</span>
            </button>

            <button type="button" id="btn-pause-menu" class="ss-btn ss-btn--cream">
              ${SVG_ICONS.home}
              <span>Back to Village</span>
            </button>
          </div>
        </div>
      </dialog>

      <!-- Game Over Modal (<dialog> opened via showModal) -->
      <dialog
        id="gameover-dialog"
        class="ss-dialog ss-modal ss-gameover"
        closedby="none"
        aria-labelledby="gameover-dialog-title"
      >
        <div class="ss-awning-trim ss-awning-trim--gold" aria-hidden="true"></div>
        <header class="ss-dialog-header ss-dialog-header--centered">
          <span id="gameover-new-best" class="ss-new-best-ribbon" hidden>
            ${SVG_ICONS.sparkles}
            <span>NEW BEST!</span>
          </span>
          <h1 id="gameover-dialog-title" class="ss-dialog-title">What a Lovely Stroll!</h1>
        </header>
        <div class="ss-dialog-body">
          <div class="ss-summary-grid ss-summary-grid--2x2">
            <div class="ss-stat-card">
              <span class="ss-stat-card__label">Score</span>
              <span id="gameover-score" class="ss-stat-card__val">0</span>
            </div>
            <div class="ss-stat-card ss-stat-card--gold">
              <span class="ss-stat-card__label">Best Score</span>
              <span id="gameover-best" class="ss-stat-card__val">0</span>
            </div>
            <div class="ss-stat-card">
              <span class="ss-stat-card__label">Distance</span>
              <span id="gameover-distance" class="ss-stat-card__val">0m</span>
            </div>
            <div class="ss-stat-card">
              <span class="ss-stat-card__label">Coins Found</span>
              <span class="ss-stat-card__val">
                <img class="ss-coin-img ss-coin-img--sm" src="${coinIconUrl}" alt="" draggable="false" />
                <span id="gameover-run-coins">+0</span>
              </span>
              <span id="gameover-banked-coins" class="ss-stat-card__sub">Banked: 0</span>
            </div>
          </div>

          <div class="ss-modal-actions">
            <button type="button" id="btn-play-again" class="ss-btn ss-btn--mint ss-btn--hero" autofocus>
              ${SVG_ICONS.play}
              <span>Play Again</span>
            </button>

            <button type="button" id="btn-gameover-upgrades" class="ss-btn ss-btn--peach">
              ${SVG_ICONS.bag}
              <span>Cozy Upgrades</span>
              <span id="gameover-upgrade-dot" class="ss-upgrade-dot" hidden aria-hidden="true"></span>
            </button>

            <button type="button" id="btn-gameover-menu" class="ss-btn ss-btn--cream">
              ${SVG_ICONS.home}
              <span>Title Screen</span>
            </button>
          </div>
        </div>
      </dialog>
    `;
  }

  _cacheElements() {
    const q = (sel) => this.rootEl.querySelector(sel);

    this._titleLayer = q('#title-screen');
    this._hudLayer = q('#game-hud');

    // Title screen refs
    this._menuHighScoreEl = q('#menu-high-score');
    this._menuTotalCoinsEl = q('#menu-total-coins');
    this._menuUpgradeDot = q('#menu-upgrade-dot');
    this._btnStartPlay = q('#btn-start-play');
    this._btnOpenUpgrades = q('#btn-open-upgrades');
    this._btnMenuMute = q('#btn-menu-mute');
    this._btnMenuMusic = q('#btn-menu-music');

    // HUD refs
    this._hudScoreEl = q('#hud-score');
    this._hudDistanceEl = q('#hud-distance');
    this._hudCoinsWrapEl = q('#hud-coins-wrap');
    this._hudCoinsValEl = q('#hud-run-coins');
    this._btnHudMute = q('#btn-hud-mute');
    this._btnHudPause = q('#btn-hud-pause');
    this._toastEl = q('#hud-toast');
    this._toastTextEl = q('#hud-toast-text');

    // Power-up countdown ring slots
    for (let i = 0; i < POWERUP_ORDER.length; i++) {
      const key = POWERUP_ORDER[i];
      const slotEl = q(`[data-powerup-slot="${key}"]`);
      if (slotEl) {
        this._powerupSlots[key].el = slotEl;
        this._powerupSlots[key].circleEl = slotEl.querySelector('[data-ring-circle]');
        this._powerupSlots[key].secsEl = slotEl.querySelector('[data-ring-secs]');
      }
    }

    // Upgrades drawer refs
    this._upgradesDialog = q('#upgrades-dialog');
    this._drawerCoinPillEl = q('#drawer-coin-pill');
    this._drawerTotalCoinsEl = q('#drawer-total-coins');
    this._btnCloseUpgrades = q('#btn-close-upgrades');
    this._upgradesSrStatus = q('#upgrades-sr-status');

    for (let i = 0; i < POWERUP_ORDER.length; i++) {
      const key = POWERUP_ORDER[i];
      const cardEl = q(`[data-upgrade-card="${key}"]`);
      if (cardEl) {
        this._upgradeCards[key] = {
          cardEl,
          lvlEl: cardEl.querySelector('[data-upgrade-lvl]'),
          durationEl: cardEl.querySelector('[data-upgrade-duration]'),
          pips: Array.from(cardEl.querySelectorAll('[data-pip]')),
          pipsSrEl: cardEl.querySelector('[data-upgrade-pips-sr]'),
          buyBtn: cardEl.querySelector(`[data-upgrade-buy="${key}"]`),
          btnLabelEl: cardEl.querySelector('[data-upgrade-btn-label]'),
          costWrapEl: cardEl.querySelector('[data-upgrade-cost-wrap]'),
          costEl: cardEl.querySelector('[data-upgrade-cost]'),
        };
      }
    }

    // Pause modal refs
    this._pauseDialog = q('#pause-dialog');
    this._pauseScoreEl = q('#pause-score');
    this._pauseDistanceEl = q('#pause-distance');
    this._pauseCoinsEl = q('#pause-coins');
    this._btnResume = q('#btn-resume');
    this._btnPauseSound = q('#btn-pause-sound');
    this._btnPauseMusic = q('#btn-pause-music');
    this._btnPauseRestart = q('#btn-pause-restart');
    this._btnPauseMenu = q('#btn-pause-menu');

    // Game Over modal refs
    this._gameoverDialog = q('#gameover-dialog');
    this._gameoverNewBestEl = q('#gameover-new-best');
    this._gameoverScoreEl = q('#gameover-score');
    this._gameoverBestEl = q('#gameover-best');
    this._gameoverDistanceEl = q('#gameover-distance');
    this._gameoverRunCoinsEl = q('#gameover-run-coins');
    this._gameoverBankedCoinsEl = q('#gameover-banked-coins');
    this._gameoverUpgradeDot = q('#gameover-upgrade-dot');
    this._btnPlayAgain = q('#btn-play-again');
    this._btnGameoverUpgrades = q('#btn-gameover-upgrades');
    this._btnGameoverMenu = q('#btn-gameover-menu');
  }

  /* ------------------------------------------------------------------------
     Event Binding
     ------------------------------------------------------------------------ */

  _addDomListener(target, type, handler, options) {
    if (!target) return;
    target.addEventListener(type, handler, options);
    this._domCleanups.push(() => target.removeEventListener(type, handler, options));
  }

  _bindDomEvents() {
    // Unlock audio on the earliest UI gesture
    this._addDomListener(
      this.rootEl,
      'pointerdown',
      () => {
        this._notifyUserGesture();
      },
      { passive: true }
    );

    // Title Screen buttons
    this._addDomListener(this._btnStartPlay, 'click', () => {
      this._notifyUserGesture();
      this._playTap();
      this._handleStart();
    });

    this._addDomListener(this._btnOpenUpgrades, 'click', () => {
      this._notifyUserGesture();
      this._playTap();
      this.openUpgradesDrawer();
    });

    this._addDomListener(this._btnMenuMute, 'click', () => {
      this._notifyUserGesture();
      this.gameState.toggleMute();
      if (!this.gameState.muted) this._playTap();
    });

    this._addDomListener(this._btnMenuMusic, 'click', () => {
      this._notifyUserGesture();
      this.gameState.toggleMusic();
      this._playTap();
    });

    // HUD buttons
    this._addDomListener(this._btnHudMute, 'click', () => {
      this._notifyUserGesture();
      this.gameState.toggleMute();
      if (!this.gameState.muted) this._playTap();
    });

    this._addDomListener(this._btnHudPause, 'click', () => {
      this._notifyUserGesture();
      this._playTap();
      this._handlePause();
    });

    // Cozy Upgrades Drawer controls & lifecycle
    this._addDomListener(this._btnCloseUpgrades, 'click', () => {
      this._notifyUserGesture();
      this._playTap();
      this.closeUpgradesDrawer();
    });

    for (let i = 0; i < POWERUP_ORDER.length; i++) {
      const key = POWERUP_ORDER[i];
      const buyBtn = this._upgradeCards[key]?.buyBtn;
      this._addDomListener(buyBtn, 'click', () => {
        this._notifyUserGesture();
        const purchased = this.gameState.purchaseUpgrade(key);
        if (purchased) {
          this._triggerUpgradeCardPop(key);
          this._triggerDrawerCoinPop();
        }
      });
    }

    // Native Escape / cancel handling for Upgrades Drawer
    this._addDomListener(this._upgradesDialog, 'cancel', (e) => {
      if (!supportsTopLayerExit()) {
        e.preventDefault();
        this.closeUpgradesDrawer();
      }
    });

    this._addDomListener(this._upgradesDialog, 'close', () => {
      if (this._upgradesDialog) {
        this._upgradesDialog.returnValue = '';
        this._upgradesDialog.removeAttribute('data-closing');
      }
      this._refreshMenuStats();
      this._refreshGameoverBanked();
    });

    // Light-dismiss outside-click fallback when browser lacks <dialog closedby="any">
    if (
      typeof HTMLDialogElement !== 'undefined' &&
      !('closedBy' in HTMLDialogElement.prototype) &&
      this._upgradesDialog
    ) {
      const isOutsideDialog = (e, dialog) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      this._addDomListener(this._upgradesDialog, 'pointerdown', (e) => {
        pressedOutside = isOutsideDialog(e, this._upgradesDialog);
      });
      this._addDomListener(this._upgradesDialog, 'pointerup', (e) => {
        if (pressedOutside && isOutsideDialog(e, this._upgradesDialog)) {
          this.closeUpgradesDrawer();
        }
        pressedOutside = false;
      });
    }

    // Pause Modal controls & Escape handling
    this._addDomListener(this._btnResume, 'click', () => {
      this._notifyUserGesture();
      this._playTap();
      if (this._pauseDialog?.open) {
        this._pauseDialog.close('resume');
      }
      this._handleResume();
    });

    this._addDomListener(this._btnPauseSound, 'click', () => {
      this._notifyUserGesture();
      this.gameState.toggleMute();
      if (!this.gameState.muted) this._playTap();
    });

    this._addDomListener(this._btnPauseMusic, 'click', () => {
      this._notifyUserGesture();
      this.gameState.toggleMusic();
      this._playTap();
    });

    this._addDomListener(this._btnPauseRestart, 'click', () => {
      this._notifyUserGesture();
      this._playTap();
      if (this._pauseDialog?.open) {
        this._pauseDialog.close('restart');
      }
      this._handleRestart();
    });

    this._addDomListener(this._btnPauseMenu, 'click', () => {
      this._notifyUserGesture();
      this._playTap();
      if (this._pauseDialog?.open) {
        this._pauseDialog.close('menu');
      }
      this._handleMenu();
    });

    // Pressing Escape in Pause resumes the run cleanly
    this._addDomListener(this._pauseDialog, 'close', () => {
      if (!this._pauseDialog) return;
      const val = this._pauseDialog.returnValue;
      this._pauseDialog.returnValue = '';
      this._pauseDialog.removeAttribute('data-closing');

      if (val === '' && this.gameState.phase === PHASES.PAUSED) {
        this._handleResume();
      }
    });

    // Game Over Modal controls
    this._addDomListener(this._btnPlayAgain, 'click', () => {
      this._notifyUserGesture();
      this._playTap();
      if (this._gameoverDialog?.open) {
        this._gameoverDialog.close('restart');
      }
      this._handleRestart();
    });

    this._addDomListener(this._btnGameoverUpgrades, 'click', () => {
      this._notifyUserGesture();
      this._playTap();
      this.openUpgradesDrawer();
    });

    this._addDomListener(this._btnGameoverMenu, 'click', () => {
      this._notifyUserGesture();
      this._playTap();
      if (this._gameoverDialog?.open) {
        this._gameoverDialog.close('menu');
      }
      this._handleMenu();
    });

    // Prevent accidental dismissal of Game Over into an empty screen
    this._addDomListener(this._gameoverDialog, 'cancel', (e) => {
      e.preventDefault();
    });

    this._addDomListener(this._gameoverDialog, 'close', () => {
      if (!this._gameoverDialog) return;
      const val = this._gameoverDialog.returnValue;
      this._gameoverDialog.returnValue = '';
      this._gameoverDialog.removeAttribute('data-closing');
      // Safety fallback if browser forced close on repeated Escape
      if (val === '' && this.gameState.phase === PHASES.GAMEOVER) {
        this._handleMenu();
      }
    });
  }

  _bindEventBus() {
    if (!this.eventBus) return;

    this._unsubs.push(
      this.eventBus.on(EVENTS.STATE_CHANGED, ({ phase }) => {
        this._syncPhase(phase);
      }),
      this.eventBus.on(EVENTS.GAME_OVER, (payload) => {
        this._populateGameoverModal(payload);
      }),
      this.eventBus.on(EVENTS.COIN_COLLECTED, () => {
        this._triggerHudCoinPop();
      }),
      this.eventBus.on(EVENTS.POWERUP_ACTIVATED, (payload) => {
        const def = payload?.type ? UPGRADES[payload.type] : null;
        if (def) {
          this._announce(`${def.name} active!`);
        }
      }),
      this.eventBus.on(EVENTS.SHIELD_BROKEN, () => {
        this._announce('Bubble Shield absorbed the bump!');
      }),
      this.eventBus.on(EVENTS.SPEED_TIER_UP, (payload) => {
        const tierIdx = Math.max(0, ((payload?.tier || 1) - 1) % SPEED_TIER_MESSAGES.length);
        const message = SPEED_TIER_MESSAGES[tierIdx];
        this._showToast(message);
        this._announce(message);
      }),
      this.eventBus.on(EVENTS.UPGRADE_PURCHASED, (payload) => {
        this._refreshUpgradeCards();
        this._refreshMenuStats();
        this._refreshGameoverBanked();
        const def = payload?.id ? UPGRADES[payload.id] : null;
        if (def) {
          const msg = `${def.name} upgraded to level ${payload.level}. Duration ${formatDuration(payload.newDuration)}.`;
          this._announceInUpgrades(msg);
        }
      }),
      this.eventBus.on(EVENTS.AUDIO_TOGGLED, () => {
        this._syncAudioControls();
      })
    );
  }

  /* ------------------------------------------------------------------------
     Phase Transitions & Dialog Helpers
     ------------------------------------------------------------------------ */

  _syncPhase(phase) {
    if (phase === PHASES.MENU) {
      this._closeModalImmediate(this._pauseDialog, 'external');
      this._closeModalImmediate(this._gameoverDialog, 'external');
      this._hideToast();
      this._resetHudCache();
      this._refreshMenuStats();
      if (this._hudLayer) this._hudLayer.hidden = true;
      if (this._titleLayer) this._titleLayer.hidden = false;
      return;
    }

    if (phase === PHASES.PLAYING) {
      this._closeModalImmediate(this._upgradesDialog, 'external');
      this._closeModalImmediate(this._pauseDialog, 'external');
      this._closeModalImmediate(this._gameoverDialog, 'external');
      if (this._titleLayer) this._titleLayer.hidden = true;
      if (this._hudLayer) this._hudLayer.hidden = false;
      this._syncHudImmediate();
      return;
    }

    if (phase === PHASES.PAUSED) {
      this._closeModalImmediate(this._upgradesDialog, 'external');
      this._closeModalImmediate(this._gameoverDialog, 'external');
      if (this._titleLayer) this._titleLayer.hidden = true;
      if (this._hudLayer) this._hudLayer.hidden = false;
      this._populatePauseModal();
      this._syncAudioControls();
      if (this._pauseDialog && !this._pauseDialog.open) {
        this._pauseDialog.removeAttribute('data-closing');
        this._pauseDialog.showModal();
      }
      return;
    }

    if (phase === PHASES.GAMEOVER) {
      this._closeModalImmediate(this._pauseDialog, 'external');
      this._hideToast();
      if (this._titleLayer) this._titleLayer.hidden = true;
      if (this._hudLayer) this._hudLayer.hidden = true;
      this._populateGameoverModal({
        score: this.gameState.score,
        distance: Math.floor(this.gameState.distance),
        runCoins: this.gameState.runCoins,
        totalCoins: this.gameState.totalCoins,
        highScore: this.gameState.highScore,
        isNewBest: this.gameState.isNewBest,
      });
      if (this._gameoverDialog && !this._gameoverDialog.open) {
        this._gameoverDialog.removeAttribute('data-closing');
        this._gameoverDialog.showModal();
      }
    }
  }

  async _closeDialog(dialog, returnValue = 'close') {
    if (!dialog || !dialog.open) return;

    if (!supportsTopLayerExit()) {
      dialog.setAttribute('data-closing', '');
      const animations = typeof dialog.getAnimations === 'function'
        ? dialog.getAnimations({ subtree: true })
        : [];
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise((resolve) => setTimeout(resolve, 400)),
        ]);
      }
      if (!dialog.hasAttribute('data-closing')) return;
      dialog.removeAttribute('data-closing');
    }

    if (dialog.open) {
      dialog.close(returnValue);
    }
  }

  _closeModalImmediate(dialog, returnValue = 'external') {
    if (!dialog || !dialog.open) return;
    dialog.removeAttribute('data-closing');
    dialog.close(returnValue);
  }

  /* ------------------------------------------------------------------------
     Callback Dispatchers
     ------------------------------------------------------------------------ */

  _notifyUserGesture() {
    if (typeof this.callbacks.onUserGesture === 'function') {
      this.callbacks.onUserGesture();
    }
  }

  _playTap() {
    if (typeof this.callbacks.onUiTap === 'function') {
      this.callbacks.onUiTap();
    }
  }

  _handleStart() {
    if (typeof this.callbacks.onStart === 'function') {
      this.callbacks.onStart();
    } else {
      this.gameState.startRun();
    }
  }

  _handlePause() {
    if (typeof this.callbacks.onPause === 'function') {
      this.callbacks.onPause();
    } else {
      this.gameState.pauseRun('user');
    }
  }

  _handleResume() {
    if (typeof this.callbacks.onResume === 'function') {
      this.callbacks.onResume();
    } else {
      this.gameState.resumeRun();
    }
  }

  _handleRestart() {
    if (typeof this.callbacks.onRestart === 'function') {
      this.callbacks.onRestart();
    } else {
      this.gameState.startRun();
    }
  }

  _handleMenu() {
    if (typeof this.callbacks.onMenu === 'function') {
      this.callbacks.onMenu();
    } else {
      this.gameState.returnToMenu();
    }
  }

  /* ------------------------------------------------------------------------
     Data Sync & Visual Micro-Feedback
     ------------------------------------------------------------------------ */

  _hasAffordableUpgrade() {
    for (let i = 0; i < POWERUP_ORDER.length; i++) {
      if (this.gameState.canPurchaseUpgrade(POWERUP_ORDER[i])) {
        return true;
      }
    }
    return false;
  }

  _refreshMenuStats() {
    if (this._menuHighScoreEl) {
      this._menuHighScoreEl.textContent = formatInt(this.gameState.highScore);
    }
    if (this._menuTotalCoinsEl) {
      this._menuTotalCoinsEl.textContent = formatInt(this.gameState.totalCoins);
    }
    const canAffordAny = this._hasAffordableUpgrade();
    if (this._menuUpgradeDot) {
      this._menuUpgradeDot.hidden = !canAffordAny;
    }
    if (this._gameoverUpgradeDot) {
      this._gameoverUpgradeDot.hidden = !canAffordAny;
    }
  }

  _refreshGameoverBanked() {
    if (this._gameoverBankedCoinsEl) {
      this._gameoverBankedCoinsEl.textContent = `Banked: ${formatInt(this.gameState.totalCoins)}`;
    }
    if (this._gameoverUpgradeDot) {
      this._gameoverUpgradeDot.hidden = !this._hasAffordableUpgrade();
    }
  }

  _refreshUpgradeCards() {
    if (this._drawerTotalCoinsEl) {
      this._drawerTotalCoinsEl.textContent = formatInt(this.gameState.totalCoins);
    }

    for (let i = 0; i < POWERUP_ORDER.length; i++) {
      const id = POWERUP_ORDER[i];
      const def = UPGRADES[id];
      const refs = this._upgradeCards[id];
      if (!def || !refs) continue;

      const level = this.gameState.upgrades[id] || 0;
      const isMaxed = level >= def.maxLevel;
      const cost = this.gameState.getUpgradeCost(id);
      const canAfford = this.gameState.canPurchaseUpgrade(id);
      const currentDuration = this.gameState.getPowerupDuration(id);
      const nextDuration = currentDuration + def.bonusPerLevel;

      refs.lvlEl.textContent = `Lv ${level}/${def.maxLevel}`;
      refs.durationEl.textContent = isMaxed
        ? `${formatDuration(currentDuration)} • Max`
        : `${formatDuration(currentDuration)} → ${formatDuration(nextDuration)}`;

      for (let p = 0; p < refs.pips.length; p++) {
        refs.pips[p].classList.toggle('is-filled', p < level);
      }
      if (refs.pipsSrEl) {
        refs.pipsSrEl.textContent = `Level ${level} of ${def.maxLevel}`;
      }

      if (isMaxed) {
        refs.btnLabelEl.textContent = 'MAXED';
        refs.costWrapEl.hidden = true;
        refs.buyBtn.disabled = true;
        refs.buyBtn.classList.add('is-maxed');
      } else {
        refs.btnLabelEl.textContent = 'Upgrade';
        refs.costWrapEl.hidden = false;
        refs.costEl.textContent = formatInt(cost);
        refs.buyBtn.disabled = !canAfford;
        refs.buyBtn.classList.remove('is-maxed');
      }
    }
  }

  _populatePauseModal() {
    if (this._pauseScoreEl) {
      this._pauseScoreEl.textContent = formatInt(this.gameState.score);
    }
    if (this._pauseDistanceEl) {
      this._pauseDistanceEl.textContent = `${formatInt(this.gameState.distance)}m`;
    }
    if (this._pauseCoinsEl) {
      this._pauseCoinsEl.textContent = formatInt(this.gameState.runCoins);
    }
  }

  _populateGameoverModal(data) {
    if (!data) return;
    if (this._gameoverNewBestEl) {
      this._gameoverNewBestEl.hidden = !data.isNewBest;
    }
    if (this._gameoverScoreEl) {
      this._gameoverScoreEl.textContent = formatInt(data.score);
    }
    if (this._gameoverBestEl) {
      this._gameoverBestEl.textContent = formatInt(data.highScore);
    }
    if (this._gameoverDistanceEl) {
      this._gameoverDistanceEl.textContent = `${formatInt(data.distance)}m`;
    }
    if (this._gameoverRunCoinsEl) {
      this._gameoverRunCoinsEl.textContent = `+${formatInt(data.runCoins)}`;
    }
    if (this._gameoverBankedCoinsEl) {
      this._gameoverBankedCoinsEl.textContent = `Banked: ${formatInt(data.totalCoins)}`;
    }
    if (this._gameoverUpgradeDot) {
      this._gameoverUpgradeDot.hidden = !this._hasAffordableUpgrade();
    }
  }

  _syncAudioControls() {
    const muted = Boolean(this.gameState.muted);
    const musicOn = !this.gameState.musicMuted && !muted;
    const musicSettingOn = !this.gameState.musicMuted;

    // Top-right round Mute buttons (aria-pressed="true" when muted)
    const muteButtons = [this._btnMenuMute, this._btnHudMute];
    for (let i = 0; i < muteButtons.length; i++) {
      const btn = muteButtons[i];
      if (!btn) continue;
      btn.setAttribute('aria-pressed', String(muted));
      btn.classList.toggle('is-off', muted);
      btn.innerHTML = muted ? SVG_ICONS.soundOff : SVG_ICONS.soundOn;
    }

    // Top-right round Music button (aria-pressed="true" when music is enabled)
    if (this._btnMenuMusic) {
      this._btnMenuMusic.setAttribute('aria-pressed', String(musicSettingOn));
      this._btnMenuMusic.classList.toggle('is-off', !musicOn);
      this._btnMenuMusic.innerHTML = musicSettingOn ? SVG_ICONS.musicOn : SVG_ICONS.musicOff;
    }

    // Pause Modal Sound toggle (aria-pressed="true" when sound is ON)
    if (this._btnPauseSound) {
      const soundOn = !muted;
      this._btnPauseSound.setAttribute('aria-pressed', String(soundOn));
      const iconWrap = this._btnPauseSound.querySelector('[data-toggle-icon]');
      const pill = this._btnPauseSound.querySelector('[data-toggle-pill]');
      if (iconWrap) iconWrap.innerHTML = soundOn ? SVG_ICONS.soundOn : SVG_ICONS.soundOff;
      if (pill) pill.textContent = soundOn ? 'On' : 'Off';
    }

    // Pause Modal Music toggle (aria-pressed="true" when music is ON)
    if (this._btnPauseMusic) {
      this._btnPauseMusic.setAttribute('aria-pressed', String(musicSettingOn));
      const iconWrap = this._btnPauseMusic.querySelector('[data-toggle-icon]');
      const pill = this._btnPauseMusic.querySelector('[data-toggle-pill]');
      if (iconWrap) iconWrap.innerHTML = musicSettingOn ? SVG_ICONS.musicOn : SVG_ICONS.musicOff;
      if (pill) pill.textContent = musicSettingOn ? 'On' : 'Off';
    }
  }

  _resetHudCache() {
    this._lastScore = -1;
    this._lastDistance = -1;
    this._lastRunCoins = -1;

    for (let i = 0; i < POWERUP_ORDER.length; i++) {
      const uiSlot = this._powerupSlots[POWERUP_ORDER[i]];
      if (!uiSlot || !uiSlot.el) continue;
      uiSlot.active = false;
      uiSlot.expiring = false;
      uiSlot.secsText = '';
      uiSlot.lastOffset = -1;
      uiSlot.el.hidden = true;
      uiSlot.el.classList.remove('is-expiring');
    }
  }

  _syncHudImmediate() {
    this._lastScore = -1;
    this._lastDistance = -1;
    this._lastRunCoins = -1;
    this.update(0);
  }

  _triggerHudCoinPop() {
    if (!this._hudCoinsWrapEl) return;
    this._hudCoinsWrapEl.classList.remove('is-popping');
    // Force reflow to restart animation cleanly on consecutive pickups
    void this._hudCoinsWrapEl.offsetWidth;
    this._hudCoinsWrapEl.classList.add('is-popping');
    if (this._coinPopTimer) clearTimeout(this._coinPopTimer);
    this._coinPopTimer = setTimeout(() => {
      this._hudCoinsWrapEl?.classList.remove('is-popping');
    }, 300);
  }

  _triggerDrawerCoinPop() {
    if (!this._drawerCoinPillEl) return;
    this._drawerCoinPillEl.classList.remove('is-popping');
    void this._drawerCoinPillEl.offsetWidth;
    this._drawerCoinPillEl.classList.add('is-popping');
    if (this._drawerCoinPopTimer) clearTimeout(this._drawerCoinPopTimer);
    this._drawerCoinPopTimer = setTimeout(() => {
      this._drawerCoinPillEl?.classList.remove('is-popping');
    }, 300);
  }

  _triggerUpgradeCardPop(id) {
    const cardEl = this._upgradeCards[id]?.cardEl;
    if (!cardEl) return;
    cardEl.classList.remove('is-upgraded');
    void cardEl.offsetWidth;
    cardEl.classList.add('is-upgraded');
    const prev = this._cardPopTimers.get(id);
    if (prev) clearTimeout(prev);
    this._cardPopTimers.set(
      id,
      setTimeout(() => {
        cardEl.classList.remove('is-upgraded');
        this._cardPopTimers.delete(id);
      }, 480)
    );
  }

  _showToast(message) {
    if (!this._toastEl || !this._toastTextEl) return;
    this._toastTextEl.textContent = message;
    this._toastEl.classList.add('is-visible');
    this._toastVisible = true;
    this._toastTimer = TOAST_DURATION_SEC;
  }

  _hideToast() {
    this._toastVisible = false;
    this._toastTimer = 0;
    if (this._toastEl) {
      this._toastEl.classList.remove('is-visible');
    }
  }

  _announce(message) {
    if (!this._srAnnouncer || this.isModalOpen()) return;
    this._srAnnouncer.textContent = '';
    if (this._srClearTimer) clearTimeout(this._srClearTimer);
    this._srClearTimer = setTimeout(() => {
      if (this._srAnnouncer && !this.isModalOpen()) {
        this._srAnnouncer.textContent = message;
      }
    }, 40);
  }

  _announceInUpgrades(message) {
    if (!this._upgradesSrStatus) return;
    this._upgradesSrStatus.textContent = '';
    if (this._upgradesSrTimer) clearTimeout(this._upgradesSrTimer);
    this._upgradesSrTimer = setTimeout(() => {
      if (this._upgradesSrStatus) {
        this._upgradesSrStatus.textContent = message;
      }
    }, 40);
  }
}

export default UIManager;
