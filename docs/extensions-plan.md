# Extension support: plan

Branch: `feature/extensions`, merged to `main` on 2026-10-31 for 0.2.0. Status: all phases done — see [Phase 0 results](#phase-0-results), [Phase 1 results](#phase-1-results), [Phase 2 results](#phase-2-results), [Phase 3 results](#phase-3-results), [Phase 4 results](#phase-4-results-manage-extensions) and [Phase 5 results](#phase-5-results-flatpak). Verified in the installed 0.2.0 Flatpak on 2026-09-26. Bitwarden works end to end (login, 2FA, unlock, autofill), verified against a real vault. Extensions are installed, updated, pinned and removed from the **Manage Extensions** window, which downloads supported extensions itself; `SHAPESHELL_DEV_EXTENSIONS` still side-loads from source for development. Replaces the design-only handoff from 2026-09-19. Where the two disagree, this file wins; `CLAUDE.md` wins over both.

## Goal

Let the user install Chrome extensions from a supported list shipped with the app, and, behind an explicit warning, anything else. Pinned extensions sit in a toolbar tray and open their popups. Bitwarden is the first target.

## Target extensions

| Extension | Source | Needs | Difficulty |
|---|---|---|---|
| [Onshape Drawing Comfort](https://github.com/SamDomiono/Onshape-Drawing-Comfort-Dark-Mode) (0BSD) | GitHub only, unpacked, no `key` | MV3; `storage` only; content scripts on `https://*.onshape.com/*` in ISOLATED **and MAIN** worlds, `all_frames`; action popup using only `chrome.storage` | Low. Runs as-is in Electron 44. Good first test for the tray and popup host. |
| [Rally for Onshape](https://github.com/RileyDavidson-Evans/Rally-for-Onshape) 1.2.29 (MIT), added 2026-09-26 | Web Store CRX (317KB); the store build is byte-identical to the author's CI-built GitHub release, apart from the store's `update_url` | MV3; `storage` only; one content script on `https://*.onshape.com/*`; a page-world bridge script; **no background worker and no popup**, so its toolbar icon does nothing when clicked, as in Chrome — its settings live inside the Onshape page | Low. Added by editing the list alone; no app changes. Verified 2026-09-26 in a live Part Studio: its theme applies, its page bridge hooks Onshape's `$rootScope`, and its floating toolbar renders. |
| Bitwarden 2026.8.0 | Web Store CRX (23MB, 80MB unpacked, 191 files), or build from source (GPL-3) | MV3; action popup; `https://*/*` + `http://*/*`; content scripts on every page at `document_start`; 16 permissions including `tabs`, `scripting`, `webRequest`, `webNavigation`, `contextMenus`, `offscreen`, `notifications`, `idle`, `alarms` | Medium. Needs a polyfill layer, which phase 0 proved works without modifying its files. |

### Bitwarden: two routes

- **Standalone extension, signed into its own vault.** This is the realistic route. It syncs with the same vault as the desktop app.
- **Desktop integration (biometric unlock through the desktop app).** This uses `nativeMessaging`, which Electron does not implement. It would also need a host process outside the Flatpak sandbox. Not planned. We revisit only if the standalone route works and unlocking it becomes the pain point.

## Design changes from the handoff

1. **Popup-driven extensions are supported.** We build our own `chrome.action` host with no `electron-chrome-extensions`, since it is GPL-3. It reads `action.default_popup` and `default_icon`, draws the icons in a tray left of the hamburger, and opens the popup in a `WebContentsView` anchored like the existing popover. Badge text and `action.onClicked` get implemented as needed.
2. **The allowlist needs two ways to identify an extension.** A store CRX has a stable ID derived from its key. A GitHub-only unpacked extension has no `key`, so its ID would depend on its path. For those, the allowlist pins a hash of the reviewed file tree, and the install copies the files to a fixed path (`Extensions/<slug>/`) so the ID, and the extension's storage, stay stable across reinstalls.
3. **Host permissions are granted per allowlist entry, not capped at `cad.onshape.com`.** Bitwarden needs `<all_urls>`, and Onshape sign-in and SSO pass through other hosts. Each broad grant is an explicit, reviewed line in the allowlist.
4. **Missing APIs are supplied by preloads, never by editing extension files.** A service-worker preload (`ses.registerPreloadScript({ type: 'service-worker' })`) and a per-view preload on the popup views we create install the missing namespaces into the extension's own `chrome` object via `contextBridge.executeInMainWorld`, backed by the main process over IPC. The extension tree stays byte-identical to what was reviewed, so the hash pin can be checked on every launch. The Onshape content view still gets no preload, since the frame preload is set only on extension views. The service-worker preload is session-wide, so it also runs for any service worker Onshape registers. There its main-world function reaches only a `location.protocol` guard and returns, and its preload realm exposes nothing.
5. **Build from pinned source where the license allows.** This is the same pattern as `fetch-bridge`: open-source extensions like Bitwarden can be built from a pinned commit instead of trusting a store CRX. This is optional; a pinned CRX hash is also acceptable. *Superseded 2026-09-24: store extensions now track their newest release, verified by signature and a permission ceiling, with no byte pin. See [Decisions](#decisions).*

## UI

- ~~Hamburger popover, "Install extension…"~~ and ~~"Extensions"~~: replaced 2026-09-24 by a single **Manage Extensions…** item, which opens its own window. See [Phase 4 results](#phase-4-results-manage-extensions).
- Tray: pinned extension icons left of the hamburger. It must respect `env(titlebar-area-width)` for left-side window-button layouts. Every click returns focus to the content view. No `role:` items.

## Phases

Each phase ends with something runnable. None of them touch `main` until the feature is done.

0. ~~**API survey.**~~ DONE. `npm run ext-survey`; results below. It ran in a throwaway profile rather than `persist:onshape`, so the survey can never disturb a real sign-in.
1. ~~**Tray and popup host.**~~ DONE; results below. The drawing-editor content scripts, including `all_frames` on the `production-drawing-*` iframe, were verified by hand in a signed-in session on 2026-09-24: Drawing Comfort draws its window in a real drawing, and all three palettes and its on/off toggle work.
2. ~~**Bitwarden compatibility.**~~ DONE; login, 2FA, unlock and autofill verified against a real vault. See [Phase 2 results](#phase-2-results).
3. ~~**Install pipeline and allowlist.**~~ DONE; results below. The menu can install; the management UI is phase 4.
4. ~~**Management UI.**~~ DONE; results below. Redesigned 2026-09-24 as the Manage Extensions window.
5. ~~**Flatpak.**~~ DONE 2026-09-26: portal chooser, persistence under `~/.var/app/…`, and no new finish-args, all verified in the installed bundle. See [Phase 5 results](#phase-5-results-flatpak).
6. ~~**Getting the package in the first place.**~~ DONE with phase 4: supported extensions are downloaded by the app. See [Installing without a browser](#installing-without-a-browser).

Regression checks after every phase: SpaceMouse still drives the viewport, the bridge cert is still pinned (rogue-server test), `Seccomp: 2` on the renderers, frame time unchanged, and extension-opened windows go through `createWindow` or are blocked.

## Phase 0 results

Measured 2026-09-19 on Electron 44.4.1 (Chromium 152.0.7977.78) with `npm run ext-survey` (`scripts/ext-survey.sh`). The harness loads instrumented copies of each extension into a throwaway profile under `dist/ext-survey/`, opens each popup, and loads the Onshape sign-in page with a credential field focused. It runs in three modes. **raw** runs the extensions exactly as Electron would. **stub** swaps missing namespaces for inert stubs, so one run finds every gap rather than only the first. **preload** leaves the code pristine and fills gaps from `scripts/ext-survey/polyfill-preload.js`. `EXT_SURVEY_NO_SHIM=1` drops the measuring shim, to rule it out as a cause.

**Verdict: Bitwarden is feasible.** With the polyfill preload filling Electron's gaps, its pristine service worker boots, its popup renders the real login screen, and the run shows zero API failures.

| Finding | Evidence |
|---|---|
| **Drawing Comfort works unmodified.** Its popup renders and saves settings, with zero failures. | raw mode |
| **Bitwarden as shipped does not start.** Its service worker reads `chrome.webNavigation.onCommitted` at top level, Electron has no `webNavigation`, and registration fails with status 15. The popup then shows a spinner forever. | raw mode |
| **Its full startup gap list** is `webNavigation`, `contextMenus`, `commands`, `permissions`, `sidePanel`, `notifications` (absent), and `tabs.getCurrent` (missing from a partial `tabs`). Electron warns at load that `contextMenus`, `sidePanel`, `webNavigation`, `notifications` and `privacy` are unknown permissions. | stub mode |
| **The preload route works.** A service-worker preload runs before the extension's worker script, and `executeInMainWorld` can add namespaces to its `chrome`. The guard has to live inside the main-world function: the preload realm has no `location`. | preload mode |
| **Electron exposes more than it documents.** `action` (complete, including `setBadgeText`, `setIcon`, `openPopup` and `onClicked`), `alarms`, `idle` (both defined but never fired, found 2026-12-27: see [below](#alarms-and-the-lock-screen-2026-12-27)), `offscreen`, `clipboard`, `dom`, `storage.session`, `runtime.getContexts`, and `tabs.get`, `onUpdated`, `onActivated` and `onRemoved`. It does not expose `windows`, `webNavigation`, `contextMenus`, `commands`, `permissions`, `notifications`, `sidePanel`, `privacy`, or `tabs.create`, `remove`, `getCurrent` and `captureVisibleTab`. | surface dump |
| **Content-script worlds behave like Chrome.** MAIN-world scripts run, and the page can see their globals. The ISOLATED world is separate. `include_globs` is honored: a non-matching script did not run. | `fixtures/content-worlds` |
| **Electron will not load a `.crx`.** The install pipeline must unpack it. Store CRXs also carry no `key` in `manifest.json`, so the unpacked ID is path-derived unless we add one. | Electron docs; Bitwarden manifest |
| **Loading into in-memory sessions throws.** `persist:onshape` is persistent, so this is fine. MV3 service workers run with `sandbox: true`. | Electron docs; every run |

Harness pitfalls, recorded so they are not rediscovered:
- Chrome refuses to load an extension that contains any file whose name starts with `_`.
- A lone `BrowserWindow` being destroyed quits the app mid-run unless `window-all-closed` has a handler.
- Caching wrapped `chrome.*` functions by function alone cross-wires events, because `addListener` is one shared prototype function. That produced three convincing but fake Bitwarden errors (`extraInfoSpec` rejected, `null.url`, `undefined.status`). The cache must be keyed by owner and function. Any error that disappears under `EXT_SURVEY_NO_SHIM=1` is an artifact.

### What phase 2 must implement

These are ordered by what a logged-in Bitwarden will actually exercise. The survey could not sign in, so the autofill items come from reading the code, not from observing them.

- **`tabs.query`, answered by us.** Bitwarden finds "the current site" with `{active: true, currentWindow: true}` and `{active: true, windowId: chrome.windows.WINDOW_ID_CURRENT}`. Electron supports only `url`, `title`, `audible`, `active` and `muted`. And while our popup has focus, the Onshape view is probably not "active". The polyfill should return the Onshape view of the window the popup belongs to.
- **`windows`.** `WINDOW_ID_CURRENT`, `get`, `getAll`, `getCurrent`, `update` and `create` (the pop-out vault window), mapped onto ShapeShell windows.
- **`webNavigation`.** `getFrame` and `getAllFrames` (autofill targets frames by ID), plus `onCommitted`, `onCompleted` and `onErrorOccurred`, all from main-process `webContents` frame events.
- **`tabs.create`.** It opens the web vault and help links, and should go to `shell.openExternal`. `tabs.remove` and `captureVisibleTab` as needed.
- **`notifications`.** Bitwarden falls back to a class that throws "Notification clicked is not supported" when the namespace is absent. These can map onto Electron's `Notification`.
- **`permissions`.** `contains` and `getAll` report the manifest's grants. `request` always refuses, so optional `nativeMessaging` and `privacy` stay off.
- **`commands`.** `getAll` plus `onCommand`. Keyboard shortcuts such as `Ctrl+Shift+L` (autofill) would need a deliberate choice, since every plain shortcut belongs to Onshape.
- **Inert:** `contextMenus` (no right-click menu yet) and `sidePanel`.

## Phase 1 results

Built 2026-09-20. `npm run smoke-extensions` is the regression test: it builds a real ShapeShell window in its own profile, loads unpacked extensions, clicks each tray icon, and screenshots the toolbar and popups into `dist/smoke-extensions/`. With no arguments it runs `scripts/fixtures/action-probe`, a fixture whose whole job is to exercise badge, title and click routing.

What exists now:

- **`src/extensions/manager.js`** loads extensions, holds each one's action state, and turns manifest icons into data URLs for the toolbar. Loading is dev-only (`SHAPESHELL_DEV_EXTENSIONS`, ignored when packaged) until phase 3.
- **`src/extensions/preload.js`** runs inside extension contexts, reports `chrome.action` calls to the manager, and supplies the namespaces Electron lacks. It is the phase-0 spike, now permanent.
- **`src/extensions/popup.js`** is one popup host per window: it sizes to content like Chrome, hangs from the right edge of its tray icon, clamps inside the window, and closes on blur or Escape.
- **The toolbar tray** sits left of the hamburger, drawing each action's icon, title and badge, with a lettered placeholder when an extension has no readable icon. Since 2026-12-27 the user can have it in a side bar, or as entries in the tray icon's menu: see [Layouts](../CLAUDE.md#layouts).

Verified in one run: both popups open with their real content (Drawing Comfort 400×569, Bitwarden 480×600), Escape closes them, a window resize keeps the popup inside the window, the main menu and an action popup never coexist, and the fixture's badge goes `7` → `OK` when its icon is clicked, proving `chrome.action.onClicked` reaches the background worker.

Measured behavior worth keeping:

- **Electron defines all of `chrome.action` but draws nothing and never fires `onClicked`.** The preload replaces `onClicked` outright, and the tray is what dispatches it. Calls are still forwarded to Electron's own implementation so `getBadgeText` and friends stay consistent.
- **A service worker's IPC is reachable only per worker**, through `ServiceWorkerMain.ipc` after `running-status-changed`. There is no `ipcMain` route for them.
- **Extension load warnings arrive as Node `process.on('warning')` events** named `ExtensionLoadWarning`, not on any Electron API.
- **`enablePreferredSizeMode` gives Chrome's size-to-content popup** through `preferred-size-changed`.
- **Do not refocus the content view after opening a popup**: the popup closes on blur, so refocusing would shut it instantly.
- **Clicking the icon of an open popup arrives after the popup has already blurred shut**, so a toggle needs a short suppression window or the popup flickers and reopens.
- **`require.main === module` is always false in Electron's main process.** `require.main` is Electron's own internal module, never the entry file. Guarding startup with it meant `npm start` ran, opened no window, and printed no error. `src/main.js` exports `createShellWindow` and `registerIpc` for the smoke test and starts unless `SHAPESHELL_TEST_HARNESS=1` says a harness is driving it.
- **`npm run smoke-launch` covers the entry path** that the extension smoke test cannot: it starts the app the way `npm start` does and asks Chromium over its debugger port what it is rendering, expecting the toolbar, the popover and Onshape. It has a negative control (`SHAPESHELL_TEST_HARNESS=1`), it picks a fresh port per run so a leftover instance cannot answer for it, and it launches the Electron binary directly, since killing `npx electron` orphans the real process.

Known gaps, deliberately left for later phases:

- `chrome.action.onClicked` passes no tab argument, because `tabs.query` is not implemented until phase 2.
- `setIcon` accepts a path, not `imageData`.
- Every loaded extension appears in the tray; pin and unpin are phase 4.
- A popup's preferred size includes its scrollbar, so a scrolling popup is a few pixels wider than in Chrome.

## Phase 2 results

Built 2026-09-20, after a real sign-in attempt showed Bitwarden getting through login and 2FA and then failing to load the vault, with three distinct errors:

| Symptom in the log | Cause | Fix |
|---|---|---|
| `Cannot read properties of undefined (reading 'WINDOW_ID_CURRENT')` | No `chrome.windows` at all | A real window and tab model |
| `NOTREACHED hit. Unexpected view type found: 0` every 10s | Bitwarden polls `chrome.runtime.getContexts`; Chromium does not recognize a `WebContentsView` as an extension view | `getContexts` answered by us, so that code path is never entered |
| `Error: Null or undefined account` | Expected downstream of the above | To be confirmed with a real login |

**The model:** ShapeShell has no tabs, so each window is a window holding exactly one tab — its Onshape content view. Tab ids are that view's `webContents` id, window ids are the `BaseWindow` id, and both last as long as the window. `src/extensions/api-host.js` owns it; the preload installs thin wrappers that call through.

Implemented: `tabs.query` (including `currentWindow` and `WINDOW_ID_CURRENT`, which Electron ignores), `tabs.get`, `tabs.update`, `tabs.getCurrent`, `tabs.create`, all of `windows`, `runtime.getContexts`, and `webNavigation` — `getFrame` and `getAllFrames` plus live `onBeforeNavigate`, `onCommitted`, `onDOMContentLoaded`, `onCompleted`, `onErrorOccurred` and `onHistoryStateUpdated` fed from the content view.

Deliberate policy choices:

- **An extension cannot navigate the Onshape view.** `tabs.create` and `tabs.update` with an `http(s)` url hand it to the system browser instead, which is where Bitwarden's web vault and help links belong.
- **`windows.create` gives an extension's own page a real window** (Bitwarden's popped-out vault); anything on the web goes to the browser. `windows.remove` only closes windows we opened for an extension.
- **`permissions.request` still refuses**, so optional `nativeMessaging` and `privacy` stay off.

Verified by `npm run smoke-extensions` through a new fixture (`scripts/fixtures/api-probe`) that asks the same questions a password manager asks, from both the worker and a popup, against a local page served over HTTP with one iframe:

- `tabs.query({active: true, currentWindow: true})` returns the Onshape tab with its real url and status, and `windowId: WINDOW_ID_CURRENT` agrees with it
- `windows.getCurrent({populate: true})` holds exactly that tab, and the popup's window matches the worker's
- `webNavigation.getAllFrames` returns the page and its iframe with the right parent relationship, and events fire on reload
- `runtime.getContexts` reports `BACKGROUND` and, while it is open, `POPUP`
- **`scripting.executeScript` reaches a subframe by `frameId`** — the mechanism autofill needs — as well as the main frame

Measured behavior worth keeping:

- **Popups must not be dismissed on focus loss.** A page finishing a load takes focus by itself, which closed the popup while it was being read. Dismissal now watches for a real `mouseDown` in the content view or toolbar, or the window losing focus, which is both closer to Chrome and stable. A smoke check covers it.
- **`listActions()` builds fresh objects on every call**, so `indexOf` against a later call is always `-1`. The smoke test finds tray buttons by title.
- **A service worker's startup probe runs before the window has finished loading**, so anything asking "what is the user looking at?" at that moment sees an empty url and no frames. Real extensions re-query on events; the fixture re-probes on demand.

Confirmed against a real vault on 2026-09-20: **login, 2FA, vault unlock and autofill on the Onshape sign-in page all work.** Onshape's sign-in reveals its password field only after the email step, so the extension has to be clicked a second time to fill it.

Found while following that up:

- **Electron defines `chrome.tabs.onUpdated`, `onActivated`, `onCreated`, `onRemoved` and `onReplaced` but never fires them.** An extension therefore never learns the page changed, which is how Bitwarden decides to refresh its icon and autofill state. Ours replace them and are fed from the window: load and navigation state, title changes and audio for `onUpdated`, window focus for `onActivated` (one tab per window means focusing a window is activating its tab), and window open/close for the rest. `windows.onCreated`, `onRemoved` and `onFocusChanged` come from the same place.
- **`setIcon({path: {...}})` does reach the tray**, verified by a fixture that swaps icons on click — this is the call Bitwarden makes when the vault locks or unlocks. It ignores `tabId`, which is harmless when a window holds one tab.
- **`Error: The account switch process did not complete in a reasonable amount of time.`** appears once at startup. It is Bitwarden's own 1-second timeout waiting for its account state to settle, not a missing API, and the vault works regardless. Watch it; do not chase it unless something actually misbehaves.

**Bug found in the field and fixed (2026-09-20): autofill died after an idle period.** Every extension API call started failing with `No handler registered for 'shapeshell-ext:invoke'`, and Bitwarden reported `Autofill dispatch stopped: live-tab set could not be established`. An MV3 service worker is stopped when idle and restarted on demand, and **the restart produces a new `ServiceWorkerMain` instance under the same version id**. The IPC handlers were attached once per version id, so the restarted worker had no route to the main process. They are now keyed by a `WeakSet` of worker instances, calls retry briefly on a missing handler to cover the startup race, and a stopped worker is woken (`startWorkerForScope`) when an event needs delivering, which is what Chrome does.

The smoke test reproduces it: it waits for that extension's own worker to go idle and stop, then uses the extension again. Waiting for *any* worker to stop was not enough — the other fixture's worker went idle first and the check passed against the broken code. Verified to fail on the old keying (the popup hangs at "running…", the same symptom seen in use) and to pass on the fix.

**Waking a sleeping worker has to be selective (2026-09-20).** Waking one for every event flooded the log with `Failed to start service worker` for Drawing Comfort, which is content-script-only and has no worker at all. Now an extension is only woken if its manifest declares a service worker, only for events one of its contexts has actually registered a listener for (the preload reports each event name on first `addListener`), and a wake failure is logged once per extension rather than per event. This mirrors Chrome, which only wakes a worker for events the extension listens to.

**Every `chrome.action` update is now logged** (`[extensions] action <name>: {...}`), because a tray icon that fails to change is otherwise undiagnosable. `setIcon` via `imageData` is reported as unsupported instead of being dropped silently, and an unreadable or out-of-tree path is logged too.

**`chrome.storage.onChanged` never fires in Electron — found 2026-09-20, and it was the reason Bitwarden's tray icon never showed "unlocked".** With the action log in place, Bitwarden was seen calling `setIcon` with `/images/icon38_locked.png` and nothing else, ever. Our tray was fine: driving Bitwarden's own call shapes through it (absolute path, relative path, size map) changed the icon every time. The extension simply believed the vault was still locked.

Two candidates, tested in order:

- **`chrome.storage.session` shared between contexts?** Yes, in both directions. Ruled out.
- **`chrome.storage.onChanged` delivered across contexts?** No — a worker listening on `storage.onChanged`, `storage.local.onChanged` and `storage.session.onChanged` received **nothing** from writes made in the popup, or from its own. Extensions learn about shared state changes this way; Bitwarden's background finds out the vault was unlocked exactly here, which also explains the recurring `The account switch process did not complete in a reasonable amount of time`.

Implemented: the preload wraps `set`, `remove` and `clear` on every storage area, reads the old values, performs the write, and reports the change to the main process, which broadcasts it to all of that extension's contexts — including the writer, as Chrome does. Both the global `storage.onChanged` and the per-area `storage.<area>.onChanged` are replaced, since Electron fires neither.
- *Superseded 2026-12-12:* the writer no longer gets its own change back through the main process. It fires the event itself, and the change travels to the other contexts once, as a JSON string. Echoing Bitwarden's ~1 MB vault saves back into its worker crashed it; see [The inline autofill menu](#the-inline-autofill-menu-2026-12-12).

Two known limits: content scripts get no preload, so writes made there notify nobody; and every write now costs an extra read to compute `oldValue`.

**Confirmed fixed (2026-09-20): the tray icon now follows Bitwarden's lock state**, including the logged-out gray icon and the badge count. `chrome.storage.onChanged` was the whole story.

**Crash on closing a window with a popup open (2026-09-20).** `ExtensionPopup.close()` also runs from the window's own `closed` handler, where the window and its child views are already gone; removing the view then threw `Object has been destroyed` out of an event handler, which Electron shows as a main-process crash dialog. It now skips the teardown when the window is already destroyed, and `layout` and the dismissal watchers guard the same way. The smoke test opens a second window with a popup showing and closes it, verified to throw on the old code.

`SMOKE_SKIP_IDLE=1` skips the 120-second idle-worker wait while iterating; the full run keeps it.

~~Still open: the inline autofill menu (the small icon Chrome shows inside a login field) does not appear. Bitwarden injects it as iframes from `web_accessible_resources` declared with `use_dynamic_url: true`, which is the first thing to check. Not required — the toolbar button fills correctly — so it is worth a diagnostic probe before any work.~~ Done 2026-12-12. The iframes were never the problem; see [The inline autofill menu](#the-inline-autofill-menu-2026-12-12).

## Phase 3 results

Built 2026-09-20. `npm run test-extensions` is the test suite: plain Node, no Electron, 41 checks. It builds its own fixtures — a real RSA key, real signatures, real zips — so tampering and malicious archives are tested honestly rather than simulated, and every refusal has its own test.

Four modules, no new dependencies:

- **`crx.js`** parses CRX3, derives the extension id from the signing key, and verifies the signature. It accepts only a proof whose key derives the id the file declares, so a valid signature from an unrelated key proves nothing. It carries a small protobuf reader, since the header is a protobuf.
- **`zip.js`** is a deliberately strict archive reader: stored and deflated entries only, no zip64, no encryption, and refusals for absolute paths, traversal, backslashes, NUL bytes, symlinks, oversized files and CRC mismatches. Written rather than pulled in, because it parses attacker-influenced bytes and a dependency here would be a far larger surface than the allowlist is meant to permit.
- **`allowlist.js`** loads the shipped list, hashes trees (path plus content, sorted, so it is stable), and checks a manifest against its entry: MV3 only, a minimum version, and permissions, optional permissions, host permissions and content-script matches all subsets of what the entry approves.
- **`install.js`** runs identify → allowlist → pinned hash → signature → manifest policy → unpack into staging → rename into place → write a marker. `verifyInstalled` re-runs the checks on every launch.

Decisions made while building it:

- **An unpacked folder is identified by its contents, not its folder name.** A clone can be called anything, so the tree hash decides which entry it is, and that entry supplies the name it installs under.
- **The marker records the tree hash of what actually landed on disk**, because a CRX's file hash cannot be rechecked once unpacked. Every launch re-hashes the installed files, so a modified install does not load.
- **The marker sits beside the version directory, not inside it**, so it cannot disturb the hash it records, and it is written after the rename so it never describes a half-written tree.
- **Signature before pin:** a corrupt file should say it is corrupt, not that it was never reviewed.

Verified beyond the unit tests: the real Bitwarden CRX installs against the shipped allowlist and derives its true Web Store id (`nngceckbapebfimnlniiiahkandclblb`), the real Drawing Comfort folder installs identified purely by its contents, and changing one byte of either makes it refuse. The smoke test covers the whole path in a running window — an unlisted extension refused, an allowlisted one installed, loaded and drawn in the tray.

*(Superseded by phase 4: these moved into the Manage Extensions window as the unsupported-install buttons.)* The hamburger menu has **Install Extension…** for a `.crx` and **Install Unpacked Folder…** for a folder, each opening a file chooser (the xdg-desktop-portal one under Flatpak, so no home access is needed) and reporting refusals with their reasons.

These are two menu items because they have to be. A single dialog asking for both `openFile`
and `openDirectory` becomes a **folder-only** chooser on Linux and Windows, which is how it
shipped in phase 3: the `.crx` could not be selected, and "Open" returned whichever folder the
chooser was showing. The refusal then named the hash of that folder, so a correct pipeline
refusing a bad path read exactly like the allowlist rejecting a good build. `npm run
smoke-extensions` now asserts neither dialog asks for both.

## Phase 4 results: Manage Extensions

Built 2026-09-24 from the approved mockup. The hamburger menu's two install items are replaced by **Manage Extensions…**, which opens a window of its own (as browsers do, so it appears in the desktop's overview and window switcher; one at a time, and it closes with the last main window).

- **`src/chrome/manage.html`** + **`manage-preload.js`**: one row per supported extension, then one per installed unsupported one. Each row has a source link (opened in the default browser; the page sends a key and main looks the URL up), install/update, pin and remove. Download progress, an update-refused message and a "Not loaded" reason show on the row. Remove asks through a native dialog.
- **Unsupported installs** go through the footer buttons, after the "here be dragons" dialog: Cancel is focused, and the confirm button stays disabled until "I understand" is ticked. Once installed they behave like any other extension, with an "Unsupported" badge. A store-signed unsupported extension can also be updated from the store.
- **`src/extensions/updates.js`**: the Web Store update check (one request for every installed store id, `v=0.0.0.0` so it returns the newest build with its URL, sha256 and size), CRX download, and GitHub archive download. All through the default session, with size ceilings. The download's sha256 is transport integrity only; install.js still verifies the signature.
- **Update checks**: once at launch in the background, and when the window opens. An available update lights a dot on the Manage Extensions menu item. Nothing is installed automatically.
- **Pins** live in `extension-prefs.json` in userData. A new install is pinned; unpinning hides it from the tray.
- **Look**: system font, light/dark from the system (the page via `prefers-color-scheme`, the title strip via `nativeTheme`, so the native window buttons sit on a matching strip), neutral grays and a fixed accent, since Chromium on Linux does not map CSS `AccentColor` to the desktop theme reliably.

**Trust model.** A store extension on the list installs its newest release if the CRX signature proves the listed id and the manifest stays under the entry's floor and permission ceiling. There is no byte pin. A build that asks for more is refused, and an update refused this way leaves the installed version running: `install.js` only calls back to unload it after every check has passed. A supported id arriving through the unsupported path is still held to its entry. Drawing Comfort installs from GitHub's archive of the reviewed commit, which hashes identically to a clone (verified), and stays pinned. An unsupported install must still parse, and a CRX must still verify.

Found and fixed along the way:

- **Installed extensions now update in place at a fixed path** (`Extensions/<key>/current`). Electron derives an unpacked extension's id from its path, and `chrome.storage` is keyed by the id, so the phase 3 layout (`<key>/<version>`) would have wiped an extension's data on every update. Existing installs keep their version-named directory, recorded as `dir` in the marker, so their id never changes.
- **Chromium deletes `_metadata/` from every unpacked extension it loads.** Store CRXs ship `_metadata/verified_contents.json`, so under phase 3 the first launch changed the installed tree and **every later launch refused Bitwarden as "changed on disk"**, reporting it only in the log. The installer now never writes `_metadata/`. An install already in that state shows "Not loaded" with a **Reinstall** button, which rewrites it in place and keeps its id and data.
- **`hashEntries` sorted differently from `hashTree`** (`localeCompare` against code-unit order), so an archive could never match its folder's pin. It had no caller until now.

Verified: `npm run test-extensions` 66 passed (`TEST_NETWORK=1` adds a live store download and a live GitHub archive install, both passing). `npm run smoke-extensions` covers the menu entry, the rows, light and dark screenshots, the warning's gating, an unsupported install, pin and unpin reaching the tray, and removal; `SMOKE_NETWORK=1` adds a one-click Bitwarden install from the store, which goes through checking, downloading and installing and still passes its checks after Chromium has loaded it. `npm run smoke-launch` passes.

**Changes reach open pages only on reload** (measured 2026-09-26 with Rally for Onshape, both ways). Content scripts are injected as a page loads, so installing an extension leaves an Onshape page that is already open without it, and removing one leaves its scripts running there, until that page is reloaded. Chrome behaves the same. The Manage window says so: a row installed or updated while it is open carries a note, and a removal says it on the status line, since an unsupported extension's row goes with it. The smoke test checks the note on its unsupported install.

Not yet verified: the native window buttons' strip color against a light GNOME theme, and the window on KDE or another desktop. A screen capture does not include the natively drawn buttons.

## Phase 5 results: Flatpak

Measured 2026-09-26 on the installed 0.2.0 bundle (`flatpak install --user --bundle`): Electron 44.4.1, GNOME 50 Wayland, NVIDIA 595.91.07. The automated checks were driven over CDP, and the portal calls were read off the session bus with `dbus-monitor` while the owner ran the manual ones.

**No new finish-args.** The permission set is 0.1.0's exactly: wayland with fallback-x11, ipc, dri, network, `/run/spnav.sock` and `xdg-config/spacemouse-bridge`. Downloads use the network access the app already had. The file choosers, the save dialog and link opening all go through xdg-desktop-portal, which a Flatpak may call by default. `chrome.notifications` is an inert shim, and nothing called `org.freedesktop.Notifications`.

| Check | Result |
|---|---|
| Install from the Manage window | All three supported extensions download, verify and load inside the sandbox. Bitwarden came down as 2026.9.2, newer than the reviewed build, and was accepted under its ceiling. |
| Install .crx file… | `FileChooser.OpenFile`, modal on the Manage window, with the `*.crx` filter. It returns a document-portal path (`/run/user/1000/doc/<id>/unlisted.crx`), which the installer reads. |
| Install unpacked folder… | The same call with `directory: true`, returning `/run/user/1000/doc/<id>/action-probe`. A document-portal path lasts only while the app runs; installs copy into `Extensions/<key>/current`, so nothing depends on it. |
| Source links | `OpenURI.OpenURI` through the runtime's `xdg-open`, opening in the host browser. |
| Saving an Onshape export | `FileChooser.SaveFile` with Onshape's file name; the file lands where chosen. This was the one Flatpak behavior left unverified since 0.1.0. |
| Persistence | Installs live in `~/.var/app/io.github.akreager.ShapeShell/config/ShapeShell/Extensions/`. After a restart all three keep their extension id and their `chrome.storage` (a marker written before, read back after), and none is reported as changed on disk. |
| Sandbox | Every renderer, extension renderers included, runs with `Seccomp: 2`; no process has `--no-sandbox`. |
| Bitwarden | The worker boots with the preload shim loaded from inside `app.asar`, and the popup renders. Login and autofill verified by hand. |
| Drawing Comfort, Rally | Verified by hand in a drawing and a Part Studio. |
| Regression checks | The bridge runs from `/app` and answers the page with 200. A rogue TLS server on the bridge's IP, with a valid SAN for it, is rejected (`[bridge] rejected cert` in the log). Public HTTPS verifies and a self-signed public host is refused. Hardware WebGL on the GTX 1660, median frame 16.7ms. SpaceMouse drives the viewport (by hand). The bridge exits with code 0 on quit and releases 8181. |

What did not behave as assumed:

- **`flatpak run --env=XDG_CONFIG_HOME=…` does not move the profile.** Flatpak sets the XDG directories after applying `--env`, so a test run meant for a throwaway profile ran on the real one. The profile can't be redirected that way.
- **Zypak rewrites child command lines into one space-joined string.** A check that splits `/proc/<pid>/cmdline` on NUL to find `--type=renderer` finds no renderers at all; match `--type=` in the joined string.
- **Drawing Comfort has no content-script world outside drawings.** Its `include_globs` limit it to `production-drawing-*.onshape.com/editor*`, so its absence from the sign-in page is correct.

Found and fixed: the Web Store update check gave an extension the store does not know the next extension's update. See [Known bugs](#known-bugs).

## The inline autofill menu (2026-12-12)

Bitwarden's inline menu, the icon inside a login field and the list under it, now appears on Onshape's sign-in page. It had two separate causes, both measured.

**The mechanism was never the problem.** A fixture doing what Bitwarden does works in Electron 44.4.1: a content script puts a custom element with a closed shadow root on the page, holding a `credentialless` iframe of a `web_accessible_resources` page declared `use_dynamic_url: true` (it loads, under a per-session id), and the content script and the frame each reach the worker over a port that carries their tab and frame. With Bitwarden's setting forced on, the real menu rendered.

**1. Electron never fires `chrome.runtime.onInstalled`, and Bitwarden turns the menu on there.** It sets `inlineMenuVisibility` to "on field focus" only in its install handler, when the reason is `install` and it has not recorded an install before. So in every ShapeShell profile the setting sat at its default, off; the source profile's Bitwarden storage had no install record at all.

- ShapeShell now fires it: `install` the first time an extension loads, `update` with `previousVersion` when its version changes, and nothing otherwise. The version last announced is kept per install key in `extension-prefs.json`; removing an extension forgets it, so a reinstall is an install again.
- **The worker asks for it rather than being sent it.** Its preload calls `runtime.takeInstalled` when the extension adds its listener. Pushing from the main process failed: Bitwarden adds the listener while its script is still evaluating (~0.4 s), a message sent to a worker in that state is lost, and `getAllRunning()` does not list a starting worker. Only the background context gets it, once, as in Chrome.
- **An extension installed before this change gets `install` once**, since its first-run setup never ran. For Bitwarden that includes opening its welcome page, bitwarden.com/browser-start, in the default browser, as Chrome does on install.
- **On that one launch the menu may not appear on a page that is already loading.** Bitwarden's install handler injects its page script with the old setting while it turns the setting on; that script connects just after the reload has retired the existing ones, survives, and the menu's script then finds it and does not start. That is Bitwarden's own race, and ShapeShell hits it only because the install arrives late to a signed-in profile. The next page load or launch injects the menu's script directly: every later launch measured showed the menu, 20 of 20. The owner saw it once more on 2026-12-12, on the source profile's first launch with this code: no menu on that launch, the menu on the next.

**2. Bitwarden's worker crashed once or twice per launch, and a crash disconnects the page's scripts.** So the menu came and went: it appeared only when a crashed worker had restarted before the field was clicked. The renderer hosting the worker died with `trap int3` (kernel log `traps: ServiceWorker … in electron[62c0ebd…]`), also seen twice in the installed 0.2.0 Flatpak on 2026-12-12. Electron reports nothing for it: the worker goes from running to stopped with no `stopping` and no `render-process-gone`.

- Symbolized from a minidump with Electron 44.4.1's symbol file: Electron was unpacking an IPC message into the worker's preload realm (`electron::ServiceWorkerData::Message` → `v8::ValueDeserializer::ReadValue`), an allocation there set off a full garbage collection, and Blink crashed recording that collection's metrics (`blink::V8MetricsRecorder::GetUkmRecorderAndSourceId`), presumably because the current context is the preload realm, which Blink does not know. It is not the service-worker `ipcRenderer` lifetime bug fixed in electron/electron#53259, which 44.1.0 already has. Not reported upstream yet.
- The messages were ours. Every storage write came back to the context that made it, as two structured messages (`storage.onChanged` and `storage.<area>.onChanged`), each with the old and new values. Bitwarden's vault saves are ~1 MB each way, so a sync sent its worker several 2 MB messages, and it crashed within ~0.15 s of them.
- Now the writing context fires its own event, after the write's callback as before, and the main process passes the change only to the extension's other contexts, once, as a JSON string rather than an object graph. Each event gets its own parsed copy, with the values as JSON, as `chrome.storage` stores them.
- Measured on a profile whose vault needed a sync, real Bitwarden on the real sign-in page: the worker crashed in 8 of 8 launches before and 0 of 8 after, and the largest message into it fell from 2.1 MB to 447 bytes. With the fix the menu appeared on the first click in those 8 launches and in 8 more on a profile with a freshly synced vault.
- **Still possible:** a large write made in a popup reaches the worker as one big string. Not seen to crash, and Bitwarden's large writes come from its worker, but not ruled out.
- Bitwarden reads only the key and whether a change was a save or a remove (`AbstractChromeStorageService.updates$`); it never needed the values.

**Tests** (`npm run smoke-extensions`, three fixtures):

- `inline-frame-probe`: the iframe mechanism above, and `onInstalled` firing `install` on first load, nothing on a reload, and `update` from 1.0.0 once its copy is raised to 1.0.1. The old code records nothing.
- `storage-probe`: its worker saves ~1 MB 80 times, the way Bitwarden saves its vault. The old code crashed it in 5 of 5 runs of a bare harness, and in the smoke test it never finished; the fix finishes, hearing 80 and 80 events with the right values, and nothing larger than a few hundred bytes is sent into that worker (3.1 MB on the old code).
- `api-probe`: each write heard exactly once per event in the worker and the popup, the writer's included. A mutation that sends changes back to the writer reads 2 for every write a context made itself, and 160 in the storage probe.

## Extension windows (0.3.1, 2026-12-12)

Bitwarden's unlock popout shrank the ShapeShell window to 480 px wide and never closed itself after unlocking. A window ShapeShell opened for an extension was invisible to `chrome.tabs` and `chrome.windows`, and a page inside it took the Onshape window for its own. The owner's recording and the causes are in [the 0.3.1 brief](handoff-0.3.1.md).

**What changed**, in `src/extensions/api-host.js`, plus event delivery in `manager.js`:

- **A window opened by `windows.create` is a Chrome `popup` window holding one tab, the extension page.** The tab id is the page's webContents id, its `index` is 0, and it is `active`.
  - In that page, `windows.getCurrent` and `tabs.getCurrent` answer with that window and tab.
  - `tabs.query`, `tabs.get`, `windows.get` and `windows.getAll` know it, and honor `url`, `windowId`, `windowType`, `currentWindow` and `windowTypes`.
  - Lists put the Onshape windows first, so `[0]` of a `tabs.query({active: true})` is still the Onshape tab.
- **An extension may focus an Onshape window, and nothing more.** For an Onshape window, `windows.update` ignores geometry and `state`, and logs that once per extension. An extension's own windows keep the whole of `windows.update`.
- **`windowId` 0 and `WINDOW_ID_CURRENT` mean the caller's current window** in `windows.get`, `update` and `remove`; this is option (a) of the brief. Electron reports every `sender.tab.windowId` as 0, and no window has that id.
- **Window objects carry Chrome's `left` and `top`, and no `x` or `y`.** `windows.create` returns the window with its tab. It still ignores the position it is asked for.
- **Opening one fires `windows.onCreated` and `tabs.onCreated`; closing it fires `tabs.onRemoved` and `windows.onRemoved`.** Bitwarden learns from `windows.onRemoved` that its passkey popout was closed, and from `tabs.onRemoved` that its unlock popout was closed while the vault was still locked.
- **Events and storage changes now reach pages in these windows**, as they reach toolbar popups. This was not in the brief and was found while building. `deliver()`'s comment said it sent to them, but the code covered toolbar popups only, so a popped-out Bitwarden vault never heard about a change its worker made.

**Decided while building:**

- **From a popout, `tabs.query({active: true, currentWindow: true})` returns the popout's own tab, as Chrome does.** Bitwarden expects that answer. In its 2026.11.0 source, a popped-out vault never autofills from the current tab: `currentAutofillTab$` is null in a popout unless the popout was given a `senderTabId`. Its new-item buttons also skip prefilling from the tab when popped out.
- **A worker's current window stays the focused Onshape window, even while a popout has focus.** No focus events are sent for popouts. In Chrome the popout would become the worker's current window. Here the Onshape page is the only one an extension means to fill, and keeping it means the worker's answers agree with each other. For the same reason, `windows.getLastFocused` and `lastFocusedWindow` still mean the Onshape window.

**Measured:**

- **Fixture.** `npm run smoke-extensions` loads a new `popout-probe` fixture that does what Bitwarden does:
  - Its worker opens a page in a window, and the page sets the width of the window it believes it is in.
  - The worker then finds, queries, resizes and closes that window, and a second page closes its own window.
  - Meanwhile the harness polls the Onshape window's size every 20 ms.

  Of the 22 checks, 18 fail on the 0.3.0 code (the control) and none with the fix. The four that pass on both guard behavior the fix must keep: the Onshape tab first in `tabs.query({active})`, the worker's current window, focusing the Onshape window, and no window left open. The rest of the smoke run is unchanged, the idle-worker restart included.
- **Real Bitwarden.** Bitwarden 2026.11.0 ran in a throwaway profile with no account, so nothing was unlocked. Its unlock popout URL was opened through `windows.create`, with the ShapeShell window maximized at 1920×998.
  - In the popout, `windows.getCurrent` and `tabs.getCurrent` answered with its own window, and both of its `windows.update(…, {width: 480})` calls landed on that window. The maximized window never changed size.
  - The worker's `windows.get` on the popout, which is its vault-timeout check, answered instead of throwing.
  - The popout was then closed through the worker's code path. `tabs.query({url})` found it in its window, and `windows.remove` closed it at once, with no `beforeunload` in the way. Bitwarden's worker answered the `tabs.onRemoved` with a query of its own.
  - `windows.update(0, {focused: true})` focused the Onshape window.
  - The popout logged no console errors or warnings.
- **Mutter can undo a resize sent while it is still mapping a window.** On the 0.3.0 code, the popout's `windows.update(<Onshape window>, {width: 450})` returned 450, but the 20 ms poll never saw that size. The worker's resize to 500 a second later stuck. With the fix, the popout's own resize to 450 left it at 400, while a later resize to 460 stuck. In the owner's recording Bitwarden sent two resizes and the window did shrink, so whether one sticks depends on timing. That is why the fixture checks which window an update lands on, not only the size.

- **The owner's real unlock, from source (2026-12-12).** The owner ran this branch with `npm start`, with the window maximized and the vault locked. They clicked Unlock account in the inline menu on the sign-in page and unlocked. The window stayed maximized, Bitwarden's window closed itself, and ShapeShell logged no refused resize.
- **That run logged six `Uncaught (in promise) Error: Attempting to use a disconnected port object` from Bitwarden's worker, all in the same millisecond. They are harmless.**
  - A probe reproduces them exactly: a page in a window from `windows.create` sends six messages over a port, `windows.remove` closes the window, and each of the worker's late replies raises this error.
  - The probe's worker did get `onDisconnect`, so ShapeShell had not lost track of the port.
  - They are Bitwarden's worker answering a page that has closed, most likely its unlock window, which 0.3.0 never closed.
  - With no account, closing the popout at any moment from 150 ms to 4 s after opening it logged none, through `windows.remove` or by closing the window.

- **The owner, in the installed Flatpak (2026-12-12).** A Flatpak built from the fix commit, still versioned 0.3.0, passed the same unlock test. The 0.3.1 release differs from it only in its version.

**Not verified:**

- a second Unlock account click reusing the open popout, which follows from `tabs.query({url})` finding it but was not observed;
- passkey popouts.

The owner's check is in [the brief](handoff-0.3.1.md#tests).

## Alarms and the lock screen (2026-12-27)

**Up to 0.3.1, Bitwarden's vault timeout did not run on time.** Electron 44.4.1 defines `chrome.alarms` and `chrome.idle`, takes the calls, and never fires `alarms.onAlarm` or `idle.onStateChanged`: not with the worker awake, asleep or restarted. Phase 0 recorded both as working, because the survey only looked at what was defined.

Bitwarden depends on both. It checks its timeout every 10 seconds, for the first minute of its worker's life from `setInterval` and after that only from alarms. It locks "on system lock" from `idle`. So an unlocked vault stayed unlocked until its worker happened to restart. Found while building [the tray](../CLAUDE.md#the-tray), which would have made it matter far more: the owner's condition for the tray was that it must not get around Bitwarden's timeout or Onshape's.

**What changed:**

- **`src/extensions/alarms.js` is `chrome.alarms`**, run by the main process: `create`, `get`, `getAll`, `clear`, `clearAll` and `onAlarm`, with Chrome's 30-second floor for installed extensions. Alarms are kept in memory, and extensions set theirs again at startup. The clock is read at least every 30 seconds, so an alarm that came due while the computer slept fires at most that late after it wakes.
- **`src/screen-lock.js` listens for Plasma's lock screen** and sends `idle.onStateChanged` with `locked` or `active`, never `idle`. It runs only while an extension with the `idle` permission is loaded.
- **Both events wake a sleeping worker and hold it open for 5 seconds.** A message does not keep a worker alive the way a Chrome event does.
- **The worker may be gone before those 5 seconds are over, or be stopping when an event is due.** Bitwarden restarts itself after every lock, to clear its memory. Electron then throws when ShapeShell lets go of the old worker (`ServiceWorkerMain is destroyed`), and when it tries to hold one that is stopping (`Unable to start service worker task`). The first is ignored, the second wakes a new worker, and the alarm clock sets its next time before it sends anything.

**Measured:**

- **Real Bitwarden (2026.11.2, no account, the window closed 6 seconds in).** Its timeout check ran every 10 seconds for all 81 seconds watched. Without the change it ran for the last time at 51 seconds.
- **The fixture.** `npm run smoke-tray` loads `vault-probe`, a stand-in vault with one 45-second alarm, so that its worker is asleep when the alarm comes due. With no window open the vault locks at 45.1 seconds, and it locks when the screen does. Without the change it was still open after 53 seconds and ignored the screen lock.
- **A real Plasma lock**, in a private KWin session, reached the listener as `locked`. The unlock was not seen there. In the Flatpak the listener hears both, through `--talk-name=org.freedesktop.ScreenSaver`, and nothing once that permission is taken away.

**The two errors were the owner's find (2026-12-27)**, trying the first build with their own vault and a 1-minute timeout. The vault did lock, and 5 seconds later came the first error box. An open one stops every timer in the main process, so Bitwarden's worker fell asleep behind it, and the next alarm raised the second, which also stopped the alarm clock. The tests had missed it because the stand-in vault did not restart itself. It does now, and `npm run smoke-tray` fails on any error in the main process.

**Real Bitwarden with a vault (2026-12-27).** Bitwarden 2026.11.2 signed in to an account made up in the test, whose servers were a handler for `https` in the test's own session. Each time it locked and restarted itself, with no error in the main process:

| How it locks | Result |
|---|---|
| 1-minute timeout, window closed | locked 59 seconds after the window closed; unlocked, it locked again |
| **On system lock** | locked at once; unlocked, it locked again |
| **Lock now** in its popup | locked at once, 20 times in a row |
| Popup left open past the timeout | stays unlocked, as Bitwarden means it to; once another window came forward the popup closed, and the vault locked within 10 seconds |

The code before the fix raised the first error after the 1-minute timeout and after every screen lock.

To build such a test again: `config`, `prelogin`, `connect/token` and `sync` are enough, with one security stamp in all of them. `sync` must also return the key id Bitwarden posts to `accounts/key-management/user-key-id`. Without it Bitwarden sets its key again without end, and one **Lock now** in about a hundred came to nothing.

**The owner's own vault** locks on its timeout without an error too, in the installed Flatpak with the fix (2026-12-27).

## Installing without a browser

**Resolved 2026-09-24**, as recommended below: signed store builds track the newest release,
unpacked builds stay pinned. Implemented in phase 4; the reasoning is kept as the record.

Originally deferred to a later release; raised 2026-09-20 when the owner found they had no way to obtain
a `.crx` at all, having no Chrome installed. Today the only route is `curl` against Google's
update endpoint, which is what `scripts/ext-survey.sh` does — a developer step, not a feature.
Requiring users to install Chrome in order to de-Chrome their Onshape session is absurd.

**The app does not need a URL from the user.** The allowlist already names every installable
extension and pins its bytes, so ShapeShell knows the ids. The menu can simply offer what is
on the list and fetch it:

```
https://clients2.google.com/service/update2/crx?response=redirect
  &prodversion=<chromium version>&acceptformat=crx3&x=id%3D<id>%26uc
```

A pasted Web Store URL would be a second way in (take the 32-character id out of the path),
but it is the weaker entry point: it invites users to paste a URL for something not on the
list, only to be refused.

**The download needs no trust of its own.** It feeds the existing pipeline unchanged, and the
allowlist check is the gate: a wrong, tampered or substituted file fails before anything is
unpacked. Fetching over the network is therefore a convenience, not a new trust decision.
Implementation notes: fetch with `net.request` in the **default** session, never
`persist:onshape`, so no Onshape cookies are attached; Bitwarden is 23MB, so it needs a size
ceiling and some progress feedback; Flatpak already has network access, so no new finish-args.

**The open problem is version skew**, and it is the reason this is not simply phase 4 work.
The store serves the *newest* build, while `crxSha256` pins one reviewed build, so the moment
Bitwarden ships an update the download stops matching and every user is stuck until ShapeShell
cuts a release. Keeping a hard pin and a live download together is not workable.

The way out is to treat signed and unsigned extensions differently, because they offer
different evidence:

- **A store CRX is signed.** Verifying the signature against the allowlisted id proves the
  publisher who owns that id produced this file — the same guarantee Chrome itself gives. Pair
  that with `minVersion` and the manifest policy check, and a fresh build can be accepted
  without a byte pin. What is lost is "a human looked at these exact bytes"; what is kept is
  authorship, a version floor, and a permission ceiling that a surprising update would trip.
- **An unpacked folder is not signed.** Drawing Comfort has no key and no id, so its tree hash
  is the only evidence there is. It stays pinned, with no live-download path.

That split is the recommendation, but it is a real loosening of the current model and should
be decided deliberately rather than slipped in with the download button.

## Decisions

- **The Onshape extensions ship without their authors' acknowledgment, listed but not installed by default (2026-10-31).** On 2026-09-26 the merge was held for the authors of Drawing Comfort and Rally for Onshape to acknowledge being on the list. Neither had replied by 2026-10-31, and the owner decided to go ahead. Their licenses (0BSD, MIT) permit it, and ShapeShell downloads the authors' own builds rather than shipping copies. As with every listed extension, nothing is downloaded until the user presses Install. If an author objects later, [0.5.0](#050-removing-a-listed-extension-and-telling-the-user) is how a listing gets withdrawn.
  - *Superseded:* **Merging waits for the Onshape extensions' authors (2026-09-26).** The owner wanted each author's acknowledgment before the supported list reached `main` or a release.
- **An extension's id is left path-derived; the store key is not injected (2026-09-20).** Bitwarden's login, 2FA, unlock and autofill all work with an id derived from its install path, so nothing depends on the Web Store id at runtime. The installed path is fixed under the app's data directory, so the id is stable across launches and updates.
- **The supported list is the extension experience; anything else installs behind a warning (2026-09-24).** Supersedes the allowlist-only decision below. The two install menu items are replaced by **Manage Extensions…**, a separate window (as browsers do) listing supported extensions. Each row has a source link (Web Store or GitHub, opened in the default browser), install/update, pin and remove. Footer buttons install an unsupported `.crx` or unpacked folder after a "here be dragons" dialog: Cancel is the default, and confirm stays disabled until an "I understand" box is ticked. Once installed, an unsupported extension behaves like any other (pin, remove), with an "Unsupported" badge.
  - **Store extensions track the latest release.** This resolves the version skew in [Installing without a browser](#installing-without-a-browser): a store CRX is accepted on a valid signature for the listed id, a version floor, and a permission ceiling. A build that asks for more than the ceiling is refused and the installed version kept. There is no byte pin. Unpacked extensions (Drawing Comfort) stay pinned.
  - **Updates are manual.** Nothing installs automatically. ShapeShell checks once at launch (one cookieless request per store extension in the default session) and again when the window opens; an available update shows as a dot on the Manage Extensions menu item and in the window, nothing else.
  - **The first release lists only Bitwarden and Drawing Comfort.** Extending support should mostly mean editing the list, not the app. *Borne out 2026-09-26: Rally for Onshape was added with one list entry and no app changes.*
  - **Look:** system font, light/dark from the system, native window buttons, neutral grays and a fixed accent, so it fits GNOME without imposing Adwaita elsewhere. Approved mockup: https://claude.ai/artifact/58J2Jax1YdB8T3DJEjJFrT
- ~~**The allowlist ships with the app; there are no user-added entries (2026-09-19).**~~ Superseded 2026-09-24, above.
  Original text: Extensions arrive only through ShapeShell releases. We expect few users, and fewer still who need a particular extension, so the friction is acceptable. If demand grows, we can add user entries later behind deliberately discouraging warnings.

## Known bugs

- ~~**An extension the store does not know steals the next one's update**~~ FIXED 2026-09-26, found in the Flatpak run. For an unknown id the store answers with a self-closing `<app appid=".." status="error-unknownApplication"/>`, and `parseUpdateResponse` read it as an opening tag, taking everything up to the next app's `</app>`. Installed extensions are checked in directory order, so the test CRX (`cgapcgjk…`) took Rally's version and download URL. Its row showed a bogus update and a Web Store link to a page that does not exist, the menu's update dot lit, and Rally's real updates would have gone unnoticed. Any sideloaded or delisted store-signed extension would do the same. It was never exploitable: "update" re-queries that id alone, which returns nothing, and a CRX must prove the expected id anyway. The parser now matches both forms. The test fixture had guessed the unknown-app shape as `<app …><updatecheck status="noupdate"/></app>`, placed after the known app, which is why it passed; `npm run test-extensions` now uses the real response in the order that fails.
- ~~**Tray clicks are lost when the worker is asleep**~~ FIXED 2026-09-25. Suspected from Rally for Onshape's dead clicks — wrongly, as it turned out: Rally's manifest declares no background worker at all, so those clicks had nowhere to go, in Chrome as well. The bug was real regardless, and the fixture below proves it. For an extension with no popup, `click()` in `src/extensions/manager.js` sent `chrome.action.onClicked` only to an already-running service worker, and Chrome stops an idle MV3 worker after ~30s, so later clicks logged `no running worker to receive a click` and did nothing. Bitwarden hid it because it has a popup. `click()` now wakes the worker with `startWorkerForScope`, as `emitToExtension()` already did. The in-worker shim holds a click that arrives before any `onClicked` listener for up to 5s, and fetches the active tab through the retrying `invoke()`, since a just-woken worker can call before its IPC handler is attached. An extension with neither a popup nor a worker logs that a click does nothing. `npm run smoke-extensions` covers it: once the action probe's worker has stopped, a click must produce a title from a new worker instance.

## 0.5.0: removing a listed extension, and telling the user

Moved to 0.4.0 on 2026-12-12, when [the inline autofill menu](#the-inline-autofill-menu-2026-12-12) shipped first as 0.3.0, and to 0.5.0 on 2026-12-27, when the owner's move to Plasma shipped as 0.4.0. Nothing below has been built.

Chosen 2026-09-26 as the focus of the release after 0.2.0, prompted by asking the Drawing Comfort and Rally authors for their acknowledgment: if an author declines or later withdraws, ShapeShell needs a deliberate way to take an extension off users' machines. Neither had answered by 2026-10-31, when the owner decided to ship 0.2.0 without waiting (see [Decisions](#decisions)), so this is also how a later objection would be handled.

What happens today when an app update drops an entry from the list (`verifyInstalled` in `install.js`):

- The installed copy is not loaded at the next launch. The reason, "No longer on the supported list", appears only on its row in the Manage window.
- It is not converted to an unsupported extension, since the user never accepted that warning for it.
- Its files and its `chrome.storage` data stay on disk until the user presses Remove.
- **Nothing tells the user.** The tray icon just disappears.
- The only way to deliver a removal is an app release, because the list ships inside the app.

To decide:

- **Why it was removed matters.** An author's request, a security problem (which must stop it running at once), and an extension that Onshape changes have broken may each warrant different handling.
- **What becomes of the installed copy:** left disabled, removed with its data, or offered to keep as unsupported behind the usual warning.
- **How the user is told:** a notice at launch saying what was removed, why, and what they can do, rather than a silent disappearance.
- **Whether a removal needs to arrive faster than a release**, for example through a signed list fetched at launch. That would add a network dependency and a new thing to trust, so it needs a real reason.

## Open questions

- **Drawing Comfort's pin.** It is 0BSD and changes often ("V2 Experimental"). We pin a tree hash at a reviewed commit, or ask the author about a store listing with a stable `key`.
