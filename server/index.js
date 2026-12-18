// Aetherfall multiplayer server.
//
// One process does two jobs:
//   1. the authoritative Colyseus game server on /  (WebSocket upgrade), and
//   2. a static host for the game itself, so a laptop on the same Wi-Fi can run
//      everything and everyone else just opens http://<laptop-ip>:2567 .
//
// On a cloud host only the socket matters; the static files are already on
// GitHub Pages.

const http = require('http');
const path = require('path');
const express = require('express');
const { Server } = require('colyseus');
const { WebSocketTransport } = require('@colyseus/ws-transport');
const { BattleRoom } = require('./rooms/BattleRoom');
const registry = require('./rooms/registry');

const PORT = Number(process.env.PORT || 2567);
const HOST = process.env.HOST || '0.0.0.0';

const app = express();

// The game is served from GitHub Pages in production, so the code-resolve
// request is cross-origin.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/healthz', (req, res) => {
  res.json({
    ok: true,
    service: 'aetherfall',
    rooms: registry.size(),
    uptime: Math.round(process.uptime())
  });
});

// A room code is friendlier than a Colyseus room id, so the client trades one
// for the other here rather than asking players to type a 9-character id.
app.get('/resolve/:code', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const roomId = registry.resolve(code);
  if (!roomId) return res.status(404).json({ error: 'No match with that code.' });
  res.json({ code, roomId });
});

// The game itself, for LAN play and for running the whole thing locally.
const gameRoot = path.join(__dirname, '..');
app.use(express.static(gameRoot, {
  extensions: ['html'],
  index: 'index.html',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    }
  }
}));

app.get('/', (req, res) => res.sendFile(path.join(gameRoot, 'index.html')));

const server = http.createServer(app);

const gameServer = new Server({
  transport: new WebSocketTransport({ server })
});

gameServer.define('battle', BattleRoom);

gameServer.listen(PORT, HOST).then(() => {
  const nets = require('os').networkInterfaces();
  const lan = [];
  for (const list of Object.values(nets)) {
    for (const net of list) {
      if (net.family === 'IPv4' && !net.internal) lan.push(net.address);
    }
  }
  console.log(`Aetherfall server listening on port ${PORT}`);
  console.log(`  local:   http://localhost:${PORT}`);
  for (const address of lan) console.log(`  wi-fi:   http://${address}:${PORT}`);
});

async function shutdown() {
  try {
    await gameServer.gracefullyShutdown();
  } catch (error) {
    console.error('Shutdown error:', error);
  }
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
