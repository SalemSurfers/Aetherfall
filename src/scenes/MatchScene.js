// One match, start to finish: sky and light, the island, the bus, the drop, the
// storm, the bots, the loot, the build fight and the result.
//
// This scene owns the match loop. Every other module is a system it drives.

import * as THREE from 'three';
import { Scene } from '../scene.js';
import { MATCH, WEAPONS, RARITY_BY_ID, POIS, ISLAND } from '../core/config.js';
import { heightAt } from '../world/heightfield.js';
import { World } from '../world/world.js';
import { buildTerrain, buildOcean, buildSeaFloor } from '../world/terrain.js';
import { makeSkyDome, makeLightRig, makeCloudLayer, focusSun } from '../core/materials.js';
import { mulberry32 } from '../world/noise.js';
import { CollisionWorld } from '../systems/physics.js';
import { Input } from '../systems/input.js';
import { ThirdPersonCamera } from '../systems/camera.js';
import { Combat } from '../systems/combat.js';
import { LootField, resetLootIds } from '../systems/loot.js';
import { Storm } from '../systems/storm.js';
import { BuildSystem } from '../systems/build.js';
import { Player } from '../entities/player.js';
import { Bot } from '../entities/bot.js';
import { BattleBus, pickBusPath } from '../entities/battlebus.js';
import { MatchHUD, bindTouchControls } from '../ui/hud.js';
import { PauseScreen, SettingsScreen, EndScreen, MapOverlay } from '../ui/menus.js';
import { haptic } from '../haptics.js';
import {
  playSound, playAt, resumeAudio, footstep, startMusic, stopMusic,
  startAmbience, stopAmbience, updateAudio
} from '../core/audio.js';
import { updateWind } from '../world/wind.js';
import { OnlineMatch } from '../net/online.js';

export class MatchScene extends Scene {
  constructor(game, options = {}) {
    super(game);
    this.settings = options.settings ?? {
      sensitivity: 1.2, invertY: false, fov: 78, renderScale: 1,
      bots: MATCH.bots, skill: MATCH.botSkill
    };
    this.seed = options.seed ?? Math.floor(Math.random() * 100000);
    this.onExit = options.onExit ?? (() => {});
    // Present only for an online match: the live Colyseus room plus the
    // connection that owns it. Everything else in this scene is unchanged.
    this.online = options.online ?? null;
    this.onlineMatch = null;
    this.onlinePlacement = 0;
    this.onlineTotal = 0;
    this.victory = null;
    this.pendingEndStats = null;
    this.paused = false;
    this.matchOver = false;
    this.elapsed = 0;
    this.phase = 'bus';

    this.stats = {
      kills: 0, damage: 0, chests: 0, placement: 0, startTime: 0
    };
  }

  create() {
    const r = this.random = mulberry32(this.seed);

    this.root.background = new THREE.Color(0x8fb4cf);
    // Haze starts well past a town's width and only really bites at the far
    // rim, so the island keeps its colour instead of fading to grey.
    this.root.fog = new THREE.Fog(0xa9c2d4, 700, 2600);

    const sky = makeSkyDome();
    this.sky = sky.mesh;
    this.skyTexture = sky.texture;
    this.root.add(this.sky);
    this.root.environment = sky.texture;

    this.clouds = makeCloudLayer(28);
    this.root.add(this.clouds);

    this.lights = makeLightRig(this.root, new THREE.Vector3(0.55, 0.62, 0.55), {
      shadowMapSize: this.game.renderer.userData?.shadowMapSize ?? 1024,
      shadowExtent: 60
    });

    // --- Island ------------------------------------------------------------
    this.terrain = buildTerrain();
    this.root.add(this.terrain);

    this.seaFloor = buildSeaFloor();
    this.root.add(this.seaFloor);

    const ocean = buildOcean();
    this.ocean = ocean.mesh;
    this.oceanNormal = ocean.normalMap;
    this.oceanDetailNormal = ocean.detailNormal;
    this.root.add(this.ocean);

    // --- Props and collision ----------------------------------------------
    this.collision = new CollisionWorld();
    this.world = new World(this.root);
    this.world.build();
    for (const c of this.world.colliders) this.collision.add(c);

    // --- Systems -----------------------------------------------------------
    this.input = new Input(this.game.renderer.domElement);
    this.input.lookSensitivity = 0.0022 * this.settings.sensitivity;
    this.input.invertY = this.settings.invertY;

    this.cameraRig = new ThirdPersonCamera(this.game.camera);
    this.game.camera.fov = this.settings.fov;
    this.game.camera.updateProjectionMatrix();

    this.combat = new Combat(this.root, this.collision);
    this.loot = new LootField(this.root, this.collision);
    this.storm = new Storm(this.root, r);
    this.buildSystem = new BuildSystem(this.root, this.collision);

    // --- Actors ------------------------------------------------------------
    this.player = new Player(this.root, this.collision, this.cameraRig);
    this.wirePlayerEvents();

    this.actors = [this.player];
    this.bots = [];

    // --- Loot the world already decided on ---------------------------------
    this.placeWorldLoot(r);

    // --- The bus -----------------------------------------------------------
    const path = pickBusPath(r);
    this.bus = new BattleBus(this.root, path.from, path.to);
    this.player.enterBus(this.bus);
    this.player.yaw = this.bus.yaw + Math.PI;
    // The camera's forward is (-sin yaw, -cos yaw), so yaw + PI looks along
    // the bus's direction of travel. The same yaw is kept when the player
    // jumps out, so the fall starts facing the way the bus was flying.
    this.cameraRig.yaw = this.bus.yaw + Math.PI;
    this.busCamPos = new THREE.Vector3();
    this.busCamReady = false;
    this.busProgressAtJump = 0;

    // --- Opponents ---------------------------------------------------------
    // Online matches are real players only: no AI is ever used to pad a lobby.
    if (!this.online) this.spawnBots(r);

    // --- HUD ---------------------------------------------------------------
    this.hud = new MatchHUD();
    this.hud.bakeMinimap(heightAt);
    this.hud.show();
    this.map = new MapOverlay(this.hud.minimap);
    this.pauseScreen = null;
    this.settingsScreen = null;
    this.endScreen = null;

    this.unbindTouch = bindTouchControls(this.hud, this.input, {});
    this.hud.setVitals(this.player.inventory.health, 0);
    this.hud.setMaterials(this.player.inventory.materials);
    this.hud.setAlive(this.online
      ? Math.max(1, this.online.room?.state?.players?.size || 1)
      : Math.round(this.settings.bots) + 1);

    // A starting weapon so the first seconds on the ground are not helpless.
    this.player.inventory.addWeapon('pistol', 'common', WEAPONS.pistol.mag);
    this.player.equipVisual();

    this.supplyTimer = 55;
    this.stormDamageTimer = 0;
    this.aliveCount = this.online ? 1 : Math.round(this.settings.bots) + 1;

    // Online: mirror the room from the first frame. The storm, the bus and the
    // result all come from the server.
    if (this.online) {
      this.onlineMatch = new OnlineMatch(this, this.online);
      this.storm.authoritative = true;
    }

    this.hud.showBusPanel(true, this.touchHint('Press Space to jump'), 0);

    // The first canvas gesture locks the pointer; on touch it is a no-op. It
    // also wakes the audio context, which needs a gesture behind it.
    this.onCanvasClick = () => {
      resumeAudio();
      startAmbience();
      if (this.phase === 'playing' && !this.paused) this.input.requestPointerLock();
    };
    this.game.renderer.domElement.addEventListener('click', this.onCanvasClick);

    this.onKeyDownUi = (e) => {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        if (!this.matchOver) this.togglePause();
      }
      if (e.code === 'KeyM') {
        e.preventDefault();
        const on = this.map.toggle();
        if (on) this.input.exitPointerLock();
        else if (this.phase === 'playing' && !this.paused) this.input.requestPointerLock();
      }
      // Any key wakes audio and grabs the pointer, so the first click always works.
      resumeAudio();
      startAmbience();
    };
    window.addEventListener('keydown', this.onKeyDownUi);

    this.chestsOpened = 0;

    // --- Audio and wind ---------------------------------------------------
    this.player.onFootstep = (sprinting, surface) => footstep(surface, sprinting);
    this.lastStormState = this.storm.state;
    this.stormTickTimer = 0;
    this.stormRumbleTimer = 0;

    // The bus theme starts as the match does; it fades when you jump out.
    startMusic('battlebus');
    startAmbience();
  }

  touchHint(text) {
    return window.matchMedia('(any-pointer: coarse)').matches
      ? 'Tap JUMP to leave the bus'
      : text;
  }

  wirePlayerEvents() {
    const p = this.player;

    // These fire from the player's own logic, not from the per-frame context.
    p.onDeath = (source) => this.finishMatch(false, source);
    p.onDamage = () => {
      this.hud.flashDamage();
      playSound('hurt', 0.7);
    };
    p.onKill = (bot) => {
      this.stats.kills = p.kills;
      this.hud.setKills(this.stats.kills);
      this.hud.addKillFeed('You', bot.name, WEAPONS[p.inventory.current?.weapon ?? 'rifle'].short);
      this.hud.showToast(`Eliminated ${bot.name}`, 2);
      haptic('elimination');
      playSound('elimination');
    };
  }

  placeWorldLoot(r) {
    // Ids restart per match: with the shared world seed, loot id 37 is the same
    // drop on every client, so the server can track pickups by id.
    resetLootIds();

    // Authored loot from the world builder: floor loot, then chests.
    for (const spot of this.world.lootSpots) {
      const roll = r();
      if (roll < 0.52) {
        this.loot.spawnWeapon(spot.x, spot.y, spot.z, 'floor', r);
      } else if (roll < 0.76) {
        this.loot.spawnConsumable(spot.x, spot.y, spot.z, r);
      } else {
        this.loot.spawnAmmo(spot.x, spot.y, spot.z, r() < 0.5 ? 'light' : 'medium', 40);
      }
    }

    for (const spot of this.world.chestSpots) {
      this.loot.addChest(spot.x, spot.y + 0.05, spot.z, spot.tier ?? 'house', r);
    }

    // Chests inside the buildings' loot anchors.
    for (const spot of this.world.lootSpots) {
      if (r() < 0.08) {
        this.loot.addChest(spot.x, spot.y + 0.05, spot.z, 'house', r);
      }
    }
  }

  spawnBots(r) {
    const count = Math.round(this.settings.bots);

    // Drop paths spread along the bus, so the island fills up rather than one
    // spot becoming a meat grinder.
    const busDir = this.bus.direction;
    const perpX = -busDir.z;
    const perpZ = busDir.x;

    for (let i = 0; i < count; i++) {
      const bot = new Bot(i, this.root, this.collision, this.world, {
        skill: this.settings.skill * (0.78 + r() * 0.44)
      });

      const along = (i / Math.max(1, count - 1) - 0.5) * 2;
      const lateral = (r() - 0.5) * 2;
      const t = 0.5 + along * 0.42;
      const x = this.bus.from.x + (this.bus.to.x - this.bus.from.x) * t + perpX * lateral * 200;
      const z = this.bus.from.z + (this.bus.to.z - this.bus.from.z) * t + perpZ * lateral * 200;

      // Keep the drop on the island.
      const dist = Math.hypot(x, z);
      const maxR = ISLAND.radius * 0.82;
      const scale = dist > maxR ? maxR / dist : 1;

      bot.setDropTarget(x * scale, z * scale, MATCH.busAltitude + 6 + r() * 14);
      bot.dropStart = 3 + r() * 26;
      bot.dropTimer = bot.dropStart;
      bot.equip(r() < 0.4 ? 'smg' : 'pistol', r() < 0.4 ? 'uncommon' : 'common');
      bot.health = 100;
      bot.shield = r() < 0.45 ? 50 : 0;

      this.bots.push(bot);
      this.actors.push(bot);
    }
  }

  // --- Frame ----------------------------------------------------------------

  update(dt) {
    if (this.paused && !this.matchOver) {
      this.input.sample();
      return;
    }

    this.elapsed += dt;

    // Wind, water and the drifting cloud layer keep moving even on the bus.
    updateWind(this.elapsed);
    this.oceanNormal.offset.x = (this.oceanNormal.offset.x + dt * 0.006) % 1;
    this.oceanNormal.offset.y = (this.oceanNormal.offset.y + dt * 0.004) % 1;
    this.oceanDetailNormal.offset.x = (this.oceanDetailNormal.offset.x - dt * 0.012) % 1;
    this.oceanDetailNormal.offset.y = (this.oceanDetailNormal.offset.y + dt * 0.008) % 1;
    this.sky.position.copy(this.game.camera.position);
    this.clouds.userData.update(this.game.camera, this.elapsed);

    updateAudio();
    this.updateStormAudio(dt);

    // The Victory Royale sequence takes the camera and the clock until the
    // results card is due.
    if (this.victory) {
      this.updateVictory(dt);
      return;
    }

    const frame = this.input.sample();

    const ctx = {
      frame,
      combat: this.combat,
      actors: this.actors,
      loot: this.loot,
      buildSystem: this.buildSystem,
      storm: this.storm,
      collision: this.collision,
      elapsed: this.elapsed,
      onJumpFromBus: () => {
        this.phase = 'skydiving';
        this.hud.showBusPanel(false);
        this.hud.showToast(this.touchHint('Steer with the mouse. Glider opens at 46m.'),
          3.2);
        haptic('eject');
        playSound('eject', 0.9);
        playSound('wind', 0.7);
        stopMusic(0.6);
      },
      onGliderDeploy: () => {
        this.hud.showToast('Glider deployed', 1.6);
        haptic('glider');
        playSound('glider');
      },
      onLand: () => {
        this.phase = 'playing';
        if (!this.stats.startTime) this.stats.startTime = this.elapsed;
        this.hud.showBusPanel(false);
        this.hud.showToast('Loot up. The storm is coming.', 3);
        haptic('land');
        playSound('land');
      },
      onJump: () => { haptic('jump'); playSound('jump', 0.7); },
      onHardLand: (impact) => {
        haptic('land');
        playSound('land', Math.min(1, 0.45 + impact / 40));
      },
      onShot: (def, aiming) => {
        haptic(def.kind === 'sniper' ? 'sniper' : 'shot');
        playSound(def.id, 0.85);
        this.hud.setCrosshair({ aiming });
      },
      onHitMarker: (actor, headshot) => {
        this.hud.hitmarker(headshot);
        haptic(headshot ? 'headshot' : 'hit');
        playSound(headshot ? 'headshot' : 'hit', 0.8);
      },
      onReload: () => { haptic('reloadDone'); playSound('reloadDone', 0.7); },
      onReloadStart: () => { haptic('reload'); playSound('reload', 0.6); },
      onBuildPlaced: () => { haptic('build'); playSound('build', 0.8); },
      onBuildToggle: (on) => {
        this.hud.setBuildMode(on, this.buildSystem.type);
        if (on) this.hud.showToast(`${this.buildSystem.type.toUpperCase()} selected`, 1.4);
      }
    };

    // The player drives the camera and the world.
    this.player.update(dt, ctx);

    // Keep the shadow map on the action rather than on the whole island.
    focusSun(this.lights, this.player.position.x, this.player.position.y, this.player.position.z);

    // The near-field grass carpet follows the player rather than covering the
    // whole island at a density nobody would notice. It only reseeds on the
    // ground: during a freefall the player covers 10 metres several times a
    // second, and rebuilding the carpet then would hitch the drop.
    const cover = this.world.groundCover;
    if (cover && this.player.state === 'ground') {
      const dx = this.player.position.x - cover.centerX;
      const dz = this.player.position.z - cover.centerZ;
      if (dx * dx + dz * dz > 110) cover.reposition(this.player.position.x, this.player.position.z);
    }

    // Interaction: loot drops and chests.
    this.handleInteraction(frame);

    // Bus.
    if (!this.online) this.bus.update(dt, this.elapsed);
    this.updateBusWindow();

    // Online: mirror the room, interpolate the other operatives and report the
    // local player. Runs before the HUD so health and the alive count are fresh.
    if (this.online && this.online.connection) this.online.connection.tick(dt);
    if (this.onlineMatch) this.onlineMatch.update(dt);

    // Bots.
    const wasAlive = this.aliveCount;
    for (const bot of this.bots) {
      if (bot.dropTimer > 0) {
        // Still riding the bus: park it out of sight until its jump time.
        bot.dropTimer -= dt;
        bot.body.position.copy(this.bus.position);
        bot.mesh.position.copy(this.bus.position);
        bot.mesh.visible = false;
        continue;
      }
      if (bot.dead) {
        bot.update(dt, ctx);
        continue;
      }
      bot.mesh.visible = true;
      // Bots see the player and each other, and only they can be hit.
      bot.update(dt, ctx);

      // A bot that died this frame leaves the match.
      if (bot.dead && !bot.counted) {
        bot.counted = true;
        this.aliveCount--;
      }
    }
    if (this.aliveCount !== wasAlive) {
      this.hud.setAlive(this.aliveCount);
      this.checkVictory();
    }

    // Storm.
    this.storm.update(dt, this.elapsed);
    if (!this.online) this.applyStormDamage(dt);

    // Loot visuals and supply drops.
    this.loot.update(dt, this.elapsed, this.player.position);
    this.supplyTimer -= dt;
    if (this.supplyTimer <= 0 && this.phase !== 'bus') {
      this.supplyTimer = 70 + Math.random() * 40;
      const a = Math.random() * Math.PI * 2;
      const rad = Math.random() * this.storm.radius * 0.75;
      const x = this.storm.center.x + Math.cos(a) * rad;
      const z = this.storm.center.y + Math.sin(a) * rad;
      this.loot.dropSupply(x, z, Math.random);
      this.hud.showToast('Supply drop inbound', 3);
      haptic('supply');
    }

    // Combat visuals.
    this.combat.update(dt);

    // Camera. On the bus it is a chase shot: behind, above and a little to one
    // side, so the bus, its balloon and the island ahead are all in frame. The
    // moment the player jumps out it hands over to the third-person rig.
    if (this.phase === 'bus') {
      this.updateBusCamera(dt);
    } else {
      this.cameraRig.update(dt, this.player.position, {
        aiming: this.player.aiming,
        sprinting: this.player.sprinting,
        airborne: !this.player.body.onGround,
        collision: this.collision
      });
    }

    // FOV widens on a sprint, tightens while aiming.
    const targetFov = this.settings.fov
      + (this.player.sprinting ? 4 : 0)
      - (this.player.aiming ? 12 : 0)
      + (this.phase === 'bus' ? 6 : 0);
    this.game.camera.fov += (targetFov - this.game.camera.fov) * Math.min(1, dt * 6);
    this.game.camera.updateProjectionMatrix();

    // HUD.
    this.updateHud(dt, frame);
  }

  /// A wide chase shot behind the Battle Bus while it crosses the island.
  updateBusCamera(dt) {
    const bus = this.bus;
    const cam = this.game.camera;
    const d = bus.direction;

    // Behind and above the bus, offset to the right so the balloon is visible
    // against the sky rather than blocking the view of the island.
    const behind = 46;
    const up = 22;
    const side = 20;
    const desiredX = bus.position.x - d.x * behind + -d.z * side;
    const desiredZ = bus.position.z - d.z * behind + d.x * side;
    const desiredY = Math.max(
      bus.position.y + up,
      heightAt(desiredX, desiredZ) + 24
    );

    if (!this.busCamReady) {
      this.busCamPos.set(desiredX, desiredY, desiredZ);
      this.busCamReady = true;
    } else {
      const k = Math.min(1, dt * 2.6);
      this.busCamPos.x += (desiredX - this.busCamPos.x) * k;
      this.busCamPos.y += (desiredY - this.busCamPos.y) * k;
      this.busCamPos.z += (desiredZ - this.busCamPos.z) * k;
    }

    cam.position.copy(this.busCamPos);
    // Look a little ahead of the bus, down toward where it is going.
    cam.lookAt(
      bus.position.x + d.x * 26,
      bus.position.y - 6,
      bus.position.z + d.z * 26
    );
  }

  handleInteraction(frame) {
    if (this.player.state !== 'ground' || this.player.dead) {
      this.hud.showPrompt(null);
      return;
    }

    const pos = this.player.position;
    const chest = this.loot.nearestChest(pos, 3.4);
    const item = chest ? null : this.loot.nearest(pos, 2.6);

    if (chest) {
      this.hud.showPrompt(this.isTouchDevice() ? 'Tap LOOT to open chest' : 'E — Open chest');
      if (frame.interact) {
        const contents = this.loot.openChest(chest);
        this.chestsOpened++;
        this.stats.chests = this.chestsOpened;
        if (this.onlineMatch) this.onlineMatch.sendChest(chest.index);
        haptic('chest');
        playSound('chest');
        this.hud.showToast(`Chest: ${contents.length} items`, 2);
      }
    } else if (item) {
      this.hud.showPrompt(this.isTouchDevice() ? 'Tap LOOT to pick up' : 'E — Pick up');
      if (frame.interact) {
        this.pickUp(item);
      }
    } else {
      this.hud.showPrompt(null);
    }

    // Walking over ammo and materials picks it up automatically.
    const auto = this.loot.nearest(pos, 1.7);
    if (auto && auto.kind === 'ammo') {
      this.pickUp(auto);
    }
  }

  pickUp(item) {
    const inv = this.player.inventory;
    if (item.kind === 'weapon') {
      const result = inv.addWeapon(item.weapon, item.rarity, item.mag);
      this.player.equipVisual();
      const def = WEAPONS[item.weapon];
      const rarity = RARITY_BY_ID[item.rarity];
      this.hud.showToast(`${rarity.name} ${def.name}`, 2.2);
      haptic('pickup');
      if (result.replaced) {
        // Put the old weapon back on the floor so nothing is lost silently.
        const old = result.replaced;
        this.loot.spawn({
          kind: 'weapon', weapon: old.weapon, rarity: old.rarity, mag: old.mag
        }, item.position.x, item.position.y, item.position.z);
      }
    } else if (item.kind === 'shield') {
      const gained = inv.addShield(item.amount);
      this.hud.showToast(`+${gained} shield`, 1.6);
      haptic('pickupShield');
      playSound('pickupShield');
    } else if (item.kind === 'medkit') {
      const gained = inv.addHealth(item.amount);
      this.hud.showToast(`+${gained} health`, 1.6);
      haptic('heal');
      playSound('heal');
    } else if (item.kind === 'ammo') {
      inv.addAmmo(item.ammo, item.amount);
      this.hud.showToast(`+${item.amount} ${item.ammo} ammo`, 1.2);
      haptic('pickup');
      playSound('pickup', 0.5);
    }
    if (this.onlineMatch) this.onlineMatch.sendLoot(item.id);
    this.loot.remove(item);
  }

  isTouchDevice() {
    return this.hud.touch;
  }

  updateBusWindow() {
    if (this.phase !== 'bus') return;

    const inside = this.bus.isOverIsland;
    const progress = this.bus.progress;

    if (!inside) {
      this.hud.showBusPanel(true, 'Travelling to the island…', progress);
    } else {
      this.hud.showBusPanel(true, this.touchHint('Press Space to jump'), progress);
    }

    // The bus ejects everybody near the end of its run.
    if (progress >= MATCH.busEjectAt) {
      this.player.jumpFromBus();
      this.phase = 'skydiving';
      this.hud.showBusPanel(false);
      this.hud.showToast('Auto-ejected. Steer toward the ground.', 3);
      haptic('eject');
      playSound('eject', 0.9);
      stopMusic(0.6);
      // Bots that were still waiting are thrown out too.
      for (const bot of this.bots) {
        if (bot.dropTimer > 0) bot.dropTimer = 0;
      }
    }
  }

  /// Storm audio: a tick through the last ten seconds, a siren when the wall
  /// starts to move, and a low rumble while you are caught outside it.
  updateStormAudio(dt) {
    const storm = this.storm;
    if (storm.state !== this.lastStormState) {
      if (storm.state === 'shrink' && this.phase !== 'bus') {
        playSound('stormSiren', 0.9);
        this.hud.showToast('The storm is closing in', 2.6);
        haptic('storm');
      }
      this.lastStormState = storm.state;
      this.stormTickTimer = 0;
    }

    if (this.phase === 'bus' || this.matchOver) return;

    if (storm.state === 'break' && storm.countdown <= 10) {
      this.stormTickTimer -= dt;
      if (this.stormTickTimer <= 0) {
        this.stormTickTimer = 1;
        playSound(storm.countdown <= 3 ? 'stormWarning' : 'stormTick', 0.75);
      }
    }

    this.stormRumbleTimer -= dt;
    if (this.stormRumbleTimer <= 0) {
      const outside = storm.state !== 'idle'
        && storm.isOutside(this.player.position.x, this.player.position.z);
      if (outside) {
        playSound('stormRumble', 0.75);
        this.stormRumbleTimer = 2.2;
      } else {
        this.stormRumbleTimer = 1.5;
      }
    }
  }

  applyStormDamage(dt) {
    if (this.phase === 'bus' || this.matchOver) return;
    const storm = this.storm;
    if (storm.state === 'idle') return;

    this.stormDamageTimer -= dt;
    const tick = 0.5;

    if (this.stormDamageTimer > 0) return;
    this.stormDamageTimer = tick;

    const p = this.player;
    if (!p.dead && storm.isOutside(p.position.x, p.position.z)) {
      p.takeDamage(storm.damage * tick, null, 'storm');
      this.hud.flashDamage();
      haptic('storm');
    }

    // Bots caught outside take the same damage. Their own death is picked up by
    // the per-frame counted check in update(), so the alive total never drifts.
    for (const bot of this.bots) {
      if (bot.dead) continue;
      if (storm.isOutside(bot.position.x, bot.position.z)) {
        bot.health -= storm.damage * tick;
        if (bot.health <= 0) {
          bot.health = 0;
          bot.die(null);
        }
      }
    }
  }

  /// Everybody else is down: the player has won.
  checkVictory() {
    if (this.online) return;
    if (this.matchOver) return;
    if (this.player.dead) return;
    if (this.aliveCount <= 1) this.finishMatch(true, null);
  }

  updateHud(dt, frame) {
    const inv = this.player.inventory;

    this.hud.setVitals(inv.health, inv.shield);
    this.hud.setMaterials(inv.materials);
    this.hud.setInventory(inv);
    this.hud.setStorm(
      this.storm.phaseLabel,
      this.storm.countdown,
      this.storm.state === 'shrink'
    );

    const outside = this.storm.isOutside(this.player.position.x, this.player.position.z)
      && this.phase !== 'bus';
    this.hud.setStormWarning(outside, this.player.damageFlash);
    if (this.player.damageFlash > 0) this.player.damageFlash -= dt;
    if (this.phase !== 'bus') this.hud.showBusPanel(false);

    this.hud.setCrosshair({
      aiming: this.player.aiming,
      hidden: this.buildSystem.active || this.player.state === 'bus',
      spread: this.player.aiming ? 4 : 14
    });

    // Reload progress reads in the weapon card.
    this.hud.weaponCard.classList.toggle('reloading', this.player.reloading);

    const mapData = {
      player: this.player.position,
      storm: this.storm,
      bots: this.onlineMatch ? [...this.onlineMatch.remotes.values()] : this.bots,
      heading: this.player.yaw,
      pois: POIS,
      // The minimap is player-centred at roughly a 260-metre view, which is
      // about a third of the island: close enough to read the ground, far
      // enough to see the storm edge coming.
      center: this.player.position,
      scale: 5.6
    };

    this.hud.update(dt, mapData);
    this.map.draw(mapData);
  }

  // --- Match end ------------------------------------------------------------

  finishMatch(victory, source) {
    if (this.matchOver) return;
    this.matchOver = true;
    this.phase = 'ended';
    this.input.exitPointerLock();
    this.hud.hide();
    this.map.show(false);

    // Placement is how many operatives were still standing when you fell.
    const standings = this.bots.reduce((n, b) => n + (b.dead ? 0 : 1), 0);

    const survived = Math.max(0, this.elapsed - (this.stats.startTime || 0));
    const minutes = Math.floor(survived / 60);
    const seconds = Math.floor(survived % 60);

    const placement = this.online
      ? Math.max(1, this.onlinePlacement || 1)
      : (victory ? 1 : standings + 1);
    const total = this.online
      ? Math.max(placement, this.onlineTotal || this.onlinePlacement || 1)
      : this.bots.length + 1;

    if (victory) haptic('victory');
    else haptic('defeat');
    playSound(victory ? 'victory' : 'defeat');
    stopMusic(0.5);

    this.pendingEndStats = {
      placement,
      total,
      kills: this.player.kills,
      damage: this.player.damageDealt ?? 0,
      time: `${minutes}:${seconds.toString().padStart(2, '0')}`,
      chests: this.chestsOpened
    };

    if (victory) this.playVictoryRoyale();
    else this.showEndScreen(false);
  }

  // --- Victory Royale --------------------------------------------------------

  /// Everybody else is down: the camera takes a slow hero orbit, confetti
  /// falls, and the winner throws their arms up for a few seconds before the
  /// results card appears.
  playVictoryRoyale() {
    this.victory = {
      t: 0,
      duration: 5.2,
      angle: this.player.yaw + Math.PI * 0.6
    };
    // The hero shot belongs to the winner, not to the bus they arrived in.
    if (this.bus) this.bus.group.visible = false;
    this.spawnConfetti();
    this.showVictoryBanner();

    // A celebratory pair of punches under the fanfare.
    playSound('elimination', 0.55);
    setTimeout(() => playSound('elimination', 0.45), 420);
  }

  showVictoryBanner() {
    const hud = document.getElementById('hud');
    if (!hud) return;
    const banner = document.createElement('div');
    banner.className = 'victory-royale';
    banner.innerHTML =
      '<div class="vr-rays"></div>' +
      '<div class="vr-title">VICTORY ROYALE</div>' +
      '<div class="vr-sub">LAST ONE STANDING</div>';
    hud.appendChild(banner);
    this.victoryBanner = banner;
    requestAnimationFrame(() => banner.classList.add('show'));
  }

  spawnConfetti() {
    const count = 260;
    const geometry = new THREE.PlaneGeometry(0.14, 0.22);
    const material = new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide, transparent: true, opacity: 0.96
    });
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.frustumCulled = false;

    const colors = [0xf6c445, 0x4fd1c5, 0xe05c8a, 0xf2f4f6, 0x7dd3fc, 0xa855f7];
    const color = new THREE.Color();
    const pieces = [];
    const origin = this.player.position;

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.random() * 7.5;
      const x = origin.x + Math.cos(angle) * radius;
      const z = origin.z + Math.sin(angle) * radius;
      pieces.push({
        x,
        y: origin.y + 2.5 + Math.random() * 9,
        z,
        vx: (Math.random() - 0.5) * 2.6,
        vy: -0.8 - Math.random() * 1.4,
        vz: (Math.random() - 0.5) * 2.6,
        rot: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 9,
        phase: Math.random() * Math.PI * 2,
        floor: heightAt(x, z) + 0.05
      });
      color.setHex(colors[i % colors.length]);
      mesh.setColorAt(i, color);
    }

    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.confetti = { mesh, pieces, dummy: new THREE.Object3D(), geometry, material };
    this.root.add(mesh);
  }

  updateConfetti(dt, elapsed) {
    const confetti = this.confetti;
    if (!confetti) return;
    const { mesh, pieces, dummy } = confetti;

    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      p.vy -= dt * 3.2;
      p.x += (p.vx + Math.sin(elapsed * 2.4 + p.phase) * 0.8) * dt;
      p.y += p.vy * dt;
      p.z += (p.vz + Math.cos(elapsed * 2.1 + p.phase) * 0.6) * dt;
      p.rot += p.spin * dt;

      if (p.y <= p.floor) {
        p.y = p.floor;
        p.vx = 0;
        p.vz = 0;
        p.vy = 0;
        p.spin = 0;
        p.rot = Math.PI / 2;
      }

      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rot, p.phase, p.rot * 0.6);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  updateVictory(dt) {
    const v = this.victory;
    v.t += dt;

    const cam = this.game.camera;
    const p = this.player.position;

    // A slow hero orbit, rising and falling a little.
    v.angle += dt * 0.3;
    const radius = 6.2;
    const height = 2.1 + Math.sin(v.t * 0.9) * 0.4;
    cam.position.set(
      p.x + Math.cos(v.angle) * radius,
      p.y + height,
      p.z + Math.sin(v.angle) * radius
    );
    cam.lookAt(p.x, p.y + 1.2, p.z);

    this.sky.position.copy(cam.position);
    this.clouds.userData.update(cam, this.elapsed);
    updateAudio();

    this.player.mesh.position.copy(p);
    this.player.mesh.rotation.y = this.player.yaw;
    this.player.character.pose(dt, { celebrate: true, speed: 0, maxSpeed: 10 });

    this.updateConfetti(dt, this.elapsed);

    if (v.t >= v.duration) {
      this.clearVictory();
      this.showEndScreen(true);
    }
  }

  clearVictory() {
    this.victory = null;
    if (this.victoryBanner) {
      this.victoryBanner.remove();
      this.victoryBanner = null;
    }
    if (this.confetti) {
      this.root.remove(this.confetti.mesh);
      this.confetti.geometry.dispose();
      this.confetti.material.dispose();
      this.confetti.mesh.dispose();
      this.confetti = null;
    }
  }

  showEndScreen(victory) {
    const stats = this.pendingEndStats || {
      placement: 1, total: 1, kills: 0, damage: 0, time: '0:00', chests: 0
    };

    this.endScreen = new EndScreen({
      victory,
      stats,
      onPlayAgain: () => {
        // An online match cannot be restarted from here: the room is gone and
        // the players are elsewhere, so "play again" returns to the menu.
        if (this.online) {
          this.onExit();
          return;
        }
        this.game.start(MatchScene, {
          settings: this.settings,
          onExit: this.onExit
        });
      },
      onMenu: () => {
        this.onExit();
      }
    });
    this.endScreen.show();
  }

  togglePause() {
    this.paused = !this.paused;
    if (this.paused) {
      this.input.exitPointerLock();
      this.pauseScreen = new PauseScreen({
        onResume: () => this.togglePause(),
        onSettings: () => this.openSettings(),
        onQuit: () => this.onExit()
      });
      this.pauseScreen.show();
    } else {
      this.pauseScreen?.dispose();
      this.pauseScreen = null;
      this.settingsScreen?.dispose();
      this.settingsScreen = null;
      if (this.phase !== 'ended') this.input.requestPointerLock();
    }
  }

  openSettings() {
    this.settingsScreen = new SettingsScreen({
      settings: this.settings,
      onChange: (name, value) => {
        if (name === 'sensitivity') {
          this.input.lookSensitivity = 0.0022 * value;
        }
        if (name === 'invertY') this.input.invertY = value;
        if (name === 'fov') {
          this.game.camera.fov = value;
          this.game.camera.updateProjectionMatrix();
        }
      },
      onBack: () => {
        this.settingsScreen?.dispose();
        this.settingsScreen = null;
        this.pauseScreen?.show();
      }
    });
    this.pauseScreen?.hide();
    this.settingsScreen.refresh();
    this.settingsScreen.show();
  }

  resize(width, height) {
    // Nothing to do: the camera aspect is set by the manager, and the HUD is CSS.
    if (this.hud) {
      this.hud.root.style.setProperty('--vh', `${height}px`);
    }
  }

  dispose() {
    this.onlineMatch?.dispose();
    this.onlineMatch = null;
    this.clearVictory();
    this.input.dispose();
    this.combat.dispose();
    this.storm.dispose();
    this.buildSystem.dispose();
    this.bus.dispose();
    for (const bot of this.bots) bot.dispose();
    this.player.dispose();
    this.hud.dispose();
    this.map.dispose();
    this.pauseScreen?.dispose();
    this.settingsScreen?.dispose();
    this.endScreen?.dispose();
    this.unbindTouch?.();
    // The sky, water and material maps are generated once and shared by every
    // scene, so they are deliberately not disposed here — a rematch would
    // otherwise build on freed textures and render black.
    stopAmbience();
    stopMusic(0.2);

    window.removeEventListener('keydown', this.onKeyDownUi);
    this.game.renderer.domElement.removeEventListener('click', this.onCanvasClick);
  }
}
