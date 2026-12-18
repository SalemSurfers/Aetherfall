// A detailed procedural operative, rigged on THREE.Group pivots.
//
// There are no model files and no addons in this project, so the character is
// sculpted from primitives and merged into one vertex-coloured mesh per joint.
// That is what allows the detail — chest rig, pouches, knee pads, boot soles,
// headset, backpack — without paying a draw call for every strap: the whole
// body is a dozen meshes sharing a single material, and the palette is baked
// into the vertices.
//
// Animation is a hand-authored pose per frame: run, sprint, crouch, slide,
// jump, swim, freefall and glide all come out of one `pose()` call.

import * as THREE from 'three';
import { mergeParts } from '../world/geometry.js';
import { fabricSurface } from '../world/textures.js';

const DEFAULTS = {
  skin: 0xc08a63,
  jacket: 0x2f4f56,
  jacketDark: 0x22383d,
  vest: 0x2b3138,
  trousers: 0x39424a,
  boots: 0x1e2226,
  accent: 0xe0a54a,
  hair: 0x241d19,
  helmet: null
};

// --- Shared material ---------------------------------------------------------

let operativeMaterial = null;

function clothMaterial() {
  if (operativeMaterial) return operativeMaterial;
  const fabric = fabricSurface();
  operativeMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.04,
    normalMap: fabric.normalMap,
    roughnessMap: fabric.roughnessMap,
    envMapIntensity: 0.45
  });
  operativeMaterial.normalScale = new THREE.Vector2(0.6, 0.6);
  operativeMaterial.userData.persistent = true;
  return operativeMaterial;
}

// --- Shared geometry ---------------------------------------------------------

// Keyed by palette, so the fifteen bots on the island cost at most six body
// geometries rather than fifteen. Everything is persistent: the set is shared
// by every operative for the whole session.
const bodyCache = new Map();

function paletteKey(p) {
  return [
    p.skin, p.jacket, p.jacketDark, p.vest, p.trousers, p.boots,
    p.accent, p.hair, p.helmet ?? 'none'
  ].join('-');
}

const box = (w, h, d, x, y, z, color) => ({
  geometry: new THREE.BoxGeometry(w, h, d),
  matrix: new THREE.Matrix4().setPosition(x, y, z),
  color
});

const capsule = (r, len, x, y, z, color) => ({
  geometry: new THREE.CapsuleGeometry(r, len, 4, 8),
  matrix: new THREE.Matrix4().setPosition(x, y, z),
  color
});

const cyl = (rt, rb, h, seg, x, y, z, color, rot = null) => ({
  geometry: new THREE.CylinderGeometry(rt, rb, h, seg),
  matrix: (rot ? new THREE.Matrix4().makeRotationFromEuler(rot) : new THREE.Matrix4())
    .setPosition(x, y, z),
  color
});

const ball = (r, x, y, z, color, sx = 1, sy = 1, sz = 1) => ({
  geometry: new THREE.SphereGeometry(r, 12, 9),
  matrix: new THREE.Matrix4().makeScale(sx, sy, sz).setPosition(x, y, z),
  color
});

/// Builds every merged piece of one palette's body.
function buildBody(p) {
  const key = paletteKey(p);
  const cached = bodyCache.get(key);
  if (cached) return cached;

  const skin = p.skin;
  const jacket = p.jacket;
  const jacketDark = p.jacketDark;
  const vest = p.vest;
  const trousers = p.trousers;
  const boots = p.boots;
  const accent = p.accent;
  const hair = p.hair;
  const metal = 0x3d454e;
  const glove = 0x24282c;

  // -- Pelvis, belt, holster ------------------------------------------------
  const hips = [
    box(0.31, 0.2, 0.24, 0, -0.01, 0, trousers),
    box(0.33, 0.07, 0.26, 0, 0.075, 0, 0x2a2e33),        // belt
    box(0.07, 0.05, 0.02, 0, 0.078, 0.135, accent),       // buckle
    box(0.1, 0.13, 0.1, -0.16, -0.07, 0.03, 0x2f343a),    // hip pouch
    box(0.09, 0.06, 0.02, -0.16, -0.03, 0.085, accent),
    box(0.1, 0.17, 0.09, 0.17, -0.1, 0.02, 0x2a2e33),     // holster
    box(0.06, 0.1, 0.04, 0.17, -0.02, 0.07, metal),
    box(0.24, 0.06, 0.2, 0, -0.11, 0, jacketDark)         // jacket hem
  ];

  // -- Torso: base, armour, webbing, backpack ------------------------------
  const torso = [
    // A tapered elliptic barrel reads as a ribcage rather than a crate.
    {
      geometry: new THREE.CylinderGeometry(0.185, 0.155, 0.46, 14),
      matrix: new THREE.Matrix4().makeScale(1, 1, 0.66).setPosition(0, 0.24, 0),
      gradient: [jacketDark, jacket]
    },
    // Shoulder yoke and collar.
    box(0.42, 0.13, 0.24, 0, 0.44, 0, jacket),
    cyl(0.108, 0.115, 0.07, 12, 0, 0.5, 0, jacketDark),
    // Chest plate, slightly proud of the jacket.
    {
      geometry: new THREE.BoxGeometry(0.33, 0.33, 0.2),
      matrix: new THREE.Matrix4().makeRotationX(-0.04).setPosition(0, 0.26, 0.055),
      gradient: [0x1d2126, vest]
    },
    box(0.3, 0.05, 0.21, 0, 0.41, 0.06, 0x33393f),
    // Magazine pouches across the rig.
    box(0.085, 0.11, 0.06, -0.1, 0.19, 0.17, 0x2b3138),
    box(0.085, 0.11, 0.06, 0, 0.19, 0.175, 0x2b3138),
    box(0.085, 0.11, 0.06, 0.1, 0.19, 0.17, 0x2b3138),
    box(0.075, 0.03, 0.02, -0.1, 0.235, 0.2, accent),
    box(0.075, 0.03, 0.02, 0.1, 0.235, 0.2, accent),
    // Diagonal shoulder straps.
    {
      geometry: new THREE.BoxGeometry(0.07, 0.42, 0.03),
      matrix: new THREE.Matrix4().makeRotationZ(0.34).setPosition(-0.1, 0.27, 0.16),
      color: 0x2f353b
    },
    {
      geometry: new THREE.BoxGeometry(0.07, 0.42, 0.03),
      matrix: new THREE.Matrix4().makeRotationZ(-0.34).setPosition(0.1, 0.27, 0.16),
      color: 0x2f353b
    },
    // Radio on the left strap.
    box(0.07, 0.11, 0.05, -0.15, 0.36, 0.13, 0x22262a),
    cyl(0.008, 0.008, 0.2, 4, -0.15, 0.51, 0.13, metal),
    // Backpack, bedroll and side pouch.
    {
      geometry: new THREE.BoxGeometry(0.29, 0.36, 0.17),
      matrix: new THREE.Matrix4().setPosition(0, 0.26, -0.19),
      gradient: [0x232a30, 0x39434b]
    },
    cyl(0.07, 0.07, 0.3, 8, 0, 0.46, -0.19, accent,
      new THREE.Euler(0, 0, Math.PI / 2)),
    box(0.11, 0.1, 0.06, -0.15, 0.16, -0.24, 0x2a3036),
    box(0.05, 0.36, 0.03, -0.1, 0.3, -0.09, 0x33393f),
    box(0.05, 0.36, 0.03, 0.1, 0.3, -0.09, 0x33393f)
  ];

  // -- Head: skull, face, headset, hair or helmet ---------------------------
  const head = [
    cyl(0.055, 0.062, 0.1, 10, 0, -0.115, 0, skin),                 // neck
    ball(0.115, 0, 0.015, 0, skin, 1, 1.12, 1.02),                  // skull
    box(0.15, 0.075, 0.13, 0, -0.07, 0.022, skin),                  // jaw
    box(0.032, 0.05, 0.045, 0, -0.005, 0.115, skin),                // nose
    box(0.16, 0.028, 0.035, 0, 0.052, 0.098, skin),                 // brow
    ball(0.028, -0.109, 0.012, 0, skin),                            // ears
    ball(0.028, 0.109, 0.012, 0, skin),
    box(0.03, 0.016, 0.012, -0.045, 0.018, 0.108, 0x1b1f24),        // eyes
    box(0.03, 0.016, 0.012, 0.045, 0.018, 0.108, 0x1b1f24),
    box(0.12, 0.02, 0.02, 0, -0.045, 0.104, 0x8a4a44),              // mouth
    // Headset: band, ear cups and a boom mic.
    cyl(0.122, 0.126, 0.022, 14, 0, 0.035, 0, 0x1f2429,
      new THREE.Euler(0, 0, Math.PI / 2)),
    box(0.028, 0.075, 0.075, -0.118, 0.02, 0, 0x23282d),
    box(0.028, 0.075, 0.075, 0.118, 0.02, 0, 0x23282d),
    box(0.018, 0.018, 0.11, -0.1, -0.03, 0.065, 0x2b3036),
    ball(0.018, -0.1, -0.035, 0.118, 0x15181c)
  ];

  if (p.helmet) {
    head.push({
      geometry: new THREE.SphereGeometry(0.138, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      matrix: new THREE.Matrix4().makeScale(1, 1.06, 1.04).setPosition(0, 0.03, 0),
      color: p.helmet
    });
    head.push(cyl(0.142, 0.145, 0.028, 16, 0, 0.038, 0, p.helmet));
    // Rim and goggle strap.
    head.push(box(0.16, 0.045, 0.03, 0, 0.062, 0.115, 0x1b2026));
    head.push(box(0.05, 0.03, 0.03, 0.12, 0.02, 0, accent));
  } else {
    head.push({
      geometry: new THREE.SphereGeometry(0.121, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      matrix: new THREE.Matrix4().makeScale(1, 1.12, 1.02).setPosition(0, 0.03, -0.005),
      color: hair
    });
    // A fringe and a couple of tufts, so hair is not a bowl.
    head.push(box(0.16, 0.045, 0.05, 0, 0.098, 0.078, hair));
    head.push(box(0.05, 0.09, 0.06, -0.1, 0.06, 0.03, hair));
    head.push(box(0.05, 0.08, 0.06, 0.105, 0.055, 0.02, hair));
  }

  // -- Arms -----------------------------------------------------------------
  const upperArm = [
    ball(0.083, 0, 0.005, 0, jacket, 1.1, 0.95, 1.05),        // deltoid
    box(0.16, 0.1, 0.15, 0, 0.035, 0, vest),                  // shoulder plate
    capsule(0.058, 0.16, 0, -0.145, 0, jacket),
    cyl(0.062, 0.058, 0.045, 10, 0, -0.245, 0, jacketDark),   // cuff
    box(0.03, 0.02, 0.05, 0.06, -0.06, 0.02, accent)
  ];

  const forearm = [
    capsule(0.051, 0.15, 0, -0.12, 0, jacketDark),
    cyl(0.055, 0.056, 0.05, 10, 0, -0.205, 0, glove),         // glove cuff
    box(0.08, 0.03, 0.07, 0, -0.232, 0.005, 0x2b3036),        // wrist strap
    box(0.02, 0.014, 0.055, 0.045, -0.232, 0.005, accent)
  ];

  const hand = [
    box(0.072, 0.09, 0.055, 0, -0.045, 0.005, glove),         // palm
    box(0.066, 0.055, 0.048, 0, -0.105, 0.012, glove),        // fingers
    box(0.022, 0.05, 0.03, -0.038, -0.07, 0.03, glove),       // thumb
    box(0.066, 0.012, 0.05, 0, -0.078, 0.013, 0x33393f)
  ];

  // -- Legs -----------------------------------------------------------------
  const thigh = [
    capsule(0.083, 0.24, 0, -0.15, 0, trousers),
    box(0.1, 0.12, 0.06, 0.085, -0.16, 0.03, jacketDark),     // cargo pocket
    box(0.09, 0.02, 0.065, 0.085, -0.105, 0.03, accent),
    box(0.12, 0.06, 0.12, 0, -0.005, 0, 0x2f343a)             // hip seam
  ];

  const shin = [
    capsule(0.072, 0.2, 0, -0.13, 0, trousers),
    {
      geometry: new THREE.SphereGeometry(0.085, 10, 8),
      matrix: new THREE.Matrix4().makeScale(1, 0.8, 0.9).setPosition(0, 0.01, 0.03),
      color: vest
    },
    box(0.075, 0.03, 0.02, 0, 0.01, 0.105, accent),           // knee pad bolt
    cyl(0.075, 0.082, 0.1, 10, 0, -0.26, 0, boots)            // boot shaft
  ];

  const boot = [
    box(0.105, 0.085, 0.22, 0, -0.045, 0.035, boots),
    box(0.115, 0.032, 0.25, 0, -0.092, 0.04, 0x141619),       // sole
    box(0.1, 0.05, 0.06, 0, -0.035, 0.14, boots),             // toe cap
    box(0.09, 0.018, 0.13, 0, 0.005, 0.05, 0x2d3237),         // laces
    box(0.02, 0.03, 0.02, 0.045, -0.02, 0.07, accent)
  ];

  const glider = [
    // Canopy: three swept cells per side, built from tapered slabs.
    ...[-1, 1].flatMap((side) => ([
      {
        geometry: new THREE.BoxGeometry(1.55, 0.05, 0.62),
        matrix: new THREE.Matrix4()
          .makeRotationZ(side * -0.12)
          .premultiply(new THREE.Matrix4().makeRotationY(side * 0.16))
          .setPosition(side * 0.82, 0.28, -0.05),
        gradient: [0x1d5a63, 0x3f97a4]
      },
      {
        geometry: new THREE.BoxGeometry(1.05, 0.045, 0.5),
        matrix: new THREE.Matrix4()
          .makeRotationZ(side * -0.2)
          .setPosition(side * 1.85, 0.19, -0.08),
        gradient: [0x184d55, 0x2f7d89]
      },
      {
        geometry: new THREE.CylinderGeometry(0.016, 0.016, 1.5, 5),
        matrix: new THREE.Matrix4()
          .makeRotationZ(side * 0.75)
          .setPosition(side * 0.62, -0.42, 0.02),
        color: 0x2b3036
      },
      box(0.05, 0.28, 0.05, side * 0.34, -0.12, 0, 0x2b3036)
    ])),
    // Centre keel, leading-edge spar and the flare panels.
    box(0.16, 0.06, 1.3, 0, 0.3, -0.02, 0xe0a54a),
    box(2.9, 0.04, 0.14, 0, 0.3, -0.34, 0x1a444d),
    box(0.5, 0.9, 0.06, 0, -0.14, -0.42, 0xd8b06a),
    box(0.06, 0.5, 0.06, 0, -0.1, -0.02, 0x2b3036)
  ];

  const body = {
    hips: mergeParts(hips),
    torso: mergeParts(torso),
    head: mergeParts(head),
    upperArm: mergeParts(upperArm),
    forearm: mergeParts(forearm),
    hand: mergeParts(hand),
    thigh: mergeParts(thigh),
    shin: mergeParts(shin),
    boot: mergeParts(boot),
    glider: mergeParts(glider)
  };

  for (const geo of Object.values(body)) geo.userData.persistent = true;
  bodyCache.set(key, body);
  return body;
}

// --- Character ---------------------------------------------------------------

export class Character {
  constructor(options = {}) {
    const palette = { ...DEFAULTS, ...(options.palette ?? {}) };
    const G = buildBody(palette);
    this.material = clothMaterial();

    const mesh = (geo) => {
      const m = new THREE.Mesh(geo, this.material);
      m.castShadow = true;
      m.receiveShadow = false;
      return m;
    };

    this.root = new THREE.Group();
    this.root.name = 'operative';

    // Pivot chain: root -> hips -> spine -> chest -> head. Legs hang off the
    // hips so a crouch bends everything above the feet at once.
    this.hipPivot = new THREE.Group();
    this.hipPivot.position.y = 0.94;
    this.root.add(this.hipPivot);

    this.hipsMesh = mesh(G.hips);
    this.hipPivot.add(this.hipsMesh);

    this.spine = new THREE.Group();
    this.spine.position.y = 0.1;
    this.hipPivot.add(this.spine);

    this.torsoMesh = mesh(G.torso);
    this.spine.add(this.torsoMesh);

    this.chest = new THREE.Group();
    this.chest.position.y = 0.42;
    this.spine.add(this.chest);

    this.head = new THREE.Group();
    this.head.position.y = 0.2;
    this.chest.add(this.head);
    this.head.add(mesh(G.head));

    this.armL = this.buildArm(mesh, G, 1);
    this.armR = this.buildArm(mesh, G, -1);
    this.chest.add(this.armL.shoulder);
    this.chest.add(this.armR.shoulder);

    this.legL = this.buildLeg(mesh, G, 1);
    this.legR = this.buildLeg(mesh, G, -1);
    this.hipPivot.add(this.legL.hip);
    this.hipPivot.add(this.legR.hip);

    // Where a weapon sits, in the right hand.
    this.weaponMount = new THREE.Group();
    this.weaponMount.position.set(0, -0.11, 0.02);
    this.weaponMount.rotation.x = Math.PI / 2;
    this.armR.hand.add(this.weaponMount);
    this.weapon = null;

    // Glider, hidden until it deploys.
    this.glider = mesh(G.glider);
    this.glider.position.set(0, 1.2, -0.16);
    this.glider.visible = false;
    this.chest.add(this.glider);

    this.root.userData.character = this;

    // Animation state.
    this.phase = 0;
    this.time = Math.random() * 10;
    this.state = 'idle';
    this.dip = 0;
    this.recoilImpulse = 0;
    this.glideSway = 0;
  }

  buildArm(mesh, G, side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.205, 0.015, 0);
    shoulder.add(mesh(G.upperArm));

    const elbow = new THREE.Group();
    elbow.position.y = -0.27;
    shoulder.add(elbow);
    elbow.add(mesh(G.forearm));

    const hand = new THREE.Group();
    hand.position.y = -0.215;
    elbow.add(hand);
    hand.add(mesh(G.hand));

    return { shoulder, elbow, hand, side };
  }

  buildLeg(mesh, G, side) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.098, -0.02, 0);
    hip.add(mesh(G.thigh));

    const knee = new THREE.Group();
    knee.position.y = -0.42;
    hip.add(knee);
    knee.add(mesh(G.shin));

    const ankle = new THREE.Group();
    ankle.position.y = -0.4;
    knee.add(ankle);
    ankle.add(mesh(G.boot));

    return { hip, knee, ankle, side };
  }

  attachWeapon(mesh) {
    if (this.weapon) this.weaponMount.remove(this.weapon);
    this.weapon = mesh;
    if (mesh) this.weaponMount.add(mesh);
  }

  setGliderVisible(visible) {
    this.glider.visible = visible;
  }

  /// A landing dip: the knees take the impact and spring back.
  land(impact = 1) {
    this.dip = Math.min(1, 0.35 + impact * 0.55);
  }

  /// Resets every joint to its neutral angle. Each pose branch starts here, so
  /// no branch can leak a rotation into the next.
  neutral() {
    this.hipPivot.position.set(0, 0.94, 0);
    this.hipPivot.rotation.set(0, 0, 0);
    this.spine.rotation.set(0.02, 0, 0);
    this.chest.rotation.set(0, 0, 0);
    this.head.rotation.set(0, 0, 0);

    for (const arm of [this.armL, this.armR]) {
      arm.shoulder.rotation.set(0, 0, 0);
      arm.elbow.rotation.set(0, 0, 0);
      arm.hand.rotation.set(0, 0, 0);
    }
    for (const leg of [this.legL, this.legR]) {
      leg.hip.rotation.set(0, 0, 0);
      leg.knee.rotation.set(0, 0, 0);
      leg.ankle.rotation.set(0, 0, 0);
    }
    this.glider.rotation.set(0, 0, 0);
  }

  /// Drives every joint. `s` carries the animation inputs for this frame.
  pose(dt, s = {}) {
    const speed = s.speed ?? 0;
    const maxSpeed = s.maxSpeed ?? 10;
    const t = Math.min(1.4, speed / Math.max(0.001, maxSpeed));
    const airborne = s.airborne ?? false;
    const gliding = s.gliding ?? false;
    const freefall = s.freefall ?? false;
    const crouch = s.crouching ?? false;
    const sliding = s.sliding ?? false;
    const aiming = s.aiming ?? false;
    const swimming = s.swimming ?? false;

    this.time += dt;
    this.phase += dt * (1.2 + t * 5.2) * Math.PI * 2 * (speed > 0.2 ? 1 : 0.42);
    this.dip = Math.max(0, this.dip - dt * 3.4);
    this.recoilImpulse = Math.max(0, this.recoilImpulse - dt * 6);

    const swing = Math.sin(this.phase);
    const swing2 = Math.sin(this.phase * 2);
    const amp = Math.min(1, t * 1.2);

    this.neutral();

    // --- Victory Royale ----------------------------------------------------
    // Arms up, bouncing on the spot. Used while the winner's camera orbits.
    if (s.celebrate) {
      const t = this.time;
      const bounce = Math.abs(Math.sin(t * 5.5));
      this.hipPivot.position.y = 0.94 + bounce * 0.05;
      this.hipPivot.rotation.set(0, Math.sin(t * 2.6) * 0.28, 0);
      this.spine.rotation.x = -0.12;
      this.chest.rotation.y = Math.sin(t * 5.5) * 0.12;
      this.head.rotation.set(-0.3, Math.sin(t * 1.7) * 0.22, 0);

      const wave = Math.sin(t * 6.5) * 0.2;
      this.armL.shoulder.rotation.set(-0.25, 0.1, 2.35 + wave);
      this.armR.shoulder.rotation.set(-0.25, -0.1, -2.35 - wave);
      this.armL.elbow.rotation.set(-0.4, 0, 0.25);
      this.armR.elbow.rotation.set(-0.4, 0, -0.25);
      this.legL.hip.rotation.set(0.06, 0, 0.12);
      this.legR.hip.rotation.set(-0.06, 0, -0.12);
      this.legL.knee.rotation.x = 0.12 + bounce * 0.35;
      this.legR.knee.rotation.x = 0.12 + bounce * 0.35;
      this.state = 'celebrate';
      return;
    }

    // --- Airborne ----------------------------------------------------------
    if (freefall || gliding) {
      const spread = gliding ? 0.5 : 0.34;
      this.hipPivot.position.y = gliding ? 0.95 : 0.9;
      this.hipPivot.rotation.x = gliding ? 0.24 : 0.52;
      this.spine.rotation.x = gliding ? 0.18 : -0.14;

      this.armL.shoulder.rotation.set(-0.45, 0.3, 1.2);
      this.armR.shoulder.rotation.set(-0.45, -0.3, -1.2);
      this.armL.elbow.rotation.x = -0.55;
      this.armR.elbow.rotation.x = -0.55;

      this.legL.hip.rotation.set(-0.2, 0, spread);
      this.legR.hip.rotation.set(-0.2, 0, -spread);
      this.legL.knee.rotation.x = 0.42;
      this.legR.knee.rotation.x = 0.28;
      this.legL.ankle.rotation.x = gliding ? 0.1 : -0.3;
      this.legR.ankle.rotation.x = gliding ? 0.1 : -0.3;

      this.head.rotation.x = gliding ? -0.12 : -0.34;
      this.glideSway += dt;
      this.glider.rotation.z = Math.sin(this.glideSway * 0.9) * 0.07;
      this.glider.rotation.x = Math.sin(this.glideSway * 0.6) * 0.03;
      this.state = gliding ? 'gliding' : 'freefall';
      return;
    }

    if (swimming) {
      this.hipPivot.position.y = 0.84;
      this.hipPivot.rotation.x = 0.42;
      this.spine.rotation.x = 0.22;
      this.armL.shoulder.rotation.set(-1.2 + swing * 0.8, 0.2, 0.55);
      this.armR.shoulder.rotation.set(-1.2 - swing * 0.8, -0.2, -0.55);
      this.armL.elbow.rotation.x = -0.5;
      this.armR.elbow.rotation.x = -0.5;
      this.legL.hip.rotation.set(swing2 * 0.55, 0, 0.08);
      this.legR.hip.rotation.set(-swing2 * 0.55, 0, -0.08);
      this.legL.knee.rotation.x = 0.3;
      this.legR.knee.rotation.x = 0.3;
      this.head.rotation.x = -0.52;
      this.state = 'swimming';
      return;
    }

    if (sliding) {
      this.hipPivot.rotation.set(-1.05, 0, 0);
      this.hipPivot.position.y = 0.42;
      this.spine.rotation.x = 0.55;
      this.legL.hip.rotation.set(0.95, 0, 0.12);
      this.legR.hip.rotation.set(0.4, 0, -0.1);
      this.legL.knee.rotation.x = 0.35;
      this.legR.knee.rotation.x = 1.5;
      this.legL.ankle.rotation.x = -0.2;
      this.legR.ankle.rotation.x = 0.4;
      this.armL.shoulder.rotation.set(-0.9, 0, 0.85);
      this.armR.shoulder.rotation.set(-0.6, 0, -0.7);
      this.armL.elbow.rotation.x = -0.6;
      this.armR.elbow.rotation.x = -0.9;
      this.head.rotation.set(-0.5, 0, 0);
      this.state = 'sliding';
      return;
    }

    if (airborne) {
      // Tuck on the way up, reach on the way down.
      const rising = (s.verticalSpeed ?? 0) > 0;
      const reach = rising ? 0.55 : 1.0;
      this.legL.hip.rotation.set(-reach * 0.55, 0, 0.1);
      this.legR.hip.rotation.set(reach * 0.2, 0, -0.1);
      this.legL.knee.rotation.x = reach * 1.1;
      this.legR.knee.rotation.x = reach * 0.5;
      this.legL.ankle.rotation.x = -0.2;
      this.legR.ankle.rotation.x = -0.2;
      this.armL.shoulder.rotation.set(-1.2, 0, 0.55 + reach * 0.25);
      this.armR.shoulder.rotation.set(-1.2, 0, -0.55 - reach * 0.25);
      this.armL.elbow.rotation.x = -0.5;
      this.armR.elbow.rotation.x = -0.5;
      this.hipPivot.rotation.x = 0.1;
      this.spine.rotation.x = 0.06;
      this.head.rotation.x = -0.12;
      this.state = 'jumping';
      return;
    }

    // --- Grounded ----------------------------------------------------------
    const dip = this.dip;
    let hipY = 0.94 - dip * 0.16;
    let spineX = 0.02;

    if (crouch) {
      hipY = 0.62 - dip * 0.08;
      spineX = 0.36;
      this.legL.hip.rotation.x = 0.5;
      this.legR.hip.rotation.x = 0.5;
      this.legL.knee.rotation.x = 1.05;
      this.legR.knee.rotation.x = 1.05;
      this.legL.ankle.rotation.x = -0.5;
      this.legR.ankle.rotation.x = -0.5;
      this.legL.hip.rotation.z = 0.08;
      this.legR.hip.rotation.z = -0.08;
    }

    if (speed > 0.2) {
      const legAmp = amp * (crouch ? 0.45 : 1) * (aiming ? 0.6 : 1);
      const stride = crouch ? 0.55 : 0.9;

      this.legL.hip.rotation.x = swing * stride * legAmp;
      this.legR.hip.rotation.x = -swing * stride * legAmp;
      this.legL.hip.rotation.z = (crouch ? 0.08 : 0.035);
      this.legR.hip.rotation.z = -(crouch ? 0.08 : 0.035);
      this.legL.knee.rotation.x = Math.max(0, -swing) * 1.7 * legAmp + (crouch ? 1.05 : 0.14);
      this.legR.knee.rotation.x = Math.max(0, swing) * 1.7 * legAmp + (crouch ? 1.05 : 0.14);
      this.legL.ankle.rotation.x = -swing * 0.3 * legAmp;
      this.legR.ankle.rotation.x = swing * 0.3 * legAmp;

      if (aiming) {
        // Two-handed grip: both arms forward, left hand supporting the fore-end.
        this.armL.shoulder.rotation.set(-1.16, 0.42, 0.72);
        this.armR.shoulder.rotation.set(-1.34, -0.16, -0.42);
        this.armL.elbow.rotation.set(-1.05, 0.2, 0);
        this.armR.elbow.rotation.x = -0.7;
        this.head.rotation.y = -0.1;
      } else {
        const armSwing = crouch ? 0.4 : 0.78;
        this.armL.shoulder.rotation.set(-swing * armSwing * amp, 0, 0.16);
        this.armR.shoulder.rotation.set(swing * armSwing * amp, 0, -0.16);
        this.armL.elbow.rotation.x = -0.4 - Math.max(0, swing) * 0.6 * amp;
        this.armR.elbow.rotation.x = -0.4 - Math.max(0, -swing) * 0.6 * amp;
        // The hands stay slightly inboard, as a runner's do.
        this.armL.shoulder.rotation.y = 0.06;
        this.armR.shoulder.rotation.y = -0.06;
      }

      spineX += (crouch ? 0.16 : 0.1 + t * 0.16);
      this.hipPivot.rotation.set(0, swing * 0.1 * amp, -swing * 0.035 * amp);
      this.chest.rotation.y = -swing * 0.14 * amp;
      this.head.rotation.y = -this.chest.rotation.y * 0.7;
      this.head.rotation.x = -spineX * 0.45;
      hipY -= Math.abs(swing) * 0.05 * amp;
      this.state = crouch ? 'crouch-walk' : (t > 0.78 ? 'sprint' : 'run');
    } else {
      // Idle: breathing, a slow weight shift, weapon low-ready.
      const breath = Math.sin(this.time * 1.7) * 0.03;
      const shift = Math.sin(this.time * 0.42) * 0.02;

      this.legL.hip.rotation.set(0.02, 0, 0.055 + shift);
      this.legR.hip.rotation.set(-0.02, 0, -0.055 - shift);
      this.legL.knee.rotation.x = crouch ? 1.05 : 0.07;
      this.legR.knee.rotation.x = crouch ? 1.05 : 0.07;
      this.legL.ankle.rotation.x = crouch ? -0.5 : -0.02;
      this.legR.ankle.rotation.x = crouch ? -0.5 : -0.02;

      if (aiming) {
        this.armL.shoulder.rotation.set(-1.16, 0.42, 0.72);
        this.armR.shoulder.rotation.set(-1.34, -0.16, -0.42);
        this.armL.elbow.rotation.set(-1.05, 0.2, 0);
        this.armR.elbow.rotation.x = -0.7;
        this.head.rotation.set(0, -0.08, 0);
      } else {
        this.armL.shoulder.rotation.set(-0.08 + breath, 0.04, 0.19);
        this.armR.shoulder.rotation.set(-0.24 - breath, -0.04, -0.19);
        this.armL.elbow.rotation.x = -0.34;
        this.armR.elbow.rotation.x = -0.62;
        this.head.rotation.set(breath * 0.4, Math.sin(this.time * 0.31) * 0.22, 0);
      }
      this.hipPivot.rotation.set(0, 0, shift * 0.6);
      hipY += breath * 0.12;
      this.state = crouch ? 'crouch' : 'idle';
    }

    this.spine.rotation.x = spineX;
    this.hipPivot.position.y = hipY - dip * 0.05;

    // Landing and recoil, applied last so they survive whichever branch ran.
    this.legL.knee.rotation.x += dip * 0.7;
    this.legR.knee.rotation.x += dip * 0.7;
    this.spine.rotation.x -= this.recoilImpulse * 0.06;
    this.armR.shoulder.rotation.x -= this.recoilImpulse * 0.2;
    this.head.rotation.x -= this.recoilImpulse * 0.03;
  }

  /// A short, punchy upper-body recoil on firing.
  recoil(strength = 1) {
    this.recoilImpulse = Math.min(1.6, this.recoilImpulse + 0.35 * strength);
  }

  /// The body is built from geometries shared by every operative of a palette
  /// and one shared material, so there is nothing of its own to free.
  dispose() {}
}

// --- Weapons -----------------------------------------------------------------

let weaponMaterials = null;

function weaponMats() {
  if (!weaponMaterials) {
    weaponMaterials = {
      dark: new THREE.MeshStandardMaterial({ color: 0x24282d, roughness: 0.52, metalness: 0.62 }),
      mid: new THREE.MeshStandardMaterial({ color: 0x3f474f, roughness: 0.46, metalness: 0.55 }),
      accent: new THREE.MeshStandardMaterial({ color: 0x8a6b3a, roughness: 0.55, metalness: 0.35 }),
      glass: new THREE.MeshStandardMaterial({
        color: 0x8fd3e8, roughness: 0.08, metalness: 0.3,
        emissive: 0x2c6478, emissiveIntensity: 0.5
      })
    };
    for (const m of Object.values(weaponMaterials)) m.userData.persistent = true;
  }
  return weaponMaterials;
}

/// Procedural weapon meshes, mounted in the operative's hand.
export function makeWeaponMesh(kind) {
  const group = new THREE.Group();
  const { dark, mid, accent, glass } = weaponMats();

  const add = (geo, material, x, y, z, rz = 0, rx = 0) => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    mesh.rotation.z = rz;
    mesh.rotation.x = rx;
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };

  switch (kind) {
    case 'pistol':
      add(new THREE.BoxGeometry(0.05, 0.08, 0.22), mid, 0, 0, 0.06);
      add(new THREE.BoxGeometry(0.045, 0.12, 0.05), dark, 0, -0.08, -0.03, 0.2);
      add(new THREE.BoxGeometry(0.03, 0.03, 0.1), dark, 0, 0.01, 0.2);
      add(new THREE.BoxGeometry(0.012, 0.02, 0.05), glass, 0, 0.055, 0.03);
      break;
    case 'smg':
      add(new THREE.BoxGeometry(0.06, 0.1, 0.34), mid, 0, 0, 0.1);
      add(new THREE.BoxGeometry(0.04, 0.16, 0.06), dark, 0, -0.11, 0.02);
      add(new THREE.BoxGeometry(0.035, 0.035, 0.16), dark, 0, 0.005, 0.33);
      add(new THREE.BoxGeometry(0.05, 0.06, 0.1), dark, 0, -0.02, -0.1);
      add(new THREE.BoxGeometry(0.03, 0.032, 0.1), accent, 0, 0.07, 0.06);
      break;
    case 'rifle':
      add(new THREE.BoxGeometry(0.07, 0.11, 0.46), mid, 0, 0, 0.12);
      add(new THREE.BoxGeometry(0.045, 0.17, 0.07), dark, 0, -0.12, 0.02);
      add(new THREE.BoxGeometry(0.04, 0.04, 0.26), dark, 0, 0.01, 0.46);
      add(new THREE.BoxGeometry(0.05, 0.07, 0.16), dark, 0, -0.02, -0.16);
      add(new THREE.BoxGeometry(0.06, 0.05, 0.14), accent, 0, 0.085, 0.06);
      add(new THREE.CylinderGeometry(0.026, 0.026, 0.16, 8), dark, 0, 0.09, 0.14, 0, Math.PI / 2);
      add(new THREE.BoxGeometry(0.03, 0.07, 0.1), dark, 0, 0.07, 0.22);
      break;
    case 'shotgun':
      add(new THREE.BoxGeometry(0.08, 0.1, 0.52), accent, 0, 0, 0.14);
      add(new THREE.CylinderGeometry(0.026, 0.026, 0.44, 8), dark, 0, 0.045, 0.42, 0, Math.PI / 2);
      add(new THREE.BoxGeometry(0.05, 0.13, 0.08), dark, 0, -0.1, 0);
      add(new THREE.BoxGeometry(0.06, 0.07, 0.16), dark, 0, -0.01, -0.18);
      add(new THREE.BoxGeometry(0.055, 0.03, 0.22), dark, 0, -0.03, 0.32);
      break;
    case 'sniper':
      add(new THREE.BoxGeometry(0.06, 0.09, 0.68), mid, 0, 0, 0.16);
      add(new THREE.BoxGeometry(0.035, 0.035, 0.34), dark, 0, 0.01, 0.66);
      add(new THREE.CylinderGeometry(0.045, 0.045, 0.26, 10), dark, 0, 0.11, 0.14, 0, Math.PI / 2);
      add(new THREE.CylinderGeometry(0.032, 0.032, 0.03, 10), glass, 0, 0.11, 0.28, 0, Math.PI / 2);
      add(new THREE.BoxGeometry(0.045, 0.15, 0.07), dark, 0, -0.11, 0.02);
      add(new THREE.BoxGeometry(0.05, 0.08, 0.2), dark, 0, -0.01, -0.24);
      add(new THREE.BoxGeometry(0.06, 0.04, 0.18), accent, 0, -0.06, 0.06);
      break;
    case 'lmg':
      add(new THREE.BoxGeometry(0.09, 0.13, 0.56), mid, 0, 0, 0.14);
      add(new THREE.BoxGeometry(0.05, 0.05, 0.4), dark, 0, 0.015, 0.58);
      add(new THREE.CylinderGeometry(0.09, 0.09, 0.14, 12), dark, 0, -0.09, 0.06, Math.PI / 2);
      add(new THREE.BoxGeometry(0.05, 0.16, 0.08), dark, 0, -0.13, -0.02);
      add(new THREE.BoxGeometry(0.06, 0.09, 0.18), dark, 0, -0.01, -0.22);
      add(new THREE.BoxGeometry(0.05, 0.05, 0.2), accent, 0, 0.09, 0.06);
      break;
    default:
      add(new THREE.BoxGeometry(0.07, 0.1, 0.42), mid, 0, 0, 0.12);
  }

  group.position.set(0, 0, 0.04);
  return group;
}
