'use strict';

// Main-process implementations of the extension APIs Electron does not provide
// (extensions phase 2). src/extensions/preload.js installs thin wrappers in each extension
// context that call straight through to here.
//
// The model: ShapeShell has no tabs, so every window is a window holding exactly one tab.
// There are two kinds:
//   - an Onshape window is a "normal" window, and its tab is the Onshape content view;
//   - a window opened for an extension (chrome.windows.create: Bitwarden's unlock, passkey
//     and popped-out vault windows) is a "popup" window, and its tab is the extension page.
// Tab ids are the page's webContents id; window ids are the window's id. Both are stable for
// the life of the window. Lists put the Onshape windows first: extensions often take [0] of
// a tabs.query and mean the page the user is working on.

const { BrowserWindow, shell } = require('electron');

const WINDOW_ID_CURRENT = -2;
const WINDOW_ID_NONE = -1;

// Registered by main.js as windows come and go. Insertion order is window order.
const windows = new Set();
// Windows we opened on an extension's behalf (chrome.windows.create), by window id.
const extensionWindows = new Map();

// Set by the manager: emit sends a chrome.* event to every extension, log writes its log.
let emit = () => {};
let log = () => {};
function connect(hooks) {
  ({ emit, log } = hooks);
}

function registerWindow(shellRef) {
  windows.add(shellRef);
}

function unregisterWindow(shellRef) {
  windows.delete(shellRef);
}

function liveWindows() {
  return [...windows].filter(s => !s.win.isDestroyed() && !s.contentView.webContents.isDestroyed());
}

function liveExtensionWindows() {
  return [...extensionWindows.values()].filter(w => !w.isDestroyed() && !w.webContents.isDestroyed());
}

function focusedWindow() {
  return liveWindows().find(s => s.win.isFocused()) || liveWindows()[0] || null;
}

// A window as the API sees it, either kind: `page` is the webContents of its one tab.
function shellEntry(shellRef) {
  return { win: shellRef.win, page: shellRef.contentView.webContents, type: 'normal', shellRef };
}

function extensionEntry(win) {
  return { win, page: win.webContents, type: 'popup', shellRef: null };
}

function allEntries() {
  return [...liveWindows().map(shellEntry), ...liveExtensionWindows().map(extensionEntry)];
}

// Which window is "current" for the caller. A page in a window opened for an extension is
// in that window, and a toolbar popup belongs to the window it drops from. Anything else,
// a service worker included, gets the focused Onshape window, even while one of the
// extension's own windows has focus: the Onshape page is the one it means to fill.
function callerEntry(senderId) {
  if (typeof senderId === 'number') {
    const own = liveExtensionWindows().find(w => w.webContents.id === senderId);
    if (own) return extensionEntry(own);
    const owner = liveWindows().find(s => s.extPopup?.view?.webContents.id === senderId);
    if (owner) return shellEntry(owner);
  }
  const focused = focusedWindow();
  return focused ? shellEntry(focused) : null;
}

// A window id as an extension passes it. WINDOW_ID_CURRENT means the caller's current
// window, and so does 0, which no window has: window ids start at 1, but Electron reports
// every sender.tab.windowId as 0, and Bitwarden focuses that window after unlocking.
function entryFor(senderId, windowId) {
  if (windowId === WINDOW_ID_CURRENT || windowId === 0) return callerEntry(senderId);
  return allEntries().find(e => e.win.id === windowId) || null;
}

// ---------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------

function tabFor(entry) {
  const wc = entry.page;
  const bounds = entry.shellRef ? entry.shellRef.contentView.getBounds() : entry.win.getContentBounds();
  return {
    id: wc.id,
    index: 0,
    windowId: entry.win.id,
    // Every window holds exactly one tab, so it is always the active one.
    active: true,
    highlighted: true,
    selected: true,
    pinned: false,
    discarded: false,
    autoDiscardable: true,
    frozen: false,
    incognito: false,
    url: wc.getURL(),
    pendingUrl: undefined,
    title: wc.getTitle(),
    favIconUrl: undefined,
    status: wc.isLoading() ? 'loading' : 'complete',
    audible: wc.isCurrentlyAudible(),
    mutedInfo: { muted: wc.isAudioMuted() },
    width: bounds.width,
    height: bounds.height,
    groupId: -1,
  };
}

function windowFor(entry, populate) {
  const { win } = entry;
  // Chrome calls the position left and top; Bitwarden reads them to place its popout.
  const { x, y, width, height } = win.getBounds();
  return {
    id: win.id,
    focused: win.isFocused(),
    incognito: false,
    alwaysOnTop: win.isAlwaysOnTop(),
    type: entry.type,
    state: win.isMinimized() ? 'minimized'
      : win.isFullScreen() ? 'fullscreen'
        : win.isMaximized() ? 'maximized' : 'normal',
    left: x,
    top: y,
    width,
    height,
    ...(populate ? { tabs: [tabFor(entry)] } : {}),
  };
}

const tabOf = (shellRef) => tabFor(shellEntry(shellRef));
const windowOf = (shellRef, populate) => windowFor(shellEntry(shellRef), populate);

// Chrome match patterns, enough for the filters extensions actually pass.
function matches(pattern, value) {
  if (!value) return false;
  const escaped = String(pattern)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`).test(value);
}

// ---------------------------------------------------------------------------------------
// chrome.tabs
// ---------------------------------------------------------------------------------------

function tabsQuery(senderId, filter = {}) {
  const current = callerEntry(senderId);
  let list = allEntries();

  if (filter.currentWindow === true || filter.windowId === WINDOW_ID_CURRENT) {
    list = current ? [current] : [];
  } else if (filter.currentWindow === false) {
    list = list.filter(e => e.win !== current?.win);
  }
  if (typeof filter.windowId === 'number' && filter.windowId >= 0) {
    list = list.filter(e => e.win.id === filter.windowId);
  }
  if (filter.lastFocusedWindow === true) {
    const focused = focusedWindow();
    list = focused ? [shellEntry(focused)] : [];
  }
  if (filter.active === false) list = [];
  if (typeof filter.windowType === 'string') list = list.filter(e => e.type === filter.windowType);

  let tabs = list.map(tabFor);
  if (filter.url) {
    const patterns = Array.isArray(filter.url) ? filter.url : [filter.url];
    tabs = tabs.filter(t => patterns.some(p => matches(p, t.url)));
  }
  if (filter.title) tabs = tabs.filter(t => matches(filter.title, t.title));
  if (typeof filter.status === 'string') tabs = tabs.filter(t => t.status === filter.status);
  if (typeof filter.audible === 'boolean') tabs = tabs.filter(t => t.audible === filter.audible);
  if (typeof filter.muted === 'boolean') tabs = tabs.filter(t => t.mutedInfo.muted === filter.muted);
  return tabs;
}

function tabsGet(tabId) {
  const found = allEntries().find(e => e.page.id === tabId);
  if (!found) throw new Error(`No tab with id: ${tabId}.`);
  return tabFor(found);
}

// The calling page's own tab. A toolbar popup is not a tab, and Chrome says so too.
function tabsGetCurrent(senderId) {
  const own = liveExtensionWindows().find(w => w.webContents.id === senderId);
  return own ? tabFor(extensionEntry(own)) : undefined;
}

// Extensions open their own web pages (Bitwarden's web vault and help links). ShapeShell is
// an Onshape window, so those belong in the user's browser.
function tabsCreate(senderId, props = {}) {
  const url = String(props.url || '');
  if (/^https?:/i.test(url)) {
    shell.openExternal(url);
    return { ...(liveWindows()[0] ? tabOf(liveWindows()[0]) : {}), id: -1, url, openedExternally: true };
  }
  return { id: -1, url, openedExternally: false };
}

function tabsUpdate(senderId, tabId, props = {}) {
  const target = typeof tabId === 'number'
    ? allEntries().find(e => e.page.id === tabId)
    : callerEntry(senderId);
  if (!target) throw new Error(`No tab with id: ${tabId}.`);
  if (typeof props.url === 'string' && /^https?:/i.test(props.url)) {
    // Navigating a tab away on an extension's say-so is not something we do.
    shell.openExternal(props.url);
  }
  if (typeof props.muted === 'boolean') target.page.setAudioMuted(props.muted);
  if (props.active === true) target.win.focus();
  return tabFor(target);
}

// ---------------------------------------------------------------------------------------
// chrome.windows
// ---------------------------------------------------------------------------------------

function windowsGetCurrent(senderId, getInfo = {}) {
  const current = callerEntry(senderId);
  if (!current) throw new Error('No current window.');
  return windowFor(current, getInfo.populate);
}

function windowsGet(senderId, windowId, getInfo = {}) {
  const found = entryFor(senderId, windowId);
  if (!found) throw new Error(`No window with id: ${windowId}.`);
  return windowFor(found, getInfo.populate);
}

// Chrome lists normal and popup windows unless told which types to list.
function windowsGetAll(getInfo = {}) {
  const types = Array.isArray(getInfo.windowTypes) ? getInfo.windowTypes : null;
  return allEntries()
    .filter(e => !types || types.includes(e.type))
    .map(e => windowFor(e, getInfo.populate));
}

function windowsGetLastFocused(getInfo = {}) {
  const focused = focusedWindow();
  if (!focused) throw new Error('No window.');
  return windowOf(focused, getInfo.populate);
}

// An extension asking for its own page in a window: Bitwarden's unlock and passkey prompts,
// and its popped-out vault. Its own pages get a real window; anything on the web goes to the
// browser. Position is not ours to give: Wayland leaves window placement to the compositor.
function windowsCreate(extSession, preloadPath, props = {}) {
  const url = String(props.url || '');
  if (/^https?:/i.test(url)) {
    shell.openExternal(url);
    return { id: WINDOW_ID_NONE, focused: false, incognito: false, type: 'popup', tabs: [] };
  }
  if (!url.startsWith('chrome-extension://')) throw new Error('Unsupported window url.');

  const win = new BrowserWindow({
    width: Math.min(Math.max(Number(props.width) || 380, 320), 1200),
    height: Math.min(Math.max(Number(props.height) || 620, 320), 1200),
    title: 'Extension',
    backgroundColor: '#ffffff',
    webPreferences: {
      session: extSession,
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Read now: neither id can be read from a destroyed window.
  const windowId = win.id;
  const tabId = win.webContents.id;
  extensionWindows.set(windowId, win);
  win.on('closed', () => {
    extensionWindows.delete(windowId);
    // Bitwarden learns that its unlock popout closed from tabs.onRemoved, and its passkey
    // popout from windows.onRemoved.
    emit('tabs.onRemoved', [tabId, { windowId, isWindowClosing: true }]);
    emit('windows.onRemoved', [windowId]);
  });
  win.loadURL(url);

  const entry = extensionEntry(win);
  const created = windowFor(entry, true);
  // The page has not committed yet; Chrome reports where it is going as pendingUrl.
  if (!created.tabs[0].url) created.tabs[0].pendingUrl = url;
  emit('windows.onCreated', [windowFor(entry, false)]);
  emit('tabs.onCreated', [created.tabs[0]]);
  return created;
}

// An extension may focus an Onshape window, and nothing more. Chrome would also let it move,
// resize, minimize or maximize one, but nothing an extension does to the ShapeShell window
// is wanted, and its size is saved across launches: Bitwarden's unlock popout, taking the
// Onshape window for its own, set it to 480 px wide. Its own windows it may change freely.
const refusedGeometry = new Set();

function windowsUpdate(ctx, windowId, props = {}) {
  const found = entryFor(ctx.senderId, windowId);
  if (!found) throw new Error(`No window with id: ${windowId}.`);
  const { win } = found;
  if (props.focused === true) win.focus();

  if (found.type === 'normal') {
    const refused = ['left', 'top', 'width', 'height', 'state'].filter(k => props[k] != null);
    if (refused.length && !refusedGeometry.has(ctx.extId)) {
      refusedGeometry.add(ctx.extId);
      log(`${ctx.extName} asked to change the Onshape window's ${refused.join(', ')}; ignored (said once per extension)`);
    }
    return windowFor(found, false);
  }

  if (props.state === 'minimized') win.minimize();
  if (props.state === 'maximized') win.maximize();
  if (props.state === 'normal') win.restore();
  if (['left', 'top', 'width', 'height'].some(k => typeof props[k] === 'number')) {
    const b = win.getBounds();
    win.setBounds({
      x: props.left ?? b.x,
      y: props.top ?? b.y,
      width: props.width ?? b.width,
      height: props.height ?? b.height,
    });
  }
  return windowFor(found, false);
}

// Only windows opened for an extension: an extension may not close the Onshape window.
function windowsRemove(senderId, windowId) {
  const found = entryFor(senderId, windowId);
  if (found?.type === 'popup') found.win.close();
}

// ---------------------------------------------------------------------------------------
// chrome.runtime.getContexts
// ---------------------------------------------------------------------------------------

// Chromium's own implementation hits a NOTREACHED on our popup views ("Unexpected view type
// found: 0"), because a WebContentsView is not one of its known extension view types. This
// replaces it rather than letting extensions call into that path.
function getContexts(extId, extensionUrl, filter = {}) {
  const contexts = [];
  const add = (c) => {
    const types = filter.contextTypes;
    if (Array.isArray(types) && !types.includes(c.contextType)) return;
    if (Array.isArray(filter.documentUrls) && !filter.documentUrls.includes(c.documentUrl)) return;
    if (Array.isArray(filter.windowIds) && !filter.windowIds.includes(c.windowId)) return;
    if (Array.isArray(filter.tabIds) && !filter.tabIds.includes(c.tabId)) return;
    if (typeof filter.incognito === 'boolean' && filter.incognito !== c.incognito) return;
    contexts.push(c);
  };

  add({
    contextId: `${extId}-background`,
    contextType: 'BACKGROUND',
    documentId: undefined,
    documentOrigin: undefined,
    documentUrl: undefined,
    frameId: -1,
    incognito: false,
    tabId: -1,
    windowId: WINDOW_ID_NONE,
  });

  for (const shellRef of liveWindows()) {
    const view = shellRef.extPopup?.view;
    if (!view || shellRef.extPopup.extId !== extId || view.webContents.isDestroyed()) continue;
    add({
      contextId: `${extId}-popup-${view.webContents.id}`,
      contextType: 'POPUP',
      documentId: undefined,
      documentOrigin: extensionUrl,
      documentUrl: view.webContents.getURL(),
      frameId: 0,
      incognito: false,
      tabId: -1,
      windowId: shellRef.win.id,
    });
  }

  for (const win of liveExtensionWindows()) {
    const url = win.webContents.getURL();
    if (!url.startsWith(extensionUrl)) continue;
    add({
      contextId: `${extId}-window-${win.id}`,
      contextType: 'TAB',
      documentId: undefined,
      documentOrigin: extensionUrl,
      documentUrl: url,
      frameId: 0,
      incognito: false,
      tabId: win.webContents.id,
      windowId: win.id,
    });
  }

  return contexts;
}

// ---------------------------------------------------------------------------------------
// chrome.webNavigation
// ---------------------------------------------------------------------------------------

// Chrome's frameId is the frame tree node id, with 0 meaning the main frame.
function frameIdOf(frame, mainFrame) {
  return frame === mainFrame || frame.frameTreeNodeId === mainFrame.frameTreeNodeId
    ? 0
    : frame.frameTreeNodeId;
}

function framesOf(shellRef) {
  const wc = shellRef.contentView.webContents;
  const main = wc.mainFrame;
  const all = [main, ...main.framesInSubtree.filter(f => f !== main)];
  return all.map(frame => ({
    frameId: frameIdOf(frame, main),
    parentFrameId: frame.parent ? frameIdOf(frame.parent, main) : -1,
    url: frame.url,
    documentId: undefined,
    documentLifecycle: 'active',
    frameType: frame.parent ? 'sub_frame' : 'outermost_frame',
    errorOccurred: false,
    processId: frame.processId,
  }));
}

function webNavigationGetAllFrames(details = {}) {
  const target = liveWindows().find(s => s.contentView.webContents.id === details.tabId);
  if (!target) return null;
  return framesOf(target);
}

function webNavigationGetFrame(details = {}) {
  const frames = webNavigationGetAllFrames(details);
  if (!frames) return null;
  return frames.find(f => f.frameId === (details.frameId ?? 0)) || null;
}

function focusedWindowExists() {
  return liveWindows().some(s => s.win.isFocused());
}

// The pages in windows opened for extensions, which events reach as they reach popups.
function extensionWindowPages() {
  return liveExtensionWindows().map(w => w.webContents);
}

module.exports = {
  WINDOW_ID_CURRENT,
  WINDOW_ID_NONE,
  connect,
  focusedWindowExists,
  windowOf,
  registerWindow,
  unregisterWindow,
  liveWindows,
  extensionWindowPages,
  focusedWindow,
  tabOf,
  framesOf,
  frameIdOf,
  handlers: {
    'tabs.query': (ctx, filter) => tabsQuery(ctx.senderId, filter),
    'tabs.get': (ctx, tabId) => tabsGet(tabId),
    'tabs.getCurrent': (ctx) => tabsGetCurrent(ctx.senderId),
    'tabs.create': (ctx, props) => tabsCreate(ctx.senderId, props),
    'tabs.update': (ctx, tabId, props) => tabsUpdate(ctx.senderId, tabId, props),
    'windows.getCurrent': (ctx, getInfo) => windowsGetCurrent(ctx.senderId, getInfo),
    'windows.get': (ctx, windowId, getInfo) => windowsGet(ctx.senderId, windowId, getInfo),
    'windows.getAll': (ctx, getInfo) => windowsGetAll(getInfo),
    'windows.getLastFocused': (ctx, getInfo) => windowsGetLastFocused(getInfo),
    'windows.create': (ctx, props) => windowsCreate(ctx.session, ctx.preloadPath, props),
    'windows.update': (ctx, windowId, props) => windowsUpdate(ctx, windowId, props),
    'windows.remove': (ctx, windowId) => windowsRemove(ctx.senderId, windowId),
    'runtime.getContexts': (ctx, filter) => getContexts(ctx.extId, ctx.extensionUrl, filter),
    'webNavigation.getAllFrames': (ctx, details) => webNavigationGetAllFrames(details),
    'webNavigation.getFrame': (ctx, details) => webNavigationGetFrame(details),
  },
};
