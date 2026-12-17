// The shared look: palette, materials, sky and light rig.
//
// Materials are created once and reused everywhere. A new MeshStandardMaterial
// per building is a new shader compile and a new draw call; a shared one lets
// the renderer batch and keeps the phone's frame budget intact.

import * as THREE from 'three';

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

export const MATS = {
  get concrete() { return mat('concrete', { color: PALETTE.concrete, roughness: 0.92, metalness: 0.02 }); },
  get concreteDark() { return mat('concreteDark', { color: PALETTE.concreteDark, roughness: 0.95 }); },
  get asphalt() { return mat('asphalt', { color: PALETTE.asphalt, roughness: 0.88, metalness: 0.04 }); },
  get steel() { return mat('steel', { color: PALETTE.steel, roughness: 0.48, metalness: 0.72 }); },
  get steelDark() { return mat('steelDark', { color: PALETTE.steelDark, roughness: 0.55, metalness: 0.66 }); },
  get rust() { return mat('rust', { color: PALETTE.rust, roughness: 0.86, metalness: 0.24 }); },
  get glass() {
    return mat('glass', {
      color: PALETTE.glass, roughness: 0.08, metalness: 0.35,
      transparent: true, opacity: 0.55
    });
  },
  get glassDark() {
    return mat('glassDark', {
      color: PALETTE.glassDark, roughness: 0.14, metalness: 0.5,
      transparent: true, opacity: 0.82
    });
  },
  get wood() { return mat('wood', { color: PALETTE.wood, roughness: 0.9 }); },
  get woodDark() { return mat('woodDark', { color: 0x5d4326, roughness: 0.92 }); },
  get roofRed() { return mat('roofRed', { color: PALETTE.roofRed, roughness: 0.78 }); },
  get roofSlate() { return mat('roofSlate', { color: PALETTE.roofSlate, roughness: 0.7, metalness: 0.2 }); },
  get plaza() { return mat('plaza', { color: PALETTE.plaza, roughness: 0.9 }); },
  get sand() { return mat('sand', { color: PALETTE.sand, roughness: 0.96 }); },
  get rock() { return mat('rock', { color: PALETTE.rock, roughness: 0.95 }); },
  get snow() { return mat('snow', { color: PALETTE.snow, roughness: 0.82 }); },
  get warn() { return mat('warn', { color: PALETTE.warn, roughness: 0.6, metalness: 0.15 }); },
  get white() { return mat('white', { color: 0xe8ebee, roughness: 0.7 }); },
  get bark() { return mat('bark', { color: 0x4a3524, roughness: 0.95 }); },
  get foliage() { return mat('foliage', { color: 0x2f4f30, roughness: 0.88 }); },
  get foliageLight() { return mat('foliageLight', { color: 0x4c7040, roughness: 0.86 }); },
  get verdigris() { return mat('verdigris', { color: 0x4f7d70, roughness: 0.6, metalness: 0.35 }); }
};

/// Everything disposable the material library made, so a scene can free it.
///
/// This is called when a scene tears down. Anything that has to survive a
/// scene change — the merge-parts prop material, for instance — must own its
/// own material rather than living in this cache.
export function disposeMaterialCache() {
  for (const m of cache.values()) m.dispose();
  cache.clear();
}

// A gradient sky dome with a sun disc, drawn once into a texture — no shader,
// no postprocessing, and it works on every device we target.
export function makeSkyDome() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#0d2547');
  grad.addColorStop(0.34, '#2f6ba3');
  grad.addColorStop(0.62, '#7fb2d4');
  grad.addColorStop(0.82, '#c8dbe4');
  grad.addColorStop(1.0, '#e6ecec');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Soft cloud bands high up, so the dome is not a flat wash.
  ctx.globalAlpha = 0.16;
  for (let i = 0; i < 26; i++) {
    const y = 40 + Math.random() * 230;
    const w = 120 + Math.random() * 320;
    const h = 8 + Math.random() * 26;
    const x = Math.random() * 512;
    const g = ctx.createRadialGradient(x, y, 0, x, y, w);
    g.addColorStop(0, 'rgba(255,255,255,0.85)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.mapping = THREE.EquirectangularReflectionMapping;

  const skyGeo = new THREE.SphereGeometry(3000, 32, 20);
  const skyMat = new THREE.MeshBasicMaterial({
    map: texture, side: THREE.BackSide, fog: false, depthWrite: false
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = -1;
  sky.frustumCulled = false;

  return { mesh: sky, texture };
}

/// The sun, sky bounce and a rim light. Three lights total, which is the whole
/// budget for a phone in a web view.
export function makeLightRig(scene, sunDir = new THREE.Vector3(0.55, 0.62, 0.55)) {
  const hemi = new THREE.HemisphereLight(0xbcd8ee, 0x5a5340, 1.35);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(PALETTE.sun, 3.4);
  sun.position.copy(sunDir).normalize().multiplyScalar(420);
  scene.add(sun);
  scene.add(sun.target);

  // A cold fill from the opposite side reads as sky bounce and keeps the
  // shadowed faces from going black without a second shadow-casting light.
  const fill = new THREE.DirectionalLight(0x9fc7ea, 0.55);
  fill.position.copy(sunDir).normalize().multiplyScalar(-320).setY(180);
  scene.add(fill);

  return { sun, hemi, fill };
}
