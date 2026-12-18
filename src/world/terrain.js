// The island mesh: one BufferGeometry with vertex colours, built from the same
// heightfield the physics reads.
//
// Three maps carry the ground: an albedo detail, a tangent-space normal map and
// a roughness map, all generated at startup. Vertex colours still do the biome
// tinting, so grass, sand, rock and snow keep their own palette across a 90k
// vertex mesh with a single material and a single draw call.

import * as THREE from 'three';
import { ISLAND } from '../core/config.js';
import { PALETTE } from '../core/materials.js';
import { heightAt, biomeAt } from './heightfield.js';
import { smoothstep, clamp, fbm } from './noise.js';
import { terrainSurface, waterSurface } from './textures.js';
import { windMaterial } from './wind.js';

const BIOME_COLORS = {
  deepwater: new THREE.Color(0x14384a),
  shore: new THREE.Color(0xa89e7c),
  beach: new THREE.Color(0xdccaa0),
  grass: new THREE.Color(0x5d7c3c),
  field: new THREE.Color(0x93964f),
  forest: new THREE.Color(0x2e4a28),
  tropical: new THREE.Color(0x668c44),
  rock: new THREE.Color(0x7d7770),
  cliff: new THREE.Color(0x5f5b56),
  snow: new THREE.Color(0xeff3f6)
};

const tmpColor = new THREE.Color();
const tmpA = new THREE.Color();
const tmpB = new THREE.Color();

// The island never changes between the title screen and a match. Caching its
// 90,000-vertex mesh and its maps avoids rebuilding them on every scene swap.
let cachedTerrain = null;

export function buildTerrain() {
  if (cachedTerrain) {
    const mesh = new THREE.Mesh(cachedTerrain.geometry, cachedTerrain.material);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.name = 'terrain';
    mesh.receiveShadow = true;
    return mesh;
  }

  const size = ISLAND.terrainSize;
  const seg = ISLAND.terrainSegments;

  const geometry = new THREE.PlaneGeometry(size, size, seg, seg);
  geometry.rotateX(-Math.PI / 2);

  const position = geometry.attributes.position;
  const count = position.count;

  for (let i = 0; i < count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    position.setY(i, heightAt(x, z));
  }

  geometry.computeVertexNormals();

  // Normals are available now, so slope-aware colouring costs a read instead of
  // four extra heightfield samples per vertex.
  const normal = geometry.attributes.normal;
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const h = position.getY(i);
    const slope = 1 - clamp(normal.getY(i), 0, 1);

    const biome = biomeAt(x, z, h, slope);
    const base = BIOME_COLORS[biome] ?? BIOME_COLORS.grass;
    tmpColor.copy(base);

    // Large patches of a second green, so the island reads as fields and
    // meadows rather than one flat wash of grass.
    const macro = fbm(x * 0.0042 + 7.3, z * 0.0042 - 2.1, 3);
    tmpA.copy(BIOME_COLORS.field);
    tmpB.copy(BIOME_COLORS.forest);
    tmpColor.lerp(macro > 0.52 ? tmpA : tmpB, Math.abs(macro - 0.52) * 1.1 * 0.55);

    // Steep ground shows rock through the grass.
    if (slope > 0.3 && h > 1.5) {
      tmpA.copy(slope > 0.62 ? BIOME_COLORS.cliff : BIOME_COLORS.rock);
      tmpColor.lerp(tmpA, smoothstep(0.3, 0.78, slope) * 0.85);
    }

    // Wet sand at the waterline, deep water shading below it.
    if (h < 3.6) {
      tmpColor.lerp(BIOME_COLORS.beach, smoothstep(3.6, 1.4, h) * 0.7);
    }
    if (h < 0) {
      const t = clamp(-h / 20, 0, 1);
      tmpColor.lerp(BIOME_COLORS.deepwater, t * 0.92);
    }

    // Altitude: alpine rock, then snow on the peaks.
    if (h > 68) {
      tmpColor.lerp(BIOME_COLORS.rock, smoothstep(68, 96, h) * 0.75);
    }
    if (h > 88) {
      tmpColor.lerp(BIOME_COLORS.snow, smoothstep(88, 116, h) * 0.95);
    }

    // A little per-vertex grain breaks up the interpolation across large faces.
    const grain = 0.94 + ((Math.sin(x * 0.71) * Math.cos(z * 0.63)) * 0.5 + 0.5) * 0.13;
    colors[i * 3] = tmpColor.r * grain;
    colors[i * 3 + 1] = tmpColor.g * grain;
    colors[i * 3 + 2] = tmpColor.b * grain;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();

  const surface = terrainSurface();
  const repeat = 160;
  surface.map.repeat.set(repeat, repeat);
  surface.normalMap.repeat.set(repeat, repeat);
  surface.roughnessMap.repeat.set(repeat, repeat);

  const material = new THREE.MeshStandardMaterial({
    map: surface.map,
    normalMap: surface.normalMap,
    roughnessMap: surface.roughnessMap,
    vertexColors: true,
    roughness: 1,
    metalness: 0.02,
    envMapIntensity: 0.22
  });
  material.normalScale = new THREE.Vector2(0.9, 0.9);

  // Both are shared by every scene in the session, so a teardown leaves them.
  geometry.userData.persistent = true;
  material.userData.persistent = true;
  cachedTerrain = { geometry, material };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  return mesh;
}

// --- Ocean -------------------------------------------------------------------

export function buildOcean() {
  const source = waterSurface();

  // One map is shared; the second is a clone with its own transform, so the two
  // wave trains cross each other instead of scrolling in lockstep.
  const normalMap = source.normalMap;
  normalMap.repeat.set(30, 30);
  const detailNormal = normalMap.clone();
  detailNormal.needsUpdate = true;
  detailNormal.repeat.set(9, 9);
  detailNormal.userData.persistent = true;

  const geometry = new THREE.PlaneGeometry(ISLAND.oceanSize, ISLAND.oceanSize, 1, 1);
  geometry.rotateX(-Math.PI / 2);

  const material = new THREE.MeshStandardMaterial({
    color: PALETTE.water,
    roughness: 0.18,
    metalness: 0.16,
    normalMap,
    normalScale: new THREE.Vector2(0.42, 0.42),
    envMapIntensity: 0.8
  });

  const ocean = new THREE.Mesh(geometry, material);
  ocean.position.y = 0;
  ocean.renderOrder = 1;
  ocean.name = 'ocean';

  // A second, translucent sheet of ripples: this is what gives the sea its
  // glitter, because the highlight now moves across two wave scales.
  const detailMaterial = new THREE.MeshStandardMaterial({
    color: 0x2f7f97,
    roughness: 0.06,
    metalness: 0.16,
    normalMap: detailNormal,
    normalScale: new THREE.Vector2(0.3, 0.3),
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    envMapIntensity: 1.7
  });
  const detail = new THREE.Mesh(geometry, detailMaterial);
  detail.position.y = 0.06;
  detail.renderOrder = 2;
  detail.name = 'ocean-detail';

  const group = new THREE.Group();
  group.add(ocean, detail);

  return { mesh: group, material, detailMaterial, normalMap, detailNormal, geometry };
}

/// The sea floor, so looking down through the water is not looking into the void.
export function buildSeaFloor() {
  const geometry = new THREE.PlaneGeometry(ISLAND.oceanSize, ISLAND.oceanSize, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshStandardMaterial({
    color: 0x14323d, roughness: 1, metalness: 0
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = -26;
  return mesh;
}

// --- Ground detail -----------------------------------------------------------

/// A tuft of tapered blades, three segments each so the wind can actually bend
/// them rather than shearing a flat quad.
function makeGrassTuftGeometry(blades = 6) {
  const positions = [];
  const normals = [];

  const push = (ax, ay, az, bx, by, bz, cx, cy, cz) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  };

  for (let b = 0; b < blades; b++) {
    const angle = (b / blades) * Math.PI * 2 + (b % 3) * 0.3;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const height = 0.3 + ((b * 37) % 11) / 40;
    const width = 0.028 + ((b * 19) % 5) / 160;
    const lean = 0.07 + ((b * 13) % 7) / 40;
    const segments = 2;

    for (let s = 0; s < segments; s++) {
      const t0 = s / segments;
      const t1 = (s + 1) / segments;
      const y0 = height * t0;
      const y1 = height * t1;
      const w0 = width * (1 - t0 * 0.85);
      const w1 = width * (1 - t1 * 0.85);
      const o0 = lean * t0 * t0;
      const o1 = lean * t1 * t1;

      const px0 = cos * o0;
      const pz0 = sin * o0;
      const px1 = cos * o1;
      const pz1 = sin * o1;

      const ax = px0 - sin * w0;
      const az = pz0 + cos * w0;
      const bx = px0 + sin * w0;
      const bz = pz0 - cos * w0;
      const cx = px1 - sin * w1;
      const cz = pz1 + cos * w1;
      const dx = px1 + sin * w1;
      const dz = pz1 - cos * w1;

      push(ax, y0, az, bx, y0, bz, cx, y1, cz);
      push(bx, y0, bz, dx, y1, dz, cx, y1, cz);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/// A fern: a rosette of narrow fronds, each with a lifted tip.
export function makeFernGeometry() {
  const positions = [];
  const normals = [];
  const push = (ax, ay, az, bx, by, bz, cx, cy, cz) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  };

  for (let f = 0; f < 7; f++) {
    const angle = (f / 7) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const length = 0.85 + (f % 3) * 0.16;
    const lift = 0.34 + (f % 2) * 0.2;
    const wide = 0.13;
    for (let s = 0; s < 2; s++) {
      const t0 = s / 2;
      const t1 = (s + 1) / 2;
      const r0 = length * t0;
      const r1 = length * t1;
      const y0 = lift * t0 * t0;
      const y1 = lift * t1 * t1;
      const w0 = wide * (1 - t0 * 0.7);
      const w1 = wide * (1 - t1 * 0.7);
      push(
        cos * r0 - sin * w0, y0, sin * r0 + cos * w0,
        cos * r0 + sin * w0, y0, sin * r0 - cos * w0,
        cos * r1, y1, sin * r1
      );
      push(
        cos * r0 + sin * w0, y0, sin * r0 - cos * w0,
        cos * r1 + sin * w1, y1, sin * r1 - cos * w1,
        cos * r1, y1, sin * r1
      );
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

// Ground-cover materials are made once and reused by every match: they are
// marked persistent, so a scene teardown would otherwise leak a copy per game.
let grassWindMaterial = null;
let fernWindMaterial = null;
let flowerWindMaterial = null;

/// A carpet of grass that follows the player.
///
/// Spreading the same number of tufts over the whole island leaves about one
/// per fifty square metres, which reads as a bare field. Concentrating them in
/// a 68-metre disc around the camera and re-seeding it when the player moves
/// gives a genuinely lush near field for the cost of one instanced mesh.
export function buildGroundCover(scene, random) {
  const bladeGeometry = makeGrassTuftGeometry();
  if (!grassWindMaterial) {
    grassWindMaterial = windMaterial({
      height: 0.55,
      amplitude: 0.05,
      speed: 1.35,
      vertexColors: false,
      roughness: 0.94,
      side: THREE.DoubleSide,
      color: 0xffffff
    });
  }
  const material = grassWindMaterial;

  const COUNT = 4200;
  const RADIUS = 62;
  const mesh = new THREE.InstancedMesh(bladeGeometry, material, COUNT);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const cover = { mesh, centerX: 0, centerZ: 0, radius: RADIUS, reposition };

  function reposition(cx, cz) {
    let placed = 0;
    let guard = 0;

    while (placed < COUNT && guard < COUNT * 4) {
      guard++;
      const a = random() * Math.PI * 2;
      const r = Math.sqrt(random()) * RADIUS;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      const h = heightAt(x, z);
      if (h < 1.2 || h > 96) continue;

      dummy.position.set(x, h, z);
      dummy.rotation.set(0, random() * Math.PI, 0);
      const s = 0.6 + random() * 0.5;
      dummy.scale.set(s, s * (0.85 + random() * 0.4), s);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);

      const tint = 0.8 + random() * 0.4;
      color.setRGB(0.14 * tint, 0.26 * tint, 0.07 * tint);
      mesh.setColorAt(placed, color);
      placed++;
    }

    mesh.count = placed;
    cover.centerX = cx;
    cover.centerZ = cz;
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.setUsage(THREE.StaticDrawUsage);
      mesh.instanceColor.needsUpdate = true;
    }
  }

  reposition(0, 0);
  scene.add(mesh);
  return cover;
}

/// Ferns in the shade and flower heads in the meadows: two more instanced
/// layers that make the ground read as vegetation instead of a texture.
export function buildUndergrowth(scene, random) {
  const fernGeo = makeFernGeometry();
  if (!fernWindMaterial) {
    fernWindMaterial = windMaterial({
      height: 1.0, amplitude: 0.1, speed: 1.15,
      vertexColors: false, roughness: 0.92, side: THREE.DoubleSide
    });
  }
  const ferns = new THREE.InstancedMesh(fernGeo, fernWindMaterial, 1400);
  ferns.frustumCulled = false;

  const flowerGeo = new THREE.ConeGeometry(0.075, 0.28, 5, 1, true);
  flowerGeo.translate(0, 0.4, 0);
  if (!flowerWindMaterial) {
    flowerWindMaterial = windMaterial({
      height: 0.6, amplitude: 0.07, speed: 1.5,
      vertexColors: false, roughness: 0.7, side: THREE.DoubleSide
    });
  }
  const flowers = new THREE.InstancedMesh(flowerGeo, flowerWindMaterial, 1100);
  flowers.frustumCulled = false;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let fernsPlaced = 0;
  let flowersPlaced = 0;
  let guard = 0;

  while ((fernsPlaced < 1400 || flowersPlaced < 1100) && guard < 30000) {
    guard++;
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(random()) * ISLAND.radius * 0.9;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = heightAt(x, z);
    if (h < 2 || h > 88) continue;

    const leafy = h < 46 && random() < 0.62;
    if (leafy && fernsPlaced < 1400) {
      dummy.position.set(x, h, z);
      dummy.rotation.set(0, random() * Math.PI * 2, 0);
      const s = 0.55 + random() * 0.5;
      dummy.scale.set(s, s * (0.8 + random() * 0.7), s);
      dummy.updateMatrix();
      ferns.setMatrixAt(fernsPlaced, dummy.matrix);
      color.setRGB(0.16 + random() * 0.08, 0.3 + random() * 0.1, 0.13);
      ferns.setColorAt(fernsPlaced, color);
      fernsPlaced++;
    } else if (flowersPlaced < 1100) {
      dummy.position.set(x, h, z);
      dummy.rotation.set(0, random() * Math.PI * 2, 0);
      const s = 0.8 + random() * 0.8;
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      flowers.setMatrixAt(flowersPlaced, dummy.matrix);
      const warm = random();
      color.setRGB(
        0.8 + warm * 0.2,
        0.55 + warm * 0.35,
        warm > 0.55 ? 0.35 : 0.72
      );
      flowers.setColorAt(flowersPlaced, color);
      flowersPlaced++;
    }
  }

  ferns.count = fernsPlaced;
  flowers.count = flowersPlaced;
  for (const mesh of [ferns, flowers]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    scene.add(mesh);
  }

  return { ferns, flowers };
}
