'use strict';

// Records what the inline-frame mechanism looks like from the background, and hands each
// observation to the page's content script so the test can read it from the DOM.

const seen = { installed: null, contentPort: null, framePort: null };
let contentPort = null;

const senderOf = (s) => s ? {
  tabId: s.tab?.id ?? null,
  tabUrl: s.tab?.url ?? null,
  frameId: s.frameId ?? null,
  url: s.url ?? null,
  origin: s.origin ?? null,
} : null;

const report = () => { try { contentPort?.postMessage({ command: 'report', seen }); } catch { /* gone */ } };

// Every delivery is logged, so the test can tell "once" from "on every start".
chrome.runtime.onInstalled.addListener(async (details) => {
  seen.installed = details;
  const { installedLog = [] } = await chrome.storage.local.get('installedLog');
  await chrome.storage.local.set({ installedLog: [...installedLog, details] });
  report();
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'probe-content') {
    contentPort = port;
    seen.contentPort = senderOf(port.sender);
    chrome.storage.local.get('installedLog').then(({ installedLog }) => {
      seen.installedLog = installedLog ?? [];
      // Bitwarden's background builds the iframe url itself and sends it down.
      port.postMessage({ command: 'init', iframeUrl: chrome.runtime.getURL('frame.html'), seen });
    });
    port.onDisconnect.addListener(() => { if (contentPort === port) contentPort = null; });
    return;
  }
  if (port.name === 'probe-frame') {
    seen.framePort = senderOf(port.sender);
    port.onMessage.addListener((msg) => {
      seen.frameSaid = msg;
      report();
    });
    port.postMessage({ command: 'hello-frame' });
    report();
  }
});
