// Weapons fire: hit detection against bots and the world, tracers, muzzle
// flashes, impact decals and the damage numbers.
//
// Hitscan rather than projectiles — reliable at any frame rate, and it is what
// a shooter of this pace wants.

import * as THREE from 'three';
import { WEAPONS } from '../core/config.js';
import { raycastWorld } from './physics.js';

const MAX_TRACERS = 40;

export class Combat {
  constructor(scene, collision) {
    this.scene = scene;
    this.collision = collision;

    this.tracers = [];
    this.flashes = [];
    this.impacts = [];
    this.popups = [];

    // Shared geometry and materials: every tracer after the first is free.
    this.tracerGeometry = new THREE.CylinderGeometry(0.018, 0.018, 1, 4);
    this.tracerGeometry.rotateX(Math.PI / 2);
    this.tracerMaterial = new THREE.MeshBasicMaterial({
      color: 0xffe9a8, transparent: true, opacity: 0.85, depthWrite: false
    });
    this.tracerMaterialEnemy = new THREE.MeshBasicMaterial({
      color: 0xff9a6a, transparent: true, opacity: 0.85, depthWrite: false
    });

    this.flashMaterial = new THREE.MeshBasicMaterial({
      color: 0xffdda0, transparent: true, opacity: 0.95, depthWrite: false
    });
    this.flashGeometry = new THREE.SphereGeometry(0.18, 6, 5);

    this.impactMaterial = new THREE.MeshBasicMaterial({
      color: 0xd8c9a0, transparent: true, opacity: 0.9, depthWrite: false
    });
    this.impactGeometry = new THREE.SphereGeometry(0.07, 5, 4);

    this.ray = { origin: new THREE.Vector3(), direction: new THREE.Vector3() };
    this.tmpVec = new THREE.Vector3();
    this.tmpVec2 = new THREE.Vector3();
  }

  /// Fires one weapon, resolving every pellet. `targets` is the live actor list.
  fire({ origin, direction, weaponId, rarityDamageMult, shooter, targets, spreadScale = 1 }) {
    const def = WEAPONS[weaponId];
    const results = [];
    const damage = def.damage * rarityDamageMult;

    for (let p = 0; p < def.pellets; p++) {
      const dir = this.tmpVec.copy(direction);

      // Spread: wider when moving or hip-firing, tighter while aiming.
      const spread = def.spread * spreadScale;
      if (spread > 0) {
        const rx = (Math.random() * 2 - 1) * spread;
        const ry = (Math.random() * 2 - 1) * spread;
        const rz = (Math.random() * 2 - 1) * spread;
        dir.x += rx;
        dir.y += ry;
        dir.z += rz;
        dir.normalize();
      }

      const hit = this.traceShot(origin, dir, def.range, targets, shooter);
      results.push(hit);

      // Tracer from the muzzle to the impact.
      const end = this.tmpVec2.copy(origin).addScaledVector(dir, hit.distance);
      this.addTracer(origin, end, shooter?.isPlayer ?? false);

      if (hit.actor) {
        this.addImpact(end, 0xff6a5a, 1.4);
      } else if (hit.distance < def.range) {
        this.addImpact(end, 0xd8c9a0, 1);
      }
    }

    // Muzzle flash at the origin.
    this.addFlash(origin, 0.09);

    return { results, damage };
  }

  /// Casts a ray through the world and every live actor, nearest first.
  traceShot(origin, direction, range, targets, shooter) {
    const world = raycastWorld(origin, direction, range, this.collision, true);
    let bestDistance = world.distance;
    let hitActor = null;
    let hitPart = 'body';

    for (const actor of targets) {
      if (actor === shooter || actor.dead) continue;
      const hit = this.testActor(origin, direction, actor, bestDistance);
      if (hit && hit.distance < bestDistance) {
        bestDistance = hit.distance;
        hitActor = actor;
        hitPart = hit.part;
      }
    }

    return { distance: bestDistance, actor: hitActor, part: hitPart, tag: world.tag };
  }

  /// Ray against an actor's capsule, cheaply: a vertical cylinder plus a head
  /// sphere, which is all the precision a shooter at this pace needs.
  testActor(origin, dir, actor, maxDistance) {
    const p = actor.position;
    const radius = 0.55;
    const height = actor.height ?? 1.8;

    // Broad reject on the vertical axis.
    if (p.y > origin.y + 40 && dir.y > 0) return null;

    // Sphere at chest height.
    const cx = p.x;
    const cy = p.y + height * 0.55;
    const cz = p.z;
    const ox = origin.x - cx;
    const oy = origin.y - cy;
    const oz = origin.z - cz;

    const b = ox * dir.x + oy * dir.y + oz * dir.z;
    const c = ox * ox + oy * oy + oz * oz - radius * radius;
    const disc = b * b - c;

    if (disc < 0) {
      // Fall back to the legs and the head, so a standing body is not missed
      // when only its lower half is in frame.
      return this.testCylinder(origin, dir, p, radius, height, maxDistance);
    }
    const t = -b - Math.sqrt(disc);
    if (t < 0 || t > maxDistance) return this.testCylinder(origin, dir, p, radius, height, maxDistance);

    return { distance: t, part: 'body' };
  }

  testCylinder(origin, dir, p, radius, height, maxDistance) {
    // Vertical cylinder: project onto XZ, then check the y span.
    const ox = origin.x - p.x;
    const oz = origin.z - p.z;
    const a = dir.x * dir.x + dir.z * dir.z;
    if (a < 1e-6) return null;
    const b = 2 * (ox * dir.x + oz * dir.z);
    const c = ox * ox + oz * oz - radius * radius;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;

    const sq = Math.sqrt(disc);
    const t1 = (-b - sq) / (2 * a);
    const t2 = (-b + sq) / (2 * a);

    for (const t of [t1, t2]) {
      if (t < 0 || t > maxDistance) continue;
      const y = origin.y + dir.y * t;
      if (y >= p.y && y <= p.y + height) {
        return { distance: t, part: y > p.y + height * 0.82 ? 'head' : 'body' };
      }
    }
    return null;
  }

  addTracer(from, to, friendly) {
    const mesh = new THREE.Mesh(
      this.tracerGeometry,
      friendly ? this.tracerMaterial : this.tracerMaterialEnemy
    );
    const dist = from.distanceTo(to);
    if (dist < 0.4) return;

    mesh.position.copy(from).add(to).multiplyScalar(0.5);
    mesh.lookAt(to);
    mesh.scale.set(1, 1, dist);
    mesh.renderOrder = 3;
    this.scene.add(mesh);
    this.tracers.push({ mesh, life: 0.07, maxLife: 0.07 });

    if (this.tracers.length > MAX_TRACERS) {
      const old = this.tracers.shift();
      this.scene.remove(old.mesh);
    }
  }

  addFlash(position, scale) {
    const mesh = new THREE.Mesh(this.flashGeometry, this.flashMaterial);
    mesh.position.copy(position);
    mesh.scale.setScalar(scale * (0.8 + Math.random() * 0.5));
    this.scene.add(mesh);
    this.flashes.push({ mesh, life: 0.06, maxLife: 0.06 });
  }

  addImpact(position, color, scale) {
    const mat = this.impactMaterial.clone();
    mat.color.setHex(color);
    const mesh = new THREE.Mesh(this.impactGeometry, mat);
    mesh.position.copy(position);
    mesh.scale.setScalar(scale);
    this.scene.add(mesh);
    this.impacts.push({ mesh, life: 0.22, maxLife: 0.22 });
  }

  update(dt) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      const k = Math.max(0, t.life / t.maxLife);
      t.mesh.scale.x = 0.4 + k * 0.6;
      t.mesh.scale.y = 0.4 + k * 0.6;
      if (t.life <= 0) {
        this.scene.remove(t.mesh);
        this.tracers.splice(i, 1);
      }
    }

    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.life -= dt;
      f.mesh.scale.multiplyScalar(1 + dt * 12);
      if (f.life <= 0) {
        this.scene.remove(f.mesh);
        this.flashes.splice(i, 1);
      }
    }

    for (let i = this.impacts.length - 1; i >= 0; i--) {
      const p = this.impacts[i];
      p.life -= dt;
      const k = Math.max(0, p.life / p.maxLife);
      p.mesh.scale.setScalar(Math.max(0.01, k * 1.6));
      p.mesh.material.opacity = k;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mesh.material.dispose();
        this.impacts.splice(i, 1);
      }
    }
  }

  dispose() {
    for (const t of this.tracers) this.scene.remove(t.mesh);
    for (const f of this.flashes) this.scene.remove(f.mesh);
    for (const p of this.impacts) {
      this.scene.remove(p.mesh);
      p.mesh.material.dispose();
    }
    this.tracers.length = 0;
    this.flashes.length = 0;
    this.impacts.length = 0;
    this.tracerGeometry.dispose();
    this.tracerMaterial.dispose();
    this.tracerMaterialEnemy.dispose();
    this.flashGeometry.dispose();
    this.flashMaterial.dispose();
    this.impactGeometry.dispose();
    this.impactMaterial.dispose();
  }
}
