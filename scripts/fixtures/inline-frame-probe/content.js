'use strict';

// Mirrors Bitwarden's AutofillInlineMenuIframeService: a custom element with a closed shadow
// root holds an iframe of a web-accessible extension page, created with the `credentialless`
// attribute, and the content script relays to it with postMessage.

const out = document.documentElement.dataset;
const set = (key, value) => { out[key] = typeof value === 'string' ? value : JSON.stringify(value); };

set('probeContentUrl', chrome.runtime.getURL('frame.html'));
set('probeFrameLoaded', 'no');

const port = chrome.runtime.connect({ name: 'probe-content' });
port.onMessage.addListener((msg) => {
  if (msg.command === 'report') { set('probeSeen', msg.seen); return; }
  if (msg.command !== 'init') return;
  set('probeSeen', msg.seen);
  set('probeBackgroundUrl', msg.iframeUrl);

  const host = document.createElement('probe-inline-menu');
  const shadow = host.attachShadow({ mode: 'closed' });
  const iframe = document.createElement('iframe');
  iframe.setAttribute('credentialless', '');
  iframe.setAttribute('allowtransparency', 'true');
  iframe.style.cssText = 'position:fixed;top:8px;right:8px;width:160px;height:48px;border:2px solid #f80;z-index:2147483647';
  iframe.src = chrome.runtime.getURL('frame.html');
  iframe.addEventListener('load', () => {
    set('probeFrameLoaded', 'yes');
    const origin = chrome.runtime.getURL('').slice(0, -1);
    iframe.contentWindow.postMessage({ command: 'from-content' }, origin);
  });
  shadow.appendChild(iframe);
  document.body.appendChild(host);
});
