# Online play: how the server keeps a game honest

Online games are played like correspondence chess (play by e-mail, as in Civilization III): the
server keeps the latest save of each game and accepts the next turn from the seat whose move it is.
Code: `worker/online.js` (the rules), `worker/index.js` (routes), `web/index.html` (the page's side),
`src/online.rs` and `src/savegame.rs` (the game's side). Schema: `migrations/0002_online_games.sql`
and `migrations/0003_online_play_fixes.sql`.

## Turns
- Every game has a **version**, raised by one with every accepted turn. The page remembers the
  version it fetched and sends it with the turn (`base_version`); a turn built on any other version is
  refused (409, `code: "stale"`). The check and the write are one D1 batch (a transaction): the
  `UPDATE games ... WHERE version = ?` and the save chunks, which are only replaced when that update
  took effect (guarded by the upload's own `upload_id`). Two copies of a turn at once: one wins, the
  other gets 409, and the stored save is the winner's.
- A turn carries an `upload_id`; sending the same one again (the answer was lost) is answered
  `ok, repeated` without counting twice.
- Only the seat whose move it is may send (409 `not_your_move`); it must pass the move to the next
  seat still playing (400) and carry the exact turn number (400): the same turn, or the next one when
  the last human of the round has run the world's turn.
- The page treats every answer but a 2xx without an error as a failure: it never says "Turn sent"
  unless the server took the turn. A turn that failed for the line or the server (network, 5xx, 429)
  is kept on the device with **Try again**; a refused one says to open the game again.
- **Continue** never plays an online game: the online automatic save is kept apart
  (`autosave-online.json`), and an online save from a file or an older automatic save is refused
  with "open it from Online games". Only a copy just fetched from the server (`Online::fresh`, set
  by the page) can be played.

## Chance
An online game has a random seed (`GameState::rng_seed`, Civilization III's "preserve random seed").
Each roll of the dice is drawn from the seed, the turn and what the roll is for (the attacker and
defender, where, how hurt, their ranks), so fetching the game again and making the same attack gives
the same result. Games on one computer keep the seed at 0 and roll as before.

## Leaving
- **Resign**: the computer plays your people from then on (your seat becomes `computer`).
- **Hand to the computer** (skip): once a player is past their deadline (`turn_hours`, 72 by
  default, 12 to 336), anyone still playing may hand that seat to the computer.
- When the seat that leaves was the last of the round, the new last seat runs the world's turn.
- **Delete** (the host only) ends the game for everyone. Nobody left playing: the game ends.
- Clean-up (daily cron, `17 9 * * *` UTC): games idle 30 days and deleted games after 7 days are
  removed (with their push addresses); old rate-limit counters are pruned.

## "Your move" notifications
In the browser, **🔔 Tell me when it is my move** (under Online games) subscribes this browser to
web push and registers it for every game it sits at (`/api/game/push`). When the move passes to a
seat (a turn, a resignation or a skip), the server posts an empty push to that seat's browsers,
signed with VAPID (worker/push.js); the service worker shows "It is your move". The push carries
nothing about the game. The signing key is made on first use and kept in D1 (`push_key`), so
there is nothing to configure; endpoints are accepted only at the browsers' push services, and a
push service's 404/410 forgets that browser. On iPhone and iPad, web push works only once the game
is added to the Home Screen. The desktop app has no notifications yet: its Online games list shows
whose move it is.

## Limits
16 MB request body (gzipped save), 96 MB unzipped, 1 MB chunks, 2 to 8 seats, 5000 active games.
Per hour: 10 games created per address, 120 turns per seat, 240 fetches and 30 resign / skip /
delete per address. `Origin: null` and other foreign origins get 403.

## Light checks (not full rules)
The server reads a summary of the save before and after a turn (`summarize`, `checkTurn`) and
refuses (422 `refused`) the impossible:
- the turn number, and who is human, must match the game;
- a people's treasury may grow by at most 1500 gold in a turn (+300 per city on the world's turn);
- at most 10 technologies (12 on the world's turn) and 10 new units (+2 per city and the units of
  events on the world's turn) per people;
- during a player's own move, other peoples may not found or trade cities, may gain at most a few
  units, and their units may only vanish within 10 tiles of the mover's units or cities (a battle);
  cities may only change hands to the mover, near the mover's forces;
- saves too large to read in full (over 24 MB unzipped) are only checked for growth.

The bounds are lenient on purpose: a false refusal would stop a game.

### What full rules would need
The save is the whole world, so these checks cannot catch a player who edits within the bounds (a
little extra gold, a unit moved a bit too far), and every player can read the whole save, fog and all.
A server that enforces the rules would:
1. run the game's rules itself (the Rust core built for Workers as WebAssembly, or a small service),
2. take **orders** instead of saves (move, attack, build, research, diplomacy), check each against
   the stored state and apply it with the seeded dice, and run the world's turn itself,
3. hand each player only what their people can see (a per-seat view), so the hidden map stays hidden,
4. keep the log of orders, which also gives replays and lets a disputed game be checked.

## Versions

Players can be on different builds of the game: the website updates on every merge, an installed
web app keeps its build until its tabs are closed, and a desktop download stays as it was. Two
checks keep one game from mixing two sets of rules or losing data:

- **The save format** is checked by every build when it loads a game: a save holding a field this
  build does not know (written by a newer build) is refused with a message to update the game,
  instead of being loaded with that data dropped.
- **The rules** are a number, `RULES` in `src/savegame.rs`, written into every save. The server
  remembers the highest a game has seen (`games.rules`, migration 0004) and refuses a turn from a
  build with lower rules (426, code `update`); a build refuses to load a game with higher rules.

**Bump `RULES` whenever two builds would play the same turn differently** (a rule, a unit's
numbers, the computer players' choices) **or when a save field is removed.** A new save field needs
no bump.
