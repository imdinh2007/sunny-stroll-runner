/**
 * Sunny Stroll — Pure Web Audio API Procedural Sound & Cozy Marimba Music Engine
 * Zero external audio files. Synthesizes tactile Animal Crossing-inspired coastal
 * SFX and a toggleable 108 BPM lo-fi marimba village loop with smooth lookahead
 * scheduling, automatic tab-visibility ducking, and zero-allocation idle updates.
 */

import { POWERUP_TYPES } from '../core/Config.js';
import { EVENTS } from '../core/EventBus.js';
import { PHASES } from '../core/GameState.js';

// C Major Pentatonic Scale for ascending coin pickup lines (C5 -> A6)
const COIN_PENTATONIC_HZ = Object.freeze([
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0,  // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
  1567.98, // G6
  1760.0, // A6
]);

// Musical note frequencies (Hz) for cozy procedural patterns
const N = Object.freeze({
  C3: 130.81,
  D3: 146.83,
  E3: 164.81,
  F3: 174.61,
  G3: 196.0,
  A3: 220.0,
  B3: 246.94,
  C4: 261.63,
  D4: 293.66,
  E4: 329.63,
  F4: 349.23,
  G4: 392.0,
  A4: 440.0,
  B4: 493.88,
  C5: 523.25,
  D5: 587.33,
  E5: 659.25,
  F5: 698.46,
  G5: 783.99,
  A5: 880.0,
  B5: 987.77,
  C6: 1046.5,
  D6: 1174.66,
  E6: 1318.51,
  G6: 1567.98,
});

// 108 BPM chill coastal village loop (64 sixteenth-note steps = 4 bars)
// Progression: Bar 1 Cmaj7 | Bar 2 Fmaj7 | Bar 3 Dm7 | Bar 4 G13/G9sus4
const MUSIC_BPM = 108;
const STEP_DURATION_SEC = 60 / MUSIC_BPM / 4; // ~0.13889s per 16th note
const LOOKAHEAD_SEC = 0.14;
const SWING_RATIO = 0.11; // Gentle laid-back coastal swing on odd 16th steps

// 64-step Marimba Melody (0 = rest)
const MELODY_PATTERN = Object.freeze([
  // Bar 1 — Cmaj7 (sunny lilting theme)
  N.E5, 0, N.G5, 0, 0, N.E5, N.D5, 0, N.C5, 0, N.D5, N.E5, 0, N.G5, 0, 0,
  // Bar 2 — Fmaj7 (warm breezy lift)
  N.A5, 0, N.G5, 0, 0, N.E5, N.C5, 0, N.A4, 0, N.C5, N.E5, 0, N.G5, N.E5, 0,
  // Bar 3 — Dm7 (cozy seaside sway)
  N.F5, 0, N.E5, 0, 0, N.D5, N.C5, 0, N.A4, 0, N.C5, N.D5, 0, N.F5, 0, N.E5,
  // Bar 4 — G13 / G9sus4 (smiling turnaround back to C)
  N.D5, 0, N.G5, 0, 0, N.E5, N.D5, 0, N.B4, 0, N.C5, N.D5, 0, N.E5, N.D5, 0,
]);

// 64-step Marimba Soft Harmony Accompaniment (quiet warm inner voicings)
const HARMONY_PATTERN = Object.freeze([
  // Bar 1 — Cmaj7
  N.B4, 0, 0, 0, N.G4, 0, 0, 0, N.E4, 0, 0, 0, N.B4, 0, 0, 0,
  // Bar 2 — Fmaj7
  N.E5, 0, 0, 0, N.C5, 0, 0, 0, N.A4, 0, 0, 0, N.E5, 0, 0, 0,
  // Bar 3 — Dm7
  N.C5, 0, 0, 0, N.A4, 0, 0, 0, N.F4, 0, 0, 0, N.C5, 0, 0, 0,
  // Bar 4 — G13
  N.B4, 0, 0, 0, N.G4, 0, 0, 0, N.F4, 0, 0, 0, N.G4, 0, 0, 0,
]);

// 64-step Soft Plucked Acoustic Bass (root-fifth island groove)
const BASS_PATTERN = Object.freeze([
  // Bar 1 — C
  N.C3, 0, 0, 0, 0, 0, N.G3, 0, N.C3, 0, 0, 0, 0, 0, N.G3, 0,
  // Bar 2 — F
  N.F3, 0, 0, 0, 0, 0, N.C3, 0, N.F3, 0, 0, 0, 0, 0, N.A3, 0,
  // Bar 3 — Dm
  N.D3, 0, 0, 0, 0, 0, N.A3, 0, N.D3, 0, 0, 0, 0, 0, N.A3, 0,
  // Bar 4 — G
  N.G3, 0, 0, 0, 0, 0, N.D3, 0, N.G3, 0, 0, 0, N.D3, 0, N.G3, 0,
]);

const PATTERN_LENGTH = MELODY_PATTERN.length; // 64
const MASTER_VOLUME = 0.86;
const SFX_VOLUME = 0.94;
const MUSIC_VOLUME_ACTIVE = 0.25;

export class SoundManager {
  /**
   * @param {import('../core/GameState.js').GameState} gameState
   * @param {import('../core/EventBus.js').EventBus} eventBus
   */
  constructor(gameState, eventBus) {
    this.gameState = gameState;
    this.eventBus = eventBus;

    /** @type {AudioContext | null} */
    this.ctx = null;
    /** @type {GainNode | null} */
    this.masterGain = null;
    /** @type {GainNode | null} */
    this.sfxGain = null;
    /** @type {GainNode | null} */
    this.musicGain = null;
    /** @type {BiquadFilterNode | null} */
    this.musicFilter = null;
    /** @type {DynamicsCompressorNode | null} */
    this.compressor = null;

    /** @type {AudioBuffer | null} */
    this._noiseBuffer = null;
    /** @type {AudioBuffer | null} */
    this._softNoiseBuffer = null;

    // Lookahead music scheduler state
    this._musicRunning = false;
    this._currentStep = 0;
    this._nextNoteTime = 0;
    this._tabHidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;

    // Subtle procedural variation state
    this._stepParity = 0;
    this._lastFootstepTime = -1;
    this._destroyed = false;

    this._unsubs = [];
    this._onVisibilityChange = this._handleVisibilityChange.bind(this);

    this._bindEvents();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  /**
   * Lazily initializes or resumes AudioContext on the first user gesture.
   * Safe against browser autoplay policies with zero console errors.
   * @returns {boolean}
   */
  unlock() {
    if (this._destroyed || typeof window === 'undefined') return false;

    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return false;

        this.ctx = new AudioCtx();

        // Master bus with gentle compressor to keep layered chimes velvety & clip-free
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.gameState?.muted ? 0 : MASTER_VOLUME;
        this.masterGain.connect(this.ctx.destination);

        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -14;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 3.5;
        this.compressor.attack.value = 0.005;
        this.compressor.release.value = 0.14;
        this.compressor.connect(this.masterGain);

        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = SFX_VOLUME;
        this.sfxGain.connect(this.compressor);

        // Warm lo-fi lowpass filter on the marimba music bus
        this.musicFilter = this.ctx.createBiquadFilter();
        this.musicFilter.type = 'lowpass';
        this.musicFilter.frequency.value = 4600;
        this.musicFilter.Q.value = 0.65;

        this.musicGain = this.ctx.createGain();
        this.musicGain.gain.value = 0;
        this.musicFilter.connect(this.musicGain);
        this.musicGain.connect(this.compressor);

        this._buildNoiseBuffers();
      }

      if (this.ctx.state === 'suspended') {
        const p = this.ctx.resume();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
      }

      this._syncAudioGains(false);
      this._syncMusicTransport();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Drives the lookahead procedural marimba music scheduler during PLAYING.
   * Performs zero heap allocations when idle, muted, paused, or hidden.
   * @param {number} _dt
   */
  update(_dt) {
    if (!this._musicRunning || !this.ctx) return;
    if (this.ctx.state !== 'running') return;
    if (!this._shouldPlayMusic()) {
      this._musicRunning = false;
      this._syncAudioGains(false);
      return;
    }

    const now = this.ctx.currentTime;
    // Recover cleanly from tab sleep or long frame hitches without note bursts
    if (this._nextNoteTime < now - 0.25) {
      this._nextNoteTime = now + 0.04;
    }

    const horizon = now + LOOKAHEAD_SEC;
    let safety = 0;
    while (this._nextNoteTime < horizon && safety < 8) {
      this._scheduleMusicStep(this._currentStep, this._nextNoteTime);
      this._nextNoteTime += STEP_DURATION_SEC;
      this._currentStep = (this._currentStep + 1) % PATTERN_LENGTH;
      safety++;
    }
  }

  /**
   * Subtle cozy wooden marimba UI tap sound for tactile buttons.
   */
  playUiTap() {
    this.unlock();
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.036);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.052);
  }

  /**
   * Cleanly unsubscribe all events, remove listeners, and close AudioContext.
   */
  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._musicRunning = false;

    for (let i = 0; i < this._unsubs.length; i++) {
      this._unsubs[i]();
    }
    this._unsubs.length = 0;

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }

    if (this.ctx) {
      try {
        if (this.ctx.state !== 'closed') {
          const p = this.ctx.close();
          if (p && typeof p.catch === 'function') {
            p.catch(() => {});
          }
        }
      } catch {
        // Ignore close errors
      }
      this.ctx = null;
    }
  }

  /* ------------------------------------------------------------------------
     Event Subscriptions & Transport Control
     ------------------------------------------------------------------------ */

  _bindEvents() {
    if (!this.eventBus) return;

    this._unsubs.push(
      this.eventBus.on(EVENTS.PLAYER_FOOTSTEP, () => this._playFootstep()),
      this.eventBus.on(EVENTS.LANE_CHANGED, (p) => this._playLaneChange(p)),
      this.eventBus.on(EVENTS.PLAYER_JUMP, (p) => this._playJump(p)),
      this.eventBus.on(EVENTS.PLAYER_ROLL, (p) => this._playRoll(p)),
      this.eventBus.on(EVENTS.PLAYER_LAND, (p) => this._playLand(p)),
      this.eventBus.on(EVENTS.COIN_COLLECTED, (p) => this._playCoin(p)),
      this.eventBus.on(EVENTS.POWERUP_ACTIVATED, (p) => this._playPowerupActivated(p)),
      this.eventBus.on(EVENTS.SHIELD_BROKEN, () => this._playShieldBroken()),
      this.eventBus.on(EVENTS.PLAYER_STUMBLE, () => this._playStumble()),
      this.eventBus.on(EVENTS.GAME_OVER, () => this._playGameOver()),
      this.eventBus.on(EVENTS.SPEED_TIER_UP, (p) => this._playSpeedTierUp(p)),
      this.eventBus.on(EVENTS.UPGRADE_PURCHASED, () => this._playUpgradePurchased()),
      this.eventBus.on(EVENTS.AUDIO_TOGGLED, () => {
        this._syncAudioGains(false);
        this._syncMusicTransport();
      }),
      this.eventBus.on(EVENTS.STATE_CHANGED, ({ phase }) => {
        if (phase === PHASES.PLAYING && this.gameState.distance < 1) {
          // Fresh run starts cleanly from bar 1
          this._currentStep = 0;
        }
        this._syncAudioGains(false);
        this._syncMusicTransport();
      })
    );
  }

  _handleVisibilityChange() {
    this._tabHidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;
    this._syncAudioGains(false);
    this._syncMusicTransport();
  }

  _canPlaySfx() {
    if (!this.ctx || !this.sfxGain || this._destroyed) return false;
    if (this.gameState?.muted || this._tabHidden) return false;
    return this.ctx.state === 'running';
  }

  _shouldPlayMusic() {
    if (!this.ctx || this._destroyed || this._tabHidden) return false;
    if (!this.gameState) return false;
    return (
      this.gameState.phase === PHASES.PLAYING &&
      !this.gameState.muted &&
      !this.gameState.musicMuted
    );
  }

  _syncAudioGains(immediate = false) {
    if (!this.ctx || !this.masterGain || !this.musicGain) return;
    const now = this.ctx.currentTime;
    const masterTarget = this.gameState?.muted || this._tabHidden ? 0 : MASTER_VOLUME;
    const musicTarget = this._shouldPlayMusic() ? MUSIC_VOLUME_ACTIVE : 0;

    if (immediate) {
      this.masterGain.gain.setValueAtTime(masterTarget, now);
      this.musicGain.gain.setValueAtTime(musicTarget, now);
    } else {
      this.masterGain.gain.setTargetAtTime(masterTarget, now, 0.03);
      this.musicGain.gain.setTargetAtTime(musicTarget, now, 0.08);
    }
  }

  _syncMusicTransport() {
    if (!this.ctx) return;
    const shouldPlay = this._shouldPlayMusic();
    if (shouldPlay && !this._musicRunning) {
      this._musicRunning = true;
      this._nextNoteTime = this.ctx.currentTime + 0.06;
    } else if (!shouldPlay && this._musicRunning) {
      this._musicRunning = false;
    }
  }

  /* ------------------------------------------------------------------------
     Shared Noise Buffer Generation (allocated once on unlock)
     ------------------------------------------------------------------------ */

  _buildNoiseBuffers() {
    const sampleRate = this.ctx.sampleRate;
    const length = Math.floor(sampleRate * 0.6);

    // Crisp white noise for breezy whooshes & brushed shakers
    const white = this.ctx.createBuffer(1, length, sampleRate);
    const wData = white.getChannelData(0);
    for (let i = 0; i < length; i++) {
      wData[i] = Math.random() * 2 - 1;
    }
    this._noiseBuffer = white;

    // Warm pink-filtered noise for sandy footsteps & cushioned thuds
    const pink = this.ctx.createBuffer(1, length, sampleRate);
    const pData = pink.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const wn = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + wn * 0.029;
      b1 = 0.985 * b1 + wn * 0.032;
      b2 = 0.95 * b2 + wn * 0.048;
      pData[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + wn * 0.18) * 1.4));
    }
    this._softNoiseBuffer = pink;
  }

  /* ------------------------------------------------------------------------
     Procedural Cozy Sound Effects
     ------------------------------------------------------------------------ */

  /**
   * PLAYER_FOOTSTEP: Soft sandy pat + gentle muted wooden rail-sleeper tap.
   */
  _playFootstep() {
    if (!this._canPlaySfx() || !this._softNoiseBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this._lastFootstepTime < 0.05) return;
    this._lastFootstepTime = now;

    this._stepParity = 1 - this._stepParity;
    const pitchShift = this._stepParity === 0 ? 1.0 : 1.09;

    // Layer 1: soft sandy brush
    const src = this.ctx.createBufferSource();
    src.buffer = this._softNoiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1020 * pitchShift, now);
    filter.Q.value = 1.4;

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(0.075, now + 0.006);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.sfxGain);
    src.start(now, (this._stepParity * 0.17) % 0.4, 0.055);

    // Layer 2: warm cushioned wooden step tap
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(138 * pitchShift, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.038);

    oGain.gain.setValueAtTime(0.0001, now);
    oGain.gain.linearRampToValueAtTime(0.07, now + 0.004);
    oGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.044);

    osc.connect(oGain);
    oGain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /**
   * LANE_CHANGED: Breezy airy whoosh + soft marimba woody tick.
   */
  _playLaneChange(payload) {
    if (!this._canPlaySfx() || !this._noiseBuffer) return;
    const now = this.ctx.currentTime;
    const dir = payload?.direction || 0;

    // Airy swept bandpass whoosh
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.9;
    filter.frequency.setValueAtTime(520, now);
    filter.frequency.exponentialRampToValueAtTime(1680, now + 0.055);
    filter.frequency.exponentialRampToValueAtTime(760, now + 0.12);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(0.095, now + 0.025);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.125);

    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.sfxGain);
    src.start(now, 0.05, 0.14);

    // Soft marimba woody tick
    const baseHz = dir < 0 ? 392.0 : dir > 0 ? 440.0 : 415.3;
    this._playMarimbaTone(baseHz, now, 0.085, 0.08, this.sfxGain);
  }

  /**
   * PLAYER_JUMP: Bouncy cheerful marimba-bubble upward glide,
   * plus airy sparkle triad harmonic when Cloud Boots are active.
   */
  _playJump(payload) {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const isCloudBoots = Boolean(payload?.isCloudBoots);

    // Cheerful bouncy upward bubble-marimba glide
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isCloudBoots ? 310 : 255, now);
    osc.frequency.exponentialRampToValueAtTime(isCloudBoots ? 690 : 540, now + 0.145);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.19);

    // Soft woody marimba bounce accent
    this._playMarimbaTone(isCloudBoots ? N.E5 : N.C5, now + 0.012, 0.11, 0.12, this.sfxGain);

    // Cloud Boots extra airy sparkle triad harmonic
    if (isCloudBoots) {
      this._playBellTone(N.C6, now + 0.02, 0.085, 0.28, this.sfxGain);
      this._playBellTone(N.E6, now + 0.055, 0.075, 0.3, this.sfxGain);
      this._playBellTone(N.G6, now + 0.09, 0.07, 0.34, this.sfxGain);

      if (this._noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this._noiseBuffer;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(2200, now);
        hp.frequency.exponentialRampToValueAtTime(4200, now + 0.18);
        hp.Q.value = 1.6;
        const bGain = this.ctx.createGain();
        bGain.gain.setValueAtTime(0.0001, now);
        bGain.gain.linearRampToValueAtTime(0.055, now + 0.04);
        bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
        src.connect(hp);
        hp.connect(bGain);
        bGain.connect(this.sfxGain);
        src.start(now, 0.1, 0.24);
      }
    }
  }

  /**
   * PLAYER_ROLL: Crisp swoosh tuck (snappier downward sweep on fast-fall).
   */
  _playRoll(payload) {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const isFastFall = Boolean(payload?.isFastFall);

    // Downward pitch tuck sweep
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isFastFall ? 560 : 340, now);
    osc.frequency.exponentialRampToValueAtTime(isFastFall ? 125 : 145, now + (isFastFall ? 0.13 : 0.15));

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(isFastFall ? 0.16 : 0.12, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.165);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.18);

    // Crisp swoosh noise sweep
    if (this._noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this._noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = isFastFall ? 2.2 : 1.5;
      filter.frequency.setValueAtTime(isFastFall ? 2100 : 1450, now);
      filter.frequency.exponentialRampToValueAtTime(340, now + 0.15);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(isFastFall ? 0.13 : 0.095, now + 0.018);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.sfxGain);
      src.start(now, 0.02, 0.18);
    }
  }

  /**
   * PLAYER_LAND: Cushioned cozy thud (warm hollow wooden knock if on a tram roof).
   */
  _playLand(payload) {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const onRoof = Boolean(payload?.onRoof);

    // Cushioned low thud
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(onRoof ? 185 : 145, now);
    osc.frequency.exponentialRampToValueAtTime(onRoof ? 86 : 56, now + 0.085);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(onRoof ? 0.19 : 0.16, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.11);

    if (onRoof) {
      // Warm hollow wooden tram-roof knock resonance
      this._playMarimbaTone(245, now, 0.15, 0.085, this.sfxGain);
      this._playMarimbaTone(495, now + 0.003, 0.075, 0.05, this.sfxGain);
    } else if (this._softNoiseBuffer) {
      // Soft sandy dust puff
      const src = this.ctx.createBufferSource();
      src.buffer = this._softNoiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(720, now);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.09, now + 0.008);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

      src.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.sfxGain);
      src.start(now, 0.15, 0.085);
    }
  }

  /**
   * COIN_COLLECTED: Warm wooden bell/chime climbing the C major pentatonic scale
   * indexed by payload.combo so lines of coins sing melodically!
   */
  _playCoin(payload) {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const combo = Math.max(1, Math.floor(payload?.combo || 1));
    const idx = Math.min(COIN_PENTATONIC_HZ.length - 1, combo - 1);
    const freq = COIN_PENTATONIC_HZ[idx];

    // Warm woody bell fundamental + crystalline overtone shimmer
    this._playBellTone(freq, now, 0.15, 0.24, this.sfxGain);
    this._playMarimbaTone(freq * 0.5, now, 0.065, 0.1, this.sfxGain);

    // Extra joyful sparkle fifth when at the crest of a coin combo
    if (idx >= COIN_PENTATONIC_HZ.length - 2) {
      this._playBellTone(freq * 1.25, now + 0.03, 0.06, 0.2, this.sfxGain);
    }
  }

  /**
   * POWERUP_ACTIVATED: Bright sparkling ascending major-9th harp/celesta arpeggio.
   */
  _playPowerupActivated(payload) {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const type = payload?.type;

    // Ascending Cmaj9 harp/celesta arpeggio
    const notes =
      type === POWERUP_TYPES.BUBBLE_SHIELD
        ? [N.C5, N.E5, N.G5, N.B5, N.D6, N.G6]
        : type === POWERUP_TYPES.CLOUD_BOOTS
          ? [N.D5, N.G5, N.B5, N.D6, N.E6, N.G6]
          : [N.C5, N.E5, N.G5, N.B5, N.D6, N.E6];

    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.048;
      const amp = 0.13 - i * 0.008;
      this._playBellTone(notes[i], t, amp, 0.42, this.sfxGain);
    }
  }

  /**
   * SHIELD_BROKEN: Playful soft bubble pop + shimmering descending chime.
   */
  _playShieldBroken() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;

    // Playful iridescent bubble pop
    const popOsc = this.ctx.createOscillator();
    const popGain = this.ctx.createGain();
    popOsc.type = 'sine';
    popOsc.frequency.setValueAtTime(280, now);
    popOsc.frequency.exponentialRampToValueAtTime(860, now + 0.042);

    popGain.gain.setValueAtTime(0.0001, now);
    popGain.gain.linearRampToValueAtTime(0.2, now + 0.008);
    popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    popOsc.connect(popGain);
    popGain.connect(this.sfxGain);
    popOsc.start(now);
    popOsc.stop(now + 0.072);

    // Shimmering descending celesta cascade
    const chime = [N.G6, N.E6, N.D6, N.B5];
    for (let i = 0; i < chime.length; i++) {
      this._playBellTone(chime[i], now + 0.035 + i * 0.045, 0.1 - i * 0.012, 0.3, this.sfxGain);
    }
  }

  /**
   * PLAYER_STUMBLE: Gentle hollow wooden wobble bonk.
   */
  _playStumble() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc1.type = 'triangle';
    osc2.type = 'sine';

    // Gentle comic hollow wobble pitch contour
    osc1.frequency.setValueAtTime(215, now);
    osc1.frequency.exponentialRampToValueAtTime(145, now + 0.065);
    osc1.frequency.exponentialRampToValueAtTime(175, now + 0.11);
    osc1.frequency.exponentialRampToValueAtTime(112, now + 0.175);

    osc2.frequency.setValueAtTime(310, now);
    osc2.frequency.exponentialRampToValueAtTime(190, now + 0.16);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(this.sfxGain);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.2);
    osc2.stop(now + 0.2);
  }

  /**
   * GAME_OVER: Soft comic wooden bonk + gentle warm descending marimba resolution.
   */
  _playGameOver() {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;

    // Soft cushioned comic wood bonk
    const bonk = this.ctx.createOscillator();
    const bonkGain = this.ctx.createGain();
    bonk.type = 'triangle';
    bonk.frequency.setValueAtTime(220, now);
    bonk.frequency.exponentialRampToValueAtTime(108, now + 0.13);

    bonkGain.gain.setValueAtTime(0.0001, now);
    bonkGain.gain.linearRampToValueAtTime(0.2, now + 0.008);
    bonkGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    bonk.connect(bonkGain);
    bonkGain.connect(this.sfxGain);
    bonk.start(now);
    bonk.stop(now + 0.17);

    // Gentle warm descending marimba cadence (G4 -> E4 -> D4 -> C4 + cozy Cmaj7 cushion)
    this._playMarimbaTone(N.G4, now + 0.12, 0.15, 0.22, this.sfxGain);
    this._playMarimbaTone(N.E4, now + 0.25, 0.14, 0.22, this.sfxGain);
    this._playMarimbaTone(N.D4, now + 0.38, 0.14, 0.22, this.sfxGain);
    this._playMarimbaTone(N.C4, now + 0.52, 0.17, 0.52, this.sfxGain);
    this._playBellTone(N.E4, now + 0.53, 0.075, 0.54, this.sfxGain);
    this._playBellTone(N.B4, now + 0.55, 0.06, 0.56, this.sfxGain);
  }

  /**
   * SPEED_TIER_UP: Cheerful sunny 3-note village chime fanfare.
   */
  _playSpeedTierUp(payload) {
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;
    const tier = Math.max(1, Math.floor(payload?.tier || 1));
    const lift = tier > 2 ? 1.122 : 1.0; // Subtle sunny whole-step lift on later milestones

    const notes = [N.C5 * lift, N.E5 * lift, N.G5 * lift];
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.085;
      this._playMarimbaTone(notes[i], t, 0.14, 0.2, this.sfxGain);
      this._playBellTone(notes[i] * 2, t + 0.005, 0.075, 0.32, this.sfxGain);
    }
  }

  /**
   * UPGRADE_PURCHASED: Joyful cozy village shop bell chord!
   */
  _playUpgradePurchased() {
    this.unlock();
    if (!this._canPlaySfx()) return;
    const now = this.ctx.currentTime;

    // Warm cozy shop counter bell chord (C5 -> E5 -> G5 -> C6 + sparkle ping)
    this._playBellTone(N.C5, now, 0.13, 0.45, this.sfxGain);
    this._playBellTone(N.E5, now + 0.04, 0.12, 0.45, this.sfxGain);
    this._playBellTone(N.G5, now + 0.08, 0.12, 0.48, this.sfxGain);
    this._playBellTone(N.C6, now + 0.125, 0.14, 0.58, this.sfxGain);
    this._playMarimbaTone(N.C5, now, 0.09, 0.18, this.sfxGain);
  }

  /* ------------------------------------------------------------------------
     Procedural Lo-Fi Coastal Marimba Loop Voices
     ------------------------------------------------------------------------ */

  _scheduleMusicStep(step, baseTime) {
    // Gentle micro-swing delay on odd 16th-note subdivisions
    const swingOffset = step % 2 === 1 ? STEP_DURATION_SEC * SWING_RATIO : 0;
    const time = baseTime + swingOffset;

    // 1. Warm woody marimba melody
    const melodyHz = MELODY_PATTERN[step];
    if (melodyHz > 0) {
      this._playMarimbaTone(melodyHz, time, 0.24, 0.24, this.musicFilter);
    }

    // 2. Soft background harmony marimba pad
    const harmHz = HARMONY_PATTERN[step];
    if (harmHz > 0) {
      this._playMarimbaTone(harmHz, time, 0.11, 0.28, this.musicFilter);
    }

    // 3. Soft plucked acoustic bass
    const bassHz = BASS_PATTERN[step];
    if (bassHz > 0) {
      this._playPluckedBass(bassHz, time, 0.26, 0.34, this.musicFilter);
    }

    // 4. Gentle brushed shaker pulse on off-beats + whisper ghost strokes
    const sub = step % 4;
    if (sub === 2) {
      this._playBrushedShaker(time, 0.055, 0.065);
    } else if (sub === 3 && step % 8 === 7) {
      this._playBrushedShaker(time, 0.026, 0.04);
    }
  }

  /**
   * Warm rosewood marimba synthesizer: sine fundamental + fast-decaying 4x
   * mallet strike overtone for authentic wooden bar timbre.
   */
  _playMarimbaTone(freq, time, volume, duration, destination) {
    const fund = this.ctx.createOscillator();
    const fundGain = this.ctx.createGain();
    fund.type = 'sine';
    fund.frequency.setValueAtTime(freq, time);

    fundGain.gain.setValueAtTime(0.0001, time);
    fundGain.gain.linearRampToValueAtTime(volume, time + 0.005);
    fundGain.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    fund.connect(fundGain);
    fundGain.connect(destination);
    fund.start(time);
    fund.stop(time + duration + 0.02);

    // Classic marimba 4th harmonic mallet click (very short warm wood attack)
    const overtone = this.ctx.createOscillator();
    const overGain = this.ctx.createGain();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 4, time);

    overGain.gain.setValueAtTime(0.0001, time);
    overGain.gain.linearRampToValueAtTime(volume * 0.22, time + 0.002);
    overGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.032);

    overtone.connect(overGain);
    overGain.connect(destination);
    overtone.start(time);
    overtone.stop(time + 0.04);
  }

  /**
   * Warm celesta / wooden bell chime with gentle 2nd & 3rd shimmer partials.
   */
  _playBellTone(freq, time, volume, duration, destination) {
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain1 = this.ctx.createGain();
    const gain2 = this.ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, time);

    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2, time);

    gain1.gain.setValueAtTime(0.0001, time);
    gain1.gain.linearRampToValueAtTime(volume, time + 0.004);
    gain1.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    gain2.gain.setValueAtTime(0.0001, time);
    gain2.gain.linearRampToValueAtTime(volume * 0.24, time + 0.003);
    gain2.gain.exponentialRampToValueAtTime(0.0001, time + duration * 0.55);

    osc1.connect(gain1);
    osc2.connect(gain2);
    gain1.connect(destination);
    gain2.connect(destination);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + duration + 0.02);
    osc2.stop(time + duration * 0.6 + 0.02);
  }

  /**
   * Soft plucked acoustic island bass (warm filtered triangle + round sine sub).
   */
  _playPluckedBass(freq, time, volume, duration, destination) {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(540, time);
    filter.frequency.exponentialRampToValueAtTime(210, time + duration);
    filter.Q.value = 0.8;

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(volume, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(destination);

    osc.start(time);
    osc.stop(time + duration + 0.02);
  }

  /**
   * Gentle brushed coastal shaker pulse on off-beats.
   */
  _playBrushedShaker(time, volume, duration) {
    if (!this._noiseBuffer || !this.musicFilter) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(5600, time);
    bp.Q.value = 2.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(volume, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.musicFilter);

    src.start(time, (time * 0.37) % 0.4, duration + 0.02);
  }
}

export default SoundManager;
