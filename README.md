# ShapeShell

An unofficial Linux desktop app for [Onshape](https://cad.onshape.com), distributed as a Flatpak, with 6-DOF SpaceMouse support built in — no manual bridge process, no cert import, no Tampermonkey, and no privileged setup.

> Not affiliated with, endorsed by, or supported by Onshape, PTC, 3Dconnexion, or Logitech. "Onshape" is a trademark of PTC Inc.; "3Dconnexion", "SpaceMouse" and "SpaceNavigator" are trademarks of 3Dconnexion; all other trademarks belong to their respective owners. This project wraps the public Onshape web app; you need your own Onshape account.

## Features

- Onshape in its own window, with a slim toolbar (page title, a hamburger menu with back / forward / reload, Documents, New Window, SpaceMouse, extensions, Quit)
- **Fits the desktop** — on KDE Plasma it uses Plasma's own title bar, colours and font, light or dark; on GNOME, native window buttons that follow your button layout, and matching rounded corners
- **Makes room for Onshape** — on Plasma, the toolbar can be a bar at the side instead, or its menu can move to the tray icon. See [Layout](#layout)
- **Stays in the system tray** when you close the window, so Onshape and Bitwarden are still signed in when you open it again. Their own timeouts keep running, as they would in a browser
- Hardware-accelerated WebGL inside the Flatpak sandbox — Onshape's own compatibility check passes every row
- **SpaceMouse support built in**, with a panel to tune speeds, dead zones and axes while you move the model. The bridge starts and stops with the app and restarts itself if it drops. Its self-signed certificate is trusted only for its own address, never installed system-wide
- Chromium's sandbox stays on, and the app has no access to your home folder
- Window size and position remembered; new windows match the main window
- Links that would open browser tabs open as separate windows; off-site links go to your system browser
- **Chrome extensions** from a supported list — Bitwarden, Onshape Drawing Comfort and Rally for Onshape — installed from the menu, with their icons and popups in the toolbar. See [Extensions](#extensions)

Known behavior:

- **You sign in again after quitting.** Onshape's auth cookies are session-scoped with no "remember me", so nothing is persisted to disk, and closing to the tray keeps you signed in only because the app keeps running, as in a browser. This is a deliberate decision — see [CLAUDE.md](CLAUDE.md).
- **Closing the window doesn't quit.** Use Quit in the menu or on the tray icon. The first time you close the Flatpak's window, Plasma may ask whether ShapeShell may keep running without one: choose Allow.
- **An aging SpaceMouse can drop off USB mid-session.** Movement stops on its own; replug the device to carry on.
- **Installing or removing an extension reaches an open Onshape page only after you reload it**, as in Chrome.

## Install

Download `ShapeShell-<version>-x86_64.flatpak` from the [latest release](https://github.com/akreager/ShapeShell/releases/latest), then:

```bash
flatpak install --user --bundle ShapeShell-0.3.1-x86_64.flatpak
```

Installing over an older version keeps your data under `~/.var/app/`, extensions included. If Flatpak refuses because ShapeShell is already installed, add `--reinstall`.

A `.flatpak` file is an installer package, not a program — running it directly (`./ShapeShell-….flatpak`) fails with "permission denied". Install it with the command above, or open it in GNOME Software / KDE Discover, then launch ShapeShell from your app menu.

For hardware WebGL on **NVIDIA**, Flatpak needs the GL extension matching your *exact* driver version, e.g. `org.freedesktop.Platform.GL.nvidia-595-91-07` for driver 595.91.07. `flatpak update` normally installs it; reinstall it after driver updates. AMD and Intel need nothing extra.

Uninstall with `flatpak uninstall --user io.github.akreager.ShapeShell`.

## Layout

On KDE Plasma, **Layout** in the menu says where the menu and the extension icons live. A choice applies after you quit ShapeShell and open it again.

| Layout | Where the menu is | What Onshape gets |
|---|---|---|
| Toolbar (default) | in a bar under the title bar | the rest of the window |
| Menu in Tray Icon | right-click ShapeShell's icon in the system tray | the whole window |
| Side Bar | at the top of a narrow bar down the left side | the full height |

ShapeShell draws nothing over Onshape but the menus, popups and panels you open yourself.

On GNOME the toolbar is also the title bar, so there is nothing to choose there.

## Extensions

Open the menu and choose **Manage Extensions…**. The window lists the supported extensions; **Install** downloads one and adds its icon to the toolbar. Web Store extensions (Bitwarden, Rally for Onshape) install their newest release, accepted only if its signature proves it is the listed extension and it asks for no more permissions than the list allows. Drawing Comfort is pinned to a reviewed commit on GitHub.

ShapeShell checks for updates at launch and when the window opens, and never installs one on its own: a dot on the menu item means one is waiting.

Anything else can be installed from a `.crx` file or an unpacked folder, from the buttons at the bottom of the window, after a warning. These are unsupported: they may need Chrome APIs that ShapeShell doesn't provide.

Limits worth knowing:

- Bitwarden works on its own — log in, 2FA, unlock and autofill, including its menu inside login fields — but it can't link to the Bitwarden desktop app, so there is no biometric unlock.
- Extension keyboard shortcuts and desktop notifications from extensions aren't supported.
- The Flatpak keeps its own extensions and sign-ins, separate from a run from source.

## SpaceMouse

Needs [`spacenavd`](https://github.com/FreeSpacenav/spacenavd) running on the host.

Calibrate once — an interactive walkthrough that measures your device:

```bash
flatpak run --command=/app/lib/io.github.akreager.ShapeShell/resources/bridge/spacemouse-bridge \
  io.github.akreager.ShapeShell -calibrate -config ~/.config/spacemouse-bridge/config.json
```

Then open the menu and choose **SpaceMouse…** to set the speeds, the dead zones, and which axes are swapped or inverted. Changes apply at once, so you can try them with the puck while the panel is open.

The settings live in `~/.config/spacemouse-bridge/config.json`. One worth knowing that the panel doesn't show: lower `curve` toward 1.0 for more response near centre. A change made in the file applies on the next launch.

## Building from source

Requirements: Linux with a hardware-OpenGL driver, Node.js 22.12+, Go 1.24+ (for the bridge), and `flatpak` + `flatpak-builder` with the Flathub remote. Publishing a release also needs the GitHub CLI, signed in.

```bash
npm install
npx install-electron
npm run fetch-bridge     # builds the SpaceMouse bridge
npm run pack             # builds the Flatpak into dist/
```

The build pulls `org.freedesktop.Platform//25.08`, the matching SDK, and `org.electronjs.Electron2.BaseApp//25.08` from Flathub.

### Other formats

Flatpak is the only supported format. electron-builder can produce others from the same source — `npm run pack -- --linux deb` (or `rpm`, `pacman`, `AppImage`, `snap`) — given the right host tools. They are **unsupported**, and the formats behave differently rather than just packaging differently. Measured on Ubuntu 26.04:

| Format | Chromium sandbox | Icon & app-grid launcher |
|---|---|---|
| Flatpak | on | yes |
| `.deb` | on — installs an AppArmor profile, as Chrome's own `.deb` does | yes |
| AppImage | **off** on Ubuntu 24.04+ — it blocks what the sandbox needs, and electron-builder's launcher then silently adds `--no-sandbox` | no — installs no desktop entry |

Building a `.deb` requires replacing the placeholder `author.email` in `package.json`; it uses the reserved `.invalid` domain because the target refuses to build without one.

### Running from source

```bash
npm run fix-sandbox      # one-time; needs sudo
npm start
```

`fix-sandbox` makes Chromium's setuid sandbox helper root-owned and mode 4755, because Ubuntu 24.04+ denies `CAP_SYS_ADMIN` inside unprivileged user namespaces. Distros without that restriction, CachyOS for one, don't need it. Re-run it after any `npm install` or `npx install-electron`. Never work around it with `--no-sandbox` — this app loads a live remote origin.

## Scripts

| Command | What it does |
|---|---|
| `npm run pack` | Build the Flatpak into `dist/` |
| `npm run pack:dir` | Unpacked build, for quick testing |
| `npm run release` | Build the Flatpak and publish it as a GitHub release (`-- --no-publish` to stop before uploading) |
| `npm start` | Run from source |
| `npm run start:xwayland` | Run from source under XWayland |
| `npm run fetch-bridge` | Build the SpaceMouse bridge into `resources/bridge/` |
| `npm run calibrate` | SpaceMouse calibration, from a source checkout |
| `npm run bridge-config` | Print the bridge's effective settings |
| `npm run gpu-check` | Assert hardware WebGL, with a `--disable-gpu` negative control |
| `npm run test-extensions` | Unit tests for the extension installer and update checks (`TEST_NETWORK=1` adds live downloads) |
| `npm run smoke-extensions` | Toolbar, popup and Manage Extensions regression test in a real window |
| `npm run smoke-tray` | Check that closing to the tray keeps sign-ins, and that a vault still locks on time (needs a desktop with a tray) |
| `npm run smoke-layout` | Check that a layout chosen in the menu applies from the next start, and that everything works from there (needs Plasma) |
| `npm run smoke-spacemouse` | Check the SpaceMouse panel against the real bridge, with a throwaway settings file |
| `npm run smoke-title` | Check that the window title starts with the type of the open Onshape tab |
| `npm run smoke-launch` | Check that `npm start` still puts a window on screen |
| `npm run smoke-bridge-reap` | Check that a crash-orphaned bridge is cleared on the next launch |
| `npm run fix-sandbox` | Fix `chrome-sandbox` ownership, for running from source |

## Credits

SpaceMouse support comes from [spacemouse_linux_ws](https://github.com/kchellappan/spacemouse_linux_ws) by kchellappan (MIT), built from a pinned commit and bundled with its license.

## Docs

- [CLAUDE.md](CLAUDE.md) — architecture, decisions, measured findings, and the things that will bite you
- [docs/extensions-plan.md](docs/extensions-plan.md) — how extension support works, and everything measured along the way
- [docs/streamdeck.md](docs/streamdeck.md) — Stream Deck page switching with StreamController, down to a page per Onshape tab type
- [docs/measurements.md](docs/measurements.md) — the measured evidence behind the decisions
- [docs/backlog.md](docs/backlog.md) — work that is wanted but not scheduled
- [onshapeAppliance.md](onshapeAppliance.md) — the original handoff spec; several of its decisions were later dropped, so read CLAUDE.md first
