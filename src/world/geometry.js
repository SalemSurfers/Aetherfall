// Geometry assembly without addons.
//
// Three has no built-in merge in the core build, and this project vendors no
// addons, so buildings, trees, weapons and characters are assembled here into a
// single vertex-coloured BufferGeometry. One geometry with baked colours means
// one material, one draw call, and instancing works.

import * as THREE from 'three';
import { propSurface } from './textures.js';

const tmpMatrix = new THREE.Matrix4();
const tmpColor = new THREE.Color();
const colorTop = new THREE.Color();
const colorBottom = new THREE.Color();

/// Merge `parts` (each { geometry, matrix?, color, gradient?, shade? }) into one
/// non-indexed BufferGeometry carrying a `color` attribute.
///
/// `gradient: [bottom, top]` interpolates the vertex colour up each part's own
/// bounding box. That is a cheap stand-in for ambient occlusion, and it is what
/// stops a canopy of identical spheres from reading as a flat silhouette.
export function mergeParts(parts) {
  let total = 0;
  const prepared = [];

  for (const part of parts) {
    let geo = part.geometry;
    if (geo.index) geo = geo.toNonIndexed();
    prepared.push({ geo, part });
    total += geo.attributes.position.count;
  }

  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const uvs = new Float32Array(total * 2);

  let offset = 0;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (const { geo, part } of prepared) {
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const uv = geo.attributes.uv;
    const m = part.matrix ?? tmpMatrix.identity();

    // Normals need the inverse-transpose to survive non-uniform scaling.
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(m);
    tmpColor.set(part.color ?? 0xffffff);
    const shade = part.shade ?? 1;

    let minY = 0;
    let height = 1;
    if (part.gradient) {
      geo.computeBoundingBox();
      minY = geo.boundingBox.min.y;
      height = Math.max(0.0001, geo.boundingBox.max.y - minY);
      colorBottom.set(part.gradient[0]);
      colorTop.set(part.gradient[1]);
    }

    for (let i = 0; i < pos.count; i++) {
      const localY = pos.getY(i);
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      positions[(offset + i) * 3] = v.x;
      positions[(offset + i) * 3 + 1] = v.y;
      positions[(offset + i) * 3 + 2] = v.z;

      if (nor) {
        n.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize();
      } else {
        n.set(0, 1, 0);
      }
      normals[(offset + i) * 3] = n.x;
      normals[(offset + i) * 3 + 1] = n.y;
      normals[(offset + i) * 3 + 2] = n.z;

      if (part.gradient) {
        const t = Math.min(1, Math.max(0, (localY - minY) / height));
        tmpColor.copy(colorBottom).lerp(colorTop, t);
        colors[(offset + i) * 3] = tmpColor.r * shade;
        colors[(offset + i) * 3 + 1] = tmpColor.g * shade;
        colors[(offset + i) * 3 + 2] = tmpColor.b * shade;
      } else {
        colors[(offset + i) * 3] = tmpColor.r * shade;
        colors[(offset + i) * 3 + 1] = tmpColor.g * shade;
        colors[(offset + i) * 3 + 2] = tmpColor.b * shade;
      }

      // UVs matter now that props and characters carry normal and roughness
      // maps: without them every vertex samples the same texel and the surface
      // detail vanishes.
      if (uv) {
        uvs[(offset + i) * 2] = uv.getX(i);
        uvs[(offset + i) * 2 + 1] = uv.getY(i);
      }
    }

    offset += pos.count;
    if (part.ownGeometry !== false && geo !== part.geometry) geo.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

/// Shorthand for a transformed box part.
export function box(w, h, d, x, y, z, color, rotY = 0) {
  const geometry = new THREE.BoxGeometry(w, h, d);
  const matrix = new THREE.Matrix4()
    .makeRotationY(rotY)
    .setPosition(x, y, z);
  return { geometry, matrix, color };
}

export function cylinder(rTop, rBottom, h, seg, x, y, z, color, rotY = 0) {
  const geometry = new THREE.CylinderGeometry(rTop, rBottom, h, seg);
  const matrix = new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z);
  return { geometry, matrix, color };
}

export function cone(r, h, seg, x, y, z, color, rotY = 0) {
  const geometry = new THREE.ConeGeometry(r, h, seg);
  const matrix = new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z);
  return { geometry, matrix, color };
}

export function sphere(r, seg, x, y, z, color, sx = 1, sy = 1, sz = 1) {
  const geometry = new THREE.SphereGeometry(r, seg, Math.max(4, seg >> 1));
  const matrix = new THREE.Matrix4()
    .makeScale(sx, sy, sz)
    .setPosition(x, y, z);
  return { geometry, matrix, color };
}

/// Displaces every vertex of a geometry by deterministic noise, then recomputes
/// the normals. The quickest way to turn a primitive into an organic shape.
export function jitterGeometry(geometry, amount = 0.2, seed = 1) {
  const pos = geometry.attributes.position;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const hash = (x, y, z) => {
      const value = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 43.3) * 43758.5453;
      return (value - Math.floor(value)) * 2 - 1;
    };
    const len = Math.max(0.0001, v.length());
    const nx = v.x / len;
    const ny = v.y / len;
    const nz = v.z / len;
    const offset = hash(v.x, v.y, v.z) * amount;
    pos.setXYZ(i, v.x + nx * offset, v.y + ny * offset, v.z + nz * offset);
  }

  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

let sharedPropMaterial = null;

/// The vertex-coloured material every merged prop uses. One instance for the
/// whole game: the material cache in materials.js is cleared between scenes,
/// so props must not depend on it.
export function propMaterial() {
  if (!sharedPropMaterial) {
    const surface = propSurface();
    sharedPropMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.06,
      map: surface.map,
      normalMap: surface.normalMap,
      roughnessMap: surface.roughnessMap,
      envMapIntensity: 0.3
    });
    sharedPropMaterial.normalScale = new THREE.Vector2(0.35, 0.35);
    // The surface map is a fine grain meant to sit on every surface, so it is
    // sampled at a small repeat instead of stretching once over each building.
    surface.map.repeat.set(2, 2);
    surface.normalMap.repeat.set(2, 2);
    surface.roughnessMap.repeat.set(2, 2);
    // Survives a scene teardown: every building and tree in the next match
    // shares this one material, and disposing it would render them all black.
    sharedPropMaterial.userData.persistent = true;
  }
  return sharedPropMaterial;
}
