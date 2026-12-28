'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// The SpaceMouse panel. Named verbs only.
contextBridge.exposeInMainWorld('spaceMouseApi', {
  settings: () => ipcRenderer.invoke('spacemouse:settings'),
  save: (values) => ipcRenderer.invoke('spacemouse:save', values),
  resize: (width, height) => ipcRenderer.send('spacemouse:resize', width, height),
  // Gives the keyboard focus back to Onshape, which ignores the puck without it.
  release: () => ipcRenderer.send('spacemouse:release'),
  close: () => ipcRenderer.send('spacemouse:close'),
});
