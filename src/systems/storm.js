// The storm: a shrinking cylinder of violet energy, its phases, and the damage
// it deals to anyone caught outside.
//
// The wall is a single cylinder open at both ends with a custom-free material:
// a canvas texture for the energy pattern, scrolled by offsetting the map, so
// there is no shader to compile and nothing to break on a phone.

import * as THREE from 'three';
import { STORM_PHASES, ISLAND } from '../core/config.js';

function makeStormTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = 'rgba(0,0,0,0)';
  ctx.fillRect(0, 0, 256, 256);

  // Vertical streaks and a few bright filaments.
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * 256;
    const w = 1 + Math.random() * 5;
    const alpha = 0.06 + Math.random() * 0.3;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, `rgba(200,150,255,0)`);
    grad.addColorStop(0.3, `rgba(190,140,255,${alpha})`);
    grad.addColorStop(0.7, `rgba(160,110,240,${alpha * 0.8})`);
    grad.addColorStop(1, `rgba(210,170,255,0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, w, 256);
  }
  for (let i = 0; i < 180; i++) {
    ctx.fillStyle = `rgba(230,200,255,${Math.random() * 0.5})`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(14, 1);
  return texture;
}

export class Storm {
  constructor(scene, random) {
    this.scene = scene;
    this.random = random;

    this.phase = 0;
    this.state = 'idle';     // idle | break | shrink | final
    this.timer = STORM_PHASES[0].break;
    this.radius = ISLAND.radius * 1.02;
    this.targetRadius = this.radius;
    this.fromRadius = this.radius;
    this.center = new THREE.Vector2(0, 0);
    this.fromCenter = new THREE.Vector2(0, 0);
    this.targetCenter = new THREE.Vector2(0, 0);
    this.damage = 0;
    this.shrinkProgress = 0;
    // In an online match the server owns the phase clock; this instance only
    // draws what it is told.
    this.authoritative = false;

    this.group = new THREE.Group();
    this.texture = makeStormTexture();

    const wallHeight = 340;
    const geometry = new THREE.CylinderGeometry(1, 1, wallHeight, 96, 1, true);
    geometry.translate(0, wallHeight / 2 - 40, 0);

    this.wallMaterial = new THREE.MeshBasicMaterial({
      map: this.texture,
      color: 0x9a5cf0,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false
    });
    this.wall = new THREE.Mesh(geometry, this.wallMaterial);
    this.wall.frustumCulled = false;

    // A brighter inner sheet gives the wall depth without a second texture.
    this.innerMaterial = this.wallMaterial.clone();
    this.innerMaterial.color.setHex(0xd7b4ff);
    this.innerMaterial.opacity = 0.28;
    this.innerMaterial.map = this.texture.clone();
    this.innerMaterial.map.repeat.set(26, 1);
    this.inner = new THREE.Mesh(geometry, this.innerMaterial);
    this.inner.scale.set(0.995, 1, 0.995);
    this.inner.frustumCulled = false;

    this.group.add(this.wall, this.inner);
    this.scene.add(this.group);

    // The safe circle drawn on the ground, and the target circle ahead of time.
    this.ringMaterial = new THREE.MeshBasicMaterial({
      color: 0xb07cff, transparent: true, opacity: 0.35,
      side: THREE.DoubleSide, depthWrite: false
    });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 96), this.ringMaterial);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 3.5;
    this.ring.frustumCulled = false;
    this.scene.add(this.ring);

    this.targetRingMaterial = new THREE.MeshBasicMaterial({
      color: 0x8affd0, transparent: true, opacity: 0.0,
      side: THREE.DoubleSide, depthWrite: false
    });
    this.targetRing = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 96), this.targetRingMaterial);
    this.targetRing.rotation.x = -Math.PI / 2;
    this.targetRing.position.y = 3.6;
    this.targetRing.frustumCulled = false;
    this.scene.add(this.targetRing);

    this.updateVisuals();
  }

  /// Picks a new circle inside the current one, biased toward dry land.
  pickTarget(scale) {
    const nextRadius = this.radius * scale;
    const maxOffset = Math.max(0, this.radius - nextRadius);
    let best = null;
    let bestScore = -Infinity;

    for (let i = 0; i < 14; i++) {
      const a = this.random() * Math.PI * 2;
      const r = Math.sqrt(this.random()) * maxOffset * 0.92;
      const x = this.center.x + Math.cos(a) * r;
      const z = this.center.y + Math.sin(a) * r;

      // Prefer a centre that keeps the circle on the island.
      const distFromIsland = Math.hypot(x, z);
      let score = -(distFromIsland + nextRadius * 0.5);
      if (nextRadius < 40) score += 0;
      if (score > bestScore) {
        bestScore = score;
        best = { x, z };
      }
    }
    return best ?? { x: this.center.x, z: this.center.y };
  }

  beginPhase(index) {
    const def = STORM_PHASES[Math.min(index, STORM_PHASES.length - 1)];
    this.phase = index;
    this.damage = def.damage;
    this.fromRadius = this.radius;
    this.fromCenter.copy(this.center);
    this.targetRadius = Math.max(6, this.radius * def.to);

    const target = this.pickTarget(def.to > 0 ? def.to : 0);
    this.targetCenter.set(target.x, target.z);

    this.state = 'break';
    this.timer = def.break;
    this.shrinkProgress = 0;

    // Show the incoming circle and wall as soon as the first phase begins.
    this.wall.visible = true;
    this.inner.visible = true;
    this.targetRing.position.set(this.targetCenter.x, 3.6, this.targetCenter.y);
    this.targetRing.scale.setScalar(this.targetRadius);
    this.targetRingMaterial.opacity = 0.22;
  }

  update(dt, elapsed) {
    if (this.authoritative) {
      this.updateVisuals(elapsed);
      this.scrollTextures(elapsed);
      return;
    }

    if (this.state === 'idle') {
      this.timer -= dt;
      if (this.timer <= 0) this.beginPhase(0);
      return;
    }

    if (this.state === 'break') {
      this.timer -= dt;
      this.targetRingMaterial.opacity = 0.16 + Math.sin(elapsed * 3) * 0.07;
      if (this.timer <= 0) {
        this.state = 'shrink';
        this.timer = STORM_PHASES[Math.min(this.phase, STORM_PHASES.length - 1)].shrink;
        this.shrinkProgress = 0;
      }
    } else if (this.state === 'shrink') {
      const def = STORM_PHASES[Math.min(this.phase, STORM_PHASES.length - 1)];
      this.timer -= dt;
      this.shrinkProgress = 1 - Math.max(0, this.timer / def.shrink);

      // Ease so the wall accelerates as it closes in.
      const t = this.shrinkProgress;
      const eased = t * t * (3 - 2 * t);
      this.radius = this.fromRadius + (this.targetRadius - this.fromRadius) * eased;
      this.center.set(
        this.fromCenter.x + (this.targetCenter.x - this.fromCenter.x) * eased,
        this.fromCenter.y + (this.targetCenter.y - this.fromCenter.y) * eased
      );

      if (this.timer <= 0) {
        this.radius = this.targetRadius;
        this.center.copy(this.targetCenter);
        this.targetRingMaterial.opacity = 0;
        if (this.phase + 1 < STORM_PHASES.length && this.radius > 8) {
          this.beginPhase(this.phase + 1);
        } else {
          this.state = 'final';
        }
      }
    }

    this.updateVisuals(elapsed);
    this.scrollTextures(elapsed);
  }

  /// Copies the server's storm into this instance. Called every frame by
  /// OnlineMatch, before `update` draws it.
  applyServer(server) {
    if (!server) return;
    this.authoritative = true;
    this.phase = server.phase | 0;
    this.state = server.state || 'idle';
    this.radius = Math.max(1, server.radius || this.radius);
    this.center.set(server.x || 0, server.z || 0);
    this.targetRadius = Math.max(1, server.targetRadius || this.radius);
    this.targetCenter.set(server.targetX || 0, server.targetZ || 0);
    this.timer = Math.max(0, server.timer || 0);
    this.damage = server.damage || 0;

    // The next circle is drawn during the break so players can plan a rotation.
    this.targetRing.position.set(this.targetCenter.x, 3.6, this.targetCenter.y);
    this.targetRing.scale.setScalar(this.targetRadius);
    this.targetRingMaterial.opacity = this.state === 'break' ? 0.2 : 0;
  }

  /// Scrolls the energy texture and spins the ground ring. Cheap, and the wall
  /// reads as alive rather than as a painted cylinder.
  scrollTextures(elapsed) {
    this.texture.offset.x = (elapsed * 0.035) % 1;
    if (this.innerMaterial.map) {
      this.innerMaterial.map.offset.x = (elapsed * -0.06) % 1;
      this.innerMaterial.map.offset.y = (elapsed * 0.02) % 1;
    }
    this.ring.rotation.z = elapsed * 0.05;
  }

  updateVisuals(elapsed = 0) {
    const active = this.state !== 'idle';
    this.wall.visible = active;
    this.inner.visible = active;
    this.group.position.set(this.center.x, 0, this.center.y);
    this.wall.scale.set(this.radius, 1, this.radius);
    this.inner.scale.set(this.radius * 0.996, 1.02, this.radius * 0.996);

    const pulse = 0.5 + Math.sin(elapsed * 2.2) * 0.08;
    this.wallMaterial.opacity = active
      ? this.state === 'shrink' ? pulse + 0.1 : pulse - 0.1
      : 0;

    this.ring.position.set(this.center.x, 3.5, this.center.y);
    this.ring.scale.setScalar(this.radius);
  }

  get isOutsideFinal() {
    return this.state === 'final';
  }

  /// Distance from a point to the safe circle, negative inside.
  distanceFromCenter(x, z) {
    return Math.hypot(x - this.center.x, z - this.center.y);
  }

  isOutside(x, z) {
    return this.distanceFromCenter(x, z) > this.radius;
  }

  /// Time left in the current step, for the HUD readout.
  get countdown() {
    return Math.max(0, this.timer);
  }

  get phaseLabel() {
    if (this.state === 'idle') return 'STORM FORMING';
    if (this.state === 'break') return `STORM ${this.phase + 1} INCOMING`;
    if (this.state === 'shrink') return `STORM ${this.phase + 1} CLOSING`;
    return 'FINAL STORM';
  }

  dispose() {
    this.scene.remove(this.group);
    this.scene.remove(this.ring);
    this.scene.remove(this.targetRing);
    this.wall.geometry.dispose();
    this.wallMaterial.dispose();
    this.innerMaterial.dispose();
    this.texture.dispose();
    this.innerMaterial.map?.dispose();
    this.ring.geometry.dispose();
    this.ringMaterial.dispose();
    this.targetRing.geometry.dispose();
    this.targetRingMaterial.dispose();
  }
}
