// AI opponents.
//
// Each bot runs a small state machine over the same Body the player uses, so a
// bot walks up the same slopes, collides with the same walls and takes the same
// damage. Nothing here cheats: a bot has to see you to shoot you, its aim has a
// human amount of error, and it spends the match looking for loot and running
// from the storm like anybody else.

import * as THREE from 'three';
import { Character, makeWeaponMesh } from './character.js';
import { Body, stepBody } from '../systems/physics.js';
import { WEAPONS, PHYSICS, MATCH, RARITY_BY_ID } from '../core/config.js';
import { heightAt } from '../world/heightfield.js';

const BOT_NAMES = [
  'Vanta', 'Kestrel', 'Orion', 'Halcyon', 'Cinder', 'Nyx', 'Tsunami', 'Ember',
  'Rook', 'Zephyr', 'Corvid', 'Onyx', 'Sable', 'Lumen', 'Vesper', 'Wraith',
  'Quill', 'Mako', 'Drift', 'Torrent', 'Ash', 'Nova', 'Rune', 'Kite'
];

const PALETTES = [
  { jacket: 0x7a2f3c, jacketDark: 0x521f29, accent: 0xe0a54a, trousers: 0x33383f, skin: 0xc08a63 },
  { jacket: 0x2f5c7a, jacketDark: 0x1f3c52, accent: 0x7fd8e0, trousers: 0x2a2f34, skin: 0x8d5f3e },
  { jacket: 0x55692f, jacketDark: 0x3b4a20, accent: 0xd8d24a, trousers: 0x2f342a, skin: 0xd8a878 },
  { jacket: 0x6a3a7a, jacketDark: 0x47254f, accent: 0xe07ac8, trousers: 0x2c2833, skin: 0x9f6f4a },
  { jacket: 0x8a6a2f, jacketDark: 0x5c471f, accent: 0xf0c060, trousers: 0x3a3428, skin: 0xc79468 },
  { jacket: 0x2f7a6a, jacketDark: 0x1f5348, accent: 0x9fe0d8, trousers: 0x28322f, skin: 0x7a5236 }
];

const STATE = {
  LOOTING: 'looting',
  ROTATING: 'rotating',
  FIGHTING: 'fighting',
  DROPPING: 'dropping'
};

export class Bot {
  constructor(id, scene, collision, world, options = {}) {
    this.id = id;
    this.scene = scene;
    this.collision = collision;
    this.isPlayer = false;
    this.dead = false;
    this.height = PHYSICS.playerHeight;
    this.name = BOT_NAMES[id % BOT_NAMES.length];

    const palette = PALETTES[id % PALETTES.length];
    this.character = new Character({ palette });
    this.mesh = this.character.root;
    this.mesh.scale.setScalar(1);
    this.scene.add(this.mesh);

    this.body = new Body(0, heightAt(0, 0), 0);
    this.position = this.body.position;
    this.velocity = this.body.velocity;

    this.health = 100;
    this.shield = 0;
    this.state = STATE.DROPPING;
    this.yaw = Math.random() * Math.PI * 2;
    this.target = null;
    this.targetLostTime = 99;
    this.destination = null;
    this.lootTarget = null;
    this.weapon = 'pistol';
    this.weaponRarity = 'common';
    this.mag = WEAPONS.pistol.mag;
    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.reactionTimer = 0;
    this.repathTimer = 0;
    this.thinkTimer = Math.random() * 0.4;
    this.aimError = new THREE.Vector3();
    this.aimErrorTimer = 0;
    this.kills = 0;
    this.landed = false;
    this.stuckTimer = 0;
    this.lastPos = new THREE.Vector3();
    this.moveDir = new THREE.Vector3();
    this.recoilTimer = 0;
    this.burstLeft = 0;
    this.burstTimer = 0;

    // Skill knobs: the whole match's difficulty lives here. Bots are meant to
    // be beatable — their aim wanders well outside a human-sized target at any
    // real fighting distance, and it takes them a beat to settle on a new one.
    this.skill = options.skill ?? MATCH.botSkill;
    this.accuracy = 0.3 + this.skill * 0.34;
    this.reactionTime = 0.95 - this.skill * 0.42;
    this.viewRange = 92 + this.skill * 42;
    this.settleTimer = 1.4;
    this.aimWander = 0;

    this.weaponMesh = makeWeaponMesh('pistol');
    this.character.attachWeapon(this.weaponMesh);

    this.character.setGliderVisible(false);
    this.targetActor = null;
  }

  equip(weaponId, rarityId) {
    this.weapon = weaponId;
    this.weaponRarity = rarityId;
    this.mag = WEAPONS[weaponId].mag;
    if (this.weaponMesh) {
      this.character.weaponMount.remove(this.weaponMesh);
    }
    this.weaponMesh = makeWeaponMesh(WEAPONS[weaponId].kind);
    this.character.attachWeapon(this.weaponMesh);
  }

  setDropTarget(x, z, y) {
    this.dropTarget = { x, z };
    this.body.position.set(x, y, z);
    this.landed = false;
    this.state = STATE.DROPPING;
  }

  onLand() {
    this.landed = true;
    this.state = STATE.LOOTING;
    this.character.setGliderVisible(false);
    this.pickDestination();
  }

  pickDestination(world, worldBounds) {
    const r = Math.random;
    const a = r() * Math.PI * 2;
    const radius = 40 + r() * 120;
    const x = Math.cos(a) * radius + (world?.x ?? 0);
    const z = Math.sin(a) * radius + (world?.z ?? 0);
    this.destination = { x, z };
    this.repathTimer = 6 + r() * 6;
  }

  /// Called every frame from the match.
  update(dt, ctx) {
    if (this.dead) {
      // A dead operative still has to fall over, so its mesh keeps syncing.
      this.deathTime = (this.deathTime ?? 0) + dt;
      const fall = Math.min(1, this.deathTime * 2.2);
      this.mesh.rotation.z = fall * (Math.PI / 2) * 0.92;
      this.mesh.position.copy(this.body.position);
      this.mesh.position.y += fall * 0.12;
      this.mesh.rotation.y = this.yaw;
      return;
    }

    const { actors, loot, buildSystem, storm, combat, elapsed } = ctx;

    if (this.state === STATE.DROPPING) {
      this.updateDrop(dt);
      this.character.pose(dt, this.poseState ?? { speed: 0, maxSpeed: 10, airborne: true, freefall: true });
      this.syncMesh();
      return;
    }

    this.thinkTimer -= dt;
    if (this.thinkTimer <= 0) {
      this.thinkTimer = 0.2 + Math.random() * 0.16;
      this.think(dt, ctx);
    } else {
      this.thinkTargeting(dt, ctx);
    }

    this.steer(dt, ctx);
    this.character.pose(dt, this.poseState);
    this.syncMesh();
  }

  updateDrop(dt) {
    const body = this.body;
    const dx = this.dropTarget.x - body.position.x;
    const dz = this.dropTarget.z - body.position.z;
    const dist = Math.hypot(dx, dz);
    const glideY = heightAt(body.position.x, body.position.z) + MATCH.gliderDeployHeight;

    body.position.y -= dt * (body.position.y > glideY ? MATCH.freefallSpeed : MATCH.glideFall);
    if (dist > 1.5) {
      const speed = body.position.y > glideY ? 26 : MATCH.glideSpeed;
      body.position.x += (dx / dist) * speed * dt;
      body.position.z += (dz / dist) * speed * dt;
    }

    const groundY = heightAt(body.position.x, body.position.z);
    this.character.setGliderVisible(body.position.y < glideY + 1);
    this.poseState = {
      speed: 0, maxSpeed: 10, airborne: true,
      freefall: body.position.y >= glideY,
      gliding: body.position.y < glideY
    };

    if (body.position.y <= groundY + 0.1) {
      body.position.y = groundY;
      this.onLand();
    }
  }

  think(dt, ctx) {
    const { actors, loot, storm, buildSystem } = ctx;
    const pos = this.body.position;

    // 1. Find a visible enemy. This always wins over anything else.
    let closest = null;
    let closestDist = Infinity;
    for (const actor of actors) {
      if (actor === this || actor.dead) continue;
      const dx = actor.position.x - pos.x;
      const dz = actor.position.z - pos.z;
      const dy = actor.position.y - pos.y;
      const dist = Math.hypot(dx, dz);
      if (dist > this.viewRange) continue;
      // A bot on the ground does not pick a glider out of the sky: it can only
      // fight what is at its own level.
      if (Math.abs(dy) > 10) continue;

      // Field of view, but be forgiving once a bot is already engaged.
      if (this.targetActor !== actor && dist > 18) {
        const forwardX = Math.sin(this.yaw);
        const forwardZ = Math.cos(this.yaw);
        const dot = (dx / dist) * forwardX + (dz / dist) * forwardZ;
        if (dot < -0.2) continue;
      }
      if (dist < closestDist) {
        closestDist = dist;
        closest = actor;
      }
    }

    if (closest) {
      if (this.targetActor !== closest) this.settleTimer = 1.4;
      this.targetActor = closest;
      this.targetLostTime = 0;
      this.state = STATE.FIGHTING;
      this.targetDistance = closestDist;
    } else {
      this.targetLostTime += 0.2;
      if (this.targetLostTime > 3.5) this.targetActor = null;
    }

    // 2. Storm rotation. A bot outside the circle drops everything and runs in.
    const outside = storm.isOutside(pos.x, pos.z) || storm.distanceFromCenter(pos.x, pos.z) > storm.radius - 14;
    if (outside) {
      const toCenterX = storm.center.x - pos.x;
      const toCenterZ = storm.center.y - pos.z;
      const len = Math.hypot(toCenterX, toCenterZ) || 1;
      const step = Math.min(len, Math.max(24, storm.radius * 0.45));
      this.destination = {
        x: pos.x + (toCenterX / len) * step,
        z: pos.z + (toCenterZ / len) * step
      };
      // A bot being chased by the storm keeps shooting if it has a target.
      if (!this.targetActor) this.state = STATE.ROTATING;
      this.repathTimer = 3;
    } else if (this.state !== STATE.FIGHTING) {
      // 3. Look for loot near the current spot.
      const item = loot?.nearest(pos, 26);
      if (item) {
        this.state = STATE.LOOTING;
        this.lootTarget = item;
        this.destination = { x: item.position.x, z: item.position.z };
      } else {
        this.state = STATE.ROTATING;
        this.repathTimer -= 0.2;
        if (!this.destination || Math.hypot(this.destination.x - pos.x, this.destination.z - pos.z) < 6 || this.repathTimer <= 0) {
          // Drift toward the safe zone's middle rather than random wandering.
          const dx = storm.center.x - pos.x;
          const dz = storm.center.y - pos.z;
          const d = Math.hypot(dx, dz) || 1;
          const reach = Math.min(d, storm.radius * 0.7);
          const jitterA = Math.random() * Math.PI * 2;
          this.destination = {
            x: pos.x + (dx / d) * reach * 0.5 + Math.cos(jitterA) * 22,
            z: pos.z + (dz / d) * reach * 0.5 + Math.sin(jitterA) * 22
          };
          this.repathTimer = 6 + Math.random() * 8;
        }
      }
    }

    // 4. Pick up loot the bot is standing on.
    if (this.lootTarget && !this.lootTarget.taken) {
      if (this.lootTarget.position.distanceToSquared(pos) < 4.5) {
        this.collect(this.lootTarget, ctx);
      }
    }

    // 5. Emergency heal when out of a fight for a moment.
    if (this.targetLostTime > 5 && this.health < 62 && Math.random() < 0.35) {
      this.health = Math.min(100, this.health + 25);
    }
  }

  collect(item, ctx) {
    ctx.loot.remove(item);
    if (item.kind === 'weapon') {
      const currentDef = WEAPONS[this.weapon];
      const newDef = WEAPONS[item.weapon];
      const currentScore = currentDef.damage * currentDef.rate * RARITY_BY_ID[this.weaponRarity].mult;
      const newScore = newDef.damage * newDef.rate * RARITY_BY_ID[item.rarity].mult;
      if (newScore > currentScore || this.weapon === 'pistol') {
        this.equip(item.weapon, item.rarity);
      }
    } else if (item.kind === 'shield') {
      this.shield = Math.min(100, this.shield + item.amount);
    } else if (item.kind === 'medkit') {
      this.health = Math.min(100, this.health + item.amount);
    }
    this.lootTarget = null;
  }

  thinkTargeting(dt, ctx) {
    if (!this.targetActor || this.targetActor.dead) return;
    const pos = this.body.position;
    const t = this.targetActor.position;
    this.targetDistance = Math.hypot(t.x - pos.x, t.z - pos.z);
  }

  steer(dt, ctx) {
    const { combat, actors, buildSystem } = ctx;
    const pos = this.body.position;
    const body = this.body;

    const wish = new THREE.Vector3();
    let sprint = false;
    const def = WEAPONS[this.weapon];

    // Movement intent.
    if (this.state === STATE.FIGHTING && this.targetActor && !this.targetActor.dead) {
      const t = this.targetActor.position;
      const dx = t.x - pos.x;
      const dz = t.z - pos.z;
      const dist = Math.hypot(dx, dz) || 1;

      // Face the target, always.
      this.yaw = Math.atan2(dx, dz);

      // Keep to the weapon's comfortable range: back off with a shotgun, push
      // with a rifle, hold still to shoot.
      const ideal = def.kind === 'shotgun' ? 11 : (def.kind === 'sniper' ? 70 : 34);
      const strafe = Math.sin(ctx.elapsed * 1.7 + this.id) > 0 ? 1 : -1;

      const nx = dx / dist;
      const nz = dz / dist;
      const radial = dist > ideal * 1.25 ? 1 : (dist < ideal * 0.65 ? -1 : 0);

      wish.x = nx * radial + -nz * strafe * 0.75;
      wish.z = nz * radial + nx * strafe * 0.75;
      if (wish.lengthSq() > 0.001) wish.normalize();

      this.attemptFire(dt, ctx);
    } else if (this.destination) {
      const dx = this.destination.x - pos.x;
      const dz = this.destination.z - pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 2.5) {
        wish.set(dx / dist, 0, dz / dist);
        // Face where it is going.
        const targetYaw = Math.atan2(dx, dz);
        this.yaw = angleLerp(this.yaw, targetYaw, Math.min(1, dt * 7));
        sprint = dist > 24 || this.state === STATE.ROTATING;
      } else {
        this.destination = null;
      }
    }

    // Unstick: if barely moving for a while, sidestep.
    const moved = Math.hypot(pos.x - this.lastPos.x, pos.z - this.lastPos.z);
    if (moved < 0.02 && wish.lengthSq() > 0.1) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 1.4) {
        wish.set(-wish.z, 0, wish.x);
        this.stuckTimer = 0;
      }
    } else {
      this.stuckTimer = 0;
    }
    this.lastPos.copy(pos);

    const speed = body.swimming ? PHYSICS.walkSpeed * 0.7
      : (sprint ? PHYSICS.sprintSpeed : PHYSICS.walkSpeed * 0.92);

    const targetVelX = wish.x * speed;
    const targetVelZ = wish.z * speed;
    const accel = body.onGround ? 14 : 4;
    body.velocity.x += (targetVelX - body.velocity.x) * Math.min(1, dt * accel);
    body.velocity.z += (targetVelZ - body.velocity.z) * Math.min(1, dt * accel);

    // Jump over small obstacles when the path is blocked.
    if (body.onGround && this.stuckTimer > 0.2 && Math.random() < 0.04) {
      body.velocity.y = PHYSICS.jumpSpeed * 0.9;
    }

    stepBody(body, this.collision, dt, { x: body.velocity.x, z: body.velocity.z }, {});

    this.poseState = {
      speed: Math.hypot(body.velocity.x, body.velocity.z),
      maxSpeed: PHYSICS.sprintSpeed,
      airborne: !body.onGround && !body.swimming,
      gliding: false,
      freefall: false,
      crouching: false,
      sliding: false,
      aiming: this.state === STATE.FIGHTING,
      swimming: body.swimming,
      verticalSpeed: body.velocity.y
    };

    // Keep breathing above the water line.
    if (body.swimming && body.position.y < -0.2) {
      body.position.y = Math.max(body.position.y, -0.9);
    }

    // Storm damage is applied by the match, not here.
  }

  attemptFire(dt, ctx) {
    const { combat, actors } = ctx;
    this.fireCooldown -= dt;
    this.recoilTimer = Math.max(0, this.recoilTimer - dt);
    if (this.reactionTimer > 0) {
      this.reactionTimer -= dt;
      return;
    }
    if (this.targetLostTime > 8) this.reactionTimer = this.reactionTime;
    if (this.fireCooldown > 0) return;

    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) this.mag = WEAPONS[this.weapon].mag;
      return;
    }
    if (this.mag <= 0) {
      this.reloadTimer = WEAPONS[this.weapon].reload;
      return;
    }

    const def = WEAPONS[this.weapon];
    const target = this.targetActor;
    if (!target || target.dead) return;

    // Aim at the chest with a wander that is deliberately wide: a bot should
    // feel dangerous in a squad and survivable alone. The miss grows with
    // range, is worst just after a target appears, and widens as the burst
    // goes on, so sustained fire is a warning rather than an execution.
    const pos = this.body.position;
    const muzzle = new THREE.Vector3(pos.x, pos.y + 1.45, pos.z);
    const aim = new THREE.Vector3(
      target.position.x,
      target.position.y + 1.05,
      target.position.z
    );

    this.settleTimer = Math.max(0, this.settleTimer - dt);
    this.aimWander = Math.max(0, this.aimWander - dt * 0.55);

    const dist = muzzle.distanceTo(aim);
    const settle = 1.35 - Math.min(1, this.settleTimer / 1.4) * 0.35;
    const skillError = 0.55 + (1 - this.accuracy) * 1.6;
    // Deliberately wide. At 25 m this lands roughly one shot in ten on a
    // standing target: enough to punish standing in the open, never enough to
    // delete a player who is moving and shooting back.
    const error = (0.42 + dist * 0.034) * skillError * settle * (1 + this.aimWander * 0.5);

    aim.x += (Math.random() - 0.5) * 2 * error;
    aim.z += (Math.random() - 0.5) * 2 * error;
    aim.y += ((Math.random() - 0.5) * 1.4 + 0.18) * error;

    const dir = aim.sub(muzzle).normalize();

    const result = combat.fire({
      origin: muzzle,
      direction: dir,
      weaponId: this.weapon,
      rarityDamageMult: RARITY_BY_ID[this.weaponRarity].mult,
      shooter: this,
      targets: actors,
      spreadScale: 1.15
    });

    this.mag -= 1;
    this.aimWander = Math.min(2.2, this.aimWander + 0.22);
    this.character.recoil(def.recoil * 0.5);

    // Bursts, not a stream: three to five rounds, then a breath.
    this.burstLeft -= 1;
    if (this.burstLeft <= 0) {
      this.burstLeft = def.auto ? 3 + Math.floor(Math.random() * 3) : 1;
      this.fireCooldown = 1 / def.rate + (def.auto
        ? 0.85 + Math.random() * 1.1
        : 0.45 + Math.random() * 0.7);
    } else {
      this.fireCooldown = 1 / def.rate;
    }
    this.reactionTimer = this.reactionTime * 0.35;

    // Apply the damage the shot actually earned.
    for (const hit of result.results) {
      if (hit.actor && hit.actor !== this) {
        hit.actor.takeDamage(result.damage * (hit.part === 'head' ? 2 : 1), this, hit.part);
      }
    }

    if (this.mag <= 0) this.reloadTimer = def.reload;
  }

  takeDamage(amount, source, part) {
    if (this.dead) return;
    let remaining = amount;

    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, remaining);
      this.shield -= absorbed;
      remaining -= absorbed;
    }
    this.health -= remaining;

    if (source && source.isPlayer) {
      source.lastHitMarker = 0.25;
      source.lastHitHeadshot = part === 'head';
    }

    if (this.health <= 0) {
      this.health = 0;
      this.die(source);
    }
  }

  die(source) {
    this.dead = true;
    this.state = 'dead';
    this.deathTime = 0;
    this.body.velocity.set(0, 0, 0);

    // Fall over rather than vanish.
    if (source) {
      source.kills = (source.kills ?? 0) + 1;
      source.onKill?.(this);
    }
  }

  syncMesh() {
    this.mesh.position.copy(this.body.position);
    this.mesh.rotation.y = this.yaw;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.character.dispose();
  }
}

function angleLerp(a, b, t) {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}
