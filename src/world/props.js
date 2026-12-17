// Props and buildings, assembled from primitives into merged vertex-coloured
// geometries. One geometry per kind, then instanced across the island.
//
// Nothing here knows about gameplay: each kit returns geometry plus the
// collision boxes and loot anchors its building exposes, so the world builder
// can place loot and the player can walk into the right walls.

import * as THREE from 'three';
import { mergeParts, box, cylinder, cone, sphere } from './geometry.js';

// --- Vegetation --------------------------------------------------------------

export function makePineGeometry(height = 13) {
  const trunkH = height * 0.46;
  const parts = [
    cylinder(0.26, 0.4, trunkH, 6, 0, trunkH / 2, 0, 0x4a3524),
    cone(height * 0.16, height * 0.34, 8, 0, trunkH + height * 0.11, 0, 0x2c4a2c),
    cone(height * 0.125, height * 0.29, 8, 0, trunkH + height * 0.24, 0, 0x35563a),
    cone(height * 0.085, height * 0.25, 8, 0, trunkH + height * 0.38, 0, 0x3e6644)
  ];
  // A light snow cap on the upper tiers.
  parts.push(cone(height * 0.055, height * 0.13, 8, 0, trunkH + height * 0.45, 0, 0xf2f6f8));
  return mergeParts(parts);
}

export function makePalmGeometry(height = 11) {
  const parts = [];
  const segs = 6;
  const lean = 0.16;
  for (let i = 0; i < segs; i++) {
    const t = i / segs;
    const r = 0.26 - t * 0.1;
    parts.push(cylinder(r * 0.9, r, height / segs, 6,
      Math.sin(t * 1.2) * lean * height * 0.35, height / segs * (i + 0.5),
      Math.sin(t * 0.7) * lean * height * 0.2, 0x8b7550));
  }
  const topX = Math.sin(1.2) * lean * height * 0.35;
  const topZ = Math.sin(0.7) * lean * height * 0.2;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const frond = new THREE.BoxGeometry(0.5, 0.09, 3.6);
    frond.translate(0, 0, 1.7);
    const m = new THREE.Matrix4()
      .makeRotationY(a)
      .premultiply(new THREE.Matrix4().makeRotationX(0.5))
      .setPosition(topX + Math.cos(a) * 1.5, height - 0.25, topZ + Math.sin(a) * 1.5);
    parts.push({ geometry: frond, matrix: m, color: i % 2 ? 0x3f7a3a : 0x4c8c42 });
  }
  parts.push(sphere(0.55, 6, topX, height - 0.3, topZ, 0x6b5a30, 1, 0.8, 1));
  return mergeParts(parts);
}

export function makeBroadleafGeometry(height = 10) {
  const trunkH = height * 0.42;
  const parts = [
    cylinder(0.3, 0.46, trunkH, 6, 0, trunkH / 2, 0, 0x50392a),
    sphere(height * 0.26, 7, 0, trunkH + height * 0.24, 0, 0x3e6636, 1, 0.85, 1),
    sphere(height * 0.19, 6, height * 0.17, trunkH + height * 0.42, height * 0.08, 0x4a7640, 1, 0.8, 1),
    sphere(height * 0.18, 6, -height * 0.15, trunkH + height * 0.34, -height * 0.1, 0x36602f, 1, 0.85, 1)
  ];
  return mergeParts(parts);
}

export function makeBushGeometry(r = 1.3) {
  return mergeParts([
    sphere(r, 6, 0, r * 0.62, 0, 0x3f6b38, 1.25, 0.8, 1.25),
    sphere(r * 0.62, 5, r * 0.7, r * 0.5, r * 0.3, 0x4a7a40, 1.1, 0.8, 1.1)
  ]);
}

export function makeRockGeometry(size = 2) {
  const parts = [];
  const n = 4;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    parts.push(sphere(size * (0.55 + (i % 2) * 0.22), 5,
      Math.cos(a) * size * 0.32, size * 0.42, Math.sin(a) * size * 0.32,
      i % 2 ? 0x817b74 : 0x6f6a64, 1.1, 0.75, 1.1));
  }
  return mergeParts(parts);
}

// --- Building kits -----------------------------------------------------------

/// Every building returns { geometry, colliders, lootAnchors, roofs } where
/// colliders are AABBs in LOCAL building space (centre + half extents).

function addBoxCollider(list, w, h, d, x, y, z) {
  list.push({ w, h, d, x, y, z });
}

/// A city tower: stacked floors with window bands and a roof deck.
export function makeTower({ w = 16, d = 14, floors = 4, floorH = 3.6, seed = 0, style = 0 }) {
  const parts = [];
  const colliders = [];
  const lootAnchors = [];
  const roofY = floors * floorH;

  const bodyColors = [0xb9b6ad, 0x9fa5a8, 0xc3bcae, 0x8e9498];
  const base = bodyColors[seed % bodyColors.length];
  const trim = 0xf0ede6;
  const glass = style === 0 ? 0x4f7f9e : 0x38607a;

  // The stairwell runs up the right-hand side of the tower. Every floor slab
  // leaves this column open so the flights connect.
  const stairW = 2.4;
  const stairX = w / 2 - stairW / 2 - 0.35;
  const stairSteps = 9;

  // Shell: four walls per floor so the interior is real.
  const wallT = 0.55;
  for (let f = 0; f < floors; f++) {
    const y = f * floorH + floorH / 2;
    const col = f === 0 ? base : base;
    // Front/back walls with a door left on the ground floor front.
    const frontGap = f === 0 ? 4.4 : 0;
    if (frontGap > 0) {
      const sideW = (w - frontGap) / 2;
      addBoxCollider(colliders, sideW, floorH, wallT, -(frontGap / 2 + sideW / 2), y, d / 2);
      addBoxCollider(colliders, sideW, floorH, wallT, (frontGap / 2 + sideW / 2), y, d / 2);
      parts.push(box(sideW, floorH, wallT, -(frontGap / 2 + sideW / 2), y, d / 2, col));
      parts.push(box(sideW, floorH, wallT, (frontGap / 2 + sideW / 2), y, d / 2, col));
      parts.push(box(frontGap, floorH - 2.5, wallT, 0, y + 1.25, d / 2, col));
    } else {
      addBoxCollider(colliders, w, floorH, wallT, 0, y, d / 2);
      parts.push(box(w, floorH, wallT, 0, y, d / 2, col));
      // Window band.
      parts.push(box(w * 0.82, floorH * 0.46, wallT + 0.08, 0, y + 0.3, d / 2 + 0.03, glass));
    }
    addBoxCollider(colliders, w, floorH, wallT, 0, y, -d / 2);
    parts.push(box(w, floorH, wallT, 0, y, -d / 2, col));
    if (f > 0) parts.push(box(w * 0.82, floorH * 0.46, wallT + 0.08, 0, y + 0.3, -d / 2 - 0.03, glass));

    addBoxCollider(colliders, wallT, floorH, d, -w / 2, y, 0);
    parts.push(box(wallT, floorH, d, -w / 2, y, 0, col));
    addBoxCollider(colliders, wallT, floorH, d, w / 2, y, 0);
    parts.push(box(wallT, floorH, d, w / 2, y, 0, col));
    if (f > 0) {
      parts.push(box(wallT + 0.08, floorH * 0.46, d * 0.8, -w / 2 - 0.03, y + 0.3, 0, glass));
      parts.push(box(wallT + 0.08, floorH * 0.46, d * 0.8, w / 2 + 0.03, y + 0.3, 0, glass));
    }

    // Slab floor above, with a light well left open over the stairwell so the
    // stairs actually arrive somewhere.
    const slabY = (f + 1) * floorH;
    const wellLeft = stairX - stairW / 2;
    const wellRight = stairX + stairW / 2;
    const mainW = wellLeft - (-w / 2 - 0.25);
    const sideW = (w / 2 + 0.25) - wellRight;
    const mainX = -w / 2 - 0.25 + mainW / 2;
    const sideX = wellRight + sideW / 2;

    if (mainW > 0.2) {
      parts.push(box(mainW, 0.32, d + 0.5, mainX, slabY, 0, trim));
      addBoxCollider(colliders, mainW, 0.32, d + 0.5, mainX, slabY, 0);
    }
    if (sideW > 0.2) {
      parts.push(box(sideW, 0.32, d + 0.5, sideX, slabY, 0, trim));
      addBoxCollider(colliders, sideW, 0.32, d + 0.5, sideX, slabY, 0);
    }

    if (f > 0) {
      // Anchored away from the stairwell so nothing spawns inside a step.
      lootAnchors.push({ x: -w * 0.26, y: f * floorH + 0.18, z: d * 0.2 });
      lootAnchors.push({ x: -w * 0.05, y: f * floorH + 0.18, z: -d * 0.26 });
    }
  }

  // Roof parapet + aircon boxes. The stairwell well stops at the top floor, so
  // the roof deck is solid apart from the hatch the stairs arrive through.
  const roofWellW = (w / 2 + 0.25) - (stairX - stairW / 2);
  parts.push(box(w + 0.9 - roofWellW - 0.3, 0.5, d + 0.9,
    (-w / 2 - 0.25) + (w + 0.9 - roofWellW - 0.3) / 2, roofY + 0.2, 0, trim));
  addBoxCollider(colliders, w + 0.9 - roofWellW - 0.3, 0.5, d + 0.9,
    (-w / 2 - 0.25) + (w + 0.9 - roofWellW - 0.3) / 2, roofY + 0.2, 0);
  // A low curb around the hatch.
  parts.push(box(0.28, 0.9, d + 0.9, stairX - stairW / 2, roofY + 0.55, 0, trim));
  // Four low parapet walls around the roof deck.
  parts.push(box(w + 0.9, 1.0, 0.4, 0, roofY + 0.9, (d + 0.9) / 2, trim));
  parts.push(box(w + 0.9, 1.0, 0.4, 0, roofY + 0.9, -(d + 0.9) / 2, trim));
  parts.push(box(0.4, 1.0, d + 0.9, (w + 0.9) / 2, roofY + 0.9, 0, trim));
  parts.push(box(0.4, 1.0, d + 0.9, -(w + 0.9) / 2, roofY + 0.9, 0, trim));
  parts.push(box(2.6, 1.4, 2.2, w * 0.2, roofY + 1.1, -d * 0.2, 0x8b9095));
  lootAnchors.push({ x: w * 0.2, y: roofY + 0.46, z: -d * 0.2 });
  lootAnchors.push({ x: -w * 0.2, y: roofY + 0.46, z: d * 0.2 });

  // The stairs themselves, run after the shell so the whole tower is one mesh.
  // Each flight climbs one floor along the back of the stairwell.
  for (let f = 0; f < floors; f++) {
    const rise = floorH / stairSteps;
    const run = (d * 0.82) / stairSteps;
    for (let s = 0; s < stairSteps; s++) {
      const y = f * floorH + rise * (s + 0.5);
      const z = -d * 0.41 + run * (s + 0.5);
      parts.push(box(stairW, rise, run, stairX, y, z, 0x8d8a82));
      addBoxCollider(colliders, stairW, rise, run, stairX, y, z);
    }
  }
  // A landing rail so the stairwell reads as a stairwell.
  parts.push(box(0.14, 1.0, d * 0.82, stairX - stairW / 2, 1.5, 0, 0x6f6f6a));

  // Street-level canopy.
  parts.push(box(w * 0.5, 0.3, 2.2, 0, 3.2, d / 2 + 1.1, 0x5a5f63));
  parts.push(box(0.22, 3.2, 0.22, -w * 0.22, 1.6, d / 2 + 2.0, 0x5a5f63));
  parts.push(box(0.22, 3.2, 0.22, w * 0.22, 1.6, d / 2 + 2.0, 0x5a5f63));

  const geometry = mergeParts(parts);
  return { geometry, colliders, lootAnchors, roofY, footprint: { w: w + 1, d: d + 1 } };
}

/// A coastal cottage: two rooms, pitched roof, porch.
export function makeCottage({ w = 9, d = 8, wallH = 3.1, roofColor = 0x8c4236, wallColor = 0xd8cdb4, seed = 0 }) {
  const parts = [];
  const colliders = [];
  const lootAnchors = [];

  parts.push(box(w, 0.3, d, 0, 0.15, 0, 0x6a6154));
  addBoxCollider(colliders, w, 0.3, d, 0, 0.15, 0);

  const t = 0.32;
  // Walls: front and back, with a door in the front.
  const doorW = 2.2;
  const sideW = (w - doorW) / 2;
  parts.push(box(sideW, wallH, t, -(doorW / 2 + sideW / 2), wallH / 2 + 0.3, d / 2, wallColor));
  parts.push(box(sideW, wallH, t, (doorW / 2 + sideW / 2), wallH / 2 + 0.3, d / 2, wallColor));
  parts.push(box(doorW, wallH - 2.3, t, 0, wallH / 2 + 0.3 + 1.15, d / 2, wallColor));
  addBoxCollider(colliders, sideW, wallH, t, -(doorW / 2 + sideW / 2), wallH / 2 + 0.3, d / 2);
  addBoxCollider(colliders, sideW, wallH, t, (doorW / 2 + sideW / 2), wallH / 2 + 0.3, d / 2);

  parts.push(box(w, wallH, t, 0, wallH / 2 + 0.3, -d / 2, wallColor));
  addBoxCollider(colliders, w, wallH, t, 0, wallH / 2 + 0.3, -d / 2);

  parts.push(box(t, wallH, d, -w / 2, wallH / 2 + 0.3, 0, wallColor));
  addBoxCollider(colliders, t, wallH, d, -w / 2, wallH / 2 + 0.3, 0);
  parts.push(box(t, wallH, d, w / 2, wallH / 2 + 0.3, 0, wallColor));
  addBoxCollider(colliders, t, wallH, d, w / 2, wallH / 2 + 0.3, 0);

  // Pitched roof from two slabs.
  const pitch = 0.62;
  const roofLen = w / 2 / Math.cos(pitch) + 0.4;
  for (const side of [-1, 1]) {
    const geo = new THREE.BoxGeometry(roofLen, 0.28, d + 1.1);
    const m = new THREE.Matrix4()
      .makeRotationZ(side * pitch)
      .setPosition(side * w * 0.26, wallH + 0.55 + 0.3, 0);
    parts.push({ geometry: geo, matrix: m, color: roofColor });
  }
  // Gable fills.
  parts.push(box(w * 0.36, 1.5, 0.3, 0, wallH + 1.05, -d / 2 + 0.1, wallColor));
  parts.push(box(w * 0.36, 1.5, 0.3, 0, wallH + 1.05, d / 2 - 0.1, wallColor));

  // Windows and porch.
  parts.push(box(1.5, 1.2, 0.12, -w * 0.28, 1.9, d / 2 + 0.18, 0x9dc0d4));
  parts.push(box(1.5, 1.2, 0.12, w * 0.28, 1.9, d / 2 + 0.18, 0x9dc0d4));
  parts.push(box(2.6, 0.22, 1.8, 0, 0.34, d / 2 + 1.0, 0x7a6a52));
  parts.push(box(0.18, 2.4, 0.18, -1.2, 1.5, d / 2 + 1.8, 0x9c8b6e));
  parts.push(box(0.18, 2.4, 0.18, 1.2, 1.5, d / 2 + 1.8, 0x9c8b6e));

  lootAnchors.push({ x: -w * 0.2, y: 0.3, z: -d * 0.2 });
  lootAnchors.push({ x: w * 0.22, y: 0.3, z: d * 0.1 });

  return {
    geometry: mergeParts(parts),
    colliders,
    lootAnchors,
    roofY: wallH + 1.2,
    footprint: { w: w + 1, d: d + 1 }
  };
}

/// The industrial shed: corrugated steel, a high roof and open roller doors.
export function makeWorkshop({ w = 20, d = 14, h = 7.5, color = 0x8b8f8c, accent = 0x9c5636, seed = 0 }) {
  const parts = [];
  const colliders = [];
  const lootAnchors = [];

  parts.push(box(w + 0.6, 0.3, d + 0.6, 0, 0.15, 0, 0x5a5c58));
  addBoxCollider(colliders, w + 0.6, 0.3, d + 0.6, 0, 0.15, 0);

  const t = 0.4;
  // Back and sides solid.
  parts.push(box(w, h, t, 0, h / 2, -d / 2, color));
  addBoxCollider(colliders, w, h, t, 0, h / 2, -d / 2);
  parts.push(box(t, h, d, -w / 2, h / 2, 0, color));
  addBoxCollider(colliders, t, h, d, -w / 2, h / 2, 0);
  parts.push(box(t, h, d, w / 2, h / 2, 0, color));
  addBoxCollider(colliders, t, h, d, w / 2, h / 2, 0);

  // Front: two bays with a header over them.
  const bayW = w * 0.34;
  const pierW = (w - bayW * 2) / 3;
  let cursor = -w / 2;
  for (let i = 0; i < 2; i++) {
    parts.push(box(pierW, h, t, cursor + pierW / 2, h / 2, d / 2, color));
    addBoxCollider(colliders, pierW, h, t, cursor + pierW / 2, h / 2, d / 2);
    cursor += pierW + bayW;
  }
  parts.push(box(pierW, h, t, w / 2 - pierW / 2, h / 2, d / 2, color));
  addBoxCollider(colliders, pierW, h, t, w / 2 - pierW / 2, h / 2, d / 2);
  parts.push(box(w, h * 0.3, t, 0, h * 0.85, d / 2, color));
  addBoxCollider(colliders, w, h * 0.3, t, 0, h * 0.85, d / 2);

  // Roller doors, half open.
  parts.push(box(bayW, h * 0.34, 0.14, -w * 0.17, h * 0.83, d / 2 + 0.22, accent));
  parts.push(box(bayW, h * 0.34, 0.14, w * 0.17, h * 0.17, d / 2 + 0.22, accent));

  // Corrugation stripes for detail.
  for (let i = 0; i < 8; i++) {
    const x = -w / 2 + (i + 0.5) * (w / 8);
    parts.push(box(0.16, h * 0.96, 0.1, x, h / 2, -d / 2 + 0.24, 0x777c79));
  }

  // Gabled steel roof.
  const pitch = 0.3;
  const len = (w / 2) / Math.cos(pitch) + 0.5;
  for (const side of [-1, 1]) {
    const geo = new THREE.BoxGeometry(len, 0.26, d + 0.8);
    const m = new THREE.Matrix4()
      .makeRotationZ(side * pitch)
      .setPosition(side * w * 0.25, h + 1.1, 0);
    parts.push({ geometry: geo, matrix: m, color: 0x6d7370 });
  }

  // Gantry crane rail down the middle.
  parts.push(box(0.3, 0.3, d, 0, h - 0.6, 0, 0x9c5636));
  parts.push(box(0.3, h * 0.9, 0.3, -w * 0.3, h * 0.45, -d * 0.2, 0x9c5636));
  parts.push(box(0.3, h * 0.9, 0.3, w * 0.3, h * 0.45, -d * 0.2, 0x9c5636));

  lootAnchors.push({ x: -w * 0.24, y: 0.3, z: -d * 0.2 });
  lootAnchors.push({ x: w * 0.24, y: 0.3, z: -d * 0.2 });
  lootAnchors.push({ x: 0, y: 0.3, z: d * 0.24 });

  return {
    geometry: mergeParts(parts),
    colliders,
    lootAnchors,
    roofY: h + 1.4,
    footprint: { w: w + 1, d: d + 1 }
  };
}

/// A shipping container: shelter, hard cover, and a classic loot spot.
export function makeContainer({ color = 0x3f6d8c, accent = 0x9c5636 }) {
  const w = 6.1;
  const h = 2.6;
  const d = 2.44;
  const parts = [];
  const colliders = [];

  parts.push(box(w, 0.16, d, 0, 0.08, 0, 0x54595c));
  parts.push(box(w, 0.16, d, 0, h - 0.08, 0, 0x54595c));

  // Side walls with ribbing.
  for (const side of [-1, 1]) {
    parts.push(box(w, h - 0.3, 0.12, 0, h / 2, side * d / 2, color));
    addBoxCollider(colliders, w, h - 0.3, 0.12, 0, h / 2, side * d / 2);
  }
  for (let i = 0; i < 9; i++) {
    const x = -w / 2 + (i + 0.5) * (w / 9);
    parts.push(box(0.1, h - 0.4, 0.06, x, h / 2, d / 2 + 0.1, accent));
  }

  parts.push(box(0.12, h - 0.3, d, -w / 2, h / 2, 0, color));
  addBoxCollider(colliders, 0.12, h - 0.3, d, -w / 2, h / 2, 0);
  parts.push(box(0.12, h - 0.3, d, w / 2, h / 2, 0, color));
  addBoxCollider(colliders, 0.12, h - 0.3, d, w / 2, h / 2, 0);

  return {
    geometry: mergeParts(parts),
    colliders,
    lootAnchors: [{ x: 0, y: 0.2, z: 0 }],
    roofY: h,
    footprint: { w: w + 0.4, d: d + 0.4 }
  };
}

/// The facility's concrete bunker, with a sunken interior.
export function makeBunker({ w = 26, d = 26, h = 6 }) {
  const parts = [];
  const colliders = [];
  const lootAnchors = [];

  parts.push(box(w, 0.6, d, 0, 0.3, 0, 0x6f6f6a));
  const t = 0.65;
  for (const [x, z, ww, dd] of [
    [0, -d / 2, w, t], [0, d / 2, w, t],
    [-w / 2, 0, t, d], [w / 2, 0, t, d]
  ]) {
    parts.push(box(ww, h, dd, x, h / 2, z, 0x7d7d78));
    addBoxCollider(colliders, ww, h, dd, x, h / 2, z);
  }

  // Roof slab with a skylight gap.
  parts.push(box(w, 0.4, d * 0.34, 0, h, -d * 0.33, 0x8a8a84));
  addBoxCollider(colliders, w, 0.4, d * 0.34, 0, h, -d * 0.33);
  parts.push(box(w, 0.4, d * 0.34, 0, h, d * 0.33, 0x8a8a84));
  addBoxCollider(colliders, w, 0.4, d * 0.34, 0, h, d * 0.33);
  parts.push(box(w * 0.34, 0.4, d * 0.34, -w * 0.33, h, 0, 0x8a8a84));
  addBoxCollider(colliders, w * 0.34, 0.4, d * 0.34, -w * 0.33, h, 0);
  parts.push(box(w * 0.34, 0.4, d * 0.34, w * 0.33, h, 0, 0x8a8a84));
  addBoxCollider(colliders, w * 0.34, 0.4, d * 0.34, w * 0.33, h, 0);

  // Interior lab benches and a vault door frame.
  parts.push(box(1.2, 1.0, 6, -w * 0.28, 0.9, 0, 0x9fb0b8));
  parts.push(box(1.2, 1.0, 6, w * 0.28, 0.9, 0, 0x9fb0b8));
  parts.push(box(4.6, 3.2, 0.5, 0, 1.9, -d * 0.46, 0x4c545d));

  // Warning stripes on the outside.
  for (let i = 0; i < 6; i++) {
    parts.push(box(1.2, 0.5, 0.14, -w * 0.3 + i * 2.4, h * 0.72, -d / 2 - 0.4, 0xf6c445));
  }

  lootAnchors.push({ x: -w * 0.3, y: 1.4, z: 0 });
  lootAnchors.push({ x: w * 0.3, y: 1.4, z: 0 });
  lootAnchors.push({ x: 0, y: 0.62, z: d * 0.32 });

  return {
    geometry: mergeParts(parts),
    colliders,
    lootAnchors,
    roofY: h + 0.4,
    footprint: { w, d }
  };
}

/// Small cosmetic props that make sites read as inhabited.
export function makePropGeometry(kind, color) {
  switch (kind) {
    case 'barrel':
      return mergeParts([
        cylinder(0.42, 0.42, 1.0, 8, 0, 0.5, 0, color ?? 0x8a5a34),
        cylinder(0.45, 0.45, 0.1, 8, 0, 0.78, 0, 0x3d3d3d),
        cylinder(0.45, 0.45, 0.1, 8, 0, 0.22, 0, 0x3d3d3d)
      ]);
    case 'crate':
      return mergeParts([
        box(1.0, 1.0, 1.0, 0, 0.5, 0, color ?? 0x8a6a3c),
        box(1.06, 0.1, 0.1, 0, 0.5, 0, 0x5d4726),
        box(0.1, 0.1, 1.06, 0, 0.5, 0, 0x5d4726)
      ]);
    case 'lamp':
      return mergeParts([
        cylinder(0.09, 0.13, 5.2, 6, 0, 2.6, 0, 0x4c545d),
        box(0.7, 0.16, 0.3, 0.3, 5.2, 0, 0x4c545d),
        box(0.5, 0.1, 0.26, 0.42, 5.1, 0, 0xffe9b0)
      ]);
    case 'bench':
      return mergeParts([
        box(1.8, 0.12, 0.5, 0, 0.46, 0, 0x7a6a52),
        box(0.12, 0.46, 0.12, -0.7, 0.23, 0, 0x4c4c4c),
        box(0.12, 0.46, 0.12, 0.7, 0.23, 0, 0x4c4c4c)
      ]);
    case 'cactus':
      return mergeParts([
        cylinder(0.28, 0.32, 2.4, 7, 0, 1.2, 0, 0x4e7a3f),
        cylinder(0.16, 0.18, 1.0, 6, 0.5, 1.5, 0, 0x4e7a3f),
        cylinder(0.16, 0.18, 0.8, 6, -0.45, 1.1, 0, 0x4e7a3f)
      ]);
    default:
      return mergeParts([box(1, 1, 1, 0, 0.5, 0, color ?? 0x888888)]);
  }
}

/// A flat-shaded far-horizon mountain ridge, beyond the playable island.
export function makeDistantRidge(radius = 1500, seed = 1) {
  const segments = 64;
  const geo = new THREE.CylinderGeometry(radius, radius, 1, segments, 1, true);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const ang = Math.atan2(pos.getZ(i), pos.getX(i));
    const n = Math.sin(ang * 7 + seed) * 0.5 + Math.sin(ang * 13 + seed * 2) * 0.3;
    const top = 60 + n * 120;
    if (pos.getY(i) > 0) pos.setY(i, top);
    c.setHSL(0.58, 0.14, 0.44 + n * 0.05);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = -20;
  return mesh;
}
