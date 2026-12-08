// The online games API against a local D1 (Miniflare): run with `npm test`.
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { after, checkTurn, summarize } from "../online.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
let mf;
let db;
// Requests the Worker sends out (web pushes), and how the push service answers them.
let outbound = [];
let pushStatus = 201;

async function migrate() {
  for (const file of readdirSync(`${root}/migrations`).sort()) {
    const sql = readFileSync(`${root}/migrations/${file}`, "utf8")
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    for (const statement of sql.split(";").map((s) => s.trim()).filter(Boolean)) await db.prepare(statement).run();
  }
}

beforeEach(async () => {
  await mf?.dispose();
  mf = new Miniflare({
    modules: true,
    scriptPath: `${root}/worker/index.js`,
    modulesRules: [{ type: "ESModule", include: ["**/*.js"] }],
    // The newest date this Miniflare's runtime knows; the Worker uses nothing newer.
    compatibilityDate: "2026-08-01",
    d1Databases: ["DB"],
    outboundService: async (request) => {
      outbound.push({ url: request.url, headers: Object.fromEntries(request.headers) });
      return new Response(null, { status: pushStatus });
    },
  });
  outbound = [];
  pushStatus = 201;
  db = await mf.getD1Database("DB");
  await migrate();
});
afterAll(() => mf?.dispose());

// A small save in the game's canonical numbering: Rome (0) and Persia (1) are human, Egypt (2) not.
function save({ turn = 1, humans = [0, 1], gold = { 0: 50, 1: 50, 2: 50 }, units, cities, techs = {} } = {}) {
  const unit = (owner, unit_type, x, y) => ({ unit: { owner, unit_type, position: { x, y } }, home: null, goto: null, automated: false });
  return {
    version: 1,
    state: { turn, gold: gold[0], events: [] },
    tech: { researched: Array(techs[0] ?? 2).fill("Pottery") },
    civs: {
      players: [0, 1, 2].map((id) => ({ id, name: ["Rome", "Persia", "Egypt"][id], gold: gold[id], is_human: humans.includes(id), tech: { researched: Array(techs[id] ?? 2).fill("Pottery") } })),
    },
    units: (units ?? [[0, "Settler", 0, 0], [0, "Warrior", 1, 0], [1, "Settler", 20, 0], [1, "Warrior", 21, 0], [2, "Settler", 40, 0], [2, "Warrior", 41, 0]]).map((u) => unit(...u)),
    cities: (cities ?? [[0, "Rome", 0, 1], [1, "Persepolis", 20, 1], [2, "Memphis", 40, 1]]).map(([owner, name, x, y]) => ({ city: { owner, name, position: { x, y } }, buildings: [] })),
    online: { game: "", token: "", seat: 0, order: [0, 1], next: 1, active: false },
  };
}
const pack = (s) => gzipSync(Buffer.from(JSON.stringify(s))).toString("base64");

async function call(path, body, headers = {}) {
  const res = await mf.dispatchFetch(`http://localhost/api/game/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.9", ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, ...data };
}

async function newGame() {
  const made = await call("create", { seats: [0, 1], next_seat: 1, turn: 1, title: "Rome", save: pack(save()) });
  expect(made.status).toBe(200);
  return { game: made.game, host: made.tokens[0], guest: made.tokens[1], version: made.version };
}

const storedGold = async (game, token, id = 0) => {
  const got = await call("fetch", { game, token });
  const s = JSON.parse((await import("node:zlib")).gunzipSync(Buffer.from(got.save, "base64")).toString());
  return id === 0 ? s.state.gold : s.civs.players.find((c) => c.id === id).gold;
};

describe("versions and order of play", () => {
  it("creates a game at version 1, the guest to move", async () => {
    const g = await newGame();
    expect(g.version).toBe(1);
    const state = await call("state", { game: g.game, token: g.guest });
    expect(state).toMatchObject({ your_move: true, version: 1, turn: 1, order: [0, 1], playing: [0, 1] });
    expect(state.seats.map((s) => s.name)).toEqual(["Rome", "Persia"]);
    const host = await call("state", { game: g.game, token: g.host });
    expect(host).toMatchObject({ your_move: false, host: true });
  });

  it("refuses a turn from a build with older rules than the game has been played under", async () => {
    const withRules = (r, opts) => Object.assign(save(opts), { rules: r });
    const made = await call("create", { seats: [0, 1], next_seat: 1, turn: 1, title: "Rome", save: pack(withRules(2)) });
    expect(made.status).toBe(200);
    const [host, guest] = [made.tokens[0], made.tokens[1]];
    // The guest's build is older: refused, with a code the game turns into "update".
    const older = await call("turn", { game: made.game, token: guest, base_version: 1, turn: 2, next_seat: 0, save: pack(withRules(1, { turn: 2 })) });
    expect(older).toMatchObject({ status: 426, code: "update" });
    // Same rules: fine. A newer build raises the game's rules for everyone after it.
    expect(await call("turn", { game: made.game, token: guest, base_version: 1, turn: 2, next_seat: 0, save: pack(withRules(2, { turn: 2 })) })).toMatchObject({ status: 200, version: 2 });
    expect(await call("turn", { game: made.game, token: host, base_version: 2, turn: 2, next_seat: 1, save: pack(withRules(3, { turn: 2 })) })).toMatchObject({ status: 200, version: 3 });
    expect((await call("state", { game: made.game, token: guest })).rules).toBe(3);
    expect(await call("turn", { game: made.game, token: guest, base_version: 3, turn: 3, next_seat: 0, save: pack(withRules(2, { turn: 3 })) })).toMatchObject({ status: 426 });
    // Saves from before rules were recorded count as 0.
    const plain = await newGame();
    expect((await call("state", { game: plain.game, token: plain.host })).rules).toBe(0);
  });

  it("refuses a turn built on an older version (the Continue rollback)", async () => {
    const g = await newGame();
    // The guest (last of the round) sends turn 2.
    const t2 = await call("turn", { game: g.game, token: g.guest, base_version: 1, turn: 2, next_seat: 0, save: pack(save({ turn: 2 })) });
    expect(t2).toMatchObject({ status: 200, ok: true, version: 2 });
    // The host moves on turn 2.
    const h2 = await call("turn", { game: g.game, token: g.host, base_version: 2, turn: 2, next_seat: 1, save: pack(save({ turn: 2, gold: { 0: 99, 1: 50, 2: 50 } })) });
    expect(h2).toMatchObject({ status: 200, version: 3 });
    // The guest plays on from their stale copy (version 2): refused, and the host's move stays.
    const stale = await call("turn", { game: g.game, token: g.guest, base_version: 2, turn: 3, next_seat: 0, save: pack(save({ turn: 3 })) });
    expect(stale).toMatchObject({ status: 409, code: "stale" });
    expect(await storedGold(g.game, g.host)).toBe(99);
    // A turn with no base version at all (an old page) is refused too.
    const old = await call("turn", { game: g.game, token: g.guest, turn: 3, next_seat: 0, save: pack(save({ turn: 3 })) });
    expect(old.status).toBe(409);
  });

  it("stores exactly the save of the upload that won a race", async () => {
    const g = await newGame();
    const uploads = Array.from({ length: 8 }, (_, i) =>
      call("turn", { game: g.game, token: g.guest, base_version: 1, upload_id: `race-${i}`, turn: 2, next_seat: 0, save: pack(save({ turn: 2, gold: { 0: 50, 1: 1000 + i, 2: 50 } })) }),
    );
    const results = await Promise.all(uploads);
    const won = results.map((r, i) => [r, i]).filter(([r]) => r.status === 200 && r.ok);
    expect(won).toHaveLength(1);
    for (const r of results.filter((r) => !(r.status === 200 && r.ok))) expect(r.status).toBe(409);
    expect(await storedGold(g.game, g.host, 1)).toBe(1000 + won[0][1]);
    const state = await call("state", { game: g.game, token: g.host });
    expect(state).toMatchObject({ version: 2, turn: 2, your_move: true });
  });

  it("keeps a losing upload's save out even when both read the same version first", async () => {
    const g = await newGame();
    const { uploadTurn } = await import("../online.js");
    // Hold every turn's write until all have read the game: both are built on version 1.
    const n = 4;
    let waiting = [];
    const DB = {
      prepare: (...a) => db.prepare(...a),
      batch: async (statements) => {
        if (statements.length > 1) {
          await new Promise((resolve) => {
            waiting.push(resolve);
            if (waiting.length === n) waiting.forEach((r) => r());
          });
        }
        return db.batch(statements);
      },
    };
    const results = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        uploadTurn({ DB }, { game: g.game, token: g.guest, base_version: 1, upload_id: `held-${i}`, turn: 2, next_seat: 0, save: pack(save({ turn: 2, gold: { 0: 50, 1: 1200 + i, 2: 50 } })) }, "test").then(async (r) => ({ status: r.status, ...(await r.json()) })),
      ),
    );
    const won = results.map((r, i) => [r, i]).filter(([r]) => r.ok);
    expect(won).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => r.status === 409)).toBe(true);
    expect(await storedGold(g.game, g.host, 1)).toBe(1200 + won[0][1]);
  });

  it("answers a retry of an upload that already landed", async () => {
    const g = await newGame();
    const body = { game: g.game, token: g.guest, base_version: 1, upload_id: "same-upload", turn: 2, next_seat: 0, save: pack(save({ turn: 2 })) };
    expect((await call("turn", body)).status).toBe(200);
    expect(await call("turn", body)).toMatchObject({ status: 200, ok: true, repeated: true, version: 2 });
  });

  it("holds to the order of play and the turn number", async () => {
    const g = await newGame();
    const base = { game: g.game, base_version: 1, save: pack(save({ turn: 2 })) };
    expect(await call("turn", { ...base, token: g.host, turn: 1, next_seat: 1 })).toMatchObject({ status: 409, code: "not_your_move" });
    expect((await call("turn", { ...base, token: g.guest, turn: 199, next_seat: 0 })).status).toBe(400);
    expect((await call("turn", { ...base, token: g.guest, turn: 1, next_seat: 0 })).status).toBe(400);
    expect((await call("turn", { ...base, token: g.guest, turn: 2, next_seat: 1 })).status).toBe(400);
    expect((await call("turn", { ...base, token: g.guest, turn: 2, next_seat: 0, save: pack(save({ turn: 7 })) })).status).toBe(422);
  });

  it("works out the next seat and the end of the round", () => {
    expect(after([0, 1, 2], new Set([0, 1, 2]), 1)).toEqual({ next: 2, last: false });
    expect(after([0, 1, 2], new Set([0, 1, 2]), 2)).toEqual({ next: 0, last: true });
    expect(after([0, 1, 2], new Set([0, 1]), 1)).toEqual({ next: 0, last: true });
  });
});

describe("light checks against impossible turns", () => {
  const prev = summarize(save());
  const ctx = { seat: 1, world: false, playing: new Set([0, 1]), turn: 1 };
  it("lets an ordinary turn through", () => {
    const next = summarize(save({ units: [[0, "Settler", 0, 0], [0, "Warrior", 1, 0], [1, "Settler", 22, 0], [1, "Warrior", 23, 0], [2, "Settler", 40, 0], [2, "Warrior", 41, 0]] }));
    expect(checkTurn(prev, next, ctx)).toBeNull();
  });
  it("refuses a treasury that leaps", () => {
    expect(checkTurn(prev, summarize(save({ gold: { 0: 50, 1: 99999, 2: 50 } })), ctx)).toMatch(/treasury/);
  });
  it("refuses another people's unit vanishing far from the mover", () => {
    const next = summarize(save({ units: [[0, "Settler", 0, 0], [0, "Warrior", 1, 0], [1, "Settler", 20, 0], [1, "Warrior", 21, 0], [2, "Warrior", 41, 0]] }));
    expect(checkTurn(prev, next, ctx)).toMatch(/vanished/);
  });
  it("allows a unit lost in battle next to the mover's troops", () => {
    const near = summarize(save({ units: [[0, "Settler", 0, 0], [0, "Warrior", 1, 0], [1, "Settler", 20, 0], [1, "Warrior", 39, 0], [2, "Settler", 40, 0]] }));
    const before = summarize(save({ units: [[0, "Settler", 0, 0], [0, "Warrior", 1, 0], [1, "Settler", 20, 0], [1, "Warrior", 39, 0], [2, "Settler", 40, 0], [2, "Warrior", 41, 0]] }));
    expect(checkTurn(before, near, ctx)).toBeNull();
  });
  it("refuses a swarm of new units, and a world of new technologies", () => {
    const many = save();
    for (let i = 0; i < 30; i++) many.units.push({ unit: { owner: 1, unit_type: "Tank", position: { x: 20, y: i } } });
    expect(checkTurn(prev, summarize(many), ctx)).toMatch(/units/);
    expect(checkTurn(prev, summarize(save({ techs: { 1: 60 } })), ctx)).toMatch(/technologies/);
  });
  it("refuses forgetting technologies, raiding another player's treasury, and new dice", () => {
    expect(checkTurn(prev, summarize(save({ techs: { 0: 1 } })), ctx)).toMatch(/forgot/);
    const rich = summarize(save({ gold: { 0: 1000, 1: 50, 2: 50 } }));
    expect(checkTurn(rich, summarize(save({ gold: { 0: 0, 1: 1050, 2: 50 } })), ctx)).toMatch(/treasury fell/);
    expect(checkTurn(rich, summarize(save({ gold: { 0: 700, 1: 350, 2: 50 } })), ctx)).toBeNull();
    const reseeded = save();
    reseeded.state.rng_seed = 12345;
    expect(checkTurn(prev, summarize(reseeded), ctx)).toMatch(/dice/);
  });
  it("refuses a save that changes who is human", () => {
    expect(checkTurn(prev, summarize(save({ humans: [1] })), ctx)).toMatch(/who plays/);
  });
  it("rejects the cheats over the API too", async () => {
    const g = await newGame();
    const cheat = await call("turn", { game: g.game, token: g.guest, base_version: 1, turn: 2, next_seat: 0, save: pack(save({ turn: 2, gold: { 0: 50, 1: 99999, 2: 50 } })) });
    expect(cheat).toMatchObject({ status: 422, code: "refused" });
    expect(await call("state", { game: g.game, token: g.guest })).toMatchObject({ version: 1, your_move: true });
  });
});

describe("leaving, deadlines and deleting", () => {
  it("lets a player resign: their people pass to the computer and the move passes on", async () => {
    const g = await newGame();
    const r = await call("resign", { game: g.game, token: g.guest, base_version: 1 });
    // The guest was last of the round: the host, now the only one, runs the world's turn.
    expect(r).toMatchObject({ status: 200, version: 2, next_seat: 0 });
    const f = await call("fetch", { game: g.game, token: g.host });
    expect(f).toMatchObject({ computer: [1], playing: [0], your_move: true });
    const up = await call("turn", { game: g.game, token: g.guest, base_version: 2, turn: 2, next_seat: 0, save: pack(save({ turn: 2 })) });
    expect(up.status).toBe(409);
    const host = await call("turn", { game: g.game, token: g.host, base_version: 2, turn: 2, next_seat: 0, save: pack(save({ turn: 2, humans: [0] })) });
    expect(host).toMatchObject({ status: 200, version: 3 });
  });

  it("hands a player who missed the deadline to the computer, not before", async () => {
    const g = await newGame();
    expect((await call("skip", { game: g.game, token: g.host })).status).toBe(409);
    expect((await call("skip", { game: g.game, token: g.guest })).status).toBe(403);
    await db.prepare("UPDATE games SET updated = ? WHERE game = ?").bind(new Date(Date.now() - 100 * 3600_000).toISOString(), g.game).run();
    expect(await call("state", { game: g.game, token: g.host })).toMatchObject({ can_skip: true });
    expect(await call("skip", { game: g.game, token: g.host })).toMatchObject({ status: 200, next_seat: 0 });
    expect(await call("state", { game: g.game, token: g.guest })).toMatchObject({ your_status: "computer", your_move: false });
  });

  it("lets only the host delete the game", async () => {
    const g = await newGame();
    expect((await call("delete", { game: g.game, token: g.guest })).status).toBe(403);
    expect((await call("delete", { game: g.game, token: g.host })).status).toBe(200);
    expect((await call("state", { game: g.game, token: g.guest })).status).toBe(404);
    const left = await db.prepare("SELECT COUNT(*) AS n FROM game_saves WHERE game = ?").bind(g.game).first();
    expect(left.n).toBe(0);
  });

  it("clears out abandoned games", async () => {
    const g = await newGame();
    await db.prepare("UPDATE games SET updated = ? WHERE game = ?").bind(new Date(Date.now() - 40 * 86400_000).toISOString(), g.game).run();
    const { cleanUp } = await import("../online.js");
    const r = await cleanUp({ DB: db });
    expect(r.games).toBe(1);
    expect((await call("state", { game: g.game, token: g.host })).status).toBe(404);
  });
});

describe("the edges", () => {
  it("refuses other sites and opaque origins without crashing", async () => {
    expect((await call("state", { game: "x", token: "y" }, { origin: "null" })).status).toBe(403);
    expect((await call("state", { game: "x", token: "y" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await call("state", { game: "x", token: "y" }, { origin: "http://localhost" })).status).toBe(404);
  });

  it("refuses what is not a save", async () => {
    expect((await call("create", { seats: [0, 1], next_seat: 1, turn: 1, save: "notbase64!" })).status).toBe(400);
    expect((await call("create", { seats: [0, 1], next_seat: 1, turn: 1, save: Buffer.from("plain text, not gzip").toString("base64") })).status).toBe(400);
    expect((await call("create", { seats: [0, 1], next_seat: 1, turn: 1, save: pack({ hello: 1 }) })).status).toBe(400);
    expect((await call("create", { seats: [0, 1], next_seat: 0, turn: 1, save: pack(save()) })).status).toBe(400);
  });

  it("limits how many games one address creates in an hour", async () => {
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await call("create", { seats: [0, 1], next_seat: 1, turn: 1, save: pack(save()) }, { "cf-connecting-ip": "198.51.100.7" })).status);
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe("your move notifications", () => {
  const FCM = "https://fcm.googleapis.com/fcm/send/abc123";
  const settle = async (n) => {
    for (let i = 0; i < 100 && outbound.length < n; i++) await new Promise((r) => setTimeout(r, 20));
  };
  const key = async () => {
    const res = await mf.dispatchFetch("http://localhost/api/push/key", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    return (await res.json()).key;
  };

  it("pushes to the next player's browser when a turn passes to them, signed with the server's key", async () => {
    const { createPublicKey, verify } = await import("node:crypto");
    const g = await newGame();
    expect((await call("push", { game: g.game, token: g.host, endpoint: FCM })).ok).toBe(true);
    const up = await call("turn", { game: g.game, token: g.guest, base_version: 1, upload_id: "u1", turn: 2, next_seat: 0, save: pack(save({ turn: 2 })) });
    expect(up.ok).toBe(true);
    await settle(1);
    expect(outbound.map((o) => o.url)).toEqual([FCM]);
    const auth = outbound[0].headers.authorization;
    const [, jwt, k] = auth.match(/^vapid t=([^,]+), k=(.+)$/);
    const pub = await key();
    expect(k).toBe(pub);
    const raw = Buffer.from(pub, "base64url");
    const publicKey = createPublicKey({ key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") }, format: "jwk" });
    const [h, p, sig] = jwt.split(".");
    expect(verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"))).toBe(true);
    const claims = JSON.parse(Buffer.from(p, "base64url").toString());
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    expect(claims.sub).toBe("http://localhost");
    expect(claims.exp).toBeGreaterThan(Date.now() / 1000);
  });

  it("forgets a browser the push service says has gone, and refuses addresses that are not push services", async () => {
    const g = await newGame();
    expect((await call("push", { game: g.game, token: g.host, endpoint: "https://example.com/hook" })).status).toBe(400);
    expect((await call("push", { game: g.game, token: g.host, endpoint: "http://fcm.googleapis.com/x" })).status).toBe(400);
    expect((await call("push", { game: g.game, token: "nope", endpoint: FCM })).status).toBe(404);
    await call("push", { game: g.game, token: g.host, endpoint: FCM });
    pushStatus = 410;
    await call("turn", { game: g.game, token: g.guest, base_version: 1, upload_id: "u1", turn: 2, next_seat: 0, save: pack(save({ turn: 2 })) });
    await settle(1);
    for (let i = 0; i < 50; i++) {
      if (!(await db.prepare("SELECT COUNT(*) AS n FROM push_subs").first()).n) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect((await db.prepare("SELECT COUNT(*) AS n FROM push_subs").first()).n).toBe(0);
  });

  it("tells the player the move passes to when someone resigns, and keeps the key once made", async () => {
    const g = await newGame();
    await call("push", { game: g.game, token: g.host, endpoint: FCM });
    await call("push", { game: g.game, token: g.host, endpoint: FCM, remove: true });
    await call("push", { game: g.game, token: g.host, endpoint: FCM + "2" });
    expect((await call("resign", { game: g.game, token: g.guest })).ok).toBe(true);
    await settle(1);
    expect(outbound.map((o) => o.url)).toEqual([FCM + "2"]);
    expect(await key()).toBe(await key());
  });
});
