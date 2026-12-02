//! Online play on the desktop: the same server and invitations as the web page (see
//! `web/index.html` and `worker/online.js`), reached over HTTPS from a background thread.
//!
//! The games this player sits at are kept in `online-games.json` in the data folder. The start menu
//! lists them with whose move it is; "Play your move" fetches the latest turn and loads it through
//! the same path as a saved game; ending the turn uploads it (or, for a new game, creates it on the
//! server, copies the invitation links to the clipboard and writes them beside the saves).

use std::sync::Mutex;

use base64::Engine;
use bevy::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The server, as the web build is served from it (`BEVY_CIV_SERVER` overrides it, e.g. for a
/// local `wrangler dev`).
const SERVER: &str = "https://bevy-civ.seeingsites.workers.dev";
const GAMES_FILE: &str = "online-games.json";

fn server() -> String {
    std::env::var("BEVY_CIV_SERVER").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| SERVER.to_string())
}

/// A game this player sits at: its id, their seat and the secret that lets them move.
#[derive(Clone, Serialize, Deserialize)]
pub struct Entry {
    pub game: String,
    pub seat: u32,
    pub token: String,
    #[serde(default)]
    pub title: String,
    /// The version of the game this player's current copy was fetched at (sent with their turn).
    #[serde(default)]
    pub version: Option<u64>,
}

/// What the menu shows of one game.
#[derive(Clone, Default)]
pub struct Row {
    pub text: String,
    pub your_move: bool,
    /// The server no longer has it (deleted, or not this invitation).
    pub gone: bool,
    /// This player still plays their people (may resign).
    pub playing: bool,
    /// This player started the game (may delete it).
    pub host: bool,
    /// The player to move is past the deadline: anyone else may hand them to the computer.
    pub can_skip: bool,
}

/// What a player may do to an online game from the start menu (as on the web page).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Act {
    /// Leave the game: your people pass to the computer.
    Resign,
    /// Hand the player who missed the deadline to the computer.
    Skip,
    /// End the game for everyone (the host only).
    Delete,
}

impl Act {
    fn path(self) -> &'static str {
        match self {
            Act::Resign => "resign",
            Act::Skip => "skip",
            Act::Delete => "delete",
        }
    }

    /// The button's label (and, once pressed, the one that confirms it).
    pub fn label(self, confirming: bool) -> &'static str {
        match (self, confirming) {
            (Act::Resign, false) => "Resign",
            (Act::Resign, true) => "Confirm resign",
            (Act::Skip, _) => "Hand to the computer",
            (Act::Delete, false) => "Delete",
            (Act::Delete, true) => "Confirm delete",
        }
    }
}

/// The lobby: the games, what the server last said of each, and a message for the player.
#[derive(Default)]
pub struct Lobby {
    pub entries: Vec<Entry>,
    pub rows: Vec<Row>,
    pub notice: Option<String>,
    /// Something changed since the menu was drawn.
    pub dirty: bool,
    /// Messages for the game's log (turns sent or refused while playing).
    pub log: Vec<String>,
    /// The turn has gone (or the game was created): back to the start menu, as the web page does.
    back: bool,
    /// An action waiting for its second press (resigning and deleting cannot be undone).
    pub confirm: Option<(usize, Act)>,
    loaded: bool,
}

static LOBBY: Mutex<Lobby> = Mutex::new(Lobby { entries: Vec::new(), rows: Vec::new(), notice: None, dirty: false, log: Vec::new(), back: false, confirm: None, loaded: false });

fn lobby() -> std::sync::MutexGuard<'static, Lobby> {
    let mut l = LOBBY.lock().unwrap_or_else(|e| e.into_inner());
    if !l.loaded {
        l.loaded = true;
        l.entries = bevy_civ::save::read_data(GAMES_FILE).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        l.rows = vec![Row { text: "checking...".into(), ..default() }; l.entries.len()];
    }
    l
}

fn keep(l: &Lobby) {
    if let Ok(text) = serde_json::to_string_pretty(&l.entries) {
        let _ = std::fs::write(bevy_civ::save::data_path(GAMES_FILE), text);
    }
}

fn say(text: impl Into<String>) {
    let mut l = lobby();
    l.notice = Some(text.into());
    l.dirty = true;
}

/// A copy of the lobby for the menu.
pub fn snapshot() -> (Vec<Entry>, Vec<Row>, Option<String>, Option<(usize, Act)>) {
    let l = lobby();
    (l.entries.clone(), l.rows.clone(), l.notice.clone(), l.confirm)
}

/// Whether the menu should be drawn again (clears the flag).
pub fn take_dirty() -> bool {
    std::mem::take(&mut lobby().dirty)
}

/// Messages for the game's log.
pub fn take_log() -> Vec<String> {
    std::mem::take(&mut lobby().log)
}

// ---- the server ------------------------------------------------------------------------------

struct ApiError {
    message: String,
    code: Option<String>,
    /// Worth trying again later (no answer, or the server was busy).
    retry: bool,
}

fn api(path: &str, body: Value) -> Result<Value, ApiError> {
    let url = format!("{}/api/game/{path}", server());
    let agent = ureq::AgentBuilder::new().try_proxy_from_env(true).timeout(std::time::Duration::from_secs(120)).build();
    // A browser-like client name: the site's bot protection refuses some library defaults.
    let request = agent.post(&url).set("user-agent", concat!("BevyCiv-desktop/", env!("CARGO_PKG_VERSION")));
    match request.send_json(body) {
        Ok(response) => response.into_json::<Value>().map_err(|e| ApiError { message: e.to_string(), code: None, retry: true }),
        Err(ureq::Error::Status(status, response)) => {
            let data: Value = response.into_json().unwrap_or(Value::Null);
            Err(ApiError {
                message: data["error"].as_str().unwrap_or("The server refused the request.").to_string(),
                code: data["code"].as_str().map(str::to_string),
                retry: status == 429 || status >= 500,
            })
        }
        Err(e) => Err(ApiError { message: format!("The server could not be reached ({e})."), code: None, retry: true }),
    }
}

fn gzip_b64(text: &str) -> String {
    use std::io::Write;
    let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    let _ = enc.write_all(text.as_bytes());
    base64::engine::general_purpose::STANDARD.encode(enc.finish().unwrap_or_default())
}

fn gunzip_b64(b64: &str) -> Option<String> {
    use std::io::Read;
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).ok()?;
    let mut out = String::new();
    flate2::read::GzDecoder::new(&bytes[..]).read_to_string(&mut out).ok()?;
    Some(out)
}

/// One clipboard for the whole session: on Linux, what the game copies is only there while the
/// game still holds it.
static CLIPBOARD: Mutex<Option<arboard::Clipboard>> = Mutex::new(None);

fn with_clipboard<T>(f: impl FnOnce(&mut arboard::Clipboard) -> Result<T, arboard::Error>) -> Option<T> {
    let mut slot = CLIPBOARD.lock().unwrap_or_else(|e| e.into_inner());
    if slot.is_none() {
        *slot = arboard::Clipboard::new().ok();
    }
    slot.as_mut().and_then(|c| f(c).ok())
}

fn upload_id() -> String {
    format!("{:016x}{:016x}", rand::random::<u64>(), rand::random::<u64>())
}

/// The invitation link for a seat, as the web page makes them.
fn invite_link(game: &str, seat: u32, token: &str) -> String {
    format!("{}/?join={game}.{seat}.{token}", server())
}

/// Reads `game.seat.token` out of an invitation link (or the bare triple).
pub fn parse_invite(text: &str) -> Option<(String, u32, String)> {
    let t = text.trim();
    let t = t.split("join=").nth(1).unwrap_or(t);
    let t = t.split(['&', '#', ' ', '\n']).next()?;
    let mut parts = t.split('.');
    let (game, seat, token) = (parts.next()?, parts.next()?.parse().ok()?, parts.next()?);
    let ok = |s: &str, min: usize| s.len() >= min && s.len() <= 64 && s.chars().all(|c| c.is_ascii_hexdigit());
    (ok(game, 6) && ok(token, 16) && parts.next().is_none()).then(|| (game.to_string(), seat, token.to_string()))
}

// ---- what the menu asks for ------------------------------------------------------------------

/// Asks the server about every game (in the background).
pub fn refresh() {
    let entries = lobby().entries.clone();
    {
        let mut l = lobby();
        l.rows = vec![Row { text: "checking...".into(), ..default() }; entries.len()];
        l.dirty = true;
    }
    for (i, e) in entries.into_iter().enumerate() {
        std::thread::spawn(move || {
            let row = match api("state", json!({ "game": e.game, "token": e.token })) {
                Ok(s) => {
                    let name = |seat: u64| s["seats"].as_array().and_then(|a| a.iter().find(|x| x["seat"] == seat)).and_then(|x| x["name"].as_str()).map(str::to_string);
                    let me = name(s["seat"].as_u64().unwrap_or(0));
                    let others: Vec<String> = s["seats"].as_array().into_iter().flatten()
                        .filter(|x| x["seat"] != s["seat"])
                        .filter_map(|x| x["name"].as_str().map(|n| if x["status"] == "playing" { n.to_string() } else { format!("{n} (computer)") }))
                        .collect();
                    let title = me.map(|m| format!("{m} - with {}", others.join(", "))).unwrap_or_else(|| e.title.clone());
                    let your_move = s["your_move"].as_bool().unwrap_or(false);
                    let whose = name(s["next_seat"].as_u64().unwrap_or(0)).unwrap_or_else(|| "another player".into());
                    let where_ = if s["your_status"] != "playing" { "the computer plays your people".to_string() } else if your_move { "your move".into() } else { format!("waiting for {whose}") };
                    let mut l = lobby();
                    if let Some(entry) = l.entries.iter_mut().find(|x| x.game == e.game && x.seat == e.seat) {
                        entry.title = title.clone();
                    }
                    keep(&l);
                    Row {
                        text: format!("{title}, turn {} - {where_}", s["turn"]),
                        your_move,
                        gone: false,
                        playing: s["your_status"] == "playing" && s["status"] == "active",
                        host: s["host"].as_bool().unwrap_or(false),
                        can_skip: s["can_skip"].as_bool().unwrap_or(false),
                    }
                }
                Err(err) => Row { text: format!("{} - {}", e.title, err.message), gone: !err.retry, ..default() },
            };
            let mut l = lobby();
            if let Some(slot) = l.rows.get_mut(i) {
                *slot = row;
            }
            l.dirty = true;
        });
    }
}

/// Adds the game whose invitation link is on the clipboard.
pub fn join_from_clipboard() {
    let text = with_clipboard(|c| c.get_text()).unwrap_or_default();
    match parse_invite(&text) {
        Some((game, seat, token)) => {
            {
                let mut l = lobby();
                l.entries.retain(|e| !(e.game == game && e.seat == seat));
                l.entries.insert(0, Entry { game, seat, token, title: "Invitation".into(), version: None });
                keep(&l);
            }
            say("Invitation added.");
            refresh();
        }
        None => say("Copy an invitation link (it contains \"?join=\") first, then press Join again."),
    }
}

/// Resigns, hands a late player to the computer, or deletes game `i`. Resigning and deleting
/// cannot be undone, so they take a second press.
pub fn act(i: usize, what: Act) {
    let Some(entry) = lobby().entries.get(i).cloned() else { return };
    if matches!(what, Act::Resign | Act::Delete) {
        let mut l = lobby();
        if l.confirm != Some((i, what)) {
            l.confirm = Some((i, what));
            l.notice = Some(match what {
                Act::Resign => "Press Confirm resign to leave this game: your people pass to the computer, for good.".into(),
                _ => "Press Confirm delete to end this game for every player, for good.".into(),
            });
            l.dirty = true;
            return;
        }
    }
    {
        let mut l = lobby();
        l.confirm = None;
        l.notice = Some("Asking the server...".into());
        l.dirty = true;
    }
    std::thread::spawn(move || {
        let result = api(what.path(), json!({ "game": entry.game, "token": entry.token }));
        let message = match (&result, what) {
            (Ok(_), Act::Resign) => "You have left the game; the computer plays your people.".to_string(),
            (Ok(_), Act::Skip) => "The late player's people pass to the computer; the game moves on.".to_string(),
            (Ok(_), Act::Delete) => "The game is deleted.".to_string(),
            (Err(e), _) => e.message.clone(),
        };
        if result.is_ok() && what == Act::Delete {
            let mut l = lobby();
            l.entries.retain(|e| !(e.game == entry.game && e.seat == entry.seat));
            keep(&l);
        }
        say(message);
        refresh();
    });
}

pub fn forget(i: usize) {
    let mut l = lobby();
    if i < l.entries.len() {
        l.entries.remove(i);
        if i < l.rows.len() {
            l.rows.remove(i);
        }
        keep(&l);
        l.dirty = true;
    }
}

/// Fetches the latest turn of game `i` and hands it to the menu to load.
pub fn play(i: usize) {
    let Some(entry) = lobby().entries.get(i).cloned() else { return };
    say("Loading the latest turn...");
    std::thread::spawn(move || {
        let got = match api("fetch", json!({ "game": entry.game, "token": entry.token })) {
            Ok(v) => v,
            Err(e) => return say(e.message),
        };
        let Some(mut save) = got["save"].as_str().and_then(gunzip_b64).and_then(|t| serde_json::from_str::<Value>(&t).ok()) else {
            return say("The game from the server could not be read.");
        };
        // Seats handed to the computer are the computer's from now on; the order of play skips them.
        let gone: Vec<u64> = got["computer"].as_array().into_iter().flatten().filter_map(Value::as_u64).collect();
        if let Some(players) = save["civs"]["players"].as_array_mut() {
            for civ in players {
                if civ["id"].as_u64().is_some_and(|id| gone.contains(&id)) {
                    civ["is_human"] = json!(false);
                }
            }
        }
        let order: Vec<u64> = got["order"].as_array().or(save["online"]["order"].as_array()).into_iter().flatten()
            .filter_map(Value::as_u64).filter(|s| !gone.contains(s)).collect();
        let next = order.iter().position(|s| *s == u64::from(entry.seat)).unwrap_or(0);
        let online = &mut save["online"];
        online["game"] = json!(entry.game);
        online["token"] = json!(entry.token);
        online["seat"] = json!(entry.seat);
        online["order"] = json!(order);
        online["next"] = json!(next);
        online["active"] = json!(false);
        // Fresh from the server: the only copy of an online game that may be played.
        online["fresh"] = json!(true);
        {
            let mut l = lobby();
            if let Some(e) = l.entries.iter_mut().find(|e| e.game == entry.game && e.seat == entry.seat) {
                e.version = got["version"].as_u64();
            }
            keep(&l);
            l.notice = None;
            l.dirty = true;
        }
        crate::savegame::import_text(save.to_string());
    });
}

/// Sends a finished turn (or, with no game id yet, creates the game). Called by the save system.
pub fn upload(game: &str, token: &str, turn: u32, text: &str) {
    let (game, token, text) = (game.to_string(), token.to_string(), text.to_string());
    lobby().log.push("Sending your turn to the server...".into());
    std::thread::spawn(move || {
        let (message, back) = send_turn(&game, &token, turn, &text);
        let mut l = lobby();
        l.back |= back;
        l.log.push(message.clone());
        l.notice = Some(message);
        l.dirty = true;
    });
}

/// Sends a turn: the message for the player, and whether the turn is done with (sent, or refused
/// for good) so the player goes back to the start menu.
fn send_turn(game: &str, token: &str, turn: u32, text: &str) -> (String, bool) {
    let Ok(save) = serde_json::from_str::<Value>(text) else { return ("The turn could not be read.".into(), false) };
    let online = &save["online"];
    let seat = online["seat"].as_u64().unwrap_or(0) as u32;
    let order: Vec<u64> = online["order"].as_array().into_iter().flatten().filter_map(Value::as_u64).collect();
    let next_seat = order.get(online["next"].as_u64().unwrap_or(0) as usize).copied().unwrap_or(0);
    let title = save["state"]["title"].as_str().unwrap_or("Online game").to_string();
    let body = gzip_b64(text);
    if game.is_empty() {
        let made = match api("create", json!({ "seats": order, "next_seat": next_seat, "turn": turn, "title": title, "save": body, "upload_id": upload_id() })) {
            Ok(v) => v,
            Err(e) => return (format!("The game could not be created: {} End the turn again to retry.", e.message), false),
        };
        let id = made["game"].as_str().unwrap_or_default().to_string();
        let tokens = &made["tokens"];
        let name = |s: u64| {
            save["civs"]["players"].as_array().and_then(|a| a.iter().find(|c| c["id"] == s)).and_then(|c| c["name"].as_str()).unwrap_or("a seat").trim_start_matches("the ").to_string()
        };
        let links: Vec<String> = order.iter().filter(|s| **s != u64::from(seat))
            .map(|s| format!("{}: {}", name(*s), invite_link(&id, *s as u32, tokens[s.to_string()].as_str().unwrap_or_default())))
            .collect();
        {
            let mut l = lobby();
            l.entries.insert(0, Entry { game: id.clone(), seat, token: tokens[seat.to_string()].as_str().unwrap_or_default().to_string(), title, version: None });
            keep(&l);
        }
        let text = format!("Send each friend their link; whoever holds a link plays that people.\n{}\n", links.join("\n"));
        let path = bevy_civ::save::data_path(&format!("invitations-{id}.txt"));
        let _ = std::fs::write(&path, &text);
        let copied = with_clipboard(|c| c.set_text(text)).is_some();
        let message = format!(
            "Game created. The invitation links are {}saved in {}. Send each friend their link.",
            if copied { "copied to the clipboard and " } else { "" },
            path.display()
        );
        return (message, true);
    }
    let base = lobby().entries.iter().find(|e| e.game == game && e.seat == seat).and_then(|e| e.version);
    match api("turn", json!({ "game": game, "token": token, "turn": turn, "next_seat": next_seat, "base_version": base, "upload_id": upload_id(), "save": body })) {
        Ok(_) => {
            let mut l = lobby();
            if let Some(e) = l.entries.iter_mut().find(|e| e.game == game && e.seat == seat) {
                // This copy has been played: it may not be sent again.
                e.version = None;
            }
            keep(&l);
            ("Your turn is sent: the next player can move now. The start menu shows when it is your move again.".into(), true)
        }
        Err(e) if e.retry => (format!("The turn was not sent: {} Your game is kept; end the turn again once the server can be reached.", e.message), false),
        // A newer build has played this game: the server's message says to update.
        Err(e) if e.code.as_deref() == Some("update") => (e.message, true),
        Err(e) => {
            let why = if matches!(e.code.as_deref(), Some("stale" | "not_your_move")) { "Another move reached the server first, so this turn cannot count." } else { "This turn cannot count." };
            (format!("The turn was not accepted: {} {why} Open the game again from the start menu to play from the latest turn.", e.message), true)
        }
    }
}

/// Keeps the lobby and the screen in step: redraws the menu when the server answers, and puts
/// messages about sent turns into the game's log.
#[allow(clippy::type_complexity)]
pub fn poll(
    mut menu: ResMut<crate::client::ui::MenuState>,
    log: Option<ResMut<crate::GameLog>>,
    (state, mut next, mut ui, mut tips): (Res<State<crate::AppState>>, ResMut<NextState<crate::AppState>>, ResMut<crate::client::ui::UiState>, ResMut<crate::client::tips::Tips>),
) {
    if take_dirty() {
        menu.set_changed();
    }
    // A turn that has gone: back to the start menu (as Quit to menu does), where the message shows.
    if std::mem::take(&mut lobby().back) && *state.get() == crate::AppState::Playing {
        ui.end_dismissed = false;
        tips.shown.clear();
        tips.done();
        ui.modal = None;
        ui.diplo_target = None;
        menu.scenario = None;
        next.set(crate::AppState::Menu);
    }
    let messages = take_log();
    if let Some(mut log) = log {
        for m in messages {
            log.push(m);
        }
    }
}

/// On the start menu: asks after every game each time the menu is opened.
pub fn on_menu() {
    refresh();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_invitation_links() {
        let link = "https://bevy-civ.seeingsites.workers.dev/?join=31c45fc6bacb4bbf.1.0123456789abcdef0123456789abcdef";
        assert_eq!(parse_invite(link), Some(("31c45fc6bacb4bbf".into(), 1, "0123456789abcdef0123456789abcdef".into())));
        assert_eq!(parse_invite(&format!("  {link}\n")).map(|p| p.1), Some(1));
        assert!(parse_invite("https://example.com/?join=xyz.1.abc").is_none());
        assert!(parse_invite("hello").is_none());
    }

    #[test]
    fn a_save_survives_gzip_and_base64() {
        let text = "{\"state\":{\"turn\":3}}".repeat(50);
        assert_eq!(gunzip_b64(&gzip_b64(&text)).as_deref(), Some(text.as_str()));
    }
}
