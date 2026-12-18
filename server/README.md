# Aetherfall multiplayer server

Authoritative [Colyseus](https://www.colyseus.io/) server for Aetherfall. The
browser game stays static and keeps living on GitHub Pages; this process owns
the rooms, the match clock, the storm, damage and results.

## What it does

- **Private matches** with a six-character room code (`K7F2QD`) that friends
  type in. Codes resolve through `GET /resolve/:code`.
- **Public matchmaking** through `joinOrCreate`: players land in the first open
  room, new rooms are created automatically, and several matches run at once.
- **Authoritative state**: positions, rotations, motion, health, shield, kills,
  eliminations and results live on the server and are patched to every client.
- **Server-owned battle royale**: bus path, storm phases and circles, damage
  ticks, eliminations, placement and the winner.
- **Reconnection**: a dropped player keeps their operative for 25 seconds.
- **LAN play**: the same process also serves the game files, so a laptop can
  host a match for everyone on the same Wi-Fi.

## Run it locally

```bash
cd server
npm install
npm start
```

Then open <http://localhost:2567> — that is the game, served by the server, so
single-player and multiplayer both work from one address.

## Play on the same Wi-Fi

1. Start the server on one machine (`npm start`).
2. It prints a `wi-fi:` address such as `http://192.168.1.20:2567`.
3. Everyone on that network opens that address (phone or laptop).
4. Open **Multiplayer**. The game detects the server it was served from on its
   own — the status line reads *Server found* — then **Create Room** or
   **Quick Play**.

If the page was opened from somewhere else (a static host on the same Wi-Fi,
for example), the menu also probes the same machine on port 2567 and localhost.
Only if all of that fails does the "Enter an address manually" field appear,
which is also where a deployed `https://` server goes.

Browsers block `ws://` from an `https://` page, which is why LAN play opens the
game from the server's own `http://` address rather than from GitHub Pages.

## Deploy it

Any host that keeps a Node process and allows WebSocket upgrades works. The
server reads `PORT` from the environment.

### Render

1. Push this repository to GitHub.
2. Render → **New → Web Service**, pick the repository.
3. **Root directory** `server`, **Build command** `npm install`,
   **Start command** `npm start`.
4. Deploy. You get `https://<name>.onrender.com`.
5. The game connects over `wss://<name>.onrender.com`.

Free instances sleep when idle; the first connection after a sleep takes a few
seconds. Upgrade the instance if you want it warm.

### Railway / Fly.io / a VPS

Same idea: build `npm install` inside `server/`, start `npm start`, expose the
HTTP port. Fly needs `internal_port` set to the same value as `PORT`.

### Docker

```bash
docker build -t aetherfall-server ./server
docker run -p 2567:2567 aetherfall-server
```

## Point the game at the server

The frontend is static, so the address comes from one of, in order:

1. `?server=https://your-server.onrender.com` in the page URL,
2. the **Multiplayer → Wi-Fi / LAN** field (saved in `localStorage`),
3. `window.AETHERFALL_SERVER` if you set it in `index.html`,
4. `NET.productionUrl` in `src/core/config.js`.

Set number 4 before you publish to GitHub Pages so players never have to type
anything:

```js
// src/core/config.js
export const NET = {
  productionUrl: 'wss://aetherfall-mp.onrender.com',
  // ...
};
```

## Protocol summary

| Direction | Message | Payload |
| --- | --- | --- |
| client → server | `s` | `{ x, y, z, yaw, motion }`, ~15 Hz |
| client → server | `hit` | `{ target, damage, head }` |
| client → server | `loot` | `{ id }` |
| client → server | `chest` | `{ index }` |
| client → server | `start` | host only, leaves the lobby |
| server → client | `welcome` | `{ code, playerId, seed, private }` |
| server → client | `eliminated` | `{ id, byId, byName, placement }` |
| server → client | `matchover` | `{ winnerId, winnerName }` |
| server → client | `eject` | bus auto-eject |

State is a Colyseus schema (`BattleState`): `phase`, `code`, `seed`,
`busProgress`, `storm*`, `alive`, `winner*`, `players` (map of
`PlayerState`), `taken` (picked-up loot ids) and `chests`.

## Honest limits

- Movement is client-simulated, as in most browser shooters: the terrain is
  rebuilt identically from the shared seed on every client, but a modified
  client could move faster than it should. Hit *targets* and damage are
  validated for rate, range and liveness, not for line of sight.
- Chest contents are rolled locally; chest opening is not shared yet. Loot
  pickups are shared.
- Public rooms start when two players are waiting (or after eight seconds).
