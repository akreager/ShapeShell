// The page the worker opens in a window, asking what Bitwarden's popout asks as it loads.
// ?probe=resize sets the width of the window it believes it is in, as Bitwarden's
// PopupSizeService does; ?probe=self-close closes that window, as Bitwarden's
// closeCurrentPopupOrPopout does. Either way it reports to the worker first.
(async () => {
  const probe = new URLSearchParams(location.search).get('probe');
  const report = {};
  const attempt = async (name, fn) => {
    try { report[name] = await fn(); } catch (e) { report[name] = `THREW: ${e.message}`; }
  };

  await attempt('getCurrent', () => chrome.windows.getCurrent({ populate: true }));
  await attempt('getCurrentTab', () => chrome.tabs.getCurrent());
  await attempt('activeCurrentWindow', () => chrome.tabs.query({ active: true, currentWindow: true }));
  const ownId = report.getCurrent?.id;

  if (probe === 'resize') {
    // Does a write in the worker reach a page in a window of ours?
    chrome.storage.local.onChanged.addListener((changes) => {
      if (changes.workerWrote) chrome.runtime.sendMessage({ from: 'popout', key: 'heard', report: changes.workerWrote.newValue });
    });
    if (typeof ownId === 'number') await attempt('resizeOwn', () => chrome.windows.update(ownId, { width: 450 }));
  }

  document.getElementById('out').textContent = JSON.stringify(report, null, 2);
  try { await chrome.runtime.sendMessage({ from: 'popout', key: probe, report }); } catch { /* the worker times out instead */ }

  if (probe === 'self-close' && typeof ownId === 'number') {
    chrome.windows.remove(ownId);
    // Only a page that failed to close itself is still here to say so.
    setTimeout(() => chrome.runtime.sendMessage({ from: 'popout', key: 'still-open', report: 'STILL OPEN' }), 800);
  }
})();
