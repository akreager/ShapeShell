'use strict';

// Does closing the window leave ShapeShell in the tray, with sign-ins kept as long as a
// browser would keep them and no longer?
//
//   npm run smoke-tray      (about a minute; it puts windows and an icon on your desktop)
//
// It runs the app's real main() with stand-ins for everything outside it: a throwaway
// profile, a local page for Onshape, no SpaceMouse bridge, and scripts/fixtures/vault-probe
// for Bitwarden. The tray icon is found and clicked over D-Bus, as the desktop does it, so
// this needs a desktop that has a tray.

const { app, session, webContents, BaseWindow, BrowserWindow } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { trayIcon, clickTray, clickTrayMenu } = require('./tray-client');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist', 'smoke-tray');
const PROFILE = path.join(OUT, 'profile');
const FIXTURES = path.join(__dirname, 'fixtures');
const ONSHAPE = 'https://cad.onshape.com';

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(PROFILE, { recursive: true });
app.setPath('userData', PROFILE);
// api-probe is here for its popup.
process.env.SHAPESHELL_DEV_EXTENSIONS = ['vault-probe', 'api-probe'].map(f => path.join(FIXTURES, f)).join(path.delimiter);

require('../src/bridge').start = () => {};
// Locking the real screen is not a test's business. src/screen-lock.js is replaced at the
// point where it reports, so everything after that is the app's own.
let sayScreenLocked = null;
require('../src/screen-lock').watch = (onChange) => { sayScreenLocked = onChange; };
const extensions = require('../src/extensions/manager');

// Electron shows an error like these in a message box and waits, and until someone closes it no
// timer runs, the vault's included.
const errors = [];
process.on('uncaughtException', e => errors.push(e.message));

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(test, ms) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value || Date.now() > deadline) return value;
    await sleep(100);
  }
}

let failures = 0;
function check(name, ok, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail === '' ? '' : ` (${detail})`}`);
}
function finish() {
  check('no error in the main process', errors.length === 0, errors.join('; '));
  console.log(failures === 0 ? 'TRAY SMOKE: PASS' : `TRAY SMOKE: ${failures} FAILED`);
  app.exit(failures === 0 ? 0 : 1);
}
setTimeout(() => { check('the run finishes', false, 'gave up after 150 s'); finish(); }, 150000);

const pages = () => webContents.getAllWebContents().filter(w => !w.isDestroyed() && w.getType() !== 'backgroundPage').map(w => w.getURL());
const pageAt = url => webContents.getAllWebContents().find(w => !w.isDestroyed() && w.getURL().includes(url));
const windowUp = () => until(() => BaseWindow.getAllWindows().length > 0 && pageAt(ONSHAPE) && !pageAt(ONSHAPE).isLoading(), 10000);
const action = name => extensions.listActions().find(a => a.name === name);
const vault = () => action('ShapeShell vault probe')?.badgeText;
const unlock = async () => { extensions.click(action('ShapeShell vault probe').id); await until(() => vault() === 'OPEN', 5000); };

// Read from the extension's own storage, not from the badge.
async function storedVault(ses) {
  const win = new BrowserWindow({ show: false, webPreferences: { session: ses } });
  try {
    await win.loadURL(`chrome-extension://${action('ShapeShell vault probe').id}/report.html`);
    return await win.webContents.executeJavaScript(`chrome.storage.session.get('vault').then(s => s.vault)`);
  } finally {
    win.destroy();
  }
}

// Resolves while the vault's worker is stopping: it is still listed as running then, but takes
// nothing any more. Chromium does this after 30 idle seconds; DevTools can ask for it.
async function whileStopping(ses) {
  const win = new BrowserWindow({ show: false, webPreferences: { session: ses } });
  await win.loadURL(`chrome-extension://${action('ShapeShell vault probe').id}/report.html`);
  win.webContents.debugger.attach();
  await win.webContents.debugger.sendCommand('ServiceWorker.enable');
  const stopping = new Promise(resolve => ses.serviceWorkers.on('running-status-changed', e => e.runningStatus === 'stopping' && resolve()));
  win.webContents.debugger.sendCommand('ServiceWorker.stopAllWorkers').then(() => win.destroy());
  await stopping;
}

async function run(ses) {
  check('ShapeShell opens a window', await windowUp());
  const icon = await until(trayIcon, 5000);
  check('it has an icon in the tray', icon);
  if (!icon) return finish();

  await ses.cookies.set({ url: ONSHAPE, name: 'signed-in', value: 'yes' });
  await unlock();
  check('the stand-in vault unlocks', vault() === 'OPEN', vault());

  // Open while the window closes, because its page has to go too.
  await pageAt('toolbar.html').executeJavaScript(`[...document.querySelectorAll('#tray button')].find(b => b.title.startsWith('API probe')).click()`);
  check('an extension popup is open', await until(() => pageAt('popup.html'), 5000));
  BaseWindow.getAllWindows()[0].close();
  await sleep(1500);
  check('closing the window closes every page with it, Onshape\'s and the popup\'s', pages().length === 0 && BaseWindow.getAllWindows().length === 0, pages().join(', '));

  await clickTray(icon);
  check('clicking the tray icon opens a window', await windowUp());
  check('Onshape\'s session cookie is still there', (await ses.cookies.get({ name: 'signed-in' })).length === 1);
  check('the vault is still unlocked', await storedVault(ses) === 'OPEN', await storedVault(ses));

  // Timed from here, with no window, as if the user had closed ShapeShell for the day.
  let awake = true;
  ses.serviceWorkers.on('running-status-changed', () => {
    awake = Object.values(ses.serviceWorkers.getAllRunning()).some(w => w.scope.includes(action('ShapeShell vault probe').id));
  });
  await unlock();
  const unlockedAt = Date.now();
  BaseWindow.getAllWindows()[0].close();
  await sleep(43000);
  check('43 s later the vault is still open and its worker asleep', vault() === 'OPEN' && !awake, `${vault()}, worker ${awake ? 'awake' : 'asleep'}`);
  await until(() => vault() !== 'OPEN', 10000);
  check('the vault locks on its 45 s alarm, with no window open', vault() === 'TIME' && BaseWindow.getAllWindows().length === 0,
    `${vault()} after ${Math.round((Date.now() - unlockedAt) / 100) / 10} s`);

  await unlock();
  check('it unlocks again after the restart that follows a lock', vault() === 'OPEN', vault());
  sayScreenLocked?.(true);
  await until(() => vault() !== 'OPEN', 3000);
  check('the vault locks when the screen does', vault() === 'SCRN', vault());

  await unlock();
  await whileStopping(ses);
  sayScreenLocked?.(true);
  await until(() => vault() !== 'OPEN', 3000);
  check('also when its worker is just stopping', vault() === 'SCRN', vault());
  await sleep(5500); // ShapeShell lets go of a worker it woke after 5 s

  // A second launch finds the first one and leaves.
  const second = spawn(process.execPath, [ROOT, `--user-data-dir=${PROFILE}`], { stdio: 'ignore' });
  const left = new Promise(resolve => second.on('exit', resolve));
  check('starting ShapeShell again opens the window of the one in the tray', await windowUp());
  check('and the second one exits', await Promise.race([left.then(() => true), sleep(5000).then(() => false)]));

  let quit = false;
  app.on('will-quit', (event) => {
    event.preventDefault();
    quit = true;
  });
  await clickTrayMenu(icon, 'Quit');
  check('Quit in the tray menu quits', await until(() => quit, 5000));
  finish();
}

app.whenReady().then(async () => {
  const ses = session.fromPartition('persist:onshape');
  ses.protocol.handle('https', () => new Response('<!doctype html><title>Documents | Onshape stand-in</title>', { headers: { 'content-type': 'text/html' } }));
  await run(ses);
}).catch((e) => { check('the run finishes', false, e.stack); finish(); });

require('../src/main');
