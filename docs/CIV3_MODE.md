# Civ III mode (experiment, off by default)

An A/B experiment: the same game with Civilization III (Conquests) rules switched in where this game
differs, to measure the balance next to the game's own rules. **Nothing changes unless an
environment variable is set**, and the browser build has no environment, so the web game is
untouched. Sources for each rule are cited in the code (civilization.fandom.com Civ3 pages and
teemo.dev's Civ III notes).

## Switches
| Variable | What it turns on |
| --- | --- |
| `BALANCE_CIV3_MODE=1` | Everything below marked "mode" (`unit::civ3_mode()`); the harness also sets the five A/B switches that follow |
| `BALANCE_CIV3_TRAITS=1` | Civ III city-centre trait yields: Industrious +1 shield at size 13+, Commercial +1 commerce at 7-12 and +2 at 13+; Scientific keeps its +1 science (`Character::city_bonus_sized`). Mode uses Commercial +2 at 7-12 and +3 at 13+ |
| `BALANCE_NO_MIL_SUPPORT=1` | Militaristic peoples lose the extra free unit per city |
| `BALANCE_CIV3_DOM=1` | Domination by 2/3 of the cities (at least 5) and 2/3 of the population, with no turn floor; the 10-turn hold stays |
| `BALANCE_CIV3_LONGBOW=1` | Longbowman cost 40 and a later technology (Engineering; Invention in mode) |
| `BALANCE_OWN_ROSTER=1` | City governors score a unique unit by its own stats |
| `BALANCE_CIV3_SPACE=1` | Spaceship parts scaled to Civ III's 3,200 shields (implied by mode) |

## What mode changes
- **Units** (`unit.rs`): Civ III attack/defence/moves/cost for land units whose values differ, Civ III
  ships and aircraft (range = operational range), unique units as Civ III rates them and Civ III's
  unique-unit bases (Hoplite for Spearman, Immortals for Swordsman, Chu-ko-nu for Knight); no Phalanx
  or generic Immortal (Spearman upgrades to Pikeman); unique units have no special abilities except
  the War Elephant's; Civ III bombard values; Longbowmen with Invention.
- **Traits** (`traits.rs`, `main.rs`): a Seafaring trait (ships +1 move, coastal +1 commerce, cheap
  Harbor), Industrious workers 50% faster, Commercial raises the optimal city number by 25%, cheap
  buildings by trait, Civ III's wonder-trait golden age rule, Civ III wonder traits, starting techs.
- **Victory** (`main.rs`, `culture.rs`): domination by 66% of land and population, won at once;
  culture 100,000 for a people (at least twice any rival) or 20,000 for one city, with culture
  doubling after 1,000 years on Civ III's calendar; at the turn limit the histograph (score averaged
  over the game) decides.
- **AI** (`ai.rs`, `government.rs`): attack odds from 50% (cautious) down to 26% (most warlike)
  instead of warlike leaders attacking at any odds; attackers with moves left fall back to the tile
  they came from; fighters never attack land units and use Civ III ranges; governments chosen by
  economy (Democracy, Republic, Communism, Monarchy), as Civ III's AI does.
- **Other**: Hills 1 food 1 shield; Factory needs Iron only; spaceship parts need no Factory; the Apollo
  Program is a small wonder (500 shields) every people may build; Civ III starts with a Worker beside
  the founded capital.

The game's tree is already Civilization III's (upstream added Warrior Code, Ceremonial Burial,
Feudalism, Invention and the rest), so this branch no longer adds technologies of its own.

## Harness
`src/balance_sim.rs` plays many headless AI-vs-AI games on random New World maps with the real turn
systems and writes per-game JSON and CSVs (every battle, per-civ stats every 5 turns). It is only
built with the `balance-sim` feature:

```bash
cargo run --release --features balance-sim -- --balance-sim <games> <turns> <out_dir> <first_index>
BALANCE_CIV3_MODE=1 BALANCE_SHUFFLE=1 BALANCE_SWEEP=1 cargo run --release --features balance-sim -- --balance-sim 20 400 out 0
```
More harness switches: `BALANCE_SHUFFLE` (random first people, shuffled seats), `BALANCE_SWEEP`
(2-8 peoples and every size in turn), `BALANCE_AGGRESSION=native`, `BALANCE_ROSTER=modern`,
`BALANCE_FACTIONS=<pack.json> BALANCE_MATCH=A,B` (1-v-1 between peoples defined in data, through the
`traits::define` / `unit::define_unit` hooks). `examples/combat_odds.rs` prints the exact combat odds
of every base matchup: `cargo run --release --example combat_odds > odds.csv`.
