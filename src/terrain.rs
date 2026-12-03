use bevy::prelude::*;
use hexx::Hex;
use rand::Rng;

#[derive(Component, Clone, serde::Serialize, serde::Deserialize)]
pub struct HexTile {
    pub coord: Hex,
    pub terrain: Terrain,
    pub improvements: Vec<Improvement>,
    pub resource: Option<Resource>,
}

#[derive(Clone, Copy, PartialEq, Debug, serde::Serialize, serde::Deserialize)]
pub enum Terrain {
    Water,
    Grassland,
    Plains,
    Desert,
    Hills,
    Mountain,
    Forest,
    /// Cold land near the poles (Civilization III): poor food, no farms.
    Tundra,
    /// Wet tropical forest: slow going and good cover; cleared, it becomes grassland.
    Jungle,
    /// Wetland: slow going; drained, it becomes grassland.
    Marsh,
    /// Civilization III: rich silt where a river crosses the desert - 3 food, but disease.
    FloodPlain,
    /// Civilization III: a mountain that may erupt - 3 shields, +80% defence, and danger nearby.
    Volcano,
}

#[derive(Clone, Copy, PartialEq, Debug, serde::Serialize, serde::Deserialize)]
pub enum Improvement {
    Farm,
    Mine,
    Road,
    /// Built over a road once Steam Power is known: movement along it is free.
    Railroad,
    /// Left by industry: the tile yields nothing until a worker cleans it up (a "build" of this
    /// removes it).
    Pollution,
    /// A fortress: troops in it defend as if behind city walls.
    Fortress,
}

/// What a resource is good for.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ResourceKind {
    /// Needed to build certain units and buildings.
    Strategic,
    /// Makes people content in every connected city.
    Luxury,
    /// Simply improves the yield of the city that owns the tile.
    Bonus,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, serde::Serialize, serde::Deserialize)]
pub enum Resource {
    Horses,
    Iron,
    Wine,
    Spices,
    Silk,
    Saltpeter,
    Coal,
    Oil,
    Rubber,
    Furs,
    Dyes,
    Incense,
    Ivory,
    Gems,
    Wheat,
    Cattle,
    Fish,
    Gold,
    /// Civilization III's light metal of the modern age (Rocketry).
    Aluminum,
    /// The fuel of the atom (Nuclear Fission).
    Uranium,
    /// A bonus of the sea.
    Whales,
    /// A bonus of the wild: forest, jungle and tundra.
    Game,
}

impl Terrain {
    pub fn name(&self) -> &'static str {
        crate::theme::rename(crate::theme::Kind::Terrain, self, self.base_name())
    }

    /// The name in the default (Earth) theme.
    pub fn base_name(&self) -> &'static str {
        match self {
            Terrain::Water => "Ocean",
            Terrain::Grassland => "Grassland",
            Terrain::Plains => "Plains",
            Terrain::Desert => "Desert",
            Terrain::Hills => "Hills",
            Terrain::Mountain => "Mountains",
            Terrain::Forest => "Forest",
            Terrain::Tundra => "Tundra",
            Terrain::Jungle => "Jungle",
            Terrain::Marsh => "Marsh",
            Terrain::FloodPlain => "Flood Plain",
            Terrain::Volcano => "Volcano",
        }
    }

    pub fn color(&self) -> Color {
        match self {
            Terrain::Water => Color::srgb(0.15, 0.35, 0.75),
            Terrain::Grassland => Color::srgb(0.25, 0.65, 0.25),
            Terrain::Plains => Color::srgb(0.7, 0.65, 0.35),
            Terrain::Desert => Color::srgb(0.85, 0.75, 0.4),
            Terrain::Hills => Color::srgb(0.55, 0.45, 0.25),
            Terrain::Mountain => Color::srgb(0.45, 0.45, 0.45),
            Terrain::Forest => Color::srgb(0.15, 0.45, 0.2),
            Terrain::Tundra => Color::srgb(0.62, 0.66, 0.6),
            Terrain::Jungle => Color::srgb(0.1, 0.38, 0.14),
            Terrain::Marsh => Color::srgb(0.34, 0.46, 0.36),
            Terrain::FloodPlain => Color::srgb(0.55, 0.55, 0.3),
            Terrain::Volcano => Color::srgb(0.4, 0.36, 0.33),
        }
    }


    /// Land that can be farmed (given fresh water: see `tiles::irrigable`).
    pub fn farmland(&self) -> bool {
        matches!(self, Terrain::Grassland | Terrain::Plains | Terrain::Desert | Terrain::Hills | Terrain::FloodPlain)
    }

    pub fn can_transform_to(&self) -> Option<Terrain> {
        match self {
            Terrain::Forest => Some(Terrain::Plains),
            Terrain::Desert => Some(Terrain::Plains),
            Terrain::Hills => Some(Terrain::Plains),
            Terrain::Jungle | Terrain::Marsh => Some(Terrain::Grassland),
            _ => None,
        }
    }
}

/// What a pillager wrecks first: the railroad, then a fortress, mine or farm, and the road last.
pub fn pillage_target(improvements: &[Improvement]) -> Option<Improvement> {
    [Improvement::Railroad, Improvement::Fortress, Improvement::Mine, Improvement::Farm, Improvement::Road].into_iter().find(|i| improvements.contains(i))
}

pub fn improvement_name(improvement: Improvement) -> &'static str {
    match improvement {
        Improvement::Farm => "farm",
        Improvement::Mine => "mine",
        Improvement::Road => "road",
        Improvement::Railroad => "railroad",
        Improvement::Pollution => "pollution",
        Improvement::Fortress => "fortress",
    }
}

impl Improvement {
    pub fn food_bonus(&self) -> u32 {
        match self {
            Improvement::Farm => 1,
            _ => 0,
        }
    }

    pub fn production_bonus(&self) -> u32 {
        match self {
            Improvement::Mine => 1,
            _ => 0,
        }
    }

    pub fn movement_cost_mod(&self) -> u32 {
        match self {
            Improvement::Road | Improvement::Railroad => 0,
            _ => 1,
        }
    }
}

impl Resource {
    /// Every resource, in declaration order (also the frame order of the icon atlas).
    pub const ALL: [Resource; 22] = [
        Resource::Horses, Resource::Iron, Resource::Wine, Resource::Spices, Resource::Silk, Resource::Saltpeter,
        Resource::Coal, Resource::Oil, Resource::Rubber, Resource::Furs, Resource::Dyes, Resource::Incense,
        Resource::Ivory, Resource::Gems, Resource::Wheat, Resource::Cattle, Resource::Fish, Resource::Gold,
        Resource::Aluminum, Resource::Uranium, Resource::Whales, Resource::Game,
    ];

    pub fn name(&self) -> &'static str {
        crate::theme::rename(crate::theme::Kind::Resource, self, self.base_name())
    }

    /// The name in the default (Earth) theme.
    pub fn base_name(&self) -> &'static str {
        match self {
            Resource::Horses => "Horses",
            Resource::Iron => "Iron",
            Resource::Wine => "Wine",
            Resource::Spices => "Spices",
            Resource::Silk => "Silk",
            Resource::Saltpeter => "Saltpeter",
            Resource::Coal => "Coal",
            Resource::Oil => "Oil",
            Resource::Rubber => "Rubber",
            Resource::Furs => "Furs",
            Resource::Dyes => "Dyes",
            Resource::Incense => "Incense",
            Resource::Ivory => "Ivory",
            Resource::Gems => "Gems",
            Resource::Wheat => "Wheat",
            Resource::Cattle => "Cattle",
            Resource::Fish => "Fish",
            Resource::Gold => "Gold",
            Resource::Aluminum => "Aluminum",
            Resource::Uranium => "Uranium",
            Resource::Whales => "Whales",
            Resource::Game => "Game",
        }
    }

    pub fn index(&self) -> usize {
        Resource::ALL.iter().position(|r| r == self).unwrap_or(0)
    }

    pub fn kind(&self) -> ResourceKind {
        match self {
            Resource::Horses | Resource::Iron | Resource::Saltpeter | Resource::Coal | Resource::Oil | Resource::Rubber | Resource::Aluminum | Resource::Uranium => ResourceKind::Strategic,
            Resource::Wheat | Resource::Cattle | Resource::Fish | Resource::Gold | Resource::Whales | Resource::Game => ResourceKind::Bonus,
            _ => ResourceKind::Luxury,
        }
    }

    pub fn is_strategic(&self) -> bool {
        self.kind() == ResourceKind::Strategic
    }

    pub fn is_luxury(&self) -> bool {
        self.kind() == ResourceKind::Luxury
    }

    pub fn happiness_bonus(&self) -> u32 {
        if self.is_luxury() { 1 } else { 0 }
    }

    /// Technology needed before the resource can be seen on the map and used.
    pub fn reveal_tech(&self) -> Option<crate::tech::Tech> {
        use crate::tech::Tech;
        match self {
            Resource::Horses => Some(Tech::AnimalHusbandry),
            Resource::Iron => Some(Tech::IronWorking),
            Resource::Saltpeter => Some(Tech::Gunpowder),
            Resource::Coal => Some(Tech::SteamPower),
            Resource::Oil => Some(Tech::Refining),
            Resource::Rubber => Some(Tech::ReplaceableParts),
            Resource::Aluminum => Some(Tech::Rocketry),
            Resource::Uranium => Some(Tech::NuclearFission),
            _ => None,
        }
    }

    /// Extra (food, shields, gold) a bonus resource gives the city whose land it lies in.
    pub fn bonus_yield(&self) -> (u32, u32, u32) {
        match self {
            Resource::Wheat => (2, 0, 0),
            Resource::Cattle => (1, 1, 0),
            Resource::Fish => (2, 0, 0),
            Resource::Gold => (0, 0, 3),
            Resource::Whales => (1, 1, 1),
            Resource::Game => (2, 0, 0),
            _ => (0, 0, 0),
        }
    }
}

impl HexTile {
    /// A road or a railroad (a railroad is built over a road and works as one too).
    pub fn has_road(&self) -> bool {
        self.improvements.contains(&Improvement::Road) || self.has_railroad()
    }

    pub fn is_polluted(&self) -> bool {
        self.improvements.contains(&Improvement::Pollution)
    }

    pub fn has_railroad(&self) -> bool {
        self.improvements.contains(&Improvement::Railroad)
    }

    pub fn add_improvement(&mut self, imp: Improvement) {
        if !self.improvements.contains(&imp) {
            self.improvements.push(imp);
        }
    }

    pub fn transform_terrain(&mut self) -> bool {
        if let Some(new_terrain) = self.terrain.can_transform_to() {
            self.terrain = new_terrain;
            true
        } else {
            false
        }
    }
}

pub fn random_terrain(rng: &mut impl Rng) -> Terrain {
    match rng.gen_range(0..100) {
        0..=15 => Terrain::Water,
        16..=40 => Terrain::Grassland,
        41..=60 => Terrain::Plains,
        61..=75 => Terrain::Forest,
        76..=88 => Terrain::Hills,
        89..=95 => Terrain::Desert,
        _ => Terrain::Mountain,
    }
}

/// Scatters resources according to the terrain they are found in.
pub fn random_resource(rng: &mut impl Rng, terrain: Terrain) -> Option<Resource> {
    use crate::terrain::Resource::*;
    let (chance, options): (u32, &[Resource]) = match terrain {
        Terrain::Water => (6, &[Fish, Fish, Whales]),
        Terrain::Grassland => (13, &[Horses, Cattle, Wheat, Wine, Dyes, Cattle, Wheat]),
        Terrain::Plains => (13, &[Horses, Wheat, Ivory, Oil, Cattle, Wheat, Wine]),
        Terrain::Desert => (14, &[Saltpeter, Oil, Incense, Saltpeter, Oil, Gold, Uranium, Aluminum]),
        Terrain::Forest => (15, &[Rubber, Furs, Silk, Spices, Dyes, Coal, Furs, Spices, Game, Game]),
        Terrain::Hills => (18, &[Iron, Coal, Saltpeter, Wine, Incense, Gems, Gold, Iron, Coal, Aluminum]),
        Terrain::Mountain => (18, &[Iron, Gold, Gems, Coal, Iron, Uranium, Aluminum]),
        Terrain::Tundra => (16, &[Furs, Oil, Furs, Game, Uranium]),
        Terrain::Jungle => (17, &[Rubber, Gems, Spices, Ivory, Dyes, Silk, Game]),
        Terrain::Marsh => (12, &[Oil, Dyes, Spices]),
        // Civilization III: flood plains can hold wheat; volcanic slopes the mountain's ores.
        Terrain::FloodPlain => (14, &[Wheat]),
        Terrain::Volcano => (18, &[Iron, Gold, Gems, Coal, Aluminum]),
    };
    (rng.gen_range(0..100) < chance).then(|| options[rng.gen_range(0..options.len())])
}

#[cfg(test)]
mod pillage_tests {
    use super::*;

    #[test]
    fn civ_threes_resources_are_all_here() {
        assert_eq!(Resource::ALL.len(), 22);
        assert!(Resource::Aluminum.is_strategic() && Resource::Uranium.is_strategic());
        assert_eq!(Resource::Whales.kind(), ResourceKind::Bonus);
        assert_eq!(Resource::Game.bonus_yield(), (2, 0, 0));
        assert_eq!(Resource::Uranium.reveal_tech(), Some(crate::tech::Tech::NuclearFission));
        assert!(crate::unit::UnitType::NuclearMissile.required_resources().contains(&Resource::Uranium));
        assert!(crate::building::Building::SpaceStructure.required_resources().contains(&Resource::Aluminum));
        // Every resource has an icon frame in order.
        assert!(Resource::ALL.iter().enumerate().all(|(i, r)| r.index() == i));
    }

    #[test]
    fn pillagers_wreck_rails_and_works_before_roads() {
        assert_eq!(pillage_target(&[Improvement::Road, Improvement::Farm]), Some(Improvement::Farm));
        assert_eq!(pillage_target(&[Improvement::Road, Improvement::Railroad, Improvement::Mine]), Some(Improvement::Railroad));
        assert_eq!(pillage_target(&[Improvement::Road]), Some(Improvement::Road));
        assert_eq!(pillage_target(&[Improvement::Pollution]), None);
    }
}

/// Civilization III's waters: coast beside land, sea a tile further out, ocean beyond; and lakes,
/// small bodies of fresh water shut in by land.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum WaterKind {
    Coast,
    Sea,
    Ocean,
    Lake,
}

impl WaterKind {
    pub fn name(&self) -> &'static str {
        match self {
            WaterKind::Coast => "Coast",
            WaterKind::Sea => "Sea",
            WaterKind::Ocean => "Ocean",
            WaterKind::Lake => "Lake",
        }
    }

    /// Food, shields, commerce (https://civilization.fandom.com/wiki/List_of_terrains_in_Civ3).
    pub fn yields(&self) -> (u32, u32, u32) {
        match self {
            WaterKind::Coast => (1, 0, 2),
            WaterKind::Sea => (1, 0, 1),
            WaterKind::Ocean => (0, 0, 0),
            WaterKind::Lake => (2, 0, 2),
        }
    }
}

/// A body of water of at most this many tiles, shut in by land, is a lake.
pub const LAKE_SIZE: usize = 12;

/// How far out a water tile lies: 1 coast (land beside it), 2 sea (land within two tiles), 3 ocean.
pub fn water_depth(at: hexx::Hex, is_land: impl Fn(hexx::Hex) -> bool) -> u8 {
    if at.all_neighbors().iter().any(|n| is_land(*n)) {
        1
    } else if hexx::shapes::hexagon(at, 2).any(|n| is_land(n)) {
        2
    } else {
        3
    }
}

/// The kind of every water tile: lakes (bodies of at most [`LAKE_SIZE`] tiles), and by distance from
/// land coast, sea and ocean. `land` is every land tile of the map.
pub fn classify_water(water: &std::collections::HashSet<hexx::Hex>, land: &std::collections::HashSet<hexx::Hex>) -> std::collections::HashMap<hexx::Hex, WaterKind> {
    let mut kinds = std::collections::HashMap::new();
    let mut seen = std::collections::HashSet::new();
    for start in water {
        if !seen.insert(*start) {
            continue;
        }
        let mut body = vec![*start];
        let mut i = 0;
        while i < body.len() {
            for n in body[i].all_neighbors() {
                if water.contains(&n) && seen.insert(n) {
                    body.push(n);
                }
            }
            i += 1;
        }
        // A lake is shut in by land: every tile around the body is land (none off the map).
        let shut_in = body.iter().all(|h| h.all_neighbors().iter().all(|n| water.contains(n) || land.contains(n)));
        for h in body.iter().copied() {
            let kind = if body.len() <= LAKE_SIZE && shut_in {
                WaterKind::Lake
            } else {
                match water_depth(h, |n| land.contains(&n)) {
                    1 => WaterKind::Coast,
                    2 => WaterKind::Sea,
                    _ => WaterKind::Ocean,
                }
            };
            kinds.insert(h, kind);
        }
    }
    kinds
}

#[cfg(test)]
mod water_tests {
    use super::*;
    use hexx::Hex;
    use std::collections::HashSet;

    #[test]
    fn coast_sea_ocean_and_lakes() {
        // Land at x <= 0, open water beyond; a pond of one tile inside the land at (-3, 0).
        let all: Vec<Hex> = hexx::shapes::hexagon(Hex::ZERO, 8).collect();
        let pond = Hex::new(-3, 0);
        let water: HashSet<Hex> = all.iter().copied().filter(|h| h.x > 0 || *h == pond).collect();
        let land: HashSet<Hex> = all.iter().copied().filter(|h| !water.contains(h)).collect();
        let kinds = classify_water(&water, &land);
        assert_eq!(kinds[&pond], WaterKind::Lake);
        assert_eq!(kinds[&Hex::new(1, 0)], WaterKind::Coast);
        assert_eq!(kinds[&Hex::new(2, 0)], WaterKind::Sea);
        assert_eq!(kinds[&Hex::new(5, 0)], WaterKind::Ocean);
    }
}
