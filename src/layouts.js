'use strict';

// Where the menu and the extension icons live: in a toolbar across the top of the window, in
// the tray icon's menu, or in a bar down the side. The menu offers the choice, and it applies
// from the next start.
//
// There is a choice only where the desktop draws the title bar. Elsewhere the toolbar is the
// title bar, and a window without it could be neither moved nor closed.

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const desktop = require('./desktop');

// `pins` is what the Manage Extensions window calls the place a pinned extension appears in.
const LAYOUTS = {
  toolbar: { label: 'Toolbar', pins: 'toolbar' },
  tray: { label: 'Menu in Tray Icon', pins: 'tray menu' },
  sidebar: { label: 'Side Bar', pins: 'side bar' },
};
const TOOLBAR_HEIGHT = 32;
const SIDEBAR_WIDTH = 33; // the same 32, and the line that parts it from Onshape
const MARGIN = 8;

const file = () => path.join(app.getPath('userData'), 'settings.json');

let running = null; // the layout of this run, read once
let chosen = null; // the layout of the next one

function current() {
  if (!running) {
    let saved;
    try {
      saved = JSON.parse(fs.readFileSync(file(), 'utf8')).layout;
    } catch { /* nothing chosen yet */ }
    running = desktop.drawsTitleBars && Object.hasOwn(LAYOUTS, saved) ? saved : 'toolbar';
    chosen = running;
  }
  return running;
}

function choose(name) {
  if (!menu() || !Object.hasOwn(LAYOUTS, name)) return;
  try {
    fs.writeFileSync(file(), JSON.stringify({ layout: name }, null, 2));
    chosen = name;
  } catch (e) {
    console.error('[layouts] could not save the choice:', e.message);
  }
}

/** What the menu shows, or null where there is nothing to choose. */
function menu() {
  if (!desktop.drawsTitleBars) return null;
  const now = current();
  return {
    options: Object.entries(LAYOUTS).map(([name, { label }]) => ({ name, label, chosen: name === chosen })),
    note: chosen === now ? null : 'Quit and reopen to apply',
  };
}

/** Onshape's part of the window. Nothing of ours lies on it but what the user opens. */
function pageArea({ width, height }) {
  const x = current() === 'sidebar' ? SIDEBAR_WIDTH : 0;
  const y = current() === 'toolbar' ? TOOLBAR_HEIGHT : 0;
  return { x, y, width: Math.max(0, width - x), height: Math.max(0, height - y) };
}

/**
 * Where something the user opened goes: at `anchor`, the point its button gave, kept inside
 * Onshape's part of the window. Without an anchor it goes to the corner the menu is in.
 */
function place(win, size, anchor = current() === 'sidebar' ? { left: 0, top: 0 } : { right: Infinity, top: 0 }) {
  const area = pageArea(win.contentView.getBounds());
  const width = Math.min(size.width, Math.max(0, area.width - 2 * MARGIN));
  const height = Math.min(size.height, Math.max(0, area.height - 2 * MARGIN));
  const within = (value, start, room) => Math.round(Math.max(start + MARGIN, Math.min(value, start + room - MARGIN)));
  return {
    x: within(anchor.left ?? anchor.right - width, area.x, area.width - width),
    y: within(anchor.top, area.y, area.height - height),
    width,
    height,
  };
}

module.exports = {
  TOOLBAR_HEIGHT,
  current,
  choose,
  menu,
  pageArea,
  place,
  pinsAppearIn: () => LAYOUTS[current()].pins,
};
