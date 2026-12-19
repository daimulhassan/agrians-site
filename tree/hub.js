/* hub.js - one relay connection per feed, shared by every agrians.com tab.
   Runs as a SharedWorker; if the browser lacks SharedWorker it runs in-page (feed.js handles that).
   Feeds: news (Benzinga via Alpaca) and iex (IEX trades/quotes/bars/statuses via Alpaca). */
(function (G) {
"use strict";
if (G.__hubAttach) return;
const RELAY = "wss://agrians-news.agrians-enterprises.workers.dev";
const FEEDS = {
  news: { path: "/", channels: ["news"] },
  iex: { path: "/iex", channels: ["trades", "quotes", "bars", "updatedBars", "dailyBars", "statuses", "lulds"] }
};
const CH_OF = { t: "trades", c: "trades", x: "trades", q: "quotes", b: "bars", u: "updatedBars", d: "dailyBars", s: "statuses", l: "lulds" };
const LIMIT = 30;
const ports = new Map();
const st = {};
for (const f in FEEDS) st[f] = { ws: null, authed: false, cur: {}, fails: 0, limitHits: 0, retryT: null, stopped: false, status: "idle", note: "not requested", reconnects: 0, msgs: 0, mps: 0, lastMsg: 0, capped: false, everConnected: false };

function post(p, o) { try { p.postMessage(o); } catch { ports.delete(p); } }
function broadcast(o) { for (const p of ports.keys()) post(p, o); }
function statusOf(f) { const s = st[f]; return { type: "status", feed: f, status: s.status, note: s.note, reconnects: s.reconnects, mps: s.mps, lastMsg: s.lastMsg, capped: s.capped, subs: Object.fromEntries(Object.entries(s.cur).map(([k, v]) => [k, [...v]])) }; }
function setStatus(f, status, note) { st[f].status = status; st[f].note = note; broadcast(statusOf(f)); }

function desired(f) {
  const want = {};
  for (const ch of FEEDS[f].channels) want[ch] = new Set();
  for (const info of ports.values()) {
    const s = info.subs[f];
    if (!s) continue;
    for (const ch of FEEDS[f].channels) for (const sym of (s[ch] || [])) want[ch].add(sym);
  }
  let capped = false;
  for (const ch in want) if (want[ch].size > LIMIT) { want[ch] = new Set([...want[ch]].slice(0, LIMIT)); capped = true; }
  st[f].capped = capped;
  return want;
}
function wantsAny(want) { for (const ch in want) if (want[ch].size) return true; return false; }

function send(f, o) { const ws = st[f].ws; try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); } catch {} }

function sync(f) {
  const s = st[f], want = desired(f);
  if (!wantsAny(want)) { if (s.ws || s.retryT) close(f, "no tab needs this feed"); return; }
  if (!s.ws && !s.retryT && !s.stopped) { connect(f); return; }
  if (!s.authed) return;
  const add = {}, rem = {};
  let a = false, r = false;
  for (const ch of FEEDS[f].channels) {
    const cur = s.cur[ch] || new Set(), w = want[ch];
    const plus = [...w].filter(x => !cur.has(x)), minus = [...cur].filter(x => !w.has(x));
    if (minus.length) { rem[ch] = minus; r = true; }
    if (plus.length) { add[ch] = plus; a = true; }
    s.cur[ch] = new Set(w);
  }
  if (r) send(f, Object.assign({ action: "unsubscribe" }, rem));
  if (a) send(f, Object.assign({ action: "subscribe" }, add));
  broadcast(statusOf(f));
}

function close(f, note) {
  const s = st[f];
  clearTimeout(s.retryT); s.retryT = null;
  s.authed = false; s.cur = {};
  if (s.ws) { s.ws.onclose = null; try { s.ws.close(); } catch {} s.ws = null; }
  setStatus(f, "idle", note);
}

function retryLater(f, ms, note) {
  const s = st[f];
  if (s.ws) { s.ws.onclose = null; try { s.ws.close(); } catch {} s.ws = null; }
  s.authed = false; s.cur = {};
  clearTimeout(s.retryT);
  setStatus(f, "wait", note);
  s.retryT = setTimeout(() => { s.retryT = null; connect(f); }, ms);
}

function stop(f, note) {
  const s = st[f];
  s.stopped = true;
  clearTimeout(s.retryT); s.retryT = null;
  if (s.ws) { s.ws.onclose = null; try { s.ws.close(); } catch {} s.ws = null; }
  s.authed = false; s.cur = {};
  setStatus(f, "bad", note);
}

function fanout(f, arr) {
  if (f === "news") { for (const [p, info] of ports) if (info.subs.news) post(p, { type: "data", feed: f, data: arr }); return; }
  for (const [p, info] of ports) {
    const subs = info.subs[f];
    if (!subs) continue;
    const out = arr.filter(m => { const ch = CH_OF[m.T]; return ch && subs[ch] && subs[ch].includes(m.S); });
    if (out.length) post(p, { type: "data", feed: f, data: out });
  }
}

function connect(f) {
  const s = st[f];
  if (s.stopped || s.ws) return;
  setStatus(f, "wait", "connecting...");
  let ws;
  try { ws = new WebSocket(RELAY + FEEDS[f].path); } catch { s.fails++; retryLater(f, backoff(s), "connect failed"); return; }
  s.ws = ws;
  ws.onmessage = e => {
    let arr;
    try { arr = JSON.parse(e.data); } catch { return; }
    if (!Array.isArray(arr)) arr = [arr];
    s.msgs += arr.length; s.lastMsg = Date.now();
    const data = [];
    for (const m of arr) {
      if (m.T === "success" && m.msg === "authenticated") {
        s.authed = true; s.fails = 0; s.limitHits = 0; s.cur = {};
        if (s.everConnected) broadcast({ type: "reconnected", feed: f });
        s.everConnected = true;
        setStatus(f, "on", "connected");
        sync(f);
      } else if (m.T === "error") {
        const c = m.code;
        if (c === "relay") stop(f, m.msg || "relay error");
        else if (c === 401 || c === 402) stop(f, "Alpaca rejected the keys saved in Cloudflare");
        else if (c === 409) stop(f, "this Alpaca plan has no access to this feed");
        else if (c === 406) { if (++s.limitHits <= 6) retryLater(f, 5000, "previous connection still closing, retrying in 5s"); else stop(f, "connection limit: another app or device is using this feed"); }
        else if (c === 405 || c === 410) setStatus(f, "bad", "symbol limit exceeded (" + (m.msg || c) + ")");
        else setStatus(f, s.authed ? "on" : "bad", "error " + c + ": " + (m.msg || ""));
      } else if (m.T !== "success" && m.T !== "subscription") data.push(m);
    }
    if (data.length) fanout(f, data);
  };
  ws.onclose = () => { s.ws = null; s.authed = false; s.cur = {}; if (!s.stopped) { s.fails++; s.reconnects++; retryLater(f, backoff(s), "disconnected, reconnecting"); } };
  ws.onerror = () => {};
}
function backoff(s) { return Math.min(30000, 1000 * 2 ** Math.min(s.fails, 5)); }

setInterval(() => {
  const now = Date.now();
  let pruned = false;
  for (const [p, info] of ports) if (now - info.last > 20000) { ports.delete(p); pruned = true; }
  for (const f in st) {
    const s = st[f];
    s.mps = s.msgs; s.msgs = 0;
    if (pruned) sync(f);
    broadcast(statusOf(f));
  }
}, 1000);

G.__hubAttach = function (port) {
  const info = { last: Date.now(), subs: {} };
  ports.set(port, info);
  port.onmessage = e => {
    const m = e.data || {};
    info.last = Date.now();
    if (m.type === "subs" && FEEDS[m.feed]) {
      const clean = {};
      for (const ch of FEEDS[m.feed].channels) if (Array.isArray(m.subs && m.subs[ch])) clean[ch] = m.subs[ch].filter(x => typeof x === "string").slice(0, LIMIT);
      info.subs[m.feed] = clean;
      sync(m.feed);
    } else if (m.type === "retry" && FEEDS[m.feed]) {
      const s = st[m.feed]; s.stopped = false; s.fails = 0; s.limitHits = 0; clearTimeout(s.retryT); s.retryT = null; sync(m.feed);
    } else if (m.type === "bye") {
      ports.delete(port);
      for (const f in st) sync(f);
    }
  };
  if (port.start) port.start();
  for (const f in st) post(port, statusOf(f));
};
if (typeof SharedWorkerGlobalScope !== "undefined" && G instanceof SharedWorkerGlobalScope) G.onconnect = e => G.__hubAttach(e.ports[0]);
})(self);
