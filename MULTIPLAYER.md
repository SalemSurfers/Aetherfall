# Aetherfall online multiplayer

The game stays a static site on GitHub Pages. A separate Node.js process — an
authoritative [Colyseus](https://www.colyseus.io/) room server — owns the
matches. There is no AI padding: every other operative in an online match is a
real player.

```
GitHub Pages  ── loads the game ──▶  wss://your-server  ──▶  Colyseus rooms
   (static)                              (Node.js)              (authoritative)
```

## What is implemented

| Area | Behaviour |
| --- | --- |
| Private matches | `CREATE ROOM` makes a room with a six-character code (`K7F2QD`). Friends type it in `JOIN WITH CODE`. |
| Public matchmaking | `QUICK PLAY` uses `joinOrCreate`: the first open public room, a new room when full, any number of matches at once. |
| Lobby | Live player list, host badge, room code with copy, host starts the match. |
| Sync | Position, yaw and motion at 15 Hz; remote operatives interpolate between patches. Builds/loot pickups/chests are shared. |
| Battle royale | The server owns the bus path, the storm phases and circles, storm damage, eliminations, placement and the winner. |
| Connections | Dropped players keep their seat for 25 s; the client reconnects with its token. A status pill shows online/reconnecting. |
| LAN | The server also serves the game, so everyone on the Wi-Fi opens its address and the menu finds it automatically. |
| No server yet | Quick Play, Create Room and Join fall back to a same-device host over a `BroadcastChannel`, so the modes work before the server exists. |

## Same device, before the server exists

With no server connected, the first tab that presses **Quick Play** or
**Create Room** becomes a small authoritative host inside the browser; other
tabs of the same page join it with the room code. It is a real two-session
match — lobby, codes, bus, storm, damage, eliminations, results — not bots.

The lobby says *Running on this device* so nobody mistakes it for internet
play. Deploy the server (below) and the same buttons switch to Colyseus
automatically.

## Run it locally (two sessions)

```bash
cd server
npm install
npm start
```

Open <http://localhost:2567> in **two** windows (one normal, one private). In
each: **Multiplayer → Quick Play**. The first window waits in a public lobby;
the second joins it; after a moment the host can start, or the room auto-starts
with two players. Both operatives appear in the lobby list, then on the bus.

Private rooms: **Create Room** in one window, **Join With Code** in the other.

## Deploy the server

Render (free tier sleeps when idle):

1. Push the repository to GitHub.
2. Render → **New → Web Service** → this repository.
3. Root directory `server`, build `npm install`, start `npm start`.
4. Copy the URL you get, e.g. `https://aetherfall-mp.onrender.com`.

Railway, Fly.io, a VPS or `docker build -t aetherfall ./server` all work the
same way: a Node process listening on `$PORT`.

## Point the frontend at it

Edit one line in `src/core/config.js` and push to GitHub Pages:

```js
export const NET = {
  roomName: 'battle',
  maxClients: 8,
  sendHz: 15,
  defaultPort: 2567,
  productionUrl: 'wss://aetherfall-mp.onrender.com'
};
```

The menu also probes that URL automatically on open, so players never type
anything. A `?server=https://...` query parameter overrides it for testing.

## Deploy the frontend

Unchanged: GitHub Pages serves the repository root. Two new things must be
committed with it:

- `vendor/colyseus/colyseus.js` (the official browser SDK, vendored — there is
  no CDN reference and no build step),
- `src/net/` and `src/ui/multiplayer.js`.

The `server/` folder is uploaded too but Pages never runs it.

## LAN, without typing an address

1. `npm start` on a laptop.
2. It prints `wi-fi: http://192.168.1.20:2567`.
3. Everyone on the network opens that address.
4. **Multiplayer** finds the server by itself (it is the page's own origin) and
   shows *Server found*.

If the page came from somewhere else on the same network, the menu also probes
the same host on port 2567 and localhost. An https page cannot open a plain
`ws://` socket, which is why LAN play opens the game from the server's address.

## Limits worth knowing

- Movement is client-simulated against a world rebuilt from the shared seed; a
  modified client could move faster than it should. Damage and hit targets are
  validated for rate, range and liveness, not for line of sight.
- Chest contents are rolled by whoever opens them; the open state is shared.
- The online path could not be run end to end in the authoring environment (no
  Node process available there). Single-player, the menus and the net layer were
  exercised in a real browser; the server has to be started once locally to
  complete the two-session check above.
