/**
 * Sunny Stroll — Cozy Animal Crossing-Inspired Chibi 3D Runner Mesh
 * Faithful to /public/assets/reference/runner_turnaround.png (~1.52m standing height):
 *   - 2-heads-tall chibi silhouette with expressive oval eyes, catchlights, rosy cheeks & smile
 *   - Pastel mint cap (#92C8B3) with curved brim, top button, back strap cutout & front-left daisy pin
 *   - Caramel-brown fluffy hair (#8C5D3C) with bangs, side locks & back tufts
 *   - Peach-and-cream horizontal striped hoodie (#F4A98E / #FAF4E6) with draped hood, kangaroo pocket & drawstrings
 *   - Woven tan crossbody satchel (#C8A26B) with bobbing hip bag & diagonal strap
 *   - Denim-blue cuffed shorts (#6488A6), cream socks & sunny yellow sneakers (#F2C94C)
 *   - Pre-allocated Cloud Boots wings, Magnet Basket golden ring/sparkles, effectsGroup & blob shadow
 *
 * ZERO allocations inside updateAnimation(dt, state).
 */

import * as THREE from 'three';

const MENU_YAW = -0.26; // Facing playfully toward camera, showcasing smile, daisy pin & satchel
const PLAY_YAW = -Math.PI; // Facing -Z down the rail trail
const BONK_YAW = -0.52; // Turned partway toward camera for cozy dizzy sit-down

const BASE_PELVIS_Y = 0.4;
const BASE_ROLL_PIVOT_Y = 0.42;
const BASE_EFFECTS_Y = 0.85;

/**
 * Shortest-angle wrap to [-PI, PI].
 * @param {number} angle
 * @returns {number}
 */
function wrapAngle(angle) {
  let a = (angle + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

/**
 * Clamp value between min and max.
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Exponential smoothing factor for framerate-independent lerps.
 * @param {number} speed
 * @param {number} dt
 * @returns {number}
 */
function dampFactor(speed, dt) {
  return 1 - Math.exp(-speed * dt);
}

export class RunnerMesh {
  /**
   * @param {import('../core/AssetLoader.js').AssetLoader | null} [assetLoader]
   */
  constructor(assetLoader = null) {
    this.assetLoader = assetLoader;

    /** @type {THREE.BufferGeometry[]} */
    this._geometries = [];
    /** @type {THREE.Material[]} */
    this._materials = [];
    /** @type {THREE.Texture[]} */
    this._textures = [];

    // Root container positioned at world (x, y, z) by PlayerController
    this.group = new THREE.Group();
    this.group.name = 'ChibiRunnerRoot';

    // Shared torso-centered anchor for external Stage 3 VFX (e.g., Bubble Shield dome)
    this.effectsGroup = new THREE.Group();
    this.effectsGroup.name = 'RunnerEffectsGroup';
    this.effectsGroup.position.set(0, BASE_EFFECTS_Y, 0);
    this.group.add(this.effectsGroup);

    // Motion container handles world-space lane banking, squash/stretch, stumble wobble
    this.motionGroup = new THREE.Group();
    this.motionGroup.name = 'RunnerMotionGroup';
    this.group.add(this.motionGroup);

    // Heading container handles Menu -> Playing -> GameOver yaw rotation
    this.headingGroup = new THREE.Group();
    this.headingGroup.name = 'RunnerHeadingGroup';
    this.headingGroup.rotation.y = MENU_YAW;
    this.motionGroup.add(this.headingGroup);

    // Roll pivot centered at torso/hips so forward somersault tucks tightly below ARCH_CLEARANCE_Y (0.98m)
    this.rollPivot = new THREE.Group();
    this.rollPivot.name = 'RunnerRollPivot';
    this.rollPivot.position.set(0, BASE_ROLL_PIVOT_Y, 0);
    this.headingGroup.add(this.rollPivot);

    // Pre-bake procedural cozy textures once (zero runtime allocation)
    this._hoodieStripeTex = this._createStripedHoodieTexture();
    this._wovenSatchelTex = this._createWovenSatchelTexture();

    // Shared materials
    this._mats = this._createMaterials();

    // Build articulated chibi runner parts
    this._buildShadow(assetLoader);
    this._buildCharacter();

    // Pre-allocated animation state (zero heap allocations during updateAnimation)
    this._animTime = 0;
    this._runCycle = 0;
    this._lastHalfStep = -1;
    this._currentYaw = MENU_YAW;
    this._bankZ = 0;
    this._yawLead = 0;
    this._scaleX = 1;
    this._scaleY = 1;
    this._scaleZ = 1;
    this._landingSquash = 0;
    this._wasGrounded = true;
    this._blinkTimer = 2.6;
    this._blinkPhase = 0;
    this._wingPhase = 0;
    this._magnetPhase = 0;
    this._bonkTime = 0;
    this._rollBlend = 0;
    this._bonkBlend = 0;
  }

  /**
   * Track created geometries for clean disposal.
   * @template {THREE.BufferGeometry} T
   * @param {T} geo
   * @returns {T}
   */
  _trackGeo(geo) {
    this._geometries.push(geo);
    return geo;
  }

  /**
   * Track created materials for clean disposal.
   * @template {THREE.Material} T
   * @param {T} mat
   * @returns {T}
   */
  _trackMat(mat) {
    this._materials.push(mat);
    return mat;
  }

  /**
   * Pre-bake crisp horizontal peach (#F4A98E) & cream (#FAF4E6) hoodie stripe texture once.
   * @returns {THREE.CanvasTexture | null}
   */
  _createStripedHoodieTexture() {
    if (typeof document === 'undefined') return null;
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // 9 horizontal bands matching runner_turnaround.png stripe rhythm
    const bands = 9;
    const bandH = size / bands;
    for (let i = 0; i < bands; i++) {
      const isPeach = i % 2 === 0;
      const y = i * bandH;
      ctx.fillStyle = isPeach ? '#F4A98E' : '#FAF4E6';
      ctx.fillRect(0, y, size, bandH + 1);

      // Subtle cozy stitched fabric warmth along stripe edge
      ctx.fillStyle = isPeach ? 'rgba(218, 134, 106, 0.22)' : 'rgba(225, 206, 178, 0.16)';
      ctx.fillRect(0, y + bandH - 2, size, 2);
    }

    // Fine subtle knit texture dots
    ctx.fillStyle = 'rgba(255, 252, 245, 0.08)';
    for (let y = 4; y < size; y += 8) {
      for (let x = (y % 16 === 0 ? 0 : 4); x < size; x += 8) {
        ctx.fillRect(x, y, 2, 2);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    this._textures.push(tex);
    return tex;
  }

  /**
   * Pre-bake cozy woven rattan satchel texture (#C8A26B) once.
   * @returns {THREE.CanvasTexture | null}
   */
  _createWovenSatchelTexture() {
    if (typeof document === 'undefined') return null;
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#C8A26B';
    ctx.fillRect(0, 0, size, size);

    const cell = 16;
    for (let row = 0; row < size / cell; row++) {
      for (let col = 0; col < size / cell; col++) {
        const x = col * cell;
        const y = row * cell;
        const alt = (row + col) % 2 === 0;
        ctx.fillStyle = alt ? '#D6B37C' : '#B89058';
        ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);

        // Weave cross-rib shadow
        ctx.fillStyle = 'rgba(122, 84, 42, 0.28)';
        if (alt) {
          ctx.fillRect(x, y + cell - 2, cell, 2);
        } else {
          ctx.fillRect(x + cell - 2, y, 2, cell);
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1.5, 1.5);
    tex.needsUpdate = true;
    this._textures.push(tex);
    return tex;
  }

  /**
   * Create all shared cozy chibi materials.
   */
  _createMaterials() {
    const std = (color, roughness = 0.82, metalness = 0.02, extra = null) =>
      this._trackMat(
        new THREE.MeshStandardMaterial({
          color,
          roughness,
          metalness,
          ...(extra || {}),
        })
      );

    return {
      skin: std(0xfad9c1, 0.78),
      earInner: std(0xe7b698, 0.85),
      nose: std(0xebb091, 0.72),
      blush: this._trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xf49a8b,
          roughness: 0.86,
          metalness: 0,
          transparent: true,
          opacity: 0.74,
        })
      ),
      eye: std(0x472c1e, 0.16, 0.06),
      eyeShine: std(0xffffff, 0.1, 0, {
        emissive: 0xffffff,
        emissiveIntensity: 0.35,
      }),
      mouth: std(0x5d3725, 0.65),
      hair: std(0x8c5d3c, 0.84),
      hairDark: std(0x764c2f, 0.88),
      capMint: std(0x92c8b3, 0.78),
      capMintTrim: std(0x7bb49e, 0.82),
      capMintUnder: std(0x6fa690, 0.86),
      daisyPetal: std(0xfffdf5, 0.72, 0, {
        emissive: 0xfff8e6,
        emissiveIntensity: 0.08,
      }),
      daisyCenter: std(0xf4c430, 0.65, 0.05, {
        emissive: 0xf4c430,
        emissiveIntensity: 0.12,
      }),
      hoodieStriped: this._trackMat(
        new THREE.MeshStandardMaterial({
          color: this._hoodieStripeTex ? 0xffffff : 0xf4a98e,
          map: this._hoodieStripeTex || null,
          roughness: 0.86,
          metalness: 0,
        })
      ),
      hoodiePeach: std(0xf4a98e, 0.86),
      hoodiePeachShade: std(0xde9176, 0.9),
      cream: std(0xfaf4e6, 0.82),
      sockBand: std(0xe4cfb0, 0.86),
      satchelWoven: this._trackMat(
        new THREE.MeshStandardMaterial({
          color: this._wovenSatchelTex ? 0xffffff : 0xc8a26b,
          map: this._wovenSatchelTex || null,
          roughness: 0.88,
          metalness: 0,
        })
      ),
      satchelStrap: std(0x9c6c44, 0.78),
      satchelClasp: std(0x825533, 0.72),
      denim: std(0x6488a6, 0.88),
      denimCuff: std(0x799dbb, 0.86),
      denimPocket: std(0x557794, 0.9),
      sneakerYellow: std(0xf2c94c, 0.68, 0.03),
      sneakerSole: std(0xfaf4e6, 0.78),
      sneakerLace: std(0xffffff, 0.75),
      wingWhite: std(0xfffdf8, 0.48, 0.02, {
        emissive: 0xdff4ff,
        emissiveIntensity: 0.22,
      }),
      wingSky: std(0x8fd0f5, 0.45, 0.04, {
        emissive: 0x76c2f0,
        emissiveIntensity: 0.26,
      }),
      magnetGold: std(0xffd24d, 0.28, 0.45, {
        emissive: 0xffb830,
        emissiveIntensity: 0.55,
      }),
      magnetSparkle: std(0xfff4b8, 0.2, 0.2, {
        emissive: 0xffd75e,
        emissiveIntensity: 0.75,
      }),
    };
  }

  /**
   * Build lightweight ground blob shadow plane using assetLoader.blobShadowTexture.
   * @param {import('../core/AssetLoader.js').AssetLoader | null} assetLoader
   */
  _buildShadow(assetLoader) {
    let shadowTex = assetLoader && assetLoader.blobShadowTexture ? assetLoader.blobShadowTexture : null;
    if (!shadowTex && typeof document !== 'undefined') {
      const size = 64;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
        grad.addColorStop(0, 'rgba(68, 49, 34, 0.46)');
        grad.addColorStop(0.6, 'rgba(68, 49, 34, 0.22)');
        grad.addColorStop(1, 'rgba(68, 49, 34, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);
        shadowTex = new THREE.CanvasTexture(canvas);
        shadowTex.colorSpace = THREE.SRGBColorSpace;
        this._textures.push(shadowTex);
      }
    }

    const shadowGeo = this._trackGeo(new THREE.PlaneGeometry(1.16, 1.16));
    this._shadowMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex || null,
        color: shadowTex ? 0xffffff : 0x443122,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      })
    );
    this.shadowMesh = new THREE.Mesh(shadowGeo, this._shadowMat);
    this.shadowMesh.name = 'RunnerBlobShadow';
    this.shadowMesh.rotation.x = -Math.PI * 0.5;
    this.shadowMesh.position.set(0, 0.03, 0);
    this.shadowMesh.renderOrder = 1;
    this.group.add(this.shadowMesh);
  }

  /**
   * Assemble full articulated chibi runner hierarchy (local +Z = front, +X = left, -X = right).
   */
  _buildCharacter() {
    const m = this._mats;

    // Pelvis group sits inside rollPivot so resting world Y of pelvis = 0.40m (feet rest cleanly at 0.00m)
    this.pelvisGroup = new THREE.Group();
    this.pelvisGroup.name = 'PelvisGroup';
    this.pelvisGroup.position.set(0, BASE_PELVIS_Y - BASE_ROLL_PIVOT_Y, 0);
    this.rollPivot.add(this.pelvisGroup);

    // 1. Denim Shorts Pelvis + Stitched Back Pockets
    const shortsBodyGeo = this._trackGeo(new THREE.CylinderGeometry(0.185, 0.2, 0.145, 20));
    const shortsBody = new THREE.Mesh(shortsBodyGeo, m.denim);
    shortsBody.position.set(0, 0.0, 0);
    shortsBody.scale.set(1.08, 1, 0.92);
    shortsBody.castShadow = true;
    this.pelvisGroup.add(shortsBody);

    const shortsBottomGeo = this._trackGeo(new THREE.SphereGeometry(0.195, 16, 10));
    const shortsBottom = new THREE.Mesh(shortsBottomGeo, m.denim);
    shortsBottom.position.set(0, -0.045, 0);
    shortsBottom.scale.set(1.05, 0.45, 0.88);
    this.pelvisGroup.add(shortsBottom);

    // Back pockets (charming detail visible from behind while running!)
    const pocketGeo = this._trackGeo(new THREE.BoxGeometry(0.105, 0.085, 0.02));
    for (let side = -1; side <= 1; side += 2) {
      const pocket = new THREE.Mesh(pocketGeo, m.denimPocket);
      pocket.position.set(side * 0.092, -0.012, -0.172);
      pocket.rotation.y = side * -0.18;
      this.pelvisGroup.add(pocket);
    }

    // 2. Articulated Legs + Cuffed Shorts + Cream Socks + Yellow Sneakers + Cloud Boots Wings
    this.leftLegPivot = this._buildLeg(1);
    this.rightLegPivot = this._buildLeg(-1);
    this.pelvisGroup.add(this.leftLegPivot);
    this.pelvisGroup.add(this.rightLegPivot);

    // 3. Torso (Striped Hoodie, Draped Hood, Kangaroo Pocket, Drawstrings, Satchel)
    this.torsoGroup = new THREE.Group();
    this.torsoGroup.name = 'TorsoGroup';
    this.torsoGroup.position.set(0, 0.05, 0);
    this.pelvisGroup.add(this.torsoGroup);

    this._buildHoodieTorso();
    this._buildCrossbodySatchel();

    // 4. Articulated Striped Arms + Peach Hands
    const leftArm = this._buildArm(1);
    this.leftArmPivot = leftArm.shoulder;
    this.leftForearmPivot = leftArm.elbow;
    this.torsoGroup.add(this.leftArmPivot);

    const rightArm = this._buildArm(-1);
    this.rightArmPivot = rightArm.shoulder;
    this.rightForearmPivot = rightArm.elbow;
    this.torsoGroup.add(this.rightArmPivot);

    // 5. Large Expressive Chibi Head + Fluffy Caramel Hair + Pastel Mint Cap + Daisy Pin
    this.headGroup = new THREE.Group();
    this.headGroup.name = 'HeadGroup';
    this.headGroup.position.set(0, 0.39, 0);
    this.torsoGroup.add(this.headGroup);

    this._buildHeadAndFace();
    this._buildFluffyHair();
    this._buildMintCap();
    this._buildBonkStars();
  }

  /**
   * Build one articulated leg (+1 = left, -1 = right).
   * Hip joint sits at local y = -0.02 inside pelvisGroup (world y = 0.38); sole bottom sits at world y = 0.00.
   * @param {number} side
   */
  _buildLeg(side) {
    const m = this._mats;
    const pivot = new THREE.Group();
    pivot.name = side > 0 ? 'LeftLegPivot' : 'RightLegPivot';
    pivot.position.set(side * 0.105, -0.02, 0);

    // Denim shorts thigh tube
    const thighGeo = this._trackGeo(new THREE.CylinderGeometry(0.092, 0.096, 0.145, 16));
    const thigh = new THREE.Mesh(thighGeo, m.denim);
    thigh.position.set(0, -0.072, 0);
    thigh.castShadow = true;
    pivot.add(thigh);

    // Rolled denim cuff hem
    const cuffGeo = this._trackGeo(new THREE.CylinderGeometry(0.104, 0.102, 0.044, 16));
    const cuff = new THREE.Mesh(cuffGeo, m.denimCuff);
    cuff.position.set(0, -0.145, 0);
    pivot.add(cuff);

    // Peach chibi lower leg / knee
    const calfGeo = this._trackGeo(new THREE.CylinderGeometry(0.064, 0.06, 0.095, 14));
    const calf = new THREE.Mesh(calfGeo, m.skin);
    calf.position.set(0, -0.198, 0);
    pivot.add(calf);

    // Cream sock + subtle ribbed cuff band
    const sockGeo = this._trackGeo(new THREE.CylinderGeometry(0.067, 0.065, 0.088, 14));
    const sock = new THREE.Mesh(sockGeo, m.cream);
    sock.position.set(0, -0.258, 0);
    pivot.add(sock);

    const sockBandGeo = this._trackGeo(new THREE.TorusGeometry(0.066, 0.008, 8, 16));
    const sockBand = new THREE.Mesh(sockBandGeo, m.sockBand);
    sockBand.rotation.x = Math.PI * 0.5;
    sockBand.position.set(0, -0.22, 0);
    pivot.add(sockBand);

    // Foot + Sunny Yellow Sneaker (bottom of sole at y = -0.38 -> world y = 0.00)
    const footGroup = new THREE.Group();
    footGroup.position.set(0, -0.295, 0);
    pivot.add(footGroup);

    // Chunky cream rubber sole (bottom at y = -0.085 relative to footGroup => -0.38 total)
    const soleGeo = this._trackGeo(new THREE.CylinderGeometry(0.078, 0.082, 0.036, 16));
    const sole = new THREE.Mesh(soleGeo, m.sneakerSole);
    sole.scale.set(1.0, 1.0, 1.48);
    sole.position.set(0, -0.067, 0.036);
    sole.castShadow = true;
    footGroup.add(sole);

    // Yellow sneaker body (heel + sculpted forefoot vamp)
    const shoeUpperGeo = this._trackGeo(new THREE.SphereGeometry(0.082, 16, 12));
    const shoeUpper = new THREE.Mesh(shoeUpperGeo, m.sneakerYellow);
    shoeUpper.scale.set(0.96, 0.72, 1.42);
    shoeUpper.position.set(0, -0.025, 0.036);
    shoeUpper.castShadow = true;
    footGroup.add(shoeUpper);

    // Ankle collar cushion
    const collarGeo = this._trackGeo(new THREE.TorusGeometry(0.065, 0.017, 8, 16));
    const collar = new THREE.Mesh(collarGeo, m.sneakerYellow);
    collar.rotation.x = Math.PI * 0.5;
    collar.position.set(0, 0.014, -0.008);
    footGroup.add(collar);

    // Cute cream toe cap bumper
    const toeCapGeo = this._trackGeo(new THREE.SphereGeometry(0.062, 12, 10));
    const toeCap = new THREE.Mesh(toeCapGeo, m.sneakerSole);
    toeCap.scale.set(1.04, 0.62, 0.72);
    toeCap.position.set(0, -0.044, 0.118);
    footGroup.add(toeCap);

    // Crisp white sneaker laces (two bars + tongue accent)
    const tongueGeo = this._trackGeo(new THREE.BoxGeometry(0.064, 0.045, 0.024));
    const tongue = new THREE.Mesh(tongueGeo, m.sneakerLace);
    tongue.position.set(0, 0.012, 0.056);
    tongue.rotation.x = -0.35;
    footGroup.add(tongue);

    const laceGeo = this._trackGeo(new THREE.CapsuleGeometry(0.008, 0.048, 4, 8));
    for (let i = 0; i < 2; i++) {
      const lace = new THREE.Mesh(laceGeo, m.sneakerLace);
      lace.rotation.z = Math.PI * 0.5;
      lace.position.set(0, 0.008 - i * 0.016, 0.072 + i * 0.024);
      footGroup.add(lace);
    }

    // Pre-allocated Cloud Boots fluttering wing on outer side of sneaker
    const wingPivot = this._buildCloudWing(side);
    wingPivot.position.set(side * 0.082, 0.002, -0.015);
    wingPivot.visible = false;
    footGroup.add(wingPivot);

    if (side > 0) {
      this.leftFootGroup = footGroup;
      this.leftWingPivot = wingPivot;
    } else {
      this.rightFootGroup = footGroup;
      this.rightWingPivot = wingPivot;
    }

    return pivot;
  }

  /**
   * Build cute layered pastel white & sky-blue sneaker wing for Cloud Boots power-up.
   * @param {number} side (+1 left, -1 right)
   */
  _buildCloudWing(side) {
    const m = this._mats;
    const wingPivot = new THREE.Group();
    wingPivot.name = side > 0 ? 'LeftCloudWing' : 'RightCloudWing';

    const featherGeo = this._trackGeo(new THREE.SphereGeometry(0.052, 10, 8));

    // Top primary white feather
    const f1 = new THREE.Mesh(featherGeo, m.wingWhite);
    f1.scale.set(0.32, 0.65, 2.25);
    f1.position.set(side * 0.032, 0.055, -0.088);
    f1.rotation.x = 0.28;
    f1.rotation.y = side * 0.22;
    wingPivot.add(f1);

    // Middle sky-blue accent feather
    const f2 = new THREE.Mesh(featherGeo, m.wingSky);
    f2.scale.set(0.28, 0.55, 1.85);
    f2.position.set(side * 0.028, 0.015, -0.076);
    f2.rotation.x = 0.05;
    f2.rotation.y = side * 0.18;
    wingPivot.add(f2);

    // Lower soft white feather
    const f3 = new THREE.Mesh(featherGeo, m.wingWhite);
    f3.scale.set(0.26, 0.48, 1.4);
    f3.position.set(side * 0.022, -0.024, -0.056);
    f3.rotation.x = -0.18;
    f3.rotation.y = side * 0.14;
    wingPivot.add(f3);

    return wingPivot;
  }

  /**
   * Build striped peach-and-cream hoodie torso, bottom hem, kangaroo pocket, draped back hood & drawstrings.
   */
  _buildHoodieTorso() {
    const m = this._mats;

    // Cozy pear/bell-shaped chibi hoodie silhouette via LatheGeometry for clean horizontal stripe UVs
    const profile = [
      new THREE.Vector2(0.165, 0.0),
      new THREE.Vector2(0.205, 0.03),
      new THREE.Vector2(0.226, 0.095),
      new THREE.Vector2(0.214, 0.205),
      new THREE.Vector2(0.185, 0.315),
      new THREE.Vector2(0.145, 0.375),
      new THREE.Vector2(0.102, 0.405),
    ];
    const torsoGeo = this._trackGeo(new THREE.LatheGeometry(profile, 24));
    const torsoMesh = new THREE.Mesh(torsoGeo, m.hoodieStriped);
    torsoMesh.scale.set(1.06, 1.0, 0.92);
    torsoMesh.castShadow = true;
    this.torsoGroup.add(torsoMesh);

    // Soft solid peach bottom ribbed hem
    const hemGeo = this._trackGeo(new THREE.TorusGeometry(0.198, 0.028, 10, 24));
    const hem = new THREE.Mesh(hemGeo, m.hoodiePeach);
    hem.rotation.x = Math.PI * 0.5;
    hem.scale.set(1.06, 0.92, 1.0);
    hem.position.set(0, 0.022, 0);
    this.torsoGroup.add(hem);

    // Cozy front kangaroo pocket
    const pocketGeo = this._trackGeo(new THREE.SphereGeometry(0.115, 16, 12));
    const pocket = new THREE.Mesh(pocketGeo, m.hoodiePeach);
    pocket.scale.set(1.26, 0.72, 0.46);
    pocket.position.set(0, 0.105, 0.174);
    this.torsoGroup.add(pocket);

    // Subtle pocket opening seams on left & right sides
    const slitGeo = this._trackGeo(new THREE.CapsuleGeometry(0.008, 0.068, 4, 6));
    for (let side = -1; side <= 1; side += 2) {
      const slit = new THREE.Mesh(slitGeo, m.hoodiePeachShade);
      slit.position.set(side * 0.108, 0.104, 0.192);
      slit.rotation.z = side * -0.32;
      slit.rotation.y = side * 0.42;
      this.torsoGroup.add(slit);
    }

    // Soft collar fold around the neckline
    const collarGeo = this._trackGeo(new THREE.TorusGeometry(0.125, 0.036, 10, 20));
    const collar = new THREE.Mesh(collarGeo, m.hoodiePeach);
    collar.rotation.x = Math.PI * 0.5 + 0.14;
    collar.position.set(0, 0.378, -0.015);
    this.torsoGroup.add(collar);

    // Draped cozy hood resting on upper back (prominent in behind-runner camera!)
    const hoodGroup = new THREE.Group();
    hoodGroup.position.set(0, 0.335, -0.148);
    this.torsoGroup.add(hoodGroup);

    const hoodOuterGeo = this._trackGeo(new THREE.SphereGeometry(0.148, 18, 14));
    const hoodOuter = new THREE.Mesh(hoodOuterGeo, m.hoodiePeach);
    hoodOuter.scale.set(1.16, 0.74, 0.88);
    hoodOuter.rotation.x = 0.42;
    hoodOuter.castShadow = true;
    hoodGroup.add(hoodOuter);

    // Inner cozy hood crease
    const hoodInnerGeo = this._trackGeo(new THREE.SphereGeometry(0.112, 14, 10));
    const hoodInner = new THREE.Mesh(hoodInnerGeo, m.hoodiePeachShade);
    hoodInner.scale.set(1.0, 0.52, 0.58);
    hoodInner.position.set(0, 0.032, 0.025);
    hoodInner.rotation.x = 0.5;
    hoodGroup.add(hoodInner);

    // Cream hood drawstrings hanging down upper chest
    const stringGeo = this._trackGeo(new THREE.CylinderGeometry(0.008, 0.008, 0.115, 8));
    const tipGeo = this._trackGeo(new THREE.SphereGeometry(0.012, 8, 6));
    for (let side = -1; side <= 1; side += 2) {
      const str = new THREE.Mesh(stringGeo, m.cream);
      str.position.set(side * 0.044, 0.296, 0.184);
      str.rotation.x = -0.18;
      str.rotation.z = side * 0.06;
      this.torsoGroup.add(str);

      const tip = new THREE.Mesh(tipGeo, m.cream);
      tip.position.set(side * 0.048, 0.238, 0.194);
      this.torsoGroup.add(tip);
    }
  }

  /**
   * Build woven tan crossbody satchel (#C8A26B) with diagonal strap from right shoulder (-X)
   * down to left hip (+X), bobbing pouch, and pre-allocated Magnet Basket golden aura.
   */
  _buildCrossbodySatchel() {
    const m = this._mats;

    // Continuous 3D diagonal strap looping snugly around right shoulder (-X) to left hip (+X)
    const strapPoints = [
      new THREE.Vector3(-0.145, 0.382, 0.02), // right shoulder top
      new THREE.Vector3(-0.075, 0.295, 0.195), // upper chest
      new THREE.Vector3(0.085, 0.17, 0.212), // mid chest
      new THREE.Vector3(0.215, 0.062, 0.095), // approaching left hip front
      new THREE.Vector3(0.235, 0.052, -0.025), // left hip anchor
      new THREE.Vector3(0.185, 0.095, -0.158), // lower left back
      new THREE.Vector3(0.025, 0.235, -0.205), // mid back
      new THREE.Vector3(-0.115, 0.345, -0.145), // right shoulder back
    ];
    const strapCurve = new THREE.CatmullRomCurve3(strapPoints, true, 'catmullrom', 0.45);
    const strapGeo = this._trackGeo(new THREE.TubeGeometry(strapCurve, 44, 0.0155, 8, true));
    const strapMesh = new THREE.Mesh(strapGeo, m.satchelStrap);
    strapMesh.castShadow = true;
    this.torsoGroup.add(strapMesh);

    // Bobbing woven satchel bag anchored at left hip (+X)
    this.satchelPivot = new THREE.Group();
    this.satchelPivot.name = 'SatchelPivot';
    this.satchelPivot.position.set(0.242, 0.055, -0.018);
    this.torsoGroup.add(this.satchelPivot);

    const bagGroup = new THREE.Group();
    bagGroup.position.set(0.025, -0.062, 0);
    bagGroup.rotation.z = 0.12;
    this.satchelPivot.add(bagGroup);

    // Main woven rounded pouch
    const bagBodyGeo = this._trackGeo(new THREE.BoxGeometry(0.085, 0.135, 0.145));
    const bagBody = new THREE.Mesh(bagBodyGeo, m.satchelWoven);
    bagBody.castShadow = true;
    bagGroup.add(bagBody);

    // Rounded side/bottom cushions so the satchel feels soft & handcrafted
    const bagEdgeGeo = this._trackGeo(new THREE.CylinderGeometry(0.044, 0.044, 0.142, 12));
    const bagBottom = new THREE.Mesh(bagEdgeGeo, m.satchelWoven);
    bagBottom.rotation.x = Math.PI * 0.5;
    bagBottom.position.set(0, -0.062, 0);
    bagGroup.add(bagBottom);

    // Top overhanging woven flap
    const flapGeo = this._trackGeo(new THREE.BoxGeometry(0.096, 0.068, 0.152));
    const flap = new THREE.Mesh(flapGeo, m.satchelWoven);
    flap.position.set(0.008, 0.036, 0);
    flap.rotation.z = -0.08;
    bagGroup.add(flap);

    // Leather flap rim & clasp buckle on outer face (+X)
    const claspGeo = this._trackGeo(new THREE.BoxGeometry(0.022, 0.036, 0.026));
    const clasp = new THREE.Mesh(claspGeo, m.satchelClasp);
    clasp.position.set(0.052, 0.002, 0);
    bagGroup.add(clasp);

    // Pre-allocated Magnet Basket golden ring & orbiting sparkle gems (hidden by default)
    this.magnetAccentGroup = new THREE.Group();
    this.magnetAccentGroup.name = 'MagnetSatchelAccent';
    this.magnetAccentGroup.visible = false;
    bagGroup.add(this.magnetAccentGroup);

    const ringGeo = this._trackGeo(new THREE.TorusGeometry(0.145, 0.012, 8, 24));
    this._magnetRingA = new THREE.Mesh(ringGeo, m.magnetGold);
    this._magnetRingA.rotation.y = Math.PI * 0.5;
    this.magnetAccentGroup.add(this._magnetRingA);

    this._magnetRingB = new THREE.Mesh(ringGeo, m.magnetGold);
    this._magnetRingB.scale.setScalar(0.84);
    this._magnetRingB.rotation.x = Math.PI * 0.38;
    this.magnetAccentGroup.add(this._magnetRingB);

    const sparkleGeo = this._trackGeo(new THREE.OctahedronGeometry(0.024, 0));
    this._magnetSparkles = [];
    for (let i = 0; i < 4; i++) {
      const sp = new THREE.Mesh(sparkleGeo, m.magnetSparkle);
      const a = (i / 4) * Math.PI * 2;
      sp.position.set(Math.cos(a) * 0.15, Math.sin(a) * 0.12, Math.sin(a * 2) * 0.09);
      this.magnetAccentGroup.add(sp);
      this._magnetSparkles.push(sp);
    }
  }

  /**
   * Build one articulated striped sleeve arm with elbow pivot and cute chibi peach hand.
   * @param {number} side (+1 left, -1 right)
   */
  _buildArm(side) {
    const m = this._mats;
    const shoulder = new THREE.Group();
    shoulder.name = side > 0 ? 'LeftArmPivot' : 'RightArmPivot';
    shoulder.position.set(side * 0.215, 0.325, 0);

    // Rounded shoulder puff
    const puffGeo = this._trackGeo(new THREE.SphereGeometry(0.072, 14, 12));
    const puff = new THREE.Mesh(puffGeo, m.hoodiePeach);
    puff.castShadow = true;
    shoulder.add(puff);

    // Upper striped hoodie sleeve
    const upperGeo = this._trackGeo(new THREE.CylinderGeometry(0.066, 0.062, 0.135, 16));
    const upper = new THREE.Mesh(upperGeo, m.hoodieStriped);
    upper.position.set(0, -0.07, 0);
    upper.castShadow = true;
    shoulder.add(upper);

    // Articulated elbow joint
    const elbow = new THREE.Group();
    elbow.name = side > 0 ? 'LeftForearmPivot' : 'RightForearmPivot';
    elbow.position.set(0, -0.135, 0);
    shoulder.add(elbow);

    // Lower striped sleeve
    const lowerGeo = this._trackGeo(new THREE.CylinderGeometry(0.062, 0.056, 0.115, 16));
    const lower = new THREE.Mesh(lowerGeo, m.hoodieStriped);
    lower.position.set(0, -0.056, 0);
    lower.castShadow = true;
    elbow.add(lower);

    // Peach ribbed wrist cuff
    const cuffGeo = this._trackGeo(new THREE.TorusGeometry(0.055, 0.014, 8, 14));
    const cuff = new THREE.Mesh(cuffGeo, m.hoodiePeach);
    cuff.rotation.x = Math.PI * 0.5;
    cuff.position.set(0, -0.116, 0);
    elbow.add(cuff);

    // Chibi rounded hand + tiny inner thumb
    const handGeo = this._trackGeo(new THREE.SphereGeometry(0.056, 14, 12));
    const hand = new THREE.Mesh(handGeo, m.skin);
    hand.scale.set(1.0, 0.96, 0.92);
    hand.position.set(0, -0.162, 0.004);
    hand.castShadow = true;
    elbow.add(hand);

    const thumbGeo = this._trackGeo(new THREE.SphereGeometry(0.023, 10, 8));
    const thumb = new THREE.Mesh(thumbGeo, m.skin);
    thumb.position.set(-side * 0.044, -0.152, 0.032);
    elbow.add(thumb);

    return { shoulder, elbow };
  }

  /**
   * Build large ~0.62m chibi head, rounded ears, warm brown sparkling eyes, rosy blush, button nose & smile.
   */
  _buildHeadAndFace() {
    const m = this._mats;

    // Tiny hidden neck connector
    const neckGeo = this._trackGeo(new THREE.CylinderGeometry(0.072, 0.082, 0.07, 12));
    const neck = new THREE.Mesh(neckGeo, m.skin);
    neck.position.set(0, 0.025, 0);
    this.headGroup.add(neck);

    // Large rounded chibi head (~0.64m wide x 0.58m tall x 0.60m deep)
    const headGeo = this._trackGeo(new THREE.SphereGeometry(0.305, 28, 22));
    const headMesh = new THREE.Mesh(headGeo, m.skin);
    headMesh.scale.set(1.06, 0.95, 0.99);
    headMesh.position.set(0, 0.285, 0);
    headMesh.castShadow = true;
    this.headGroup.add(headMesh);

    // Small rounded ears + soft inner ear dimple
    const earGeo = this._trackGeo(new THREE.SphereGeometry(0.068, 14, 12));
    const innerEarGeo = this._trackGeo(new THREE.SphereGeometry(0.038, 10, 8));
    for (let side = -1; side <= 1; side += 2) {
      const ear = new THREE.Mesh(earGeo, m.skin);
      ear.scale.set(0.68, 1.0, 0.78);
      ear.position.set(side * 0.312, 0.248, -0.012);
      ear.castShadow = true;
      this.headGroup.add(ear);

      const innerEar = new THREE.Mesh(innerEarGeo, m.earInner);
      innerEar.scale.set(0.45, 0.9, 0.68);
      innerEar.position.set(side * 0.326, 0.244, 0.012);
      this.headGroup.add(innerEar);
    }

    // Expressive dark brown oval eyes with white sparkle catchlights
    this._eyeGroups = [];
    const eyeGeo = this._trackGeo(new THREE.SphereGeometry(1, 14, 12));
    const shineGeo = this._trackGeo(new THREE.SphereGeometry(1, 10, 8));
    const browGeo = this._trackGeo(new THREE.CapsuleGeometry(0.008, 0.042, 4, 8));

    for (let side = -1; side <= 1; side += 2) {
      const eyeGroup = new THREE.Group();
      eyeGroup.position.set(side * 0.11, 0.278, 0.278);
      eyeGroup.rotation.y = side * 0.32;
      this.headGroup.add(eyeGroup);

      const pupil = new THREE.Mesh(eyeGeo, m.eye);
      pupil.scale.set(0.035, 0.052, 0.022);
      eyeGroup.add(pupil);

      // Upper-left bright sparkle catchlight
      const bigShine = new THREE.Mesh(shineGeo, m.eyeShine);
      bigShine.scale.set(0.014, 0.017, 0.01);
      bigShine.position.set(-0.011, 0.019, 0.018);
      eyeGroup.add(bigShine);

      // Subtle secondary lower-right twinkle
      const smallShine = new THREE.Mesh(shineGeo, m.eyeShine);
      smallShine.scale.set(0.007, 0.007, 0.006);
      smallShine.position.set(0.011, -0.016, 0.018);
      eyeGroup.add(smallShine);

      this._eyeGroups.push(eyeGroup);

      // Soft curved caramel eyebrow
      const brow = new THREE.Mesh(browGeo, m.hair);
      brow.position.set(side * 0.112, 0.352, 0.268);
      brow.rotation.z = Math.PI * 0.5 + side * -0.14;
      brow.rotation.y = side * 0.28;
      this.headGroup.add(brow);
    }

    // Rosy blush ovals on both cheeks
    const blushGeo = this._trackGeo(new THREE.SphereGeometry(0.054, 14, 10));
    for (let side = -1; side <= 1; side += 2) {
      const blush = new THREE.Mesh(blushGeo, m.blush);
      blush.scale.set(1.18, 0.72, 0.26);
      blush.position.set(side * 0.188, 0.214, 0.242);
      blush.rotation.y = side * 0.56;
      blush.rotation.x = 0.16;
      this.headGroup.add(blush);
    }

    // Cute tiny button nose
    const noseGeo = this._trackGeo(new THREE.SphereGeometry(0.025, 12, 10));
    const nose = new THREE.Mesh(noseGeo, m.nose);
    nose.scale.set(1.18, 0.82, 0.92);
    nose.position.set(0, 0.242, 0.304);
    this.headGroup.add(nose);

    // Warm little curved smile (TubeGeometry along gentle happy arc)
    const smileCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-0.062, 0.196, 0.285),
      new THREE.Vector3(0, 0.156, 0.304),
      new THREE.Vector3(0.062, 0.196, 0.285)
    );
    const smileGeo = this._trackGeo(new THREE.TubeGeometry(smileCurve, 14, 0.0085, 8, false));
    const smile = new THREE.Mesh(smileGeo, m.mouth);
    this.headGroup.add(smile);
  }

  /**
   * Build caramel-brown (#8C5D3C) fluffy short hair: inner cap, swept front bangs,
   * ear-framing side locks, and playful fluffy back tufts peeking out beneath the cap.
   */
  _buildFluffyHair() {
    const m = this._mats;
    const hairGroup = new THREE.Group();
    hairGroup.name = 'FluffyHairGroup';
    this.headGroup.add(hairGroup);

    // Base snug back/top hair shell (eliminates any gaps behind cap or ears)
    const shellGeo = this._trackGeo(
      new THREE.SphereGeometry(0.314, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.72)
    );
    const shell = new THREE.Mesh(shellGeo, m.hair);
    shell.scale.set(1.06, 0.95, 1.01);
    shell.position.set(0, 0.295, -0.022);
    shell.rotation.x = -0.32;
    shell.castShadow = true;
    hairGroup.add(shell);

    // Helper for sculpted soft fluffy hair tufts
    const tuftGeo = this._trackGeo(new THREE.ConeGeometry(0.072, 0.17, 10));
    tuftGeo.translate(0, -0.06, 0); // pivot near root so tip points downward
    const puffTuftGeo = this._trackGeo(new THREE.SphereGeometry(0.076, 12, 10));

    // Front bangs peeking beneath the pastel mint cap
    const bangsSpec = [
      { x: 0.0, y: 0.435, z: 0.258, rx: -0.22, rz: -0.18, sx: 1.25, sy: 1.05, sz: 0.62 },
      { x: 0.095, y: 0.425, z: 0.242, rx: -0.24, rz: 0.22, sx: 1.05, sy: 0.98, sz: 0.6 },
      { x: -0.098, y: 0.425, z: 0.24, rx: -0.24, rz: -0.28, sx: 1.08, sy: 1.02, sz: 0.6 },
      { x: 0.185, y: 0.398, z: 0.2, rx: -0.2, rz: 0.44, sx: 0.95, sy: 0.94, sz: 0.62 },
      { x: -0.188, y: 0.398, z: 0.198, rx: -0.2, rz: -0.44, sx: 0.95, sy: 0.94, sz: 0.62 },
    ];
    for (let i = 0; i < bangsSpec.length; i++) {
      const b = bangsSpec[i];
      const tuft = new THREE.Mesh(tuftGeo, m.hair);
      tuft.position.set(b.x, b.y, b.z);
      tuft.rotation.set(b.rx, 0, b.rz);
      tuft.scale.set(b.sx, b.sy, b.sz);
      hairGroup.add(tuft);
    }

    // Playful side locks & behind-ear flip tufts (both sides)
    for (let side = -1; side <= 1; side += 2) {
      // Sideburn lock in front of ear
      const frontLock = new THREE.Mesh(tuftGeo, m.hair);
      frontLock.position.set(side * 0.282, 0.34, 0.095);
      frontLock.rotation.set(-0.1, side * 0.4, side * 0.42);
      frontLock.scale.set(0.85, 0.95, 0.65);
      hairGroup.add(frontLock);

      // Cute flared outer tuft above/behind ear
      const flareTuft = new THREE.Mesh(tuftGeo, m.hair);
      flareTuft.position.set(side * 0.305, 0.328, -0.045);
      flareTuft.rotation.set(0.18, 0, side * 0.72);
      flareTuft.scale.set(0.92, 1.05, 0.76);
      hairGroup.add(flareTuft);

      // Lower behind-ear cheek flip
      const lowTuft = new THREE.Mesh(tuftGeo, m.hair);
      lowTuft.position.set(side * 0.255, 0.225, -0.155);
      lowTuft.rotation.set(0.35, 0, side * 0.56);
      lowTuft.scale.set(0.95, 0.98, 0.78);
      hairGroup.add(lowTuft);
    }

    // Lush fluffy back hair tufts peeking out below the mint cap (prominent in gameplay view!)
    const backTufts = [
      { x: 0.0, y: 0.255, z: -0.285, rx: 0.34, rz: 0.05, sx: 1.32, sy: 1.08, sz: 0.82 },
      { x: 0.098, y: 0.262, z: -0.268, rx: 0.32, rz: 0.22, sx: 1.18, sy: 1.06, sz: 0.8 },
      { x: -0.098, y: 0.262, z: -0.268, rx: 0.32, rz: -0.22, sx: 1.18, sy: 1.06, sz: 0.8 },
      { x: 0.185, y: 0.278, z: -0.224, rx: 0.28, rz: 0.42, sx: 1.08, sy: 1.02, sz: 0.78 },
      { x: -0.185, y: 0.278, z: -0.224, rx: 0.28, rz: -0.42, sx: 1.08, sy: 1.02, sz: 0.78 },
      { x: 0.055, y: 0.192, z: -0.272, rx: 0.42, rz: 0.14, sx: 1.05, sy: 0.86, sz: 0.74 },
      { x: -0.055, y: 0.192, z: -0.272, rx: 0.42, rz: -0.14, sx: 1.05, sy: 0.86, sz: 0.74 },
    ];
    for (let i = 0; i < backTufts.length; i++) {
      const t = backTufts[i];
      const tuft = new THREE.Mesh(tuftGeo, m.hair);
      tuft.position.set(t.x, t.y, t.z);
      tuft.rotation.set(t.rx, 0, t.rz);
      tuft.scale.set(t.sx, t.sy, t.sz);
      tuft.castShadow = true;
      hairGroup.add(tuft);
    }

    // Soft rounded volume puffs at the lower nape to unify the back hair silhouette
    for (let i = -2; i <= 2; i++) {
      const puff = new THREE.Mesh(puffTuftGeo, m.hair);
      const a = i * 0.34;
      puff.position.set(Math.sin(a) * 0.265, 0.225 + Math.abs(i) * 0.012, -Math.cos(a) * 0.265);
      puff.scale.set(1.15, 0.92, 0.85);
      hairGroup.add(puff);
    }
  }

  /**
   * Build pastel mint cap (#92C8B3) with dome crown, gently curved forward brim,
   * top button, back strap cutout (iconic from behind!), and front-left daisy pin.
   */
  _buildMintCap() {
    const m = this._mats;

    // Cap sits slightly pitched back just like runner_turnaround.png
    const capGroup = new THREE.Group();
    capGroup.name = 'PastelMintCap';
    capGroup.position.set(0, 0.335, -0.012);
    capGroup.rotation.x = -0.1;
    this.headGroup.add(capGroup);

    // 1. Rounded Dome Crown
    const domeGeo = this._trackGeo(
      new THREE.SphereGeometry(0.326, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.56)
    );
    const dome = new THREE.Mesh(domeGeo, m.capMint);
    dome.scale.set(1.06, 0.96, 1.02);
    dome.castShadow = true;
    capGroup.add(dome);

    // Subtle lower cap rim band hugging the head
    const rimBandGeo = this._trackGeo(new THREE.TorusGeometry(0.322, 0.022, 10, 28));
    const rimBand = new THREE.Mesh(rimBandGeo, m.capMintTrim);
    rimBand.rotation.x = Math.PI * 0.5;
    rimBand.scale.set(1.06, 1.02, 1.0);
    rimBand.position.set(0, -0.015, 0);
    capGroup.add(rimBand);

    // 2. Top Mint Button (apex brings total standing height right to ~1.52m!)
    const buttonGeo = this._trackGeo(new THREE.SphereGeometry(0.036, 14, 10));
    const topButton = new THREE.Mesh(buttonGeo, m.capMintTrim);
    topButton.scale.set(1.12, 0.56, 1.12);
    topButton.position.set(0, 0.318, 0);
    capGroup.add(topButton);

    // Embroidered crown eyelet dots (2 front, 2 back)
    const eyeletGeo = this._trackGeo(new THREE.TorusGeometry(0.012, 0.004, 6, 12));
    const eyeletPositions = [
      [0.105, 0.258, 0.168, -0.58, 0.45],
      [-0.105, 0.258, 0.168, -0.58, -0.45],
      [0.105, 0.258, -0.168, 0.58, -0.45],
      [-0.105, 0.258, -0.168, 0.58, 0.45],
    ];
    for (let i = 0; i < eyeletPositions.length; i++) {
      const [ex, ey, ez, rx, ry] = eyeletPositions[i];
      const eyelet = new THREE.Mesh(eyeletGeo, m.capMintUnder);
      eyelet.position.set(ex, ey, ez);
      eyelet.rotation.set(rx, ry, 0);
      capGroup.add(eyelet);
    }

    // 3. Sculpted Curved Forward Brim (+Z)
    const brimGeo = this._createCurvedBrimGeometry();
    const brim = new THREE.Mesh(brimGeo, m.capMint);
    brim.position.set(0, 0.01, 0.265);
    brim.rotation.x = 0.08;
    brim.castShadow = true;
    capGroup.add(brim);

    // Slightly darker underside accent liner on brim
    const brimUnder = new THREE.Mesh(brimGeo, m.capMintUnder);
    brimUnder.position.set(0, 0.002, 0.262);
    brimUnder.rotation.x = 0.08;
    brimUnder.scale.set(0.96, 0.65, 0.96);
    capGroup.add(brimUnder);

    // 4. Back Strap Cutout (Super iconic in 3rd-person running view!)
    const strapGroup = new THREE.Group();
    strapGroup.position.set(0, 0.015, -0.326);
    capGroup.add(strapGroup);

    // Dark caramel hair peeking out through the arched cutout window
    const cutoutArchGeo = this._trackGeo(new THREE.CircleGeometry(0.098, 16, 0, Math.PI));
    const cutoutHair = new THREE.Mesh(cutoutArchGeo, m.hairDark);
    cutoutHair.rotation.y = Math.PI;
    cutoutHair.scale.set(1.18, 0.92, 1.0);
    cutoutHair.position.set(0, -0.025, -0.002);
    strapGroup.add(cutoutHair);

    // Stitched mint arch trim framing the cutout
    const archTrimGeo = this._trackGeo(new THREE.TorusGeometry(0.106, 0.015, 8, 18, Math.PI));
    const archTrim = new THREE.Mesh(archTrimGeo, m.capMintTrim);
    archTrim.rotation.y = Math.PI;
    archTrim.scale.set(1.16, 0.92, 1.0);
    archTrim.position.set(0, -0.025, 0.002);
    strapGroup.add(archTrim);

    // Horizontal adjustable back strap bar across bottom of cutout
    const strapBarGeo = this._trackGeo(new THREE.BoxGeometry(0.245, 0.04, 0.024));
    const strapBar = new THREE.Mesh(strapBarGeo, m.capMintTrim);
    strapBar.position.set(0, -0.028, -0.008);
    strapGroup.add(strapBar);

    // Little strap keeper buckle loop on right side of strap
    const buckleGeo = this._trackGeo(new THREE.BoxGeometry(0.032, 0.048, 0.03));
    const buckle = new THREE.Mesh(buckleGeo, m.capMintUnder);
    buckle.position.set(0.056, -0.028, -0.01);
    strapGroup.add(buckle);

    // 5. Tiny White-Petal + Sunny-Yellow-Center Daisy Pin on Front-Left (+X, +Z) of Cap!
    const daisyGroup = new THREE.Group();
    daisyGroup.name = 'CapDaisyPin';
    daisyGroup.position.set(0.172, 0.155, 0.252);
    daisyGroup.rotation.set(-0.46, 0.56, 0.14);
    capGroup.add(daisyGroup);

    const centerGeo = this._trackGeo(new THREE.SphereGeometry(0.024, 12, 10));
    const center = new THREE.Mesh(centerGeo, m.daisyCenter);
    center.scale.set(1.0, 1.0, 0.65);
    center.position.set(0, 0, 0.008);
    daisyGroup.add(center);

    const petalGeo = this._trackGeo(new THREE.SphereGeometry(0.019, 10, 8));
    const petalCount = 8;
    for (let i = 0; i < petalCount; i++) {
      const a = (i / petalCount) * Math.PI * 2;
      const petal = new THREE.Mesh(petalGeo, m.daisyPetal);
      petal.scale.set(0.76, 1.38, 0.45);
      petal.position.set(Math.cos(a) * 0.036, Math.sin(a) * 0.036, 0.003);
      petal.rotation.z = a - Math.PI * 0.5;
      daisyGroup.add(petal);
    }
  }

  /**
   * Sculpt a smooth rounded curved baseball-cap brim geometry once in constructor.
   * @returns {THREE.BufferGeometry}
   */
  _createCurvedBrimGeometry() {
    const geo = this._trackGeo(new THREE.BoxGeometry(0.56, 0.024, 0.28, 16, 2, 10));
    const pos = geo.attributes.position;

    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i); // [-0.28 .. +0.28]
      let y = pos.getY(i); // [-0.012 .. +0.012]
      let z = pos.getZ(i); // [-0.14 .. +0.14]

      // Normalize z from 0 (back attached to crown) to 1 (front edge of visor)
      const zNorm = (z + 0.14) / 0.28;
      const xNorm = x / 0.28; // [-1 .. +1]

      // Round the silhouette smoothly into a cozy oval visor
      const widthCurve = Math.sqrt(Math.max(0.04, 1 - zNorm * zNorm * 0.58));
      x *= widthCurve;

      // Curve back edge to hug the round crown & extend front center smoothly
      const frontRound = (1 - xNorm * xNorm) * 0.095;
      z = zNorm * (0.21 + frontRound) - 0.05;

      // Classic soft arched visor curve (edges curve gently downward, front lip sweeps subtly upward)
      const archY = -xNorm * xNorm * 0.068 + zNorm * zNorm * 0.022 - zNorm * 0.018;
      y += archY;

      pos.setXYZ(i, x, y, z);
    }

    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Build cute orbiting dizzy stars above the cap for the cozy Game Over bonk pose (hidden by default).
   */
  _buildBonkStars() {
    const m = this._mats;
    this.bonkStarsGroup = new THREE.Group();
    this.bonkStarsGroup.name = 'BonkDizzyStars';
    this.bonkStarsGroup.position.set(0, 0.72, 0);
    this.bonkStarsGroup.visible = false;
    this.headGroup.add(this.bonkStarsGroup);

    const starGeo = this._trackGeo(new THREE.OctahedronGeometry(0.042, 0));
    this._bonkStars = [];
    for (let i = 0; i < 3; i++) {
      const star = new THREE.Mesh(starGeo, m.magnetSparkle);
      const a = (i / 3) * Math.PI * 2;
      star.position.set(Math.cos(a) * 0.24, 0, Math.sin(a) * 0.24);
      star.scale.set(1, 0.7, 1);
      this.bonkStarsGroup.add(star);
      this._bonkStars.push(star);
    }
  }

  /**
   * Reset visual pose & timers immediately (e.g. on run reset or return to menu).
   * @param {string} [phase='MENU']
   */
  resetPose(phase = 'MENU') {
    const isMenu = phase === 'MENU';
    this._animTime = 0;
    this._runCycle = 0;
    this._lastHalfStep = -1;
    this._currentYaw = isMenu ? MENU_YAW : PLAY_YAW;
    this._bankZ = 0;
    this._yawLead = 0;
    this._scaleX = 1;
    this._scaleY = 1;
    this._scaleZ = 1;
    this._landingSquash = 0;
    this._wasGrounded = true;
    this._bonkTime = 0;
    this._rollBlend = 0;
    this._bonkBlend = 0;

    this.headingGroup.visible = true;
    this.headingGroup.rotation.set(0, this._currentYaw, 0);
    this.motionGroup.position.set(0, 0, 0);
    this.motionGroup.rotation.set(0, 0, 0);
    this.motionGroup.scale.set(1, 1, 1);

    this.rollPivot.position.set(0, BASE_ROLL_PIVOT_Y, 0);
    this.rollPivot.rotation.set(0, 0, 0);
    this.rollPivot.scale.set(1, 1, 1);

    this.pelvisGroup.position.set(0, BASE_PELVIS_Y - BASE_ROLL_PIVOT_Y, 0);
    this.pelvisGroup.rotation.set(0, 0, 0);
    this.torsoGroup.rotation.set(0, 0, 0);
    this.headGroup.position.set(0, 0.39, 0);
    this.headGroup.rotation.set(0, 0, 0);

    this.leftArmPivot.rotation.set(0, 0, 0.26);
    this.rightArmPivot.rotation.set(0, 0, -0.26);
    this.leftForearmPivot.rotation.set(0, 0, 0);
    this.rightForearmPivot.rotation.set(0, 0, 0);
    this.leftLegPivot.rotation.set(0, 0, 0);
    this.rightLegPivot.rotation.set(0, 0, 0);
    this.satchelPivot.rotation.set(0, 0, 0);

    this.leftWingPivot.visible = false;
    this.rightWingPivot.visible = false;
    this.magnetAccentGroup.visible = false;
    this.bonkStarsGroup.visible = false;

    this.effectsGroup.position.set(0, BASE_EFFECTS_Y, 0);
    this.shadowMesh.position.set(0, 0.03, 0);
    this.shadowMesh.scale.set(1, 1, 1);
    this._shadowMat.opacity = 0.78;
  }

  /**
   * Update all procedural chibi animations, blob shadow, and power-up visuals.
   * ZERO object/vector allocations inside this method!
   * @param {number} dt
   * @param {object} state
   */
  updateAnimation(dt, state) {
    if (!state) return;

    const phase = state.phase || 'PLAYING';
    if (phase === 'PAUSED') return;

    this._animTime += dt;

    const y = state.y || 0;
    const surfaceY = state.surfaceY || 0;
    const vy = state.vy || 0;
    const speed = state.speed || 14.5;
    const laneVelocity = state.laneVelocity || 0;
    const isGrounded = state.isGrounded !== false;
    const isRolling = Boolean(state.isRolling);
    const rollProgress = state.rollProgress || 0;
    const isCloudBoots = Boolean(state.isCloudBoots);
    const isMagnet = Boolean(state.isMagnet);
    const isInvulnerable = Boolean(state.isInvulnerable);
    const invulnTimer = state.invulnTimer || 0;
    const stumbleTimer = state.stumbleTimer || 0;
    const stumbleDir = state.stumbleDir || 0;
    const isBonked = Boolean(state.isBonked) || phase === 'GAMEOVER';
    const isFastFalling = Boolean(state.isFastFalling);

    // 1. Blob shadow tracking ground / rooftop surface cleanly
    const heightAboveSurface = Math.max(0, y - surfaceY);
    this.shadowMesh.position.y = surfaceY - y + 0.03;
    const shadowScale = clamp(1.0 - heightAboveSurface * 0.13, 0.42, 1.08) * (isRolling ? 1.12 : 1.0);
    this.shadowMesh.scale.set(shadowScale, shadowScale, 1);
    this._shadowMat.opacity = clamp(0.78 - heightAboveSurface * 0.16, 0.14, 0.78);

    // 2. Toggleable pre-allocated power-up visuals
    this._updatePowerupVisuals(dt, isCloudBoots, isMagnet, isGrounded);

    // 3. Cute periodic eye blink
    this._updateEyeBlink(dt, isBonked);

    // 4. Invulnerability brief blink after Bubble Shield pop
    if (isInvulnerable && !isBonked) {
      this.headingGroup.visible = Math.sin(invulnTimer * 38) > -0.45;
    } else {
      this.headingGroup.visible = true;
    }

    // 5. Detect landing impact for juicy chibi squash-and-stretch
    if (isGrounded && !this._wasGrounded && phase === 'PLAYING') {
      this._landingSquash = 1.0;
    }
    this._wasGrounded = isGrounded;
    if (this._landingSquash > 0) {
      this._landingSquash = Math.max(0, this._landingSquash - dt * 5.8);
    }

    // 6. Phase-driven pose & heading
    const lerpFast = dampFactor(14, dt);
    const lerpMed = dampFactor(10, dt);

    if (phase === 'MENU') {
      this._animateMenuIdle(dt, lerpMed);
    } else if (isBonked) {
      this._animateGameOverBonk(dt, lerpMed);
    } else {
      this._animatePlaying(
        dt,
        speed,
        vy,
        laneVelocity,
        isGrounded,
        isRolling,
        rollProgress,
        isCloudBoots,
        isFastFalling,
        stumbleTimer,
        stumbleDir,
        state.onFootstep,
        lerpFast
      );
    }

    // Keep effectsGroup (Bubble Shield anchor) smoothly tracking torso center
    const targetEffectsY = isRolling ? 0.52 : isBonked ? 0.62 : BASE_EFFECTS_Y;
    this.effectsGroup.position.y += (targetEffectsY - this.effectsGroup.position.y) * lerpFast;
  }

  /**
   * Toggle and animate Cloud Boots sneaker wings & Magnet Basket golden satchel ring.
   */
  _updatePowerupVisuals(dt, isCloudBoots, isMagnet, isGrounded) {
    this.leftWingPivot.visible = isCloudBoots;
    this.rightWingPivot.visible = isCloudBoots;
    if (isCloudBoots) {
      this._wingPhase += dt * (isGrounded ? 9.5 : 22.0);
      const flap = Math.sin(this._wingPhase) * (isGrounded ? 0.24 : 0.62);
      this.leftWingPivot.rotation.y = 0.25 + flap;
      this.leftWingPivot.rotation.z = flap * 0.45;
      this.rightWingPivot.rotation.y = -0.25 - flap;
      this.rightWingPivot.rotation.z = -flap * 0.45;
    }

    this.magnetAccentGroup.visible = isMagnet;
    if (isMagnet) {
      this._magnetPhase += dt * 3.8;
      this._magnetRingA.rotation.x = this._magnetPhase;
      this._magnetRingB.rotation.z = -this._magnetPhase * 1.25;
      const pulse = 1.0 + Math.sin(this._magnetPhase * 2.4) * 0.1;
      this.magnetAccentGroup.scale.setScalar(pulse);
      for (let i = 0; i < this._magnetSparkles.length; i++) {
        const sp = this._magnetSparkles[i];
        const a = this._magnetPhase * 1.4 + (i * Math.PI) * 0.5;
        sp.position.set(
          Math.cos(a) * 0.155,
          Math.sin(a * 1.3) * 0.12,
          Math.sin(a) * 0.155
        );
        sp.rotation.y = a * 2;
      }
    }
  }

  /**
   * Cute periodic chibi eye blink.
   */
  _updateEyeBlink(dt, isBonked) {
    let eyeScaleY = 1.0;
    if (isBonked) {
      // Cozy squeezed-happy/dizzy squint on bonk
      eyeScaleY = 0.42 + Math.abs(Math.sin(this._bonkTime * 4.5)) * 0.18;
    } else {
      this._blinkTimer -= dt;
      if (this._blinkTimer <= 0) {
        this._blinkPhase += dt * 16;
        if (this._blinkPhase >= Math.PI) {
          this._blinkPhase = 0;
          this._blinkTimer = 2.4 + ((this._animTime * 1.73) % 2.1);
        } else {
          eyeScaleY = Math.max(0.12, 1.0 - Math.sin(this._blinkPhase));
        }
      }
    }

    for (let i = 0; i < this._eyeGroups.length; i++) {
      this._eyeGroups[i].scale.y = eyeScaleY;
    }
  }

  /**
   * Menu idle: facing playfully toward camera with warm gentle bounce & cheerful wave!
   */
  _animateMenuIdle(dt, lerpK) {
    const t = this._animTime;
    this.bonkStarsGroup.visible = false;

    const yawDiff = wrapAngle(MENU_YAW - this._currentYaw);
    this._currentYaw += yawDiff * lerpK;
    this.headingGroup.rotation.y = this._currentYaw;

    // Gentle cozy breathing bounce
    const bounce = Math.sin(t * 2.9) * 0.022;
    this.motionGroup.position.set(0, Math.max(0, bounce), 0);
    this.motionGroup.rotation.set(0, 0, 0);
    this.motionGroup.scale.set(1 - bounce * 0.6, 1 + bounce * 0.8, 1 - bounce * 0.6);

    this.rollPivot.position.y = BASE_ROLL_PIVOT_Y;
    this.rollPivot.rotation.set(0, 0, 0);
    this.rollPivot.scale.set(1, 1, 1);

    this.pelvisGroup.position.set(0, BASE_PELVIS_Y - BASE_ROLL_PIVOT_Y, 0);
    this.pelvisGroup.rotation.set(0, Math.sin(t * 1.45) * 0.05, 0);

    this.torsoGroup.rotation.set(0.03, Math.sin(t * 1.45) * 0.04, Math.sin(t * 1.45) * 0.03);

    // Friendly head tilt & cheerful nod
    this.headGroup.position.set(0, 0.39, 0);
    this.headGroup.rotation.set(
      Math.sin(t * 2.9 - 0.5) * 0.05,
      Math.sin(t * 1.3) * 0.08,
      Math.sin(t * 1.6) * 0.09 + 0.05
    );

    // Playful right-hand wave! (Right arm is -X, viewer's left)
    const waveCycle = Math.sin(t * 0.85);
    const isWaving = waveCycle > -0.25;
    if (isWaving) {
      this.rightArmPivot.rotation.x += (-0.35 - this.rightArmPivot.rotation.x) * lerpK;
      this.rightArmPivot.rotation.z += (-2.38 + Math.sin(t * 7.8) * 0.24 - this.rightArmPivot.rotation.z) * lerpK;
      this.rightForearmPivot.rotation.x += (-0.25 - this.rightForearmPivot.rotation.x) * lerpK;
      this.rightForearmPivot.rotation.z += (Math.sin(t * 7.8 - 0.4) * 0.32 - this.rightForearmPivot.rotation.z) * lerpK;
    } else {
      this.rightArmPivot.rotation.x += (-0.06 - this.rightArmPivot.rotation.x) * lerpK;
      this.rightArmPivot.rotation.z += (-0.34 - this.rightArmPivot.rotation.z) * lerpK;
      this.rightForearmPivot.rotation.x += (-0.18 - this.rightForearmPivot.rotation.x) * lerpK;
      this.rightForearmPivot.rotation.z += (0 - this.rightForearmPivot.rotation.z) * lerpK;
    }

    // Left arm rests gently near satchel with soft sway
    this.leftArmPivot.rotation.x += (Math.sin(t * 2.9) * 0.08 - this.leftArmPivot.rotation.x) * lerpK;
    this.leftArmPivot.rotation.z += (0.36 + Math.sin(t * 2.9) * 0.04 - this.leftArmPivot.rotation.z) * lerpK;
    this.leftForearmPivot.rotation.x += (-0.22 - this.leftForearmPivot.rotation.x) * lerpK;
    this.leftForearmPivot.rotation.z += (0 - this.leftForearmPivot.rotation.z) * lerpK;

    // Legs stand comfortably planted
    this.leftLegPivot.rotation.set(0, 0.06, 0.03);
    this.rightLegPivot.rotation.set(0, -0.06, -0.03);
    this.leftFootGroup.rotation.set(0, 0, 0);
    this.rightFootGroup.rotation.set(0, 0, 0);

    // Subtle satchel sway
    this.satchelPivot.rotation.set(0, 0, Math.sin(t * 2.9 - 0.5) * 0.05);
  }

  /**
   * Playing animation: running stride, lane banking, jump/Cloud Boots float,
   * tucked forward somersault roll (< 0.98m!), and playful stumble wobble.
   */
  _animatePlaying(
    dt,
    speed,
    vy,
    laneVelocity,
    isGrounded,
    isRolling,
    rollProgress,
    isCloudBoots,
    isFastFalling,
    stumbleTimer,
    stumbleDir,
    onFootstep,
    lerpK
  ) {
    this.bonkStarsGroup.visible = false;

    // Smooth yaw turn into -Z forward direction + subtle lane-switch look-ahead
    const targetYawLead = clamp(-laneVelocity * 0.016, -0.22, 0.22);
    this._yawLead += (targetYawLead - this._yawLead) * lerpK;
    const targetYaw = PLAY_YAW + this._yawLead;
    const yawDiff = wrapAngle(targetYaw - this._currentYaw);
    this._currentYaw += yawDiff * dampFactor(16, dt);
    this.headingGroup.rotation.y = this._currentYaw;

    // World-space lane-switch banking (negative Z rotation leans right when moving +X)
    const targetBankZ = clamp(-laneVelocity * 0.034, -0.36, 0.36);
    this._bankZ += (targetBankZ - this._bankZ) * dampFactor(16, dt);

    // Playful stumble wobble shake
    let stumbleWobbleZ = 0;
    let stumbleYaw = 0;
    if (stumbleTimer > 0) {
      const intensity = clamp(stumbleTimer / 0.48, 0, 1);
      stumbleWobbleZ = Math.sin(stumbleTimer * 34) * 0.26 * intensity + stumbleDir * 0.1 * intensity;
      stumbleYaw = Math.sin(stumbleTimer * 26) * 0.22 * intensity;
    }

    this.motionGroup.rotation.z = this._bankZ + stumbleWobbleZ;
    this.motionGroup.rotation.y = stumbleYaw;
    this.motionGroup.rotation.x = 0;

    // Advance running stride cadence
    const strideOmega = 9.8 + Math.max(0, speed - 14.5) * 0.32;
    if (isGrounded && !isRolling) {
      this._runCycle += dt * strideOmega;
      const halfStep = Math.floor(this._runCycle / Math.PI);
      if (halfStep !== this._lastHalfStep) {
        this._lastHalfStep = halfStep;
        if (typeof onFootstep === 'function') {
          onFootstep(halfStep % 2 === 0 ? 'left' : 'right');
        }
      }
    }

    // Rolling / Tucking pose (strictly stays below ARCH_CLEARANCE_Y = 0.98m!)
    if (isRolling) {
      this._rollBlend = Math.min(1, this._rollBlend + dt * 16);

      // Fast tucked forward somersault across first 78% of roll, smooth uncurl in final 22%
      const spinPhase = clamp(rollProgress / 0.78, 0, 1);
      // Smooth cubic ease for snappy cheerful somersault
      const easedSpin = spinPhase < 0.5
        ? 4 * spinPhase * spinPhase * spinPhase
        : 1 - Math.pow(-2 * spinPhase + 2, 3) * 0.5;
      const somersaultAngle = easedSpin * Math.PI * 2;

      // Center tucked chibi silhouette on rollPivot with symmetric Y/Z tuck scale
      // so the full 360° somersault stays strictly below ARCH_CLEARANCE_Y (0.98m) and above y=0!
      this.rollPivot.position.y = 0.42;
      this.rollPivot.rotation.set(somersaultAngle, 0, 0);
      this.rollPivot.scale.set(0.95, 0.58, 0.58);

      this.motionGroup.position.set(0, 0, 0);
      this.motionGroup.scale.set(1, 1, 1);

      this.pelvisGroup.position.set(0, -0.36, -0.08);
      this.pelvisGroup.rotation.set(0, 0, 0);
      this.torsoGroup.rotation.set(0.42, 0, 0);
      this.headGroup.position.set(0, 0.28, 0.03);
      this.headGroup.rotation.set(0.32, 0, 0);

      // Arms & legs tucked cozily into a rolling ball
      this.leftLegPivot.rotation.set(-1.35, 0, 0.08);
      this.rightLegPivot.rotation.set(-1.35, 0, -0.08);
      this.leftFootGroup.rotation.set(0.4, 0, 0);
      this.rightFootGroup.rotation.set(0.4, 0, 0);
      this.leftArmPivot.rotation.set(-1.15, 0, 0.3);
      this.rightArmPivot.rotation.set(-1.15, 0, -0.3);
      this.leftForearmPivot.rotation.set(-0.95, 0, 0);
      this.rightForearmPivot.rotation.set(-0.95, 0, 0);
      this.satchelPivot.rotation.set(0.3, 0, 0.15);
      return;
    }

    // Restore rollPivot cleanly when not rolling
    this._rollBlend = Math.max(0, this._rollBlend - dt * 14);
    this.rollPivot.position.y += (BASE_ROLL_PIVOT_Y - this.rollPivot.position.y) * lerpK;
    this.rollPivot.rotation.x += (0 - this.rollPivot.rotation.x) * lerpK;
    this.rollPivot.rotation.y = 0;
    this.rollPivot.rotation.z = 0;
    this.rollPivot.scale.x += (1 - this.rollPivot.scale.x) * lerpK;
    this.rollPivot.scale.y += (1 - this.rollPivot.scale.y) * lerpK;
    this.rollPivot.scale.z += (1 - this.rollPivot.scale.z) * lerpK;

    this.pelvisGroup.position.set(0, BASE_PELVIS_Y - BASE_ROLL_PIVOT_Y, 0);
    this.headGroup.position.set(0, 0.39, 0);

    // Compute squash & stretch
    let targetSX = 1.0;
    let targetSY = 1.0;
    let targetSZ = 1.0;
    if (!isGrounded) {
      const stretch = clamp(vy * 0.012, -0.08, 0.14);
      targetSY = 1.0 + stretch;
      targetSX = 1.0 - stretch * 0.55;
      targetSZ = 1.0 - stretch * 0.55;
    } else if (this._landingSquash > 0.01) {
      const sq = Math.sin(this._landingSquash * Math.PI) * 0.16;
      targetSY = 1.0 - sq;
      targetSX = 1.0 + sq * 0.72;
      targetSZ = 1.0 + sq * 0.72;
    }
    this._scaleX += (targetSX - this._scaleX) * lerpK;
    this._scaleY += (targetSY - this._scaleY) * lerpK;
    this._scaleZ += (targetSZ - this._scaleZ) * lerpK;
    this.motionGroup.scale.set(this._scaleX, this._scaleY, this._scaleZ);

    if (!isGrounded) {
      // Airborne pose: cheerful jump tuck, fast-fall tuck, or buoyant Cloud Boots winged float!
      this.motionGroup.position.set(0, 0, 0);

      if (isFastFalling) {
        // Snappy mid-air dive tuck preparing for ground roll
        this.torsoGroup.rotation.set(0.36, 0, 0);
        this.headGroup.rotation.set(0.18, 0, 0);
        this.leftLegPivot.rotation.set(-0.92, 0, 0.08);
        this.rightLegPivot.rotation.set(-0.78, 0, -0.08);
        this.leftArmPivot.rotation.set(-0.7, 0, 0.48);
        this.rightArmPivot.rotation.set(-0.7, 0, -0.48);
        this.leftForearmPivot.rotation.set(-0.6, 0, 0);
        this.rightForearmPivot.rotation.set(-0.6, 0, 0);
        this.satchelPivot.rotation.set(0.35, 0, 0.22);
      } else if (isCloudBoots) {
        // Buoyant joyful Cloud Boots float pose!
        const flutter = Math.sin(this._animTime * 11.5);
        this.torsoGroup.rotation.set(0.12 - clamp(vy * 0.012, -0.1, 0.18), 0, Math.sin(this._animTime * 5.2) * 0.06);
        this.headGroup.rotation.set(-0.08, 0, Math.sin(this._animTime * 4.2) * 0.06);

        // Happy airplane-outstretched arms
        this.leftArmPivot.rotation.set(-0.18, 0, 1.08 + flutter * 0.18);
        this.rightArmPivot.rotation.set(-0.18, 0, -1.08 - flutter * 0.18);
        this.leftForearmPivot.rotation.set(-0.18, 0, 0.15);
        this.rightForearmPivot.rotation.set(-0.18, 0, -0.15);

        // Light mid-air flutter kick
        this.leftLegPivot.rotation.set(-0.32 + flutter * 0.28, 0, 0.08);
        this.rightLegPivot.rotation.set(-0.32 - flutter * 0.28, 0, -0.08);
        this.leftFootGroup.rotation.set(0.28, 0, 0);
        this.rightFootGroup.rotation.set(0.28, 0, 0);
        this.satchelPivot.rotation.set(-0.15, 0, 0.18 + flutter * 0.08);
      } else {
        // Classic cozy chibi jump pose (upward reach + staggered knee tuck)
        const rise = clamp(vy / 15.0, -1, 1);
        this.torsoGroup.rotation.set(0.14 - rise * 0.12, 0.06, 0);
        this.headGroup.rotation.set(-0.08 * rise, 0, 0);

        this.leftLegPivot.rotation.set(-0.78 - rise * 0.2, 0, 0.06);
        this.rightLegPivot.rotation.set(0.38 - rise * 0.18, 0, -0.06);
        this.leftFootGroup.rotation.set(0.32, 0, 0);
        this.rightFootGroup.rotation.set(-0.22, 0, 0);

        this.leftArmPivot.rotation.set(-0.75 - rise * 0.35, 0, 0.62);
        this.rightArmPivot.rotation.set(-0.48 - rise * 0.35, 0, -0.68);
        this.leftForearmPivot.rotation.set(-0.55, 0, 0);
        this.rightForearmPivot.rotation.set(-0.45, 0, 0);
        this.satchelPivot.rotation.set(0.22 - rise * 0.18, 0, 0.18);
      }
      return;
    }

    // Grounded energetic bouncy chibi jog!
    const s = Math.sin(this._runCycle);
    const c = Math.cos(this._runCycle);
    const bounce = Math.abs(s) * 0.082;

    this.motionGroup.position.set(0, bounce, 0);

    // Lively hip sway & torso counter-twist with cozy forward lean
    this.pelvisGroup.rotation.set(0, s * 0.1, c * 0.045);
    this.torsoGroup.rotation.set(0.13 + Math.abs(c) * 0.04, -s * 0.11, -c * 0.04);

    // Cheerful bouncy chibi head stabilization + slight bob
    this.headGroup.rotation.set(
      -0.06 + Math.sin(this._runCycle * 2) * 0.045,
      s * 0.05,
      -c * 0.04
    );

    // Alternating chibi legs
    this.leftLegPivot.rotation.set(s * 0.86, 0, 0.04);
    this.rightLegPivot.rotation.set(-s * 0.86, 0, -0.04);
    this.leftFootGroup.rotation.set(Math.max(0, s) * 0.36, 0, 0);
    this.rightFootGroup.rotation.set(Math.max(0, -s) * 0.36, 0, 0);

    // Alternating arms opposite to legs with cute bent elbows (or balance flail during stumble)
    const stumbleFlail = stumbleTimer > 0 ? clamp(stumbleTimer / 0.48, 0, 1) * 0.72 : 0;
    this.leftArmPivot.rotation.set(-s * 0.78, 0, 0.34 + stumbleFlail);
    this.rightArmPivot.rotation.set(s * 0.78, 0, -0.34 - stumbleFlail);
    this.leftForearmPivot.rotation.set(-0.62 - Math.max(0, s) * 0.35, 0, 0);
    this.rightForearmPivot.rotation.set(-0.62 - Math.max(0, -s) * 0.35, 0, 0);

    // Woven satchel bobs jauntily on left hip with subtle stride lag!
    const bagBob = Math.sin(this._runCycle * 2 - 0.85);
    this.satchelPivot.rotation.set(
      s * 0.16,
      0,
      0.1 + bagBob * 0.14
    );
  }

  /**
   * Cozy Game Over bonk: cute dizzy sit-down with orbiting golden stars (never violent!).
   */
  _animateGameOverBonk(dt, lerpK) {
    this._bonkTime += dt;
    const t = this._bonkTime;

    // Turn gently partway toward camera so the cute dizzy expression & stars are clearly visible
    const yawDiff = wrapAngle(BONK_YAW - this._currentYaw);
    this._currentYaw += yawDiff * dampFactor(6.5, dt);
    this.headingGroup.rotation.y = this._currentYaw;

    this.motionGroup.position.set(0, 0, 0);
    this.motionGroup.rotation.set(0, 0, 0);
    this.motionGroup.scale.set(1, 1, 1);

    // Unroll cleanly
    this.rollPivot.position.y += (BASE_ROLL_PIVOT_Y - this.rollPivot.position.y) * lerpK;
    this.rollPivot.rotation.set(0, 0, 0);
    this.rollPivot.scale.set(1, 1, 1);

    // Sit down cozily near the ground
    const targetPelvisY = 0.19 - BASE_ROLL_PIVOT_Y;
    this.pelvisGroup.position.y += (targetPelvisY - this.pelvisGroup.position.y) * lerpK;
    this.pelvisGroup.position.z += (0 - this.pelvisGroup.position.z) * lerpK;
    this.pelvisGroup.rotation.set(-0.18, 0, 0);

    // Slight dazed circular torso & head sway
    this.torsoGroup.rotation.set(
      0.14 + Math.sin(t * 3.2) * 0.06,
      0,
      Math.cos(t * 3.2) * 0.08
    );
    this.headGroup.position.set(0, 0.39, 0);
    this.headGroup.rotation.set(
      0.12 + Math.sin(t * 3.8) * 0.12,
      Math.sin(t * 2.1) * 0.16,
      Math.cos(t * 3.8) * 0.16
    );

    // Cute sitting V-pose with sneakers sticking out forward
    this.leftLegPivot.rotation.set(-1.38, 0.28, 0.22);
    this.rightLegPivot.rotation.set(-1.38, -0.28, -0.22);
    this.leftFootGroup.rotation.set(0.18, 0, 0);
    this.rightFootGroup.rotation.set(0.18, 0, 0);

    // Left hand braced on ground, right hand rubbing cap cozily!
    this.leftArmPivot.rotation.set(0.28, 0, 0.56);
    this.leftForearmPivot.rotation.set(-0.22, 0, 0);
    this.rightArmPivot.rotation.set(-1.15, 0, -1.65 + Math.sin(t * 5.2) * 0.12);
    this.rightForearmPivot.rotation.set(-0.92, 0, 0.35);

    this.satchelPivot.rotation.set(0.15, 0, 0.28);

    // Orbit cute golden dizzy stars above cap!
    this.bonkStarsGroup.visible = true;
    this.bonkStarsGroup.rotation.y = t * 3.4;
    for (let i = 0; i < this._bonkStars.length; i++) {
      this._bonkStars[i].position.y = Math.sin(t * 6.0 + i * 2.1) * 0.035;
      this._bonkStars[i].rotation.y = -t * 5.0;
    }
  }

  /**
   * Release all allocated Three.js geometries, materials, and canvas textures.
   */
  dispose() {
    for (let i = 0; i < this._geometries.length; i++) {
      this._geometries[i].dispose();
    }
    for (let i = 0; i < this._materials.length; i++) {
      this._materials[i].dispose();
    }
    for (let i = 0; i < this._textures.length; i++) {
      this._textures[i].dispose();
    }
    this._geometries.length = 0;
    this._materials.length = 0;
    this._textures.length = 0;
  }
}

export default RunnerMesh;
