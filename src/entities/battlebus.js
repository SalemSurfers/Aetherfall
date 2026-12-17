// The Battle Bus: a hover-bus under a balloon, flying a straight line across
// the island, trailing a jump corridor the player can see from inside.

import * as THREE from 'three';
import { MATCH, ISLAND } from '../core/config.js';

const tmpColor = new THREE.Color();

export class BattleBus {
  constructor(scene, from, to) {
    this.scene = scene;
    this.from = new THREE.Vector3(from.x, MATCH.busAltitude, from.z);
    this.to = new THREE.Vector3(to.x, MATCH.busAltitude, to.z);
    this.position = this.from.clone();
    this.progress = 0;
    this.speed = MATCH.busSpeed;
    this.finished = false;

    const length = this.from.distanceTo(this.to);
    this.duration = length / this.speed;
    this.elapsed = 0;

    this.direction = this.to.clone().sub(this.from).normalize();
    this.yaw = Math.atan2(this.direction.x, this.direction.z);

    this.group = new THREE.Group();
    this.build();
    scene.add(this.group);

    this.updateTransform(0);
  }

  build() {
    const hull = new THREE.MeshStandardMaterial({ color: 0x35618c, roughness: 0.42, metalness: 0.45 });
    const hullLight = new THREE.MeshStandardMaterial({ color: 0xdfe6ec, roughness: 0.5, metalness: 0.25 });
    const trim = new THREE.MeshStandardMaterial({ color: 0xe0a54a, roughness: 0.45, metalness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x232a31, roughness: 0.6, metalness: 0.4 });
    const glass = new THREE.MeshStandardMaterial({
      color: 0x6fc6e0, roughness: 0.1, metalness: 0.6,
      transparent: true, opacity: 0.72,
      emissive: 0x2e8ca8, emissiveIntensity: 0.4
    });
    const balloon = new THREE.MeshStandardMaterial({ color: 0x2f7d8c, roughness: 0.62, metalness: 0.05 });
    const balloonAccent = new THREE.MeshStandardMaterial({ color: 0xe0a54a, roughness: 0.55, metalness: 0.1 });

    // Bus body.
    const body = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.0, 7.4), hull);
    this.group.add(body);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.4, 7.0), hullLight);
    roof.position.y = 1.6;
    this.group.add(roof);

    const skirt = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.5, 7.5), trim);
    skirt.position.y = -1.4;
    this.group.add(skirt);

    // Window band down each side.
    for (const side of [-1, 1]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.1, 6.2), glass);
      win.position.set(side * 1.62, 0.55, 0);
      this.group.add(win);
    }
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.3, 0.12), glass);
    windshield.position.set(0, 0.6, 3.72);
    this.group.add(windshield);

    // Headlights and grille.
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 0.34, 0.14),
        new THREE.MeshStandardMaterial({
          color: 0xfff3d0, emissive: 0xffe3a0, emissiveIntensity: 2.4
        })
      );
      lamp.position.set(side * 1.0, -0.75, 3.76);
      this.group.add(lamp);
    }
    const grille = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.5, 0.12), dark);
    grille.position.set(0, -0.78, 3.74);
    this.group.add(grille);

    // Wheels, tucked up. It flies, but the shape reads as a bus.
    const wheelGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.42, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const z of [-2.4, 2.4]) {
      for (const side of [-1, 1]) {
        const wheel = new THREE.Mesh(wheelGeo, dark);
        wheel.position.set(side * 1.55, -1.45, z);
        this.group.add(wheel);
      }
    }

    // Thruster glow underneath.
    this.thrusterMaterial = new THREE.MeshBasicMaterial({
      color: 0x7fe8ff, transparent: true, opacity: 0.55, depthWrite: false
    });
    for (const z of [-2.2, 0, 2.2]) {
      const jet = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.16, 1.1, 10, 1, true),
        this.thrusterMaterial
      );
      jet.position.set(0, -2.1, z);
      this.group.add(jet);
    }

    // Balloon.
    const balloonMesh = new THREE.Mesh(new THREE.SphereGeometry(6.2, 20, 16), balloon);
    balloonMesh.position.y = 11.5;
    balloonMesh.scale.set(1, 1.12, 1);
    this.group.add(balloonMesh);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.5, 8.4, 0.16), balloonAccent);
      panel.position.set(Math.cos(a) * 5.5, 11.5, Math.sin(a) * 5.5);
      panel.lookAt(0, 11.5, 0);
      panel.rotation.z = 0;
      this.group.add(panel);
    }

    // Rigging.
    const cableMat = new THREE.MeshStandardMaterial({ color: 0x8e9aa2, roughness: 0.6, metalness: 0.6 });
    for (const side of [-1, 1]) {
      for (const z of [-2.2, 2.2]) {
        const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 6.2, 4), cableMat);
        cable.position.set(side * 1.3, 6.0, z);
        cable.rotation.z = side * -0.13;
        this.group.add(cable);
      }
    }
    const basket = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.8, 3.0), dark);
    basket.position.y = 3.0;
    this.group.add(basket);

    // A cone of light beneath the bus, showing where you would land.
    const coneGeo = new THREE.ConeGeometry(26, MATCH.busAltitude - 20, 24, 1, true);
    this.beamMaterial = new THREE.MeshBasicMaterial({
      color: 0x8ad8ff, transparent: true, opacity: 0.06,
      side: THREE.DoubleSide, depthWrite: false, fog: false
    });
    this.beam = new THREE.Mesh(coneGeo, this.beamMaterial);
    this.beam.position.y = -(MATCH.busAltitude - 20) / 2 - 2;
    this.beam.rotation.x = Math.PI;
    this.group.add(this.beam);

    // Everything in the bus is small compared to the island; the balloon makes
    // it findable from the ground.
    this.group.scale.setScalar(1.5);
  }

  update(dt, elapsed) {
    if (this.finished) {
      // Drift off the map after the eject.
      this.position.addScaledVector(this.direction, this.speed * 0.6 * dt);
      this.group.position.copy(this.position);
      return;
    }

    this.elapsed += dt;
    this.progress = Math.min(1, this.elapsed / this.duration);
    this.position.lerpVectors(this.from, this.to, this.progress);
    // A gentle bob, so it reads as airborne rather than on rails.
    this.position.y = MATCH.busAltitude + Math.sin(elapsed * 0.7) * 1.6;
    this.group.position.copy(this.position);
    this.group.rotation.z = Math.sin(elapsed * 0.55) * 0.02;
    this.thrusterMaterial.opacity = 0.42 + Math.sin(elapsed * 9) * 0.12;

    if (this.progress >= 1) this.finished = true;
  }

  updateTransform() {
    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
  }

  /// Has the bus passed over a point? Used to close the jump window.
  hasPassed(x, z) {
    const dx = x - this.position.x;
    const dz = z - this.position.z;
    return dx * this.direction.x + dz * this.direction.z < 0;
  }

  get isOverIsland() {
    return Math.hypot(this.position.x, this.position.z) < ISLAND.radius * 1.05;
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) m?.dispose?.();
      }
    });
  }
}

/// Picks a flight path that crosses the island through its middle, offset a
/// little each match so the bus is never twice the same.
export function pickBusPath(random) {
  const angle = random() * Math.PI * 2;
  const offset = (random() - 0.5) * ISLAND.radius * 0.55;
  const dirX = Math.cos(angle);
  const dirZ = Math.sin(angle);
  const perpX = -dirZ;
  const perpZ = dirX;
  const span = ISLAND.radius * 1.55;

  return {
    from: {
      x: dirX * -span + perpX * offset,
      z: dirZ * -span + perpZ * offset
    },
    to: {
      x: dirX * span + perpX * offset,
      z: dirZ * span + perpZ * offset
    }
  };
}
