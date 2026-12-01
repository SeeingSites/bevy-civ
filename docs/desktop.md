# Desktop builds

The game runs natively on Windows, macOS and Linux from the same code as the web build.

## Downloads

Tagging a version publishes the builds as a GitHub Release (`.github/workflows/release.yml`):

```sh
git tag v0.2.0 && git push origin v0.2.0
```

| Platform | File | Contents |
| --- | --- | --- |
| Windows (64-bit) | `bevy-civ-<version>-windows-x86_64.zip` | `bevy-civ.exe` and `assets/` |
| macOS 11+ (Apple silicon and Intel) | `bevy-civ-<version>-macos-universal.dmg` | `Bevy Civ.app` |
| Linux (x86_64) | `bevy-civ-<version>-linux-x86_64.tar.gz` | `bevy-civ` and `assets/` |

A manual run of the workflow (or a pull request that changes it) builds the same files as
downloadable artifacts of the run, without publishing a release.

The builds are **not signed**:

- **macOS**: the first launch is blocked as from an unidentified developer. Right-click the app,
  choose Open, then Open again (or allow it under System Settings, Privacy & Security).
  Signing and notarizing needs an Apple Developer account.
- **Windows**: SmartScreen may say it protected the PC. Choose More info, then Run anyway.
  A code-signing certificate removes this.
- **Linux**: needs ALSA (`libasound2`) and udev, present on desktop distributions.

The `assets/` folder must stay beside the program (inside the `.app` on macOS).

## Saves and settings

Desktop builds keep the automatic save, Save/Load files and settings in the player's own folder:

| Platform | Folder |
| --- | --- |
| Windows | `%APPDATA%\Bevy Civ` |
| macOS | `~/Library/Application Support/Bevy Civ` |
| Linux | `$XDG_DATA_HOME/bevy-civ`, or `~/.local/share/bevy-civ` |

`BEVY_CIV_DATA_DIR` overrides it. Files from earlier builds, which wrote to the folder the game was
started from, are still read from there until the game saves over them.

## Not yet on desktop

- **Online play** is only in the browser, which has the lobby and invitation links; the desktop
  menu does not offer it.
- **Gamepads** are not supported (needed for Steam Deck verification and consoles).
