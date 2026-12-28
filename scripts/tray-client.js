'use strict';

// The desktop's side of a tray icon, for the smoke tests: finds this process's own icon, clicks
// it, and reads and works its menu, over D-Bus as the desktop does. It needs a desktop that has
// a tray.
//
// One thing it cannot show: whether KWin lets the window come to the front. That depends on a
// real click, in a session where another application's window was used last.

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

// Never synchronously: the process under test also has to answer.
const gdbus = async (dest, object, method, ...args) => (await promisify(execFile)('gdbus',
  ['call', '--session', '--dest', dest, '--object-path', object, '--method', method, '--', ...args], { timeout: 5000 })).stdout;

/** Every icon in the tray is listed as "<bus name>/<object path>"; ours is this process's. */
async function trayIcon() {
  const listed = await gdbus('org.kde.StatusNotifierWatcher', '/StatusNotifierWatcher', 'org.freedesktop.DBus.Properties.Get',
    'org.kde.StatusNotifierWatcher', 'RegisteredStatusNotifierItems');
  for (const [, item] of listed.matchAll(/'([^']+)'/g)) {
    const slash = item.indexOf('/');
    const [bus, object] = slash < 0 ? [item, '/StatusNotifierItem'] : [item.slice(0, slash), item.slice(slash)];
    const pid = await gdbus('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.GetConnectionUnixProcessID', bus);
    if (Number(pid.match(/uint32 (\d+)/)?.[1]) === process.pid) return { bus, object };
  }
  return null;
}

const clickTray = icon => gdbus(icon.bus, icon.object, 'org.kde.StatusNotifierItem.Activate', '0', '0');

const menuPath = async icon => (await gdbus(icon.bus, icon.object, 'org.freedesktop.DBus.Properties.Get', 'org.kde.StatusNotifierItem', 'Menu')).match(/'([^']+)'/)[1];

/** The entries of the icon's menu from top to bottom, each followed by its submenu's. */
async function trayMenu(icon) {
  const layout = await gdbus(icon.bus, await menuPath(icon), 'com.canonical.dbusmenu.GetLayout', 'int32 0', 'int32 -1', '@as []');
  return [...layout.matchAll(/\((\d+), \{([^}]*)\}/g)]
    .map(([, id, props]) => ({
      id,
      label: props.match(/'label': <'([^']*)'>/)?.[1],
      enabled: !props.includes(`'enabled': <false>`),
      checked: props.includes(`'toggle-state': <1>`),
      icon: props.includes(`'icon-data'`),
    }))
    .filter(entry => entry.label);
}

async function clickTrayMenu(icon, label) {
  const entries = await trayMenu(icon);
  const entry = entries.find(e => e.label === label);
  if (!entry) throw new Error(`no "${label}" in the tray menu: ${entries.map(e => e.label).join(', ')}`);
  await gdbus(icon.bus, await menuPath(icon), 'com.canonical.dbusmenu.Event', `int32 ${entry.id}`, 'clicked', '<0>', 'uint32 0');
}

module.exports = { trayIcon, clickTray, trayMenu, clickTrayMenu };
