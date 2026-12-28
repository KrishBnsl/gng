// Between the gng page and the extension. The page does the talking to the others, and the encryption: this only
// passes messages on, to and from that page itself.
(() => {
  if (globalThis.gngBridge) return;
  globalThis.gngBridge = true;
  const toPage = (m) => postMessage({ ...m, gng: "extension" }, location.origin);
  addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.gng !== "page") return;
    if (e.data.type === "hello") toPage({ type: "ready", version: chrome.runtime.getManifest().version });
    // Throws once the extension was updated or removed: this page has to be reloaded then.
    try { chrome.runtime.sendMessage({ ...e.data, from: "page" }).catch(() => {}); } catch { toPage({ type: "lost" }); }
  });
  chrome.runtime.onMessage.addListener((m) => { if (m.to === "page") toPage(m); });
  toPage({ type: "ready", version: chrome.runtime.getManifest().version });
})();
