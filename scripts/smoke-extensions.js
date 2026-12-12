'use strict';

// Extension tray and popup smoke test (extensions phase 1). Builds a real ShapeShell
// window from src/main.js, loads the given unpacked extensions, clicks each tray icon, and
// screenshots the toolbar and each popup into dist/smoke-extensions/.
//
//   npm run smoke-extensions                       # the action-probe fixture alone
//   npm run smoke-extensions -- <unpacked-dir>...  # real extensions instead
//
// It uses its own userData directory, so it never touches a real Onshape profile, and it
// loads a local page rather than cad.onshape.com: this tests our chrome, not the site. That
// page carries one iframe, so frame enumeration has something real to report.

const { app, session, nativeTheme, BrowserWindow } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'dist', 'smoke-extensions');
const FIXTURE = path.join(__dirname, 'fixtures', 'action-probe');
const API_FIXTURE = path.join(__dirname, 'fixtures', 'api-probe');
const INLINE_FIXTURE = path.join(__dirname, 'fixtures', 'inline-frame-probe');
const STORAGE_FIXTURE = path.join(__dirname, 'fixtures', 'storage-probe');
const PAGES = path.join(__dirname, 'fixtures', 'pages');
// Loaded from a copy, so the onInstalled check can raise its version without touching the repo.
const INLINE_COPY = path.join(OUT, 'inline-frame-probe');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const dirs = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (dirs.length === 0) {
  fs.cpSync(INLINE_FIXTURE, INLINE_COPY, { recursive: true });
  dirs.push(FIXTURE, API_FIXTURE, INLINE_COPY, STORAGE_FIXTURE);
}
app.setPath('userData', path.join(OUT, 'profile'));
process.env.SHAPESHELL_DEV_EXTENSIONS = dirs.join(path.delimiter);
// Stops src/main.js starting the app itself; this file builds the window instead.
process.env.SHAPESHELL_TEST_HARNESS = '1';

const { createShellWindow, registerIpc, registerManageIpc, openManageWindow, manageWindow, installDialogOptions, PARTITION } = require('../src/main');
const extensions = require('../src/extensions/manager');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const step = (msg) => console.log(`[smoke] ${msg}`);
// Nothing here may hang the run: a popup page that never settles is itself a result.
const limit = (promise, ms, fallback) => Promise.race([
  Promise.resolve(promise).catch(e => `failed: ${e.message}`),
  sleep(ms).then(() => fallback),
]);

async function shot(view, name) {
  const image = await limit(view.webContents.capturePage(), 8000, null);
  if (!image || typeof image === 'string') return `capture failed: ${image || 'timed out'}`;
  const file = path.join(OUT, `${name}.png`);
  fs.writeFileSync(file, image.toPNG());
  return path.basename(file);
}

app.on('window-all-closed', () => {});

// Served over http, not file://, so host permissions and script injection behave as they do
// on a real site.
function servePages() {
  const server = http.createServer((req, res) => {
    const name = path.basename(new URL(req.url, 'http://127.0.0.1').pathname) || 'host.html';
    const file = path.join(PAGES, name);
    if (!file.startsWith(PAGES) || !fs.existsSync(file)) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fs.readFileSync(file));
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

app.whenReady().then(async () => {
  const ses = session.fromPartition(PARTITION);
  // An MV3 worker stops when idle; the restart is what broke extension APIs in the field.
  // Tracked per extension scope: waiting for "any worker" would be satisfied by a different
  // extension's worker going idle, and the restart would never be exercised.
  const workerStatus = new Map();
  const workerTransitions = [];
  ses.serviceWorkers.on('running-status-changed', ({ versionId, runningStatus }) => {
    let scope = '';
    try { scope = ses.serviceWorkers.getInfoFromVersionID(versionId)?.scope || ''; } catch { /* gone already */ }
    workerStatus.set(scope || `version-${versionId}`, runningStatus);
    workerTransitions.push(`${scope.replace('chrome-extension://', '').slice(0, 10)}#${versionId}:${runningStatus}`);
    try { watchSends(ses.serviceWorkers.getWorkerFromVersionID(versionId)); } catch { /* gone already */ }
  });

  // The largest message the main process has sent into each worker, by scope. Bitwarden's
  // worker crashed when each of its vault saves came back into it as ~2 MB of messages.
  const largestIntoWorker = new Map();
  let sendsWatched = false;
  function watchSends(worker) {
    if (sendsWatched || !worker) return;
    sendsWatched = true;
    const proto = Object.getPrototypeOf(worker);
    const send = proto.send;
    proto.send = function (channel, ...args) {
      let bytes = 0;
      try { bytes = JSON.stringify(args).length; } catch { /* not JSON: counted as 0 */ }
      if (bytes > (largestIntoWorker.get(this.scope) || 0)) largestIntoWorker.set(this.scope, bytes);
      return send.call(this, channel, ...args);
    };
  }

  // Reads an extension's chrome.storage.local through a hidden page of its own.
  async function readStorage(extId, keys) {
    const win = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true, contextIsolation: true } });
    try {
      await win.loadURL(`chrome-extension://${extId}/report.html`);
      return await limit(win.webContents.executeJavaScript(`chrome.storage.local.get(${JSON.stringify(keys)})`), 8000, null);
    } catch {
      return null;
    } finally {
      win.destroy();
    }
  }
  const byName = (name) => ses.extensions.getAllExtensions().find(e => e.name === name);
  // A stopped worker's scope can no longer be looked up, so its transitions are matched by
  // version id too.
  const probeTransitions = (extId) => {
    const prefix = extId.slice(0, 10);
    const versions = new Set(workerTransitions.filter(t => t.startsWith(prefix)).map(t => t.split(':')[0].split('#')[1]));
    return workerTransitions.filter(t => versions.has(t.split(':')[0].split('#')[1]));
  };
  await extensions.init(ses);
  registerIpc();
  registerManageIpc();

  step('building the window');
  const server = await servePages();
  const hostPage = `http://127.0.0.1:${server.address().port}/host.html`;
  step(`serving the probe page at ${hostPage}`);
  const shell = createShellWindow({ url: hostPage });
  shell.win.show();
  await sleep(4000);
  step('window up');

  const actions = extensions.listActions();
  results.push({ check: 'extensions with a toolbar action', value: actions.map(a => `${a.name} (icon: ${a.icon ? 'yes' : 'NONE'}, popup: ${a.hasPopup})`) });

  // The tray is drawn by the toolbar page, so read it back from the DOM rather than trusting
  // what we sent it.
  const trayDom = await limit(shell.chromeView.webContents.executeJavaScript(`
    [...document.querySelectorAll('#tray button')].map(b => ({
      title: b.title,
      icon: b.querySelector('img') ? 'img' : b.querySelector('.letter') ? 'letter' : 'none',
      badge: b.querySelector('.badge')?.textContent || '',
    }))`), 8000, 'timed out reading the tray');
  results.push({ check: 'tray buttons in the toolbar DOM', value: trayDom });
  results.push({ check: 'toolbar screenshot', value: await shot(shell.chromeView, 'toolbar') });

  for (const [index, action] of actions.entries()) {
    // Popup-less actions are covered by the action-probe checks below, which need a tray
    // that has not been clicked yet.
    if (!action.hasPopup) continue;
    step(`clicking ${action.name}`);
    await limit(shell.chromeView.webContents.executeJavaScript(
      `document.querySelectorAll('#tray button')[${index}].click()`), 5000, 'click timed out');
    await sleep(3500);
    step(`clicked ${action.name}: popup ${shell.extPopup.isOpen ? 'open' : 'closed'}`);
    const open = shell.extPopup.isOpen;
    const entry = { check: `click ${action.name}`, value: { popupOpened: open } };
    if (open) {
      const wc = shell.extPopup.view.webContents;
      entry.value.url = wc.getURL();
      entry.value.bounds = shell.extPopup.view.getBounds();
      entry.value.text = await limit(wc.executeJavaScript(
        'document.body ? document.body.innerText.replace(/\\s+/g, " ").trim().slice(0, 120) : ""'), 8000, 'reading the popup timed out');
      step('popup text read');
      entry.value.screenshot = await shot(shell.extPopup.view, `popup-${index}`);
      step(`popup screenshot: ${entry.value.screenshot}`);
      // Escape is one of the two ways Chrome dismisses a popup.
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      await sleep(600);
      entry.value.closedByEscape = !shell.extPopup.isOpen;
      shell.extPopup.close();
    }
    results.push(entry);
  }

  // chrome.action state has to reach the tray: Electron implements the API but draws
  // nothing, so our preload reports each call to the manager.
  const probe = extensions.listActions().find(a => a.name === 'ShapeShell action probe');
  if (probe) {
    // The icon's data URL comes along too: Bitwarden swaps its icon when the vault locks or
    // unlocks, and the tray has to follow.
    const readProbe = `
      (() => { const b = [...document.querySelectorAll('#tray button')].find(b => b.title.startsWith('Action probe'));
        return b ? { title: b.title, badge: b.querySelector('.badge')?.textContent || '',
          icon: (b.querySelector('img')?.src || 'none').slice(-24) } : null; })()`;
    const beforeClick = await limit(shell.chromeView.webContents.executeJavaScript(readProbe), 5000, 'timed out');
    results.push({ check: 'badge and title set from the background worker', value: beforeClick });

    step('clicking the popup-less action (expects chrome.action.onClicked)');
    await limit(shell.chromeView.webContents.executeJavaScript(`
      [...document.querySelectorAll('#tray button')].find(b => b.title.startsWith('Action probe')).click()`), 5000, 'timed out');
    await sleep(2000);
    const afterClick = await limit(shell.chromeView.webContents.executeJavaScript(readProbe), 5000, 'timed out');
    results.push({ check: 'onClicked reached the worker (badge should read OK)', value: afterClick });
    results.push({
      check: 'setIcon({path: {...}}) changed the tray icon',
      value: beforeClick?.icon && afterClick?.icon
        ? (beforeClick.icon !== afterClick.icon ? 'icon changed' : `icon unchanged (${afterClick.icon})`)
        : 'no icon to compare',
    });
    results.push({ check: 'tray screenshot after the click', value: await shot(shell.chromeView, 'toolbar-after-click') });
    results.push({ check: 'no popup opened for a popup-less action', value: !shell.extPopup.isOpen });
  }

  // The window and tab model extensions see: one window, one tab, real frames.
  const apiProbe = extensions.listActions().find(a => a.name === 'ShapeShell API probe');
  if (apiProbe) {
    step('reloading the content view to generate webNavigation events');
    shell.contentView.webContents.reload();
    await sleep(2500);

    // By title, not by index: listActions() builds fresh objects every call, so indexOf on
    // a second call is always -1 and the click lands nowhere.
    await limit(shell.chromeView.webContents.executeJavaScript(
      `[...document.querySelectorAll('#tray button')].find(b => b.title.startsWith('API probe')).click()`), 5000, 'click timed out');
    await sleep(3500);
    step(`api probe popup ${shell.extPopup.isOpen ? 'open' : 'NOT OPEN'}`);
    const raw = shell.extPopup.isOpen
      ? await limit(shell.extPopup.view.webContents.executeJavaScript(
        'document.getElementById("out").textContent'), 8000, 'read timed out')
      : 'popup did not open';
    let probe = {};
    try { probe = JSON.parse(raw); } catch { probe = { parseError: String(raw).slice(0, 200) }; }
    fs.writeFileSync(path.join(OUT, 'api-probe.json'), JSON.stringify(probe, null, 2));

    const worker = probe.worker || {};
    const popup = probe.popup || {};
    const tab = Array.isArray(worker.activeCurrentWindow) ? worker.activeCurrentWindow[0] : null;
    const frames = Array.isArray(worker.allFrames) ? worker.allFrames : [];
    const navEvents = Array.isArray(probe.navEvents) ? probe.navEvents : [];
    const contexts = Array.isArray(popup.contexts) ? popup.contexts : [];

    results.push({ check: 'worker: tabs.query({active, currentWindow}) returns the Onshape tab', value: tab ? { id: tab.id, windowId: tab.windowId, url: tab.url, status: tab.status } : worker.activeCurrentWindow });
    results.push({ check: 'worker: windowId:WINDOW_ID_CURRENT agrees', value: tab ? JSON.stringify(worker.activeWindowIdCurrent) === JSON.stringify(worker.activeCurrentWindow) : 'no tab, so nothing to agree about' });
    results.push({ check: 'worker: windows.getCurrent({populate}) holds that one tab', value: worker.windowsGetCurrent?.tabs?.length === 1 && worker.windowsGetCurrent.tabs[0].id === tab?.id ? `window ${worker.windowsGetCurrent.id}` : worker.windowsGetCurrent });
    results.push({ check: 'worker: tabs.get round-trips', value: tab && worker.tabsGet?.id === tab.id ? `tab ${tab.id}` : worker.tabsGet ?? 'no tab to get' });
    results.push({ check: 'worker: webNavigation.getAllFrames sees the page and its iframe', value: frames.map(f => ({ frameId: f.frameId, parentFrameId: f.parentFrameId, url: String(f.url).split('/').pop() })) });
    results.push({ check: 'worker: webNavigation.getFrame(0) is the main frame', value: worker.mainFrame?.frameId === 0 ? String(worker.mainFrame.url).split('/').pop() : worker.mainFrame });
    results.push({ check: 'worker: webNavigation events fired on reload', value: [...new Set(navEvents.map(e => e.event))] });
    const tabEvents = Array.isArray(probe.tabEvents) ? probe.tabEvents : [];
    results.push({ check: 'worker: chrome.tabs events fired on reload', value: tabEvents.length ? [...new Set(tabEvents.map(e => e.event))] : 'none fired' });
    results.push({ check: 'popup: sees itself in runtime.getContexts', value: contexts.map(c => c.contextType) });
    results.push({ check: 'popup: tabs.getCurrent() is undefined, as a popup is not a tab', value: popup.getCurrentTab === undefined ? 'undefined' : popup.getCurrentTab });
    // Shared in-memory state between contexts: where a password manager keeps the key that
    // says the vault is unlocked.
    results.push({ check: 'storage.session: popup sees its own write and the worker\'s', value: popup.sessionReadInPopup });
    results.push({ check: 'storage.session: worker sees its own write and the popup\'s', value: popup.sessionReadInWorker });
    results.push({ check: 'worker is notified of a write made in the popup (storage.onChanged)', value: popup.storageNotify });
    // Each write is heard exactly once per event in every context, the writer's included: the
    // writer fires it itself and the main process passes it to the others. A 2 means a
    // context got its own write back too.
    const tally = (keys) => keys.filter(k => /Ping/.test(k)).reduce((acc, k) => ({ ...acc, [k]: (acc[k] || 0) + 1 }), {});
    results.push({
      check: 'storage: the worker hears its own write and the popup\'s, once per event (expect all 1)',
      value: Array.isArray(popup.storageNotify)
        ? tally(popup.storageNotify.map(e => `${e.via}:${(e.keys || []).join(',')}${e.newValue ? `:${e.newValue}` : ''}`))
        : popup.storageNotify,
    });
    results.push({
      check: 'storage: the popup hears its own write and the worker\'s, once per event (expect all 1)',
      value: Array.isArray(popup.storageHeardInPopup) ? tally(popup.storageHeardInPopup) : popup.storageHeardInPopup,
    });
    results.push({ check: 'popup: its window matches the worker\'s', value: popup.windowsGetCurrent?.id ? popup.windowsGetCurrent.id === worker.windowsGetCurrent?.id : 'popup reported no window' });
    // How autofill actually reaches a login form, including one inside an iframe.
    results.push({ check: 'worker: scripting.executeScript into the main frame', value: worker.injectMainFrame });
    results.push({ check: 'worker: scripting.executeScript into the iframe', value: worker.injectSubFrame ?? 'no subframe was found to inject into' });
    shell.extPopup.close();
    await sleep(500);

    // Regression: an idle MV3 worker is stopped and restarted as a NEW instance. Handlers
    // attached per version id were lost on that restart, and every extension API call then
    // failed with "No handler registered" — autofill died until the app was restarted.
    // The idle wait dominates the run time; SMOKE_SKIP_IDLE=1 skips it while iterating on
    // other checks. It is on by default because it covers a bug seen in the field.
    if (process.env.SMOKE_SKIP_IDLE === '1') {
      results.push({ check: 'idle worker restart', value: 'SKIPPED (SMOKE_SKIP_IDLE=1)' });
    } else {
    step('waiting for the API probe worker to go idle and stop (up to 120s)');
    const scope = `chrome-extension://${apiProbe.id}/`;
    const stoppedNow = () => workerStatus.get(scope) === 'stopped'
      || !Object.values(ses.serviceWorkers.getAllRunning()).some(info => info.scope === scope);
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline && !stoppedNow()) await sleep(2000);
    const sawStop = stoppedNow();
    step(`API probe worker stopped: ${sawStop}`);
    results.push({ check: 'service worker transitions observed', value: workerTransitions.slice(-8) });

    await limit(shell.chromeView.webContents.executeJavaScript(
      `[...document.querySelectorAll('#tray button')].find(b => b.title.startsWith('API probe')).click()`), 5000, 'click timed out');
    await sleep(4000);
    const afterRestart = shell.extPopup.isOpen
      ? await limit(shell.extPopup.view.webContents.executeJavaScript(
        'document.getElementById("out").textContent'), 8000, 'read timed out')
      : 'popup did not open';
    let restarted = {};
    try { restarted = JSON.parse(afterRestart); } catch { restarted = { parseError: String(afterRestart).slice(0, 200) }; }
    const restartedTab = Array.isArray(restarted.worker?.activeCurrentWindow) ? restarted.worker.activeCurrentWindow[0] : null;
    results.push({
      check: sawStop
        ? 'extension APIs still work after the idle worker stopped and restarted'
        : 'extension APIs still work (worker never went idle within 90s, so this did not exercise a restart)',
      value: restartedTab?.url ? `tab ${restartedTab.id} ${restartedTab.url}` : restarted.worker?.activeCurrentWindow ?? restarted,
    });
    shell.extPopup.close();
    await sleep(500);

    // Regression: a tray click on a popup-less extension was only delivered to a worker that
    // was already running, so once it idled every click was dropped. The fixture's title
    // carries a per-instance tag, so a new title proves a freshly woken worker got the click.
    const actionProbe = extensions.listActions().find(a => a.name === 'ShapeShell action probe');
    if (actionProbe) {
      const actionScope = `chrome-extension://${actionProbe.id}/`;
      const actionStopped = () => workerStatus.get(actionScope) === 'stopped'
        || !Object.values(ses.serviceWorkers.getAllRunning()).some(info => info.scope === actionScope);
      step('waiting for the action probe worker to stop (up to 60s)');
      const actionDeadline = Date.now() + 60000;
      while (Date.now() < actionDeadline && !actionStopped()) await sleep(2000);
      const wasStopped = actionStopped();
      const titleBefore = extensions.listActions().find(a => a.id === actionProbe.id)?.title;
      await limit(shell.chromeView.webContents.executeJavaScript(
        `[...document.querySelectorAll('#tray button')].find(b => b.title.startsWith('Action probe')).click()`), 5000, 'click timed out');
      await sleep(4000);
      const titleAfter = extensions.listActions().find(a => a.id === actionProbe.id)?.title;
      results.push({
        check: wasStopped
          ? 'a click wakes a stopped worker and reaches onClicked (title should change)'
          : 'a click reaches onClicked (worker never stopped, so this did not exercise a wake)',
        value: { titleBefore, titleAfter, delivered: titleAfter !== titleBefore && String(titleAfter).startsWith('Action probe: clicked') },
      });
    }
    }
  }

  // Bitwarden's inline autofill menu, done by a fixture: a content script puts an extension
  // page in an iframe on the site, and both reach the worker over ports.
  const inlineProbe = byName('ShapeShell inline frame probe');
  if (inlineProbe) {
    step('reading the inline frame probe from the page');
    let data = {};
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      data = await limit(shell.contentView.webContents.executeJavaScript(
        'Object.assign({}, document.documentElement.dataset)'), 5000, {});
      if (data.probeFrameLoaded === 'yes' && /frameSaid/.test(data.probeSeen || '')) break;
      await sleep(500);
    }
    let seen = {};
    try { seen = JSON.parse(data.probeSeen || '{}'); } catch { /* reported below as missing */ }
    let frameHost = null;
    try { frameHost = new URL(data.probeContentUrl).host; } catch { /* no URL */ }
    results.push({ check: 'inline frame: the extension page loads in an iframe on the site', value: data.probeFrameLoaded === 'yes' ? 'loaded' : `not loaded (${data.probeFrameLoaded ?? 'the content script never ran'})` });
    results.push({ check: 'inline frame: its URL uses a per-session id, not the extension id (use_dynamic_url)', value: frameHost ? (frameHost !== inlineProbe.id ? 'per-session id' : 'the extension id') : 'no URL' });
    results.push({ check: 'inline frame: content script and frame each reach the worker over a port, with their tab and frame', value: { content: seen.contentPort ?? null, frame: seen.framePort ?? null } });
    results.push({ check: 'inline frame: messages reach the frame from the content script and from the worker', value: seen.frameSaid?.state ?? 'the frame reported nothing' });

    // runtime.onInstalled: once on install, not again on a plain restart, and "update" with
    // the previous version when the version changes. Unloading and loading the extension
    // again stands in for a relaunch, and is also what an update does.
    const installedLog = async () => (await readStorage(inlineProbe.id, ['installedLog']))?.installedLog ?? 'nothing recorded';
    const reloadInline = async () => {
      ses.extensions.removeExtension(inlineProbe.id);
      await extensions.loadUnpacked(INLINE_COPY);
      await sleep(3000);
    };
    results.push({ check: 'runtime.onInstalled on first load (expect install)', value: await installedLog() });
    step('loading the inline frame probe again, unchanged');
    await reloadInline();
    results.push({ check: 'runtime.onInstalled not fired again when nothing changed (expect still one entry)', value: await installedLog() });
    step('loading the inline frame probe again as version 1.0.1');
    const manifestFile = path.join(INLINE_COPY, 'manifest.json');
    fs.writeFileSync(manifestFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifestFile, 'utf8')), version: '1.0.1' }, null, 2));
    await reloadInline();
    results.push({ check: 'runtime.onInstalled reports the update (expect a second entry, update from 1.0.0)', value: await installedLog() });
  }

  // Regression: every storage write came back into the writing worker as two structured
  // messages carrying the old and new values. Bitwarden's vault saves are ~1 MB, and its
  // worker crashed on them in every launch that synced, taking the inline menu with it.
  const storageProbe = byName('ShapeShell storage probe');
  if (storageProbe) {
    step('waiting for the storage probe to finish its saves (up to 60s)');
    const scope = `chrome-extension://${storageProbe.id}/`;
    let done = null;
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline && !done) {
      done = (await readStorage(storageProbe.id, ['done']))?.done ?? null;
      if (!done) await sleep(2000);
    }
    results.push({
      check: 'storage probe: 80 saves of ~1 MB finish without its worker crashing',
      value: done ? `finished in ${done.ms} ms` : `NEVER FINISHED; its worker went ${probeTransitions(storageProbe.id).join(', ')}`,
    });
    results.push({ check: 'storage probe: heard each of its own saves once per event, with the right value (expect 80, 80, 0)', value: done?.heard ?? null });
    results.push({ check: 'largest message sent into the storage probe\'s worker (was ~2.2 MB a save)', value: `${largestIntoWorker.get(scope) ?? 0} bytes` });
  }

  const withPopup = actions.find(a => a.hasPopup);
  if (withPopup) {
    const clickIt = () => shell.chromeView.webContents.executeJavaScript(
      `[...document.querySelectorAll('#tray button')][${actions.indexOf(withPopup)}].click()`);

    // The window must survive a resize with the popup open, and the popup must stay inside it.
    step('resize check');
    await clickIt();
    await sleep(2500);
    shell.win.setBounds({ ...shell.win.getBounds(), width: 900, height: 700 });
    await sleep(1200);
    results.push({
      check: 'popup bounds after resizing the window to 900x700',
      value: shell.extPopup.isOpen ? shell.extPopup.view.getBounds() : 'popup closed on resize',
    });

    // A page finishing a load takes focus on its own. The popup must not vanish for that:
    // only a real click elsewhere dismisses it.
    step('popup survives a content-view reload');
    if (!shell.extPopup.isOpen) { await clickIt(); await sleep(2000); }
    shell.contentView.webContents.reload();
    await sleep(3000);
    results.push({ check: 'action popup survives a page load in the content view', value: shell.extPopup.isOpen });
    shell.extPopup.close();
    await sleep(400);

    // The hamburger popover and an action popup must never be on screen together.
    step('menu vs popup check');
    if (!shell.extPopup.isOpen) { await clickIt(); await sleep(2000); }
    await shell.chromeView.webContents.executeJavaScript(`document.getElementById('menu').click()`);
    await sleep(800);
    results.push({ check: 'opening the main menu closes the action popup', value: !shell.extPopup.isOpen });
    await clickIt();
    await sleep(2000);
    results.push({
      check: 'opening an action popup hides the main menu',
      value: { popupOpen: shell.extPopup.isOpen, menuVisible: shell.popoverView.getVisible() },
    });
  }

  // A dialog asking for both openFile and openDirectory becomes folder-only on Linux, which
  // made the .crx unselectable and silently returned the folder the chooser was showing.
  // The two routes must stay separate, so assert they never ask for both.
  step('checking the install dialogs');
  {
    const file = installDialogOptions(false).properties;
    const folderProps = installDialogOptions(true).properties;
    const mixes = p => p.includes('openFile') && p.includes('openDirectory');
    results.push({
      check: 'the .crx and folder install dialogs each ask for exactly one kind',
      value: mixes(file) || mixes(folderProps)
        ? `A DIALOG ASKS FOR BOTH: file=${file}, folder=${folderProps}`
        : `file=${file.join('+')}, folder=${folderProps.join('+')}`,
    });
  }

  // The allowlist path: an extension nobody approved is refused, an approved one installs,
  // loads and appears in the tray.
  const drawingComfort = path.join(__dirname, '..', 'dist', 'ext-survey', 'downloads', 'drawing-comfort');
  if (fs.existsSync(drawingComfort)) {
    step('installing through the allowlist');
    let refusedReason = null;
    try {
      await extensions.installFromPath(API_FIXTURE);
    } catch (e) {
      refusedReason = e.message;
    }
    results.push({
      check: 'an extension that is not on the allowlist is refused',
      value: refusedReason ? refusedReason.slice(0, 80) : 'IT WAS INSTALLED, which it should not have been',
    });

    let installed = null;
    try {
      installed = await extensions.installFromPath(drawingComfort);
    } catch (e) {
      installed = { error: e.message };
    }
    results.push({
      check: 'an allowlisted extension installs from its reviewed files',
      value: installed?.error ? `REFUSED: ${installed.error}` : `${installed.name} ${installed.version}`,
    });
    await sleep(1500);
    const trayTitles = await limit(shell.chromeView.webContents.executeJavaScript(
      `[...document.querySelectorAll('#tray button')].map(b => b.title)`), 5000, []);
    results.push({
      check: 'the installed extension reaches the tray',
      value: Array.isArray(trayTitles) ? trayTitles : String(trayTitles),
    });
    results.push({ check: 'it is listed as installed and passing its checks', value: extensions.listInstalled() });
  }

  // The Manage Extensions window: the menu entry that opens it, its rows, the unsupported
  // warning's gate, and an unsupported install whose pin reaches the tray.
  step('checking the Manage Extensions window');
  {
    await shell.chromeView.webContents.executeJavaScript(`document.getElementById('menu').click()`);
    await sleep(600);
    const menuItems = await limit(shell.popoverView.webContents.executeJavaScript(
      `[...document.querySelectorAll('[data-act]')].map(b => b.dataset.act)`), 5000, []);
    results.push({
      check: 'the menu offers Manage Extensions and no install items',
      value: menuItems.includes('manageExtensions') && !menuItems.some(a => /^install/.test(a)) ? menuItems : `WRONG: ${JSON.stringify(menuItems)}`,
    });
    await shell.popoverView.webContents.executeJavaScript(`document.querySelector('[data-act="manageExtensions"]').click()`);
    await sleep(2500);
    const manage = manageWindow();
    results.push({ check: 'the menu entry opens the Manage window', value: Boolean(manage && manage.win.isVisible()) });

    if (manage) {
      const mwc = manage.view.webContents;
      const readRows = () => limit(mwc.executeJavaScript(`[...document.querySelectorAll('#list li')].map(li => ({
        name: li.querySelector('.name').textContent.trim(),
        sub: li.querySelector('.sub').textContent.trim(),
        buttons: [...li.querySelectorAll('.actions button')].map(b => (b.disabled ? '(' + b.title + ')' : b.title)),
        msg: li.querySelector('.msg')?.textContent.trim() || null,
      }))`), 5000, 'timed out');
      results.push({ check: 'Manage rows', value: await readRows() });

      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        await sleep(700);
        results.push({ check: `Manage window screenshot (${theme})`, value: await shot(manage.view, `manage-${theme}`) });
      }
      nativeTheme.themeSource = 'system';

      // The confirm button must stay disabled until the box is ticked.
      const gate = await limit(mwc.executeJavaScript(`(() => {
        document.getElementById('add-crx').click();
        const d = document.getElementById('dragons'), go = document.getElementById('dragons-go');
        const before = { open: d.open, goDisabled: go.disabled, focused: document.activeElement.id };
        document.getElementById('ack').click();
        const after = go.disabled;
        return { ...before, goDisabledAfterTick: after };
      })()`), 5000, 'timed out');
      results.push({ check: 'unsupported warning: open, Cancel focused, confirm gated by the tick box', value: gate });
      await sleep(600); // let the modal paint before capturing
      results.push({ check: 'warning screenshot', value: await shot(manage.view, 'manage-warning') });
      await mwc.executeJavaScript(`document.getElementById('dragons-cancel').click()`);

      // An unsupported extension, built here so it cannot be confused with the dev fixtures.
      const unsupportedDir = path.join(OUT, 'unsupported-probe');
      fs.mkdirSync(unsupportedDir, { recursive: true });
      fs.writeFileSync(path.join(unsupportedDir, 'manifest.json'), JSON.stringify({
        manifest_version: 3, name: 'Unsupported probe', version: '0.1', action: { default_title: 'Unsupported probe' },
      }));
      let unsupported = null;
      try {
        unsupported = await extensions.installFromPath(unsupportedDir, { allowUnsupported: true });
      } catch (e) {
        unsupported = { error: e.message };
      }
      results.push({ check: 'an unsupported folder installs once the warning is accepted', value: unsupported.error ? `REFUSED: ${unsupported.error}` : `${unsupported.key} supported=${unsupported.supported}` });
      await sleep(1200);
      const trayHas = () => limit(shell.chromeView.webContents.executeJavaScript(
        `[...document.querySelectorAll('#tray button')].some(b => b.title === 'Unsupported probe')`), 5000, 'timed out');
      const pinnedAtInstall = await trayHas();
      // Through the page's own button, so the IPC route and its sender check are exercised.
      if (!unsupported.error) {
        await limit(mwc.executeJavaScript(
          `document.querySelector('button[data-role="pin"][data-key="${unsupported.key}"]')?.click()`), 5000, 'timed out');
      }
      await sleep(800);
      const afterUnpin = await trayHas();
      results.push({ check: 'installed extensions are pinned; unpinning removes them from the tray', value: { pinnedAtInstall, afterUnpin } });
      const row = (await readRows()).find?.(r => r.name.startsWith('Unsupported probe'));
      results.push({ check: 'the unsupported extension has its own row', value: row || 'NO ROW' });
      // Installed while the window was open, so it must say a reload is needed.
      results.push({ check: 'a row installed while the window is open asks for a page reload', value: /need a reload/.test(row?.msg || '') ? row.msg : `no reload note (${row?.msg})` });
      results.push({ check: 'reload note screenshot', value: await shot(manage.view, 'manage-reload-note') });
      if (!unsupported.error) extensions.uninstall(unsupported.key);
      await sleep(600);
      results.push({ check: 'removing it drops the row', value: !(await readRows()).some?.(r => r.name.startsWith('Unsupported probe')) });

      // The one-click path against the real Web Store: opt-in, since it downloads 23MB.
      if (process.env.SMOKE_NETWORK === '1') {
        step('installing Bitwarden from the Web Store (SMOKE_NETWORK=1)');
        const bw = 'nngceckbapebfimnlniiiahkandclblb';
        const phases = new Set();
        const stopWatch = extensions.onCatalogChange(() => {
          const op = extensions.catalog().find(r => r.key === bw)?.op;
          if (op) phases.add(op.phase);
        });
        const running = extensions.installSupported(bw);
        const until = Date.now() + 20000;
        while (Date.now() < until && extensions.catalog().find(r => r.key === bw)?.op?.phase !== 'downloading') await sleep(100);
        await sleep(400);
        results.push({ check: 'download progress screenshot', value: await shot(manage.view, 'manage-downloading') });
        await limit(running, 120000, null);
        stopWatch();
        const row = (await readRows()).find(r => r.name.startsWith('Bitwarden'));
        results.push({ check: 'Bitwarden installed from the store in one click', value: { phases: [...phases], row } });
        results.push({ check: 'installed-state screenshot', value: await shot(manage.view, 'manage-installed') });
      }

      manage.win.close();
      await sleep(500);
    }
  }

  // Closing a window with a popup open used to throw "Object has been destroyed" out of the
  // window's own 'closed' handler, which Electron surfaces as a main-process crash dialog.
  step('closing a window with an action popup open');
  const second = createShellWindow({ url: hostPage });
  second.win.show();
  await sleep(3000);
  await limit(second.chromeView.webContents.executeJavaScript(
    `[...document.querySelectorAll('#tray button')].find(b => b.title.startsWith('API probe'))?.click()`), 5000, 'click timed out');
  await sleep(2500);
  const popupWasOpen = second.extPopup.isOpen;
  let closeError = null;
  const onUncaught = (e) => { closeError = e.message; };
  process.once('uncaughtException', onUncaught);
  second.win.close();
  await sleep(1500);
  process.off('uncaughtException', onUncaught);
  results.push({
    check: 'closing a window with its action popup open does not throw',
    value: closeError ? `THREW: ${closeError}` : popupWasOpen ? 'clean (popup was open)' : 'clean (but the popup was not open, so this proved little)',
  });

  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  for (const r of results) console.log(`- ${r.check}: ${JSON.stringify(r.value)}`);

  // An open popup view keeps the window alive, and app.quit() then never finishes.
  shell.extPopup.destroy();
  shell.win.destroy();
  server.close();
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => {
  app.quit();
  // Last resort, so a wedged renderer cannot hang a test run.
  setTimeout(() => app.exit(process.exitCode || 0), 5000).unref();
});
