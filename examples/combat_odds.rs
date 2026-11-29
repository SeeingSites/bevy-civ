//! LOCAL: exact combat odds (bevy_civ::combat::odds) for every base unit matchup, per cost.
//! cargo run --release --example combat_odds > odds.csv
use bevy_civ::combat::{odds, Ground, Side};
use bevy_civ::terrain::Terrain;
use bevy_civ::unit::UnitType as U;

fn main() {
    let attackers = [U::Warrior, U::Archer, U::Horseman, U::WarChariot, U::Legion, U::Immortal, U::Knight, U::Longbowman, U::Cavalry, U::Rifleman, U::Infantry, U::Tank, U::ModernArmor];
    let defenders = [U::Warrior, U::Spearman, U::Phalanx, U::Pikeman, U::Musketman, U::Rifleman, U::Infantry, U::MechInfantry];
    let grounds: [(&str, Ground); 4] = [
        ("open", Ground::open(Terrain::Grassland)),
        ("hills_fort", Ground { fortified: true, ..Ground::open(Terrain::Hills) }),
        ("city6_fort", Ground { fortified: true, city: Some(6), ..Ground::open(Terrain::Grassland) }),
        ("city_walls_fort", Ground { fortified: true, walls: true, city: Some(4), ..Ground::open(Terrain::Grassland) }),
    ];
    println!("ground,attacker,a_cost,a_tech,defender,d_cost,d_tech,win,retreat,loss,expected_shield_trade");
    for (gname, g) in grounds {
        for a in attackers {
            for d in defenders {
                let o = odds(&Side { kind: a, hp: 3, level: 0, led: false, members: 1 }, &Side { kind: d, hp: 3, level: 0, led: false, members: 1 }, &g);
                // shields destroyed per shield lost (attacker loses only on 'loss')
                let trade = (o.win * d.cost() as f64) / (o.loss * a.cost() as f64).max(1e-9);
                println!("{gname},{},{},{:?},{},{},{:?},{:.3},{:.3},{:.3},{:.2}", a.name(), a.cost(), a.required_tech().map(|t| t.name()), d.name(), d.cost(), d.required_tech().map(|t| t.name()), o.win, o.retreat, o.loss, trade);
            }
        }
    }
}
