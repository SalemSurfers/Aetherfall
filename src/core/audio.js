// Sound, synthesised at runtime.
//
// There are no audio files in this project, so every sound is built from
// oscillators and a noise buffer through the Web Audio API. That keeps the
// whole game self-contained and costs nothing to load.
//
// A browser will not start audio until the user has interacted with the page,
// so the context is created lazily and resumed on the first gesture.

let ctx = null;
let master = null;
let noiseBuffer = null;
let enabled = true;
let started = false;

function ensureContext() {
  if (ctx) return ctx;
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) {
    enabled = false;
    return null;
  }
  ctx = new AudioCtor();
  master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(ctx.destination);

  noiseBuffer = makeNoiseBuffer(1.0);
  started = true;
  return ctx;
}

function makeNoiseBuffer(seconds) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

/// Wakes the audio context. Call on the first user gesture.
export function resumeAudio() {
  const c = ensureContext();
  if (c && c.state === 'suspended') c.resume();
}

export function setVolume(value) {
  if (master) master.gain.value = value;
}

function now() {
  return ctx.currentTime;
}

/// A pitched blip: short, with an exponential tail. `at` schedules it on an
/// absolute clock, which is how the music keeps time without a per-note timer.
function tone({
  freq = 440, endFreq = null, type = 'sine', duration = 0.15, gain = 0.3,
  delay = 0, at = null, dest = null
}) {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  const t0 = at ?? (now() + delay);
  osc.frequency.setValueAtTime(freq, t0);
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, endFreq), t0 + duration);
  }
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(env).connect(dest ?? master);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

/// Filtered noise burst: impacts, footsteps, wind.
function noiseBurst({
  duration = 0.12, gain = 0.3, filterType = 'lowpass', freq = 1200, q = 1,
  delay = 0, at = null, dest = null, endFreq = null
}) {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;
  source.loop = false;

  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  const t0 = at ?? (now() + delay);
  filter.frequency.setValueAtTime(freq, t0);
  if (endFreq !== null) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, endFreq), t0 + duration);
  }
  filter.Q.value = q;

  const env = ctx.createGain();
  env.gain.setValueAtTime(gain, t0);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  source.connect(filter).connect(env).connect(dest ?? master);
  source.start(t0);
  source.stop(t0 + duration + 0.02);
}

const SOUNDS = {
  pistol() {
    noiseBurst({ duration: 0.08, gain: 0.28, filterType: 'bandpass', freq: 1600, q: 0.8 });
    tone({ freq: 220, endFreq: 60, type: 'square', duration: 0.07, gain: 0.14 });
  },
  smg() {
    noiseBurst({ duration: 0.055, gain: 0.2, filterType: 'bandpass', freq: 2100, q: 1 });
    tone({ freq: 300, endFreq: 90, type: 'square', duration: 0.05, gain: 0.09 });
  },
  rifle() {
    noiseBurst({ duration: 0.1, gain: 0.32, filterType: 'bandpass', freq: 1400, q: 0.7 });
    tone({ freq: 180, endFreq: 48, type: 'sawtooth', duration: 0.1, gain: 0.16 });
  },
  shotgun() {
    noiseBurst({ duration: 0.24, gain: 0.4, filterType: 'lowpass', freq: 900, q: 1.2 });
    tone({ freq: 130, endFreq: 32, type: 'square', duration: 0.2, gain: 0.2 });
  },
  sniper() {
    noiseBurst({ duration: 0.32, gain: 0.42, filterType: 'bandpass', freq: 1100, q: 0.6 });
    tone({ freq: 150, endFreq: 26, type: 'sawtooth', duration: 0.3, gain: 0.22 });
    noiseBurst({ duration: 0.55, gain: 0.1, filterType: 'highpass', freq: 2600, delay: 0.1 });
  },
  lmg() {
    noiseBurst({ duration: 0.09, gain: 0.3, filterType: 'bandpass', freq: 1200, q: 0.6 });
    tone({ freq: 165, endFreq: 44, type: 'square', duration: 0.085, gain: 0.15 });
  },
  hit() {
    tone({ freq: 1500, endFreq: 900, type: 'sine', duration: 0.06, gain: 0.18 });
  },
  headshot() {
    tone({ freq: 2100, endFreq: 1400, type: 'sine', duration: 0.08, gain: 0.22 });
    tone({ freq: 2600, endFreq: 1800, type: 'sine', duration: 0.07, gain: 0.12, delay: 0.04 });
  },
  elimination() {
    tone({ freq: 660, type: 'triangle', duration: 0.13, gain: 0.22 });
    tone({ freq: 880, type: 'triangle', duration: 0.16, gain: 0.2, delay: 0.1 });
    tone({ freq: 1320, type: 'triangle', duration: 0.22, gain: 0.18, delay: 0.2 });
  },
  hurt() {
    noiseBurst({ duration: 0.18, gain: 0.22, filterType: 'lowpass', freq: 500 });
    tone({ freq: 140, endFreq: 70, type: 'triangle', duration: 0.18, gain: 0.12 });
  },
  reload() {
    noiseBurst({ duration: 0.05, gain: 0.12, filterType: 'highpass', freq: 2400 });
    tone({ freq: 420, endFreq: 300, type: 'square', duration: 0.05, gain: 0.06 });
  },
  reloadDone() {
    noiseBurst({ duration: 0.06, gain: 0.16, filterType: 'bandpass', freq: 1800, q: 2 });
    tone({ freq: 620, endFreq: 480, type: 'square', duration: 0.06, gain: 0.09 });
  },
  pickup() {
    tone({ freq: 620, type: 'sine', duration: 0.1, gain: 0.16 });
    tone({ freq: 930, type: 'sine', duration: 0.12, gain: 0.13, delay: 0.06 });
  },
  pickupShield() {
    tone({ freq: 780, type: 'triangle', duration: 0.12, gain: 0.14 });
    tone({ freq: 1170, type: 'triangle', duration: 0.16, gain: 0.11, delay: 0.07 });
  },
  chest() {
    noiseBurst({ duration: 0.1, gain: 0.18, filterType: 'lowpass', freq: 700 });
    tone({ freq: 520, type: 'triangle', duration: 0.12, gain: 0.16, delay: 0.08 });
    tone({ freq: 780, type: 'triangle', duration: 0.18, gain: 0.14, delay: 0.16 });
    tone({ freq: 1040, type: 'triangle', duration: 0.24, gain: 0.12, delay: 0.24 });
  },
  build() {
    noiseBurst({ duration: 0.1, gain: 0.2, filterType: 'lowpass', freq: 900 });
    tone({ freq: 200, endFreq: 120, type: 'square', duration: 0.09, gain: 0.11 });
  },
  jump() {
    noiseBurst({ duration: 0.06, gain: 0.07, filterType: 'highpass', freq: 900 });
  },
  footstep() {
    noiseBurst({ duration: 0.07, gain: 0.055, filterType: 'lowpass', freq: 550 });
  },
  land() {
    noiseBurst({ duration: 0.22, gain: 0.24, filterType: 'lowpass', freq: 400 });
    tone({ freq: 90, endFreq: 40, type: 'triangle', duration: 0.2, gain: 0.14 });
  },
  glider() {
    noiseBurst({ duration: 0.4, gain: 0.13, filterType: 'bandpass', freq: 700, q: 0.5 });
  },
  wind() {
    noiseBurst({ duration: 0.3, gain: 0.04, filterType: 'bandpass', freq: 500, q: 0.4 });
  },
  storm() {
    noiseBurst({ duration: 0.4, gain: 0.09, filterType: 'bandpass', freq: 300, q: 0.6 });
  },
  supply() {
    tone({ freq: 330, type: 'sine', duration: 0.3, gain: 0.16 });
    tone({ freq: 440, type: 'sine', duration: 0.3, gain: 0.14, delay: 0.22 });
    tone({ freq: 550, type: 'sine', duration: 0.35, gain: 0.12, delay: 0.44 });
  },
  victory() {
    const notes = [523, 659, 784, 1047];
    notes.forEach((f, i) => {
      tone({ freq: f, type: 'triangle', duration: 0.4, gain: 0.18, delay: i * 0.16 });
    });
    tone({ freq: 1047, type: 'sine', duration: 1.2, gain: 0.16, delay: 0.7 });
  },
  defeat() {
    tone({ freq: 330, endFreq: 110, type: 'triangle', duration: 1.1, gain: 0.2 });
    tone({ freq: 220, endFreq: 74, type: 'sine', duration: 1.3, gain: 0.14, delay: 0.15 });
  },

  // --- Ejecting from the bus ----------------------------------------------
  eject() {
    noiseBurst({ duration: 0.75, gain: 0.24, filterType: 'bandpass', freq: 260, q: 0.5, endFreq: 1800 });
    tone({ freq: 120, endFreq: 420, type: 'triangle', duration: 0.5, gain: 0.1 });
  },
  busHorn() {
    tone({ freq: 196, type: 'sawtooth', duration: 0.7, gain: 0.12 });
    tone({ freq: 294, type: 'sawtooth', duration: 0.7, gain: 0.09, delay: 0.03 });
  },

  // --- Footsteps, by surface ----------------------------------------------
  footstepGrass() {
    noiseBurst({ duration: 0.09, gain: 0.06, filterType: 'bandpass', freq: 900, q: 0.7 });
    noiseBurst({ duration: 0.06, gain: 0.035, filterType: 'highpass', freq: 3200, delay: 0.02 });
  },
  footstepDirt() {
    noiseBurst({ duration: 0.1, gain: 0.07, filterType: 'lowpass', freq: 700 });
    noiseBurst({ duration: 0.05, gain: 0.03, filterType: 'bandpass', freq: 2400, delay: 0.03 });
  },
  footstepSand() {
    noiseBurst({ duration: 0.13, gain: 0.055, filterType: 'bandpass', freq: 1500, q: 0.5 });
  },
  footstepStone() {
    noiseBurst({ duration: 0.07, gain: 0.07, filterType: 'bandpass', freq: 1800, q: 1.4 });
    tone({ freq: 220, endFreq: 140, type: 'square', duration: 0.04, gain: 0.03 });
  },
  footstepWood() {
    noiseBurst({ duration: 0.08, gain: 0.075, filterType: 'lowpass', freq: 520 });
    tone({ freq: 165, endFreq: 120, type: 'triangle', duration: 0.07, gain: 0.045 });
  },
  footstepWater() {
    noiseBurst({ duration: 0.22, gain: 0.09, filterType: 'bandpass', freq: 1100, q: 0.4 });
    noiseBurst({ duration: 0.14, gain: 0.04, filterType: 'highpass', freq: 2600, delay: 0.05 });
  },
  footstepSprint() {
    noiseBurst({ duration: 0.08, gain: 0.09, filterType: 'lowpass', freq: 800 });
  },

  // --- Storm ---------------------------------------------------------------
  stormTick() {
    tone({ freq: 880, type: 'square', duration: 0.055, gain: 0.07 });
  },
  stormWarning() {
    tone({ freq: 740, type: 'square', duration: 0.12, gain: 0.1 });
    tone({ freq: 560, type: 'square', duration: 0.16, gain: 0.09, delay: 0.14 });
  },
  stormSiren() {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const t0 = now();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, t0);
    osc.frequency.linearRampToValueAtTime(620, t0 + 1.1);
    osc.frequency.linearRampToValueAtTime(320, t0 + 2.2);
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(0.09, t0 + 0.3);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.3);
    osc.connect(env).connect(master);
    osc.start(t0);
    osc.stop(t0 + 2.35);
  },
  stormRumble() {
    noiseBurst({ duration: 1.2, gain: 0.11, filterType: 'lowpass', freq: 220, q: 0.4 });
  },

  // --- Ambience ------------------------------------------------------------
  bird() {
    const base = 2100 + Math.random() * 900;
    tone({ freq: base, endFreq: base * 1.35, type: 'sine', duration: 0.09, gain: 0.025 });
    tone({ freq: base * 1.1, endFreq: base * 0.9, type: 'sine', duration: 0.11, gain: 0.02, delay: 0.12 });
  }
};

/// Plays a named sound. Unknown names are silent, so a typo never throws.
export function playSound(name, volume = 1) {
  if (!enabled) return;
  const c = ensureContext();
  if (!c) return;
  if (c.state === 'suspended') c.resume();
  const sound = SOUNDS[name];
  if (!sound) return;

  const previous = master.gain.value;
  master.gain.value = previous * volume;
  try {
    sound();
  } finally {
    // Restore on the next tick, after the scheduled nodes have started.
    setTimeout(() => { if (master) master.gain.value = previous; }, 0);
  }
}

/// Positional sound: quieter and higher-filtered by distance from the listener.
export function playAt(name, distance) {
  const falloff = Math.max(0, 1 - distance / 90);
  if (falloff <= 0.02) return;
  playSound(name, falloff * falloff);
}

export function audioReady() {
  return Boolean(started);
}

// --- Footsteps ---------------------------------------------------------------

const FOOTSTEP_BY_SURFACE = {
  grass: 'footstepGrass',
  dirt: 'footstepDirt',
  sand: 'footstepSand',
  stone: 'footstepStone',
  wood: 'footstepWood',
  metal: 'footstepStone',
  water: 'footstepWater'
};

/// A footstep on a named surface, louder and lower when sprinting.
export function footstep(surface = 'grass', sprinting = false) {
  const name = FOOTSTEP_BY_SURFACE[surface] ?? 'footstepGrass';
  playSound(name, sprinting ? 1.25 : 0.85);
}

// --- Music -------------------------------------------------------------------

let musicGain = null;
let music = null;

const STEP = 0.135;             // one sixteenth of a bar at ~111 bpm
const BASS = [45, 45, 0, 45, 48, 0, 48, 0, 41, 41, 0, 41, 43, 0, 43, 0];
const MELODY = [76, 0, 79, 0, 76, 0, 72, 74, 77, 0, 76, 0, 74, 72, 69, 0];
const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

/// The Battle Bus theme: a marching loop of bass, brass stabs and snare.
function playMusicStep(step, at) {
  const bar = Math.floor(step / 16) % 4;
  const beat = step % 16;

  if (BASS[beat]) {
    tone({ freq: midi(BASS[beat]), type: 'sawtooth', duration: 0.19, gain: 0.13, at, dest: musicGain });
    tone({ freq: midi(BASS[beat] - 12), type: 'triangle', duration: 0.24, gain: 0.1, at, dest: musicGain });
  }

  if (beat % 4 === 0) {
    for (const note of CHORDS[bar]) {
      tone({ freq: midi(note), type: 'triangle', duration: 0.5, gain: 0.032, at, dest: musicGain });
    }
  }

  if (MELODY[beat]) {
    tone({ freq: midi(MELODY[beat]), type: 'square', duration: 0.16, gain: 0.035, at, dest: musicGain });
    tone({ freq: midi(MELODY[beat] + 12), type: 'sine', duration: 0.14, gain: 0.02, at, dest: musicGain });
  }

  // March snare and a kick on the downbeats.
  if (beat === 4 || beat === 12) {
    noiseBurst({ duration: 0.09, gain: 0.07, filterType: 'bandpass', freq: 1900, q: 0.8, at, dest: musicGain });
  }
  if (beat === 0 || beat === 8) {
    tone({ freq: 110, endFreq: 45, type: 'sine', duration: 0.16, gain: 0.13, at, dest: musicGain });
  }
  if (beat % 2 === 0) {
    noiseBurst({ duration: 0.03, gain: 0.018, filterType: 'highpass', freq: 6500, at, dest: musicGain });
  }
}

/// Starts the looping bus theme. Safe to call before the context is running:
/// scheduling simply waits until the first gesture resumes it.
export function startMusic(name = 'battlebus') {
  const c = ensureContext();
  if (!c) return;
  if (!musicGain) {
    musicGain = c.createGain();
    musicGain.gain.value = 0;
    musicGain.connect(master);
  }
  musicGain.gain.cancelScheduledValues(now());
  musicGain.gain.linearRampToValueAtTime(0.9, now() + 1.4);
  music = { name, step: 0, next: now() + 0.2 };
}

export function stopMusic(fade = 0.8) {
  if (!musicGain) {
    music = null;
    return;
  }
  musicGain.gain.cancelScheduledValues(now());
  musicGain.gain.linearRampToValueAtTime(0, now() + fade);
  music = null;
}

// --- Ambience ----------------------------------------------------------------

let ambience = null;

/// Wind bed and the occasional bird, under everything else.
export function startAmbience() {
  const c = ensureContext();
  if (!c || ambience) return;

  const gain = c.createGain();
  gain.gain.value = 0;
  gain.connect(master);

  const source = c.createBufferSource();
  source.buffer = makeNoiseBuffer(4);
  source.loop = true;

  const filter = c.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 420;
  filter.Q.value = 0.5;

  // A slow gust: the wind bed swells and falls instead of hissing flat.
  const lfo = c.createOscillator();
  const lfoGain = c.createGain();
  lfo.frequency.value = 0.075;
  lfoGain.gain.value = 0.012;
  lfo.connect(lfoGain).connect(gain.gain);

  source.connect(filter).connect(gain);
  source.start();
  lfo.start();
  gain.gain.linearRampToValueAtTime(0.045, c.currentTime + 4);

  ambience = { gain, source, filter, lfo, nextBird: c.currentTime + 6 };
}

export function stopAmbience() {
  if (!ambience) return;
  try {
    ambience.source.stop();
    ambience.lfo.stop();
  } catch {
    // Already stopped; nothing to do.
  }
  ambience.gain.disconnect();
  ambience = null;
}

function updateAmbience() {
  if (!ambience) return;
  if (ctx.currentTime > ambience.nextBird) {
    playSound('bird', 0.6 + Math.random() * 0.5);
    ambience.nextBird = ctx.currentTime + 7 + Math.random() * 16;
  }
}

// --- Frame hook ---------------------------------------------------------------

/// Advances the scheduled music and ambience. Call once per frame; it only
/// queues notes a fraction of a second ahead, never a whole song.
export function updateAudio() {
  if (!ctx || ctx.state !== 'running') return;

  if (music) {
    // If the tab was asleep, jump forward rather than firing every missed note.
    if (music.next < ctx.currentTime - 0.25) music.next = ctx.currentTime + 0.05;
    let guard = 0;
    while (music.next < ctx.currentTime + 0.25 && guard < 16) {
      playMusicStep(music.step, music.next);
      music.step = (music.step + 1) % 64;
      music.next += STEP;
      guard++;
    }
  }

  updateAmbience();
}
