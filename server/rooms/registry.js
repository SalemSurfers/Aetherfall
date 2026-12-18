// Room codes: short, unambiguous, and easy to read out over a voice call.
//
// The code is a lookup key, not the Colyseus room id. The server keeps a
// registry so a player can type "K7F2QD" and the client resolves it to the
// internal id before joining.

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LENGTH = 6;
const MAX_AGE_MS = 8 * 60 * 60 * 1000;

/** @type {Map<string, { roomId: string, createdAt: number }>} */
const rooms = new Map();

function makeCode() {
  let code = '';
  for (let i = 0; i < LENGTH; i++) {
    code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return code;
}

/// Registers a room and returns the code it was given.
function register(roomId) {
  let code = makeCode();
  let guard = 0;
  while (rooms.has(code) && guard++ < 200) code = makeCode();
  rooms.set(code, { roomId, createdAt: Date.now() });
  return code;
}

function unregister(code) {
  rooms.delete(String(code || '').toUpperCase());
}

function resolve(code) {
  const entry = rooms.get(String(code || '').trim().toUpperCase());
  if (!entry) return null;
  if (Date.now() - entry.createdAt > MAX_AGE_MS) {
    rooms.delete(String(code).toUpperCase());
    return null;
  }
  return entry.roomId;
}

function size() {
  return rooms.size;
}

module.exports = { register, unregister, resolve, size, makeCode };
