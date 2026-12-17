// Movement and collision, written by hand because there is no physics engine
// here and none can be added.
//
// The world is a heightfield plus a list of axis-aligned boxes. That is enough
// for an arcade battle royale: walk up hills, stand on roofs and piers, be
// stopped by walls, swim in the sea, and fall from the bus without sinking.

import * as THREE from 'three';
import { PHYSICS } from '../core/config.js';
import { heightAt } from '../world/heightfield.js';

const EPS = 0.0005;

/// A body: a capsule approximated by a cylinder of `radius` around the feet.
export class Body {
  constructor(x, y, z) {
    this.position = new THREE.Vector3(x, y, z);
    this.velocity = new THREE.Vector3();
    this.radius = PHYSICS.playerRadius;
    this.height = PHYSICS.playerHeight;
    this.onGround = false;
    this.groundY = y;
    this.inWater = false;
    this.waterDepth = 0;
    this.groundNormal = new THREE.Vector3(0, 1, 0);
    this.supportTag = 'terrain';
  }
}

// Scratch objects, allocated once. Allocating per frame stalls the renderer.
const tmpMin = new THREE.Vector3();
const tmpMax = new THREE.Vector3();

/// Resolve the body against every collider within reach.
///
/// A cheap broadphase first: the collider list is spatial-hashed on a 32-unit
/// grid when the world is built, so only a handful of boxes are tested.
export class CollisionWorld {
  constructor() {
    this.cellSize = 32;
    this.grid = new Map();
    this.dynamic = [];
  }

  add(box) {
    // A collider larger than a cell has to be registered in every cell it
    // touches, or a player walking along a long wall would find gaps in it.
    const cs = this.cellSize;
    const x0 = Math.floor(box.min.x / cs);
    const x1 = Math.floor(box.max.x / cs);
    const z0 = Math.floor(box.min.z / cs);
    const z1 = Math.floor(box.max.z / cs);

    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const key = `${ix},${iz}`;
        if (!this.grid.has(key)) this.grid.set(key, []);
        const list = this.grid.get(key);
        if (list[list.length - 1] !== box) list.push(box);
      }
    }
  }

  keyFor(x, z) {
    return `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`;
  }

  /// Colliders near a point, from its own cell and the eight around it.
  /// Deduplicated, because a long wall is registered in several cells and
  /// would otherwise be resolved twice.
  gather(x, z, out) {
    out.length = 0;
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const list = this.grid.get(`${cx + i},${cz + j}`);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          if (!out.includes(list[k])) out.push(list[k]);
        }
      }
    }
    // Dynamic pieces (player builds) are few enough to test directly.
    for (let i = 0; i < this.dynamic.length; i++) out.push(this.dynamic[i]);
    return out;
  }
}

const nearby = [];
const rayNearby = [];

/// One step of the controller. `wish` is the desired horizontal velocity and
/// `jump` a one-frame impulse flag.
export function stepBody(body, colliders, dt, wish, options = {}) {
  const gravity = options.gravity ?? PHYSICS.gravity;

  const resolved = colliders.gather(body.position.x, body.position.z, nearby);

  // --- Horizontal integration with swept axis separation -------------------
  const dx = wish.x * dt;
  const dz = wish.z * dt;

  if (dx !== 0) {
    body.position.x += dx;
    resolveAxis(body, resolved, 'x', dx > 0 ? 1 : -1);
  }
  if (dz !== 0) {
    body.position.z += dz;
    resolveAxis(body, resolved, 'z', dz > 0 ? 1 : -1);
  }

  // --- Vertical ------------------------------------------------------------
  body.velocity.y -= gravity * dt;
  if (body.velocity.y < -PHYSICS.terminalFall) body.velocity.y = -PHYSICS.terminalFall;
  body.position.y += body.velocity.y * dt;

  const wasOnGround = body.onGround;
  body.onGround = false;

  // Ground from the terrain, unless a box is higher.
  const terrainY = heightAt(body.position.x, body.position.z);
  let supportY = terrainY;
  body.supportTag = 'terrain';

  // Standing on a box: find the highest top under the capsule that the body is
  // now at or below.
  const feet = body.position.y;
  for (let i = 0; i < resolved.length; i++) {
    const b = resolved[i];
    if (body.position.x + body.radius < b.min.x || body.position.x - body.radius > b.max.x) continue;
    if (body.position.z + body.radius < b.min.z || body.position.z - body.radius > b.max.z) continue;
    const top = b.max.y;
    if (top <= feet + PHYSICS.stepHeight && top > supportY) {
      supportY = top;
      body.supportTag = b.tag;
    }
  }

  if (body.position.y <= supportY + EPS) {
    body.position.y = supportY;
    if (!wasOnGround && body.velocity.y < -22) {
      options.onHardLand?.(-body.velocity.y);
    }
    body.velocity.y = 0;
    body.onGround = true;
    body.groundY = supportY;
  }

  // --- Head bump against box undersides -----------------------------------
  const headY = body.position.y + body.height;
  for (let i = 0; i < resolved.length; i++) {
    const b = resolved[i];
    if (body.position.x + body.radius * 0.8 < b.min.x || body.position.x - body.radius * 0.8 > b.max.x) continue;
    if (body.position.z + body.radius * 0.8 < b.min.z || body.position.z - body.radius * 0.8 > b.max.z) continue;
    if (headY > b.min.y && body.position.y < b.min.y && headY - body.velocity.y * dt <= b.min.y + 0.1) {
      body.position.y = b.min.y - body.height;
      if (body.velocity.y > 0) body.velocity.y = 0;
    }
  }

  // --- Water ---------------------------------------------------------------
  const waterSurface = 0;
  body.inWater = supportY < waterSurface - 0.15 && body.position.y < waterSurface + 0.2;
  body.waterDepth = Math.max(0, waterSurface - supportY);
  if (body.position.y < waterSurface) {
    // Buoyancy: the body floats with its shoulders at the waterline.
    const submerged = Math.min(1, (waterSurface - body.position.y) / body.height);
    body.velocity.y += 30 * submerged * dt;
    body.velocity.y *= 1 - 2.6 * dt * submerged;
    if (body.position.y < waterSurface - body.height * 0.82) {
      body.position.y = waterSurface - body.height * 0.82;
      body.velocity.y = Math.max(0, body.velocity.y);
      body.onGround = true;
      body.swimming = true;
    } else {
      body.swimming = submerged > 0.55;
    }
  } else {
    body.swimming = false;
  }

  // Keep everybody inside the map.
  const limit = 2600;
  body.position.x = Math.max(-limit, Math.min(limit, body.position.x));
  body.position.z = Math.max(-limit, Math.min(limit, body.position.z));

  return body;
}

/// Push the body out of any box it now overlaps along one horizontal axis.
function resolveAxis(body, boxes, axis, direction) {
  const r = body.radius;
  const halfH = body.height;
  const px = body.position.x;
  const pz = body.position.z;
  const py = body.position.y;

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];

    // Only boxes the body's feet-to-head span overlaps vertically matter, and
    // a box lower than a step is walked over rather than into.
    if (b.max.y <= py + PHYSICS.stepHeight) continue;
    if (b.min.y >= py + halfH) continue;

    if (px + r <= b.min.x || px - r >= b.max.x) continue;
    if (pz + r <= b.min.z || pz - r >= b.max.z) continue;

    if (axis === 'x') {
      if (direction > 0) {
        body.position.x = b.min.x - r;
      } else {
        body.position.x = b.max.x + r;
      }
      body.velocity.x = 0;
    } else {
      if (direction > 0) {
        body.position.z = b.min.z - r;
      } else {
        body.position.z = b.max.z + r;
      }
      body.velocity.z = 0;
    }
  }
}

/// Ray against the world: terrain, boxes and the sea. Returns the nearest hit
/// distance along `dir`, or `maxDist` when nothing is in the way.
export function raycastWorld(origin, dir, maxDist, collision, ignoreWater = true) {
  let best = maxDist;
  let hitTag = null;

  // Terrain: march along the ray and refine the crossing.
  const steps = 46;
  let prevDiff = origin.y - heightAt(origin.x, origin.z);
  for (let i = 1; i <= steps; i++) {
    const t = (i / steps) * maxDist;
    if (t >= best) break;
    const x = origin.x + dir.x * t;
    const y = origin.y + dir.y * t;
    const z = origin.z + dir.z * t;
    const diff = y - heightAt(x, z);
    if (diff <= 0 && prevDiff > 0) {
      // Bisect the crossing for a tighter hit.
      let lo = (i - 1) / steps;
      let hi = i / steps;
      for (let k = 0; k < 6; k++) {
        const mid = (lo + hi) / 2;
        const mt = mid * maxDist;
        const my = origin.y + dir.y * mt;
        if (my - heightAt(origin.x + dir.x * mt, origin.z + dir.z * mt) > 0) lo = mid;
        else hi = mid;
      }
      best = hi * maxDist;
      hitTag = 'terrain';
      break;
    }
    prevDiff = diff;
  }

  // Boxes, from the collision grid around the ray's midpoint.
  if (collision) {
    const midX = origin.x + dir.x * best * 0.5;
    const midZ = origin.z + dir.z * best * 0.5;
    // A separate scratch list: the camera's ray runs inside the same frame as
    // the player's step, and sharing one array would corrupt the step.
    collision.gather(midX, midZ, rayNearby);
    for (let i = 0; i < rayNearby.length; i++) {
      const t = rayBox(origin, dir, rayNearby[i], best);
      if (t !== null && t < best) {
        best = t;
        hitTag = rayNearby[i].tag;
      }
    }
  }

  if (!ignoreWater && origin.y + dir.y * best < 0) {
    const t = -origin.y / dir.y;
    if (t > 0 && t < best) {
      best = t;
      hitTag = 'water';
    }
  }

  return { distance: best, tag: hitTag };
}

/// Slab test. Returns the entry distance, or null.
function rayBox(origin, dir, box, maxDist) {
  let tmin = 0;
  let tmax = maxDist;

  for (const axis of ['x', 'y', 'z']) {
    const o = origin[axis];
    const d = dir[axis];
    const lo = box.min[axis];
    const hi = box.max[axis];

    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return null;
    } else {
      let t1 = (lo - o) / d;
      let t2 = (hi - o) / d;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}
