// Online match: the bridge between a Colyseus room and the running MatchScene.
//
// The server state is read every frame: remote operatives are interpolated from
// it, the storm, bus and match phase are copied from it, and the local player
// is reported back to it at a fixed rate. Nothing here simulates the game on
// the server's behalf; it is a thin, honest mirror.

import * as THREE from 'three';
import { Character, makeWeaponMesh } from '../entities/character.js';
import { NET } from '../core/config.js';

// Six looks for the six operatives a room can hold. They match the single
// player's palette family so online and offline read as the same game.
const PALETTES = [
  { jacket: 0x2f4f56, jacketDark: 0x22383d, accent: 0xe0a54a, trousers: 0x39424a },
  { jacket: 0x7a2f3c, jacketDark: 0x521f29, accent: 0xe0a54a, trousers: 0x33383f },
  { jacket: 0x2f5c7a, jacketDark: 0x1f3c52, accent: 0x7fd8e0, trousers: 0x2a2f34, skin: 0x8d5f3e },
  { jacket: 0x55692f, jacketDark: 0x3b4a20, accent: 0xd8d24a, trousers: 0x2f342a, skin: 0xd8a878 },
  { jacket: 0x6a3a7a, jacketDark: 0x47254f, accent: 0xe07ac8, trousers: 0x2c2833, skin: 0x9f6f4a },
  { jacket: 0x2f7a6a, jacketDark: 0x1f5348, accent: 0x9fe0d8, trousers: 0x28322f, skin: 0x7a5236 }
];

const MOTION = { idle: 0, walk: 1, run: 2, fall: 3, glide: 4, dead: 5, air: 6 };

const off = (handle) => {
  if (typeof handle === 'function') handle();
};

/// One other player's operative, drawn from the schema and smoothed between
/// patches so 15 Hz network updates look like 60 Hz movement.
class RemotePlayer {
  constructor(scene, id, state, session) {
    this.id = id;
    this.scene = scene;
    this.session = session;
    this.name = state.name || 'Operative';

    this.character = new Character({ palette: PALETTES[(state.skin | 0) % PALETTES.length] });
    this.mesh = this.character.root;
    this.mesh.name = `remote-${id}`;
    this.weapon = makeWeaponMesh('rifle');
    this.character.attachWeapon(this.weapon);
    this.character.setGliderVisible(false);

    this.position = new THREE.Vector3(state.x, state.y, state.z);
    this.target = this.position.clone();
    this.lastX = state.x;
    this.lastZ = state.z;
    this.yaw = state.yaw || 0;
    this.targetYaw = this.yaw;
    this.height = 1.82;
    this.speed = 0;
    this.motion = state.motion | 0;
    this.dead = Boolean(state.dead);
    this.deathTime = 0;

    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = this.yaw;
    // `scene` is the MatchScene, not a THREE.Scene: the world lives in `root`.
    this.scene.root.add(this.mesh);
  }

  read(state, snap = false) {
    this.target.set(state.x, state.y, state.z);
    this.targetYaw = state.yaw || 0;
    this.motion = state.motion | 0;
    if (state.dead && !this.dead) this.deathTime = 0;
    this.dead = Boolean(state.dead);
    if (snap) {
      this.position.copy(this.target);
      this.yaw = this.targetYaw;
      this.lastX = this.position.x;
      this.lastZ = this.position.z;
    }
  }

  update(dt) {
    if (this.dead) {
      this.deathTime += dt;
      const fall = Math.min(1, this.deathTime * 2.2);
      this.mesh.position.copy(this.position);
      this.mesh.rotation.y = this.yaw;
      this.mesh.rotation.z = fall * (Math.PI / 2) * 0.92;
      this.mesh.position.y += fall * 0.12;
      this.character.setGliderVisible(false);
      return;
    }

    // Snap across a teleport (a respawn or the bus), otherwise spring.
    const gap = this.position.distanceTo(this.target);
    const k = Math.min(1, dt * 12);
    if (gap > 40) {
      this.position.copy(this.target);
    } else {
      this.position.x += (this.target.x - this.position.x) * k;
      this.position.y += (this.target.y - this.position.y) * k;
      this.position.z += (this.target.z - this.position.z) * k;
    }

    let delta = this.targetYaw - this.yaw;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    this.yaw += delta * Math.min(1, dt * 10);

    const moved = Math.hypot(this.position.x - this.lastX, this.position.z - this.lastZ);
    this.lastX = this.position.x;
    this.lastZ = this.position.z;
    const instant = moved / Math.max(0.001, dt);
    this.speed += (Math.min(12, instant) - this.speed) * Math.min(1, dt * 8);

    const gliding = this.motion === MOTION.glide;
    const freefall = this.motion === MOTION.fall;
    const airborne = gliding || freefall || this.motion === MOTION.air;

    this.character.setGliderVisible(gliding);
    this.character.pose(dt, {
      speed: this.speed,
      maxSpeed: 10,
      airborne,
      gliding,
      freefall,
      aiming: false,
      crouching: false,
      swimming: false,
      verticalSpeed: 0
    });

    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = this.yaw;
    this.mesh.rotation.z = 0;
  }

  /// A shot from the local player resolved against this body here; the server
  /// is still the one that decides whether it lands.
  takeDamage(amount, source) {
    if (this.dead) return;
    if (!source || !source.isPlayer) return;
    this.session.sendHit(this.id, amount);
  }

  dispose() {
    this.scene.root.remove(this.mesh);
    this.mesh.traverse((object) => {
      if (object.isMesh && object.geometry && !object.geometry.userData.persistent) {
        object.geometry.dispose();
      }
    });
    this.character.dispose();
  }
}

export class OnlineMatch {
  constructor(scene, session) {
    this.scene = scene;
    this.connection = session.connection;
    this.room = session.room;
    this.sessionId = session.sessionId || (this.room && this.room.sessionId);
    this.code = session.code || '';
    this.remotes = new Map();
    this.sendTimer = 0;
    this.lastHealth = 100;
    this.pill = null;
    this.disposed = false;
    this._roomUnbind = null;
    this._connectionUnbind = session.connection
      ? session.connection.onRoom((room) => {
        if (room && room !== this.room) this.rebind(room);
      })
      : null;

    this.buildPill();
    this.bound = false;
    if (this.room && this.room.state && this.room.state.players) this.bindRoom(this.room);
  }

  /// The schema arrives a moment after the join promise resolves, so binding
  /// waits for the first state rather than assuming it is already here.
  ensureBound() {
    if (this.bound) return true;
    const room = this.room;
    if (!room || !room.state || !room.state.players || !room.state.taken || !room.state.chests) {
      return false;
    }
    this.bindRoom(room);
    return true;
  }

  // --- HUD -------------------------------------------------------------------

  buildPill() {
    this.pill = document.createElement('div');
    this.pill.className = 'mp-pill';
    this.pill.textContent = 'ONLINE';
    const hud = document.getElementById('hud');
    if (hud) hud.appendChild(this.pill);
  }

  updatePill() {
    if (!this.pill) return;
    const status = this.connection ? this.connection.status : 'online';
    if (status === 'reconnecting') {
      this.pill.textContent = 'RECONNECTING…';
      this.pill.classList.add('warn');
      return;
    }
    this.pill.classList.remove('warn');
    const state = this.room && this.room.state;
    const count = state && state.players ? state.players.size : 1;
    this.pill.textContent = `ONLINE · ${count}${this.code ? ` · ${this.code}` : ''}`;
  }

  // --- Room binding ----------------------------------------------------------

  bindRoom(room) {
    if (!room || !room.state || !room.state.players) return;
    this.room = room;
    this.bound = true;
    if (this._roomUnbind) this._roomUnbind();

    const offAdd = room.state.players.onAdd((player, id) => {
      if (id === this.sessionId) return;
      if (this.remotes.has(id)) return;
      const remote = new RemotePlayer(this.scene, id, player, this);
      this.remotes.set(id, remote);
      this.scene.actors.push(remote);
    });

    const offRemove = room.state.players.onRemove((player, id) => {
      this.removeRemote(id);
    });

    // onAdd covers players who join later; seed the ones already here.
    room.state.players.forEach((player, id) => {
      if (id === this.sessionId || this.remotes.has(id)) return;
      const remote = new RemotePlayer(this.scene, id, player, this);
      this.remotes.set(id, remote);
      this.scene.actors.push(remote);
    });

    const offTakenAdd = room.state.taken.onAdd((id) => {
      this.scene.loot.removeById(String(id));
    });
    room.state.taken.forEach((id) => this.scene.loot.removeById(String(id)));

    const offChestAdd = room.state.chests.onAdd((index) => {
      this.scene.loot.openChestByIndex(index);
    });
    room.state.chests.forEach((index) => this.scene.loot.openChestByIndex(index));

    const onEliminated = (message) => this.handleEliminated(message);
    const onMatchOver = (message) => this.handleMatchOver(message);
    room.onMessage('eliminated', onEliminated);
    room.onMessage('matchover', onMatchOver);

    this._roomUnbind = () => {
      off(offAdd);
      off(offRemove);
      off(offTakenAdd);
      off(offChestAdd);
    };
  }

  rebind(room) {
    for (const id of [...this.remotes.keys()]) this.removeRemote(id);
    this.bound = false;
    if (room) {
      this.room = room;
      if (room.state && room.state.players) this.bindRoom(room);
    }
    this.scene.hud.showToast('Reconnected to the match', 2.5);
  }

  removeRemote(id) {
    const remote = this.remotes.get(id);
    if (!remote) return;
    const index = this.scene.actors.indexOf(remote);
    if (index >= 0) this.scene.actors.splice(index, 1);
    remote.dispose();
    this.remotes.delete(id);
  }

  // --- Events ----------------------------------------------------------------

  handleEliminated(message) {
    if (!message) return;
    const scene = this.scene;
    if (message.id === this.sessionId) {
      scene.onlinePlacement = message.placement || 1;
      scene.onlineTotal = scene.onlineTotal || 0;
      if (!scene.matchOver) scene.finishMatch(false, null);
      return;
    }

    if (message.byId === this.sessionId) {
      scene.hud.addKillFeed('You', message.name, 'ONLINE');
      scene.hud.showToast(`Eliminated ${message.name}`, 2);
    } else {
      scene.hud.addKillFeed(message.byName, message.name, 'ONLINE');
    }
  }

  handleMatchOver(message) {
    const scene = this.scene;
    if (scene.matchOver) return;
    const victory = message && message.winnerId === this.sessionId;
    scene.onlinePlacement = victory ? 1 : (scene.onlinePlacement || scene.aliveCount);
    scene.finishMatch(victory, null);
  }

  // --- Actions ---------------------------------------------------------------

  sendHit(targetId, damage) {
    if (!this.room) return;
    this.room.send('hit', { target: targetId, damage: Math.round(damage) });
  }

  sendLoot(id) {
    if (!this.room || !id) return;
    this.room.send('loot', { id });
  }

  sendChest(index) {
    if (!this.room || index === undefined || index === null) return;
    this.room.send('chest', { index });
  }

  // --- Frame -----------------------------------------------------------------

  localMotion() {
    const player = this.scene.player;
    if (!player) return MOTION.idle;
    if (player.dead) return MOTION.dead;
    if (player.state === 'freefall') return MOTION.fall;
    if (player.state === 'gliding') return MOTION.glide;
    if (player.state !== 'ground') return MOTION.idle;
    if (!player.body.onGround) return MOTION.air;
    const speed = player.poseState ? player.poseState.speed : 0;
    if (speed > 7) return MOTION.run;
    if (speed > 0.6) return MOTION.walk;
    return MOTION.idle;
  }

  update(dt) {
    if (this.disposed) return;
    if (!this.ensureBound()) return;
    const state = this.room && this.room.state;
    if (!state || !state.players) return;

    this.sendTimer += dt;
    if (this.sendTimer >= 1 / NET.sendHz) {
      this.sendTimer = 0;
      const player = this.scene.player;
      if (player && this.room) {
        this.room.send('s', {
          x: Math.round(player.position.x * 100) / 100,
          y: Math.round(player.position.y * 100) / 100,
          z: Math.round(player.position.z * 100) / 100,
          yaw: Math.round(player.yaw * 1000) / 1000,
          motion: this.localMotion()
        });
      }
    }

    for (const remote of this.remotes.values()) {
      const player = state.players.get(remote.id);
      if (player) remote.read(player);
      remote.update(dt);
    }

    this.applyWorld(state);
    this.updatePill();
  }

  applyWorld(state) {
    const scene = this.scene;

    // The storm is the server's: copy its shape and let the local visuals catch
    // up. `Storm.update` stops advancing phases while it is authoritative.
    if (scene.storm) {
      scene.storm.applyServer({
        phase: state.stormPhase,
        state: state.stormState,
        radius: state.stormRadius,
        x: state.stormX,
        z: state.stormZ,
        timer: state.stormTimer,
        targetRadius: state.stormTargetRadius,
        targetX: state.stormTargetX,
        targetZ: state.stormTargetZ,
        damage: state.stormDamage
      });
    }

    if (scene.bus && state.phase === 'bus') {
      scene.bus.setNetworkProgress(state.busProgress);
    }

    const me = state.players.get(this.sessionId);
    scene.onlineTotal = state.total || state.players.size;
    if (me) {
      const inventory = scene.player.inventory;
      if (me.health < this.lastHealth - 0.5) {
        scene.hud.flashDamage();
        if (scene.player) scene.player.damageFlash = 0.5;
      }
      this.lastHealth = me.health;
      inventory.health = me.health;
      inventory.shield = me.shield;
      scene.player.kills = me.kills;
      scene.hud.setKills(me.kills);

      if (me.dead && !scene.matchOver) {
        scene.onlinePlacement = scene.onlinePlacement || Math.max(1, state.alive + 1);
        scene.finishMatch(false, null);
      }
    }

    scene.hud.setAlive(Math.max(1, state.alive));

    if (state.phase === 'ended' && !scene.matchOver) {
      const victory = state.winnerId === this.sessionId;
      scene.onlinePlacement = victory ? 1 : (scene.onlinePlacement || 1);
      scene.finishMatch(victory, null);
    }
  }

  dispose() {
    this.disposed = true;
    if (this._roomUnbind) this._roomUnbind();
    if (this._connectionUnbind) this._connectionUnbind();
    for (const id of [...this.remotes.keys()]) this.removeRemote(id);
    if (this.pill) this.pill.remove();
    this.pill = null;
  }
}
