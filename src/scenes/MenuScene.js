// The title screen: a slow cinematic pass over the island, with the menu over
// it. The island here is the real heightfield rendered without props, so what
// you see behind the menu is the map you are about to drop onto.

import * as THREE from 'three';
import { Scene } from '../scene.js';
import { makeSkyDome, makeLightRig } from '../core/materials.js';
import { buildTerrain, buildOcean, buildSeaFloor } from '../world/terrain.js';
import { makeDistantRidge } from '../world/props.js';
import { MainMenu, SettingsScreen, HowToScreen } from '../ui/menus.js';
import { MultiplayerScreen } from '../ui/multiplayer.js';
import { ISLAND } from '../core/config.js';
import { MatchScene } from './MatchScene.js';

export const DEFAULT_SETTINGS = {
  sensitivity: 1.2,
  invertY: false,
  fov: 78,
  renderScale: 1,
  bots: 15,
  skill: 0.62
};

export class MenuScene extends Scene {
  constructor(game, options = {}) {
    super(game);
    this.settings = { ...DEFAULT_SETTINGS, ...(options.settings ?? {}) };
  }

  create() {
    this.root.background = new THREE.Color(0x8fb4cf);
    this.root.fog = new THREE.Fog(0xa9c2d4, 380, 1600);

    const sky = makeSkyDome();
    this.sky = sky.mesh;
    this.skyTexture = sky.texture;
    this.root.add(this.sky);
    this.root.environment = sky.texture;

    this.lights = makeLightRig(this.root, undefined, { shadows: false });

    this.terrain = buildTerrain();
    this.root.add(this.terrain);

    this.root.add(buildSeaFloor());
    const ocean = buildOcean();
    this.ocean = ocean.mesh;
    this.oceanNormal = ocean.normalMap;
    this.oceanDetailNormal = ocean.detailNormal;
    this.root.add(this.ocean);

    this.root.add(makeDistantRidge(1520, 3));
    this.root.add(makeDistantRidge(1980, 8));

    this.camAngle = Math.PI * 0.35;
    this.camTimer = 0;

    this.menu = null;
    this.buildMenu();

    this.settingsScreen = null;
    this.howToScreen = null;
    this.mpScreen = null;

    this.onKey = (e) => {
      if (e.code === 'Enter' && !this.settingsScreen && !this.howToScreen && !this.mpScreen) {
        this.startMatch();
      }
    };
    window.addEventListener('keydown', this.onKey);
  }

  /// The menu is rebuilt rather than re-shown: disposing it also removes the
  /// Enter-to-deploy listener, so the multiplayer screen owns the keyboard.
  buildMenu() {
    this.menu = new MainMenu({
      onPlay: () => this.startMatch(),
      onSettings: () => this.openSettings(),
      onHowTo: () => this.openHowTo(),
      onMultiplayer: () => this.openMultiplayer()
    });
    this.menu.show();
  }

  openMultiplayer() {
    if (this.mpScreen) return;
    this.menu?.dispose();
    this.menu = null;
    this.mpScreen = new MultiplayerScreen({
      onBack: () => {
        this.mpScreen?.dispose();
        this.mpScreen = null;
        this.buildMenu();
      },
      onMatch: (session) => {
        this.mpScreen?.dispose();
        this.mpScreen = null;
        this.game.start(MatchScene, {
          settings: this.settings,
          online: session,
          seed: session.seed,
          onExit: () => this.game.start(MenuScene, { settings: this.settings })
        });
      }
    });
    this.mpScreen.show();
  }

  startMatch() {
    this.game.start(MatchScene, {
      settings: this.settings,
      onExit: () => this.game.start(MenuScene, { settings: this.settings })
    });
  }

  openSettings() {
    this.menu.hide();
    this.settingsScreen = new SettingsScreen({
      settings: this.settings,
      onChange: () => {},
      onBack: () => {
        this.settingsScreen?.dispose();
        this.settingsScreen = null;
        this.menu.show();
      }
    });
    this.settingsScreen.show();
  }

  openHowTo() {
    this.menu.hide();
    this.howToScreen = new HowToScreen({
      onBack: () => {
        this.howToScreen?.dispose();
        this.howToScreen = null;
        this.menu.show();
      }
    });
    this.howToScreen.show();
  }

  update(dt) {
    // A same-device match is hosted by this tab, and it ticks with the menu.
    this.mpScreen?.tick?.(dt);

    // A slow orbit high over the island, the shot a title screen wants.
    this.camTimer += dt;
    this.camAngle += dt * 0.035;

    const radius = this.camDistance ?? 760;
    const height = radius * 0.4 + Math.sin(this.camTimer * 0.08) * 70;
    const cam = this.game.camera;
    cam.position.set(
      Math.cos(this.camAngle) * radius,
      height,
      Math.sin(this.camAngle) * radius
    );
    cam.lookAt(0, 40, 0);

    this.oceanNormal.offset.x = (this.oceanNormal.offset.x + dt * 0.004) % 1;
    this.oceanNormal.offset.y = (this.oceanNormal.offset.y + dt * 0.003) % 1;
    if (this.oceanDetailNormal) {
      this.oceanDetailNormal.offset.x = (this.oceanDetailNormal.offset.x - dt * 0.009) % 1;
      this.oceanDetailNormal.offset.y = (this.oceanDetailNormal.offset.y + dt * 0.006) % 1;
    }
    this.sky.position.copy(cam.position);
  }

  resize(width, height) {
    const cam = this.game.camera;
    cam.aspect = width / height;
    // Back off on a narrow panel so the island still fits the frame.
    cam.fov = width < height ? 82 : 66;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    // The orbit distance is derived from the horizontal field of view, so the
    // whole island — not just a hill in the distance — is in frame on a phone
    // held upright as well as on a wide window.
    const halfV = (cam.fov * Math.PI) / 360;
    const halfH = Math.atan(Math.tan(halfV) * cam.aspect);
    this.camDistance = Math.max(
      700,
      (ISLAND.radius * 1.12) / Math.max(0.2, Math.tan(halfH))
    );

    // The haze is anchored to the camera distance rather than to the match's
    // ground-level fog: at 1300 units away the match fog (380–1600) would wash
    // out 82 % of the island into flat grey. Here it only touches the far rim.
    if (this.root.fog) {
      this.root.fog.near = this.camDistance * 0.95;
      this.root.fog.far = this.camDistance * 3.4;
    }
  }

  dispose() {
    this.menu?.dispose();
    this.settingsScreen?.dispose();
    this.howToScreen?.dispose();
    this.mpScreen?.dispose();
    this.mpScreen = null;
    // The sky, water and material maps are shared by every scene for the whole
    // session, so they are not disposed here.
    window.removeEventListener('keydown', this.onKey);
  }
}
