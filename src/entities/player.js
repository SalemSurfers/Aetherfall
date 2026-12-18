// The player's operative: movement, camera, shooting, building, looting and
// the bus/drop/glider sequence.
//
// Everything the player does goes through this class, so there is one place to
// look when a control misbehaves.

import * as THREE from 'three';
import { Character, makeWeaponMesh } from './character.js';
import { Body, stepBody } from '../systems/physics.js';
import { Inventory } from '../systems/inventory.js';
import { WEAPONS, PHYSICS, MATCH, RARITY_BY_ID, BUILD } from '../core/config.js';
import { heightAt, biomeAt } from '../world/heightfield.js';

const PALETTE = {
  skin: 0xc08a63,
  jacket: 0x2f4f56,
  jacketDark: 0x22383d,
  vest: 0x2b3138,
  trousers: 0x39424a,
  boots: 0x1e2226,
  accent: 0xe0a54a,
  hair: 0x241d19
};

export class Player {
  constructor(scene, collision, cameraRig) {
    this.scene = scene;
    this.collision = collision;
    this.cameraRig = cameraRig;
    this.isPlayer = true;
    this.name = 'You';
    this.height = PHYSICS.playerHeight;

    this.character = new Character({ palette: PALETTE });
    this.mesh = this.character.root;
    this.scene.add(this.mesh);

    this.body = new Body(0, 40, 0);
    this.position = this.body.position;
    this.velocity = this.body.velocity;

    this.inventory = new Inventory();
    this.inventory.addMaterials(BUILD.startMaterials);

    this.state = 'bus';      // bus | freefall | gliding | ground | dead
    this.yaw = 0;
    this.kills = 0;
    this.dead = false;

    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.reloading = false;
    this.buildCooldown = 0;
    this.slideTimer = 0;
    this.slideCooldown = 0;
    this.sprintHeld = false;
    this.lastHitMarker = 0;
    this.lastHitHeadshot = false;
    this.damageFlash = 0;

    this.weaponMesh = null;
    this.equipVisual();

    this.character.setGliderVisible(false);

    this.wish = new THREE.Vector3();
    this.aimOrigin = new THREE.Vector3();
    this.aimDirection = new THREE.Vector3();
    this.camForward = new THREE.Vector3();
    this.camRight = new THREE.Vector3();
    this.tmp = new THREE.Vector3();
    this.ray = { origin: new THREE.Vector3(), direction: new THREE.Vector3() };

    this.onBus = null;
    this.hardLand = 0;
    this.lastGroundTag = 'terrain';
    this.footstepPhase = 0;
    this.onFootstep = null;
  }

  get isGrounded() {
    return this.body.onGround;
  }

  equipVisual() {
    const slot = this.inventory.current;
    const kind = slot ? WEAPONS[slot.weapon].kind : 'pistol';
    if (this.weaponMesh) this.character.weaponMount.remove(this.weaponMesh);
    this.weaponMesh = makeWeaponMesh(kind);
    this.character.attachWeapon(this.weaponMesh);
    if (!slot) this.weaponMesh.visible = false;
    else this.weaponMesh.visible = true;
  }

  /// Puts the player on the bus: not yet in the world.
  enterBus(bus) {
    this.state = 'bus';
    this.bus = bus;
  }

  /// Leaves the bus and starts the fall toward `target`.
  jumpFromBus() {
    if (this.state !== 'bus') return false;
    this.state = 'freefall';
    const p = this.bus.position;
    this.body.position.set(p.x, p.y, p.z);
    // Carry the bus's forward speed into the fall, so the player peels away
    // from the bus instead of dropping straight out of its roof.
    this.body.velocity.set(
      this.bus.direction.x * this.bus.speed * 0.7,
      0,
      this.bus.direction.z * this.bus.speed * 0.7
    );
    this.yaw = this.cameraRig.yaw + Math.PI;
    this.character.setGliderVisible(false);
    return true;
  }

  update(dt, ctx) {
    if (this.dead) return;

    const { frame, combat, actors, loot, buildSystem, storm, elapsed } = ctx;

    // Camera yaw is the authority on facing while aiming and shooting.
    this.cameraRig.addLook(frame.lookX, frame.lookY);

    if (this.state === 'bus') {
      this.updateOnBus(dt, ctx);
      return;
    }

    if (this.state === 'freefall' || this.state === 'gliding') {
      this.updateAirborne(dt, ctx);
      return;
    }

    this.updateGround(dt, ctx);
  }

  updateOnBus(dt, ctx) {
    // Ride with the bus so the camera has something to hold on to.
    const p = this.bus.position;
    this.body.position.set(p.x, p.y, p.z);
    this.mesh.position.copy(p);
    this.mesh.visible = false;
    this.yaw = this.cameraRig.yaw + Math.PI;

    if (ctx.frame.jump) {
      const jumped = this.jumpFromBus();
      if (jumped) ctx.onJumpFromBus?.();
    }
    this.poseState = { speed: 0, maxSpeed: 10, airborne: false };
    this.character.pose(dt, this.poseState);
  }

  updateAirborne(dt, ctx) {
    const body = this.body;
    const { frame } = ctx;
    this.mesh.visible = true;

    const groundY = heightAt(body.position.x, body.position.z);
    const altitude = body.position.y - groundY;

    if (this.state === 'freefall') {
      // Dive is a steep, fast fall; the default is a flat belly-to-earth coast.
      const diving = frame.crouch || frame.move.y < -0.4;
      const fallSpeed = diving ? MATCH.freefallSpeed * 1.55 : MATCH.freefallSpeed;

      body.velocity.y += (-fallSpeed - body.velocity.y) * Math.min(1, dt * 1.6);

      // Horizontal control: the bus's momentum plus steering.
      const forward = this.camForward.set(
        -Math.sin(this.cameraRig.yaw), 0, -Math.cos(this.cameraRig.yaw)
      );
      const right = this.camRight.set(
        Math.cos(this.cameraRig.yaw), 0, -Math.sin(this.cameraRig.yaw)
      );

      const steerSpeed = diving ? 16 : 34;
      const targetX = (forward.x * -frame.move.y + right.x * frame.move.x) * steerSpeed;
      const targetZ = (forward.z * -frame.move.y + right.z * frame.move.x) * steerSpeed;

      body.velocity.x += (targetX - body.velocity.x) * Math.min(1, dt * 1.4);
      body.velocity.z += (targetZ - body.velocity.z) * Math.min(1, dt * 1.4);

      body.position.x += body.velocity.x * dt;
      body.position.y += body.velocity.y * dt;
      body.position.z += body.velocity.z * dt;

      // Deploy automatically at the low altitude, exactly as the brief asks.
      // Not on a button press: the same tap that leaves the bus must not pop
      // the glider at the top of the fall.
      if (altitude < MATCH.gliderDeployHeight) {
        this.deployGlider(ctx);
      }
    } else {
      // Gliding: gentle descent, full horizontal steering.
      body.velocity.y += (-MATCH.glideFall - body.velocity.y) * Math.min(1, dt * 2.5);

      const forward = this.camForward.set(
        -Math.sin(this.cameraRig.yaw), 0, -Math.cos(this.cameraRig.yaw)
      );
      const right = this.camRight.set(
        Math.cos(this.cameraRig.yaw), 0, -Math.sin(this.cameraRig.yaw)
      );
      const boost = frame.sprint ? 1.5 : 1;
      const targetX = (forward.x * -frame.move.y + right.x * frame.move.x) * MATCH.glideSpeed * boost;
      const targetZ = (forward.z * -frame.move.y + right.z * frame.move.x) * MATCH.glideSpeed * boost;

      body.velocity.x += (targetX - body.velocity.x) * Math.min(1, dt * 2.2);
      body.velocity.z += (targetZ - body.velocity.z) * Math.min(1, dt * 2.2);

      body.position.x += body.velocity.x * dt;
      body.position.y += body.velocity.y * dt;
      body.position.z += body.velocity.z * dt;
    }

    // Face the direction of travel. The model is built facing +Z, so its yaw
    // is atan2(x, z) of whatever it is moving toward.
    const travelYaw = Math.atan2(body.velocity.x, body.velocity.z);
    this.yaw = angleLerp(this.yaw, travelYaw, Math.min(1, dt * 4));

    this.mesh.position.copy(body.position);
    this.mesh.rotation.y = this.yaw;

    this.poseState = {
      speed: Math.hypot(body.velocity.x, body.velocity.z),
      maxSpeed: 30,
      airborne: true,
      freefall: this.state === 'freefall',
      gliding: this.state === 'gliding',
      verticalSpeed: body.velocity.y
    };
    this.character.pose(dt, this.poseState);

    // Touch down.
    if (body.position.y <= groundY + 0.05) {
      this.land(ctx);
    }
  }

  deployGlider(ctx) {
    if (this.state === 'gliding') return;
    this.state = 'gliding';
    this.character.setGliderVisible(true);
    this.body.velocity.y = Math.min(this.body.velocity.y, -MATCH.glideFall);
    ctx.onGliderDeploy?.();
  }

  land(ctx) {
    this.state = 'ground';
    this.body.position.y = heightAt(this.body.position.x, this.body.position.z);
    this.body.velocity.y = 0;
    this.body.onGround = true;
    this.character.setGliderVisible(false);
    this.character.land(1.4);
    ctx.onLand?.();
  }

  /// The material under the feet, for the footstep sound and the landing dust.
  surfaceUnderfoot() {
    if (this.body.swimming || this.body.inWater) return 'water';
    const tag = this.body.supportTag;
    if (tag === 'pier') return 'wood';
    if (tag && tag !== 'terrain') return 'stone';

    const { x, z } = this.body.position;
    const biome = biomeAt(x, z);
    if (biome === 'beach' || biome === 'shore') return 'sand';
    if (biome === 'rock' || biome === 'cliff' || biome === 'snow') return 'stone';
    if (biome === 'forest') return 'dirt';
    if (biome === 'field') return 'dirt';
    return 'grass';
  }

  updateGround(dt, ctx) {
    const { frame, combat, actors, loot, buildSystem, storm, elapsed, collision } = ctx;
    const body = this.body;
    this.mesh.visible = true;
    const aiming = frame.aim && !this.isBuilding;


    // --- Movement intent ----------------------------------------------------
    const forward = this.camForward.set(
      -Math.sin(this.cameraRig.yaw), 0, -Math.cos(this.cameraRig.yaw)
    );
    const right = this.camRight.set(
      Math.cos(this.cameraRig.yaw), 0, -Math.sin(this.cameraRig.yaw)
    );

    const wish = this.wish.set(0, 0, 0);
    wish.addScaledVector(forward, -frame.move.y);
    wish.addScaledVector(right, frame.move.x);
    const wishLength = wish.length();
    if (wishLength > 1) wish.divideScalar(wishLength);
    this.aiming = aiming;

    const moving = wishLength > 0.05;
    this.sprinting = frame.sprint && moving && !aiming && !this.reloading;

    // --- Sliding ------------------------------------------------------------
    if (this.slideCooldown > 0) this.slideCooldown -= dt;
    const sliding = this.slideTimer > 0;

    if (this.slideTimer > 0) {
      this.slideTimer -= dt;
      if (this.slideTimer <= 0) this.slideCooldown = 0.5;
    } else if (frame.crouch && this.sprinting && body.onGround && this.slideCooldown <= 0 && !sliding) {
      this.slideTimer = PHYSICS.slideTime;
    }

    // --- Speed --------------------------------------------------------------
    let speed = PHYSICS.walkSpeed;
    if (aiming) speed = PHYSICS.walkSpeed * 0.62;
    else if (this.slideTimer > 0) speed = PHYSICS.slideSpeed;
    else if (this.crouching) speed = PHYSICS.crouchSpeed;
    else if (this.sprinting) speed = PHYSICS.sprintSpeed;
    if (body.swimming) speed = PHYSICS.walkSpeed * 0.6;

    this.crouching = frame.crouch && !this.sprinting && !(this.slideTimer > 0) && body.onGround;

    // Preserve slide momentum, then bleed it off.
    if (this.slideTimer > 0) {
      const dir = wish.lengthSq() > 0.01 ? wish : new THREE.Vector3(
        Math.sin(this.yaw), 0, Math.cos(this.yaw)
      );
      body.velocity.x = dir.x * speed;
      body.velocity.z = dir.z * speed;
    } else {
      const accel = body.onGround ? (moving ? 16 : 12) : 3.5;
      const targetX = wish.x * speed;
      const targetZ = wish.z * speed;
      body.velocity.x += (targetX - body.velocity.x) * Math.min(1, dt * accel);
      body.velocity.z += (targetZ - body.velocity.z) * Math.min(1, dt * accel);
    }

    // --- Jump ---------------------------------------------------------------
    if (frame.jump && body.onGround && !body.swimming) {
      body.velocity.y = PHYSICS.jumpSpeed;
      body.onGround = false;
      ctx.onJump?.();
    }

    // --- Integrate ----------------------------------------------------------
    stepBody(body, collision, dt, {
      x: body.velocity.x,
      z: body.velocity.z
    }, {
      onHardLand: (impact) => {
        this.hardLand = impact;
        ctx.onHardLand?.(impact);
      }
    });

    // The camera yaw is the facing while aiming or shooting; otherwise the body
    // turns to face its own travel.
    if (aiming || frame.fire) {
      this.yaw = this.cameraRig.yaw + Math.PI;
    } else if (moving) {
      const travelYaw = Math.atan2(wish.x, wish.z);
      this.yaw = angleLerp(this.yaw, travelYaw, Math.min(1, dt * 10));
    }

    this.mesh.position.copy(body.position);
    this.mesh.rotation.y = this.yaw;

    // --- Pose ---------------------------------------------------------------
    this.poseState = {
      speed: Math.hypot(body.velocity.x, body.velocity.z),
      maxSpeed: PHYSICS.sprintSpeed,
      airborne: !body.onGround && !body.swimming,
      gliding: false,
      freefall: false,
      crouching: this.crouching,
      sliding: this.slideTimer > 0,
      aiming,
      swimming: body.swimming,
      verticalSpeed: body.velocity.y
    };
    this.character.pose(dt, this.poseState);

    // --- Footsteps ----------------------------------------------------------
    if (body.onGround && !body.swimming && this.poseState.speed > 1.5) {
      this.footstepPhase += dt * this.poseState.speed * 0.42;
      if (this.footstepPhase > 1) {
        this.footstepPhase = 0;
        this.onFootstep?.(this.sprinting, this.surfaceUnderfoot());
      }
    }

    // --- Weapon -------------------------------------------------------------
    this.updateWeapon(dt, ctx, aiming);

    // --- Build --------------------------------------------------------------
    this.buildSystemRef = buildSystem;
    if (frame.buildToggle) {
      const on = buildSystem.toggle();
      ctx.onBuildToggle?.(on);
    }
    if (frame.build) {
      buildSystem.setType(frame.build);
      ctx.onBuildToggle?.(true);
    }
    buildSystem.materials = this.inventory.materials;

    if (buildSystem.active) {
      buildSystem.update(dt, body.position, this.cameraRig.yaw);
      if (frame.fire || frame.jump) {
        const piece = buildSystem.place();
        if (piece) {
          this.inventory.materials = buildSystem.materials;
          this.inventory._changed();
          ctx.onBuildPlaced?.(piece);
        }
      }
    } else {
      buildSystem.ghost.visible = false;
    }
  }

  get isBuilding() {
    return this.buildSystemRef?.active ?? false;
  }


  updateWeapon(dt, ctx, aiming) {
    const inv = this.inventory;
    const { frame, combat, actors } = ctx;

    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (this.lastHitMarker > 0) this.lastHitMarker -= dt;

    if (frame.quickSwap) {
      if (inv.cycle()) {
        this.equipVisual();
        this.reloadTimer = 0;
      }
    }
    if (frame.slot) {
      if (inv.selectSlot(frame.slot - 1)) {
        this.equipVisual();
        this.reloadTimer = 0;
      }
    }
    if (frame.wheel !== 0) {
      if (inv.cycle()) this.equipVisual();
    }

    // Reload.
    if (this.reloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloading = false;
        inv.reload();
        ctx.onReload?.();
      }
    } else if (frame.reload) {
      this.beginReload(ctx);
    }

    const slot = inv.current;
    if (!slot || this.reloading) return;
    if (frame.reload) return;

    const def = WEAPONS[slot.weapon];

    // Building takes over the fire button.
    if (ctx.buildSystem.active) return;
    if (this.state === 'bus' || this.dead) return;

    const wantFire = def.auto ? frame.fire : (frame.fire && this.fireCooldown <= 0);
    if (!wantFire) return;
    if (this.fireCooldown > 0) return;

    if (slot.mag <= 0) {
      this.beginReload(ctx);
      return;
    }

    // Shots come from the camera, so what the crosshair covers is what is hit.
    const origin = this.aimOrigin.copy(this.cameraRig.camera.position);
    const direction = this.aimDirection.set(0, 0, -1)
      .applyQuaternion(this.cameraRig.camera.quaternion);

    // ...but not from behind a wall the player is standing against.
    const fromPlayer = this.tmp.set(
      this.body.position.x,
      this.body.position.y + 1.45,
      this.body.position.z
    );
    origin.lerp(fromPlayer, 0.5);

    const spreadScale = aiming ? 0.42 : 1.0;
    const result = combat.fire({
      origin,
      direction,
      weaponId: slot.weapon,
      rarityDamageMult: RARITY_BY_ID[slot.rarity].mult,
      shooter: this,
      targets: actors,
      spreadScale
    });

    slot.mag -= 1;
    inv._changed();
    this.fireCooldown = 1 / def.rate;
    this.character.recoil(def.recoil);
    this.cameraRig.shake(def.kick * 7);

    let hitSomething = false;
    let headshot = false;
    for (const hit of result.results) {
      if (hit.actor) {
        const isHead = hit.part === 'head';
        const dealt = result.damage * (isHead ? 2 : 1);
        hit.actor.takeDamage(dealt, this, hit.part);
        this.damageDealt = (this.damageDealt ?? 0) + dealt;
        hitSomething = true;
        headshot = headshot || isHead;
        ctx.onHitMarker?.(hit.actor, isHead);
      }
    }
    if (hitSomething) {
      this.lastHitMarker = 0.22;
      this.lastHitHeadshot = headshot;
    }

    // Break build pieces the shot lands on.
    const pieceHit = ctx.buildSystem.pieceAt(origin, direction, def.range);
    if (pieceHit) ctx.buildSystem.damagePiece(pieceHit.piece, result.damage);

    ctx.onShot?.(def, aiming);

    if (slot.mag <= 0) this.beginReload(ctx);
  }

  beginReload(ctx) {
    const slot = this.inventory.current;
    if (!slot || this.reloading) return;
    const def = WEAPONS[slot.weapon];
    if (slot.mag >= def.mag) return;
    if (this.inventory.ammo[def.ammo] <= 0) return;
    this.reloading = true;
    this.reloadTimer = def.reload;
    ctx.onReloadStart?.(def);
  }

  takeDamage(amount, source, part) {
    if (this.dead) return;
    this.damageTaken = (this.damageTaken ?? 0) + amount;
    const result = this.inventory.applyDamage(amount);
    this.damageFlash = 0.55;
    this.cameraRig.shake(0.16);
    this.onDamage?.();
    if (result.dead) {
      this.die(source);
    }
  }

  die(source) {
    this.dead = true;
    this.state = 'dead';
    this.character.setGliderVisible(false);
    this.onDeath?.(source);
  }

  onKill(target) {
    this.kills += 1;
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
