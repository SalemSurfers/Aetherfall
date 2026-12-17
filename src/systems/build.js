// The build system: walls, floors, ramps and roofs, snapped to a grid in front
// of the player and paid for with materials.
//
// Pieces are real collision boxes, so a wall stops a bullet and a ramp is
// something you can actually run up. They are also destructible, which is what
// makes a build fight a build fight.

import * as THREE from 'three';
import { BUILD } from '../core/config.js';
import { Collider } from '../world/world.js';

const PIECE_TYPES = ['wall', 'floor', 'ramp', 'roof'];

const SHARED = {};

function shared() {
  if (SHARED.ready) return SHARED;

  // The four piece shapes are shared by every build in every match, so they
  // outlive one scene. Their materials are too; each placed piece gets a
  // clone only when it needs to differ.
  SHARED.wall = new THREE.BoxGeometry(BUILD.wallWidth, BUILD.wallHeight, 0.28);
  SHARED.floor = new THREE.BoxGeometry(BUILD.wallWidth, 0.28, BUILD.wallWidth);
  SHARED.ramp = new THREE.BoxGeometry(BUILD.wallWidth, 0.28, BUILD.wallWidth * 1.32);
  SHARED.roof = new THREE.ConeGeometry(BUILD.wallWidth * 0.78, BUILD.wallHeight * 0.62, 4);
  SHARED.roof.rotateY(Math.PI / 4);
  for (const geo of [SHARED.wall, SHARED.floor, SHARED.ramp, SHARED.roof]) {
    geo.userData.persistent = true;
  }

  SHARED.material = new THREE.MeshStandardMaterial({
    color: BUILD.colors.wood,
    roughness: 0.85,
    metalness: 0.05
  });
  SHARED.material.userData.persistent = true;

  SHARED.ghostMaterial = new THREE.MeshBasicMaterial({
    color: 0x7fe8ff, transparent: true, opacity: 0.32, depthWrite: false
  });
  SHARED.ghostMaterial.userData.persistent = true;

  SHARED.ghostBad = new THREE.MeshBasicMaterial({
    color: 0xff6a6a, transparent: true, opacity: 0.3, depthWrite: false
  });
  SHARED.ghostBad.userData.persistent = true;

  SHARED.ready = true;
  return SHARED;
}

export class BuildSystem {
  constructor(scene, collision) {
    this.scene = scene;
    this.collision = collision;
    this.pieces = [];
    this.active = false;
    this.type = 'wall';
    this.materials = BUILD.startMaterials;
    this.rotation = 0;

    const S = shared();
    this.ghost = new THREE.Mesh(S.wall, S.ghostMaterial);
    this.ghost.visible = false;
    this.ghost.renderOrder = 4;
    this.scene.add(this.ghost);

    this.preview = null;
    this.cooldown = 0;
    this.lastPlacement = null;
  }

  toggle() {
    this.active = !this.active;
    this.ghost.visible = false;
    return this.active;
  }

  setType(type) {
    if (!PIECE_TYPES.includes(type)) return;
    this.type = type;
    this.active = true;
  }

  cycleType() {
    const i = PIECE_TYPES.indexOf(this.type);
    this.type = PIECE_TYPES[(i + 1) % PIECE_TYPES.length];
    return this.type;
  }

  /// Works out where a piece would go, given the player's position and facing.
  /// `yaw` is the camera yaw, whose forward in world space is (-sin, -cos).
  computePlacement(position, yaw) {
    // The camera looks along (-sin yaw, -cos yaw), so that is "forward".
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);

    const dist = BUILD.wallWidth * 0.62;
    const px = position.x + fx * dist;
    const pz = position.z + fz * dist;

    // Snap to the grid, so adjacent pieces line up.
    const gx = Math.round(px / BUILD.grid) * BUILD.grid;
    const gz = Math.round(pz / BUILD.grid) * BUILD.grid;

    // The piece's own yaw is the direction it faces: toward the player's view.
    const rot = Math.atan2(fx, fz);

    // `base` is the floor level the piece stands on. Every type is built upward
    // from it, and the mesh centre is offset by the type's half-height.
    const base = Math.round(position.y / BUILD.wallHeight) * BUILD.wallHeight;

    return { x: gx, base, z: gz, rot };
  }

  updateGhost(position, yaw) {
    if (!this.active) {
      this.ghost.visible = false;
      return null;
    }
    const S = shared();
    const placement = this.computePlacement(position, yaw);

    this.ghost.geometry = S[this.type];
    this.ghost.rotation.set(0, placement.rot, 0);
    this.ghost.position.set(placement.x, placement.base, placement.z);
    if (this.type === 'wall') this.ghost.position.y += BUILD.wallHeight / 2;
    if (this.type === 'ramp') {
      // The ramp's slab is tilted about its own X axis, and its centre sits on
      // the midpoint of the rise.
      this.ghost.rotateX(-Math.atan2(BUILD.wallHeight, BUILD.wallWidth));
      this.ghost.position.y += BUILD.wallHeight / 2;
    }
    if (this.type === 'roof') this.ghost.position.y += BUILD.wallHeight * 0.5;

    const affordable = this.materials >= BUILD.pieceCost;
    this.ghost.material = affordable ? S.ghostMaterial : S.ghostBad;
    this.ghost.visible = true;

    this.preview = placement;
    return placement;
  }

  /// Places the previewed piece. Returns the piece, or null if it could not.
  place() {
    if (!this.active || !this.preview) return null;
    if (this.materials < BUILD.pieceCost) return null;
    if (this.cooldown > 0) return null;
    if (this.pieces.length >= BUILD.maxPieces) {
      // Recycle the oldest piece so a long match never stalls.
      this.removePiece(this.pieces[0]);
    }

    const S = shared();
    const p = this.preview;

    // Refuse a piece that would swallow the player.
    const dx = Math.abs(p.x - this.playerX);
    const dz = Math.abs(p.z - this.playerZ);
    if (dx < 1.4 && dz < 1.4) return null;

    const material = S.material.clone();
    material.userData.owned = true;

    const mesh = new THREE.Mesh(S[this.type], material);
    mesh.rotation.set(0, p.rot, 0);
    mesh.position.set(p.x, p.base, p.z);
    if (this.type === 'wall') mesh.position.y += BUILD.wallHeight / 2;
    if (this.type === 'ramp') {
      mesh.rotateX(-Math.atan2(BUILD.wallHeight, BUILD.wallWidth));
      mesh.position.y += BUILD.wallHeight / 2;
    }
    if (this.type === 'roof') mesh.position.y += BUILD.wallHeight * 0.5;
    this.scene.add(mesh);

    // --- Collision ---------------------------------------------------------
    let collider = null;
    let rampColliders = null;
    const swapped = Math.abs(Math.round(p.rot / (Math.PI / 2))) % 2 === 1;

    if (this.type === 'wall') {
      const w = swapped ? 0.28 : BUILD.wallWidth;
      const d = swapped ? BUILD.wallWidth : 0.28;
      collider = new Collider(p.x, p.base + BUILD.wallHeight / 2, p.z,
        w, BUILD.wallHeight, d, 'build');
    } else if (this.type === 'floor') {
      collider = new Collider(p.x, p.base + 0.14, p.z,
        BUILD.wallWidth, 0.28, BUILD.wallWidth, 'build');
    } else if (this.type === 'roof') {
      collider = new Collider(p.x, p.base + BUILD.wallHeight * 0.5, p.z,
        BUILD.wallWidth, BUILD.wallHeight * 0.5, BUILD.wallWidth, 'build');
    } else {
      // The ramp's visual is one tilted slab; its collision is a run of short
      // steps, so the player can walk up it. A single tilted box cannot be
      // climbed: the step-up logic only understands a flat top.
      const steps = 7;
      const stepRise = BUILD.wallHeight / steps;
      const run = BUILD.wallWidth / steps;
      const cos = Math.cos(p.rot);
      const sin = Math.sin(p.rot);
      rampColliders = [];
      for (let i = 0; i < steps; i++) {
        // Steps climb away from the player, along the piece's forward axis.
        const localZ = BUILD.wallWidth / 2 - (i + 0.5) * run;
        const sx = p.x + localZ * sin;
        const sz = p.z + localZ * cos;
        const sy = p.base + stepRise * (i + 0.5);
        rampColliders.push(
          new Collider(sx, sy, sz, BUILD.wallWidth, stepRise, run * 1.08, 'build')
        );
      }
    }

    const piece = {
      mesh, collider, rampColliders, type: this.type, health: BUILD.health,
      position: new THREE.Vector3(p.x, p.base, p.z)
    };
    this.pieces.push(piece);
    if (collider) this.collision.dynamic.push(collider);
    if (rampColliders) for (const c of rampColliders) this.collision.dynamic.push(c);

    this.materials -= BUILD.pieceCost;
    this.cooldown = 0.14;
    this.lastPlacement = piece;
    return piece;
  }

  /// Damage a piece; it breaks and stops blocking once its health runs out.
  damagePiece(piece, amount) {
    piece.health -= amount;
    if (piece.health <= 0) this.removePiece(piece);
    return piece.health <= 0;
  }

  removePiece(piece) {
    const i = this.pieces.indexOf(piece);
    if (i >= 0) this.pieces.splice(i, 1);

    if (piece.collider) {
      const j = this.collision.dynamic.indexOf(piece.collider);
      if (j >= 0) this.collision.dynamic.splice(j, 1);
    }
    if (piece.rampColliders) {
      for (const c of piece.rampColliders) {
        const j = this.collision.dynamic.indexOf(c);
        if (j >= 0) this.collision.dynamic.splice(j, 1);
      }
    }

    this.scene.remove(piece.mesh);
    // Only the per-piece clone is freed; the shape geometry is shared.
    piece.mesh.material.dispose();
  }

  /// The piece a shot would hit, if any.
  pieceAt(origin, direction, maxDistance) {
    let best = null;
    let bestDist = maxDistance;
    for (const piece of this.pieces) {
      // A ramp's slab is not its own box, so test its step run instead.
      const boxes = piece.rampColliders ?? (piece.collider ? [piece.collider] : []);
      for (const c of boxes) {
        const t = rayCollider(origin, direction, c, bestDist);
        if (t !== null && t < bestDist) {
          bestDist = t;
          best = piece;
        }
      }
    }
    return best ? { piece: best, distance: bestDist } : null;
  }

  update(dt, playerPosition, yaw) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.playerX = playerPosition.x;
    this.playerZ = playerPosition.z;
    this.updateGhost(playerPosition, yaw);

    if (this.ghost.visible) {
      this.ghost.material.opacity = 0.24 + Math.sin(performance.now() * 0.006) * 0.08;
    }
  }

  dispose() {
    for (const piece of [...this.pieces]) this.removePiece(piece);
    this.scene.remove(this.ghost);
    // Ghost materials belong to the shared library, which outlives the scene.
  }
}

function rayCollider(origin, dir, box, maxDist) {
  let tmin = 0;
  let tmax = maxDist;
  for (const axis of ['x', 'y', 'z']) {
    const o = origin[axis];
    const d = dir[axis];
    const lo = box.min[axis];
    const hi = box.max[axis];
    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return null;
    } else {
      let t1 = (lo - o) / d;
      let t2 = (hi - o) / d;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}
