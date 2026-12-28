'use strict';

// The SpaceMouse panel: speeds, dead zones and axis options, set with the puck in hand.
//
// It lies over the Onshape page rather than in a window of its own. Onshape follows the puck
// only while its page has the keyboard focus, so the panel never keeps it: it opens without
// taking it, and gives it back after each change made with the pointer. The next push of the
// puck already shows the difference, because the running bridge re-reads its settings.

const { WebContentsView, ipcMain } = require('electron');
const path = require('node:path');
const bridge = require('./bridge');
const desktop = require('./desktop');
const layouts = require('./layouts');

const panels = new Map(); // webContents.id of an open panel -> the panel

class SpaceMousePanel {
  /** `below` is the view the panel must stay under, if any: the menu opens in the same corner. */
  constructor({ win, contentView, below, cornerRadius }) {
    Object.assign(this, { win, contentView, below, cornerRadius });
    this.view = null;
    this.size = { width: 0, height: 0 };
  }

  open() {
    if (this.view) return;
    const view = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, 'chrome', 'spacemouse-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    this.view = view;
    view.setBackgroundColor('#00000000');
    view.setBorderRadius(this.cornerRadius);
    view.setVisible(false); // until the page has its values and knows its size
    desktop.dress(view.webContents);
    panels.set(view.webContents.id, this);
    this.win.contentView.addChildView(view, this.below ? this.win.contentView.children.indexOf(this.below) : undefined);
    view.webContents.loadFile(path.join(__dirname, 'chrome', 'spacemouse.html'));
  }

  resize(width, height) {
    if (!this.view || !(width > 0 && height > 0)) return;
    this.size = { width: Math.ceil(width), height: Math.ceil(height) };
    this.layout();
    if (this.view.getVisible()) return;
    this.view.setVisible(true);
    this.focusOnshape(); // a page takes the focus when it loads
  }

  layout() {
    if (!this.view || this.win.isDestroyed()) return;
    this.view.setBounds(layouts.place(this.win, this.size));
  }

  focusOnshape() {
    if (!this.contentView.webContents?.isDestroyed()) this.contentView.webContents?.focus();
  }

  /** Also called once the window has closed, when only the page is left to clean up. */
  close() {
    if (!this.view) return;
    const page = this.view.webContents;
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(this.view);
    this.view = null;
    if (!page || page.isDestroyed()) return;
    panels.delete(page.id);
    page.close();
    this.focusOnshape();
  }
}

function registerSpaceMouseIpc() {
  // Only the panel's own top frame may call these.
  const panelFor = event => (event.senderFrame === event.sender.mainFrame ? panels.get(event.sender.id) : undefined);
  const attempt = async (work) => {
    try {
      return await work();
    } catch (e) {
      console.error('[spacemouse]', e.message);
      return { error: e.message };
    }
  };

  ipcMain.handle('spacemouse:settings', event => panelFor(event) && attempt(bridge.settings));
  ipcMain.handle('spacemouse:save', (event, values) => panelFor(event) && attempt(() => bridge.saveSettings(values)));
  ipcMain.on('spacemouse:resize', (event, width, height) => panelFor(event)?.resize(width, height));
  ipcMain.on('spacemouse:release', event => panelFor(event)?.focusOnshape());
  ipcMain.on('spacemouse:close', event => panelFor(event)?.close());
}

module.exports = { SpaceMousePanel, registerSpaceMouseIpc };
