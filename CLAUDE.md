# ShapeShell

Chrome-less Electron shell for cad.onshape.com with a live 6-DOF SpaceMouse bridge baked in (no manual bridge process, no manual cert import, no Tampermonkey), distributed as a Flatpak and an AppImage, with Stream Deck page switching via StreamController.

Full spec/handoff: [onshapeAppliance.md](onshapeAppliance.md). This file is the condensed working reference — read the handoff for the "why" behind anything below. Measured evidence (the tables, numbers and dates behind the conclusions here) is in [docs/measurements.md](docs/measurements.md).

**Status: all eight milestones complete. 0.1.0 shipped 2026-09-19; 0.2.0 is merged to `main` and being prepared for release. The Flatpak is the recommended format; 0.2.0 adds an AppImage for Gear Lever users, whose own launcher refuses to start without Chromium's sandbox, so on Ubuntu 24.04+ it needs a one-time AppArmor profile (see [Packaging](#packaging-milestone-5)).** Hardware WebGL verified, custom window chrome, and live 6-DOF SpaceMouse navigation driving the Onshape viewport — see [GPU, sandbox and environment](#gpu-sandbox-and-environment) and [Bridge integration](#bridge-integration). Two of the milestones needed no work at all: Onshape dropped its platform sniff (4), and StreamController already does the Stream Deck job against ShapeShell's `wm_class` (7) — see [docs/streamdeck.md](docs/streamdeck.md).

**Extensions: merged to `main` for 0.2.0 (2026-10-31).** The plan and every measured result are in [docs/extensions-plan.md](docs/extensions-plan.md).

- A supported list ships with the app: Bitwarden, Onshape Drawing Comfort and Rally for Onshape. **Nothing is installed by default**; an extension is downloaded only when the user presses Install in **Manage Extensions…** (menu). Anything else installs from a `.crx` or folder after a "here be dragons" warning.
- Store extensions track their newest release, accepted on signature and a permission ceiling; Drawing Comfort is pinned to a GitHub commit. Updates are checked at launch and never installed automatically; an available one lights a dot on the menu item.
- The Drawing Comfort and Rally authors were asked on 2026-09-26 to acknowledge their listing. Neither had replied by 2026-10-31, and the owner decided to ship both, listed but not installed by default. **The next release** is about withdrawing a listed extension and telling the user; see [the plan](docs/extensions-plan.md#next-release-removing-a-listed-extension-and-telling-the-user).
- Verified: Bitwarden end to end (login, 2FA, unlock, autofill); Drawing Comfort in a real drawing, including the `production-drawing-*` iframe; Rally in a Part Studio; and all of it in the installed 0.2.0 Flatpak (2026-09-26) with no new finish-args.
- Tests: `npm run test-extensions` (CRX, zip, installer, downloader; `TEST_NETWORK=1` adds live downloads), `npm run smoke-extensions` (tray, popups, APIs, Manage window; `SMOKE_NETWORK=1` adds a real install), `npm run smoke-launch` (`npm start` still shows a window) and `npm run ext-survey` (re-measures Electron's API gaps). `SHAPESHELL_DEV_EXTENSIONS` side-loads from source.

**Naming (2026-09-19).** Renamed from "Onshape Appliance" to **ShapeShell**, app ID `io.github.akreager.ShapeShell`, ahead of a public release on GitHub (`akreager/ShapeShell`). The old name and Onshape's own logo as the icon were trademark risks and would be rejected by Flathub; `com.allen.*` also implied a domain the owner doesn't control. The app ID determines where user data lives (`~/.var/app/<id>/` in Flatpak, `~/.config/ShapeShell/` from source), so it must not change again after people install it. The icon is an original isometric cube with RGB faces (`build/icon.svg`, rasterised by `npm run icons`); it replaced Onshape's logo, which remains in this repo's earlier git history — one reason the public GitHub repo starts from a fresh single commit. The SVG carries an Anthropic-signed C2PA provenance manifest (no personal data); editing the SVG invalidates that signature.

## Locked decisions — do not re-litigate

| Area | Decision | Reason |
|---|---|---|
| Engine | Electron | Tauri's WebKitGTK backend has WebGL/three.js instability on Linux — breaks Onshape's viewport. A Chromium fork is disproportionate (100GB+ disk, 16GB+ RAM, patch burden). |
| Bridge | `kchellappan/spacemouse_linux_ws` (Go), built into `resources/bridge/` by `npm run fetch-bridge` | Still the single static binary that bundles into `extraResources` with zero runtime deps; built from a pinned commit rather than committed, since it is 7.7MB and Go is already a build-time dependency. Changes it needs before upstream has them are carried as patches in `scripts/bridge-patches/`, not a fork; so far one, the [runaway fix](#the-model-ran-away-after-the-puck-was-let-go--fixed-by-a-patch-on-the-bridge). |
| ~~`navigator.platform` spoof~~ | **DROPPED — no longer needed.** | Onshape no longer gates the SpaceMouse path on `navigator.platform`. Verified 2026-09-17 against the live bundle `woolsthorpe.1b7f617f1ff70058bc61.js`: `navigator.platform` appears exactly once, in a generic OS classifier; `Win32` appears zero times; and `_3Dconnexion.prototype.connect` fires its XHR unconditionally. No CDP injection, no Tampermonkey. |
| Cert trust | `session.setCertificateVerifyProc` scoped to `127.51.68.120:8181` only | Never import the bridge's self-signed CA into the OS/browser trust store. |
| ~~Loopback alias~~ | **DROPPED — not needed on Linux.** | The kernel installs a `local 127.0.0.0/8 dev lo` route, so *every* `127.x.x.x` address is bindable and routable with no configuration. Measured: bound `127.51.68.120:8181` and completed a round-trip with no alias present, and the bridge serves there unprivileged. The original assumption came from macOS, where only `127.0.0.1` is routed to `lo0`. This deletes the `pkexec` helper, the systemd unit and the whole privileged first-run step, and makes the app portable to any Linux machine. |
| Packaging | **Flatpak, recommended, and AppImage** (AppImage re-added 2026-10-31, superseding "Flatpak only" of 2026-09-19); other formats are user-built and unsupported | Flatpak is the only format that keeps Chromium's sandbox on every distro with no setup, integrates the icon and launcher, and installs without sudo. The AppImage was dropped for running unsandboxed on Ubuntu 24.04+ and integrating nothing; it came back because Gear Lever installs it into the app menu and keeps it updated from GitHub releases. It ships its own launcher, which refuses to start rather than drop the sandbox, so on Ubuntu 24.04+ the user approves it once with an AppArmor profile (sudo). `.deb` also works but needs sudo. See [Packaging](#packaging-milestone-5). |
| Stream Deck | **StreamController**, configured to match ShapeShell's `wm_class`. No daemon in this repo. | It already does HID access, key dispatch and focus-driven page switching on Wayland, and it is packaged. The superseded plan — a systemd `--user` daemon on `python-elgato-streamdeck` → `ydotool` — would have rebuilt all of that, worse. See [docs/streamdeck.md](docs/streamdeck.md). |

## Architecture

```
ShapeShell/
├── src/
│   ├── main.js              # Electron main process
│   ├── chrome/              # toolbar.html, popover.html, preload.js,
│   │                        #   manage.html + manage-preload.js (Manage Extensions window)
│   ├── extensions/          # manager.js (loading + chrome.action state), api-host.js
│   │                        #   (tabs/windows/webNavigation), popup.js (action popup host),
│   │                        #   preload.js (in-extension shim), install.js + allowlist.js
│   │                        #   + allowlist.json + crx.js + zip.js (install pipeline),
│   │                        #   updates.js (store update check + downloads)
│   ├── bridge.js            # spawns/stops the bridge, pins its TLS cert
│   └── window-state.js      # window bounds persistence
├── resources/
│   └── bridge/               # gitignored; built by scripts/fetch-bridge.sh:
│                             #   spacemouse-bridge, LICENSE, LICENSE.gorilla-websocket, PINNED_COMMIT
├── scripts/                  # env-repair, run, package, fetch-bridge, gpu-check, fix-sandbox,
│                             #   render-icons, release, after-pack, ext-survey, test-extensions,
│                             #   smoke-extensions, smoke-launch, smoke-bridge-reap,
│                             #   run-node-script (+ fixtures/), bridge-patches/ (applied by fetch-bridge)
├── build/                    # icon.svg, icon.png, icons/NxN.png, AppRun (the AppImage launcher)
├── docs/                     # extensions-plan.md, measurements.md (measured evidence),
│   │                         #   streamdeck.md (Stream Deck setup), backlog.md (unscheduled work)
│   ├── evidence/             #   milestone 1 GPU results as JSON
│   └── releases/             #   v<version>.md, the notes npm run release publishes
└── package.json              # electron-builder config; the Flatpak manifest is generated from its `build.flatpak` block
```

### `main.js` responsibilities
- On `app.ready`: install the cert trust proc, then spawn the bridge. No privileged first-run step exists.
- Spawn the bundled bridge binary (`child_process.spawn`); pipe stdout/stderr to a log file; kill on `before-quit`.
- `BaseWindow` hosting two `WebContentsView`s — see [Window chrome](#window-chrome) — with `session.fromPartition('persist:onshape')`, `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- `session.setCertificateVerifyProc` on the `persist:onshape` session — accept only the bridge's own generated leaf certificate, and only for host `127.51.68.120`; everything else returns -3 to defer to Chromium.
- No CDP debugger, and no platform spoof — Onshape dropped its `navigator.platform` gate. Kept for reference if CDP is ever needed: `Page.enable` **hangs forever** if sent to a webContents that has never loaded a document, so attach only after something has loaded; and opening DevTools on a webContents detaches any debugger attached to it.
- Single-instance lock, custom app icon, `StartupWMClass` set in the `.desktop` file (needed for WM / Stream Deck focus-detection).
- **`require.main === module` is always false here** — in the main process `require.main` is Electron's own internal module, not the entry file. `main()` is therefore guarded by `SHAPESHELL_TEST_HARNESS`, which only `scripts/smoke-extensions.js` sets. Getting this wrong starts the app with no window and no error at all; `npm run smoke-launch` is the regression test.

### Window chrome

A `BaseWindow` (`frame` implicitly false via `titleBarStyle: 'hidden'`) holds two `WebContentsView`s: a 32px toolbar at `y=0` loading `src/chrome/toolbar.html`, and the Onshape content below it. Window buttons come from `titleBarOverlay` — drawn natively by the browser process, themed by GNOME, and they follow the user's `org.gnome.desktop.wm.preferences button-layout` (including left-side layouts) with no work on our part. The toolbar reserves that strip in CSS via `env(titlebar-area-width)`.

A third `WebContentsView` sits on top holding the hamburger popover (`src/chrome/popover.html`), normally `setVisible(false)`. It is an HTML popover rather than a native `Menu` because native menus on Linux are strictly vertical lists — the `header`/`palette` horizontal row types are macOS-only — so the back/reload/forward icon row cannot be expressed natively. It also avoids native popup positioning entirely.

**Rounded corners.** `win.contentView.setBackgroundColor('#00000000')` on the ROOT view is the load-bearing setting — with an opaque root, corners stay square no matter what else is set. Child views then get `setBorderRadius(8)`. Do **not** use `transparent: true`: it works, but it deletes Chromium's client frame, taking the drop shadow, the ~10px resize grab ring, and the native window buttons (`windowControlsOverlay.visible` flips to false) with it. `roundedCorners` is an exact no-op on Linux, and `win.setShape()` does nothing.

Radius must be **8, not GNOME's 15**: Chromium declares an opaque region that carves out exactly 8×8 per corner, and Mutter paints declared-opaque areas with blending disabled, so a larger arc renders as black wedges. 8px is plain GTK4's own `window.csd` radius. Corners must drop to 0 when maximized or fullscreen, mirroring libadwaita's `.maximized/.fullscreen` rule. `setBorderRadius` is uniform-only in Electron 44 (the per-corner object throws), which is why the toolbar view is `TOOLBAR_HEIGHT + 2*radius` tall and sits *below* the content view — it backs the content view's unavoidably-rounded top corners so the seam shows toolbar colour instead of see-through notches.

Measured facts that the implementation depends on:

- **Middle-click and Ctrl-click arrive as disposition `background-tab`, and Chromium passes NO `webContents`** (tab creation is deferred via `OpenURLFromTab`). The handler must therefore pass `url: target` through, or the fresh view falls back to `START_URL` and lands on the documents page — which was exactly the reported bug.
- **Mutter auto-maximizes** a window whose requested size is near the work area. 1600×1000 on a 1920×1080 display always opened maximized; 1440×900 does not.

- **GNOME 50 Mutter advertises no decoration protocol at all** (no `zxdg_decoration_manager_v1`), so every window is client-decorated. `frame: false` means literally nobody draws a titlebar — that was the original "no way to minimize or close" bug.
- **Child windows do not inherit `frame`/`titleBarStyle`/`webPreferences`** — a plain `{action:'allow'}` gets Chromium defaults and a 66px GTK headerbar. Hence the `createWindow` path, which must adopt `options.webContents` *exactly* (`new WebContentsView({ webContents: options.webContents })`) or Electron throws.
- **`WebContentsView` does not auto-resize.** Lay out on `win.contentView.on('bounds-changed')`, which always carries fresh bounds; `win.on('resize')` can fire stale on Wayland and is only a backstop.
- **`BaseWindow` has no `ready-to-show`** — that is BrowserWindow-only. Show on the toolbar's `did-finish-load`.
- **Clicking the toolbar steals key focus from the content view and does not return it.** Every toolbar action must call `contentView.webContents.focus()` or Onshape stops receiving keystrokes.
- **Chromium deletes `_metadata/` from any unpacked extension it loads.** Store CRXs ship one, so an installer that writes it gets a tree that changes on first load — which silently failed the "changed on disk" check on every later launch. The installer skips it.
- **An unpacked extension's id is derived from its path**, and `chrome.storage` is keyed by the id. Installs therefore update in place at a fixed directory; a per-version path wipes the extension's data on every update.
- **Installing or removing an extension does not reach Onshape pages already open.** Content scripts are injected as a page loads, so the change applies only after a reload — Chrome behaves the same. The Manage window says so; don't mistake it for an extension failing under Electron, which is how Rally for Onshape first looked.
- **A file dialog cannot be both a file and a folder chooser.** On Linux and Windows, `properties: ['openFile','openDirectory']` silently yields a **folder-only** chooser: files are unselectable and "Open" returns whichever folder is showing. It fails as a wrong-but-plausible path rather than an error, so the caller blames whatever it does with the result — here, the extension allowlist looked like it was rejecting a valid build. Offer two separate actions.
- **Never use `role:` menu items.** They carry baked-in accelerators (`Ctrl+R`, `F11`, `Ctrl+Q`, `Ctrl+Shift+I`) — exactly the keys deliberately left to Onshape — and they silently no-op under a `BaseWindow` host. A popped-up menu registers no accelerators; `registerAccelerator: false` makes that explicit.
- **`app.setDesktopName()` is the only thing that sets the Wayland `app_id`.** `app.setName()` and `--class` are ignored under Ozone/Wayland. Mutter copies `app_id` into `wm_class`, so this line is also what StreamController matches on — changing it breaks both `StartupWMClass` and Stream Deck page switching. See [docs/streamdeck.md](docs/streamdeck.md).
- **Switch views with `setVisible()`, never `removeChildView()` + `addChildView()`** — a removed-then-readded view stays `hidden` at 0fps. Relevant if tabs ever land.
- `hasShadow` stays default true, but not for the reason previously recorded: the shadow's *input region* extends ~10px beyond the window geometry, and that ring is the frameless resize grab area.
- `titleBarStyle: 'hiddenInset'`, `transparent: true`, and `minimizable`/`maximizable`/`closable` are all no-ops or broken on Linux — don't reach for them.

### Bridge integration

`npm run fetch-bridge` builds `kchellappan/spacemouse_linux_ws` from a pinned commit into `resources/bridge/` (gitignored). `src/bridge.js` spawns it on `app.ready` and kills it on quit, logging to `bridge.log` in userData.

Spawn flags: **`-no-auto-trust`** is essential — without it the bridge injects its CA into every browser NSS store it can find via `certutil`, which is exactly the system-wide trust change the spec rules out. We pass `-cert-dir <userData>/bridge-certs` so the cert lifecycle belongs to the app (and to avoid the snap-leaked `XDG_DATA_HOME`, which otherwise puts certs under `~/snap/code/...`).

Trust is **pinned to the bridge's own leaf certificate**, not merely scoped to the host: the handler reads `leaf.pem` (re-reading on mtime change) and byte-compares the presented DER. Host-only scoping would accept *any* certificate presented on that address, which is weaker than it needs to be in an app that also loads a live remote origin.

Verified end to end on 2026-09-17, from the real `https://cad.onshape.com` origin:

| Step | Result |
|---|---|
| Bridge binds `127.51.68.120:8181` with no loopback alias | listening |
| `spacenavd` connection | connected, device `usb-3Dconnexion_SpaceNavigator-event-if00` |
| XHR `https://127.51.68.120:8181/3dconnexion/nlproxy` (what Onshape actually calls) | **200** `{"port":8181,"version":"1.4.8.21486"}` |
| `wss://127.51.68.120:8181/3dconnexion` handshake | **open** — so `setCertificateVerifyProc` does cover WebSockets |
| Bridge lifecycle | dies with the app, no orphan, port released |

Note the failure mode the bridge's own docs warn about: **an XHR to an untrusted certificate fails silently with no prompt**, indistinguishable from the old platform sniff blocking the connection. If the SpaceMouse ever stops working, check the cert path before anything else.

### SpaceMouse sensitivity

Tuning lives in the bridge's own config at `~/.config/spacemouse-bridge/config.json`, **not** in this app and not in spacenavd. The app deliberately spawns the bridge with no motion flags (only `-no-auto-trust`, `-cert-dir`, `-host`, `-port`), and the bridge's precedence is *explicit flag > config file > built-in default* — so whatever is in that file wins, and takes effect on the next app launch. `npm run bridge-config` prints the effective settings.

**Calibration is done** (2026-09-17) and it did *not* change the speed: this SpaceNavigator measures `fullScale` 332 sliding / 350 tipping, i.e. essentially the built-in 350 default, with a resting noise floor of 0 and all six axes clean. So the earlier theory that slowness came from an underestimated full scale was wrong. The levers that actually matter are `panSpeed` (model diagonals/sec), `rotateSpeed` (rad/sec), `zoomSpeed` (e-foldings/sec), and `curve` — `curve` is 1.6, where higher means finer control near centre, so lowering it toward 1.0 makes small deflections noticeably faster. `deadzone` (0.06) sets ignored travel.

### The model ran away after the puck was let go — fixed by a patch on the bridge

**Cause** (measured 2026-12-09; the numbers are in [docs/measurements.md](docs/measurements.md#spacenavigator-drift-2026-12-09)). This SpaceNavigator (`046d:c626`) reports its six axes as *relative* axes (`REL=3f` in `/proc/bus/input/devices`, no `ABS`), and the Linux input core drops every relative event whose value is zero (`input_get_disposition`: `case EV_REL: … && value`), and with it any frame left empty (`num_vals >= 2`). So when the puck re-centres, its all-zero report never reaches spacenavd. spacenavd stores a relative value as if it were the axis position and never resets it (`dev_usb_linux.c`), so it falls silent still holding the last non-zero values, and the bridge kept applying them: the model drifted or spun until the next touch. Raw `/dev/hidraw0` showed the puck sending 320 all-zero reports in 40 seconds; spacenavd forwarded none of them. Whether a release drifted was luck: it did when a leftover happened to exceed the bridge's deadzone, about half the time.

**The fix** is `scripts/bridge-patches/0001-spacenav-treat-an-unrefreshed-deflection-as-a-centre.patch`, which `npm run fetch-bridge` applies on top of the pin: the bridge's `State()` returns a centred puck once no motion has arrived for **40 ms**. That is safe because a deflected puck reports every 8 ms (16 ms at most over 1,336 gaps) and spacenavd forwards every report, unchanged values included. A 100 ms version was verified on the puck on 2026-12-09 (the drift became a ~100 ms twitch); 40 ms, 2.5× the longest gap, was then shipped on the owner's call.

- **This section used to say a held puck "sends one event and then silence".** That was wrong, and so was the fix it proposed (`repeat-interval = 250` plus a 1 s staleness timeout). **Leave `repeat-interval` at `-1`:** with repeats on, spacenavd would keep re-sending the stuck values and the timeout would never fire.
- **Not fixed:** a stuck axis still leaks into the *next* move until that axis is touched again (37 of 848 events while moving, all small). The bridge receives one six-axis vector and cannot tell a stale axis from a held one while others refresh; that needs per-axis expiry in spacenavd, upstream.
- This machine's `/etc/spnavrc` has `sensitivity = 2.000` (set 2026-11-08, after calibration). It doubles every value spacenavd sends, leftovers included, so the bridge reaches its calibrated full scale at half deflection.
- The patch must go when the pin moves past an upstream equivalent; `fetch-bridge.sh` fails if it no longer applies.

**The puck also drops off USB.** This SpaceNavigator is old and periodically falls off the bus mid-session — on Windows too, so it is hardware, not us. The kernel signature is in the spacenavd journal:

```
read error: No such device
removing device: 3Dconnexion SpaceNavigator (id: 1 path: /dev/input/event3)
adding device (id: 2)            <- after a physical replug
```

**spacenavd survives this** (same pid throughout) and re-attaches on replug, so the bridge never loses its socket and never exits. A dropout mid-motion falls silent just like a release, so the same timeout now stops the runaway it used to cause. Recovery is a replug; no app restart is needed.

**The bridge's restart supervision in `src/bridge.js` is for neither of these** — it covers the case where the bridge exits because spacenavd itself died, which its own comment calls "not recoverable in place" (the packaged unit uses `Restart=always`/`RestartSec=10`; we spawn it directly, so we supply that policy: 2s→30s backoff, reset after a 60s stable run, suppressed on intentional shutdown).

### Packaging (milestone 5)

`npm run pack` builds the Flatpak and the AppImage into `dist/` (`npm run pack:flatpak` or `npm run pack:appimage` for one, `npm run pack:dir` for a fast unpacked build). `npm run release` builds both and publishes them; see [Releasing](#releasing). `scripts/package.sh` builds the bridge first if `resources/bridge/` is missing, since it is gitignored and a clean checkout would otherwise silently ship a package with no SpaceMouse support.

Verified on built packages: the bundled bridge is used, not the repo copy (`readlink /proc/<pid>/exe` resolved inside the package), it binds 8181, the `.desktop` file is named `io.github.akreager.ShapeShell.desktop` with a matching `StartupWMClass`, and the icon ships.

`desktopName` is a **root-level** package.json field, not a `linux` option — `linux.syncDesktopName: true` reads it from there and names the `.desktop` file to match `app.setDesktopName()` in main.js, which is what links running windows to the entry and its icon. Without it electron-builder warns and window association breaks.

**Formats behave differently, not just package differently.** The [2026-09-19 comparison](docs/measurements.md#formats-compared-2026-09-19) found the Chromium sandbox on in the Flatpak (via zypak) and the `.deb` (its postinst installs an AppArmor profile granting `userns`, as Chrome's own `.deb` does), and off in an AppImage. That is why 0.1.0 shipped as a Flatpak only. The AppImage came back for 0.2.0 (2026-10-31) because Gear Lever puts it in the app menu and keeps it updated, and it was [re-measured](docs/measurements.md#appimage-2026-10-31) for that. What constrains the build:

*AppImage sandbox — ShapeShell ships its own launcher.* electron-builder's `AppRun` probes `unshare -Ur true` and silently adds `--no-sandbox` if it fails. On Ubuntu 24.04+ a desktop launch always fails it (`write failed /proc/self/uid_map: Operation not permitted`; the `unprivileged_userns` profile denies the capability), and the squashfs is `nosuid`, so the setuid helper can't rescue it: that AppImage ran unsandboxed and said nothing. `build/AppRun` replaces it. It keeps electron-builder's environment and its probe, but as a check: when the probe fails, zenity (or a notification) says why and it exits 1, and it never adds `--no-sandbox` itself; an explicit one from the user passes through. `scripts/after-pack.js` copies it into the unpacked app, and it wins only because electron-builder 26.15.3 writes its own `AppRun` into the staging folder and then copies the unpacked app over it, so `release.js` refuses to publish an AppImage whose `AppRun` is not byte-identical to `build/AppRun`. `appImage.executableArgs: []` still matters: by default electron-builder also puts `--no-sandbox` in the desktop entry's `Exec=`, and Gear Lever copies `Exec=`'s arguments into its own entry.

*The approval on Ubuntu 24.04+* is an AppArmor profile attached to the installed file's exact path, `flags=(unconfined)` with `userns,`; the README gives the commands. Every child inherits the label, including everything under `/tmp/.mount_*`, and replacing the file in place keeps it attached; both are observed on this machine for Branchline, the owner's other Electron AppImage, and not yet for ShapeShell. Name it `shapeshell-appimage`: the `.deb`'s postinst already installs a profile named `shapeshell`. The profile trusts whatever file is at that path, so it must name the path exactly, never a glob. It needs sudo, so it stays a documented manual step, never something the app does.

*Bitwarden did not start in the unsandboxed AppImage* that electron-builder's launcher produced: ShapeShell's service-worker preload, which supplies `chrome.webNavigation`, never ran (no `worker ready` line), while the same files with the sandbox on ran it. The cause was not isolated, since the runs also differed in mount path and launch context; one guess is that `--no-sandbox` switches Electron to a renderer client that skips service-worker preloads. ShapeShell's launcher never runs unsandboxed, so it no longer arises, but anything that ever brings `--no-sandbox` back should expect extension workers to break.

*AppImage runtime:* `toolsets.appimage: "1.0.3"` selects electron-builder's static runtime, marked beta in 26.15.3. It needs no libfuse2, whereas the default runtime `dlopen`s `libfuse.so.2`, which Ubuntu 26.04 does not install by default (`libfuse2t64` provides it). Its squashfs is zstd, which Gear Lever's extractor reads.

*AppImage user data:* the AppImage uses `~/.config/ShapeShell/`, the same user-data directory as a run from source, so the two share sign-in state, extensions and `bridge.pid`. The Flatpak keeps its own under `~/.var/app/`. Each AppImage launch mounts at a new `/tmp/.mount_*` path, which is why the bridge's pidfile records the path it was spawned from.

*Dock icon:* on GNOME Wayland the icon comes **only** from an installed `.desktop` file whose name matches the window's app_id. Mutter offers no per-window icon protocol (no `xdg_toplevel_icon_manager_v1` in the registry) and Electron sends none, so setting `icon` on the window does nothing here. A directly-run AppImage installs no desktop file, hence the generic gear. `.deb` and Flatpak both install one. Gear Lever writes its own entry for an AppImage and keeps its `StartupWMClass`, as it did for Branchline; GNOME matches windows on that too, but this is not yet verified for ShapeShell.

*Icon sizes:* the hicolor theme indexes 16–512 but **not 1024×1024**, so a lone 1024px icon installs somewhere GNOME never looks. `linux.icon` points at `build/icons/` (16, 24, 32, 48, 64, 128, 256, 512), rendered from `build/icon.svg`.

**Flatpak specifics.** electron-builder's defaults are unusable as-is: runtime `20.08` (2020, EOL) and `finishArgs` granting `--filesystem=home` and `pulseaudio` while omitting the spacenavd socket. The config pins runtime/base `25.08` and a minimal permission set: wayland + fallback-x11, ipc, `--device=dri`, network, `/run/spnav.sock`, and read-write `xdg-config/spacemouse-bridge` (`:create`, so it exists even for a user who has never calibrated). It was read-only at first, which left Flatpak-only users no way to save a calibration; the bundled bridge can calibrate from inside the sandbox via `flatpak run --command=/app/lib/<id>/resources/bridge/spacemouse-bridge <id> -calibrate -config ~/.config/spacemouse-bridge/config.json`, verified to reach spacenavd and write the file. Hardware GL inside the sandbox needs the NVIDIA extension matching the **exact** host driver — `org.freedesktop.Platform.GL.nvidia-595-91-07//1.4` for driver 595.91.07 (re-checked 2026-10-31 and still current; it was `nvidia-595-84` at 0.1.0) — which must be reinstalled whenever the driver updates. Inside the sandbox `XDG_CONFIG_HOME` is remapped per-app, so `src/bridge.js` passes `-config` pointing at the host's file when `FLATPAK_ID` is set; otherwise calibration would be silently ignored.

**The Flatpak is verified end to end** ([2026-09-18 for 0.1.0](docs/measurements.md#flatpak-end-to-end-2026-09-18), [2026-09-26 for 0.2.0's extensions](docs/extensions-plan.md#phase-5-results-flatpak)): hardware WebGL inside the sandbox, Chromium's sandbox on, no X11 under Wayland, no home directory access, the bundled bridge binding 8181 with host calibration applied, cert pinning answering 200 from the page, and the desktop file and icons exported. Flatpak lists `x11` in the metadata whenever `fallback-x11` is declared, then withholds it at runtime under Wayland, so that entry is not a hole.

To check sandbox status, read `Seccomp:` from `/proc/<pid>/status` for the renderer processes (2 = active) — don't grep command lines for `--no-sandbox`, which self-matches the shell doing the grepping. Zypak rewrites each child's command line into one space-joined string, so find renderers by matching `--type=renderer` in the whole of `/proc/<pid>/cmdline`, not by splitting it on NUL; split, it finds no renderers and a check passes vacuously.

**`flatpak run --env=XDG_CONFIG_HOME=…` does not give a throwaway profile.** Flatpak sets the XDG directories after applying `--env`, so the app still runs on its real profile under `~/.var/app/`. Measured 2026-09-26, when a test meant for a scratch profile installed extensions into the real one.

**Saving an export works in the Flatpak** (verified 2026-09-26). With no `--filesystem=home`, Chromium's save dialog goes through the xdg-desktop-portal `FileChooser.SaveFile` call, and the file lands where the user chose. Electron titles that dialog with the download's URL, which for an export is an unreadable `blob:https://cad.onshape.com/…` address, so `titleSaveDialogs()` in `main.js` titles it "Save File" (verified on the portal call, 2026-09-26). The Flatpak also has its own profile under `~/.var/app/io.github.akreager.ShapeShell/`, so it needs its own sign-in, and its own extension installs.

**Build gotchas, from confined shells:**
- Any `flatpak` command run *without* `env-repair` from a VS Code snap terminal uses the snap-leaked `XDG_DATA_HOME` and installs into `~/snap/code/<rev>/.local/share/flatpak` — invisible to the desktop, and deleted when snap garbage-collects that revision. This happened once (3GB of runtimes, moved into place afterwards). Always source `scripts/env-repair.sh` first; note the snap revision changes when VS Code auto-updates.
- `flatpak-builder`'s `rofiles-fuse` step fails with "Failure spawning rofiles-fuse" in two kinds of shell. AppArmor's `fusermount3` profile refuses to pass the FUSE fd to a peer confined as `snap.code.code` (a VS Code snap terminal). A Claude desktop app session runs with `no_new_privs` (`NoNewPrivs: 1` in `/proc/self/status`), so the setuid `fusermount3` never becomes root and reports "mount failed: Operation not permitted"; its `claude-desktop` label is `(unconfined)` and refuses nothing. `scripts/package.sh` adds `--disable-rofiles-fuse` only in those shells, via a temporary PATH shim, since electron-builder exposes no way to pass builder args. A normal terminal needs no workaround. The same failure stops an AppImage from mounting in such a shell; `systemd-run --user <AppImage>` starts it outside the session, unconfined and without `no_new_privs`, as a desktop launch would.

**Install one format, not several.** The `.deb` and the Flatpak both export `io.github.akreager.ShapeShell.desktop`, and Gear Lever's entry for the AppImage claims the same `StartupWMClass`, so installing two yields duplicate or shadowed app-grid entries. Two formats running at once also fight over the bridge port: the second one's bridge cannot bind 8181.

### Releasing

`npm run release` publishes `v<version>` from package.json; `npm run release -- --no-publish` stops before uploading and leaves every file in `dist/`. Publishing refuses a dirty tree, an unpushed HEAD, a tag that is already released or drafted (or exists at another commit), and missing notes, which come from `docs/releases/v<version>.md`. It needs `zsyncmake` (`sudo apt install zsync`) and a signed-in `gh`.

One electron-builder run makes both formats, and the AppImage's `AppRun` must then be `build/AppRun`, byte for byte, or nothing is published. Then, in this order, because the `.zsync` records the SHA-1 of the finished file and nothing may touch the AppImage after it:

1. The AppImage's `.upd_info` section gets `gh-releases-zsync|akreager|ShapeShell|latest|ShapeShell-*-x86_64.AppImage.zsync`. electron-builder has no option for it, so `release.js` patches the section, zero-padded. A plain `npm run pack` AppImage carries none.
2. `zsyncmake` writes `ShapeShell-<version>-x86_64.AppImage.zsync`, whose `URL:` is that version's AppImage.
3. `SHA256SUMS` covers the AppImage and the Flatpak.
4. A draft release gets all four files and is then published as latest; GitHub creates the tag at HEAD. "latest" skips drafts, so installed copies never see a release whose `.zsync` hasn't arrived.

Gear Lever reads the line with `readelf`, asks the GitHub API for the latest release, takes the asset matching the pattern, and strips `.zsync` to find the AppImage beside it, so each `.zsync` must be named after its AppImage. It offers an update when the `.zsync`'s `SHA-1` differs from the installed file's, and it sends no credentials, so the repository must stay public. Installed copies are stranded by renaming the repository or the files, changing the update line, leaving a release as a draft or prerelease (both invisible to "latest"), or changing the AppImage after `zsyncmake`, after which its SHA-1 never matches and Gear Lever offers the same update forever.

### Portability of the scripts

The scripts were first written against one machine and have been de-specialised for other users:

- `scripts/env-repair.sh` only touches XDG state when the VS Code snap leak is actually present (`XDG_DATA_DIRS_VSCODE_SNAP_ORIG` set, or `GSETTINGS_SCHEMA_DIR` under `/snap/`), and restores the snap's own recorded originals. It once hardcoded Ubuntu paths into `XDG_DATA_DIRS` unconditionally, which on any other distro would have discarded a correct value — including `/var/lib/flatpak/exports/share`. It also no longer refuses to start when `gsettings` or the GNOME schema is absent (e.g. KDE). Elsewhere it only unsets `ELECTRON_RUN_AS_NODE`.
- `npm run gpu-check` asserts *hardware* rendering, not a vendor: it used to require an NVIDIA renderer and a 16384 max texture size, which would have failed every working AMD or Intel GPU. It now writes to the gitignored `dist/gpu-check/`, so running it no longer dirties the tree; `docs/evidence/` keeps the original milestone 1 results.
- The bridge's MIT license and gorilla/websocket's BSD-2 license ship next to the binary, since both require their notice to accompany redistributed binaries.

### Onshape sign-in does not persist across restarts — diagnosed, not a bug in our code

Onshape's authenticated cookies (`on`, `onapp`, `XSRF-TOKEN`, `on-session-id`, `_u`) are **session-scoped** — no `Expires`/`Max-Age` — so Chromium never writes them to disk. The 2FA device-trust cookie `tt` (host `cad.onshape.com`, path `/api/v14/users/session`) *is* persistent with a 30-day expiry, which is exactly why 2FA is remembered while sign-in is not.

Our configuration is exonerated: `persist:onshape` is correct, nothing clears storage, and `learn.onshape.com`'s year-long `authToken` persists fine in the same partition. There is **no "keep me signed in" checkbox** — the only persistence control in the whole flow is `rememberTotp` ("Remember this computer for the next 30 days") inside the 2FA step, which is the `tt` cookie. Onshape also enforces a ~4-hour server-side idle timeout. `--persist-session-cookies` is a measured no-op; Electron hardcodes `persist_session_cookies=false`.

This also explains the browser's behavior: a browser keeps you signed in because its process stays alive holding the cookies in RAM, and drops you after a few hours idle because of the server timeout — not because it persisted anything.

**Decision (2026-09-17): accepted as-is, not a bug to fix.** The only possible fix is to mirror the session cookies in memory and rewrite them with an explicit expiry on quit. It was declined deliberately: it would mean writing live auth cookies to disk, it only ever buys restarts inside the ~4-hour idle window, the first server response resets the cookie back to session scope, and Electron stores this cookie DB in **plaintext** (`value` populated, `encrypted_value` empty). Do not re-open this without a new reason.

### Stream Deck — StreamController, not a component of this repo

Focus ShapeShell, the deck switches pages. StreamController does it by matching `wm_class` `io.github.akreager.ShapeShell`; verified end to end 2026-09-22. Nothing is built, shipped or spawned here — no daemon, no udev rule, no first-run step.

Setup, the two silent failure modes that make it look broken, and the verification commands: **[docs/streamdeck.md](docs/streamdeck.md)**.

The one fact that constrains this repo: **the window title is the constant `ShapeShell`** — Electron sets a `BaseWindow` title once from the app name, and unlike a `BrowserWindow` it never syncs the page title, because the content is a `WebContentsView`. So a title regex matches nothing useful, and every Onshape context looks identical to the matcher. Giving `pushState` a `win.setTitle()` is what per-element pages (Part Studio / Assembly / Drawing) would need.

## Build plan / milestones (in order)

Reordered 2026-09-17: packaging moved ahead of the Stream Deck work, which was a nice-to-have with its own lifecycle, whereas packaging is what makes the app installable and is the last hard requirement.

1. ~~**Scaffold**~~ — DONE. Bare Electron app on cad.onshape.com with hardware WebGL confirmed. See [GPU, sandbox and environment](#gpu-sandbox-and-environment).
2. ~~**Bridge spawn**~~ — DONE. Built into `resources/bridge/` by `npm run fetch-bridge`, spawned and killed around the app lifecycle, supervised on unexpected exit. No loopback alias was needed.
3. ~~**Loopback + cert automation**~~ — DONE, reduced to just `setCertificateVerifyProc` pinned to the bridge's own leaf; no loopback work was needed at all.
4. ~~**Platform spoof**~~ — DONE by deletion. Onshape dropped its `navigator.platform` gate, so no CDP injection exists. Live 6-DOF motion confirmed driving the Onshape viewport.
5. ~~**Packaging**~~ — DONE. Flatpak only; released as v0.1.0 on GitHub (2026-09-19). The AppImage came back for 0.2.0 (2026-10-31), for Gear Lever. See [Packaging](#packaging-milestone-5).
6. ~~**Polish**~~ — DONE. Original icon, `.desktop` entry whose `StartupWMClass` matches `app.setDesktopName`.
7. ~~**Stream Deck daemon**~~ — DONE by deletion (2026-09-22). StreamController does the whole job, including the auto-switch-on-focus that was only a stretch goal here, so no daemon, udev rule or shortcut map was written. Configured against ShapeShell's `wm_class` and verified on the Stream Deck MK.2 (`0fd9:0080`). See [docs/streamdeck.md](docs/streamdeck.md).
8. ~~**Extensions**~~ — DONE (added 2026-09-19, after the original seven; merged 2026-10-31 for 0.2.0). Chrome extensions from a supported list, with a toolbar tray, popups and the Manage Extensions window; nothing is installed by default. See [docs/extensions-plan.md](docs/extensions-plan.md).

Unscheduled work, so far a SpaceMouse settings panel, is in [docs/backlog.md](docs/backlog.md).

## GPU, sandbox and environment

Hardware WebGL works with **zero Chromium switches** on Electron 44.4.1 under native Wayland (milestone 1, 2026-09-15): ANGLE on the GTX 1660, WebGL2 with a 32768 max texture size, vsync-locked 16.7ms frames, and Onshape's own `/check` page passes every row. The numbers are in [docs/measurements.md](docs/measurements.md#milestone-1-hardware-webgl-2026-09-15) and the raw JSON in `docs/evidence/`. Re-run the gate with `npm run gpu-check`; its `--disable-gpu` negative control must fail.

Onshape classifies the default Electron UA as Chrome. The UA carries the productName (`ShapeShell/<version>`), so productName must never contain `edge`, `chromium` or `opr`.

`vulkan: disabled_off` is expected and fine — the Wayland ozone backend refuses Vulkan and falls back to GL.

### chrome-sandbox must be setuid-root — run `npm run fix-sandbox`

After every `npm install` / `npx install-electron`, run `npm run fix-sandbox` (needs sudo). Without it, `npm start` from a normal terminal aborts with *"The SUID sandbox helper binary was found, but is not configured correctly."*

Chromium's namespace sandbox needs `CAP_SYS_ADMIN` inside a fresh user namespace. With `kernel.apparmor_restrict_unprivileged_userns=1` (default on Ubuntu 24.04+), an unconfined process that calls `userns_create` is transitioned into the `unprivileged_userns` AppArmor profile, which **denies `CAP_SYS_ADMIN`** — the `allow userns,` line in that profile permits *creating* the namespace, not the capability needed *inside* it. Chromium then falls back to the setuid helper, which aborts unless root-owned and mode 4755.

Never use `--no-sandbox` to dodge this: the app loads a live remote origin.

**Caveat on the milestone 1 evidence:** it was captured from a shell confined by `snap.code.code` in *complain* mode, which permits `userns_create` and so never transitions into `unprivileged_userns`. The GPU findings are unaffected, but that environment masked this sandbox requirement — verify sandbox-related behavior from an ordinary unconfined terminal, not a VS Code one. A Claude desktop app session has the same blind spot: it is confined as `claude-desktop`, which also permits user namespaces (measured 2026-10-31: `unshare -Ur true` succeeds there and fails under `systemd-run --user`). Use `systemd-run --user` to see what a desktop launch sees.

### Two environment landmines (both VS Code snap leaks)

`scripts/env-repair.sh` fixes both; `npm start` and `npm run gpu-check` source it. Launching Electron without it from a VS Code terminal fails in ways that look like something else entirely:

1. **`ELECTRON_RUN_AS_NODE=1`** (from the extension host) → the electron binary runs as plain Node, `require('electron')` returns a path string, and `app` is undefined. Symptom: `TypeError: Cannot read properties of undefined (reading 'on')`.
2. **`GSETTINGS_SCHEMA_DIR` / `XDG_DATA_HOME` / `XDG_DATA_DIRS`** point at a snap-private gschema cache missing `org.gnome.desktop.interface font-antialiasing` → Chromium's GTK code SIGSEGVs before any window appears. It still crashes with `--disable-gpu`, so it masquerades as an NVIDIA/Wayland GPU failure. All three must be repaired; fixing two still crashes.

### Do not add these Chromium switches

Each was measured on this machine. `--use-gl=desktop`, `--use-gl=egl`, `--use-angle=gles` each **kill** hardware WebGL (`getContext` returns null). `--ignore-gpu-blocklist` and `--disable-software-rasterizer` are exact no-ops. `--disable-gpu-sandbox` and `--in-process-gpu` work but drop a security boundary / GPU crash isolation. `app.commandLine.appendSwitch()` **cannot** set `ozone-platform` — the platform is chosen before the main script is evaluated; use argv (`npm run start:xwayland`) or `XDG_SESSION_TYPE`.

### Deviations from the spec's architecture tree

- **No `src/preload.js`** — nothing to expose in M1, and an empty preload is exactly where a future session would wrongly put the CDP-locked platform spoof.
- **No GPU/ozone switches** in `main.js`, per the measurements above.
- Added `scripts/` (env repair, launcher, GPU gate) and `docs/evidence/`, which the spec tree didn't anticipate.

## Testing checklist

- [x] Hardware WebGL confirmed via `getGPUFeatureStatus().webgl === 'enabled'` + `UNMASKED_RENDERER_WEBGL` regex, with a `--disable-gpu` negative control (replaces the spec's original `chrome://gpu` line — that needs a rendered window and a human, and was never verified to load on Electron 44)
- [x] Bridge starts/stops cleanly with the app, and a crash-orphaned bridge is reaped on next launch (Linux does not kill children with their parent, so this needed an explicit pidfile + `/proc/<pid>/exe` identity check). The pidfile records the spawn path, since an AppImage orphan runs from the previous launch's mount; `npm run smoke-bridge-reap` covers it, with a negative control
- [x] Live 6-DOF motion drives the Onshape viewport — confirmed by `navigation active client=Onshape` plus puck-button `fit` events in bridge.log
- [x] The model stops when the puck is let go — raw HID beside spacenavd proved the lost zero reports, the patch's tests fail without it, and the owner saw the drift shrink to a ~100 ms twitch on the 100 ms build (2026-12-09). The shipped 40 ms build has passed the bridge's tests but was not separately watched on the puck
- [x] Cert trust is pinned, not merely scoped — a rogue TLS server on the same IP with a *valid* SAN for it is rejected, while the bridge is accepted and public HTTPS still verifies normally
- [x] ~~Loopback alias survives a reboot~~ — moot; no alias is needed on Linux
- [x] AppImage: static runtime, update information and a `.zsync` that Gear Lever's matching accepts, and the bridge runs from the mount (see [docs/measurements.md](docs/measurements.md#appimage-2026-10-31))
- [x] AppImage launcher, with a negative control: launched as the desktop does with no profile, it refuses to start and says why (exit 1, no Electron process, mount released); where user namespaces are allowed, it starts sandboxed (`Seccomp: 2`, each renderer in its own namespaces, no `--no-sandbox` anywhere)
- [ ] AppImage with its AppArmor profile, installed through Gear Lever: starts sandboxed with every process labelled `shapeshell-appimage`, Bitwarden starts, and StreamController switches pages — needs the profile loaded, which needs sudo
- [ ] AppImage through Gear Lever: installs into the app menu, the dock icon matches the window, and an update is offered and applied — needs a published release, and a second one to update to
- [ ] AppImage on a clean VM, and on a distro without user-namespace restrictions, where it should start sandboxed with no profile
- [x] Flatpak sandbox: bridge binds `127.51.68.120:8181` and Onshape reaches it (200 from the page)
- [x] Flatpak: saving an export goes through the portal and lands where chosen
- [x] Flatpak: extensions install, load and persist, and the unsupported-install choosers are the portal's — no new finish-args (see [docs/extensions-plan.md](docs/extensions-plan.md#phase-5-results-flatpak))
- [ ] Flatpak on a non-NVIDIA GPU, a non-GNOME desktop, and a non-Ubuntu distro — untested
- [x] Stream Deck page switches on focus — `Auto changing page` in StreamController's log the moment ShapeShell takes focus. HID access is StreamController's concern, not ours
- [x] ~~DevTools shortcut vs the CDP-attached spoof~~ — moot; there is no CDP debugger and no spoof

## Open risks

- Onshape could change its client at any time (undocumented integration): its UA classifier, or the `_3Dconnexion` connect path the bridge relies on.
- `spacemouse_linux_ws` is young and largely verified by its own author; its behaviour is pinned to one commit by `scripts/fetch-bridge.sh`, plus the patches in `scripts/bridge-patches/`. The runaway patch is measured on one SpaceNavigator only; a device that falls silent while held steady would stop after 40 ms.
- Only one machine has run it so far (Ubuntu 26.04, GNOME 50 Wayland, NVIDIA). Other GPUs, desktops and distros are the main unknown.
- The NVIDIA Flatpak GL extension must match the host driver exactly; a driver update without the matching extension silently drops WebGL to software.
- On Ubuntu 24.04+ the AppImage starts only after the user installs an AppArmor profile with sudo. Its launcher's dialog points to the README, but the step is manual, and the profile trusts whatever file sits at the installed path.
- The AppImage depends on electron-builder's static runtime, still marked beta, and on electron-builder copying the unpacked app over the `AppRun` it generates, which `release.js` checks. Installed copies find updates only while the repository, the file names and the embedded update line stay as they are.
