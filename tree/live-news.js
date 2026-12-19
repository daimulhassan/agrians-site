/* live-news.js - real-time news for /tree
   1) Alpaca (Benzinga) news via the shared hub (tree/hub.js) and the agrians-news Cloudflare relay.
      One connection is shared with the terminal page; the Alpaca keys live only in Cloudflare.
   2) Finnhub company-news backup every 60s (was 10 min) */
(() => {
"use strict";
if (window.__liveNewsBoot) return;
window.__liveNewsBoot = true;
// The /tree page is a locked shell: the dashboard is decrypted and written in later.
// Wait until it exists, then start.
const boot = setInterval(() => {
  try {
    if (typeof drawNews === "function" && typeof store === "object" && typeof KEY === "function" && document.getElementById("news")) {
      clearInterval(boot); loadFeed(init);
    }
  } catch {}
}, 300);

function loadFeed(cb) {
  if (window.AgFeed) { cb(); return; }
  const s = document.createElement("script");
  s.src = "/tree/feed.js?v=1";
  s.onload = cb;
  s.onerror = () => { const b = document.getElementById("lnText"); if (b) b.textContent = "Live news: could not load feed.js"; };
  document.head.appendChild(s);
}

function init() {
const list = document.getElementById("news");
const card = list && list.closest(".card");
if (!card) return;

try { localStorage.removeItem("alpacaKey"); localStorage.removeItem("alpacaSecret"); } catch {}

const live = new Map();
let lastAt = null, unseen = 0, subbed = null;
const baseTitle = document.title;

const css = document.createElement("style");
css.textContent = "#liveNewsBar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:2px 0 8px;font-size:12px}"
 + "#liveNewsBar .dot{width:8px;height:8px;border-radius:50%;background:#888;display:inline-block}"
 + "#liveNewsBar .on{background:#22c55e;box-shadow:0 0 6px #22c55e}#liveNewsBar .wait{background:#eab308}#liveNewsBar .bad{background:#ef4444}"
 + "#liveNewsBar button{font:inherit;padding:2px 8px;cursor:pointer;display:none}"
 + "#news li.fresh{background:rgba(34,197,94,.12);border-radius:6px}";
document.head.appendChild(css);

const bar = document.createElement("div");
bar.id = "liveNewsBar";
bar.innerHTML = '<span class="dot" id="lnDot"></span><span id="lnText"></span><button type="button" id="lnBtn">Retry</button><a href="/tree/terminal/" target="_blank" rel="noopener" style="margin-left:auto">Open terminal</a>';
(card.querySelector("h2") || list).insertAdjacentElement("afterend", bar);

const el = id => document.getElementById(id);
const hhmmss = d => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });
let state = "wait", note = "connecting...";
function show() {
  el("lnDot").className = "dot " + ({ on: "on", wait: "wait", bad: "bad" }[state] || "");
  let t = "Live news: " + note;
  if (state === "on" && lastAt) t += " | last live headline " + hhmmss(lastAt);
  el("lnText").textContent = t;
  el("lnBtn").style.display = state === "bad" ? "inline-block" : "none";
}
el("lnBtn").onclick = () => AgFeed.retry("news");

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
  const syms = Array.isArray(n.symbols) ? n.symbols : [];
  if (!syms.includes(ticker)) return;
  const arr = live.get(ticker) || [];
  if (arr.some(x => x.headline === item.headline)) return;
  arr.push(item);
  if (arr.length > 50) arr.shift();
  live.set(ticker, arr);
  lastAt = new Date();
  if (document.hidden) { unseen++; document.title = "(" + unseen + ") " + baseTitle; }
  drawNews();
  show();
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && unseen) { unseen = 0; document.title = baseTitle; }
});

AgFeed.on(m => {
  if (m.type === "status" && m.feed === "news") {
    state = m.status === "on" ? "on" : m.status === "bad" ? "bad" : "wait";
    note = m.status === "on" ? "connected (" + (subbed || ticker) + ")" : (m.note || "");
    show();
  } else if (m.type === "data" && m.feed === "news") {
    for (const x of m.data) if (x.T === "n") onNews(x);
  }
});

function syncSub() {
  if (!ticker || ticker === subbed) return;
  subbed = ticker;
  AgFeed.subscribe("news", { news: [ticker] });
  if (state === "on") { note = "connected (" + ticker + ")"; show(); }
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

show();
syncSub();
setInterval(syncSub, 1000);
setInterval(backup, 60000);
}
})();
