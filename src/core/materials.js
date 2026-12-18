// The shared look: palette, materials, sky, clouds and the sun rig.
//
// Materials are created once and reused everywhere. A new MeshStandardMaterial
// per building is a new shader compile and a new draw call; a shared one lets
// the renderer batch and keeps the phone's frame budget intact.
//
// Every surface now carries a generated normal and roughness map, so the light
// rolls across concrete, cloth and bark instead of sliding over flat colour.

import * as THREE from 'three';
import {
  skyTexture, sunTexture, cloudTexture, propSurface, barkSurface, fabricSurface
} from '../world/textures.js';

export const PALETTE = {
  skyTop: 0x1b3f6e,
  skyHorizon: 0xbcd2e0,
  sun: 0xfff2dc,
  sunTint: 0xffd9a8,
  fog: 0xa9c2d4,
  water: 0x0d4459,
  waterDeep: 0x06222e,
  concrete: 0x9d9c95,
  concreteDark: 0x6f6f6a,
  asphalt: 0x3a3d42,
  steel: 0x8f9aa4,
  steelDark: 0x4c545d,
  rust: 0x9c5636,
  glass: 0x7fa9c4,
  glassDark: 0x2b3f4c,
  sand: 0xd8c69b,
  grass: 0x5f7d43,
  grassDry: 0x8a905a,
  forest: 0x33522f,
  rock: 0x7a7570,
  snow: 0xeef2f5,
  wood: 0x8a6039,
  roofRed: 0x8c4236,
  roofSlate: 0x3f4a55,
  plaza: 0x8f8b82,
  warn: 0xf6c445,
  storm: 0x8b4fd6
};

const cache = new Map();

/// A cached MeshStandardMaterial. `key` must be unique per distinct look.
export function mat(key, options) {
  if (cache.has(key)) return cache.get(key);
  const m = new THREE.MeshStandardMaterial(options);
  cache.set(key, m);
  return m;
}

/// Emissive material cache, for lights, beacons and holograms.
export function glowMat(key, hex, intensity = 1.6) {
  return mat(key, {
    color: hex,
    emissive: new THREE.Color(hex),
    emissiveIntensity: intensity,
    roughness: 0.4,
    metalness: 0
  });
}

const propMaps = () => propSurface();

export const MATS = {
  get concrete() {
    const s = propMaps();
    return mat('concrete', {
      color: PALETTE.concrete, roughness: 0.92, metalness: 0.02,
      normalMap: s.normalMap, roughnessMap: s.roughnessMap,
      normalScale: new THREE.Vector2(0.7, 0.7)
    });
  },
  get concreteDark() {
    const s = propMaps();
    return mat('concreteDark', {
      color: PALETTE.concreteDark, roughness: 0.95,
      normalMap: s.normalMap, roughnessMap: s.roughnessMap
    });
  },
  get asphalt() {
    const s = propMaps();
    return mat('asphalt', {
      color: PALETTE.asphalt, roughness: 0.88, metalness: 0.04,
      normalMap: s.normalMap, roughnessMap: s.roughnessMap,
      normalScale: new THREE.Vector2(1.2, 1.2)
    });
  },
  get steel() {
    const s = propMaps();
    return mat('steel', {
      color: PALETTE.steel, roughness: 0.42, metalness: 0.78,
      normalMap: s.normalMap, normalScale: new THREE.Vector2(0.5, 0.5),
      envMapIntensity: 1.1
    });
  },
  get steelDark() {
    const s = propMaps();
    return mat('steelDark', {
      color: PALETTE.steelDark, roughness: 0.5, metalness: 0.7,
      normalMap: s.normalMap, envMapIntensity: 1.0
    });
  },
  get rust() { return mat('rust', { color: PALETTE.rust, roughness: 0.86, metalness: 0.24 }); },
  get glass() {
    return mat('glass', {
      color: PALETTE.glass, roughness: 0.06, metalness: 0.45,
      transparent: true, opacity: 0.5, envMapIntensity: 1.6
    });
  },
  get glassDark() {
    return mat('glassDark', {
      color: PALETTE.glassDark, roughness: 0.1, metalness: 0.6,
      transparent: true, opacity: 0.88, envMapIntensity: 1.4
    });
  },
  get wood() {
    const s = barkSurface();
    return mat('wood', {
      color: PALETTE.wood, roughness: 0.9,
      normalMap: s.normalMap, normalScale: new THREE.Vector2(1.1, 1.1)
    });
  },
  get woodDark() { return mat('woodDark', { color: 0x5d4326, roughness: 0.92 }); },
  get roofRed() { return mat('roofRed', { color: PALETTE.roofRed, roughness: 0.78 }); },
  get roofSlate() {
    return mat('roofSlate', { color: PALETTE.roofSlate, roughness: 0.62, metalness: 0.3 });
  },
  get plaza() {
    const s = propMaps();
    return mat('plaza', {
      color: PALETTE.plaza, roughness: 0.88,
      normalMap: s.normalMap, roughnessMap: s.roughnessMap
    });
  },
  get sand() { return mat('sand', { color: PALETTE.sand, roughness: 0.96 }); },
  get rock() { return mat('rock', { color: PALETTE.rock, roughness: 0.95 }); },
  get snow() { return mat('snow', { color: PALETTE.snow, roughness: 0.78 }); },
  get warn() { return mat('warn', { color: PALETTE.warn, roughness: 0.55, metalness: 0.2 }); },
  get white() { return mat('white', { color: 0xe8ebee, roughness: 0.7 }); },
  get bark() {
    const s = barkSurface();
    return mat('bark', {
      color: 0x4a3524, roughness: 0.95,
      normalMap: s.normalMap, normalScale: new THREE.Vector2(1.4, 1.4)
    });
  },
  get foliage() { return mat('foliage', { color: 0x2f4f30, roughness: 0.88 }); },
  get foliageLight() { return mat('foliageLight', { color: 0x4c7040, roughness: 0.86 }); },
  get verdigris() { return mat('verdigris', { color: 0x4f7d70, roughness: 0.55, metalness: 0.4 }); },
  get cloth() {
    const s = fabricSurface();
    return mat('cloth', {
      color: 0xffffff, roughness: 0.8, metalness: 0.02,
      normalMap: s.normalMap, roughnessMap: s.roughnessMap,
      normalScale: new THREE.Vector2(0.5, 0.5)
    });
  }
};

/// Everything disposable the material library made, so a scene can free it.
export function disposeMaterialCache() {
  for (const m of cache.values()) m.dispose();
  cache.clear();
}

// --- Sky ---------------------------------------------------------------------

/// A gradient sky dome with a sun billboard and a readable horizon.
///
/// Returns { mesh, texture }: the dome carries the environment map that gives
/// every metal and glass surface its reflection.
export function makeSkyDome(sunDir = new THREE.Vector3(0.55, 0.62, 0.55)) {
  const texture = skyTexture();

  const skyGeo = new THREE.SphereGeometry(3000, 48, 28);
  const skyMat = new THREE.MeshBasicMaterial({
    map: texture, side: THREE.BackSide, fog: false, depthWrite: false
  });
  // The skybox is the authored image, not a lit surface: tone mapping it would
  // lift the blue to a washed-out grey and flatten the whole horizon.
  skyMat.toneMapped = false;
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = -1;
  sky.frustumCulled = false;

  // The sun is its own billboard, so it lines up with the directional light's
  // direction instead of being painted into the dome at a guessed longitude.
  const sunMat = new THREE.SpriteMaterial({
    map: sunTexture(),
    color: 0xfff3da,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false
  });
  const sunSprite = new THREE.Sprite(sunMat);
  const dir = sunDir.clone().normalize();
  sunSprite.position.copy(dir.multiplyScalar(2700));
  sunSprite.scale.setScalar(520);
  sunSprite.renderOrder = -1;
  sunMat.toneMapped = false;
  sky.add(sunSprite);

  return { mesh: sky, texture, sunSprite };
}

// --- Clouds ------------------------------------------------------------------

/// A drifting layer of billboarded cumulus, high above the island.
export function makeCloudLayer(count = 26) {
  const group = new THREE.Group();
  group.name = 'clouds';
  const texture = cloudTexture();

  for (let i = 0; i < count; i++) {
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity: 0.26 + Math.random() * 0.22,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
      color: 0xffffff
    });
    const size = 260 + Math.random() * 420;
    const cloud = new THREE.Mesh(new THREE.PlaneGeometry(size, size * 0.55), material);
    const angle = Math.random() * Math.PI * 2;
    const radius = 260 + Math.random() * 1500;
    cloud.position.set(
      Math.cos(angle) * radius,
      200 + Math.random() * 220,
      Math.sin(angle) * radius
    );
    cloud.renderOrder = -1;
    group.add(cloud);
  }

  group.userData.update = (camera, elapsed) => {
    for (let i = 0; i < group.children.length; i++) {
      const cloud = group.children[i];
      cloud.rotation.y = Math.atan2(
        camera.position.x - cloud.position.x,
        camera.position.z - cloud.position.z
      );
      // A slow drift, wrapped so the layer never runs out.
      cloud.position.x += Math.sin(elapsed * 0.02 + i) * 0.01;
    }
  };

  return group;
}

// --- Light -------------------------------------------------------------------

/// Sun, sky bounce and a rim light, with a shadow map that follows the action.
///
/// Three lights is the whole budget for a phone in a web view; the shadows are
/// one 1024 map focused on a 90-metre box around the player rather than the
/// whole island, which is what makes them affordable.
export function makeLightRig(scene, sunDir = new THREE.Vector3(0.55, 0.62, 0.55), options = {}) {
  const hemi = new THREE.HemisphereLight(0xbcd8ee, 0x5a5340, 0.95);
  scene.add(hemi);

  const direction = sunDir.clone().normalize();

  const sun = new THREE.DirectionalLight(PALETTE.sun, 4.3);
  sun.position.copy(direction).multiplyScalar(240);
  sun.castShadow = options.shadows !== false;
  sun.shadow.mapSize.set(options.shadowMapSize ?? 1024, options.shadowMapSize ?? 1024);
  const extent = options.shadowExtent ?? 62;
  sun.shadow.camera.left = -extent;
  sun.shadow.camera.right = extent;
  sun.shadow.camera.top = extent;
  sun.shadow.camera.bottom = -extent;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 320;
  sun.shadow.bias = -0.0012;
  sun.shadow.normalBias = 0.045;
  sun.shadow.radius = 2;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);

  // A cold fill from the opposite side reads as sky bounce and keeps the
  // shadowed faces from going black without a second shadow-casting light.
  const fill = new THREE.DirectionalLight(0x9fc7ea, 0.34);
  fill.position.copy(direction).multiplyScalar(-200).setY(150);
  scene.add(fill);

  // A low warm bounce off the ground, which lifts the undersides of foliage and
  // the characters' faces on the shadow side.
  const bounce = new THREE.DirectionalLight(0xe9c79a, 0.22);
  bounce.position.set(-direction.x * 120, -60, -direction.z * 120);
  scene.add(bounce);

  return { sun, hemi, fill, bounce, direction, focus: new THREE.Vector3() };
}

/// Moves the shadow frustum with the action so a 1024 map stays sharp.
export function focusSun(rig, x, y, z) {
  if (!rig || !rig.sun) return;
  rig.focus.set(x, y, z);
  rig.sun.target.position.set(x, y, z);
  // Keep the light at a fixed distance from its target: direction stays the
  // same, but the shadow camera stays centred on the player.
  rig.sun.position.set(
    x + rig.direction.x * 160,
    y + rig.direction.y * 160,
    z + rig.direction.z * 160
  );
  rig.sun.target.updateMatrixWorld();
  rig.sun.updateMatrixWorld();
}
