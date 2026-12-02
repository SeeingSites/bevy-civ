#!/usr/bin/env node
/*
 * Bevy Civ's score: one main theme, arranged nine ways, played by recorded instruments.
 * `node tools/audio/score.cjs` writes assets/music/*.ogg. Needs fluidsynth, ffmpeg and the FluidR3
 * General MIDI soundfont (Debian/Ubuntu: apt install fluidsynth fluid-soundfont-gm; MIT licence,
 * Frank Wen) - or another .sf2 given as SOUNDFONT=path.
 *
 * The theme is this game's own, written note by note to stick: a short-long pickup that leaps up a
 * fifth and steps back down, answered first with a half close and then home; a climbing middle;
 * the hook again. Every piece is that tune: the title theme in full, and for each age of the game a
 * peace setting and a war setting. War turns the same notes exotic (phrygian dominant) and hands
 * them to brass over timpani and taiko; the ages change the instruments (shakuhachi, harp and hand
 * drums; recorder and lute; piano and strings; synths and a drum kit). The style is driving and
 * rhythmic - drums and bass set a groove of 3-3-2 before the tune comes in, as in adventure serials -
 * and the second statement adds a countermelody and climbs a whole tone for the lift.
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const OUT = path.join(__dirname, "..", "..", "assets", "music");
const SOUNDFONT = process.env.SOUNDFONT || "/usr/share/sounds/sf2/FluidR3_GM.sf2";
const PPQ = 480;

// ---- randomness (seeded), for a human touch ---------------------------------------------------
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

// ---- the theme ---------------------------------------------------------------------------------
// Scale steps from the home note (0), and lengths in beats; null is a rest. Sixteen bars of 4/4.
const HOOK = [[0, 0.75], [0, 0.25], [4, 1.5], [3, 0.5], [2, 0.5], [1, 0.5], [2, 0.5], [3, 0.5], [4, 2]];
const ANSWER_OPEN = [[0, 0.75], [0, 0.25], [4, 1.5], [5, 0.5], [6, 0.5], [5, 0.5], [4, 0.5], [3, 0.5], [4, 2]];
const ANSWER_HOME = [[0, 0.75], [0, 0.25], [4, 1.5], [5, 0.5], [4, 0.5], [3, 0.5], [2, 0.5], [1, 0.5], [0, 2]];
const MIDDLE = [[2, 1], [4, 1], [6, 1.5], [5, 0.5], [4, 3], [null, 1], [3, 1], [5, 1], [7, 1.5], [6, 0.5], [4, 2], [null, 0.5], [4, 0.5], [5, 0.5], [6, 0.5]];
const THEME = [...HOOK, ...ANSWER_OPEN, ...HOOK, ...ANSWER_HOME, ...MIDDLE, ...HOOK, ...ANSWER_HOME];

// The chords under it, two to a bar, as semitones from the home note.
const CH = {
  i: [0, 3, 7], I: [0, 4, 7], III: [3, 7, 10], iv: [5, 8, 12], v: [7, 10, 14], V: [7, 11, 14],
  VI: [8, 12, 15], VII: [10, 14, 17], bII: [1, 5, 8], bvii: [10, 13, 17],
};
const HARMONY = {
  // Minor: i - VI VII | i - iv V | i - VI VII | i - V i | III | VII | iv | V | i - VI VII | i - V i
  peace: ["i", "i", "VI", "VII", "i", "i", "iv", "V", "i", "i", "VI", "VII", "i", "i", "V", "i",
    "III", "III", "VII", "VII", "iv", "iv", "V", "V", "i", "i", "VI", "VII", "i", "i", "V", "i"],
  // Phrygian dominant: the same shape, darker and stranger.
  war: ["I", "I", "bII", "I", "I", "I", "iv", "bII", "I", "I", "bII", "I", "I", "I", "bII", "I",
    "iv", "iv", "bvii", "bvii", "iv", "iv", "bII", "bII", "I", "I", "bII", "I", "I", "I", "bII", "I"],
};
const MODES = {
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10],
};
const pitch = (tonic, mode, step) => tonic + 12 * Math.floor(step / 7) + MODES[mode][((step % 7) + 7) % 7];

// ---- a MIDI file -------------------------------------------------------------------------------
class Song {
  constructor(bpm, seed) {
    this.bpm = bpm;
    this.events = []; // [tick, bytes]
    this.rand = rng(seed);
    this.channels = new Map(); // program -> channel
  }
  tick(beats) { return Math.max(0, Math.round(beats * PPQ)); }
  /** The channel for an instrument (General MIDI program, 0-based), drums on 9. */
  channel(program) {
    if (program === "drums") return 9;
    if (!this.channels.has(program)) {
      const ch = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15][this.channels.size];
      this.channels.set(program, ch);
      this.events.push([0, [0xc0 | ch, program]]);
    }
    return this.channels.get(program);
  }
  /** Sets an instrument's volume (CC7) and pan (CC10, -1..1). */
  mix(program, volume, pan = 0) {
    const ch = this.channel(program);
    this.events.push([0, [0xb0 | ch, 7, Math.round(volume * 127)]], [0, [0xb0 | ch, 10, Math.round(64 + pan * 63)]]);
  }
  note(program, at, beats, midi, velocity, human = 1) {
    const ch = this.channel(program);
    const jitter = (this.rand() - 0.5) * 0.04 * human;
    const v = Math.max(1, Math.min(127, Math.round(velocity + (this.rand() - 0.5) * 14 * human)));
    const on = this.tick(at + jitter), off = this.tick(at + jitter + beats * 0.95);
    this.events.push([on, [0x90 | ch, midi, v]], [off, [0x80 | ch, midi, 0]]);
  }
  bytes() {
    const vlq = (n) => { const out = [n & 0x7f]; while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80); return out; };
    const tempo = Math.round(60000000 / this.bpm);
    const evs = [[0, [0xff, 0x51, 0x03, tempo >> 16, (tempo >> 8) & 0xff, tempo & 0xff]], ...this.events];
    // Note-offs before note-ons at the same tick.
    evs.sort((a, b) => a[0] - b[0] || ((a[1][0] & 0xf0) === 0x80 ? -1 : 0) - ((b[1][0] & 0xf0) === 0x80 ? -1 : 0));
    const track = [];
    let last = 0;
    for (const [t, bytes] of evs) { track.push(...vlq(t - last), ...bytes); last = t; }
    track.push(0, 0xff, 0x2f, 0);
    const head = Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, PPQ >> 8, PPQ & 0xff]);
    const len = Buffer.alloc(4); len.writeUInt32BE(track.length);
    return Buffer.concat([head, Buffer.from([0x4d, 0x54, 0x72, 0x6b]), len, Buffer.from(track)]);
  }
}

// General MIDI instruments (0-based programs) and drum notes.
const GM = {
  piano: 0, celesta: 8, pizz: 45, harp: 46, timpani: 47, strings: 48, slowStrings: 49, choir: 52,
  trumpet: 56, trombone: 57, horn: 60, brass: 61, synthBrass: 62, oboe: 68, clarinet: 71, flute: 73,
  recorder: 74, panFlute: 75, shakuhachi: 77, ocarina: 79, squareLead: 80, sawLead: 81, warmPad: 89,
  haloPad: 94, nylon: 24, acousticBass: 32, fingerBass: 33, synthBass: 38, contrabass: 43, cello: 42,
  koto: 107, sitar: 104, taiko: 116, melodicTom: 117,
};
const DRUM = { kick: 36, snare: 38, clap: 39, lowTom: 41, hat: 42, midTom: 47, hiTom: 50, crash: 49, tambourine: 54, hiBongo: 60, loBongo: 61, conga: 63, loConga: 64, shaker: 70, cabasa: 69 };

// ---- arranging ---------------------------------------------------------------------------------
/** Sixteen-step pattern ("X" accent, "x" hit, "." rest) for one bar at `bar`. */
function pattern(song, prog, steps, bar, midi, vel) {
  [...steps].forEach((c, i) => { if (c !== ".") song.note(prog, bar * 4 + i / 4, 0.25, midi, c === "X" ? vel : vel * 0.7); });
}

/**
 * One piece. `p`: tonic (MIDI), mode, harmony ("peace"/"war"), bpm, instruments, and parts:
 * lead, answer (the second statement's lead), counter (countermelody), pad, ostinato, bass, drums.
 */
function arrange(p) {
  const song = new Song(p.bpm, p.seed);
  for (const [prog, vol, pan] of p.mix) song.mix(prog, vol, pan);
  const intro = 2, themeBars = 16, reprise = 8, tag = 2;
  const chordsAt = (bar, half, lift) => CH[HARMONY[p.harmony][(bar % 16) * 2 + half]].map((s) => s + p.tonic + lift);

  // The groove: from the first bar to the tag (the intro is the groove alone).
  const total = intro + themeBars + reprise;
  for (let b = 0; b < total; b++) {
    const t = b - intro, lift = b >= intro + themeBars && p.lift ? 2 : 0;
    const bar16 = t < 0 ? 0 : t < themeBars ? t : t - themeBars;
    const [c1, c2] = [chordsAt(bar16, 0, lift), chordsAt(bar16, 1, lift)];
    const big = t >= 8 || t < 0 ? 1 : 0.85; // quieter while the tune first comes in
    // Bass on the chord roots, in the 3-3-2 the drums keep.
    if (p.bass) for (const [at, c] of [[0, c1], [1.5, c1], [3, c2]]) song.note(p.bass.prog, b * 4 + at, at === 3 ? 1 : 1.5, c[0] - 24 + (c[0] - 24 < 28 ? 12 : 0), p.bass.vel * big);
    // Ostinato: eighths or sixteenths on root and fifth.
    if (p.ostinato) [...p.ostinato.steps].forEach((ch, i) => {
      if (ch === ".") return;
      const c = i < 8 ? c1 : c2, m = (ch === "5" ? c[2] : c[0]) + 12 * p.ostinato.octave;
      song.note(p.ostinato.prog, b * 4 + i / 4, 0.3, m, (ch === "X" ? 1 : 0.75) * p.ostinato.vel * big);
    });
    // Pad: the chords held (from the theme's entry).
    if (p.pad && t >= 0) for (const [half, c] of [[0, c1], [1, c2]]) for (const m of c) song.note(p.pad.prog, b * 4 + half * 2, 2, m + 12 * p.pad.octave, p.pad.vel * big, 0.3);
    // Drums.
    if (p.drums) p.drums(song, b, t, themeBars);
  }

  // The tune: the theme once, then its first half again, bigger and a whole tone higher.
  const play = (prog, from, notes, octave, vel, lift = 0, mode = p.mode) => {
    let at = from;
    for (const [step, len] of notes) {
      if (step !== null) song.note(prog, at, len, pitch(p.tonic + lift, mode, step) + 12 * octave, vel * (len >= 2 ? 1 : 0.92));
      at += len;
    }
  };
  play(p.lead.prog, intro * 4, THEME, p.lead.octave, p.lead.vel);
  const r0 = (intro + themeBars) * 4, lift = p.lift ? 2 : 0, half = [...HOOK, ...ANSWER_OPEN, ...HOOK, ...ANSWER_HOME];
  play((p.answer || p.lead).prog, r0, half, (p.answer || p.lead).octave, (p.answer || p.lead).vel, lift);
  // Countermelody in the reprise: long notes a third and a sixth above the chord roots.
  if (p.counter) for (let b = 0; b < reprise; b++) for (const half2 of [0, 1]) {
    const c = chordsAt(b, half2, lift);
    song.note(p.counter.prog, r0 + b * 4 + half2 * 2, 2, c[1] + 12 * p.counter.octave, p.counter.vel, 0.4);
  }
  // Tag: the hook's first notes, then home, held.
  const tagAt = (total) * 4;
  play(p.lead.prog, tagAt, [[0, 0.75], [0, 0.25], [4, 1.5], [3, 0.5]], p.lead.octave, p.lead.vel * 0.8, lift);
  for (const m of chordsAt(0, 0, lift)) song.note((p.pad || p.lead).prog, tagAt + 2, 6, m + 12 * ((p.pad || p.lead).octave || 0), 70, 0.2);
  song.note(p.lead.prog, tagAt + 4, 4, pitch(p.tonic + lift, p.mode, 0) + 12 * p.lead.octave, p.lead.vel * 0.85);
  if (p.ending) p.ending(song, tagAt);
  return song;
}

// Drum grooves, as functions of (song, bar, bar in the tune, length of the theme).
const TRES = "X..x..x.X..x..x.";
const handDrums = (vel) => (song, b, t) => {
  pattern(song, "drums", TRES, b, DRUM.loConga, vel);
  pattern(song, "drums", "..x...x...x...x.", b, DRUM.hiBongo, vel * 0.7);
  pattern(song, "drums", "x.x.x.x.x.x.x.x.", b, DRUM.shaker, vel * 0.45);
};
const taikoGroove = (vel) => (song, b, t) => {
  pattern(song, GM.taiko, "X..x..X...X..x..", b, 38, vel);
  if (t % 4 === 3) pattern(song, GM.taiko, "........x.x.xxxx", b, 41, vel * 0.8);
};
const march = (vel) => (song, b, t) => {
  pattern(song, "drums", "x.xxx.xxx.xxx.xx", b, DRUM.snare, vel * 0.55);
  pattern(song, "drums", "X.......X.......", b, DRUM.kick, vel);
  if (t % 8 === 7) pattern(song, "drums", "........xxxxxxxx", b, DRUM.snare, vel * 0.8);
};
const timpaniPulse = (vel) => (song, b, t) => {
  song.note(GM.timpani, b * 4, 1, 38, vel);
  song.note(GM.timpani, b * 4 + 3, 1, 45, vel * 0.7);
  if (t % 8 === 7) for (let i = 0; i < 8; i++) song.note(GM.timpani, b * 4 + 2 + i / 4, 0.25, 38, vel * (0.5 + i / 14));
};
const kit = (vel) => (song, b, t) => {
  pattern(song, "drums", "X.....x...X.....", b, DRUM.kick, vel);
  pattern(song, "drums", "....X.......X...", b, DRUM.clap, vel * 0.8);
  pattern(song, "drums", "x.x.x.x.x.x.x.x.", b, DRUM.hat, vel * 0.45);
};
const crashOn = (bars) => (song, b, t) => { if (bars.includes(t)) song.note("drums", b * 4, 2, DRUM.crash, 85); };
const all = (...fs) => (...a) => fs.forEach((f) => f(...a));

const PIECES = {
  // The theme in full: shakuhachi over a taiko groove, strings, horns for the lift.
  title: {
    seed: 1, tonic: 62, mode: "aeolian", harmony: "peace", bpm: 92, lift: true,
    lead: { prog: GM.shakuhachi, octave: 0, vel: 100 }, answer: { prog: GM.horn, octave: 0, vel: 105 },
    counter: { prog: GM.strings, octave: 1, vel: 70 },
    pad: { prog: GM.slowStrings, octave: 0, vel: 58 }, bass: { prog: GM.contrabass, vel: 88 },
    ostinato: { prog: GM.pizz, steps: "x.x.x.x5x.x.x.x5", octave: 0, vel: 70 },
    drums: all(taikoGroove(96), handDrums(70), crashOn([16])),
    mix: [[GM.shakuhachi, 0.95, 0], [GM.horn, 0.9, -0.1], [GM.strings, 0.7, 0.3], [GM.slowStrings, 0.7, -0.2], [GM.contrabass, 0.85, 0], [GM.pizz, 0.6, 0.35], [GM.taiko, 0.85, 0], ["drums", 0.7, 0]],
  },
  ancient_peace: {
    seed: 2, tonic: 64, mode: "dorian", harmony: "peace", bpm: 84,
    lead: { prog: GM.shakuhachi, octave: 0, vel: 96 }, answer: { prog: GM.panFlute, octave: 0, vel: 96 },
    pad: { prog: GM.warmPad, octave: -1, vel: 50 }, bass: { prog: GM.contrabass, vel: 70 },
    ostinato: { prog: GM.harp, steps: "X.x.x5x.X.x.x5x.", octave: 0, vel: 72 },
    drums: handDrums(80),
    mix: [[GM.shakuhachi, 0.95, 0], [GM.panFlute, 0.9, 0.1], [GM.warmPad, 0.55, 0], [GM.contrabass, 0.75, 0], [GM.harp, 0.75, -0.3], ["drums", 0.65, 0]],
  },
  ancient_war: {
    seed: 3, tonic: 62, mode: "phrygianDominant", harmony: "war", bpm: 104, lift: true,
    lead: { prog: GM.horn, octave: -1, vel: 108 }, answer: { prog: GM.brass, octave: 0, vel: 108 },
    counter: { prog: GM.strings, octave: 1, vel: 76 },
    pad: { prog: GM.choir, octave: 0, vel: 56 }, bass: { prog: GM.contrabass, vel: 96 },
    ostinato: { prog: GM.cello, steps: "X.xxX.x.X.xxX.x5", octave: -1, vel: 82 },
    drums: all(taikoGroove(112), handDrums(80), crashOn([0, 16])),
    mix: [[GM.horn, 0.95, 0], [GM.brass, 0.9, 0], [GM.strings, 0.7, 0.3], [GM.choir, 0.6, 0], [GM.contrabass, 0.85, 0], [GM.cello, 0.75, -0.3], [GM.taiko, 0.95, 0], ["drums", 0.7, 0]],
  },
  middle_peace: {
    seed: 4, tonic: 67, mode: "dorian", harmony: "peace", bpm: 88,
    lead: { prog: GM.recorder, octave: 0, vel: 96 }, answer: { prog: GM.oboe, octave: 0, vel: 92 },
    pad: { prog: GM.strings, octave: -1, vel: 48 }, bass: { prog: GM.acousticBass, vel: 76 },
    ostinato: { prog: GM.nylon, steps: "X..x..x.X..x..x.", octave: 0, vel: 80 },
    drums: (song, b) => { pattern(song, "drums", TRES, b, DRUM.loBongo, 72); pattern(song, "drums", "....x.......x...", b, DRUM.tambourine, 50); },
    mix: [[GM.recorder, 0.9, 0], [GM.oboe, 0.85, 0.1], [GM.strings, 0.55, 0], [GM.acousticBass, 0.75, 0], [GM.nylon, 0.8, -0.3], ["drums", 0.6, 0]],
  },
  middle_war: {
    seed: 5, tonic: 60, mode: "phrygianDominant", harmony: "war", bpm: 112, lift: true,
    lead: { prog: GM.trumpet, octave: 0, vel: 104 }, answer: { prog: GM.brass, octave: 0, vel: 110 },
    counter: { prog: GM.horn, octave: 0, vel: 80 },
    pad: { prog: GM.strings, octave: 0, vel: 60 }, bass: { prog: GM.contrabass, vel: 96 },
    ostinato: { prog: GM.cello, steps: "X.x.X.x.X.x.X.x5", octave: -1, vel: 84 },
    drums: all(march(100), timpaniPulse(96), crashOn([0, 16])),
    mix: [[GM.trumpet, 0.85, 0], [GM.brass, 0.9, 0], [GM.horn, 0.75, -0.2], [GM.strings, 0.7, 0.2], [GM.contrabass, 0.85, 0], [GM.cello, 0.75, -0.3], [GM.timpani, 0.85, 0], ["drums", 0.7, 0]],
  },
  industrial_peace: {
    seed: 6, tonic: 65, mode: "aeolian", harmony: "peace", bpm: 86,
    lead: { prog: GM.piano, octave: 0, vel: 92 }, answer: { prog: GM.clarinet, octave: 0, vel: 92 },
    counter: { prog: GM.cello, octave: 0, vel: 66 },
    pad: { prog: GM.slowStrings, octave: -1, vel: 54 }, bass: { prog: GM.contrabass, vel: 74 },
    ostinato: { prog: GM.pizz, steps: "X.x5x.x.X.x5x.x.", octave: 0, vel: 66 },
    drums: (song, b, t) => { if (t >= 0) song.note(GM.timpani, b * 4, 1, 41, 64); pattern(song, "drums", "x..x..x.x..x..x.", b, DRUM.shaker, 40); },
    mix: [[GM.piano, 0.9, 0], [GM.clarinet, 0.85, 0.15], [GM.cello, 0.7, -0.2], [GM.slowStrings, 0.65, 0], [GM.contrabass, 0.75, 0], [GM.pizz, 0.6, 0.3], [GM.timpani, 0.6, 0], ["drums", 0.55, 0]],
  },
  industrial_war: {
    seed: 7, tonic: 60, mode: "phrygianDominant", harmony: "war", bpm: 120, lift: true,
    lead: { prog: GM.brass, octave: 0, vel: 110 }, answer: { prog: GM.trumpet, octave: 0, vel: 112 },
    counter: { prog: GM.horn, octave: 0, vel: 84 },
    pad: { prog: GM.strings, octave: 0, vel: 64 }, bass: { prog: GM.tuba || 58, vel: 96 },
    ostinato: { prog: GM.strings, steps: "XxxxXxxxXxxxXxx5", octave: -1, vel: 74 },
    drums: all(march(108), timpaniPulse(104), crashOn([0, 8, 16])),
    mix: [[GM.brass, 0.95, 0], [GM.trumpet, 0.85, 0.1], [GM.horn, 0.75, -0.2], [GM.strings, 0.75, 0.2], [58, 0.8, 0], [GM.timpani, 0.9, 0], ["drums", 0.75, 0]],
  },
  modern_peace: {
    seed: 8, tonic: 66, mode: "dorian", harmony: "peace", bpm: 92,
    lead: { prog: GM.shakuhachi, octave: 0, vel: 98 }, answer: { prog: GM.sawLead, octave: 0, vel: 80 },
    pad: { prog: GM.haloPad, octave: -1, vel: 54 }, bass: { prog: GM.synthBass, vel: 84 },
    ostinato: { prog: GM.celesta, steps: "x.x5x.x.x.x5x.x.", octave: 1, vel: 58 },
    drums: kit(82),
    mix: [[GM.shakuhachi, 0.95, 0], [GM.sawLead, 0.6, 0.1], [GM.haloPad, 0.6, 0], [GM.synthBass, 0.8, 0], [GM.celesta, 0.55, 0.35], ["drums", 0.65, 0]],
  },
  modern_war: {
    seed: 9, tonic: 59, mode: "phrygianDominant", harmony: "war", bpm: 126, lift: true,
    lead: { prog: GM.sawLead, octave: 0, vel: 96 }, answer: { prog: GM.synthBrass, octave: 0, vel: 104 },
    counter: { prog: GM.strings, octave: 1, vel: 72 },
    pad: { prog: GM.warmPad, octave: -1, vel: 56 }, bass: { prog: GM.synthBass, vel: 100 },
    ostinato: { prog: GM.synthBass, steps: "XxxxXxxxXxxxXx5x", octave: 0, vel: 80 },
    drums: all(kit(100), taikoGroove(96), crashOn([0, 16])),
    mix: [[GM.sawLead, 0.75, 0], [GM.synthBrass, 0.85, 0], [GM.strings, 0.65, 0.3], [GM.warmPad, 0.55, 0], [GM.synthBass, 0.85, 0], [GM.taiko, 0.8, 0], ["drums", 0.75, 0]],
  },
};

// ---- rendering ---------------------------------------------------------------------------------
if (!fs.existsSync(SOUNDFONT)) {
  console.error(`No soundfont at ${SOUNDFONT} (apt install fluid-soundfont-gm, or SOUNDFONT=path).`);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bevy-civ-score-"));
const only = process.argv.slice(2);
for (const [name, p] of Object.entries(PIECES)) {
  if (only.length && !only.includes(name)) continue;
  const mid = path.join(tmp, `${name}.mid`), wav = path.join(tmp, `${name}.wav`), ogg = path.join(OUT, `${name}.ogg`);
  fs.writeFileSync(mid, arrange(p).bytes());
  execFileSync("fluidsynth", ["-ni", "-q", "-g", "0.6", "-r", "44100", "-R", "1", "-C", "1", "-F", wav, SOUNDFONT, mid], { stdio: "ignore" });
  // Every piece at the same loudness, a soft start and a clean end, then Ogg Vorbis.
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", wav, "-af", "silenceremove=stop_periods=1:stop_duration=1:stop_threshold=-60dB,afade=t=in:d=0.6,loudnorm=I=-16:TP=-2:LRA=9", "-ar", "44100", "-c:a", "libvorbis", "-q:a", "2", ogg]);
  const secs = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", ogg]).toString());
  console.log(`${name}.ogg  ${secs.toFixed(0)} s  ${(fs.statSync(ogg).size / 1024).toFixed(0)} KB`);
}
fs.rmSync(tmp, { recursive: true, force: true });
