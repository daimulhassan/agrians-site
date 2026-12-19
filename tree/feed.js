/* feed.js - page-side client for hub.js. Usage:
   AgFeed.on(msg => ...); AgFeed.subscribe("iex", { trades: [...], quotes: [...] }); AgFeed.retry("news"); */
(() => {
"use strict";
if (window.AgFeed) return;
const HUB = "/tree/hub.js?v=1";
const handlers = new Set();
let port = null, shared = false;
try {
  if (window.SharedWorker) { const w = new SharedWorker(HUB, { name: "agrians-hub-v1" }); port = w.port; shared = true; }
} catch { port = null; }
if (!port) {
  const ch = new MessageChannel();
  port = ch.port1;
  const s = document.createElement("script");
  s.src = HUB;
  s.onload = () => window.__hubAttach && window.__hubAttach(ch.port2);
  (document.head || document.documentElement).appendChild(s);
}
port.onmessage = e => { for (const h of handlers) { try { h(e.data); } catch (err) { console.error(err); } } };
if (port.start) port.start();
const ping = () => { try { port.postMessage({ type: "ping" }); } catch {} };
ping();
setInterval(ping, 5000);
window.addEventListener("pagehide", () => { try { port.postMessage({ type: "bye" }); } catch {} });
window.AgFeed = {
  shared,
  on(h) { handlers.add(h); return () => handlers.delete(h); },
  subscribe(feed, subs) { try { port.postMessage({ type: "subs", feed, subs }); } catch {} },
  retry(feed) { try { port.postMessage({ type: "retry", feed }); } catch {} }
};
})();
