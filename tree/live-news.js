/* live-news.js - news tabs for /tree
   Tab 1 (symbol): Benzinga news tagged with the searched symbol (history + live push within seconds)
                   plus Finnhub/Yahoo articles only when they mention the ticker or company name.
   Tab 2 (all):    market-wide Benzinga news, live.
   Live news comes through the shared hub (tree/hub.js) and the agrians-news Cloudflare relay; keys stay in Cloudflare. */
(() => {
"use strict";
if (window.__liveNewsBoot) return;
window.__liveNewsBoot = true;
// The /tree page is a locked shell: the dashboard is decrypted and written in later. Wait for it.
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
  document.head.appendChild(s);
}

const R = "https://agrians-news.agrians-enterprises.workers.dev";
const RULES = [
  ["bear", "Offering", /\b(public offering|proposed offering|underwritten offering|secondary offering|follow-on offering|registered direct|private placement|at[- ]the[- ]market|pricing of)\b/i],
  ["bear", "Dilution", /\bdilut\w*/i],
  ["bear", "Convertible", /\bconvertible (senior )?(notes?|debt|debentures|preferred)\b/i],
  ["bear", "Earnings miss", /\b(miss(es|ed)?|falls? short of)\b[^.]{0,40}\b(estimates?|expectations|consensus)\b/i],
  ["bear", "Guidance cut", /\b(cuts?|lowers?|lowered|reduces?|slashes?|withdraws?)\b[^.]{0,25}\b(guidance|outlook|forecast)\b/i],
  ["bear", "Downgrade", /\bdowngrades?d?\b|\b(cuts?|lowers?) (price )?target\b/i],
  ["bear", "Investigation", /\b(investigation|subpoena|probe|class action|lawsuit)\b/i],
  ["bear", "Bankruptcy/delisting", /\b(bankruptcy|chapter 11|going concern|delist\w*|deficiency notice|reverse (stock )?split)\b/i],
  ["bear", "Disruption", /\b(halt(s|ed)?|suspend(s|ed)?|shut(s|down| down)?|disrupt\w*|outage|fire|flood\w*)\b[^.]{0,30}\b(production|operations|mine|mill|plant|facility)\b/i],
  ["bull", "Gov contract/funding", /\b(department of (energy|defense|war)|DOE|DOD|pentagon|government|EXIM)\b[^.]{0,60}\b(contract|award|funding|grant|loan|financing)\b/i],
  ["bull", "Contract", /\b(award(s|ed)?|wins?|won|secures?|secured|lands?)\b[^.]{0,40}\b(contracts?|orders?)\b/i],
  ["bull", "Earnings beat", /\b(beats?|tops?|exceeds?|surpass(es)?)\b[^.]{0,40}\b(estimates?|expectations|consensus)\b/i],
  ["bull", "Guidance raised", /\b(raises?|raised|boosts?|lifts?)\b[^.]{0,25}\b(guidance|outlook|forecast)\b/i],
  ["bull", "Upgrade", /\bupgrades?d?\b|\braises? (price )?target\b/i],
  ["bull", "Approval/permit", /\b(receives?|received|grants?|granted|wins?)\b[^.]{0,30}\b(approval|permit|license|licence|authorization)\b/i],
  ["bull", "Partnership", /\b(strategic partnership|partnership|collaboration|joint venture|MoU|memorandum of understanding)\b/i],
  ["bull", "Production up", /\b(increase[sd]?|expand(s|ed)?|ramp(s|ed|ing)? up|record)\b[^.]{0,20}\b(production|output|capacity)\b/i],
  ["bull", "Buyback", /\b(buyback|repurchase (program|plan|authorization))\b/i]
];
const NEG = /\b(no|not|never|denies|denied|without|won't|will not|does not|did not|rules out)\b[^.]{0,25}$/i;
const RUMOR = /\b(reportedly|rumou?rs?|sources? (say|said)|people familiar|considering|in talks|mulls?|speculat\w*)\b/i;
function tags(text) {
  const out = [];
  for (const [dir, label, re] of RULES) {
    const m = re.exec(text); if (!m) continue;
    if (NEG.test(text.slice(Math.max(0, m.index - 40), m.index))) continue;
    out.push([dir, label, m[0]]);
    if (out.length >= 3) break;
  }
  if (RUMOR.test(text)) out.push(["unc", "unconfirmed", ""]);
  return out;
}
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const when = sec => new Date(sec * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function init() {
const list = document.getElementById("news");
const card = list && list.closest(".card");
if (!card) return;
try { localStorage.removeItem("alpacaKey"); localStorage.removeItem("alpacaSecret"); } catch {}

const LIVE = [];            // every live Benzinga item received this session
const HIST = new Map();     // ticker -> Benzinga history for that ticker
let MKT = [];               // market-wide history
let tab = "sym", subbedAll = false, unseen = 0, newAll = 0, newSym = 0, lastAt = null, state = "wait", note = "connecting...";
const baseTitle = document.title;

const css = document.createElement("style");
css.textContent = "#lnBar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:2px 0 6px;font-size:12px}"
 + "#lnBar .dot{width:8px;height:8px;border-radius:50%;background:#888;display:inline-block}"
 + "#lnBar .on{background:#22c55e;box-shadow:0 0 6px #22c55e}#lnBar .wait{background:#eab308}#lnBar .bad{background:#ef4444}"
 + "#lnTabs{display:flex;gap:4px;margin:0 0 6px}#lnTabs button{font:inherit;font-size:12px;padding:3px 10px;border:1px solid rgba(128,128,128,.4);border-radius:6px;background:transparent;color:inherit;cursor:pointer}"
 + "#lnTabs button.act{background:rgba(96,165,250,.18);border-color:#60a5fa}"
 + "#news{max-height:460px;overflow:auto}#news li.fresh{background:rgba(34,197,94,.12);border-radius:6px}"
 + ".lnT{display:inline-block;font-size:10.5px;padding:0 5px;margin:2px 3px 0 0;border-radius:4px;border:1px solid}"
 + ".lnT.bull{color:#16a34a;border-color:#16a34a}.lnT.bear{color:#dc2626;border-color:#dc2626}.lnT.unc{color:#ca8a04;border-color:#ca8a04}.lnT.live{color:#2563eb;border-color:#2563eb}";
document.head.appendChild(css);

const bar = document.createElement("div");
bar.id = "lnBar";
bar.innerHTML = '<span class="dot" id="lnDot"></span><span id="lnText"></span><button type="button" id="lnBtn" style="display:none">Retry</button>';
const tabs = document.createElement("div");
tabs.id = "lnTabs";
tabs.innerHTML = '<button type="button" id="lnTabSym" class="act"></button><button type="button" id="lnTabAll">All news</button>';
(card.querySelector("h2") || list).insertAdjacentElement("afterend", bar);
bar.insertAdjacentElement("afterend", tabs);
const el = id => document.getElementById(id);
el("lnBtn").onclick = () => AgFeed.retry("news");
el("lnTabSym").onclick = () => { tab = "sym"; newSym = 0; draw(); };
el("lnTabAll").onclick = () => { tab = "all"; newAll = 0; if (!MKT.length) loadMarket(); draw(); };

function show() {
  el("lnDot").className = "dot " + ({ on: "on", wait: "wait", bad: "bad" }[state] || "");
  el("lnText").textContent = "Live news: " + note + (state === "on" && lastAt ? " | last live headline " + lastAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" }) : "");
  el("lnBtn").style.display = state === "bad" ? "inline-block" : "none";
  el("lnTabSym").textContent = (ticker || "Symbol") + " news" + (newSym && tab !== "sym" ? " (" + newSym + " new)" : "");
  el("lnTabAll").textContent = "All news" + (newAll && tab !== "all" ? " (" + newAll + " new)" : "");
  el("lnTabSym").classList.toggle("act", tab === "sym");
  el("lnTabAll").classList.toggle("act", tab === "all");
}

function bz(m, live) {
  return { id: "bz" + m.id, headline: String(m.headline || "").trim(), summary: m.summary || "", url: m.url || "", source: m.source ? m.source.charAt(0).toUpperCase() + m.source.slice(1) : "Benzinga",
    t: Math.floor(Date.parse(m.created_at || m.updated_at || "") / 1000) || Math.floor(Date.now() / 1000), syms: Array.isArray(m.symbols) ? m.symbols : [], live };
}
function nameWords() {
  const n = (typeof data === "object" && data && data.name) || "";
  return n.replace(/[.,]/g, " ").replace(/\b(inc|corp|corporation|co|ltd|limited|plc|holdings?|group|company|sa|nv|ag)\b/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
}
function mentions(x) {
  const text = (x.headline + " " + (x.summary || "")).toLowerCase(), t = String(ticker || "").toLowerCase(), nm = nameWords();
  return (t && new RegExp("(^|[^a-z0-9])\\$?" + t.replace(/\./g, "\\.") + "([^a-z0-9]|$)").test(text)) || (nm.length >= 3 && text.includes(nm));
}
function symItems() {
  const t = ticker, seen = new Set(), out = [];
  const add = x => { const k = x.headline.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 80); if (!x.headline || seen.has(k)) return; seen.add(k); out.push(x); };
  for (const x of LIVE) if (x.syms.includes(t)) add(x);
  for (const x of (HIST.get(t) || [])) add(x);
  for (const f of (Array.isArray(facts.news) ? facts.news : [])) {
    if (!f || !f.headline || !/^https?:\/\//.test(f.url || "")) continue;
    const x = { id: "fh" + f.id, headline: f.headline, summary: f.summary || "", url: f.url, source: f.source || "Finnhub", t: f.datetime, syms: [], live: false };
    if (mentions(x)) add(x);
  }
  return out.sort((a, b) => b.t - a.t).slice(0, 25);
}
function allItems() {
  const seen = new Set(), out = [];
  for (const x of LIVE.concat(MKT)) { if (seen.has(x.id)) continue; seen.add(x.id); out.push(x); }
  return out.sort((a, b) => b.t - a.t).slice(0, 40);
}
function row(x) {
  const tg = tags(x.headline + ". " + x.summary).map(([d, l, ev]) => '<span class="lnT ' + d + '" title="' + esc(ev ? "matched: " + ev : "") + '">' + esc(l) + "</span>").join("");
  const fresh = x.live && Date.now() / 1000 - x.t < 15 * 60;
  const syms = tab === "all" && x.syms.length ? x.syms.slice(0, 4).join(", ") + " · " : "";
  return '<li class="' + (fresh ? "fresh" : "") + '"><a href="' + esc(x.url || ("https://www.google.com/search?q=" + encodeURIComponent(x.headline))) + '" target="_blank" rel="noopener noreferrer">' + esc(x.headline) + '</a><span class="sub">' + esc(syms) + esc(x.source) + " · " + when(x.t) + "</span>" + (x.live || tg ? "<div>" + (x.live ? '<span class="lnT live">live</span>' : "") + tg + "</div>" : "") + "</li>";
}
function draw() {
  const items = tab === "sym" ? symItems() : allItems();
  list.innerHTML = items.length ? items.map(row).join("") : '<li class="sub">' + (tab === "sym" ? "No news found for " + esc(ticker) + " yet." : "Loading market news...") + "</li>";
  show();
}
// The dashboard calls drawNews() after loading Finnhub news; draw our tabs instead.
window.drawNews = draw;

async function rest(q) { const r = await fetch(R + "/rest/" + q); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }
async function loadSym(t) {
  if (!t || HIST.has(t)) return;
  HIST.set(t, []);
  try { const j = await rest("news?limit=50&sort=desc&symbols=" + encodeURIComponent(t)); HIST.set(t, (j.news || []).map(m => bz(m, false))); } catch { HIST.delete(t); }
  if (t === ticker) draw();
}
async function loadMarket() {
  try { const j = await rest("news?limit=50&sort=desc"); MKT = (j.news || []).map(m => bz(m, false)); } catch {}
  if (tab === "all") draw();
}

AgFeed.on(m => {
  if (m.type === "status" && m.feed === "news") {
    state = m.status === "on" ? "on" : m.status === "bad" ? "bad" : "wait";
    note = m.status === "on" ? "connected" : (m.note || "");
    show();
  } else if (m.type === "reconnected" && m.feed === "news") {
    HIST.delete(ticker); loadSym(ticker); loadMarket();
  } else if (m.type === "data" && m.feed === "news") {
    let symHit = false, any = false;
    for (const n of m.data) {
      if (n.T !== "n") continue;
      const x = bz(n, true);
      if (!x.headline || LIVE.some(y => y.id === x.id)) continue;
      LIVE.unshift(x); any = true;
      if (x.syms.includes(ticker)) { symHit = true; if (tab !== "sym") newSym++; }
      else if (tab !== "all") newAll++;
    }
    if (LIVE.length > 400) LIVE.length = 400;
    if (!any) return;
    if (symHit) { lastAt = new Date(); if (document.hidden) { unseen++; document.title = "(" + unseen + ") " + baseTitle; } }
    if (tab === "all" || symHit) draw(); else show();
  }
});
document.addEventListener("visibilitychange", () => { if (!document.hidden && unseen) { unseen = 0; document.title = baseTitle; } });

let curTicker = null;
function syncSub() {
  if (!subbedAll) { subbedAll = true; AgFeed.subscribe("news", { news: ["*"] }); }
  if (ticker && ticker !== curTicker) { curTicker = ticker; newSym = 0; loadSym(ticker); draw(); }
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
    if (add.length) { facts.news = cur.concat(add); if (tab === "sym") draw(); }
  } catch {}
}

// ---------- Connected markets: full uranium industry (same 14 members as Finviz "Uranium"), sorted by change ----------
const URANIUM = ["UUUU", "CCJ", "NXE", "UEC", "DNN", "LEU", "UROY", "URG", "EU", "ISOU", "NUCL", "AEC", "JAGU", "LIS"];
const BENCH = { URA: "Uranium ETF", SPY: "S&P 500", QQQ: "Nasdaq 100" };
const baseLinks = window.loadLinks;
if (typeof baseLinks === "function" && typeof quick === "function") {
  window.loadLinks = async function (my, again) {
    const t = ticker;
    if (!URANIUM.includes(t)) return baseLinks(my, again);
    const box = document.getElementById("links");
    if (!box) return;
    if (!again) box.innerHTML = '<p class="sub">Loading...</p>';
    const syms = URANIUM.concat(Object.keys(BENCH));
    const qs = await Promise.all(syms.map(x => quick(x).catch(() => null)));
    if (my !== turn || t !== ticker) return;
    const rows = syms.map((x, i) => ({ s: x, c: qs[i] && qs[i].c ? qs[i].c : null, v: qs[i] && qs[i].c ? qs[i].dp : null })).filter(r => r.v != null);
    const ind = rows.filter(r => URANIUM.includes(r.s)).sort((a, b) => b.v - a.v);
    const bench = rows.filter(r => BENCH[r.s]);
    const pc = v => '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + Math.abs(v).toFixed(2) + "%</span>";
    const px = c => c < 1 ? c.toFixed(4) : c.toFixed(2);
    const line = (r, label) => '<div' + (r.s === t ? ' style="font-weight:700;background:rgba(96,165,250,.14);border-radius:4px"' : "") + '><dt><a href="#" data-go="' + r.s + '">' + r.s + "</a> " + (label ? esc(label) : '<span class="sub">$' + px(r.c) + "</span>") + "</dt><dd>" + pc(r.v) + "</dd></div>";
    const peers = ind.filter(r => r.s !== t).map(r => r.v).sort((a, b) => a - b);
    const med = peers.length ? (peers.length % 2 ? peers[peers.length >> 1] : (peers[peers.length / 2 - 1] + peers[peers.length / 2]) / 2) : null;
    const me = ind.find(r => r.s === t), rank = ind.findIndex(r => r.s === t) + 1, up = ind.filter(r => r.v > 0).length;
    let say = "";
    if (me && med != null) {
      const g = me.v - med;
      say = t + " ranks #" + rank + " of " + ind.length + " uranium stocks today and is " + (Math.abs(g) < 0.5 ? "moving with the group" : Math.abs(g).toFixed(1) + " points " + (g > 0 ? "stronger" : "weaker") + " than the group median") + " (" + (med >= 0 ? "+" : "") + med.toFixed(2) + "%). " + up + " of " + ind.length + " are up.";
    }
    box.innerHTML = '<p class="sub" style="margin:0 0 4px">Uranium industry, sorted by today\'s change</p><dl>' + ind.map(r => line(r)).join("") + '</dl><p class="sub" style="margin:8px 0 4px">Benchmarks</p><dl>' + bench.map(r => line(r, BENCH[r.s])).join("") + "</dl>" + (say ? '<p class="sub">' + esc(say) + "</p>" : "");
  };
  if (URANIUM.includes(ticker)) window.loadLinks(turn, false);
}

// IPO radar lives in its own file (tree/ipo.js)
if (!window.__ipoBoot) { const ip = document.createElement("script"); ip.src = "/tree/ipo.js?v=1"; document.head.appendChild(ip); }

syncSub();
loadMarket();
draw();
setInterval(syncSub, 1000);
setInterval(backup, 60000);
setInterval(() => { if (list.querySelector("li.fresh")) draw(); }, 60000);
}
})();
