-- "Your move" notifications (web push): the server's signing key, made on first use, and the
-- browsers that asked to hear when a seat is to move.
-- Apply with: npx wrangler d1 migrations apply bevy-civ-players --remote

CREATE TABLE IF NOT EXISTS push_key (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  public_key  TEXT NOT NULL,
  private_jwk TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subs (
  game        TEXT NOT NULL,
  seat        INTEGER NOT NULL,
  endpoint    TEXT NOT NULL,
  created     TEXT NOT NULL,
  PRIMARY KEY (game, seat, endpoint)
);
