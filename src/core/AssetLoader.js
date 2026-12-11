/**
 * Sunny Stroll — Centralized AssetLoader Contract
 * Loads all 10 runtime PNG assets from /public/assets/ with:
 * - Automatic sRGB color space, mipmaps, anisotropy, and wrapping per texture role
 * - 2x2 grid slicing + smart black-matte transparency cleanup for powerup_icons_sheet.png
 * - Luminance-alpha cleanup for sparkle_particle.png
 * - Strict Fallback Rule: any missing/unreadable file logs ONE clean console.warn
 *   and generates a matching cozy procedural CanvasTexture so the game never crashes.
 */

import * as THREE from 'three';

export const ASSET_MANIFEST = Object.freeze({
  // World, Obstacle & VFX Textures (8)
  railTrailLane: Object.freeze({
    url: './assets/textures/rail_trail_lane.png',
    kind: 'texture',
    repeat: true,
  }),
  meadowVerge: Object.freeze({
    url: './assets/textures/meadow_verge.png',
    kind: 'texture',
    repeat: true,
  }),
  tramPaint: Object.freeze({
    url: './assets/textures/tram_paint.png',
    kind: 'texture',
    repeat: false,
  }),
  crateWood: Object.freeze({
    url: './assets/textures/crate_wood.png',
    kind: 'texture',
    repeat: false,
  }),
  cottageWall: Object.freeze({
    url: './assets/textures/cottage_wall.png',
    kind: 'texture',
    repeat: true,
  }),
  roofShingles: Object.freeze({
    url: './assets/textures/roof_shingles.png',
    kind: 'texture',
    repeat: true,
  }),
  sparkleParticle: Object.freeze({
    url: './assets/textures/sparkle_particle.png',
    kind: 'sparkle',
    repeat: false,
  }),
  dustPuff: Object.freeze({
    url: './assets/textures/dust_puff.png',
    kind: 'texture',
    repeat: false,
  }),

  // UI & Sprite Sheets (2)
  titleLogo: Object.freeze({
    url: './assets/ui/title_logo.png',
    kind: 'uiImage',
    repeat: false,
  }),
  powerupIconsSheet: Object.freeze({
    url: './assets/ui/powerup_icons_sheet.png',
    kind: 'iconSheet',
    repeat: false,
  }),
});

export class AssetLoader {
  /**
   * @param {{ maxAnisotropy?: number, manifest?: Record<string, any> }} [options]
   */
  constructor(options = {}) {
    this.maxAnisotropy = options.maxAnisotropy ?? 4;
    this.manifest = options.manifest ?? ASSET_MANIFEST;

    /** @type {Record<string, THREE.Texture>} */
    this.textures = {};
    /** @type {THREE.Texture[]} */
    this.iconTextures = [];
    /** @type {string[]} */
    this.iconDataUrls = [];
    /** @type {string} */
    this.titleLogoUrl = '';
    /** @type {THREE.Texture | null} */
    this.blobShadowTexture = null;
    /** @type {Record<string, 'loaded' | 'fallback'>} */
    this.status = {};
    /** @type {Set<string>} */
    this._warnedKeys = new Set();
    this._loaded = false;
  }

  /**
   * Load all 10 runtime assets concurrently, falling back procedurally if any fail.
   * @returns {Promise<{ textures: Record<string, THREE.Texture>, iconTextures: THREE.Texture[], iconDataUrls: string[], titleLogoUrl: string, blobShadowTexture: THREE.Texture, status: Record<string, string> }>}
   */
  async loadAll() {
    if (this._loaded) {
      return this._getBundle();
    }

    const entries = Object.entries(this.manifest);
    await Promise.all(entries.map(([key, spec]) => this._loadSingleAsset(key, spec)));

    this.blobShadowTexture = this._createBlobShadowTexture();
    this._loaded = true;
    return this._getBundle();
  }

  _getBundle() {
    return {
      textures: this.textures,
      iconTextures: this.iconTextures,
      iconDataUrls: this.iconDataUrls,
      titleLogoUrl: this.titleLogoUrl,
      blobShadowTexture: this.blobShadowTexture,
      status: { ...this.status },
    };
  }

  /**
   * Get a loaded THREE.Texture by manifest key.
   * @param {string} key
   * @returns {THREE.Texture}
   */
  getTexture(key) {
    if (this.textures[key]) return this.textures[key];
    const fallbackCanvas = this._generateProceduralCanvas(key);
    const tex = this._configureTexture(new THREE.CanvasTexture(fallbackCanvas), false);
    this.textures[key] = tex;
    return tex;
  }

  /**
   * Get one of the 4 sliced power-up/coin THREE.Textures (0..3).
   * [0] Magnet Basket, [1] Cloud Boots, [2] Bubble Shield, [3] Golden Star Coin
   * @param {number} index
   * @returns {THREE.Texture}
   */
  getIconTexture(index) {
    return this.iconTextures[index] ?? this.iconTextures[0];
  }

  /**
   * Get a transparent PNG data URL for one of the 4 sliced UI icons (0..3).
   * @param {number} index
   * @returns {string}
   */
  getIconDataUrl(index) {
    return this.iconDataUrls[index] ?? '';
  }

  /**
   * Get the resolved URL or procedural fallback data URL for the title logo.
   * @returns {string}
   */
  getTitleLogoUrl() {
    return this.titleLogoUrl;
  }

  /**
   * Return a clean status dictionary for all 10 runtime assets.
   * @returns {Record<string, 'loaded' | 'fallback'>}
   */
  getStatusReport() {
    return { ...this.status };
  }

  /**
   * Update renderer anisotropy on all loaded textures once WebGLRenderer is ready.
   * @param {number} maxAnisotropy
   */
  setMaxAnisotropy(maxAnisotropy) {
    this.maxAnisotropy = Math.min(8, Math.max(1, maxAnisotropy || 1));
    Object.values(this.textures).forEach((tex) => {
      if (tex) {
        tex.anisotropy = this.maxAnisotropy;
        tex.needsUpdate = true;
      }
    });
  }

  /**
   * @param {string} key
   * @param {{ url: string, kind: string, repeat: boolean }} spec
   */
  async _loadSingleAsset(key, spec) {
    try {
      const img = await this._loadImage(spec.url);
      this.status[key] = 'loaded';
      this._bindLoadedImage(key, spec, img);
    } catch {
      this._warnMissingOnce(key, spec.url);
      this.status[key] = 'fallback';
      const canvas = this._generateProceduralCanvas(key);
      this._bindFallbackCanvas(key, spec, canvas);
    }
  }

  _warnMissingOnce(key, url) {
    if (this._warnedKeys.has(key)) return;
    this._warnedKeys.add(key);
    console.warn(
      `[AssetLoader] Missing or unreadable asset "${key}" (${url}); using procedural CanvasTexture fallback.`
    );
  }

  /**
   * @param {string} url
   * @returns {Promise<HTMLImageElement>}
   */
  _loadImage(url) {
    return new Promise((resolve, reject) => {
      if (typeof Image === 'undefined') {
        reject(new Error('Image API unavailable'));
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve(img);
        } else {
          reject(new Error(`Zero-dimension image: ${url}`));
        }
      };
      img.onerror = () => reject(new Error(`Failed to load ${url}`));
      img.src = url;
    });
  }

  /**
   * @param {string} key
   * @param {{ url: string, kind: string, repeat: boolean }} spec
   * @param {HTMLImageElement} img
   */
  _bindLoadedImage(key, spec, img) {
    if (spec.kind === 'sparkle') {
      const cleanCanvas = this._processSparkleImage(img);
      this.textures[key] = this._configureTexture(new THREE.CanvasTexture(cleanCanvas), false);
      return;
    }

    if (spec.kind === 'uiImage') {
      this.titleLogoUrl = spec.url;
      this.textures[key] = this._configureTexture(new THREE.Texture(img), false);
      this.textures[key].needsUpdate = true;
      return;
    }

    if (spec.kind === 'iconSheet') {
      this._processIconSheet(img);
      return;
    }

    // Standard 3D world/obstacle/particle texture
    const tex = new THREE.Texture(img);
    tex.needsUpdate = true;
    this.textures[key] = this._configureTexture(tex, spec.repeat);
  }

  /**
   * @param {string} key
   * @param {{ url: string, kind: string, repeat: boolean }} spec
   * @param {HTMLCanvasElement} canvas
   */
  _bindFallbackCanvas(key, spec, canvas) {
    if (spec.kind === 'uiImage') {
      this.titleLogoUrl = canvas.toDataURL('image/png');
      this.textures[key] = this._configureTexture(new THREE.CanvasTexture(canvas), false);
      return;
    }

    if (spec.kind === 'iconSheet') {
      this._processIconSheet(canvas);
      return;
    }

    this.textures[key] = this._configureTexture(new THREE.CanvasTexture(canvas), spec.repeat);
  }

  /**
   * Apply sRGB colorSpace, wrapping, filtering, and anisotropy.
   * @param {THREE.Texture} texture
   * @param {boolean} repeat
   * @returns {THREE.Texture}
   */
  _configureTexture(texture, repeat) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    texture.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    texture.anisotropy = this.maxAnisotropy;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
  }

  /**
   * Converts black-matte golden sparkle sprite into a clean transparent RGBA sprite
   * and masks any tiny corner mark so sparkles look bright against daylight and twilight.
   * @param {HTMLImageElement | HTMLCanvasElement} source
   * @returns {HTMLCanvasElement}
   */
  _processSparkleImage(source) {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, size, size);

    const imgData = ctx.getImageData(0, 0, size, size);
    const data = imgData.data;

    // Detect whether the image already has transparent corners
    const cornerAlpha = data[3];
    const cornerLuma = Math.max(data[0], data[1], data[2]);
    const needsBlackKey = cornerAlpha > 240 && cornerLuma < 24;

    if (needsBlackKey) {
      const half = size * 0.5;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const idx = (y * size + x) * 4;
          const dx = (x - half) / half;
          const dy = (y - half) / half;
          const dist = Math.hypot(dx, dy);

          // Mask outer corners (removes tiny bottom-right sparkle mark cleanly)
          if (dist > 0.94) {
            data[idx + 3] = 0;
            continue;
          }

          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const maxC = Math.max(r, g, b);
          const radialFade = dist > 0.78 ? 1 - (dist - 0.78) / 0.16 : 1;

          // Smooth luminance-to-alpha curve for golden star burst
          const norm = Math.max(0, (maxC - 12) / 185);
          const alpha = Math.min(1, Math.pow(norm, 0.82)) * radialFade;
          data[idx + 3] = Math.round(alpha * 255);

          // Boost warm gold saturation slightly to compensate for black matte removal
          if (alpha > 0.05) {
            const boost = Math.min(1.45, 1 / Math.max(0.55, alpha));
            data[idx] = Math.min(255, Math.round(r * boost));
            data[idx + 1] = Math.min(255, Math.round(g * boost));
            data[idx + 2] = Math.min(255, Math.round(b * boost));
          }
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    return canvas;
  }

  /**
   * Slices the 2x2 powerup_icons_sheet into 4 transparent icons:
   *   [0] Top-Left: Magnet Basket
   *   [1] Top-Right: Cloud Boots
   *   [2] Bottom-Left: Bubble Shield
   *   [3] Bottom-Right: Golden Star Coin
   * Removes solid black matte via border flood-fill when source is opaque RGB.
   * @param {HTMLImageElement | HTMLCanvasElement} source
   */
  _processIconSheet(source) {
    const srcW = source.naturalWidth || source.width;
    const srcH = source.naturalHeight || source.height;
    const cellW = Math.floor(srcW / 2);
    const cellH = Math.floor(srcH / 2);
    const outSize = 256;

    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = outSize * 2;
    fullCanvas.height = outSize * 2;
    const fullCtx = fullCanvas.getContext('2d');

    const coords = [
      [0, 0], // [0] Magnet Basket (Top-Left)
      [1, 0], // [1] Cloud Boots (Top-Right)
      [0, 1], // [2] Bubble Shield (Bottom-Left)
      [1, 1], // [3] Golden Star Coin (Bottom-Right)
    ];

    this.iconTextures = [];
    this.iconDataUrls = [];

    for (let i = 0; i < 4; i++) {
      const [col, row] = coords[i];
      const cellCanvas = document.createElement('canvas');
      cellCanvas.width = outSize;
      cellCanvas.height = outSize;
      const ctx = cellCanvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(
        source,
        col * cellW,
        row * cellH,
        cellW,
        cellH,
        0,
        0,
        outSize,
        outSize
      );

      // Clear tiny bottom-right corner mark in cell [3] before keying
      if (i === 3) {
        const cornerCut = Math.floor(outSize * 0.87);
        ctx.clearRect(cornerCut, cornerCut, outSize - cornerCut, outSize - cornerCut);
      }

      this._keyOuterBlackMatte(ctx, outSize, outSize);

      fullCtx.drawImage(cellCanvas, col * outSize, row * outSize);
      this.iconDataUrls.push(cellCanvas.toDataURL('image/png'));
      const tex = this._configureTexture(new THREE.CanvasTexture(cellCanvas), false);
      this.iconTextures.push(tex);
    }

    this.textures.powerupIconsSheet = this._configureTexture(
      new THREE.CanvasTexture(fullCanvas),
      false
    );
  }

  /**
   * Edge-connected flood-fill removal of solid black matte backgrounds with
   * 1-pixel anti-aliased silhouette feathering. Leaves already-transparent PNGs untouched.
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} width
   * @param {number} height
   */
  _keyOuterBlackMatte(ctx, width, height) {
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    // Only run if top-left corner is opaque near-black
    if (data[3] < 240 || Math.max(data[0], data[1], data[2]) > 26) {
      return;
    }

    const total = width * height;
    const visited = new Uint8Array(total);
    const removed = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const isDarkBg = (pixelIdx) => {
      const o = pixelIdx * 4;
      if (data[o + 3] === 0) return true;
      return data[o] <= 24 && data[o + 1] <= 24 && data[o + 2] <= 24;
    };

    const enqueue = (x, y) => {
      const idx = y * width + x;
      if (visited[idx]) return;
      if (!isDarkBg(idx)) return;
      visited[idx] = 1;
      queue[tail++] = idx;
    };

    // Seed along all 4 outer edges
    for (let x = 0; x < width; x++) {
      enqueue(x, 0);
      enqueue(x, height - 1);
    }
    for (let y = 1; y < height - 1; y++) {
      enqueue(0, y);
      enqueue(width - 1, y);
    }

    // BFS flood fill for contiguous black exterior
    while (head < tail) {
      const idx = queue[head++];
      removed[idx] = 1;
      data[idx * 4 + 3] = 0;

      const x = idx % width;
      const y = (idx - x) / width;

      if (x > 0) enqueue(x - 1, y);
      if (x < width - 1) enqueue(x + 1, y);
      if (y > 0) enqueue(x, y - 1);
      if (y < height - 1) enqueue(x, y + 1);
    }

    // Soften 1-pixel dark anti-aliased fringe adjacent to removed exterior
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = y * width + x;
        if (removed[idx]) continue;

        const touchesBg =
          removed[idx - 1] ||
          removed[idx + 1] ||
          removed[idx - width] ||
          removed[idx + width];
        if (!touchesBg) continue;

        const o = idx * 4;
        const maxC = Math.max(data[o], data[o + 1], data[o + 2]);
        if (maxC < 64) {
          const factor = Math.max(0, (maxC - 16) / 48);
          data[o + 3] = Math.round(data[o + 3] * factor);
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  /**
   * Creates one shared radial blob shadow texture used under runner, coins, and trams.
   * @returns {THREE.CanvasTexture}
   */
  _createBlobShadowTexture() {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      size * 0.06,
      size * 0.5,
      size * 0.5,
      size * 0.48
    );
    grad.addColorStop(0, 'rgba(68, 49, 34, 0.46)');
    grad.addColorStop(0.55, 'rgba(68, 49, 34, 0.24)');
    grad.addColorStop(1, 'rgba(68, 49, 34, 0)');

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Procedural Canvas2D fallback generator covering all 10 runtime assets.
   * Ensures visual cohesion and zero crashes whenever any PNG is missing.
   * @param {string} key
   * @returns {HTMLCanvasElement}
   */
  _generateProceduralCanvas(key) {
    const canvas = document.createElement('canvas');
    const isWide = key === 'titleLogo';
    canvas.width = isWide ? 640 : 512;
    canvas.height = isWide ? 360 : 512;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    switch (key) {
      case 'railTrailLane': {
        ctx.fillStyle = '#E6C282';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#D2A669';
        ctx.fillRect(w * 0.28, 0, w * 0.44, h);
        // Wooden sleepers
        for (let y = 16; y < h; y += 52) {
          ctx.fillStyle = '#B97A42';
          ctx.fillRect(w * 0.32, y, w * 0.36, 20);
          ctx.strokeStyle = '#7C4B24';
          ctx.lineWidth = 3;
          ctx.strokeRect(w * 0.32, y, w * 0.36, 20);
        }
        // Steel rails
        ctx.fillStyle = '#8F8D8B';
        ctx.fillRect(w * 0.37, 0, 16, h);
        ctx.fillRect(w * 0.63 - 16, 0, 16, h);
        // Clovers along edges
        ctx.fillStyle = '#7FB45C';
        for (let y = 24; y < h; y += 64) {
          ctx.beginPath();
          ctx.arc(w * 0.22, y, 10, 0, Math.PI * 2);
          ctx.arc(w * 0.78, y + 24, 10, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'meadowVerge': {
        ctx.fillStyle = '#B8CC7A';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 90; i++) {
          const x = ((i * 97) % w);
          const y = ((i * 151) % h);
          ctx.fillStyle = i % 2 === 0 ? '#9EB863' : '#CAD88B';
          ctx.beginPath();
          ctx.arc(x, y, 18 + (i % 14), 0, Math.PI * 2);
          ctx.fill();
        }
        for (let i = 0; i < 24; i++) {
          const x = ((i * 137 + 31) % (w - 40)) + 20;
          const y = ((i * 193 + 17) % (h - 40)) + 20;
          ctx.fillStyle = '#FFFDF5';
          for (let p = 0; p < 5; p++) {
            const a = (p / 5) * Math.PI * 2;
            ctx.beginPath();
            ctx.arc(x + Math.cos(a) * 7, y + Math.sin(a) * 7, 4.5, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = '#F2C94C';
          ctx.beginPath();
          ctx.arc(x, y, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'tramPaint': {
        ctx.fillStyle = '#FAF2DC';
        ctx.fillRect(0, 0, w, h * 0.56);
        ctx.fillStyle = '#92C8B3';
        ctx.fillRect(0, h * 0.62, w, h * 0.38);
        ctx.fillStyle = '#D9B166';
        ctx.fillRect(0, h * 0.56, w, h * 0.06);
        for (let i = 0; i < 3; i++) {
          const wx = 44 + i * 156;
          ctx.fillStyle = '#FFF0B8';
          ctx.strokeStyle = '#9C7043';
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.roundRect(wx, 68, 112, 180, [56, 56, 8, 8]);
          ctx.fill();
          ctx.stroke();
        }
        break;
      }

      case 'crateWood': {
        ctx.fillStyle = '#C98F50';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#875427';
        ctx.lineWidth = 28;
        ctx.strokeRect(22, 22, w - 44, h - 44);
        ctx.lineWidth = 34;
        ctx.beginPath();
        ctx.moveTo(46, h - 46);
        ctx.lineTo(w - 46, 46);
        ctx.stroke();
        break;
      }

      case 'cottageWall': {
        ctx.fillStyle = '#F7ECD5';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#B88450';
        ctx.fillRect(0, 0, w, 24);
        ctx.fillRect(0, h * 0.48, w, 24);
        ctx.fillRect(0, h - 24, w, 24);
        ctx.fillRect(w * 0.48, 0, 24, h);
        ctx.fillRect(0, 0, 20, h);
        ctx.fillRect(w - 20, 0, 20, h);
        break;
      }

      case 'roofShingles': {
        ctx.fillStyle = '#D97E5B';
        ctx.fillRect(0, 0, w, h);
        const r = 42;
        for (let row = 0; row < 10; row++) {
          const offset = (row % 2) * r;
          for (let col = -1; col < 8; col++) {
            ctx.fillStyle = (row + col) % 2 === 0 ? '#E4906C' : '#CF7250';
            ctx.strokeStyle = '#9A4D33';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.arc(col * r * 2 + offset, row * 56, r, 0, Math.PI);
            ctx.fill();
            ctx.stroke();
          }
        }
        break;
      }

      case 'sparkleParticle': {
        const cx = w * 0.5;
        const cy = h * 0.5;
        const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, w * 0.46);
        grad.addColorStop(0, 'rgba(255, 248, 196, 1)');
        grad.addColorStop(0.45, 'rgba(255, 214, 92, 0.85)');
        grad.addColorStop(1, 'rgba(255, 198, 66, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#FFFDF0';
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const rad = i % 2 === 0 ? 140 : 40;
          const a = (i / 8) * Math.PI * 2;
          const px = cx + Math.cos(a) * rad;
          const py = cy + Math.sin(a) * rad;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        break;
      }

      case 'dustPuff': {
        ctx.fillStyle = 'rgba(252, 242, 222, 0.94)';
        ctx.strokeStyle = '#C79F7A';
        ctx.lineWidth = 10;
        const puffs = [
          [256, 220, 110],
          [165, 280, 90],
          [345, 280, 90],
          [256, 300, 100],
        ];
        for (const [x, y, rad] of puffs) {
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        break;
      }

      case 'titleLogo': {
        ctx.fillStyle = '#D8A26A';
        ctx.strokeStyle = '#8C5B2E';
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.roundRect(40, 56, w - 80, h - 112, 48);
        ctx.fill();
        ctx.stroke();
        ctx.font = '700 84px Fredoka, Nunito, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 12;
        ctx.strokeStyle = '#7E4E24';
        ctx.fillStyle = '#FFD34E';
        ctx.strokeText('Sunny', w * 0.5, h * 0.38);
        ctx.fillText('Sunny', w * 0.5, h * 0.38);
        ctx.fillStyle = '#FFF9E8';
        ctx.strokeText('Stroll', w * 0.5, h * 0.67);
        ctx.fillText('Stroll', w * 0.5, h * 0.67);
        break;
      }

      case 'powerupIconsSheet': {
        const half = w * 0.5;
        const drawBadge = (cx, cy, bg, symbol) => {
          ctx.fillStyle = bg;
          ctx.strokeStyle = '#7A5230';
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.arc(cx, cy, 92, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#FFFDF5';
          ctx.font = '700 84px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(symbol, cx, cy + 4);
        };
        drawBadge(half * 0.5, half * 0.5, '#E87E6B', 'U');
        drawBadge(half * 1.5, half * 0.5, '#89C4E8', 'W');
        drawBadge(half * 0.5, half * 1.5, '#8FD8CC', 'O');
        drawBadge(half * 1.5, half * 1.5, '#F2C94C', '★');
        break;
      }

      default: {
        ctx.fillStyle = '#E8DFC8';
        ctx.fillRect(0, 0, w, h);
        break;
      }
    }

    return canvas;
  }
}

export const assetLoader = new AssetLoader();
export default assetLoader;
