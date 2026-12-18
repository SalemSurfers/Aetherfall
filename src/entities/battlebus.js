// The Battle Bus: a hover-bus under a balloon, flying a straight line across
// the island, trailing a jump corridor the player can see from inside.

import * as THREE from 'three';
import { MATCH, ISLAND } from '../core/config.js';

const tmpColor = new THREE.Color();

function makeRoundedPrism(width, height, depth, radius) {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2 + radius, -height / 2);
  shape.lineTo(width / 2 - radius, -height / 2);
  shape.quadraticCurveTo(width / 2, -height / 2, width / 2, -height / 2 + radius);
  shape.lineTo(width / 2, height / 2 - radius);
  shape.quadraticCurveTo(width / 2, height / 2, width / 2 - radius, height / 2);
  shape.lineTo(-width / 2 + radius, height / 2);
  shape.quadraticCurveTo(-width / 2, height / 2, -width / 2, height / 2 - radius);
  shape.lineTo(-width / 2, -height / 2 + radius);
  shape.quadraticCurveTo(-width / 2, -height / 2, -width / 2 + radius, -height / 2);

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.08,
    bevelThickness: 0.08,
    curveSegments: 4,
    steps: 1
  });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

function makeBalloonTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const fabric = ctx.createLinearGradient(0, 0, 0, canvas.height);
  fabric.addColorStop(0, '#3b8793');
  fabric.addColorStop(0.52, '#2e7786');
  fabric.addColorStop(1, '#22586b');
  ctx.fillStyle = fabric;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const gores = 16;
  for (let i = 0; i < gores; i++) {
    const x = (i / gores) * canvas.width;
    ctx.fillStyle = i % 4 === 0 ? '#d49a50' : 'rgba(14, 48, 61, 0.68)';
    ctx.fillRect(x, 0, i % 4 === 0 ? 5 : 2, canvas.height);
    ctx.fillStyle = 'rgba(231, 218, 186, 0.48)';
    ctx.fillRect(x + 6, 0, 1, canvas.height);

    if (i % 4 === 0) {
      for (const y of [52, 128, 204]) {
        ctx.fillStyle = '#f0c57b';
        ctx.beginPath();
        ctx.arc(x + 2.5, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.fillStyle = 'rgba(15, 47, 61, 0.48)';
  ctx.fillRect(0, 25, canvas.width, 2);
  ctx.fillRect(0, canvas.height - 27, canvas.width, 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  return texture;
}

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
    const balloon = new THREE.MeshStandardMaterial({
      map: makeBalloonTexture(), roughness: 0.62, metalness: 0.04
    });
    const balloonAccent = new THREE.MeshStandardMaterial({ color: 0xe0a54a, roughness: 0.55, metalness: 0.1 });

    // Bus body, with softened corners and bevels so the light rolls across it.
    const body = new THREE.Mesh(makeRoundedPrism(3.2, 3.0, 7.4, 0.32), hull);
    this.group.add(body);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.4, 7.0), hullLight);
    roof.position.y = 1.6;
    this.group.add(roof);

    const skirt = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.5, 7.5), trim);
    skirt.position.y = -1.4;
    this.group.add(skirt);

    // Individual window panes with painted pillars read as a real bus cabin.
    const sideWindowGeo = new THREE.BoxGeometry(0.1, 1.05, 1.22);
    const windowPostGeo = new THREE.BoxGeometry(0.14, 1.16, 0.16);
    for (const side of [-1, 1]) {
      for (const z of [-2.35, -0.78, 0.78, 2.35]) {
        const win = new THREE.Mesh(sideWindowGeo, glass);
        win.position.set(side * 1.62, 0.55, z);
        this.group.add(win);
      }
      for (const z of [-1.55, 0, 1.55]) {
        const post = new THREE.Mesh(windowPostGeo, hullLight);
        post.position.set(side * 1.68, 0.55, z);
        this.group.add(post);
      }
    }
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.58, 1.02, 0.12), glass);
    windshield.position.set(0, 0.62, 3.78);
    this.group.add(windshield);

    // Headlights, a recessed grille and metal slats add readable front-end detail.
    const headlight = new THREE.MeshStandardMaterial({
      color: 0xfff3d0, emissive: 0xffe3a0, emissiveIntensity: 2.4
    });
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.34, 0.14), headlight);
      lamp.position.set(side * 1.0, -0.75, 3.82);
      this.group.add(lamp);
      const tailLamp = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.44, 0.1), headlight);
      tailLamp.position.set(side * 1.0, -0.72, -3.82);
      this.group.add(tailLamp);
    }
    const grille = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.5, 0.12), dark);
    grille.position.set(0, -0.78, 3.78);
    this.group.add(grille);
    const slatGeo = new THREE.BoxGeometry(0.11, 0.34, 0.06);
    for (let i = -4; i <= 4; i++) {
      const slat = new THREE.Mesh(slatGeo, trim);
      slat.position.set(i * 0.22, -0.78, 3.86);
      this.group.add(slat);
    }

    // Tucked-up tires with bright hubs catch the sun as the bus passes overhead.
    const wheelGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.42, 16);
    wheelGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.39, 0.39, 0.09, 12);
    rimGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.11, 12);
    hubGeo.rotateZ(Math.PI / 2);
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xaeb9c0, roughness: 0.34, metalness: 0.78 });
    for (const z of [-2.4, 2.4]) {
      for (const side of [-1, 1]) {
        const wheel = new THREE.Mesh(wheelGeo, dark);
        wheel.position.set(side * 1.55, -1.45, z);
        this.group.add(wheel);
        const rim = new THREE.Mesh(rimGeo, rimMat);
        rim.position.set(side * 1.78, -1.45, z);
        this.group.add(rim);
        const hub = new THREE.Mesh(hubGeo, trim);
        hub.position.set(side * 1.84, -1.45, z);
        this.group.add(hub);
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

    // A ribbed, fabric-textured balloon replaces the old floating panel strips.
    const balloonMesh = new THREE.Mesh(new THREE.SphereGeometry(6.2, 32, 24), balloon);
    balloonMesh.position.y = 11.5;
    balloonMesh.scale.set(1, 1.12, 1);
    this.group.add(balloonMesh);

    const balloonBandGeo = new THREE.TorusGeometry(5.58, 0.075, 5, 36);
    for (const y of [-3, 3]) {
      const band = new THREE.Mesh(balloonBandGeo, balloonAccent);
      band.position.y = 11.5 + y;
      band.rotation.x = Math.PI / 2;
      this.group.add(band);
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

  /// In an online match the server owns the bus: it broadcasts how far along
  /// the flight path the bus is, and every client draws the same bus there.
  setNetworkProgress(progress) {
    const p = Math.max(0, Math.min(1, Number(progress) || 0));
    this.progress = p;
    this.position.lerpVectors(this.from, this.to, p);

    const t = performance.now() / 1000;
    this.position.y = MATCH.busAltitude + Math.sin(t * 0.7) * 1.6;
    this.group.position.copy(this.position);
    this.group.rotation.z = Math.sin(t * 0.55) * 0.02;
    this.thrusterMaterial.opacity = 0.42 + Math.sin(t * 9) * 0.12;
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
        for (const m of mats) {
          if (!m) continue;
          for (const value of Object.values(m)) {
            if (value && value.isTexture) value.dispose();
          }
          m.dispose();
        }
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
