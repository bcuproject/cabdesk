// A plain map for a browser that can't run MapLibre, which needs WebGL: many office computers, and any with graphics acceleration off. It draws the
// same OpenFreeMap streets on an ordinary canvas, and answers to the few parts of MapLibre that cab-tour.js uses. From General Dispatcher (web/flat-map.js),
// with one thing more: way, the line of a route.
const TILES = "https://tiles.openfreemap.org/planet", DEEPEST = 14, SIZE = 512, FAR = 40;   // FAR: how many tiles are kept
const CREDIT = [["OpenFreeMap", "https://openfreemap.org"], ["© OpenMapTiles", "https://www.openmaptiles.org/"], ["© OpenStreetMap", "https://www.openstreetmap.org/copyright"]];
const ROADS = { path: 1, track: 1, service: 2.5, minor: 5, tertiary: 6.5, secondary: 8, primary: 9, trunk: 10, motorway: 11 };   // widths at zoom 15
const clamp = (n, a, b) => Math.min(b, Math.max(a, n)), RAD = Math.PI / 180;
const across = (lng) => (lng + 180) / 360, down = (lat) => (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2;
const lngAt = (x) => x * 360 - 180, latAt = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD;

// ---------- Reading a vector tile ----------

function* fields(b, at = 0, end = b.length) {
  const num = () => { let n = 0, m = 1, c; do { c = b[at++]; n += (c & 127) * m; m *= 128; } while (c > 127 && at < end); return n; };
  while (at < end) {
    const tag = num(), kind = tag & 7, id = tag >>> 3;
    if (kind === 0) yield [id, num()];
    else if (kind === 2) { const n = num(); yield [id, b.subarray(at, at + n)]; at += n; }
    else if (kind === 1 || kind === 5) at += kind === 1 ? 8 : 4;
    else throw new Error("Not a map tile");
  }
}
function numbers(b) {
  const out = []; let n = 0, m = 1;
  for (const c of b) { n += (c & 127) * m; if (c > 127) m *= 128; else { out.push(n); n = 0; m = 1; } }
  return out;
}
const words = new TextDecoder(), signed = (n) => n % 2 ? -(n + 1) / 2 : n / 2;

function lines(geometry) {
  const g = numbers(geometry), all = []; let x = 0, y = 0, line;
  for (let i = 0; i < g.length;) {
    const what = g[i] & 7, n = g[i++] >>> 3;
    if (what === 7) { line?.push(line[0]); continue; }
    for (let k = 0; k < n; k++) { x += signed(g[i++]); y += signed(g[i++]); if (what === 1) all.push(line = []); line.push([x, y]); }
  }
  return all;
}

const WANTED = ["water", "waterway", "landcover", "park", "building", "transportation", "transportation_name", "place"];
function read(bytes) {
  const tile = { green: new Path2D(), water: new Path2D(), stream: new Path2D(), building: new Path2D(), rail: new Path2D(), roads: {}, names: [], places: [] };
  for (const [id, layer] of fields(bytes)) {
    if (id !== 3) continue;
    let name = "", extent = 4096; const keys = [], values = [], shapes = [];
    for (const [f, v] of fields(layer)) {
      if (f === 1) name = words.decode(v); else if (f === 2) shapes.push(v); else if (f === 3) keys.push(words.decode(v)); else if (f === 5) extent = v;
      else if (f === 4) { let text = null; for (const [t, x] of fields(v)) if (t === 1) text = words.decode(x); values.push(text); }
    }
    if (!WANTED.includes(name)) continue;
    for (const s of shapes) {
      const is = {}; let geometry = new Uint8Array();
      for (const [f, v] of fields(s)) if (f === 2) numbers(v).forEach((k, i, a) => { if (i % 2 === 0) is[keys[k]] = values[a[i + 1]]; }); else if (f === 4) geometry = v;
      const shape = lines(geometry).map((l) => l.map(([x, y]) => [x / extent, y / extent]));
      const text = is["name:latin"] ?? is.name;
      if (name === "place") { if (text && shape[0]) tile.places.push({ text, at: shape[0][0], big: ["city", "town"].includes(is.class), kind: is.class }); continue; }
      if (name === "transportation_name") { if (text) tile.names.push(...shape.map((line) => ({ text, line }))); continue; }
      const road = is.class?.replace(/_construction$/, "");
      const path = name === "transportation" ? ROADS[road] ? tile.roads[road] ??= new Path2D() : ["rail", "transit"].includes(road) ? tile.rail : null
        : { water: tile.water, waterway: tile.stream, building: tile.building, park: tile.green, landcover: tile.green }[name];
      if (path) for (const l of shape) l.forEach(([x, y], i) => i ? path.lineTo(x, y) : path.moveTo(x, y));
    }
  }
  return tile;
}

// ---------- The parts of MapLibre that are used ----------

export class LngLat {
  constructor(lng, lat) { this.lng = lng; this.lat = lat; }
  distanceTo(b) { return 6371000 * Math.hypot((b.lng - this.lng) * RAD * Math.cos((b.lat + this.lat) / 2 * RAD), (b.lat - this.lat) * RAD); }
}

export class LngLatBounds {
  constructor(a, b) { this.w = a[0]; this.s = a[1]; this.e = b[0]; this.n = b[1]; }
  extend([lng, lat]) { this.w = Math.min(this.w, lng); this.e = Math.max(this.e, lng); this.s = Math.min(this.s, lat); this.n = Math.max(this.n, lat); return this; }
}

export class Marker {
  constructor({ element, anchor }) { this.element = element; this.up = anchor === "bottom" ? "-100%" : "-50%"; element.style.position = "absolute"; element.style.left = element.style.top = "0"; }
  setLngLat([lng, lat]) { this.at = new LngLat(lng, lat); this.put(); return this; }
  getLngLat() { return this.at; }
  getElement() { return this.element; }
  addTo(map) { this.map = map; map.marks.add(this); map.box.append(this.element); this.put(); return this; }
  remove() { this.map?.marks.delete(this); this.element.remove(); return this; }
  put() { if (!this.map) return; const { x, y } = this.map.project(this.at); this.element.style.transform = `translate(${x}px,${y}px) translate(-50%,${this.up})`; }
}

export class AttributionControl {
  add(map) {
    const p = document.createElement("p"); p.className = "flatcredit";
    CREDIT.forEach(([text, href]) => { const a = document.createElement("a"); Object.assign(a, { href, target: "_blank", rel: "noopener", textContent: text }); p.append(a, " "); });
    map.box.append(p);
  }
}
export class NavigationControl {
  add(map) {
    const box = document.createElement("div"); box.className = "flatzoom";
    [["+", "Zoom in", 1], ["−", "Zoom out", -1]].forEach(([text, label, by]) => {
      const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.setAttribute("aria-label", label);
      b.onclick = (e) => { map.tell("zoomstart", e); map.zoomBy(by); }; box.append(b);
    });
    map.box.append(box);
  }
}

export class Map {
  touchZoomRotate = { disableRotation() {} };
  marks = new Set(); heard = {}; tiles = new globalThis.Map(); fingers = new globalThis.Map();
  constructor({ container, center: [lng, lat], zoom }) {
    this.box = container; this.x = across(lng); this.y = down(lat); this.zoom = zoom;
    this.canvas = document.createElement("canvas"); this.canvas.className = "flatmap"; container.append(this.canvas);
    this.ctx = this.canvas.getContext("2d");
    this.watch = new ResizeObserver(() => { this.tell("resize"); this.moved(); }); this.watch.observe(container);
    this.canvas.addEventListener("wheel", (e) => { e.preventDefault(); this.tell("zoomstart", e); this.zoomBy(clamp(-e.deltaY * (e.deltaMode ? 20 : 1) / 300, -1, 1), e.offsetX, e.offsetY); }, { passive: false });
    this.canvas.onpointerdown = (e) => { this.canvas.setPointerCapture(e.pointerId); this.fingers.set(e.pointerId, [e.offsetX, e.offsetY]); };
    this.canvas.onpointerup = this.canvas.onpointercancel = (e) => this.fingers.delete(e.pointerId);
    this.canvas.onpointermove = (e) => this.drag(e);
    this.getTiles(); this.moved();
  }
  on(what, fn) { (this.heard[what] ??= []).push(fn); }
  tell(what, originalEvent) { this.heard[what]?.forEach((fn) => fn({ originalEvent })); }
  addControl(c) { c.add(this); }
  getContainer() { return this.box; }
  getZoom() { return this.zoom; }
  remove() { this.gone = true; this.watch.disconnect(); clearTimeout(this.again); cancelAnimationFrame(this.due); this.box.replaceChildren(); }

  get world() { return SIZE * 2 ** this.zoom; }
  project(at) {
    const [lng, lat] = Array.isArray(at) ? at : [at.lng, at.lat];
    const x = (across(lng) - this.x) * this.world + this.box.clientWidth / 2, y = (down(lat) - this.y) * this.world + this.box.clientHeight / 2;
    return { x, y, dist: (b) => Math.hypot(b.x - x, b.y - y) };
  }
  cameraForBounds(b, { padding, maxZoom }) {
    const p = typeof padding === "number" ? { top: padding, bottom: padding, left: padding, right: padding } : padding;
    const w = this.box.clientWidth - p.left - p.right, h = this.box.clientHeight - p.top - p.bottom;
    if (w <= 0 || h <= 0) return;
    const x1 = across(b.w), x2 = across(b.e), y1 = down(b.n), y2 = down(b.s);
    const zoom = Math.min(maxZoom, Math.log2(Math.min(w / (x2 - x1), h / (y2 - y1)) / SIZE)), world = SIZE * 2 ** zoom;
    return { zoom, center: new LngLat(lngAt((x1 + x2) / 2 + (p.right - p.left) / 2 / world), latAt((y1 + y2) / 2 + (p.bottom - p.top) / 2 / world)) };
  }
  jumpTo({ center, zoom }) { this.x = across(center.lng); this.y = down(center.lat); this.zoom = zoom; this.moved(); }
  // Zooms with the place under the finger or the mouse staying where it is
  zoomBy(by, px = this.box.clientWidth / 2, py = this.box.clientHeight / 2) {
    const dx = px - this.box.clientWidth / 2, dy = py - this.box.clientHeight / 2, x = this.x + dx / this.world, y = this.y + dy / this.world;
    this.zoom = clamp(this.zoom + by, 5, 18); this.x = x - dx / this.world; this.y = y - dy / this.world; this.moved();
  }
  drag(e) {
    const was = this.fingers.get(e.pointerId); if (!was) return;
    const now = [e.offsetX, e.offsetY], other = [...this.fingers].find(([id]) => id !== e.pointerId)?.[1];
    this.tell("dragstart", e); this.fingers.set(e.pointerId, now);
    const share = other ? 2 : 1;   // two fingers move it by half each
    this.x -= (now[0] - was[0]) / share / this.world; this.y -= (now[1] - was[1]) / share / this.world;
    const apart = (a) => Math.hypot(a[0] - other[0], a[1] - other[1]);
    if (other && apart(was) > 10 && apart(now) > 10) this.zoomBy(Math.log2(apart(now) / apart(was)), (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
    else this.moved();
  }
  moved() {
    if (this.gone) return;
    this.marks.forEach((m) => m.put()); this.tell("move"); this.soon();
  }
  soon() { this.due ??= requestAnimationFrame(() => { this.due = null; if (!this.gone) this.paint(); }); }

  // ---------- The streets. Without them the pins still show. ----------
  async getTiles() {
    try { const r = await fetch(TILES); if (!r.ok) throw new Error(r.status); this.url = (await r.json()).tiles[0]; this.soon(); }
    catch { if (!this.gone) this.again = setTimeout(() => this.getTiles(), 10000); }
  }
  tile(z, x, y) {
    const key = `${z}/${x}/${y}`, had = this.tiles.get(key);
    if (had) { this.tiles.delete(key); this.tiles.set(key, had); return had.tile; }   // the newest used are kept
    const mine = {}; this.tiles.set(key, mine);
    fetch(this.url.replace("{z}", z).replace("{x}", x).replace("{y}", y)).then(async (r) => { if (!r.ok) throw new Error(r.status); mine.tile = read(new Uint8Array(await r.arrayBuffer())); this.soon(); })
      .catch(() => setTimeout(() => { if (this.tiles.get(key) === mine) this.tiles.delete(key); if (!this.gone) this.soon(); }, 10000));
  }
  paint() {
    const { ctx, box } = this, w = box.clientWidth, h = box.clientHeight, dpr = globalThis.devicePixelRatio || 1;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) { this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = "#f0f0ec"; ctx.fillRect(0, 0, w, h);
    if (!this.url || !w || !h) return this.route();   // no streets: the way there still shows
    const z = clamp(Math.floor(this.zoom), 0, DEEPEST), n = 2 ** z, size = this.world / n, left = this.x * n - w / 2 / size, top = this.y * n - h / 2 / size;
    const seen = [];
    for (let x = Math.floor(left); x <= left + w / size; x++) for (let y = Math.max(0, Math.floor(top)); y <= Math.min(n - 1, top + h / size); y++) {
      const tile = this.tile(z, (x % n + n) % n, y); if (tile) seen.push({ tile, x: (x - left) * size, y: (y - top) * size });
    }
    while (this.tiles.size > FAR) this.tiles.delete(this.tiles.keys().next().value);
    const each = (draw) => seen.forEach((s) => {   // a tile's own drawing stops at its edge
      ctx.save(); ctx.beginPath(); ctx.rect(s.x, s.y, size + 0.5, size + 0.5); ctx.clip(); ctx.translate(s.x, s.y); ctx.scale(size, size); draw(s.tile); ctx.restore();
    });
    const fill = (path, colour) => { ctx.fillStyle = colour; ctx.fill(path, "evenodd"); };
    const stroke = (path, colour, px) => { ctx.strokeStyle = colour; ctx.lineWidth = px / size; ctx.stroke(path); };
    const wide = 2 ** ((this.zoom - 15) * 0.75); ctx.lineCap = ctx.lineJoin = "round";
    each((t) => { fill(t.green, "#dfe8da"); fill(t.water, "#bcd3dd"); stroke(t.stream, "#bcd3dd", 1.5); if (this.zoom > 13.5) fill(t.building, "#e2e1db"); stroke(t.rail, "#c9c8c4", 1.2); });
    const roads = Object.entries(ROADS).filter(([k]) => ROADS[k] * wide > 1);
    each((t) => { for (const [k, px] of roads) if (t.roads[k]) stroke(t.roads[k], px > 7 ? "#c4beb0" : "#cfcec9", px * wide + (px > 1 ? 1.6 : 0)); });
    each((t) => { for (const [k, px] of roads) if (px > 1 && t.roads[k]) stroke(t.roads[k], px > 7 ? "#fff3cf" : "#fff", px * wide); });
    this.route();
    this.names(seen, size, w, h);
  }
  route() {
    const { ctx } = this; ctx.lineCap = ctx.lineJoin = "round";
    if (this.way?.length > 1) {
      ctx.beginPath(); for (const p of this.way) { const { x, y } = this.project(p); ctx.lineTo(x, y); }
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 9; ctx.stroke(); ctx.strokeStyle = "#2563eb"; ctx.lineWidth = 5.5; ctx.stroke();
    }
  }
  names(seen, size, w, h) {
    const { ctx } = this, used = [], said = {};
    const free = (x, y, rx, ry) => x - rx > 2 && x + rx < w - 2 && y - ry > 2 && y + ry < h - 2 && !used.some((u) => Math.abs(u.x - x) < u.rx + rx && Math.abs(u.y - y) < u.ry + ry) && used.push({ x, y, rx, ry });
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round"; ctx.strokeStyle = "#fffd"; ctx.lineWidth = 3;
    const write = (text, x, y, turn = 0) => { ctx.save(); ctx.translate(x, y); ctx.rotate(turn); ctx.strokeText(text, 0, 0); ctx.fillText(text, 0, 0); ctx.restore(); };
    ctx.fillStyle = "#5d5a54";
    for (const big of [true, false]) for (const s of seen) for (const p of s.tile.places) {
      if (p.big !== big || !big && this.zoom < 12.5 || ["country", "state", "continent"].includes(p.kind)) continue;
      ctx.font = `${big ? "700 15px" : "600 12.5px"} system-ui,sans-serif`;
      const x = s.x + p.at[0] * size, y = s.y + p.at[1] * size;
      if (free(x, y, ctx.measureText(p.text).width / 2 + 4, 9)) write(p.text, x, y);
    }
    if (this.zoom < 13.5) return;
    ctx.font = "500 11.5px system-ui,sans-serif"; ctx.fillStyle = "#4b4943";
    for (const s of seen) for (const { text, line } of s.tile.names) {
      const long = ctx.measureText(text).width, at = line.map(([x, y]) => [s.x + x * size, s.y + y * size]);
      // On its longest straight part, where the name fits, and not again close by
      let best, most = long * 0.8;
      for (let i = 1; i < at.length; i++) { const d = Math.hypot(at[i][0] - at[i - 1][0], at[i][1] - at[i - 1][1]); if (d > most) { most = d; best = i; } }
      if (!best) continue;
      const [a, b] = [at[best - 1], at[best]], x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
      if (said[text]?.some((p) => Math.hypot(p[0] - x, p[1] - y) < 260)) continue;
      let turn = Math.atan2(b[1] - a[1], b[0] - a[0]); if (turn > Math.PI / 2) turn -= Math.PI; else if (turn < -Math.PI / 2) turn += Math.PI;
      if (free(x, y, Math.abs(Math.cos(turn)) * long / 2 + 7, Math.abs(Math.sin(turn)) * long / 2 + 7)) { write(text, x, y, turn); (said[text] ??= []).push([x, y]); }
    }
  }
}
