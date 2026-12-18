// Entry point: the renderer, the camera and the frame loop, and nothing else.
// Gameplay lives in scenes under src/scenes/.

import * as THREE from 'three';
import { SceneManager } from './scene.js';
import { MenuScene } from './scenes/MenuScene.js';
import { haptic } from './haptics.js';

const stage = document.getElementById('stage');

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance'
});

// Phones report a device pixel ratio of 3, which means rendering nine times the
// pixels for a difference nobody can see and a frame rate everybody can.
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x8fb4cf);
// The island is lit by one sun and a hemisphere fill, so ACES tone mapping with
// sRGB output is both correct and the cheapest thing that looks right.
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
// One shadow cascade, focused on the player by focusSun(). A phone gets a
// smaller map than a desktop, because the cost is per-pixel of depth.
const coarsePointer = window.matchMedia('(any-pointer: coarse)').matches;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = true;
renderer.userData = { shadowMapSize: coarsePointer ? 1024 : 2048 };
stage.appendChild(renderer.domElement);

// Far plane is generous: the camera rides the bus at 235 units and looks across
// an island 1.3 km wide.
const camera = new THREE.PerspectiveCamera(66, 1, 0.2, 4200);
camera.position.set(0, 300, 760);
camera.lookAt(0, 40, 0);

// On window so the running game can be inspected from outside the module graph.
window.game = new SceneManager(renderer, camera, stage);
window.haptic = haptic;

window.game.start(MenuScene);
window.game.run();
