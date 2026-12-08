// "Your move" notifications by web push (RFC 8030), with VAPID (RFC 8292) to say who sends them.
//
//   POST /api/push/key   {}                                 -> {key}  (the server's public key)
//   POST /api/game/push  {game, token, endpoint, remove?}   -> {ok}
//
// A push carries no message: the browser's service worker (web/sw.js) shows "It is your move"
// when one arrives, so nothing about the game passes through the push service. The signing key
// is made on first use and kept in D1 (migration 0005), so there is no secret to configure.

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

// The browsers' push services; an endpoint anywhere else is refused (the server posts to it).
const SERVICES = ["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];
export const MAX_PER_SEAT = 5;

export const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function pushService(endpoint) {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && SERVICES.some((s) => url.hostname === s || url.hostname.endsWith("." + s));
  } catch {
    return false;
  }
}

async function keyPair(env) {
  let row = await env.DB.prepare("SELECT public_key, private_jwk FROM push_key WHERE id = 1").first();
  if (!row) {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pub = b64url(await crypto.subtle.exportKey("raw", pair.publicKey));
    const jwk = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
    // Two first uses at once: whichever lands first is the key.
    await env.DB.prepare("INSERT OR IGNORE INTO push_key (id, public_key, private_jwk) VALUES (1, ?, ?)").bind(pub, jwk).run();
    row = await env.DB.prepare("SELECT public_key, private_jwk FROM push_key WHERE id = 1").first();
  }
  return row;
}

export async function publicKey(env) {
  return json({ key: (await keyPair(env)).public_key });
}

// A VAPID token for one push service, good for twelve hours.
export async function vapid(env, endpoint, contact) {
  const { public_key, private_jwk } = await keyPair(env);
  const key = await crypto.subtle.importKey("jwk", JSON.parse(private_jwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const body = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(body));
  return `vapid t=${body}.${b64url(sig)}, k=${public_key}`;
}

// Register (or, with remove, forget) a browser for a seat; `row` is the seat, already checked.
export async function register(env, row, body) {
  if (!pushService(body.endpoint)) return json({ error: "That is not a browser's push address." }, 400);
  if (body.remove) {
    await env.DB.prepare("DELETE FROM push_subs WHERE game = ? AND seat = ? AND endpoint = ?").bind(row.game, row.seat, body.endpoint).run();
    return json({ ok: true });
  }
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO push_subs (game, seat, endpoint, created) VALUES (?, ?, ?, ?)").bind(row.game, row.seat, body.endpoint, new Date().toISOString()),
    // A seat keeps its newest few browsers.
    env.DB.prepare(
      `DELETE FROM push_subs WHERE game = ?1 AND seat = ?2 AND endpoint NOT IN
         (SELECT endpoint FROM push_subs WHERE game = ?1 AND seat = ?2 ORDER BY created DESC LIMIT ${MAX_PER_SEAT})`,
    ).bind(row.game, row.seat),
  ]);
  return json({ ok: true });
}

// Tell the browsers registered for `seat` that it is their move. Never throws: a notification
// that does not arrive must not fail the turn that sent it.
export async function notify(env, game, seat, contact) {
  try {
    const { results } = await env.DB.prepare("SELECT endpoint FROM push_subs WHERE game = ? AND seat = ?").bind(game, seat).all();
    await Promise.all(results.map(async ({ endpoint }) => {
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { authorization: await vapid(env, endpoint, contact), ttl: String(7 * 86400), urgency: "normal", topic: `move-${game}`.slice(0, 32) },
        });
        // The browser has gone (unsubscribed, or the app removed): forget it.
        if (res.status === 404 || res.status === 410) await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(endpoint).run();
      } catch {}
    }));
  } catch (error) {
    console.error("push", error);
  }
}
