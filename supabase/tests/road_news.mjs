// Closed roads, delays and today's events in the driver app, in a browser against a stand-in for the driver function.
// The map comes from a copy of MapLibre, so nothing is asked of the internet:
//   npm i maplibre-gl@4.7.1 --prefix /tmp/ml && MAPLIBRE=/tmp/ml/node_modules/maplibre-gl/dist node supabase/tests/road_news.mjs [folder for pictures]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, ML = process.env.MAPLIBRE, shots = process.argv[2], TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
assert.ok(ML, "say where MapLibre is: see the top of this file");
// what the checks look at is inside the page's module, so it's let out here
const peek = (page) => { const i = page.lastIndexOf("</script>"); return `${page.slice(0, i)}\nObject.defineProperties(window, { map: { get: () => map }, S: { get: () => S }, news: { get: () => news } }); window.night = () => { LAY.look = lookNow === "day" ? "night" : "day"; setMapLook(); }; window.newsSpeech = newsSpeech;\n${page.slice(i)}`; };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(f.endsWith("driver-app.html") ? peek(readFileSync(f, "utf8")) : readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const browser = await chromium.launch(), h = (n) => new Date(Date.now() + n * 3600000).toISOString();
const PIC = { lat: 51.507, lng: -0.142 }, COV = { lat: 52.4068, lng: -1.5197 };
const works = { title: "Works: Utility works", severity: "Moderate", starts_at: h(-5), ends_at: h(4) };
const shut = { ...works, closed: true, lat: 51.5046, lng: -0.1452, road: "PICCADILLY (W1J) (Westminster)", detail: "Road is closed eastbound for gas works. Use Pall Mall." };
const later = { ...works, closed: true, lat: 51.5042, lng: -0.1405, road: "REGENT STREET (W1B) (Westminster)", detail: "Road closed for the parade.", starts_at: h(2), ends_at: h(8), title: "Planned events: Parade" };
const slow = { ...works, closed: false, lat: 51.5026, lng: -0.1432, road: "PARK LANE (W1K) (Westminster)", detail: "Delays are possible." };
const gig = { id: "tm:1", kind: "event", title: "A Concert", road: "The O2", lat: 51.503, lng: 0.003, miles: 6, starts_at: h(1), ends_at: h(4), about: true, big: true };
const london = { london: true, train: null, roads: [{ ...shut, kind: "road", miles: 0.3 }, { ...slow, kind: "road", miles: 0.5 }, { ...later, kind: "planned", miles: 0.6 }], events: [gig], road_events: [], sources: { ticketmaster: true, trains_down: true } };
const coventry = (tomtom) => ({ london: false, train: null, roads: tomtom ? [{ ...shut, ...COV, kind: "road", miles: 0.2, road: "A4053 Ringway" }] : [], events: [], road_events: [], sources: { tomtom, skiddle: false } });

async function app({ at, news, size = { width: 412, height: 900 } }) {
  const w = { errors: [] };
  const home = () => ({ name: "Sam Test", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "", callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false } });
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: shots ? 2 : 1, isMobile: true, hasTouch: true, serviceWorkers: "block", geolocation: { latitude: at.lat, longitude: at.lng }, permissions: ["geolocation"] });
  w.close = () => ctx.close(); const page = w.page = await ctx.newPage(); page.setDefaultTimeout(8000); page.on("pageerror", (e) => w.errors.push(e.message));
  await ctx.routeWebSocket(/.*/, (s) => s.close());
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const u = new URL(r.request().url()), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
    if (/maplibre-gl/.test(u.pathname)) { const f = join(ML, u.pathname.split("/").pop().replace(".min.js", ".js").replace(".min.css", ".css")); return r.fulfill({ headers, contentType: TYPE[extname(f)], body: readFileSync(f) }); }
    if (/\/styles\//.test(u.pathname)) return r.fulfill({ headers, json: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#e8e4dc" } }] } });
    if (!u.pathname.endsWith("/driver")) return r.abort();
    const a = (r.request().postDataJSON() ?? {}).action;
    return r.fulfill({ headers, json: a === "heat" ? { points: [shut, slow], planned: [later] } : a === "news" ? news : a === "busy" ? { items: [] } : a === "demand" ? { spots: [], sources: {} } : home() }); });
  await page.goto(`http://localhost:${http.address().port}/driver-app.html?look=new&k=${"a".repeat(48)}`);
  await page.waitForFunction(() => window.S?.d); if (await page.locator('#tabs [data-t="map"]').isVisible()) await page.click('#tabs [data-t="map"]');
  await page.waitForFunction(() => window.map?.isStyleLoaded()); return w;
}
const toastText = (p) => p.locator("#toast, .toast").first().innerText();
const snap = async (w, name) => { if (shots) await w.page.screenshot({ path: join(shots, `${name}.png`) }); };

for (const [name, size] of [["phone", undefined], ["tablet", { width: 1280, height: 800 }]]) {
  const w = await app({ at: PIC, news: london, size }), p = w.page;
  await p.click("#delayb"); await p.waitForFunction(() => map.getLayer("delays-shut") && map.queryRenderedFeatures({ layers: ["delays-shut"] }).length === 2);
  assert.equal(await p.evaluate(() => map.queryRenderedFeatures({ layers: ["delays"] }).length), 1);
  assert.match(await toastText(p), /1 closed road and 1 delay in London/);
  await p.waitForTimeout(700); await snap(w, `map-${name}`);
  const at = await p.evaluate(({ lng, lat }) => { const c = map.getCanvas().getBoundingClientRect(), q = map.project([lng, lat]); return [c.x + q.x, c.y + q.y]; }, later);
  await p.mouse.click(...at); assert.match(await p.locator(".rk-pop").innerText(), /Closing[\s\S]*REGENT STREET[\s\S]*from \d\d:\d\d/);
  await p.evaluate(() => { document.querySelector(".maplibregl-popup")?.remove(); night(); });
  await p.waitForFunction(() => map.isStyleLoaded() && map.getLayer("delays-shut") && map.hasImage("road-shut"));
  await p.click("#layersb"); await p.click("#lynews"); await p.waitForSelector("#newsp .shut");
  const t = await p.locator("#newsp").innerText(), order = ["Road closed", "PICCADILLY", "PARK LANE", "Planned in the next 12 hours", "Closing", "REGENT STREET", "Today's events", "The O2", "Live train times aren't answering"];
  order.reduce((n, x) => { const i = t.toLowerCase().indexOf(x.toLowerCase(), n); assert.ok(i >= 0, `${x}, in its place`); return i; }, 0); assert.match(t, /finishes about \d\d:\d\d/);
  assert.match(await p.evaluate(() => newsSpeech(news)), /^Closed near you\. PICCADILLY/);
  await p.waitForTimeout(300); await snap(w, `news-${name}`); assert.deepEqual(w.errors, []); await w.close(); console.log(`ok  ${name}: signs, dots, the map changing to night, and the list`);
}
for (const [tomtom, says] of [[false, /need a TomTom key/], [true, /2 closed roads and 1 delay, London's included/]]) {
  const w = await app({ at: COV, news: coventry(tomtom) }); await w.page.click("#delayb"); await w.page.waitForFunction(() => map.getSource("delays"));
  await w.page.waitForTimeout(300); assert.match(await toastText(w.page), says); assert.deepEqual(w.errors, []); await w.close(); console.log(`ok  Coventry ${tomtom ? "with" : "without"} a TomTom key`);
}
await browser.close(); http.close();
