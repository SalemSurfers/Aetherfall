// Same-device multiplayer.
//
// Online play needs the Node server. This module is the fallback that makes
// the multiplayer menu work before that server exists: the first tab becomes a
// tiny authoritative host in the browser and the other tabs on the same device
// join it over a BroadcastChannel. It is a real two-session match — same
// lobby, same room codes, same storm and eliminations — not bots in disguise.
//
// The room object it hands out mirrors the handful of Colyseus calls the rest
// of the game uses, so MatchScene and the lobby cannot tell the difference.

import { STORM_PHASES } from '../core/config.js';

const CHANNEL_PREFIX = 'aetherfall-local-v1-';
const TICK_HZ = 10;
const ISLAND_RADIUS = 640;
const BUS_ALTITUDE = 235;
const BUS_SPEED = 44;
const EJECT_AT = 0.9;
const MAX_CLIENTS = 6;
const LOBBY_AUTOSTART = 8;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

function makeId() {
  return Math.random().toString(36).slice(2, 10);
}

/// One identity per tab, kept across re-joins. If a client sends its hello
/// twice (a reloaded room, a retried click) the host updates the same operative
/// instead of adding a duplicate.
function tabId() {
  try {
    const existing = sessionStorage.getItem('aetherfall.localid');
    if (existing) return existing;
    const id = makeId();
    sessionStorage.setItem('aetherfall.localid', id);
    return id;
  } catch (error) {
    return makeId();
  }
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cleanName(value, fallback) {
  const name = String(value || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 14);
  return name || fallback;
}

// --- Observable collections (the Colyseus surface the game relies on) --------

class ObservableList {
  constructor() {
    this.items = [];
    this.addListeners = new Set();
  }

  get length() { return this.items.length; }
  get size() { return this.items.length; }
  includes(value) { return this.items.includes(value); }
  forEach(cb) { this.items.forEach((value, index) => cb(value, index)); }

  onAdd(cb) {
    this.addListeners.add(cb);
    this.items.forEach((value, index) => cb(value, index));
    return () => this.addListeners.delete(cb);
  }

  push(value) {
    if (this.items.includes(value)) return;
    this.items.push(value);
    for (const cb of this.addListeners) cb(value, this.items.length - 1);
  }
}

class ObservableMap {
  constructor() {
    this.map = new Map();
    this.addListeners = new Set();
    this.removeListeners = new Set();
  }

  get size() { return this.map.size; }
  get(id) { return this.map.get(id); }
  keys() { return [...this.map.keys()]; }
  forEach(cb) { for (const [key, value] of this.map) cb(value, key); }

  onAdd(cb) {
    this.addListeners.add(cb);
    for (const [key, value] of this.map) cb(value, key);
    return () => this.addListeners.delete(cb);
  }

  onRemove(cb) {
    this.removeListeners.add(cb);
    return () => this.removeListeners.delete(cb);
  }

  set(id, value) {
    this.map.set(id, value);
    for (const cb of this.addListeners) cb(value, id);
  }

  delete(id) {
    const value = this.map.get(id);
    if (!value) return;
    this.map.delete(id);
    for (const cb of this.removeListeners) cb(value, id);
  }
}

function makeState(seed, code, privateRoom) {
  return {
    phase: 'lobby',
    code: code || '',
    private: Boolean(privateRoom),
    seed: seed >>> 0,
    hostId: '',
    startedAt: 0,
    clock: 0,
    busProgress: 0,
    busFromX: 0,
    busFromZ: 0,
    busToX: 0,
    busToZ: 0,
    alive: 1,
    total: 1,
    winnerId: '',
    winnerName: '',
    stormPhase: 0,
    stormState: 'idle',
    stormRadius: ISLAND_RADIUS * 1.02,
    stormX: 0,
    stormZ: 0,
    stormTimer: 0,
    stormTargetRadius: ISLAND_RADIUS * 1.02,
    stormTargetX: 0,
    stormTargetZ: 0,
    stormDamage: 0,
    players: new ObservableMap(),
    taken: new ObservableList(),
    chests: new ObservableList()
  };
}

const SCALAR_KEYS = [
  'phase', 'code', 'private', 'seed', 'hostId', 'startedAt', 'clock',
  'busProgress', 'busFromX', 'busFromZ', 'busToX', 'busToZ', 'alive', 'total',
  'winnerId', 'winnerName', 'stormPhase', 'stormState', 'stormRadius', 'stormX',
  'stormZ', 'stormTimer', 'stormTargetRadius', 'stormTargetX', 'stormTargetZ',
  'stormDamage'
];

function snapshot(state) {
  const players = [];
  state.players.forEach((player, id) => {
    players.push({
      id,
      name: player.name,
      x: player.x, y: player.y, z: player.z, yaw: player.yaw,
      motion: player.motion, health: player.health, shield: player.shield,
      kills: player.kills, skin: player.skin, dead: player.dead,
      host: player.host, connected: player.connected
    });
  });

  const out = {};
  for (const key of SCALAR_KEYS) out[key] = state[key];
  out.players = players;
  out.taken = state.taken.items.slice(-200);
  out.chests = state.chests.items.slice();
  return out;
}

function applySnapshot(state, snap) {
  const seen = new Set();
  for (const data of snap.players) {
    seen.add(data.id);
    const existing = state.players.map.get(data.id);
    if (existing) {
      Object.assign(existing, data);
    } else {
      state.players.set(data.id, { ...data });
    }
  }
  for (const id of state.players.keys()) {
    if (!seen.has(id)) state.players.delete(id);
  }
  for (const key of SCALAR_KEYS) state[key] = snap[key];
  for (const id of snap.taken) state.taken.push(id);
  for (const index of snap.chests) state.chests.push(index);
}

// --- Room surface ------------------------------------------------------------

export class LocalRoom {
  constructor(channel, sessionId, state, host = null, hostId = '') {
    this.channel = channel;
    this.sessionId = sessionId;
    this.state = state;
    this.host = host;
    this.hostId = hostId;
    this.handlers = new Map();
    this.changeListeners = new Set();
    this.errorListeners = new Set();
    this.leaveListeners = new Set();
    this.reconnectionToken = null;
    this.closed = false;

    this.channel.on((message) => this.receive(message));
  }

  onMessage(type, cb) {
    this.handlers.set(type, cb);
  }

  onStateChange(cb) {
    this.changeListeners.add(cb);
    return () => this.changeListeners.delete(cb);
  }

  onError(cb) { this.errorListeners.add(cb); }
  onLeave(cb) { this.leaveListeners.add(cb); }

  send(type, payload = {}) {
    if (this.closed) return;
    const message = { ...payload, t: type, id: this.sessionId };
    if (this.hostId) message.host = this.hostId;
    if (this.host) this.host.receive(message);
    else this.channel.post(message);
  }

  leave() {
    if (this.closed) return;
    this.closed = true;
    if (this.host) this.host.leave(this.sessionId);
    else this.channel.post({ t: 'bye', host: this.hostId, id: this.sessionId });
    for (const cb of this.leaveListeners) cb(1000);
  }

  receive(message) {
    if (!message) return;
    // A room only listens to the host it joined. Another tab that also decided
    // to host on this device broadcasts on the same channel; its snapshots and
    // events are not this room's business.
    if (message.host && this.hostId && message.host !== this.hostId) return;

    if (message.t === 'snapshot') {
      applySnapshot(this.state, message.state);
      for (const cb of this.changeListeners) cb(this.state);
      return;
    }
    if (message.t === 'event') {
      const handler = this.handlers.get(message.name);
      if (handler) handler(message.payload);
      return;
    }
    if (message.t === 'closed') {
      for (const cb of this.leaveListeners) cb(4000);
    }
  }

  pushEvent(name, payload) {
    const handler = this.handlers.get(name);
    if (handler) handler(payload);
  }
}

// --- Host --------------------------------------------------------------------

class LocalHost {
  constructor(code, name, sessionId, privateRoom) {
    this.code = code;
    this.hostId = makeId();
    this.state = makeState(Math.floor(Math.random() * 0xffffffff), code, privateRoom);
    this.state.hostId = sessionId;
    this.state.total = 1;
    this.state.alive = 1;
    this.random = mulberry32(this.state.seed);
    this.channel = new LocalChannelChannel(code);
    this.room = new LocalRoom(this.channel, sessionId, this.state, this, this.hostId);
    this.matchTime = 0;
    this.lobbyTime = 0;
    this.stormTick = 0;
    this.storm = null;
    this.bus = null;
    this.sendTimer = 0;
    this.taken = new Set();
    this.chestSet = new Set();

    this.addPlayer(sessionId, name, true);
    this.channel.on((message) => this.receive(message));
  }

  addPlayer(id, name, host = false) {
    if (!id) return;
    this.state.players.set(id, {
      name: cleanName(name, `Operative ${this.state.players.size + 1}`),
      x: 0, y: BUS_ALTITUDE, z: 0, yaw: 0, motion: 0,
      health: 100, shield: 0, kills: 0,
      skin: this.state.players.size % 6,
      dead: false, host, connected: true
    });
    this.state.total = this.state.players.size;
    if (this.state.phase === 'lobby') this.state.alive = this.state.players.size;
  }

  receive(message) {
    if (!message) return;
    if (message.host && message.host !== this.hostId) return;
    switch (message.t) {
      case 'hello': return this.handleHello(message);
      case 'probe': return this.channel.post({ t: 'host', host: this.hostId, code: this.code });
      case 's': return this.handleState(message);
      case 'hit': return this.handleHit(message);
      case 'loot': return this.handleLoot(message);
      case 'chest': return this.handleChest(message);
      case 'start': return this.handleStart(message);
      case 'bye': return this.removePlayer(message.id);
      default: return undefined;
    }
  }

  handleHello(message) {
    if (this.state.phase !== 'lobby') {
      this.channel.post({ t: 'reject', to: message.id, reason: 'That match has already started.' });
      return;
    }
    const existing = this.state.players.get(message.id);
    if (!existing && this.state.players.size >= MAX_CLIENTS) {
      this.channel.post({ t: 'reject', to: message.id, reason: 'That match is full.' });
      return;
    }
    if (existing) {
      existing.name = cleanName(message.name, existing.name);
      existing.connected = true;
    } else {
      this.addPlayer(message.id, message.name);
    }
    this.channel.post({
      t: 'welcome',
      host: this.hostId,
      to: message.id,
      code: this.code,
      seed: this.state.seed
    });
    this.broadcast();
  }

  leave(id) {
    this.removePlayer(id);
  }

  removePlayer(id) {
    const player = this.state.players.get(id);
    if (!player) return;
    if (!player.dead && (this.state.phase === 'bus' || this.state.phase === 'playing')) {
      this.eliminate(player, null);
    }
    this.state.players.delete(id);
    this.state.total = this.state.players.size;

    if (this.state.hostId === id) {
      const next = this.state.players.keys()[0] || '';
      this.state.hostId = next;
      const host = this.state.players.get(next);
      if (host) host.host = true;
    }
    this.broadcast();
  }

  handleStart(message) {
    if (message.id !== this.state.hostId) return;
    if (this.state.phase !== 'lobby') return;
    this.startMatch();
  }

  startMatch() {
    const state = this.state;
    state.phase = 'bus';
    state.startedAt = Date.now();
    state.total = state.players.size;
    state.alive = state.players.size;
    this.matchTime = 0;
    this.lobbyTime = 0;

    state.players.forEach((player) => {
      player.health = 100;
      player.shield = 0;
      player.kills = 0;
      player.dead = false;
      player.motion = 0;
      player.y = BUS_ALTITUDE;
    });

    const angle = this.random() * Math.PI * 2;
    const offset = (this.random() - 0.5) * ISLAND_RADIUS * 0.55;
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const span = ISLAND_RADIUS * 1.55;
    const from = { x: dirX * -span - dirZ * offset, z: dirZ * -span + dirX * offset };
    const to = { x: dirX * span - dirZ * offset, z: dirZ * span + dirX * offset };

    this.bus = {
      from, to,
      duration: Math.max(8, Math.hypot(to.x - from.x, to.z - from.z) / BUS_SPEED),
      progress: 0
    };
    state.busFromX = from.x;
    state.busFromZ = from.z;
    state.busToX = to.x;
    state.busToZ = to.z;
    state.busProgress = 0;

    this.beginStorm();
    this.broadcast();
  }

  beginStorm() {
    const first = STORM_PHASES[0];
    this.storm = {
      phase: 0,
      state: 'break',
      radius: ISLAND_RADIUS * 1.02,
      fromRadius: ISLAND_RADIUS * 1.02,
      x: 0, z: 0, fromX: 0, fromZ: 0,
      targetRadius: ISLAND_RADIUS * 1.02 * first.to,
      targetX: 0, targetZ: 0,
      timer: first.break,
      damage: first.damage
    };
    this.pickStormTarget(first.to);
    this.writeStorm();
  }

  pickStormTarget(scale) {
    const storm = this.storm;
    const nextRadius = Math.max(6, storm.radius * scale);
    const maxOffset = Math.max(0, storm.radius - nextRadius);
    let best = { x: storm.x, z: storm.z };
    let bestScore = -Infinity;
    for (let i = 0; i < 14; i++) {
      const a = this.random() * Math.PI * 2;
      const r = Math.sqrt(this.random()) * maxOffset * 0.92;
      const x = storm.x + Math.cos(a) * r;
      const z = storm.z + Math.sin(a) * r;
      const score = -(Math.hypot(x, z) + nextRadius * 0.5);
      if (score > bestScore) {
        bestScore = score;
        best = { x, z };
      }
    }
    storm.targetRadius = nextRadius;
    storm.targetX = best.x;
    storm.targetZ = best.z;
  }

  writeStorm() {
    const storm = this.storm;
    if (!storm) return;
    const state = this.state;
    state.stormPhase = storm.phase;
    state.stormState = storm.state;
    state.stormRadius = storm.radius;
    state.stormX = storm.x;
    state.stormZ = storm.z;
    state.stormTimer = Math.max(0, storm.timer);
    state.stormTargetRadius = storm.targetRadius;
    state.stormTargetX = storm.targetX;
    state.stormTargetZ = storm.targetZ;
    state.stormDamage = storm.damage;
  }

  updateStorm(dt) {
    const storm = this.storm;
    if (!storm) return;
    const def = STORM_PHASES[storm.phase];

    if (storm.state === 'break') {
      storm.timer -= dt;
      if (storm.timer <= 0) {
        storm.state = 'shrink';
        storm.timer = def.shrink;
        storm.fromRadius = storm.radius;
        storm.fromX = storm.x;
        storm.fromZ = storm.z;
      }
    } else if (storm.state === 'shrink') {
      storm.timer -= dt;
      const t = 1 - Math.max(0, storm.timer) / def.shrink;
      const eased = t * t * (3 - 2 * t);
      storm.radius = lerp(storm.fromRadius, storm.targetRadius, eased);
      storm.x = lerp(storm.fromX, storm.targetX, eased);
      storm.z = lerp(storm.fromZ, storm.targetZ, eased);
      if (storm.timer <= 0) {
        storm.radius = storm.targetRadius;
        storm.x = storm.targetX;
        storm.z = storm.targetZ;
        if (storm.phase + 1 < STORM_PHASES.length && storm.radius > 8) {
          storm.phase += 1;
          storm.state = 'break';
          storm.damage = STORM_PHASES[storm.phase].damage;
          storm.timer = STORM_PHASES[storm.phase].break;
          this.pickStormTarget(STORM_PHASES[storm.phase].to);
        } else {
          storm.state = 'final';
        }
      }
    }
    this.writeStorm();
  }

  handleState(message) {
    const player = this.state.players.get(message.id);
    if (!player || player.dead) return;
    player.x = clamp(Number(message.x) || 0, -2200, 2200);
    player.y = clamp(Number(message.y) || 0, -40, 500);
    player.z = clamp(Number(message.z) || 0, -2200, 2200);
    player.yaw = Number(message.yaw) || 0;
    player.motion = clamp(Math.round(Number(message.motion) || 0), 0, 6);
  }

  handleHit(message) {
    const target = this.state.players.get(String(message.target || ''));
    if (!target || target.dead) return;
    const damage = clamp(Math.round(Number(message.damage) || 0), 1, 200);
    const absorbed = Math.min(target.shield, damage);
    target.shield -= absorbed;
    target.health = Math.max(0, target.health - (damage - absorbed));
    if (target.health <= 0) {
      const killer = this.state.players.get(message.id);
      this.eliminate(target, killer);
    }
  }

  handleLoot(message) {
    const id = String(message.lootId || '');
    if (!id || this.taken.has(id)) return;
    this.taken.add(id);
    this.state.taken.push(id);
  }

  handleChest(message) {
    const index = Math.round(Number(message.index));
    if (!Number.isFinite(index) || this.chestSet.has(index)) return;
    this.chestSet.add(index);
    this.state.chests.push(index);
  }

  eliminate(player, killer) {
    if (player.dead) return;
    player.dead = true;
    player.health = 0;
    player.motion = 5;
    if (killer && killer !== player) killer.kills += 1;
    this.state.alive = Math.max(0, this.state.alive - 1);

    const id = this.idOf(player);
    this.broadcastEvent('eliminated', {
      id,
      name: player.name,
      byId: killer ? this.idOf(killer) : null,
      byName: killer ? killer.name : 'the storm',
      placement: this.state.alive + 1
    });

    if (this.state.alive <= 1) this.endMatch();
  }

  idOf(player) {
    let found = '';
    this.state.players.forEach((value, id) => {
      if (value === player) found = id;
    });
    return found;
  }

  endMatch() {
    if (this.state.phase === 'ended') return;
    this.state.phase = 'ended';
    let winner = null;
    this.state.players.forEach((player) => {
      if (!player.dead && !winner) winner = player;
    });
    this.state.winnerId = winner ? this.idOf(winner) : '';
    this.state.winnerName = winner ? winner.name : '';
    this.broadcastEvent('matchover', {
      winnerId: this.state.winnerId,
      winnerName: this.state.winnerName
    });
  }

  broadcastEvent(name, payload) {
    this.channel.post({ t: 'event', host: this.hostId, name, payload });
    this.room.pushEvent(name, payload);
  }

  broadcast() {
    const snap = snapshot(this.state);
    this.channel.post({ t: 'snapshot', host: this.hostId, state: snap });
    applySnapshot(this.state, snap);
    for (const cb of this.room.changeListeners) cb(this.state);
  }

  tick(dt) {
    const state = this.state;
    this.sendTimer += dt;

    if (state.phase === 'lobby') {
      this.lobbyTime += dt;
      if (!state.private && state.players.size >= 2 && this.lobbyTime > LOBBY_AUTOSTART) {
        this.startMatch();
        return;
      }
    } else {
      this.matchTime += dt;
      state.clock = state.phase === 'ended' ? state.clock : this.matchTime;

      if (state.phase === 'bus' && this.bus) {
        this.bus.progress = Math.min(1, this.bus.progress + dt / this.bus.duration);
        state.busProgress = this.bus.progress;
        if (this.bus.progress >= EJECT_AT) {
          state.phase = 'playing';
          this.broadcastEvent('eject', { at: this.matchTime });
        }
      }

      if (state.phase !== 'ended') {
        this.updateStorm(dt);
        if (state.phase === 'playing') {
          this.stormTick -= dt;
          if (this.stormTick <= 0) {
            this.stormTick = 0.5;
            const storm = this.storm;
            if (storm) {
              const outside = [];
              state.players.forEach((player, id) => {
                if (player.dead) return;
                if (Math.hypot(player.x - storm.x, player.z - storm.z) > storm.radius) outside.push(id);
              });
              for (const id of outside) {
                const player = state.players.get(id);
                if (!player) continue;
                player.health = Math.max(0, player.health - Math.max(1, Math.round(storm.damage * 0.5)));
                if (player.health <= 0) this.eliminate(player, null);
              }
            }
          }
        }
      }
    }

    if (this.sendTimer >= 1 / TICK_HZ) {
      this.sendTimer = 0;
      this.broadcast();
    }
  }

  close() {
    this.channel.post({ t: 'closed' });
    this.channel.close();
    this.room.closed = true;
  }
}

// --- Channel -----------------------------------------------------------------

class LocalChannelChannel {
  constructor(code) {
    this.name = CHANNEL_PREFIX + code;
    this.listeners = new Set();
    if (typeof BroadcastChannel !== 'function') {
      this.disabled = true;
      return;
    }
    this.channel = new BroadcastChannel(this.name);
    this.channel.onmessage = (event) => {
      for (const cb of this.listeners) cb(event.data);
    };
  }

  on(cb) {
    this.listeners.add(cb);
  }

  post(message) {
    if (this.channel) this.channel.postMessage(message);
  }

  close() {
    if (this.channel) this.channel.close();
    this.listeners.clear();
  }
}

// --- Public API --------------------------------------------------------------

function makeCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
}

/// Creates the authoritative local room and returns its own view of it.
export function hostLocalRoom({ name, code = makeCode(), private: privateRoom = true }) {
  if (typeof BroadcastChannel !== 'function') {
    throw new Error('This browser cannot host a same-device match.');
  }
  const host = new LocalHost(code, name, makeId(), privateRoom);
  return { room: host.room, host, code, sessionId: host.room.sessionId };
}

/// Probes for a local host already waiting in another tab. Resolves with the
/// host's id, or '' when nobody answered.
function probeLocal(code, timeout = 700) {
  return new Promise((resolve) => {
    if (typeof BroadcastChannel !== 'function') {
      resolve('');
      return;
    }
    const channel = new LocalChannelChannel(code);
    let done = false;
    const finish = (hostId) => {
      if (done) return;
      done = true;
      channel.close();
      resolve(hostId);
    };
    channel.on((message) => {
      if (message && message.t === 'host' && message.host) finish(message.host);
    });
    channel.post({ t: 'probe' });
    setTimeout(() => finish(''), timeout);
  });
}

export async function quickPlayLocalRoom(name) {
  const code = 'PUBLIC';
  const hostId = await probeLocal(code);
  if (hostId) return joinLocalRoom(code, name, hostId);
  return hostLocalRoom({ name, code, private: false });
}

/// Joins a local room hosted by another tab on this device. The host id comes
/// from the probe when it is not supplied, which keeps each tab on exactly one
/// room even if another tab is hosting the same code.
export function joinLocalRoom(code, name, hostId = '') {
  if (typeof BroadcastChannel !== 'function') {
    return Promise.reject(new Error('This browser cannot join a same-device match.'));
  }
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length < 4) return Promise.reject(new Error('Enter the room code first.'));

  const finding = hostId ? Promise.resolve(hostId) : probeLocal(clean);
  return finding.then((host) => {
    if (!host) throw new Error('No room with that code is open on this device.');

    return new Promise((resolve, reject) => {
      const channel = new LocalChannelChannel(clean);
      const sessionId = tabId();
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        channel.close();
        reject(new Error('The room did not answer. Is the host tab still open?'));
      }, 3000);

      channel.on((message) => {
        if (!message || message.host !== host) return;
        if (message.t === 'welcome' && message.to === sessionId) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const state = makeState(message.seed, clean, true);
          const room = new LocalRoom(channel, sessionId, state, null, host);
          resolve({ room, code: clean, sessionId, seed: message.seed });
        } else if (message.t === 'reject' && message.to === sessionId) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          channel.close();
          reject(new Error(message.reason || 'The room refused the connection.'));
        }
      });

      channel.post({ t: 'hello', host, id: sessionId, name });
    });
  });
}
