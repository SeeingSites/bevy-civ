-- Online play fixes: versioned turns, seat status (resign / computer takeover), turn deadlines,
-- per-seat names, a summary of the last save for light checks, rate limits and expiry.
-- Apply with: npx wrangler d1 migrations apply bevy-civ-players --remote
--
-- Games created before this migration keep working: they start at version 0, every seat playing,
-- their order of play taken from their seats, and no summary (the first upload sets one).

-- Every accepted change (a turn, a resignation, a skip) adds one; an upload names the version it
-- was built on, and anything else is refused.
ALTER TABLE games ADD COLUMN version     INTEGER NOT NULL DEFAULT 0;
-- The upload that made the current version (so a retry of the same upload is answered, not refused).
ALTER TABLE games ADD COLUMN upload_id   TEXT;
-- The seat that created the game: it may delete it.
ALTER TABLE games ADD COLUMN host_seat   INTEGER NOT NULL DEFAULT 0;
-- The humans' order of play, as a JSON array of seats (all seats, playing or not).
ALTER TABLE games ADD COLUMN seat_order  TEXT;
-- active | deleted
ALTER TABLE games ADD COLUMN status      TEXT NOT NULL DEFAULT 'active';
-- Hours a player has for their move before the others may hand their people to the computer.
ALTER TABLE games ADD COLUMN turn_hours  INTEGER NOT NULL DEFAULT 72;
-- Small JSON summary of the stored save (turn, gold, units and cities by people) for the checks.
ALTER TABLE games ADD COLUMN summary     TEXT;
-- Size of the stored save once unzipped, in bytes (a save may grow only so fast).
ALTER TABLE games ADD COLUMN save_size   INTEGER NOT NULL DEFAULT 0;

-- playing | resigned | computer (taken over after missing a turn)
ALTER TABLE game_seats ADD COLUMN status TEXT NOT NULL DEFAULT 'playing';
-- The people this seat leads, so each player sees their own game's name.
ALTER TABLE game_seats ADD COLUMN name   TEXT;

CREATE INDEX IF NOT EXISTS games_updated ON games(status, updated);

-- Fixed-window request counters (key = action and caller), cleared by the daily clean-up.
CREATE TABLE IF NOT EXISTS rate_limits (
  key     TEXT PRIMARY KEY,
  window  INTEGER NOT NULL,
  count   INTEGER NOT NULL
);
