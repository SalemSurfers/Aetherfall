// Every tunable number the game shares, in one place.
//
// Nothing here imports Three: it is plain data so that the terrain generator,
// the AI, the HUD and the storm validator can all agree on the same world
// without pulling the renderer into their module graph.

export const ISLAND = {
  radius: 640,
  terrainSize: 1700,
  terrainSegments: 240,
  seaLevel: 0,
  // The sea runs out past the sky dome's horizon, so there is never a visible
  // edge to the world.
  oceanSize: 6400,
  beachWidth: 34
};

export const PHYSICS = {
  gravity: 26,
  terminalFall: 62,
  diveFall: 84,
  jumpSpeed: 9.4,
  stepHeight: 0.72,
  playerHeight: 1.82,
  playerRadius: 0.42,
  walkSpeed: 6.4,
  sprintSpeed: 10.2,
  crouchSpeed: 3.1,
  slideSpeed: 15.5,
  slideTime: 0.85,
  slideCooldown: 0.6,
  swimDepth: 1.2,
  waterDrag: 0.55,
  airControl: 0.42
};

export const MATCH = {
  bots: 15,
  botSkill: 0.62,
  busAltitude: 235,
  busSpeed: 44,
  // Fraction of the flight path after which everybody is thrown out.
  busEjectAt: 0.9,
  gliderDeployHeight: 46,
  freefallSpeed: 58,
  glideSpeed: 15,
  glideFall: 9.5,
  maxHealth: 100,
  maxShield: 100,
  startingStormDelay: 42
};

export const RARITY = [
  { id: 'common', name: 'Common', color: 0x9ba6b4, css: '#9ba6b4', mult: 1.0 },
  { id: 'uncommon', name: 'Uncommon', color: 0x4ade80, css: '#4ade80', mult: 1.08 },
  { id: 'rare', name: 'Rare', color: 0x38bdf8, css: '#38bdf8', mult: 1.17 },
  { id: 'epic', name: 'Epic', color: 0xa855f7, css: '#a855f7', mult: 1.28 },
  { id: 'legendary', name: 'Legendary', color: 0xfbbf24, css: '#fbbf24', mult: 1.42 }
];

export const RARITY_BY_ID = Object.fromEntries(RARITY.map((r) => [r.id, r]));

export const AMMO = {
  light: { id: 'light', name: 'Light', color: 0xd7d0a8 },
  medium: { id: 'medium', name: 'Medium', color: 0x9fd18a },
  shells: { id: 'shells', name: 'Shells', color: 0xe08a5e },
  heavy: { id: 'heavy', name: 'Heavy', color: 0xa8a0d7 }
};

// `rate` is shots per second, `spread` is a half-angle in radians.
export const WEAPONS = {
  pistol: {
    id: 'pistol', name: 'Vesper-9', short: 'VESPER', kind: 'pistol',
    damage: 25, pellets: 1, rate: 3.4, mag: 14, reload: 1.3,
    spread: 0.014, range: 140, ammo: 'light', auto: false,
    recoil: 0.9, kick: 0.011, scale: 0.72
  },
  smg: {
    id: 'smg', name: 'Riptide SMG', short: 'RIPTIDE', kind: 'smg',
    damage: 15, pellets: 1, rate: 9.6, mag: 32, reload: 1.85,
    spread: 0.032, range: 100, ammo: 'light', auto: true,
    recoil: 0.55, kick: 0.006, scale: 0.66
  },
  rifle: {
    id: 'rifle', name: 'Vanguard AR', short: 'VANGUARD', kind: 'rifle',
    damage: 29, pellets: 1, rate: 5.4, mag: 30, reload: 2.05,
    spread: 0.018, range: 240, ammo: 'medium', auto: true,
    recoil: 1.0, kick: 0.011, scale: 1
  },
  shotgun: {
    id: 'shotgun', name: 'Breacher', short: 'BREACHER', kind: 'shotgun',
    damage: 12, pellets: 9, rate: 1.15, mag: 6, reload: 2.4,
    spread: 0.075, range: 48, ammo: 'shells', auto: false,
    recoil: 2.6, kick: 0.032, scale: 0.95
  },
  sniper: {
    id: 'sniper', name: 'Longshot .50', short: 'LONGSHOT', kind: 'sniper',
    damage: 98, pellets: 1, rate: 0.72, mag: 5, reload: 2.9,
    spread: 0.0018, range: 700, ammo: 'heavy', auto: false,
    recoil: 3.2, kick: 0.042, scale: 1.15
  },
  lmg: {
    id: 'lmg', name: 'Bulwark LMG', short: 'BULWARK', kind: 'lmg',
    damage: 23, pellets: 1, rate: 8.2, mag: 60, reload: 3.4,
    spread: 0.027, range: 190, ammo: 'medium', auto: true,
    recoil: 1.15, kick: 0.008, scale: 1.1
  }
};

export const WEAPON_LIST = Object.values(WEAPONS);

// Each phase: break (seconds before it starts moving), shrink (seconds it takes
// to contract), from/to as a fraction of the previous radius, damage per second
// outside the circle.
export const STORM_PHASES = [
  { break: 55, shrink: 40, to: 0.66, damage: 1 },
  { break: 40, shrink: 34, to: 0.44, damage: 2 },
  { break: 34, shrink: 28, to: 0.30, damage: 4 },
  { break: 28, shrink: 22, to: 0.19, damage: 7 },
  { break: 22, shrink: 18, to: 0.10, damage: 10 },
  { break: 18, shrink: 14, to: 0.04, damage: 14 },
  { break: 14, shrink: 12, to: 0.0, damage: 18 }
];

export const MOUNTAINS = [
  { x: 168, z: -318, r: 230, h: 122 },
  { x: -70, z: 138, r: 165, h: 58 },
  { x: 392, z: 74, r: 150, h: 74 },
  { x: -430, z: 36, r: 170, h: 64 }
];

// `flat` is the radius held at exactly `height`; the ground blends back to the
// island's natural shape over the following 55 units.
export const POIS = [
  {
    id: 'city', name: 'NOVA SPIRE', type: 'city',
    x: -40, z: -34, radius: 160, flat: 116, height: 10
  },
  {
    id: 'town', name: 'TIDELINE', type: 'coastal',
    x: 306, z: 300, radius: 104, flat: 74, height: 3.1
  },
  {
    id: 'industry', name: 'IRONWORKS', type: 'industrial',
    x: -336, z: 188, radius: 118, flat: 82, height: 8
  },
  {
    id: 'lab', name: 'HELIX LABS', type: 'facility',
    x: -146, z: -352, radius: 100, flat: 52, height: 17,
    dig: { radius: 27, depth: 11 }
  },
  {
    id: 'grove', name: 'WHISPERGROVE', type: 'forest',
    x: 336, z: -168, radius: 132, flat: 26, height: 9
  },
  {
    id: 'fields', name: 'AMBER FIELDS', type: 'fields',
    x: -360, z: -150, radius: 126, flat: 84, height: 7
  },
  {
    id: 'peak', name: 'SKYFANG PEAK', type: 'peak',
    x: 168, z: -318, radius: 150, flat: 0, height: 60
  }
];

export const POI_BY_ID = Object.fromEntries(POIS.map((p) => [p.id, p]));

export const LOOT_TABLE = {
  tiers: {
    // Loot quality by where it lies: crates in the open, houses, then the
    // locked military grade vaults.
    floor: [0.52, 0.28, 0.13, 0.06, 0.01],
    house: [0.34, 0.3, 0.2, 0.12, 0.04],
    hot: [0.16, 0.22, 0.26, 0.24, 0.12]
  }
};

// The build grid: pieces are 4 wide and 4 tall, so walls stack into a real
// structure and floors line up on top of them.
export const BUILD = {
  pieceCost: 10,
  wallWidth: 4,
  wallHeight: 4,
  grid: 4,
  health: 260,
  maxPieces: 260,
  startMaterials: 150,
  colors: {
    wood: 0xb98a52,
    stone: 0x9aa3ad,
    metal: 0x7f8b99
  }
};

// --- Networking --------------------------------------------------------------
//
// The frontend stays static on GitHub Pages; this is the only place that has
// to know where the Colyseus server lives. `productionUrl` is what every
// player gets by default — set it to your deployed server before publishing.
// A `?server=` query parameter or the field in the multiplayer menu overrides
// it without touching the code.
export const NET = {
  roomName: 'battle',
  maxClients: 8,
  // Position updates per second, each way.
  sendHz: 15,
  defaultPort: 2567,
  productionUrl: ''
};
