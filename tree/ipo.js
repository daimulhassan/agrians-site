/* ipo.js - IPO radar for /tree
   Sources (all free, official or already connected):
   - SEC EDGAR via the agrians-news relay: S-1/F-1 (filed), EFFECT (SEC approved), 8-A12B (exchange listing), 424B4 (priced)
   - Benzinga news via Alpaca: "files for IPO" and "prices IPO" headlines, live and history
   Stages:  Pipeline (S-1/F-1 filed) -> Listing soon (8-A filed, usually days away) -> Priced / trading */
(() => {
"use strict";
if (window.__ipoBoot) return;
window.__ipoBoot = true;
const R = "https://agrians-news.agrians-enterprises.workers.dev";
const SPAC = /acquisition (corp|co|company|inc|ltd|limited|holdings)|\bspac\b|blank check|capital acquisition/i;
const FUND = /\b(trust|etf|fund|funds|portfolio|series|shares)\b/i;
const SECTOR_RE = /uranium|nuclear|enrich|rare earth|lithium|mining|mines|minerals|metals|energy|power|reactor|fuel|graphite|vanadium|critical/i;
const SECTOR_SIC = new Set(["1000", "1040", "1090", "1094", "1099", "1311", "1381", "2810", "2819", "2860", "3510", "4911", "4931", "4932", "4991"]);
const SIC_NAME = { "1000": "Metal mining", "1040": "Gold mining", "1090": "Metal ores", "1311": "Oil & gas", "2810": "Inorganic chemicals", "2819": "Inorganic chemicals", "2834": "Pharma", "2836": "Biotech", "3674": "Semiconductors", "3841": "Medical devices", "4911": "Electric power", "6022": "Bank", "6199": "Finance", "6770": "SPAC", "7311": "Advertising", "7370": "IT services", "7372": "Software", "7374": "Data processing", "8200": "Education", "8731": "Research" };
const IPO_NEWS = /\b(prices?|priced|pricing of|announces pricing)\b[^.]{0,50}\b(initial public offering|IPO)\b|\bfiles? for\b[^.]{0,30}\bIPO\b|\b(begins?|commences?) trading\b|\bapproved for listing\b|\b(upsized|downsized) (initial public offering|IPO)\b|\bcloses? (its )?initial public offering\b/i;
const PERIODIC = new Set(["10-K", "10-Q", "20-F", "40-F"]);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const md = d => d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "-";
const daysAgo = d => Math.round((Date.now() - Date.parse(d + "T12:00:00Z")) / 864e5);

const S = { asOf: null, listing: [], pipeline: [], live: [], updated: 0, err: "", busy: false, sectorOnly: false, showSpac: false, open: true };
try { const p = JSON.parse(localStorage.getItem("ipo.prefs")) || {}; S.sectorOnly = !!p.sectorOnly; S.showSpac = !!p.showSpac; } catch {}
const savePrefs = () => { try { localStorage.setItem("ipo.prefs", JSON.stringify({ sectorOnly: S.sectorOnly, showSpac: S.showSpac })); } catch {} };

async function get(path) { const r = await fetch(R + path); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || ("HTTP " + r.status)); return j; }
async function search(forms, start, end) {
  let out = [], from = 0;
  for (let p = 0; p < 5; p++) {
    const r = await get("/rest/edgar/search?forms=" + forms + "&start=" + start + "&end=" + end + (from ? "&from=" + from : ""));
    out = out.concat(r.hits || []);
    from = out.length;
    if (!r.hits || !r.hits.length || from >= r.total) break;
  }
  return out;
}
async function company(cik) {
  const k = "ipo.co." + cik;
  try { const c = JSON.parse(localStorage.getItem(k)); if (c && Date.now() - c.t < 6 * 3600e3) return c.v; } catch {}
  const v = await get("/rest/edgar/company?cik=" + cik);
  try { localStorage.setItem(k, JSON.stringify({ t: Date.now(), v })); } catch {}
  return v;
}
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k]); } catch { out[k] = null; } } }));
  return out;
}
function tickerOf(name) { const m = /\(([A-Z0-9.\-, ]{1,40})\)\s*\(CIK/.exec(name || ""); return m ? m[1].split(",")[0].trim() : ""; }
function cleanName(name) { return String(name || "").replace(/\s*\([^)]*\)/g, "").trim(); }
function isSector(name, sic, desc) { return SECTOR_SIC.has(String(sic)) || SECTOR_RE.test(name + " " + (desc || "")); }

async function refresh() {
  if (S.busy) return;
  S.busy = true; S.err = ""; draw();
  try {
    const end = S.asOf || iso(Date.now());
    const endMs = Date.parse(end + "T23:59:59Z");
    // 1) 8-A12B in the last 21 days -> possible new listings
    const eightA = await search("8-A12B", iso(endMs - 21 * 864e5), end);
    const byCik = new Map();
    for (const h of eightA) {
      if (!h.cik || FUND.test(cleanName(h.name)) || !h.sic) continue;
      if (!S.showSpac && (h.sic === "6770" || SPAC.test(h.name))) continue;
      const cur = byCik.get(h.cik);
      if (!cur || h.date > cur.date) byCik.set(h.cik, h);
    }
    const cands = [...byCik.values()];
    const infos = await pool(cands, 3, h => company(h.cik));
    const listing = [];
    cands.forEach((h, i) => {
      const c = infos[i]; if (!c) return;
      const f = (c.filings || []).filter(x => x.date <= end);
      const eight = f.filter(x => x.form === "8-A12B").map(x => x.date).sort().pop() || h.date;
      const reg = f.filter(x => /^(S-1|F-1)(\/A)?$/.test(x.form) && daysAgo(x.date) <= 400 + daysAgo(end));
      if (!reg.length) return;                                   // no recent S-1/F-1: existing company moving exchange
      if (f.some(x => PERIODIC.has(x.form) && x.date < eight)) return;  // already filing annual/quarterly reports: not an IPO
      const firstReg = reg.map(x => x.date).sort()[0];
      const effect = f.filter(x => x.form === "EFFECT" && x.date >= firstReg).map(x => x.date).sort().pop() || "";
      const priced = f.filter(x => x.form === "424B4" && x.date >= eight).map(x => x.date).sort()[0] || "";
      const stage = priced ? "priced" : effect && effect >= eight ? "effective" : "8a";
      listing.push({ cik: c.cik, name: c.name || cleanName(h.name), ticker: (c.tickers || [])[0] || tickerOf(h.name), exch: (c.exchanges || [])[0] || "", sic: c.sic, sicDesc: c.sicDescription || SIC_NAME[c.sic] || "", s1: firstReg, effect, eight, priced, stage, spac: c.sic === "6770" || SPAC.test(c.name || ""), news: [] });
    });
    // 2) Benzinga IPO headlines for the tickers we found
    const ticks = listing.map(x => x.ticker).filter(Boolean);
    for (let i = 0; i < ticks.length; i += 10) {
      try {
        const j = await get("/rest/news?symbols=" + encodeURIComponent(ticks.slice(i, i + 10).join(",")) + "&limit=50&sort=desc&start=" + iso(endMs - 120 * 864e5) + "T00:00:00Z&end=" + end + "T23:59:59Z");
        for (const n of (j.news || [])) if (IPO_NEWS.test(n.headline || "")) for (const x of listing) if ((n.symbols || []).includes(x.ticker)) x.news.push({ h: n.headline, url: n.url, t: n.created_at });
      } catch {}
    }
    const order = { priced: 0, effective: 1, "8a": 2 };
    listing.sort((a, b) => order[a.stage] - order[b.stage] || (b.priced || b.eight).localeCompare(a.priced || a.eight));
    S.listing = listing;
    // 3) Pipeline: original S-1 / F-1 filings in the last 60 days from companies not yet trading
    const reg = await search("S-1,F-1", iso(endMs - 60 * 864e5), end);
    const seen = new Set(listing.map(x => x.cik)), pipe = [];
    for (const h of reg) {
      if ((h.form !== "S-1" && h.form !== "F-1") || !h.cik || seen.has(h.cik)) continue;
      if (tickerOf(h.name)) continue;                             // already has a ticker: resale/secondary, not an IPO
      const spac = h.sic === "6770" || SPAC.test(h.name);
      if ((spac && !S.showSpac) || FUND.test(cleanName(h.name))) continue;
      seen.add(h.cik);
      pipe.push({ cik: h.cik, name: cleanName(h.name), form: h.form, date: h.date, sic: h.sic, sicDesc: SIC_NAME[h.sic] || (h.sic ? "SIC " + h.sic : ""), state: h.state, spac });
    }
    pipe.sort((a, b) => b.date.localeCompare(a.date));
    S.pipeline = pipe;
    S.updated = Date.now();
  } catch (e) { S.err = String((e && e.message) || e); }
  S.busy = false;
  draw();
}

// ---------- UI ----------
const newsCard = document.getElementById("news") && document.getElementById("news").closest(".card");
if (!newsCard) return;
const card = document.createElement("section");
card.className = "card"; card.id = "ipoCard";
newsCard.insertAdjacentElement("afterend", card);
const css = document.createElement("style");
css.textContent = "#ipoCard .it{padding:6px 4px;border-bottom:1px solid rgba(128,128,128,.2);font-size:12.5px;line-height:1.4}"
 + "#ipoCard .it.sec{background:rgba(234,179,8,.13);border-radius:4px}#ipoCard .top{display:flex;gap:6px;align-items:baseline;flex-wrap:wrap}"
 + "#ipoCard .top a{font-weight:600}#ipoCard .st{display:inline-block;padding:0 6px;border-radius:4px;font-size:11px;border:1px solid;white-space:nowrap}"
 + "#ipoCard .st.priced{color:#16a34a;border-color:#16a34a}#ipoCard .st.effective{color:#ea580c;border-color:#ea580c}#ipoCard .st.a8{color:#2563eb;border-color:#2563eb}"
 + "#ipoCard .bar{display:flex;gap:12px;flex-wrap:wrap;align-items:center;font-size:12px;margin:2px 0 6px}"
 + "#ipoCard .bar label{display:inline-flex;align-items:center;gap:4px;margin:0;width:auto;font-size:12px;font-weight:400}#ipoCard .bar input{width:auto;height:auto;margin:0}"
 + "#ipoCard .bar button{width:auto;font-size:12px;padding:2px 10px}#ipoCard .wrap{max-height:560px;overflow:auto}"
 + "#ipoCard h3{font-size:13px;margin:10px 0 2px}#ipoCard .ln{margin:2px 0;font-size:12.5px}";
document.head.appendChild(css);

function stageTag(x) {
  if (x.stage === "priced") return '<span class="st priced">Priced ' + md(x.priced) + "</span>";
  if (x.stage === "effective") return '<span class="st effective">SEC effective + 8-A: trading in days</span>';
  return '<span class="st a8">8-A filed: listing soon</span>';
}
const edgar = cik => "https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=" + esc(cik) + "&type=&dateb=&owner=include&count=40";
function listRow(x, sec) {
  const dates = ["S-1 " + md(x.s1), x.effect ? "Effective " + md(x.effect) : "", "8-A " + md(x.eight), x.priced ? "Priced " + md(x.priced) : ""].filter(Boolean).join(" · ");
  return '<div class="it' + (sec ? " sec" : "") + '"><div class="top"><a href="' + edgar(x.cik) + '" target="_blank" rel="noopener noreferrer">' + esc(x.name) + "</a>"
    + (x.ticker ? "<b>" + esc(x.ticker) + "</b>" : "") + (x.exch ? '<span class="sub">' + esc(x.exch) + "</span>" : "") + stageTag(x) + (x.spac ? '<span class="sub">SPAC</span>' : "") + "</div>"
    + '<div class="sub">' + dates + (x.sicDesc ? " · " + esc(x.sicDesc) : "") + "</div>"
    + x.news.slice(0, 2).map(n => '<div><a href="' + esc(n.url) + '" target="_blank" rel="noopener noreferrer">' + esc(n.h) + '</a> <span class="sub">' + md(String(n.t).slice(0, 10)) + "</span></div>").join("") + "</div>";
}
function pipeRow(x, sec) {
  return '<div class="it' + (sec ? " sec" : "") + '"><div class="top"><a href="' + edgar(x.cik) + '" target="_blank" rel="noopener noreferrer">' + esc(x.name) + "</a>" + (x.spac ? '<span class="sub">SPAC</span>' : "") + "</div>"
    + '<div class="sub">' + esc(x.form) + " filed " + md(x.date) + (x.sicDesc ? " · " + esc(x.sicDesc) : "") + (x.state ? " · " + esc(x.state) : "") + "</div></div>";
}
function draw() {
  const sec = x => isSector(x.name, x.sic, x.sicDesc);
  const L = S.listing.filter(x => !S.sectorOnly || sec(x)), P = S.pipeline.filter(x => !S.sectorOnly || sec(x)).slice(0, 40);
  const live = S.live.slice(0, 8);
  card.innerHTML = '<h2>IPO radar</h2><div class="bar"><span class="sub">SEC EDGAR + Benzinga' + (S.asOf ? " · as of " + esc(S.asOf) + " (backtest)" : "") + " · " + (S.busy ? "updating..." : S.updated ? "updated " + new Date(S.updated).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "") + "</span>"
    + '<label><input type="checkbox" id="ipoSector"' + (S.sectorOnly ? " checked" : "") + '>Energy/mining only</label><label><input type="checkbox" id="ipoSpac"' + (S.showSpac ? " checked" : "") + '>Show SPACs</label><button type="button" id="ipoRefresh">Refresh</button></div>'
    + (S.err ? '<p class="sub" style="color:#dc2626">Error: ' + esc(S.err) + "</p>" : "")
    + '<div class="wrap">'
    + (live.length ? "<h3>Live IPO headlines</h3>" + live.map(n => '<div class="ln"><a href="' + esc(n.url) + '" target="_blank" rel="noopener noreferrer">' + esc(n.h) + '</a> <span class="sub">' + esc((n.s || []).join(", ")) + " · " + new Date(n.t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) + "</span></div>").join("") : "")
    + "<h3>Listing soon / just priced (" + L.length + ")</h3>"
    + (L.length ? L.map(x => listRow(x, sec(x))).join("") : '<p class="sub">' + (S.busy ? "Checking SEC filings..." : "No new listings in the last 3 weeks.") + "</p>")
    + "<h3>Pipeline: new S-1 / F-1 filings, last 60 days (" + P.length + (S.pipeline.length > 40 && !S.sectorOnly ? " of " + S.pipeline.length : "") + ")</h3>"
    + (P.length ? P.map(x => pipeRow(x, sec(x))).join("") : '<p class="sub">' + (S.busy ? "Loading..." : "None.") + "</p>")
    + '<p class="sub" style="margin-top:8px">S-1/F-1 = filed to go public (weeks away). SEC effective + 8-A = approved and registered with the exchange, usually trades within days. Priced = final price set (424B4). Exact first-trade dates are not in SEC data; live "prices IPO" headlines give the final confirmation. Highlighted = energy/mining. Not investment advice.</p></div>';
  card.querySelector("#ipoSector").onchange = e => { S.sectorOnly = e.target.checked; savePrefs(); draw(); };
  card.querySelector("#ipoSpac").onchange = e => { S.showSpac = e.target.checked; savePrefs(); refresh(); };
  card.querySelector("#ipoRefresh").onclick = () => refresh();
}

// live IPO headlines from the news stream (already subscribed to all news by live-news.js)
let actx = null;
function beep() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 760; g.gain.setValueAtTime(0.0001, actx.currentTime); g.gain.exponentialRampToValueAtTime(0.2, actx.currentTime + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + 0.4); o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + 0.45); } catch {} }
if (window.AgFeed) AgFeed.on(m => {
  if (m.type !== "data" || m.feed !== "news") return;
  let hit = false;
  for (const n of m.data) {
    if (n.T !== "n" || !IPO_NEWS.test(n.headline || "")) continue;
    if (S.live.some(x => x.id === n.id)) continue;
    S.live.unshift({ id: n.id, h: n.headline, url: n.url, s: n.symbols || [], t: Date.parse(n.created_at) || Date.now() });
    hit = true;
  }
  if (hit) { S.live.length = Math.min(S.live.length, 20); beep(); draw(); }
});

window.__ipo = { S, refresh, backtest: d => { S.asOf = d; return refresh(); }, live: () => { S.asOf = null; return refresh(); } };
draw();
refresh();
setInterval(() => { if (!document.hidden && !S.asOf) refresh(); }, 30 * 60e3);
})();
