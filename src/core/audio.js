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

  // One second of white noise, reused by every percussive sound.
  const length = Math.floor(ctx.sampleRate * 1.0);
  noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;

  started = true;
  return ctx;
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

/// A pitched blip: short, with an exponential tail.
function tone({ freq = 440, endFreq = null, type = 'sine', duration = 0.15, gain = 0.3, delay = 0 }) {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  const t0 = now() + delay;
  osc.frequency.setValueAtTime(freq, t0);
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, endFreq), t0 + duration);
  }
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(env).connect(master);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

/// Filtered noise burst: impacts, footsteps, gunshots' body.
function noiseBurst({ duration = 0.12, gain = 0.3, filterType = 'lowpass', freq = 1200, q = 1, delay = 0 }) {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;
  source.loop = false;

  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(freq, now() + delay);
  filter.Q.value = q;

  const env = ctx.createGain();
  const t0 = now() + delay;
  env.gain.setValueAtTime(gain, t0);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  source.connect(filter).connect(env).connect(master);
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
