'use strict';

// Tells the app when the desktop's screen is locked and unlocked.
//
// Electron reports this on macOS and Windows only, and chrome.idle never says "locked" under
// Wayland. Plasma announces it on the session bus as org.freedesktop.ScreenSaver, so this
// listens there with gdbus, which the Flatpak runtime ships too (the manifest grants the
// name). On a desktop that announces nothing, it stays quiet.

const { spawn } = require('node:child_process');
const readline = require('node:readline');

let child = null;

function watch(onChange) {
  if (child) return;
  child = spawn('gdbus', [
    'monitor', '--session',
    '--dest', 'org.freedesktop.ScreenSaver',
    '--object-path', '/org/freedesktop/ScreenSaver',
  ], { stdio: ['ignore', 'pipe', 'ignore'] });
  child.on('error', e => console.error('[screen-lock] cannot listen for the lock screen:', e.message));
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const active = line.match(/\.ScreenSaver\.ActiveChanged \((true|false),?\)/)?.[1];
    if (active) onChange(active === 'true');
  });
}

function stop() {
  child?.kill();
  child = null;
}

module.exports = { watch, stop };
