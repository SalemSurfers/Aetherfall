// The third-person rig: springs behind the operative, pulls in when a wall is
// in the way, and tightens over the shoulder while aiming.

import * as THREE from 'three';
import { raycastWorld } from './physics.js';
import { heightAt } from '../world/heightfield.js';

export class ThirdPersonCamera {
  constructor(camera) {
    this.camera = camera;
    this.yaw = 0;
    // Positive pitch lifts the camera above the target, so it looks down.
    this.pitch = 0.17;
    this.distance = 5.4;
    this.targetDistance = 5.4;
    this.currentDistance = 5.4;
    this.height = 1.55;
    this.shoulder = 0.55;
    this.smoothPitch = this.pitch;

    this.target = new THREE.Vector3();
    this.smoothTarget = new THREE.Vector3();
    this.desired = new THREE.Vector3();
    this.dir = new THREE.Vector3();
    this.tmp = new THREE.Vector3();
    this.initialised = false;

    this.minPitch = -0.75;
    this.maxPitch = 1.05;
    this.sensitivity = 0.0022;

    this.shakeAmount = 0;
    this.shakeTime = 0;
  }

  /// `look` is the raw pointer delta in radians.
  addLook(dx, dy) {
    this.yaw -= dx;
    this.pitch += dy;
    this.pitch = Math.max(this.minPitch, Math.min(this.maxPitch, this.pitch));
  }

  shake(amount) {
    this.shakeAmount = Math.min(0.35, this.shakeAmount + amount);
  }

  update(dt, focus, { aiming = false, sprinting = false, airborne = false, collision = null } = {}) {
    // Aim pulls in over the shoulder; a sprint pushes out a little.
    this.targetDistance = aiming ? 3.1 : (airborne ? 6.0 : (sprinting ? 6.2 : 5.4));
    this.currentDistance += (this.targetDistance - this.currentDistance) * Math.min(1, dt * 9);

    this.smoothPitch += (this.pitch - this.smoothPitch) * Math.min(1, dt * 14);

    this.target.set(focus.x, focus.y + this.height, focus.z);
    if (!this.initialised) {
      this.smoothTarget.copy(this.target);
      this.initialised = true;
    } else {
      // Follow with a spring, but never lag behind a falling body.
      const followRate = airborne ? 16 : 12;
      const k = Math.min(1, dt * followRate);
      this.smoothTarget.lerp(this.target, k);
    }

    const cosPitch = Math.cos(this.smoothPitch);
    const dirX = Math.sin(this.yaw) * cosPitch;
    const dirY = Math.sin(this.smoothPitch);
    const dirZ = Math.cos(this.yaw) * cosPitch;

    // Shoulder offset, perpendicular to the view.
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const shoulderAmt = aiming ? this.shoulder * 1.35 : this.shoulder;

    this.desired.set(
      this.smoothTarget.x + dirX * this.currentDistance + rightX * shoulderAmt,
      this.smoothTarget.y + dirY * this.currentDistance + (aiming ? 0.1 : 0.35),
      this.smoothTarget.z + dirZ * this.currentDistance + rightZ * shoulderAmt
    );

    // Do not let the camera go under the ground or through a wall.
    let allowed = this.currentDistance;
    if (collision) {
      this.tmp.copy(this.desired).sub(this.smoothTarget);
      const len = this.tmp.length();
      if (len > 0.001) {
        this.tmp.divideScalar(len);
        const hit = raycastWorld(this.smoothTarget, this.tmp, len + 0.4, collision, false);
        if (hit.distance < len && hit.tag) {
          allowed = Math.max(1.1, hit.distance - 0.35);
        }
      }
    }

    if (allowed < this.currentDistance) {
      this.desired.set(
        this.smoothTarget.x + dirX * allowed + rightX * shoulderAmt * (allowed / this.currentDistance),
        this.smoothTarget.y + dirY * allowed + 0.35,
        this.smoothTarget.z + dirZ * allowed + rightZ * shoulderAmt * (allowed / this.currentDistance)
      );
    }

    const groundY = heightAt(this.desired.x, this.desired.z) + 0.9;
    if (this.desired.y < groundY) this.desired.y = groundY;

    this.camera.position.copy(this.desired);

    // Shake decays fast; reads as impact without making the player sick.
    if (this.shakeAmount > 0.0005) {
      this.shakeTime += dt * 46;
      const s = this.shakeAmount;
      this.camera.position.x += Math.sin(this.shakeTime * 1.7) * s * 0.12;
      this.camera.position.y += Math.sin(this.shakeTime * 2.3) * s * 0.12;
      this.shakeAmount *= 1 - Math.min(1, dt * 7);
    }

    this.dir.set(-dirX, -dirY, -dirZ).normalize();
    this.camera.lookAt(
      this.camera.position.x + this.dir.x * 10,
      this.camera.position.y + this.dir.y * 10,
      this.camera.position.z + this.dir.z * 10
    );

    return this.dir;
  }

  /// Where a shot from the camera lands, in world space.
  aimRay(out) {
    out.origin.copy(this.camera.position);
    out.direction.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    return out;
  }
}
