// The popup asks the same questions the worker did. Its answers should differ in one way:
// the popup itself shows up in runtime.getContexts.
(async () => {
  const out = { popup: {} };
  const attempt = async (name, fn) => {
    try { out.popup[name] = await fn(); } catch (e) { out.popup[name] = `THREW: ${e.message}`; }
  };
  await attempt('activeCurrentWindow', () => chrome.tabs.query({ active: true, currentWindow: true }));
  await attempt('windowsGetCurrent', () => chrome.windows.getCurrent({ populate: true }));
  await attempt('contexts', () => chrome.runtime.getContexts({}));
  await attempt('getCurrentTab', () => chrome.tabs.getCurrent());

  // Can the popup and the worker see each other's chrome.storage.session?
  await attempt('sessionWrite', async () => {
    await chrome.storage.session.set({ fromPopup: 'popup-wrote-this' });
    return 'wrote';
  });
  await attempt('sessionReadInPopup', () => chrome.storage.session.get(['fromWorker', 'fromPopup']));
  await attempt('sessionReadInWorker', () => chrome.runtime.sendMessage('read-session'));

  // Every write should be heard exactly once in each context, the writer's included: the
  // writer fires the event itself and the main process passes it to the others. Twice
  // means a context got its own write back as well.
  const heardInPopup = [];
  chrome.storage.onChanged.addListener((changes, area) => {
    for (const [key, change] of Object.entries(changes)) heardInPopup.push(`storage.onChanged:${area}:${key}:${typeof change.newValue}`);
  });
  chrome.storage.local.onChanged.addListener((changes) => {
    for (const [key, change] of Object.entries(changes)) heardInPopup.push(`storage.local.onChanged:${key}:${typeof change.newValue}`);
  });

  // Write from this context and have the worker write, then ask the worker what it heard.
  await attempt('storageNotify', async () => {
    await chrome.runtime.sendMessage('reset-storage-events');
    await chrome.runtime.sendMessage('write-local');
    await chrome.storage.local.set({ popupPing: Date.now() });
    await chrome.storage.session.set({ popupSessionPing: Date.now() });
    await new Promise(r => setTimeout(r, 800));
    return chrome.runtime.sendMessage('read-storage-events');
  });
  out.popup.storageHeardInPopup = heardInPopup;

  // Ask the worker to probe again now: its startup run happened while the page was still
  // loading, so it saw no iframe and a url of "".
  try { await chrome.runtime.sendMessage('probe-again'); } catch (e) { out.probeAgain = `failed: ${e.message}`; }
  const stored = await chrome.storage.local.get(['worker', 'navEvents', 'tabEvents']);
  document.getElementById('out').textContent = JSON.stringify({ ...out, ...stored });
})();
