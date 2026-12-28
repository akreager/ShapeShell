'use strict';

// Does the SpaceMouse panel show, save and apply the bridge's settings?
//
//   npm run smoke-spacemouse      (a few seconds; quit ShapeShell first, for the bridge's port)
//
// It opens the panel from the menu of a real ShapeShell window and works it with real clicks
// and keys, against the real bridge and a throwaway settings file. Whether a setting then
// moves the model as it should is tested in the bridge: see scripts/bridge-patches/0002.

const { app, session, webContents } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'dist', 'smoke-spacemouse');
const CONFIG = path.join(OUT, 'config', 'spacemouse-bridge', 'config.json');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
app.setPath('userData', path.join(OUT, 'profile'));
process.env.XDG_CONFIG_HOME = path.join(OUT, 'config');
process.env.SHAPESHELL_TEST_HARNESS = '1';

const main = require('../src/main');
const bridge = require('../src/bridge');
const { registerSpaceMouseIpc } = require('../src/spacemouse-panel');

// A calibration, an old file's single dead zone, and a key the bridge does not know.
const BEFORE = { version: 3, fullScale: 341, rotationFullScale: 329, calibratedAt: '2026-01-02T03:04:05Z', deadzone: 0.08, panSpeed: 1.5, note: 'mine' };
const write = text => fs.writeFileSync(CONFIG, text);
const read = () => JSON.parse(fs.readFileSync(CONFIG, 'utf8'));

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(test, ms = 5000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value || Date.now() > deadline) return value;
    await sleep(50);
  }
}
let failures = 0;
function check(name, ok, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail === '' ? '' : ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})`}`);
}
function finish() {
  bridge.stop();
  console.log(failures === 0 ? 'SPACEMOUSE SMOKE: PASS' : `SPACEMOUSE SMOKE: ${failures} FAILED`);
  setTimeout(() => app.exit(failures === 0 ? 0 : 1), 300);
}
setTimeout(() => { check('the run finishes', false, 'gave up after 60 s'); finish(); }, 60000);
app.on('window-all-closed', () => {});

async function run() {
  if (execFileSync('ss', ['-ltn'], { encoding: 'utf8' }).includes(`${bridge.BRIDGE_HOST}:${bridge.BRIDGE_PORT} `)) {
    check('the bridge\'s port is free', false, 'quit ShapeShell first');
    return finish();
  }
  session.fromPartition(main.PARTITION).protocol.handle('https', () => new Response(
    '<!doctype html><title>Onshape stand-in</title><body style="background:#e8ebee">', { headers: { 'content-type': 'text/html' } }));
  main.registerIpc();
  registerSpaceMouseIpc();
  write(JSON.stringify(BEFORE));
  bridge.start();
  const log = () => fs.readFileSync(path.join(app.getPath('userData'), 'bridge.log'), 'utf8');
  const pid = () => fs.readFileSync(path.join(app.getPath('userData'), 'bridge.pid'), 'utf8').split('\n')[0];
  const pidBefore = pid();
  const reloads = () => log().split('settings re-read').length - 1;

  const shell = main.createShellWindow();
  shell.win.show();
  await until(() => !shell.contentView.webContents.isLoading());
  await sleep(700);

  const openPanel = async () => {
    shell.chromeView.webContents.executeJavaScript(`document.getElementById('menu').click()`);
    await until(() => shell.popoverView.getVisible());
    shell.popoverView.webContents.executeJavaScript(`document.querySelector('[data-act="spaceMouse"]').click()`);
    return until(() => shell.mousePanel.view?.getVisible());
  };
  check('SpaceMouse… in the menu opens the panel', await openPanel());
  await sleep(300);
  const page = shell.mousePanel.view.webContents;
  const js = code => page.executeJavaScript(code);
  const input = name => `document.querySelector('[aria-label="${name}"]') ?? [...document.querySelectorAll('label')].find(l => l.textContent === '${name}').firstChild`;
  // Sent events skip the step where a press moves the focus to the view under the pointer.
  const click = async (name) => {
    page.focus();
    const { x, y } = await js(`(() => { const r = (${input(name)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    for (const type of ['mouseDown', 'mouseUp']) page.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
    await sleep(250);
  };
  const key = async (keyCode) => {
    page.sendInputEvent({ type: 'keyDown', keyCode });
    if (keyCode.length === 1) page.sendInputEvent({ type: 'char', keyCode });
    page.sendInputEvent({ type: 'keyUp', keyCode });
    await sleep(80);
  };
  const onshapeFocused = () => shell.contentView.webContents.isFocused();

  const shown = await js(`Object.fromEntries([...document.querySelectorAll('input')].map(i => [i.ariaLabel || i.parentNode.textContent, i.type === 'checkbox' ? i.checked : i.value]))`);
  check('it shows the settings in force, one old dead zone standing for both',
    shown['Translate, exact value'] === '1.50' && shown.Translate === '1.5' && shown['Zoom, exact value'] === '1.20'
      && shown['Translation/Zoom, exact value'] === '0.08' && shown['Rotation, exact value'] !== undefined && shown['Swap Y/Z axes'] === false, shown);
  const { width: winW, height: winH } = shell.win.contentView.getBounds();
  const b = shell.mousePanel.view.getBounds();
  check('it sits under the menu button, inside the window', b.x + b.width === winW - 8 && b.y === main.TOOLBAR_HEIGHT + 8 && b.y + b.height < winH, b);
  check('it leaves the keyboard focus with Onshape', onshapeFocused());
  fs.writeFileSync(path.join(OUT, 'panel.png'), (await page.capturePage()).toPNG());

  await click('Invert Y axis');
  await until(() => reloads() === 1);
  check('a tick is saved, and the running bridge re-reads its settings', read().invertY === true && reloads() === 1 && pid() === pidBefore, { invertY: read().invertY, reloads: reloads() });
  check('the rest of the file is untouched', ['fullScale', 'rotationFullScale', 'calibratedAt', 'note', 'panSpeed'].every(k => read()[k] === BEFORE[k]), read());
  check('after a click the focus is back with Onshape, for the puck', onshapeFocused());

  await click('Translate');
  const middle = read().panSpeed;
  check('a click on a slider sets it', Math.abs(middle - 2.55) < 0.2, middle);
  await click('Zoom, exact value');
  check('a click in a number box keeps the focus there, for typing', !onshapeFocused() && page.isFocused());
  await js(`(${input('Zoom, exact value')}).select()`);
  for (const c of ['9', '9']) await key(c);
  await key('Enter');
  await until(() => read().zoomSpeed === 5);
  check('a typed number is held to the range and saved, and Enter gives the focus back', read().zoomSpeed === 5 && onshapeFocused(), read().zoomSpeed);

  page.focus();
  await js(`(${input('Rotation')}).focus()`);
  await key('Right');
  check('an arrow key moves a slider by a step and keeps the focus for the next one', read().rotateSpeed === 1.65 && page.isFocused(), read().rotateSpeed);

  await js(`document.getElementById('defaults').click()`);
  await until(() => read().panSpeed === 0.9);
  check('Defaults restores the panel\'s settings and keeps the calibration',
    read().panSpeed === 0.9 && read().zoomSpeed === 1.2 && read().deadzone === 0.06 && read().invertY === false && read().fullScale === BEFORE.fullScale, read());

  // The menu opens in the same corner and must not end up behind the panel.
  await shell.chromeView.webContents.executeJavaScript(`document.getElementById('menu').click()`);
  await until(() => shell.popoverView.getVisible());
  const views = shell.win.contentView.children;
  check('the menu opens over the panel', views.indexOf(shell.popoverView) > views.indexOf(shell.mousePanel.view));
  await shell.popoverView.webContents.executeJavaScript('window.menuApi.close()');

  await js(`document.getElementById('close').click()`).catch(() => {});
  await until(() => page.isDestroyed());
  check('Close closes it and gives the focus back', shell.mousePanel.view === null && page.isDestroyed() && onshapeFocused());

  write('{"panSpeed": ');
  await openPanel();
  await sleep(200);
  const broken = await shell.mousePanel.view.webContents.executeJavaScript(`({ error: document.getElementById('error').textContent, inputs: document.querySelectorAll('input').length })`);
  check('a settings file that cannot be read is reported, not replaced', /unexpected end of JSON/.test(broken.error) && broken.inputs === 0 && fs.readFileSync(CONFIG, 'utf8') === '{"panSpeed": ', broken);

  fs.rmSync(CONFIG);
  shell.mousePanel.close();
  await openPanel();
  await shell.mousePanel.view.webContents.executeJavaScript(`[...document.querySelectorAll('label')].find(l => l.textContent === 'Swap Y/Z axes').click()`);
  await until(() => fs.existsSync(CONFIG));
  check('with no settings file yet, the first change makes one', fs.existsSync(CONFIG) && read().swapYZ === true && read().panSpeed === 0.9 && read().calibratedAt === undefined, fs.existsSync(CONFIG) && read());

  shell.win.close();
  await sleep(500);
  check('closing the window closes the panel\'s page too', webContents.getAllWebContents().filter(w => !w.isDestroyed()).length === 0);
  finish();
}

app.whenReady().then(run).catch((e) => { check('the run finishes', false, e.stack); finish(); });
