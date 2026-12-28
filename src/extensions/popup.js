'use strict';

// The extension action popup: one host per ShapeShell window (extensions phase 1).
//
// Chrome sizes an action popup to its content, up to 800x600, and dismisses it when the
// user interacts with anything else. Electron gives us the first for free through
// enablePreferredSizeMode.
//
// Dismissal deliberately watches for a real click elsewhere (webContents 'input-event')
// rather than the popup losing focus: a page finishing a load takes focus on its own, and a
// blur-based popup would vanish while the user was reading it.

const { WebContentsView, shell } = require('electron');
const layouts = require('../layouts');
const manager = require('./manager');

const MAX_WIDTH = 800;
const MAX_HEIGHT = 600;
const MIN_WIDTH = 240;
const MIN_HEIGHT = 80;

class ExtensionPopup {
  /** `chromeView` is the toolbar or side bar; there is none when the menu is the tray icon's. */
  constructor({ win, contentView, chromeView, partition, cornerRadius, onClosed }) {
    this.win = win;
    this.contentView = contentView;
    this.chromeView = chromeView;
    this.partition = partition;
    this.cornerRadius = cornerRadius;
    this.onClosed = onClosed || (() => {});
    this.view = null;
    this.extId = null;
    this.anchor = undefined;
    this.size = { width: 360, height: 480 };
    this.lastClosed = { extId: null, at: 0 };
    this.dismissers = [];
  }

  // A click in the Onshape view or the toolbar dismisses the popup, as does the whole window
  // losing focus. Clicking the popup's own icon lands here first, which is what makes a second
  // click on that icon close it rather than reopen it (see toggle).
  watchForDismissal() {
    if (this.win.isDestroyed()) return;
    const onInput = (_event, input) => { if (input.type === 'mouseDown') this.close(); };
    const onWindowBlur = () => this.close();
    const views = [this.contentView, this.chromeView].filter(v => v && !v.webContents.isDestroyed());
    for (const view of views) view.webContents.on('input-event', onInput);
    this.win.on('blur', onWindowBlur);
    this.dismissers = [
      ...views.map(view => () => {
        if (!view.webContents.isDestroyed()) view.webContents.off('input-event', onInput);
      }),
      () => { if (!this.win.isDestroyed()) this.win.off('blur', onWindowBlur); },
    ];
  }

  stopWatchingForDismissal() {
    for (const off of this.dismissers) off();
    this.dismissers = [];
  }

  get isOpen() {
    return Boolean(this.view);
  }

  toggle(extId, anchor) {
    if (this.isOpen && this.extId === extId) {
      this.close();
      return false;
    }
    // Clicking the icon of an open popup blurs it, so it has already closed itself by the
    // time the click arrives. Without this the popup would flicker shut and reopen.
    if (this.lastClosed.extId === extId && Date.now() - this.lastClosed.at < 250) return false;
    return this.open(extId, anchor);
  }

  /** Opens it at `anchor`, the point its button gave (see layouts.place). */
  open(extId, anchor) {
    const url = manager.popupUrl(extId);
    if (!url) return false;
    this.close();

    const view = new WebContentsView({
      webPreferences: {
        partition: this.partition,
        preload: manager.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // Reports the page's own content size, which is how the popup gets Chrome's
        // size-to-content behaviour instead of a fixed guess.
        enablePreferredSizeMode: true,
      },
    });
    this.view = view;
    this.extId = extId;
    this.anchor = anchor;
    view.setBackgroundColor('#ffffff');
    view.setBorderRadius(this.cornerRadius);
    this.win.contentView.addChildView(view);

    const wc = view.webContents;
    wc.on('preferred-size-changed', (_event, size) => {
      this.size = {
        width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(size.width))),
        height: Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(size.height))),
      };
      this.layout();
    });

    // A popup that opens a link (Bitwarden's help and web-vault links) must not become a
    // second Onshape window.
    wc.setWindowOpenHandler(({ url: target }) => {
      if (/^https?:/.test(target)) shell.openExternal(target);
      return { action: 'deny' };
    });

    this.watchForDismissal();
    wc.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') {
        event.preventDefault();
        this.close();
      }
    });
    // window.close() from inside the popup, which extensions use to dismiss themselves.
    wc.on('destroyed', () => {
      if (this.view === view) {
        this.stopWatchingForDismissal();
        this.lastClosed = { extId: this.extId, at: Date.now() };
        this.view = null;
        this.extId = null;
        this.onClosed();
      }
    });

    this.layout();
    wc.loadURL(url);
    wc.focus();
    return true;
  }

  close() {
    const view = this.view;
    if (!view) return;
    this.stopWatchingForDismissal();
    this.lastClosed = { extId: this.extId, at: Date.now() };
    this.view = null;
    this.extId = null;
    // This also runs from the window's own 'closed' handler, where the window is already
    // gone: touching it then throws "Object has been destroyed" out of an event handler,
    // which Electron reports as a main-process crash dialog. The popup's page is not gone,
    // and would run on in the tray.
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(view);
    view.webContents?.close();
    this.onClosed();
  }

  layout() {
    if (!this.view || this.win.isDestroyed()) return;
    this.view.setBounds(layouts.place(this.win, this.size, this.anchor));
  }

  destroy() {
    this.close();
  }
}

module.exports = { ExtensionPopup };
