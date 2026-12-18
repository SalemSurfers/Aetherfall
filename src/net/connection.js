// The online session: one Colyseus room, and the small state machine around it.
//
// The game itself never talks to a socket. It asks this for create/join, gets
// told when the room changes, and reads `connection.room.state` for the match.

import { NET } from '../core/config.js';

const STORE_SERVER = 'aetherfall.server';
const STORE_NAME = 'aetherfall.name';

export function normalizeServerUrl(value) {
  let url = String(value || '').trim();
  if (!url) return '';
  if (!/^[a-z]+:\/\//i.test(url)) url = `https://${url}`;
  // Colyseus takes an http(s) endpoint and derives the socket URL from it.
  url = url.replace(/^ws:/i, 'http:').replace(/^wss:/i, 'https:');
  return url.replace(/\/+$/, '');
}

function isPrivateHost(host) {
  return host === 'localhost'
    || host === '127.0.0.1'
    || host === '[::1]'
    || /^10\./.test(host)
    || /^192\.168\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
}

/// The address the menu starts with: query string, then anything saved, then
/// the same origin when the game itself is being served by the LAN server.
export function defaultServerUrl() {
  const fromQuery = new URLSearchParams(window.location.search).get('server');
  if (fromQuery) return normalizeServerUrl(fromQuery);

  const stored = localStorage.getItem(STORE_SERVER);
  if (stored) return normalizeServerUrl(stored);

  if (window.AETHERFALL_SERVER) return normalizeServerUrl(window.AETHERFALL_SERVER);

  if (isPrivateHost(window.location.hostname)) {
    return `${window.location.protocol}//${window.location.hostname}:${NET.defaultPort}`;
  }

  return normalizeServerUrl(NET.productionUrl);
}

export function saveServerUrl(value) {
  const url = normalizeServerUrl(value);
  if (url) localStorage.setItem(STORE_SERVER, url);
  return url;
}

export function savedName() {
  return localStorage.getItem(STORE_NAME) || '';
}

export function saveName(name) {
  const clean = String(name || '').trim().slice(0, 14);
  if (clean) localStorage.setItem(STORE_NAME, clean);
  return clean;
}

/// Finds the multiplayer server on this network without anyone typing an
/// address.
///
/// A browser cannot scan a subnet, and an https page cannot open a plain ws://
/// socket at all. What it can do is ask the addresses that make sense: the
/// origin the game was served from (the LAN server serves the game itself), the
/// same machine on the server's port, and localhost. The first one whose
/// /healthz answers as Aetherfall wins.
export async function detectServerUrl({ timeout = 1500 } = {}) {
  const candidates = [];
  const push = (value) => {
    const url = normalizeServerUrl(value);
    if (url && !candidates.includes(url)) candidates.push(url);
  };

  const stored = localStorage.getItem(STORE_SERVER);
  if (stored) push(stored);
  if (NET.productionUrl) push(NET.productionUrl);

  // The server also hosts the game for LAN play: if that is how this page was
  // opened, the address is simply where it came from.
  if (window.location.origin && window.location.origin !== 'null') push(window.location.origin);

  const host = window.location.hostname;
  const proto = window.location.protocol === 'https:' ? 'https:' : 'http:';
  if (host) {
    push(`${proto}//${host}:${NET.defaultPort}`);
    // Only reachable from an http page; kept for the local-development case.
    push(`http://${host}:${NET.defaultPort}`);
  }
  push(`http://localhost:${NET.defaultPort}`);
  push(`http://127.0.0.1:${NET.defaultPort}`);

  const probes = candidates.map(async (url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(`${url}/healthz`, {
        mode: 'cors',
        cache: 'no-store',
        signal: controller.signal
      });
      if (!response.ok) return null;
      const body = await response.json().catch(() => null);
      if (body && (body.ok === true || body.service === 'aetherfall')) return url;
      return null;
    } catch (error) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  });

  const results = await Promise.all(probes);
  const found = results.find(Boolean) || '';
  if (found) saveServerUrl(found);
  return found;
}

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

export class MultiplayerConnection {
  constructor() {
    this.client = null;
    this.room = null;
    this.serverUrl = '';
    this.status = 'idle';
    this.detail = '';
    this.leaving = false;
    this.reconnecting = false;
    // 'online' talks to the Colyseus server; 'local' is the same-device host.
    this.mode = 'online';
    this.localHost = null;
    this._statusListeners = new Set();
    this._roomListeners = new Set();
  }

  onStatus(fn) {
    this._statusListeners.add(fn);
    fn(this.status, this.detail);
    return () => this._statusListeners.delete(fn);
  }

  onRoom(fn) {
    this._roomListeners.add(fn);
    if (this.room) fn(this.room);
    return () => this._roomListeners.delete(fn);
  }

  setStatus(status, detail = '') {
    this.status = status;
    this.detail = detail;
    for (const fn of this._statusListeners) fn(status, detail);
  }

  notifyRoom() {
    for (const fn of this._roomListeners) fn(this.room);
  }

  get isConnected() {
    return Boolean(this.client);
  }

  async connect(url, { silent = false } = {}) {
    const serverUrl = normalizeServerUrl(url);
    if (!serverUrl) throw new Error('Enter the multiplayer server address.');

    const ClientCtor = window.Colyseus && window.Colyseus.Client;
    if (!ClientCtor) {
      throw new Error('The multiplayer library did not load. Reload the page.');
    }

    if (this.client && this.serverUrl === serverUrl) return this.client;

    if (!silent) this.setStatus('connecting', serverUrl);
    // A quick reachability probe gives a clear error instead of a hung join.
    try {
      await withTimeout(
        fetch(`${serverUrl}/healthz`, { mode: 'cors', cache: 'no-store' }),
        7000,
        'The server did not answer. Check the address and that it is running.'
      );
    } catch (error) {
      this.client = null;
      this.serverUrl = serverUrl;
      const message = error instanceof TypeError
        ? 'Cannot reach that server. Check the address, the port and its CORS.'
        : error.message;
      this.setStatus('error', message);
      throw new Error(message);
    }

    this.client = new ClientCtor(serverUrl);
    this.serverUrl = serverUrl;
    saveServerUrl(serverUrl);
    if (!silent) this.setStatus('idle', 'Connected to the server');
    return this.client;
  }

  async createPrivate(serverUrl, name) {
    const client = await this.connect(serverUrl);
    this.setStatus('connecting', 'Creating room…');
    let room;
    try {
      room = await withTimeout(
        client.create(NET.roomName, { name, private: true }),
        10000,
        'The server did not create a room in time.'
      );
    } catch (error) {
      this.fail(error);
      throw error;
    }
    this.bind(room);
    return room;
  }

  async joinPublic(serverUrl, name) {
    const client = await this.connect(serverUrl);
    this.setStatus('connecting', 'Finding a match…');
    let room;
    try {
      room = await withTimeout(
        client.joinOrCreate(NET.roomName, { name, private: false }),
        10000,
        'No match answered in time.'
      );
    } catch (error) {
      this.fail(error);
      throw error;
    }
    this.bind(room);
    return room;
  }

  async joinCode(serverUrl, code, name) {
    const clean = String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (clean.length < 4) throw new Error('That room code is too short.');

    const client = await this.connect(serverUrl);
    const base = this.serverUrl;

    this.setStatus('connecting', `Looking up ${clean}…`);
    let roomId;
    try {
      const response = await withTimeout(
        fetch(`${base}/resolve/${encodeURIComponent(clean)}`, { mode: 'cors', cache: 'no-store' }),
        8000,
        'The server did not answer the code lookup.'
      );
      if (!response.ok) throw new Error('No open match with that code.');
      const body = await response.json();
      roomId = body.roomId;
    } catch (error) {
      const message = error instanceof TypeError
        ? 'Cannot reach that server. Check the address.'
        : error.message;
      this.setStatus('error', message);
      throw new Error(message);
    }

    this.setStatus('connecting', 'Joining…');
    let room;
    try {
      room = await withTimeout(
        client.joinById(roomId, { name }),
        10000,
        'The match did not let you in in time.'
      );
    } catch (error) {
      this.fail(error);
      throw error;
    }
    this.bind(room);
    return room;
  }

  fail(error) {
    const message = (error && (error.message || error.code)) || 'Connection failed.';
    this.setStatus('error', String(message));
  }

  bind(room) {
    this.room = room;
    this.leaving = false;
    this.setStatus('lobby', '');

    if (typeof room.onError === 'function') {
      room.onError((code, message) => {
        this.setStatus('error', message || `Server error ${code}`);
      });
    }

    if (typeof room.onLeave === 'function') {
      room.onLeave((code) => {
        if (this.leaving) {
          this.room = null;
          this.setStatus('idle', 'Left the room');
          this.notifyRoom();
          return;
        }
        if (this.mode === 'local') {
          this.room = null;
          this.localHost = null;
          this.setStatus('error', 'The host closed the room.');
          this.notifyRoom();
          return;
        }
        if (code === 1000) {
          this.room = null;
          this.notifyRoom();
          return;
        }
        this.scheduleReconnect();
      });
    }

    this.notifyRoom();
  }

  /// Adopts a same-device room from src/net/local.js. `host` is set on the tab
  /// that created it; the other tabs are plain clients.
  useLocalRoom(room, host = null) {
    this.mode = 'local';
    this.localHost = host;
    this.client = null;
    this.bind(room);
    this.setStatus('lobby', host ? 'Hosting on this device' : 'Joined on this device');
  }

  /// Drives the same-device host's clock. Called from the menu and the match;
  /// no timers are used, so the host ticks with the game.
  tick(dt) {
    this.localHost?.tick(dt);
  }

  /// Colyseus keeps the player's seat for 25 seconds, so a dropped phone can
  /// pick the same operative and loot back up.
  async scheduleReconnect() {
    if (this.reconnecting || !this.client) return;
    const room = this.room;
    const token = room && room.reconnectionToken;
    if (!token) {
      this.setStatus('error', 'Connection lost.');
      this.room = null;
      this.notifyRoom();
      return;
    }

    this.reconnecting = true;
    for (let attempt = 0; attempt < 12; attempt++) {
      this.setStatus('reconnecting', `Reconnecting… (${attempt + 1})`);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        const resumed = await this.client.reconnect(token);
        this.reconnecting = false;
        this.bind(resumed);
        this.setStatus('lobby', 'Reconnected');
        return;
      } catch (error) {
        // Keep trying until the server's grace period runs out.
      }
    }

    this.reconnecting = false;
    this.room = null;
    this.setStatus('error', 'Connection lost. The match went on without you.');
    this.notifyRoom();
  }

  leave() {
    this.leaving = true;
    try {
      if (this.mode === 'local') {
        this.room?.leave();
        this.localHost?.close();
        this.localHost = null;
      } else {
        this.room?.leave(true);
      }
    } catch (error) {
      // Already gone.
    }
    this.room = null;
    this.mode = 'online';
    this.setStatus('idle', '');
    this.notifyRoom();
  }
}
