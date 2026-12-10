# ShapeShell

An unofficial Linux desktop app for [Onshape](https://cad.onshape.com), distributed as a Flatpak and an AppImage, with 6-DOF SpaceMouse support built in — no manual bridge process, no cert import, no Tampermonkey, and no privileged setup for the Flatpak.

> Not affiliated with, endorsed by, or supported by Onshape, PTC, 3Dconnexion, or Logitech. "Onshape" is a trademark of PTC Inc.; "3Dconnexion", "SpaceMouse" and "SpaceNavigator" are trademarks of 3Dconnexion; all other trademarks belong to their respective owners. This project wraps the public Onshape web app; you need your own Onshape account.

## Features

- Onshape in its own window, with a slim toolbar (page title, a hamburger menu with back / forward / reload, Documents, New Window, Quit) and native GNOME window buttons that follow your system button layout
- Hardware-accelerated WebGL inside the Flatpak sandbox — Onshape's own compatibility check passes every row
- **SpaceMouse support built in** — the bridge starts and stops with the app and restarts itself if it drops. Its self-signed certificate is trusted only for its own address, never installed system-wide
- Chromium's sandbox stays on, in both formats: the AppImage refuses to start without it rather than quietly run unprotected. The Flatpak also has no access to your home folder
- Rounded corners matching GNOME, squaring off when maximized
- Window size and position remembered; new windows match the main window
- Links that would open browser tabs open as separate windows; off-site links go to your system browser
- **Chrome extensions** from a supported list — Bitwarden, Onshape Drawing Comfort and Rally for Onshape — installed from the menu, with their icons and popups in the toolbar. See [Extensions](#extensions)

Known behavior:

- **You sign in on each launch.** Onshape's auth cookies are session-scoped with no "remember me", so nothing is persisted to disk. A browser only appears to remember you because its process keeps running. This is a deliberate decision — see [CLAUDE.md](CLAUDE.md).
- **An aging SpaceMouse can drop off USB mid-motion**, leaving the model orbiting on its own. Click away from the window to stop it, then replug the device.
- **Installing or removing an extension reaches an open Onshape page only after you reload it**, as in Chrome.

## Install

Both formats are on the [latest release](https://github.com/akreager/ShapeShell/releases/latest). Install one, not both.

### Flatpak (recommended)

Download `ShapeShell-<version>-x86_64.flatpak`, then:

```bash
flatpak install --user --bundle ShapeShell-0.2.0-x86_64.flatpak
```

Installing over an older version keeps your data under `~/.var/app/`, extensions included. If Flatpak refuses because ShapeShell is already installed, add `--reinstall`.

A `.flatpak` file is an installer package, not a program — running it directly (`./ShapeShell-….flatpak`) fails with "permission denied". Install it with the command above, or open it in GNOME Software / KDE Discover, then launch ShapeShell from your app menu.

For hardware WebGL on **NVIDIA**, Flatpak needs the GL extension matching your *exact* driver version, e.g. `org.freedesktop.Platform.GL.nvidia-595-91-07` for driver 595.91.07. `flatpak update` normally installs it; reinstall it after driver updates. AMD and Intel need nothing extra.

Uninstall with `flatpak uninstall --user io.github.akreager.ShapeShell`.

### AppImage, with Gear Lever

Download `ShapeShell-<version>-x86_64.AppImage`, open it with [Gear Lever](https://github.com/mijorus/gearlever) and choose **Move to the app menu**. New releases then show up in Gear Lever's updates list; there is no update URL to enter. The AppImage needs no libfuse2 and uses your system's GPU driver directly.

**On Ubuntu 24.04 and later, approve it once.** Ubuntu lets only approved programs create the user namespaces that Chromium's sandbox needs, and ShapeShell won't run without its sandbox, so until you approve it, it shows an error and exits. An AppArmor profile approves the one file Gear Lever installed. Check that file's name first:

```bash
ls ~/AppImages
```

If it is `shapeshell.appimage`, write the profile, then load it; both need sudo. If it has another name, or Gear Lever keeps AppImages in another folder, change the path in the profile to match:

```bash
sudo tee /etc/apparmor.d/shapeshell-appimage >/dev/null <<EOF
abi <abi/4.0>,
include <tunables/global>

profile shapeshell-appimage "$HOME/AppImages/shapeshell.appimage" flags=(unconfined) {
  userns,

  include if exists <local/shapeshell-appimage>
}
EOF
```

```bash
sudo apparmor_parser -r /etc/apparmor.d/shapeshell-appimage
```

The profile allows user namespaces and changes nothing else. It names the file by its path, so it keeps working when Gear Lever updates the file in place, and stops if the file moves. It also trusts whatever file is at that path, so keep the path exact, never a pattern. Distros that don't restrict user namespaces need no profile. The [Chromium project's notes](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md) explain the restriction.

The AppImage keeps its data where a run from source does (`~/.config/ShapeShell/`), sign-ins and extensions included, and it has the same access to your files as any program you run.

## Extensions

Open the menu and choose **Manage Extensions…**. The window lists the supported extensions; **Install** downloads one and adds its icon to the toolbar. Web Store extensions (Bitwarden, Rally for Onshape) install their newest release, accepted only if its signature proves it is the listed extension and it asks for no more permissions than the list allows. Drawing Comfort is pinned to a reviewed commit on GitHub.

ShapeShell checks for updates at launch and when the window opens, and never installs one on its own: a dot on the menu item means one is waiting.

Anything else can be installed from a `.crx` file or an unpacked folder, from the buttons at the bottom of the window, after a warning. These are unsupported: they may need Chrome APIs that ShapeShell doesn't provide.

Limits worth knowing:

- Bitwarden works on its own — log in, 2FA, unlock and autofill — but it can't link to the Bitwarden desktop app, so there is no biometric unlock.
- Extension keyboard shortcuts and desktop notifications from extensions aren't supported.
- The Flatpak keeps its own extensions and sign-ins, separate from a run from source; the AppImage shares them with a run from source.

## SpaceMouse

Needs [`spacenavd`](https://github.com/FreeSpacenav/spacenavd) running on the host.

Calibrate once — an interactive walkthrough that measures your device. From the Flatpak:

```bash
flatpak run --command=/app/lib/io.github.akreager.ShapeShell/resources/bridge/spacemouse-bridge \
  io.github.akreager.ShapeShell -calibrate -config ~/.config/spacemouse-bridge/config.json
```

From the AppImage, extract the bridge into the current folder and run it there. By default Gear Lever keeps the AppImage as `~/AppImages/shapeshell.appimage`:

```bash
~/AppImages/shapeshell.appimage --appimage-extract 'resources/bridge/spacemouse-bridge'
```

```bash
squashfs-root/resources/bridge/spacemouse-bridge -calibrate
```

Settings live in `~/.config/spacemouse-bridge/config.json` and apply on the next launch. To make the puck feel livelier, raise `rotateSpeed` / `panSpeed`, or lower `curve` toward 1.0 for more response near centre.

## Building from source

Requirements: Linux with a hardware-OpenGL driver, Node.js 22.12+, Go 1.24+ (for the bridge), and `flatpak` + `flatpak-builder` with the Flathub remote. Publishing a release also needs `zsyncmake` (`sudo apt install zsync`) and the GitHub CLI, signed in.

```bash
npm install
npx install-electron
npm run fetch-bridge     # builds the SpaceMouse bridge
npm run pack             # builds the Flatpak and the AppImage into dist/
```

The build pulls `org.freedesktop.Platform//25.08`, the matching SDK, and `org.electronjs.Electron2.BaseApp//25.08` from Flathub.

An AppImage from `npm run pack` carries no update information, so Gear Lever won't offer updates for it. Only `npm run release` embeds it; see [CLAUDE.md](CLAUDE.md#releasing).

### Other formats

The Flatpak and the AppImage are the supported formats. electron-builder can produce others from the same source — `npm run pack -- --linux deb` (or `rpm`, `pacman`, `snap`) — given the right host tools. They are **unsupported**, and the formats behave differently rather than just packaging differently. Measured on Ubuntu 26.04:

| Format | Chromium sandbox | Icon & app-grid launcher |
|---|---|---|
| Flatpak | on | yes |
| AppImage | on — on Ubuntu 24.04+ only once an AppArmor profile approves it; until then it refuses to start | with Gear Lever |
| `.deb` | on — installs an AppArmor profile, as Chrome's own `.deb` does | yes |

Building a `.deb` requires replacing the placeholder `author.email` in `package.json`; it uses the reserved `.invalid` domain because the target refuses to build without one.

### Running from source

```bash
npm run fix-sandbox      # one-time; needs sudo
npm start
```

`fix-sandbox` makes Chromium's setuid sandbox helper root-owned and mode 4755, because Ubuntu 24.04+ denies `CAP_SYS_ADMIN` inside unprivileged user namespaces. Re-run it after any `npm install` or `npx install-electron`. Never work around it with `--no-sandbox` — this app loads a live remote origin.

## Scripts

| Command | What it does |
|---|---|
| `npm run pack` | Build the Flatpak and the AppImage into `dist/` |
| `npm run pack:flatpak` / `npm run pack:appimage` | Build one of them |
| `npm run pack:dir` | Unpacked build, for quick testing |
| `npm run release` | Build both and publish a GitHub release, with the AppImage's update information (`-- --no-publish` to stop before uploading) |
| `npm start` | Run from source |
| `npm run start:xwayland` | Run from source under XWayland |
| `npm run fetch-bridge` | Build the SpaceMouse bridge into `resources/bridge/` |
| `npm run calibrate` | SpaceMouse calibration, from a source checkout |
| `npm run bridge-config` | Print the bridge's effective settings |
| `npm run gpu-check` | Assert hardware WebGL, with a `--disable-gpu` negative control |
| `npm run test-extensions` | Unit tests for the extension installer and update checks (`TEST_NETWORK=1` adds live downloads) |
| `npm run smoke-extensions` | Toolbar, popup and Manage Extensions regression test in a real window |
| `npm run smoke-launch` | Check that `npm start` still puts a window on screen |
| `npm run smoke-bridge-reap` | Check that a crash-orphaned bridge is cleared on the next launch |
| `npm run fix-sandbox` | Fix `chrome-sandbox` ownership, for running from source |

## Credits

SpaceMouse support comes from [spacemouse_linux_ws](https://github.com/kchellappan/spacemouse_linux_ws) by kchellappan (MIT), built from a pinned commit and bundled with its license.

## Docs

- [CLAUDE.md](CLAUDE.md) — architecture, decisions, measured findings, and the things that will bite you
- [docs/extensions-plan.md](docs/extensions-plan.md) — how extension support works, and everything measured along the way
- [docs/streamdeck.md](docs/streamdeck.md) — Stream Deck page switching with StreamController
- [docs/measurements.md](docs/measurements.md) — the measured evidence behind the decisions
- [docs/backlog.md](docs/backlog.md) — work that is wanted but not scheduled
- [onshapeAppliance.md](onshapeAppliance.md) — the original handoff spec; several of its decisions were later dropped, so read CLAUDE.md first
