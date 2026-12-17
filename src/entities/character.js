// A procedural humanoid with a real skeleton of THREE.Group pivots.
//
// There are no model files and no addons in this project, so the operative is
// assembled from primitives and animated by rotating the joints of the group
// hierarchy directly. That gives running, sprinting, jumping, crouching,
// sliding, gliding and freefall, all driven by one `pose()` call per frame.

import * as THREE from 'three';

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

/// Builds the limb geometry once and shares it across every operative on the
/// island — the player, all the bots and the bus passengers.
function buildSharedGeometry() {
  return {
    torso: new THREE.BoxGeometry(0.56, 0.62, 0.32),
    chest: new THREE.BoxGeometry(0.6, 0.2, 0.34),
    hips: new THREE.BoxGeometry(0.44, 0.22, 0.3),
    head: new THREE.SphereGeometry(0.145, 12, 10),
    jaw: new THREE.BoxGeometry(0.2, 0.09, 0.16),
    neck: new THREE.CylinderGeometry(0.06, 0.07, 0.09, 8),
    upperArm: new THREE.CapsuleGeometry(0.072, 0.22, 4, 8),
    foreArm: new THREE.CapsuleGeometry(0.062, 0.21, 4, 8),
    hand: new THREE.BoxGeometry(0.09, 0.11, 0.07),
    thigh: new THREE.CapsuleGeometry(0.096, 0.28, 4, 8),
    shin: new THREE.CapsuleGeometry(0.078, 0.3, 4, 8),
    boot: new THREE.BoxGeometry(0.13, 0.11, 0.25),
    pack: new THREE.BoxGeometry(0.34, 0.4, 0.16),
    pouch: new THREE.BoxGeometry(0.12, 0.12, 0.07),
    pad: new THREE.BoxGeometry(0.14, 0.1, 0.16)
  };
}

let sharedGeometry = null;

/// The limb geometry is one set of buffers for every operative in the game.
/// It is marked persistent so a scene teardown does not free it out from under
/// the next match.
function getSharedGeometry() {
  if (!sharedGeometry) {
    sharedGeometry = buildSharedGeometry();
    for (const geo of Object.values(sharedGeometry)) {
      geo.userData.persistent = true;
    }
  }
  return sharedGeometry;
}

export class Character {
  constructor(options = {}) {
    const palette = { ...DEFAULTS, ...(options.palette ?? {}) };
    const G = getSharedGeometry();

    const mk = (color, roughness = 0.78, metalness = 0.05) =>
      new THREE.MeshStandardMaterial({ color, roughness, metalness });

    this.materialSkin = mk(palette.skin, 0.72);
    this.materialJacket = mk(palette.jacket, 0.82);
    this.materialJacketDark = mk(palette.jacketDark, 0.84);
    this.materialVest = mk(palette.vest, 0.7, 0.15);
    this.materialTrousers = mk(palette.trousers, 0.86);
    this.materialBoots = mk(palette.boots, 0.64, 0.2);
    this.materialAccent = mk(palette.accent, 0.5, 0.35);
    this.materialHair = mk(palette.hair, 0.9);

    this.root = new THREE.Group();
    this.root.name = 'operative';

    // Pivot chain: root -> hips pivot -> spine -> chest -> head; legs hang off
    // the hips pivot so a crouch bends everything above the feet at once.
    this.hipPivot = new THREE.Group();
    this.hipPivot.position.y = 0.92;
    this.root.add(this.hipPivot);

    this.hipsMesh = new THREE.Mesh(G.hips, this.materialTrousers);
    this.hipPivot.add(this.hipsMesh);

    this.spine = new THREE.Group();
    this.spine.position.y = 0.14;
    this.hipPivot.add(this.spine);

    this.torsoMesh = new THREE.Mesh(G.torso, this.materialJacket);
    this.torsoMesh.position.y = 0.33;
    this.spine.add(this.torsoMesh);

    // Vest plate and pouches.
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.44, 0.2), this.materialVest);
    vest.position.set(0, 0.34, 0.14);
    this.spine.add(vest);
    const pouchA = new THREE.Mesh(G.pouch, this.materialVest);
    pouchA.position.set(-0.17, 0.2, 0.2);
    this.spine.add(pouchA);
    const pouchB = new THREE.Mesh(G.pouch, this.materialAccent);
    pouchB.position.set(0.17, 0.2, 0.2);
    this.spine.add(pouchB);

    // Backpack reads instantly from the third-person camera.
    this.pack = new THREE.Mesh(G.pack, this.materialJacketDark);
    this.pack.position.set(0, 0.34, -0.22);
    this.spine.add(this.pack);

    this.chest = new THREE.Group();
    this.chest.position.y = 0.58;
    this.spine.add(this.chest);

    const collar = new THREE.Mesh(G.chest, this.materialJacketDark);
    collar.position.y = 0.02;
    this.chest.add(collar);

    // Head.
    this.neck = new THREE.Mesh(G.neck, this.materialSkin);
    this.neck.position.y = 0.08;
    this.chest.add(this.neck);
    this.head = new THREE.Group();
    this.head.position.y = 0.2;
    this.chest.add(this.head);

    const skull = new THREE.Mesh(G.head, this.materialSkin);
    skull.scale.set(1, 1.1, 1.02);
    this.head.add(skull);
    const jaw = new THREE.Mesh(G.jaw, this.materialSkin);
    jaw.position.set(0, -0.09, 0.03);
    this.head.add(jaw);

    // Hair or a helmet, whichever the operative was given.
    if (palette.helmet) {
      const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.165, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), mk(palette.helmet, 0.5, 0.2));
      helmet.position.y = 0.03;
      this.head.add(helmet);
    } else {
      const hair = new THREE.Mesh(new THREE.SphereGeometry(0.152, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.66), this.materialHair);
      hair.position.y = 0.02;
      this.head.add(hair);
    }
    // A visor slit: the only thing that reads as a face at this distance.
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.19, 0.045, 0.02),
      mk(0x101418, 0.3, 0.4)
    );
    visor.position.set(0, 0.005, 0.135);
    this.head.add(visor);

    // Arms.
    this.armL = this.buildArm(G, 1);
    this.armR = this.buildArm(G, -1);
    this.chest.add(this.armL.shoulder);
    this.chest.add(this.armR.shoulder);

    // Legs.
    this.legL = this.buildLeg(G, 1);
    this.legR = this.buildLeg(G, -1);
    this.hipPivot.add(this.legL.hip);
    this.hipPivot.add(this.legR.hip);

    // Where a weapon sits, in the right hand. The mount is turned a quarter
    // turn so the barrel hangs down while the arm is at rest, and points along
    // the view when the aiming pose lifts the shoulder and elbow.
    this.weaponMount = new THREE.Group();
    this.weaponMount.position.set(0, -0.11, 0.02);
    this.weaponMount.rotation.x = Math.PI / 2;
    this.armR.hand.add(this.weaponMount);
    this.weapon = null;

    // Glider, hidden until it deploys.
    this.glider = this.buildGlider();
    this.glider.visible = false;
    this.chest.add(this.glider);

    this.root.traverse((o) => {
      if (o.isMesh) o.castShadow = false;
    });

    // Animation state, advanced by pose().
    this.phase = 0;
    this.root.userData.character = this;
    this.state = 'idle';
    this.leanBlend = 0;
  }

  buildArm(G, side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.36, 0.1, 0);

    const pad = new THREE.Mesh(G.pad, this.materialVest);
    pad.position.set(side * 0.02, 0.02, 0);
    shoulder.add(pad);

    const upper = new THREE.Mesh(G.upperArm, this.materialJacket);
    upper.position.y = -0.16;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.31;
    shoulder.add(elbow);

    const fore = new THREE.Mesh(G.foreArm, this.materialJacketDark);
    fore.position.y = -0.16;
    elbow.add(fore);

    const hand = new THREE.Group();
    hand.position.y = -0.31;
    elbow.add(hand);

    const handMesh = new THREE.Mesh(G.hand, this.materialSkin);
    hand.add(handMesh);

    return { shoulder, elbow, hand, side };
  }

  buildLeg(G, side) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.14, -0.06, 0);

    const thigh = new THREE.Mesh(G.thigh, this.materialTrousers);
    thigh.position.y = -0.21;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.42;
    hip.add(knee);

    const pad = new THREE.Mesh(G.pouch, this.materialAccent);
    pad.position.set(0, 0.02, 0.08);
    pad.scale.set(1.1, 0.7, 0.8);
    knee.add(pad);

    const shin = new THREE.Mesh(G.shin, this.materialTrousers);
    shin.position.y = -0.22;
    knee.add(shin);

    const ankle = new THREE.Group();
    ankle.position.y = -0.44;
    knee.add(ankle);

    const boot = new THREE.Mesh(G.boot, this.materialBoots);
    boot.position.set(0, -0.02, 0.05);
    ankle.add(boot);

    return { hip, knee, ankle, side };
  }

  buildGlider() {
    const group = new THREE.Group();
    group.position.set(0, 1.5, -0.18);

    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0x2f7d8c, roughness: 0.55, metalness: 0.1,
      side: THREE.DoubleSide
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xe0a54a, roughness: 0.5, metalness: 0.2
    });

    // Two swept wings, drawn as thin tapered boxes.
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.06, 1.3), canopyMat);
      wing.position.set(side * 1.35, 0.15, -0.1);
      wing.rotation.z = side * -0.14;
      wing.rotation.y = side * 0.2;
      group.add(wing);

      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.5, 4), trimMat);
      strut.position.set(side * 0.66, 0.72, 0);
      strut.rotation.z = side * 0.62;
      group.add(strut);

      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 1.1), trimMat);
      tip.position.set(side * 2.58, 0.06, -0.1);
      group.add(tip);
    }

    const keel = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 1.5), trimMat);
    keel.position.set(0, 0.02, -0.5);
    group.add(keel);

    return group;
  }

  attachWeapon(mesh) {
    if (this.weapon) {
      this.weaponMount.remove(this.weapon);
    }
    this.weapon = mesh;
    if (mesh) this.weaponMount.add(mesh);
  }

  setGliderVisible(visible) {
    this.glider.visible = visible;
  }

  /// Drives every joint. `s` carries the animation inputs for this frame.
  pose(dt, s) {
    const speed = s.speed ?? 0;
    const maxSpeed = s.maxSpeed ?? 10;
    const t = speed / Math.max(0.001, maxSpeed);

    // Stride frequency rises with speed; at a standstill the phase freezes.
    const stride = 1.35 + t * 4.2;
    if (speed > 0.2) this.phase += dt * stride * Math.PI * 2;

    const air = s.airborne ?? false;
    const gliding = s.gliding ?? false;
    const freefall = s.freefall ?? false;
    const crouch = s.crouching ?? false;
    const sliding = s.sliding ?? false;
    const aiming = s.aiming ?? false;
    const swimming = s.swimming ?? false;

    const swing = Math.sin(this.phase);
    const swing2 = Math.sin(this.phase * 2);
    const amp = Math.min(1, t * 1.15);

    let hipY = 0.92;
    let spineX = 0;
    let hipRot = 0;
    let legSpread = 0;

    if (freefall || gliding) {
      // Superhero fall, then a wide glide stance under the canopy.
      const spread = gliding ? 0.42 : 0.3;
      hipRot = gliding ? 0.22 : 0.5;
      hipY = gliding ? 0.95 : 0.92;
      this.armL.shoulder.rotation.set(-0.4, 0.35, 1.15);
      this.armR.shoulder.rotation.set(-0.4, -0.35, -1.15);
      this.armL.elbow.rotation.x = -0.5;
      this.armR.elbow.rotation.x = -0.5;
      this.legL.hip.rotation.set(-0.2, 0, spread);
      this.legR.hip.rotation.set(-0.2, 0, -spread);
      this.legL.knee.rotation.x = 0.35;
      this.legR.knee.rotation.x = 0.35;
      this.legL.ankle.rotation.x = gliding ? 0.1 : -0.3;
      this.legR.ankle.rotation.x = gliding ? 0.1 : -0.3;
      spineX = gliding ? 0.16 : -0.12;
      this.hipPivot.position.y = hipY;
      this.hipPivot.rotation.x = hipRot;
      this.hipPivot.rotation.z = gliding ? Math.sin(this.phase * 0.6) * 0.05 : 0;
      this.spine.rotation.x = spineX;
      this.spine.rotation.z = 0;
      this.chest.rotation.y = 0;
      this.head.rotation.set(gliding ? -0.1 : -0.3, 0, 0);
      this.glider.rotation.z = Math.sin(this.phase * 0.9) * 0.06;
      this.state = gliding ? 'gliding' : 'freefall';
      return;
    }

    if (swimming) {
      hipY = 0.86;
      spineX = 0.25;
      this.armL.shoulder.rotation.set(-1.2 + swing * 0.7, 0.2, 0.55);
      this.armR.shoulder.rotation.set(-1.2 - swing * 0.7, -0.2, -0.55);
      this.armL.elbow.rotation.x = -0.5;
      this.armR.elbow.rotation.x = -0.5;
      this.legL.hip.rotation.set(swing2 * 0.5, 0, 0.06);
      this.legR.hip.rotation.set(-swing2 * 0.5, 0, -0.06);
      this.legL.knee.rotation.x = 0.3;
      this.legR.knee.rotation.x = 0.3;
      this.legL.ankle.rotation.x = 0;
      this.legR.ankle.rotation.x = 0;
      this.hipPivot.position.y = hipY;
      this.hipPivot.rotation.set(0.35, 0, 0);
      this.spine.rotation.x = spineX;
      this.head.rotation.set(-0.5, 0, 0);
      this.state = 'swimming';
      return;
    }

    if (sliding) {
      // Feet first, torso back, one knee tucked.
      this.hipPivot.rotation.set(-1.05, 0, 0);
      this.hipPivot.position.y = 0.42;
      this.spine.rotation.x = 0.55;
      this.spine.rotation.z = 0;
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

    if (air) {
      // Tuck on the way up, reach on the way down.
      const up = s.verticalSpeed ?? 0;
      const reach = up > 0 ? 0.6 : 1.1;
      this.legL.hip.rotation.set(-reach * 0.5, 0, 0.1);
      this.legR.hip.rotation.set(reach * 0.25, 0, -0.1);
      this.legL.knee.rotation.x = reach * 1.0;
      this.legR.knee.rotation.x = reach * 0.45;
      this.legL.ankle.rotation.x = -0.2;
      this.legR.ankle.rotation.x = -0.2;
      this.armL.shoulder.rotation.set(-1.5, 0, 0.5);
      this.armR.shoulder.rotation.set(-1.5, 0, -0.5);
      this.armL.elbow.rotation.x = -0.4;
      this.armR.elbow.rotation.x = -0.4;
      this.hipPivot.rotation.set(0.1, 0, 0);
      this.hipPivot.position.y = 0.92;
      this.spine.rotation.set(0.08, 0, 0);
      this.head.rotation.set(-0.12, 0, 0);
      this.state = 'jumping';
      return;
    }

    // --- Grounded locomotion ------------------------------------------------

    if (crouch) {
      hipY = 0.62;
      spineX = 0.34;
      legSpread = 0.1;
    }

    const legAmp = amp * (crouch ? 0.5 : 1) * (aiming ? 0.55 : 1);

    if (speed > 0.2) {
      this.legL.hip.rotation.x = swing * 0.85 * legAmp;
      this.legR.hip.rotation.x = -swing * 0.85 * legAmp;
      this.legL.hip.rotation.z = legSpread;
      this.legR.hip.rotation.z = -legSpread;
      this.legL.knee.rotation.x = Math.max(0, -swing) * 1.5 * legAmp + 0.12;
      this.legR.knee.rotation.x = Math.max(0, swing) * 1.5 * legAmp + 0.12;
      this.legL.ankle.rotation.x = -swing * 0.25 * legAmp;
      this.legR.ankle.rotation.x = swing * 0.25 * legAmp;

      // Arms counter-swing, or hold the weapon when aiming.
      if (aiming) {
        this.armL.shoulder.rotation.set(-1.32, 0.28, 0.62);
        this.armR.shoulder.rotation.set(-1.4, -0.2, -0.5);
        this.armL.elbow.rotation.x = -0.85;
        this.armR.elbow.rotation.x = -0.55;
      } else {
        this.armL.shoulder.rotation.set(-swing * 0.75 * amp, 0, 0.14);
        this.armR.shoulder.rotation.set(swing * 0.75 * amp, 0, -0.14);
        this.armL.elbow.rotation.x = -0.35 - Math.max(0, swing) * 0.5;
        this.armR.elbow.rotation.x = -0.35 - Math.max(0, -swing) * 0.5;
      }

      spineX += 0.06 + t * 0.16;
      this.hipPivot.rotation.set(0, swing * 0.09 * amp, 0);
      this.chest.rotation.y = -swing * 0.12 * amp;
      this.head.rotation.set(-spineX * 0.5, swing * 0.05 * amp, 0);
      this.hipPivot.position.y = hipY - Math.abs(swing) * 0.045 * amp;
      this.state = crouch ? 'crouch-walk' : (t > 0.75 ? 'sprint' : 'run');
    } else {
      // Idle: breathing, a slow head turn, weapon low-ready.
      this.legL.hip.rotation.set(0, 0, legSpread + 0.04);
      this.legR.hip.rotation.set(0, 0, -legSpread - 0.04);
      this.legL.knee.rotation.x = crouch ? 0.9 : 0.06;
      this.legR.knee.rotation.x = crouch ? 0.9 : 0.06;
      this.legL.ankle.rotation.x = crouch ? -0.4 : 0;
      this.legR.ankle.rotation.x = crouch ? -0.4 : 0;

      const breath = Math.sin(this.phase * 0.54 + 1) * 0.035;
      if (aiming) {
        this.armL.shoulder.rotation.set(-1.32, 0.28, 0.62);
        this.armR.shoulder.rotation.set(-1.4, -0.2, -0.5);
        this.armL.elbow.rotation.x = -0.85;
        this.armR.elbow.rotation.x = -0.55;
      } else {
        this.armL.shoulder.rotation.set(-0.1 + breath, 0, 0.16);
        this.armR.shoulder.rotation.set(-0.22 - breath, 0, -0.16);
        this.armL.elbow.rotation.x = -0.32;
        this.armR.elbow.rotation.x = -0.55;
      }
      this.hipPivot.rotation.set(0, 0, 0);
      this.hipPivot.position.y = hipY + breath * 0.35;
      this.chest.rotation.y = 0;
      this.head.rotation.set(0, Math.sin(this.phase * 0.31) * 0.16, 0);
      this.state = crouch ? 'crouch' : 'idle';
    }

    this.spine.rotation.x = spineX;
    this.spine.rotation.z = 0;
  }

  /// A short, punchy upper-body recoil on firing.
  recoil(strength = 1) {
    this.armR.shoulder.rotation.x -= 0.22 * strength;
    this.spine.rotation.x -= 0.045 * strength;
    this.head.rotation.x -= 0.03 * strength;
  }

  /// Releases only what this operative created. The limb geometry and the
  /// per-palette materials belong to the class, not to one body.
  dispose() {
    this.root.traverse((o) => {
      if (o.isMesh && o.geometry) {
        // Skip the shared limb set; free anything built for this instance.
        if (!o.geometry.userData.persistent) o.geometry.dispose();
      }
    });

    for (const material of [
      this.materialSkin, this.materialJacket, this.materialJacketDark,
      this.materialVest, this.materialTrousers, this.materialBoots,
      this.materialAccent, this.materialHair
    ]) {
      material?.dispose();
    }
  }
}

/// Procedural weapon meshes, mounted in the operative's hand.
export function makeWeaponMesh(kind) {
  const group = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2f35, roughness: 0.55, metalness: 0.6 });
  const mid = new THREE.MeshStandardMaterial({ color: 0x4a525a, roughness: 0.5, metalness: 0.5 });
  const accent = new THREE.MeshStandardMaterial({ color: 0x8a6b3a, roughness: 0.6, metalness: 0.3 });

  const add = (geo, material, x, y, z, rz = 0) => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    mesh.rotation.z = rz;
    group.add(mesh);
    return mesh;
  };

  switch (kind) {
    case 'pistol':
      add(new THREE.BoxGeometry(0.05, 0.08, 0.22), mid, 0, 0, 0.06);
      add(new THREE.BoxGeometry(0.045, 0.12, 0.05), dark, 0, -0.08, -0.03, 0.2);
      add(new THREE.BoxGeometry(0.03, 0.03, 0.1), dark, 0, 0.01, 0.2);
      break;
    case 'smg':
      add(new THREE.BoxGeometry(0.06, 0.1, 0.34), mid, 0, 0, 0.1);
      add(new THREE.BoxGeometry(0.04, 0.16, 0.06), dark, 0, -0.11, 0.02);
      add(new THREE.BoxGeometry(0.035, 0.035, 0.16), dark, 0, 0.005, 0.33);
      add(new THREE.BoxGeometry(0.05, 0.06, 0.1), dark, 0, -0.02, -0.1);
      break;
    case 'rifle':
      add(new THREE.BoxGeometry(0.07, 0.11, 0.46), mid, 0, 0, 0.12);
      add(new THREE.BoxGeometry(0.045, 0.17, 0.07), dark, 0, -0.12, 0.02);
      add(new THREE.BoxGeometry(0.04, 0.04, 0.26), dark, 0, 0.01, 0.46);
      add(new THREE.BoxGeometry(0.05, 0.07, 0.16), dark, 0, -0.02, -0.16);
      add(new THREE.BoxGeometry(0.06, 0.05, 0.14), accent, 0, 0.085, 0.06);
      add(new THREE.BoxGeometry(0.03, 0.07, 0.1), dark, 0, 0.07, 0.22);
      break;
    case 'shotgun':
      add(new THREE.BoxGeometry(0.08, 0.1, 0.52), accent, 0, 0, 0.14);
      add(new THREE.BoxGeometry(0.05, 0.05, 0.3), dark, 0, 0.045, 0.42);
      add(new THREE.BoxGeometry(0.05, 0.13, 0.08), dark, 0, -0.1, 0);
      add(new THREE.BoxGeometry(0.06, 0.07, 0.16), dark, 0, -0.01, -0.18);
      break;
    case 'sniper':
      add(new THREE.BoxGeometry(0.06, 0.09, 0.68), mid, 0, 0, 0.16);
      add(new THREE.BoxGeometry(0.035, 0.035, 0.34), dark, 0, 0.01, 0.66);
      add(new THREE.CylinderGeometry(0.045, 0.045, 0.26, 8), dark, 0, 0.11, 0.14).rotation.x = Math.PI / 2;
      add(new THREE.BoxGeometry(0.045, 0.15, 0.07), dark, 0, -0.11, 0.02);
      add(new THREE.BoxGeometry(0.05, 0.08, 0.2), dark, 0, -0.01, -0.24);
      break;
    case 'lmg':
      add(new THREE.BoxGeometry(0.09, 0.13, 0.56), mid, 0, 0, 0.14);
      add(new THREE.BoxGeometry(0.05, 0.05, 0.4), dark, 0, 0.015, 0.58);
      add(new THREE.CylinderGeometry(0.09, 0.09, 0.14, 10), dark, 0, -0.09, 0.06).rotation.z = Math.PI / 2;
      add(new THREE.BoxGeometry(0.05, 0.16, 0.08), dark, 0, -0.13, -0.02);
      add(new THREE.BoxGeometry(0.06, 0.09, 0.18), dark, 0, -0.01, -0.22);
      break;
    default:
      add(new THREE.BoxGeometry(0.07, 0.1, 0.42), mid, 0, 0, 0.12);
  }

  // The mount sits in the right hand, which points down -Z once the arm hangs
  // at the side, so the weapon is turned to point the way the operative faces.
  group.position.set(0, 0, 0.04);
  return group;
}
