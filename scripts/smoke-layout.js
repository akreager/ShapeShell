'use strict';

// Does a layout chosen in the menu apply from the next start, and does everything it holds work
// from where it then is?
//
//   npm run smoke-layout      (about ten seconds; it puts windows and an icon on your desktop)
//
// It starts the app's real main() five times on one throwaway profile, and each run chooses the
// next one's layout in its own menu. Everything outside the app is a stand-in, as in
// smoke-tray.js. It needs a desktop that has a tray and draws the title bars: Plasma.

const { app, session, webContents, BaseWindow } = require('electron');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'dist', 'smoke-layout');
const PROFILE = path.join(OUT, 'profile');
const RUNS = ['toolbar', 'sidebar', 'tray', 'back', 'gnome'];
const run = process.env.SMOKE_LAYOUT_RUN;

if (!run) {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(PROFILE, { recursive: true });
  const failed = RUNS.filter((name) => {
    console.log(`-- ${name}`);
    const env = { ...process.env, SMOKE_LAYOUT_RUN: name, ...(name === 'gnome' ? { XDG_CURRENT_DESKTOP: 'GNOME' } : {}) };
    return spawnSync(process.execPath, [__filename], { env, stdio: 'inherit' }).status !== 0;
  });
  console.log(failed.length === 0 ? 'LAYOUT SMOKE: PASS' : `LAYOUT SMOKE: FAILED in ${failed.join(', ')}`);
  app.exit(failed.length === 0 ? 0 : 1);
  return;
}

app.setPath('userData', PROFILE);
process.env.XDG_CONFIG_HOME = path.join(OUT, 'config'); // the SpaceMouse panel reads its settings there
process.env.SHAPESHELL_DEV_EXTENSIONS = ['action-probe', 'api-probe'].map(f => path.join(__dirname, 'fixtures', f)).join(path.delimiter);
require('../src/bridge').start = () => {};
const { trayIcon, trayMenu, clickTrayMenu } = require('./tray-client');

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
function check(name, got, want = true) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${ok ? '' : `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`);
}
const finish = () => app.exit(failures === 0 ? 0 : 1);
setTimeout(() => { check('the run finishes', 'gave up after 40 s', ''); finish(); }, 40000);

// ---- a window as the test sees it -----------------------------------------------------

const LABELS = ['Toolbar', 'Menu in Tray Icon', 'Side Bar'];
const NOTE = 'Quit and reopen to apply';
const js = (view, code) => view.webContents.executeJavaScript(code);
const view = (win, url) => win.contentView.children.find(v => v.webContents?.getURL().includes(url));
const at = (v) => { const { x, y, width, height } = v.getBounds(); return [x, y, width, height]; };
const size = (win) => { const { width, height } = win.contentView.getBounds(); return [width, height]; };
const ready = () => until(() => {
  const win = BaseWindow.getAllWindows()[0];
  const page = win && view(win, 'cad.onshape.com');
  return page && !page.webContents.isLoading() && win.contentView.children.every(v => v.webContents.getURL()) && win;
});

async function openMenu(win) {
  await js(view(win, 'toolbar.html'), `document.getElementById('menu').click()`);
  const menu = view(win, 'popover.html');
  await until(() => js(menu, `!document.getElementById('panel').hidden`));
  return menu;
}
const readMenu = menu => js(menu, `(() => {
  const options = [...document.querySelectorAll('[role="menuitemradio"]')], note = document.getElementById('note');
  const { left, top } = document.getElementById('panel').getBoundingClientRect();
  return { shown: !document.getElementById('layouts').hidden, labels: options.map(o => o.textContent),
    chosen: options.filter(o => o.ariaChecked === 'true').map(o => o.textContent), note: note.hidden ? null : note.textContent, corner: [left, top] };
})()`);
async function chooseLayout(menu, label) {
  await js(menu, `[...document.querySelectorAll('[role="menuitemradio"]')].find(o => o.textContent === '${label}').click()`);
  await until(async () => (await readMenu(menu)).chosen[0] === label);
  const { chosen, note } = await readMenu(menu);
  return { chosen, note, open: menu.getVisible() };
}
const closeMenu = menu => js(menu, 'window.menuApi.close()');

/** The popup of the API probe, once it has settled at its own size. */
async function popup(win) {
  const open = await until(() => view(win, 'popup.html'));
  if (!open) return null;
  let last = '';
  await until(async () => { const now = String(at(open)); const same = now === last; last = now; await sleep(200); return same; });
  return open;
}
const keepsInside = ([x, y, width, height], [w, h]) => x >= 0 && y >= 0 && x + width <= w - 8 && y + height <= h - 8;

// ---- the runs -------------------------------------------------------------------------

const runs = {
  async toolbar(win) {
    const [w, h] = size(win);
    check('a new profile has the toolbar above Onshape', [at(view(win, 'toolbar.html')), at(view(win, 'cad.onshape.com'))], [[0, 0, w, 32], [0, 32, w, h - 32]]);
    const menu = await openMenu(win);
    const { labels, chosen, note } = await readMenu(menu);
    check('the menu offers the three layouts, with this one chosen', { labels, chosen, note }, { labels: LABELS, chosen: ['Toolbar'], note: null });
    check('choosing another says when it applies, in the open menu', await chooseLayout(menu, 'Side Bar'), { chosen: ['Side Bar'], note: NOTE, open: true });
    check('choosing this one again takes that back', await chooseLayout(menu, 'Toolbar'), { chosen: ['Toolbar'], note: null, open: true });
    await chooseLayout(menu, 'Side Bar');
    await js(menu, `document.querySelector('[data-act="newWindow"]').click()`);
    const second = await until(() => BaseWindow.getAllWindows().find(other => other !== win && view(other, 'toolbar.html') && view(other, 'cad.onshape.com')));
    await until(() => at(view(second, 'cad.onshape.com'))[1] > 0);
    check('until the restart, new windows still have the toolbar', at(view(second, 'cad.onshape.com')).slice(0, 2), [0, 32]);
  },

  async sidebar(win) {
    const [w, h] = size(win);
    const bar = view(win, 'toolbar.html');
    check('the next start has a bar at the side, beside Onshape and not over it', [at(bar), at(view(win, 'cad.onshape.com'))], [[0, 0, 33, h], [33, 0, w - 33, h]]);
    const icons = await until(async () => { const found = await js(bar, `[...document.querySelectorAll('button')].map(b => { const r = b.getBoundingClientRect(); return { title: b.title, x: r.x, y: r.y, width: r.width }; }).sort((a, b) => a.y - b.y)`); return found.length === 3 && found; });
    check('the menu button is at the top, and the icons are below it, all inside the bar',
      [icons.map(i => i.title), icons.every(i => i.x >= 0 && i.x + i.width <= 32)], [['Main menu', 'Action probe: ready', 'API probe'], true]);

    await js(bar, `document.querySelector('[title="API probe"]').click()`);
    const opened = await popup(win);
    check('an extension\'s popup stands beside its icon', opened && [...at(opened).slice(0, 2), keepsInside(at(opened), [w, h])], [41, Math.round(icons[2].y), true]);

    const menu = await openMenu(win);
    check('the menu opens beside its button, and closes the popup', [(await readMenu(menu)).corner, Boolean(view(win, 'popup.html'))], [[34, 6], false]);
    await js(menu, `document.querySelector('[data-act="spaceMouse"]').click()`);
    const panel = await until(() => view(win, 'spacemouse.html')?.getVisible() && view(win, 'spacemouse.html'));
    check('the SpaceMouse panel opens beside the bar', panel && at(panel).slice(0, 2), [41, 8]);
    check('the choice for the next start is saved', await chooseLayout(await openMenu(win), 'Menu in Tray Icon'), { chosen: ['Menu in Tray Icon'], note: NOTE, open: true });
  },

  async tray(win) {
    const [w, h] = size(win);
    check('the window is Onshape\'s alone', [win.contentView.children.length, at(view(win, 'cad.onshape.com'))], [1, [0, 0, w, h]]);
    const icon = await until(trayIcon);
    const menu = () => trayMenu(icon);
    const entry = async label => (await menu()).find(e => e.label.startsWith(label));
    await until(async () => (await entry('Action probe'))?.label.includes('ready'));
    check('the tray icon has the whole menu, the extensions with their badges included', (await menu()).map(e => e.label), ['Open ShapeShell',
      'Back', 'Forward', 'Reload', 'Documents', 'New Window', 'Action probe: ready (7)', 'API probe', 'SpaceMouse…', 'Manage Extensions…',
      'Layout', ...LABELS, 'Quit']);
    check('with the extensions\' icons and the chosen layout', [(await entry('Action probe')).icon, (await menu()).filter(e => e.checked).map(e => e.label)], [true, ['Menu in Tray Icon']]);

    const page = view(win, 'cad.onshape.com').webContents;
    check('there is no going back from the first page', [(await entry('Back')).enabled, (await entry('Forward')).enabled], [false, false]);
    await page.loadURL('https://cad.onshape.com/documents/second');
    await until(async () => (await entry('Back')).enabled);
    await clickTrayMenu(icon, 'Back');
    check('Back goes back, and Forward is then offered', [await until(() => !page.getURL().endsWith('second')), await until(async () => (await entry('Forward')).enabled)], [true, true]);

    await clickTrayMenu(icon, 'API probe');
    const opened = await popup(win);
    const [x, y, width] = opened ? at(opened) : [];
    check('an extension opens its popup in the corner of the window', opened && [x + width, y, keepsInside(at(opened), [w, h]), opened.webContents.isFocused()], [w - 8, 8, true, true]);
    await clickTrayMenu(icon, 'Action probe: ready (7)');
    check('one without a popup hears the click, and the menu follows its badge', Boolean(await until(async () => (await entry('Action probe'))?.label.endsWith('(OK)'))));
    await clickTrayMenu(icon, 'SpaceMouse…');
    const panel = await until(() => view(win, 'spacemouse.html')?.getVisible() && view(win, 'spacemouse.html'));
    check('so does the SpaceMouse panel', panel && [at(panel)[0] + at(panel)[2], at(panel)[1]], [w - 8, 8]);

    await clickTrayMenu(icon, 'Manage Extensions…');
    const manage = await until(() => webContents.getAllWebContents().find(c => !c.isDestroyed() && c.getURL().includes('manage.html') && !c.isLoading()));
    check('the Manage window says where pinned extensions are', manage && await manage.executeJavaScript(`document.getElementById('pins').textContent`), 'tray menu');

    win.close();
    await until(() => BaseWindow.getAllWindows().length === 0);
    const off = (await until(async () => !(await entry('Reload')).enabled && menu())).filter(e => !e.enabled).map(e => e.label.split(':')[0]);
    check('with no window open, what needs one is off', off, ['Back', 'Forward', 'Reload', 'Documents', 'Action probe', 'API probe', 'SpaceMouse…']);
    await clickTrayMenu(icon, 'New Window');
    check('New Window then opens one, and it is all on again', [Boolean(await ready()), await until(async () => (await entry('Reload')).enabled)], [true, true]);

    await clickTrayMenu(icon, 'Toolbar');
    check('the way back is in the same menu', (await until(async () => (await entry('Quit and reopen')) && menu())).filter(e => e.checked || !e.enabled).map(e => e.label), ['Back', 'Forward', 'Toolbar', NOTE]);
  },

  async back(win) {
    check('the toolbar is back', at(view(win, 'cad.onshape.com')).slice(0, 2), [0, 32]);
    check('and the tray icon has its short menu', (await trayMenu(await until(trayIcon))).map(e => e.label), ['Open ShapeShell', 'Quit']);
    const menu = await openMenu(win);
    await closeMenu(menu);
    await chooseLayout(menu, 'Side Bar');
  },

  // The side bar is saved now, but where nobody else draws a title bar the toolbar is that bar.
  async gnome(win) {
    check('without a title bar from the desktop, the toolbar stays', at(view(win, 'cad.onshape.com')).slice(0, 2), [0, 32]);
    check('and the menu offers no layouts', (await readMenu(await openMenu(win))).shown, false);
  },
};

app.whenReady().then(async () => {
  session.fromPartition('persist:onshape').protocol.handle('https', () => new Response(
    '<!doctype html><title>Onshape stand-in</title><body style="background:#e8ebee">', { headers: { 'content-type': 'text/html' } }));
  const win = await ready();
  check('ShapeShell opens a window', Boolean(win));
  await sleep(500);
  if (win) await runs[run](win);
  finish();
}).catch((e) => { check('the run finishes', e.stack, ''); finish(); });

require('../src/main');
