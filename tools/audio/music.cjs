#!/usr/bin/env node
/*
 * Bevy Civ's background music, composed and played entirely by this script: no samples, nothing
 * from anyone else. `node tools/audio/music.cjs` writes assets/music/*.ogg (needs ffmpeg).
 *
 * Nine pieces of about a minute and a half: a title theme for the menu, and for each age of the
 * game (ancient, middle, industrial, modern) one for peace and one for war. Each piece is in its own
 * key, mode and tempo, with instruments of its age; its melody grows from a short motif that comes
 * back varied (sections A A' B A''), over a chord progression, with accompaniment, bass and drums,
 * in stereo with a small hall's reverb. The same seed always writes the same music.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const RATE = 32000;
const OUT = path.join(__dirname, "..", "..", "assets", "music");

// ---- randomness (seeded) ----------------------------------------------------------------------
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
const hz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

// ---- the mix ----------------------------------------------------------------------------------
class Mix {
  constructor(seconds) {
    this.n = Math.ceil(seconds * RATE);
    this.l = new Float32Array(this.n);
    this.r = new Float32Array(this.n);
  }
  /** Adds a mono voice at `t` seconds, panned (-1 left .. 1 right). */
  add(t, voice, gain = 1, pan = 0) {
    const start = Math.floor(t * RATE);
    const gl = gain * Math.cos((pan + 1) * Math.PI / 4), gr = gain * Math.sin((pan + 1) * Math.PI / 4);
    for (let i = 0; i < voice.length && start + i < this.n; i++) {
      if (start + i < 0) continue;
      this.l[start + i] += voice[i] * gl;
      this.r[start + i] += voice[i] * gr;
    }
  }
}

// ---- instruments: each returns a Float32Array of one note ------------------------------------
const env = (i, n, a, r) => Math.min(1, i / Math.max(1, a * RATE), (n - i) / Math.max(1, r * RATE));

/** Plucked string (Karplus-Strong): harp, lute, guitar. `bright` 0..1. */
function pluck(f, dur, bright = 0.5, seed = 1) {
  const rand = rng(seed), n = Math.floor(dur * RATE), p = Math.max(2, Math.round(RATE / f));
  const buf = new Float32Array(p).map(() => rand() * 2 - 1), out = new Float32Array(n);
  const keep = 0.996 - (1 - bright) * 0.004;
  for (let i = 0; i < n; i++) {
    const j = i % p, k = (i + 1) % p;
    out[i] = buf[j];
    buf[j] = keep * (bright * buf[j] + (1 - bright) * 0.5 * (buf[j] + buf[k]));
  }
  for (let i = 0; i < n; i++) out[i] *= env(i, n, 0.002, 0.08);
  return out;
}

/** Flute or recorder: a breathy sine with a little second harmonic and late vibrato. */
function flute(f, dur, seed = 1) {
  const rand = rng(seed), n = Math.floor(dur * RATE), out = new Float32Array(n);
  let ph = 0, noise = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, vib = 1 + 0.006 * Math.sin(2 * Math.PI * 5.2 * t) * Math.min(1, t / 0.4);
    ph += 2 * Math.PI * f * vib / RATE;
    noise = 0.9 * noise + 0.1 * (rand() * 2 - 1);
    out[i] = (Math.sin(ph) + 0.18 * Math.sin(2 * ph) + 0.05 * Math.sin(3 * ph) + 0.12 * noise) * env(i, n, 0.08, 0.12);
  }
  return out;
}

/** Bell (two-operator FM). */
function bell(f, dur) {
  const n = Math.floor(dur * RATE), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE, d = Math.exp(-t * 2.2);
    out[i] = Math.sin(2 * Math.PI * f * t + 2.2 * d * Math.sin(2 * Math.PI * f * 3.5 * t)) * d * env(i, n, 0.003, 0.2);
  }
  return out;
}

/** Piano-like: struck, slightly stretched partials, each decaying faster the higher it is. */
function piano(f, dur) {
  const n = Math.floor(dur * RATE), out = new Float32Array(n);
  const parts = [1, 2.003, 3.01, 4.02, 5.04, 6.07].map((m, k) => [m, 0.9 / (k + 1) ** 1.3, 1.6 + k * 1.1]);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let v = 0;
    for (const [m, a, dk] of parts) v += a * Math.exp(-t * dk) * Math.sin(2 * Math.PI * f * m * t);
    out[i] = v * env(i, n, 0.002, 0.15);
  }
  return out;
}

/** Electric piano (FM, ratio 1, the bite fading). */
function epiano(f, dur) {
  const n = Math.floor(dur * RATE), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE, d = Math.exp(-t * 1.8);
    out[i] = Math.sin(2 * Math.PI * f * t + 1.4 * Math.exp(-t * 5) * Math.sin(2 * Math.PI * f * t)) * d * env(i, n, 0.004, 0.2);
  }
  return out;
}

/** Sustained voice of filtered, detuned saws: strings, horns and synth pads by their settings. */
function saws(f, dur, { voices = 3, detune = 0.006, cutoff = 1800, attack = 0.3, release = 0.5, square = false, vibrato = 0 } = {}) {
  const n = Math.floor(dur * RATE), out = new Float32Array(n);
  const phases = new Array(voices).fill(0).map((_, k) => k / voices);
  let lp = 0, lp2 = 0;
  const a = 1 - Math.exp(-2 * Math.PI * cutoff / RATE);
  for (let i = 0; i < n; i++) {
    const t = i / RATE, vib = 1 + vibrato * Math.sin(2 * Math.PI * 5 * t) * Math.min(1, t / 0.5);
    let v = 0;
    for (let k = 0; k < voices; k++) {
      const df = f * vib * (1 + detune * (k - (voices - 1) / 2));
      phases[k] = (phases[k] + df / RATE) % 1;
      v += square ? (phases[k] < 0.5 ? 1 : -1) : 2 * phases[k] - 1;
    }
    lp += a * (v / voices - lp);
    lp2 += a * (lp - lp2);
    out[i] = lp2 * env(i, n, attack, release);
  }
  return out;
}

/** Round bass: sine with a touch of its octave. */
function bass(f, dur) {
  const n = Math.floor(dur * RATE), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    out[i] = (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t)) * Math.exp(-t * 0.8) * env(i, n, 0.01, 0.12);
  }
  return out;
}

/** Drums. */
function drum(kind, seed = 1) {
  const rand = rng(seed);
  const specs = {
    frame: [0.35, 140, 70, 0.25, 9],   // hand drum: [length, start Hz, end Hz, noise, decay]
    taiko: [0.9, 90, 42, 0.18, 4.5],
    timpani: [1.0, 110, 98, 0.08, 3],
    kick: [0.35, 120, 45, 0.05, 12],
  };
  if (specs[kind]) {
    const [len, f0, f1, noiseAmt, dk] = specs[kind], n = Math.floor(len * RATE), out = new Float32Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE, f = f1 + (f0 - f1) * Math.exp(-t * 25);
      ph += 2 * Math.PI * f / RATE;
      out[i] = (Math.sin(ph) + noiseAmt * (rand() * 2 - 1) * Math.exp(-t * 40)) * Math.exp(-t * dk);
    }
    return out;
  }
  // Noise drums: snare, shaker / hat, tambourine.
  const len = { snare: 0.25, hat: 0.06, shaker: 0.12, tambourine: 0.2 }[kind], n = Math.floor(len * RATE), out = new Float32Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, w = rand() * 2 - 1, hp = w - prev;
    prev = w;
    if (kind === "snare") out[i] = (0.7 * w + 0.5 * Math.sin(2 * Math.PI * 190 * t)) * Math.exp(-t * 18);
    else if (kind === "tambourine") out[i] = hp * Math.exp(-t * 14) * (1 + 0.5 * Math.sin(2 * Math.PI * 4000 * t));
    else out[i] = hp * Math.exp(-t * (kind === "hat" ? 60 : 30)) * Math.min(1, t / 0.01);
  }
  return out;
}

// ---- reverb -----------------------------------------------------------------------------------
function reverb(x, size, seedOffset) {
  const combs = [1557, 1617, 1491, 1422].map((d) => Math.round((d + seedOffset) * size * RATE / 44100));
  const allp = [225, 556].map((d) => Math.round((d + seedOffset / 4) * RATE / 44100));
  const out = new Float32Array(x.length);
  for (const d of combs) {
    const buf = new Float32Array(d);
    let idx = 0, filt = 0;
    for (let i = 0; i < x.length; i++) {
      const y = buf[idx];
      filt = 0.8 * y + 0.2 * filt;
      buf[idx] = x[i] + 0.78 * filt;
      out[i] += y / combs.length;
      idx = (idx + 1) % d;
    }
  }
  for (const d of allp) {
    const buf = new Float32Array(d);
    let idx = 0;
    for (let i = 0; i < out.length; i++) {
      const b = buf[idx], v = out[i];
      out[i] = -v + b;
      buf[idx] = v + 0.5 * b;
      idx = (idx + 1) % d;
    }
  }
  return out;
}

// ---- composition ------------------------------------------------------------------------------
const MODES = {
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
};

/** The note `degree` steps up the scale from the root (degrees past 7 go up an octave). */
function note(root, mode, degree) {
  const s = MODES[mode], o = Math.floor(degree / 7);
  return root + 12 * o + s[((degree % 7) + 7) % 7];
}

/** A two-bar motif: a list of [beat, length in beats, scale degree]. */
function motif(rand, busy) {
  const rhythms = busy
    ? [[1, 0.5, 0.5, 1, 1, 0.5, 0.5, 1, 2], [0.5, 0.5, 1, 0.5, 0.5, 1, 1, 1, 2], [1.5, 0.5, 1, 1, 0.5, 0.5, 1, 2]]
    : [[2, 1, 1, 3, 1], [1, 1, 2, 2, 2], [1.5, 0.5, 2, 1, 1, 2], [3, 1, 2, 2]];
  const rhythm = rhythms[Math.floor(rand() * rhythms.length)];
  let deg = [0, 2, 4][Math.floor(rand() * 3)], beat = 0;
  const notes = [];
  for (const len of rhythm) {
    if (beat >= 8) break;
    notes.push([beat, Math.min(len, 8 - beat), deg]);
    beat += len;
    const step = [-2, -1, -1, 1, 1, 2, 3, -3][Math.floor(rand() * 8)];
    deg = Math.max(-2, Math.min(9, deg + step));
  }
  return notes;
}

/** Variations of a motif: the same rhythm moved to fit the chord, with a new ending. */
function vary(m, rand, shift, cadence) {
  return m.map(([b, l, d], i) => {
    let deg = d + shift;
    if (i === m.length - 1) deg = cadence !== undefined ? cadence : deg + [-1, 1, 2][Math.floor(rand() * 3)];
    else if (rand() < 0.2) deg += rand() < 0.5 ? -1 : 1;
    return [b, l, deg];
  });
}

/**
 * Writes one piece. `spec`: key root (MIDI), mode, bpm, chord progression (scale degrees, one per
 * bar, 8 for A and 8 for B), and the instruments and parts of its age.
 */
function compose(spec) {
  const rand = rng(spec.seed);
  const beat = 60 / spec.bpm, bar = 4 * beat;
  const form = ["A", "A2", "B", "A3"];
  const bars = form.length * 8;
  const intro = spec.intro ? 2 : 0;
  const total = (bars + intro) * bar + 4;
  const dry = new Mix(total), wet = new Mix(total);
  const mA = motif(rand, spec.busy), mB = motif(rand, spec.busy);
  const { root, mode } = spec;

  for (let s = 0; s < form.length; s++) {
    const section = form[s], prog = section === "B" ? spec.progB : spec.progA;
    for (let b = 0; b < 8; b++) {
      const t0 = (intro + s * 8 + b) * bar, deg = prog[b];
      const chord = [deg, deg + 2, deg + 4].map((d) => note(root, mode, d));
      const lastBar = s === form.length - 1 && b === 7;
      // Pad or drone: the chord held across the bar.
      if (spec.pad) {
        for (const [k, m] of chord.entries()) {
          const v = spec.pad(hz(m), bar + 0.4, k);
          wet.add(t0, v, spec.padGain / chord.length, (k - 1) * 0.5);
        }
      }
      if (spec.drone) dry.add(t0, saws(hz(root - 24), bar + 0.3, { voices: 2, cutoff: 300, attack: 0.5, release: 0.6 }), spec.drone, 0);
      // Accompaniment.
      if (spec.accomp) spec.accomp({ dry, wet, t0, beat, bar, chord, rand, lastBar });
      // Bass on the chord's root.
      if (spec.bass) {
        const r = note(root, mode, deg) - 24 + (note(root, mode, deg) - 24 < 33 ? 12 : 0);
        for (const at of spec.bass.beats) dry.add(t0 + at * beat, bass(hz(r), beat * spec.bass.len), spec.bass.gain, 0);
      }
      // Drums.
      if (spec.drums && !(lastBar && spec.drumsStopAtEnd)) spec.drums({ dry, wet, t0, beat, bar, bar_index: s * 8 + b, section, rand });
    }
    // Melody: the motif in two-bar phrases, varied, answered in B, resolving home at the end.
    if (section !== "A" || spec.melodyInA !== false) {
      for (let p = 0; p < 4; p++) {
        const t0 = (intro + s * 8 + p * 2) * bar;
        const base = section === "B" ? mB : mA;
        const prog = section === "B" ? spec.progB : spec.progA;
        const shift = prog[p * 2] - prog[0];
        const end = s === form.length - 1 && p === 3 ? 7 : p === 3 ? 4 : undefined;
        const phrase = p === 0 && section !== "B" ? base : vary(base, rand, shift, end);
        for (const [b, l, d] of phrase) {
          const m = note(root, mode, d) + spec.melodyOctave;
          const v = spec.lead(hz(m), l * beat * 1.05, Math.floor(rand() * 1e6));
          dry.add(t0 + b * beat, v, spec.leadGain * 0.7, spec.leadPan || 0);
          wet.add(t0 + b * beat, v, spec.leadGain * 0.5, spec.leadPan || 0);
        }
      }
    }
  }
  // Intro: the pad alone (and a bell or two) before the tune.
  if (spec.intro) spec.intro({ dry, wet, bar });

  // The hall: wet parts and a little of the dry, through a stereo reverb.
  const sendL = new Float32Array(dry.n), sendR = new Float32Array(dry.n);
  for (let i = 0; i < dry.n; i++) {
    sendL[i] = wet.l[i] + 0.25 * dry.l[i];
    sendR[i] = wet.r[i] + 0.25 * dry.r[i];
  }
  const revL = reverb(sendL, spec.room || 1, 0), revR = reverb(sendR, spec.room || 1, 23);
  const L = new Float32Array(dry.n), R = new Float32Array(dry.n);
  for (let i = 0; i < dry.n; i++) {
    L[i] = dry.l[i] + 0.55 * wet.l[i] + 0.5 * revL[i];
    R[i] = dry.r[i] + 0.55 * wet.r[i] + 0.5 * revR[i];
  }
  // Gentle start and end, and every piece to the same loudness.
  const fadeIn = 1.5 * RATE, fadeOut = 3.5 * RATE;
  let sum = 0;
  for (let i = 0; i < dry.n; i++) {
    const g = Math.min(1, i / fadeIn, (dry.n - i) / fadeOut);
    L[i] *= g; R[i] *= g;
    sum += L[i] * L[i] + R[i] * R[i];
  }
  const rms = Math.sqrt(sum / (2 * dry.n)), gain = 0.12 / Math.max(rms, 1e-6);
  let peak = 0;
  for (let i = 0; i < dry.n; i++) peak = Math.max(peak, Math.abs(L[i] * gain), Math.abs(R[i] * gain));
  const g = gain * Math.min(1, 0.89 / peak);
  for (let i = 0; i < dry.n; i++) { L[i] = Math.tanh(L[i] * g * 1.05); R[i] = Math.tanh(R[i] * g * 1.05); }
  return [L, R];
}

// ---- the pieces -------------------------------------------------------------------------------
const strings = (f, d, k) => saws(f, d, { voices: 3, cutoff: 1400 + k * 200, attack: 0.6, release: 0.8, vibrato: 0.003 });
const warmPad = (f, d) => saws(f, d, { voices: 4, detune: 0.008, cutoff: 900, attack: 0.9, release: 1.0 });
const horn = (f, d, s) => saws(f, d, { voices: 2, detune: 0.004, cutoff: 1300, attack: 0.06, release: 0.15, vibrato: 0.004 });
const brass = (f, d) => saws(f, d, { voices: 3, detune: 0.005, cutoff: 2600, attack: 0.04, release: 0.1, vibrato: 0.003 });
const clarinet = (f, d) => saws(f, d, { voices: 1, cutoff: 1500, attack: 0.05, release: 0.1, square: true, vibrato: 0.004 });
const synthLead = (f, d) => saws(f, d, { voices: 2, detune: 0.01, cutoff: 3000, attack: 0.02, release: 0.15, square: true });
const synthPad = (f, d) => saws(f, d, { voices: 5, detune: 0.012, cutoff: 1200, attack: 1.0, release: 1.2 });

/** Broken chords on a plucked or struck instrument, `pattern` in eighths (chord tone indices). */
const arpeggio = (inst, pattern, gain, octave = 0, every = 0.5) => ({ dry, wet, t0, beat, chord, rand }) => {
  pattern.forEach((k, i) => {
    if (k === null) return;
    const m = chord[k % 3] + 12 * (Math.floor(k / 3) + octave);
    const v = inst(hz(m), beat * 2, Math.floor(rand() * 1e6));
    dry.add(t0 + i * every * beat, v, gain, (k % 3 - 1) * 0.4);
    wet.add(t0 + i * every * beat, v, gain * 0.4, (k % 3 - 1) * 0.4);
  });
};
const strum = (inst, beats, gain) => ({ dry, wet, t0, beat, chord, rand }) => {
  for (const b of beats) chord.forEach((m, k) => {
    const v = inst(hz(m + 12), beat * 1.5, Math.floor(rand() * 1e6));
    dry.add(t0 + b * beat + k * 0.018, v, gain / 2, (k - 1) * 0.5);
  });
};

const PIECES = {
  title: {
    seed: 11, root: 62, mode: "lydian", bpm: 76, progA: [0, 4, 5, 3, 0, 4, 1, 4], progB: [5, 3, 0, 4, 5, 3, 1, 4],
    pad: strings, padGain: 0.32, lead: flute, leadGain: 0.42, melodyOctave: 12, melodyInA: true,
    accomp: arpeggio((f, d, s) => pluck(f, d, 0.6, s), [0, 1, 2, 4, 2, 1, 0, 1], 0.2),
    bass: { beats: [0, 2], len: 1.8, gain: 0.3 }, room: 1.2,
    drums: ({ dry, t0, beat, section }) => { if (section === "B" || section === "A3") dry.add(t0, drum("timpani"), 0.35); },
    // The opening: the home chord swells under two bells before the tune.
    intro: ({ wet, bar }) => {
      [62, 66, 69, 74].forEach((m, k) => wet.add(0, strings(hz(m), 2 * bar + 0.4, k % 3), 0.9 / 4, ((k % 3) - 1) * 0.5));
      wet.add(0.3, bell(hz(86), 3), 0.3, -0.4);
      wet.add(bar, bell(hz(81), 3), 0.26, 0.4);
    },
  },
  ancient_peace: {
    seed: 21, root: 57, mode: "dorian", bpm: 80, progA: [0, 0, 6, 6, 3, 3, 0, 0], progB: [3, 2, 0, 6, 3, 4, 0, 0],
    pad: warmPad, padGain: 0.18, drone: 0.12, lead: flute, leadGain: 0.45, melodyOctave: 12,
    accomp: arpeggio((f, d, s) => pluck(f, d, 0.7, s), [0, 2, 4, 2, 1, 2, 4, 5], 0.22),
    drums: ({ dry, t0, beat, rand }) => { dry.add(t0, drum("frame", 3), 0.3, -0.2); dry.add(t0 + 2.5 * beat, drum("frame", 5), 0.18, 0.2); if (rand() < 0.5) dry.add(t0 + 3 * beat, drum("shaker", 7), 0.08, 0.5); },
    room: 1.1,
  },
  ancient_war: {
    seed: 31, root: 50, mode: "phrygian", bpm: 96, progA: [0, 0, 1, 0, 0, 0, 6, 1], progB: [5, 6, 0, 1, 5, 3, 1, 0], busy: true,
    pad: (f, d, k) => saws(f / 2, d, { voices: 3, cutoff: 600, attack: 0.4, release: 0.6 }), padGain: 0.25, drone: 0.15,
    lead: horn, leadGain: 0.38, melodyOctave: 0,
    drums: ({ dry, t0, beat, bar_index, rand }) => {
      dry.add(t0, drum("taiko", 1), 0.6, 0); dry.add(t0 + 1.5 * beat, drum("taiko", 2), 0.35, -0.3); dry.add(t0 + 2 * beat, drum("taiko", 3), 0.5, 0.3);
      for (let i = 0; i < 8; i++) dry.add(t0 + i * 0.5 * beat, drum("frame", 10 + i), i % 2 ? 0.12 : 0.2, 0.4);
      if (bar_index % 4 === 3) for (let i = 0; i < 4; i++) dry.add(t0 + (3 + i / 4) * beat, drum("taiko", 20 + i), 0.3, 0);
    },
    drumsStopAtEnd: true, room: 1.0,
  },
  middle_peace: {
    seed: 41, root: 55, mode: "mixolydian", bpm: 92, progA: [0, 3, 6, 0, 0, 3, 4, 0], progB: [3, 3, 0, 0, 6, 3, 4, 4],
    pad: strings, padGain: 0.12, lead: flute, leadGain: 0.42, melodyOctave: 12,
    accomp: strum((f, d, s) => pluck(f, d, 0.45, s), [0, 1.5, 2, 3], 0.32),
    bass: { beats: [0, 2], len: 1.5, gain: 0.3 },
    drums: ({ dry, t0, beat }) => { dry.add(t0, drum("frame", 4), 0.22, 0); dry.add(t0 + 2 * beat, drum("frame", 6), 0.16, 0); dry.add(t0 + 1 * beat, drum("tambourine", 8), 0.06, 0.5); dry.add(t0 + 3 * beat, drum("tambourine", 9), 0.06, 0.5); },
    room: 1.0,
  },
  middle_war: {
    seed: 51, root: 52, mode: "aeolian", bpm: 108, progA: [0, 0, 5, 6, 0, 0, 3, 4], progB: [5, 6, 0, 0, 3, 4, 4, 4], busy: true,
    pad: (f, d, k) => saws(f, d, { voices: 3, cutoff: 1100, attack: 0.3, release: 0.5 }), padGain: 0.2,
    lead: brass, leadGain: 0.34, melodyOctave: 0,
    accomp: arpeggio((f, d, s) => pluck(f, d, 0.5, s), [0, 0, 2, 0, 1, 0, 2, 0], 0.2, -1),
    bass: { beats: [0, 1, 2, 3], len: 0.9, gain: 0.28 },
    drums: ({ dry, t0, beat, bar_index }) => {
      dry.add(t0, drum("taiko", 4), 0.4); dry.add(t0 + 2 * beat, drum("taiko", 5), 0.3);
      for (let i = 0; i < 8; i++) dry.add(t0 + i * 0.5 * beat, drum("snare", 30 + i), i === 2 || i === 6 ? 0.22 : 0.1, 0.2);
      if (bar_index % 8 === 7) for (let i = 0; i < 8; i++) dry.add(t0 + (2 + i / 4) * beat, drum("snare", 60 + i), 0.12 + i * 0.02, 0.2);
    },
    drumsStopAtEnd: true, room: 0.9,
  },
  industrial_peace: {
    seed: 61, root: 53, mode: "ionian", bpm: 84, progA: [0, 5, 3, 4, 0, 5, 1, 4], progB: [3, 4, 2, 5, 3, 4, 0, 4],
    pad: strings, padGain: 0.2, lead: clarinet, leadGain: 0.3, melodyOctave: 12,
    accomp: arpeggio((f) => piano(f, 2.2), [0, 1, 2, 3, 2, 1, 0, 1], 0.24),
    bass: { beats: [0, 2], len: 1.8, gain: 0.32 }, room: 1.0,
  },
  industrial_war: {
    seed: 71, root: 48, mode: "harmonic", bpm: 112, progA: [0, 0, 5, 4, 0, 0, 3, 4], progB: [5, 3, 4, 0, 5, 3, 4, 4], busy: true,
    pad: (f, d, k) => saws(f, d, { voices: 3, cutoff: 1500, attack: 0.15, release: 0.3 }), padGain: 0.2,
    lead: brass, leadGain: 0.36, melodyOctave: 0,
    accomp: arpeggio((f, d) => saws(f, d * 0.4, { voices: 2, cutoff: 1200, attack: 0.01, release: 0.05 }), [0, 0, 0, 0, 0, 0, 0, 0], 0.18, -1),
    bass: { beats: [0, 1.5, 2, 3.5], len: 0.8, gain: 0.3 },
    drums: ({ dry, t0, beat, bar_index }) => {
      dry.add(t0, drum("timpani"), 0.45); if (bar_index % 2) dry.add(t0 + 2 * beat, drum("timpani"), 0.35);
      for (let i = 0; i < 4; i++) dry.add(t0 + i * beat, drum("snare", 80 + i), i % 2 ? 0.2 : 0.1, 0.25);
      dry.add(t0 + 3.5 * beat, drum("snare", 90), 0.12, 0.25);
    },
    drumsStopAtEnd: true, room: 0.9,
  },
  modern_peace: {
    seed: 81, root: 52, mode: "lydian", bpm: 90, progA: [0, 3, 5, 4, 0, 3, 1, 4], progB: [5, 3, 0, 4, 5, 3, 1, 1],
    pad: synthPad, padGain: 0.22, lead: (f, d) => epiano(f, d + 0.6), leadGain: 0.36, melodyOctave: 12,
    accomp: arpeggio((f) => epiano(f, 1.6), [0, null, 2, 1, null, 2, 0, null], 0.2),
    bass: { beats: [0, 2.5], len: 1.4, gain: 0.32 },
    drums: ({ dry, t0, beat }) => { dry.add(t0, drum("kick"), 0.32); dry.add(t0 + 2.5 * beat, drum("kick"), 0.22); for (let i = 0; i < 8; i++) dry.add(t0 + i * 0.5 * beat, drum("hat", 100 + i), i % 2 ? 0.05 : 0.08, 0.3); },
    room: 1.1,
  },
  modern_war: {
    seed: 91, root: 47, mode: "aeolian", bpm: 120, progA: [0, 0, 5, 6, 0, 0, 3, 4], progB: [5, 5, 3, 3, 0, 0, 6, 4], busy: true,
    pad: synthPad, padGain: 0.18, lead: synthLead, leadGain: 0.26, melodyOctave: 0,
    accomp: arpeggio((f, d) => saws(f, d * 0.3, { voices: 2, detune: 0.01, cutoff: 1600, attack: 0.005, release: 0.05, square: true }), [0, 1, 2, 1, 0, 1, 2, 1], 0.14, 0),
    bass: { beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], len: 0.45, gain: 0.26 },
    drums: ({ dry, t0, beat, bar_index }) => {
      dry.add(t0, drum("kick"), 0.42); dry.add(t0 + 1.5 * beat, drum("kick"), 0.3); dry.add(t0 + 2 * beat, drum("kick"), 0.42);
      dry.add(t0 + beat, drum("snare", 110), 0.22); dry.add(t0 + 3 * beat, drum("snare", 111), 0.22);
      for (let i = 0; i < 8; i++) dry.add(t0 + i * 0.5 * beat, drum("hat", 120 + i), 0.06, 0.35);
      if (bar_index % 8 === 7) for (let i = 0; i < 4; i++) dry.add(t0 + (3 + i / 4) * beat, drum("snare", 130 + i), 0.15, 0);
    },
    drumsStopAtEnd: true, room: 0.8,
  },
};

// ---- writing the files ------------------------------------------------------------------------
function wavStereo(L, R) {
  const n = L.length, buf = Buffer.alloc(44 + n * 4);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 46 + i * 4);
  }
  return buf;
}

fs.mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);
for (const [name, spec] of Object.entries(PIECES)) {
  if (only.length && !only.includes(name)) continue;
  const [L, R] = compose(spec);
  const tmp = path.join(OUT, `${name}.wav`);
  fs.writeFileSync(tmp, wavStereo(L, R));
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", tmp, "-c:a", "libvorbis", "-q:a", "2", path.join(OUT, `${name}.ogg`)]);
  fs.unlinkSync(tmp);
  console.log(`${name}.ogg  ${(L.length / RATE).toFixed(0)} s  ${(fs.statSync(path.join(OUT, `${name}.ogg`)).size / 1024).toFixed(0)} KB`);
}
