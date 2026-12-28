'use strict';

// Bitwarden's vault, reduced to what a tray can break: "unlocked" lives in storage.session,
// and an alarm or the lock screen ends it. Bitwarden sets an alarm every ten seconds, which
// keeps its worker awake; this one sets a single alarm later than the 30 seconds after which
// an idle worker is stopped, so the worker has to be woken to lock the vault.
//
// The badge carries the state to scripts/smoke-tray.js, which can read it with no page open:
// OPEN, or what locked it, TIME or SCRN. ShapeShell draws four characters of a badge.

const LOCK_AFTER_MINUTES = 0.75;

async function set(vault) {
  await chrome.storage.session.set({ vault });
  await chrome.action.setBadgeText({ text: vault });
}

chrome.action.onClicked.addListener(async () => {
  await set('OPEN');
  await chrome.alarms.create('lock', { delayInMinutes: LOCK_AFTER_MINUTES });
});
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === 'lock') set('TIME'); });
chrome.idle.onStateChanged.addListener((state) => { if (state === 'locked') set('SCRN'); });
