// One set of intentions, fed by keyboard, mouse and touch alike.
//
// Gameplay never asks which device produced an input: it reads `input.move`,
// `input.look` and the button flags. That keeps the touch stick, WASD and the
// mouse behaving identically and stops a control being wired twice.

import * as THREE from 'three';

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.move = new THREE.Vector2();
    this.look = new THREE.Vector2();
    this.fire = false;
    this.aim = false;
    this.sprint = false;
    this.crouch = false;
    this.jumpQueued = false;
    this.reloadQueued = false;
    this.slotQueued = 0;
    this.buildQueued = null;
    this.buildModeToggle = false;
    this.interactQueued = false;
    this.wheelQueued = 0;
    this.quickSwap = false;
    this.enabled = true;

    // Touch state, set by the HUD's virtual stick and buttons.
    this.touchMove = new THREE.Vector2();
    this.touchLook = new THREE.Vector2();
    this.touchFire = false;
    this.touchAim = false;
    this.touchSprint = false;

    this.pointerCaptured = false;
    this.lookSensitivity = 0.0022;
    this.invertY = false;
    this.lastPointerX = 0;
    this.lastPointerY = 0;
    this.dragging = false;

    this._bind();
  }

  _bind() {
    this.onKeyDown = (e) => {
      if (!this.enabled) return;
      this.keys.add(e.code);

      // A held key repeats keydown; only the first press should queue a
      // one-shot action, or holding Space would re-trigger the jump every frame.
      if (e.repeat) return;

      switch (e.code) {
        case 'Space':
          this.jumpQueued = true;
          e.preventDefault();
          break;
        case 'KeyR':
          this.reloadQueued = true;
          break;
        case 'KeyQ':
          this.quickSwap = true;
          break;
        case 'KeyB':
          this.buildModeToggle = true;
          break;
        case 'KeyE':
          this.interactQueued = true;
          break;
        case 'Digit1': this.slotQueued = 1; break;
        case 'Digit2': this.slotQueued = 2; break;
        case 'Digit3': this.slotQueued = 3; break;
        case 'Digit4': this.slotQueued = 4; break;
        case 'Digit5': this.slotQueued = 5; break;
        case 'KeyZ': this.buildQueued = 'wall'; break;
        case 'KeyX': this.buildQueued = 'floor'; break;
        case 'KeyC': this.buildQueued = 'ramp'; break;
        case 'KeyV': this.buildQueued = 'roof'; break;
        case 'ControlLeft':
        case 'ControlRight':
          this.crouch = true;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.sprint = true;
          break;
        default:
          break;
      }

      // Keys the game owns must not scroll or open a find bar.
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) {
        e.preventDefault();
      }
    };

    this.onKeyUp = (e) => {
      this.keys.delete(e.code);
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.sprint = false;
      if (e.code === 'ControlLeft' || e.code === 'ControlRight') this.crouch = false;
    };

    // A key held as the window loses focus would otherwise stay down forever.
    this.onBlur = () => {
      this.keys.clear();
      this.sprint = false;
      this.crouch = false;
      this.fire = false;
      this.dragging = false;
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    // Pointer lock for mouse look, with a fallback drag for touch and devices
    // that refuse the lock.
    this.onPointerDown = (e) => {
      if (!this.enabled) return;
      if (e.target !== this.canvas) return;

      if (e.pointerType === 'mouse') {
        this.fire = true;
        this.dragging = true;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      } else {
        this.dragging = true;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      }
    };

    this.onPointerUp = (e) => {
      if (e.pointerType === 'mouse') this.fire = false;
      this.dragging = false;
    };

    this.onPointerMove = (e) => {
      if (!this.enabled) return;

      // Mouse look is free while the pointer is locked, or while dragging.
      const locked = document.pointerLockElement === this.canvas;
      if (locked) {
        this.look.x += e.movementX * this.lookSensitivity;
        this.look.y += e.movementY * this.lookSensitivity;
      } else if (this.dragging && e.pointerType !== 'mouse') {
        this.look.x += e.clientX - this.lastPointerX;
        this.look.y += e.clientY - this.lastPointerY;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      }
    };

    this.onWheel = (e) => {
      if (!this.enabled) return;
      this.wheelQueued += e.deltaY;
    };

    this.onContextMenu = (e) => e.preventDefault();

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: true });
    this.canvas.addEventListener('contextmenu', this.onContextMenu);

    // Right mouse button is aim, not the browser menu.
    this.onMouseDown = (e) => {
      if (e.button === 2) this.aim = true;
      if (e.button === 0) this.fire = true;
    };
    this.onMouseUp = (e) => {
      if (e.button === 2) this.aim = false;
      if (e.button === 0) this.fire = false;
    };
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
  }

  requestPointerLock() {
    if (document.pointerLockElement === this.canvas) return;
    this.canvas.requestPointerLock?.();
  }

  exitPointerLock() {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  /// Fold held keys, the touch stick and the look delta into the intention
  /// state, then clear the per-frame ones.
  sample() {
    let mx = 0;
    let mz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;

    mx += this.touchMove.x;
    mz += this.touchMove.y;

    this.move.set(mx, mz);
    if (this.move.lengthSq() > 1) this.move.normalize();

    this.activeFire = this.fire || this.touchFire;
    this.activeAim = this.aim || this.touchAim;

    const frame = {
      move: this.move,
      lookX: this.look.x + this.touchLook.x,
      lookY: (this.look.y + this.touchLook.y) * (this.invertY ? -1 : 1),
      fire: this.activeFire,
      aim: this.activeAim,
      sprint: this.sprint || this.touchSprint,
      crouch: this.crouch,
      jump: this.jumpQueued,
      reload: this.reloadQueued,
      slot: this.slotQueued,
      build: this.buildQueued,
      buildToggle: this.buildModeToggle,
      interact: this.interactQueued,
      wheel: this.wheelQueued,
      quickSwap: this.quickSwap
    };

    this.look.set(0, 0);
    this.touchLook.set(0, 0);
    this.jumpQueued = false;
    this.reloadQueued = false;
    this.slotQueued = 0;
    this.buildQueued = null;
    this.buildModeToggle = false;
    this.interactQueued = false;
    this.wheelQueued = 0;
    this.quickSwap = false;
    this.touchMove.set(0, 0);

    return frame;
  }

  dispose() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
  }
}
