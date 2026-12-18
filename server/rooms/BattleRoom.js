// The authoritative battle royale room.
//
// The server owns the clock, the bus path, the storm, health, eliminations and
// the result. Clients own their own movement (they simulate the same terrain)
// and report it; the server clamps it, mirrors it into the schema, and resolves
// damage, deaths and match end.
//
// Colyseus patches the schema to every client at ~20 Hz, so position and state
// synchronisation is a by-product of writing the room state, not a second
// protocol on top.

const { Room } = require('@colyseus/core');
const { Schema, MapSchema, ArraySchema, type } = require('@colyseus/schema');
const registry = require('./registry');

const ISLAND_RADIUS = 640;
const BUS_ALTITUDE = 235;
const BUS_SPEED = 44;
const EJECT_AT = 0.9;
const MAX_CLIENTS = 8;
const LOBBY_AUTOSTART_DELAY = 8;
const RECONNECT_GRACE = 25;

// Mirrors src/core/config.js STORM_PHASES. The server is the authority: the
// client never advances a phase on its own during an online match.
const STORM_PHASES = [
  { break: 55, shrink: 40, to: 0.66, damage: 1 },
  { break: 40, shrink: 34, to: 0.44, damage: 2 },
  { break: 34, shrink: 28, to: 0.30, damage: 4 },
  { break: 28, shrink: 22, to: 0.19, damage: 7 },
  { break: 22, shrink: 18, to: 0.10, damage: 10 },
  { break: 18, shrink: 14, to: 0.04, damage: 14 },
  { break: 14, shrink: 12, to: 0.0, damage: 18 }
];

const MOTION = { idle: 0, walk: 1, run: 2, air: 3, glide: 4, dead: 5 };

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

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

function cleanName(value, fallback) {
  const name = String(value || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 14);
  return name || fallback;
}

/// Colyseus closes the socket with `error.code` when onJoin throws, and the
/// client surfaces the message. A plain Error with a code keeps us independent
/// of which error class the installed server version re-exports.
function joinError(message, code = 400) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// --- Schema ------------------------------------------------------------------

class PlayerState extends Schema {}
type('string')(PlayerState.prototype, 'name');
type('float32')(PlayerState.prototype, 'x');
type('float32')(PlayerState.prototype, 'y');
type('float32')(PlayerState.prototype, 'z');
type('float32')(PlayerState.prototype, 'yaw');
type('uint8')(PlayerState.prototype, 'motion');
type('uint8')(PlayerState.prototype, 'health');
type('uint8')(PlayerState.prototype, 'shield');
type('uint8')(PlayerState.prototype, 'kills');
type('uint8')(PlayerState.prototype, 'skin');
type('boolean')(PlayerState.prototype, 'dead');
type('boolean')(PlayerState.prototype, 'host');
type('boolean')(PlayerState.prototype, 'connected');
type('uint8')(PlayerState.prototype, 'ping');

class BattleState extends Schema {
  constructor() {
    super();
    this.players = new MapSchema();
    this.taken = new ArraySchema();
    this.chests = new ArraySchema();
  }
}

type('string')(BattleState.prototype, 'phase');
type('string')(BattleState.prototype, 'code');
type('boolean')(BattleState.prototype, 'private');
type('uint32')(BattleState.prototype, 'seed');
type('string')(BattleState.prototype, 'hostId');
type('float64')(BattleState.prototype, 'startedAt');
type('float32')(BattleState.prototype, 'clock');
type('float32')(BattleState.prototype, 'busProgress');
type('float32')(BattleState.prototype, 'busFromX');
type('float32')(BattleState.prototype, 'busFromZ');
type('float32')(BattleState.prototype, 'busToX');
type('float32')(BattleState.prototype, 'busToZ');
type('uint8')(BattleState.prototype, 'alive');
type('uint8')(BattleState.prototype, 'total');
type('string')(BattleState.prototype, 'winnerId');
type('string')(BattleState.prototype, 'winnerName');
type('uint8')(BattleState.prototype, 'stormPhase');
type('string')(BattleState.prototype, 'stormState');
type('float32')(BattleState.prototype, 'stormRadius');
type('float32')(BattleState.prototype, 'stormX');
type('float32')(BattleState.prototype, 'stormZ');
type('float32')(BattleState.prototype, 'stormTimer');
type('float32')(BattleState.prototype, 'stormTargetRadius');
type('float32')(BattleState.prototype, 'stormTargetX');
type('float32')(BattleState.prototype, 'stormTargetZ');
type('uint8')(BattleState.prototype, 'stormDamage');
type({ map: PlayerState })(BattleState.prototype, 'players');
type(['string'])(BattleState.prototype, 'taken');
type(['uint16'])(BattleState.prototype, 'chests');

// --- Room --------------------------------------------------------------------

class BattleRoom extends Room {
  onCreate(options = {}) {
    this.maxClients = MAX_CLIENTS;
    this.setState(new BattleState());

    const state = this.state;
    state.phase = 'lobby';
    state.private = Boolean(options.private);
    state.seed = (Math.random() * 0xffffffff) >>> 0;
    state.stormPhase = 0;
    state.stormState = 'idle';
    state.stormRadius = ISLAND_RADIUS * 1.02;
    state.stormX = 0;
    state.stormZ = 0;
    state.alive = 0;
    state.total = 0;

    this.setPrivate(state.private);

    this.code = registry.register(this.roomId);
    state.code = this.code;
    this.setMetadata({
      code: this.code,
      mode: state.private ? 'private' : 'public',
      players: 0
    });

    this.random = mulberry32(state.seed);
    this.lobbyElapsed = 0;
    this.matchTime = 0;
    this.stormTick = 0;
    this.bus = null;
    this.storm = null;
    this.taken = new Set();
    this.chestSet = new Set();
    this.hitRate = new Map();
    this.stateRate = new Map();

    this.onMessage('start', (client) => this.handleStart(client));
    this.onMessage('s', (client, message) => this.handleState(client, message));
    this.onMessage('hit', (client, message) => this.handleHit(client, message));
    this.onMessage('loot', (client, message) => this.handleLoot(client, message));
    this.onMessage('chest', (client, message) => this.handleChest(client, message));
    this.onMessage('ping', (client, message) => {
      const player = state.players.get(client.sessionId);
      if (!player) return;
      client.send('pong', { t: message && message.t, serverTime: Date.now() });
    });

    this.setSimulationInterval((ms) => this.tick(clamp(ms / 1000, 0, 0.2)), 1000 / 15);
  }

  onJoin(client, options = {}) {
    if (this.state.phase !== 'lobby') {
      throw joinError('This match has already started.');
    }
    if (this.state.players.size >= MAX_CLIENTS) {
      throw joinError('That match is full.');
    }

    const player = new PlayerState();
    player.name = cleanName(options.name, `Operative ${this.state.players.size + 1}`);
    player.host = this.state.players.size === 0;
    player.connected = true;
    player.health = 100;
    player.shield = 0;
    player.skin = this.state.players.size % 6;
    player.motion = MOTION.idle;
    player.y = BUS_ALTITUDE;
    player.x = 0;
    player.z = 0;

    this.state.players.set(client.sessionId, player);
    this.state.total = this.state.players.size;
    if (player.host) this.state.hostId = client.sessionId;

    this.setMetadata({
      code: this.code,
      mode: this.state.private ? 'private' : 'public',
      players: this.state.players.size
    });

    client.send('welcome', {
      code: this.code,
      playerId: client.sessionId,
      seed: this.state.seed,
      private: this.state.private
    });
  }

  async onLeave(client, consented) {
    const player = this.state.players.get(client.sessionId);
    if (!player) return;
    player.connected = false;

    // A dropped player keeps their operative (and their loot) for a short
    // window, so a phone that loses signal can come back mid-match.
    if (!consented && this.state.phase !== 'ended') {
      try {
        await this.allowReconnection(client, RECONNECT_GRACE);
        const back = this.state.players.get(client.sessionId);
        if (back) back.connected = true;
        return;
      } catch (error) {
        // Grace expired: fall through to removing them.
      }
    }

    this.removePlayer(client.sessionId, 'left');
  }

  onDispose() {
    registry.unregister(this.code);
  }

  // --- Match lifecycle -------------------------------------------------------

  handleStart(client) {
    if (this.state.phase !== 'lobby') return;
    if (client.sessionId !== this.state.hostId) return;
    if (this.state.players.size < 1) return;
    this.startMatch();
  }

  startMatch() {
    const state = this.state;
    state.phase = 'bus';
    state.startedAt = Date.now();
    state.total = state.players.size;
    state.alive = state.players.size;
    this.matchTime = 0;
    this.lobbyElapsed = 0;

    // Everyone starts on the bus, in the sky.
    state.players.forEach((player) => {
      player.health = 100;
      player.shield = 0;
      player.kills = 0;
      player.dead = false;
      player.motion = MOTION.idle;
      player.y = BUS_ALTITUDE;
    });

    // A flight path across the island, shared by every client.
    const angle = this.random() * Math.PI * 2;
    const offset = (this.random() - 0.5) * ISLAND_RADIUS * 0.55;
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const perpX = -dirZ;
    const perpZ = dirX;
    const span = ISLAND_RADIUS * 1.55;

    const from = { x: dirX * -span + perpX * offset, z: dirZ * -span + perpZ * offset };
    const to = { x: dirX * span + perpX * offset, z: dirZ * span + perpZ * offset };
    const length = Math.hypot(to.x - from.x, to.z - from.z);

    this.bus = { from, to, duration: Math.max(8, length / BUS_SPEED), progress: 0 };
    state.busFromX = from.x;
    state.busFromZ = from.z;
    state.busToX = to.x;
    state.busToZ = to.z;
    state.busProgress = 0;

    this.beginStorm();
    this.lock();
  }

  beginStorm() {
    const first = STORM_PHASES[0];
    this.storm = {
      phase: 0,
      state: 'break',
      radius: ISLAND_RADIUS * 1.02,
      x: 0,
      z: 0,
      timer: first.break,
      damage: first.damage,
      fromRadius: ISLAND_RADIUS * 1.02,
      fromX: 0,
      fromZ: 0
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
    state.stormTargetRadius = storm.targetRadius || storm.radius;
    state.stormTargetX = storm.targetX || storm.x;
    state.stormTargetZ = storm.targetZ || storm.z;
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

  // --- Messages --------------------------------------------------------------

  handleState(client, message) {
    if (!message || this.state.phase === 'lobby' || this.state.phase === 'ended') return;
    const player = this.state.players.get(client.sessionId);
    if (!player) return;

    // ~45 updates a second is already generous; drop the excess.
    const now = Date.now();
    const window = this.stateRate.get(client.sessionId) || { at: now, count: 0 };
    if (now - window.at > 1000) {
      window.at = now;
      window.count = 0;
    }
    if (++window.count > 45) return;
    this.stateRate.set(client.sessionId, window);

    player.x = clamp(Number(message.x) || 0, -2200, 2200);
    player.y = clamp(Number(message.y) || 0, -40, 500);
    player.z = clamp(Number(message.z) || 0, -2200, 2200);
    player.yaw = Number(message.yaw) || 0;
    player.motion = clamp(Math.round(Number(message.motion) || 0), 0, 5);

    // Falling out of the world is an elimination the server can see.
    if (!player.dead && this.state.phase === 'playing' && player.y < -25) {
      this.damagePlayer(client.sessionId, 999, null, false);
    }
  }

  handleHit(client, message) {
    if (!message || this.state.phase === 'ended') return;
    const shooter = this.state.players.get(client.sessionId);
    const target = this.state.players.get(String(message.target || ''));
    if (!shooter || !target || shooter.dead || target.dead) return;
    if (target === shooter) return;

    // Rate limit: no weapon in the game fires faster than ~10 shots a second.
    const now = Date.now();
    const last = this.hitRate.get(client.sessionId) || 0;
    if (now - last < 60) return;
    this.hitRate.set(client.sessionId, now);

    const distance = Math.hypot(
      target.x - shooter.x, target.y - shooter.y, target.z - shooter.z
    );
    if (distance > 900) return;

    const damage = clamp(Math.round(Number(message.damage) || 0), 1, 200);
    const absorbed = Math.min(target.shield, damage);
    target.shield -= absorbed;
    target.health = Math.max(0, target.health - (damage - absorbed));

    if (target.health <= 0) {
      this.eliminate(target, shooter, client.sessionId);
    } else {
      this.broadcast('hitmark', {
        target: String(message.target),
        by: client.sessionId,
        damage
      });
    }
  }

  handleLoot(client, message) {
    const id = String((message && message.id) || '');
    if (!id || id.length > 32) return;
    if (this.taken.has(id)) return;
    if (this.taken.size > 4000) return;
    this.taken.add(id);
    this.state.taken.push(id);
  }

  handleChest(client, message) {
    const index = Math.round(Number(message && message.index));
    if (!Number.isFinite(index) || index < 0 || index > 4095) return;
    if (this.chestSet.has(index)) return;
    this.chestSet.add(index);
    this.state.chests.push(index);
  }

  // --- Damage, deaths and results -------------------------------------------

  damagePlayer(sessionId, amount, killerId, headshot) {
    const player = this.state.players.get(sessionId);
    if (!player || player.dead) return;
    const absorbed = Math.min(player.shield, amount);
    player.shield -= absorbed;
    player.health = Math.max(0, player.health - (amount - absorbed));
    if (player.health <= 0) {
      const killer = killerId ? this.state.players.get(killerId) : null;
      this.eliminate(player, killer, killerId, headshot);
    }
  }

  eliminate(player, killer, killerId, headshot = false) {
    if (player.dead) return;
    player.dead = true;
    player.health = 0;
    player.motion = MOTION.dead;

    if (killer && killer !== player) killer.kills = Math.min(255, killer.kills + 1);

    this.state.alive = Math.max(0, this.state.alive - 1);

    this.broadcast('eliminated', {
      id: this.findId(player),
      name: player.name,
      byId: killerId || null,
      byName: killer ? killer.name : 'the storm',
      headshot,
      placement: this.state.alive + 1
    });

    if (this.state.alive <= 1) this.endMatch();
  }

  endMatch() {
    if (this.state.phase === 'ended') return;
    const state = this.state;
    state.phase = 'ended';

    let winner = null;
    state.players.forEach((player) => {
      if (!player.dead && !winner) winner = player;
    });

    state.winnerId = winner ? this.findId(winner) : '';
    state.winnerName = winner ? winner.name : '';

    this.broadcast('matchover', {
      winnerId: state.winnerId,
      winnerName: state.winnerName
    });

    // Give everyone time to read the result, then close the room.
    this.clock.setTimeout(() => {
      try {
        this.disconnect();
      } catch (error) {
        // Already empty; nothing to do.
      }
    }, 45000);
  }

  findId(player) {
    let id = '';
    this.state.players.forEach((value, key) => {
      if (value === player) id = key;
    });
    return id;
  }

  removePlayer(sessionId, reason) {
    const player = this.state.players.get(sessionId);
    if (!player) return;

    // A player who leaves a live match counts as eliminated; in the lobby they
    // simply disappear from the list.
    if (!player.dead && (this.state.phase === 'bus' || this.state.phase === 'playing')) {
      this.eliminate(player, null, null);
    }

    this.state.players.delete(sessionId);
    this.state.total = this.state.players.size;
    this.stateRate.delete(sessionId);
    this.hitRate.delete(sessionId);

    if (this.state.hostId === sessionId) {
      let next = '';
      this.state.players.forEach((value, key) => {
        if (!next) next = key;
      });
      this.state.hostId = next;
      const host = this.state.players.get(next);
      if (host) host.host = true;
    }

    this.setMetadata({
      code: this.code,
      mode: this.state.private ? 'private' : 'public',
      players: this.state.players.size
    });

    if (this.state.players.size === 0) {
      // Empty room: let Colyseus dispose it (and free the code).
      this.disconnect();
    }
  }

  // --- Simulation ------------------------------------------------------------

  tick(dt) {
    const state = this.state;

    if (state.phase === 'lobby') {
      this.lobbyElapsed += dt;
      const ready = state.players.size >= 2 && this.lobbyElapsed > LOBBY_AUTOSTART_DELAY;
      if (!state.private && (ready || state.players.size >= MAX_CLIENTS)) this.startMatch();
      return;
    }

    this.matchTime += dt;
    if (state.phase !== 'ended') state.clock = this.matchTime;

    if (state.phase === 'bus' && this.bus) {
      this.bus.progress = Math.min(1, this.bus.progress + dt / this.bus.duration);
      state.busProgress = this.bus.progress;
      if (this.bus.progress >= EJECT_AT) {
        state.phase = 'playing';
        this.broadcast('eject', { at: this.matchTime });
      }
    }

    if (state.phase !== 'ended') {
      this.updateStorm(dt);

      if (state.phase === 'playing') {
        this.stormTick -= dt;
        if (this.stormTick <= 0) {
          this.stormTick = 0.5;
          const storm = this.storm;
          if (storm && storm.state !== 'idle') {
            const outside = [];
            state.players.forEach((player, id) => {
              if (player.dead) return;
              const d = Math.hypot(player.x - storm.x, player.z - storm.z);
              if (d > storm.radius) outside.push(id);
            });
            for (const id of outside) {
              this.damagePlayer(id, Math.max(1, Math.round(storm.damage * 0.5)), null, false);
            }
          }
        }
      }
    }
  }
}

module.exports = { BattleRoom, BattleState, PlayerState, STORM_PHASES, MOTION };
