'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Named verbs only — no channel name crosses the bridge, so neither chrome page can
// reach arbitrary IPC. Window min/max/close are deliberately absent: those buttons are
// drawn natively by the Window Controls Overlay.

// Toolbar view. `anchor` is where the clicked button wants what it opens: the right or the left
// edge, and the top.
contextBridge.exposeInMainWorld('shellApi', {
  openMenu: (anchor) => ipcRenderer.send('shell:open-menu', anchor),
  onState: (cb) => ipcRenderer.on('shell:state', (_event, state) => cb(state)),
  openExtension: (id, anchor) => ipcRenderer.send('shell:open-extension', { id, anchor }),
  onExtensions: (cb) => ipcRenderer.on('shell:extensions', (_event, list) => cb(list)),
});

// Popover view.
contextBridge.exposeInMainWorld('menuApi', {
  action: (verb) => ipcRenderer.send('menu:action', verb),
  close: () => ipcRenderer.send('menu:close'),
  chooseLayout: (name) => ipcRenderer.invoke('menu:layout', name),
  onOpen: (cb) => ipcRenderer.on('menu:open', (_event, state) => cb(state)),
});
