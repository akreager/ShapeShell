'use strict';

// chrome.alarms, backed by the main process.
//
// Electron defines the API and never fires it: measured on 44.4.1 with the worker awake,
// asleep and restarted. Bitwarden runs its vault timeout from alarms (its own setInterval
// covers only the first minute of a worker's life), so without this an unlocked vault stayed
// unlocked until its worker happened to restart.
//
// Alarms are kept in memory. Chrome does not promise to keep them across a browser restart
// either, and extensions create theirs again at startup.

const MINUTE = 60_000;
// Chrome's floor for an installed extension. One loaded from source has none, for testing.
const MIN_MINUTES = 0.5;
// A sleeping computer stops Node's timers but not the clock, so the time is read again at
// least this often: after a resume, an alarm that came due meanwhile is at most this late.
const MAX_WAIT_MS = 30_000;

class Alarms {
  /** `fire(extId, alarm)` delivers one alarm to the extension that set it. */
  constructor(fire) {
    this.fire = fire;
    this.byExtension = new Map(); // extension id -> Map(name -> alarm)
    this.timer = null;
  }

  // chrome.alarms.create(name?, info)
  create(extId, installed, ...args) {
    const [name, info] = typeof args[0] === 'string' ? args : ['', args[0]];
    const { when, delayInMinutes, periodInMinutes } = info || {};
    const given = v => typeof v === 'number' && Number.isFinite(v);
    if (given(when) && given(delayInMinutes)) throw new Error('Cannot set both when and delayInMinutes.');
    if (!given(when) && !given(delayInMinutes) && !given(periodInMinutes)) {
      throw new Error('Must set at least one of when, delayInMinutes, or periodInMinutes.');
    }

    const floor = minutes => Math.max(minutes, installed ? MIN_MINUTES : 0);
    const alarm = {
      name,
      scheduledTime: given(when) ? when : Date.now() + floor(delayInMinutes ?? periodInMinutes) * MINUTE,
      ...(given(periodInMinutes) ? { periodInMinutes: floor(periodInMinutes) } : {}),
    };
    if (!this.byExtension.has(extId)) this.byExtension.set(extId, new Map());
    // An alarm of the same name is replaced, as in Chrome.
    this.byExtension.get(extId).set(name, alarm);
    this.schedule();
  }

  get(extId, name = '') {
    return this.byExtension.get(extId)?.get(name);
  }

  getAll(extId) {
    return [...(this.byExtension.get(extId)?.values() ?? [])];
  }

  clear(extId, name = '') {
    return this.byExtension.get(extId)?.delete(name) ?? false;
  }

  /** Also called when an extension is unloaded. */
  clearAll(extId) {
    return this.byExtension.delete(extId);
  }

  schedule() {
    clearTimeout(this.timer);
    this.timer = null;
    const times = [...this.byExtension.values()].flatMap(m => [...m.values()].map(a => a.scheduledTime));
    if (times.length === 0) return;
    const wait = Math.min(...times) - Date.now();
    this.timer = setTimeout(() => this.tick(), Math.min(Math.max(wait, 0), MAX_WAIT_MS));
  }

  tick() {
    const now = Date.now();
    const due = [];
    for (const [extId, alarms] of this.byExtension) {
      for (const alarm of [...alarms.values()]) {
        if (alarm.scheduledTime > now) continue;
        due.push([extId, { ...alarm }]);
        // However many periods were slept through, it fires once.
        if (alarm.periodInMinutes) alarm.scheduledTime = now + Math.max(alarm.periodInMinutes * MINUTE, 100);
        else alarms.delete(alarm.name);
      }
    }
    // Before any is sent, so that the clock goes on whatever comes of that.
    this.schedule();
    for (const [extId, alarm] of due) this.fire(extId, alarm);
  }
}

module.exports = { Alarms };
