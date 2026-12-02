//! Sound effects. Game and interface code send `Sfx` events; one system plays them when sound is on.
//!
//! Sound can be switched off three ways: the "Sound" button or the V key in game (remembered
//! between sessions), or building without the `audio` feature, which leaves out audio entirely.

use bevy::prelude::*;
use serde::{Deserialize, Serialize};

use bevy_civ::save::{read_setting, write_setting};
use bevy_civ::unit::Domain;

#[derive(Event, Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Sfx {
    /// An interface button.
    Click,
    /// A unit or city picked on the map, opening its report.
    Select,
    /// Troops ordered to move.
    March,
    /// A ship ordered to move.
    Sail,
    /// An aircraft ordered to move.
    Fly,
    /// A fight on the map.
    Battle,
}

impl Sfx {
    /// The movement sound for a kind of unit.
    pub fn moving(domain: Domain) -> Self {
        match domain {
            Domain::Land => Sfx::March,
            Domain::Sea => Sfx::Sail,
            Domain::Air => Sfx::Fly,
        }
    }

    #[cfg(feature = "audio")]
    const ALL: [Sfx; 6] = [Sfx::Click, Sfx::Select, Sfx::March, Sfx::Sail, Sfx::Fly, Sfx::Battle];

    #[cfg(feature = "audio")]
    fn file(self) -> &'static str {
        match self {
            Sfx::Click => "sounds/click.wav",
            Sfx::Select => "sounds/select.wav",
            Sfx::March => "sounds/march.wav",
            Sfx::Sail => "sounds/sail.wav",
            Sfx::Fly => "sounds/fly.wav",
            Sfx::Battle => "sounds/battle.wav",
        }
    }
}

const SETTINGS_KEY: &str = "sound.json";

/// The player's sound preference, saved whenever it changes.
#[derive(Resource, Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
pub struct SoundSettings {
    pub enabled: bool,
    /// 0.0 to 1.0.
    pub volume: f32,
    /// Background music (played only while sound is on).
    #[serde(default = "music_default")]
    pub music: bool,
}

fn music_default() -> bool {
    true
}

impl Default for SoundSettings {
    fn default() -> Self {
        Self { enabled: true, volume: 0.6, music: true }
    }
}

impl SoundSettings {
    fn load() -> Self {
        read_setting(SETTINGS_KEY).and_then(|json| serde_json::from_str(&json).ok()).unwrap_or_default()
    }

    pub fn toggle(&mut self) {
        self.enabled = !self.enabled;
        self.save();
    }

    pub fn toggle_music(&mut self) {
        self.music = !self.music;
        self.save();
    }

    fn save(&self) {
        if let Ok(json) = serde_json::to_string(self) {
            write_setting(SETTINGS_KEY, &json);
        }
    }

    /// Whether this build can make sound at all.
    pub const AVAILABLE: bool = cfg!(feature = "audio");
}

pub struct SfxPlugin;

impl Plugin for SfxPlugin {
    fn build(&self, app: &mut App) {
        app.add_event::<Sfx>().insert_resource(SoundSettings::load());
        #[cfg(feature = "audio")]
        app.add_systems(Startup, load_sounds).add_systems(Last, (play_sounds, play_music));
    }
}

#[cfg(feature = "audio")]
#[derive(Resource)]
struct Sounds(std::collections::HashMap<Sfx, Handle<AudioSource>>);

/// What the music is about: the title theme on the menu; in a game, the player's age, in peace or
/// at war. Each has a piece of its own (tools/audio/music.cjs writes them).
#[cfg(feature = "audio")]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Mood {
    Title,
    Peace(bevy_civ::tech::Era),
    War(bevy_civ::tech::Era),
}

#[cfg(feature = "audio")]
impl Mood {
    fn file(self) -> String {
        use bevy_civ::tech::Era;
        let age = |era: Era| match era {
            Era::Ancient => "ancient",
            Era::Middle => "middle",
            Era::Industrial => "industrial",
            Era::Modern => "modern",
        };
        match self {
            Mood::Title => "music/title.ogg".into(),
            Mood::Peace(era) => format!("music/{}_peace.ogg", age(era)),
            Mood::War(era) => format!("music/{}_war.ogg", age(era)),
        }
    }
}

/// The background music: the piece playing (and what it is about), and when the next may start.
#[cfg(feature = "audio")]
#[derive(Resource, Default)]
struct Music {
    playing: Option<(Entity, Mood)>,
    /// Fading out (towards a change of mood), from this time.
    fading_since: Option<f32>,
    /// Silence between pieces, until this time.
    rest_until: f32,
    /// When the piece's sound first reached the speakers (its fade-in counts from there).
    started_at: Option<f32>,
}

/// The background music player, while it plays.
#[cfg(feature = "audio")]
#[derive(Component)]
struct MusicPlayer;

#[cfg(feature = "audio")]
fn load_sounds(mut commands: Commands, assets: Res<AssetServer>) {
    commands.insert_resource(Sounds(Sfx::ALL.into_iter().map(|sfx| (sfx, assets.load(sfx.file()))).collect()));
    commands.insert_resource(Music::default());
}

/// How loud the music plays against the effects.
#[cfg(feature = "audio")]
const MUSIC_LEVEL: f32 = 0.35;
#[cfg(feature = "audio")]
const FADE_IN: f32 = 2.0;
#[cfg(feature = "audio")]
const FADE_OUT: f32 = 2.5;

/// Plays the piece that fits: the title theme on the menu; in a game, the player's age, and its
/// war piece while they are at war with another people. A change of mood fades the piece out and
/// the new one in; between plays of a piece there is a rest, so it does not drone on.
#[cfg(feature = "audio")]
#[allow(clippy::too_many_arguments)]
fn play_music(
    time: Res<Time>,
    settings: Res<SoundSettings>,
    state: Res<State<crate::AppState>>,
    (tech, diplomacy, civs): (Option<Res<bevy_civ::tech::TechState>>, Option<Res<bevy_civ::diplomacy::Diplomacy>>, Option<Res<bevy_civ::ai::Civilizations>>),
    music: Option<ResMut<Music>>,
    assets: Res<AssetServer>,
    players: Query<(), With<MusicPlayer>>,
    sinks: Query<&AudioSink, With<MusicPlayer>>,
    mut commands: Commands,
) {
    let Some(mut music) = music else { return };
    let now = time.elapsed_secs();
    let on = settings.enabled && settings.music && settings.volume > 0.0;
    let wanted = match state.get() {
        crate::AppState::Menu => Mood::Title,
        _ => {
            let era = tech.map(|t| t.era()).unwrap_or(bevy_civ::tech::Era::Ancient);
            let at_war = match (&diplomacy, &civs) {
                (Some(d), Some(c)) => c.players.iter().any(|p| p.id != crate::PLAYER && !p.eliminated && d.get_treaty(crate::PLAYER, p.id) == bevy_civ::diplomacy::Treaty::War),
                _ => false,
            };
            if at_war { Mood::War(era) } else { Mood::Peace(era) }
        }
    };
    let level = settings.volume * MUSIC_LEVEL;

    if let Some((entity, mood)) = music.playing {
        if !on {
            commands.entity(entity).despawn_recursive();
            *music = Music::default();
            return;
        }
        // The piece ended (its player despawns itself): rest a while before the next.
        if players.get(entity).is_err() {
            music.playing = None;
            music.fading_since = None;
            music.rest_until = now + 12.0 + (now * 7.3).fract() * 18.0;
            return;
        }
        if mood != wanted && music.fading_since.is_none() {
            music.fading_since = Some(now);
        }
        let Ok(sink) = sinks.get(entity) else { return };
        match music.fading_since {
            Some(since) => {
                let left = 1.0 - (now - since) / FADE_OUT;
                if left <= 0.0 {
                    commands.entity(entity).despawn_recursive();
                    music.playing = None;
                    music.fading_since = None;
                    // A change of mood: the new piece after a breath.
                    music.rest_until = now + 1.0;
                } else {
                    sink.set_volume(level * left);
                }
            }
            None => {
                // Fade in, then follow the volume setting.
                let started = *music.started_at.get_or_insert(now);
                let target = level * ((now - started) / FADE_IN).min(1.0);
                if (sink.volume() - target).abs() > 0.001 {
                    sink.set_volume(target);
                }
            }
        }
        return;
    }
    if on && now >= music.rest_until {
        let entity = commands
            .spawn((
                MusicPlayer,
                AudioPlayer::<AudioSource>(assets.load(wanted.file())),
                PlaybackSettings::DESPAWN.with_volume(bevy::audio::Volume::new(0.0)),
            ))
            .id();
        music.playing = Some((entity, wanted));
        music.started_at = None;
    }
}

/// Plays each requested sound once per frame, however many times it was asked for.
#[cfg(feature = "audio")]
fn play_sounds(mut events: EventReader<Sfx>, settings: Res<SoundSettings>, sounds: Option<Res<Sounds>>, mut commands: Commands) {
    let Some(sounds) = sounds.filter(|_| settings.enabled && settings.volume > 0.0) else {
        events.clear();
        return;
    };
    let mut played = Vec::new();
    for sfx in events.read() {
        if played.contains(sfx) {
            continue;
        }
        played.push(*sfx);
        if let Some(handle) = sounds.0.get(sfx) {
            commands.spawn((
                AudioPlayer(handle.clone()),
                PlaybackSettings::DESPAWN.with_volume(bevy::audio::Volume::new(settings.volume)),
            ));
        }
    }
}
