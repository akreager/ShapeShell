'use strict';

// Saves a ~1 MB value 80 times, one key per write, the way Bitwarden saves its vault: a JSON
// string inside an object. When ShapeShell echoed each write back into this worker as two
// structured messages, the worker crashed partway through on every run (measured 5 of 5),
// so `done` was never written. See docs/extensions-plan.md.

const WRITES = 80;
const heard = { 'storage.onChanged': 0, 'storage.local.onChanged': 0, wrongValue: 0 };
const lengths = new Map(); // write number -> length of the value written

const check = (via) => (changes) => {
  const change = changes.vault;
  if (!change || !('newValue' in change)) return;
  heard[via]++;
  if (change.newValue?.value?.length !== lengths.get(change.newValue?.n)) heard.wrongValue++;
};
chrome.storage.onChanged.addListener(check('storage.onChanged'));
chrome.storage.local.onChanged.addListener(check('storage.local.onChanged'));

(async () => {
  const started = Date.now();
  await chrome.storage.local.remove(['vault', 'done']);
  for (let n = 0; n < WRITES; n++) {
    const value = JSON.stringify(Array.from({ length: 20000 }, (_, j) => ({ id: `${n}-${j}`, name: `item ${j} `.repeat(4) })));
    lengths.set(n, value.length);
    await chrome.storage.local.set({ vault: { n, value } });
    await new Promise(r => setTimeout(r, 20));
  }
  // Events fire after each write completes; give the last one time to land.
  await new Promise(r => setTimeout(r, 500));
  await chrome.storage.local.set({ done: { writes: WRITES, heard, ms: Date.now() - started } });
})();
