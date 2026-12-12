'use strict';

// The extension page inside the site's iframe. Like Bitwarden's menu.html it connects to the
// background on its own port and accepts postMessage from the content script.

const state = { chromeRuntime: typeof chrome !== 'undefined' && Boolean(chrome.runtime?.connect), fromContent: false, fromBackground: false };
const show = () => { document.getElementById('state').textContent = JSON.stringify(state); };

window.addEventListener('message', (e) => {
  if (e.data?.command === 'from-content') { state.fromContent = true; show(); port?.postMessage({ state }); }
});

let port = null;
try {
  port = chrome.runtime.connect({ name: 'probe-frame' });
  port.onMessage.addListener((msg) => {
    if (msg.command === 'hello-frame') state.fromBackground = true;
    show();
    port.postMessage({ state });
  });
} catch (e) {
  state.connectError = String(e?.message || e);
}
show();
