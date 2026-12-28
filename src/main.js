'use strict';

const { app, BaseWindow, WebContentsView, Menu, Tray, dialog, session, shell, ipcMain, nativeImage, nativeTheme } = require('electron');
const path = require('node:path');
const desktop = require('./desktop');
const layouts = require('./layouts');
const screenLock = require('./screen-lock');
const windowState = require('./window-state');
const bridge = require('./bridge');
const extensions = require('./extensions/manager');
const { ExtensionPopup } = require('./extensions/popup');
const { SpaceMousePanel, registerSpaceMouseIpc } = require('./spacemouse-panel');
const tabType = require('./tab-type');

// ---------------------------------------------------------------------------
// Chromium switches: NONE, except the one src/desktop.js sets on Plasma.
//
// Measured on the target machine (Ubuntu 26.04 Wayland, GTX 1660, NVIDIA 595.84,
// Electron 44.4.1): with zero switches Electron selects native Wayland and reports
// webgl=enabled, gpu_compositing=enabled, renderer "ANGLE (NVIDIA Corporation,
// NVIDIA GeForce GTX 1660/PCIe/SSE2, OpenGL ES 3.2)", 59.9 fps median.
//
// Do NOT add any of these — each was measured here:
//   --use-gl=desktop | --use-gl=egl | --use-angle=gles  -> kill WebGL outright
//                                                          (getContext returns null)
//   --ignore-gpu-blocklist | --disable-software-rasterizer -> exact no-ops
//   --enable-features=UseOzonePlatform,WaylandWindowDecorations -> long since default
//   --disable-gpu-sandbox | --in-process-gpu -> work, but drop a security boundary
//                                               and GPU crash isolation respectively
//   --no-sandbox -> never
//
// app.commandLine.appendSwitch() CANNOT set ozone-platform: the platform is chosen
// before this script is evaluated. Pass it on argv (see scripts/run.sh) or set
// XDG_SESSION_TYPE. ELECTRON_OZONE_PLATFORM_HINT was removed in Electron 38.
// ---------------------------------------------------------------------------

// The ONLY thing that sets the Wayland app_id (app.setName and --class are ignored under
// Ozone/Wayland). Must match the .desktop filename and StartupWMClass; it is also what
// window-matching tools (e.g. Stream Deck profile switchers) key on.
app.setDesktopName('io.github.akreager.ShapeShell.desktop');

const START_URL = 'https://cad.onshape.com';
const DOCUMENTS_URL = 'https://cad.onshape.com/documents';
const PARTITION = 'persist:onshape';
const { TOOLBAR_HEIGHT } = layouts;
const ICON = path.join(__dirname, '..', 'build', 'icons', '64x64.png');
const WINDOW_BG = '#1e1e1e';
const TOOLBAR_BG = '#252526';

// GNOME/libadwaita rounds windows at 15px, but Chromium declares an opaque region that
// carves out exactly 8x8 at each corner and Mutter paints declared-opaque areas with
// blending disabled — a larger arc renders as black wedges. 8px is also plain GTK4's
// own window.csd radius, so it reads as native.
//
// Where the desktop frames the window it rounds the corners too, and ours stay square.
const CORNER_RADIUS = desktop.drawsTitleBars ? 0 : 8;
const POPUP_RADIUS = desktop.drawsTitleBars ? 5 : 8;

// The window's title bar. Plasma draws its own, with the user's buttons, colours and title
// bar actions, for any window that does not opt out. Elsewhere the toolbar is the title bar,
// with native window buttons drawn over it by the browser process. Verified on GNOME: the
// overlay follows org.gnome.desktop.wm.preferences button-layout, including left-side
// layouts. hasShadow stays at its default true — the shadow's input region is a ~10px ring
// outside the window geometry, and that ring is the frameless resize grab area.
function titleBarOptions(color, symbolColor) {
  if (desktop.drawsTitleBars) return {};
  return { titleBarStyle: 'hidden', titleBarOverlay: { color, symbolColor, height: TOOLBAR_HEIGHT } };
}

// A transparent ROOT view is what actually lets the child views' rounded corners show through
// to the desktop. `transparent: true` on the window would also work but costs the drop
// shadow, the resize grab ring, and the native window buttons.
const ROOT_BG = desktop.drawsTitleBars ? WINDOW_BG : '#00000000';

// Onshape's client classifier reads Electron's default UA as Chrome, which is supported.
// So no userAgentFallback override. Constraint: productName must never contain the
// substrings 'edge', 'chromium' or 'opr'.

// keyboardLock is deliberately NOT granted: Mutter supports shortcut inhibition, so it
// would let the page swallow compositor shortcuts like Alt+F4.
const ALLOWED_PERMISSIONS = new Set([
  'clipboard-read',
  'clipboard-sanitized-write',
  'fullscreen',
  'pointerLock',
]);

// Every open Onshape window, the one used last at the end: the tray icon works on that one.
const shells = new Set();
const lastUsed = () => [...shells].at(-1);

function isOnshapeOrigin(urlString) {
  try {
    const { protocol, hostname } = new URL(urlString);
    return protocol === 'https:' && (hostname === 'onshape.com' || hostname.endsWith('.onshape.com'));
  } catch {
    return false;
  }
}

function applyPermissionPolicy(ses) {
  const decide = (permission, origin) =>
    ALLOWED_PERMISSIONS.has(permission) && isOnshapeOrigin(origin);

  // Permission *checks* are passive queries the page and Chromium poll continuously, so
  // logging each one floods the console and buries real events. Log each distinct
  // permission+origin+outcome once. Requests are rare and user-visible, so log them all.
  const seenChecks = new Set();

  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const origin = details?.requestingUrl || contents.getURL();
    const allowed = decide(permission, origin);
    console.log(`[permission request] ${allowed ? 'allow' : 'deny'} ${permission} <- ${origin}`);
    callback(allowed);
  });

  ses.setPermissionCheckHandler((contents, permission, requestingOrigin) => {
    const origin = requestingOrigin || contents?.getURL() || '(pre-navigation)';
    const allowed = decide(permission, origin);
    const key = `${permission}|${origin}|${allowed}`;
    if (!seenChecks.has(key)) {
      seenChecks.add(key);
      console.log(`[permission check] ${allowed ? 'allow' : 'deny'} ${permission} <- ${origin}`);
    }
    return allowed;
  });
}

// Electron titles a download's save dialog with its URL, which for an Onshape export is an
// unreadable blob: address. Title it as a browser would; the dialog still asks where to save.
function titleSaveDialogs(ses) {
  ses.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({ title: 'Save File' });
  });
}

// A BaseWindow leaves its views' pages running when it closes (measured on 44.4.1). In the
// tray that would keep an Onshape page, and with it the Onshape session, alive unseen.
function closePages(pages) {
  for (const page of pages) if (!page.isDestroyed()) page.close();
}

// `adoptedContents` is set when Chromium hands us a child window's webContents via the
// setWindowOpenHandler 'createWindow' path — it must be adopted exactly, not recreated.
function createShellWindow({ adoptedContents = null, url = START_URL, persistBounds = false } = {}) {
  // Child windows take the remembered main-window size (but not its position, so the
  // compositor cascades them) rather than Chromium's small window.open defaults.
  const remembered = windowState.load();
  const saved = persistBounds
    ? remembered
    : { width: remembered.width, height: remembered.height, maximized: false };

  const win = new BaseWindow({
    width: saved.width,
    height: saved.height,
    ...(Number.isFinite(saved.x) ? { x: saved.x, y: saved.y } : {}),
    backgroundColor: WINDOW_BG,
    show: false,
    ...titleBarOptions(TOOLBAR_BG, '#d4d4d4'),
  });
  win.contentView.setBackgroundColor(ROOT_BG);

  const chromeUi = {
    preload: path.join(__dirname, 'chrome', 'preload.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  };

  // The toolbar, which can also stand at the side, and the menu that opens from it. With the
  // menu in the tray icon the window has neither, and the page is all there is.
  const layoutName = layouts.current();
  const hasBar = layoutName !== 'tray';
  const chromeView = hasBar ? new WebContentsView({ webPreferences: chromeUi }) : null;
  const popoverView = hasBar ? new WebContentsView({ webPreferences: chromeUi }) : null;
  if (hasBar) {
    chromeView.setBackgroundColor(desktop.colors()?.header ?? TOOLBAR_BG);
    popoverView.setBackgroundColor('#00000000');
    popoverView.setVisible(false);
    desktop.dress(chromeView.webContents);
    desktop.dress(popoverView.webContents);
  }

  const contentView = adoptedContents
    ? new WebContentsView({ webContents: adoptedContents })
    : new WebContentsView({
        webPreferences: {
          partition: PARTITION,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          // No preload: the remote page gets no bridge into the app. Onshape no longer
          // sniffs navigator.platform, so no spoof is needed either.
        },
      });
  contentView.setBackgroundColor(WINDOW_BG);

  // The action popup creates and destroys its own view on top of everything else.
  const extPopup = new ExtensionPopup({
    win,
    contentView,
    chromeView,
    partition: PARTITION,
    cornerRadius: POPUP_RADIUS,
    onClosed: () => { if (!contentView.webContents.isDestroyed()) contentView.webContents.focus(); },
  });

  const mousePanel = new SpaceMousePanel({ win, contentView, below: popoverView, cornerRadius: POPUP_RADIUS });

  // Z-order is load-bearing. The toolbar sits BELOW the content view and extends
  // 2*radius past the seam, so the content view's (unavoidably uniform) rounded TOP
  // corners reveal toolbar colour rather than see-through notches. The popover is on
  // top of both because it must overlay Onshape.
  for (const view of [chromeView, contentView, popoverView]) if (view) win.contentView.addChildView(view);

  // WebContentsView does not auto-resize; bounds must be set on every layout change.
  // 'bounds-changed' fires after the view tree is laid out and always carries fresh
  // values, whereas win.on('resize') can fire stale on Wayland — keep it as a backstop.
  let lastW = -1;
  let lastH = -1;
  const layout = () => {
    const { width: w, height: h } = win.contentView.getBounds();
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    const page = layouts.pageArea({ width: w, height: h });
    contentView.setBounds(page);
    chromeView?.setBounds(layoutName === 'sidebar'
      ? { x: 0, y: 0, width: page.x, height: h }
      : { x: 0, y: 0, width: w, height: page.y + 2 * CORNER_RADIUS });
    popoverView?.setBounds({ x: 0, y: 0, width: w, height: h });
    extPopup.layout();
    mousePanel.layout();
  };
  win.contentView.on('bounds-changed', layout);
  win.on('resize', layout);

  // Native windows square their corners when maximized or tiled; mirror that.
  const applyCorners = () => {
    const r = win.isMaximized() || win.isFullScreen() ? 0 : CORNER_RADIUS;
    chromeView?.setBorderRadius(r);
    contentView.setBorderRadius(r);
  };
  applyCorners();
  for (const e of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) {
    win.on(e, applyCorners);
  }

  const contents = contentView.webContents;

  let title = '';
  const pushState = () => {
    if (win.isDestroyed() || contents.isDestroyed()) return;
    // A BaseWindow does not follow its page's title. The desktop shows this one: in Plasma's
    // title bar and task switcher, and to StreamController, which can match pages on it.
    win.setTitle(title ? `${title} — ShapeShell` : 'ShapeShell');
    refreshTray();
    if (!chromeView || chromeView.webContents.isDestroyed()) return;
    chromeView.webContents.send('shell:state', {
      title,
      // Under a title bar KWin draws, the toolbar fades with it when the window loses focus.
      active: win.isFocused(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
    });
  };
  win.on('focus', () => {
    shells.delete(shellRef);
    shells.add(shellRef); // now the last one used
    pushState();
    desktop.refresh();
  });
  win.on('blur', pushState);

  tabType.follow(contents, (name) => { title = name; pushState(); });
  contents.on('did-navigate', pushState);
  contents.on('did-navigate-in-page', pushState);
  contents.on('did-fail-load', (_e, code, desc, url) => console.error(`[did-fail-load] ${code} ${desc} ${url}`));
  contents.on('render-process-gone', (_e, details) => console.error('[render-process-gone]', details));
  contents.on('unresponsive', () => console.error('[unresponsive]'));

  contents.setWindowOpenHandler(({ url: target, disposition }) => {
    if (isOnshapeOrigin(target) || disposition === 'new-window' || disposition === 'other') {
      return { action: 'allow', outlivesOpener: false, createWindow: (options) => {
        // Middle-click / Ctrl-click arrive as disposition 'background-tab', for which
        // Chromium defers tab creation and passes NO webContents. Without `url: target`
        // the fresh view would fall back to START_URL and land on the documents page
        // instead of the link that was clicked.
        const child = createShellWindow({
          adoptedContents: options.webContents ?? null,
          url: target,
        });
        child.win.show();
        return child.contentView.webContents;
      } };
    }
    console.log(`[open-external] ${target}`);
    shell.openExternal(target);
    return { action: 'deny' };
  });

  // Log-only: Onshape SSO is top-level navigation, so blocking here would break sign-in.
  contents.on('will-navigate', (_event, target) => {
    if (!isOnshapeOrigin(target)) console.log(`[navigate offsite] ${target}`);
  });

  // Deliberately awkward chords, so every plain shortcut stays with Onshape.
  contents.on('before-input-event', (event, input) => {
    if (!input.control || !input.shift || !input.alt || input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    if (key === 'r') {
      event.preventDefault();
      contents.reload();
    } else if (key === 'i') {
      event.preventDefault();
      contents.toggleDevTools();
    } else if (key === 'q') {
      event.preventDefault();
      app.quit();
    }
  });

  const pushExtensions = () => {
    if (!chromeView || chromeView.webContents.isDestroyed()) return;
    chromeView.webContents.send('shell:extensions', extensions.listActions());
  };
  const stopWatchingExtensions = extensions.onChange(pushExtensions);

  const shellRef = { win, chromeView, contentView, popoverView, extPopup, mousePanel };
  // Extensions see this window as one window holding one tab: the Onshape content view.
  extensions.attachWindow(shellRef);
  shells.add(shellRef);

  if (persistBounds) {
    if (saved.maximized) win.maximize();
    windowState.track(win);
  }

  const pages = [chromeView, popoverView, contentView].filter(Boolean).map(v => v.webContents);
  win.on('closed', () => {
    stopWatchingExtensions();
    extensions.detachWindow(shellRef);
    extPopup.destroy();
    mousePanel.close();
    shells.delete(shellRef);
    closePages(pages);
    refreshTray();
    // The Manage window is an accessory: it goes when the last window does.
    if (shells.size === 0 && manage) manage.win.close();
  });

  const start = () => {
    layout();
    pushState();
    pushExtensions();
  };
  if (!hasBar) {
    start();
  } else {
    // BaseWindow has no 'ready-to-show' — that event exists only on BrowserWindow.
    chromeView.webContents.once('did-finish-load', start);
    chromeView.webContents.loadFile(path.join(__dirname, 'chrome', 'toolbar.html'), { query: { layout: layoutName } });
    popoverView.webContents.loadFile(path.join(__dirname, 'chrome', 'popover.html'));
  }
  if (!adoptedContents) contents.loadURL(url);

  return shellRef;
}

// ---------------------------------------------------------------------------
// Manage Extensions window
// ---------------------------------------------------------------------------

// A window of its own, as browsers do, so it has its own entry in the desktop's overview
// and window switcher. One at a time: opening it again raises the existing one.
let manage = null;

// The page follows the desktop's light/dark preference through prefers-color-scheme; the
// title strip behind the native window buttons is ours to colour, so it follows the same
// preference. The buttons themselves are still drawn natively, in the user's layout. Under
// Plasma's own title bar there is no strip, and the page takes the desktop's colours.
function manageColors() {
  const own = desktop.colors();
  if (own) return { bg: own.window, chrome: own.window, symbol: own.text };
  return nativeTheme.shouldUseDarkColors
    ? { bg: '#252526', chrome: '#1e1e1f', symbol: '#e4e4e4' }
    : { bg: '#f6f6f7', chrome: '#e9e9ec', symbol: '#1f1f22' };
}

function openManageWindow() {
  if (manage) {
    raise(manage.win);
    return manage;
  }

  const colors = manageColors();
  const win = new BaseWindow({
    width: 600,
    height: 440,
    minWidth: 440,
    minHeight: 280,
    title: 'Extensions',
    backgroundColor: colors.bg,
    show: false,
    ...titleBarOptions(colors.chrome, colors.symbol),
  });
  win.contentView.setBackgroundColor(ROOT_BG);

  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'chrome', 'manage-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  view.setBackgroundColor(colors.bg);
  desktop.dress(view.webContents);
  win.contentView.addChildView(view);

  const layout = () => {
    const { width, height } = win.contentView.getBounds();
    view.setBounds({ x: 0, y: 0, width, height });
  };
  win.contentView.on('bounds-changed', layout);
  win.on('resize', layout);

  const applyCorners = () => view.setBorderRadius(win.isMaximized() || win.isFullScreen() ? 0 : CORNER_RADIUS);
  applyCorners();
  for (const e of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(e, applyCorners);

  const retheme = () => {
    const c = manageColors();
    if (!desktop.drawsTitleBars) win.setTitleBarOverlay({ color: c.chrome, symbolColor: c.symbol, height: TOOLBAR_HEIGHT });
    win.setBackgroundColor(c.bg);
    view.setBackgroundColor(c.bg);
  };
  nativeTheme.on('updated', retheme);
  const stopRetheming = desktop.onChange(retheme);

  // Nothing in this page navigates. Source links go through manage:open-source, which looks
  // the URL up itself and hands it to the user's browser.
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', event => event.preventDefault());

  const push = () => {
    if (!view.webContents.isDestroyed()) view.webContents.send('manage:catalog', extensions.catalog());
  };
  const stopWatching = extensions.onCatalogChange(push);

  manage = { win, view };
  const page = view.webContents;
  win.on('closed', () => {
    closePages([page]);
    stopWatching();
    nativeTheme.off('updated', retheme);
    stopRetheming();
    manage = null;
  });

  view.webContents.once('did-finish-load', () => {
    layout();
    push();
    win.show();
    view.webContents.focus();
  });
  view.webContents.loadFile(path.join(__dirname, 'chrome', 'manage.html'), { query: { pins: layouts.pinsAppearIn() } });
  // Opening the window is the other moment an update check makes sense.
  extensions.checkForUpdates();
  return manage;
}

// Unsupported extensions only: supported ones are downloaded from their listed source.
// A packaged .crx and an unpacked folder need SEPARATE buttons, because on Linux and
// Windows one dialog cannot offer both: passing ['openFile','openDirectory'] together
// silently yields a folder-ONLY chooser, so the .crx is unselectable and "Open" returns
// whatever folder happened to be showing. That once looked like the allowlist rejecting a
// valid build. Keep these two paths apart.
function installDialogOptions(folder) {
  return folder ? {
    title: 'Install unsupported extension',
    message: 'Choose the folder that contains manifest.json',
    properties: ['openDirectory', 'dontAddToRecent'],
  } : {
    title: 'Install unsupported extension',
    message: 'Choose a .crx file',
    properties: ['openFile', 'dontAddToRecent'],
    filters: [{ name: 'Chrome extension', extensions: ['crx'] }, { name: 'All files', extensions: ['*'] }],
  };
}

// Every manage:* message must come from the Manage window's own top frame.
function fromManage(event) {
  return Boolean(manage)
    && event.sender === manage.view.webContents
    && event.senderFrame === manage.view.webContents.mainFrame;
}

function registerManageIpc() {
  ipcMain.handle('manage:catalog', event => (fromManage(event) ? extensions.catalog() : []));

  ipcMain.on('manage:install', (event, key) => {
    if (fromManage(event)) extensions.installSupported(key);
  });
  ipcMain.on('manage:cancel', (event, key) => {
    if (fromManage(event)) extensions.cancelInstall(key);
  });
  ipcMain.on('manage:pin', (event, key, pinned) => {
    if (fromManage(event)) extensions.setPinned(key, pinned === true);
  });
  ipcMain.on('manage:open-source', (event, key) => {
    if (!fromManage(event)) return;
    const url = extensions.sourceUrl(key);
    if (url && url.startsWith('https://')) shell.openExternal(url);
  });
  ipcMain.on('manage:close', (event) => {
    if (fromManage(event)) manage.win.close();
  });

  // A native confirmation, so it looks like the rest of the user's desktop.
  ipcMain.handle('manage:remove', async (event, key) => {
    if (!fromManage(event)) return false;
    const row = extensions.catalog().find(r => r.key === key && r.installedVersion);
    if (!row) return false;
    const { response } = await dialog.showMessageBox(manage.win, {
      type: 'question',
      buttons: ['Cancel', 'Remove'],
      defaultId: 0,
      cancelId: 0,
      message: `Remove ${row.name}?`,
      detail: row.supported
        ? 'You can install it again from this window.'
        : 'To use it again you will need its .crx file or folder.',
    });
    if (response !== 1) return false;
    extensions.uninstall(key);
    return true;
  });

  // The page has already shown the unsupported-extension warning and had it accepted.
  // In the Flatpak the chooser is the xdg-desktop-portal one, which is why the app needs no
  // home-directory access to install from a file.
  ipcMain.handle('manage:install-unsupported', async (event, folder) => {
    if (!fromManage(event)) return { cancelled: true };
    const { canceled, filePaths } = await dialog.showOpenDialog(manage.win, installDialogOptions(folder === true));
    if (canceled || filePaths.length === 0) return { cancelled: true };
    try {
      const result = await extensions.installFromPath(filePaths[0], { allowUnsupported: true });
      return { name: result.name, version: result.version, supported: result.supported };
    } catch (e) {
      const reasons = e instanceof extensions.RefusedError ? e.reasons.join('\n') : e.message;
      console.error('[extensions] install refused:', reasons);
      return { error: reasons };
    }
  });
}

// The window an IPC message belongs to: the one whose own toolbar or menu page sent it. From
// any other page or frame there is none.
function shellFor(event) {
  const sentBy = view => view && !view.webContents.isDestroyed() && view.webContents.mainFrame === event.senderFrame;
  return [...shells].find(s => sentBy(s.chromeView) || sentBy(s.popoverView));
}

// Clicking the toolbar takes keyboard focus away from the content view, and it is not
// returned automatically — without this, Onshape stops receiving keys after the first
// toolbar interaction.
function refocusContent(shellRef) {
  if (shellRef && !shellRef.contentView.webContents.isDestroyed()) {
    shellRef.contentView.webContents.focus();
  }
}

function closeMenu(shellRef) {
  shellRef.popoverView.setVisible(false);
  refocusContent(shellRef);
}

/** Does what a menu entry says, in the menu under the toolbar or the one of the tray icon. */
function act(shellRef, verb) {
  const contents = shellRef.contentView.webContents;
  switch (verb) {
    case 'back': contents.navigationHistory.goBack(); break;
    case 'forward': contents.navigationHistory.goForward(); break;
    case 'reload': contents.reload(); break;
    case 'home': contents.loadURL(DOCUMENTS_URL); break;
    case 'newWindow': createShellWindow().win.show(); break;
    case 'spaceMouse': shellRef.mousePanel.open(); break;
    // Neither refocuses Onshape: that would pull the focus back from the new window.
    case 'manageExtensions': openManageWindow(); return;
    case 'quit': app.quit(); return;
    default: return;
  }
  refocusContent(shellRef);
}

// An HTML popover rather than a native Menu: native menus on Linux are strictly vertical
// lists — `header`/`palette` row types are macOS-only — so the back/reload/forward icon
// row is not expressible natively. It also sidesteps native popup positioning entirely,
// which is where the cropped-in-fullscreen behaviour lives.
function registerIpc() {
  // `anchor` is where the clicked button wants what it opens: see layouts.place.
  ipcMain.on('shell:open-menu', (event, anchor) => {
    const shellRef = shellFor(event);
    if (!shellRef) return;
    const contents = shellRef.contentView.webContents;

    shellRef.extPopup.close();
    shellRef.popoverView.setVisible(true);
    shellRef.popoverView.webContents.focus();
    shellRef.popoverView.webContents.send('menu:open', {
      anchor,
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      updatesAvailable: extensions.updatesAvailable(),
      layouts: layouts.menu(),
    });
  });

  // A click on an extension's icon: open its popup, or fire chrome.action.onClicked when it
  // has none.
  ipcMain.on('shell:open-extension', (event, { id, anchor }) => {
    const shellRef = shellFor(event);
    if (!shellRef || typeof id !== 'string') return;
    shellRef.popoverView.setVisible(false);
    if (extensions.popupUrl(id)) {
      // No refocus here: the popup takes key focus, and its own blur handler closes it.
      // Focus returns to the content view when the popup closes.
      shellRef.extPopup.toggle(id, anchor);
      return;
    }
    extensions.click(id);
    refocusContent(shellRef);
  });

  ipcMain.on('menu:close', (event) => {
    const shellRef = shellFor(event);
    if (shellRef) closeMenu(shellRef);
  });

  ipcMain.on('menu:action', (event, verb) => {
    const shellRef = shellFor(event);
    if (!shellRef) return;
    shellRef.popoverView.setVisible(false);
    act(shellRef, verb);
  });

  // The menu stays open, and shows the choice and when it applies.
  ipcMain.handle('menu:layout', (event, name) => {
    if (!shellFor(event)) return null;
    layouts.choose(name);
    return layouts.menu();
  });
}

// ---------------------------------------------------------------------------
// System tray
// ---------------------------------------------------------------------------

// Closing the last window leaves ShapeShell running in the tray, as a browser does, so
// reopening it finds Bitwarden unlocked and Onshape signed in: both keep that in memory only.
//
// It keeps neither of them open longer than they would be anyway. The window is destroyed,
// not hidden, so no Onshape page is left running to hold its session open and Onshape's idle
// timeout counts down as it would after closing a browser tab. Bitwarden's own timeout keeps
// running without a window: see src/extensions/alarms.js.
let tray = null;
let trayShows = '';

function createTray() {
  tray = new Tray(ICON);
  tray.setToolTip('ShapeShell');
  tray.on('click', openOrRaise);
  refreshTray();
  extensions.onCatalogChange(refreshTray);
}

// Linux takes a changed menu only as a whole new one, so it is replaced when what it shows
// has changed, and at no other time.
function refreshTray() {
  if (!tray) return;
  const items = trayItems();
  const shows = JSON.stringify(items); // leaves out the click handlers
  if (shows === trayShows) return;
  trayShows = shows;
  tray.setContextMenu(Menu.buildFromTemplate(items.map(({ iconUrl, ...item }) => ({ ...item, icon: menuIcon(iconUrl) }))));
}

// In the tray layout this is the app's one menu, for the window used last.
function trayItems() {
  const line = { type: 'separator' };
  const open = { label: 'Open ShapeShell', click: openOrRaise };
  const quit = { label: 'Quit', click: () => app.quit() };
  if (layouts.current() !== 'tray') return [open, line, quit];

  const hasWindow = shells.size > 0;
  const history = lastUsed()?.contentView.webContents.navigationHistory;
  // The window comes to the front first, so that what the entry does is seen.
  const inWindow = work => async () => {
    const shellRef = await openOrRaise();
    if (!shellRef.win.isDestroyed()) work(shellRef);
  };
  const item = (label, verb, enabled = hasWindow) => ({ label, enabled, click: inWindow(shellRef => act(shellRef, verb)) });
  const pinned = extensions.listActions().map(ext => ({
    label: `${ext.title || ext.name}${ext.badgeText ? ` (${ext.badgeText})` : ''}`.replaceAll('&', '&&'),
    iconUrl: ext.icon,
    enabled: hasWindow && ext.enabled,
    click: inWindow(({ extPopup }) => { if (!extPopup.open(ext.id)) extensions.click(ext.id); }),
  }));
  const { options, note } = layouts.menu();

  return [
    open,
    line,
    item('Back', 'back', Boolean(history?.canGoBack())),
    item('Forward', 'forward', Boolean(history?.canGoForward())),
    item('Reload', 'reload'),
    item('Documents', 'home'),
    { label: 'New Window', click: () => (hasWindow ? createShellWindow().win.show() : openOrRaise()) },
    line,
    ...pinned,
    ...(pinned.length ? [line] : []),
    item('SpaceMouse…', 'spaceMouse'),
    { label: `Manage Extensions…${extensions.updatesAvailable() ? ' (updates available)' : ''}`, click: openManageWindow },
    {
      label: 'Layout',
      submenu: [
        ...options.map(o => ({
          label: o.label,
          type: 'radio',
          checked: o.chosen,
          click: () => { layouts.choose(o.name); refreshTray(); },
        })),
        ...(note ? [line, { label: note, enabled: false }] : []),
      ],
    },
    line,
    quit,
  ];
}

// An extension's icon can be an SVG, which a native menu cannot show.
function menuIcon(url) {
  const image = url ? nativeImage.createFromDataURL(url) : null;
  return image && !image.isEmpty() ? image : undefined;
}

/** Opens a window, or brings the one used last to the front. */
async function openOrRaise() {
  const last = lastUsed();
  if (last) {
    await raise(last.win);
    return last;
  }
  const opened = createShellWindow({ persistBounds: true });
  opened.win.show();
  return opened;
}

// KWin lets a window take the focus from another application's only with an activation token.
// Plasma sends one with each click on a tray icon, but Electron (44.4.1) does not take it, so
// focus() then does no more than mark the task bar entry. A window that is mapped anew is let
// through. It may land elsewhere on the screen, so that is only the second try.
async function raise(win) {
  if (win.isMinimized()) win.restore();
  win.focus();
  if (await focused(win, 150) || win.isDestroyed()) return;
  win.hide();
  win.show();
  await focused(win, 1000);
}

function focused(win, ms) {
  if (win.isFocused()) return true;
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      win.off('focus', done);
      resolve(!win.isDestroyed() && win.isFocused());
    };
    const timer = setTimeout(done, ms);
    win.on('focus', done);
  });
}

function main() {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  Menu.setApplicationMenu(null);

  app.on('second-instance', openOrRaise);

  app.on('child-process-gone', (_e, details) => console.error('[child-process-gone]', details));

  app.on('before-quit', bridge.stop);
  app.on('will-quit', bridge.stop);
  app.on('will-quit', screenLock.stop);

  app.whenReady().then(async () => {
    const ses = session.fromPartition(PARTITION);
    applyPermissionPolicy(ses);
    bridge.installCertificateTrust(ses);
    titleSaveDialogs(ses);
    bridge.start();
    registerIpc();
    registerManageIpc();
    registerSpaceMouseIpc();
    // Before any window exists: extensions must be loaded before the first navigation, and
    // Electron does not remember them across launches.
    await Promise.all([extensions.init(ses), desktop.refresh()]);

    createTray();
    createShellWindow({ persistBounds: true }).win.show();
    // Once per launch, in the background: all it can do is light the dot on Manage
    // Extensions. Nothing is ever installed without the user asking.
    extensions.checkForUpdates();
  });

  // Without a listener Electron quits here. ShapeShell stays in the tray until Quit.
  app.on('window-all-closed', () => {});
}

// Start unless a test harness is driving this module itself (scripts/smoke-extensions.js),
// which builds its own window from the exports below.
//
// Do NOT write this as `require.main === module`: in Electron's main process require.main is
// Electron's own internal module, never the entry file, so that check is always false and
// the app would start with no window and no error.
if (process.env.SHAPESHELL_TEST_HARNESS !== '1') main();

module.exports = {
  createShellWindow,
  registerIpc,
  registerManageIpc,
  openManageWindow,
  manageWindow: () => manage,
  installDialogOptions,
  PARTITION,
  TOOLBAR_HEIGHT,
  START_URL,
};
