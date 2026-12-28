'use strict';

// Fits ShapeShell's own chrome to the desktop it runs on.
//
// Plasma draws a real title bar for a window that asks for one, so there ShapeShell asks,
// and its toolbar sits under that bar the way a KDE application's does: in the same colours
// and font. GNOME draws no title bars for anyone, so there the toolbar stays the title bar
// (see createShellWindow), and every page keeps the colours written in its own CSS.
//
// The colours come from the desktop portal, which hands out KDE's settings inside the
// Flatpak too, with no extra permission. gdbus asks for them (8 ms), so there is no D-Bus
// library to ship; the Flatpak runtime has it.

const { app, nativeTheme } = require('electron');
const { execFile } = require('node:child_process');

const drawsTitleBars = (process.env.XDG_CURRENT_DESKTOP || '').split(':').includes('KDE');

// The one Chromium switch ShapeShell sets, and only next to a title bar KWin draws. Chromium
// tags its windows as sRGB, and KWin then lightens their dark tones: a toolbar painted the
// title bar's own #292c30 came out as #2d3033 (measured on Plasma 6.8). Untagged, like the
// title bar, it comes out as #292c30.
if (drawsTitleBars) {
  const off = app.commandLine.getSwitchValue('disable-features');
  app.commandLine.appendSwitch('disable-features', [off, 'WaylandWpColorManagerV1'].filter(Boolean).join(','));
}

let colors = null; // null until KDE's were read, and always null elsewhere
let css = '';
const pages = new Map(); // webContents -> key of the stylesheet inserted into it
const listeners = new Set();

function readSettings() {
  return new Promise((resolve) => {
    execFile('gdbus', ['call', '--session',
      '--dest', 'org.freedesktop.portal.Desktop',
      '--object-path', '/org/freedesktop/portal/desktop',
      '--method', 'org.freedesktop.portal.Settings.ReadAll', "['org.kde.kdeglobals.*']",
    ], { timeout: 3000, maxBuffer: 1 << 20 }, (error, stdout) => {
      if (error) console.error('[desktop] could not read the desktop colours:', error.message);
      resolve(error ? null : parse(stdout));
    });
  });
}

// gdbus prints {'org.kde.kdeglobals.Colors:Header': {'BackgroundNormal': <'41,44,48'>, …}, …}
function parse(text) {
  const groups = {};
  for (const [, name, body] of text.matchAll(/'org\.kde\.kdeglobals\.([^']+)': \{([^}]*)\}/g)) {
    groups[name] = Object.fromEntries([...body.matchAll(/'([^']+)': <'([^']*)'>/g)].map(([, k, v]) => [k, v]));
  }
  return groups;
}

// KDE writes a colour as "41,44,48", with an alpha at times, or as "#292c30".
function hex(value) {
  if (/^#[0-9a-f]{6}$/i.test(value || '')) return value.toLowerCase();
  const parts = (value || '').split(',').slice(0, 3).map(Number);
  if (parts.length !== 3 || !parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) return null;
  return `#${parts.map(n => n.toString(16).padStart(2, '0')).join('')}`;
}

function colorsFrom(groups) {
  const pick = (group, key) => hex(groups?.[group]?.[key]);
  const window = pick('Colors:Window', 'BackgroundNormal');
  const text = pick('Colors:Window', 'ForegroundNormal');
  if (!window || !text) return null;
  const dim = pick('Colors:Window', 'ForegroundInactive') || text;
  const hasHeader = Boolean(pick('Colors:Header', 'BackgroundNormal'));
  return {
    window,
    text,
    dim,
    view: pick('Colors:View', 'BackgroundNormal') || window,
    button: pick('Colors:Button', 'BackgroundNormal') || window,
    highlight: pick('Colors:Selection', 'BackgroundNormal') || text,
    link: pick('Colors:Window', 'ForegroundLink') || text,
    good: pick('Colors:Window', 'ForegroundPositive') || text,
    warn: pick('Colors:Window', 'ForegroundNeutral') || text,
    bad: pick('Colors:Window', 'ForegroundNegative') || text,
    // KWin's own title bar colours. A scheme without header colours uses the older ones, and
    // the portal leaves out a header's inactive colour, which in KDE's schemes is the window's.
    header: hasHeader ? pick('Colors:Header', 'BackgroundNormal') : pick('WM', 'activeBackground') || window,
    headerText: (hasHeader ? pick('Colors:Header', 'ForegroundNormal') : pick('WM', 'activeForeground')) || text,
    headerInactive: hasHeader ? window : pick('WM', 'inactiveBackground') || window,
    headerTextInactive: (hasHeader ? pick('Colors:Header', 'ForegroundInactive') : pick('WM', 'inactiveForeground')) || dim,
  };
}

// "Noto Sans,10,…": the family and its size in points. KDE leaves it out when unchanged.
function fontFrom(groups) {
  const [family, size] = (groups?.General?.font || 'Noto Sans,10').split(',');
  const points = Number(size);
  return { family: family.replace(/["\\]/g, ''), points: points > 0 && points < 40 ? points : 10 };
}

// Every page of ours maps these onto its own variables, and falls back to its own colours
// where they are missing. KWin's title bar carries the title, so ours goes.
function stylesheet(groups) {
  if (!drawsTitleBars) return '';
  const font = fontFrom(groups);
  const values = {
    ...colors,
    // The Breeze style's own mixes: a hovered button gets an outline, a pressed button or a
    // chosen menu item a third of the highlight behind it, and lines are a fifth text.
    ...(colors ? {
      hover: 'transparent',
      press: `color-mix(in srgb, ${colors.highlight} 33%, transparent)`,
      line: `color-mix(in srgb, ${colors.window}, ${colors.text} 20%)`,
      headerLine: `color-mix(in srgb, ${colors.header}, ${colors.headerText} 20%)`,
    } : {}),
    radius: '5px',
    fontFamily: `"${font.family}"`,
    fontSize: `${font.points}pt`,
  };
  const variables = Object.entries(values)
    .map(([name, value]) => `--desktop-${name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}: ${value};`);
  return `:root { ${variables.join(' ')} } .titlebar { display: none !important; } .title { visibility: hidden; }`;
}

/** Reads the desktop's colours, and passes them on if they changed. */
async function refresh() {
  if (!drawsTitleBars) return;
  const groups = await readSettings();
  if (!groups && css) return; // keep what we have over nothing
  colors = colorsFrom(groups);
  const next = stylesheet(groups);
  if (next === css) return;
  css = next;
  for (const contents of pages.keys()) insert(contents);
  for (const listener of listeners) listener();
}

async function insert(contents) {
  if (contents.isDestroyed()) return;
  const previous = pages.get(contents);
  try {
    pages.set(contents, await contents.insertCSS(css));
    if (previous) await contents.removeInsertedCSS(previous);
  } catch { /* the page went away or navigated; dom-ready inserts it again */ }
}

/** Keeps one of ShapeShell's own pages in the desktop's colours. Never the Onshape page. */
function dress(contents) {
  if (!drawsTitleBars) return;
  pages.set(contents, null);
  contents.on('dom-ready', () => {
    pages.set(contents, null); // a new document has none of the old one's stylesheets
    insert(contents);
  });
  contents.once('destroyed', () => pages.delete(contents));
}

// A light/dark switch announces itself, up to 10 ms before the portal has the new colours
// (measured), so they are read a moment later. Any other change of colour scheme is picked up
// when a ShapeShell window next takes focus, since the user was in System Settings to make it.
if (drawsTitleBars) {
  let timer = null;
  nativeTheme.on('updated', () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 300);
  });
}

module.exports = {
  drawsTitleBars,
  refresh,
  dress,
  colors: () => colors,
  onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
};
