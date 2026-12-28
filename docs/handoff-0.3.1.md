# 0.3.1 handoff: Bitwarden's popout resizes the ShapeShell window

**Status (2026-12-12):** built on `fix/bitwarden-popout-window`, as proposed below, and tested with a fixture and with real Bitwarden in a profile with no account. The owner unlocked for real on 2026-12-12, from source and in an installed Flatpak built from the fix: the window stayed maximized and the popout closed itself. Released as 0.3.1 on 2026-12-13 (GitHub's date). What was built, what was decided where this brief left a choice, and the measurements are in [the extensions plan](extensions-plan.md#extension-windows-031-2026-12-12). The rest of this file is the brief as it was written, for the session that built 0.3.1. Read [CLAUDE.md](../CLAUDE.md) and [the inline-menu section of the extensions plan](extensions-plan.md#the-inline-autofill-menu-2026-12-12) first. After 0.3.1, [0.4.0](extensions-plan.md#050-removing-a-listed-extension-and-telling-the-user) is still extension removal (since moved to 0.5.0).

## What the owner saw

The owner found this in the installed 0.3.0 Flatpak on the day 0.3.0 shipped. The vault was locked, and the owner clicked to sign in on Onshape's sign-in page. Bitwarden then opened its unlock popout (`singleActionPopout=auth_unlockExtension`), which comes from `openUnlockPopout`. That is what both the inline menu's **Unlock account** button and Bitwarden's notification bar call; neither the screenshot nor the recording shows which one was clicked. Three things went wrong:

1. Bitwarden opened in a separate window, as it does in Chrome. But the main ShapeShell window, which was maximized, shrank to **480 px wide at full height**.
2. After the owner unlocked, the Bitwarden window **stayed open** and had to be closed by hand. In Chrome it closes itself and focuses the page again.
3. `src/window-state.js` saves bounds on resize. Quitting while the window is narrow makes it **reopen narrow**.

This is not new in 0.3.0. Every Bitwarden popout goes through the same code: the unlock prompt, the "pop out" button in its toolbar popup, and the passkey prompts. The inline menu just made the unlock popout the common path.

## The recording

**Setup.** A scratch harness ran the real `src/main.js` window in a throwaway profile, with a copy of the owner's Bitwarden data and the real Onshape sign-in page. It logged three things:

- every `tabs.*` and `windows.*` call, with its caller and result;
- every window's bounds, polled every 250 ms;
- extension navigations.

It recorded no screenshots and no storage values. The owner clicked Unlock account, unlocked, signed in, and closed the window.

**Timeline.** Times are seconds from launch. Routine tab lookups are left out, and the email is redacted.

| t (s) | caller | call → result |
|---|---|---|
| 12.05 | worker | `tabs.query({windowType:'popup'})` → `[]` (Bitwarden looks for an old unlock popout to close) |
| 12.07 | worker | `windows.getCurrent({populate:true})` → main window, id 1, 1440×900 |
| 12.09 | worker | `tabs.query({url:'chrome-extension://…/popup/index.html*'})` → `[]` |
| 12.11 | worker | `windows.create({type:'popup', width:480, height:630, left:null, top:null, url:'…/popup/index.html?uilocation=popout&singleActionPopout=auth_unlockExtension'})` → id 2 |
| 12.48 | popout | `tabs.getCurrent()` → `undefined` |
| 12.51 | popout | `windows.getCurrent()` → **id 1, the main window** |
| 12.51 | popout | `windows.update(1, {width:480})`, then again at 12.61 |
| 12.69 | — | main window **1440×900 → 480×900** |
| 21.07 | worker | `windows.get(2, {populate:true})` → **throws** "No window with id: 2" (again at 31.07 and 41.07, every 10 s) |
| 23.34 | popout | unlocked, routes to `#/tabs/vault` |
| 23.57 | worker | `tabs.query({url:'…/popup/index.html*'})` → `[]` (Bitwarden's `closeUnlockPopout`, which finds nothing to close) |
| 23.66 | worker | `windows.update(0, {focused:true})` → **throws** "No window with id: 0" |
| 23.67 | worker | `tabs.update(2, {active:true})` → ok |
| 31.80–34.11 | — | email and password filled, sign-in reaches the 2FA page |
| 41.78 | — | the owner closes the Bitwarden window by hand |

## Causes

The source references come from Bitwarden 2026.11.0's source maps (`background.js.map`, `popup/main.js.map`).

1. **`windows.getCurrent` from a popout returns the main window.** `callerWindow()` in `src/extensions/api-host.js` knows toolbar popups only, so a page in a window that `windows.create` opened falls back to the focused Onshape window.
   - Bitwarden's `PopupSizeService.setStyle` (`popup-size.service.ts`) sets the width of "its" window in a popout: `windows.update(getCurrent().id, {width})`.
   - Our `windowsUpdate` then calls `setBounds` on whatever window id it is given, the Onshape window included.

2. **Windows opened for an extension are invisible to the rest of the API.** `getContexts()` already reports them, as `TAB` contexts with their `windowId`. Nothing else does:
   - `tabs.query` lists Onshape tabs only, and returns `[]` for any `windowType` other than `normal`. So `closeUnlockPopout` (`auth-popout-window.ts`, `closeSingleActionPopout` in `browser-popup-utils.ts`) never finds the popout, and it never closes. The same lookups decide whether to reuse an open popout (`isSingleActionPopoutOpen`), so a second click probably opens a second popout. That part is predicted from the code, not observed.
   - `windows.get` throws for them. Bitwarden's vault-timeout check, `isAnyViewFocused` in `browser-api.ts`, reads `getContexts`, sees the popout as a `TAB` with `windowId: 2`, and calls `windows.get(2)`. That throws every 10 s while the popout is open, so the check fails rather than answering.
   - `tabs.getCurrent` returns `undefined` in them. Chrome returns the window's tab.

3. **Electron's `sender.tab.windowId` is always `0`.** Measured 2026-12-12 with a content script on a ShapeShell content view: `sender.tab = {id: 2, windowId: 0, …}`, while the window's id is 1. Electron fills `sender.tab` itself, so our `tabs.*` handlers never see it.
   - After unlocking, Bitwarden focuses `senderTab.windowId`, in `runtime.background.ts` `processMessage` (`unlocked`). That gives `windows.update(0)`, which throws.
   - `fido2.background.ts` does the same with `focusWindow(tab.windowId)`.
   - The same `0` is passed to `openPopout` as `senderWindowId`. It is falsy, so Bitwarden falls back to `windows.getCurrent()` and gets the right window by luck.

4. **Our window objects carry `x`/`y`, not Chrome's `left`/`top`.** `windowOf()` spreads `getBounds()` into the result, and so does the return value of `windowsCreate`. Bitwarden reads `senderWindow.left + senderWindow.width - …`, gets `NaN`, and that crosses IPC as `null`.
   - This is harmless today, because `windowsCreate` ignores position.
   - It also skips Bitwarden's own Wayland rule, which is to leave position alone when a window reports `left === 0 && top === 0`.

## Proposed fix

All of it is in `src/extensions/api-host.js`, plus fixture and test work.

1. **Make an extension window a real Chrome window:** `type: 'popup'` with one tab. The tab id is its webContents id, `windowId` is the window id, `index` is 0 and `active` is true.
   - `callerWindow(senderId)` resolves a sender inside an extension window to that window. That fixes `windows.getCurrent`, and with it the resize.
   - `tabs.getCurrent` returns that window's tab.
   - `tabs.query` appends extension-window tabs **after** the Onshape tabs. Bitwarden's worker often takes `[0]` from `tabs.query({active:true})`, so the order matters.
   - `tabs.query` honors `windowType` (`normal` / `popup`), `windowId`, `url` and `currentWindow` for them.
   - `windows.get`, `windows.getAll` (with `windowTypes`) and `tabs.get` know them.

2. **Never let an extension move, resize or change the state of an Onshape window.** In `windowsUpdate`, a window from `liveWindows()` takes only `focused: true`; geometry and `state` are ignored, logged once. Extension windows keep full `windows.update`. Chrome would allow it, but nothing an extension does to the ShapeShell window is wanted, and the result is saved across launches. `windows.remove` already refuses Onshape windows on the same grounds.

3. **Handle `windowId: 0`.** Two ways:
   - **(a) Recommended:** treat `0` in `windows.get` and `windows.update` as the caller's current window, i.e. `callerWindow()`, which is the focused Onshape window for the worker. It is exact with one ShapeShell window. With several, it focuses the most recently focused one, which is very likely the one the user just used.
   - **(b)** Rewrite `sender.tab.windowId` in the worker preload's `runtime.onMessage` and `onConnect` wrappers, from a tab-to-window map the main process keeps current. It is right with any number of windows, but it adds more code and another message into workers (keep them small; see CLAUDE.md).

   Window ids come from Electron's `BaseWindow`, starting at 1, so `0` never names a real window.

4. **Report `left`/`top`** in `windowOf` and the `windowsCreate` result, and stop leaking `x`/`y`. `windowsCreate` should keep ignoring position: Wayland gives clients no say in window placement.

**Decide while building: `tabs.query({active:true, currentWindow:true})` called from inside a popout.** *Decided: Chrome's answer, the popout's own tab. Bitwarden's source shows a popped-out vault ignores the current tab; see [the plan](extensions-plan.md#extension-windows-031-2026-12-12).*
- Today it returns the Onshape tab. In the recording, the unlocked popout used it at 23.45 for its vault view, so the popout showed Onshape's logins.
- Chrome would return the popout's own tab, which agrees with fix 1's `windows.getCurrent`.
- Chrome's answer is the consistent one. Before settling, check what Bitwarden's popped-out vault shows with it: the toolbar popup's pop-out button is the case that stays open.

## Tests

**`npm run smoke-extensions`.** Add a popout case, either to `scripts/fixtures/api-probe/` or as a new fixture. The worker opens `windows.create({type:'popup', url:'popout.html?probe=1', width:400})`. The popout page, as it loads, records `windows.getCurrent().id` and `tabs.getCurrent()`, then calls `windows.update(<that id>, {width: 450})`, as Bitwarden does.

The checks:
- The Onshape window's bounds are unchanged.
- The popout's `windows.getCurrent().id` equals the created id, and `tabs.getCurrent()` is its tab.
- From the worker:
  - `tabs.query({url:'…/popout.html*'})` and `tabs.query({windowType:'popup'})` find it, with the right `windowId`;
  - `windows.get(id)` works;
  - `windows.remove(windowId)` closes it.
- `windows.update(<shell id>, {width: 500})` leaves the shell's bounds alone, while `{focused: true}` still works.
- `windows.update(0, {focused: true})` does not throw.
- Every window object has `left` and `top`, and no `x` or `y`.

The control is the 0.3.0 code: the shell's width changes, `getCurrent` returns the shell's id, and the queries find nothing. Show that the new checks fail there.

**With real Bitwarden, in the recorder.** The harness was `record.js` in a scratch directory. Rebuild it from the setup described under [The recording](#the-recording); the timeline is the "before". The expected "after":
- no main-window bounds change;
- `windows.getCurrent` from the popout returns its own id;
- after unlocking, `tabs.query({url:…})` finds the popout, the popout closes itself, and the Onshape window is focused;
- no "No window with id" errors in the worker;
- a second Unlock account click focuses the open popout instead of opening another.

**The owner**, in the installed 0.3.1 Flatpak: maximize, lock the vault, click Unlock account in the inline menu, unlock. The window should stay maximized, and Bitwarden's window should close itself.

## Release

Run `npm version patch --no-git-tag-version`, write `docs/releases/v0.3.1.md`, update the Flatpak file name in `README.md`, then `npm run release`.

The notes should say:
- Bitwarden's unlock window no longer shrinks ShapeShell, and closes after unlocking.
- Anyone whose window was saved narrow restores it by maximizing once.
