// Opens popout.html in a window the way Bitwarden opens its unlock popout, then asks what
// Bitwarden's worker asks about that window and about the Onshape one. A run starts when
// scripts/smoke-extensions.js sends { cmd: 'run' } from report.html, and the answers go
// back as the reply.
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Window and tab events, for the windows this run opens.
const events = [];
const record = (name) => (arg) => events.push({ event: name, id: typeof arg === 'number' ? arg : arg?.id, windowId: arg?.windowId });
chrome.windows.onCreated.addListener(record('windows.onCreated'));
chrome.windows.onRemoved.addListener(record('windows.onRemoved'));
chrome.tabs.onCreated.addListener(record('tabs.onCreated'));
chrome.tabs.onRemoved.addListener(record('tabs.onRemoved'));

// The popout reports over runtime messaging. A waiter is set before the window is opened,
// so a fast report is not missed.
const waiters = new Map();
const waitFor = (key, ms = 8000) => new Promise((resolve) => {
  const timer = setTimeout(() => { waiters.delete(key); resolve('timed out'); }, ms);
  waiters.set(key, (value) => { clearTimeout(timer); waiters.delete(key); resolve(value); });
});

chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
  if (msg?.cmd === 'run') {
    run().then(respond, e => respond({ error: String(e?.message || e) }));
    return true;
  }
  if (msg?.from === 'popout') {
    waiters.get(msg.key)?.(msg.report);
    respond('ok');
  }
  return undefined;
});

async function run() {
  const out = {};
  const attempt = async (name, fn) => {
    try { out[name] = await fn(); } catch (e) { out[name] = `THREW: ${e.message}`; }
  };
  const base = chrome.runtime.getURL('popout.html');
  const opened = [];
  // Every window object any call returned, to check their shape at the end.
  const windowObjects = [];
  const keep = (w) => { if (w && typeof w === 'object' && !Array.isArray(w)) windowObjects.push(w); return w; };
  const widthOf = async (id) => (await chrome.windows.get(id)).width;
  events.length = 0;

  try {
    // The worker's current window is the Onshape one.
    const shell = keep(await chrome.windows.getCurrent());
    out.shellId = shell.id;

    const reported = waitFor('resize');
    const heard = waitFor('heard');
    await attempt('created', async () => keep(await chrome.windows.create({
      type: 'popup', url: `${base}?probe=resize`, width: 400, height: 500, focused: true,
    })));
    const popoutId = out.created?.id;
    if (typeof popoutId === 'number') opened.push(popoutId);
    out.popout = await reported;
    keep(out.popout?.getCurrent);
    await sleep(600);

    // What Bitwarden's worker asks to find, reuse and close its popout.
    const brief = (tabs) => (Array.isArray(tabs) ? tabs.map(t => ({ id: t.id, windowId: t.windowId, url: String(t.url).split('/').pop() })) : tabs);
    await attempt('byUrl', async () => brief(await chrome.tabs.query({ url: `${base}*` })));
    await attempt('byPopupType', async () => brief(await chrome.tabs.query({ windowType: 'popup' })));
    await attempt('byNormalType', async () => brief(await chrome.tabs.query({ windowType: 'normal' })));
    await attempt('byPopoutWindowId', async () => brief(await chrome.tabs.query({ windowId: popoutId })));
    await attempt('allTabs', async () => brief(await chrome.tabs.query({})));
    await attempt('firstActive', async () => brief(await chrome.tabs.query({ active: true })));
    await attempt('workerCurrentWindowTab', async () => brief(await chrome.tabs.query({ active: true, currentWindow: true })));
    await attempt('getPopout', async () => keep(await chrome.windows.get(popoutId, { populate: true })));
    await attempt('getAll', async () => (await chrome.windows.getAll({ populate: true })).map(w => keep(w)).map(w => ({ id: w.id, type: w.type, tabs: w.tabs?.length })));
    await attempt('getAllNormal', async () => (await chrome.windows.getAll({ windowTypes: ['normal'] })).map(w => w.id));
    const popoutTabId = Array.isArray(out.byUrl) ? out.byUrl[0]?.id : undefined;
    await attempt('tabsGetPopout', async () => brief([await chrome.tabs.get(popoutTabId)])[0]);

    // Writes in the worker should reach the popout's storage.onChanged.
    await chrome.storage.local.set({ workerWrote: Date.now() });
    out.popoutHeardWorkerWrite = await heard;

    // Electron reports sender.tab.windowId as 0, and Bitwarden focuses that window after
    // unlocking.
    await attempt('getZero', async () => (await chrome.windows.get(0)).id);
    await attempt('focusZero', async () => (await chrome.windows.update(0, { focused: true })).id);

    // An extension may focus the Onshape window, never resize it; the harness watches its size.
    await attempt('resizeShell', async () => keep(await chrome.windows.update(shell.id, { width: 500 })).width);
    await attempt('focusShell', async () => (await chrome.windows.update(shell.id, { focused: true })).id);
    // Under KWin, a resize sent right after a focus change is lost.
    await sleep(300);
    // ...but its own windows keep the whole of windows.update. Not the popout's own early
    // resize: Mutter can undo a resize sent while it is still mapping a window.
    await attempt('resizePopout', async () => keep(await chrome.windows.update(popoutId, { width: 460 })).width);
    await sleep(600);
    await attempt('popoutWidth', () => widthOf(popoutId));

    // A popout that closes itself, as Bitwarden's closeCurrentPopupOrPopout does.
    const selfReported = waitFor('self-close');
    const stillOpen = waitFor('still-open', 2500);
    await attempt('selfCloseCreated', async () => keep(await chrome.windows.create({
      type: 'popup', url: `${base}?probe=self-close`, width: 400, height: 500,
    })));
    const selfCloseId = out.selfCloseCreated?.id;
    if (typeof selfCloseId === 'number') opened.push(selfCloseId);
    out.selfClose = await selfReported;
    out.selfCloseStillOpen = await stillOpen;

    // And one the worker closes, as Bitwarden's closeUnlockPopout does.
    await attempt('remove', () => chrome.windows.remove(popoutId));
    await sleep(1000);
    await attempt('byUrlAfterRemove', async () => brief(await chrome.tabs.query({ url: `${base}*` })));
  } finally {
    // Whatever happened, leave no window behind. Ids the code under test lost track of are
    // closed by the harness instead.
    for (const id of opened) { try { await chrome.windows.remove(id); } catch { /* gone */ } }
  }

  out.opened = opened;
  out.events = events.slice();
  out.windowShapes = windowObjects.map(w => ({
    id: w.id,
    left: typeof w.left, top: typeof w.top,
    x: 'x' in w, y: 'y' in w,
  }));
  return out;
}
