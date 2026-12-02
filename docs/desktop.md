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

## Online play

The desktop game plays online games with the same server and invitation links as the browser, so
desktop and browser players can share a game.

- **Start one**: choose Online players when starting a game. After your first turn the game is
  created on the server; the invitation links are copied to the clipboard and saved as
  `invitations-<game>.txt` in the save folder. Send each friend their link.
- **Join**: copy the invitation link a friend sent, then press **Join from copied link** on the start
  menu. (A browser player can instead just open the link.)
- **Play**: the start menu lists your games and whose move it is (Refresh asks again); **Play your
  move** loads the latest turn. Ending your turn sends it and takes you back to the start menu.
- Your games are listed in `online-games.json` in the save folder; it holds the secret that lets you
  move, so do not share it.
- `BEVY_CIV_SERVER` points the game at another server (e.g. a local `wrangler dev`).

- **Leave or end a game**: **Resign** hands your people to the computer; **Hand to the computer**
  appears once the player to move has missed their deadline; **Delete** (the player who started
  the game) ends it for everyone. Resign and Delete ask for a second press, as they cannot be
  undone.

## Not yet on desktop

- **Signing** (see above).

## Controllers

Xbox, PlayStation and Steam Deck controllers work on the desktop and in the browser: the left stick
moves a pointer and A clicks with it, so every screen works; the other buttons are the keyboard
shortcuts (see Controls in the README, or Help, Basics & keys, in the game). Linux builds need udev
(`libudev1`), present on desktop distributions.
