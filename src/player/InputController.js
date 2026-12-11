/**
 * Sunny Stroll — Mobile-First Touch/Pointer Swipe & Keyboard InputController
 * Features:
 *   - Responsive mobile touch swipes with deadzonePx (triggers mid-swipe without waiting for lift)
 *   - Scoped { passive: false } touchmove prevention only on active non-UI game swipes
 *   - Desktop mouse/pen drag swipe support (without double-firing on touch screens)
 *   - Full keyboard fallback: Arrow keys / WASD / Space / Escape / P
 *   - Ignores gestures & keys inside UI buttons, links, inputs, [data-interactive], or open <dialog>
 *   - Zero-GC 150ms input buffer so swipes before landing execute on the exact landing frame
 */

import { INPUT_BUFFER_MS } from '../core/Config.js';

export const ACTIONS = Object.freeze({
  LEFT: 'LEFT',
  RIGHT: 'RIGHT',
  UP: 'UP',
  DOWN: 'DOWN',
});

const INTERACTIVE_SELECTOR =
  'button, dialog, a, input, select, textarea, label, [data-interactive]';
const KEY_INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, [contenteditable="true"]';
const BUFFER_CAPACITY = 8;

const KEY_TO_ACTION = Object.freeze({
  ArrowLeft: ACTIONS.LEFT,
  KeyA: ACTIONS.LEFT,
  ArrowRight: ACTIONS.RIGHT,
  KeyD: ACTIONS.RIGHT,
  ArrowUp: ACTIONS.UP,
  KeyW: ACTIONS.UP,
  Space: ACTIONS.UP,
  ArrowDown: ACTIONS.DOWN,
  KeyS: ACTIONS.DOWN,
});

/**
 * Current high-resolution timestamp in milliseconds.
 * @returns {number}
 */
function nowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export class InputController {
  /**
   * @param {HTMLElement | Window | null} targetElement
   * @param {{
   *   deadzonePx?: number,
   *   bufferMs?: number,
   *   onPauseRequest?: (() => void) | null,
   *   onFirstGesture?: (() => void) | null
   * }} [options]
   */
  constructor(targetElement, options = {}) {
    this.targetElement = targetElement || (typeof window !== 'undefined' ? window : null);
    this.deadzonePx = options.deadzonePx ?? 28;
    this.bufferMs = options.bufferMs ?? INPUT_BUFFER_MS;
    this.onPauseRequest = typeof options.onPauseRequest === 'function' ? options.onPauseRequest : null;
    this.onFirstGesture = typeof options.onFirstGesture === 'function' ? options.onFirstGesture : null;

    this._enabled = true;
    this._firstGestureFired = false;
    this._destroyed = false;

    // Active touch tracking state (zero allocations during gestures)
    this._touchActive = false;
    this._touchId = -1;
    this._touchStartX = 0;
    this._touchStartY = 0;
    this._touchTriggered = false;

    // Active non-touch pointer tracking state (mouse / pen)
    this._pointerActive = false;
    this._pointerId = -1;
    this._pointerStartX = 0;
    this._pointerStartY = 0;
    this._pointerTriggered = false;

    // Pre-allocated fixed-capacity FIFO input buffer (zero runtime GC)
    /** @type {Array<{ action: string | null, time: number }>} */
    this._buffer = [];
    for (let i = 0; i < BUFFER_CAPACITY; i++) {
      this._buffer.push({ action: null, time: 0 });
    }
    this._bufferCount = 0;

    // Bind event listeners once
    this._onTouchStart = this._handleTouchStart.bind(this);
    this._onTouchMove = this._handleTouchMove.bind(this);
    this._onTouchEnd = this._handleTouchEnd.bind(this);
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onKeyDown = this._handleKeyDown.bind(this);

    this._attachListeners();
  }

  _attachListeners() {
    const el = this.targetElement;
    if (el && typeof el.addEventListener === 'function') {
      el.addEventListener('touchstart', this._onTouchStart, { passive: true });
      el.addEventListener('touchmove', this._onTouchMove, { passive: false });
      el.addEventListener('touchend', this._onTouchEnd, { passive: true });
      el.addEventListener('touchcancel', this._onTouchEnd, { passive: true });

      el.addEventListener('pointerdown', this._onPointerDown, { passive: true });
      el.addEventListener('pointermove', this._onPointerMove, { passive: true });
      el.addEventListener('pointerup', this._onPointerUp, { passive: true });
      el.addEventListener('pointercancel', this._onPointerUp, { passive: true });
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', this._onKeyDown);
    }
  }

  /**
   * Enable or disable gameplay input capture (e.g. during MENU / PAUSED / GAMEOVER).
   * @param {boolean} enabled
   */
  setEnabled(enabled) {
    this._enabled = Boolean(enabled);
    if (!this._enabled) {
      this._touchActive = false;
      this._touchTriggered = false;
      this._pointerActive = false;
      this._pointerTriggered = false;
    }
  }

  /**
   * Enqueue a directional action ('LEFT' | 'RIGHT' | 'UP' | 'DOWN') into the 150ms buffer.
   * @param {string} action
   */
  pushAction(action) {
    if (
      action !== ACTIONS.LEFT &&
      action !== ACTIONS.RIGHT &&
      action !== ACTIONS.UP &&
      action !== ACTIONS.DOWN
    ) {
      return;
    }

    const now = nowMs();
    this._pruneExpired(now);

    if (this._bufferCount >= BUFFER_CAPACITY) {
      // Shift left to drop oldest entry without allocating
      for (let i = 1; i < BUFFER_CAPACITY; i++) {
        this._buffer[i - 1].action = this._buffer[i].action;
        this._buffer[i - 1].time = this._buffer[i].time;
      }
      this._bufferCount = BUFFER_CAPACITY - 1;
    }

    const slot = this._buffer[this._bufferCount];
    slot.action = action;
    slot.time = now;
    this._bufferCount += 1;
  }

  /**
   * Inspect the oldest non-expired buffered action without removing it.
   * @returns {string | null}
   */
  peekAction() {
    this._pruneExpired(nowMs());
    return this._bufferCount > 0 ? this._buffer[0].action : null;
  }

  /**
   * Consume and return the oldest buffered action that passes canExecuteFn(action).
   * Allows a mid-air lane switch to execute while a pre-buffered jump stays queued for landing!
   * @param {((action: string) => boolean) | null} [canExecuteFn]
   * @returns {string | null}
   */
  consumeNext(canExecuteFn = null) {
    this._pruneExpired(nowMs());
    if (this._bufferCount === 0) return null;

    for (let i = 0; i < this._bufferCount; i++) {
      const action = this._buffer[i].action;
      if (!action) continue;
      if (!canExecuteFn || canExecuteFn(action)) {
        // Compact remaining slots in place (zero allocations)
        for (let j = i + 1; j < this._bufferCount; j++) {
          this._buffer[j - 1].action = this._buffer[j].action;
          this._buffer[j - 1].time = this._buffer[j].time;
        }
        this._bufferCount -= 1;
        this._buffer[this._bufferCount].action = null;
        this._buffer[this._bufferCount].time = 0;
        return action;
      }
    }

    return null;
  }

  /**
   * Clear all buffered actions immediately.
   */
  clearBuffer() {
    for (let i = 0; i < BUFFER_CAPACITY; i++) {
      this._buffer[i].action = null;
      this._buffer[i].time = 0;
    }
    this._bufferCount = 0;
  }

  /**
   * Discard buffered entries older than bufferMs.
   * @param {number} now
   */
  _pruneExpired(now) {
    if (this._bufferCount === 0) return;
    let writeIdx = 0;
    for (let readIdx = 0; readIdx < this._bufferCount; readIdx++) {
      const slot = this._buffer[readIdx];
      if (slot.action !== null && now - slot.time <= this.bufferMs) {
        if (writeIdx !== readIdx) {
          this._buffer[writeIdx].action = slot.action;
          this._buffer[writeIdx].time = slot.time;
        }
        writeIdx += 1;
      }
    }
    for (let i = writeIdx; i < this._bufferCount; i++) {
      this._buffer[i].action = null;
      this._buffer[i].time = 0;
    }
    this._bufferCount = writeIdx;
  }

  /**
   * Notify onFirstGesture once to unlock mobile WebAudio cleanly.
   */
  _notifyFirstGesture() {
    if (this._firstGestureFired) return;
    this._firstGestureFired = true;
    if (this.onFirstGesture) {
      this.onFirstGesture();
    }
  }

  /**
   * Check whether a touch/pointer event began inside an interactive UI element.
   * @param {EventTarget | null} target
   * @returns {boolean}
   */
  _isInteractiveTarget(target) {
    if (!target || typeof target !== 'object') return false;
    if (typeof target.closest === 'function') {
      return Boolean(target.closest(INTERACTIVE_SELECTOR));
    }
    return false;
  }

  /**
   * Check whether any modal/open <dialog> is currently displayed.
   * @returns {boolean}
   */
  _hasOpenDialog() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') {
      return false;
    }
    return Boolean(document.querySelector('dialog[open]'));
  }

  /**
   * Check whether keyboard focus is actively on a visible button, link, or input control.
   * @param {EventTarget | null} target
   * @returns {boolean}
   */
  _isInteractingWithControl(target) {
    const checkEl = (el) => {
      if (!el || typeof el.closest !== 'function') return false;
      const match = el.closest(KEY_INTERACTIVE_SELECTOR);
      if (!match) return false;
      // Ignore stale focus on hidden/disconnected overlay buttons
      if (match.isConnected === false) return false;
      if (
        match.tagName === 'BUTTON' ||
        match.tagName === 'A'
      ) {
        if (match.offsetParent === null) return false;
      }
      return true;
    };

    if (checkEl(target)) return true;
    if (typeof document !== 'undefined' && document.activeElement && document.activeElement !== target) {
      if (checkEl(document.activeElement)) return true;
    }
    return false;
  }

  /**
   * Resolve dominant swipe direction once finger/pointer crosses deadzonePx.
   * @param {number} dx
   * @param {number} dy
   * @returns {string | null}
   */
  _detectSwipe(dx, dy) {
    const distSq = dx * dx + dy * dy;
    const threshold = this.deadzonePx;
    if (distSq < threshold * threshold) return null;

    if (Math.abs(dx) >= Math.abs(dy)) {
      return dx > 0 ? ACTIONS.RIGHT : ACTIONS.LEFT;
    }
    return dy < 0 ? ACTIONS.UP : ACTIONS.DOWN;
  }

  /**
   * @param {TouchEvent} e
   */
  _handleTouchStart(e) {
    this._notifyFirstGesture();
    if (!this._enabled || this._hasOpenDialog()) return;
    if (this._isInteractiveTarget(e.target)) return;
    if (!e.changedTouches || e.changedTouches.length === 0) return;

    const touch = e.changedTouches[0];
    this._touchActive = true;
    this._touchId = touch.identifier;
    this._touchStartX = touch.clientX;
    this._touchStartY = touch.clientY;
    this._touchTriggered = false;
  }

  /**
   * @param {TouchEvent} e
   */
  _handleTouchMove(e) {
    if (!this._touchActive) return;

    // Prevent mobile scroll & pull-to-refresh only during active non-UI game swipe
    if (e.cancelable) {
      e.preventDefault();
    }

    if (!this._enabled || this._touchTriggered) return;

    const touches = e.changedTouches;
    if (!touches) return;

    for (let i = 0; i < touches.length; i++) {
      const t = touches[i];
      if (t.identifier !== this._touchId) continue;
      const action = this._detectSwipe(
        t.clientX - this._touchStartX,
        t.clientY - this._touchStartY
      );
      if (action) {
        this._touchTriggered = true;
        this.pushAction(action);
      }
      break;
    }
  }

  /**
   * @param {TouchEvent} e
   */
  _handleTouchEnd(e) {
    if (!this._touchActive) return;
    const touches = e.changedTouches;
    if (!touches) {
      this._touchActive = false;
      this._touchTriggered = false;
      return;
    }

    for (let i = 0; i < touches.length; i++) {
      if (touches[i].identifier === this._touchId) {
        this._touchActive = false;
        this._touchId = -1;
        this._touchTriggered = false;
        break;
      }
    }
  }

  /**
   * Non-touch pointer swipe fallback for desktop mouse / stylus dragging.
   * @param {PointerEvent} e
   */
  _handlePointerDown(e) {
    this._notifyFirstGesture();
    if (e.pointerType === 'touch') return; // Handled exclusively by touch listeners
    if (e.button !== 0) return;
    if (!this._enabled || this._hasOpenDialog()) return;
    if (this._isInteractiveTarget(e.target)) return;

    this._pointerActive = true;
    this._pointerId = e.pointerId;
    this._pointerStartX = e.clientX;
    this._pointerStartY = e.clientY;
    this._pointerTriggered = false;
  }

  /**
   * @param {PointerEvent} e
   */
  _handlePointerMove(e) {
    if (!this._pointerActive || e.pointerType === 'touch') return;
    if (e.pointerId !== this._pointerId) return;
    if (!this._enabled || this._pointerTriggered) return;

    const action = this._detectSwipe(
      e.clientX - this._pointerStartX,
      e.clientY - this._pointerStartY
    );
    if (action) {
      this._pointerTriggered = true;
      this.pushAction(action);
    }
  }

  /**
   * @param {PointerEvent} e
   */
  _handlePointerUp(e) {
    if (!this._pointerActive || e.pointerId !== this._pointerId) return;
    this._pointerActive = false;
    this._pointerId = -1;
    this._pointerTriggered = false;
  }

  /**
   * Desktop keyboard controls: Arrow keys / WASD / Space + Escape / P pause shortcut.
   * @param {KeyboardEvent} e
   */
  _handleKeyDown(e) {
    this._notifyFirstGesture();
    if (e.repeat) return;

    // Ignore all game keys while a modal <dialog open> is displayed
    if (this._hasOpenDialog()) return;

    // Ignore when typing in form controls or interacting with a visible button/link
    if (this._isInteractingWithControl(e.target)) return;

    const code = e.code;
    if (code === 'Escape' || code === 'KeyP') {
      if (this.onPauseRequest) {
        e.preventDefault();
        this.onPauseRequest();
      }
      return;
    }

    if (!this._enabled) return;

    const action = KEY_TO_ACTION[code];
    if (action) {
      e.preventDefault();
      this.pushAction(action);
    }
  }

  /**
   * Cleanly detach all DOM event listeners and clear buffered actions.
   */
  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;

    const el = this.targetElement;
    if (el && typeof el.removeEventListener === 'function') {
      el.removeEventListener('touchstart', this._onTouchStart);
      el.removeEventListener('touchmove', this._onTouchMove);
      el.removeEventListener('touchend', this._onTouchEnd);
      el.removeEventListener('touchcancel', this._onTouchEnd);

      el.removeEventListener('pointerdown', this._onPointerDown);
      el.removeEventListener('pointermove', this._onPointerMove);
      el.removeEventListener('pointerup', this._onPointerUp);
      el.removeEventListener('pointercancel', this._onPointerUp);
    }

    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', this._onKeyDown);
    }

    this.clearBuffer();
  }
}

export default InputController;
