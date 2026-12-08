// Online games, played as correspondence chess is: each human uploads their turn and the game
// passes to the next. The server keeps the latest save of every game in D1 (migrations 0002, 0003).
//
//   POST /api/game/create  {seats, next_seat, turn, title, save, turn_hours?}
//                          -> {game, version, tokens: {seat: token}}
//   POST /api/game/state   {game, token} -> {turn, version, next_seat, seat, your_move, order, seats, ...}
//   POST /api/game/fetch   {game, token} -> {turn, version, next_seat, seat, order, computer, save}
//   POST /api/game/turn    {game, token, base_version, upload_id, turn, next_seat, save} -> {ok, version}
//   POST /api/game/resign  {game, token, base_version}          -> {ok, version}
//   POST /api/game/skip    {game, token, base_version}          -> {ok, version}   (after the deadline)
//   POST /api/game/delete  {game, token}                        -> {ok}            (the host only)
//   POST /api/game/push    {game, token, endpoint, remove?}     -> {ok}            (see push.js)
//
// When the move passes to a seat, `tell(game, seat)` (from index.js) sends its browsers a push.
//
// Every change to a game (a turn, a resignation, a skip) adds one to its version. A turn names the
// version it was built on (base_version): a turn built on anything older is refused with 409, so a
// stale copy of the game can never overwrite newer moves. The save and the game's row are written
// in one D1 batch (a transaction), and the save's rows only when the row update is the one that
// won (see `uploadTurn`).
//
// The order of play is fixed: after seat s comes the next seat still playing, and the last seat
// still playing sends the game on after the world's turn (so its turn number is one more).
//
// A save is checked against the stored one for changes no turn could make (see `checkTurn`): this
// is a light check, not the rules of the game; see docs/online-play.md.

import { register } from "./push.js";

export const LIMITS = {
  // Base64 of the gzipped save, as sent.
  MAX_SAVE_BODY: 16 * 1024 * 1024,
  // The unzipped save: refused above this; checked in full up to CHECK_UNZIPPED.
  MAX_UNZIPPED: 96 * 1024 * 1024,
  CHECK_UNZIPPED: 24 * 1024 * 1024,
  CHUNK: 1024 * 1024,
  MAX_SEATS: 8,
  MAX_ACTIVE_GAMES: 5000,
  // Games nobody has moved in for this long are removed by the daily clean-up.
  EXPIRE_DAYS: 30,
  TURN_HOURS: { min: 12, max: 24 * 14, default: 72 },
  // Requests an hour.
  RATE: { create: 10, turn: 120, fetch: 240, action: 30 },
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const text = (value, max = 200) => {
  if (typeof value !== "string") return null;
  const t = value.trim().slice(0, max);
  return t.length ? t : null;
};

const seatId = (v) => (Number.isInteger(v) && v >= 0 && v < 1000 ? v : null);
const secret = () => crypto.randomUUID().replaceAll("-", "");
const now = () => new Date().toISOString();
const fromBase64 = (b64) => {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};
const toBase64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

// ---- rate limits -------------------------------------------------------------------------------

// A fixed one-hour window per key. True when the caller is still within `limit`.
export async function allow(env, key, limit, at = Date.now()) {
  const window = Math.floor(at / 3600_000);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, window, count) VALUES (?1, ?2, 1)
     ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window = ?2 THEN count + 1 ELSE 1 END, window = ?2
     RETURNING count`,
  ).bind(key, window).first();
  return (row?.count ?? 1) <= limit;
}

// The rules a save was played under (src/savegame.rs RULES); saves from before it was recorded are 0.
const rulesOf = (save) => (Number.isInteger(save?.rules) && save.rules >= 0 ? save.rules : 0);
const NEEDS_UPDATE =
  "This game has been played with a newer version of Bevy Civ. Update the game to keep playing it: on the web, close every tab of the game and open it again; on the desktop, download the latest release.";

const tooMany = () => json({ error: "Too many requests; please wait a little and try again." }, 429);

// ---- the save ------------------------------------------------------------------------------------

// Unzips a save, refusing anything that is not gzip or is too large once unzipped. Returns
// {bytes (the gzipped save), size (unzipped), save (parsed JSON, or null when too large to check)}.
export async function readSave(b64) {
  if (typeof b64 !== "string" || b64.length > LIMITS.MAX_SAVE_BODY) return { error: "The save is too large." };
  let bytes;
  try {
    bytes = fromBase64(b64);
  } catch {
    return { error: "bad save" };
  }
  if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return { error: "bad save" };
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const parts = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > LIMITS.MAX_UNZIPPED) {
        await reader.cancel();
        return { error: "The save is too large." };
      }
      if (size <= LIMITS.CHECK_UNZIPPED) parts.push(value);
      else parts.length = 0;
    }
  } catch {
    return { error: "bad save" };
  }
  if (size > LIMITS.CHECK_UNZIPPED) return { bytes, size, save: null };
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  try {
    return { bytes, size, save: JSON.parse(new TextDecoder().decode(all)) };
  } catch {
    return { error: "bad save" };
  }
}

// What the checks need of a save, in the game's own (canonical) numbering. Null if it is not one.
export function summarize(save) {
  const state = save?.state;
  const players = save?.civs?.players;
  if (!state || !Number.isInteger(state.turn) || !Array.isArray(players) || !Array.isArray(save.units) || !Array.isArray(save.cities)) return null;
  const gold = {};
  const techs = {};
  const humans = [];
  for (const c of players) {
    if (!Number.isInteger(c?.id)) return null;
    gold[c.id] = c.id === 0 ? Number(state.gold) || 0 : Number(c.gold) || 0;
    techs[c.id] = (c.id === 0 ? save.tech?.researched : c.tech?.researched)?.length ?? 0;
    if (c.is_human) humans.push(c.id);
  }
  const pos = (p) => [Number(p?.x) || 0, Number(p?.y) || 0];
  const units = save.units.map((s) => [s?.unit?.owner, String(s?.unit?.unit_type), ...pos(s?.unit?.position)]);
  const cities = save.cities.map((s) => [s?.city?.owner, String(s?.city?.name), ...pos(s?.city?.position)]);
  const events = {};
  for (const e of Array.isArray(state.events) ? state.events : []) {
    for (const u of Array.isArray(e?.units) ? e.units : []) events[u[0]] = (events[u[0]] ?? 0) + 1;
  }
  // The dice's seed is fixed for the game: changing it would let a player roll their battles again.
  const seed = String(state.rng_seed ?? 0);
  return { turn: state.turn, seed, gold, techs, humans: humans.sort((a, b) => a - b), units, cities, events };
}

const hexDistance = (a, b) => {
  // Axial coordinates (hexx): the third is -x-y.
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return (Math.abs(dx) + Math.abs(dy) + Math.abs(dx + dy)) / 2;
};

// How far from one of the mover's own units or cities a loss of another people's may happen in
// the mover's own turn (an air strike's reach, and a little more).
const REACH = 10;

// Changes no turn could make. `prev` and `next` are summaries; `seat` moved; `world` when the
// world's turn ran too (the last seat of the round); `playing` the seats still played by people.
// Returns a reason, or null.
export function checkTurn(prev, next, { seat, world, playing, turn }) {
  if (!next) return "That is not a Bevy Civ save.";
  if (next.turn !== turn) return `The save is of turn ${next.turn}, not ${turn}.`;
  const wantHumans = [...playing].sort((a, b) => a - b);
  if (JSON.stringify(next.humans) !== JSON.stringify(wantHumans)) return "The save does not match who plays this game.";
  if (!prev) return null;
  if (prev.seed !== undefined && next.seed !== prev.seed) return "The game's dice were changed.";
  const ids = new Set([...Object.keys(prev.gold), ...Object.keys(next.gold)].map(Number));
  const count = (list, id) => list.filter((u) => u[0] === id).length;
  for (const id of ids) {
    const cities = count(prev.cities, id);
    const goldRise = (next.gold[id] ?? 0) - (prev.gold[id] ?? 0);
    const goldAllowed = 1500 + (world ? 300 * cities : 0);
    if (goldRise > goldAllowed) return `A people's treasury grew by ${goldRise} gold in one turn.`;
    const techRise = (next.techs[id] ?? 0) - (prev.techs[id] ?? 0);
    if (techRise > (world ? 12 : 10)) return `A people learned ${techRise} technologies in one turn.`;
    // Nothing in the rules unlearns a technology.
    if (techRise < 0 && next.techs[id] !== undefined) return "A people forgot technologies in one turn.";
    // Another human's treasury can only be raided by spies in your turn (each mission takes a share).
    const goldFall = (prev.gold[id] ?? 0) - (next.gold[id] ?? 0);
    if (!world && id !== seat && playing.has(id) && goldFall > Math.max(100, (prev.gold[id] ?? 0) / 2))
      return "Another player's treasury fell by too much during your turn.";
    const unitRise = count(next.units, id) - count(prev.units, id);
    const unitAllowed = (world ? 2 * cities + (next.events[id] ?? 0) + (prev.events[id] ?? 0) : 0) + 10;
    if (unitRise > unitAllowed) return `A people gained ${unitRise} units in one turn.`;
  }
  if (world) return null;
  // Only the mover acts in their own turn: other peoples' units and cities may be lost to the
  // mover (near the mover's own forces), not gained or moved about.
  const mine = [...prev.units, ...next.units, ...prev.cities, ...next.cities].filter((u) => u[0] === seat).map((u) => [u[2], u[3]]);
  const near = (u) => mine.some((m) => hexDistance(m, [u[2], u[3]]) <= REACH);
  const key = (u) => `${u[0]}|${u[1]}|${u[2]}|${u[3]}`;
  const bag = (list) => {
    const m = new Map();
    for (const u of list) m.set(key(u), (m.get(key(u)) ?? 0) + 1);
    return m;
  };
  const before = bag(prev.units.filter((u) => u[0] !== seat));
  const after = bag(next.units.filter((u) => u[0] !== seat));
  let appeared = 0;
  for (const [k, n] of after) appeared += Math.max(0, n - (before.get(k) ?? 0));
  if (appeared > 8) return "Other peoples' units moved during your turn.";
  for (const u of prev.units.filter((u) => u[0] !== seat)) {
    const k = key(u);
    const left = (after.get(k) ?? 0) - 0;
    if (left > 0) {
      after.set(k, left - 1);
    } else if (!near(u)) {
      return "Another people's unit far from your forces vanished during your turn.";
    }
  }
  const cityKey = (c) => `${c[2]}|${c[3]}`;
  const was = new Map(prev.cities.map((c) => [cityKey(c), c[0]]));
  for (const c of next.cities) {
    const owner = was.get(cityKey(c));
    if (owner === undefined && c[0] !== seat) return "Another people founded a city during your turn.";
    if (owner !== undefined && owner !== c[0] && c[0] !== seat) return "A city changed hands between other peoples during your turn.";
    if (owner !== undefined && owner !== c[0] && !near(c)) return "A city far from your forces changed hands.";
  }
  return null;
}

// ---- games ---------------------------------------------------------------------------------------

async function seatOf(env, body) {
  const game = text(body.game, 40);
  const token = text(body.token, 64);
  if (!game || !token) return null;
  return env.DB.prepare(
    `SELECT g.game, g.turn, g.next_seat, g.title, g.updated, g.version, g.upload_id, g.host_seat, g.seat_order,
            g.status AS game_status, g.turn_hours, g.summary, g.save_size, g.rules, s.seat, s.status AS seat_status
     FROM games g JOIN game_seats s ON s.game = g.game WHERE g.game = ? AND s.token = ?`,
  ).bind(game, token).first();
}

async function seatsOf(env, game) {
  const { results } = await env.DB.prepare("SELECT seat, status, name FROM game_seats WHERE game = ? ORDER BY seat").bind(game).all();
  return results;
}

// The order of play (all human seats), as stored or (games from before it was) from the seats.
const orderOf = (row, seats) => {
  try {
    const order = JSON.parse(row.seat_order);
    if (Array.isArray(order) && order.length) return order;
  } catch {}
  return seats.map((s) => s.seat);
};

// The seat after `seat` still playing (wrapping round), and whether `seat` is the last of the round.
export function after(order, playing, seat) {
  const live = order.filter((s) => playing.has(s));
  const at = live.indexOf(seat);
  if (at < 0) return { next: live[0] ?? null, last: false };
  return { next: live[(at + 1) % live.length], last: at === live.length - 1 };
}

const deadline = (row) => new Date(row.updated).getTime() + row.turn_hours * 3600_000;

function saveStatements(env, game, bytes, guard) {
  const parts = [];
  // Only the batch whose row update won writes the save (`guard` is its upload id).
  parts.push(
    env.DB.prepare("DELETE FROM game_saves WHERE game = ?1 AND EXISTS (SELECT 1 FROM games WHERE game = ?1 AND upload_id = ?2)").bind(game, guard),
  );
  let idx = 0;
  for (let i = 0; i < bytes.length; i += LIMITS.CHUNK, idx++) {
    parts.push(
      env.DB.prepare("INSERT INTO game_saves (game, idx, data) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM games WHERE game = ?1 AND upload_id = ?4)").bind(
        game,
        idx,
        bytes.subarray(i, i + LIMITS.CHUNK),
        guard,
      ),
    );
  }
  return { parts, chunks: idx };
}

export async function createGame(env, body, ip) {
  if (!(await allow(env, `create:${ip}`, LIMITS.RATE.create))) return tooMany();
  const seats = Array.isArray(body.seats) ? [...new Set(body.seats.map(seatId))] : [];
  const next = seatId(body.next_seat);
  if (seats.length < 2 || seats.length > LIMITS.MAX_SEATS || seats.includes(null) || next !== seats[1] || !Number.isInteger(body.turn))
    return json({ error: "Choose two to eight human seats; the host moves first." }, 400);
  const active = await env.DB.prepare("SELECT COUNT(*) AS n FROM games WHERE status = 'active'").first();
  if ((active?.n ?? 0) >= LIMITS.MAX_ACTIVE_GAMES) return json({ error: "The server is full of games just now; please try again later." }, 503);
  const read = await readSave(body.save);
  if (read.error) return json({ error: read.error }, 400);
  if (!read.save) return json({ error: "The save is too large to check." }, 413);
  const summary = summarize(read.save);
  if (!summary) return json({ error: "That is not a Bevy Civ save." }, 400);
  // The host has made the first move: the game is created at the host's turn, passing to seat 2.
  const playing = new Set(seats);
  const problem = summary ? checkTurn(null, summary, { seat: seats[0], world: false, playing, turn: body.turn }) : null;
  if (problem) return json({ error: problem }, 422);
  const names = Object.fromEntries((read.save?.civs?.players ?? []).map((c) => [c.id, text(c.name, 60)]));
  const hours = Number.isInteger(body.turn_hours) ? Math.min(LIMITS.TURN_HOURS.max, Math.max(LIMITS.TURN_HOURS.min, body.turn_hours)) : LIMITS.TURN_HOURS.default;
  const game = secret().slice(0, 16);
  const uploadId = text(body.upload_id, 64) ?? secret();
  const tokens = Object.fromEntries(seats.map((s) => [s, secret()]));
  const t = now();
  const save = saveStatements(env, game, read.bytes, uploadId);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO games (game, created, updated, turn, next_seat, title, chunks, version, upload_id, host_seat, seat_order, status, turn_hours, summary, save_size, rules)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'active', ?, ?, ?, ?)`,
    ).bind(game, t, t, body.turn, next, text(body.title, 80), save.chunks, uploadId, seats[0], JSON.stringify(seats), hours, summary ? JSON.stringify(summary) : null, read.size, rulesOf(read.save)),
    ...seats.map((s) => env.DB.prepare("INSERT INTO game_seats (game, seat, token, status, name) VALUES (?, ?, ?, 'playing', ?)").bind(game, s, tokens[s], names[s] ?? null)),
    ...save.parts,
  ]);
  return json({ game, version: 1, tokens });
}

function describe(row, seats) {
  const order = orderOf(row, seats);
  const playing = seats.filter((s) => s.status === "playing").map((s) => s.seat);
  const late = row.game_status === "active" && Date.now() > deadline(row);
  return {
    turn: row.turn,
    version: row.version,
    next_seat: row.next_seat,
    seat: row.seat,
    title: row.title,
    rules: row.rules ?? 0,
    updated: row.updated,
    status: row.game_status,
    your_status: row.seat_status,
    your_move: row.game_status === "active" && row.seat_status === "playing" && row.next_seat === row.seat,
    order,
    playing,
    seats: seats.map((s) => ({ seat: s.seat, name: s.name, status: s.status })),
    host: row.seat === row.host_seat,
    deadline: new Date(deadline(row)).toISOString(),
    // Anyone still playing may hand a player who missed the deadline to the computer.
    can_skip: late && row.seat_status === "playing" && row.next_seat !== row.seat,
  };
}

export async function gameState(env, body) {
  const row = await seatOf(env, body);
  if (!row || row.game_status === "deleted") return json({ error: "No such game, or not your invitation." }, 404);
  return json(describe(row, await seatsOf(env, row.game)));
}

export async function fetchGame(env, body, ip) {
  if (!(await allow(env, `fetch:${ip}`, LIMITS.RATE.fetch))) return tooMany();
  const row = await seatOf(env, body);
  if (!row || row.game_status === "deleted") return json({ error: "No such game, or not your invitation." }, 404);
  const seats = await seatsOf(env, row.game);
  // The save and the version it belongs to, read together.
  const [saveRows, versionRow] = await env.DB.batch([
    env.DB.prepare("SELECT data FROM game_saves WHERE game = ? ORDER BY idx").bind(row.game),
    env.DB.prepare("SELECT version, turn, next_seat FROM games WHERE game = ?").bind(row.game),
  ]);
  const parts = saveRows.results.map((r) => new Uint8Array(r.data));
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  const v = versionRow.results[0];
  return json({
    ...describe({ ...row, ...v }, seats),
    computer: seats.filter((s) => s.status !== "playing").map((s) => s.seat),
    save: toBase64(all),
  });
}

export async function uploadTurn(env, body, ip, tell = () => {}) {
  const row = await seatOf(env, body);
  if (!row || row.game_status === "deleted") return json({ error: "No such game, or not your invitation." }, 404);
  if (!(await allow(env, `turn:${row.game}:${row.seat}`, LIMITS.RATE.turn)) || !(await allow(env, `turnip:${ip}`, LIMITS.RATE.turn * 4))) return tooMany();
  const uploadId = text(body.upload_id, 64);
  // The same upload again (a retry after a lost answer): it already landed.
  if (uploadId && row.upload_id === uploadId) return json({ ok: true, version: row.version, repeated: true });
  if (row.seat_status !== "playing") return json({ error: "Your people are no longer yours to move in this game." }, 409);
  if (!Number.isInteger(body.base_version) || body.base_version !== row.version)
    return json({ error: "This game has moved on since your copy was loaded. Open it again from Online games to play from the latest turn.", code: "stale", version: row.version }, 409);
  if (row.next_seat !== row.seat) return json({ error: "It is not your move.", code: "not_your_move" }, 409);
  const seats = await seatsOf(env, row.game);
  const order = orderOf(row, seats);
  const playing = new Set(seats.filter((s) => s.status === "playing").map((s) => s.seat));
  const { next, last } = after(order, playing, row.seat);
  const turn = last ? row.turn + 1 : row.turn;
  if (body.next_seat !== next) return json({ error: "The move must pass to the next player in order." }, 400);
  if (body.turn !== turn) return json({ error: `Expected the save of turn ${turn}.` }, 400);
  const read = await readSave(body.save);
  if (read.error) return json({ error: read.error }, 400);
  // A build with older rules than the game has been played under would play the turn differently.
  const rules = rulesOf(read.save);
  if (rules < (row.rules ?? 0)) return json({ error: NEEDS_UPDATE, code: "update" }, 426);
  let summary = null;
  if (read.save) {
    summary = summarize(read.save);
    let prev = null;
    try {
      prev = row.summary ? JSON.parse(row.summary) : null;
    } catch {}
    const problem = checkTurn(prev, summary, { seat: row.seat, world: last, playing, turn });
    if (problem) return json({ error: `The turn was refused: ${problem}`, code: "refused" }, 422);
  } else {
    return json({ error: "The turn was refused: the save is too large to check.", code: "refused" }, 413);
  }
  const guard = uploadId ?? secret();
  const save = saveStatements(env, row.game, read.bytes, guard);
  // One transaction: the row moves on only from the version the turn was built on, and the save's
  // rows are written only if this batch made that move.
  const [moved] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE games SET turn = ?, next_seat = ?, updated = ?, chunks = ?, version = version + 1, upload_id = ?, summary = ?, save_size = ?, rules = MAX(rules, ?)
       WHERE game = ? AND version = ? AND next_seat = ? AND status = 'active'`,
    ).bind(turn, next, now(), save.chunks, guard, summary ? JSON.stringify(summary) : null, read.size, rules, row.game, row.version, row.seat),
    ...save.parts,
  ]);
  if (moved.meta.changes !== 1) return json({ error: "Another copy of this move reached the server first. Open the game again from Online games.", code: "stale" }, 409);
  if (next !== row.seat) tell(row.game, next);
  return json({ ok: true, version: row.version + 1 });
}

// A seat leaves the table (resign), or is handed to the computer after missing the deadline (skip):
// its people play on under the computer, and the move passes on if it was theirs.
async function leave(env, row, leaving, reason, tell = () => {}) {
  const seats = await seatsOf(env, row.game);
  const order = orderOf(row, seats);
  const playing = new Set(seats.filter((s) => s.status === "playing").map((s) => s.seat));
  let { next_seat: nextSeat } = row;
  const wasLast = after(order, playing, leaving).last;
  playing.delete(leaving);
  if (row.next_seat === leaving) {
    if (playing.size === 0) nextSeat = leaving;
    else if (wasLast) {
      // The world's turn is still to run: the new last seat of the round runs it (its own units
      // have already moved this turn).
      const live = order.filter((s) => playing.has(s));
      nextSeat = live[live.length - 1];
    } else nextSeat = after(order, new Set([...playing, leaving]), leaving).next;
  }
  const guard = secret();
  const [moved] = await env.DB.batch([
    env.DB.prepare("UPDATE games SET next_seat = ?, version = version + 1, upload_id = ?, updated = ?, status = ? WHERE game = ? AND version = ? AND status = 'active'").bind(
      nextSeat,
      guard,
      now(),
      playing.size === 0 ? "deleted" : "active",
      row.game,
      row.version,
    ),
    env.DB.prepare("UPDATE game_seats SET status = ? WHERE game = ? AND seat = ? AND EXISTS (SELECT 1 FROM games WHERE game = ? AND upload_id = ?)").bind(
      reason,
      row.game,
      leaving,
      row.game,
      guard,
    ),
  ]);
  if (moved.meta.changes !== 1) return json({ error: "The game moved on meanwhile; please look again.", code: "stale" }, 409);
  if (playing.size > 0 && nextSeat !== row.next_seat) tell(row.game, nextSeat);
  return json({ ok: true, version: row.version + 1, next_seat: nextSeat });
}

export async function resign(env, body, ip, tell) {
  if (!(await allow(env, `action:${ip}`, LIMITS.RATE.action))) return tooMany();
  const row = await seatOf(env, body);
  if (!row || row.game_status !== "active") return json({ error: "No such game, or not your invitation." }, 404);
  if (row.seat_status !== "playing") return json({ error: "You have already left this game." }, 409);
  if (body.base_version !== undefined && body.base_version !== row.version) return json({ error: "The game moved on meanwhile; please look again.", code: "stale" }, 409);
  return leave(env, row, row.seat, "resigned", tell);
}

export async function skip(env, body, ip, tell) {
  if (!(await allow(env, `action:${ip}`, LIMITS.RATE.action))) return tooMany();
  const row = await seatOf(env, body);
  if (!row || row.game_status !== "active") return json({ error: "No such game, or not your invitation." }, 404);
  if (row.seat_status !== "playing" || row.next_seat === row.seat) return json({ error: "Only another player still in the game may do that." }, 403);
  if (Date.now() <= deadline(row)) return json({ error: "They still have time to move.", deadline: new Date(deadline(row)).toISOString() }, 409);
  if (body.base_version !== undefined && body.base_version !== row.version) return json({ error: "The game moved on meanwhile; please look again.", code: "stale" }, 409);
  return leave(env, row, row.next_seat, "computer", tell);
}

export async function deleteGame(env, body, ip) {
  if (!(await allow(env, `action:${ip}`, LIMITS.RATE.action))) return tooMany();
  const row = await seatOf(env, body);
  if (!row || row.game_status === "deleted") return json({ error: "No such game, or not your invitation." }, 404);
  if (row.seat !== row.host_seat) return json({ error: "Only the player who started the game may delete it." }, 403);
  await env.DB.batch([
    env.DB.prepare("UPDATE games SET status = 'deleted', version = version + 1, updated = ?, summary = NULL WHERE game = ?").bind(now(), row.game),
    env.DB.prepare("DELETE FROM game_saves WHERE game = ?").bind(row.game),
  ]);
  return json({ ok: true });
}

export async function pushSeat(env, body, ip) {
  if (!(await allow(env, `action:${ip}`, LIMITS.RATE.action))) return tooMany();
  const row = await seatOf(env, body);
  if (!row || row.game_status !== "active") return json({ error: "No such game, or not your invitation." }, 404);
  return register(env, row, body);
}

// The daily clean-up: games nobody has moved in for EXPIRE_DAYS, deleted games after a week (so
// their players see why), and old rate-limit windows.
export async function cleanUp(env, at = Date.now()) {
  const stale = new Date(at - LIMITS.EXPIRE_DAYS * 86400_000).toISOString();
  const gone = new Date(at - 7 * 86400_000).toISOString();
  const pick = "SELECT game FROM games WHERE (status = 'active' AND updated < ?1) OR (status = 'deleted' AND updated < ?2)";
  const results = await env.DB.batch([
    env.DB.prepare(`DELETE FROM game_saves WHERE game IN (${pick})`).bind(stale, gone),
    env.DB.prepare(`DELETE FROM game_seats WHERE game IN (${pick})`).bind(stale, gone),
    env.DB.prepare(`DELETE FROM push_subs WHERE game IN (${pick})`).bind(stale, gone),
    env.DB.prepare("DELETE FROM games WHERE (status = 'active' AND updated < ?1) OR (status = 'deleted' AND updated < ?2)").bind(stale, gone),
    env.DB.prepare("DELETE FROM rate_limits WHERE window < ?").bind(Math.floor(at / 3600_000) - 2),
  ]);
  return { games: results[3].meta.changes };
}
