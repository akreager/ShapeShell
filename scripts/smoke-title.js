'use strict';

// Does the window's title start with the type of the open Onshape tab, and go straight from one
// type to the next?
//
//   npm run smoke-title      (about 15 s; it puts one window on your desktop)
//
// A stand-in for Onshape switches tabs the way the real one was seen doing it: a passing title,
// the final title, the address, and only later the tab bar, which shows one folder at a time.

const { app, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'dist', 'smoke-title');
fs.rmSync(OUT, { recursive: true, force: true });
app.setPath('userData', path.join(OUT, 'profile'));
process.env.SHAPESHELL_TEST_HARNESS = '1';
const main = require('../src/main');

// Name, icon name, type, folder. "Assembly Studio 1" is named to mislead, and "Renamed" is as if
// Onshape had moved the type somewhere else.
const TABS = {
  housing: ['Housing', 'partstudio', 'Part Studio', 1],
  frame: ['Frame', 'assembly', 'Assembly Studio', 1],
  sizes: ['Sizes', 'variable-studio-element', 'Variable Studio', 2],
  sheet: ['Assembly Studio 1', 'drawing', 'Drawing', 2],
  thread: ['Thread', 'feature-studio-element', 'Feature Studio', 1],
  steels: ['Steels', 'material-library-element', 'Material Library', 2],
  manual: ['Manual.pdf', 'blob-element', null, 2],
  renamed: ['Renamed', null, null, 1],
};
const page = `<!doctype html><title>Owned by me | Documents</title><div id="bar"></div><script>
  const TABS = ${JSON.stringify(TABS)}, address = t => '/documents/d0/w/w0/e/' + t;
  const item = (id, icon, open) => '<tab-list-item class="os-tab-bar-tab' + (open ? ' active' : '') + '" data-id="' + id + '"' + (icon ? ' data-icon-src="' + icon + '"' : '') + '></tab-list-item>';
  const fill = open => { bar.innerHTML = item('folder', 'folder', true)
    + Object.entries(TABS).filter(([, tab]) => tab[3] === TABS[open][3]).map(([id, [, icon]]) => item(id, icon, id === open)).join(''); };
  let bars; // a later switch replaces an earlier one that the tab bar has not caught up with
  function show(id, after) { document.title = TABS[id][0]; document.title = 'Gearbox | ' + TABS[id][0]; history.pushState(null, '', address(id)); clearTimeout(bars); bars = setTimeout(fill, after, id); }
  function documents() { clearTimeout(bars); bar.innerHTML = ''; history.pushState(null, '', '/documents'); document.title = 'Owned by me | Documents'; }
</script>`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${ok ? '' : `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`);
}
function finish() {
  console.log(failures === 0 ? 'TITLE SMOKE: PASS' : `TITLE SMOKE: ${failures} FAILED`);
  app.exit(failures === 0 ? 0 : 1);
}
setTimeout(() => { check('the run finishes', 'gave up after 60 s', ''); finish(); }, 60000);
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  session.fromPartition(main.PARTITION).protocol.handle('https', () => new Response(page, { headers: { 'content-type': 'text/html' } }));
  main.registerIpc();
  const { win, contentView, chromeView } = main.createShellWindow({ url: 'https://cad.onshape.com/documents' });

  // Every name the window has had since the last look.
  let names = [];
  const setTitle = win.setTitle.bind(win);
  win.setTitle = (t) => { if (t !== names.at(-1)) names.push(t); setTitle(t); };
  const after = async (code, ms) => {
    names = [win.getTitle()];
    await contentView.webContents.executeJavaScript(code);
    await sleep(ms);
    return names.slice(1);
  };
  const called = id => `${[TABS[id][2], 'Gearbox', TABS[id][0]].filter(Boolean).join(' | ')} — ShapeShell`;

  win.show();
  await sleep(1500);
  check('the documents page has no type', win.getTitle(), 'Owned by me | Documents — ShapeShell');
  check('a document that is slow to open: its name at once, the type when the tab bar is there',
    await after(`show('housing', 1500)`, 2600), ['Gearbox | Housing — ShapeShell', called('housing')]);
  check('the toolbar shows the same', await chromeView.webContents.executeJavaScript(`document.getElementById('title').textContent`), 'Part Studio | Gearbox | Housing');
  for (const id of ['frame', 'sizes', 'sheet', 'thread', 'steels', 'housing']) {
    check(`to ${TABS[id][2]}, in one step`, await after(`show('${id}', 200)`, 700), [called(id)]);
  }
  const quick = await after(`show('frame', 200); setTimeout(show, 120, 'sizes', 200); setTimeout(show, 240, 'sheet', 200)`, 1100);
  check('three quick switches end on the last one', quick.at(-1), called('sheet'));
  check('with no wrong name on the way', quick.filter(n => !['frame', 'sizes', 'sheet'].map(called).includes(n)), []);
  check('a renamed tab keeps its type', await after(`document.title = 'Gearbox | Plate'`, 400), ['Drawing | Gearbox | Plate — ShapeShell']);
  check('a kind of tab without a type of its own', await after(`show('manual', 200)`, 700), [called('manual')]);
  check('and from there to one that has, in one step', await after(`show('frame', 200)`, 700), [called('frame')]);
  check('a tab bar that stops saying the type: the name alone, after a second', await after(`show('renamed', 200)`, 1500), [called('renamed')]);
  check('back to the documents page', await after('documents()', 400), ['Owned by me | Documents — ShapeShell']);

  const errors = [];
  for (const event of ['uncaughtException', 'unhandledRejection']) process.on(event, (e) => errors.push(e.message));
  await after(`show('frame', 5000)`, 300);
  win.close();
  await sleep(1200);
  check('closing the window while a document opens ends the look-up without an error', errors, []);
  finish();
});
