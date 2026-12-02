//! Playing with a controller (Steam Deck, Xbox and PlayStation pads, in the browser too).
//!
//! The game is played by pointing and clicking, so a controller drives a pointer: the left stick
//! moves an on-screen cursor and A clicks wherever it is, on the map or on any button or window.
//! The other buttons stand in for the keyboard shortcuts the game already has, so everything the
//! keys do, the pad does, with no second set of rules:
//!
//! | Pad | Does | Same as |
//! | --- | --- | --- |
//! | Left stick | move the pointer | mouse |
//! | A | click | left button |
//! | Right trigger | secondary click (e.g. look before moving) | right button |
//! | B | close the window / deselect | Esc |
//! | X | next unit | N |
//! | Y | end turn | Enter |
//! | Right stick, D-pad | pan the map | arrow keys |
//! | LB / RB | zoom out / in (scroll a window under the pointer) | wheel |
//! | Left trigger | next unit in the stack | Tab |
//! | Start | help | F1 |
//! | Back / Select | messages | L |
//! | Left stick click | skip the unit | Space |
//! | Right stick click | fortify | H |
//!
//! Moving the real mouse hands the pointer back to it.

use bevy::input::gamepad::{Gamepad, GamepadButton};
use bevy::input::mouse::{MouseScrollUnit, MouseWheel};
use bevy::prelude::*;
use bevy::ui::FocusPolicy;
use bevy::window::PrimaryWindow;

/// Pointer speed at full tilt, in logical pixels a second (gentler near the centre).
const SPEED: f32 = 1100.0;
const DEADZONE: f32 = 0.15;
/// How often a held bumper sends another wheel step, in seconds.
const WHEEL_REPEAT: f32 = 0.08;

const KEYS: [(GamepadButton, KeyCode); 9] = [
    (GamepadButton::East, KeyCode::Escape),
    (GamepadButton::West, KeyCode::KeyN),
    (GamepadButton::North, KeyCode::Enter),
    (GamepadButton::LeftTrigger2, KeyCode::Tab),
    (GamepadButton::Start, KeyCode::F1),
    (GamepadButton::Select, KeyCode::KeyL),
    (GamepadButton::LeftThumb, KeyCode::Space),
    (GamepadButton::RightThumb, KeyCode::KeyH),
    (GamepadButton::Mode, KeyCode::Escape),
];
const DPAD: [(GamepadButton, KeyCode); 4] = [
    (GamepadButton::DPadUp, KeyCode::ArrowUp),
    (GamepadButton::DPadDown, KeyCode::ArrowDown),
    (GamepadButton::DPadLeft, KeyCode::ArrowLeft),
    (GamepadButton::DPadRight, KeyCode::ArrowRight),
];

pub struct GamepadPlugin;

impl Plugin for GamepadPlugin {
    fn build(&self, app: &mut App) {
        app.init_resource::<PadPointer>()
            .add_systems(Startup, spawn_cursor)
            // After the frame's input is read, before the interface works out what is under the
            // pointer, so a pad's click is a click like any other.
            .add_systems(PreUpdate, drive.after(bevy::input::InputSystem).before(bevy::ui::UiSystem::Focus))
            .add_systems(Update, show_cursor);
    }
}

/// The pad's pointer: where it is, whether the pad has it (rather than the mouse), and the keys it
/// holds down for the right stick.
#[derive(Resource, Default)]
pub struct PadPointer {
    pub pos: Option<Vec2>,
    pub active: bool,
    held: Vec<KeyCode>,
    wheel_wait: f32,
}

#[derive(Component)]
struct CursorMark;

fn spawn_cursor(mut commands: Commands) {
    // A dark dot with a bright centre (a border on so small a rounded node did not draw in the
    // browser, so the ring is a dot of its own).
    commands
        .spawn((
            CursorMark,
            Node {
                position_type: PositionType::Absolute,
                width: Val::Px(18.0),
                height: Val::Px(18.0),
                align_items: AlignItems::Center,
                justify_content: JustifyContent::Center,
                ..default()
            },
            BackgroundColor(Color::srgb(0.08, 0.07, 0.05)),
            BorderRadius::all(Val::Px(9.0)),
            FocusPolicy::Pass,
            // Above every window (the highest of them is 50).
            GlobalZIndex(100),
            Visibility::Hidden,
        ))
        .with_children(|dot| {
            dot.spawn((
                Node { width: Val::Px(12.0), height: Val::Px(12.0), ..default() },
                BackgroundColor(Color::srgb(0.98, 0.86, 0.45)),
                BorderRadius::all(Val::Px(6.0)),
                FocusPolicy::Pass,
            ));
        });
}

#[allow(clippy::too_many_arguments)]
fn drive(
    time: Res<Time>,
    pads: Query<&Gamepad>,
    mut windows: Query<(Entity, &mut Window), With<PrimaryWindow>>,
    mut mouse: ResMut<ButtonInput<MouseButton>>,
    mut keys: ResMut<ButtonInput<KeyCode>>,
    mut wheel: EventWriter<MouseWheel>,
    mut moved: EventReader<CursorMoved>,
    mut pointer: ResMut<PadPointer>,
) {
    let Ok((window_entity, mut window)) = windows.get_single_mut() else { return };
    // The real mouse moved: it has the pointer again.
    if moved.read().count() > 0 {
        pointer.active = false;
        pointer.pos = None;
    }
    let size = Vec2::new(window.width(), window.height());
    let dt = time.delta_secs();
    let mut stick_keys: Vec<KeyCode> = Vec::new();
    let mut wheel_step = 0.0f32;
    for pad in &pads {
        // Left stick: the pointer.
        let stick = pad.left_stick();
        let tilt = stick.length();
        if tilt > DEADZONE {
            let from = pointer.pos.or(window.cursor_position()).unwrap_or(size / 2.0);
            let speed = SPEED * ((tilt - DEADZONE) / (1.0 - DEADZONE)).clamp(0.0, 1.0).powi(2);
            // The stick's up is the screen's up (screen y grows downwards).
            let to = from + Vec2::new(stick.x, -stick.y) / tilt * speed * dt;
            pointer.pos = Some(to.clamp(Vec2::ZERO, size));
            pointer.active = true;
        }
        // A and the right trigger click where the pointer is.
        for (button, mouse_button) in [(GamepadButton::South, MouseButton::Left), (GamepadButton::RightTrigger2, MouseButton::Right)] {
            if pad.just_pressed(button) {
                if !pointer.active {
                    pointer.pos = window.cursor_position().or(Some(size / 2.0));
                    pointer.active = true;
                }
                mouse.press(mouse_button);
            }
            if pad.just_released(button) {
                mouse.release(mouse_button);
            }
        }
        // Buttons that stand in for keys.
        for (button, key) in KEYS {
            if pad.just_pressed(button) {
                keys.press(key);
            }
            if pad.just_released(button) {
                keys.release(key);
            }
        }
        // Right stick and D-pad pan the map, as the arrow keys do while held.
        let pan = pad.right_stick();
        for (on, key) in [(pan.y > 0.4, KeyCode::ArrowUp), (pan.y < -0.4, KeyCode::ArrowDown), (pan.x < -0.4, KeyCode::ArrowLeft), (pan.x > 0.4, KeyCode::ArrowRight)] {
            if on {
                stick_keys.push(key);
            }
        }
        for (button, key) in DPAD {
            if pad.pressed(button) {
                stick_keys.push(key);
            }
        }
        // Bumpers: the wheel, repeating while held.
        if pad.pressed(GamepadButton::RightTrigger) {
            wheel_step += 1.0;
        }
        if pad.pressed(GamepadButton::LeftTrigger) {
            wheel_step -= 1.0;
        }
        if pad.just_pressed(GamepadButton::RightTrigger) || pad.just_pressed(GamepadButton::LeftTrigger) {
            pointer.wheel_wait = 0.0;
        }
    }
    // Held keys from the sticks: press the new ones, let go of the old.
    for key in &stick_keys {
        keys.press(*key);
    }
    let released: Vec<KeyCode> = pointer.held.iter().copied().filter(|k| !stick_keys.contains(k)).collect();
    for key in released {
        keys.release(key);
    }
    pointer.held = stick_keys;
    if wheel_step != 0.0 {
        pointer.wheel_wait -= dt;
        if pointer.wheel_wait <= 0.0 {
            pointer.wheel_wait = WHEEL_REPEAT;
            wheel.send(MouseWheel { unit: MouseScrollUnit::Line, x: 0.0, y: wheel_step.signum(), window: window_entity });
        }
    }
    // The interface and the map read the pointer from the window: put the pad's there (without
    // moving the system's own cursor, which a browser would refuse).
    if pointer.active {
        if let Some(pos) = pointer.pos {
            window.bypass_change_detection().set_cursor_position(Some(pos));
        }
    }
}

fn show_cursor(pointer: Res<PadPointer>, scale: Res<UiScale>, mut mark: Query<(&mut Node, &mut Visibility), With<CursorMark>>) {
    let Ok((mut node, mut visibility)) = mark.get_single_mut() else { return };
    match pointer.pos.filter(|_| pointer.active) {
        Some(pos) => {
            // The interface is scaled (see `ui::fit_ui_scale`); the pointer is in window pixels.
            let at = pos / scale.0.max(0.01);
            node.left = Val::Px(at.x - 9.0);
            node.top = Val::Px(at.y - 9.0);
            *visibility = Visibility::Visible;
        }
        None => *visibility = Visibility::Hidden,
    }
}
