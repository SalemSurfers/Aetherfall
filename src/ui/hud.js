// The in-match interface.
//
// Everything is a DOM element over the canvas. Three has no text, so the
// readouts, the inventory strip, the crosshair, the minimap canvas and the
// victory screen all live here.
//
// The same class serves keyboard/mouse and touch: touch control groups are
// created only when the device reports a coarse pointer.

import { WEAPONS, RARITY_BY_ID, ISLAND } from '../core/config.js';
import { iconDataURI } from '../icons.js';

const hud = () => document.getElementById('hud');

const isTouch = () => window.matchMedia('(any-pointer: coarse)').matches;

/// Draws the island's silhouette once, then reuses it every frame. The minimap
/// would be a per-frame terrain sample otherwise, which is far too slow.
export class Minimap {
  constructor(size = 150) {
    this.size = size;
    this.canvas = document.createElement('canvas');
    this.canvas.width = size * 2;
    this.canvas.height = size * 2;
    this.canvas.className = 'hud-minimap-canvas';
    this.canvas.style.width = `${size}px`;
    this.canvas.style.height = `${size}px`;
    this.ctx = this.canvas.getContext('2d');
    this.base = null;
    this.range = 320;
    this.ready = false;
  }

  /// Renders the whole island once into an offscreen canvas at `resolution`.
  buildBase(heightAt, resolution = 448) {
    const canvas = document.createElement('canvas');
    canvas.width = resolution;
    canvas.height = resolution;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(resolution, resolution);

    // `span` is the width of the whole world the map covers, in world units,
    // and every conversion below divides by it. Do not multiply by two again.
    const span = ISLAND.radius * 2.4;

    for (let y = 0; y < resolution; y++) {
      for (let x = 0; x < resolution; x++) {
        const wx = (x / resolution - 0.5) * span;
        const wz = (y / resolution - 0.5) * span;
        const h = heightAt(wx, wz);
        const i = (y * resolution + x) * 4;

        if (h < 0) {
          const depth = Math.min(1, -h / 30);
          image.data[i] = 18 + (1 - depth) * 22;
          image.data[i + 1] = 58 + (1 - depth) * 46;
          image.data[i + 2] = 84 + (1 - depth) * 40;
          image.data[i + 3] = 255;
          continue;
        }

        // Land: green low, tan mid, grey and white high, sand at the shore.
        let r;
        let g;
        let b;
        if (h < 2.4) {
          r = 200; g = 186; b = 142;
        } else if (h < 60) {
          const t = h / 60;
          r = 96 - t * 26; g = 130 - t * 40; b = 74 - t * 20;
        } else if (h < 88) {
          r = 118; g = 116; b = 108;
        } else {
          r = 226; g = 232; b = 236;
        }
        // Relief shading, so the minimap has readable mountains.
        const hn = heightAt(wx + 6, wz + 6);
        const shade = Math.max(0.72, Math.min(1.25, 1 + (h - hn) * 0.03));

        image.data[i] = Math.min(255, r * shade);
        image.data[i + 1] = Math.min(255, g * shade);
        image.data[i + 2] = Math.min(255, b * shade);
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    this.base = canvas;
    this.span = span;
    this.ready = true;
  }

  /// World position to minimap canvas coordinates in the full-island view.
  toCanvas(x, z) {
    const s = this.canvas.width;
    return {
      x: (x / this.span + 0.5) * s,
      y: (z / this.span + 0.5) * s
    };
  }

  /// Draws the map, storm circle, POI labels and the player's arrow.
  draw({ player, storm, bots, scale = 1, center = null, heading = 0 }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const s = this.canvas.width;
    ctx.clearRect(0, 0, s, s);

    ctx.save();
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s / 2 - 2, 0, Math.PI * 2);
    ctx.clip();

    if (center) {
      // A zoomed, player-centred view: sample a window of the base image and
      // stretch it to fill the minimap.
      const viewSpan = this.span / scale;
      const px = center.x;
      const pz = center.z;
      const res = this.base.width;
      const sx = ((px - viewSpan / 2) / this.span + 0.5) * res;
      const sz = ((pz - viewSpan / 2) / this.span + 0.5) * res;
      const sw = (viewSpan / this.span) * res;
      ctx.drawImage(this.base, sx, sz, sw, sw, 0, 0, s, s);

      const toView = (x, z) => ({
        x: ((x - (px - viewSpan / 2)) / viewSpan) * s,
        y: ((z - (pz - viewSpan / 2)) / viewSpan) * s
      });

      // Storm.
      const c = toView(storm.center.x, storm.center.y);
      const r = (storm.radius / viewSpan) * s;
      ctx.strokeStyle = 'rgba(170,110,255,0.9)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.stroke();

      if (storm.state === 'break' && storm.targetRadius) {
        const tc = toView(storm.targetCenter.x, storm.targetCenter.y);
        const tr = (storm.targetRadius / viewSpan) * s;
        ctx.strokeStyle = 'rgba(140,255,210,0.85)';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.arc(tc.x, tc.y, tr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Nearby enemies, only once they are close.
      for (const bot of bots) {
        if (bot.dead) continue;
        const d = Math.hypot(bot.position.x - player.x, bot.position.z - player.z);
        if (d > viewSpan * 0.6) continue;
        const p = toView(bot.position.x, bot.position.z);
        ctx.fillStyle = 'rgba(255,90,80,0.85)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Player arrow.
      const pp = toView(player.x, player.z);
      drawArrow(ctx, pp.x, pp.y, heading, 9, '#fff4c8');
    } else {
      // Full island.
      ctx.drawImage(this.base, 0, 0, s, s);

      const c = this.toCanvas(storm.center.x, storm.center.y);
      const r = (storm.radius / this.span) * s;
      ctx.strokeStyle = 'rgba(170,110,255,0.95)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.stroke();

      if (storm.state === 'break' && storm.targetRadius) {
        const tc = this.toCanvas(storm.targetCenter.x, storm.targetCenter.y);
        const tr = (storm.targetRadius / this.span) * s;
        ctx.strokeStyle = 'rgba(140,255,210,0.9)';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([8, 7]);
        ctx.beginPath();
        ctx.arc(tc.x, tc.y, tr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const pp = this.toCanvas(player.x, player.z);
      drawArrow(ctx, pp.x, pp.y, heading, 11, '#fff4c8');
    }

    ctx.restore();
  }

  drawPoiLabels(ctx, labels) {
    // Kept for the expanded map view.
  }
}

function drawArrow(ctx, x, y, heading, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-heading);
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.lineTo(size * 0.68, size * 0.72);
  ctx.lineTo(0, size * 0.34);
  ctx.lineTo(-size * 0.68, size * 0.72);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

export class MatchHUD {
  constructor() {
    this.root = document.createElement('div');
    this.root.className = 'match-hud';
    hud().appendChild(this.root);

    this.touch = isTouch();
    this.elements = {};
    this.build();

    this.toastTimer = 0;
    this.killFeedItems = [];
    this.hitMarkerTimer = 0;
    this.popups = [];
  }

  build() {
    const r = this.root;

    // -- Crosshair ---------------------------------------------------------
    this.crosshair = el('div', 'hud-crosshair');
    this.crosshair.innerHTML =
      '<div class="xh-dot"></div><div class="xh-line xh-t"></div>' +
      '<div class="xh-line xh-b"></div><div class="xh-line xh-l"></div>' +
      '<div class="xh-line xh-r"></div>';
    r.appendChild(this.crosshair);

    this.hitMarker = el('div', 'hud-hitmarker');
    this.hitMarker.innerHTML = '<span></span><span></span><span></span><span></span>';
    r.appendChild(this.hitMarker);

    // -- Top bar -----------------------------------------------------------
    const top = el('div', 'hud-top');
    r.appendChild(top);

    this.stormBox = el('div', 'hud-storm');
    this.stormBox.innerHTML =
      '<div class="hs-phase">STORM</div><div class="hs-time">0:00</div>';
    top.appendChild(this.stormBox);
    this.stormPhaseEl = this.stormBox.querySelector('.hs-phase');
    this.stormTimeEl = this.stormBox.querySelector('.hs-time');

    this.aliveBox = el('div', 'hud-alive');
    this.aliveBox.innerHTML =
      '<svg viewBox="0 0 24 24" class="ha-icon"><path d="M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm-7 18v-2a7 7 0 0 1 14 0v2z"/></svg>' +
      '<span class="ha-count">16</span>';
    top.appendChild(this.aliveBox);
    this.aliveCountEl = this.aliveBox.querySelector('.ha-count');

    this.killBox = el('div', 'hud-kills');
    this.killBox.innerHTML = '<span class="hk-label">ELIMS</span><span class="hk-count">0</span>';
    top.appendChild(this.killBox);
    this.killCountEl = this.killBox.querySelector('.hk-count');

    // -- Minimap -----------------------------------------------------------
    this.minimapPanel = el('div', 'hud-minimap');
    this.minimap = new Minimap(140);
    this.minimapPanel.appendChild(this.minimap.canvas);
    const mapFrame = el('div', 'hud-minimap-frame');
    this.minimapPanel.appendChild(mapFrame);
    r.appendChild(this.minimapPanel);

    // -- Vitals ------------------------------------------------------------
    const vitals = el('div', 'hud-vitals');
    vitals.innerHTML = `
      <div class="vital-row">
        <div class="vital-bar shield"><div class="vital-fill"></div><span class="vital-num">0</span></div>
      </div>
      <div class="vital-row">
        <div class="vital-bar health"><div class="vital-fill"></div><span class="vital-num">100</span></div>
      </div>`;
    r.appendChild(vitals);
    this.shieldFill = vitals.querySelector('.shield .vital-fill');
    this.shieldNum = vitals.querySelector('.shield .vital-num');
    this.healthFill = vitals.querySelector('.health .vital-fill');
    this.healthNum = vitals.querySelector('.health .vital-num');
    this.vitalsEl = vitals;

    // -- Materials ---------------------------------------------------------
    this.materials = el('div', 'hud-materials');
    this.materials.innerHTML =
      '<svg viewBox="0 0 24 24" class="mat-icon"><path d="M12 2 2 7l10 5 10-5-10-5zm0 9L2 16l10 5 10-5-10-5z"/></svg>' +
      '<span class="mat-count">0</span>';
    r.appendChild(this.materials);
    this.materialsCount = this.materials.querySelector('.mat-count');

    // -- Inventory ---------------------------------------------------------
    this.inventory = el('div', 'hud-inventory');
    r.appendChild(this.inventory);
    this.slots = [];
    for (let i = 0; i < 5; i++) {
      const slot = el('div', 'hud-slot');
      slot.innerHTML =
        `<span class="slot-key">${i + 1}</span>` +
        `<span class="slot-name"></span>` +
        `<span class="slot-ammo"></span>`;
      this.inventory.appendChild(slot);
      this.slots.push(slot);
    }

    // -- Weapon card -------------------------------------------------------
    this.weaponCard = el('div', 'hud-weapon');
    this.weaponCard.innerHTML =
      '<div class="wc-name">UNARMED</div>' +
      '<div class="wc-ammo"><span class="wc-mag">0</span>' +
      '<span class="wc-sep">/</span><span class="wc-res">0</span></div>';
    r.appendChild(this.weaponCard);
    this.weaponName = this.weaponCard.querySelector('.wc-name');
    this.weaponMag = this.weaponCard.querySelector('.wc-mag');
    this.weaponReserve = this.weaponCard.querySelector('.wc-res');

    // -- Build palette -----------------------------------------------------
    this.buildPalette = el('div', 'hud-build');
    this.buildPalette.innerHTML = `
      <div class="bp-piece" data-piece="wall"><span>WALL</span><em>Z</em></div>
      <div class="bp-piece" data-piece="floor"><span>FLOOR</span><em>X</em></div>
      <div class="bp-piece" data-piece="ramp"><span>RAMP</span><em>C</em></div>
      <div class="bp-piece" data-piece="roof"><span>ROOF</span><em>V</em></div>`;
    r.appendChild(this.buildPalette);
    this.buildPieces = [...this.buildPalette.querySelectorAll('.bp-piece')];

    // -- Kill feed ---------------------------------------------------------
    this.killFeed = el('div', 'hud-killfeed');
    r.appendChild(this.killFeed);

    // -- Toast -------------------------------------------------------------
    this.toast = el('div', 'hud-toast');
    r.appendChild(this.toast);

    // -- Prompt ------------------------------------------------------------
    this.prompt = el('div', 'hud-prompt');
    r.appendChild(this.prompt);

    // -- Bus panel ---------------------------------------------------------
    this.busPanel = el('div', 'hud-bus');
    this.busPanel.innerHTML =
      '<div class="bb-title">BATTLE BUS</div>' +
      '<div class="bb-hint"></div>' +
      '<div class="bb-bar"><div class="bb-fill"></div></div>';
    r.appendChild(this.busPanel);
    this.busHint = this.busPanel.querySelector('.bb-hint');
    this.busFill = this.busPanel.querySelector('.bb-fill');

    // -- Storm warning vignette -------------------------------------------
    this.stormVignette = el('div', 'hud-storm-vignette');
    r.appendChild(this.stormVignette);

    // -- Damage flash ------------------------------------------------------
    this.damageFlash = el('div', 'hud-damage');
    r.appendChild(this.damageFlash);

    // -- Touch controls ----------------------------------------------------
    if (this.touch) this.buildTouch();

    this.buildKeyHint();
  }

  buildKeyHint() {
    const hint = el('div', 'hud-keyhint');
    hint.innerHTML = this.touch
      ? '<span>Left stick: move</span><span>Right pad: look</span>'
      : '<span>WASD move</span><span>Shift sprint</span><span>Ctrl crouch/slide</span>' +
        '<span>Space jump/drop</span><span>R reload</span><span>Q swap</span>' +
        '<span>B build</span><span>E loot</span><span>M map</span><span>Esc pause</span>';
    this.root.appendChild(hint);
    this.keyHint = hint;
    // Fades out once the player has moved.
    setTimeout(() => hint.classList.add('faded'), 12000);
  }

  buildTouch() {
    // Left stick.
    const stick = el('div', 'hud-stick');
    stick.innerHTML = '<div class="stick-knob"></div>';
    this.root.appendChild(stick);
    this.stickEl = stick;
    this.stickKnob = stick.querySelector('.stick-knob');
    this.stickCenter = { x: 0, y: 0 };

    // Look pad: the whole right half, as an invisible pad.
    const lookPad = el('div', 'hud-lookpad');
    this.root.appendChild(lookPad);
    this.lookPad = lookPad;

    // Action buttons.
    const actions = el('div', 'hud-actions');

    const mkButton = (icon, cls, label) => {
      const b = document.createElement('button');
      b.className = `hud-action ${cls}`;
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.style.backgroundImage = `url("${iconDataURI(icon, '#eaf2f6')}")`;
      actions.appendChild(b);
      return b;
    };

    this.fireButton = mkButton('crosshair', 'act-fire', 'Fire');
    this.aimButton = mkButton('focus', 'act-aim', 'Aim');
    this.jumpButton = mkButton('arrow-up', 'act-jump', 'Jump');
    this.reloadButton = mkButton('refresh-cw', 'act-reload', 'Reload');
    this.buildButton = mkButton('hammer', 'act-build', 'Build');
    this.lootButton = mkButton('hand', 'act-loot', 'Loot');
    this.crouchButton = mkButton('arrow-down-to-line', 'act-crouch', 'Crouch');

    this.root.appendChild(actions);
    this.actionsEl = actions;
  }

  /// The 3D world is now built, so the minimap can render its base image.
  bakeMinimap(heightAt) {
    this.minimap.buildBase(heightAt);
  }

  setStorm(phaseLabel, time, closing) {
    this.stormPhaseEl.textContent = phaseLabel;
    const minutes = Math.floor(time / 60);
    const seconds = Math.floor(time % 60);
    this.stormTimeEl.textContent = `${minutes}:${seconds.toString().padStart(2, '0')}`;
    this.stormBox.classList.toggle('closing', closing);
  }

  setAlive(count) {
    this.aliveCountEl.textContent = String(count);
  }

  setKills(count) {
    this.killCountEl.textContent = String(count);
  }

  setVitals(health, shield) {
    const h = Math.max(0, Math.round(health));
    const s = Math.max(0, Math.round(shield));
    this.healthFill.style.width = `${h}%`;
    this.shieldFill.style.width = `${s}%`;
    this.healthNum.textContent = h;
    this.shieldNum.textContent = s;
    this.vitalsEl.classList.toggle('critical', h < 30);
  }

  setMaterials(count) {
    this.materialsCount.textContent = String(count);
  }

  setInventory(inv) {
    for (let i = 0; i < 5; i++) {
      const slot = inv.slots[i];
      const el = this.slots[i];
      el.classList.toggle('filled', !!slot);
      el.classList.toggle('active', i === inv.active && !!slot);
      if (slot) {
        const def = WEAPONS[slot.weapon];
        const rarity = RARITY_BY_ID[slot.rarity];
        el.querySelector('.slot-name').textContent = def.short;
        el.querySelector('.slot-ammo').textContent = slot.mag;
        el.style.setProperty('--rarity', rarity.css);
      } else {
        el.querySelector('.slot-name').textContent = '';
        el.querySelector('.slot-ammo').textContent = '';
        el.style.setProperty('--rarity', 'rgba(255,255,255,0.12)');
      }
    }

    const slot = inv.current;
    if (slot) {
      const def = WEAPONS[slot.weapon];
      const rarity = RARITY_BY_ID[slot.rarity];
      this.weaponName.textContent = `${rarity.name.toUpperCase()} ${def.short}`;
      this.weaponName.style.color = rarity.css;
      this.weaponMag.textContent = String(slot.mag);
      this.weaponReserve.textContent = String(inv.ammo[def.ammo] ?? 0);
      this.weaponCard.classList.add('visible');
    } else {
      this.weaponName.textContent = 'UNARMED';
      this.weaponName.style.color = 'rgba(255,255,255,0.5)';
      this.weaponMag.textContent = '0';
      this.weaponReserve.textContent = '0';
    }
  }

  setBuildMode(active, type) {
    this.buildPalette.classList.toggle('visible', active);
    for (const piece of this.buildPieces) {
      piece.classList.toggle('selected', piece.dataset.piece === type);
    }
  }

  setCrosshair(state) {
    this.crosshair.classList.toggle('aiming', state.aiming);
    this.crosshair.classList.toggle('hidden', state.hidden);
    this.crosshair.classList.toggle('firing', state.firing);
    if (state.spread !== undefined) {
      this.crosshair.style.setProperty('--spread', `${state.spread}px`);
    }
  }

  hitmarker(headshot) {
    this.hitMarker.classList.remove('show', 'headshot');
    // Force a reflow so the animation restarts every hit.
    void this.hitMarker.offsetWidth;
    this.hitMarker.classList.add('show');
    if (headshot) this.hitMarker.classList.add('headshot');
  }

  flashDamage() {
    this.damageFlash.classList.remove('show');
    void this.damageFlash.offsetWidth;
    this.damageFlash.classList.add('show');
  }

  showToast(text, duration = 2.4) {
    this.toast.textContent = text;
    this.toast.classList.add('show');
    this.toastTimer = duration;
  }

  showPrompt(text) {
    if (text) {
      this.prompt.textContent = text;
      this.prompt.classList.add('show');
    } else {
      this.prompt.classList.remove('show');
    }
  }

  showBusPanel(visible, hint, progress) {
    this.busPanel.classList.toggle('visible', visible);
    if (hint !== undefined) this.busHint.textContent = hint;
    if (progress !== undefined) this.busFill.style.width = `${Math.round(progress * 100)}%`;
  }

  addKillFeed(killer, victim, weapon) {
    const item = el('div', 'kf-item');
    const who = killer === 'You' ? '<em class="kf-you">You</em>' : escapeHtml(killer);
    item.innerHTML = `${who}<span class="kf-weapon">${escapeHtml(weapon)}</span>${escapeHtml(victim)}`;
    this.killFeed.appendChild(item);
    requestAnimationFrame(() => item.classList.add('in'));
    this.killFeedItems.push({ el: item, life: 6 });

    while (this.killFeedItems.length > 5) {
      const old = this.killFeedItems.shift();
      old.el.remove();
    }
  }

  setStormWarning(active, intensity = 0) {
    this.stormVignette.classList.toggle('show', active);
    this.stormVignette.style.opacity = String(Math.min(0.85, 0.3 + intensity * 0.5));
  }

  update(dt, data) {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.remove('show');
    }

    for (let i = this.killFeedItems.length - 1; i >= 0; i--) {
      const item = this.killFeedItems[i];
      item.life -= dt;
      if (item.life < 0.8) item.el.classList.remove('in');
      if (item.life <= 0) {
        item.el.remove();
        this.killFeedItems.splice(i, 1);
      }
    }

    if (data) this.minimap.draw(data);
  }

  show() { this.root.classList.add('visible'); }
  hide() { this.root.classList.remove('visible'); }

  dispose() {
    this.root.remove();
  }
}

function el(tag, className) {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// --- Touch plumbing ----------------------------------------------------------

/// Wires the touch stick, look pad and buttons to the Input object. Called by
/// the match scene once the HUD exists and the input is live.
export function bindTouchControls(hudInstance, input, handlers) {
  if (!hudInstance.touch) return () => {};

  const stick = hudInstance.stickEl;
  const knob = hudInstance.stickKnob;
  const lookPad = hudInstance.lookPad;
  let stickId = null;
  let lookId = null;
  let lookX = 0;
  let lookY = 0;
  const maxRadius = 52;

  const stickStart = (e) => {
    stickId = e.pointerId;
    stick.setPointerCapture(e.pointerId);
    const rect = stick.getBoundingClientRect();
    hudInstance.stickCenter.x = rect.left + rect.width / 2;
    hudInstance.stickCenter.y = rect.top + rect.height / 2;
    stickMove(e);
  };

  const stickMove = (e) => {
    if (e.pointerId !== stickId) return;
    let dx = e.clientX - hudInstance.stickCenter.x;
    let dy = e.clientY - hudInstance.stickCenter.y;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    input.touchMove.set(dx / maxRadius, dy / maxRadius);
  };

  const stickEnd = (e) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    knob.style.transform = 'translate(0px, 0px)';
    input.touchMove.set(0, 0);
  };

  const lookStart = (e) => {
    lookId = e.pointerId;
    lookPad.setPointerCapture(e.pointerId);
    lookX = e.clientX;
    lookY = e.clientY;
  };

  const lookMove = (e) => {
    if (e.pointerId !== lookId) return;
    // Feed the same look channel the mouse uses, in radians.
    input.look.x += (e.clientX - lookX) * 0.006;
    input.look.y += (e.clientY - lookY) * 0.006;
    lookX = e.clientX;
    lookY = e.clientY;
  };

  const lookEnd = (e) => {
    if (e.pointerId !== lookId) return;
    lookId = null;
  };

  stick.addEventListener('pointerdown', stickStart);
  stick.addEventListener('pointermove', stickMove);
  stick.addEventListener('pointerup', stickEnd);
  stick.addEventListener('pointercancel', stickEnd);

  lookPad.addEventListener('pointerdown', lookStart);
  lookPad.addEventListener('pointermove', lookMove);
  lookPad.addEventListener('pointerup', lookEnd);
  lookPad.addEventListener('pointercancel', lookEnd);

  const hold = (button, onDown, onUp) => {
    const down = (e) => { e.preventDefault(); button.classList.add('held'); onDown(); };
    const up = (e) => { e.preventDefault(); button.classList.remove('held'); onUp?.(); };
    button.addEventListener('pointerdown', down);
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('pointerleave', up);
  };

  hold(hudInstance.fireButton, () => { input.touchFire = true; }, () => { input.touchFire = false; });
  hold(hudInstance.aimButton, () => { input.touchAim = true; }, () => { input.touchAim = false; });
  hold(hudInstance.crouchButton, () => { input.crouch = true; }, () => { input.crouch = false; });
  hudInstance.jumpButton.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    input.jumpQueued = true;
  });
  hudInstance.reloadButton.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    input.reloadQueued = true;
  });
  hudInstance.buildButton.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    // On touch, a tap in build mode cycles the piece; a long press leaves it.
    input.buildModeToggle = true;
  });
  hudInstance.lootButton.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    input.interactQueued = true;
  });

  // Tapping a piece in the on-screen palette selects it.
  hudInstance.buildPieceButtons = [...hudInstance.root.querySelectorAll('.bp-piece')];
  hudInstance.buildPieceClick = (e) => {
    const piece = e.currentTarget.dataset.piece;
    if (piece) input.buildQueued = piece;
  };
  for (const button of hudInstance.buildPieceButtons) {
    button.addEventListener('pointerdown', hudInstance.buildPieceClick);
  }

  return () => {
    stick.removeEventListener('pointerdown', stickStart);
    stick.removeEventListener('pointermove', stickMove);
    stick.removeEventListener('pointerup', stickEnd);
    lookPad.removeEventListener('pointerdown', lookStart);
    lookPad.removeEventListener('pointermove', lookMove);
    lookPad.removeEventListener('pointerup', lookEnd);
    if (hudInstance.buildPieceClick) {
      for (const button of hudInstance.buildPieceButtons ?? []) {
        button.removeEventListener('pointerdown', hudInstance.buildPieceClick);
      }
    }
  };
}
