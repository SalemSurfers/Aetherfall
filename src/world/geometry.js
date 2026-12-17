// Geometry assembly without addons.
//
// Three has no built-in merge in the core build, and this project vendors no
// addons, so buildings, trees, weapons and characters are assembled here into a
// single vertex-coloured BufferGeometry. One geometry with baked colours means
// one material, one draw call, and instancing works.

import * as THREE from 'three';

const tmpMatrix = new THREE.Matrix4();
const tmpColor = new THREE.Color();

/// Merge `parts` (each { geometry, matrix?, color, opacity? }) into one
/// non-indexed BufferGeometry carrying a `color` attribute.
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

  let offset = 0;
  for (const { geo, part } of prepared) {
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const m = part.matrix ?? tmpMatrix.identity();

    // Normals need the inverse-transpose to survive non-uniform scaling.
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(m);
    tmpColor.set(part.color ?? 0xffffff);

    const v = new THREE.Vector3();
    const n = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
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

      colors[(offset + i) * 3] = tmpColor.r;
      colors[(offset + i) * 3 + 1] = tmpColor.g;
      colors[(offset + i) * 3 + 2] = tmpColor.b;
    }

    offset += pos.count;
    if (part.ownGeometry !== false && geo !== part.geometry) geo.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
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

let sharedPropMaterial = null;

/// The vertex-coloured material every merged prop uses. One instance for the
/// whole game: the material cache in materials.js is cleared between scenes,
/// so props must not depend on it.
export function propMaterial() {
  if (!sharedPropMaterial) {
    sharedPropMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.04
    });
    // Survives a scene teardown: every building and tree in the next match
    // shares this one material, and disposing it would render them all black.
    sharedPropMaterial.userData.persistent = true;
  }
  return sharedPropMaterial;
}
