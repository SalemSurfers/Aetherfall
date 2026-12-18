// Procedurally generated surface maps.
//
// The game ships no image files, so every albedo, normal and roughness map is
// painted into a canvas at startup and cached for the session. Everything here
// is tileable: the noise wraps on the cell grid, so a normal map repeated
// across 1.7 km of terrain still has no visible seam.
//
// One entry per surface family — terrain, props, cloth, bark, water — rather
// than per object, so the whole island shares a handful of GPU textures.

import * as THREE from 'three';

const cache = new Map();

/// Seamless value noise on a `cells` x `cells` lattice.
function periodicNoise(u, v, cells, seed) {
  const x = u * cells;
  const y = v * cells;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const wrap = (n) => (n % cells + cells) % cells;
  const hash = (ix, iy) => {
    const value = Math.sin((ix + seed * 0.17) * 127.1 + (iy + seed * 0.31) * 311.7) * 43758.5453;
    return (value - Math.floor(value)) * 2 - 1;
  };
  const a = hash(wrap(x0), wrap(y0));
  const b = hash(wrap(x0 + 1), wrap(y0));
  const c = hash(wrap(x0), wrap(y0 + 1));
  const d = hash(wrap(x0 + 1), wrap(y0 + 1));
  const top = a + (b - a) * sx;
  const bottom = c + (d - c) * sx;
  return top + (bottom - top) * sy;
}

/// Tileable fractal height field in 0..1.
function heightField(size, { cells = 8, octaves = 4, seed = 1, contrast = 1, weave = 0 } = {}) {
  const data = new Float32Array(size * size);
  let weight = 0;

  for (let o = 0; o < octaves; o++) {
    const lattice = cells * (1 << o);
    const amp = 1 / (1 << o);
    weight += amp;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        data[y * size + x] += periodicNoise(x / size, v, lattice, seed + o * 31) * amp;
      }
    }
  }

  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < data.length; i++) {
    data[i] /= weight;
    if (weave > 0) {
      const x = i % size;
      const y = (i / size) | 0;
      data[i] += Math.sin((x / size) * Math.PI * 2 * weave)
        * Math.sin((y / size) * Math.PI * 2 * weave) * 0.18;
    }
    if (data[i] < lo) lo = data[i];
    if (data[i] > hi) hi = data[i];
  }

  const span = Math.max(1e-5, hi - lo);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.min(1, Math.max(0, ((data[i] - lo) / span - 0.5) * contrast + 0.5));
  }
  return data;
}

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function linear(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function sampleStops(stops, t, out) {
  let a = stops[0];
  let b = stops[stops.length - 1];
  for (let i = 0; i < stops.length - 1; i++) {
    if (t >= stops[i][0] && t <= stops[i + 1][0]) {
      a = stops[i];
      b = stops[i + 1];
      break;
    }
  }
  const span = Math.max(1e-5, b[0] - a[0]);
  const k = Math.min(1, Math.max(0, (t - a[0]) / span));
  const ca = linear(a[1]);
  const cb = linear(b[1]);
  out[0] = ca[0] + (cb[0] - ca[0]) * k;
  out[1] = ca[1] + (cb[1] - ca[1]) * k;
  out[2] = ca[2] + (cb[2] - ca[2]) * k;
}

/// Fine per-pixel grain, deterministic so the maps look identical every load.
function grain(x, y, size) {
  const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return (n - Math.floor(n)) * 2 - 1;
}

function finish(texture, repeat, srgb) {
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeat, repeat);
  texture.anisotropy = 4;
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.userData.persistent = true;
  return texture;
}

/// A full PBR surface: albedo, tangent-space normal and roughness.
function buildSurface({
  key, size = 256, cells = 8, octaves = 4, seed = 1,
  stops, roughness = [0.6, 1], normalStrength = 3.2,
  contrast = 1, weave = 0, speckle = 0, repeat = 1
}) {
  const cached = cache.get(key);
  if (cached) return cached;

  const h = heightField(size, { cells, octaves, seed, contrast, weave });
  const color = canvas(size);
  const ctx = color.getContext('2d');
  const img = ctx.createImageData(size, size);
  const rgb = [0, 0, 0];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const t = h[i];
      sampleStops(stops, t, rgb);
      // Grain and a sparse speckle keep the surface from reading as a gradient.
      const g = grain(x, y, size) * 0.055;
      let r = rgb[0] * (1 + g);
      let gg = rgb[1] * (1 + g);
      let b = rgb[2] * (1 + g);
      if (speckle > 0) {
        const s = Math.sin(x * 3.7 + y * 9.1) * 0.5 + 0.5;
        if (s > 1 - speckle * 0.06) {
          r *= 1.28; gg *= 1.24; b *= 1.18;
        }
      }
      const o = i * 4;
      img.data[o] = Math.min(255, r);
      img.data[o + 1] = Math.min(255, gg);
      img.data[o + 2] = Math.min(255, b);
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Normal map from the same height field, wrapping at the edges.
  const normalCanvas = canvas(size);
  const nctx = normalCanvas.getContext('2d');
  const nimg = nctx.createImageData(size, size);
  const at = (x, y) => h[(((y % size) + size) % size) * size + (((x % size) + size) % size)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * normalStrength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * normalStrength;
      const len = Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      nimg.data[o] = ((dx / len) * 0.5 + 0.5) * 255;
      nimg.data[o + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      nimg.data[o + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      nimg.data[o + 3] = 255;
    }
  }
  nctx.putImageData(nimg, 0, 0);

  const roughCanvas = canvas(size);
  const rctx = roughCanvas.getContext('2d');
  const rimg = rctx.createImageData(size, size);
  for (let i = 0; i < h.length; i++) {
    const value = Math.round((roughness[0] + (roughness[1] - roughness[0]) * (1 - h[i])) * 255);
    const o = i * 4;
    rimg.data[o] = value;
    rimg.data[o + 1] = value;
    rimg.data[o + 2] = value;
    rimg.data[o + 3] = 255;
  }
  rctx.putImageData(rimg, 0, 0);

  const result = {
    map: finish(new THREE.CanvasTexture(color), repeat, true),
    normalMap: finish(new THREE.CanvasTexture(normalCanvas), repeat, false),
    roughnessMap: finish(new THREE.CanvasTexture(roughCanvas), repeat, false)
  };
  cache.set(key, result);
  return result;
}

/// Ground: a light, near-neutral detail map. The island's colour comes from
/// the terrain's vertex colours, so this map only supplies grain — a dark
/// albedo here would multiply the biome tint down to mud.
export function terrainSurface() {
  return buildSurface({
    key: 'terrain',
    size: 256,
    cells: 6,
    octaves: 5,
    seed: 5,
    contrast: 1.25,
    stops: [
      [0.0, '#b9c4a6'],
      [0.35, '#cfd8bc'],
      [0.6, '#e2e8d2'],
      [0.82, '#eef0e0'],
      [1.0, '#f8f8ee']
    ],
    roughness: [0.72, 0.99],
    normalStrength: 4.5,
    speckle: 0.4,
    repeat: 1
  });
}

/// Generic hard-surface grain for every merged prop: stone, plaster, wood.
export function propSurface() {
  return buildSurface({
    key: 'prop',
    size: 256,
    cells: 5,
    octaves: 4,
    seed: 11,
    stops: [
      [0.0, '#b4b0a6'],
      [0.5, '#d4d0c6'],
      [1.0, '#f2efe7']
    ],
    roughness: [0.45, 0.95],
    normalStrength: 3.0,
    speckle: 0.35
  });
}

/// Bark: deep vertical fissures, read as a normal map on trunks.
export function barkSurface() {
  return buildSurface({
    key: 'bark',
    size: 128,
    cells: 3,
    octaves: 4,
    seed: 23,
    contrast: 1.6,
    stops: [
      [0.0, '#8a8078'],
      [0.5, '#bdb2a6'],
      [1.0, '#e2d8c9']
    ],
    roughness: [0.55, 0.98],
    normalStrength: 7.0,
    weave: 3
  });
}

/// Cloth: a fine diagonal weave for jackets, trousers and webbing.
export function fabricSurface() {
  return buildSurface({
    key: 'fabric',
    size: 128,
    cells: 4,
    octaves: 3,
    seed: 37,
    contrast: 0.8,
    weave: 48,
    stops: [
      [0.0, '#b9b9b9'],
      [0.55, '#dcdcdc'],
      [1.0, '#f6f6f6']
    ],
    roughness: [0.62, 0.96],
    normalStrength: 2.2
  });
}

/// Leaves: dense small-scale mottling so canopies are not flat blobs.
export function foliageSurface() {
  return buildSurface({
    key: 'foliage',
    size: 256,
    cells: 12,
    octaves: 4,
    seed: 53,
    contrast: 1.2,
    stops: [
      [0.0, '#9fae9a'],
      [0.5, '#c8d2c0'],
      [1.0, '#e8eee0']
    ],
    roughness: [0.5, 0.92],
    normalStrength: 3.6,
    speckle: 0.8
  });
}

/// Ocean normals: two crossing wave trains, tileable, no colour of its own.
export function waterSurface() {
  const key = 'water';
  const cached = cache.get(key);
  if (cached) return cached;

  const size = 256;
  const h = heightField(size, { cells: 5, octaves: 4, seed: 71, contrast: 1.1 });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      h[y * size + x] += Math.sin(u * Math.PI * 2 * 3 + v * Math.PI * 2 * 5) * 0.16
        + Math.sin(u * Math.PI * 2 * 7 - v * Math.PI * 2 * 2) * 0.1;
    }
  }

  const normalCanvas = canvas(size);
  const nctx = normalCanvas.getContext('2d');
  const nimg = nctx.createImageData(size, size);
  const at = (x, y) => h[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 2.4;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 2.4;
      const len = Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      nimg.data[o] = ((dx / len) * 0.5 + 0.5) * 255;
      nimg.data[o + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      nimg.data[o + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      nimg.data[o + 3] = 255;
    }
  }
  nctx.putImageData(nimg, 0, 0);

  const result = { normalMap: finish(new THREE.CanvasTexture(normalCanvas), 1, false) };
  cache.set(key, result);
  return result;
}

// --- Sky, clouds and sun -----------------------------------------------------

/// The sky dome's equirectangular gradient. Painted with soft bands rather than
/// per-pixel noise, so it costs almost nothing and still has depth.
export function skyTexture() {
  const key = 'sky';
  const cached = cache.get(key);
  if (cached) return cached;

  const canvasW = 1024;
  const canvasH = 512;
  const c = document.createElement('canvas');
  c.width = canvasW;
  c.height = canvasH;
  const ctx = c.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, 0, canvasH);
  grad.addColorStop(0.0, '#081c3a');
  grad.addColorStop(0.18, '#123f74');
  grad.addColorStop(0.38, '#2d6ea8');
  grad.addColorStop(0.56, '#6ba4cc');
  grad.addColorStop(0.7, '#a9c9dd');
  grad.addColorStop(0.82, '#d3e2e8');
  grad.addColorStop(0.9, '#e8efe9');
  grad.addColorStop(1.0, '#cfd9d4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvasW, canvasH);

  // A warm glow along the horizon, where the sun sits.
  const glow = ctx.createLinearGradient(0, canvasH * 0.55, 0, canvasH * 0.86);
  glow.addColorStop(0, 'rgba(255,214,160,0)');
  glow.addColorStop(0.6, 'rgba(255,208,150,0.22)');
  glow.addColorStop(1, 'rgba(255,190,130,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, canvasH * 0.55, canvasW, canvasH * 0.31);

  // Thin cirrus streaks high in the sky.
  for (let i = 0; i < 34; i++) {
    const y = 30 + Math.random() * 180;
    const x = Math.random() * canvasW;
    const w = 130 + Math.random() * 420;
    const h = 3 + Math.random() * 12;
    const g = ctx.createRadialGradient(x, y, 0, x, y, w);
    g.addColorStop(0, 'rgba(255,255,255,0.16)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.07)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Puffy cumulus banks just above the horizon.
  for (let i = 0; i < 22; i++) {
    const y = canvasH * (0.62 + Math.random() * 0.16);
    const x = Math.random() * canvasW;
    const w = 40 + Math.random() * 130;
    ctx.globalAlpha = 0.35 + Math.random() * 0.3;
    for (let b = 0; b < 5; b++) {
      const bx = x + (Math.random() - 0.5) * w;
      const by = y + (Math.random() - 0.5) * w * 0.22;
      const br = w * (0.16 + Math.random() * 0.22);
      const g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.userData.persistent = true;
  cache.set(key, texture);
  return texture;
}

/// A single soft cloud billboard, used for the drifting cloud layer.
export function cloudTexture() {
  const key = 'cloud';
  const cached = cache.get(key);
  if (cached) return cached;

  const size = 256;
  const c = canvas(size);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  for (let i = 0; i < 16; i++) {
    const x = size * 0.5 + (Math.random() - 0.5) * size * 0.55;
    const y = size * 0.55 + (Math.random() - 0.5) * size * 0.3;
    const r = size * (0.12 + Math.random() * 0.2);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.6, 'rgba(248,250,255,0.26)');
    g.addColorStop(1, 'rgba(240,246,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.userData.persistent = true;
  cache.set(key, texture);
  return texture;
}

/// The sun disc and its glare, drawn as a billboard on the sky.
export function sunTexture() {
  const key = 'sun';
  const cached = cache.get(key);
  if (cached) return cached;

  const size = 256;
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255,255,246,1)');
  g.addColorStop(0.09, 'rgba(255,250,228,0.98)');
  g.addColorStop(0.16, 'rgba(255,235,190,0.6)');
  g.addColorStop(0.34, 'rgba(255,214,150,0.16)');
  g.addColorStop(1.0, 'rgba(255,200,130,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.userData.persistent = true;
  cache.set(key, texture);
  return texture;
}

/// Frees every generated map. Only used if a scene ever needs the memory back;
/// the textures are otherwise shared for the whole session.
export function disposeTextureCache() {
  for (const entry of cache.values()) {
    if (entry.isTexture) {
      entry.dispose();
      continue;
    }
    for (const texture of Object.values(entry)) texture?.dispose?.();
  }
  cache.clear();
}
