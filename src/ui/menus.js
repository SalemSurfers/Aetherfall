// The screens around a match: main menu, pause, settings, victory and defeat.
//
// Every one of them is a DOM overlay, so a button works by tap, click and key
// with no extra wiring, and each reports back to the caller through a callback.

import { iconDataURI } from '../icons.js';

const hud = () => document.getElementById('hud');

function el(tag, className, html) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

export class MenuScreen {
  constructor(className = '') {
    this.root = el('div', `menu-screen ${className}`);
    hud().appendChild(this.root);
    this._keys = null;
  }

  show() { this.root.classList.add('visible'); }
  hide() { this.root.classList.remove('visible'); }
  dispose() {
    if (this._keys) window.removeEventListener('keydown', this._keys);
    this.root.remove();
  }

  /// Calls `fn` on Enter or Space, the way a menu should confirm.
  onConfirm(fn) {
    this._keys = (e) => {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', this._keys);
    return this._keys;
  }
}

// --- Main menu ---------------------------------------------------------------

export class MainMenu extends MenuScreen {
  constructor({ onPlay, onSettings, onHowTo, onMultiplayer }) {
    super('main-menu');

    this.root.innerHTML = `
      <div class="mm-backdrop"></div>
      <div class="mm-content">
        <div class="mm-logo">
          <div class="mm-title">AETHERFALL</div>
          <div class="mm-sub">LAST ONE STANDING</div>
        </div>
        <div class="mm-stats">
          <div class="mm-stat"><span class="ms-num">16</span><span class="ms-label">COMBATANTS</span></div>
          <div class="mm-stat"><span class="ms-num">1</span><span class="ms-label">VICTOR</span></div>
          <div class="mm-stat"><span class="ms-num">7</span><span class="ms-label">SECTORS</span></div>
        </div>
        <div class="mm-buttons">
          <button class="mm-btn primary" data-action="play">
            <span class="mb-label">DEPLOY</span>
            <span class="mb-hint">Enter</span>
          </button>
          <button class="mm-btn" data-action="multiplayer">
            <span class="mb-label">MULTIPLAYER</span>
            <span class="mb-hint">Online</span>
          </button>
          <button class="mm-btn" data-action="settings">
            <span class="mb-label">SETTINGS</span>
          </button>
          <button class="mm-btn" data-action="howto">
            <span class="mb-label">HOW TO PLAY</span>
          </button>
        </div>
        <div class="mm-footer">Original battle royale &middot; procedurally built island</div>
      </div>`;

    this.root.querySelector('[data-action="play"]').addEventListener('click', () => onPlay?.());
    this.root.querySelector('[data-action="multiplayer"]').addEventListener('click', () => onMultiplayer?.());
    this.root.querySelector('[data-action="settings"]').addEventListener('click', () => onSettings?.());
    this.root.querySelector('[data-action="howto"]').addEventListener('click', () => onHowTo?.());

    this.onConfirm(() => onPlay?.());
  }
}

// --- Settings ----------------------------------------------------------------

export class SettingsScreen extends MenuScreen {
  constructor({ onBack, settings, onChange }) {
    super('settings-menu');
    this.settings = settings;
    this.onChange = onChange;

    this.root.innerHTML = `
      <div class="mm-content narrow">
        <div class="screen-title">SETTINGS</div>
        <div class="settings-list">
          <label class="setting-row">
            <span>Look sensitivity</span>
            <input type="range" min="0.4" max="2.6" step="0.1" name="sensitivity">
            <em class="sv"></em>
          </label>
          <label class="setting-row">
            <span>Invert vertical look</span>
            <input type="checkbox" name="invertY">
            <em class="sv"></em>
          </label>
          <label class="setting-row">
            <span>Field of view</span>
            <input type="range" min="60" max="100" step="2" name="fov">
            <em class="sv"></em>
          </label>
          <label class="setting-row">
            <span>Render scale</span>
            <input type="range" min="0.6" max="1.4" step="0.05" name="renderScale">
            <em class="sv"></em>
          </label>
          <label class="setting-row">
            <span>Opponents</span>
            <input type="range" min="5" max="23" step="1" name="bots">
            <em class="sv"></em>
          </label>
          <label class="setting-row">
            <span>Bot difficulty</span>
            <input type="range" min="0.2" max="1" step="0.05" name="skill">
            <em class="sv"></em>
          </label>
        </div>
        <button class="mm-btn primary" data-action="back"><span class="mb-label">BACK</span></button>
      </div>`;

    this.inputs = {};
    for (const input of this.root.querySelectorAll('input')) {
      this.inputs[input.name] = input;
      input.addEventListener('input', () => this.sync(input));
      input.addEventListener('change', () => this.sync(input));
    }
    this.root.querySelector('[data-action="back"]').addEventListener('click', () => onBack?.());
    this.refresh();
  }

  refresh() {
    const s = this.settings;
    this.inputs.sensitivity.value = s.sensitivity;
    this.inputs.invertY.checked = s.invertY;
    this.inputs.fov.value = s.fov;
    this.inputs.renderScale.value = s.renderScale;
    this.inputs.bots.value = s.bots;
    this.inputs.skill.value = s.skill;
    for (const input of Object.values(this.inputs)) this.sync(input, true);
  }

  sync(input, quiet = false) {
    const s = this.settings;
    const name = input.name;
    if (input.type === 'checkbox') {
      s[name] = input.checked;
    } else {
      s[name] = parseFloat(input.value);
    }
    const em = input.parentElement.querySelector('.sv');
    if (em) {
      if (name === 'invertY') em.textContent = s.invertY ? 'On' : 'Off';
      else if (name === 'bots') em.textContent = String(s.bots);
      else if (name === 'skill') {
        em.textContent = s.skill < 0.4 ? 'Recruit' : s.skill < 0.7 ? 'Veteran' : 'Elite';
      } else if (name === 'fov') em.textContent = `${s.fov}°`;
      else if (name === 'renderScale') em.textContent = `${Math.round(s.renderScale * 100)}%`;
      else em.textContent = s.sensitivity.toFixed(1);
    }
    if (!quiet) this.onChange?.(name, s[name]);
  }
}

// --- How to play -------------------------------------------------------------

export class HowToScreen extends MenuScreen {
  constructor({ onBack }) {
    super('howto-menu');
    this.root.innerHTML = `
      <div class="mm-content narrow">
        <div class="screen-title">HOW TO PLAY</div>
        <div class="howto-grid">
          <div class="ht-section">
            <h4>ON FOOT</h4>
            <p><b>WASD</b> move &middot; <b>Shift</b> sprint &middot; <b>Ctrl</b> crouch, and slide while sprinting</p>
            <p><b>Space</b> jump &middot; <b>Mouse</b> look &middot; <b>Left click</b> fire &middot; <b>Right click</b> aim</p>
            <p><b>R</b> reload &middot; <b>Q</b> swap weapon &middot; <b>1-5</b> pick a slot &middot; <b>E</b> loot</p>
          </div>
          <div class="ht-section">
            <h4>BUILDING</h4>
            <p><b>B</b> toggles build mode &middot; <b>Z</b> wall &middot; <b>X</b> floor &middot; <b>C</b> ramp &middot; <b>V</b> roof</p>
            <p>Click to place. Each piece costs 10 materials. Walls block bullets, ramps let you take the high ground.</p>
          </div>
          <div class="ht-section">
            <h4>THE MATCH</h4>
            <p>Ride the bus, press <b>Space</b> to jump, and steer with the mouse. Your glider opens on its own.</p>
            <p>The storm closes in phases. Get inside the circle or take damage. Chests and amber beams mark loot.</p>
            <p><b>M</b> opens the full map &middot; <b>Esc</b> pauses.</p>
          </div>
          <div class="ht-section">
            <h4>TOUCH</h4>
            <p>Left stick moves, drag the right side to look. The buttons on the right fire, aim, jump, reload, loot and build.</p>
          </div>
        </div>
        <button class="mm-btn primary" data-action="back"><span class="mb-label">BACK</span></button>
      </div>`;
    this.root.querySelector('[data-action="back"]').addEventListener('click', () => onBack?.());
  }
}

// --- Pause -------------------------------------------------------------------

export class PauseScreen extends MenuScreen {
  constructor({ onResume, onSettings, onQuit }) {
    super('pause-menu');
    this.root.innerHTML = `
      <div class="mm-content narrow">
        <div class="screen-title">PAUSED</div>
        <div class="mm-buttons">
          <button class="mm-btn primary" data-action="resume"><span class="mb-label">RESUME</span><span class="mb-hint">Esc</span></button>
          <button class="mm-btn" data-action="settings"><span class="mb-label">SETTINGS</span></button>
          <button class="mm-btn danger" data-action="quit"><span class="mb-label">LEAVE MATCH</span></button>
        </div>
      </div>`;
    this.root.querySelector('[data-action="resume"]').addEventListener('click', () => onResume?.());
    this.root.querySelector('[data-action="settings"]').addEventListener('click', () => onSettings?.());
    this.root.querySelector('[data-action="quit"]').addEventListener('click', () => onQuit?.());
  }
}

// --- End screens -------------------------------------------------------------

export class EndScreen extends MenuScreen {
  constructor({ victory, stats, onPlayAgain, onMenu }) {
    super(`end-screen ${victory ? 'victory' : 'defeat'}`);

    const rows = [
      ['PLACEMENT', `#${stats.placement}`, ''],
      ['ELIMINATIONS', String(stats.kills), ''],
      ['DAMAGE DEALT', String(Math.round(stats.damage)), ''],
      ['SURVIVED', stats.time, ''],
      ['CHESTS OPENED', String(stats.chests), '']
    ];

    this.root.innerHTML = `
      <div class="end-backdrop"></div>
      <div class="end-content">
        <div class="end-banner">${victory ? 'VICTORY ROYALE' : 'ELIMINATED'}</div>
        <div class="end-sub">${victory
          ? 'You are the last one standing.'
          : `You placed <b>#${stats.placement}</b> of ${stats.total}.`}</div>
        <div class="end-stats">
          ${rows.map(([k, v]) => `<div class="es-row"><span>${k}</span><b>${v}</b></div>`).join('')}
        </div>
        <div class="mm-buttons row">
          <button class="mm-btn primary" data-action="again"><span class="mb-label">PLAY AGAIN</span><span class="mb-hint">Enter</span></button>
          <button class="mm-btn" data-action="menu"><span class="mb-label">MAIN MENU</span></button>
        </div>
      </div>`;

    this.root.querySelector('[data-action="again"]').addEventListener('click', () => onPlayAgain?.());
    this.root.querySelector('[data-action="menu"]').addEventListener('click', () => onMenu?.());
    this.onConfirm(() => onPlayAgain?.());
  }
}

// --- Full map ----------------------------------------------------------------

export class MapOverlay {
  constructor(minimap) {
    this.root = el('div', 'map-overlay');
    this.canvas = document.createElement('canvas');
    this.canvas.width = 720;
    this.canvas.height = 720;
    this.canvas.className = 'map-canvas';
    this.root.appendChild(this.canvas);
    const legend = el('div', 'map-legend',
      '<span class="ml-storm"></span>Storm &nbsp; ' +
      '<span class="ml-next"></span>Next circle &nbsp; ' +
      '<span class="ml-you"></span>You');
    this.root.appendChild(legend);
    this.minimap = minimap;
    this.ctx = this.canvas.getContext('2d');
    this.visible = false;
    hud().appendChild(this.root);
  }

  toggle() {
    this.visible = !this.visible;
    this.root.classList.toggle('visible', this.visible);
    return this.visible;
  }

  show(on = true) {
    this.visible = on;
    this.root.classList.toggle('visible', on);
  }

  draw(data) {
    if (!this.visible) return;
    const ctx = this.ctx;
    const s = this.canvas.width;
    if (!this.minimap.ready) return;

    ctx.clearRect(0, 0, s, s);
    ctx.drawImage(this.minimap.base, 0, 0, s, s);

    // The base image covers `span` world units across, so a world coordinate
    // maps to the canvas by dividing by that span and shifting to the centre.
    const toMap = (x, z) => ({
      x: (x / this.minimap.span + 0.5) * s,
      y: (z / this.minimap.span + 0.5) * s
    });

    const c = toMap(data.storm.center.x, data.storm.center.y);
    const r = (data.storm.radius / this.minimap.span) * s;
    ctx.strokeStyle = 'rgba(170,110,255,0.95)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.stroke();

    if (data.storm.state === 'break') {
      const tc = toMap(data.storm.targetCenter.x, data.storm.targetCenter.y);
      const tr = (data.storm.targetRadius / this.minimap.span) * s;
      ctx.strokeStyle = 'rgba(140,255,210,0.9)';
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.arc(tc.x, tc.y, tr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Place names.
    ctx.font = 'bold 15px -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const poi of data.pois ?? []) {
      const p = toMap(poi.x, poi.z);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillText(poi.name, p.x + 1, p.y + 1);
      ctx.fillStyle = 'rgba(255,248,220,0.95)';
      ctx.fillText(poi.name, p.x, p.y);
    }

    for (const bot of data.bots ?? []) {
      if (bot.dead) continue;
      const p = toMap(bot.position.x, bot.position.z);
      ctx.fillStyle = 'rgba(255,86,74,0.9)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    const pp = toMap(data.player.x, data.player.z);
    ctx.save();
    ctx.translate(pp.x, pp.y);
    ctx.rotate(-data.heading);
    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.lineTo(9, 10);
    ctx.lineTo(0, 5);
    ctx.lineTo(-9, 10);
    ctx.closePath();
    ctx.fillStyle = '#fff4c8';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  dispose() { this.root.remove(); }
}
