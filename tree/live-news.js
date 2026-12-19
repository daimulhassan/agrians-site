/* live-news.js - real-time news for /tree
   1) Alpaca (Benzinga) news WebSocket: headlines pushed within seconds
   2) Finnhub company-news backup every 60s (was 10 min)
   Keys are typed on the page and kept only in this browser (localStorage). */
(() => {
"use strict";
if (window.__liveNewsBoot) return;
window.__liveNewsBoot = true;
// The /tree page is a locked shell: the dashboard is decrypted and written in later.
// Wait until it exists, then start.
const boot = setInterval(() => {
  try {
    if (typeof drawNews === "function" && typeof store === "object" && typeof KEY === "function" && document.getElementById("news")) {
      clearInterval(boot); init();
    }
  } catch {}
}, 300);

function init() {
const WS_URL = "wss://stream.data.alpaca.markets/v1beta1/news";
const K_ID = "alpacaKey", K_SEC = "alpacaSecret";
const list = document.getElementById("news");
const card = list && list.closest(".card");
if (!card) return;

const live = new Map();
let sock = null, authed = false, subbed = null, fails = 0, retryT = null, stopped = false;
let lastAt = null, unseen = 0, state = "off", note = "";
const baseTitle = document.title;

const css = document.createElement("style");
css.textContent = "#liveNewsBar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:2px 0 8px;font-size:12px}"
 + "#liveNewsBar .dot{width:8px;height:8px;border-radius:50%;background:#888;display:inline-block}"
 + "#liveNewsBar .on{background:#22c55e;box-shadow:0 0 6px #22c55e}#liveNewsBar .wait{background:#eab308}#liveNewsBar .bad{background:#ef4444}"
 + "#liveNewsBar button{font:inherit;padding:2px 8px;cursor:pointer}"
 + "#liveNewsKeys{display:none;gap:6px;flex-wrap:wrap;margin:0 0 8px}#liveNewsKeys input{font:inherit;padding:4px;min-width:180px}"
 + "#news li.fresh{background:rgba(34,197,94,.12);border-radius:6px}";
document.head.appendChild(css);

const bar = document.createElement("div");
bar.id = "liveNewsBar";
bar.innerHTML = '<span class="dot" id="lnDot"></span><span id="lnText"></span><button type="button" id="lnBtn"></button>';
const form = document.createElement("form");
form.id = "liveNewsKeys";
form.autocomplete = "off";
form.innerHTML = '<input id="lnId" type="password" placeholder="Alpaca API Key ID" autocomplete="off">'
 + '<input id="lnSec" type="password" placeholder="Alpaca Secret Key" autocomplete="off">'
 + '<button type="submit">Save &amp; connect</button><button type="button" id="lnClear">Remove keys</button>';
(card.querySelector("h2") || list).insertAdjacentElement("afterend", bar);
bar.insertAdjacentElement("afterend", form);

const el = id => document.getElementById(id);
const hasKeys = () => !!(store.get(K_ID, "") && store.get(K_SEC, ""));
const hhmmss = d => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });

function show(s, msg) {
  if (s) state = s;
  if (msg !== undefined) note = msg;
  el("lnDot").className = "dot " + ({ on: "on", wait: "wait", bad: "bad" }[state] || "");
  let t = "Live news: " + note;
  if (state === "on" && lastAt) t += " | last live headline " + hhmmss(lastAt);
  el("lnText").textContent = t;
  el("lnBtn").textContent = hasKeys() ? "Change keys" : "Set Alpaca keys";
}

el("lnBtn").onclick = () => { form.style.display = form.style.display === "flex" ? "none" : "flex"; };
form.onsubmit = e => {
  e.preventDefault();
  let id = el("lnId").value.replace(/\s+/g, ""), sec = el("lnSec").value.replace(/\s+/g, "");
  if (!id || !sec) return;
  const isId = s => /^[PA]K[A-Z0-9]{10,}$/.test(s);
  if (isId(sec) && !isId(id)) { const t = id; id = sec; sec = t; }
  if (!isId(id)) { show("bad", "Key ID looks wrong - copy the Key that starts with PK from Alpaca's API Keys box"); return; }
  if (isId(sec) || sec.length < 30) { show("bad", "Secret looks wrong - it is the long one (40+ characters) shown once after Regenerate"); return; }
  store.set(K_ID, id); store.set(K_SEC, sec);
  el("lnId").value = el("lnSec").value = "";
  form.style.display = "none";
  stopped = false; fails = 0; reconnect(0);
};
el("lnClear").onclick = () => {
  localStorage.removeItem(K_ID); localStorage.removeItem(K_SEC);
  stopped = true; closeSock(); show("off", "keys removed (Finnhub backup every 60s still on)");
  form.style.display = "none";
};

const baseDraw = drawNews;
window.drawNews = function () {
  const arr = live.get(ticker) || [];
  const cur = Array.isArray(facts.news) ? facts.news : [];
  const have = new Set(cur.map(x => x.headline));
  facts.news = cur.concat(arr.filter(x => !have.has(x.headline)));
  baseDraw();
  const freshCut = Date.now() / 1000 - 15 * 60;
  const fresh = new Set(arr.filter(x => x.datetime >= freshCut).map(x => x.headline));
  list.querySelectorAll("li").forEach(li => {
    const a = li.querySelector("a");
    if (a && fresh.has(a.textContent)) li.classList.add("fresh");
  });
};

function toItem(n) {
  const src = n.source ? n.source.charAt(0).toUpperCase() + n.source.slice(1) : "Benzinga";
  return {
    headline: String(n.headline || "").trim(),
    url: /^https:\/\//.test(n.url || "") ? n.url : "https://www.google.com/search?q=" + encodeURIComponent(n.headline || ""),
    source: src + " (live)",
    datetime: Math.floor(Date.parse(n.created_at || n.updated_at || "") / 1000) || Math.floor(Date.now() / 1000)
  };
}

function onNews(n) {
  const item = toItem(n);
  if (!item.headline) return;
  const syms = Array.isArray(n.symbols) && n.symbols.length ? n.symbols : [subbed];
  for (const s of syms) {
    if (!s) continue;
    const arr = live.get(s) || [];
    if (arr.some(x => x.headline === item.headline)) continue;
    arr.push(item);
    if (arr.length > 50) arr.shift();
    live.set(s, arr);
  }
  if (syms.includes(ticker)) {
    lastAt = new Date();
    if (document.hidden) { unseen++; document.title = "(" + unseen + ") " + baseTitle; }
    drawNews();
    show();
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && unseen) { unseen = 0; document.title = baseTitle; }
});

function send(o) { try { sock && sock.readyState === 1 && sock.send(JSON.stringify(o)); } catch {} }

function syncSub() {
  if (!authed || !ticker || ticker === subbed) return;
  if (subbed) send({ action: "unsubscribe", news: [subbed] });
  send({ action: "subscribe", news: [ticker] });
  subbed = ticker;
  show("on", "connected (" + ticker + ")");
}

function closeSock() {
  clearTimeout(retryT);
  authed = false; subbed = null;
  if (sock) { sock.onclose = null; try { sock.close(); } catch {} sock = null; }
}

function reconnect(ms) {
  closeSock();
  if (stopped || !hasKeys()) return;
  const wait = ms === undefined ? Math.min(30000, 1000 * 2 ** fails) : ms;
  if (wait) show("wait", "disconnected, retrying in " + Math.round(wait / 1000) + "s");
  retryT = setTimeout(connect, wait);
}

function connect() {
  if (stopped || !hasKeys()) { show("off", "add your Alpaca keys for news within seconds"); return; }
  show("wait", "connecting...");
  try { sock = new WebSocket(WS_URL); } catch { fails++; reconnect(); return; }
  sock.onmessage = m => {
    let msgs; try { msgs = JSON.parse(m.data); } catch { return; }
    if (!Array.isArray(msgs)) msgs = [msgs];
    for (const x of msgs) {
      if (x.T === "success" && x.msg === "connected") send({ action: "auth", key: store.get(K_ID, ""), secret: store.get(K_SEC, "") });
      else if (x.T === "success" && x.msg === "authenticated") { authed = true; fails = 0; syncSub(); }
      else if (x.T === "n") onNews(x);
      else if (x.T === "error") {
        const c = x.code;
        if (c === 402 || c === 401) { stopped = true; closeSock(); show("bad", "Alpaca rejected the keys - click Change keys"); }
        else if (c === 409) { stopped = true; closeSock(); show("bad", "this Alpaca plan has no news stream access"); }
        else if (c === 406) { stopped = true; closeSock(); show("bad", "already open in another tab or device (free plan allows 1 connection)"); }
        else show("bad", "error " + c + ": " + (x.msg || ""));
      }
    }
  };
  sock.onclose = () => { authed = false; subbed = null; if (!stopped) { fails++; reconnect(); } };
  sock.onerror = () => {};
}

async function backup() {
  if (!ticker || document.hidden || !KEY()) return;
  const t = ticker;
  const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const u = new URL("https://finnhub.io/api/v1/company-news");
  u.searchParams.set("symbol", t); u.searchParams.set("from", day(3)); u.searchParams.set("to", day(-1));
  u.searchParams.set("token", KEY());
  try {
    const r = await fetch(u);
    if (!r.ok) return;
    const a = await r.json();
    if (t !== ticker || !Array.isArray(a)) return;
    const cur = Array.isArray(facts.news) ? facts.news : [];
    const have = new Set(cur.map(x => x.headline));
    const add = a.filter(x => x && x.headline && !have.has(x.headline));
    if (add.length) { facts.news = cur.concat(add); drawNews(); }
  } catch {}
}

setInterval(syncSub, 1000);
setInterval(backup, 60000);
show("off", "add your Alpaca keys for news within seconds");
if (hasKeys()) connect();
}
})();
