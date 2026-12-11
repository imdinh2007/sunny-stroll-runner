/**
 * Sunny Stroll — Frozen Shared Configuration Contract
 * All subsystems (World, Player, Spawner, UI, Audio, VFX) import from this module.
 * Coordinate system:
 *   X: lane axis (-2.4 Left, 0 Center, +2.4 Right)
 *   Y: vertical height (0 = rail-trail ground surface)
 *   Z: track axis (player runs at Z = 0 facing -Z; world & obstacles scroll toward +Z)
 */

export const LANE_WIDTH = 2.4;
export const LANE_X = Object.freeze([-2.4, 0, 2.4]);
export const LANE_MIN = -1;
export const LANE_MAX = 1;
export const TRACK_TOTAL_WIDTH = LANE_WIDTH * 3; // 7.2

export const CHUNK_LENGTH = 32;
export const CHUNK_COUNT = 7; // 7 recycled chunks = 224m visible ahead
export const CHUNK_RECYCLE_Z = 28; // Recycle chunk when its far edge moves past +Z

export const BASE_SPEED = 14.5;
export const MAX_SPEED = 30.0;
export const SPEED_ACCEL_PER_SEC = 0.14;
export const SPEED_TIER_STEP = 250; // meters per speed tier boost chime

export const PLAYER_Z = 0;
export const GRAVITY = 42.0;
export const JUMP_VELOCITY = 15.2;
export const CLOUD_BOOTS_JUMP_VELOCITY = 19.6;
export const CLOUD_BOOTS_FALL_GRAVITY_MULT = 0.56;
export const FAST_FALL_VELOCITY = -28.0;
export const ROLL_DURATION = 0.62;
export const COYOTE_TIME = 0.11;
export const INPUT_BUFFER_MS = 150;

export const LANE_SPRING_STIFFNESS = 240;
export const LANE_SPRING_DAMPING = 22;

// Player collision half-extents (feet at y, body centered at (x, z=0))
export const PLAYER_HALF_WIDTH = 0.4;
export const PLAYER_HALF_DEPTH = 0.4;
export const PLAYER_STAND_HEIGHT = 1.55;
export const PLAYER_ROLL_HEIGHT = 0.72;

// Obstacle canonical dimensions (shared between Spawner & Player collision/rooftop landing)
export const CRATE_WIDTH = 1.85;
export const CRATE_HEIGHT = 1.05;
export const CRATE_DEPTH = 1.4;

export const ARCH_WIDTH = 2.25;
export const ARCH_CLEARANCE_Y = 0.98; // Rolling (0.72) passes safely underneath; standing (1.55) hits
export const ARCH_TOP_Y = 2.85;
export const ARCH_DEPTH = 1.15;

export const TRAM_WIDTH = 2.08;
export const TRAM_HEIGHT = 2.55;
export const TRAM_LENGTH = 11.2;
export const TRAM_ROOF_Y = TRAM_HEIGHT;

export const RAMP_WIDTH = 2.0;
export const RAMP_HEIGHT = TRAM_ROOF_Y;
export const RAMP_LENGTH = 6.4;

// Collectibles & Scoring
export const COIN_RADIUS = 0.42;
export const COIN_PICKUP_RADIUS = 1.1;
export const COIN_SCORE_VALUE = 10;
export const DISTANCE_SCORE_MULT = 1.5;
export const COIN_COMBO_WINDOW = 1.35;

export const MAGNET_PULL_RADIUS = 13.5;
export const MAGNET_PULL_SPEED = 28.0;

// Forgiveness & Collision Tuning
export const ROOF_LAND_TOLERANCE = 0.58;
export const SIDE_BUMP_STUMBLE_WINDOW = 1.35;
export const SHIELD_INVULN_DURATION = 1.35;

// Time-of-day cycle (Morning -> Afternoon -> Golden Sunset -> Starlit Evening -> Morning)
export const TIME_CYCLE_DISTANCE = 800;

// Mobile GPU & Runtime Caps
export const MAX_PIXEL_RATIO = 2;
export const MAX_DT = 0.05;
export const STORAGE_KEY = 'sunny_stroll_save_v1';

export const POWERUP_TYPES = Object.freeze({
  MAGNET: 'magnet',
  CLOUD_BOOTS: 'cloudBoots',
  BUBBLE_SHIELD: 'bubbleShield',
});

export const ICON_INDEX = Object.freeze({
  MAGNET: 0,
  CLOUD_BOOTS: 1,
  BUBBLE_SHIELD: 2,
  COIN: 3,
});

export const UPGRADES = Object.freeze({
  [POWERUP_TYPES.MAGNET]: Object.freeze({
    id: POWERUP_TYPES.MAGNET,
    name: 'Magnet Basket',
    shortName: 'Magnet',
    description: 'Pulls Golden Star Coins across all three lanes into your basket.',
    iconIndex: ICON_INDEX.MAGNET,
    accentColor: '#E57A67',
    baseDuration: 8.0,
    bonusPerLevel: 2.2,
    maxLevel: 5,
    costs: Object.freeze([40, 90, 170, 280, 420]),
  }),
  [POWERUP_TYPES.CLOUD_BOOTS]: Object.freeze({
    id: POWERUP_TYPES.CLOUD_BOOTS,
    name: 'Cloud Boots',
    shortName: 'Cloud Boots',
    description: 'Soar higher over trams with a breezy, cushioned float.',
    iconIndex: ICON_INDEX.CLOUD_BOOTS,
    accentColor: '#76B7E6',
    baseDuration: 8.0,
    bonusPerLevel: 2.2,
    maxLevel: 5,
    costs: Object.freeze([45, 100, 185, 300, 450]),
  }),
  [POWERUP_TYPES.BUBBLE_SHIELD]: Object.freeze({
    id: POWERUP_TYPES.BUBBLE_SHIELD,
    name: 'Bubble Shield',
    shortName: 'Bubble',
    description: 'Absorbs one bump with an iridescent bounce and clears hazards.',
    iconIndex: ICON_INDEX.BUBBLE_SHIELD,
    accentColor: '#7FD1C4',
    baseDuration: 10.0,
    bonusPerLevel: 2.5,
    maxLevel: 5,
    costs: Object.freeze([50, 110, 200, 320, 480]),
  }),
});

export const CONFIG = Object.freeze({
  LANE_WIDTH,
  LANE_X,
  LANE_MIN,
  LANE_MAX,
  TRACK_TOTAL_WIDTH,
  CHUNK_LENGTH,
  CHUNK_COUNT,
  CHUNK_RECYCLE_Z,
  BASE_SPEED,
  MAX_SPEED,
  SPEED_ACCEL_PER_SEC,
  SPEED_TIER_STEP,
  PLAYER_Z,
  GRAVITY,
  JUMP_VELOCITY,
  CLOUD_BOOTS_JUMP_VELOCITY,
  CLOUD_BOOTS_FALL_GRAVITY_MULT,
  FAST_FALL_VELOCITY,
  ROLL_DURATION,
  COYOTE_TIME,
  INPUT_BUFFER_MS,
  LANE_SPRING_STIFFNESS,
  LANE_SPRING_DAMPING,
  PLAYER_HALF_WIDTH,
  PLAYER_HALF_DEPTH,
  PLAYER_STAND_HEIGHT,
  PLAYER_ROLL_HEIGHT,
  CRATE_WIDTH,
  CRATE_HEIGHT,
  CRATE_DEPTH,
  ARCH_WIDTH,
  ARCH_CLEARANCE_Y,
  ARCH_TOP_Y,
  ARCH_DEPTH,
  TRAM_WIDTH,
  TRAM_HEIGHT,
  TRAM_LENGTH,
  TRAM_ROOF_Y,
  RAMP_WIDTH,
  RAMP_HEIGHT,
  RAMP_LENGTH,
  COIN_RADIUS,
  COIN_PICKUP_RADIUS,
  COIN_SCORE_VALUE,
  DISTANCE_SCORE_MULT,
  COIN_COMBO_WINDOW,
  MAGNET_PULL_RADIUS,
  MAGNET_PULL_SPEED,
  ROOF_LAND_TOLERANCE,
  SIDE_BUMP_STUMBLE_WINDOW,
  SHIELD_INVULN_DURATION,
  TIME_CYCLE_DISTANCE,
  MAX_PIXEL_RATIO,
  MAX_DT,
  STORAGE_KEY,
  POWERUP_TYPES,
  ICON_INDEX,
  UPGRADES,
});

export default CONFIG;
