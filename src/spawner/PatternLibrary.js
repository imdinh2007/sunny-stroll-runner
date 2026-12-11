/**
 * Sunny Stroll — Curated Guaranteed-Solvable Track Pattern Library
 *
 * Coordinate convention (matches src/core/Config.js):
 *   - Lanes: -1 (Left, X=-2.4), 0 (Center, X=0), +1 (Right, X=+2.4)
 *   - Player runs toward -Z; obstacles scroll toward +Z.
 *   - Pattern extends from zOffset = 0 (entry) to zOffset = -pattern.length (exit).
 *   - Whenever a ramp leads onto a tram, the ramp sits on the +Z approach side of the tram
 *     with exact seam alignment:
 *       ramp.zOffset - RAMP_LENGTH * 0.5 === tram.zOffset + TRAM_LENGTH * 0.5
 *     and tram.moving === false.
 */

import {
  ARCH_DEPTH,
  CRATE_DEPTH,
  LANE_MAX,
  LANE_MIN,
  PLAYER_HALF_DEPTH,
  RAMP_HEIGHT,
  RAMP_LENGTH,
  TRAM_LENGTH,
  TRAM_ROOF_Y,
} from '../core/Config.js';

const HALF_CRATE_D = CRATE_DEPTH * 0.5;
const HALF_ARCH_D = ARCH_DEPTH * 0.5;
const HALF_RAMP_D = RAMP_LENGTH * 0.5;
const HALF_TRAM_D = TRAM_LENGTH * 0.5;

const VALID_TIERS = new Set(['warmup', 'early', 'mid', 'spicy']);
const VALID_TYPES = new Set(['crate', 'arch', 'tram', 'ramp']);

// Standard coin heights
const GROUND_COIN_Y = 0.95;
const DUCK_COIN_Y = 0.55;
const ROOF_COIN_Y = TRAM_ROOF_Y + 0.75; // 3.30m
const POWERUP_GROUND_Y = 1.15;
const POWERUP_ROOF_Y = TRAM_ROOF_Y + 0.95; // 3.50m

// ---------------------------------------------------------------------------
// Pattern Authoring Helpers (used only at module initialization time)
// ---------------------------------------------------------------------------

/**
 * Create a seamlessly aligned [ramp, stationary tram] pair meeting at seamZ.
 * Ensures exact equality: ramp.zOffset - RAMP_LENGTH * 0.5 === tram.zOffset + TRAM_LENGTH * 0.5.
 * @param {-1|0|1} lane
 * @param {number} seamZ Negative Z offset where ramp top meets tram front face
 */
function makeRampTram(lane, seamZ) {
  const rampZ = seamZ + HALF_RAMP_D;
  const tramZ = seamZ - HALF_TRAM_D;
  return [
    { type: 'ramp', lane, zOffset: rampZ, moving: false },
    { type: 'tram', lane, zOffset: tramZ, moving: false },
  ];
}

/**
 * Straight coin guiding line along one lane.
 * @param {-1|0|1} lane
 * @param {number} startZ
 * @param {number} count
 * @param {number} [stepZ=-2.2]
 * @param {number} [y=GROUND_COIN_Y]
 */
function coinLine(lane, startZ, count, stepZ = -2.2, y = GROUND_COIN_Y) {
  const list = [];
  for (let i = 0; i < count; i++) {
    list.push({
      lane,
      zOffset: Number((startZ + i * stepZ).toFixed(2)),
      y: Number(y.toFixed(2)),
    });
  }
  return list;
}

/**
 * 5-coin parabolic jump arc centered over a crate (peaks at ~2.15m).
 * @param {-1|0|1} lane
 * @param {number} centerZ
 */
function coinJumpArc(lane, centerZ) {
  const dz = [3.6, 1.8, 0, -1.8, -3.6];
  const ys = [1.15, 1.82, 2.15, 1.82, 1.15];
  return dz.map((offset, i) => ({
    lane,
    zOffset: Number((centerZ + offset).toFixed(2)),
    y: ys[i],
  }));
}

/**
 * 5-coin low duck-under trail beneath a floral arch (y = 0.55m).
 * @param {-1|0|1} lane
 * @param {number} centerZ
 */
function coinDuckLine(lane, centerZ) {
  const dz = [3.2, 1.6, 0, -1.6, -3.2];
  return dz.map((offset) => ({
    lane,
    zOffset: Number((centerZ + offset).toFixed(2)),
    y: DUCK_COIN_Y,
  }));
}

/**
 * 3-coin rising trail up a wooden ramp leading onto a tram roof.
 * @param {-1|0|1} lane
 * @param {number} seamZ Seam Z where ramp meets tram
 */
function coinRampAscent(lane, seamZ) {
  const frontZ = seamZ + RAMP_LENGTH;
  const fractions = [0.24, 0.55, 0.86];
  return fractions.map((t) => ({
    lane,
    zOffset: Number((frontZ - t * RAMP_LENGTH).toFixed(2)),
    y: Number((t * RAMP_HEIGHT + 0.78).toFixed(2)),
  }));
}

/**
 * Rooftop coin run centered along a tram roof at y = TRAM_ROOF_Y + 0.75m.
 * @param {-1|0|1} lane
 * @param {number} tramZ
 * @param {number} [count=5]
 */
function coinRooftopRun(lane, tramZ, count = 5) {
  const span = 8.0;
  const step = count > 1 ? span / (count - 1) : 0;
  const startZ = tramZ + span * 0.5;
  const list = [];
  for (let i = 0; i < count; i++) {
    list.push({
      lane,
      zOffset: Number((startZ - i * step).toFixed(2)),
      y: ROOF_COIN_Y,
    });
  }
  return list;
}

/**
 * 3-coin high aerial arc bridging a rooftop-to-rooftop jump gap.
 * @param {-1|0|1} lane
 * @param {number} centerZ
 */
function coinRooftopGapArc(lane, centerZ) {
  return [
    { lane, zOffset: Number((centerZ + 1.8).toFixed(2)), y: Number((ROOF_COIN_Y + 0.55).toFixed(2)) },
    { lane, zOffset: Number(centerZ.toFixed(2)), y: Number((ROOF_COIN_Y + 0.95).toFixed(2)) },
    { lane, zOffset: Number((centerZ - 1.8).toFixed(2)), y: Number((ROOF_COIN_Y + 0.55).toFixed(2)) },
  ];
}

/**
 * Diagonal lane-switch guide stepping cleanly across discrete lanes (-1 | 0 | 1).
 * @param {-1|0|1} fromLane
 * @param {-1|0|1} toLane
 * @param {number} startZ
 * @param {number} stepZ
 * @param {number} [y=GROUND_COIN_Y]
 */
function coinDiagonal(fromLane, toLane, startZ, stepZ = -1.6, y = GROUND_COIN_Y) {
  const lanes = [];
  if (fromLane === toLane) {
    lanes.push(fromLane, fromLane, fromLane);
  } else if (Math.abs(toLane - fromLane) === 1) {
    lanes.push(fromLane, toLane, toLane);
  } else {
    lanes.push(fromLane, 0, toLane);
  }
  return lanes.map((lane, i) => ({
    lane,
    zOffset: Number((startZ + i * stepZ).toFixed(2)),
    y: Number(y.toFixed(2)),
  }));
}

// ---------------------------------------------------------------------------
// Curated Pattern Collection:
//   1 warmup + 5 early (0-180m) + 5 mid (180-500m) + 5 spicy (500m+) = 16 total
// Pool budgets respected across all patterns:
//   <= 3 crates, <= 2 arches, <= 3 trams, <= 2 ramps, <= 20 coins per pattern.
// ---------------------------------------------------------------------------

export const PATTERNS = Object.freeze([
  // =========================================================================
  // WARMUP (Opening 40m of every run)
  // =========================================================================
  {
    id: 'warmup_sunlit_stroll',
    tier: 'warmup',
    length: 34,
    obstacles: [
      { type: 'crate', lane: 0, zOffset: -10 },
      { type: 'arch', lane: 1, zOffset: -24 },
    ],
    coins: [
      ...coinJumpArc(0, -10),
      ...coinDiagonal(0, 1, -15.4, -1.7, GROUND_COIN_Y),
      ...coinDuckLine(1, -24),
      ...coinLine(1, -29.2, 2, -2.0, GROUND_COIN_Y),
    ],
    powerups: [],
  },

  // =========================================================================
  // EARLY TIER (0–180m) — 5 Handcrafted Patterns
  // =========================================================================
  {
    id: 'early_market_hops',
    tier: 'early',
    length: 32,
    obstacles: [
      { type: 'crate', lane: -1, zOffset: -8 },
      { type: 'crate', lane: 1, zOffset: -8 },
      { type: 'arch', lane: 0, zOffset: -17 },
      { type: 'crate', lane: 0, zOffset: -27 },
    ],
    coins: [
      ...coinLine(0, -5, 4, -2.0, GROUND_COIN_Y),
      ...coinDuckLine(0, -17),
      ...coinJumpArc(0, -27),
    ],
    powerups: [{ lane: -1, zOffset: -22, y: POWERUP_GROUND_Y, type: 'random' }],
  },

  {
    id: 'early_village_tram_peek',
    tier: 'early',
    length: 34,
    obstacles: [
      { type: 'tram', lane: 1, zOffset: -16, moving: false },
      { type: 'crate', lane: -1, zOffset: -12 },
      { type: 'arch', lane: 0, zOffset: -26 },
    ],
    coins: [
      ...coinDiagonal(0, -1, -3.4, -1.6, GROUND_COIN_Y),
      ...coinJumpArc(-1, -12),
      ...coinDiagonal(-1, 0, -17.6, -1.7, GROUND_COIN_Y),
      ...coinDuckLine(0, -26),
    ],
    powerups: [{ lane: -1, zOffset: -24, y: POWERUP_GROUND_Y, type: 'random' }],
  },

  {
    id: 'early_first_rooftop',
    tier: 'early',
    length: 36,
    obstacles: [
      ...makeRampTram(0, -16),
      { type: 'crate', lane: -1, zOffset: -20 },
      { type: 'arch', lane: 1, zOffset: -29 },
    ],
    coins: [
      ...coinLine(0, -4.4, 2, -2.2, GROUND_COIN_Y),
      ...coinRampAscent(0, -16),
      ...coinRooftopRun(0, -21.6, 5),
      ...coinLine(0, -29.6, 3, -2.2, GROUND_COIN_Y),
    ],
    powerups: [{ lane: 0, zOffset: -21.6, y: POWERUP_ROOF_Y, type: 'random' }],
  },

  {
    id: 'early_floral_promenade',
    tier: 'early',
    length: 34,
    obstacles: [
      { type: 'arch', lane: -1, zOffset: -9 },
      { type: 'arch', lane: 1, zOffset: -9 },
      { type: 'tram', lane: -1, zOffset: -22, moving: false },
      { type: 'crate', lane: 1, zOffset: -22 },
    ],
    coins: [
      ...coinDuckLine(-1, -9),
      ...coinDiagonal(-1, 1, -13.6, -1.5, GROUND_COIN_Y),
      ...coinJumpArc(1, -22),
      ...coinLine(1, -28.0, 3, -2.0, GROUND_COIN_Y),
    ],
    powerups: [{ lane: 0, zOffset: -22, y: POWERUP_GROUND_Y, type: 'random' }],
  },

  {
    id: 'early_twin_bays',
    tier: 'early',
    length: 36,
    obstacles: [
      { type: 'tram', lane: -1, zOffset: -18, moving: false },
      { type: 'tram', lane: 1, zOffset: -18, moving: false },
      { type: 'crate', lane: 0, zOffset: -14 },
      { type: 'arch', lane: 0, zOffset: -26 },
    ],
    coins: [
      ...coinLine(0, -4.0, 3, -2.0, GROUND_COIN_Y),
      ...coinJumpArc(0, -14),
      ...coinDuckLine(0, -26),
      ...coinLine(0, -31.2, 2, -2.0, GROUND_COIN_Y),
    ],
    powerups: [{ lane: 0, zOffset: -20, y: POWERUP_GROUND_Y, type: 'random' }],
  },

  // =========================================================================
  // MID TIER (180–500m) — 5 Handcrafted Patterns
  // =========================================================================
  {
    id: 'mid_rooftop_express',
    tier: 'mid',
    length: 40,
    obstacles: [
      ...makeRampTram(-1, -10),
      { type: 'tram', lane: 0, zOffset: -26.4, moving: false },
      { type: 'crate', lane: 1, zOffset: -17 },
      { type: 'arch', lane: 1, zOffset: -31 },
    ],
    coins: [
      ...coinLine(-1, -2.2, 1, -2.0, GROUND_COIN_Y),
      ...coinRampAscent(-1, -10),
      ...coinRooftopRun(-1, -15.6, 5),
      ...coinRooftopRun(0, -26.4, 5),
      ...coinLine(0, -34.5, 2, -2.2, GROUND_COIN_Y),
    ],
    powerups: [{ lane: 0, zOffset: -26.4, y: POWERUP_ROOF_Y, type: 'random' }],
  },

  {
    id: 'mid_breezy_commuter',
    tier: 'mid',
    length: 38,
    obstacles: [
      { type: 'crate', lane: -1, zOffset: -10 },
      { type: 'arch', lane: 1, zOffset: -12 },
      { type: 'tram', lane: 0, zOffset: -28, moving: true },
      { type: 'crate', lane: 1, zOffset: -27 },
    ],
    coins: [
      ...coinDiagonal(0, 1, -3.6, -1.6, GROUND_COIN_Y),
      ...coinDuckLine(1, -12),
      ...coinLine(1, -17.6, 3, -2.0, GROUND_COIN_Y),
      ...coinJumpArc(1, -27),
      ...coinLine(-1, -22, 3, -2.4, GROUND_COIN_Y),
    ],
    powerups: [{ lane: -1, zOffset: -29, y: POWERUP_GROUND_Y, type: 'random' }],
  },

  {
    id: 'mid_over_under_weave',
    tier: 'mid',
    length: 38,
    obstacles: [
      { type: 'tram', lane: -1, zOffset: -14, moving: false },
      { type: 'arch', lane: 0, zOffset: -12 },
      { type: 'crate', lane: 1, zOffset: -14 },
      { type: 'tram', lane: 1, zOffset: -28, moving: false },
      { type: 'crate', lane: 0, zOffset: -26 },
      { type: 'arch', lane: -1, zOffset: -30 },
    ],
    coins: [
      ...coinLine(0, -4.0, 2, -2.0, GROUND_COIN_Y),
      ...coinDuckLine(0, -12),
      ...coinLine(0, -18.0, 2, -2.0, GROUND_COIN_Y),
      ...coinJumpArc(0, -26),
      ...coinDiagonal(0, -1, -31.0, -1.8, GROUND_COIN_Y),
    ],
    powerups: [{ lane: 0, zOffset: -19.5, y: POWERUP_GROUND_Y, type: 'random' }],
  },

  {
    id: 'mid_double_ramp_choice',
    tier: 'mid',
    length: 38,
    obstacles: [
      ...makeRampTram(-1, -16),
      ...makeRampTram(1, -16),
      { type: 'arch', lane: 0, zOffset: -19 },
      { type: 'crate', lane: 0, zOffset: -32 },
    ],
    coins: [
      ...coinRampAscent(-1, -16),
      ...coinRooftopRun(-1, -21.6, 4),
      ...coinRampAscent(1, -16),
      ...coinRooftopRun(1, -21.6, 4),
      ...coinDuckLine(0, -19),
    ],
    powerups: [{ lane: 1, zOffset: -21.6, y: POWERUP_ROOF_Y, type: 'random' }],
  },

  {
    id: 'mid_coastal_siding',
    tier: 'mid',
    length: 40,
    obstacles: [
      ...makeRampTram(-1, -16),
      { type: 'crate', lane: 0, zOffset: -17 },
      { type: 'arch', lane: 0, zOffset: -30 },
      { type: 'tram', lane: 1, zOffset: -31, moving: true },
    ],
    coins: [
      ...coinRampAscent(-1, -16),
      ...coinRooftopRun(-1, -21.6, 5),
      ...coinDuckLine(0, -30),
      ...coinLine(-1, -30.0, 4, -2.2, GROUND_COIN_Y),
    ],
    powerups: [{ lane: -1, zOffset: -21.6, y: POWERUP_ROOF_Y, type: 'random' }],
  },

  // =========================================================================
  // SPICY TIER (500m+) — 5 Handcrafted Patterns
  // =========================================================================
  {
    id: 'spicy_skyline_relay',
    tier: 'spicy',
    length: 42,
    obstacles: [
      ...makeRampTram(-1, -10),
      { type: 'tram', lane: 0, zOffset: -24.6, moving: false },
      { type: 'tram', lane: 1, zOffset: -33.6, moving: false },
      { type: 'arch', lane: 1, zOffset: -15 },
      { type: 'crate', lane: -1, zOffset: -33 },
    ],
    coins: [
      ...coinRampAscent(-1, -10),
      ...coinRooftopRun(-1, -15.6, 4),
      ...coinRooftopRun(0, -24.6, 4),
      ...coinRooftopRun(1, -33.6, 4),
      ...coinLine(1, -15, 3, -2.0, DUCK_COIN_Y),
    ],
    powerups: [{ lane: 0, zOffset: -24.6, y: POWERUP_ROOF_Y, type: 'random' }],
  },

  {
    id: 'spicy_twin_commuters',
    tier: 'spicy',
    length: 42,
    obstacles: [
      { type: 'tram', lane: -1, zOffset: -24, moving: true },
      { type: 'tram', lane: 1, zOffset: -34, moving: true },
      { type: 'crate', lane: 0, zOffset: -14 },
      { type: 'arch', lane: 0, zOffset: -28 },
    ],
    coins: [
      ...coinLine(0, -4.0, 3, -2.0, GROUND_COIN_Y),
      ...coinJumpArc(0, -14),
      ...coinLine(0, -20.0, 2, -2.0, GROUND_COIN_Y),
      ...coinDuckLine(0, -28),
      ...coinLine(0, -34.0, 3, -2.0, GROUND_COIN_Y),
    ],
    powerups: [{ lane: 0, zOffset: -21, y: POWERUP_GROUND_Y, type: 'random' }],
  },

  {
    id: 'spicy_switchback_express',
    tier: 'spicy',
    length: 44,
    obstacles: [
      { type: 'tram', lane: -1, zOffset: -14, moving: false },
      { type: 'tram', lane: 0, zOffset: -14, moving: false },
      { type: 'arch', lane: 1, zOffset: -14 },
      ...makeRampTram(0, -31),
      { type: 'crate', lane: 1, zOffset: -31 },
      { type: 'arch', lane: -1, zOffset: -35 },
    ],
    coins: [
      ...coinDuckLine(1, -14),
      ...coinDiagonal(1, 0, -19.2, -1.6, GROUND_COIN_Y),
      ...coinRampAscent(0, -31),
      ...coinRooftopRun(0, -36.6, 5),
    ],
    powerups: [{ lane: 0, zOffset: -36.6, y: POWERUP_ROOF_Y, type: 'random' }],
  },

  {
    id: 'spicy_market_gauntlet',
    tier: 'spicy',
    length: 40,
    obstacles: [
      { type: 'crate', lane: -1, zOffset: -9 },
      { type: 'arch', lane: 1, zOffset: -9 },
      { type: 'crate', lane: -1, zOffset: -21 },
      { type: 'arch', lane: 1, zOffset: -21 },
      { type: 'tram', lane: 0, zOffset: -30, moving: true },
      { type: 'crate', lane: 1, zOffset: -33 },
    ],
    coins: [
      ...coinJumpArc(-1, -9),
      ...coinDiagonal(-1, 1, -13.6, -1.4, GROUND_COIN_Y),
      ...coinDuckLine(1, -21),
      ...coinJumpArc(1, -33),
    ],
    powerups: [{ lane: -1, zOffset: -31, y: POWERUP_GROUND_Y, type: 'random' }],
  },

  {
    id: 'spicy_grand_viaduct',
    tier: 'spicy',
    length: 42,
    obstacles: [
      ...makeRampTram(0, -10),
      { type: 'tram', lane: 0, zOffset: -32.2, moving: false },
      { type: 'tram', lane: -1, zOffset: -19, moving: false },
      { type: 'arch', lane: 1, zOffset: -17 },
      { type: 'crate', lane: 1, zOffset: -32 },
    ],
    coins: [
      ...coinRampAscent(0, -10),
      ...coinRooftopRun(0, -15.6, 4),
      ...coinRooftopGapArc(0, -23.9),
      ...coinRooftopRun(0, -32.2, 4),
      ...coinDuckLine(1, -17),
    ],
    powerups: [{ lane: 0, zOffset: -32.2, y: POWERUP_ROOF_Y, type: 'random' }],
  },
]);

// Pre-grouped tier arrays (allocated once at module load for zero-GC selection)
const WARMUP_PATTERNS = Object.freeze(PATTERNS.filter((p) => p.tier === 'warmup'));
const EARLY_PATTERNS = Object.freeze(PATTERNS.filter((p) => p.tier === 'early'));
const MID_PATTERNS = Object.freeze(PATTERNS.filter((p) => p.tier === 'mid'));
const SPICY_PATTERNS = Object.freeze(PATTERNS.filter((p) => p.tier === 'spicy'));

/**
 * Pick a guaranteed-solvable pattern appropriate for the given run distance,
 * avoiding immediate back-to-back repeats of `lastPatternId`.
 *
 * @param {number} distance Projected track distance in meters
 * @param {string | null} [lastPatternId=null]
 * @returns {typeof PATTERNS[number]}
 */
export function pickPattern(distance, lastPatternId = null) {
  if (distance < 40 && WARMUP_PATTERNS.length > 0 && lastPatternId !== WARMUP_PATTERNS[0].id) {
    return WARMUP_PATTERNS[0];
  }

  let pool;
  if (distance < 180) {
    pool = EARLY_PATTERNS;
  } else if (distance < 500) {
    pool = MID_PATTERNS;
  } else {
    pool = SPICY_PATTERNS;
  }

  if (pool.length === 1) {
    return pool[0];
  }

  // Uniform random pick excluding lastPatternId without heap allocation
  let eligibleCount = 0;
  for (let i = 0; i < pool.length; i++) {
    if (pool[i].id !== lastPatternId) eligibleCount++;
  }

  let targetIdx = Math.floor(Math.random() * eligibleCount);
  for (let i = 0; i < pool.length; i++) {
    if (pool[i].id === lastPatternId) continue;
    if (targetIdx === 0) return pool[i];
    targetIdx--;
  }

  return pool[0];
}

// ---------------------------------------------------------------------------
// Deterministic Pattern Solvability Verifier
// ---------------------------------------------------------------------------

/**
 * Return half-depth along Z for an obstacle type.
 * @param {string} type
 * @returns {number}
 */
function getObstacleHalfDepth(type) {
  switch (type) {
    case 'crate':
      return HALF_CRATE_D;
    case 'arch':
      return HALF_ARCH_D;
    case 'ramp':
      return HALF_RAMP_D;
    case 'tram':
      return HALF_TRAM_D;
    default:
      return 0;
  }
}

/**
 * Deterministically verify that a pattern is 100% solvable, well-formed,
 * free of impossible 3-lane walls, free of same-lane collisions, and has exact
 * ramp-to-tram seam alignment.
 *
 * @param {object} pattern
 * @returns {boolean}
 */
export function validatePatternSolvable(pattern) {
  if (!pattern || typeof pattern !== 'object') return false;
  if (typeof pattern.id !== 'string' || pattern.id.length === 0) return false;
  if (!VALID_TIERS.has(pattern.tier)) return false;
  if (!Number.isFinite(pattern.length) || pattern.length <= 0) return false;
  if (!Array.isArray(pattern.obstacles) || !Array.isArray(pattern.coins)) return false;

  const obstacles = pattern.obstacles;
  const EPS = 1e-4;

  // 1. Validate individual obstacle definitions and bounds
  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i];
    if (!o || !VALID_TYPES.has(o.type)) return false;
    if (o.lane !== -1 && o.lane !== 0 && o.lane !== 1) return false;
    if (!Number.isFinite(o.zOffset)) return false;

    const halfD = getObstacleHalfDepth(o.type);
    const frontZ = o.zOffset + halfD;
    const backZ = o.zOffset - halfD;
    // Must stay within [0, -pattern.length] so adjacent patterns never collide
    if (frontZ > 0 + EPS || backZ < -pattern.length - EPS) {
      return false;
    }
    if (o.type !== 'tram' && o.moving === true) {
      return false;
    }
  }

  // 2. Validate ramp-to-tram exact seam alignment and track which trams have a ramp
  const rampedTramIndices = new Set();

  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i];
    if (o.type !== 'ramp') continue;

    const rampTopZ = o.zOffset - HALF_RAMP_D;
    let matchedTramIdx = -1;

    for (let j = 0; j < obstacles.length; j++) {
      const other = obstacles[j];
      if (other.type !== 'tram' || other.lane !== o.lane) continue;
      const tramFrontZ = other.zOffset + HALF_TRAM_D;
      if (Math.abs(rampTopZ - tramFrontZ) < EPS) {
        // Ramped trams MUST be stationary
        if (other.moving === true) return false;
        matchedTramIdx = j;
        break;
      }
    }

    // Every ramp must cleanly connect to a stationary tram
    if (matchedTramIdx === -1) return false;
    rampedTramIndices.add(matchedTramIdx);
  }

  // 3. Check no two obstacles in the same lane overlap in Z (touching seam is OK for ramp->tram)
  for (let i = 0; i < obstacles.length; i++) {
    const a = obstacles[i];
    const aHalf = getObstacleHalfDepth(a.type);
    const aMin = a.zOffset - aHalf;
    const aMax = a.zOffset + aHalf;

    for (let j = i + 1; j < obstacles.length; j++) {
      const b = obstacles[j];
      if (a.lane !== b.lane) continue;

      const bHalf = getObstacleHalfDepth(b.type);
      const bMin = b.zOffset - bHalf;
      const bMax = b.zOffset + bHalf;

      // Strict interior overlap check (allows exact seam abutment aMin === bMax)
      if (aMin < bMax - EPS && bMin < aMax - EPS) {
        return false;
      }
    }
  }

  // 4. Moving tram safety:
  //    - No static obstacle ahead of a moving tram in the same lane
  //    - At no Z slice ahead of or overlapping a moving tram may BOTH other lanes be tram-blocked
  for (let i = 0; i < obstacles.length; i++) {
    const mt = obstacles[i];
    if (mt.type !== 'tram' || mt.moving !== true) continue;

    for (let j = 0; j < obstacles.length; j++) {
      if (i === j) continue;
      const other = obstacles[j];
      if (other.lane === mt.lane && other.zOffset > mt.zOffset) {
        return false;
      }
    }

    const otherLanes = [-1, 0, 1].filter((l) => l !== mt.lane);
    const checkMinZ = mt.zOffset - HALF_TRAM_D;
    for (let z = 0; z >= checkMinZ; z -= 0.5) {
      let bothOtherBlocked = true;
      for (const lane of otherLanes) {
        const state = classifyLaneAtZ(obstacles, rampedTramIndices, lane, z);
        if (state !== 'tram_blocked') {
          bothOtherBlocked = false;
          break;
        }
      }
      if (bothOtherBlocked) return false;
    }
  }

  // 5. Slice-by-slice check across the entire pattern (every 0.5m):
  //    Never block all 3 lanes with impassable trams!
  for (let z = 0; z >= -pattern.length; z -= 0.5) {
    let blockedCount = 0;
    for (let lane = LANE_MIN; lane <= LANE_MAX; lane++) {
      const state = classifyLaneAtZ(obstacles, rampedTramIndices, lane, z);
      if (state === 'tram_blocked') {
        blockedCount++;
      }
    }
    if (blockedCount >= 3) return false;
  }

  // 6. Forward reachability check from EACH starting lane (-1, 0, +1) at z = 0.
  //    Models player traversing pattern in 1.0m Z steps, allowing:
  //      - Stay in lane if ground-passable (open/crate/arch/ramp) or on roof (tram/ramp)
  //      - Climb from ground -> roof on a ramp
  //      - Drop from roof -> ground into open/crate/arch lane
  //      - Switch 1 adjacent lane within a 6m window (well within spring switch time at MAX_SPEED=30)
  //      - Rooftop jump across gaps <= 7m between consecutive trams in same lane
  for (let startLane = LANE_MIN; startLane <= LANE_MAX; startLane++) {
    if (!isReachableFromLane(obstacles, rampedTramIndices, pattern.length, startLane)) {
      return false;
    }
  }

  return true;
}

/**
 * Classify a lane at a specific Z coordinate.
 * @returns {'open' | 'jumpable' | 'duckable' | 'ramp' | 'tram_ramped' | 'tram_blocked'}
 */
function classifyLaneAtZ(obstacles, rampedTramIndices, lane, z) {
  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i];
    if (o.lane !== lane) continue;
    const halfD = getObstacleHalfDepth(o.type) + PLAYER_HALF_DEPTH * 0.5;
    if (z <= o.zOffset + halfD && z >= o.zOffset - halfD) {
      if (o.type === 'crate') return 'jumpable';
      if (o.type === 'arch') return 'duckable';
      if (o.type === 'ramp') return 'ramp';
      if (o.type === 'tram') {
        return rampedTramIndices.has(i) ? 'tram_ramped' : 'tram_blocked';
      }
    }
  }
  return 'open';
}

/**
 * Forward DP reachability verifier from a given entry lane at z = 0 to z = -length.
 * Tracks state (laneIdx 0..2, onRoof 0..1, switchCooldown 0..5, roofJumpAir 0..6).
 */
function isReachableFromLane(obstacles, rampedTramIndices, length, startLane) {
  const steps = Math.ceil(length);
  // State key: laneIdx (0..2) * 14 + mode (0 = ground, 1 = roof, 2..7 = airborne roof jump meters)
  // Plus track minimum switch cooldown via simple reachability set per step (switch allowed every 5m).
  // Actually, lane switch at MAX_SPEED=30m/s takes ~5.0m (0.17s). Track cooldown 0..4!
  const COOLDOWN_STEPS = 4; // allows 1 lane shift every 5m (6m max-speed safe)
  const MAX_ROOF_GAP = 7;   // standard jump covers >= 10.5m even at BASE_SPEED

  const encode = (laneIdx, elev, cool) => ((laneIdx * 10 + elev) * 5 + cool);

  // elev: 0 = ground, 1 = on roof, 2..8 = jumping from roof for (elev-1) meters
  let current = new Set();
  current.add(encode(startLane + 1, 0, 0));

  for (let step = 1; step <= steps; step++) {
    const z = -step;
    const next = new Set();

    const laneStates = [
      classifyLaneAtZ(obstacles, rampedTramIndices, -1, z),
      classifyLaneAtZ(obstacles, rampedTramIndices, 0, z),
      classifyLaneAtZ(obstacles, rampedTramIndices, 1, z),
    ];

    for (const key of current) {
      const cool = key % 5;
      const rem = (key - cool) / 5;
      const elev = rem % 10;
      const laneIdx = (rem - elev) / 10;

      // Candidate target lanes: stay in same lane, or shift ±1 if cooldown is 0
      const targetLanes = [laneIdx];
      if (cool === 0) {
        if (laneIdx > 0) targetLanes.push(laneIdx - 1);
        if (laneIdx < 2) targetLanes.push(laneIdx + 1);
      }

      for (const nextLane of targetLanes) {
        const switched = nextLane !== laneIdx;
        const nextCool = switched ? COOLDOWN_STEPS : Math.max(0, cool - 1);
        const st = laneStates[nextLane];

        if (elev === 0) {
          // Currently on ground
          if (st === 'open' || st === 'jumpable' || st === 'duckable') {
            next.add(encode(nextLane, 0, nextCool));
          } else if (st === 'ramp') {
            // Running up ramp can be treated as climbing to roof
            next.add(encode(nextLane, 0, nextCool));
            next.add(encode(nextLane, 1, nextCool));
          } else if (st === 'tram_ramped' && !switched) {
            // Only enter a ramped tram roof if coming from ramp (handled via elev===1)
            // Ground directly into tram front is blocked unless already elevated
          }
        } else if (elev === 1) {
          // Currently on tram roof / ramp crest
          if (st === 'tram_ramped' || st === 'tram_blocked' || st === 'ramp') {
            next.add(encode(nextLane, 1, nextCool));
          } else if (st === 'open' || st === 'jumpable' || st === 'duckable') {
            // Can drop safely to ground OR jump forward off the roof (staying elevated across a gap!)
            next.add(encode(nextLane, 0, nextCool));
            next.add(encode(nextLane, 2, nextCool));
          }
        } else {
          // Airborne leaping off a roof (elev 2..MAX_ROOF_GAP+1)
          const airDist = elev - 1;
          if (st === 'tram_ramped' || st === 'tram_blocked') {
            // Land cleanly on the next tram roof!
            next.add(encode(nextLane, 1, nextCool));
          } else if (st === 'open' || st === 'jumpable' || st === 'duckable' || st === 'ramp') {
            // Land on ground or continue airborne jump up to MAX_ROOF_GAP
            next.add(encode(nextLane, 0, nextCool));
            if (airDist < MAX_ROOF_GAP) {
              next.add(encode(nextLane, elev + 1, nextCool));
            }
          }
        }
      }
    }

    if (next.size === 0) {
      return false;
    }
    current = next;
  }

  return current.size > 0;
}

export default {
  PATTERNS,
  pickPattern,
  validatePatternSolvable,
};
