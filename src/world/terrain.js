// The island mesh: one BufferGeometry with vertex colours, built from the same
// heightfield the physics reads.
//
// Vertex colours rather than textures: there are no image files in this project,
// and per-vertex biome tinting gives grass, sand, rock and snow their own colour
// across a 64k-vertex mesh with a single material and a single draw call.

import * as THREE from 'three';
import { ISLAND } from '../core/config.js';
import { PALETTE } from '../core/materials.js';
import { heightAt, biomeAt } from './heightfield.js';
import { smoothstep, clamp } from './noise.js';

const BIOME_COLORS = {
  deepwater: new THREE.Color(0x1b4152),
  shore: new THREE.Color(0xa9a184),
  beach: new THREE.Color(PALETTE.sand),
  grass: new THREE.Color(PALETTE.grass),
  field: new THREE.Color(PALETTE.grassDry),
  forest: new THREE.Color(PALETTE.forest),
  tropical: new THREE.Color(0x6d8a4c),
  rock: new THREE.Color(PALETTE.rock),
  cliff: new THREE.Color(0x635f5b),
  snow: new THREE.Color(PALETTE.snow)
};

const tmpColor = new THREE.Color();

// The island never changes between a match and the title screen, and building
// its 58,000 vertices means 58,000 heightfield evaluations. Caching the result
// turns a multi-second freeze on every scene change into a single build.
let cachedTerrain = null;

export function buildTerrain() {
  if (cachedTerrain) {
    const mesh = new THREE.Mesh(cachedTerrain.geometry, cachedTerrain.material);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.name = 'terrain';
    return mesh;
  }

  const size = ISLAND.terrainSize;
  const seg = ISLAND.terrainSegments;

  const geometry = new THREE.PlaneGeometry(size, size, seg, seg);
  geometry.rotateX(-Math.PI / 2);

  const position = geometry.attributes.position;
  const count = position.count;
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const h = heightAt(x, z);
    position.setY(i, h);

    const biome = biomeAt(x, z, h, 0);
    const base = BIOME_COLORS[biome] ?? BIOME_COLORS.grass;
    tmpColor.copy(base);

    // Underwater darkens with depth; high ground lightens with altitude.
    if (h < 0) {
      const t = clamp(-h / 18, 0, 1);
      tmpColor.lerp(BIOME_COLORS.deepwater, t * 0.85);
    } else if (h > 78) {
      tmpColor.lerp(BIOME_COLORS.snow, smoothstep(78, 112, h) * 0.9);
    }

    // Break up the flat wash with a little per-vertex grain.
    const grain = 0.94 + ((Math.sin(x * 0.71) * Math.cos(z * 0.63)) * 0.5 + 0.5) * 0.12;
    colors[i * 3] = tmpColor.r * grain;
    colors[i * 3 + 1] = tmpColor.g * grain;
    colors[i * 3 + 2] = tmpColor.b * grain;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0.02
  });

  // Both are shared by every scene in the session, so a teardown leaves them.
  geometry.userData.persistent = true;
  material.userData.persistent = true;
  cachedTerrain = { geometry, material };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.name = 'terrain';
  return mesh;
}

// --- Ocean -------------------------------------------------------------------

/// A procedural wave normal map, drawn into a canvas. Cheap, seamless enough at
/// this scale, and it gives the sea the sun glitter a flat colour never has.
function makeWaterNormalMap(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);

  const height = (u, v) => {
    // Sum a few sine waves on a torus so the map tiles.
    const a = Math.sin(u * Math.PI * 2 * 3 + v * Math.PI * 2 * 1) * 0.5;
    const b = Math.sin(u * Math.PI * 2 * 7 - v * Math.PI * 2 * 2) * 0.25;
    const c = Math.sin((u + v) * Math.PI * 2 * 5) * 0.18;
    const d = Math.sin((u - v) * Math.PI * 2 * 11) * 0.09;
    return a + b + c + d;
  };

  const eps = 1 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const dx = (height(u + eps, v) - height(u - eps, v)) / (2 * eps);
      const dy = (height(u, v + eps) - height(u, v - eps)) / (2 * eps);
      const strength = 0.012;
      const nx = -dx * strength;
      const ny = -dy * strength;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const i = (y * size + x) * 4;
      image.data[i] = ((nx / len) * 0.5 + 0.5) * 255;
      image.data[i + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      image.data[i + 2] = ((nz / len) * 0.5 + 0.5) * 255;
      image.data[i + 3] = 255;
    }
  }

  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(60, 60);
  texture.anisotropy = 4;
  return texture;
}

export function buildOcean() {
  const normalMap = makeWaterNormalMap(256);

  const geometry = new THREE.PlaneGeometry(ISLAND.oceanSize, ISLAND.oceanSize, 1, 1);
  geometry.rotateX(-Math.PI / 2);

  const material = new THREE.MeshStandardMaterial({
    color: PALETTE.water,
    roughness: 0.08,
    metalness: 0.42,
    normalMap,
    normalScale: new THREE.Vector2(0.42, 0.42),
    transparent: true,
    opacity: 0.9,
    envMapIntensity: 1.4
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = 0;
  mesh.renderOrder = 1;
  mesh.name = 'ocean';

  return { mesh, material, normalMap };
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

/// Grass tufts, drawn as a few thousand instanced crossed quads near the play
/// area. One draw call for the whole island's ground cover.
export function buildGroundCover(scene, random) {
  const bladeGeometry = new THREE.PlaneGeometry(1.1, 0.75);
  bladeGeometry.translate(0, 0.37, 0);

  const material = new THREE.MeshStandardMaterial({
    color: 0x6d8a45,
    roughness: 0.95,
    side: THREE.DoubleSide,
    transparent: true,
    alphaTest: 0.1,
    opacity: 1
  });

  const COUNT = 4200;
  const mesh = new THREE.InstancedMesh(bladeGeometry, material, COUNT);
  mesh.frustumCulled = false;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let placed = 0;
  let guard = 0;

  while (placed < COUNT && guard < COUNT * 6) {
    guard++;
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(random()) * ISLAND.radius * 0.86;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = heightAt(x, z);
    if (h < 2.2 || h > 86) continue;

    dummy.position.set(x, h, z);
    dummy.rotation.set(0, random() * Math.PI, 0);
    const s = 0.8 + random() * 1.4;
    dummy.scale.set(s, s * (0.7 + random() * 0.9), s);
    dummy.updateMatrix();
    mesh.setMatrixAt(placed, dummy.matrix);

    const tint = 0.72 + random() * 0.5;
    color.setRGB(0.42 * tint, 0.55 * tint, 0.28 * tint);
    mesh.setColorAt(placed, color);
    placed++;
  }

  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
  return mesh;
}
