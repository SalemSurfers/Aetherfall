// The layer that fills the gaps.
//
// The landmarks were placed on a grid and the island between them was mostly
// empty grass. This module scatters the human and natural detail that makes the
// distance between two towns feel like a place: camps with tents and fires,
// ruined walls for cover, boulder fields on the ridges, fallen timber, roadside
// fences and parasols on the sand.
//
// Everything goes through the world's instance buckets, so the whole layer is a
// handful of draw calls.

import * as THREE from 'three';
import { ISLAND, POIS } from '../core/config.js';
import { heightAt, slopeAt } from './heightfield.js';
import {
  makeRockGeometry, makeLogGeometry, makeStumpGeometry, makeTentGeometry,
  makeFenceGeometry, makeParasolGeometry, makePropGeometry
} from './props.js';
import { mergeParts } from './geometry.js';

function tooCloseToSite(x, z, pad) {
  for (const poi of POIS) {
    if (poi.type === 'peak') continue;
    if (Math.hypot(x - poi.x, z - poi.z) < poi.flat + pad) return true;
  }
  return false;
}

/// A camp: two tents, a fire ring, crates and a chest worth walking to.
function placeCamp(api, kit, x, z, rot) {
  const r = api.random;
  const y = heightAt(x, z);
  const { tentA, tentB, stones, logs, crates } = kit;

  const ax = x + Math.cos(rot) * 3.2;
  const az = z + Math.sin(rot) * 3.2;
  tentA.add(ax, heightAt(ax, az), az, rot + Math.PI, 1);

  const bx = x - Math.cos(rot) * 3.4;
  const bz = z - Math.sin(rot) * 3.4;
  tentB.add(bx, heightAt(bx, bz), bz, rot, 1);

  // Fire ring: stones, crossed logs and an ember glow.
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    stones.add(x + Math.cos(a) * 1.05, y, z + Math.sin(a) * 1.05, r() * 6.28, 0.55);
  }

  logs.add(x, y + 0.12, z, rot, 0.9);
  logs.add(x, y + 0.2, z, rot + Math.PI / 2.2, 0.9);

  const emberMaterial = api.emberMaterial;
  const ember = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 7), emberMaterial);
  ember.position.set(x, y + 0.32, z);
  ember.scale.y = 1.5;
  api.scene.add(ember);

  for (let i = 0; i < 4; i++) {
    const a = r() * Math.PI * 2;
    const rr = 2.2 + r() * 2.6;
    const cx = x + Math.cos(a) * rr;
    const cz = z + Math.sin(a) * rr;
    crates.add(cx, heightAt(cx, cz), cz, r() * 6.28, 0.9 + r() * 0.2);
  }

  api.lootSpots.push({ x: x + 1.4, y, z: z + 1.2 });
  api.lootSpots.push({ x: x - 1.6, y, z: z - 1.1 });
  api.chestSpots.push({ x: x + 2.1, y: y + 0.05, z: z - 2.0, tier: 'house' });
}

/// A broken concrete wall: hard cover in the middle of nowhere.
function placeRuin(api, x, z, rot) {
  const r = api.random;
  const y = heightAt(x, z);
  const parts = [];
  const segments = 3 + Math.floor(r() * 3);

  for (let i = 0; i < segments; i++) {
    const w = 2.6 + r() * 2.2;
    const h = 1.4 + r() * 1.9;
    const ox = (i - segments / 2) * 2.7;
    parts.push({
      geometry: new THREE.BoxGeometry(w, h, 0.5),
      matrix: new THREE.Matrix4()
        .makeRotationY((r() - 0.5) * 0.12)
        .setPosition(ox, h / 2, (r() - 0.5) * 0.4),
      gradient: [0x6f6b64, 0x9d988f]
    });
    // A broken stump of wall above each section.
    parts.push({
      geometry: new THREE.BoxGeometry(w * 0.34, h * 0.5, 0.52),
      matrix: new THREE.Matrix4().setPosition(ox + w * 0.2, h + h * 0.18, (r() - 0.5) * 0.4),
      color: 0x8d887f
    });
  }

  const mesh = new THREE.Mesh(mergeParts(parts), api.propMaterial);
  mesh.position.set(x, y, z);
  mesh.rotation.y = rot;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  api.scene.add(mesh);

  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  for (let i = 0; i < segments; i++) {
    const ox = (i - segments / 2) * 2.7;
    api.colliders.push(new api.Collider(
      x + ox * cos, y + 1.2, z - ox * sin, 2.7, 2.4, 0.6, 'ruin'
    ));
  }
}

/// Scatters the whole detail layer. Called once, after the landmarks are placed.
export function buildDetail(api) {
  const r = api.random;

  // Camp parts are shared by every camp: one geometry, one bucket, one draw.
  const campKit = {
    tentA: api.bucket('tent-a', makeTentGeometry(0xb85a3c)),
    tentB: api.bucket('tent-b', makeTentGeometry(0x3f6d6a)),
    stones: api.bucket('camp-stone', makeRockGeometry(0.32)),
    logs: api.bucket('camp-log', makeLogGeometry(1.6, 0.16)),
    crates: api.bucket('camp-crate', makePropGeometry('crate', 0x8a6a3c)),
    emberMaterial: new THREE.MeshBasicMaterial({
      color: 0xff9a3c, transparent: true, opacity: 0.7,
      blending: THREE.AdditiveBlending, depthWrite: false
    })
  };

  // --- Camps ---------------------------------------------------------------
  const camps = [];
  let tries = 0;
  while (camps.length < 11 && tries < 400) {
    tries++;
    const a = r() * Math.PI * 2;
    const radius = Math.sqrt(r()) * ISLAND.radius * 0.78;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    if (heightAt(x, z) < 2.6 || slopeAt(x, z) > 0.32) continue;
    if (tooCloseToSite(x, z, 18)) continue;
    if (camps.some((c) => Math.hypot(c.x - x, c.z - z) < 118)) continue;
    camps.push({ x, z });
    placeCamp(api, campKit, x, z, r() * Math.PI * 2);
  }

  // --- Ruined walls --------------------------------------------------------
  for (let i = 0; i < 16; i++) {
    const a = r() * Math.PI * 2;
    const radius = Math.sqrt(r()) * ISLAND.radius * 0.82;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    if (heightAt(x, z) < 2.4 || slopeAt(x, z) > 0.3) continue;
    if (tooCloseToSite(x, z, 10)) continue;
    placeRuin(api, x, z, r() * Math.PI * 2);
  }

  // --- Fallen timber and stumps -------------------------------------------
  const logs = api.bucket('fallen-log', makeLogGeometry(4.6, 0.46));
  const stumps = api.bucket('stump', makeStumpGeometry(0.6));
  for (let i = 0; i < 150; i++) {
    const a = r() * Math.PI * 2;
    const radius = Math.sqrt(r()) * ISLAND.radius * 0.9;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    const h = heightAt(x, z);
    if (h < 2.6 || h > 84 || slopeAt(x, z) > 0.45) continue;
    if (r() < 0.45) {
      logs.add(x, h, z, r() * Math.PI * 2, 0.8 + r() * 0.5);
    } else {
      stumps.add(x, h, z, r() * Math.PI * 2, 0.8 + r() * 0.6);
    }
  }

  // --- Boulder fields ------------------------------------------------------
  const boulders = api.bucket('boulder', makeRockGeometry(2.6));
  for (let i = 0; i < 90; i++) {
    const a = r() * Math.PI * 2;
    const radius = Math.sqrt(r()) * ISLAND.radius * 0.95;
    const cx = Math.cos(a) * radius;
    const cz = Math.sin(a) * radius;
    const h = heightAt(cx, cz);
    if (h < 2 || h > 100) continue;
    if (slopeAt(cx, cz) < 0.18 && r() < 0.6) continue;
    const cluster = 2 + Math.floor(r() * 4);
    for (let b = 0; b < cluster; b++) {
      const bx = cx + (r() - 0.5) * 8;
      const bz = cz + (r() - 0.5) * 8;
      const bh = heightAt(bx, bz);
      if (bh < 1.4) continue;
      boulders.add(bx, bh, bz, r() * Math.PI * 2, 0.4 + r() * 1.1);
    }
  }

  // --- Fences around the farm and along the fields ------------------------
  const fences = api.bucket('fence', makeFenceGeometry(3.4));
  for (let i = 0; i < 54; i++) {
    const a = r() * Math.PI * 2;
    const radius = 60 + r() * 70;
    const x = -360 + Math.cos(a) * radius;
    const z = -150 + Math.sin(a) * radius;
    const h = heightAt(x, z);
    if (h < 2.4 || slopeAt(x, z) > 0.35) continue;
    fences.add(x, h, z, r() * Math.PI * 2, 1);
  }

  // --- Beach furniture -----------------------------------------------------
  const parasols = api.bucket('parasol', makeParasolGeometry(0xd8553f));
  const parasolsBlue = api.bucket('parasol-b', makeParasolGeometry(0x3f7d9a));
  const towels = api.bucket('towel', mergeParts([
    { geometry: new THREE.BoxGeometry(1.1, 0.04, 2.0), matrix: new THREE.Matrix4(), color: 0xd8cdb0 }
  ]));

  for (let i = 0; i < 60; i++) {
    const a = r() * Math.PI * 2;
    const radius = ISLAND.radius * (0.8 + r() * 0.12);
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    const h = heightAt(x, z);
    if (h < 1.1 || h > 5) continue;
    const roll = r();
    if (roll < 0.35) {
      parasols.add(x, h, z, r() * 6.28, 0.85 + r() * 0.3);
    } else if (roll < 0.55) {
      parasolsBlue.add(x, h, z, r() * 6.28, 0.85 + r() * 0.3);
    } else if (roll < 0.8) {
      towels.add(x, h + 0.02, z, r() * 6.28, 0.9 + r() * 0.3);
    }
  }
}
