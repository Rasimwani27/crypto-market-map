/* Crypto Market Map: the main page. Reads /api/snapshot and turns it into plain sentences and pictures. */
"use strict";

const $ = (s) => document.querySelector(s);
let SNAP = null, BY = {}, CURRENT = "SOL";

// ----------------------------------------------------------------------------- helpers
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function price(v) {
  if (v == null || !isFinite(v)) return "–";
  const a = Math.abs(v);
  if (a >= 1000) return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (a >= 1) return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (a >= 0.01) return v.toFixed(4);
  return v.toPrecision(3);
}
const pct = (v, d = 1) => (v == null || !isFinite(v) ? "–" : (v > 0 ? "+" : "") + v.toFixed(d) + "%");
const dir = (v, dead = 0.05) => (v == null || Math.abs(v) < dead ? "flat" : v > 0 ? "up" : "down");
const colored = (v, d = 1) => `<span class="${dir(v)}">${pct(v, d)}</span>`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function usd(v) {
  if (v == null) return "–";
  if (v >= 1e12) return "$" + (v / 1e12).toFixed(2) + "T";
  if (v >= 1e9) return "$" + (v / 1e9).toFixed(1) + "B";
  return "$" + (v / 1e6).toFixed(0) + "M";
}
function ago(iso) {
  const m = (Date.now() - new Date(iso).getTime()) / 60000;
  if (m < 1.5) return "just now";
  if (m < 60) return Math.round(m) + " min ago";
  if (m < 1440) return Math.round(m / 60) + " h ago";
  return Math.round(m / 1440) + " days ago";
}
function corr(a, b, w = "90") {
  const i = SNAP.ids.indexOf(a), j = SNAP.ids.indexOf(b);
  return i < 0 || j < 0 ? null : SNAP.matrix[w][i][j];
}
const GLYPH = { NDX: "N", SPX: "S&P", VIX: "!", DXY: "$", US10Y: "%", US3M: "%", GOLD: "Au", SILVER: "Ag", OIL: "OIL", COPPER: "Cu", EURUSD: "€", USDJPY: "¥", NVDA: "NV" };
function icon(id, size = 20) {
  const n = BY[id];
  const fb = `<span class="ph" style="width:${size}px;height:${size}px;font-size:${Math.max(8, size * 0.38)}px">${esc(GLYPH[id] || id.slice(0, 3))}</span>`;
  if (!n?.image) return fb;
  return `<img src="${esc(n.image)}" width="${size}" height="${size}" alt="" loading="lazy" onerror="this.outerHTML='${fb.replace(/'/g, "\\'").replace(/"/g, "&quot;")}'">`;
}
function spark(vals, { w = 120, h = 40, color = null, fill = true } = {}) {
  if (!vals || vals.length < 2) return "";
  const lo = Math.min(...vals), hi = Math.max(...vals), up = vals[vals.length - 1] >= vals[0];
  const c = color || (up ? "#34d399" : "#fb7185");
  const x = (i) => (i / (vals.length - 1)) * w, y = (v) => h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 6);
  const d = vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const id = "s" + Math.random().toString(36).slice(2, 8);
  return `<svg class="sp" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".35"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>
    ${fill ? `<path d="${d}L${w},${h}L0,${h}Z" fill="url(#${id})"/>` : ""}<path d="${d}" fill="none" stroke="${c}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}
const coins = () => SNAP.nodes.filter((n) => n.kind === "crypto").sort((a, b) => (b.mcap || 0) - (a.mcap || 0));
function pickCoin(id) {
  if (BY[id]?.kind !== "crypto") return;
  CURRENT = id; renderPicker(); renderCoin();
  $("#coin").scrollIntoView({ behavior: "smooth" });
}
function wire(root) { root.querySelectorAll("[data-coin]").forEach((el) => el.addEventListener("click", () => pickCoin(el.dataset.coin))); }

const DRIVERS = [
  { id: "NDX", name: "Tech stocks", low: "tech stocks", full: "Nasdaq", rises: "tech stocks rise" },
  { id: "SPX", name: "US stocks", low: "US stocks", full: "S&P 500", rises: "US stocks rise" },
  { id: "VIX", name: "Fear", low: "fear", full: "VIX fear index", rises: "fear rises" },
  { id: "DXY", name: "US dollar", low: "the dollar", full: "Dollar index", rises: "the dollar gets stronger" },
  { id: "US10Y", name: "Interest rates", low: "interest rates", full: "US 10-year yield", rises: "interest rates rise" },
  { id: "GOLD", name: "Gold", low: "gold", full: "Gold price", rises: "gold rises" },
  { id: "OIL", name: "Oil", low: "oil", full: "Crude oil", rises: "oil rises" },
];
function effects() {
  return DRIVERS.map((d) => {
    const n = BY[d.id];
    if (!n) return null;
    const c = corr(d.id, "BTC", "90"), move = n.chg1d;
    let push = "flat", force = 0;
    if (c != null && Math.abs(c) >= 0.2 && move != null && Math.abs(move) >= 0.2) {
      push = Math.sign(c) * Math.sign(move) > 0 ? "up" : "down";
      force = Math.sign(c) * Math.sign(move) * Math.abs(c) * Math.min(1.5, Math.abs(move) / 1.5);
    }
    return { ...d, n, c, move, push, force };
  }).filter(Boolean);
}

// ----------------------------------------------------------------------------- mood + hero
function moodScore() {
  const g = SNAP.global || {}, btc = BY.BTC || {}, vix = BY.VIX?.price ?? 20;
  const recent = SNAP.news.slice(0, 60).map((x) => x.score);
  const tone = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
  const s = 50 + clamp((g.mcap_change_24h ?? btc.chg1d ?? 0) * 4, -22, 22) + clamp((btc.chg7d ?? 0) * 1.2, -16, 16)
    + clamp(-(vix - 20), -8, 8) + clamp(tone * 20, -6, 6);
  const v = Math.round(clamp(s, 0, 100));
  const label = v < 20 ? "Extreme fear" : v < 40 ? "Fear" : v < 60 ? "Neutral" : v < 80 ? "Greed" : "Extreme greed";
  return { v, label };
}

function renderHero() {
  const g = SNAP.global || {}, btc = BY.BTC || {};
  const mc = g.mcap_change_24h ?? btc.chg1d ?? 0;
  const [a, b] = mc <= -5 ? ["Bad day", "for crypto."] : mc <= -2 ? ["Crypto is", "falling."] : mc < -0.5 ? ["Crypto is", "slipping."]
    : mc < 0.5 ? ["A quiet day", "in crypto."] : mc < 2 ? ["Crypto is", "edging up."] : mc < 5 ? ["Good day", "for crypto."] : ["Crypto is", "ripping."];
  const [c1, c2, c3] = mc < -0.5 ? ["#fb7185", "#f472b6", "#a78bfa"] : mc > 0.5 ? ["#34d399", "#22d3ee", "#a78bfa"] : ["#fbbf24", "#f472b6", "#a78bfa"];
  const h = $("#headline");
  h.innerHTML = `${a}<br><span class="grad">${b}</span>`;
  h.style.setProperty("--c1", c1); h.style.setProperty("--c2", c2); h.style.setProperty("--c3", c3);
  const mood = moodScore();
  $("#mood-eyebrow").innerHTML = `<span style="color:${c1}">●</span> Market mood: ${mood.label} · ${mood.v}/100`;
  const ef = effects(), ups = ef.filter((e) => e.push === "up"), downs = ef.filter((e) => e.push === "down");
  const list = (arr) => arr.map((e) => `${e.low} ${pct(e.move)}`).join(", ");
  let why;
  if (Math.abs(mc) < 0.5) why = "Nothing big is moving. ";
  else if (mc < 0 && downs.length > ups.length) why = `The outside world is dragging it: <b>${list(downs)}</b>. `;
  else if (mc < 0) why = `This drop is <b>coming from inside crypto</b>. ${ups.length ? `The outside world should have helped (${list(ups)}).` : "Stocks, the dollar and fear were calm."} `;
  else if (ups.length >= downs.length && ups.length) why = `The outside world is helping: <b>${list(ups)}</b>. `;
  else why = `This rise is <b>coming from inside crypto</b>, not from stocks or the dollar. `;
  const topic = SNAP.topics?.[0];
  if (topic) why += `Hottest news theme: <b>${esc(topic.topic.toLowerCase())}</b>.`;
  $("#why").innerHTML = why;
  const stat = (l, v, c, sp) => `<div class="stat">${sp || ""}<div class="l">${l}</div><div class="v">${v}</div>${c != null ? `<div class="c ${dir(c)}">${pct(c)} today</div>` : ""}</div>`;
  $("#hero-stats").innerHTML = stat("All of crypto", usd(g.total_mcap), mc)
    + stat("Bitcoin", "$" + price(btc.price), btc.chg1d, spark(btc.spark, { fill: true }))
    + stat("Bitcoin's share", g.btc_dom ? g.btc_dom.toFixed(1) + "%" : "–", null)
    + stat("Bitcoin this week", `<span class="${dir(btc.chg7d)}">${pct(btc.chg7d)}</span>`, null);
}

// ----------------------------------------------------------------------------- tape
function renderTape() {
  const ids = [...coins().slice(0, 26).map((n) => n.id), "NDX", "SPX", "DXY", "GOLD", "OIL", "VIX"];
  const one = ids.filter((id) => BY[id]).map((id) => {
    const n = BY[id];
    return `<span class="tk">${icon(id, 16)}<b>${id}</b>${id === "US10Y" ? n.price.toFixed(2) + "%" : price(n.price)} ${colored(n.chg1d)}</span>`;
  }).join("");
  $("#tape").innerHTML = one + one;
}

// ----------------------------------------------------------------------------- forces
function renderForces() {
  const mood = moodScore();
  $("#needle").style.transform = `rotate(${-90 + mood.v * 1.8}deg)`;
  $("#gauge-val").textContent = mood.v;
  $("#gauge-lbl").textContent = mood.label;
  $("#gauge-lbl").style.color = mood.v < 40 ? "var(--down)" : mood.v > 60 ? "var(--up)" : "#fbbf24";
  const ef = effects();
  const net = clamp(ef.reduce((a, e) => a + e.force, 0) / 2, -1, 1);
  const pos = 50 + net * 44;
  $("#tug-ball").style.left = pos + "%";
  const fill = $("#tug-fill");
  fill.style.left = Math.min(50, pos) + "%"; fill.style.width = Math.abs(pos - 50) + "%";
  fill.style.background = net >= 0 ? "linear-gradient(90deg,#34d39922,#34d399)" : "linear-gradient(90deg,#fb7185,#fb718522)";
  fill.style.boxShadow = `0 0 24px ${net >= 0 ? "#34d39988" : "#fb718588"}`;
  const pill = (e) => `<span class="pull ${e.push}">${e.name} ${pct(e.move)}</span>`;
  const downs = ef.filter((e) => e.push === "down"), ups = ef.filter((e) => e.push === "up"), none = ef.filter((e) => e.push === "flat");
  $("#team-down").innerHTML = downs.map(pill).join("") || `<span class="pull none">nobody</span>`;
  $("#team-up").innerHTML = ups.map(pill).join("") || `<span class="pull none">nobody</span>`;
  const mc = SNAP.global?.mcap_change_24h ?? BY.BTC?.chg1d ?? 0;
  const says = net > 0.08 ? "UP" : net < -0.08 ? "DOWN" : "nowhere in particular";
  const did = mc > 0.5 ? "UP" : mc < -0.5 ? "DOWN" : "flat";
  let v = `The outside world says crypto should go <b class="${net > 0.08 ? "up" : net < -0.08 ? "down" : ""}">${says}</b>. Crypto actually went <b class="${dir(mc, 0.5)}">${did} ${pct(mc)}</b>. `;
  if ((says === "UP" && did === "DOWN") || (says === "DOWN" && did === "UP")) v += "They disagree, so <b>something inside crypto is in charge today</b>: selling, liquidations or crypto news.";
  else if (says === did) v += "They agree: crypto is riding the wider market today.";
  else v += "The outside world isn't driving it much today.";
  if (none.length) v += ` <span class="muted">No effect: ${none.map((e) => e.low).join(", ")}.</span>`;
  $("#tug-verdict").innerHTML = v;
  const bars = (c) => { const k = Math.round(Math.min(1, Math.abs(c ?? 0)) * 5); return `<span class="bars5">${[0, 1, 2, 3, 4].map((i) => `<i class="${i < k ? "on" : ""}"></i>`).join("")}</span>`; };
  $("#drivers").innerHTML = ef.map((e) => {
    const rule = e.c == null ? "Not enough data." : Math.abs(e.c) < 0.2 ? "No real link to Bitcoin lately."
      : `When ${e.rises}, Bitcoin usually <b>${e.c > 0 ? "rises too" : "falls"}</b>.`;
    const badge = e.push === "up" ? "▲ Pushing crypto up" : e.push === "down" ? "▼ Pushing crypto down" : "• No effect today";
    return `<div class="drv glass">${spark(e.n.spark, { w: 90, h: 38 })}<h3>${e.name}</h3><div class="sub">${e.full} · last US session</div>
      <div class="mv ${dir(e.move)}">${pct(e.move)}</div><div class="rule">${rule}</div>
      <div class="sub">Link to Bitcoin ${bars(e.c)}</div><div class="badge ${e.push}">${badge}</div></div>`;
  }).join("");
}

// ----------------------------------------------------------------------------- treemap
function squarify(items, x, y, w, h) {
  const out = [];
  let rest = items.slice();
  while (rest.length) {
    const short = Math.min(w, h);
    const worst = (row) => { const s = row.reduce((a, r) => a + r.a, 0), mx = Math.max(...row.map((r) => r.a)), mn = Math.min(...row.map((r) => r.a)); return Math.max((short * short * mx) / (s * s), (s * s) / (short * short * mn)); };
    const row = [rest[0]];
    let i = 1;
    while (i < rest.length && worst([...row, rest[i]]) <= worst(row)) row.push(rest[i++]);
    const s = row.reduce((a, r) => a + r.a, 0), thick = s / short;
    let off = 0;
    for (const r of row) {
      const len = r.a / thick;
      out.push(w >= h ? { ...r, x, y: y + off, w: thick, h: len } : { ...r, x: x + off, y, w: len, h: thick });
      off += len;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    rest = rest.slice(i);
  }
  return out;
}
function tileColor(v) {
  const t = clamp((v ?? 0) / 8, -1, 1), a = Math.abs(t);
  const base = [42, 47, 69], to = t >= 0 ? [5, 150, 105] : [190, 18, 60];
  const c = base.map((b, i) => Math.round(b + (to[i] - b) * (0.15 + 0.85 * a)));
  return `linear-gradient(145deg, rgb(${c.map((x) => Math.min(255, x + 22)).join(",")}), rgb(${c.join(",")}))`;
}
function renderTreemap() {
  const box = $("#treemap"), W = box.clientWidth, H = box.clientHeight;
  if (!W) return;
  const list = coins().filter((n) => n.mcap);
  const vals = list.map((n) => n.mcap ** 0.62), tot = vals.reduce((a, b) => a + b, 0);
  const items = list.map((n, i) => ({ n, a: (vals[i] / tot) * W * H }));
  box.innerHTML = squarify(items, 0, 0, W, H).map((t) => {
    const s = Math.min(t.w, t.h), big = s > 90, mid = s > 48;
    const f = clamp(s / 4.2, 10, 34);
    return `<div class="tile" data-coin="${t.n.id}" title="${esc(t.n.name)}: ${pct(t.n.chg1d)} today, market cap ${usd(t.n.mcap)}"
      style="left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;background:${tileColor(t.n.chg1d)}">
      ${big ? icon(t.n.id, clamp(s / 3.2, 18, 56)) : ""}${mid ? `<b style="font-size:${f}px">${t.n.id}</b><span style="font-size:${clamp(f * 0.55, 9, 18)}px">${pct(t.n.chg1d)}</span>` : s > 26 ? `<b style="font-size:10px">${t.n.id}</b>` : ""}</div>`;
  }).join("");
  wire(box);
}

// ----------------------------------------------------------------------------- check my coin
function renderPicker() {
  $("#picker").innerHTML = coins().map((n) => `<button class="pk ${n.id === CURRENT ? "on" : ""}" data-coin="${n.id}">${icon(n.id, 20)}${n.id}</button>`).join("");
  $("#picker").querySelectorAll(".pk").forEach((el) => el.addEventListener("click", () => { CURRENT = el.dataset.coin; renderPicker(); renderCoin(); }));
}
const mini = (id) => `<span class="mini" data-coin="${id}">${icon(id, 16)}${id} <span class="${dir(BY[id]?.chg1d)}">${pct(BY[id]?.chg1d)}</span></span>`;
function renderCoin() {
  const id = CURRENT, n = BY[id];
  if (!n) return;
  const rows = [];
  const c = n.corr_btc?.["90"];
  rows.push(["What it is", esc(n.desc)]);
  if (id === "BTC") rows.push(["Its role", "Bitcoin leads the market. Most coins follow it, so watch it first."]);
  else {
    rows.push(["Does it follow Bitcoin?", c == null ? "Not enough data yet." : c >= 0.8 ? "<b>Yes, very closely.</b> It almost always goes the same way as Bitcoin."
      : c >= 0.6 ? "<b>Mostly.</b> It usually goes the same way as Bitcoin." : c >= 0.4 ? "<b>Partly.</b> It often does its own thing." : "<b>Not much.</b> It moves mostly on its own."]);
    if (n.beta_btc != null && c != null && c >= 0.4)
      rows.push(["How hard it swings", `When Bitcoin moves 10%, ${id} usually moves about <b>${(n.beta_btc * 10).toFixed(0)}%</b>. ${n.beta_btc > 1.25 ? "Wilder than Bitcoin: more risk." : n.beta_btc < 0.8 ? "Calmer than Bitcoin." : "About the same as Bitcoin."}`]);
  }
  const deps = SNAP.links.filter((l) => l.source === id && l.kind !== "macro");
  rows.push(["It depends on", deps.length ? deps.map((l) => `${BY[l.target] ? mini(l.target) : ""} ${esc(l.why)}`).join("<br>") : "Nothing in particular. It is its own network."]);
  const kids = [...new Set(SNAP.links.filter((l) => l.target === id && l.kind !== "macro" && BY[l.source]).map((l) => l.source))];
  if (kids.length) rows.push(["Depends on it", `If ${id} falls, these usually get hit too:<br>${kids.map(mini).join("")}`]);
  const outs = DRIVERS.map((d) => ({ d, c: corr(d.id, id, "90") })).filter((x) => x.c != null).sort((a, b) => Math.abs(b.c) - Math.abs(a.c));
  if (outs[0]) rows.push(["Outside world", Math.abs(outs[0].c) < 0.2 ? "Stocks, the dollar, gold and oil have had <b>almost no effect</b> on it lately."
    : `It reacts most to <b>${outs[0].d.low}</b>: when ${outs[0].d.rises}, ${id} usually <b>${outs[0].c > 0 ? "rises" : "falls"}</b>.`]);
  if (n.funding != null) rows.push(["Futures traders", n.funding > 0.03 ? `<b>Too many are betting it goes up</b> (funding ${n.funding.toFixed(3)}%). That often ends in a sharp drop.`
    : n.funding < -0.01 ? `<b>Most are betting it goes down</b> (funding ${n.funding.toFixed(3)}%). If it rises they get squeezed and it can jump.` : "Balanced. No crowd on either side."]);
  const news = SNAP.news.filter((x) => x.nodes.includes(id));
  rows.push(["In the news", news.length ? `${news.length} recent ${news.length === 1 ? "story" : "stories"}. Latest: <a href="${esc(news[0].link)}" target="_blank" rel="noopener">${esc(news[0].title)}</a>` : "Not in the news right now."]);
  const follow = id === "BTC" ? "Leader" : c == null ? "–" : c >= 0.8 ? "Very closely" : c >= 0.6 ? "Mostly" : c >= 0.4 ? "Partly" : "Barely";
  $("#coin-answer").innerHTML = `<div class="answer glass">
    <div class="a-left">${icon(id, 64).replace("<img", '<img class="logo-big"').replace('class="ph"', 'class="ph logo-big"')}
      <div class="nm">${esc(n.name)}</div><div class="muted">${id}${n.rank ? ` · #${n.rank} by size` : ""}</div>
      <div class="px">$${price(n.price)}</div><div>${colored(n.chg1d)} <span class="muted">today</span></div>
      ${spark(n.spark, { w: 300, h: 90 })}<div class="muted" style="font-size:12px">last 30 days</div>
      <div class="chips3"><div><div class="l">Week</div><div class="v ${dir(n.chg7d)}">${pct(n.chg7d)}</div></div><div><div class="l">Month</div><div class="v ${dir(n.chg30d)}">${pct(n.chg30d)}</div></div><div><div class="l">Follows BTC</div><div class="v">${follow}</div></div></div>
    </div>
    <div class="a-right">${rows.map(([k, v]) => `<div class="qa"><b>${k}</b><span>${v}</span></div>`).join("")}</div></div>`;
  wire($("#coin-answer"));
}

// ----------------------------------------------------------------------------- swing
function renderSwing() {
  const list = coins().filter((n) => n.id !== "PAXG" && (n.id === "BTC" || n.beta_btc != null)).slice(0, 22)
    .map((n) => ({ n, m: n.id === "BTC" ? 10 : n.beta_btc * 10, c: n.id === "BTC" ? 1 : n.corr_btc?.["90"] ?? 0 })).sort((a, b) => b.m - a.m);
  const max = Math.max(18, ...list.map((x) => x.m));
  $("#multiplier").innerHTML = list.map(({ n, m, c }) => {
    const grad = n.id === "BTC" ? "linear-gradient(90deg,#f7931a66,#f7931a)" : c >= 0.7 ? "linear-gradient(90deg,#7c3aed66,#a78bfa,#22d3ee)" : c >= 0.4 ? "linear-gradient(90deg,#7c3aed44,#a78bfa99)" : "linear-gradient(90deg,#3a405866,#5a6078)";
    const note = n.id === "BTC" ? "the leader" : c >= 0.7 ? "reliable" : c >= 0.4 ? "loose" : "unreliable";
    return `<div class="srow" data-coin="${n.id}" style="cursor:pointer"><span class="nm">${icon(n.id, 22)}${n.id} <small>${esc(n.name)}</small></span>
      <div class="track"><div class="fill" data-w="${(Math.max(0, m) / max) * 100}" style="background:${grad};box-shadow:0 0 16px ${c >= 0.7 ? "#a78bfa55" : "transparent"}"></div><span class="ten" style="left:${(10 / max) * 100}%"></span></div>
      <span class="v">${m.toFixed(0)}%<small>${note}</small></span></div>`;
  }).join("") + `<p class="tiny">"Reliable" means the coin really follows Bitcoin, so the number is trustworthy. "Unreliable" means it moves on its own and the number means little.</p>`;
  wire($("#multiplier"));
  if ($("#swing").classList.contains("in")) growBars();
}
function growBars() { document.querySelectorAll("#multiplier .fill").forEach((el, i) => setTimeout(() => (el.style.width = el.dataset.w + "%"), i * 40)); }

// ----------------------------------------------------------------------------- same bet
function renderZones() {
  const cs = coins().filter((n) => n.id !== "BTC" && n.corr_btc?.["30"] != null);
  const maxCap = Math.max(...cs.map((n) => n.mcap || 0));
  const bub = (n, i) => {
    const s = Math.round(48 + Math.sqrt((n.mcap || 0) / maxCap) * 60);
    const col = n.chg1d >= 0 ? "#34d39977" : "#fb718577";
    return `<div class="bub" data-coin="${n.id}" title="${esc(n.name)}: follows BTC ${n.corr_btc["30"].toFixed(2)}" style="width:${s}px;height:${s}px;border-color:${col};animation-delay:${(i % 7) * -0.9}s">
      <div>${icon(n.id, Math.round(s * 0.38))}<b>${n.id}</b><small class="${dir(n.chg1d)}">${pct(n.chg1d)}</small></div></div>`;
  };
  const zone = (cls, title, what, arr) => `<div class="zone glass ${cls}"><span class="count">${arr.length}</span><h3>${title}</h3><p>${what}</p><div class="bubbles">${arr.map(bub).join("") || '<span class="muted">none right now</span>'}</div></div>`;
  $("#zones").innerHTML = zone("z1", "Move as one with Bitcoin", "Basically the same bet as holding Bitcoin.", cs.filter((n) => n.corr_btc["30"] >= 0.8))
    + zone("z2", "Mostly follow Bitcoin", "Same direction usually, with their own twists.", cs.filter((n) => n.corr_btc["30"] >= 0.5 && n.corr_btc["30"] < 0.8))
    + zone("z3", "Go their own way", "Real diversification, for better or worse.", cs.filter((n) => n.corr_btc["30"] < 0.5));
  wire($("#zones"));
}

// ----------------------------------------------------------------------------- families
function renderFamilies() {
  const FAM = [
    { id: "ETH", title: "Ethereum family", what: "Built on Ethereum or earning from it." },
    { id: "SOL", title: "Solana family", what: "Built on Solana: its exchanges and memecoins." },
    { id: "BTC", title: "Bitcoin family", what: "Funds and companies holding Bitcoin, miners, forks and Bitcoin-based tokens." },
    { id: "GOLD", title: "Gold", what: "Tokens backed by real gold in a vault." },
  ];
  $("#fams").innerHTML = FAM.filter((f) => BY[f.id]).map((f) => {
    const kids = [...new Set(SNAP.links.filter((l) => l.target === f.id && l.kind !== "macro" && BY[l.source]).map((l) => l.source))];
    if (!kids.length) return "";
    const p = BY[f.id], R = 116;
    const same = kids.filter((k) => Math.sign(BY[k].chg1d || 0) === Math.sign(p.chg1d || 0)).length;
    const col = (v) => (v >= 0 ? "#34d399" : "#fb7185");
    const ring = kids.map((k, i) => {
      const a = (i / kids.length) * Math.PI * 2 - Math.PI / 2;
      return `<span class="spoke" style="width:${R - 30}px;transform:rotate(${a}rad)"></span>
        <div class="kid" data-coin="${k}" title="${esc(BY[k].name)} ${pct(BY[k].chg1d)}" style="left:${150 + Math.cos(a) * R}px;top:${150 + Math.sin(a) * R}px;border-color:${col(BY[k].chg1d)};box-shadow:0 0 14px ${col(BY[k].chg1d)}55"><div>${icon(k, 22)}<b>${k}</b></div></div>`;
    }).join("");
    return `<div class="fam glass"><div class="orb"><div class="ring">${ring}</div>
        <div class="parent" data-coin="${f.id}" style="border-color:${col(p.chg1d)};box-shadow:0 0 30px ${col(p.chg1d)}66"><div>${icon(f.id, 40)}<b>${f.id === "GOLD" ? "Gold" : f.id}</b><small class="${dir(p.chg1d)}" style="font-size:11px;font-weight:700">${pct(p.chg1d)}</small></div></div></div>
      <div><h3>${f.title}</h3><p>${f.what}</p><div class="score">${same}<small> of ${kids.length}</small></div>
        <div class="muted" style="font-size:14px;margin-top:6px">moved the same way as ${f.id === "GOLD" ? "gold" : f.id} today. Glow = today's move (green up, red down).</div></div></div>`;
  }).join("");
  wire($("#fams"));
}

// ----------------------------------------------------------------------------- news
function renderNews() {
  $("#newslist").innerHTML = SNAP.news.slice(0, 12).map((x) => {
    const mood = x.score > 0.1 ? "#34d399" : x.score < -0.1 ? "#fb7185" : "#5a6078";
    const tags = x.nodes.filter((id) => BY[id]).slice(0, 4).map((id) => `<span class="mini">${icon(id, 16)}${id}</span>`).join("");
    return `<a class="nw glass" style="--mood:${mood}" href="${esc(x.link)}" target="_blank" rel="noopener"><div class="t">${esc(x.title)}</div>
      <div class="m"><span>${esc(x.source)} · ${ago(x.time)}</span>${tags}</div></a>`;
  }).join("");
}

// ----------------------------------------------------------------------------- hero orbit (three.js)
const ORB = { ok: false };
function initOrbit() {
  const el = $("#orbit");
  try {
    ORB.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch { el.innerHTML = ""; return; }
  const r = ORB.renderer;
  r.setPixelRatio(Math.min(devicePixelRatio, 2));
  el.appendChild(r.domElement);
  ORB.scene = new THREE.Scene();
  ORB.camera = new THREE.PerspectiveCamera(42, 1, 1, 4000);
  ORB.camera.position.set(0, 210, 560);
  ORB.camera.lookAt(0, 0, 0);
  ORB.composer = new THREE.EffectComposer(r);
  ORB.composer.addPass(new THREE.RenderPass(ORB.scene, ORB.camera));
  ORB.bloom = new THREE.UnrealBloomPass(new THREE.Vector2(512, 512), 0.85, 0.6, 0.1);
  ORB.composer.addPass(ORB.bloom);
  ORB.scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  ORB.scene.add(new THREE.PointLight(0xffa64d, 2.2, 1500));
  ORB.sphere = new THREE.SphereGeometry(1, 32, 24);
  ORB.sun = new THREE.Mesh(ORB.sphere, new THREE.MeshBasicMaterial({ color: 0xff8c1a }));
  ORB.sun.scale.setScalar(46);
  ORB.scene.add(ORB.sun);
  const corona = new THREE.Mesh(ORB.sphere, new THREE.MeshBasicMaterial({ color: 0xff7a00, transparent: true, opacity: 0.12 }));
  corona.scale.setScalar(64); ORB.scene.add(corona); ORB.corona = corona;
  ORB.system = new THREE.Group();
  ORB.system.rotation.x = 0.32; ORB.system.rotation.z = -0.12;
  ORB.scene.add(ORB.system);
  for (const rad of [120, 185, 250]) {
    const pts = [];
    for (let i = 0; i <= 128; i++) { const a = (i / 128) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * rad, 0, Math.sin(a) * rad)); }
    ORB.system.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x8b7cf6, transparent: true, opacity: 0.22 })));
  }
  const n = 900, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, rr = 280 + Math.random() * 900, y = (Math.random() - 0.5) * 900; p.set([Math.cos(a) * rr, y, Math.sin(a) * rr - 300], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  ORB.scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xaab4ff, size: 2, transparent: true, opacity: 0.6 })));
  ORB.planets = [];
  ORB.mouse = { x: 0, y: 0 };
  addEventListener("pointermove", (e) => { ORB.mouse.x = e.clientX / innerWidth - 0.5; ORB.mouse.y = e.clientY / innerHeight - 0.5; });
  const resize = () => { const w = el.clientWidth, h = el.clientHeight; r.setSize(w, h); ORB.composer.setSize(w, h); ORB.camera.aspect = w / h; ORB.camera.updateProjectionMatrix(); };
  addEventListener("resize", resize); resize();
  ORB.clock = new THREE.Clock();
  ORB.ok = true;
  (function loop() {
    requestAnimationFrame(loop);
    const t = ORB.clock.getElapsedTime();
    for (const pl of ORB.planets) {
      const a = pl.a0 + t * pl.speed;
      pl.mesh.position.set(Math.cos(a) * pl.rad, Math.sin(a * 2 + pl.a0) * pl.wob, Math.sin(a) * pl.rad);
    }
    ORB.sun.scale.setScalar(46 + Math.sin(t * 1.7) * 1.5);
    ORB.corona.scale.setScalar(64 + Math.sin(t * 1.1) * 4);
    ORB.camera.position.x += (ORB.mouse.x * 160 - ORB.camera.position.x) * 0.03;
    ORB.camera.position.y += (210 - ORB.mouse.y * 120 - ORB.camera.position.y) * 0.03;
    ORB.camera.lookAt(0, 0, 0);
    ORB.composer.render();
  })();
}
function updateOrbit() {
  if (!ORB.ok) return;
  for (const pl of ORB.planets) { ORB.system.remove(pl.mesh); pl.mesh.material.dispose(); }
  ORB.planets = [];
  const list = coins().filter((n) => n.id !== "BTC");
  const maxCap = Math.max(...list.map((n) => n.mcap || 1));
  list.forEach((n, i) => {
    const ring = i < 8 ? 0 : i < 22 ? 1 : 2, rad = [120, 185, 250][ring];
    const v = clamp((n.chg1d ?? 0) / 6, -1, 1);
    const col = new THREE.Color("#5a6078").lerp(new THREE.Color(v >= 0 ? "#34d399" : "#fb7185"), 0.35 + 0.65 * Math.abs(v));
    const mesh = new THREE.Mesh(ORB.sphere, new THREE.MeshStandardMaterial({ color: col, emissive: col.clone().multiplyScalar(0.5), roughness: 0.4 }));
    mesh.scale.setScalar(4 + Math.sqrt((n.mcap || 0) / maxCap) * 15);
    ORB.system.add(mesh);
    ORB.planets.push({ mesh, rad, a0: (i * 2.39996) % (Math.PI * 2), speed: 0.16 / (ring + 1) * (1 + (i % 3) * 0.12), wob: 6 + (i % 4) * 3 });
  });
}

// ----------------------------------------------------------------------------- reveal + load
const io = new IntersectionObserver((es) => es.forEach((e) => {
  if (!e.isIntersecting) return;
  e.target.classList.add("in");
  if (e.target.id === "swing") growBars();
  io.unobserve(e.target);
}), { threshold: 0.12 });
document.querySelectorAll(".reveal").forEach((el) => io.observe(el));

function renderAll() {
  renderHero(); renderTape(); renderForces(); renderTreemap(); renderPicker(); renderCoin(); renderSwing(); renderZones(); renderFamilies(); renderNews(); updateOrbit();
}
async function load() {
  try {
    const j = await (await fetch("/api/snapshot")).json();
    if (!j.snapshot) { $("#updated").textContent = "downloading market data…"; setTimeout(load, 4000); return; }
    $("#updated").textContent = "Live · updated " + ago(j.snapshot.updated);
    if (!SNAP || SNAP.updated !== j.snapshot.updated) {
      SNAP = j.snapshot;
      BY = Object.fromEntries(SNAP.nodes.map((n) => [n.id, n]));
      if (!BY[CURRENT]) CURRENT = "BTC";
      renderAll();
    }
  } catch {
    $("#updated").textContent = "can't reach the local server";
  }
  setTimeout(load, 60000);
}
let rt;
addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => SNAP && renderTreemap(), 200); });
initOrbit();
load();
