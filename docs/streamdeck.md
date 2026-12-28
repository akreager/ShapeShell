# Stream Deck integration

**StreamController does this job. ShapeShell contributes two things: a stable `wm_class`, and a
window title that starts with the type of the open Onshape tab.**

The original plan (milestone 7) was a bespoke systemd `--user` daemon —
`python-elgato-streamdeck` reading the keys, `ydotool` emitting Onshape shortcuts, a udev
rule for non-root HID access, and a stretch goal of switching profiles on focus.
[StreamController](https://github.com/StreamController/StreamController) already does all
of it, on Wayland, and it is packaged. Writing the daemon would have duplicated a working
project to get a worse version of the stretch goal. Verified working end to end on
2026-09-22; the daemon plan is dropped.

The setup below is all on the user's side, recorded here because every step of it failed
silently the first time.

## What ShapeShell provides

| | |
|---|---|
| `wm_class` | `io.github.akreager.ShapeShell` |
| Window title | `<type> \| <document> \| <tab name> — ShapeShell`; up to 0.3.1 the constant `ShapeShell` |

`app.setDesktopName()` in `src/main.js` is the only thing that sets the Wayland `app_id`,
and Mutter copies `app_id` straight into `wm_class` for Wayland toplevels
(`xdg_toplevel_set_app_id` → `meta_window_set_wm_class`); KWin reports it as the window's
class too. The value is identical for the Flatpak and for `npm start`, so one page config
follows both.

**The title follows the open Onshape tab** (2026-12-27), as in
`Assembly Studio | Gearbox | Frame — ShapeShell`. `src/tab-type.js` makes it, since a
`BaseWindow` never takes its page's title itself. Outside a document, and on a tab such as a
PDF, there is no type. So keep `.*` as the title regex for a page that should cover all of
ShapeShell, and see [Pages per tab type](#pages-per-tab-type) for one page each.

## How StreamController matches

`src/backend/WindowGrabber/WindowGrabber.py`, `get_is_window_matching`:

```python
class_match = re.search(class_regex, window.wm_class, re.IGNORECASE)
title_match = re.search(title_regex, window.title, re.IGNORECASE)
return class_match and title_match
```

- Unanchored, case-insensitive **substring** search, not a full match.
- Both must match. A field left blank defaults to `.*`, so wm-class alone is a complete
  configuration.
- On a focus change it walks every page with auto-change enabled and takes the **first**
  match whose `decks` list contains that deck's serial. Pages are tried in order of file
  name, ignoring case, so a narrower page needs a name that sorts before the general one.

## Setup

**On KDE** (Plasma 6.8, StreamController 1.5.0-beta.16, 2026-12-27) steps 1 and 2 don't apply:
`kde` is a supported environment as it stands. It needs [`kdotool`](https://github.com/jinliu/kdotool)
installed on the host, which it asks five times a second for the active window.

### 1. The GNOME Shell extension

On GNOME this extension is the *only* source of window information — StreamController
calls its D-Bus interface and has no fallback. Install
[StreamController Integration](https://extensions.gnome.org/extension/6871/streamcontroller-integration/)
(`streamcontroller@core447.com`; declares Shell 45–50, verified on 50.1).

Installing through the Shell loads it live, which matters because a hand-installed
extension does not load under Wayland until you log out and back in:

```sh
gdbus call --session --dest org.gnome.Shell.Extensions \
  --object-path /org/gnome/Shell/Extensions \
  --method org.gnome.Shell.Extensions.InstallRemoteExtension \
  "streamcontroller@core447.com"
```

Accept the dialog. The call then returns
`GDBus.Error:org.freedesktop.DBus.Error.NoReply` — **this is cosmetic**, the activatable
service exits after installing. Check `gnome-extensions info streamcontroller@core447.com`
for `State: ACTIVE` rather than trusting the return.

> **Not `window-calls`.** `window-calls@domandoman.xyz` backs the separate
> `StreamController/GnomeWindowCalls` *plugin* (Move / Resize / Status actions). It
> exports `/org/gnome/Shell/Extensions/Windows` and does nothing for page switching, which
> needs `/org/gnome/Shell/Extensions/StreamController`. The repo names are nearly
> identical and it is an easy hour to lose.

### 2. The `ubuntu:gnome` blocker

StreamController tests `XDG_CURRENT_DESKTOP.lower() == "gnome"` with exact equality, and
Ubuntu sets `ubuntu:GNOME`. The session type `wayland` is not in `SUPPORTED_ENVS` either,
so `init_integration` returns early, `self.integration` stays `None`, and **no window
event is ever processed** — there is no user-visible symptom, only one line in the log.

```sh
flatpak override --user --env=XDG_CURRENT_DESKTOP=GNOME com.core447.StreamController
```

Dropping the `ubuntu:` prefix only affects GTK's portal and appearance lookups. The
override is harmless if upstream ever relaxes the comparison.

### 3. The page

`~/.var/app/com.core447.StreamController/data/pages/<Page>.json`:

```json
"auto-change": {
  "enable": true,
  "decks": ["<your deck serial>"],
  "wm-class": "io.github.akreager.ShapeShell",
  "title": ".*"
}
```

The serial is the filename under `data/settings/decks/`. Edit the file with
StreamController stopped, or set it in the UI and then **re-select the deck in the Decks
list** — a regex edit does not take effect until you do
([issue #426](https://github.com/StreamController/StreamController/issues/426)).

Restart StreamController afterward so it re-runs `init_integration`.

## Verifying

```sh
# 1. The grabber initialized. Log: ~/.var/app/com.core447.StreamController/data/logs/logs.log
grep "window grabber" logs.log
#   want: Initializing window grabber for environment: gnome under server: wayland
#   bad:  Unsupported environment: ubuntu:gnome with server: wayland

# 2. The extension sees ShapeShell.
gdbus call --session --dest org.gnome.Shell \
  --object-path /org/gnome/Shell/Extensions/StreamController \
  --method org.gnome.Shell.Extensions.StreamController.GetAllWindows
#   want: {"wm_class":"io.github.akreager.ShapeShell","title":"… — ShapeShell"}

# 3. The page switches. Focus ShapeShell, then read the log.
#   want: Auto changing page: .../pages/<Page>.json on deck <serial>
#         DBus API [<serial>]: ActivePageName changed to '<Page>'
```

To drive step 3 without touching the mouse, `window-calls` (if installed) can raise the
window: take the `id` from its `List` method and call `Activate`.

## Gotchas

- **Check `flatpak override --show` only after `source scripts/env-repair.sh`.** From a VS
  Code snap terminal the leaked `XDG_DATA_HOME` sends `flatpak` to the snap's private
  directory, where it reports a confident, wrong, empty result. Same trap as in the
  packaging notes.
- **It does not switch back.** `stay-on-page` defaults to true, so leaving ShapeShell
  leaves the deck on the ShapeShell page. Turn it off to return to the last page loaded by
  hand — that is the closest equivalent to the Windows software's revert-to-default.
- **An empty page still "works".** A page with no `keys` block switches correctly and
  blanks the deck, which looks like a failure.

## Pages per tab type

*Built 2026-12-27.* A deck page each for Part Studios, Assemblies, Variable Studios and
Drawings, chosen by the type at the front of the window title. Give each page ShapeShell's
wm-class and one of these title rules:

| Page for | Title rule |
|---|---|
| Part Studios | `^Part Studio` |
| Assemblies | `^Assembly Studio` |
| Variable Studios | `^Variable Studio` |
| Drawings | `^Drawing` |

The title also knows `Feature Studio` and `Material Library`. The `^` ties the rule to the
front, where the type is: without it, `Drawing` would also match a Part Studio called
"Drawing board". Tick the deck on every page, and turn `stay-on-page` off so that the deck
goes back to the last page chosen by hand when no rule fits. On KDE this needs a
StreamController with pull request 669; see [below](#what-streamcontroller-needs).

### How ShapeShell knows the type

The owner recorded a session that switched between the types in a real document, with a one-off
recorder that kept page structure and replaced every name and id.

**What tells the types apart.** Only one thing did so for every type, and it does not depend
on what the tab is called: the tab's icon name in Onshape's tab bar.

```html
<tab-list-item class="os-tab-bar-tab active" data-id="<element id>" data-icon-src="partstudio">
```

| Tab | `data-icon-src` |
|---|---|
| Part Studio | `partstudio` |
| Assembly | `assembly` |
| Variable Studio | `variable-studio-element` |
| Drawing | `drawing` |
| Feature Studio | `feature-studio-element` |
| Material library | `material-library-element` |

- `src/tab-type.js` finds the tab by the element id in the address, not by `active`: inside a
  folder of tabs, the folder counts as active too. The bar lists one folder at a time.
- On a switch the title changes first, then the address, within 10 ms. ShapeShell keeps its old
  title until it has the new tab's type, usually about 0.1 to 0.2 s after the click, so a deck
  goes straight from one page to the next. It waits a second at most.
- When a document first opens the tab bar takes a few seconds, so the title starts without a type.
- The page title is `<document> | <tab name>`. It holds "Assembly" or "Drawing" only as long as
  the tab keeps the name Onshape gave it.
- The address has the same form for every type (`/documents/…/w/…/e/…`), and opening a Variable
  or Feature Studio sent no request that other tabs don't also send, so neither helps.
- Onshape can rename that attribute at any time. The title would then just carry no type.

`npm run smoke-title` covers this with a stand-in for Onshape's pages.

### What StreamController needs

On KDE the released version (1.5.0-beta.16) re-checks its pages only when a *different window*
becomes active (`WatchForActiveWindowChange` compares window ids), so a new title in the same
window goes unnoticed. [Pull request 669](https://github.com/StreamController/StreamController/pull/669)
fixes that: a KWin script reports every new title of the front window. It is still open (2026-12-27), but the
owner's fork has it, in `plasma-fixes` and `layout-scaling`. Packaged as a Flatpak and installed
with `--user` it runs in place of a released one installed system-wide, with the same pages.

Measured off-screen on 2026-12-27 with ShapeShell's own window, a simulated deck and a page per
type. Only the title changed; the window kept the focus throughout:

| StreamController | Deck page after a new title |
|---|---|
| The fork (`plasma-fixes`, f0ee2c0) | follows in 21 to 24 ms, 7 of 7 |
| 1.5.0-beta.16 | stays, 0 of 7; follows once another window has been in front |
| 1.5.0-beta.16, told by a call to its D-Bus method `NotifyForegroundWindow` | follows, 3 of 3 |

With both packaged (ShapeShell's Flatpak and the fork's), clicking tabs of a public Onshape
document put the right page on the simulated deck 0.16 to 0.29 s after the click. The owner then
tried it on the real Stream Deck, with their fork: every page came up as it should when changing
between tab types (2026-12-27).

**Not done:** ShapeShell could call `NotifyForegroundWindow` itself. That works with the released
version, but the Flatpak needs `--talk-name=com.core447.StreamController`, ShapeShell would have to
know about StreamController, and the call is redundant once 669 is released.
