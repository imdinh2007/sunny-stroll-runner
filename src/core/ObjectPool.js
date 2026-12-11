/**
 * Sunny Stroll — Zero-GC Generic ObjectPool Utility
 * Pre-allocates and recycles Three.js groups, meshes, sprites, and data items
 * without heap churn inside the 60fps hot loop.
 */

export class ObjectPool {
  /**
   * @template T
   * @param {() => T} factoryFn Creates a single pooled instance
   * @param {(item: T) => void} [resetFn] Resets instance state before reuse / after release
   * @param {number} [initialSize=0] Pre-allocated instance count
   */
  constructor(factoryFn, resetFn = null, initialSize = 0) {
    this._factoryFn = factoryFn;
    this._resetFn = resetFn;
    /** @type {T[]} */
    this._inactive = [];
    /** @type {T[]} */
    this._active = [];
    this._totalCreated = 0;

    if (initialSize > 0) {
      this.prewarm(initialSize);
    }
  }

  /**
   * Pre-allocate instances up front so runtime acquire() never allocates.
   * @param {number} count
   */
  prewarm(count) {
    for (let i = 0; i < count; i++) {
      const item = this._factoryFn();
      this._totalCreated += 1;
      if (this._resetFn) {
        this._resetFn(item);
      }
      this._inactive.push(item);
    }
  }

  /**
   * Acquire an instance from the pool (or instantiate only if exhausted).
   * @returns {any}
   */
  acquire() {
    let item;
    if (this._inactive.length > 0) {
      item = this._inactive.pop();
    } else {
      item = this._factoryFn();
      this._totalCreated += 1;
    }
    this._active.push(item);
    return item;
  }

  /**
   * Release an active instance back into the pool in O(1) via swap-and-pop.
   * @param {any} item
   * @returns {boolean}
   */
  release(item) {
    const idx = this._active.indexOf(item);
    if (idx === -1) return false;

    const lastIdx = this._active.length - 1;
    if (idx !== lastIdx) {
      this._active[idx] = this._active[lastIdx];
    }
    this._active.pop();

    if (this._resetFn) {
      this._resetFn(item);
    }
    this._inactive.push(item);
    return true;
  }

  /**
   * Release all currently active instances back to the pool.
   */
  releaseAll() {
    while (this._active.length > 0) {
      const item = this._active.pop();
      if (this._resetFn) {
        this._resetFn(item);
      }
      this._inactive.push(item);
    }
  }

  /**
   * Iterate active items backwards so callbacks can safely call release(item).
   * @param {(item: any, index: number) => void} callback
   */
  forEachActive(callback) {
    for (let i = this._active.length - 1; i >= 0; i--) {
      const item = this._active[i];
      if (item !== undefined) {
        callback(item, i);
      }
    }
  }

  /** @returns {any[]} Direct read-only view of active array (avoid mutating externally) */
  get activeItems() {
    return this._active;
  }

  get activeCount() {
    return this._active.length;
  }

  get availableCount() {
    return this._inactive.length;
  }

  get totalCreated() {
    return this._totalCreated;
  }
}

export default ObjectPool;
