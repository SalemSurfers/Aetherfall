// Scatters the island: city blocks, coastal town, industrial yard, research
// facility, forests, fields, mountains and the props that make each of them
// read as a place.
//
// Two jobs, kept together on purpose: the visuals (instanced meshes, one draw
// call per kind) and the collision set the player's body walks into.

import * as THREE from 'three';
import { ISLAND, POI_BY_ID, POIS } from '../core/config.js';
import { heightAt, slopeAt, biomeAt } from './heightfield.js';
import { mulberry32 } from './noise.js';
import { propMaterial, mergeParts } from './geometry.js';
import {
  makePineGeometry, makePalmGeometry, makeBroadleafGeometry, makeBushGeometry,
  makeRockGeometry, makeTower, makeCottage, makeWorkshop, makeContainer,
  makeBunker, makePropGeometry, makeDistantRidge, makeCarGeometry
} from './props.js';
import { buildGroundCover, buildUndergrowth } from './terrain.js';
import { buildDetail } from './detail.js';
import { windMaterial } from './wind.js';
import { foliageSurface } from './textures.js';

// Two wind materials for the whole game: tall canopies and low scrub. Both
// share the wind clock in wind.js, so the forest moves as one weather system.
let treeWindMaterial = null;
let scrubWindMaterial = null;

function treeMaterial() {
  if (treeWindMaterial) return treeWindMaterial;
  const surface = foliageSurface();
  surface.map.repeat.set(3, 3);
  surface.normalMap.repeat.set(3, 3);
  surface.roughnessMap.repeat.set(3, 3);
  treeWindMaterial = windMaterial({
    height: 14,
    amplitude: 0.5,
    speed: 1,
    map: surface.map,
    normalMap: surface.normalMap,
    roughnessMap: surface.roughnessMap,
    normalScale: 0.8
  });
  return treeWindMaterial;
}

function scrubMaterial() {
  if (scrubWindMaterial) return scrubWindMaterial;
  const surface = foliageSurface();
  scrubWindMaterial = windMaterial({
    height: 2.4,
    amplitude: 0.22,
    speed: 1.3,
    map: surface.map,
    normalMap: surface.normalMap,
    roughnessMap: surface.roughnessMap,
    normalScale: 0.7
  });
  return scrubWindMaterial;
}

/// A category of instanced props: one geometry, one material, one draw call.
class InstanceBucket {
  constructor(geometry, material) {
    this.geometry = geometry;
    this.material = material;
    this.items = [];
  }

  add(x, y, z, rotY = 0, scale = 1, color = null) {
    this.items.push({ x, y, z, rotY, scale, color });
    return this.items.length - 1;
  }

  build(scene) {
    if (this.items.length === 0) return null;
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, this.items.length);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let hasColor = false;

    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, it.rotY, 0);
      dummy.scale.setScalar(it.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (it.color !== null) {
        color.set(it.color);
        mesh.setColorAt(i, color);
        hasColor = true;
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (hasColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = true;
    // Instanced props receive the sun's shadow but do not cast: one shadow
    // draw for three thousand trees is not a trade a phone will take.
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }
}

/// An axis-aligned box in world space that the players collide with.
export class Collider {
  constructor(cx, cy, cz, w, h, d, tag = 'world') {
    this.min = new THREE.Vector3(cx - w / 2, cy - h / 2, cz - d / 2);
    this.max = new THREE.Vector3(cx + w / 2, cy + h / 2, cz + d / 2);
    this.tag = tag;
  }
}

export class World {
  constructor(scene) {
    this.scene = scene;
    this.random = mulberry32(20260922);
    this.colliders = [];
    this.buckets = new Map();
    this.lootSpots = [];
    this.chestSpots = [];
    this.landmarks = [];
    this.towerSites = [];
    this.buildings = [];
    this.setPieces = null;
    this.bucketRefs = null;
    // Exposed for the detail layer, which places camps and ruins through the
    // same instance buckets and collider list.
    this.propMaterial = propMaterial();
    this.Collider = Collider;
  }

  bucket(name, geometry, material) {
    if (!this.buckets.has(name)) {
      this.buckets.set(name, new InstanceBucket(geometry, material ?? propMaterial()));
    }
    return this.buckets.get(name);
  }

  // --- Collision helpers -----------------------------------------------------

  addCollider(local, originX, originZ, rotY, baseY) {
    // Rotate the local offset into world space. Collider boxes stay axis
    // aligned, which is exact for 90-degree turns and close enough otherwise.
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const cx = originX + local.x * cos + local.z * sin;
    const cz = originZ - local.x * sin + local.z * cos;
    const swapped = Math.abs(Math.round(rotY / (Math.PI / 2))) % 2 === 1;
    const w = swapped ? local.d : local.w;
    const d = swapped ? local.w : local.d;
    this.colliders.push(new Collider(cx, baseY + local.y, cz, w, local.h, d));
  }

  /// Adds a procedural building at a site and registers its colliders and loot.
  placeBuilding(kit, x, z, rotY, baseY) {
    const mesh = new THREE.Mesh(kit.geometry, propMaterial());
    mesh.position.set(x, baseY, z);
    mesh.rotation.y = rotY;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    for (const c of kit.colliders) this.addCollider(c, x, z, rotY, baseY);

    // Three.js rotates a point by +rotY as (x cos + z sin, -x sin + z cos) in
    // the XZ plane, which is what the collider transform above uses.
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    // A ten-storey tower exposes twenty anchors, and forty-nine towers of them
    // buried the island in loot — and the frame in draw calls. Take a spread of
    // at most four per building instead.
    const anchors = kit.lootAnchors;
    const step = Math.max(1, Math.ceil(anchors.length / 4));
    for (let i = 0; i < anchors.length; i += step) {
      const a = anchors[i];
      this.lootSpots.push({
        x: x + a.x * cos + a.z * sin,
        y: baseY + a.y,
        z: z - a.x * sin + a.z * cos
      });
    }
    this.buildings.push(mesh);
    return mesh;
  }

  /// Scatter loot across a site's ground, on dry land only.
  scatterLootAt(site, count, quiet) {
    for (let i = 0; i < count; i++) {
      const a = this.random() * Math.PI * 2;
      const r = Math.sqrt(this.random()) * (site.flat + 26) * quiet;
      const x = site.x + Math.cos(a) * r;
      const z = site.z + Math.sin(a) * r;
      const y = heightAt(x, z);
      if (y < 1.4 || slopeAt(x, z) > 0.4) continue;
      this.lootSpots.push({ x, y, z });
    }
  }

  // --- Generation ------------------------------------------------------------

  build() {
    const r = this.random;

    this.buildSkyline();
    this.buildCity();
    this.buildStreetDetail();
    this.buildCoastalTown();
    this.buildIndustrial();
    this.buildFacility();
    this.buildFields();
    this.buildForests();
    this.buildBeach();
    this.buildMountains();
    this.buildRoads();
    this.buildDistantScenery();
    buildDetail(this);

    for (const bucket of this.buckets.values()) bucket.build(this.scene);
    this.groundCover = buildGroundCover(this.scene, r);
    buildUndergrowth(this.scene, r);

    return this;
  }

  buildSkyline() {
    this.landmarks.push({ id: 'city', ...POI_BY_ID.city });
  }

  // --- City ------------------------------------------------------------------

  buildCity() {
    const site = POI_BY_ID.city;
    const r = this.random;
    // A tighter grid than the island's first draft: seven by seven blocks with
    // narrow alleys, so the city reads as a city instead of towers in a park.
    const GRID = 30;
    const RANGE = 3;

    // Streets run on a grid; towers sit on the blocks between them.
    for (let gx = -RANGE; gx <= RANGE; gx++) {
      for (let gz = -RANGE; gz <= RANGE; gz++) {
        const bx = site.x + gx * GRID;
        const bz = site.z + gz * GRID;
        const d = Math.hypot(bx - site.x, bz - site.z);

        if (d > site.flat + 8) continue;
        // The plaza in the middle is a monument, not a tower.
        if (d < 26) continue;

        const roll = r();
        // Outer ring is shorter, the core is the skyline.
        const coreT = 1 - Math.min(1, d / (site.flat + 20));
        let floors = 2 + Math.round(coreT * 5 + r() * 3);
        if (roll < 0.1 && d > 60) floors = 1;

        const w = 16 + r() * 7;
        const dd = 14 + r() * 7;
        const baseY = heightAt(bx, bz);

        if (roll < 0.12 && d > 40) {
          // A low park block with trees instead of a tower.
          this.scatterMiniPark(bx, bz, 12);
          continue;
        }

        const kit = makeTower({
          w, d: dd, floors, floorH: 3.5, seed: Math.floor(r() * 100),
          style: r() < 0.5 ? 0 : 1
        });
        const rotY = Math.floor(r() * 4) * (Math.PI / 2);
        this.placeBuilding(kit, bx, bz, rotY, baseY);
        this.towerSites.push({ x: bx, z: bz, y: baseY, floors, rotY });

        // Some towers get a chest on the roof — the reward for climbing.
        if (r() < 0.35) {
          this.chestSpots.push({
            x: bx, y: baseY + kit.roofY + 0.5, z: bz, tier: 'hot'
          });
        }
      }
    }

    // Central monument.
    this.buildPlaza(site.x, site.z, heightAt(site.x, site.z));

    // Street furniture along the grid.
    const lampGeo = makePropGeometry('lamp');
    const lampBucket = this.bucket('lamp', lampGeo);
    for (let gx = -RANGE; gx <= RANGE; gx++) {
      for (let gz = -RANGE; gz <= RANGE; gz++) {
        const x = site.x + gx * GRID + GRID / 2;
        const z = site.z + gz * GRID + GRID / 2;
        if (Math.hypot(x - site.x, z - site.z) > site.flat + 30) continue;
        const y = heightAt(x, z);
        if (y < 2) continue;
        lampBucket.add(x + 3, y, z + 3, r() * 6, 1);
      }
    }

    // Scattered floor loot — this is a hot drop.
    this.scatterLootAt(site, 34, 1.0);
  }

  scatterMiniPark(x, z, radius) {
    const pineGeo = makePineGeometry(9);
    const broadGeo = makeBroadleafGeometry(8);
    const pivots = this.bucket('park-tree-a', pineGeo, treeMaterial());
    const broad = this.bucket('park-tree-b', broadGeo, treeMaterial());
    const n = 4;
    for (let i = 0; i < n; i++) {
      const a = this.random() * Math.PI * 2;
      const rr = 2 + this.random() * radius;
      const px = x + Math.cos(a) * rr;
      const pz = z + Math.sin(a) * rr;
      const py = heightAt(px, pz);
      (i % 2 ? pivots : broad).add(px, py, pz, this.random() * 6, 0.8 + this.random() * 0.5);
    }
  }

  /// Kerbs, parked cars, planters and benches: the street-level detail that
  /// makes the blocks between the towers feel like somewhere people live.
  buildStreetDetail() {
    const site = POI_BY_ID.city;
    const r = this.random;
    const GRID = 30;
    const RANGE = 3;

    const cars = [0x8a3b34, 0x35618c, 0xc9c4b6, 0x3f6d3f, 0xb08a3c].map((color) =>
      this.bucket(`car-${color}`, makeCarGeometry(color), this.propMaterial));
    const planters = this.bucket('planter', mergeParts([
      { geometry: new THREE.BoxGeometry(1.3, 0.55, 1.3),
        matrix: new THREE.Matrix4().setPosition(0, 0.27, 0), color: 0x8f8b82 },
      { geometry: new THREE.SphereGeometry(0.62, 8, 6),
        matrix: new THREE.Matrix4().makeScale(1, 0.7, 1).setPosition(0, 0.85, 0),
        gradient: [0x2f5228, 0x6f9a4c] }
    ]), this.propMaterial);
    const dumpster = this.bucket('dumpster', mergeParts([
      { geometry: new THREE.BoxGeometry(2.0, 1.2, 1.2),
        matrix: new THREE.Matrix4().setPosition(0, 0.6, 0), color: 0x3f6d55 },
      { geometry: new THREE.BoxGeometry(2.06, 0.12, 1.26),
        matrix: new THREE.Matrix4().setPosition(0, 1.22, 0), color: 0x2f4f3f }
    ]), this.propMaterial);
    const benches = this.bucket('bench-street', makePropGeometry('bench'), this.propMaterial);

    for (let i = 0; i < 90; i++) {
      const gx = Math.floor(r() * (RANGE * 2 + 1)) - RANGE;
      const gz = Math.floor(r() * (RANGE * 2 + 1)) - RANGE;
      const offset = (r() - 0.5) * 12;
      const onX = r() < 0.5;
      const x = site.x + gx * GRID + (onX ? offset : GRID / 2);
      const z = site.z + gz * GRID + (onX ? GRID / 2 : offset);
      if (Math.hypot(x - site.x, z - site.z) > site.flat + 14) continue;
      const y = heightAt(x, z);
      if (y < 2) continue;

      const roll = r();
      if (roll < 0.4) {
        const bucket = cars[Math.floor(r() * cars.length)];
        bucket.add(x, y, z, (onX ? 0 : Math.PI / 2) + (r() - 0.5) * 0.15, 0.95 + r() * 0.15);
      } else if (roll < 0.7) {
        planters.add(x, y, z, r() * 6.28, 0.9 + r() * 0.3);
      } else if (roll < 0.82) {
        dumpster.add(x, y, z, r() * 6.28, 0.9 + r() * 0.2);
      } else {
        benches.add(x, y, z, r() * 6.28, 1);
      }
    }

    // A crossroads of parked cars right at the plaza, where the fighting is.
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const x = site.x + Math.cos(a) * 26;
      const z = site.z + Math.sin(a) * 26;
      cars[i % cars.length].add(x, heightAt(x, z), z, a + Math.PI / 2, 1);
    }
  }

  buildPlaza(x, z, y) {
    const parts = [];
    parts.push({ geometry: new THREE.CylinderGeometry(20, 21, 0.6, 32), color: 0x8f8b82 });
    parts.push({
      geometry: new THREE.CylinderGeometry(7, 7, 1.2, 24),
      matrix: new THREE.Matrix4().setPosition(0, 0.7, 0), color: 0xa8a49a
    });
    // Obelisk.
    parts.push({
      geometry: new THREE.CylinderGeometry(0.9, 2.4, 22, 4),
      matrix: new THREE.Matrix4().setPosition(0, 11.6, 0), color: 0xcfcabf
    });

    const mesh = new THREE.Mesh(mergeParts(parts), propMaterial());
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.colliders.push(new Collider(x, y + 0.3, z, 40, 0.6, 40, 'plaza'));
    this.colliders.push(new Collider(x, y + 11.6, z, 4.4, 22, 4.4, 'obelisk'));
    return mesh;
  }

  // --- Coastal town ----------------------------------------------------------

  buildCoastalTown() {
    const site = POI_BY_ID.town;
    const r = this.random;
    const spots = 28;

    for (let i = 0; i < spots; i++) {
      const a = r() * Math.PI * 2;
      const rr = Math.sqrt(r()) * site.flat;
      const x = site.x + Math.cos(a) * rr;
      const z = site.z + Math.sin(a) * rr;
      const y = heightAt(x, z);
      if (y < 2.0) continue;

      // Cottages face the sea.
      const faceSea = Math.atan2(site.x - x, site.z - z);
      const rotY = faceSea + (r() - 0.5) * 0.35;
      const w = 8 + r() * 4;
      const kit = makeCottage({
        w, d: 7 + r() * 3, wallH: 3.0 + r() * 0.5,
        roofColor: r() < 0.5 ? 0x8c4236 : 0x5b6b78,
        wallColor: r() < 0.5 ? 0xd8cdb4 : 0xc9d4d2,
        seed: i
      });
      this.placeBuilding(kit, x, z, rotY, y);
    }

    // The pier reaching out over the water.
    this.buildPier(site.x + 20, site.z + site.flat + 6, 74);

    // Beach props.
    const palmGeo = makePalmGeometry(10 + r() * 3);
    const palmBucket = this.bucket('palm-town', palmGeo, treeMaterial());
    for (let i = 0; i < 30; i++) {
      const a = r() * Math.PI * 2;
      const rr = site.flat + 10 + r() * 34;
      const x = site.x + Math.cos(a) * rr;
      const z = site.z + Math.sin(a) * rr;
      const y = heightAt(x, z);
      if (y < 1.2 || y > 6) continue;
      palmBucket.add(x, y, z, r() * 6.28, 0.9 + r() * 0.35);
    }

    const crateGeo = makePropGeometry('crate', 0x9a7b4c);
    const crateBucket = this.bucket('crate-town', crateGeo);
    for (let i = 0; i < 24; i++) {
      const a = r() * Math.PI * 2;
      const rr = Math.sqrt(r()) * site.flat;
      const x = site.x + Math.cos(a) * rr;
      const z = site.z + Math.sin(a) * rr;
      const y = heightAt(x, z);
      if (y < 2) continue;
      crateBucket.add(x, y, z, r() * 6.28, 1);
    }

    // Parked cars and bins along the seafront, breaking up the open grass.
    const townCars = [0x8a3b34, 0x35618c, 0xc9c4b6].map((color) =>
      this.bucket(`car-town-${color}`, makeCarGeometry(color), this.propMaterial));
    for (let i = 0; i < 16; i++) {
      const a = r() * Math.PI * 2;
      const rr = 16 + Math.sqrt(r()) * (site.flat - 10);
      const x = site.x + Math.cos(a) * rr;
      const z = site.z + Math.sin(a) * rr;
      const y = heightAt(x, z);
      if (y < 2) continue;
      townCars[i % townCars.length].add(x, y, z, a + Math.PI / 2 + (r() - 0.5) * 0.6, 1);
    }

    this.scatterLootAt(site, 30, 1.0);
    this.chestSpots.push({ x: site.x + 6, y: heightAt(site.x + 6, site.z + 6), z: site.z + 6, tier: 'house' });
    this.chestSpots.push({ x: site.x - 10, y: heightAt(site.x - 10, site.z + 4), z: site.z + 4, tier: 'house' });
  }

  buildPier(x, z, length) {
    const group = new THREE.Group();
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x8a7355, roughness: 0.9 });
    const postMat = new THREE.MeshStandardMaterial({ color: 0x5d4a33, roughness: 0.95 });

    const deck = new THREE.Mesh(new THREE.BoxGeometry(6, 0.4, length), deckMat);
    deck.position.y = 2.2;
    group.add(deck);

    const postGeo = new THREE.CylinderGeometry(0.22, 0.22, 6, 6);
    for (let i = 0; i < Math.floor(length / 6); i++) {
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(side * 2.6, -0.6, -length / 2 + i * 6);
        group.add(post);
      }
    }

    group.position.set(x, 0, z);
    this.scene.add(group);
    this.colliders.push(new Collider(x, 2.2, z, 6, 0.4, length, 'pier'));
    this.lootSpots.push({ x, y: 2.4, z: z + length * 0.3 });
    this.chestSpots.push({ x, y: 2.4, z: z + length * 0.4, tier: 'house' });
    return group;
  }

  // --- Industrial ------------------------------------------------------------

  buildIndustrial() {
    const site = POI_BY_ID.industry;
    const r = this.random;

    // A central works shed and satellite workshops.
    const layouts = [
      { dx: 0, dz: 0, w: 26, d: 18, h: 8.5, rot: 0 },
      { dx: -34, dz: 26, w: 20, d: 14, h: 7, rot: 0.4 },
      { dx: 36, dz: -22, w: 18, d: 13, h: 6.6, rot: -0.5 },
      { dx: 22, dz: 42, w: 15, d: 12, h: 6, rot: 0.9 }
    ];

    for (const l of layouts) {
      const x = site.x + l.dx;
      const z = site.z + l.dz;
      const y = heightAt(x, z);
      const kit = makeWorkshop({ w: l.w, d: l.d, h: l.h, color: 0x8b8f8c, accent: 0x9c5636 });
      this.placeBuilding(kit, x, z, l.rot, y);
    }

    // Stacked containers — cover and loot.
    const containerColors = [0x3f6d8c, 0x9c5636, 0x4c6b45, 0x7a5b8c, 0xa08a3c];
    const containerKits = containerColors.map((c) => makeContainer({ color: c }));
    const containerSpots = [
      [-14, -16, 0.3], [4, -18, -0.2], [18, 8, 1.1], [-20, 8, 0.1],
      [30, 26, 0.7], [-30, -6, -0.9], [10, 46, 0.2], [-38, 46, 1.3]
    ];
    for (let i = 0; i < containerSpots.length; i++) {
      const [dx, dz, rot] = containerSpots[i];
      const x = site.x + dx;
      const z = site.z + dz;
      const y = heightAt(x, z);
      this.placeBuilding(containerKits[i % containerKits.length], x, z, rot, y);
      // One stacked on top of another for verticality.
      if (i === 0 || i === 2) {
        this.placeBuilding(containerKits[(i + 1) % containerKits.length],
          x, z, rot + 0.06, y + 2.6);
      }
    }

    // Silos and tanks.
    const siloParts = [];
    for (let i = 0; i < 3; i++) {
      const geo = new THREE.CylinderGeometry(2.6, 2.8, 14, 12);
      const m = new THREE.Matrix4().setPosition(i * 7 - 7, 7, 0);
      siloParts.push({ geometry: geo, matrix: m, color: 0x9aa3a8 });
      const cap = new THREE.SphereGeometry(2.6, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
      siloParts.push({ geometry: cap, matrix: new THREE.Matrix4().setPosition(i * 7 - 7, 14, 0), color: 0x818a90 });
    }
    {
      const silos = new THREE.Mesh(mergeParts(siloParts), propMaterial());
      const sx = site.x - 44;
      const sz = site.z - 40;
      silos.position.set(sx, heightAt(sx, sz), sz);
      this.scene.add(silos);
      for (let i = 0; i < 3; i++) {
        this.colliders.push(new Collider(sx + i * 7 - 7, heightAt(sx, sz) + 7, sz, 5.6, 14, 5.6, 'silo'));
      }
    }

    // Barrels and clutter.
    const barrelBucket = this.bucket('barrel', makePropGeometry('barrel', 0x8a4a2e));
    const barrelBucket2 = this.bucket('barrel-blue', makePropGeometry('barrel', 0x3f6d8c));
    for (let i = 0; i < 40; i++) {
      const a = r() * Math.PI * 2;
      const rr = Math.sqrt(r()) * site.flat;
      const x = site.x + Math.cos(a) * rr;
      const z = site.z + Math.sin(a) * rr;
      const y = heightAt(x, z);
      if (y < 2) continue;
      (i % 3 ? barrelBucket : barrelBucket2).add(x, y, z, r() * 6.28, 0.9 + r() * 0.3);
    }

    const crateBucket = this.bucket('crate-ind', makePropGeometry('crate', 0x7d5f34));
    for (let i = 0; i < 26; i++) {
      const a = r() * Math.PI * 2;
      const rr = Math.sqrt(r()) * site.flat * 0.9;
      const x = site.x + Math.cos(a) * rr;
      const z = site.z + Math.sin(a) * rr;
      const y = heightAt(x, z);
      if (y < 2) continue;
      crateBucket.add(x, y, z, r() * 6.28, 1);
    }

    this.scatterLootAt(site, 24, 1.0);
    this.chestSpots.push({ x: site.x - 10, y: heightAt(site.x - 10, site.z), z: site.z, tier: 'hot' });
    this.chestSpots.push({ x: site.x + 14, y: heightAt(site.x + 14, site.z + 30), z: site.z + 30, tier: 'house' });
  }

  // --- Research facility -----------------------------------------------------

  buildFacility() {
    const site = POI_BY_ID.lab;
    const r = this.random;

    // The bunker sits in the sunken plaza.
    const bunkerY = site.height - (site.dig?.depth ?? 0) - 1.2;
    const kit = makeBunker({ w: 30, d: 30, h: 7 });
    this.placeBuilding(kit, site.x, site.z, 0, bunkerY);

    // Surface outbuildings around the dig.
    const outbuildings = [
      { dx: -54, dz: -30, w: 12, d: 10, h: 4.4, rot: 0.3 },
      { dx: 50, dz: 26, w: 14, d: 11, h: 4.8, rot: -0.4 },
      { dx: -30, dz: 54, w: 10, d: 9, h: 4.0, rot: 0.8 }
    ];
    for (const b of outbuildings) {
      const x = site.x + b.dx;
      const z = site.z + b.dz;
      const y = heightAt(x, z);
      const kitB = makeWorkshop({
        w: b.w, d: b.d, h: b.h,
        color: 0x8d9499, accent: 0x3f6d8c
      });
      this.placeBuilding(kitB, x, z, b.rot, y);
    }

    // Antenna masts and fencing.
    const mastParts = [];
    const mastGeo = new THREE.CylinderGeometry(0.14, 0.3, 18, 6);
    mastParts.push({ geometry: mastGeo, matrix: new THREE.Matrix4().setPosition(0, 9, 0), color: 0x9aa3a8 });
    for (let i = 0; i < 4; i++) {
      const antGeo = new THREE.BoxGeometry(2.4, 0.1, 0.1);
      mastParts.push({
        geometry: antGeo,
        matrix: new THREE.Matrix4().makeRotationY(i * 0.8).setPosition(0, 12 + i * 1.4, 0),
        color: 0xb8c0c4
      });
    }
    const { mergeParts: mergeMast } = { mergeParts };
    if (mergeMast) {
      const mastGeoMerged = mergeMast(mastParts);
      const mastMat = propMaterial();
      for (const [dx, dz] of [[-40, -46], [46, -38], [40, 46], [-46, 40]]) {
        const mesh = new THREE.Mesh(mastGeoMerged, mastMat);
        const mx = site.x + dx;
        const mz = site.z + dz;
        mesh.position.set(mx, heightAt(mx, mz), mz);
        this.scene.add(mesh);
        this.colliders.push(new Collider(mx, heightAt(mx, mz) + 9, mz, 0.8, 18, 0.8, 'mast'));
      }
    }

    // Warning beacons around the dig lip.
    const beaconGeo = makePropGeometry('barrel', 0xf6c445);
    const beaconBucket = this.bucket('beacon', beaconGeo);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const rr = (site.dig?.radius ?? 24) + 5;
      const x = site.x + Math.cos(a) * rr;
      const z = site.z + Math.sin(a) * rr;
      beaconBucket.add(x, heightAt(x, z), z, 0, 0.8);
    }

    // Military crates and the vault reward.
    this.scatterLootAt(site, 20, 1.0);
    this.chestSpots.push({ x: site.x, y: bunkerY + 0.65, z: site.z + 10, tier: 'hot' });
    this.chestSpots.push({ x: site.x - 12, y: bunkerY + 0.65, z: site.z - 8, tier: 'hot' });
    this.chestSpots.push({ x: site.x + 12, y: bunkerY + 0.65, z: site.z - 8, tier: 'hot' });
    this.chestSpots.push({ x: site.x + 54, y: heightAt(site.x + 54, site.z + 30), z: site.z + 30, tier: 'house' });
  }

  // --- Fields ----------------------------------------------------------------

  buildFields() {
    const site = POI_BY_ID.fields;
    const r = this.random;

    // A barn and a farmhouse.
    const barn = makeWorkshop({
      w: 16, d: 22, h: 7.5, color: 0x9c4a3c, accent: 0x6d3227
    });
    const barnY = heightAt(site.x + 20, site.z - 14);
    this.placeBuilding(barn, site.x + 20, site.z - 14, 0.5, barnY);

    const house = makeCottage({
      w: 10, d: 9, wallH: 3.2, roofColor: 0x5b6b78, wallColor: 0xe2d9c4, seed: 7
    });
    const houseY = heightAt(site.x - 26, site.z + 18);
    this.placeBuilding(house, site.x - 26, site.z + 18, -0.4, houseY);

    // Hay bales, fences, windmill.
    const hayGeo = makeRockGeometry(1.1);
    const hayBucket = this.bucket('hay', hayGeo);
    for (let i = 0; i < 24; i++) {
      const a = r() * Math.PI * 2;
      const rr = Math.sqrt(r()) * site.flat;
      const x = site.x + Math.cos(a) * rr;
      const z = site.z + Math.sin(a) * rr;
      const y = heightAt(x, z);
      if (y < 2) continue;
      hayBucket.add(x, y, z, r() * 6.28, 0.8 + r() * 0.4, 0xbfa76a);
    }

    this.scatterLootAt(site, 18, 1.0);
    this.chestSpots.push({ x: site.x + 20, y: barnY + 0.4, z: site.z - 14, tier: 'house' });
  }

  // --- Forests ---------------------------------------------------------------

  buildForests() {
    const r = this.random;
    const pineGeo = makePineGeometry(13);
    const broadGeo = makeBroadleafGeometry(10);
    const bushGeo = makeBushGeometry(0.85);
    const rockGeo = makeRockGeometry(1.8);

    const pines = this.bucket('pine', pineGeo, treeMaterial());
    const broads = this.bucket('broadleaf', broadGeo, treeMaterial());
    const bushes = this.bucket('bush', bushGeo, scrubMaterial());
    const rocks = this.bucket('rock', rockGeo);

    // Dense stands inside the grove, thinning across the rest of the island.
    // The island is meant to read as forest floor, not a lawn with trees on it;
    // the count is tuned so the instanced canopy still leaves frame time for
    // sixteen operatives and their shadows.
    const COUNT = 2300;
    let placed = 0;
    let guard = 0;

    while (placed < COUNT && guard < COUNT * 12) {
      guard++;
      const a = r() * Math.PI * 2;
      const rr = Math.sqrt(r()) * ISLAND.radius * 0.93;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;

      const h = heightAt(x, z);
      if (h < 2.2 || h > 92) continue;
      if (slopeAt(x, z) > 0.5) continue;

      // Keep the streets and yards clear.
      let blocked = false;
      for (const p of POIS) {
        if (p.type === 'peak') continue;
        const d = Math.hypot(x - p.x, z - p.z);
        const clearAt = p.flat + (p.type === 'forest' ? -30 : 16);
        if (d < clearAt) { blocked = true; break; }
      }
      if (blocked) continue;

      const biome = biomeAt(x, z, h);
      const grove = POI_BY_ID.grove;
      const nearGrove = Math.hypot(x - grove.x, z - grove.z) < grove.radius + 40;
      const isPine = nearGrove || biome === 'forest' || biome === 'rock' || r() < 0.45;

      const scale = 0.75 + r() * 0.65;
      if (isPine) {
        pines.add(x, h, z, r() * 6.28, scale);
      } else {
        broads.add(x, h, z, r() * 6.28, scale * 0.9);
      }
      placed++;
    }

    // Undergrowth and stones across the green parts.
    for (let i = 0; i < 1800; i++) {
      const a = r() * Math.PI * 2;
      const rr = Math.sqrt(r()) * ISLAND.radius * 0.9;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      const h = heightAt(x, z);
      if (h < 2.4) continue;
      if (r() < 0.72) {
        bushes.add(x, h, z, r() * 6.28, 0.6 + r() * 0.7);
      } else {
        rocks.add(x, h, z, r() * 6.28, 0.6 + r() * 1.4);
      }
    }

    // Grove loot is sparse but the cover is good.
    this.scatterLootAt(POI_BY_ID.grove, 16, 1.0);
    this.chestSpots.push({
      x: POI_BY_ID.grove.x, y: heightAt(POI_BY_ID.grove.x, POI_BY_ID.grove.z),
      z: POI_BY_ID.grove.z, tier: 'floor'
    });
  }

  // --- Beach -----------------------------------------------------------------

  buildBeach() {
    const r = this.random;
    const palmGeo = makePalmGeometry(11);
    const palms = this.bucket('palm', palmGeo, treeMaterial());
    const rockGeo = makeRockGeometry(2.4);
    const rocks = this.bucket('beach-rock', rockGeo);

    for (let i = 0; i < 260; i++) {
      const a = r() * Math.PI * 2;
      const rr = ISLAND.radius * (0.82 + r() * 0.13);
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      const h = heightAt(x, z);
      if (h < 1.2 || h > 5.5) continue;
      if (r() < 0.62) {
        palms.add(x, h, z, r() * 6.28, 0.85 + r() * 0.4);
      } else {
        rocks.add(x, h, z, r() * 6.28, 0.7 + r() * 0.9);
      }
    }

    // A few beach crates and umbrellas as colour.
    const crateBucket = this.bucket('crate-beach', makePropGeometry('crate', 0xd4b26a));
    for (let i = 0; i < 12; i++) {
      const a = r() * Math.PI * 2;
      const rr = ISLAND.radius * (0.86 + r() * 0.08);
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      const h = heightAt(x, z);
      if (h < 1.4 || h > 5) continue;
      crateBucket.add(x, h, z, r() * 6.28, 1);
    }
  }

  // --- Mountains -------------------------------------------------------------

  buildMountains() {
    const r = this.random;
    const rockGeo = makeRockGeometry(3.2);
    const rocks = this.bucket('mountain-rock', rockGeo);
    const pineGeo = makePineGeometry(10);
    const pines = this.bucket('alpine-pine', pineGeo, treeMaterial());

    for (const m of [
      { x: 168, z: -318, r: 230, h: 122 },
      { x: 392, z: 74, r: 150, h: 74 },
      { x: -430, z: 36, r: 170, h: 64 }
    ]) {
      for (let i = 0; i < 130; i++) {
        const a = r() * Math.PI * 2;
        const rr = Math.sqrt(r()) * m.r * 0.95;
        const x = m.x + Math.cos(a) * rr;
        const z = m.z + Math.sin(a) * rr;
        const h = heightAt(x, z);
        if (h < 8) continue;
        if (h > 92) {
          rocks.add(x, h, z, r() * 6.28, 0.6 + r() * 1.2);
        } else if (h < 66 && r() < 0.7) {
          pines.add(x, h, z, r() * 6.28, 0.7 + r() * 0.5);
        } else {
          rocks.add(x, h, z, r() * 6.28, 0.5 + r() * 1.0);
        }
      }
    }

    // A summit chest: the hardest climb on the island.
    const peak = POI_BY_ID.peak;
    this.chestSpots.push({
      x: peak.x, y: heightAt(peak.x, peak.z) + 0.4, z: peak.z, tier: 'hot'
    });
    this.lootSpots.push({ x: peak.x + 3, y: heightAt(peak.x + 3, peak.z) + 0.4, z: peak.z });
  }

  // --- Roads -----------------------------------------------------------------

  buildRoads() {
    const links = [
      ['city', 'town'], ['city', 'industry'], ['city', 'lab'],
      ['city', 'fields'], ['city', 'grove'], ['town', 'industry'],
      ['industry', 'lab'], ['fields', 'lab'], ['town', 'grove']
    ];

    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3a3d42, roughness: 0.9, metalness: 0.02
    });
    const lineMat = new THREE.MeshStandardMaterial({
      color: 0xd8d2b4, roughness: 0.8
    });

    const roadGeo = new THREE.PlaneGeometry(1, 1);
    roadGeo.rotateX(-Math.PI / 2);
    const lineGeo = new THREE.PlaneGeometry(1, 1);
    lineGeo.rotateX(-Math.PI / 2);

    const roadPieces = [];
    const linePieces = [];

    for (const [aId, bId] of links) {
      const A = POI_BY_ID[aId];
      const B = POI_BY_ID[bId];
      const segs = Math.ceil(Math.hypot(B.x - A.x, B.z - A.z) / 16);
      for (let i = 0; i < segs; i++) {
        const t = (i + 0.5) / segs;
        const x = A.x + (B.x - A.x) * t;
        const z = A.z + (B.z - A.z) * t;
        const y = heightAt(x, z);
        if (y < 0.8) continue;
        const ang = Math.atan2(B.x - A.x, B.z - A.z);
        const len = Math.hypot(B.x - A.x, B.z - A.z) / segs + 2;
        const m = new THREE.Matrix4()
          .makeRotationY(ang)
          .premultiply(new THREE.Matrix4().makeScale(11, 1, len))
          .setPosition(x, y + 0.12, z);
        roadPieces.push(m);
        // Dashed centre line.
        if (i % 2 === 0) {
          const lm = new THREE.Matrix4()
            .makeRotationY(ang)
            .premultiply(new THREE.Matrix4().makeScale(0.4, 1, len * 0.45))
            .setPosition(x, y + 0.16, z);
          linePieces.push(lm);
        }
      }
    }

    const build = (geo, matr, list) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geo, matr, list.length);
      for (let i = 0; i < list.length; i++) mesh.setMatrixAt(i, list[i]);
      mesh.instanceMatrix.needsUpdate = true;
      this.scene.add(mesh);
    };
    build(roadGeo, roadMat, roadPieces);
    build(lineGeo, lineMat, linePieces);
  }

  buildDistantScenery() {
    this.scene.add(makeDistantRidge(1520, 3));
    this.scene.add(makeDistantRidge(1980, 8));
  }
}
