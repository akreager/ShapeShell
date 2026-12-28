# Measurements

The evidence behind conclusions stated in [CLAUDE.md](../CLAUDE.md): what was measured, when, and on what. CLAUDE.md says what each result means for the code; this file keeps the numbers. Milestone 1's raw JSON is in [evidence/](evidence/).

Unless a section says otherwise, everything up to 2026-12-12 was measured on one machine: Ubuntu 26.04, GNOME 50 Wayland, NVIDIA GeForce GTX 1660. That machine now runs CachyOS with Plasma, and everything later was measured there.

## Milestone 1: hardware WebGL (2026-09-15)

Electron 44.4.1 (Chromium 152.0.7977.78, Node 24.21.0), native Wayland, **zero Chromium switches**:

| Check | Result |
|---|---|
| WebGL renderer (synthetic + real cad.onshape.com) | `ANGLE (NVIDIA Corporation, NVIDIA GeForce GTX 1660/PCIe/SSE2, OpenGL ES 3.2)` |
| `getGPUFeatureStatus()` | `webgl: enabled`, `gpu_compositing: enabled`, `rasterization: enabled`, `opengl: enabled_on` |
| Context / max texture size | WebGL2, 32768 |
| Frame pacing | `medianFrameMs` 16.7 (= 59.9 fps, vsync-locked) |
| Onshape browser detection | Accepts the default Electron UA — no unsupported-browser warning, sign-in page renders |
| Negative control (`--disable-gpu`) | Correctly FAILS the gate |

The evidence JSON is in [evidence/](evidence/); re-run the gate with `npm run gpu-check`.

This was captured from a shell confined by `snap.code.code` in complain mode, which permits `userns_create`. The GPU findings are unaffected, but that environment masked the setuid-sandbox requirement described in CLAUDE.md.

**Confirmed in real use (2026-09-16):** sign-in including 2FA works; Onshape's own compatibility check at `/check` passes every row — Browser classified as *Chrome*, Core WebGL + float textures + float buffer blending + float framebuffer rendering + anisotropic filtering + 32-bit indices + high-precision fragment shaders all ✓, GL renderer `ANGLE (NVIDIA Corporation, NVIDIA GeForce GTX 1660/PCIe/SSE2, OpenGL ES 3.2)`, 834.7M triangles/sec, 621.5M lines/sec, **WebSocket connection ✓** (the transport milestone 4's SpaceMouse bridge needs). Documents load at browser speed. Export works, and prompts for a save location — arguably better than the browser.

The UA then read `OnshapeAppliance/0.1.0`; it now carries `ShapeShell/<version>`, and Onshape still classifies it as Chrome.

## Flatpak end to end (2026-09-18)

Installed with `flatpak install --user --bundle`, for 0.1.0:

| Check | Result |
|---|---|
| Hardware WebGL inside the sandbox | `ANGLE (NVIDIA … GTX 1660, OpenGL ES 3.2)`, maxTex 32768 — milestone 1's criterion holds |
| Chromium sandbox | **on**: every renderer/GPU/utility/zygote/broker runs with `seccomp=2` (seccomp-bpf filter active) and no `--no-sandbox`; zypak supplies `bwrap` zygotes |
| X11 exposure | none under Wayland — `DISPLAY` unset, no `/tmp/.X11-unix` in the sandbox. Flatpak lists `x11` in metadata whenever `fallback-x11` is declared, then withholds it at runtime; that entry is not a hole |
| Bridge | bundled binary runs from `/app/lib/…/resources/bridge`, binds 8181, and receives `-config ~/.config/spacemouse-bridge/config.json`, so host calibration applies |
| Cert pinning from the page | `200 OK` |
| Home directory access | none |
| Desktop integration | `.desktop` and all eight icon sizes exported to `~/.local/share/flatpak/exports` |

The 0.2.0 Flatpak, with extensions, was verified on 2026-09-26: see [extensions-plan.md](extensions-plan.md#phase-5-results-flatpak).

## Formats compared (2026-09-19)

This comparison is why 0.1.0 shipped as a Flatpak only. The formats differ in behaviour, not just packaging:

| | Chromium sandbox | Dock icon / app-grid launcher | Install |
|---|---|---|---|
| **AppImage** | **OFF** | no — not integrated | none (needs libfuse2) |
| **.deb** | on | yes | `sudo apt install ./…deb` |
| **Flatpak** | on (via zypak) | yes | user-level, no sudo |

The AppImage row was measured on a directly run AppImage built with electron-builder's defaults. It was re-measured when the AppImage came back for 0.2.0: see [AppImage](#appimage-2026-10-31).

*.deb sandbox:* its postinst installs an AppArmor profile (`/etc/apparmor.d/shapeshell`) that grants the binary `userns`, so creating a namespace no longer transitions into the restrictive `unprivileged_userns` profile — the same fix Chrome's own `.deb` uses on 24.04+. Its desktop entry has no `--no-sandbox`.

*.deb metadata:* the target refuses to build without `author.email` and `homepage`. `homepage` is now the GitHub repository, but `author.email` is still a **placeholder on the reserved `.invalid` TLD**; replace it before distributing a `.deb`.

## AppImage (2026-10-31)

*The AppImage was dropped again on 2026-12-09, before any was published; this section is kept as the record of the attempt.*

The 0.2.0 AppImage, built by electron-builder 26.15.3 with its static runtime (`toolsets.appimage: "1.0.3"`), Electron 44.4.1. "Launched as the desktop does" means `systemd-run --user`, which starts it unconfined under the user's systemd manager, as a GNOME launch is. A shell inside the Claude desktop app would not do: it is confined as `claude-desktop (unconfined)`, which allows user namespaces, and it runs with `no_new_privs`, so the setuid `fusermount3` cannot mount the AppImage.

| Check | Result |
|---|---|
| Runtime | `static-pie linked`, so no libfuse2 is needed. The default runtime `dlopen`s `libfuse.so.2`, which Ubuntu 26.04 does not install by default |
| Squashfs | zstd. Gear Lever 4.6.2's own `7zz` extracts the desktop entry and icon from it |
| Desktop entry | `io.github.akreager.ShapeShell.desktop`, `Exec=AppRun %U` with no `--no-sandbox`, `StartupWMClass=io.github.akreager.ShapeShell` |
| `.upd_info` | a 1024-byte section, empty as built; `scripts/release.js` writes `gh-releases-zsync\|akreager\|ShapeShell\|latest\|ShapeShell-*-x86_64.AppImage.zsync` into it, and `readelf` reads it back |
| `.zsync` | its `SHA-1` equals `sha1sum` of the AppImage, and its `URL` is the versioned file in the release |
| Gear Lever's matching | its GitHub updater's logic (`fetch_target_asset`), replayed on the release's asset names, picks the `.zsync` and then the AppImage beside it |
| Sandbox under electron-builder's launcher, launched as the desktop does | **off**. AppRun's `unshare -Ur true` probe fails with `write failed /proc/self/uid_map: Operation not permitted`, so AppRun adds `--no-sandbox`, and every renderer shows `Seccomp: 0` |
| Bitwarden under electron-builder's launcher, launched as the desktop does | **does not start**. Its worker throws `Cannot read properties of undefined (reading 'onCommitted')`, and no `worker ready` line is logged, so ShapeShell's service-worker shim never ran |
| The same files from a shell that may create user namespaces | sandbox on (`Seccomp: 2`), and `worker ready … webNavigation`: the shim runs and Bitwarden starts |
| ShapeShell's launcher (`build/AppRun`), launched as the desktop does, no AppArmor profile | **refuses to start**. It runs unconfined without `no_new_privs`, its probe fails, and zenity shows why; no Electron process starts. Closing the dialog exits 1, and the runtime unmounts and exits |
| ShapeShell's launcher from a shell that may create user namespaces | **starts sandboxed**: renderers, GPU process and broker at `Seccomp: 2`, each renderer in its own user, PID and network namespaces, and no process carries `--no-sandbox`. The network service runs with `--service-sandbox-type=none`, which Electron chooses; ShapeShell sets no switch for it. Quitting stops the bridge and frees 8181 |
| Bridge | runs from `/tmp/.mount_ShapeS…/resources/bridge`, binds 8181 and connects to spacenavd |
| Orphaned bridge | after a SIGKILL of the main process (under `KillMode=process`, which leaves the rest running as a GNOME app scope does), the bridge survives, keeps the old mount alive and holds 8181. The next launch could not reap it, since its executable path differed, and looped on `bind: address already in use`. Fixed by recording the spawn path in the pidfile; `npm run smoke-bridge-reap` covers it, and its first case fails against the old code |

Not separated: whether `--no-sandbox` alone stops the shim. The two Bitwarden runs also differ in mount path and launch context. ShapeShell's launcher never runs unsandboxed, so this no longer affects a release. Not tested: the AppImage with its AppArmor profile (loading one needs sudo), Stream Deck page switching, and Gear Lever's install and update flow end to end, which needs a published release.

## SpaceNavigator drift (2026-12-09)

The model kept moving after the puck was let go, on about half of all releases. Measured on the SpaceNavigator `046d:c626` with spacenavd `v1.3.1-24-gc2a6db9` and the bridge at `fa83af3`, by reading spacenavd's socket (`/run/spnav.sock`, protocol v0) and the puck's own reports (`/dev/hidraw0`, readable through the user's ACL) side by side. spacenavd ran with `sensitivity = 2.000`, so its values are twice the puck's.

| Check | Result |
|---|---|
| Device axes | `EV=20017`, `REL=3f`: six relative axes, no absolute ones |
| spacenavd, 40 s of moves | 514 motion events, **none all-zero**. Each rest left values held, e.g. `(-50, -4, 0, 8, -22, -4)` for 2.2 s |
| Puck vs spacenavd, 40 s of moves | the puck sent 1,168 reports, **320 of them all-zero**, and spacenavd forwarded none of those. At all 11 rests the puck's last reports were `(0, 0, 0)`; at the last one spacenavd held `(24, -16, 28, 174, 46, 68)` for 11.7 s, and the model spun |
| Which rests drifted | those whose leftover exceeded the bridge's deadzone (per axis, `0.06 × fullScale`: 19 on translation, 21 on rotation): 3 of 6 longer rests in the first recording, matching the owner's "about half" |
| Report rate while deflected | the puck every 8 ms (median), 16 ms at most over 1,089 intervals; spacenavd 8 ms median, 16 ms p99 over 1,336 gaps. The one longer gap, 72 ms, fell while the puck was already sending zeros |
| Leftovers leaking into the next move | 37 of 848 spacenavd events while moving carried a group (translation or rotation) over the deadzone while the puck sent zeros for that group; the largest was 30 |
| Why | Linux drops zero-valued relative events and frames left empty (`drivers/input/input.c`); spacenavd treats a relative value as the axis position and never resets it (`dev_usb_linux.c`); the bridge latched spacenavd's last event |
| Unpatched bridge, puck idle | its `/api/status` read `rx: -28`, above the rotation deadzone, so it was still steering the view |
| Patched bridge, 100 ms timeout | by eye, the drift became a brief twitch of about 100 ms and stopped. 40 ms then shipped without its own run on the puck |

## Plasma, the tray and the SpaceMouse panel (2026-12-27)

CachyOS, Plasma and KWin 6.8.4 on Wayland, NVIDIA 620.85.02, Electron 44.4.1. Everything ran in a private off-screen KWin session with its own D-Bus, to keep the tests away from the owner's desktop, profile and SpaceMouse settings. "0.3.1" is its source, run the same way.

| Check | Result |
|---|---|
| Toolbar against KWin's title bar, pixels from a screenshot | identical in all four cases: Breeze Dark `#292c30` focused and `#202326` not, Breeze Light `#dee0e2` and `#eff0f1` |
| The same without the colour switch | a toolbar painted `#292c30` came out as `#2d3033`: KWin lightens the dark tones of a surface tagged sRGB, which Chromium's are |
| Switching between light and dark while ShapeShell runs | Electron announces it up to 10 ms before the portal has the new colours, so reading them at once got the old ones. They are read 300 ms later |
| GNOME's look (`XDG_CURRENT_DESKTOP=GNOME`), captured page by page against 0.3.1 | toolbar and Manage window, light and dark, identical to the pixel; the menu differs only by its new entry |
| Hardware WebGL with the colour switch | `npm run gpu-check` passes, and its negative control fails |
| Pages left after the window closes | a `BaseWindow` leaves every page of its views running. Closed explicitly, none is left, an open extension popup's included |
| Tray | the icon appears; clicking it opens a window; a second launch does the same and exits. ~~Clicking it raises a covered window and restores a minimized one~~: that was seen with calls over D-Bus, and real clicks did neither. See [below](#raising-a-window-from-the-tray-2026-12-27) |
| Leaving | Quit in the tray menu, with no window open, and SIGTERM, with one or without, end the app within 0.3 s, with no bridge or listener left and port 8181 free |
| Tab type in the title, on a public Onshape document | right for every Part Studio, Assembly and Drawing clicked, inside folders too, 0.1 to 0.23 s after the click |
| Plasma's Global Menu | Electron binds KWin's `org_kde_kwin_appmenu_manager` and then attaches no menu, with `libdbusmenu-glib` present or not. KWrite, in the same session, attaches its own |
| SpaceMouse panel, worked with real pointer and key events | a drag, a tick and a typed number each save and reach the running bridge. Keys go to Onshape again after a click, a drag or Enter, and stay in the panel while a number is typed |

**The Flatpak**, built from this code and installed into a copy of the Flatpak directory, with a scratch home:

| Check | Result |
|---|---|
| New finish-args | `--talk-name=org.kde.StatusNotifierWatcher` for the tray, `--talk-name=org.freedesktop.ScreenSaver` for the lock screen. It needs no bus name of its own: in the sandbox Chromium registers the icon under its connection's unique name |
| Desktop colours and font | read from the portal, with no permission |
| Hardware WebGL, bridge from the page | GTX 1660 with a 32768 maximum texture size; `200` |
| SpaceMouse panel | saves to the host's `~/.config/spacemouse-bridge/`, and the bridge re-reads it |
| Quit, with a window open | everything in the sandbox is gone within 0.3 s, in three runs of three |
| Tab types, with the owner's StreamController fork packaged too and a simulated deck | opening a document, five tab clicks and leaving it each put the right page on the deck, 0.16 to 0.29 s after a click |
| Closing the window | the app stays in the tray with no page. About 5 seconds later the portal asks Plasma whether it may (`NotifyBackground`); unanswered, it keeps running |

### Raising a window from the tray (2026-12-27)

Real pointer clicks in the same off-screen session, with plasmashell's own panel and tray, and another application's window in front. The rules are those of KWin 6.8.4's `mayActivate()` and `mayActivateOnMap()`.

| Way, after a click on the tray icon | Result |
|---|---|
| `win.focus()`; the same with `moveTop()`, `app.focus({ steal: true })` or a moment of `setAlwaysOnTop()` | the window stays behind, and its task bar entry asks for attention |
| Another window of ours, new and focused, that passes the focus on | the new one gets the focus; passing it on is refused, as KWin wants input newer than the click |
| A child window that closes again | the focus returns to the other application: Electron does not tell Wayland whose child it is |
| `win.hide()` and `win.show()` | focused about 10 ms later. A maximized window stays maximized; one that isn't is centred |
| The same for a minimized window | only after `win.restore()` and `win.focus()`; on its own it stays minimized |

| Way, after a choice in the tray icon's menu | Result |
|---|---|
| `win.focus()` with Dolphin in front | works, 11 of 12 |
| `win.focus()` with an Electron window in front | refused, 8 of 8 |

So ShapeShell tries `focus()` for 150 ms and then hides and shows the window. With that, a click brought back a covered, a minimized, a maximized and a closed window, a choice in the menu brought both the main and the Manage window forward, and Bitwarden's popup opened after it. The Flatpak does the same. A second launch from Plasma's launcher needs only `focus()`, since its token arrives.

A window shown anew keeps its icon and its 3D view, and a deck page stays right: the KWin script of the StreamController fork reported the raised window's title and class at once, and the next Onshape tab after that.

An open [KWin issue](https://invent.kde.org/plasma/kwin/-/issues/186) aims to stop letting new windows through without a token. From then on the window will stay behind again, unless Electron has learned to take the one Plasma sends.
