//! The Civ III mode experiment's balance harness (built only with `--features balance-sim`; the
//! repo's own harness is `--balance`, src/balance.rs). Plays many headless AI-vs-AI games on random
//! maps under the real rules (same systems as `autoplay`), assigning each civilization a
//! "strategy" by overriding its AI `aggression` (the AI's single personality knob: research,
//! government, war declarations, siege margins all key off it; >0.6 is the warlike branch).
//!
//! `cargo run --release --features balance-sim -- --balance-sim <games> <turns> <out_dir> <first_game_index>`
//! Writes per game: `<out>/game_<i>.json` (summary) and `<out>/turns_<i>.csv` (per-civ every 5
//! turns) and `<out>/battles_<i>.csv` (every battle).

use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::time::Instant;

use bevy::ecs::system::RunSystemOnce;
use bevy::prelude::*;
use rand::seq::SliceRandom;
use rand::Rng;

use bevy_civ::ai::Civilizations;
use bevy_civ::barbarians::BARBARIANS;
use bevy_civ::building::{CityBuildings, WorldWonders};
use bevy_civ::city::City;
use bevy_civ::culture::CultureLedger;
use bevy_civ::terrain::HexTile;
use bevy_civ::unit::Unit;

use crate::scenario::{self, CivDef, NewGame};
use crate::{EndTurnNow, GameState, Observer};

const STRATEGIES: [(&str, Option<f32>); 4] = [("hawk", Some(0.9)), ("builder", Some(0.4)), ("dove", Some(0.1)), ("native", None)];

/// Writes one output file; an error is reported and ends the run with a failure.
fn save(path: String, data: impl AsRef<[u8]>) {
    if let Err(e) = std::fs::write(&path, data) {
        eprintln!("cannot write {path}: {e}");
        std::process::exit(1);
    }
}

pub fn run(games: u32, turns: u32, out: &str, first: u32) {
    bevy_civ::combat::LOG_BATTLES.store(true, std::sync::atomic::Ordering::Relaxed);
    // LOCAL CIV III MODE: one switch turns on every Civ III-faithful A/B switch as well.
    if bevy_civ::unit::switch("BALANCE_CIV3_MODE") {
        for k in ["BALANCE_CIV3_TRAITS", "BALANCE_NO_MIL_SUPPORT", "BALANCE_CIV3_DOM", "BALANCE_CIV3_LONGBOW", "BALANCE_OWN_ROSTER"] {
            std::env::set_var(k, "1");
        }
    }
    if let Err(e) = std::fs::create_dir_all(out) {
        eprintln!("cannot create {out}: {e}");
        std::process::exit(1);
    }
    if std::env::var_os("BALANCE_FACTIONS").is_some() && std::env::var("BALANCE_MATCH").map_or(true, |m| m.split(',').count() != 2) {
        eprintln!("BALANCE_FACTIONS needs BALANCE_MATCH=A,B naming two factions");
        std::process::exit(2);
    }
    for g in first..first + games {
        let started = Instant::now();
        play(g, turns, out);
        eprintln!("game {g} done in {:.0}s", started.elapsed().as_secs_f32());
    }
}

fn play(g: u32, turns: u32, out: &str) {
    let mut rng = rand::thread_rng();
    let catalog = scenario::catalog_with(|_| false);
    let mut template = catalog.into_iter().find(|s| s.id == "random").expect("random scenario");
    template.civs.retain(|c| !c.optional);
    // LOCAL (modern nations): BALANCE_ROSTER=modern plays only the Modern Nations pack's peoples
    // (assets/expansions/modern.json); =mixed adds them to the eight. Their Earth homes are dropped
    // (the New World picks homes); units are cleared as the menu's random game does.
    let roster = std::env::var("BALANCE_ROSTER").unwrap_or_default();
    if roster == "modern" || roster == "mixed" {
        let modern: Vec<CivDef> = scenario::expansions()
            .into_iter()
            .filter(|p| p.id == "modern")
            .flat_map(|p| p.peoples)
            .map(|mut c| {
                c.units.clear();
                c.optional = false;
                c.replaces = None;
                c
            })
            .collect();
        if roster == "modern" {
            template.civs = modern;
        } else {
            template.civs.extend(modern);
        }
    }
    let map_size = (g % 3) as usize;
    let peoples = [3usize, 5, 8][((g / 3) % 3) as usize];
    // BALANCE_SHUFFLE=1: a random people takes the first seat and the seats (turn order) are shuffled,
    // so identity, seat and start position are independent. Without it, the template's first people
    // (Rome) always plays, from seat 1, as the player's people does in a real game.
    let shuffle = bevy_civ::unit::switch("BALANCE_SHUFFLE");
    // BALANCE_FACTIONS=<pack.json> BALANCE_MATCH=A,B: a 1-v-1 between two peoples defined by data
    // (traits, unique unit, AI personality, unit stats), seats alternating by game index.
    let pack: Option<serde_json::Value> = std::env::var("BALANCE_FACTIONS").ok().map(|p| serde_json::from_str(&std::fs::read_to_string(p).expect("pack")).expect("pack json"));
    let matchup: Vec<String> = std::env::var("BALANCE_MATCH").map(|m| m.split(',').map(str::to_string).collect()).unwrap_or_default();
    let peoples = if pack.is_some() { 2 } else { peoples };
    let map_size = if pack.is_some() { (g % 2) as usize } else { map_size };
    // BALANCE_SWEEP=1: peoples 2..=8 every game in turn, map size steps every 7 games, and every
    // people gets an aggression level drawn from AGG_LEVELS (independent of who it is).
    let sweep = bevy_civ::unit::switch("BALANCE_SWEEP");
    let peoples = if sweep { 2 + (g % 7) as usize } else { peoples };
    // A five-people roster cycles 2..=5 instead of 2..=8.
    let peoples = if sweep && template.civs.len() < 8 { 2 + (g as usize % (template.civs.len() - 1)) } else { peoples };
    let map_size = if sweep { ((g / 7) % 3) as usize } else { map_size };
    let player = if shuffle { rng.gen_range(0..template.civs.len()) } else { 0 };
    let (mut sc, _) = scenario::generate_random(&template, player, map_size, peoples);
    if shuffle {
        sc.civs.shuffle(&mut rng);
    }
    // Strategies: shuffled over the civilizations.
    let mut strat_idx: Vec<usize> = (0..sc.civs.len()).map(|i| (i + g as usize) % 4).collect();
    strat_idx.shuffle(&mut rng);
    let mut strategies = Vec::new();
    const AGG_LEVELS: [f32; 5] = [0.1, 0.3, 0.5, 0.7, 0.9];
    // LOCAL (grind item 8) BALANCE_AGGRESSION=native: every people keeps its own aggression (the
    // repo's values), instead of the sweep's random draw. =civ3: Civ III's listed aggression
    // (Conquests rules data, -2..+2 mapped to 0.3/0.4/0.5/0.65/0.8; teemo.dev ai-personalities).
    let agg_mode = std::env::var("BALANCE_AGGRESSION").unwrap_or_default();
    for (civ, s) in sc.civs.iter_mut().zip(&strat_idx) {
        let native = civ.aggression;
        if agg_mode == "native" || agg_mode == "civ3" {
            if agg_mode == "civ3" {
                // MODERN: the United Kingdom as Civ III's England (0), Mexico as the Aztecs (+1); Canada,
                // Brazil and Australia are not in Civ III and keep the repo's own value (proxy).
                if matches!(civ.name.as_str(), "Canada" | "Brazil" | "Australia") {
                    strategies.push((format!("a{:.2}", civ.aggression), native, civ.aggression));
                    continue;
                }
                let level: i32 = match civ.name.as_str() {
                    "the United Kingdom" => 0,
                    "Mexico" | "the Aztecs" => 1,
                    "India" | "France" => -2,
                    "China" | "Iroquois" | "Carthage" | "Korea" | "Sumeria" => -1,
                    "Rome" | "Russia" | "Japan" | "Persia" | "Aztecs" | "Celts" | "Arabia" | "Hittites" | "Vikings" | "Scandinavia" => 1,
                    "Germany" | "Zulus" | "Zululand" | "Mongols" => 2,
                    _ => 0,
                };
                civ.aggression = [0.3, 0.4, 0.5, 0.65, 0.8][(level + 2) as usize];
            }
            strategies.push((format!("a{:.2}", civ.aggression), native, civ.aggression));
            continue;
        }
        if sweep {
            let a = AGG_LEVELS[rng.gen_range(0..AGG_LEVELS.len())];
            civ.aggression = a;
            strategies.push((format!("a{a:.1}"), native, a));
            continue;
        }
        let (name, agg) = STRATEGIES[*s];
        if let Some(a) = agg {
            civ.aggression = a;
        }
        strategies.push((name.to_string(), native, civ.aggression));
    }
    if let Some(pack) = &pack {
        if let Some(units) = pack["units"].as_object() {
            for (k, v) in units {
                let kind = bevy_civ::unit::UnitType::from_name(k).unwrap_or_else(|| panic!("unit {k}"));
                let n = |i: usize| v[i].as_u64().unwrap() as u32;
                bevy_civ::unit::define_unit(kind, (n(0), n(1), n(2), n(3)));
            }
        }
        strategies.clear();
        for (seat, civ) in sc.civs.iter_mut().enumerate() {
            // Alternate who sits first.
            let which = &matchup[(seat + g as usize) % 2];
            let f = pack["factions"].as_array().unwrap().iter().find(|f| f["name"] == which.as_str()).unwrap_or_else(|| panic!("faction {which}"));
            let name = format!("{which} (seat {})", seat + 1);
            let t = |i: usize| bevy_civ::traits::Trait::from_name(f["traits"][i].as_str().unwrap()).expect("trait");
            let unique = bevy_civ::unit::UnitType::from_name(f["unique"].as_str().unwrap()).expect("unique");
            bevy_civ::traits::define(&name, bevy_civ::traits::Character { traits: [t(0), t(1)], unique });
            civ.name = name;
            civ.aggression = f["aggression"].as_f64().unwrap_or(0.5) as f32;
            strategies.push((which.clone(), civ.aggression, civ.aggression));
        }
    }
    // Start quality from the map rows: terrain within 2 and 3 of each capital.
    let mut starts = Vec::new();
    let homes: Vec<hexx::Hex> = sc.civs.iter().map(|c| scenario::offset_to_hex(c.cities[0].col, c.cities[0].row)).collect();
    let mut terr: HashMap<hexx::Hex, char> = HashMap::new();
    for (row, line) in sc.rows.iter().enumerate() {
        for (col, ch) in line.chars().enumerate() {
            terr.insert(scenario::offset_to_hex(col as i32, row as i32), ch);
        }
    }
    for (i, h) in homes.iter().enumerate() {
        let mut counts: HashMap<char, u32> = HashMap::new();
        for t in hexx::shapes::hexagon(*h, 2) {
            *counts.entry(*terr.get(&t).unwrap_or(&'~')).or_default() += 1;
        }
        let land3 = hexx::shapes::hexagon(*h, 3).filter(|t| terr.get(t).is_some_and(|c| *c != '~')).count();
        let land6 = hexx::shapes::hexagon(*h, 6).filter(|t| terr.get(t).is_some_and(|c| *c != '~')).count();
        let nearest = homes.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, o)| o.distance_to(*h)).min().unwrap_or(0);
        starts.push((counts, land3, land6, nearest));
    }
    // The observer seat.
    sc.civs.insert(0, CivDef { name: "the Observers".into(), adjective: "Observer".into(), leader: "Nobody".into(), ..Default::default() });
    let names: Vec<String> = sc.civs.iter().map(|c| c.name.clone()).collect();

    let mut app = App::new();
    app.add_plugins(MinimalPlugins);
    crate::init_game(&mut app);
    app.insert_resource(Observer);
    app.add_systems(Update, (crate::stow_cargo, crate::process_turn, crate::religion_turn, crate::visit_villages, crate::refresh_supplies, crate::work_tiles, crate::nuclear_strikes).chain());
    app.insert_resource(NewGame { scenario: sc, civ: 0, difficulty: crate::Difficulty::Regent, last_turn: turns.max(1), map_size, peoples, barbarians: bevy_civ::barbarians::DEFAULT_LEVEL, online: 0 });
    if let Err(e) = app.world_mut().run_system_once(crate::setup_world) {
        eprintln!("setup failed: {e}");
        return;
    }
    app.update();
    // Bonus resources within 2 of each capital.
    let res_near: Vec<u32> = {
        let world = app.world_mut();
        let mut q = world.query::<&HexTile>();
        let tiles: Vec<(hexx::Hex, bool)> = q.iter(world).map(|t| (t.coord, t.resource.is_some())).collect();
        homes.iter().map(|h| tiles.iter().filter(|(c, r)| *r && c.distance_to(*h) <= 2).count() as u32).collect()
    };

    let mut csv = String::from("game,turn,civ,name,strategy,cities,pop,techs,military,units,gold,culture,territory,science,trade,wonders,at_war,alive\n");
    let mut owners: HashMap<hexx::Hex, u32> = HashMap::new();
    let mut captured: HashMap<u32, u32> = HashMap::new();
    let mut lost: HashMap<u32, u32> = HashMap::new();
    let mut eliminated: HashMap<u32, u32> = HashMap::new();
    let mut peak_cities: HashMap<u32, usize> = HashMap::new();
    let mut leader_at: HashMap<u32, u32> = HashMap::new(); // turn -> leading civ by cities+pop
    let mut first_war: Option<u32> = None;
    let started = Instant::now();
    let mut final_turn = 0;
    let mut outcome = String::new();
    for _ in 0..turns {
        app.world_mut().send_event(EndTurnNow);
        app.update();
        let world = app.world_mut();
        let turn = world.resource::<GameState>().turn;
        final_turn = turn;
        let now: Vec<(hexx::Hex, u32, u32)> = world.query::<&City>().iter(world).map(|c| (c.position, c.owner, c.population)).collect();
        for (at, owner, _) in &now {
            if let Some(old) = owners.get(at).copied().filter(|o| o != owner) {
                *captured.entry(*owner).or_default() += 1;
                *lost.entry(old).or_default() += 1;
            }
            owners.insert(*at, *owner);
        }
        let civs = world.resource::<Civilizations>().clone();
        for c in civs.players.iter().filter(|c| c.id != 0) {
            let n = now.iter().filter(|x| x.1 == c.id).count();
            let p = peak_cities.entry(c.id).or_default();
            *p = (*p).max(n);
            if n == 0 && *p > 0 && !eliminated.contains_key(&c.id) {
                eliminated.insert(c.id, turn);
            }
        }
        if first_war.is_none() {
            let d = world.resource::<bevy_civ::diplomacy::Diplomacy>();
            let ids: Vec<u32> = civs.players.iter().filter(|c| c.id != 0).map(|c| c.id).collect();
            if ids.iter().any(|a| ids.iter().any(|b| a < b && d.get_treaty(*a, *b) == bevy_civ::diplomacy::Treaty::War)) {
                first_war = Some(turn);
            }
        }
        if turn % 5 == 0 || world.resource::<GameState>().victory.is_some() {
            let culture = world.resource::<CultureLedger>().clone();
            let territory = world.resource::<crate::supply::Supplies>().territory.clone();
            let wonders = world.resource::<WorldWonders>().clone();
            let accounts = world.resource::<GameState>().accounts.clone();
            let units: Vec<(u32, bool)> = world.query::<&Unit>().iter(world).map(|u| (u.owner, u.unit_type.is_military())).collect();
            let d = world.resource::<bevy_civ::diplomacy::Diplomacy>().clone();
            let mut best = (0u32, 0u32);
            for c in civs.players.iter().filter(|c| c.id != 0) {
                let owned: Vec<_> = now.iter().filter(|x| x.1 == c.id).collect();
                let pop: u32 = owned.iter().map(|x| x.2).sum();
                let wars = civs.players.iter().filter(|o| o.id != 0 && o.id != c.id && d.get_treaty(c.id, o.id) == bevy_civ::diplomacy::Treaty::War).count();
                let mil = units.iter().filter(|u| u.0 == c.id && u.1).count();
                let all = units.iter().filter(|u| u.0 == c.id).count();
                let terr_n = territory.values().filter(|(o, _)| *o == c.id).count();
                let books = accounts.get(&c.id).copied().unwrap_or_default();
                let w = wonders.built.values().filter(|(o, _)| *o == c.id).count();
                let strength = owned.len() as u32 * 3 + pop;
                if strength > best.1 {
                    best = (c.id, strength);
                }
                let _ = writeln!(
                    csv,
                    "{g},{turn},{},{},{},{},{pop},{},{mil},{all},{},{},{terr_n},{},{},{w},{wars},{}",
                    c.id,
                    c.name.trim_start_matches("the ").replace(',', " "),
                    strategies[c.id as usize - 1].0,
                    owned.len(),
                    c.tech.researched.len(),
                    c.gold,
                    culture.of_people(c.id),
                    c.tech.science_per_turn,
                    books.trade,
                    u8::from(!owned.is_empty())
                );
            }
            leader_at.insert(turn, best.0);
        }
        if let Some(v) = world.resource::<GameState>().victory.clone() {
            outcome = v;
            break;
        }
    }
    let secs = started.elapsed().as_secs_f32();
    // Final standings.
    let world = app.world_mut();
    let civs = world.resource::<Civilizations>().clone();
    let cities: Vec<(u32, u32, usize)> = world.query::<(&City, &CityBuildings)>().iter(world).map(|(c, b)| (c.owner, c.population, b.buildings.iter().filter(|w| w.is_wonder()).count())).collect();
    let culture = world.resource::<CultureLedger>().clone();
    let tally = world.resource::<bevy_civ::combat::BattleTally>().clone();
    let winner = civs.players.iter().filter(|c| c.id != 0).find(|c| outcome.contains(c.name.as_str())).map(|c| c.id);
    let mut civ_json = Vec::new();
    for c in civs.players.iter().filter(|c| c.id != 0) {
        let i = c.id as usize - 1;
        let held: Vec<_> = cities.iter().filter(|x| x.0 == c.id).collect();
        let score = held.iter().map(|x| x.1 * 2 + x.2 as u32 * 50).sum::<u32>() + c.tech.researched.len() as u32 * 10;
        let ch = bevy_civ::traits::of(&c.name);
        let (counts, land3, land6, nearest) = &starts[i];
        let cnt = |k: char| counts.get(&k).copied().unwrap_or(0);
        let att: Vec<_> = tally.log.iter().filter(|b| b.2 == c.id).collect();
        let def: Vec<_> = tally.log.iter().filter(|b| b.3 == c.id).collect();
        civ_json.push(serde_json::json!({
            "id": c.id, "name": c.name, "strategy": strategies[i].0, "native_aggression": strategies[i].1, "aggression": strategies[i].2,
            "traits": [ch.traits[0].name(), ch.traits[1].name()], "unique": ch.unique.name(),
            "start": {"grass": cnt('g'), "plains": cnt('p'), "forest": cnt('f'), "hills": cnt('h'), "desert": cnt('d'), "mountain": cnt('m'), "water": cnt('~'), "land_r3": land3, "land_r6": land6, "nearest_rival": nearest, "resources_r2": res_near[i]},
            "final": {"cities": held.len(), "pop": held.iter().map(|x| x.1).sum::<u32>(), "techs": c.tech.researched.len(), "gold": c.gold, "culture": culture.of_people(c.id), "score": score, "wonders": held.iter().map(|x| x.2).sum::<usize>()},
            "peak_cities": peak_cities.get(&c.id).copied().unwrap_or(0), "captured": captured.get(&c.id).copied().unwrap_or(0), "lost": lost.get(&c.id).copied().unwrap_or(0),
            "eliminated_turn": eliminated.get(&c.id), "winner": winner == Some(c.id),
            "attacks": att.len(), "attacks_won": att.iter().filter(|b| b.4 == 0).count(), "defences": def.len(), "defences_held": def.iter().filter(|b| b.4 != 0).count(),
        }));
    }
    let leaders: Vec<(u32, u32)> = {
        let mut v: Vec<(u32, u32)> = leader_at.into_iter().collect();
        v.sort();
        v
    };
    // LOCAL LATE-GAME INSTRUMENTATION: who built the Apollo Program, each people's spaceship, Factory cities.
    let apollo = world.resource::<WorldWonders>().built.get(&bevy_civ::building::Building::Apollo).map(|(o, w)| serde_json::json!([o, w]));
    let ships: Vec<_> = world.resource::<bevy_civ::space::SpaceRace>().ships.iter().map(|(o, sh)| serde_json::json!({"owner": o, "parts": sh.parts, "launched": sh.launched, "arrives": sh.arrives})).collect();
    let factories: HashMap<u32, usize> = world.query::<(&City, &CityBuildings)>().iter(world).filter(|(_, b)| b.buildings.contains(&bevy_civ::building::Building::Factory)).fold(HashMap::new(), |mut m, (c, _)| { *m.entry(c.owner).or_default() += 1; m });
    let kind = ["Conquest", "Domination", "Cultural", "Space", "Diplomatic", "Score"].iter().find(|k| outcome.contains(*k)).map(|s| s.to_string()).unwrap_or_else(|| if outcome.is_empty() { "None".into() } else { "Other".into() });
    let summary = serde_json::json!({
        "shuffled": shuffle, "sweep": sweep, "game": g, "map_size": (["Small","Normal","Large"][map_size]), "peoples": peoples, "turn_limit": turns, "turns_played": final_turn,
        "outcome": outcome, "victory_type": kind, "winner": winner, "first_war_turn": first_war, "seconds": secs,
        "battles": tally.battles, "attacker_won": tally.won, "retreated": tally.retreated,
        "leader_by_turn": leaders, "civs": civ_json, "names": names,
        "apollo": apollo, "ships": ships, "factories": factories,
    });
    save(format!("{out}/game_{g:03}.json"), serde_json::to_string_pretty(&summary).unwrap());
    save(format!("{out}/turns_{g:03}.csv"), csv);
    let mut b = String::from("game,attacker,defender,a_owner,d_owner,outcome,in_city,attack,defence\n");
    for x in &tally.log {
        let _ = writeln!(b, "{g},{},{},{},{},{},{},{:.2},{:.2}", x.0.name(), x.1.name(), x.2, x.3, ["won", "lost", "retreated"][x.4 as usize], x.5, x.6, x.7);
    }
    save(format!("{out}/battles_{g:03}.csv"), b);
    let _ = rng.gen::<u8>();
}
