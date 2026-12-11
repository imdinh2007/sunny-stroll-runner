/**
 * Sunny Stroll — Reusable Cozy Coastal Rail-Trail TrackChunk
 *
 * Builds one seamless CHUNK_LENGTH (32m) section of the 3-lane rail-trail and
 * surrounding pastel coastal village scenery. All geometries and materials are
 * created once via `createTrackChunkResources(assetLoader)` and shared across
 * all recycled TrackChunk instances for minimal draw calls and mobile GPU efficiency.
 *
 * Coordinate convention:
 *   Local X: lanes at LANE_X = [-2.4, 0, 2.4] (track spans [-3.6, +3.6])
 *   Local Y: 0 = running surface
 *   Local Z: [-CHUNK_LENGTH / 2, +CHUNK_LENGTH / 2] = [-16, +16]
 */

import * as THREE from 'three';
import {
  CHUNK_LENGTH,
  LANE_WIDTH,
  LANE_X,
  TRACK_TOTAL_WIDTH,
} from '../core/Config.js';

const HALF_CHUNK = CHUNK_LENGTH * 0.5;
const TRACK_HALF_WIDTH = TRACK_TOTAL_WIDTH * 0.5; // 3.6
const VERGE_WIDTH = 30.4; // Extends outer verges out to +/- 34.0m
const VERGE_CENTER_X = TRACK_HALF_WIDTH + VERGE_WIDTH * 0.5; // 18.8
const LANE_TILES_Z = 10; // Exact integer repeat along 32m chunk for crisp zero-seam sleepers

// Scratch transform helpers used ONLY during one-time resource construction
const _tmpMat4 = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler();
const _tmpScale = new THREE.Vector3();

/**
 * Merge static BufferGeometry pieces into a single non-indexed BufferGeometry.
 * Called ONLY during one-time initialization (never inside update()).
 * @param {Array<{ geometry: THREE.BufferGeometry, position?: [number, number, number], rotation?: [number, number, number], scale?: [number, number, number] }>} parts
 * @returns {THREE.BufferGeometry}
 */
function mergeStaticGeometries(parts) {
  const prepared = [];
  let totalVertices = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const base = part.geometry;
    const g = base.index ? base.toNonIndexed() : base.clone();

    if (part.position) {
      _tmpPos.set(part.position[0], part.position[1], part.position[2]);
    } else {
      _tmpPos.set(0, 0, 0);
    }

    if (part.rotation) {
      _tmpEuler.set(part.rotation[0], part.rotation[1], part.rotation[2]);
      _tmpQuat.setFromEuler(_tmpEuler);
    } else {
      _tmpQuat.identity();
    }

    if (part.scale) {
      _tmpScale.set(part.scale[0], part.scale[1], part.scale[2]);
    } else {
      _tmpScale.set(1, 1, 1);
    }

    _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
    g.applyMatrix4(_tmpMat4);

    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }

    totalVertices += g.attributes.position.count;
    prepared.push(g);
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);

  let vOffset = 0;
  for (let i = 0; i < prepared.length; i++) {
    const g = prepared[i];
    const posAttr = g.attributes.position;
    const normAttr = g.attributes.normal;
    const uvAttr = g.attributes.uv;
    const count = posAttr.count;

    positions.set(posAttr.array, vOffset * 3);
    normals.set(normAttr.array, vOffset * 3);
    if (uvAttr) {
      uvs.set(uvAttr.array, vOffset * 2);
    }

    vOffset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Clone a loaded texture safely with custom tiling repeat & RepeatWrapping.
 * @param {THREE.Texture} sourceTex
 * @param {number} repeatX
 * @param {number} repeatY
 * @returns {THREE.Texture}
 */
function createTiledTexture(sourceTex, repeatX, repeatY) {
  const tex = sourceTex.clone();
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build a merged white picket fence segment along Z (length = 8m).
 * @returns {THREE.BufferGeometry}
 */
function buildPicketFenceGeometry() {
  const parts = [];
  const length = 8.0;
  const railGeo = new THREE.BoxGeometry(0.08, 0.08, length);
  const postGeo = new THREE.BoxGeometry(0.14, 0.96, 0.14);
  const slatGeo = new THREE.BoxGeometry(0.06, 0.82, 0.14);
  const tipGeo = new THREE.ConeGeometry(0.075, 0.14, 4);

  parts.push({ geometry: railGeo, position: [0, 0.28, 0] });
  parts.push({ geometry: railGeo, position: [0, 0.68, 0] });
  parts.push({ geometry: postGeo, position: [0, 0.48, -length * 0.5 + 0.07] });
  parts.push({ geometry: postGeo, position: [0, 0.48, length * 0.5 - 0.07] });

  const slatCount = 15;
  const step = (length - 0.6) / (slatCount - 1);
  for (let i = 0; i < slatCount; i++) {
    const z = -(length - 0.6) * 0.5 + i * step;
    parts.push({ geometry: slatGeo, position: [0.03, 0.42, z] });
    parts.push({
      geometry: tipGeo,
      position: [0.03, 0.9, z],
      rotation: [0, Math.PI * 0.25, 0],
    });
  }

  const merged = mergeStaticGeometries(parts);
  railGeo.dispose();
  postGeo.dispose();
  slatGeo.dispose();
  tipGeo.dispose();
  return merged;
}

/**
 * Build a merged timber bridge railing segment along Z (length = 20m).
 * @returns {THREE.BufferGeometry}
 */
function buildBridgeRailingGeometry() {
  const parts = [];
  const length = 20.0;
  const topRailGeo = new THREE.BoxGeometry(0.22, 0.14, length + 0.2);
  const midRailGeo = new THREE.BoxGeometry(0.14, 0.1, length);
  const kickBoardGeo = new THREE.BoxGeometry(0.16, 0.2, length);
  const postGeo = new THREE.BoxGeometry(0.22, 1.28, 0.22);
  const braceGeo = new THREE.BoxGeometry(0.1, 0.86, 0.1);

  parts.push({ geometry: topRailGeo, position: [0, 1.18, 0] });
  parts.push({ geometry: midRailGeo, position: [0, 0.68, 0] });
  parts.push({ geometry: kickBoardGeo, position: [0, 0.16, 0] });

  const postPositions = [-10, -6, -2, 2, 6, 10];
  for (let i = 0; i < postPositions.length; i++) {
    const z = postPositions[i];
    parts.push({ geometry: postGeo, position: [0, 0.64, z] });
    if (i < postPositions.length - 1) {
      const midZ = (z + postPositions[i + 1]) * 0.5;
      parts.push({
        geometry: braceGeo,
        position: [0, 0.68, midZ],
        rotation: [0.68, 0, 0],
      });
      parts.push({
        geometry: braceGeo,
        position: [0, 0.68, midZ],
        rotation: [-0.68, 0, 0],
      });
    }
  }

  const merged = mergeStaticGeometries(parts);
  topRailGeo.dispose();
  midRailGeo.dispose();
  kickBoardGeo.dispose();
  postGeo.dispose();
  braceGeo.dispose();
  return merged;
}

/**
 * Build a merged timber curb + edge pegs spanning CHUNK_LENGTH along Z.
 * @returns {THREE.BufferGeometry}
 */
function buildTrackCurbGeometry() {
  const parts = [];
  const beamGeo = new THREE.BoxGeometry(0.28, 0.18, CHUNK_LENGTH);
  const pegGeo = new THREE.BoxGeometry(0.32, 0.22, 0.24);

  parts.push({ geometry: beamGeo, position: [0, 0.08, 0] });
  for (let z = -HALF_CHUNK + 2; z <= HALF_CHUNK - 2; z += 4) {
    parts.push({ geometry: pegGeo, position: [0, 0.1, z] });
  }

  const merged = mergeStaticGeometries(parts);
  beamGeo.dispose();
  pegGeo.dispose();
  return merged;
}

/**
 * Build an Animal Crossing-inspired fluffy multi-puff tree canopy geometry.
 * Origin sits at the canopy attachment point on top of the trunk.
 * @returns {THREE.BufferGeometry}
 */
function buildTreeCanopyGeometry() {
  const puff = new THREE.IcosahedronGeometry(1.0, 2);
  const parts = [
    { geometry: puff, position: [0, 0.95, 0], scale: [1.55, 1.38, 1.55] },
    { geometry: puff, position: [0.85, 0.55, 0.52], scale: [1.05, 0.95, 1.05] },
    { geometry: puff, position: [-0.88, 0.62, 0.35], scale: [1.08, 0.96, 1.02] },
    { geometry: puff, position: [0.22, 0.6, -0.88], scale: [1.06, 0.94, 1.04] },
    { geometry: puff, position: [-0.45, 0.52, -0.72], scale: [0.95, 0.88, 0.95] },
    { geometry: puff, position: [0, 1.65, 0.05], scale: [1.12, 0.92, 1.12] },
  ];
  const merged = mergeStaticGeometries(parts);
  puff.dispose();
  return merged;
}

/**
 * Build 6 tiny stylized fruit orbs clustered around the tree canopy (1 draw call).
 * @returns {THREE.BufferGeometry}
 */
function buildTreeFruitGeometry() {
  const berry = new THREE.IcosahedronGeometry(0.22, 1);
  const parts = [
    { geometry: berry, position: [1.32, 0.72, 0.78] },
    { geometry: berry, position: [-1.34, 0.86, 0.62] },
    { geometry: berry, position: [0.46, 1.48, 1.18] },
    { geometry: berry, position: [-0.62, 1.4, -1.1] },
    { geometry: berry, position: [1.15, 0.82, -0.82] },
    { geometry: berry, position: [-0.28, 0.45, 1.35] },
  ];
  const merged = mergeStaticGeometries(parts);
  berry.dispose();
  return merged;
}

/**
 * Build a merged pastel bush cluster geometry (for yard & fence borders).
 * @returns {THREE.BufferGeometry}
 */
function buildBushClusterGeometry() {
  const puff = new THREE.IcosahedronGeometry(0.55, 1);
  const parts = [
    { geometry: puff, position: [0, 0.42, 0], scale: [1.25, 0.95, 1.15] },
    { geometry: puff, position: [0.58, 0.34, 0.25], scale: [0.88, 0.76, 0.88] },
    { geometry: puff, position: [-0.55, 0.32, -0.18], scale: [0.92, 0.78, 0.86] },
  ];
  const merged = mergeStaticGeometries(parts);
  puff.dispose();
  return merged;
}

/**
 * Build flower dots perched on top of a bush cluster (1 draw call).
 * @returns {THREE.BufferGeometry}
 */
function buildBushBlossomsGeometry() {
  const bud = new THREE.IcosahedronGeometry(0.13, 0);
  const parts = [
    { geometry: bud, position: [0.15, 0.82, 0.35] },
    { geometry: bud, position: [-0.32, 0.74, 0.22] },
    { geometry: bud, position: [0.68, 0.62, 0.42] },
    { geometry: bud, position: [-0.66, 0.58, -0.05] },
    { geometry: bud, position: [0.05, 0.86, -0.28] },
  ];
  const merged = mergeStaticGeometries(parts);
  bud.dispose();
  return merged;
}

/**
 * Build a merged cottage roof slab pair where shingle scallops point cleanly DOWN
 * from ridge to eaves on both slopes.
 * Ridge runs along local X; front/back slopes face +Z and -Z.
 * @returns {THREE.BufferGeometry}
 */
function buildCottageRoofGeometry() {
  const roofLength = 5.4;
  const slopeWidth = 3.25;
  const pitch = 0.66; // ~38 deg cozy steep storybook pitch
  const slabGeo = new THREE.BoxGeometry(roofLength, 0.22, slopeWidth);

  const rise = Math.sin(pitch) * (slopeWidth * 0.5);
  const run = Math.cos(pitch) * (slopeWidth * 0.5);
  const ridgeY = rise * 2 + 0.08;

  // Front slope (+Z): tilted +pitch around X so -Z (v=1) is at ridge, +Z (v=0) is at eaves
  // Back slope (-Z): rotated PI around Y then tilted +pitch around X so again v=0 is at eaves
  const parts = [
    {
      geometry: slabGeo,
      position: [0, ridgeY - rise, run - 0.08],
      rotation: [pitch, 0, 0],
    },
    {
      geometry: slabGeo,
      position: [0, ridgeY - rise, -(run - 0.08)],
      rotation: [-pitch, Math.PI, 0],
    },
  ];

  // Note: for Euler XYZ, rotating Y=PI then X=+pitch is equivalent to Euler(-pitch, PI, 0) only if order is YXZ.
  // Let's verify cleanly by rotating the back slope with a direct quaternion or explicit negative pitch with Y=PI:
  // Actually in default Euler('XYZ'): Rx(-pitch) * Ry(PI):
  //   (0, 0, +1) -> Ry(PI) -> (0, 0, -1) -> Rx(-pitch) -> (0, -sin(pitch), -cos(pitch))!
  //   Look at that: +Z (v=0) maps to (-cos(pitch) in Z, -sin(pitch) in Y = DOWN at the -Z eaves)!
  //   And (0, +1, 0) -> Ry(PI) -> (0, +1, 0) -> Rx(-pitch) -> (0, +cos(pitch), -sin(pitch)) = outward up-back normal!
  // Verified mathematically! Both slopes have outward top normals AND v=0 (scallops) pointing DOWN to the eaves!

  const merged = mergeStaticGeometries(parts);
  slabGeo.dispose();
  return merged;
}

/**
 * Build triangular gable end-walls closing the left/right ends of the pitched roof.
 * @returns {THREE.BufferGeometry}
 */
function buildCottageGableGeometry() {
  const halfSpan = 2.15;
  const height = 1.66;
  const shape = new THREE.Shape();
  shape.moveTo(-halfSpan, 0);
  shape.lineTo(halfSpan, 0);
  shape.lineTo(0, height);
  shape.closePath();

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: 4.78,
    bevelEnabled: false,
  });
  // Center along Z, then rotate +90deg around Y so triangles sit at +/-X ends matching roof ridge along X
  extrude.translate(0, 0, -2.39);
  extrude.rotateY(Math.PI * 0.5);
  extrude.computeVertexNormals();
  return extrude;
}

/**
 * Build a merged cottage trim geometry (ridge beam, fascia, stone plinth, door frame, window frames, flowerboxes).
 * @returns {THREE.BufferGeometry}
 */
function buildCottageWoodTrimGeometry() {
  const parts = [];
  const ridgeGeo = new THREE.BoxGeometry(5.55, 0.24, 0.26);
  const frameH = new THREE.BoxGeometry(0.95, 0.12, 0.14);
  const frameV = new THREE.BoxGeometry(0.11, 0.96, 0.14);
  const boxGeo = new THREE.BoxGeometry(1.06, 0.26, 0.34);
  const doorGeo = new THREE.BoxGeometry(1.02, 1.78, 0.14);
  const stepGeo = new THREE.BoxGeometry(1.32, 0.22, 0.65);

  // Ridge beam
  parts.push({ geometry: ridgeGeo, position: [0, 5.18, 0] });

  // Front door + porch step (+Z face at z = +2.16)
  parts.push({ geometry: doorGeo, position: [-0.92, 1.02, 2.16] });
  parts.push({ geometry: stepGeo, position: [-0.92, 0.11, 2.45] });

  // Front right window frame + flowerbox (+Z face)
  parts.push({ geometry: frameH, position: [1.02, 2.26, 2.18] });
  parts.push({ geometry: frameH, position: [1.02, 1.32, 2.18] });
  parts.push({ geometry: frameV, position: [0.58, 1.79, 2.18] });
  parts.push({ geometry: frameV, position: [1.46, 1.79, 2.18] });
  parts.push({ geometry: boxGeo, position: [1.02, 1.15, 2.3] });

  // Side windows (+X and -X faces)
  parts.push({
    geometry: boxGeo,
    position: [2.46, 1.15, 0],
    rotation: [0, Math.PI * 0.5, 0],
  });
  parts.push({
    geometry: boxGeo,
    position: [-2.46, 1.15, 0],
    rotation: [0, Math.PI * 0.5, 0],
  });

  const merged = mergeStaticGeometries(parts);
  ridgeGeo.dispose();
  frameH.dispose();
  frameV.dispose();
  boxGeo.dispose();
  doorGeo.dispose();
  stepGeo.dispose();
  return merged;
}

/**
 * Build merged arched window panes for a cottage (front + both sides) — 1 draw call per cottage!
 * Uses shared emissive window material updated by SkyLightingController at dusk/night.
 * @returns {THREE.BufferGeometry}
 */
function buildCottageWindowsGeometry() {
  const parts = [];
  const rectPane = new THREE.BoxGeometry(0.76, 0.72, 0.08);
  const archDisk = new THREE.CylinderGeometry(0.38, 0.38, 0.08, 10);

  // Front-right downstairs window (+Z face)
  parts.push({ geometry: rectPane, position: [1.02, 1.72, 2.17] });
  parts.push({ geometry: archDisk, position: [1.02, 2.06, 2.17], rotation: [Math.PI * 0.5, 0, 0] });

  // Side windows (+X and -X faces)
  parts.push({ geometry: rectPane, position: [2.41, 1.72, 0], rotation: [0, Math.PI * 0.5, 0] });
  parts.push({
    geometry: archDisk,
    position: [2.41, 2.06, 0],
    rotation: [0, 0, Math.PI * 0.5],
  });

  parts.push({ geometry: rectPane, position: [-2.41, 1.72, 0], rotation: [0, Math.PI * 0.5, 0] });
  parts.push({
    geometry: archDisk,
    position: [-2.41, 2.06, 0],
    rotation: [0, 0, Math.PI * 0.5],
  });

  // Cute round attic gable windows on +X and -X gables
  const atticDisk = new THREE.CylinderGeometry(0.34, 0.34, 0.1, 12);
  parts.push({
    geometry: atticDisk,
    position: [2.42, 3.82, 0],
    rotation: [0, 0, Math.PI * 0.5],
  });
  parts.push({
    geometry: atticDisk,
    position: [-2.42, 3.82, 0],
    rotation: [0, 0, Math.PI * 0.5],
  });

  // Back window (-Z face)
  parts.push({ geometry: rectPane, position: [0, 1.72, -2.17] });
  parts.push({ geometry: archDisk, position: [0, 2.06, -2.17], rotation: [Math.PI * 0.5, 0, 0] });

  const merged = mergeStaticGeometries(parts);
  rectPane.dispose();
  archDisk.dispose();
  atticDisk.dispose();
  return merged;
}

/**
 * Build merged cottage wooden shutters & pastel window blooms.
 * @returns {{ shutters: THREE.BufferGeometry, flowers: THREE.BufferGeometry }}
 */
function buildCottageAccentsGeometry() {
  const shutter = new THREE.BoxGeometry(0.28, 0.96, 0.08);
  const shutterParts = [
    // Front window shutters
    { geometry: shutter, position: [0.42, 1.84, 2.18] },
    { geometry: shutter, position: [1.62, 1.84, 2.18] },
    // +X window shutters
    { geometry: shutter, position: [2.42, 1.84, 0.58], rotation: [0, Math.PI * 0.5, 0] },
    { geometry: shutter, position: [2.42, 1.84, -0.58], rotation: [0, Math.PI * 0.5, 0] },
    // -X window shutters
    { geometry: shutter, position: [-2.42, 1.84, 0.58], rotation: [0, Math.PI * 0.5, 0] },
    { geometry: shutter, position: [-2.42, 1.84, -0.58], rotation: [0, Math.PI * 0.5, 0] },
  ];
  const shutters = mergeStaticGeometries(shutterParts);
  shutter.dispose();

  const bloom = new THREE.IcosahedronGeometry(0.18, 1);
  const flowerParts = [
    // Front flowerbox blooms
    { geometry: bloom, position: [0.72, 1.36, 2.34] },
    { geometry: bloom, position: [1.02, 1.4, 2.36] },
    { geometry: bloom, position: [1.32, 1.35, 2.34] },
    // +X flowerbox blooms
    { geometry: bloom, position: [2.52, 1.36, -0.28] },
    { geometry: bloom, position: [2.54, 1.4, 0] },
    { geometry: bloom, position: [2.52, 1.36, 0.28] },
    // -X flowerbox blooms
    { geometry: bloom, position: [-2.52, 1.36, -0.28] },
    { geometry: bloom, position: [-2.54, 1.4, 0] },
    { geometry: bloom, position: [-2.52, 1.36, 0.28] },
  ];
  const flowers = mergeStaticGeometries(flowerParts);
  bloom.dispose();

  return { shutters, flowers };
}

/**
 * Build a merged cozy village lamppost ironwork frame (pole + plinth + curved hook + lantern cap).
 * @returns {THREE.BufferGeometry}
 */
function buildLamppostFrameGeometry() {
  const parts = [];
  const plinth = new THREE.CylinderGeometry(0.16, 0.24, 0.55, 8);
  const pole = new THREE.CylinderGeometry(0.065, 0.095, 3.65, 8);
  const collar = new THREE.CylinderGeometry(0.12, 0.1, 0.14, 8);
  const arm = new THREE.BoxGeometry(0.68, 0.08, 0.08);
  const brace = new THREE.BoxGeometry(0.45, 0.06, 0.06);
  const cap = new THREE.ConeGeometry(0.28, 0.22, 6);
  const basePlate = new THREE.CylinderGeometry(0.14, 0.18, 0.08, 6);

  parts.push({ geometry: plinth, position: [0, 0.275, 0] });
  parts.push({ geometry: pole, position: [0, 2.1, 0] });
  parts.push({ geometry: collar, position: [0, 3.88, 0] });
  parts.push({ geometry: arm, position: [0.3, 3.85, 0] });
  parts.push({ geometry: brace, position: [0.18, 3.64, 0], rotation: [0, 0, 0.72] });
  parts.push({ geometry: cap, position: [0.56, 3.74, 0] });
  parts.push({ geometry: basePlate, position: [0.56, 3.24, 0] });

  const merged = mergeStaticGeometries(parts);
  plinth.dispose();
  pole.dispose();
  collar.dispose();
  arm.dispose();
  brace.dispose();
  cap.dispose();
  basePlate.dispose();
  return merged;
}

/**
 * Build a merged wooden flower cart frame (bed, wheels, handles, awning poles).
 * @returns {{ wood: THREE.BufferGeometry, awning: THREE.BufferGeometry, bloomsA: THREE.BufferGeometry, bloomsB: THREE.BufferGeometry }}
 */
function buildFlowerCartGeometries() {
  const woodParts = [];
  const bed = new THREE.BoxGeometry(1.15, 0.44, 1.85);
  const wheel = new THREE.CylinderGeometry(0.42, 0.42, 0.1, 12);
  const handle = new THREE.BoxGeometry(0.08, 0.08, 0.72);
  const leg = new THREE.BoxGeometry(0.1, 0.56, 0.1);
  const post = new THREE.BoxGeometry(0.07, 1.38, 0.07);

  woodParts.push({ geometry: bed, position: [0, 0.72, 0] });
  woodParts.push({ geometry: wheel, position: [-0.62, 0.42, 0.3], rotation: [0, 0, Math.PI * 0.5] });
  woodParts.push({ geometry: wheel, position: [0.62, 0.42, 0.3], rotation: [0, 0, Math.PI * 0.5] });
  woodParts.push({ geometry: leg, position: [-0.46, 0.28, -0.74] });
  woodParts.push({ geometry: leg, position: [0.46, 0.28, -0.74] });
  woodParts.push({ geometry: handle, position: [-0.44, 0.78, -1.2] });
  woodParts.push({ geometry: handle, position: [0.44, 0.78, -1.2] });
  woodParts.push({ geometry: post, position: [-0.52, 1.48, -0.82] });
  woodParts.push({ geometry: post, position: [0.52, 1.48, -0.82] });
  woodParts.push({ geometry: post, position: [-0.52, 1.48, 0.82] });
  woodParts.push({ geometry: post, position: [0.52, 1.48, 0.82] });

  const wood = mergeStaticGeometries(woodParts);
  bed.dispose();
  wheel.dispose();
  handle.dispose();
  leg.dispose();
  post.dispose();

  const canopyGeo = new THREE.BoxGeometry(1.48, 0.1, 2.08);
  const valenceGeo = new THREE.BoxGeometry(0.08, 0.22, 2.08);
  const awning = mergeStaticGeometries([
    { geometry: canopyGeo, position: [0, 2.18, 0], rotation: [0, 0, 0.12] },
    { geometry: valenceGeo, position: [0.7, 2.14, 0] },
    { geometry: valenceGeo, position: [-0.7, 1.98, 0] },
  ]);
  canopyGeo.dispose();
  valenceGeo.dispose();

  const puff = new THREE.IcosahedronGeometry(0.24, 1);
  const bloomsA = mergeStaticGeometries([
    { geometry: puff, position: [-0.26, 1.06, -0.52] },
    { geometry: puff, position: [0.22, 1.12, -0.18] },
    { geometry: puff, position: [-0.18, 1.08, 0.42] },
    { geometry: puff, position: [0.3, 1.02, 0.62] },
  ]);
  const bloomsB = mergeStaticGeometries([
    { geometry: puff, position: [0.26, 1.04, -0.58] },
    { geometry: puff, position: [-0.28, 1.14, -0.04] },
    { geometry: puff, position: [0.24, 1.1, 0.25] },
    { geometry: puff, position: [-0.24, 1.0, 0.66] },
  ]);
  puff.dispose();

  return { wood, awning, bloomsA, bloomsB };
}

/**
 * Build a merged cozy wooden garden bench geometry.
 * @returns {THREE.BufferGeometry}
 */
function buildBenchGeometry() {
  const seat = new THREE.BoxGeometry(0.56, 0.08, 1.75);
  const back = new THREE.BoxGeometry(0.08, 0.46, 1.75);
  const leg = new THREE.BoxGeometry(0.5, 0.46, 0.1);
  const merged = mergeStaticGeometries([
    { geometry: seat, position: [0, 0.48, 0] },
    { geometry: back, position: [-0.24, 0.78, 0], rotation: [0, 0, 0.15] },
    { geometry: leg, position: [0, 0.23, -0.68] },
    { geometry: leg, position: [0, 0.23, 0.68] },
  ]);
  seat.dispose();
  back.dispose();
  leg.dispose();
  return merged;
}

/**
 * Create the single shared geometry/material bundle used by all 7 recycled TrackChunks.
 * Exposes `setNightGlow(factor)` and `setSeaTint(color)` for O(1) time-of-day updates.
 * @param {import('../core/AssetLoader.js').AssetLoader} assetLoader
 */
export function createTrackChunkResources(assetLoader) {
  // Bind and configure cloned tiled textures from AssetLoader
  const railTrailTex = createTiledTexture(
    assetLoader.getTexture('railTrailLane'),
    1,
    LANE_TILES_Z
  );
  const meadowVergeTex = createTiledTexture(
    assetLoader.getTexture('meadowVerge'),
    5,
    5
  );
  const cottageWallTex = createTiledTexture(
    assetLoader.getTexture('cottageWall'),
    1,
    1
  );
  const roofShinglesTex = createTiledTexture(
    assetLoader.getTexture('roofShingles'),
    2,
    1.5
  );

  // --- Shared Geometries ---
  const laneGeo = new THREE.PlaneGeometry(LANE_WIDTH, CHUNK_LENGTH);
  laneGeo.rotateX(-Math.PI * 0.5);

  const vergeGeo = new THREE.PlaneGeometry(VERGE_WIDTH, CHUNK_LENGTH);
  vergeGeo.rotateX(-Math.PI * 0.5);

  const outerMeadowGeo = new THREE.PlaneGeometry(76, CHUNK_LENGTH);
  outerMeadowGeo.rotateX(-Math.PI * 0.5);

  const sandBeachGeo = new THREE.PlaneGeometry(8, CHUNK_LENGTH);
  sandBeachGeo.rotateX(-Math.PI * 0.5);

  const seaFoamGeo = new THREE.PlaneGeometry(2.2, CHUNK_LENGTH);
  seaFoamGeo.rotateX(-Math.PI * 0.5);

  const coastalSeaGeo = new THREE.PlaneGeometry(92, CHUNK_LENGTH);
  coastalSeaGeo.rotateX(-Math.PI * 0.5);

  const creekWaterGeo = new THREE.PlaneGeometry(VERGE_WIDTH + 6, 5.4);
  creekWaterGeo.rotateX(-Math.PI * 0.5);

  const creekBankGeo = new THREE.BoxGeometry(VERGE_WIDTH + 4, 0.14, 0.7);

  const hillDomeGeo = new THREE.SphereGeometry(
    1,
    12,
    7,
    0,
    Math.PI * 2,
    0,
    Math.PI * 0.52
  );

  const curbGeo = buildTrackCurbGeometry();
  const fenceGeo = buildPicketFenceGeometry();
  const bridgeRailGeo = buildBridgeRailingGeometry();

  // Cottage shared geometries
  const cottageWallGeo = new THREE.BoxGeometry(4.8, 3.05, 4.3);
  const cottagePlinthGeo = new THREE.BoxGeometry(5.04, 0.42, 4.54);
  const cottageGableGeo = buildCottageGableGeometry();
  const cottageRoofGeo = buildCottageRoofGeometry();
  const cottageTrimGeo = buildCottageWoodTrimGeometry();
  const cottageWindowsGeo = buildCottageWindowsGeometry();
  const cottageAccents = buildCottageAccentsGeometry();
  const chimneyGeo = new THREE.BoxGeometry(0.76, 1.55, 0.76);
  const chimneyCapGeo = new THREE.BoxGeometry(0.94, 0.18, 0.94);

  // Tree & nature shared geometries
  const trunkGeo = new THREE.CylinderGeometry(0.24, 0.38, 2.3, 7);
  trunkGeo.translate(0, 1.15, 0);
  const canopyGeo = buildTreeCanopyGeometry();
  const fruitGeo = buildTreeFruitGeometry();
  const bushGeo = buildBushClusterGeometry();
  const bushBlossomGeo = buildBushBlossomsGeometry();

  // Village props shared geometries
  const lamppostFrameGeo = buildLamppostFrameGeometry();
  const lanternGlobeGeo = new THREE.CylinderGeometry(0.18, 0.13, 0.42, 6);
  const lanternHaloGeo = new THREE.SphereGeometry(0.78, 10, 8);
  const flowerCartGeos = buildFlowerCartGeometries();
  const benchGeo = buildBenchGeometry();

  const shadowDiscGeo = new THREE.PlaneGeometry(1, 1);
  shadowDiscGeo.rotateX(-Math.PI * 0.5);

  // --- Shared Materials ---
  const laneMat = new THREE.MeshLambertMaterial({
    map: railTrailTex,
    color: 0xffffff,
  });

  const vergeMat = new THREE.MeshLambertMaterial({
    map: meadowVergeTex,
    color: 0xffffff,
  });

  const outerMeadowMat = new THREE.MeshLambertMaterial({
    color: 0xa7c270,
  });

  const sandBeachMat = new THREE.MeshLambertMaterial({
    color: 0xeed8a8,
  });

  const seaFoamMat = new THREE.MeshLambertMaterial({
    color: 0xeef9fa,
    emissive: 0x3b6c75,
    emissiveIntensity: 0.1,
  });

  const coastalSeaMat = new THREE.MeshPhongMaterial({
    color: 0x70c4d6,
    emissive: 0x164654,
    emissiveIntensity: 0.14,
    specular: 0xfff5db,
    shininess: 32,
  });

  const hillMats = [
    new THREE.MeshLambertMaterial({ color: 0x9ec06f }),
    new THREE.MeshLambertMaterial({ color: 0xb1cc7c }),
    new THREE.MeshLambertMaterial({ color: 0x8ab57c }),
  ];

  const curbMat = new THREE.MeshLambertMaterial({ color: 0xdfc89c });
  const fenceMat = new THREE.MeshLambertMaterial({ color: 0xfbf5e9 });
  const bridgeWoodMat = new THREE.MeshLambertMaterial({ color: 0xb07c4b });
  const creekBankMat = new THREE.MeshLambertMaterial({ color: 0xc2b59b });

  // Cottage wall & roof materials (3 gentle pastel tints sharing 1 texture each)
  const cottageWallMats = [
    new THREE.MeshLambertMaterial({ map: cottageWallTex, color: 0xffffff }),
    new THREE.MeshLambertMaterial({ map: cottageWallTex, color: 0xfff3e5 }),
    new THREE.MeshLambertMaterial({ map: cottageWallTex, color: 0xf3f7ec }),
  ];

  const cottageRoofMats = [
    new THREE.MeshLambertMaterial({ map: roofShinglesTex, color: 0xffffff }), // Terracotta coral
    new THREE.MeshLambertMaterial({ map: roofShinglesTex, color: 0xf2c6c0 }), // Dusty pastel rose
    new THREE.MeshLambertMaterial({ map: roofShinglesTex, color: 0xb8d4c8 }), // Coastal sage teal
  ];

  const cottageGableMat = new THREE.MeshLambertMaterial({ color: 0xf5ead2 });
  const cottagePlinthMat = new THREE.MeshLambertMaterial({ color: 0xbbaea0 });
  const cottageTrimMat = new THREE.MeshLambertMaterial({ color: 0x9b683e });
  const chimneyMat = new THREE.MeshLambertMaterial({ color: 0xc87f64 });

  const shutterMats = [
    new THREE.MeshLambertMaterial({ color: 0x7cb6c4 }), // Coastal powder blue
    new THREE.MeshLambertMaterial({ color: 0x8fc094 }), // Sage mint
    new THREE.MeshLambertMaterial({ color: 0xe8b96a }), // Honey butter
  ];

  // Emissive cottage window & lantern materials (driven smoothly by SkyLightingController)
  const windowGlowMat = new THREE.MeshLambertMaterial({
    color: 0xdff0f4,
    emissive: 0xffb347,
    emissiveIntensity: 0.08,
  });

  const lanternGlowMat = new THREE.MeshLambertMaterial({
    color: 0xfff4d4,
    emissive: 0xffbc4c,
    emissiveIntensity: 0.25,
  });

  const lanternHaloMat = new THREE.MeshBasicMaterial({
    color: 0xffcc6e,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const lamppostFrameMat = new THREE.MeshLambertMaterial({ color: 0x4f6169 });

  // Tree & foliage materials
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x9c6b43 });
  const canopyMats = [
    new THREE.MeshLambertMaterial({ color: 0x80bc67 }),
    new THREE.MeshLambertMaterial({ color: 0x92c873 }),
    new THREE.MeshLambertMaterial({ color: 0x70af62 }),
  ];
  const fruitMats = [
    new THREE.MeshLambertMaterial({ color: 0xf69e7b }), // Peach
    new THREE.MeshLambertMaterial({ color: 0xf5b84c }), // Citrus orange
    new THREE.MeshLambertMaterial({ color: 0xe87474 }), // Rosy apple
  ];

  const bushMat = new THREE.MeshLambertMaterial({ color: 0x76b463 });
  const flowerMats = [
    new THREE.MeshLambertMaterial({ color: 0xf7a4b5 }), // Pastel pink
    new THREE.MeshLambertMaterial({ color: 0xf9dc72 }), // Buttercup
    new THREE.MeshLambertMaterial({ color: 0xc5b2ec }), // Soft lavender
    new THREE.MeshLambertMaterial({ color: 0xfef8e6 }), // Daisy cream
  ];

  const cartWoodMat = new THREE.MeshLambertMaterial({ color: 0xb67f4d });
  const awningMats = [
    new THREE.MeshLambertMaterial({ color: 0x88c8b6 }), // Mint gingham feel
    new THREE.MeshLambertMaterial({ color: 0xf09b87 }), // Pastel coral
  ];

  const blobShadowMat = assetLoader.blobShadowTexture
    ? new THREE.MeshBasicMaterial({
        map: assetLoader.blobShadowTexture,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    : null;

  // Scratch colors for zero-GC night glow & sea tint interpolation
  const _dayWindowColor = new THREE.Color(0xdcf0f4);
  const _nightWindowColor = new THREE.Color(0xffe7a8);
  const _dayLanternColor = new THREE.Color(0xfff5dc);
  const _nightLanternColor = new THREE.Color(0xffe296);

  const resources = {
    textures: {
      railTrailTex,
      meadowVergeTex,
      cottageWallTex,
      roofShinglesTex,
    },
    geometries: {
      laneGeo,
      vergeGeo,
      outerMeadowGeo,
      sandBeachGeo,
      seaFoamGeo,
      coastalSeaGeo,
      creekWaterGeo,
      creekBankGeo,
      hillDomeGeo,
      curbGeo,
      fenceGeo,
      bridgeRailGeo,
      cottageWallGeo,
      cottagePlinthGeo,
      cottageGableGeo,
      cottageRoofGeo,
      cottageTrimGeo,
      cottageWindowsGeo,
      cottageShuttersGeo: cottageAccents.shutters,
      cottageFlowersGeo: cottageAccents.flowers,
      chimneyGeo,
      chimneyCapGeo,
      trunkGeo,
      canopyGeo,
      fruitGeo,
      bushGeo,
      bushBlossomGeo,
      lamppostFrameGeo,
      lanternGlobeGeo,
      lanternHaloGeo,
      cartWoodGeo: flowerCartGeos.wood,
      cartAwningGeo: flowerCartGeos.awning,
      cartBloomsAGeo: flowerCartGeos.bloomsA,
      cartBloomsBGeo: flowerCartGeos.bloomsB,
      benchGeo,
      shadowDiscGeo,
    },
    materials: {
      laneMat,
      vergeMat,
      outerMeadowMat,
      sandBeachMat,
      seaFoamMat,
      coastalSeaMat,
      hillMats,
      curbMat,
      fenceMat,
      bridgeWoodMat,
      creekBankMat,
      cottageWallMats,
      cottageRoofMats,
      cottageGableMat,
      cottagePlinthMat,
      cottageTrimMat,
      chimneyMat,
      shutterMats,
      windowGlowMat,
      lanternGlowMat,
      lanternHaloMat,
      lamppostFrameMat,
      trunkMat,
      canopyMats,
      fruitMats,
      bushMat,
      flowerMats,
      cartWoodMat,
      awningMats,
      blobShadowMat,
    },
    /** Expose shared emissive materials directly for inspection / lighting sync */
    windowEmissiveMaterials: [windowGlowMat],
    lanternEmissiveMaterials: [lanternGlowMat],
    /**
     * Smoothly drive cottage window & lamppost warm lantern glow (zero-GC).
     * @param {number} nightFactor 0 (daylight) .. 1 (Starlit Evening)
     */
    setNightGlow(nightFactor) {
      const f = Math.max(0, Math.min(1, nightFactor));
      // Warm cottage windows ramp gracefully during Sunset -> Starlit Evening
      windowGlowMat.color.lerpColors(_dayWindowColor, _nightWindowColor, f);
      windowGlowMat.emissiveIntensity = 0.08 + f * 1.38;

      // Trail lampposts ignite slightly earlier at dusk for cozy guidance
      const lampF = Math.min(1, f * 1.25);
      lanternGlowMat.color.lerpColors(_dayLanternColor, _nightLanternColor, lampF);
      lanternGlowMat.emissiveIntensity = 0.22 + lampF * 1.75;
      lanternHaloMat.opacity = lampF * 0.42;
    },
    /**
     * Sync coastal sea color subtly with the sky & sun mood (zero-GC).
     * @param {THREE.Color} seaColor
     * @param {THREE.Color} seaEmissive
     */
    setSeaMood(seaColor, seaEmissive) {
      coastalSeaMat.color.copy(seaColor);
      coastalSeaMat.emissive.copy(seaEmissive);
    },
  };

  return resources;
}

export class TrackChunk {
  /**
   * @param {number} variantIndex Layout variant index (0..3)
   * @param {ReturnType<typeof createTrackChunkResources>} resources Shared chunk resources
   */
  constructor(variantIndex, resources) {
    this.variantIndex = variantIndex % 4;
    this.resources = resources;

    this.group = new THREE.Group();
    this.group.name = `TrackChunk_${variantIndex}`;

    /**
     * Swaying fruit-tree canopy pivots updated in update(dt) with zero allocations.
     * @type {Array<{ node: THREE.Object3D, phase: number, speed: number, ampZ: number, ampX: number }>}
     */
    this.swayTargets = [];

    /**
     * Lantern halo meshes toggled visible only when dusk/night glow is active.
     * @type {THREE.Mesh[]}
     */
    this.lanternHalos = [];

    /** Direct references to shared emissive materials for lighting integration */
    this.windowEmissiveMaterials = resources.windowEmissiveMaterials;
    this.lanternEmissiveMaterials = resources.lanternEmissiveMaterials;

    /** Optional accent props that alternate cleanly on recycle for organic variety */
    this._recycleToggleA = null;
    this._recycleToggleB = null;
    this._recycleFlip = false;

    this._swayClock = variantIndex * 1.37;

    this._buildBaseTrack();
    this._buildHorizonBackdrop();
    this._buildVariantScenery(this.variantIndex);
  }

  /**
   * Build the 3 running lanes, timber curbs, and sunlit left/right meadow verges.
   */
  _buildBaseTrack() {
    const { geometries: g, materials: m } = this.resources;

    // 3 running lanes centered exactly at LANE_X = [-2.4, 0, 2.4]
    for (let i = 0; i < LANE_X.length; i++) {
      const laneMesh = new THREE.Mesh(g.laneGeo, m.laneMat);
      laneMesh.position.set(LANE_X[i], 0, 0);
      laneMesh.receiveShadow = true;
      this.group.add(laneMesh);
    }

    // Subtle painted timber rail-trail curbs at +/- 3.74m
    const leftCurb = new THREE.Mesh(g.curbGeo, m.curbMat);
    leftCurb.position.set(-(TRACK_HALF_WIDTH + 0.14), 0, 0);
    leftCurb.receiveShadow = true;
    this.group.add(leftCurb);

    const rightCurb = new THREE.Mesh(g.curbGeo, m.curbMat);
    rightCurb.position.set(TRACK_HALF_WIDTH + 0.14, 0, 0);
    rightCurb.receiveShadow = true;
    this.group.add(rightCurb);

    // Wide sunlit outer meadow verges extending to +/- 34m
    const leftVerge = new THREE.Mesh(g.vergeGeo, m.vergeMat);
    leftVerge.position.set(-VERGE_CENTER_X, -0.025, 0);
    leftVerge.receiveShadow = true;
    this.group.add(leftVerge);

    const rightVerge = new THREE.Mesh(g.vergeGeo, m.vergeMat);
    rightVerge.position.set(VERGE_CENTER_X, -0.025, 0);
    rightVerge.receiveShadow = true;
    this.group.add(rightVerge);
  }

  /**
   * Build distant rolling pastel hills on the inland (left) side and a sunlit
   * sandy shoreline + coastal sea strip on the seaside (right) horizon.
   */
  _buildHorizonBackdrop() {
    const { geometries: g, materials: m } = this.resources;

    // Extended inland meadow floor beyond -34m so wide screens never see a gap
    const farLeftMeadow = new THREE.Mesh(g.outerMeadowGeo, m.outerMeadowMat);
    farLeftMeadow.position.set(-72, -0.06, 0);
    this.group.add(farLeftMeadow);

    // Sunlit sandy bluff & coastal sea strip on the right horizon (+34m..+126m)
    const sandStrip = new THREE.Mesh(g.sandBeachGeo, m.sandBeachMat);
    sandStrip.position.set(34.5, -0.14, 0);
    this.group.add(sandStrip);

    const foamStrip = new THREE.Mesh(g.seaFoamGeo, m.seaFoamMat);
    foamStrip.position.set(38.4, -0.26, 0);
    this.group.add(foamStrip);

    const seaStrip = new THREE.Mesh(g.coastalSeaGeo, m.coastalSeaMat);
    seaStrip.position.set(84, -0.32, 0);
    this.group.add(seaStrip);

    // Rolling pastel hills along the left skyline (varied per chunk variant)
    const hillSpecs = [
      { x: -32 - (this.variantIndex % 2) * 5, z: -7, sx: 14, sy: 5.5, sz: 13, mat: 0 },
      { x: -42 + (this.variantIndex % 3) * 3, z: 8, sx: 18, sy: 8.2, sz: 15, mat: 1 },
      { x: -26, z: 12 - this.variantIndex * 2, sx: 10, sy: 3.4, sz: 9, mat: 2 },
    ];
    for (let i = 0; i < hillSpecs.length; i++) {
      const h = hillSpecs[i];
      const hill = new THREE.Mesh(g.hillDomeGeo, m.hillMats[h.mat]);
      hill.position.set(h.x, -0.2, h.z);
      hill.scale.set(h.sx, h.sy, h.sz);
      this.group.add(hill);
    }

    // Gentle low coastal grassy knolls near the right shoreline bluff
    const rightKnoll = new THREE.Mesh(g.hillDomeGeo, m.hillMats[(this.variantIndex + 1) % 3]);
    rightKnoll.position.set(27.5, -0.22, this.variantIndex % 2 === 0 ? -6 : 6);
    rightKnoll.scale.set(7.5, 2.4, 9.5);
    this.group.add(rightKnoll);
  }

  /**
   * Populate cozy village cottages, fruit trees, fences, bridge railings, flower carts,
   * and trail lampposts according to the chunk's curated layout variant.
   * @param {number} variant
   */
  _buildVariantScenery(variant) {
    switch (variant) {
      case 0: {
        // Variant 0: Sunny Village Hearth
        this._addPicketFence(-4.55, -12);
        this._addPicketFence(-4.55, 12);
        this._addPicketFence(4.55, -12);
        this._addPicketFence(4.55, 4);

        this._addCottage(-10.8, -3.5, Math.PI * 0.5, 0, 0, 0, 0.98);
        this._addCottage(12.2, 4.5, -Math.PI * 0.5, 2, 2, 1, 0.92);

        this._addFruitTree(-7.6, 8.8, 0, 0, 1.04);
        this._addFruitTree(-8.4, -12.6, 1, 2, 0.95);
        this._addFruitTree(7.8, -8.5, 2, 1, 1.08);
        this._addFruitTree(15.5, -11.5, 0, 0, 0.88);

        const cart = this._addFlowerCart(-5.7, 5.2, Math.PI * 0.5, 0);
        const bench = this._addBench(-5.4, 5.2, Math.PI, false);
        this._recycleToggleA = cart;
        this._recycleToggleB = bench;

        this._addBush(-5.4, -10.4, 0);
        this._addBush(5.4, 12.2, 1);

        this._addLamppost(-4.25, -8.5, 1);
        this._addLamppost(4.25, 8.5, -1);
        break;
      }

      case 1: {
        // Variant 1: Sunlit Orchard & Flower Market
        this._addPicketFence(-4.55, -12);
        this._addPicketFence(-4.55, 12);
        this._addPicketFence(4.55, -4);
        this._addPicketFence(4.55, 12);

        this._addCottage(10.8, -5.5, -Math.PI * 0.5, 1, 1, 2, 1.0);
        this._addCottage(-14.6, 8.5, Math.PI * 0.5, 0, 2, 0, 0.9);

        this._addFruitTree(-7.4, -9.2, 1, 1, 1.06);
        this._addFruitTree(-11.2, -1.5, 0, 0, 1.12);
        this._addFruitTree(-7.8, 7.6, 2, 2, 0.98);
        this._addFruitTree(7.8, 7.8, 0, 0, 1.04);
        this._addFruitTree(14.5, 10.2, 1, 1, 0.9);

        this._addFlowerCart(-5.7, -2.5, Math.PI * 0.5, 1);
        this._addBench(5.45, 2.5, Math.PI, true);

        this._addBush(-5.5, 3.2, 2);
        this._addBush(5.4, -12.0, 3);

        this._addLamppost(4.25, -8.0, -1);
        this._addLamppost(-4.25, 8.0, 1);
        break;
      }

      case 2: {
        // Variant 2: Coastal Creek & Wooden Bridge Crossing
        this._addBridgeSection();

        this._addCottage(-11.4, -11.5, Math.PI * 0.42, 2, 0, 1, 0.96);
        this._addCottage(11.6, 11.2, -Math.PI * 0.55, 0, 1, 0, 0.94);

        this._addFruitTree(-8.2, 10.6, 0, 2, 1.02);
        this._addFruitTree(8.0, -10.8, 1, 0, 1.05);
        this._addFruitTree(-15.8, -1.5, 2, 1, 0.92);

        this._addBush(-6.4, 5.2, 1);
        this._addBush(6.4, -5.2, 0);

        this._addLamppost(-4.28, -10.4, 1);
        this._addLamppost(4.28, 10.4, -1);
        break;
      }

      default: {
        // Variant 3: Seaside Cottages & Flower Promenade
        this._addPicketFence(-4.55, -4);
        this._addPicketFence(-4.55, 12);
        this._addPicketFence(4.55, -12);
        this._addPicketFence(4.55, 12);

        this._addCottage(-10.6, 3.5, Math.PI * 0.5, 1, 2, 2, 1.02);
        this._addCottage(11.2, -8.5, -Math.PI * 0.5, 0, 0, 1, 0.98);

        this._addFruitTree(-7.6, -10.4, 2, 0, 1.06);
        this._addFruitTree(-14.8, -7.2, 1, 1, 0.94);
        this._addFruitTree(8.0, 9.8, 0, 2, 1.0);
        this._addFruitTree(15.2, 2.5, 2, 0, 0.9);

        const cart = this._addFlowerCart(5.7, 3.8, -Math.PI * 0.5, 0);
        const bench = this._addBench(5.45, 3.8, Math.PI, false);
        this._recycleToggleA = cart;
        this._recycleToggleB = bench;

        this._addBush(-5.4, -11.5, 3);
        this._addBush(5.5, -2.5, 0);

        this._addLamppost(-4.25, -6.5, 1);
        this._addLamppost(4.25, 9.5, -1);
        break;
      }
    }
  }

  /**
   * Add a coastal creek crossing with charming weathered wooden bridge railings.
   */
  _addBridgeSection() {
    const { geometries: g, materials: m } = this.resources;

    // Weathered timber railings lining both edges of the bridge span (Z = -10..+10)
    const leftRail = new THREE.Mesh(g.bridgeRailGeo, m.bridgeWoodMat);
    leftRail.position.set(-4.15, 0, 0);
    this.group.add(leftRail);

    const rightRail = new THREE.Mesh(g.bridgeRailGeo, m.bridgeWoodMat);
    rightRail.position.set(4.15, 0, 0);
    this.group.add(rightRail);

    // Sparkling turquoise creek cutting underneath the outer verges on both sides
    const leftCreek = new THREE.Mesh(g.creekWaterGeo, m.coastalSeaMat);
    leftCreek.position.set(-(TRACK_HALF_WIDTH + 0.5 + (VERGE_WIDTH + 6) * 0.5), 0.015, 0);
    this.group.add(leftCreek);

    const rightCreek = new THREE.Mesh(g.creekWaterGeo, m.coastalSeaMat);
    rightCreek.position.set(TRACK_HALF_WIDTH + 0.5 + (VERGE_WIDTH + 6) * 0.5, 0.015, 0);
    this.group.add(rightCreek);

    // Smooth creek stone banks framing the water
    const bankOffsets = [-2.85, 2.85];
    for (let i = 0; i < bankOffsets.length; i++) {
      const z = bankOffsets[i];
      const leftBank = new THREE.Mesh(g.creekBankGeo, m.creekBankMat);
      leftBank.position.set(-(TRACK_HALF_WIDTH + 1.0 + (VERGE_WIDTH + 4) * 0.5), 0.03, z);
      this.group.add(leftBank);

      const rightBank = new THREE.Mesh(g.creekBankGeo, m.creekBankMat);
      rightBank.position.set(TRACK_HALF_WIDTH + 1.0 + (VERGE_WIDTH + 4) * 0.5, 0.03, z);
      this.group.add(rightBank);
    }
  }

  /**
   * Add a half-timber cozy village cottage with pitched shingled roof, chimney,
   * arched door, warm glowing windows, shutters, and pastel flowerboxes.
   */
  _addCottage(x, z, rotY, wallIdx, roofIdx, shutterIdx, scale = 1) {
    const { geometries: g, materials: m } = this.resources;
    const cottage = new THREE.Group();
    cottage.position.set(x, 0, z);
    cottage.rotation.y = rotY;
    cottage.scale.setScalar(scale);

    // Stone plinth
    const plinth = new THREE.Mesh(g.cottagePlinthGeo, m.cottagePlinthMat);
    plinth.position.y = 0.21;
    cottage.add(plinth);

    // Half-timber plaster walls
    const walls = new THREE.Mesh(g.cottageWallGeo, m.cottageWallMats[wallIdx % m.cottageWallMats.length]);
    walls.position.y = 1.65;
    cottage.add(walls);

    // Gable end triangles
    const gables = new THREE.Mesh(g.cottageGableGeo, m.cottageGableMat);
    gables.position.y = 3.16;
    cottage.add(gables);

    // Pitched scalloped shingle roof
    const roof = new THREE.Mesh(g.cottageRoofGeo, m.cottageRoofMats[roofIdx % m.cottageRoofMats.length]);
    roof.position.y = 3.02;
    cottage.add(roof);

    // Timber trim, ridge beam, front door, window frames & flowerboxes
    const trim = new THREE.Mesh(g.cottageTrimGeo, m.cottageTrimMat);
    cottage.add(trim);

    // Warm glowing arched windows (shared emissive material)
    const windows = new THREE.Mesh(g.cottageWindowsGeo, m.windowGlowMat);
    cottage.add(windows);

    // Painted wooden shutters
    const shutters = new THREE.Mesh(
      g.cottageShuttersGeo,
      m.shutterMats[shutterIdx % m.shutterMats.length]
    );
    cottage.add(shutters);

    // Pastel windowbox flowers
    const blooms = new THREE.Mesh(
      g.cottageFlowersGeo,
      m.flowerMats[(wallIdx + shutterIdx) % m.flowerMats.length]
    );
    cottage.add(blooms);

    // Cozy brick chimney + pot cap
    const chimney = new THREE.Mesh(g.chimneyGeo, m.chimneyMat);
    chimney.position.set(1.45, 4.95, -0.82);
    cottage.add(chimney);

    const chimneyCap = new THREE.Mesh(g.chimneyCapGeo, m.cottagePlinthMat);
    chimneyCap.position.set(1.45, 5.76, -0.82);
    cottage.add(chimneyCap);

    this.group.add(cottage);
    return cottage;
  }

  /**
   * Add a stylized rounded fruit tree and register its canopy pivot in swayTargets.
   */
  _addFruitTree(x, z, canopyIdx, fruitIdx, scale = 1) {
    const { geometries: g, materials: m } = this.resources;
    const tree = new THREE.Group();
    tree.position.set(x, 0, z);
    tree.scale.setScalar(scale);

    // Grounded soft contact shadow
    if (m.blobShadowMat) {
      const shadow = new THREE.Mesh(g.shadowDiscGeo, m.blobShadowMat);
      shadow.position.y = 0.02;
      shadow.scale.setScalar(3.3);
      tree.add(shadow);
    }

    const trunk = new THREE.Mesh(g.trunkGeo, m.trunkMat);
    tree.add(trunk);

    const canopyPivot = new THREE.Group();
    canopyPivot.position.y = 2.05;
    canopyPivot.rotation.y = (x * 1.7 + z * 0.9) % (Math.PI * 2);

    const canopy = new THREE.Mesh(g.canopyGeo, m.canopyMats[canopyIdx % m.canopyMats.length]);
    canopyPivot.add(canopy);

    const fruits = new THREE.Mesh(g.fruitGeo, m.fruitMats[fruitIdx % m.fruitMats.length]);
    canopyPivot.add(fruits);

    tree.add(canopyPivot);
    this.group.add(tree);

    this.swayTargets.push({
      node: canopyPivot,
      phase: (x * 0.43 + z * 0.29 + this.variantIndex * 1.1) % (Math.PI * 2),
      speed: 1.55 + ((Math.abs(Math.round(x + z)) % 4) * 0.16),
      ampZ: 0.042 + ((Math.abs(Math.round(x)) % 3) * 0.008),
      ampX: 0.024,
    });

    return tree;
  }

  /**
   * Add an 8m white picket fence segment along Z.
   */
  _addPicketFence(x, z) {
    const { geometries: g, materials: m } = this.resources;
    const fence = new THREE.Mesh(g.fenceGeo, m.fenceMat);
    fence.position.set(x, 0, z);
    this.group.add(fence);
    return fence;
  }

  /**
   * Add a rustic wooden flower cart overflowing with pastel blooms.
   */
  _addFlowerCart(x, z, rotY, awningIdx) {
    const { geometries: g, materials: m } = this.resources;
    const cart = new THREE.Group();
    cart.position.set(x, 0, z);
    cart.rotation.y = rotY;

    if (m.blobShadowMat) {
      const shadow = new THREE.Mesh(g.shadowDiscGeo, m.blobShadowMat);
      shadow.position.y = 0.02;
      shadow.scale.set(1.8, 2.3, 1);
      cart.add(shadow);
    }

    const wood = new THREE.Mesh(g.cartWoodGeo, m.cartWoodMat);
    cart.add(wood);

    const awning = new THREE.Mesh(g.cartAwningGeo, m.awningMats[awningIdx % m.awningMats.length]);
    cart.add(awning);

    const bloomsA = new THREE.Mesh(g.cartBloomsAGeo, m.flowerMats[awningIdx % m.flowerMats.length]);
    cart.add(bloomsA);

    const bloomsB = new THREE.Mesh(
      g.cartBloomsBGeo,
      m.flowerMats[(awningIdx + 1) % m.flowerMats.length]
    );
    cart.add(bloomsB);

    this.group.add(cart);
    return cart;
  }

  /**
   * Add a cozy wooden roadside garden bench.
   */
  _addBench(x, z, rotY, visible = true) {
    const { geometries: g, materials: m } = this.resources;
    const bench = new THREE.Mesh(g.benchGeo, m.bridgeWoodMat);
    bench.position.set(x, 0, z);
    bench.rotation.y = rotY;
    bench.visible = visible;
    this.group.add(bench);
    return bench;
  }

  /**
   * Add a soft pastel bush & wildflower accent tuft.
   */
  _addBush(x, z, flowerIdx) {
    const { geometries: g, materials: m } = this.resources;
    const bushGroup = new THREE.Group();
    bushGroup.position.set(x, 0, z);
    bushGroup.rotation.y = (x + z) * 0.5;

    const foliage = new THREE.Mesh(g.bushGeo, m.bushMat);
    bushGroup.add(foliage);

    const blossoms = new THREE.Mesh(
      g.bushBlossomGeo,
      m.flowerMats[flowerIdx % m.flowerMats.length]
    );
    bushGroup.add(blossoms);

    this.group.add(bushGroup);
    return bushGroup;
  }

  /**
   * Add a cozy storybook village lamppost facing inward toward the rail-trail.
   * @param {number} x
   * @param {number} z
   * @param {number} faceDir +1 for left side (arm points +X), -1 for right side (arm points -X)
   */
  _addLamppost(x, z, faceDir) {
    const { geometries: g, materials: m } = this.resources;
    const lamp = new THREE.Group();
    lamp.position.set(x, 0, z);
    if (faceDir < 0) {
      lamp.rotation.y = Math.PI;
    }

    const frame = new THREE.Mesh(g.lamppostFrameGeo, m.lamppostFrameMat);
    lamp.add(frame);

    const globe = new THREE.Mesh(g.lanternGlobeGeo, m.lanternGlowMat);
    globe.position.set(0.56, 3.47, 0);
    lamp.add(globe);

    const halo = new THREE.Mesh(g.lanternHaloGeo, m.lanternHaloMat);
    halo.position.set(0.56, 3.47, 0);
    halo.visible = false;
    lamp.add(halo);
    this.lanternHalos.push(halo);

    this.group.add(lamp);
    return lamp;
  }

  /**
   * Return the trailing (-Z) world edge of this chunk (used for exact recycling).
   * @returns {number}
   */
  getBackEdgeZ() {
    return this.group.position.z - HALF_CHUNK;
  }

  /**
   * Lightweight zero-GC hook called whenever this chunk recycles to the far horizon.
   */
  onRecycle() {
    if (this._recycleToggleA && this._recycleToggleB) {
      this._recycleFlip = !this._recycleFlip;
      this._recycleToggleA.visible = !this._recycleFlip;
      this._recycleToggleB.visible = this._recycleFlip;
    }
  }

  /**
   * Gently sway rounded fruit trees in the coastal breeze and toggle lantern halos.
   * Strictly zero allocations per frame.
   * @param {number} dt Delta time in seconds
   * @param {number} [nightFactor=0] Current twilight/evening intensity (0..1)
   */
  update(dt, nightFactor = 0) {
    this._swayClock += dt;
    const t = this._swayClock;

    const targets = this.swayTargets;
    for (let i = 0; i < targets.length; i++) {
      const s = targets[i];
      const angle = t * s.speed + s.phase;
      s.node.rotation.z = Math.sin(angle) * s.ampZ;
      s.node.rotation.x = Math.cos(angle * 0.73) * s.ampX;
    }

    const showHalo = nightFactor > 0.06;
    const halos = this.lanternHalos;
    for (let i = 0; i < halos.length; i++) {
      halos[i].visible = showHalo;
    }
  }

  /**
   * Reset recycle toggles and sway clock cleanly on new run / menu reset.
   */
  reset() {
    this._recycleFlip = false;
    if (this._recycleToggleA && this._recycleToggleB) {
      this._recycleToggleA.visible = true;
      this._recycleToggleB.visible = false;
    }
    this._swayClock = this.variantIndex * 1.37;
  }
}

export default TrackChunk;
