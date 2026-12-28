# ShapeShell

Chrome-less Electron shell for cad.onshape.com with a live 6-DOF SpaceMouse bridge baked in (no manual bridge process, no manual cert import, no Tampermonkey), distributed as a Flatpak, with Stream Deck page switching via StreamController.

Full spec/handoff: [onshapeAppliance.md](onshapeAppliance.md). This file is the condensed working reference — read the handoff for the "why" behind anything below. Measured evidence (the tables, numbers and dates behind the conclusions here) is in [docs/measurements.md](docs/measurements.md).

**Status: all eight milestones complete. 0.1.0 shipped 2026-09-19, 0.2.0 on 2026-12-10 (GitHub's date, UTC), 0.3.0, Bitwarden's inline autofill menu, on 2026-12-12, 0.3.1, which fixed its unlock window, on 2026-12-13 (GitHub's date; 2026-12-12 locally), and 0.4.0, the tray, Plasma's look and the SpaceMouse panel, on 2026-12-28 (GitHub's date; 2026-12-27 locally), all as a Flatpak only: the AppImage added for 0.2.0 was dropped again on 2026-12-09, before any was published (see [Packaging](#packaging-milestone-5)).** Hardware WebGL verified, custom window chrome, and live 6-DOF SpaceMouse navigation driving the Onshape viewport — see [GPU, sandbox and environment](#gpu-sandbox-and-environment) and [Bridge integration](#bridge-integration). Two of the milestones needed no work at all: Onshape dropped its platform sniff (4), and StreamController already does the Stream Deck job against ShapeShell's `wm_class` (7) — see [docs/streamdeck.md](docs/streamdeck.md).

**Extensions: merged to `main` for 0.2.0 (2026-10-31).** The plan and every measured result are in [docs/extensions-plan.md](docs/extensions-plan.md).

- A supported list ships with the app: Bitwarden, Onshape Drawing Comfort and Rally for Onshape. **Nothing is installed by default**; an extension is downloaded only when the user presses Install in **Manage Extensions…** (menu). Anything else installs from a `.crx` or folder after a "here be dragons" warning.
- Store extensions track their newest release, accepted on signature and a permission ceiling; Drawing Comfort is pinned to a GitHub commit. Updates are checked at launch and never installed automatically; an available one lights a dot on the menu item.
- The Drawing Comfort and Rally authors were asked on 2026-09-26 to acknowledge their listing. Neither had replied by 2026-10-31, and the owner decided to ship both, listed but not installed by default. **0.5.0** is about withdrawing a listed extension and telling the user; see [the plan](docs/extensions-plan.md#050-removing-a-listed-extension-and-telling-the-user). It was meant to be the release after 0.2.0 until the inline autofill menu went first, as 0.3.0 (2026-12-12), followed by its fix, 0.3.1, and the owner's move to Plasma, 0.4.0.
- Verified: Bitwarden end to end (login, 2FA, unlock, autofill); Drawing Comfort in a real drawing, including the `production-drawing-*` iframe; Rally in a Part Studio; and all of it in the installed 0.2.0 Flatpak (2026-09-26) with no new finish-args.
- **Bitwarden's inline autofill menu** (the icon in a login field) works on the sign-in page as of 0.3.0 (2026-12-12): Electron never fired `runtime.onInstalled`, where Bitwarden turns it on, and echoing storage writes back into Bitwarden's worker crashed it. Verified with real Bitwarden through a test harness, and used by the owner from source and in the Flatpak while testing 0.3.1 (2026-12-12). See [the plan](docs/extensions-plan.md#the-inline-autofill-menu-2026-12-12).
- **0.3.1 (2026-12-13, GitHub's date) fixed Bitwarden's unlock popout**, which shrank the ShapeShell window to 480 px and never closed itself, because windows ShapeShell opens for an extension were invisible to `windows.getCurrent`, `tabs.query` and `windows.get`, and Electron reports `sender.tab.windowId` as `0`. The owner found it in the 0.3.0 Flatpak, and the brief is [docs/handoff-0.3.1.md](docs/handoff-0.3.1.md).
  - **The fix:** such a window is now a Chrome `popup` window with one tab, and an extension may focus an Onshape window but never resize it.
  - **Verified** by the smoke test's popout fixture (18 of its 22 checks fail on 0.3.0), and with real Bitwarden in a profile with no account.
  - **The owner unlocked for real (2026-12-12)**, from source and in an installed Flatpak built from the fix: the window stayed maximized and the popout closed itself. See [the plan](docs/extensions-plan.md#extension-windows-031-2026-12-12).
- Tests: `npm run test-extensions` (CRX, zip, installer, downloader; `TEST_NETWORK=1` adds live downloads), `npm run smoke-extensions` (tray, popups, APIs, extension windows, Manage window; `SMOKE_NETWORK=1` adds a real install), `npm run smoke-launch` (`npm start` still shows a window) and `npm run ext-survey` (re-measures Electron's API gaps). `SHAPESHELL_DEV_EXTENSIONS` side-loads from source.

**Naming (2026-09-19).** Renamed from "Onshape Appliance" to **ShapeShell**, app ID `io.github.akreager.ShapeShell`, ahead of a public release on GitHub (`akreager/ShapeShell`). The old name and Onshape's own logo as the icon were trademark risks and would be rejected by Flathub; `com.allen.*` also implied a domain the owner doesn't control. The app ID determines where user data lives (`~/.var/app/<id>/` in Flatpak, `~/.config/ShapeShell/` from source), so it must not change again after people install it. The icon is an original isometric cube with RGB faces (`build/icon.svg`, rasterized by `npm run icons`); it replaced Onshape's logo, which remains in this repo's earlier git history — one reason the public GitHub repo starts from a fresh single commit. The SVG carries an Anthropic-signed C2PA provenance manifest (no personal data); editing the SVG invalidates that signature.

**0.4.0 (2026-12-28, GitHub's date), for the owner's move to CachyOS and Plasma:** [a system tray](#the-tray), [Plasma's own title bar and colors](#on-plasma), [a choice of where the menu lives](#layouts), [a SpaceMouse panel](#spacemouse-sensitivity), [the open tab's type in the window title](#stream-deck--streamcontroller-not-a-component-of-this-repo), so a Stream Deck can have a page for each, and Bitwarden's vault timeout, which [never ran on time before](docs/extensions-plan.md#alarms-and-the-lock-screen-2026-12-27). Tested off-screen, as a Flatpak installed into a copy of the Flatpak directory, and by the owner in the installed Flatpak: their own vault locking on its timeout, the panel with the puck in hand, and the deck pages.

## Locked decisions — do not re-litigate

| Area | Decision | Reason |
|---|---|---|
| Engine | Electron | Tauri's WebKitGTK backend has WebGL/three.js instability on Linux — breaks Onshape's viewport. A Chromium fork is disproportionate (100GB+ disk, 16GB+ RAM, patch burden). |
| Bridge | `kchellappan/spacemouse_linux_ws` (Go), built into `resources/bridge/` by `npm run fetch-bridge` | Still the single static binary that bundles into `extraResources` with zero runtime deps; built from a pinned commit rather than committed, since it is 7.7MB and Go is already a build-time dependency. Changes it needs before upstream has them are carried as patches in `scripts/bridge-patches/`, not a fork; so far two, the [runaway fix](#the-model-ran-away-after-the-puck-was-let-go--fixed-by-a-patch-on-the-bridge) and what the [SpaceMouse panel](#spacemouse-sensitivity) needs. |
| ~~`navigator.platform` spoof~~ | **DROPPED — no longer needed.** | Onshape no longer gates the SpaceMouse path on `navigator.platform`. Verified 2026-09-17 against the live bundle `woolsthorpe.1b7f617f1ff70058bc61.js`: `navigator.platform` appears exactly once, in a generic OS classifier; `Win32` appears zero times; and `_3Dconnexion.prototype.connect` fires its XHR unconditionally. No CDP injection, no Tampermonkey. |
| Cert trust | `session.setCertificateVerifyProc` scoped to `127.51.68.120:8181` only | Never import the bridge's self-signed CA into the OS/browser trust store. |
| ~~Loopback alias~~ | **DROPPED — not needed on Linux.** | The kernel installs a `local 127.0.0.0/8 dev lo` route, so *every* `127.x.x.x` address is bindable and routable with no configuration. Measured: bound `127.51.68.120:8181` and completed a round-trip with no alias present, and the bridge serves there unprivileged. The original assumption came from macOS, where only `127.0.0.1` is routed to `lo0`. This deletes the `pkexec` helper, the systemd unit and the whole privileged first-run step, and makes the app portable to any Linux machine. |
| Packaging | **Flatpak only** (2026-09-19; an AppImage was re-added on 2026-10-31 and dropped again on 2026-12-09, by the owner's call, before any AppImage was published); other formats are user-built and unsupported | Flatpak is the only format that keeps Chromium's sandbox on every distro with no setup, integrates the icon and launcher, and installs without sudo. The AppImage needed its own launcher to avoid running unsandboxed, and on Ubuntu 24.04+ a one-time AppArmor profile installed with sudo; see [Packaging](#packaging-milestone-5) for what was learned. `.deb` also works but needs sudo. |
| Stream Deck | **StreamController**, configured to match ShapeShell's `wm_class`. No daemon in this repo. | It already does HID access, key dispatch and focus-driven page switching on Wayland, and it is packaged. The superseded plan — a systemd `--user` daemon on `python-elgato-streamdeck` → `ydotool` — would have rebuilt all of that, worse. See [docs/streamdeck.md](docs/streamdeck.md). |

## Architecture

```
ShapeShell/
├── src/
│   ├── main.js              # Electron main process, the tray included
│   ├── desktop.js           # title bar, colors and font on Plasma
│   ├── layouts.js           # where the menu lives, and where what it opens goes
│   ├── screen-lock.js       # hears Plasma's lock screen, for extensions
│   ├── spacemouse-panel.js  # the SpaceMouse panel's view and IPC
│   ├── tab-type.js          # the open tab's type, for the window title
│   ├── chrome/              # toolbar.html, popover.html, preload.js,
│   │                        #   manage.html + manage-preload.js (Manage Extensions window),
│   │                        #   spacemouse.html + spacemouse-preload.js (SpaceMouse panel)
│   ├── extensions/          # manager.js (loading + chrome.action state), api-host.js
│   │                        #   (tabs/windows/webNavigation), popup.js (action popup host),
│   │                        #   preload.js (in-extension shim), install.js + allowlist.js
│   │                        #   + allowlist.json + crx.js + zip.js (install pipeline),
│   │                        #   updates.js (store update check + downloads),
│   │                        #   alarms.js (chrome.alarms, which Electron never fires)
│   ├── bridge.js            # spawns/stops the bridge, pins its TLS cert, reads and writes its settings
│   └── window-state.js      # window bounds persistence
├── resources/
│   └── bridge/               # gitignored; built by scripts/fetch-bridge.sh:
│                             #   spacemouse-bridge, LICENSE, LICENSE.gorilla-websocket, PINNED_COMMIT
├── scripts/                  # env-repair, run, package, fetch-bridge, gpu-check, fix-sandbox,
│                             #   render-icons, release, ext-survey, test-extensions,
│                             #   smoke-extensions, smoke-tray, smoke-layout, smoke-spacemouse, smoke-title, smoke-launch,
│                             #   smoke-bridge-reap, tray-client (the desktop's side of the tray icon, for the tests),
│                             #   run-node-script (+ fixtures/), bridge-patches/ (applied by fetch-bridge)
├── build/                    # icon.svg, icon.png, icons/NxN.png
├── docs/                     # extensions-plan.md, measurements.md (measured evidence),
│   │                         #   streamdeck.md (Stream Deck setup), backlog.md (unscheduled work)
│   ├── evidence/             #   milestone 1 GPU results as JSON
│   └── releases/             #   v<version>.md, the notes npm run release publishes
└── package.json              # electron-builder config; the Flatpak manifest is generated from its `build.flatpak` block
```

### `main.js` responsibilities
- On `app.ready`: install the cert trust proc, then spawn the bridge. No privileged first-run step exists.
- Spawn the bundled bridge binary (`child_process.spawn`); pipe stdout/stderr to a log file; kill on `before-quit`.
- Stay in the tray when the last window closes: see [The tray](#the-tray).
- `BaseWindow` hosting two `WebContentsView`s — see [Window chrome](#window-chrome) — with `session.fromPartition('persist:onshape')`, `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- `session.setCertificateVerifyProc` on the `persist:onshape` session — accept only the bridge's own generated leaf certificate, and only for host `127.51.68.120`; everything else returns -3 to defer to Chromium.
- No CDP debugger, and no platform spoof — Onshape dropped its `navigator.platform` gate. Kept for reference if CDP is ever needed: `Page.enable` **hangs forever** if sent to a webContents that has never loaded a document, so attach only after something has loaded; and opening DevTools on a webContents detaches any debugger attached to it.
- Single-instance lock, custom app icon, `StartupWMClass` set in the `.desktop` file (needed for WM / Stream Deck focus-detection).
- **`require.main === module` is always false here** — in the main process `require.main` is Electron's own internal module, not the entry file. `main()` is therefore guarded by `SHAPESHELL_TEST_HARNESS`, which only `scripts/smoke-extensions.js` sets. Getting this wrong starts the app with no window and no error at all; `npm run smoke-launch` is the regression test.

### Window chrome

This is the arrangement on GNOME, and on any desktop that draws no title bars. [Plasma](#on-plasma) draws one, and there ShapeShell uses it.

A `BaseWindow` (`frame` implicitly false via `titleBarStyle: 'hidden'`) holds two `WebContentsView`s: a 32px toolbar at `y=0` loading `src/chrome/toolbar.html`, and the Onshape content below it. Window buttons come from `titleBarOverlay` — drawn natively by the browser process, themed by GNOME, and they follow the user's `org.gnome.desktop.wm.preferences button-layout` (including left-side layouts) with no work on our part. The toolbar reserves that strip in CSS via `env(titlebar-area-width)`.

A third `WebContentsView` sits on top holding the hamburger popover (`src/chrome/popover.html`), normally `setVisible(false)`. It is an HTML popover rather than a native `Menu` because native menus on Linux are strictly vertical lists — the `header`/`palette` horizontal row types are macOS-only — so the back/reload/forward icon row cannot be expressed natively. It also avoids native popup positioning entirely.

**Rounded corners.** `win.contentView.setBackgroundColor('#00000000')` on the ROOT view is the load-bearing setting — with an opaque root, corners stay square no matter what else is set. Child views then get `setBorderRadius(8)`. Do **not** use `transparent: true`: it works, but it deletes Chromium's client frame, taking the drop shadow, the ~10px resize grab ring, and the native window buttons (`windowControlsOverlay.visible` flips to false) with it. `roundedCorners` is an exact no-op on Linux, and `win.setShape()` does nothing.

Radius must be **8, not GNOME's 15**: Chromium declares an opaque region that carves out exactly 8×8 per corner, and Mutter paints declared-opaque areas with blending disabled, so a larger arc renders as black wedges. 8px is plain GTK4's own `window.csd` radius. Corners must drop to 0 when maximized or fullscreen, mirroring libadwaita's `.maximized/.fullscreen` rule. `setBorderRadius` is uniform-only in Electron 44 (the per-corner object throws), which is why the toolbar view is `TOOLBAR_HEIGHT + 2*radius` tall and sits *below* the content view — it backs the content view's unavoidably-rounded top corners so the seam shows toolbar color instead of see-through notches.

#### On Plasma

When `XDG_CURRENT_DESKTOP` names KDE, `src/desktop.js` hands the window over to the desktop (2026-12-27, Plasma 6.8; numbers in [docs/measurements.md](docs/measurements.md#plasma-the-tray-and-the-spacemouse-panel-2026-12-27)):

- **KWin draws the title bar, the frame and the corners.** ShapeShell passes no `titleBarStyle`, its own corners are square, and its title text is hidden because KWin's bar has it. This costs about 28 px of height over the old arrangement, which two of the [layouts](#layouts) win back. Folding ShapeShell's buttons into KWin's bar isn't possible from Electron.
- **The toolbar, menu, SpaceMouse panel and Manage window take the desktop's colors and font.** They come from the desktop portal (`org.kde.kdeglobals.*`, read with `gdbus`), which works in the Flatpak with no permission. They reach our pages as `--desktop-*` CSS variables, which each page maps onto its own, with its GNOME colors as the fallback. The Onshape page is never touched.
- **One Chromium switch, `disable-features=WaylandWpColorManagerV1`**, and only here. Chromium tags its surfaces as sRGB and KWin then lightens their dark tones, so a toolbar in the title bar's own color did not match it.
- **Plasma's Global Menu is out of reach** (asked for 2026-12-27, to save the toolbar's height). Electron hands its menu to the panel for X11 windows only. Under Wayland the menu has to be attached to the window's surface (`org_kde_kwin_appmenu`), which Electron 44.4.1 never does and offers no API for. An X11 window could have it, but the Flatpak would then need the X11 socket.
- **`desktop.js` also hides `.titlebar` and `.title`** in every page it dresses. Don't use those class names for anything that must show.

#### Layouts

The menu offers three on Plasma (2026-12-27, the owner's choice of options): **Toolbar**, the default; **Menu in Tray Icon**, where the window is Onshape's alone; and **Side Bar**, 33 px at the left. `src/layouts.js` keeps the choice in `settings.json` in userData and reads it once, so it applies from the next start.

- **Nothing of ours lies over Onshape but what the user opens.** That is the owner's rule. An option to put the buttons into Onshape's own bar was turned down for it.
- **`pageArea()` is Onshape's part of the window, and `place()` keeps the popups and the panel inside it.** Take positions from there, never from the toolbar's height.
- **In the tray layout `chromeView` and `popoverView` are null,** and the tray icon's menu has everything the other menu has, with the pinned extensions as entries. Whatever is added to one menu goes into the other: `popover.html` and `trayItems()` in `main.js`. Both end in `act()`.
- **Without a title bar from the desktop there is no choice,** and a saved one is ignored: the toolbar is the title bar there.

Measured facts that the implementation depends on:

- **A `BaseWindow` does not destroy its views' pages when it closes** (44.4.1): Onshape, the toolbar and an open popup all kept running. That was invisible while closing the last window quit the app. In the tray it would hold an Onshape session open unseen, so every window closes its pages itself (`closePages`).
- **Middle-click and Ctrl-click arrive as disposition `background-tab`, and Chromium passes NO `webContents`** (tab creation is deferred via `OpenURLFromTab`). The handler must therefore pass `url: target` through, or the fresh view falls back to `START_URL` and lands on the documents page — which was exactly the reported bug.
- **Mutter auto-maximizes** a window whose requested size is near the work area. 1600×1000 on a 1920×1080 display always opened maximized; 1440×900 does not.

- **GNOME 50 Mutter advertises no decoration protocol at all** (no `zxdg_decoration_manager_v1`), so every window is client-decorated there. KWin does. `frame: false` means literally nobody draws a titlebar — that was the original "no way to minimize or close" bug.
- **Child windows do not inherit `frame`/`titleBarStyle`/`webPreferences`** — a plain `{action:'allow'}` gets Chromium defaults and a 66px GTK headerbar. Hence the `createWindow` path, which must adopt `options.webContents` *exactly* (`new WebContentsView({ webContents: options.webContents })`) or Electron throws.
- **`WebContentsView` does not auto-resize.** Lay out on `win.contentView.on('bounds-changed')`, which always carries fresh bounds; `win.on('resize')` can fire stale on Wayland and is only a backstop.
- **`BaseWindow` has no `ready-to-show`** — that is BrowserWindow-only. Show on the toolbar's `did-finish-load`.
- **Clicking the toolbar steals key focus from the content view and does not return it.** Every toolbar action must call `contentView.webContents.focus()` or Onshape stops receiving keystrokes.
- **Chromium deletes `_metadata/` from any unpacked extension it loads.** Store CRXs ship one, so an installer that writes it gets a tree that changes on first load — which silently failed the "changed on disk" check on every later launch. The installer skips it.
- **An unpacked extension's id is derived from its path**, and `chrome.storage` is keyed by the id. Installs therefore update in place at a fixed directory; a per-version path wipes the extension's data on every update.
- **Installing or removing an extension does not reach Onshape pages already open.** Content scripts are injected as a page loads, so the change applies only after a reload — Chrome behaves the same. The Manage window says so; don't mistake it for an extension failing under Electron, which is how Rally for Onshape first looked.
- **Electron never fires `chrome.runtime.onInstalled`**, where extensions do their first-run setup; ShapeShell fires it, once per install or version. The worker's preload asks for it (`runtime.takeInstalled`) rather than being sent it, because **a message sent to a worker that is still starting is lost**, and `getAllRunning()` does not list a starting worker.
- **A window opened for an extension (`chrome.windows.create`) is a Chrome `popup` window holding one tab**, its extension page, and the API must say so everywhere: `windows.getCurrent`, `tabs.getCurrent`, `tabs.query`, `windows.get`, events. Until 0.3.1 it was invisible, so Bitwarden's popout took the Onshape window for its own and resized it. **An extension may focus an Onshape window, never move, resize or change its state**: that size is saved across launches.
- **Electron reports every `sender.tab.windowId` as `0`** (measured 2026-12-12), whatever the window's id; window ids start at 1. `windows.get`, `update` and `remove` therefore read 0 as the caller's current window.
- **An extension's worker can be gone, or going, whenever ShapeShell uses it,** and Electron throws then: `startTask()` for a worker that is stopping, though `getAllRunning()` still lists it, and `task.end()` for one that is gone. Bitwarden does this after every lock: it restarts itself to clear its memory. Uncaught in the main process, either is an error box, and until someone closes it no timer runs, the vault's included (2026-12-27). A test that loads extensions should record `uncaughtException`, or it hangs on that box.
- **A large IPC message into an extension's service worker can crash it** (Electron 44.4.1, measured 2026-12-12). Unpacking it into the worker's preload realm can set off a garbage collection whose metrics recording crashes Blink (`V8MetricsRecorder::GetUkmRecorderAndSourceId`), and Electron reports nothing: the worker just stops. Echoing each of Bitwarden's ~1 MB vault saves back into its worker did it every launch that synced. Never send a context its own storage change, and keep messages into workers small.
- **A file dialog cannot be both a file and a folder chooser.** On Linux and Windows, `properties: ['openFile','openDirectory']` silently yields a **folder-only** chooser: files are unselectable and "Open" returns whichever folder is showing. It fails as a wrong-but-plausible path rather than an error, so the caller blames whatever it does with the result — here, the extension allowlist looked like it was rejecting a valid build. Offer two separate actions.
- **Never use `role:` menu items.** They carry baked-in accelerators (`Ctrl+R`, `F11`, `Ctrl+Q`, `Ctrl+Shift+I`) — exactly the keys deliberately left to Onshape — and they silently no-op under a `BaseWindow` host. A popped-up menu registers no accelerators; `registerAccelerator: false` makes that explicit.
- **`app.setDesktopName()` is the only thing that sets the Wayland `app_id`.** `app.setName()` and `--class` are ignored under Ozone/Wayland. Mutter copies `app_id` into `wm_class`, so this line is also what StreamController matches on — changing it breaks both `StartupWMClass` and Stream Deck page switching. See [docs/streamdeck.md](docs/streamdeck.md).
- **Switch views with `setVisible()`, never `removeChildView()` + `addChildView()`** — a removed-then-readded view stays `hidden` at 0fps. Relevant if tabs ever land.
- `hasShadow` stays default true, but not for the reason previously recorded: the shadow's *input region* extends ~10px beyond the window geometry, and that ring is the frameless resize grab area.
- `titleBarStyle: 'hiddenInset'`, `transparent: true`, and `minimizable`/`maximizable`/`closable` are all no-ops or broken on Linux — don't reach for them.

### The tray

Closing the last window leaves ShapeShell in the system tray (2026-12-27), so reopening it finds Bitwarden unlocked and Onshape signed in; both keep that in memory only. The icon opens the window or brings it forward, and so does a second launch. Its menu has Open and Quit, or in the [tray layout](#layouts) everything. Only Quit ends the app.

**KWin refuses `win.focus()` after a click on the tray icon** when another application is in front: it wants an activation token, which Plasma does send with the click (`ProvideXdgActivationToken`) but Electron 44.4.1 does not take. `raise()` in `main.js` therefore hides and shows the window when focusing it fails, because KWin lets a newly mapped window through. A maximized window keeps its place, one that isn't may be centered. A second launch brings its token along and needs none of this. Test it with real clicks: a call over D-Bus, with no other window in front, succeeds either way, which is how this was first missed.

**It must never keep either signed in longer than a browser would.** That was the owner's condition: the tray must not get around Onshape's timeout or Bitwarden's. So:

- **The window is destroyed, not hidden, and its pages with it.** No Onshape page is left to hold the session open, and Onshape's idle timeout counts down as it does after closing a browser tab.
- **No extension holds it open either.** Alarms now fire with no window, so one that polled Onshape from its worker would; Rally and Drawing Comfort have no worker, and Bitwarden's does not call Onshape. Check this before listing another extension.
- **Bitwarden's own timeout runs without a window**, which needed `chrome.alarms` and `chrome.idle` to work at all: see [the plan](docs/extensions-plan.md#alarms-and-the-lock-screen-2026-12-27). Its "On browser restart" setting now means Quit, not closing the window.

`npm run smoke-tray` covers all of it with a stand-in vault. In the Flatpak, about 5 seconds after the first close, Plasma may ask whether ShapeShell may "remain running when it has no visible windows"; Deny there means it quits with its last window.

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

Tuning lives in the bridge's own config at `~/.config/spacemouse-bridge/config.json`, **not** in this app and not in spacenavd. The app deliberately spawns the bridge with no motion flags (only `-no-auto-trust`, `-cert-dir`, `-host`, `-port`, `-config`), and the bridge's precedence is *explicit flag > config file > built-in default* — so whatever is in that file wins. `npm run bridge-config` prints the effective settings.

**SpaceMouse… in the menu** (2026-12-27) sets the three speeds, a dead zone each for sliding and turning, a Y/Z swap and an inversion for each axis. It is laid out after the 3Dconnexion dialog in Creality Print, which the owner asked for.

- **A change applies at once.** `saveSettings()` in `src/bridge.js` writes only the panel's own keys, leaves the calibration and everything else in the file alone, and sends the bridge SIGHUP to re-read it. A hand edit still waits for the next launch, or `pkill -HUP spacemouse-brid`.
- **It lies over the Onshape page, not in a window of its own,** because Onshape ignores the puck while its page lacks the keyboard focus. The panel opens without taking the focus and gives it back after every click, so the puck works while you tune.
- **The dead zones, swap, inversions, zoom speed in perspective views and SIGHUP are bridge patch 0002.** Its Go tests check the motion each setting produces. `npm run smoke-spacemouse` checks the panel against the real bridge with a throwaway settings file.

**Calibration is done** (2026-09-17) and it did *not* change the speed: this SpaceNavigator measures `fullScale` 332 sliding / 350 tipping, i.e. essentially the built-in 350 default, with a resting noise floor of 0 and all six axes clean. So the earlier theory that slowness came from an underestimated full scale was wrong. The levers that actually matter are `panSpeed` (model diagonals/sec), `rotateSpeed` (rad/sec), `zoomSpeed` (e-foldings/sec), and `curve` — `curve` is 1.6, where higher means finer control near center, so lowering it toward 1.0 makes small deflections noticeably faster. `deadzone` (0.06) sets ignored travel.

### The model ran away after the puck was let go — fixed by a patch on the bridge

**Cause** (measured 2026-12-09; the numbers are in [docs/measurements.md](docs/measurements.md#spacenavigator-drift-2026-12-09)). This SpaceNavigator (`046d:c626`) reports its six axes as *relative* axes (`REL=3f` in `/proc/bus/input/devices`, no `ABS`), and the Linux input core drops every relative event whose value is zero (`input_get_disposition`: `case EV_REL: … && value`), and with it any frame left empty (`num_vals >= 2`). So when the puck re-centers, its all-zero report never reaches spacenavd. spacenavd stores a relative value as if it were the axis position and never resets it (`dev_usb_linux.c`), so it falls silent still holding the last non-zero values, and the bridge kept applying them: the model drifted or spun until the next touch. Raw `/dev/hidraw0` showed the puck sending 320 all-zero reports in 40 seconds; spacenavd forwarded none of them. Whether a release drifted was luck: it did when a leftover happened to exceed the bridge's deadzone, about half the time.

**The fix** is `scripts/bridge-patches/0001-spacenav-treat-an-unrefreshed-deflection-as-a-centre.patch`, which `npm run fetch-bridge` applies on top of the pin: the bridge's `State()` returns a centered puck once no motion has arrived for **40 ms**. That is safe because a deflected puck reports every 8 ms (16 ms at most over 1,336 gaps) and spacenavd forwards every report, unchanged values included. A 100 ms version was verified on the puck on 2026-12-09 (the drift became a ~100 ms twitch); 40 ms, 2.5× the longest gap, was then shipped on the owner's call.

- **This section used to say a held puck "sends one event and then silence".** That was wrong, and so was the fix it proposed (`repeat-interval = 250` plus a 1 s staleness timeout). **Leave `repeat-interval` at `-1`:** with repeats on, spacenavd would keep re-sending the stuck values and the timeout would never fire.
- **Not fixed:** a stuck axis still leaks into the *next* move until that axis is touched again (37 of 848 events while moving, all small). The bridge receives one six-axis vector and cannot tell a stale axis from a held one while others refresh; that needs per-axis expiry in spacenavd, upstream.
- On the Ubuntu install, `/etc/spnavrc` had `sensitivity = 2.000` (set 2026-11-08, after calibration); the CachyOS install's sets nothing, and the puck was calibrated afresh there on 2026-12-24. It doubled every value spacenavd sent, leftovers included, so the bridge reached its calibrated full scale at half deflection.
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

`npm run pack` builds the Flatpak into `dist/` (`npm run pack:dir` for a fast unpacked build). `npm run release` builds it and publishes it; see [Releasing](#releasing). `scripts/package.sh` builds the bridge first if `resources/bridge/` is missing, since it is gitignored and a clean checkout would otherwise silently ship a package with no SpaceMouse support.

Verified on built packages: the bundled bridge is used, not the repo copy (`readlink /proc/<pid>/exe` resolved inside the package), it binds 8181, the `.desktop` file is named `io.github.akreager.ShapeShell.desktop` with a matching `StartupWMClass`, and the icon ships.

`desktopName` is a **root-level** package.json field, not a `linux` option — `linux.syncDesktopName: true` reads it from there and names the `.desktop` file to match `app.setDesktopName()` in main.js, which is what links running windows to the entry and its icon. Without it electron-builder warns and window association breaks.

**Formats behave differently, not just package differently.** The [2026-09-19 comparison](docs/measurements.md#formats-compared-2026-09-19) found the Chromium sandbox on in the Flatpak (via zypak) and the `.deb` (its postinst installs an AppArmor profile granting `userns`, as Chrome's own `.deb` does), and off in an AppImage. That is why ShapeShell ships as a Flatpak only.

**The AppImage, tried and dropped twice.** It came back for 0.2.0 on 2026-10-31, because Gear Lever puts an AppImage in the app menu and keeps it updated from GitHub releases, and was dropped again on 2026-12-09, unreleased. The [measurements](docs/measurements.md#appimage-2026-10-31) and commit `1aa6d1e` hold the whole attempt; what to know before trying again:

- electron-builder's `AppRun` probes `unshare -Ur true` and silently adds `--no-sandbox` when it fails, which on Ubuntu 24.04+ a desktop launch always does; the squashfs is `nosuid`, so the setuid helper can't rescue it. electron-builder also puts `--no-sandbox` in the desktop entry's `Exec=` unless `appImage.executableArgs: []`, and Gear Lever copies those arguments.
- A replacement launcher that refuses to start instead, plus an AppArmor profile on the installed file's exact path (`flags=(unconfined)`, `userns,`), gave a sandboxed AppImage, at the price of a sudo step for every Ubuntu 24.04+ user.
- Unsandboxed, Bitwarden did not start: ShapeShell's service-worker preload never ran. Not isolated, but anything that brings `--no-sandbox` back should expect extension workers to break.
- Updates through Gear Lever need an `.upd_info` line, which electron-builder can't write, and a `.zsync` made after the last change to the file.
- An AppImage mounts at a new `/tmp/.mount_*` path on each launch, which is why the bridge's pidfile records the path it was spawned from; that stays, since a user may still build one.

*Dock icon:* on GNOME Wayland the icon comes **only** from an installed `.desktop` file whose name matches the window's app_id. Mutter offers no per-window icon protocol (no `xdg_toplevel_icon_manager_v1` in the registry) and Electron sends none, so setting `icon` on the window does nothing here. A directly-run AppImage installs no desktop file, hence the generic gear. `.deb` and Flatpak both install one.

*Icon sizes:* the hicolor theme indexes 16–512 but **not 1024×1024**, so a lone 1024px icon installs somewhere GNOME never looks. `linux.icon` points at `build/icons/` (16, 24, 32, 48, 64, 128, 256, 512), rendered from `build/icon.svg`.

**Flatpak specifics.** electron-builder's defaults are unusable as-is: runtime `20.08` (2020, EOL) and `finishArgs` granting `--filesystem=home` and `pulseaudio` while omitting the spacenavd socket. The config pins runtime/base `25.08` and a minimal permission set: wayland + fallback-x11, ipc, `--device=dri`, network, `/run/spnav.sock`, read-write `xdg-config/spacemouse-bridge` (`:create`, so it exists even for a user who has never calibrated), and two bus names: `org.kde.StatusNotifierWatcher` for the tray icon and `org.freedesktop.ScreenSaver` to hear the lock screen. The settings folder was read-only at first, which left Flatpak-only users no way to save a calibration; the bundled bridge can calibrate from inside the sandbox via `flatpak run --command=/app/lib/<id>/resources/bridge/spacemouse-bridge <id> -calibrate -config ~/.config/spacemouse-bridge/config.json`, verified to reach spacenavd and write the file. Hardware GL inside the sandbox needs the NVIDIA extension matching the **exact** host driver — `org.freedesktop.Platform.GL.nvidia-595-91-07//1.4` for driver 595.91.07 (re-checked 2026-10-31 and still current; it was `nvidia-595-84` at 0.1.0) — which must be reinstalled whenever the driver updates. Inside the sandbox `XDG_CONFIG_HOME` is remapped per-app, so `src/bridge.js` passes `-config` pointing at the host's file when `FLATPAK_ID` is set; otherwise calibration would be silently ignored.

**The Flatpak is verified end to end** ([2026-09-18 for 0.1.0](docs/measurements.md#flatpak-end-to-end-2026-09-18), [2026-09-26 for 0.2.0's extensions](docs/extensions-plan.md#phase-5-results-flatpak)): hardware WebGL inside the sandbox, Chromium's sandbox on, no X11 under Wayland, no home directory access, the bundled bridge binding 8181 with host calibration applied, cert pinning answering 200 from the page, and the desktop file and icons exported. Flatpak lists `x11` in the metadata whenever `fallback-x11` is declared, then withholds it at runtime under Wayland, so that entry is not a hole.

To check sandbox status, read `Seccomp:` from `/proc/<pid>/status` for the renderer processes (2 = active) — don't grep command lines for `--no-sandbox`, which self-matches the shell doing the grepping. Zypak rewrites each child's command line into one space-joined string, so find renderers by matching `--type=renderer` in the whole of `/proc/<pid>/cmdline`, not by splitting it on NUL; split, it finds no renderers and a check passes vacuously.

**`flatpak run --env=XDG_CONFIG_HOME=…` does not give a throwaway profile.** Flatpak sets the XDG directories after applying `--env`, so the app still runs on its real profile under `~/.var/app/`. Measured 2026-09-26, when a test meant for a scratch profile installed extensions into the real one.

**Saving an export works in the Flatpak** (verified 2026-09-26). With no `--filesystem=home`, Chromium's save dialog goes through the xdg-desktop-portal `FileChooser.SaveFile` call, and the file lands where the user chose. Electron titles that dialog with the download's URL, which for an export is an unreadable `blob:https://cad.onshape.com/…` address, so `titleSaveDialogs()` in `main.js` titles it "Save File" (verified on the portal call, 2026-09-26). The Flatpak also has its own profile under `~/.var/app/io.github.akreager.ShapeShell/`, so it needs its own sign-in, and its own extension installs.

**Build gotchas, from confined shells:**
- Any `flatpak` command run *without* `env-repair` from a VS Code snap terminal uses the snap-leaked `XDG_DATA_HOME` and installs into `~/snap/code/<rev>/.local/share/flatpak` — invisible to the desktop, and deleted when snap garbage-collects that revision. This happened once (3GB of runtimes, moved into place afterward). Always source `scripts/env-repair.sh` first; note the snap revision changes when VS Code auto-updates.
- `flatpak-builder`'s `rofiles-fuse` step fails with "Failure spawning rofiles-fuse" in two kinds of shell. AppArmor's `fusermount3` profile refuses to pass the FUSE fd to a peer confined as `snap.code.code` (a VS Code snap terminal). A Claude desktop app session runs with `no_new_privs` (`NoNewPrivs: 1` in `/proc/self/status`), so the setuid `fusermount3` never becomes root and reports "mount failed: Operation not permitted"; its `claude-desktop` label is `(unconfined)` and refuses nothing. `scripts/package.sh` adds `--disable-rofiles-fuse` only in those shells, via a temporary PATH shim, since electron-builder exposes no way to pass builder args. A normal terminal needs no workaround.

**Install one format, not several.** The `.deb` and the Flatpak both export `io.github.akreager.ShapeShell.desktop`, so installing both yields duplicate or shadowed app-grid entries. Two formats running at once also fight over the bridge port: the second one's bridge cannot bind 8181.

### Releasing

`npm run release` builds the Flatpak, writes `SHA256SUMS` for it, and publishes `v<version>` from package.json; `npm run release -- --no-publish` stops before uploading and leaves both files in `dist/`. Publishing refuses a dirty tree, an unpushed HEAD, a tag that is already released or drafted (or exists at another commit), and missing notes, which come from `docs/releases/v<version>.md`. It needs a signed-in `gh`. The files go up as a draft that is then published as latest, so "latest" never points at a release with files missing; GitHub creates the tag at HEAD.

### Portability of the scripts

The scripts were first written against one machine and have been de-specialized for other users:

- `scripts/env-repair.sh` only touches XDG state when the VS Code snap leak is actually present (`XDG_DATA_DIRS_VSCODE_SNAP_ORIG` set, or `GSETTINGS_SCHEMA_DIR` under `/snap/`), and restores the snap's own recorded originals. It once hardcoded Ubuntu paths into `XDG_DATA_DIRS` unconditionally, which on any other distro would have discarded a correct value — including `/var/lib/flatpak/exports/share`. It also no longer refuses to start when `gsettings` or the GNOME schema is absent (e.g. KDE). Elsewhere it only unsets `ELECTRON_RUN_AS_NODE` and `ELECTRON_FORCE_IS_PACKAGED`.
- `npm run gpu-check` asserts *hardware* rendering, not a vendor: it used to require an NVIDIA renderer and a 16384 max texture size, which would have failed every working AMD or Intel GPU. It now writes to the gitignored `dist/gpu-check/`, so running it no longer dirties the tree; `docs/evidence/` keeps the original milestone 1 results.
- The bridge's MIT license and gorilla/websocket's BSD-2 license ship next to the binary, since both require their notice to accompany redistributed binaries.

### Onshape sign-in does not persist across restarts — diagnosed, not a bug in our code

Onshape's authenticated cookies (`on`, `onapp`, `XSRF-TOKEN`, `on-session-id`, `_u`) are **session-scoped** — no `Expires`/`Max-Age` — so Chromium never writes them to disk. The 2FA device-trust cookie `tt` (host `cad.onshape.com`, path `/api/v14/users/session`) *is* persistent with a 30-day expiry, which is exactly why 2FA is remembered while sign-in is not.

Our configuration is exonerated: `persist:onshape` is correct, nothing clears storage, and `learn.onshape.com`'s year-long `authToken` persists fine in the same partition. There is **no "keep me signed in" checkbox** — the only persistence control in the whole flow is `rememberTotp` ("Remember this computer for the next 30 days") inside the 2FA step, which is the `tt` cookie. Onshape also enforces a ~4-hour server-side idle timeout. `--persist-session-cookies` is a measured no-op; Electron hardcodes `persist_session_cookies=false`.

This also explains the browser's behavior: a browser keeps you signed in because its process stays alive holding the cookies in RAM, and drops you after a few hours idle because of the server timeout — not because it persisted anything. Since 2026-12-27 ShapeShell's [tray](#the-tray) does the same.

**Decision (2026-09-17): accepted as-is, not a bug to fix.** The only possible fix is to mirror the session cookies in memory and rewrite them with an explicit expiry on quit. It was declined deliberately: it would mean writing live auth cookies to disk, it only ever buys restarts inside the ~4-hour idle window, the first server response resets the cookie back to session scope, and Electron stores this cookie DB in **plaintext** (`value` populated, `encrypted_value` empty). Do not re-open this without a new reason.

### Stream Deck — StreamController, not a component of this repo

Focus ShapeShell, the deck switches pages. StreamController does it by matching `wm_class` `io.github.akreager.ShapeShell`; verified end to end 2026-09-22. Nothing is built, shipped or spawned here — no daemon, no udev rule, no first-run step.

Setup, the two silent failure modes that make it look broken, and the verification commands: **[docs/streamdeck.md](docs/streamdeck.md)**.

**The window title is `<type> | <document> | <tab name> — ShapeShell`**, as in `Assembly Studio | Gearbox | Frame — ShapeShell` (2026-12-27; up to 0.3.1 it was the constant `ShapeShell`). `src/tab-type.js` reads the type from Onshape's tab bar, and keeps the old title until it knows the new one, so a deck goes straight from page to page. A tab of another kind, such as a PDF, has no type, and if Onshape changes its tab bar the title just loses it.

**On KDE that takes more than the released StreamController.** 1.5.0-beta.16 does not notice a new title in the same window; upstream's open pull request 669 does, and the owner's fork has it. See [docs/streamdeck.md](docs/streamdeck.md#pages-per-tab-type).

## Build plan / milestones (in order)

Reordered 2026-09-17: packaging moved ahead of the Stream Deck work, which was a nice-to-have with its own lifecycle, whereas packaging is what makes the app installable and is the last hard requirement.

1. ~~**Scaffold**~~ — DONE. Bare Electron app on cad.onshape.com with hardware WebGL confirmed. See [GPU, sandbox and environment](#gpu-sandbox-and-environment).
2. ~~**Bridge spawn**~~ — DONE. Built into `resources/bridge/` by `npm run fetch-bridge`, spawned and killed around the app lifecycle, supervised on unexpected exit. No loopback alias was needed.
3. ~~**Loopback + cert automation**~~ — DONE, reduced to just `setCertificateVerifyProc` pinned to the bridge's own leaf; no loopback work was needed at all.
4. ~~**Platform spoof**~~ — DONE by deletion. Onshape dropped its `navigator.platform` gate, so no CDP injection exists. Live 6-DOF motion confirmed driving the Onshape viewport.
5. ~~**Packaging**~~ — DONE. Flatpak only; released as v0.1.0 on GitHub (2026-09-19). An AppImage was added for 0.2.0 (2026-10-31) and dropped again (2026-12-09) before release. See [Packaging](#packaging-milestone-5).
6. ~~**Polish**~~ — DONE. Original icon, `.desktop` entry whose `StartupWMClass` matches `app.setDesktopName`.
7. ~~**Stream Deck daemon**~~ — DONE by deletion (2026-09-22). StreamController does the whole job, including the auto-switch-on-focus that was only a stretch goal here, so no daemon, udev rule or shortcut map was written. Configured against ShapeShell's `wm_class` and verified on the Stream Deck MK.2 (`0fd9:0080`). See [docs/streamdeck.md](docs/streamdeck.md).
8. ~~**Extensions**~~ — DONE (added 2026-09-19, after the original seven; merged 2026-10-31 for 0.2.0). Chrome extensions from a supported list, with a toolbar tray, popups and the Manage Extensions window; nothing is installed by default. See [docs/extensions-plan.md](docs/extensions-plan.md).

Unscheduled work, so far the rest of the SpaceMouse panel, is in [docs/backlog.md](docs/backlog.md).

## GPU, sandbox and environment

Hardware WebGL works with **zero Chromium switches** ([one on Plasma](#on-plasma), for color, which changes nothing here) on Electron 44.4.1 under native Wayland (milestone 1, 2026-09-15): ANGLE on the GTX 1660, WebGL2 with a 32768 max texture size, vsync-locked 16.7ms frames, and Onshape's own `/check` page passes every row. The numbers are in [docs/measurements.md](docs/measurements.md#milestone-1-hardware-webgl-2026-09-15) and the raw JSON in `docs/evidence/`. Re-run the gate with `npm run gpu-check`; its `--disable-gpu` negative control must fail.

Onshape classifies the default Electron UA as Chrome. The UA carries the productName (`ShapeShell/<version>`), so productName must never contain `edge`, `chromium` or `opr`.

`vulkan: disabled_off` is expected and fine — the Wayland ozone backend refuses Vulkan and falls back to GL.

### chrome-sandbox must be setuid-root — run `npm run fix-sandbox`

After every `npm install` / `npx install-electron`, run `npm run fix-sandbox` (needs sudo). Without it, `npm start` from a normal terminal aborts with *"The SUID sandbox helper binary was found, but is not configured correctly."*

Chromium's namespace sandbox needs `CAP_SYS_ADMIN` inside a fresh user namespace. With `kernel.apparmor_restrict_unprivileged_userns=1` (default on Ubuntu 24.04+), an unconfined process that calls `userns_create` is transitioned into the `unprivileged_userns` AppArmor profile, which **denies `CAP_SYS_ADMIN`** — the `allow userns,` line in that profile permits *creating* the namespace, not the capability needed *inside* it. Chromium then falls back to the setuid helper, which aborts unless root-owned and mode 4755.

Never use `--no-sandbox` to dodge this: the app loads a live remote origin.

CachyOS restricts no user namespaces, so the sandbox works there without this step (2026-12-27).

**Caveat on the milestone 1 evidence:** it was captured from a shell confined by `snap.code.code` in *complain* mode, which permits `userns_create` and so never transitions into `unprivileged_userns`. The GPU findings are unaffected, but that environment masked this sandbox requirement — verify sandbox-related behavior from an ordinary unconfined terminal, not a VS Code one. A Claude desktop app session has the same blind spot: it is confined as `claude-desktop`, which also permits user namespaces (measured 2026-10-31: `unshare -Ur true` succeeds there and fails under `systemd-run --user`). Use `systemd-run --user` to see what a desktop launch sees.

### Three environment landmines

`scripts/env-repair.sh` fixes all three; `npm start` and `npm run gpu-check` source it. The first two leak from the VS Code snap, and launching Electron without the repair from its terminal fails in ways that look like something else entirely:

1. **`ELECTRON_RUN_AS_NODE=1`** (from the extension host) → the electron binary runs as plain Node, `require('electron')` returns a path string, and `app` is undefined. Symptom: `TypeError: Cannot read properties of undefined (reading 'on')`.
2. **`GSETTINGS_SCHEMA_DIR` / `XDG_DATA_HOME` / `XDG_DATA_DIRS`** point at a snap-private gschema cache missing `org.gnome.desktop.interface font-antialiasing` → Chromium's GTK code SIGSEGVs before any window appears. It still crashes with `--disable-gpu`, so it masquerades as an NVIDIA/Wayland GPU failure. All three must be repaired; fixing two still crashes.
3. **`ELECTRON_FORCE_IS_PACKAGED=true`**, from a Claude desktop app shell → a source run believes it is packaged and ignores `SHAPESHELL_DEV_EXTENSIONS`, with no error.

### Do not add these Chromium switches

Each was measured on this machine. `--use-gl=desktop`, `--use-gl=egl`, `--use-angle=gles` each **kill** hardware WebGL (`getContext` returns null). `--ignore-gpu-blocklist` and `--disable-software-rasterizer` are exact no-ops. `--disable-gpu-sandbox` and `--in-process-gpu` work but drop a security boundary / GPU crash isolation. `app.commandLine.appendSwitch()` **cannot** set `ozone-platform` — the platform is chosen before the main script is evaluated; use argv (`npm run start:xwayland`) or `XDG_SESSION_TYPE`.

### Deviations from the spec's architecture tree

- **No `src/preload.js`** — nothing to expose in M1, and an empty preload is exactly where a future session would wrongly put the CDP-locked platform spoof.
- **No GPU/ozone switches** in `main.js`, per the measurements above. The one switch in `src/desktop.js` is about color, on Plasma only.
- Added `scripts/` (env repair, launcher, GPU gate) and `docs/evidence/`, which the spec tree didn't anticipate.

## Testing checklist

- [x] Hardware WebGL confirmed via `getGPUFeatureStatus().webgl === 'enabled'` + `UNMASKED_RENDERER_WEBGL` regex, with a `--disable-gpu` negative control (replaces the spec's original `chrome://gpu` line — that needs a rendered window and a human, and was never verified to load on Electron 44)
- [x] Bridge starts/stops cleanly with the app, and a crash-orphaned bridge is reaped on next launch (Linux does not kill children with their parent, so this needed an explicit pidfile + `/proc/<pid>/exe` identity check). The pidfile records the spawn path, since an AppImage orphan runs from the previous launch's mount; `npm run smoke-bridge-reap` covers it, with a negative control
- [x] Live 6-DOF motion drives the Onshape viewport — confirmed by `navigation active client=Onshape` plus puck-button `fit` events in bridge.log
- [x] The model stops when the puck is let go — raw HID beside spacenavd proved the lost zero reports, the patch's tests fail without it, and the owner saw the drift shrink to a ~100 ms twitch on the 100 ms build (2026-12-09). The shipped 40 ms build has passed the bridge's tests but was not separately watched on the puck
- [x] Cert trust is pinned, not merely scoped — a rogue TLS server on the same IP with a *valid* SAN for it is rejected, while the bridge is accepted and public HTTPS still verifies normally
- [x] ~~Loopback alias survives a reboot~~ — moot; no alias is needed on Linux
- [x] Flatpak sandbox: bridge binds `127.51.68.120:8181` and Onshape reaches it (200 from the page)
- [x] Flatpak: saving an export goes through the portal and lands where chosen
- [x] Flatpak: extensions install, load and persist, and the unsupported-install choosers are the portal's — no new finish-args (see [docs/extensions-plan.md](docs/extensions-plan.md#phase-5-results-flatpak))
- [x] Bitwarden's inline menu appears on Onshape's sign-in page — real Bitwarden in a test harness, 2026-12-12; the worker crash behind it is covered by `npm run smoke-extensions`, with the old code as its control
- [x] Bitwarden's inline menu in the installed Flatpak — owner, 2026-12-12, while testing 0.3.1
- [x] A window opened for an extension is its own `popup` window, and leaves the Onshape window's size alone — `npm run smoke-extensions` (popout fixture, 0.3.0 as its control) and real Bitwarden in a profile with no account, 2026-12-12
- [x] Bitwarden's unlock popout with a real unlock: the window stays maximized and the popout closes itself — owner, from source, 2026-12-12
- [x] The same in the installed Flatpak — owner, 2026-12-12, in a build of the fix that still said 0.3.0; the 0.3.1 release differs from it only in its version
- [x] The toolbar matches Plasma's title bar, dark and light, focused and not; GNOME's look is unchanged from 0.3.1 — screenshots compared to the pixel, 2026-12-27
- [x] The tray keeps sign-ins and nothing else: no page left, the vault locks on time and with the screen, Quit quits — `npm run smoke-tray`, with the old code as its control, and the check real Bitwarden runs, in a profile with no account, 2026-12-27
- [x] Each layout applies from the next start, has everything in it, and lies beside Onshape and not over it — `npm run smoke-layout`, with three deliberate faults as controls, and on Plasma 6.8 with real Bitwarden, off-screen, from source and as a Flatpak, 2026-12-27
- [x] A click on the tray icon brings the window forward from behind another application's, minimized and maximized too, and StreamController's KWin script reports its title as before — real clicks, off-screen, 2026-12-27
- [x] The SpaceMouse panel shows, saves and applies settings — `npm run smoke-spacemouse`, 2026-12-27
- [x] The window title starts with the open tab's type and goes straight from one to the next — `npm run smoke-title`, with controls that fail, and real Onshape tabs in the Flatpak with a simulated deck, 2026-12-27
- [x] Tray, colors, panel and lock screen in the Flatpak on CachyOS and Plasma 6.8 — off-screen, in a copy of the Flatpak directory, 2026-12-27
- [x] Real Bitwarden locks, restarts itself, unlocks and locks again, with no error: on its timeout with the window closed, by hand, with the screen, and after its popup closes — an account made up in the test, on a stand-in for its servers, 2026-12-27
- [x] The owner's own vault locks on its timeout, after 1 minute — owner, 2026-12-27, in the build that then showed two errors
- [x] The same without the errors, and with the window closed — owner, 2026-12-27, in the installed Flatpak with the fix, which still said 0.3.1; the 0.4.0 release differs from it only in its version and its spelling
- [x] The SpaceMouse panel with the puck in hand — owner, 2026-12-27
- [x] A deck page per tab type on the real Stream Deck — owner, 2026-12-27, with StreamController's pull request 669
- [ ] Flatpak on a non-NVIDIA GPU — untested
- [x] Stream Deck page switches on focus — `Auto changing page` in StreamController's log the moment ShapeShell takes focus. HID access is StreamController's concern, not ours
- [x] ~~DevTools shortcut vs the CDP-attached spoof~~ — moot; there is no CDP debugger and no spoof

## Open risks

- Onshape could change its client at any time (undocumented integration): its UA classifier, or the `_3Dconnexion` connect path the bridge relies on.
- `spacemouse_linux_ws` is young and largely verified by its own author; its behavior is pinned to one commit by `scripts/fetch-bridge.sh`, plus the patches in `scripts/bridge-patches/`. The runaway patch is measured on one SpaceNavigator only; a device that falls silent while held steady would stop after 40 ms.
- Only one machine has run it so far, an NVIDIA one, under Ubuntu 26.04 with GNOME 50 and now CachyOS with Plasma 6.8. Other GPUs are the main unknown.
- The NVIDIA Flatpak GL extension must match the host driver exactly; a driver update without the matching extension silently drops WebGL to software.
