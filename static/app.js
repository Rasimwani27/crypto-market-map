/* Crypto Market Map: a 3D galaxy of crypto and the world markets around it.
   Bitcoin is the sun, sectors are star clusters on the inner orbit, the outside world (dollar,
   rates, stocks, gold, oil, crypto stocks) circles above on the outer orbit. Data: /api/snapshot, /api/node. */
"use strict";

const $ = (s) => document.querySelector(s);
const S = { snap: null, mode: "eco", win: "30", nodes: new Map(), edges: [], clusters: [], selected: null, hover: null, fly: null,
  newsKind: "", newsTopic: "", newsNode: "", newsQ: "", drawer: null };
const POS = new THREE.Color("#34d399"), NEG = new THREE.Color("#fb7185"), AMBER = new THREE.Color("#fbbf24"), DIM = new THREE.Color("#3a4058");

// ----------------------------------------------------------------------------- formatting
function fmtPrice(v) {
  if (v == null || !isFinite(v)) return "–";
  const a = Math.abs(v);
  if (a >= 1000) return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (a >= 1) return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (a >= 0.01) return v.toFixed(4);
  return v.toPrecision(3);
}
const fmtPct = (v, d = 1) => (v == null || !isFinite(v) ? "–" : (v > 0 ? "+" : "") + v.toFixed(d) + "%");
const fmtC = (c) => (c == null ? "–" : (c > 0 ? "+" : "") + c.toFixed(2));
const cls = (v) => (v == null ? "" : v > 0 ? "pos" : v < 0 ? "neg" : "");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function fmtUsd(v) {
  if (v == null || !isFinite(v)) return "–";
  if (v >= 1e12) return "$" + (v / 1e12).toFixed(2) + "T";
  if (v >= 1e9) return "$" + (v / 1e9).toFixed(1) + "B";
  if (v >= 1e6) return "$" + (v / 1e6).toFixed(0) + "M";
  return "$" + v.toFixed(0);
}
function ago(iso) {
  const m = (Date.now() - new Date(iso).getTime()) / 60000;
  if (m < 60) return Math.max(1, Math.round(m)) + " min ago";
  if (m < 1440) return Math.round(m / 60) + " h ago";
  return Math.round(m / 1440) + " d ago";
}
function strength(c) {
  const a = Math.abs(c ?? 0);
  return a >= 0.75 ? "very strongly" : a >= 0.5 ? "strongly" : a >= 0.3 ? "somewhat" : a >= 0.15 ? "slightly" : "";
}
function relation(c) {
  if (c == null) return "has too little data on";
  if (Math.abs(c) < 0.15) return "moves independently of";
  return `moves ${strength(c)} ${c > 0 ? "with" : "against"}`;
}
const isYield = (id) => id === "US10Y" || id === "US3M";
const priceTxt = (n) => (isYield(n.id) ? n.price.toFixed(2) + "%" : fmtPrice(n.price));
const groupColor = (g) => new THREE.Color(S.snap.groups[g]?.color || "#999");
function moveColor(v) {
  if (v == null) return DIM.clone();
  const a = Math.min(1, Math.abs(v) / 8);
  return new THREE.Color("#4a5068").lerp(v >= 0 ? POS : NEG, 0.35 + 0.65 * a);
}
function moodColor(score) { return score == null ? DIM.clone() : score > 0.1 ? POS.clone() : score < -0.1 ? NEG.clone() : AMBER.clone(); }
function corrOf(a, b) {
  const s = S.snap, i = s.ids.indexOf(a), j = s.ids.indexOf(b);
  return i < 0 || j < 0 ? null : s.matrix[S.win][i][j];
}
const data = (id) => S.nodes.get(id)?.n;

// ----------------------------------------------------------------------------- 3D scene
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
$("#stage").appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x04050a);
scene.fog = new THREE.FogExp2(0x04050a, 0.00045);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 1, 8000);
camera.position.set(0, 380, 900);
const shiftView = () => camera.setViewOffset(innerWidth, innerHeight, innerWidth > 1100 ? -150 : 0, -20, innerWidth, innerHeight);
shiftView();
const labels = new THREE.CSS2DRenderer();
labels.setSize(innerWidth, innerHeight);
$("#labels").appendChild(labels.domElement);
const controls = new THREE.OrbitControls(camera, renderer.domElement);
Object.assign(controls, { enableDamping: true, dampingFactor: 0.07, autoRotate: true, autoRotateSpeed: 0.35, minDistance: 50, maxDistance: 2200 });
const composer = new THREE.EffectComposer(renderer);
composer.addPass(new THREE.RenderPass(scene, camera));
const bloom = new THREE.UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.75, 0.5, 0.35);
composer.addPass(bloom);
scene.add(new THREE.AmbientLight(0xffffff, 0.5));
scene.add(new THREE.PointLight(0xffb060, 1.6, 2000));
const SPHERE = new THREE.SphereGeometry(1, 32, 22);
const SMALL = new THREE.SphereGeometry(1, 10, 8);
const TUBE = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
const UP = new THREE.Vector3(0, 1, 0);
const world = new THREE.Group();
scene.add(world);

(function decor() {
  const n = 3500, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = 1800 + Math.random() * 2600, t = Math.random() * Math.PI * 2, u = Math.acos(2 * Math.random() - 1);
    p.set([r * Math.sin(u) * Math.cos(t), r * Math.cos(u), r * Math.sin(u) * Math.sin(t)], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x9fb0d8, size: 2.2, transparent: true, opacity: 0.65, fog: false })));
  for (const [r, y, op] of [[280, 0, 0.13], [560, 150, 0.1]]) {
    const pts = [];
    for (let i = 0; i <= 160; i++) { const a = (i / 160) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)); }
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x8ab4ff, transparent: true, opacity: op })));
  }
})();

// ----------------------------------------------------------------------------- layout
const CRYPTO_RING = ["l1", "l2", "defi", "meme", "ai", "btceco", "other"];
const WORLD = ["macro", "equity", "cstock"];

function layout(nodes) {
  const pos = {}, clusters = [];
  CRYPTO_RING.forEach((g, i) => {
    const ms = nodes.filter((n) => n.group === g);
    if (!ms.length) return;
    const a = (i / CRYPTO_RING.length) * Math.PI * 2;
    const c = new THREE.Vector3(Math.cos(a) * 280, Math.sin(a * 2) * 22, Math.sin(a) * 280);
    const r = 16 + Math.sqrt(ms.length) * 16;
    ms.forEach((n, k) => {
      const y = ms.length === 1 ? 0 : 1 - (2 * (k + 0.5)) / ms.length, rr = Math.sqrt(1 - y * y), th = k * 2.39996;
      pos[n.id] = c.clone().add(new THREE.Vector3(Math.cos(th) * rr * r, y * r * 0.75, Math.sin(th) * rr * r));
    });
    clusters.push({ g, c, r, a });
  });
  pos.BTC = new THREE.Vector3(0, 0, 0);
  const ethA = ((1.5 / CRYPTO_RING.length) * Math.PI * 2);
  pos.ETH = new THREE.Vector3(Math.cos(ethA) * 125, 6, Math.sin(ethA) * 125);
  const ws = WORLD.map((g) => nodes.filter((n) => n.group === g));
  const total = ws.reduce((t, m) => t + m.length, 0) + WORLD.length * 2;
  let k = 0;
  WORLD.forEach((g, gi) => {
    const ms = ws[gi];
    if (!ms.length) return;
    const k0 = k;
    ms.forEach((n) => {
      const a = (k / total) * Math.PI * 2 + 0.3;
      pos[n.id] = new THREE.Vector3(Math.cos(a) * 560, 150 + Math.sin(k * 1.7) * 10, Math.sin(a) * 560);
      k++;
    });
    const am = (((k0 + k - 1) / 2) / total) * Math.PI * 2 + 0.3;
    clusters.push({ g, c: new THREE.Vector3(Math.cos(am) * 610, 205, Math.sin(am) * 610), r: 0, world: true });
    k += 2;
  });
  return { pos, clusters };
}

function baseRadius(n) {
  if (n.id === "BTC") return 26;
  if (n.mcap) return Math.max(4.5, Math.min(14, 3 + (Math.log10(n.mcap) - 8) * 3.3));
  return n.kind === "market" ? 7.5 : 5;
}

// ----------------------------------------------------------------------------- building
function clearScene() {
  while (world.children.length) {
    const o = world.children.pop();
    o.traverse((x) => { if (x.element) x.element.remove(); if (x.material) x.material.dispose?.(); });
  }
  S.nodes.clear(); S.edges = []; S.clusters = [];
}

function build() {
  clearScene();
  const { pos, clusters } = layout(S.snap.nodes);
  for (const c of clusters) {
    const col = groupColor(c.g);
    if (!c.world) {
      const halo = new THREE.Mesh(SPHERE, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.035, depthWrite: false }));
      halo.position.copy(c.c); halo.scale.setScalar(c.r + 14);
      world.add(halo);
    }
    const el = document.createElement("div");
    el.className = "cl"; el.textContent = S.snap.groups[c.g].label; el.style.color = S.snap.groups[c.g].color;
    const lab = new THREE.CSS2DObject(el);
    lab.position.copy(c.c).add(new THREE.Vector3(0, c.world ? 0 : c.r + 22, 0));
    world.add(lab);
    S.clusters.push({ ...c, el });
  }
  for (const n of S.snap.nodes) {
    const g = new THREE.Group();
    const col = groupColor(n.group);
    const mat = n.id === "BTC"
      ? new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffa733"), transparent: true })
      : new THREE.MeshStandardMaterial({ color: col, emissive: col.clone().multiplyScalar(0.22), roughness: 0.55, metalness: 0.1, transparent: true });
    const mesh = new THREE.Mesh(SPHERE, mat);
    const r = baseRadius(n);
    mesh.scale.setScalar(r);
    mesh.userData.id = n.id;
    g.add(mesh);
    const el = document.createElement("div");
    el.className = "nl" + (n.id === "BTC" || n.id === "ETH" ? " big" : "");
    const lab = new THREE.CSS2DObject(el);
    g.add(lab);
    g.position.copy(pos[n.id]);
    world.add(g);
    S.nodes.set(n.id, { n, g, mesh, mat, el, lab, r, base: pos[n.id].clone(), target: pos[n.id].clone(), scaleT: 1, colorT: col.clone(), opT: 1 });
  }
  applyMode();
}

function clearEdges() {
  for (const e of S.edges) { world.remove(e.tube); e.parts.forEach((p) => world.remove(p.m)); e.tube.material.dispose(); e.pmat?.dispose(); }
  S.edges = [];
}

function edgeSpecs() {
  const s = S.snap, out = [], m = S.mode;
  if (m === "eco" || m === "movers" || m === "news") {
    for (const l of s.links) {
      if (l.kind === "macro" || !S.nodes.has(l.source) || !S.nodes.has(l.target)) continue;
      out.push({ a: l.source, b: l.target, color: groupColor(data(l.source).group).lerp(new THREE.Color("#ffffff"), 0.15),
        str: m === "eco" ? 0.55 : 0.12, flow: m === "eco", why: l.why });
    }
  }
  if (m === "macro") {
    for (const n of s.nodes) {
      if (!WORLD.includes(n.group)) continue;
      const c = corrOf(n.id, "BTC");
      if (c == null || Math.abs(c) < 0.1) continue;
      out.push({ a: n.id, b: "BTC", color: (c > 0 ? POS : NEG).clone(), str: Math.abs(c), flow: true, c });
    }
    for (const l of s.links) {
      if (l.kind !== "macro" || l.target === "BTC" || !S.nodes.has(l.source) || !S.nodes.has(l.target)) continue;
      out.push({ a: l.source, b: l.target, color: AMBER.clone(), str: 0.22, flow: true, why: l.why });
    }
  }
  if (m === "leader") {
    for (const n of s.nodes) {
      if (n.kind !== "crypto" || n.id === "BTC") continue;
      const c = corrOf("BTC", n.id);
      if (c == null) continue;
      out.push({ a: "BTC", b: n.id, color: (c > 0 ? POS : NEG).clone(), str: Math.max(0.05, Math.abs(c)) ** 1.6, flow: Math.abs(c) > 0.3, c });
    }
  }
  return out;
}

function buildEdges() {
  clearEdges();
  for (const sp of edgeSpecs()) {
    const tube = new THREE.Mesh(TUBE, new THREE.MeshBasicMaterial({ color: sp.color, transparent: true, opacity: 0.12 + 0.5 * sp.str,
      depthWrite: false, blending: THREE.AdditiveBlending }));
    tube.userData.base = 0.12 + 0.5 * sp.str;
    tube.userData.w = 0.25 + sp.str * 1.5;
    world.add(tube);
    const parts = [];
    let pmat = null;
    if (sp.flow) {
      pmat = new THREE.MeshBasicMaterial({ color: sp.color.clone().lerp(new THREE.Color("#ffffff"), 0.35), transparent: true });
      const count = 1 + Math.round(sp.str * 4);
      for (let k = 0; k < count; k++) {
        const pm = new THREE.Mesh(SMALL, pmat);
        pm.scale.setScalar(1 + sp.str * 1.6);
        world.add(pm);
        parts.push({ m: pm, t: k / count + Math.random() * 0.1 });
      }
    }
    S.edges.push({ ...sp, tube, parts, pmat, speed: 0.08 + 0.35 * sp.str });
  }
}

// ----------------------------------------------------------------------------- lenses
const HELP = {
  eco: () => `Lines are <b>real connections</b>: chains and the apps built on them, coins backed by gold or BTC, companies that hold BTC. Light flows toward what each one depends on. Planet size = market cap.`,
  macro: () => `Lines run from the <b>outside world</b> into Bitcoin. <span class="key"><i class="sw" style="background:#34d399"></i>moves with BTC</span><span class="key"><i class="sw" style="background:#fb7185"></i>moves against</span> Thicker and faster = stronger link over the last ${S.win} days. <span class="key"><i class="sw" style="background:#fbbf24"></i>how markets push each other</span>`,
  leader: () => `<b>Height = how hard a coin amplifies Bitcoin.</b> Floating above the disc = bigger swings than BTC, sinking below = calmer. Bright line = follows BTC closely (last ${S.win} days); faint = does its own thing.`,
  movers: () => `<b>Size and colour = today's move.</b> <span class="key"><i class="dot" style="background:#34d399"></i>up</span><span class="key"><i class="dot" style="background:#fb7185"></i>down</span> The bigger the planet, the bigger the move.`,
  news: () => `<b>Size = how many stories</b> mention it in the last 3 days. <span class="key"><i class="dot" style="background:#34d399"></i>good-sounding headlines</span><span class="key"><i class="dot" style="background:#fb7185"></i>bad</span><span class="key"><i class="dot" style="background:#fbbf24"></i>mixed</span>`,
};

function applyMode() {
  const m = S.mode;
  for (const [id, o] of S.nodes) {
    const n = o.n;
    o.target.copy(o.base); o.scaleT = 1; o.dim = false;
    o.colorT = id === "BTC" ? new THREE.Color("#ffa733") : groupColor(n.group);
    let sub = `<span class="${cls(n.chg1d)}">${fmtPct(n.chg1d)}</span>`;
    if (m === "leader" && n.kind === "crypto" && id !== "BTC") {
      const b = n.beta_btc ?? 1;
      o.target.y += Math.max(-220, Math.min(260, (b - 1) * 420));
      sub = `<span class="muted">×${b.toFixed(1)}</span>`;
    }
    if (m === "leader" && n.kind === "market") o.dim = true;
    if (m === "macro" && n.kind === "crypto" && id !== "BTC") o.dim = true;
    if (m === "movers" && id !== "BTC") {
      o.colorT = moveColor(n.chg1d);
      o.scaleT = 0.6 + Math.min(2.4, Math.abs(n.chg1d ?? 0) / 3);
    }
    if (m === "news" && id !== "BTC") {
      o.colorT = n.news72h ? moodColor(n.news_mood) : DIM.clone();
      o.scaleT = n.news72h ? 0.8 + Math.min(2.6, n.news72h / 3) : 0.55;
      sub = n.news72h ? `<span class="muted">${n.news72h} stories</span>` : "";
    }
    o.el.innerHTML = `${id}${sub}`;
  }
  for (const c of S.clusters) c.el.style.display = m === "leader" && c.world ? "none" : "";
  buildEdges();
  $("#lens-help").innerHTML = HELP[m]();
  document.querySelectorAll("#lenses button").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
}

function setMode(m) { S.mode = m; applyMode(); }

// ----------------------------------------------------------------------------- frame loop
const clock = new THREE.Clock();
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpD = new THREE.Vector3();

function focusSet() {
  const f = S.hover || S.selected;
  if (!f) return null;
  const set = new Set([f]);
  for (const e of S.edges) { if (e.a === f) set.add(e.b); if (e.b === f) set.add(e.a); }
  for (const l of S.snap.links) { if (l.source === f) set.add(l.target); if (l.target === f) set.add(l.source); }
  return { f, set };
}

function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, clock.getDelta()), t = clock.elapsedTime;
  const focus = S.snap ? focusSet() : null;
  for (const [id, o] of S.nodes) {
    o.g.position.lerp(o.target, 0.06);
    const pulse = id === "BTC" ? 1 + Math.sin(t * 1.6) * 0.03 : 1;
    const r = o.r * o.scaleT * pulse;
    const cur = o.mesh.scale.x + (r - o.mesh.scale.x) * 0.08;
    o.mesh.scale.setScalar(cur);
    o.lab.position.set(0, cur + 9, 0);
    o.mat.color.lerp(o.colorT, 0.08);
    if (o.mat.emissive) o.mat.emissive.lerp(o.colorT.clone().multiplyScalar(0.22), 0.08);
    const faded = focus ? !focus.set.has(id) : o.dim;
    const op = faded ? (focus ? 0.12 : 0.28) : 1;
    o.mat.opacity += (op - o.mat.opacity) * 0.1;
    o.el.classList.toggle("dim", faded);
  }
  for (const c of S.clusters) c.el.classList.toggle("dim", !!focus);
  for (const e of S.edges) {
    const A = S.nodes.get(e.a), B = S.nodes.get(e.b);
    if (!A || !B) continue;
    tmpA.copy(A.g.position); tmpB.copy(B.g.position);
    tmpD.subVectors(tmpB, tmpA);
    const len = tmpD.length();
    e.tube.position.copy(tmpA).addScaledVector(tmpD, 0.5);
    e.tube.scale.set(e.tube.userData.w, len, e.tube.userData.w);
    e.tube.quaternion.setFromUnitVectors(UP, tmpD.normalize());
    const on = !focus || e.a === focus.f || e.b === focus.f;
    const target = on ? (focus ? Math.min(0.95, e.tube.userData.base * 1.7) : e.tube.userData.base) : 0.03;
    e.tube.material.opacity += (target - e.tube.material.opacity) * 0.12;
    for (const p of e.parts) {
      p.t = (p.t + dt * e.speed) % 1;
      p.m.position.lerpVectors(A.g.position, B.g.position, p.t);
      p.m.visible = on;
    }
  }
  if (S.fly) {
    const f = S.fly;
    f.t = Math.min(1, f.t + dt / 1.1);
    const k = f.t < 0.5 ? 2 * f.t * f.t : 1 - (-2 * f.t + 2) ** 2 / 2;
    controls.target.lerpVectors(f.tFrom, f.tTo, k);
    camera.position.lerpVectors(f.cFrom, f.cTo, k);
    if (f.t >= 1) S.fly = null;
  }
  controls.update();
  composer.render();
  labels.render(scene, camera);
}

function flyTo(pos, dist) {
  const dir = camera.position.clone().sub(controls.target).normalize();
  S.fly = { t: 0, tFrom: controls.target.clone(), tTo: pos.clone(), cFrom: camera.position.clone(), cTo: pos.clone().addScaledVector(dir, dist) };
}

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight; shiftView();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); labels.setSize(innerWidth, innerHeight);
});

// ----------------------------------------------------------------------------- picking
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
let downAt = null;
function pick(ev) {
  mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects([...S.nodes.values()].map((o) => o.mesh), false)[0];
  return hit?.object.userData.id || null;
}
renderer.domElement.addEventListener("pointermove", (ev) => {
  if (!S.snap) return;
  const id = pick(ev);
  S.hover = id;
  renderer.domElement.style.cursor = id ? "pointer" : "grab";
  const tip = $("#tip");
  if (!id) { tip.hidden = true; return; }
  const n = data(id);
  const c = id !== "BTC" ? corrOf(id, "BTC") : null;
  let extra = "";
  if (S.mode === "leader" && n.kind === "crypto" && id !== "BTC") extra = `Moves ×${(n.beta_btc ?? 0).toFixed(1)} as much as BTC; follows it ${fmtC(c)}`;
  else if (S.mode === "news") extra = n.news72h ? `${n.news72h} stories in 3 days` : "Not in the news";
  else if (id !== "BTC") extra = `${relation(c)} BTC (${fmtC(c)}, ${S.win}d)`;
  tip.innerHTML = `<b>${esc(n.name)}</b> &nbsp;${priceTxt(n)} <span class="${cls(n.chg1d)}">${fmtPct(n.chg1d)}</span><br><span class="muted">${esc(n.desc)}</span>${extra ? `<br>${esc(extra)}` : ""}`;
  tip.hidden = false;
  tip.style.left = Math.min(ev.clientX + 16, innerWidth - 320) + "px";
  tip.style.top = Math.min(ev.clientY + 16, innerHeight - 120) + "px";
});
renderer.domElement.addEventListener("pointerleave", () => { S.hover = null; $("#tip").hidden = true; });
renderer.domElement.addEventListener("pointerdown", (ev) => { downAt = [ev.clientX, ev.clientY]; controls.autoRotate = false; });
renderer.domElement.addEventListener("pointerup", (ev) => {
  if (!downAt || Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) > 5) { downAt = null; return; }
  downAt = null;
  const id = pick(ev);
  id ? select(id) : deselect();
});

// ----------------------------------------------------------------------------- selection and detail panel
function select(id) {
  const o = S.nodes.get(id);
  if (!o) return;
  S.selected = id;
  controls.autoRotate = false;
  flyTo(o.target, 120 + o.r * 6);
  renderDetail(id);
}
function deselect() {
  S.selected = null;
  $("#detail").hidden = true;
  controls.autoRotate = true;
}

function meter(c) {
  if (c == null) return `<div class="meter"></div>`;
  const w = Math.abs(c) * 50, left = c >= 0 ? 50 : 50 - w;
  return `<div class="meter"><i style="left:${left}%;width:${w}%;background:${c >= 0 ? "var(--pos)" : "var(--neg)"}"></i></div>`;
}
function svgLine(points, { height = 110, zero = false, color = "#8ab4ff", yfmt = fmtPrice, min = null, max = null } = {}) {
  if (!points || points.length < 2) return `<p class="hint">Not enough history.</p>`;
  const W = 340, H = height, P = 4, vals = points.map((p) => p[1]);
  const lo = min ?? Math.min(...vals), hi = max ?? Math.max(...vals);
  const x = (i) => P + (i / (points.length - 1)) * (W - 2 * P), y = (v) => H - P - ((v - lo) / (hi - lo || 1)) * (H - 2 * P);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
  const area = `${d}L${x(points.length - 1)},${H}L${x(0)},${H}Z`;
  const z = zero && lo < 0 && hi > 0 ? `<line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="#4a5068" stroke-dasharray="3 3"/>` : "";
  const gid = "g" + Math.random().toString(36).slice(2, 8);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${zero ? "" : `<path d="${area}" fill="url(#${gid})"/>`}${z}<path d="${d}" fill="none" stroke="${color}" stroke-width="1.8"/></svg>
    <div class="axis"><span>${points[0][0]}</span><span>low ${yfmt(Math.min(...vals))} · high ${yfmt(Math.max(...vals))}</span><span>${points[points.length - 1][0]}</span></div>`;
}

function explain(n) {
  const out = [], c = n.corr_btc?.[S.win];
  if (n.id !== "BTC" && c != null) {
    out.push(`Over the last ${S.win} days it ${relation(c)} Bitcoin (${fmtC(c)}).`);
    if (n.kind === "crypto" && n.beta_btc != null && c > 0.4)
      out.push(`When BTC moves 1%, ${n.id} has moved about ${n.beta_btc.toFixed(1)}%${n.beta_btc > 1.25 ? ", so it exaggerates BTC's swings" : n.beta_btc < 0.8 ? ", calmer than BTC" : ""}.`);
    const c30 = n.corr_btc?.["30"], c180 = n.corr_btc?.["180"];
    if (c30 != null && c180 != null && Math.abs(c30 - c180) > 0.3) out.push(`That link has ${Math.abs(c30) > Math.abs(c180) ? "tightened" : "loosened"} lately (30d ${fmtC(c30)} vs 180d ${fmtC(c180)}).`);
  }
  if (n.funding != null) {
    if (n.funding > 0.03) out.push(`Funding is high (${n.funding.toFixed(3)}%/8h): longs are crowded.`);
    else if (n.funding < -0.01) out.push(`Funding is negative: shorts are paying longs, traders lean bearish.`);
  }
  if (n.news72h >= 3) out.push(`${n.news72h} stories in 3 days, ${n.news_mood > 0.1 ? "mostly upbeat" : n.news_mood < -0.1 ? "mostly gloomy" : "mixed in tone"}.`);
  return out.length ? `<div class="callout">${out.map(esc).join(" ")}</div>` : "";
}

function newsItem(x) {
  const mood = x.score > 0.1 ? "var(--pos)" : x.score < -0.1 ? "var(--neg)" : "var(--muted)";
  const tags = x.nodes.filter((id) => S.nodes.has(id)).map((id) => `<button class="tag" data-id="${id}">${id}</button>`).join("")
    + x.topics.map((t) => `<button class="tag topic" data-topic="${esc(t)}">${esc(t)}</button>`).join("");
  return `<div class="news"><div class="mood" style="background:${mood}"></div><div>
    <a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(x.title)}</a>
    <div class="meta">${esc(x.source)} · ${ago(x.time)}</div><div class="tags">${tags}</div></div></div>`;
}
function wireTags(root) {
  root.querySelectorAll(".tag[data-id]").forEach((el) => el.addEventListener("click", () => { closeDrawer(); select(el.dataset.id); }));
  root.querySelectorAll(".tag[data-topic]").forEach((el) => el.addEventListener("click", () => { S.newsTopic = el.dataset.topic; S.newsNode = ""; openNews(); }));
}

async function renderDetail(id) {
  const n = data(id), s = S.snap, g = s.groups[n.group];
  const dependsOn = s.links.filter((l) => l.source === id), dependedBy = s.links.filter((l) => l.target === id);
  const rel = (l, other) => `<div class="rel"><b data-id="${other}">${esc(data(other)?.name || other)}</b> <span class="muted">· ${l.kind.replace("_", " ")}</span><div class="why">${esc(l.why)}</div></div>`;
  const st = (l, v, c = "") => `<div class="stat"><div class="l">${l}</div><div class="v ${c}">${v}</div></div>`;
  const news = s.news.filter((x) => x.nodes.includes(id)).slice(0, 6);
  const panel = $("#detail");
  panel.hidden = false;
  $("#detail-body").innerHTML = `
    <div class="d-name">${esc(n.name)}</div>
    <div class="d-sub"><span class="muted">${id}</span><span class="pill" style="background:${g.color}26;color:${g.color}">${esc(g.label)}</span></div>
    <div class="d-desc">${esc(n.desc)}</div>
    <div class="d-price">${priceTxt(n)} <small class="${cls(n.chg1d)}">${fmtPct(n.chg1d)} today</small></div>
    <div class="stats">
      ${st("7 days", fmtPct(n.chg7d), cls(n.chg7d))}${st("30 days", fmtPct(n.chg30d), cls(n.chg30d))}${st("90 days", fmtPct(n.chg90d), cls(n.chg90d))}
      ${id !== "BTC" ? st(`Follows BTC (${S.win}d)`, fmtC(n.corr_btc?.[S.win]), cls(n.corr_btc?.[S.win])) : ""}
      ${id !== "BTC" && n.beta_btc != null ? st("Moves vs BTC", "×" + n.beta_btc.toFixed(2)) : ""}
      ${st("Volatility", n.vol30 == null ? "–" : n.vol30.toFixed(0) + "%/yr")}
      ${n.funding != null ? st("Funding /8h", n.funding.toFixed(4) + "%", cls(n.funding)) : ""}
      ${n.oi_usd ? st("Open interest", fmtUsd(n.oi_usd)) : ""}
      ${n.mcap ? st("Market cap", fmtUsd(n.mcap) + (n.rank ? ` #${n.rank}` : "")) : ""}
    </div>
    ${explain(n)}
    <h3>Last 12 months</h3><div id="d-chart"><p class="hint">Loading…</p></div>
    ${id !== "BTC" ? `<h3>How closely it follows BTC over time</h3><div id="d-roll"><p class="hint">Loading…</p></div>` : ""}
    ${dependsOn.length ? `<h3>It depends on</h3>${dependsOn.map((l) => rel(l, l.target)).join("")}` : ""}
    ${dependedBy.length ? `<h3>Depends on it</h3>${dependedBy.map((l) => rel(l, l.source)).join("")}` : ""}
    <h3>Moves with it</h3><div id="d-with"></div>
    <h3>Moves against it</h3><div id="d-against"></div>
    <h3>In the news</h3><div id="d-news">${news.length ? news.map(newsItem).join("") : `<p class="hint">No stories in the current feeds.</p>`}</div>`;
  panel.scrollTop = 0;
  panel.querySelectorAll("b[data-id]").forEach((el) => el.addEventListener("click", () => select(el.dataset.id)));
  wireTags($("#d-news"));
  let d;
  try { d = await (await fetch("/api/node?id=" + encodeURIComponent(id))).json(); } catch { return; }
  if (S.selected !== id) return;
  $("#d-chart").innerHTML = svgLine(d.prices, { color: (n.chg90d ?? 0) >= 0 ? "#34d399" : "#fb7185", yfmt: isYield(id) ? (v) => v.toFixed(2) + "%" : fmtPrice });
  if ($("#d-roll")) $("#d-roll").innerHTML = svgLine(d.roll_corr_btc, { height: 80, zero: true, color: "#fbbf24", yfmt: fmtC, min: -1, max: 1 })
    + `<p class="hint">30-day correlation, day by day. Above the dashed line = moving with BTC. A line that jumps around means the link is not reliable.</p>`;
  const key = "c" + S.win, peers = (d.peers || []).filter((p) => p[key] != null).sort((a, b) => b[key] - a[key]);
  const row = (p) => `<div class="peer" data-id="${p.id}"><b>${p.id}</b>${meter(p[key])}<span class="num ${cls(p[key])}">${fmtC(p[key])}</span></div>`;
  $("#d-with").innerHTML = peers.slice(0, 6).map(row).join("");
  const neg = peers.filter((p) => p[key] < -0.1).slice(-5).reverse();
  $("#d-against").innerHTML = neg.length ? neg.map(row).join("") : `<p class="hint">Nothing reliably moves against it right now.</p>`;
  panel.querySelectorAll(".peer").forEach((el) => el.addEventListener("click", () => select(el.dataset.id)));
}

// ----------------------------------------------------------------------------- story cards
function insights() {
  const s = S.snap, nodes = s.nodes, out = [];
  const btc = data("BTC");
  const cr = nodes.filter((n) => n.kind === "crypto" && n.id !== "BTC");
  const w = S.win;
  // 1. what bitcoin trades like
  const outside = nodes.filter((n) => ["macro", "equity"].includes(n.group)).map((n) => ({ n, c: corrOf(n.id, "BTC") })).filter((x) => x.c != null)
    .sort((a, b) => Math.abs(b.c) - Math.abs(a.c));
  if (outside[0]) {
    const { n, c } = outside[0];
    out.push({ k: "Bitcoin's biggest outside driver", col: "#fbbf24", mode: "macro", id: n.id,
      t: `Bitcoin ${relation(c)} <b>${esc(n.name)}</b>`, s: `${fmtC(c)} over ${w} days. Next: ${outside.slice(1, 3).map((x) => `${esc(x.n.name)} ${fmtC(x.c)}`).join(", ")}.` });
  }
  const dxy = corrOf("DXY", "BTC");
  if (dxy != null) out.push({ k: "The dollar", col: "#fbbf24", mode: "macro", id: "DXY",
    t: Math.abs(dxy) < 0.2 ? "The dollar has <b>little grip</b> on Bitcoin right now" : `Bitcoin ${relation(dxy)} <b>the dollar</b>`,
    s: `Correlation ${fmtC(dxy)} (${w}d). Dollar ${fmtPct(data("DXY")?.chg7d)} this week.` });
  // 2. amplifier and loner
  const followers = cr.filter((n) => (n.corr_btc?.[w] ?? 0) > 0.55 && n.beta_btc != null).sort((a, b) => b.beta_btc - a.beta_btc);
  if (followers[0]) {
    const a = followers[0];
    out.push({ k: "Biggest amplifier", col: "#34d399", mode: "leader", id: a.id,
      t: `<b>${esc(a.name)}</b> swings about <b>×${a.beta_btc.toFixed(1)}</b> as hard as Bitcoin`, s: `Follows BTC ${fmtC(a.corr_btc[w])}. Also high: ${followers.slice(1, 4).map((x) => `${x.id} ×${x.beta_btc.toFixed(1)}`).join(", ")}.` });
  }
  const loners = cr.filter((n) => n.corr_btc?.[w] != null && n.id !== "PAXG").sort((a, b) => Math.abs(a.corr_btc[w]) - Math.abs(b.corr_btc[w]));
  if (loners[0]) out.push({ k: "Doing its own thing", col: "#8ab4ff", mode: "leader", id: loners[0].id,
    t: `<b>${esc(loners[0].name)}</b> is barely following Bitcoin`, s: `Only ${fmtC(loners[0].corr_btc[w])} with BTC over ${w} days, ${fmtPct(loners[0].chg30d)} in a month.` });
  // 3. sectors today
  const bySec = {};
  cr.forEach((n) => { if (n.chg1d != null) (bySec[n.group] ||= []).push(n.chg1d); });
  const secs = Object.entries(bySec).map(([g, v]) => ({ g, v: v.reduce((a, b) => a + b, 0) / v.length })).sort((a, b) => b.v - a.v);
  if (secs.length > 1) {
    const best = secs[0], worst = secs[secs.length - 1];
    const top = [...cr].filter((n) => n.chg1d != null).sort((a, b) => b.chg1d - a.chg1d);
    out.push({ k: "Today", col: btc?.chg1d >= 0 ? "#34d399" : "#fb7185", mode: "movers", id: top[0]?.id,
      t: `Bitcoin <b class="${cls(btc?.chg1d)}">${fmtPct(btc?.chg1d)}</b>. Best sector: <b>${esc(s.groups[best.g].label)}</b> <span class="${cls(best.v)}">${fmtPct(best.v)}</span>`,
      s: `Worst: ${esc(s.groups[worst.g].label)} ${fmtPct(worst.v)}. Top coin ${top[0]?.id} ${fmtPct(top[0]?.chg1d)}, weakest ${top[top.length - 1]?.id} ${fmtPct(top[top.length - 1]?.chg1d)}.` });
  }
  // 4. crowding
  const fund = cr.filter((n) => n.funding != null).sort((a, b) => b.funding - a.funding);
  if (fund.length) {
    const hi = fund[0], lo = fund[fund.length - 1];
    out.push({ k: "Futures positioning", col: "#c084fc", mode: "movers", id: hi.funding > Math.abs(lo.funding) ? hi.id : lo.id,
      t: hi.funding > 0.02 ? `Longs are crowded in <b>${hi.id}</b> (funding ${hi.funding.toFixed(3)}%)` : lo.funding < -0.01 ? `Shorts are piling into <b>${lo.id}</b> (funding ${lo.funding.toFixed(3)}%)` : `Futures look <b>calm</b>: no coin has extreme funding`,
      s: `BTC funding ${data("BTC")?.funding?.toFixed(4) ?? "–"}% per 8h. Very positive funding often comes before long squeezes.` });
  }
  // 5. news
  const topic = s.topics?.[0];
  const hot = [...nodes].sort((a, b) => b.news72h - a.news72h)[0];
  if (topic || hot) out.push({ k: "News", col: "#fb7185", mode: "news", id: hot?.id,
    t: topic ? `Biggest theme: <b>${esc(topic.topic)}</b> (${topic.count} stories, ${topic.mood > 0.1 ? "upbeat" : topic.mood < -0.1 ? "gloomy" : "mixed"})` : "Quiet news days",
    s: hot ? `Most-mentioned: ${esc(hot.name)} with ${hot.news72h} stories in 3 days.` : "" });
  $("#insights").innerHTML = out.map((x, i) => `<div class="ins" data-i="${i}"><div class="k"><i style="background:${x.col}"></i>${esc(x.k)}</div><div class="t">${x.t}</div><div class="s">${x.s}</div></div>`).join("")
    + `<p class="hint">Click a card to see it on the map. Correlation: +1 = always moves together, −1 = always opposite, 0 = unrelated. It describes the past, not the future.</p>`;
  document.querySelectorAll(".ins").forEach((el) => el.addEventListener("click", () => { const x = out[+el.dataset.i]; setMode(x.mode); if (x.id) select(x.id); }));
}

// ----------------------------------------------------------------------------- top bar, ticker, drawers
function renderGlobals() {
  const g = S.snap.global || {};
  const it = (l, v, c) => `<div class="g"><span class="l">${l}</span><span class="v">${v}${c != null ? ` <small class="${cls(c)}">${fmtPct(c)}</small>` : ""}</span></div>`;
  const n = (id) => data(id) || {};
  $("#globals").innerHTML = [
    g.total_mcap ? it("Crypto market", fmtUsd(g.total_mcap), g.mcap_change_24h) : "",
    it("Bitcoin", "$" + fmtPrice(n("BTC").price), n("BTC").chg1d),
    g.btc_dom ? it("BTC dominance", g.btc_dom.toFixed(1) + "%") : "",
    it("Nasdaq", fmtPrice(n("NDX").price), n("NDX").chg1d),
    it("Dollar", fmtPrice(n("DXY").price), n("DXY").chg1d),
    it("Gold", "$" + fmtPrice(n("GOLD").price), n("GOLD").chg1d),
    it("Oil", "$" + fmtPrice(n("OIL").price), n("OIL").chg1d),
    it("VIX", fmtPrice(n("VIX").price), n("VIX").chg1d),
  ].join("");
}

function renderTicker() {
  const items = S.snap.news.slice(0, 30).map((x, i) => {
    const c = x.score > 0.1 ? "var(--pos)" : x.score < -0.1 ? "var(--neg)" : "var(--muted)";
    return `<span class="tk" data-i="${i}"><i style="background:${c}"></i>${esc(x.title)} <em>${esc(x.source)} · ${ago(x.time)}</em></span>`;
  }).join("");
  $("#ticker-inner").innerHTML = items;
  document.querySelectorAll(".tk").forEach((el) => el.addEventListener("click", () => window.open(S.snap.news[+el.dataset.i].link, "_blank", "noopener")));
}

function closeDrawer() { $("#drawer").hidden = true; S.drawer = null; }
function openNews() {
  S.drawer = "news";
  $("#drawer").hidden = false;
  $("#drawer-title").textContent = "News";
  const topics = [...new Set(S.snap.news.flatMap((x) => x.topics))].sort();
  $("#drawer-tools").innerHTML = `<select id="nk"><option value="">All</option><option value="crypto">Crypto</option><option value="macro">Markets &amp; economy</option></select>
    <select id="nt"><option value="">Any theme</option>${topics.map((t) => `<option>${esc(t)}</option>`).join("")}</select>
    <input id="nq" type="search" placeholder="Search headlines">`;
  $("#nk").value = S.newsKind; $("#nt").value = S.newsTopic; $("#nq").value = S.newsQ;
  $("#nk").onchange = (e) => { S.newsKind = e.target.value; renderNewsList(); };
  $("#nt").onchange = (e) => { S.newsTopic = e.target.value; renderNewsList(); };
  $("#nq").oninput = (e) => { S.newsQ = e.target.value; renderNewsList(); };
  renderNewsList();
}
function renderNewsList() {
  const q = S.newsQ.trim().toLowerCase();
  const list = S.snap.news.filter((x) => (!S.newsKind || x.kind === S.newsKind) && (!S.newsTopic || x.topics.includes(S.newsTopic))
    && (!S.newsNode || x.nodes.includes(S.newsNode)) && (!q || x.title.toLowerCase().includes(q)));
  $("#drawer-body").innerHTML = `<p class="hint">Dot colour is a rough headline mood from good/bad words, not a forecast.</p>`
    + (list.length ? list.slice(0, 200).map(newsItem).join("") : `<p class="hint">No stories match.</p>`);
  wireTags($("#drawer-body"));
}
const GROUP_ORDER = ["major", "l1", "l2", "defi", "meme", "ai", "btceco", "other", "cstock", "equity", "macro"];
function openHeat() {
  S.drawer = "heat";
  $("#drawer").hidden = false;
  $("#drawer-title").textContent = `Who moves with whom (${S.win} days)`;
  $("#drawer-tools").innerHTML = `<span class="muted small">green = together · red = opposite · number = correlation ×10 · click a name to open it</span>`;
  const s = S.snap, mat = s.matrix[S.win];
  const order = s.ids.map((id, i) => [id, i]).sort((a, b) => GROUP_ORDER.indexOf(data(a[0]).group) - GROUP_ORDER.indexOf(data(b[0]).group));
  const col = (id) => s.groups[data(id).group].color;
  const cc = (c) => { const a = Math.min(1, Math.abs(c)); return c >= 0 ? `rgba(52,211,153,${0.06 + a * 0.8})` : `rgba(251,113,133,${0.06 + a * 0.8})`; };
  let h = `<table id="matrix"><thead><tr><th></th>${order.map(([id]) => `<th style="color:${col(id)}">${id}</th>`).join("")}</tr></thead><tbody>`;
  for (const [a, i] of order) {
    h += `<tr><th data-id="${a}" style="color:${col(a)}">${a}</th>`;
    for (const [b, j] of order) {
      const c = mat[i][j];
      h += c == null ? `<td></td>` : `<td style="background:${cc(c)}" title="${a} vs ${b}: ${fmtC(c)}">${i === j ? "" : Math.round(c * 10)}</td>`;
    }
    h += "</tr>";
  }
  $("#drawer-body").innerHTML = h + "</tbody></table>";
  document.querySelectorAll("#matrix tbody th").forEach((el) => el.addEventListener("click", () => { closeDrawer(); select(el.dataset.id); }));
}

// ----------------------------------------------------------------------------- data
async function load() {
  clearTimeout(S.timer);
  try {
    const j = await (await fetch("/api/snapshot")).json();
    if (!j.snapshot) {
      $("#loading").textContent = j.status === "error" ? "Data download failed – check the server window" : "Downloading market data (about a minute)…";
      S.timer = setTimeout(load, 4000);
      return;
    }
    $("#updated").textContent = `updated ${ago(j.snapshot.updated)}`;
    if (!S.snap || S.snap.updated !== j.snapshot.updated) {
      const first = !S.snap;
      S.snap = j.snapshot;
      build(); renderGlobals(); insights(); renderTicker();
      $("#loading").remove?.();
      if (S.selected && S.nodes.has(S.selected)) renderDetail(S.selected);
      if (first && location.hash.length > 1) {
        // #leader, #macro ... opens a lens; #SOL opens a coin; #leader/SOL does both
        for (const part of decodeURIComponent(location.hash.slice(1)).split("/")) {
          if (HELP[part]) setMode(part);
          else if (S.nodes.has(part.toUpperCase())) select(part.toUpperCase());
        }
      }
    }
  } catch {
    $("#updated").textContent = "server not reachable";
  }
  S.timer = setTimeout(load, 60000);
}

document.querySelectorAll("#lenses button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
document.querySelectorAll("#win button").forEach((b) => b.addEventListener("click", () => {
  S.win = b.dataset.w;
  document.querySelectorAll("#win button").forEach((x) => x.classList.toggle("on", x === b));
  if (!S.snap) return;
  applyMode(); insights();
  if (S.selected) renderDetail(S.selected);
  if (S.drawer === "heat") openHeat();
}));
$("#close-detail").addEventListener("click", deselect);
$("#close-drawer").addEventListener("click", closeDrawer);
$("#open-news").addEventListener("click", () => { if (S.snap) { S.newsNode = ""; openNews(); } });
$("#open-heat").addEventListener("click", () => S.snap && openHeat());
addEventListener("keydown", (e) => { if (e.key === "Escape") { if (S.drawer) closeDrawer(); else deselect(); } });

tick();
load();
