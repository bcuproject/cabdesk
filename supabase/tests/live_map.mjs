// While a passenger is looking for a driver on the map (101), the driver app sends its position about every 10 seconds as the cab moves, instead of
// once a minute. In a browser against a stand-in for the driver function; the rule for "looking" is in live_map.sql. Takes about a minute:
//   node supabase/tests/live_map.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const browser = await chromium.launch(), wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
const PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";

async function app({ watched, busy = false }) {
  const w = { watched, places: [], errors: [], lat: 51.5154 };
  const home = () => ({ name: "Sam Test", company: "Test Cabs", status: "available", busy, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: true, agreed: true, topic: null, calls: [], trips: true, trip: null, watched: w.watched } });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 900 }, userAgent: PHONE, isMobile: true, hasTouch: true, serviceWorkers: "block", geolocation: { latitude: w.lat, longitude: -0.1755 }, permissions: ["geolocation"] });
  w.move = (d) => ctx.setGeolocation({ latitude: w.lat += d, longitude: -0.1755 });
  w.close = () => ctx.close(); w.page = await ctx.newPage(); w.page.on("pageerror", (e) => w.errors.push(e.message));
  await w.page.addInitScript(() => { const g = navigator.geolocation, old = g.watchPosition.bind(g); window.fine = []; g.watchPosition = (a, b, o) => { window.fine.push(o.enableHighAccuracy); return old(a, b, o); }; });
  await ctx.routeWebSocket(/.*/, (s) => s.close());
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    if (!new URL(r.request().url()).pathname.endsWith("/driver")) return r.abort();
    const b = r.request().postDataJSON() ?? {};
    if (b.action === "location") { w.places.push(b.lat); return r.fulfill({ headers: h, json: { ok: true } }); }
    return r.fulfill({ headers: h, json: home() }); });
  await w.page.goto(`http://localhost:${http.address().port}/driver-app.html?look=new&k=${"a".repeat(48)}`);
  for (let i = 0; i < 60 && !w.places.length; i++) await wait(0.25);
  assert.equal(w.places.length, 1, "their place, as soon as the app opens");
  return w;
}
const drive = async (w, secs) => { for (let i = 0; i < secs; i++) { await w.move(0.0001); await wait(1); } };   // about 11 metres a second

const [seen, quiet, taken, parked] = await Promise.all([app({ watched: true }), app({ watched: false }), app({ watched: true, busy: true }), app({ watched: true })]);
await Promise.all([drive(seen, 34), drive(quiet, 34), drive(taken, 34), (async () => { for (let i = 0; i < 34; i++) { await parked.move(i % 2 ? 0.00004 : -0.00004); await wait(1); } })()]);
assert.ok(seen.places.length >= 3 && seen.places.length <= 5, `every 10 seconds: ${seen.places.length} in 34`); console.log("ok  a passenger is looking: every 10 seconds while the cab moves");
assert.deepEqual([quiet.places.length, taken.places.length, parked.places.length], [1, 1, 1]); console.log("ok  nobody is looking, or the driver is Busy, or parked: once a minute, as before");
assert.deepEqual([await seen.page.evaluate("window.fine.at(-1)"), await quiet.page.evaluate("window.fine.at(-1)")], [true, false]); console.log("ok  the GPS itself only while a passenger is looking");
seen.watched = false; await wait(21); const n = seen.places.length; await drive(seen, 14);
assert.ok(seen.places.length - n <= 1); assert.equal(await seen.page.evaluate("window.fine.at(-1)"), false); console.log("ok  they've gone: back to once a minute, and the GPS off");
for (const w of [seen, quiet, taken, parked]) { assert.deepEqual(w.errors, []); await w.close(); }
await browser.close(); http.close();
