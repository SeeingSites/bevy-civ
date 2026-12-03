//! The whole game as one JSON document. It is written to the browser's storage (or `autosave.json`)
//! at the end of every turn, downloaded as a file when the player saves (F2), and can be loaded back
//! from the start menu: the automatic save with Continue, or any saved file, including one someone
//! else sent, with Load.

use std::collections::HashSet;

use bevy::prelude::*;
use hexx::{Hex, HexLayout};
use serde::{Deserialize, Serialize};

use bevy_civ::ai::Civilizations;
use bevy_civ::barbarians::BarbarianState;
use bevy_civ::building::{Building, CityBuildings, WorldWonders};
use bevy_civ::city::{spawn_city, City};
use bevy_civ::culture::CultureLedger;
use bevy_civ::diplomacy::{Diplomacy, Happiness};
use bevy_civ::espionage::Espionage;
use bevy_civ::fog::FogOfWar;
use bevy_civ::great::GreatPeople;
use bevy_civ::save::{read_setting, write_setting};
use bevy_civ::space::SpaceRace;
use bevy_civ::tech::TechState;
use bevy_civ::terrain::{HexTile, Terrain};
use bevy_civ::trade::TradeRoutes;
use bevy_civ::unit::{spawn_unit, Unit};

use crate::foreign::Foreign;
use crate::{Automated, Cycle, Dirty, Exploring, GameLog, GameState, GoTo, GoldenAges, History, HomeCity, MapData, Rivers, PLAYER};

/// Bumped whenever the format changes in a way older files cannot be read.
pub const VERSION: u32 = 1;

/// The rules a save was played under. **Bump it whenever two builds would play the same turn
/// differently** (a rule, a unit's numbers, the computer's choices) **or a save field is removed**:
/// a build refuses a game played under newer rules, and the server refuses a turn sent by a build
/// older than the game has seen, so players on the website and on older desktop builds cannot mix
/// two sets of rules in one game. New save fields need no bump: a build refuses a save holding
/// fields it does not know (see [`SaveGame::parse`]).
pub const RULES: u32 = 4;

/// Why a game from a newer build cannot be played here.
pub const NEEDS_UPDATE: &str = "This game was last played with a newer version of Bevy Civ. Update the game to keep playing it: on the web, close every tab of the game and open it again; on the desktop, download the latest release.";
const AUTOSAVE: &str = "autosave.json";
/// An online game's own copy (never offered by Continue: its turn could be out of date).
const AUTOSAVE_ONLINE: &str = "autosave-online.json";
/// Where a file is written on the desktop (and read by Load there).
#[cfg_attr(target_arch = "wasm32", allow(dead_code))]
const SAVE_FILE: &str = "savegame.json";

#[derive(Clone, Serialize, Deserialize)]
pub struct SavedUnit {
    pub unit: Unit,
    pub home: Option<Hex>,
    pub goto: Option<Hex>,
    pub automated: bool,
    /// Out exploring by itself (E).
    #[serde(default)]
    pub exploring: bool,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct SavedCity {
    pub city: City,
    pub buildings: Vec<Building>,
    /// Happy, content and unhappy citizens as of the last turn (so a loaded city is not shown in
    /// disorder until the turn is over).
    #[serde(default)]
    pub mood: Option<[u32; 3]>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct SaveGame {
    pub version: u32,
    /// The rules it was played under (see [`RULES`]); 0 in saves from before they were recorded.
    #[serde(default)]
    pub rules: u32,
    pub state: GameState,
    pub tech: TechState,
    pub civs: Civilizations,
    pub fog: FogOfWar,
    pub diplomacy: Diplomacy,
    pub barbarians: BarbarianState,
    pub trade: TradeRoutes,
    pub space: SpaceRace,
    pub foreign: Foreign,
    pub wonders: WorldWonders,
    pub great: GreatPeople,
    pub spies: Espionage,
    pub history: History,
    pub culture: CultureLedger,
    pub golden: GoldenAges,
    pub rivers: Rivers,
    #[serde(default)]
    pub religions: bevy_civ::religion::Religions,
    #[serde(default)]
    pub villages: bevy_civ::villages::Villages,
    pub log: Vec<String>,
    pub tiles: Vec<HexTile>,
    pub cities: Vec<SavedCity>,
    pub units: Vec<SavedUnit>,
    /// Online play: the other humans' seats, and the game's place on the server.
    #[serde(default)]
    pub seats: Vec<crate::online::Seat>,
    #[serde(default)]
    pub online: Option<crate::online::Online>,
    /// Civ III mode's own records (only in that mode).
    #[serde(default)]
    pub civ3: Option<Civ3Records>,
}

/// LOCAL CIV III MODE: what the mode keeps outside the world's resources, so a loaded game goes on
/// as it was: who has an Apollo Program, the histograph's running scores, and the great wonders'
/// traits each people has gathered toward a golden age.
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Civ3Records {
    pub apollo: std::collections::BTreeSet<u32>,
    pub histograph: std::collections::BTreeMap<u32, u64>,
    pub wonder_traits: std::collections::HashMap<u32, Vec<bevy_civ::traits::Trait>>,
}

impl Civ3Records {
    /// The mode's records now (None when the mode is off).
    pub fn take() -> Option<Self> {
        bevy_civ::unit::civ3_mode().then(|| Civ3Records {
            apollo: bevy_civ::building::CIV3_APOLLO.lock().unwrap().clone(),
            histograph: crate::HISTOGRAPH.lock().unwrap().clone(),
            wonder_traits: bevy_civ::traits::civ3_wonder_traits(),
        })
    }

    /// Puts a loaded game's records back (a save without them starts the mode afresh).
    pub fn restore(records: Option<&Self>) {
        if !bevy_civ::unit::civ3_mode() {
            return;
        }
        bevy_civ::traits::civ3_reset();
        let r = records.cloned().unwrap_or_default();
        *bevy_civ::building::CIV3_APOLLO.lock().unwrap() = r.apollo;
        *crate::HISTOGRAPH.lock().unwrap() = r.histograph;
        bevy_civ::traits::set_civ3_wonder_traits(r.wonder_traits);
    }
}

impl SaveGame {
    /// Reads a saved game, explaining what is wrong with a file that is not one.
    pub fn parse(json: &str) -> Result<SaveGame, String> {
        let game: SaveGame = serde_json::from_str(json).map_err(|e| format!("That file is not a Bevy Civ save ({e})."))?;
        if game.version != VERSION {
            return Err(format!("That save comes from another version of the game (format {}, this game reads {VERSION}).", game.version));
        }
        if game.rules > RULES {
            return Err(NEEDS_UPDATE.to_string());
        }
        // A save from a newer build can hold things this one has never heard of, which it would
        // quietly drop. (Only under the same rules: older saves may hold fields since retired.)
        if game.rules == RULES {
            if let (Ok(written), Ok(read)) = (serde_json::from_str::<serde_json::Value>(json), serde_json::to_value(&game)) {
                if let Some(field) = unknown_field(&written, &read) {
                    return Err(format!("{NEEDS_UPDATE} (It holds \"{field}\", which this version does not know.)"));
                }
            }
        }
        Ok(game)
    }

    /// An online game may only be played as just fetched from the server (see `Online::fresh`).
    pub fn playable(&self) -> Result<(), String> {
        match &self.online {
            Some(meta) if !meta.fresh => Err(crate::online::NOT_FRESH.to_string()),
            _ => Ok(()),
        }
    }
}

/// The first field in `written` (a save as stored) that `read` (the same save as this build
/// understood it) does not have: a sign the save comes from a newer build.
fn unknown_field(written: &serde_json::Value, read: &serde_json::Value) -> Option<String> {
    use serde_json::Value;
    match (written, read) {
        (Value::Object(w), Value::Object(r)) => w.iter().find_map(|(key, value)| match r.get(key) {
            None => Some(key.clone()),
            Some(known) => unknown_field(value, known).map(|inner| format!("{key}.{inner}")),
        }),
        (Value::Array(w), Value::Array(r)) => w.iter().zip(r).find_map(|(a, b)| unknown_field(a, b)),
        _ => None,
    }
}

/// Asks for the game to be saved: always to the automatic save, and as a file when `download`.
#[derive(Event)]
pub struct SaveRequest {
    pub download: bool,
    /// Online play: send the game to the server, the move passing to this index of the order.
    pub upload: Option<usize>,
}

/// A saved game waiting to be restored when the game starts.
#[derive(Resource)]
pub struct PendingLoad(pub SaveGame);

/// The automatic save, if there is one.
pub fn autosave() -> Option<String> {
    read_setting(AUTOSAVE)
}

/// Writes the game whenever it is asked to.
#[allow(clippy::too_many_arguments, clippy::type_complexity)]
pub fn write_save(
    mut requests: EventReader<SaveRequest>,
    (state, tech, civs, fog, diplomacy, barbarians, trade, space): (
        Res<GameState>,
        Res<TechState>,
        Res<Civilizations>,
        Res<FogOfWar>,
        Res<Diplomacy>,
        Res<BarbarianState>,
        Res<TradeRoutes>,
        Res<SpaceRace>,
    ),
    (foreign, wonders, great, spies, history, culture, golden, rivers, religions, villages): (
        Res<Foreign>,
        Res<WorldWonders>,
        Res<GreatPeople>,
        Res<Espionage>,
        Res<History>,
        Res<CultureLedger>,
        Res<GoldenAges>,
        Res<Rivers>,
        Res<bevy_civ::religion::Religions>,
        Res<bevy_civ::villages::Villages>,
    ),
    mut log: ResMut<GameLog>,
    (online, seats): (Option<Res<crate::online::Online>>, Res<crate::online::OnlineSeats>),
    tiles: Query<&HexTile>,
    cities: Query<(&City, &CityBuildings, &Happiness)>,
    units: Query<(&Unit, Option<&HomeCity>, Option<&GoTo>, Has<Automated>, Has<Exploring>)>,
) {
    let mut upload = None;
    let download = requests.read().fold(None, |any: Option<bool>, r| {
        upload = upload.or(r.upload);
        Some(any.unwrap_or(false) || r.download)
    });
    let Some(download) = download else { return };
    let game = SaveGame {
        version: VERSION,
        rules: RULES,
        state: state.clone(),
        tech: tech.clone(),
        civs: civs.clone(),
        fog: fog.clone(),
        diplomacy: diplomacy.clone(),
        barbarians: barbarians.clone(),
        trade: trade.clone(),
        space: space.clone(),
        foreign: foreign.clone(),
        wonders: wonders.clone(),
        great: great.clone(),
        spies: spies.clone(),
        history: history.clone(),
        culture: culture.clone(),
        golden: golden.clone(),
        rivers: rivers.clone(),
        religions: religions.clone(),
        villages: villages.clone(),
        log: log.lines.clone(),
        tiles: tiles.iter().cloned().collect(),
        cities: cities.iter().map(|(c, b, h)| SavedCity { city: c.clone(), buildings: b.buildings.clone(), mood: Some([h.happy, h.content, h.unhappy]) }).collect(),
        units: units
            .iter()
            .map(|(u, home, goto, automated, exploring)| SavedUnit { unit: u.clone(), home: home.map(|h| h.0), goto: goto.map(|g| g.0), automated, exploring })
            .collect(),
        seats: seats.0.clone(),
        online: online.as_deref().cloned(),
        civ3: Civ3Records::take(),
    };
    // Online play: the last human of the round sends the game on once the world's turn has run
    // (the automatic save at the end of every turn).
    let upload = upload.or(online.as_deref().filter(|m| !download && m.last_of_round()).map(|m| m.after_me()));
    // Online play: the game goes back to its canonical numbering, the move to the next seat.
    if let (Some(next), Some(meta)) = (upload, online.as_deref()) {
        let mut canonical = game.clone();
        crate::online::swap_seat(&mut canonical, meta.seat);
        if let Some(o) = canonical.online.as_mut() {
            o.next = next;
            o.active = false;
            // Everyone at the table reads the stored game: it must not carry this player's secret.
            o.token.clear();
        }
        match serde_json::to_string(&canonical) {
            Ok(json) => {
                platform::upload(&meta.game, &meta.token, state.turn, &json);
                log.push("Sending your turn to the server: a message on screen will say when it has arrived, or if it was refused.");
            }
            Err(e) => log.push(format!("The turn could not be sent: {e}")),
        }
    }
    let json = match serde_json::to_string(&game) {
        Ok(json) => json,
        Err(e) => {
            log.push(format!("The game could not be saved: {e}"));
            return;
        }
    };
    let stored = write_setting(if online.is_some() { AUTOSAVE_ONLINE } else { AUTOSAVE }, &json);
    if download {
        let name = format!("bevy-civ-{}-turn-{}.json", state.title.to_lowercase().replace(' ', "-"), state.turn);
        log.push(match platform::download(&name, &json) {
            Some(place) => format!("Game saved: {place}. Anyone can load it from the start menu (Load a saved game)."),
            None => "The game could not be saved as a file.".into(),
        });
    } else if !stored {
        log.push("The automatic save failed (the browser's storage may be full).");
    }
}

/// Starts the file picker (browser) or reads `savegame.json` (desktop). The text arrives through
/// [`take_import`].
pub fn pick_file() {
    platform::pick_file();
}

/// A file the player picked to load, once it has been read.
pub fn take_import() -> Option<String> {
    platform::take_import()
}

/// Desktop: hands the menu a game to load (an online game just fetched from the server).
#[cfg(not(target_arch = "wasm32"))]
pub fn import_text(text: String) {
    platform::import_text(text);
}

/// Builds the saved world when the game starts from a loaded file.
pub fn restore_world(
    mut commands: Commands,
    pending: Res<PendingLoad>,
    mut camera: Query<(&mut Transform, &mut OrthographicProjection), With<Camera2d>>,
) {
    // An online game from the server comes in its canonical numbering: this player's seat becomes 0.
    let mut owned = pending.0.clone();
    if let Some(meta) = owned.online.clone().filter(|m| !m.active) {
        crate::online::swap_seat(&mut owned, meta.seat);
        if let Some(o) = owned.online.as_mut() {
            o.active = true;
        }
    }
    if let Some(o) = owned.online.as_mut() {
        o.fresh = false;
        // What this player's own people see now (the stored view is from their last turn, or
        // empty on their first): around every unit and city of theirs.
        let units: Vec<Hex> = owned.units.iter().filter(|u| u.unit.owner == PLAYER).map(|u| u.unit.position).collect();
        let cities: Vec<Hex> = owned.cities.iter().filter(|c| c.city.owner == PLAYER).map(|c| c.city.position).collect();
        owned.fog.update_visibility(&units, &cities);
    }
    let game = &owned;
    match game.online.clone() {
        Some(meta) => commands.insert_resource(meta),
        None => commands.remove_resource::<crate::online::Online>(),
    }
    commands.insert_resource(crate::online::OnlineSeats(game.seats.clone()));
    Civ3Records::restore(game.civ3.as_ref());
    let layout = HexLayout::flat().with_hex_size(crate::client::map::HEX_SIZE);
    let mut map = MapData {
        layout,
        cells: HashSet::new(),
        water: HashSet::new(),
        terrain: Default::default(),
        waters: Default::default(),
        min: Vec2::splat(f32::MAX),
        max: Vec2::splat(f32::MIN),
    };
    for tile in &game.tiles {
        let pos = map.layout.hex_to_world_pos(tile.coord);
        map.min = map.min.min(pos);
        map.max = map.max.max(pos);
        map.cells.insert(tile.coord);
        map.terrain.insert(tile.coord, tile.terrain);
        if tile.terrain == Terrain::Water {
            map.water.insert(tile.coord);
        }
        commands.spawn(tile.clone());
    }
    // Coast, sea, ocean and lakes, from where the land lies (not saved: derived from the map).
    let land: HashSet<Hex> = map.cells.difference(&map.water).copied().collect();
    map.waters = bevy_civ::terrain::classify_water(&map.water, &land);
    let lakes: HashSet<Hex> = map.waters.iter().filter(|(_, k)| **k == bevy_civ::terrain::WaterKind::Lake).map(|(h, _)| *h).collect();
    for saved in &game.cities {
        let c = &saved.city;
        let entity = spawn_city(&mut commands, c.position, c.name.clone(), c.population, c.owner, c.is_capital);
        let mut mood = Happiness::new(c.population);
        if let Some([happy, content, unhappy]) = saved.mood.filter(|m| m.iter().sum::<u32>() == c.population) {
            mood = Happiness { happy, content, unhappy };
        }
        commands.entity(entity).insert((c.clone(), CityBuildings { buildings: saved.buildings.clone() }, mood));
    }
    for saved in &game.units {
        let u = &saved.unit;
        let entity = spawn_unit(&mut commands, u.position, u.unit_type, u.owner);
        let mut e = commands.entity(entity);
        e.insert(u.clone());
        if let Some(home) = saved.home {
            e.insert(HomeCity(home));
        }
        if let Some(goal) = saved.goto {
            e.insert(GoTo(goal));
        }
        if saved.automated {
            e.insert(Automated);
        }
        if saved.exploring {
            e.insert(Exploring);
        }
    }
    // Saves from before troops needed ships can have troops crossing the sea by themselves: give
    // them a Galley (or a Transport for a large party), so they are not lost.
    for (at, owner, troops) in stranded(&game.units, &map.water) {
        let kind = if troops > bevy_civ::unit::UnitType::Galley.capacity() as usize { bevy_civ::unit::UnitType::Transport } else { bevy_civ::unit::UnitType::Galley };
        for _ in 0..troops.div_ceil(kind.capacity() as usize) {
            spawn_unit(&mut commands, at, kind, owner);
        }
    }
    if let Ok((mut transform, mut projection)) = camera.get_single_mut() {
        let capital = game.cities.iter().find(|c| c.city.owner == PLAYER && c.city.is_capital).or(game.cities.iter().find(|c| c.city.owner == PLAYER));
        if let Some(home) = capital {
            transform.translation = map.layout.hex_to_world_pos(home.city.position).extend(transform.translation.z);
        }
        projection.scale = 1.0;
    }
    commands.insert_resource(map);
    commands.insert_resource(game.state.clone());
    commands.insert_resource(game.tech.clone());
    commands.insert_resource(game.civs.clone());
    commands.insert_resource(game.fog.clone());
    commands.insert_resource(game.diplomacy.clone());
    commands.insert_resource(game.barbarians.clone());
    commands.insert_resource(game.trade.clone());
    commands.insert_resource(game.space.clone());
    commands.insert_resource(game.foreign.clone());
    commands.insert_resource(game.wonders.clone());
    commands.insert_resource(game.great.clone());
    commands.insert_resource(game.spies.clone());
    commands.insert_resource(game.history.clone());
    commands.insert_resource(game.culture.clone());
    commands.insert_resource(game.golden.clone());
    commands.insert_resource(Rivers { lakes, ..game.rivers.clone() });
    commands.insert_resource(game.religions.clone());
    commands.insert_resource(game.villages.clone());
    let mut log = GameLog {
        lines: game.log.clone(),
        written: game.log.len(),
        history: game.log.iter().map(|l| (game.state.turn, l.clone())).collect(),
        turn: game.state.turn,
    };
    log.push(format!("Game loaded: turn {}.", game.state.turn));
    commands.insert_resource(log);
    commands.insert_resource(Dirty { map: true, ui: true });
    commands.insert_resource(Cycle { advance: true, force: false, confirm_end: None });
    commands.remove_resource::<PendingLoad>();
}

/// Desktop: files in the working directory.
#[cfg(not(target_arch = "wasm32"))]
mod platform {
    use super::SAVE_FILE;
    use std::sync::Mutex;

    static IMPORT: Mutex<Option<String>> = Mutex::new(None);

    pub fn download(_name: &str, json: &str) -> Option<String> {
        let path = bevy_civ::save::data_path(SAVE_FILE);
        std::fs::write(&path, json).ok().map(|_| format!("written to {}", path.display()))
    }

    pub fn pick_file() {
        if let Some(text) = bevy_civ::save::read_data(SAVE_FILE) {
            *IMPORT.lock().unwrap() = Some(text);
        }
    }

    pub fn take_import() -> Option<String> {
        IMPORT.lock().unwrap().take()
    }

    /// A game to load from elsewhere (an online game just fetched): the menu picks it up.
    pub fn import_text(text: String) {
        *IMPORT.lock().unwrap() = Some(text);
    }

    /// Desktop: the turn goes to the server (see `online_net`).
    pub fn upload(game: &str, token: &str, turn: u32, json: &str) {
        crate::online_net::upload(game, token, turn, json);
    }
}

/// Browser: a download, and a file picker (both small helpers in `web/index.html`).
#[cfg(target_arch = "wasm32")]
mod platform {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    extern "C" {
        #[wasm_bindgen(js_name = bevyCivDownload)]
        fn js_download(name: &str, text: &str);
        #[wasm_bindgen(js_name = bevyCivPickFile)]
        fn js_pick_file();
        #[wasm_bindgen(js_name = bevyCivTakeImport)]
        fn js_take_import() -> Option<String>;
        #[wasm_bindgen(js_name = bevyCivUploadTurn)]
        fn js_upload(game: &str, token: &str, turn: u32, text: &str);
    }

    pub fn upload(game: &str, token: &str, turn: u32, json: &str) {
        js_upload(game, token, turn, json);
    }

    pub fn download(name: &str, json: &str) -> Option<String> {
        js_download(name, json);
        Some(format!("downloaded as {name}"))
    }

    pub fn pick_file() {
        js_pick_file();
    }

    pub fn take_import() -> Option<String> {
        js_take_import()
    }
}

/// Tiles at sea where a people's troops have no ship to carry them, and how many troops are there.
fn stranded(units: &[SavedUnit], water: &std::collections::HashSet<Hex>) -> Vec<(Hex, u32, usize)> {
    let mut need: std::collections::BTreeMap<(i32, i32, u32), usize> = std::collections::BTreeMap::new();
    for saved in units.iter().filter(|s| s.unit.unit_type.domain() == bevy_civ::unit::Domain::Land && water.contains(&s.unit.position)) {
        let u = &saved.unit;
        let room: u32 = units.iter().filter(|s| s.unit.owner == u.owner && s.unit.position == u.position && s.unit.unit_type.carries(u.unit_type)).map(|s| s.unit.unit_type.capacity()).sum();
        if room == 0 {
            *need.entry((u.position.x, u.position.y, u.owner)).or_default() += 1;
        }
    }
    need.into_iter().map(|((x, y, owner), n)| (Hex::new(x, y), owner, n)).collect()
}

#[cfg(test)]
mod tests {

    #[test]
    fn an_online_game_is_only_played_as_just_fetched_from_the_server() {
        let mut game = sample();
        assert!(game.playable().is_ok(), "a game on one computer");
        game.online = Some(crate::online::Online { game: "abc".into(), token: "t".into(), seat: 1, order: vec![0, 1], next: 1, active: true, fresh: false });
        assert_eq!(game.playable(), Err(crate::online::NOT_FRESH.to_string()), "an automatic save or a file");
        game.online.as_mut().unwrap().fresh = true;
        assert!(game.playable().is_ok(), "fetched just now");
        // The flag only comes from the page; a save written before it existed is not fresh.
        let json = serde_json::to_string(&game).unwrap().replace(",\"fresh\":true", "");
        assert!(SaveGame::parse(&json).unwrap().playable().is_err());
    }

    #[test]
    fn troops_left_at_sea_by_an_old_save_are_given_a_ship() {
        use bevy_civ::unit::UnitType;
        let at = |kind: UnitType, x: i32, owner: u32| {
            let unit = Unit { unit_type: kind, movement_left: 1, owner, position: Hex::new(x, 0), build_turns_left: None, current_build: None, fortified: false, road_credit: 0, hp: 3, level: 0, troops: Vec::new(), fatigue: 0, carrier: None };
            SavedUnit { unit, home: None, goto: None, automated: false, exploring: false }
        };
        let water: HashSet<Hex> = [Hex::new(1, 0), Hex::new(2, 0)].into();
        let units = vec![at(UnitType::Rifleman, 1, 2), at(UnitType::Rifleman, 1, 2), at(UnitType::Rifleman, 1, 2), at(UnitType::Rifleman, 2, 2), at(UnitType::Galleon, 2, 2), at(UnitType::Rifleman, 0, 2)];
        assert_eq!(stranded(&units, &water), vec![(Hex::new(1, 0), 2, 3)]);
    }
    use super::*;
    use bevy_civ::city::ProductionItem;
    use bevy_civ::diplomacy::Treaty;
    use bevy_civ::unit::UnitType;

    fn sample() -> SaveGame {
        let mut diplomacy = Diplomacy::default();
        diplomacy.set_treaty(0, 2, Treaty::War);
        let mut great = GreatPeople::default();
        great.city.insert(Hex::new(1, 2), [1, 2, 3, 4]);
        let mut culture = CultureLedger::default();
        culture.add(Hex::new(1, 2), 0, 77);
        let city = City {
            name: "Roma".into(),
            population: 6,
            food_storage: 9,
            production_progress: 12,
            production_queue: Some(ProductionItem::Building(Building::Temple)),
            position: Hex::new(1, 2),
            owner: PLAYER,
            specialists: vec![],
            is_capital: true,
            resistance: 0,
            queue: Vec::new(),
            worked: Vec::new(),
            land: (0, 0, 0),
            focus: Default::default(),
            pinned: Vec::new(),
            narcotics: 0,
            scandal: 0,
            auto_build: false,
        };
        let unit = Unit { unit_type: UnitType::Legion, movement_left: 1, owner: PLAYER, position: Hex::new(2, 2), build_turns_left: None, current_build: None, fortified: true, road_credit: 0, hp: 2, level: 1, troops: Vec::new(), fatigue: 0, carrier: None };
        SaveGame {
            version: VERSION,
        rules: RULES,
            state: GameState { turn: 42, ..Default::default() },
            tech: TechState::default(),
            civs: Civilizations::default(),
            fog: FogOfWar::default(),
            diplomacy,
            barbarians: BarbarianState::default(),
            trade: TradeRoutes::default(),
            space: SpaceRace::default(),
            foreign: Foreign::default(),
            wonders: WorldWonders::default(),
            great,
            spies: Espionage::default(),
            history: History::default(),
            culture,
            golden: GoldenAges::default(),
            rivers: Rivers::default(),
            religions: Default::default(),
            villages: Default::default(),
            log: vec!["hello".into()],
            tiles: vec![HexTile { coord: Hex::new(1, 2), terrain: Terrain::Hills, improvements: vec![], resource: None }],
            cities: vec![SavedCity { city, buildings: vec![Building::Temple, Building::Oracle], mood: Some([0, 5, 1]) }],
            units: vec![SavedUnit { unit, home: Some(Hex::new(1, 2)), goto: Some(Hex::new(5, 5)), automated: false, exploring: false }],
            seats: Vec::new(),
            online: None,
            civ3: None,
        }
    }

    #[test]
    fn civ3_records_survive_a_save_and_follow_a_seat_swap() {
        let mut game = sample();
        let mut records = Civ3Records::default();
        records.apollo.insert(0);
        records.histograph.insert(2, 900);
        records.wonder_traits.insert(0, vec![bevy_civ::traits::Trait::Scientific]);
        game.civ3 = Some(records);
        let mut game = SaveGame::parse(&serde_json::to_string(&game).unwrap()).unwrap();
        let r = game.civ3.as_ref().unwrap();
        assert_eq!((r.apollo.iter().copied().collect::<Vec<_>>(), r.histograph[&2]), (vec![0], 900));
        crate::online::swap_seat(&mut game, 2);
        let r = game.civ3.as_ref().unwrap();
        assert_eq!((r.apollo.iter().copied().collect::<Vec<_>>(), r.histograph[&0], r.wonder_traits.contains_key(&2)), (vec![2], 900, true));
    }

    #[test]
    fn swapping_a_seat_twice_gives_the_game_back() {
        let mut game = sample();
        let civ = |id: u32, gold: i32, name: &str| bevy_civ::ai::Civ {
            id, name: name.into(), is_human: true, gold, tech: TechState::default(), aggression: 0.5, leader: String::new(),
            adjective: String::new(), portrait: 0, city_names: Vec::new(), government: Default::default(), anarchy: 0,
            pending_government: None, eliminated: false, rates: Default::default(),
        };
        game.civs.players = vec![civ(0, 0, "the Romans"), civ(2, 55, "the Greeks")];
        game.state.gold = 10;
        crate::online::swap_seat(&mut game, 2);
        assert_eq!((game.state.gold, game.cities[0].city.owner, game.units[0].unit.owner), (55, 2, 2));
        assert_eq!(game.diplomacy.get_treaty(0, 2), Treaty::War);
        assert_eq!((game.log.len(), game.seats.len(), game.seats[0].id), (0, 1, 2));
        assert_eq!(game.culture.of_people(2), 77);
        // The score is the new seat 0's (who has no cities here), not the old one's.
        assert_eq!(game.state.score.population, 0);
        crate::online::swap_seat(&mut game, 2);
        assert_eq!(game.state.score.population, 6);
        assert_eq!((game.state.gold, game.cities[0].city.owner, game.units[0].unit.owner), (10, 0, 0));
        assert_eq!((game.log.clone(), game.seats.len(), game.seats[0].id), (vec!["hello".to_string()], 1, 2));
        assert_eq!(game.civs.players.iter().map(|c| (c.id, c.gold)).collect::<Vec<_>>(), vec![(0, 0), (2, 55)]);
        assert_eq!(game.culture.of_people(0), 77);
    }

    #[test]
    fn a_game_from_a_newer_build_is_refused() {
        let json = serde_json::to_string(&sample()).unwrap();
        assert!(SaveGame::parse(&json).is_ok(), "this build's own save");
        // Played under newer rules.
        let mut newer = sample();
        newer.rules = RULES + 1;
        assert_eq!(SaveGame::parse(&serde_json::to_string(&newer).unwrap()).err().as_deref(), Some(NEEDS_UPDATE));
        // A field this build does not know, deep inside: refused under the same rules...
        let mut value: serde_json::Value = serde_json::from_str(&json).unwrap();
        value["state"]["brand_new_rule"] = serde_json::json!(3);
        let err = SaveGame::parse(&value.to_string()).err().unwrap();
        assert!(err.starts_with(NEEDS_UPDATE) && err.contains("state.brand_new_rule"), "{err}");
        // ...but an older save may hold fields since retired.
        value["rules"] = serde_json::json!(0);
        assert!(SaveGame::parse(&value.to_string()).is_ok());
    }

    #[test]
    fn a_saved_game_reads_back_whole() {
        let json = serde_json::to_string(&sample()).unwrap();
        let game = SaveGame::parse(&json).unwrap();
        assert_eq!(game.state.turn, 42);
        assert_eq!(game.diplomacy.get_treaty(0, 2), Treaty::War);
        assert_eq!(game.great.city[&Hex::new(1, 2)], [1, 2, 3, 4]);
        assert_eq!(game.culture.of(Hex::new(1, 2)), 77);
        assert_eq!((game.culture.of_people(0), game.culture.held_by(Hex::new(1, 2), 0)), (77, 77));
        assert_eq!(game.cities[0].buildings, vec![Building::Temple, Building::Oracle]);
        assert_eq!(game.cities[0].mood, Some([0, 5, 1]));
        assert_eq!(game.cities[0].city.production_queue, Some(ProductionItem::Building(Building::Temple)));
        let unit = &game.units[0];
        assert_eq!((unit.unit.hp, unit.unit.level, unit.goto), (2, 1, Some(Hex::new(5, 5))));
    }

    #[test]
    fn other_files_are_refused_with_a_reason() {
        assert!(SaveGame::parse("{\"hello\": 1}").err().unwrap().contains("not a Bevy Civ save"));
        let mut old = sample();
        old.version = VERSION + 1;
        assert!(SaveGame::parse(&serde_json::to_string(&old).unwrap()).err().unwrap().contains("another version"));
    }
}
