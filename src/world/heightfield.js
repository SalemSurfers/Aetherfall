// The island's shape, as pure math.
//
// Everything that stands on the ground — the player, the bots, trees, loot,
// buildings — asks this module where the ground is. The mesh in terrain.js is
// built from the same function, so what you see is exactly what you walk on.

import { ISLAND, MOUNTAINS, POIS } from '../core/config.js';
import { fbm, ridge, noise2, clamp, lerp, smoothstep } from './noise.js';

const R = ISLAND.radius;

// Small precomputed list so the hot path does not rebuild objects.
const MOUNTAIN_POINTS = MOUNTAINS.map((m) => ({ ...m, invR: 1 / m.r }));

function baseHeight(x, z) {
  const d = Math.hypot(x, z);

  // Rolling countryside, a touch higher inland than at the shore.
  let h = (fbm(x * 0.0026 + 11.3, z * 0.0026 - 4.7, 4) - 0.42) * 74;
  h += 11;

  // Long ridges give the island a spine to orient yourself by.
  h += (ridge(x * 0.0018 - 3.1, z * 0.0018 + 8.6, 3) - 0.35) * 26;

  // Mountains.
  for (let i = 0; i < MOUNTAIN_POINTS.length; i++) {
    const m = MOUNTAIN_POINTS[i];
    const md = Math.hypot(x - m.x, z - m.z) * m.invR;
    if (md < 1) {
      const t = 1 - md;
      const shape = t * t * (3 - 2 * t);
      const crest = 0.55 + ridge(x * 0.009 + i * 7, z * 0.009 - i * 3, 3) * 0.75;
      h += m.h * shape * crest;
    }
  }

  // Coastal falloff: the land sinks under the sea past the shoreline. The two
  // steps give a shallow sand shelf then a steeper drop, so the beach reads as
  // a beach and the horizon is still deep water.
  const shelf = smoothstep(R * 0.84, R * 0.97, d);
  h = lerp(h, 1.2, shelf * 0.88);
  const drop = smoothstep(R * 0.95, R * 1.16, d);
  h = lerp(h, -20, drop);

  return h;
}
function applyPoints(x, z, h) {
  for (let i = 0; i < POIS.length; i++) {
    const p = POIS[i];
    if (p.type === 'peak') continue;

    const d = Math.hypot(x - p.x, z - p.z);
    const blend = 1 - smoothstep(p.flat, p.flat + 58, d);
    if (blend <= 0) continue;

    // Flatten the site to its plateau height.
    const target = p.height;
    const flattened = lerp(h, target, blend * blend);

    // Carve the research facility's sunken plaza.
    if (p.dig) {
      const dig = 1 - smoothstep(p.dig.radius, p.dig.radius + 14, d);
      h = lerp(flattened, target - p.dig.depth, dig);
      continue;
    }

    h = flattened;
  }
  return h;
}

/// Ground height at a world position. Negative means under the sea.
export function heightAt(x, z) {
  return applyPoints(x, z, baseHeight(x, z));
}

/// Slope in 0..1 (0 flat, 1 vertical), sampled with a 2-unit step.
export function slopeAt(x, z, step = 2) {
  const hL = heightAt(x - step, z);
  const hR = heightAt(x + step, z);
  const hD = heightAt(x, z - step);
  const hU = heightAt(x, z + step);
  const dx = (hR - hL) / (2 * step);
  const dz = (hU - hD) / (2 * step);
  return Math.min(1, Math.hypot(dx, dz));
}

/// Surface normal, cheap enough for per-frame use on a single actor.
export function normalAt(x, z, out, step = 1.5) {
  const hL = heightAt(x - step, z);
  const hR = heightAt(x + step, z);
  const hD = heightAt(x, z - step);
  const hU = heightAt(x, z + step);
  out.set(hL - hR, 2 * step, hD - hU).normalize();
  return out;
}

/// True when a spot is dry land gentle enough to build on.
export function isBuildable(x, z, minHeight = 1.1, maxSlope = 0.42) {
  return heightAt(x, z) > minHeight && slopeAt(x, z) < maxSlope;
}

/// Rough biome key used for ground colour and prop scattering.
export function biomeAt(x, z, h = heightAt(x, z), slope = slopeAt(x, z)) {
  const d = Math.hypot(x, z);
  if (h < 0.9) return d > R * 0.95 ? 'deepwater' : 'shore';
  if (h < 3.2 && d > R * 0.6) return 'beach';
  if (h > 104) return 'snow';
  if (slope > 0.55) return 'cliff';
  if (h > 74) return 'rock';
  if (x < -250 && h < 12 && z < -110) return 'field';
  if (x > 180 && z > 150 && h < 10) return 'tropical';
  if (x > 190 && z < -20) return 'forest';
  return 'grass';
}

/// Picks a random dry point inside the island, avoiding the sea and cliffs.
export function randomLandPoint(random, minHeight = 2.4, maxRadius = R * 0.9) {
  for (let tries = 0; tries < 40; tries++) {
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(random()) * maxRadius;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = heightAt(x, z);
    if (h > minHeight && slopeAt(x, z) < 0.5) return { x, z, y: h };
  }
  return { x: 0, z: 0, y: heightAt(0, 0) };
}

/// The island's visual contour in the XZ plane, for the minimap.
export function islandRadiusAtAngle(angle, samples = 96) {
  const dirX = Math.cos(angle);
  const dirZ = Math.sin(angle);
  let last = 0;
  for (let i = 1; i <= samples; i++) {
    const t = (i / samples) * R * 1.12;
    const h = heightAt(dirX * t, dirZ * t);
    if (h > 0.4) last = t;
  }
  return last;
}

export { clamp, lerp, smoothstep, noise2 };
