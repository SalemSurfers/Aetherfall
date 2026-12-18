// The multiplayer front end: connect, create a room, join with a code, or take
// the next public match. Once the room's phase leaves the lobby the screen
// hands the live room to MenuScene, which starts the match with it.

import { MenuScreen } from './menus.js';
import {
  MultiplayerConnection, defaultServerUrl, savedName, saveName,
  normalizeServerUrl, detectServerUrl
} from '../net/connection.js';
import { quickPlayLocalRoom, hostLocalRoom, joinLocalRoom } from '../net/local.js';

export class MultiplayerScreen extends MenuScreen {
  constructor({ onBack, onMatch }) {
    super('mp-menu');

    this.onBack = onBack;
    this.onMatch = onMatch;
    this.connection = new MultiplayerConnection();
    this.matchStarted = false;
    this.handedOver = false;
    this.busy = false;
    this.name = savedName() || 'Operative';
    this.server = defaultServerUrl();

    this.root.innerHTML = `
      <div class="mm-content wide mp-content">
        <div class="mp-head">
          <div class="screen-title">MULTIPLAYER</div>
          <div class="mp-status"><span class="mp-dot"></span><span class="mp-status-text">Offline</span></div>
        </div>

        <label class="mp-field">
          <span>CALLSIGN</span>
          <input class="mp-input" name="name" maxlength="14" autocomplete="off" spellcheck="false">
        </label>

        <div class="mp-error" hidden></div>
        <div class="mp-mode-note" hidden></div>

        <div class="mp-grid">
          <div class="mp-card">
            <h4>PUBLIC MATCH</h4>
            <p>Join the next open match. A new one starts when the last is full.</p>
            <button class="mm-btn primary" data-action="public"><span class="mb-label">QUICK PLAY</span></button>
          </div>
          <div class="mp-card">
            <h4>PRIVATE MATCH</h4>
            <p>Create a room and share its code with friends.</p>
            <button class="mm-btn" data-action="create"><span class="mb-label">CREATE ROOM</span></button>
          </div>
          <div class="mp-card">
            <h4>JOIN WITH CODE</h4>
            <p>Type the six characters your friend sent you.</p>
            <input class="mp-input mp-code-input" name="code" maxlength="6" placeholder="ABC123"
              autocomplete="off" spellcheck="false" inputmode="text">
            <button class="mm-btn" data-action="join"><span class="mb-label">JOIN</span></button>
          </div>
          <div class="mp-card">
            <h4>WI-FI / LAN</h4>
            <p>Same network? The game finds the server by itself — no address to type.</p>
            <div class="mp-detect">
              <span class="mp-dot"></span>
              <span class="mp-detect-text">Looking for a server…</span>
            </div>
            <button class="mm-btn" data-action="detect"><span class="mb-label">SCAN AGAIN</span></button>
            <details class="mp-advanced">
              <summary>Enter an address manually</summary>
              <input class="mp-input" name="server" placeholder="https://your-server.onrender.com"
                autocomplete="off" spellcheck="false" inputmode="url">
            </details>
          </div>
        </div>

        <div class="mp-lobby" hidden>
          <div class="mp-lobby-head">
            <span>ROOM CODE</span>
            <b class="mp-room-code">------</b>
            <button class="mp-copy" data-action="copy">COPY</button>
          </div>
          <div class="mp-players"></div>
          <div class="mp-lobby-actions">
            <button class="mm-btn primary" data-action="start" hidden><span class="mb-label">START MATCH</span></button>
            <button class="mm-btn danger" data-action="leave"><span class="mb-label">LEAVE ROOM</span></button>
          </div>
          <div class="mp-hint"></div>
        </div>

        <button class="mm-btn" data-action="back"><span class="mb-label">BACK</span></button>
      </div>`;

    this.nameInput = this.root.querySelector('[name="name"]');
    this.serverInput = this.root.querySelector('[name="server"]');
    this.codeInput = this.root.querySelector('[name="code"]');
    this.statusText = this.root.querySelector('.mp-status-text');
    this.statusRow = this.root.querySelector('.mp-status');
    this.lobby = this.root.querySelector('.mp-lobby');
    this.roomCode = this.root.querySelector('.mp-room-code');
    this.playerList = this.root.querySelector('.mp-players');
    this.startButton = this.root.querySelector('[data-action="start"]');
    this.hint = this.root.querySelector('.mp-hint');
    this.errorBox = this.root.querySelector('.mp-error');
    this.modeNote = this.root.querySelector('.mp-mode-note');
    this.detectBox = this.root.querySelector('.mp-detect');
    this.detectText = this.root.querySelector('.mp-detect-text');

    this.nameInput.value = this.name;
    this.serverInput.value = this.server;

    // A debugging hook for the multiplayer screen, only when asked for.
    if (localStorage.getItem('aetherfall.debug') === '1' || window.__AETHERFALL_DEBUG) {
      window.__mp = this;
    }

    this.nameInput.addEventListener('change', () => {
      this.name = saveName(this.nameInput.value) || 'Operative';
      this.nameInput.value = this.name;
    });
    this.serverInput.addEventListener('change', () => {
      this.server = normalizeServerUrl(this.serverInput.value);
      this.serverInput.value = this.server;
    });
    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    });
    this.codeInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.joinCode();
      }
    });

    for (const button of this.root.querySelectorAll('[data-action]')) {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        this.action(button.dataset.action);
      });
    }

    this.unbindStatus = this.connection.onStatus((status, detail) => this.renderStatus(status, detail));
    this.unbindRoom = this.connection.onRoom((room) => this.onRoom(room));

    // Find the LAN server (or the configured one) before the first tap.
    this.autoDetect();
  }

  // --- Actions ---------------------------------------------------------------

  action(name) {
    switch (name) {
      case 'public': return this.quickPlay();
      case 'create': return this.createRoom();
      case 'join': return this.joinCode();
      case 'start': return this.startMatch();
      case 'leave': return this.leaveRoom();
      case 'copy': return this.copyCode();
      case 'detect': return this.autoDetect();
      case 'back': return this.back();
      default: return undefined;
    }
  }

  readName() {
    this.name = saveName(this.nameInput.value) || 'Operative';
    this.nameInput.value = this.name;
    return this.name;
  }

  readServer() {
    const typed = normalizeServerUrl(this.serverInput.value);
    if (typed) this.server = typed;
    this.serverInput.value = this.server;
    return this.server;
  }

  /// No address is required on a LAN: the server hosts the game itself, so the
  /// page it was opened from, the same machine on the server port, and
  /// localhost are all worth asking.
  async autoDetect() {
    if (this.detecting) return;
    this.detecting = true;
    this.detectBox.classList.remove('ok', 'bad');
    this.detectText.textContent = 'Looking for a server on this Wi-Fi…';
    try {
      const found = await detectServerUrl();
      if (found) {
        this.server = found;
        this.serverInput.value = found;
        this.detectText.textContent = `Server found · ${found}`;
        this.detectBox.classList.add('ok');
      } else {
        this.detectText.textContent = 'No server on this network yet. Start it, then scan again.';
        this.detectBox.classList.add('bad');
      }
    } finally {
      this.detecting = false;
    }
  }

  async run(label, fn) {
    if (this.busy) return;
    this.busy = true;
    this.clearError();
    this.root.classList.add('busy');
    try {
      await fn();
    } catch (error) {
      this.showError(error && error.message ? error.message : String(error));
    } finally {
      this.busy = false;
      this.root.classList.remove('busy');
    }
  }

  quickPlay() {
    const server = this.readServer();
    if (!server) return this.playOnDevice(false);
    return this.run('quick play', () =>
      this.connection.joinPublic(server, this.readName()));
  }

  createRoom() {
    const server = this.readServer();
    if (!server) return this.playOnDevice(true);
    return this.run('create', () =>
      this.connection.createPrivate(server, this.readName()));
  }

  joinCode() {
    const code = this.codeInput.value.trim().toUpperCase();
    if (code.length < 4) {
      this.showError('Enter the room code first.');
      return undefined;
    }
    const server = this.readServer();
    if (!server) {
      return this.run('join', async () => {
        const { room } = await joinLocalRoom(code, this.readName());
        this.connection.useLocalRoom(room, null);
      });
    }
    return this.run('join', () =>
      this.connection.joinCode(server, code, this.readName()));
  }

  /// No server connected: run the match on this device so the buttons work.
  /// The first tab hosts, the others join it over a BroadcastChannel.
  playOnDevice(privateRoom) {
    return this.run('device', async () => {
      const name = this.readName();
      const result = privateRoom
        ? hostLocalRoom({ name, private: true })
        : await quickPlayLocalRoom(name);
      this.connection.useLocalRoom(result.room, result.host || null);
    });
  }

  startMatch() {
    const room = this.connection.room;
    if (!room) return;
    room.send('start');
  }

  leaveRoom() {
    this.connection.leave();
    this.lobby.hidden = true;
    this.root.classList.remove('in-lobby');
    this.clearError();
  }

  async copyCode() {
    const code = this.roomCode.textContent || '';
    try {
      await navigator.clipboard.writeText(code);
      this.roomCode.classList.add('copied');
      setTimeout(() => this.roomCode.classList.remove('copied'), 1200);
    } catch (error) {
      // Clipboard is blocked in some web views; the code is still on screen.
    }
  }

  back() {
    if (this.connection.room) this.connection.leave();
    this.handedOver = true;
    this.onBack?.();
  }

  // --- Rendering -------------------------------------------------------------

  showError(message) {
    this.errorBox.textContent = message;
    this.errorBox.hidden = false;
    try {
      this.errorBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (error) {
      // Older web views may not support the options object.
    }
  }

  clearError() {
    this.errorBox.hidden = true;
    this.errorBox.textContent = '';
  }

  renderStatus(status, detail) {
    const labels = {
      idle: detail || 'Not connected',
      connecting: detail || 'Connecting…',
      lobby: detail || 'In a lobby',
      reconnecting: 'Reconnecting…',
      error: detail || 'Connection problem'
    };
    this.statusText.textContent = labels[status] || status;
    this.statusRow.dataset.state = status;
    this.statusRow.classList.toggle('bad', status === 'error');
    this.statusRow.classList.toggle('warn', status === 'reconnecting');
  }

  onRoom(room) {
    if (!room) {
      this.lobby.hidden = true;
      this.root.classList.remove('in-lobby');
      return;
    }

    this.lobby.hidden = false;
    this.root.classList.add('in-lobby');
    this.bindState(room);
    this.updateModeNote();
    this.renderLobby();
  }

  updateModeNote() {
    if (!this.modeNote) return;
    const local = this.connection.mode === 'local';
    this.modeNote.hidden = !local;
    if (!local) return;
    this.modeNote.textContent = this.connection.localHost
      ? 'Running on this device. Open a second tab of this page and join with the code. Deploy the server for play over the internet.'
      : 'Running on this device. Leave this room to host your own tab.';
    if (this.detectText) {
      this.detectText.textContent = 'No server found — using this device instead.';
    }
    this.detectBox?.classList.add('bad');
  }

  /// The menu drives the same-device host's clock; nothing ticks in a tab once
  /// it closes, which is exactly what should happen.
  tick(dt) {
    this.connection.tick(dt);
  }

  bindState(room) {
    if (this.boundRoom === room) return;
    this.boundRoom = room;
    if (!room.onStateChange) return;
    room.onStateChange(() => this.renderLobby());
  }

  renderLobby() {
    const room = this.connection.room;
    if (!room || !room.state || !room.state.players) return;

    const state = room.state;
    const code = state.code || '';
    if (code && this.roomCode.textContent !== code) this.roomCode.textContent = code;

    // Players, host first.
    const rows = [];
    state.players.forEach((player, id) => {
      const isHost = id === state.hostId;
      const isMe = id === room.sessionId;
      rows.push(
        `<div class="mp-player${isMe ? ' me' : ''}">` +
        `<span class="mp-player-name">${escapeHtml(player.name)}</span>` +
        (isMe ? '<span class="mp-tag">YOU</span>' : '') +
        (isHost ? '<span class="mp-tag host">HOST</span>' : '') +
        `<span class="mp-player-state">${player.connected ? 'ready' : 'reconnecting'}</span>` +
        '</div>'
      );
    });
    const html = rows.join('');
    if (this.playerList.innerHTML !== html) this.playerList.innerHTML = html;

    const count = state.players.size;
    const isHost = state.hostId === room.sessionId;
    this.startButton.hidden = !isHost || state.phase !== 'lobby';

    if (state.phase === 'lobby') {
      this.hint.textContent = isHost
        ? `Share the code. ${count} of 8 connected.`
        : `Waiting for the host to start. ${count} of 8 connected.`;
    } else {
      this.hint.textContent = 'Match starting…';
    }

    // The room left the lobby: hand the live room to the match scene.
    if (state.phase !== 'lobby' && !this.matchStarted) {
      this.matchStarted = true;
      this.handedOver = true;
      const session = {
        connection: this.connection,
        room,
        sessionId: room.sessionId,
        seed: state.seed,
        code: state.code || ''
      };
      if (this.stateTimer) clearInterval(this.stateTimer);
      this.onMatch?.(session);
    }
  }

  dispose() {
    if (this.stateTimer) clearInterval(this.stateTimer);
    this.unbindStatus?.();
    this.unbindRoom?.();
    if (!this.handedOver) this.connection.leave();
    super.dispose();
  }
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
