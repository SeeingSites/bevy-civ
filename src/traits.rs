//! What sets each civilization apart: two traits and a unique unit.
//!
//! Traits give small, steady advantages in every city (more gold, science, shields, food or
//! contentment) or in war (troops promoted twice as often). A civilization's unique unit takes the
//! place of one ordinary unit in its cities: stronger, and with an ability of its own (see
//! `unit::Ability`).
//! Both follow from the civilization's name, so they need no saving.

use crate::building::Building;
use crate::unit::UnitType;

#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Serialize, serde::Deserialize)]
pub enum Trait {
    /// Troops are promoted twice as often.
    Militaristic,
    /// +1 gold in every city.
    Commercial,
    /// +1 science in every city, and a free discovery on entering each new age.
    Scientific,
    /// +1 content citizen in every city, and revolutions take a turn less.
    Religious,
    /// +1 shield in every city.
    Industrious,
    /// +1 food in every city.
    Agricultural,
    /// GRIND (Civ III mode only; Conquests): naval units +1 move, coastal cities +1 commerce,
    /// half-price Harbor and Coastal Fortress (https://civilization.fandom.com/wiki/Seafaring_(Civ3)).
    /// Not in `ALL`, so the repo's name-hash draw is unchanged.
    Seafaring,
}

impl Trait {
    pub const ALL: [Trait; 6] = [Trait::Militaristic, Trait::Commercial, Trait::Scientific, Trait::Religious, Trait::Industrious, Trait::Agricultural];

    pub fn name(&self) -> &'static str {
        match self {
            Trait::Militaristic => "Militaristic",
            Trait::Commercial => "Commercial",
            Trait::Scientific => "Scientific",
            Trait::Religious => "Religious",
            Trait::Industrious => "Industrious",
            Trait::Agricultural => "Agricultural",
            Trait::Seafaring => "Seafaring",
        }
    }

    pub fn effect(&self) -> &'static str {
        match self {
            Trait::Militaristic => "troops are promoted twice as often, and each city supports one more unit free",
            Trait::Commercial => "+1 gold in every city",
            Trait::Scientific => "+1 science in every city, a free discovery in each new age",
            Trait::Religious => "+1 content in every city, shorter revolutions",
            Trait::Industrious => "+1 shield in every city",
            Trait::Agricultural => "+1 food in every city",
            Trait::Seafaring => "ships move one tile further, +1 commerce in coastal cities",
        }
    }
}

/// The traits a wonder speaks to. A people's golden age begins with its first wonder that matches
/// one of its own traits (or with the first victory of its unique unit over another people).
pub fn of_wonder(wonder: Building) -> &'static [Trait] {
    use Building as B;
    use Trait::*;
    if crate::unit::civ3_mode() {
        return civ3_of_wonder(wonder);
    }
    match wonder {
        B::Pyramids => &[Agricultural, Industrious],
        B::GreatLibrary => &[Scientific],
        B::HangingGardens => &[Agricultural],
        B::Colossus => &[Commercial],
        B::Oracle => &[Religious],
        B::GreatLighthouse => &[Commercial],
        B::GreatWall => &[Militaristic, Industrious],
        B::StatueOfZeus => &[Militaristic, Religious],
        B::Mausoleum => &[Religious],
        B::Copernicus => &[Scientific],
        B::SunTzu => &[Militaristic],
        B::MarcoPolo => &[Commercial],
        B::KingRichards => &[Industrious, Militaristic],
        B::Michelangelo => &[Religious],
        B::Leonardo => &[Scientific, Industrious],
        B::Bach => &[Religious],
        B::Magellan => &[Commercial],
        B::Newton => &[Scientific],
        B::AdamSmith => &[Commercial],
        B::Shakespeare => &[Agricultural],
        B::Darwin => &[Scientific],
        B::Liberty => &[Agricultural, Commercial],
        B::HooverDam => &[Industrious],
        B::Eiffel => &[Industrious, Commercial],
        B::Internet => &[Scientific, Commercial],
        B::Apollo => &[Scientific],
        B::CureForCancer => &[Agricultural, Scientific],
        B::Manhattan => &[Militaristic, Scientific],
        B::UnitedNations => &[Commercial, Religious],
        B::WomensSuffrage => &[Industrious, Religious],
        _ => &[],
    }
}

/// "Scientific and Commercial": the traits a wonder speaks to, for its description.
pub fn wonder_traits(wonder: Building) -> String {
    of_wonder(wonder).iter().map(|t| t.name()).collect::<Vec<_>>().join(" and ")
}

/// A civilization's two traits and its unique unit.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Character {
    pub traits: [Trait; 2],
    pub unique: UnitType,
}

impl Character {
    pub fn has(&self, t: Trait) -> bool {
        self.traits.contains(&t)
    }

    /// Extra (food, shields, gold, science) in each of its cities.
    pub fn city_bonus(&self) -> (u32, u32, u32, u32) {
        let n = |t: Trait| u32::from(self.has(t));
        (n(Trait::Agricultural), n(Trait::Industrious), n(Trait::Commercial), n(Trait::Scientific))
    }

    /// LOCAL A/B (BALANCE_CIV3_TRAITS=1): Civ III's city-centre rule for Industrious (+1 shield
    /// from size 13) and Commercial (+1 from size 7, +2 from size 13); otherwise `city_bonus`.
    pub fn city_bonus_sized(&self, size: u32) -> (u32, u32, u32, u32) {
        if crate::unit::civ3_mode() {
            // Civ III (Conquests): Industrious +1 shield in a metropolis centre (size 13+);
            // Commercial +2 commerce at size 7-12, +3 at 13+ (https://civilization.fandom.com/wiki/Commercial_(Civ3));
            // Scientific has no per-city science; Agricultural keeps the repo's +1 food.
            let n = |t: Trait| u32::from(self.has(t));
            let ind = n(Trait::Industrious) * u32::from(size >= 13);
            let com = n(Trait::Commercial) * if size >= 13 { 3 } else if size >= 7 { 2 } else { 0 };
            return (n(Trait::Agricultural), ind, com, 0);
        }
        if !crate::unit::switch("BALANCE_CIV3_TRAITS") {
            return self.city_bonus();
        }
        let n = |t: Trait| u32::from(self.has(t));
        let ind = n(Trait::Industrious) * u32::from(size >= 13);
        let com = n(Trait::Commercial) * (u32::from(size >= 7) + u32::from(size >= 13));
        (n(Trait::Agricultural), ind, com, n(Trait::Scientific))
    }

    #[allow(dead_code)]
    fn _unused(&self) -> (u32, u32, u32, u32) {
        let n = |t: Trait| u32::from(self.has(t));
        (n(Trait::Agricultural), n(Trait::Industrious), n(Trait::Commercial), n(Trait::Scientific))
    }

    /// Extra content citizens in each of its cities.
    pub fn content(&self) -> u32 {
        if crate::unit::civ3_mode() {
            // Civ III's Religious trait gives half-price temples and cathedrals, not a free content citizen.
            return 0;
        }
        u32::from(self.has(Trait::Religious))
    }

    /// Chance a victorious unit of this level is promoted (twice the usual for a militaristic
    /// people; see [`crate::combat::promotion_chance`]).
    pub fn promotion_chance(&self, level: u8, against_barbarians: bool) -> f64 {
        crate::combat::promotion_chance(level, self.has(Trait::Militaristic), against_barbarians)
    }

    /// Whether a wonder speaks to one of its traits (and so can begin its golden age).
    pub fn admires(&self, wonder: Building) -> bool {
        of_wonder(wonder).iter().any(|t| self.has(*t))
    }

    /// "Militaristic and Commercial".
    pub fn describe(&self) -> String {
        format!("{} and {}", self.traits[0].name(), self.traits[1].name())
    }
}

/// The character of the civilization with this name (any civilization not listed gets one drawn
/// from its name, so it is always the same).
pub fn of(name: &str) -> Character {
    if let Some(c) = overrides().read().ok().and_then(|m| m.get(name.trim_start_matches("the ")).copied()) {
        return c;
    }
    use Trait::*;
    use UnitType as U;
    let key = name.trim_start_matches("the ");
    let (traits, unique) = match key {
        "Rome" => ([Militaristic, Commercial], U::Praetorian),
        "Carthage" => ([Commercial, Militaristic], U::Numidian),
        "China" if crate::unit::civ3_mode() => ([Militaristic, Industrious], U::ChuKoNu),
        "China" => ([Militaristic, Scientific], U::ChuKoNu),
        "Egypt" => ([Religious, Industrious], U::RoyalChariot),
        // GRIND: Conquests England is Commercial and Seafaring (https://civilization.fandom.com/wiki/Seafaring_(Civ3)).
        "England" if crate::unit::civ3_mode() => ([Commercial, Seafaring], U::ManOWar),
        "England" => ([Commercial, Scientific], U::ManOWar),
        // MODERN (Civ III mode): the Modern Nations pack in Civ III terms. The United Kingdom plays as Civ III's
        // England (Commercial, Seafaring; Man-O-War); Mexico, which takes the Aztecs' place, as Civ III's
        // Aztecs (Agricultural, Militaristic; Jaguar Warrior; https://civilization.fandom.com/wiki/Aztecs_(Civ3)).
        // Canada, Brazil and Australia are not in Civ III and keep the repo's characters (proxy).
        "United Kingdom" if crate::unit::civ3_mode() => ([Commercial, Seafaring], U::ManOWar),
        "Mexico" if crate::unit::civ3_mode() => ([Agricultural, Militaristic], U::JaguarWarrior),
        "France" => ([Commercial, Religious], U::Musketeer),
        "Greece" => ([Scientific, Commercial], U::Hoplite),
        "India" => ([Religious, Commercial], U::WarElephant),
        "Japan" => ([Militaristic, Religious], U::Samurai),
        "Macedon" => ([Militaristic, Scientific], U::Companion),
        "Mali" => ([Commercial, Agricultural], U::Mandekalu),
        "Muscovy" => ([Industrious, Agricultural], U::Cossack),
        "Mongols" => ([Militaristic, Agricultural], U::Keshik),
        "Persia" => ([Scientific, Industrious], U::ImmortalGuard),
        "Songhai" => ([Commercial, Agricultural], U::AskiaRider),
        "Spain" => ([Religious, Militaristic], U::Conquistador),
        "Aztecs" => ([Militaristic, Religious], U::JaguarWarrior),
        "Gauls" => ([Militaristic, Agricultural], U::GallicSwordsman),
        "Inca" => ([Agricultural, Industrious], U::Chasqui),
        "Ottomans" => ([Militaristic, Scientific], U::Sipahi),
        "Seleucids" => ([Scientific, Militaristic], U::Cataphract),
        // The Modern Nations expansion's peoples.
        "United States" => ([Industrious, Militaristic], U::Marine),
        "United Kingdom" => ([Commercial, Scientific], U::Commando),
        "Germany" => ([Industrious, Scientific], U::Panzer),
        "Russia" => ([Militaristic, Industrious], U::GuardsRifleman),
        "Brazil" => ([Agricultural, Commercial], U::Bandeirante),
        "Australia" => ([Agricultural, Industrious], U::LightHorse),
        "Canada" => ([Agricultural, Scientific], U::Mountie),
        "Mexico" => ([Religious, Agricultural], U::Charro),
        // The Age of Revolution and World Wars expansions' peoples, and their names in other periods.
        "Prussia" => ([Militaristic, Scientific], U::BlackHussar),
        "Austria" | "Austria-Hungary" => ([Commercial, Religious], U::Grenzer),
        "Italy" => ([Religious, Commercial], U::Bersaglieri),
        "Great Britain" => ([Commercial, Scientific], U::ManOWar),
        "Soviet Union" => ([Militaristic, Industrious], U::GuardsRifleman),
        // Peoples of the period scenarios.
        "Iroquois" => ([Militaristic, Agricultural], U::JaguarWarrior),
        "Argentina" => ([Agricultural, Commercial], U::Charro),
        _ => {
            let seed = key.bytes().fold(7u32, |h, b| h.wrapping_mul(31).wrapping_add(b as u32));
            let first = Trait::ALL[(seed % 6) as usize];
            let second = Trait::ALL[((seed / 6) % 5 + 1 + seed % 6) as usize % 6];
            // A people the game does not know draws one of the older peoples' units, never a modern one.
            let pool: Vec<UnitType> = UnitType::ALL
                .into_iter()
                .filter(|u| u.unique_base().is_some_and(|b| b.required_tech().is_none_or(|t| t.era() <= crate::tech::Era::Middle)))
                .collect();
            ([first, second], pool[(seed / 30) as usize % pool.len()])
        }
    };
    // A theme without unique units: every people trains the ordinary units.
    let unique = if crate::theme::unique_units() { unique } else { U::Infantry };
    Character { traits, unique }
}

impl Character {
    /// Its unique unit, if the game has unique units and it has one.
    pub fn unique_unit(&self) -> Option<UnitType> {
        Some(self.unique).filter(|u| u.unique_base().is_some())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_civilization_has_two_different_traits() {
        for name in ["Rome", "the Aztecs", "Atlantis", "Nowhere", "the Observers", ""] {
            let c = of(name);
            assert_ne!(c.traits[0], c.traits[1], "{name}");
        }
        assert_eq!(of("the Inca"), of("Inca"));
        assert_eq!(of("Rome").unique, UnitType::Praetorian);
        assert_eq!(UnitType::Praetorian.unique_base(), Some(UnitType::Legion));
        assert_eq!(of("Rome").city_bonus(), (0, 0, 1, 0));
        assert_eq!(of("Egypt").content(), 1);
        assert!(of("Rome").promotion_chance(0, false) > of("Egypt").promotion_chance(0, false));
    }

    #[test]
    fn every_wonder_speaks_to_a_trait_and_every_trait_has_ancient_wonders() {
        let wonders: Vec<Building> = Building::ALL.into_iter().filter(|b| b.is_wonder()).collect();
        for w in &wonders {
            assert!(!of_wonder(*w).is_empty(), "{w:?} speaks to no trait");
        }
        for t in Trait::ALL {
            let early = wonders.iter().filter(|w| of_wonder(**w).contains(&t) && w.required_tech().is_some_and(|tech| tech.era() == crate::tech::Era::Ancient)).count();
            assert!(early >= 1, "no ancient wonder for {t:?}");
        }
        assert!(of("Rome").admires(Building::Colossus) && !of("Rome").admires(Building::Oracle));
        assert_eq!(wonder_traits(Building::Leonardo), "Scientific and Industrious");
    }
}

// LOCAL BALANCE-SIM HOOK (not upstream): characters defined by a data pack at run time, by name.
static OVERRIDES: std::sync::OnceLock<std::sync::RwLock<std::collections::HashMap<String, Character>>> = std::sync::OnceLock::new();
fn overrides() -> &'static std::sync::RwLock<std::collections::HashMap<String, Character>> {
    OVERRIDES.get_or_init(Default::default)
}
/// Registers (or replaces) the character of the people with this name.
pub fn define(name: &str, character: Character) {
    overrides().write().unwrap().insert(name.trim_start_matches("the ").to_string(), character);
}
impl Trait {
    pub fn from_name(name: &str) -> Option<Trait> {
        // Seafaring is left out of ALL (the name-hash draw) but may be named in a faction pack.
        Trait::ALL.into_iter().chain([Trait::Seafaring]).find(|t| t.name().eq_ignore_ascii_case(name))
    }
}

// LOCAL CIV III MODE helpers.
/// Civ III's half-price buildings per trait (https://civilization.fandom.com/wiki/List_of_strengths_in_Civ3
/// and the trait pages), limited to buildings this game has.
pub fn civ3_cheap(ch: &Character, b: Building) -> bool {
    use Building as B;
    ch.traits.iter().any(|t| match t {
        Trait::Militaristic => matches!(b, B::Barracks | B::Walls | B::Harbor | B::CoastalFortress | B::Airport),
        Trait::Commercial => matches!(b, B::Marketplace | B::Bank | B::StockExchange | B::Harbor | B::Airport),
        Trait::Scientific => matches!(b, B::Library | B::University | B::ResearchLab),
        Trait::Religious => matches!(b, B::Temple | B::Cathedral),
        Trait::Seafaring => matches!(b, B::Harbor | B::CoastalFortress),
        // MODERN: Civ III's Agricultural half-price buildings (Aqueduct, Recycling Center; no Solar Plant here).
        Trait::Agricultural => matches!(b, B::Aqueduct | B::RecyclingCenter),
        _ => false,
    })
}
thread_local! {
    /// The character of the people whose city is producing (set around `City::process_production`).
    pub static PRODUCING: std::cell::Cell<Option<Character>> = const { std::cell::Cell::new(None) };
}
/// A building's cost for the people now producing it (half for its trait buildings in Civ III mode).
pub fn building_cost(b: Building) -> u32 {
    let base = b.cost();
    if !crate::unit::civ3_mode() || b.is_wonder() {
        return base;
    }
    match PRODUCING.with(|c| c.get()) {
        Some(ch) if civ3_cheap(&ch, b) => base.div_ceil(2),
        _ => base,
    }
}
static WONDER_TRAITS: std::sync::Mutex<Option<std::collections::HashMap<u32, Vec<Trait>>>> = std::sync::Mutex::new(None);
/// Civ III golden age by wonders: the people's great wonders, together, cover both its traits
/// (https://civilization.fandom.com/wiki/Golden_Age_(Civ3)). Records `wonder` for `owner`.
pub fn civ3_wonder_golden(owner: u32, ch: &Character, wonder: Building) -> bool {
    let mut g = WONDER_TRAITS.lock().unwrap();
    let seen = g.get_or_insert_with(Default::default).entry(owner).or_default();
    seen.extend(of_wonder(wonder).iter().copied());
    ch.traits.iter().all(|t| seen.contains(t))
}
/// LOCAL CIV III MODE: the great wonders' traits each people has gathered (kept in saves).
pub fn civ3_wonder_traits() -> std::collections::HashMap<u32, Vec<Trait>> {
    WONDER_TRAITS.lock().unwrap().clone().unwrap_or_default()
}
pub fn set_civ3_wonder_traits(traits: std::collections::HashMap<u32, Vec<Trait>>) {
    *WONDER_TRAITS.lock().unwrap() = Some(traits);
}
pub fn civ3_reset() {
    *WONDER_TRAITS.lock().unwrap() = None;
    crate::building::CIV3_APOLLO.lock().unwrap().clear();
}
/// Civ III starting techs per trait, or the tech here that unlocks the same thing.
pub fn civ3_start_techs(ch: &Character) -> Vec<crate::tech::Tech> {
    use crate::tech::Tech;
    ch.traits.iter().map(|t| match t {
        // GRIND: Civ III's own starting techs now that the tree has them; Japan starts with The Wheel.
        Trait::Militaristic if ch.unique == UnitType::Samurai => Tech::TheWheel,
        Trait::Militaristic => Tech::WarriorCode,
        Trait::Commercial => Tech::Alphabet,
        Trait::Scientific => Tech::BronzeWorking,
        Trait::Religious => Tech::CeremonialBurial,
        Trait::Industrious => Tech::Masonry,
        Trait::Agricultural => Tech::Pottery,
        Trait::Seafaring => Tech::Alphabet,
    }).chain(ch.has(Trait::Commercial).then_some(()).filter(|_| ch.has(Trait::Seafaring)).map(|_| Tech::Pottery)).collect()
}

/// GRIND (Civ III mode): the Golden Age wonder flags of Civ III (Conquests), from each trait page's
/// "Wonders that may trigger Golden Age" list (https://civilization.fandom.com/wiki/Commercial_(Civ3),
/// .../Industrious_(Civ3), .../Militaristic_(Civ3), .../Scientific_(Civ3), .../Religious_(Civ3),
/// .../Seafaring_(Civ3)). Copernicus, Marco Polo, King Richard's, Shakespeare, Liberty and Eiffel carry no flag.
pub fn civ3_of_wonder(wonder: Building) -> &'static [Trait] {
    use Building as B;
    use Trait::*;
    match wonder {
        // MODERN: Agricultural flags from https://civilization.fandom.com/wiki/Agricultural_(Civ3) (Pyramids,
        // Hanging Gardens, Hoover Dam, Internet, Cure for Cancer; Universal Suffrage is not in this game).
        B::Pyramids => &[Industrious, Religious, Agricultural],
        B::GreatLibrary => &[Scientific],
        B::HangingGardens => &[Industrious, Agricultural],
        B::Colossus => &[Commercial, Seafaring],
        B::Oracle => &[Religious],
        B::GreatLighthouse => &[Commercial, Seafaring],
        B::GreatWall => &[Militaristic, Industrious],
        B::StatueOfZeus => &[Militaristic, Religious],
        B::Mausoleum => &[Scientific, Seafaring],
        B::SunTzu => &[Militaristic],
        B::Michelangelo => &[Religious],
        B::Leonardo => &[Militaristic],
        B::Bach => &[Religious],
        B::Magellan => &[Commercial, Seafaring],
        B::Newton => &[Scientific],
        B::AdamSmith => &[Commercial, Seafaring],
        B::Darwin => &[Scientific],
        B::HooverDam => &[Industrious, Agricultural],
        B::Internet => &[Commercial, Industrious, Militaristic, Scientific, Religious, Seafaring, Agricultural],
        B::Apollo => &[Scientific],
        B::CureForCancer => &[Scientific, Agricultural],
        B::Manhattan => &[Militaristic, Industrious],
        B::UnitedNations => &[Commercial],
        _ => &[],
    }
}

thread_local! {
    /// GRIND: owners with the Seafaring trait (set each turn in Civ III mode).
    pub static SEAFARING_OWNERS: std::cell::RefCell<std::collections::HashSet<u32>> = std::cell::RefCell::new(Default::default());
    /// GRIND: the city whose books are being drawn is a Seafaring coastal city (+1 commerce).
    pub static SEAFARING_COAST: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
/// GRIND (Civ III mode): a unique unit is trained at its own Civ III cost, not its base unit's.
pub fn unit_cost(u: crate::unit::UnitType) -> u32 {
    if crate::unit::civ3_mode() {
        if let Some(ch) = PRODUCING.with(|c| c.get()) {
            if ch.unique.unique_base() == Some(u) {
                return ch.unique.cost();
            }
        }
    }
    u.cost()
}
