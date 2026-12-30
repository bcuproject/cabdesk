// Exit in the driver app: the Android app goes behind or closes, a browser comes out of full screen, and nobody who has closed it is left showing as ON.
//   node supabase/tests/exit_app.mjs [folder for pictures]      (needs Playwright with its Chromium)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright"), pics = process.argv[2];

const WEB = new URL("../../web/", import.meta.url).pathname, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, b = await chromium.launch();
const JOB = { id: "0a0a0a0a-0000-4000-8000-000000000001", ref: "T1", status: "allocated", pickup: "1 Praed Street, London W2 1AA", dropoff: "10 Downing Street, London SW1A 2AA", vias: [], pickup_at: new Date(Date.now() + 6e5).toISOString(), on_way_at: new Date().toISOString(), pax: 1, bags: 0, pay_pence: 2350 };

async function open({ width = 1280, height = 800, android = false, touch = true, jobs = [], key = true } = {}) {
  const w = { status: "available", said: [], dead: false }, home = () => ({ name: "Sam Test", company: "Test Cabs", status: w.status, busy: false, jobs, offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false } });
  const c = await b.newContext({ viewport: { width, height }, screen: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" }), p = await c.newPage(), errors = []; p.setDefaultTimeout(10000);
  p.on("pageerror", (e) => errors.push(e.message));
  await c.route((u) => u.hostname !== "localhost", (r) => {
    if (!r.request().url().includes("/driver")) return r.abort();
    if (r.request().method() === "OPTIONS") return r.fulfill({ headers: CORS });
    const a = r.request().postDataJSON() ?? {};
    if (a.action === "status") { if (w.dead) return r.abort(); w.said.push(a.on); w.status = a.on ? "available" : "off today"; }
    return r.fulfill({ headers: CORS, json: ["home", "status"].includes(a.action) ? home() : { ok: true } });
  });
  await p.addInitScript((android) => {
    globalThis.did = []; window.close = () => did.push("close");
    if (!android) return;
    const ok = async () => ({}), part = (o = {}) => new Proxy(o, { get: (t, f) => f === "then" ? undefined : t[f] ?? ok });
    globalThis.Capacitor = { isNativePlatform: () => true, getPlatform: () => "android", isPluginAvailable: () => false, Plugins: {
      App: part({ exitApp: async () => { did.push("exitApp"); }, minimizeApp: async () => { did.push("minimizeApp"); } }), CabScreen: part(), LocalNotifications: part(), TextToSpeech: part(), CabAudio: part(),
      Preferences: part({ get: async () => ({ value: null }) }), CapacitorHttp: part({ request: async (o) => { const r = await fetch(o.url, { method: o.method, headers: o.headers, body: JSON.stringify(o.data) }); return { status: r.status, data: await r.json() }; } }), BackgroundGeolocation: part({ addWatcher: async () => "1" }) } };
  }, android);
  await p.goto(`http://localhost:${http.address().port}/driver-app.html${key ? "?k=test-driver-key-0001" : ""}`);
  await (key ? p.locator("#onoff button.on") : p.locator("#linkf")).waitFor();
  return { p, w, errors, did: () => p.evaluate(() => did), box: p.locator("dialog.exitd"), full: () => p.evaluate(() => !!document.fullscreenElement), shot: (n) => pics && p.screenshot({ path: `${pics}/${n}.png` }) };
}
const ok = (t) => console.log("ok ", t);

for (const [width, height] of [[1280, 800], [800, 1280], [1000, 600], [600, 960]]) {
  const { p, shot } = await open({ width, height, android: true });
  const all = await p.$$eval("header *", (x) => x.filter((e) => e.offsetWidth && e.matches("button,.who,.tsign,.tled")).map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.className || e.textContent, r.left, r.right, r.top, r.bottom]; }));
  await shot(`bar-${width}`);
  assert(all.some(([id]) => id === "exitb")); assert(all.every(([, l, r]) => l >= 0 && r <= width), JSON.stringify(all)); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const x of all) for (const y of all) assert(x === y || x[2] <= y[1] + 1 || y[2] <= x[1] + 1 || x[4] <= y[3] + 1 || y[4] <= x[3] + 1, `${width}: ${x} over ${y}`);
  ok(`${width} x ${height}: Exit fits in the top bar`);
}
{ const { p, w, box, did, shot, errors } = await open({ android: true });
  await p.locator("#exitb").tap(); await shot("ask"); await box.locator("[data-stay]").tap(); assert.equal(await box.count(), 0); assert.deepEqual(await did(), []); ok("Stay changes nothing");
  await p.locator("#exitb").tap(); await box.locator("[data-hide]").tap(); assert.deepEqual(await did(), ["minimizeApp"]); assert.deepEqual(w.said, []); ok("the home screen: still running and still ON");
  await p.locator("#exitb").tap(); await box.waitFor(); await p.evaluate(() => { document.querySelector("#rings").hidden = false; }); await box.waitFor({ state: "detached" }); await p.evaluate(() => { document.querySelector("#rings").hidden = true; }); ok("a passenger's call isn't covered");
  await p.locator("#exitb").tap(); await box.locator("[data-close]").tap(); await p.waitForFunction(() => did.includes("exitApp")); assert.deepEqual(w.said, [false]); ok("Close: DND first, then the app closes");
  assert.deepEqual(errors, []); }
{ const { p, w, box, did, shot } = await open({ android: true }); w.dead = true;
  await p.locator("#exitb").tap(); await box.locator("[data-close]").tap(); await box.locator("[data-anyway]").waitFor({ timeout: 15000 }); await shot("no-signal"); assert.deepEqual(await did(), []); await box.locator("[data-anyway]").tap(); assert.deepEqual(await did(), ["exitApp"]); ok("no signal: it says so, and can still be closed"); }
{ const { p, box, shot } = await open({ android: true, jobs: [JOB] });
  await p.locator("#exitb").tap(); assert.match(await box.innerText(), /job under way/); await shot("job"); ok("a job under way: it warns"); }
{ const { p, w, box, did } = await open({ android: true, key: false });
  await p.locator("#exitb").tap(); await box.locator("[data-close]").tap(); assert.deepEqual(await did(), ["exitApp"]); assert.deepEqual(w.said, []); ok("signed out: it closes too"); }
{ const { p, w, box, did, full, shot } = await open();
  await p.locator('[data-t="me"]').tap(); await p.waitForFunction(() => document.fullscreenElement);
  await p.locator("#exitb").tap(); await box.locator("[data-hide]").tap(); await p.waitForFunction(() => !document.fullscreenElement);
  await p.locator('[data-t="offers"]').tap(); await p.waitForTimeout(400); assert.equal(await full(), false); assert.deepEqual(w.said, []); ok("a browser tab: out of full screen, and it stays out");
  await p.locator("#exitb").tap(); await box.locator("[data-close]").tap(); await p.waitForFunction(() => did.includes("close")); await box.getByText("One more step").waitFor(); await shot("browser"); assert.deepEqual(w.said, [false]); ok("a browser that won't close it: says what to do"); }
{ const { p, box, shot } = await open({ width: 390, height: 800, android: true });
  assert.equal(await p.locator("#exitb").isVisible(), false); await p.locator('[data-t="me"]').tap(); await p.locator("[data-exit]").tap(); await box.waitFor(); await shot("phone"); ok("a phone: Exit is at the bottom of Me"); }
{ const { p } = await open({ touch: false }); assert.equal(await p.locator("#exitb").isVisible(), false); ok("a computer has no Exit"); }
await b.close(); http.close();
