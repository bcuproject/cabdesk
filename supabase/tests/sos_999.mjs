// The 999 screen that comes up with an SOS (web/driver-999.js), in the real driver app against a stand-in server. It NEVER rings 999: the
// browser here has no phone, and every tap on a tel: link is caught before it can go anywhere. Needs Node 22 and Playwright with its Chromium:
//   node supabase/tests/sos_999.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { canRing, howGood, placeWords, streetFrom } from "../../web/driver-999.js";
const { chromium } = createRequire(import.meta.url)("playwright");

// ---------- what a device can do ----------
const PHONE = "Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36", TABLET = PHONE.replace("Mobile ", ""),
  IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1", MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15";
const can = (o) => canRing({ touch: 5, small: 390, ...o }).can;
assert.equal(can({ ua: PHONE }), "yes"); assert.equal(can({ ua: IPHONE }), "yes"); assert.equal(can({ ua: TABLET }), "maybe"); assert.equal(can({ ua: MAC }), "no", "an iPad calls itself a Mac"); assert.equal(can({ ua: MAC, touch: 0, pc: true }), "no");
assert.equal(can({ ua: PHONE, phone: { calls: true, sim: "none" } }), "no", "no SIM"); assert.equal(can({ ua: TABLET, phone: { calls: true, sim: "ready" } }), "yes"); assert.equal(can({ ua: TABLET, phone: { calls: false, sim: "ready" } }), "no", "a data-only tablet");
assert.equal(can({ ua: TABLET, phone: { calls: true, sim: "unsure" } }), "maybe");
assert.equal(can({ ua: PHONE, small: 800 }), "maybe", "a tablet that calls itself Mobile");
const now = 1e12; assert(!howGood({ at: now - 5000, acc: 12 }, now).bad); assert.match(howGood({ at: now - 12 * 60000, acc: 12 }, now).text, /were 12 minutes ago/); assert(howGood({ at: now, acc: 5000 }, now).bad); assert.match(howGood({ at: now, acc: 5000 }, now).text, /rough.*3 miles/);
assert.equal(streetFrom({ features: [{ properties: { countrycode: "GB", osm_key: "highway", name: "Praed Street" } }] }), "Praed Street"); assert.equal(streetFrom({ features: [{ properties: { countrycode: "GB", osm_key: "shop", name: "Tesco" } }] }), "", "a shop isn't a street"); assert.equal(streetFrom(null), "");
assert.deepEqual(await placeWords({ lat: 51.5, lng: -0.1 }, async () => { throw new Error("no signal"); }), { street: "", postcode: "", area: "" });
console.log("ok  what a device can do, and how good a position is");

// ---------- in the app ----------
const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const browser = await chromium.launch(), wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const fits = async (t) => assert(await t.page.evaluate(() => { const e = document.querySelector("#n999"); return e.scrollHeight <= innerHeight && e.scrollWidth <= innerWidth; }), "all of it on screen without scrolling");
const runs = [], check = (...a) => runs.push(run(...a));   // all at once: each has its own browser window
async function run(name, f, { ua = PHONE, width = 390, height = 844, place = true, plugin = null, look = "new" } = {}) {
  const w = { sos: [], sent: [], signal: true, ignored: false, slow: 0, errors: [] };
  const ctx = await browser.newContext({ userAgent: ua, viewport: { width, height }, deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: true, serviceWorkers: "block", ...(place ? { geolocation: { latitude: 51.5154, longitude: -0.1755, accuracy: 12 }, permissions: ["geolocation"] } : {}) });
  await ctx.addInitScript((plugin) => {
    globalThis.taps = []; addEventListener("click", (e) => { const a = e.target.closest?.('a[href^="tel:"]'); if (a) { e.preventDefault(); taps.push(a.getAttribute("href")); } }, true);   // the safety catch
    if (plugin) { globalThis.keypads = 0; const none = new Proxy({}, { get: (_, p) => p === "then" ? undefined : async () => ({}) });
      globalThis.Capacitor = { isNativePlatform: () => true, isPluginAvailable: (n) => n === "CabPhone", Plugins: new Proxy({}, { get: (_, n) => n === "CabPhone" ? { status: async () => plugin.status, keypad: async () => { keypads++; return { opened: plugin.opened }; } }
        : n === "CapacitorHttp" ? { request: async ({ url, headers, data }) => { const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(data) }); return { status: r.status, data: await r.json() }; } } : none }) }; }
  }, plugin);
  const home = () => ({ name: "Sam Test", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: w.sos, away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "", callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false } });
  await ctx.route((u) => u.hostname !== "localhost", async (r) => {
    const u = new URL(r.request().url()), reply = (json) => r.fulfill({ headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json });
    if (r.request().method() === "OPTIONS") return reply({}); if (!w.signal) return r.abort();
    if (u.hostname.includes("photon")) return reply({ features: [{ properties: { countrycode: "GB", osm_key: "amenity", name: "A pub", street: "Praed Street" } }] });
    if (u.hostname.includes("postcodes")) return reply({ result: [{ postcode: "W2 1RH", admin_district: "Westminster" }] });
    if (!u.pathname.endsWith("/driver")) return r.abort();
    const b = r.request().postDataJSON() ?? {};
    if (b.action === "sos") { await wait(w.slow); w.sent.push(b); if (!w.ignored) w.sos = [{ id: "a1", mine: true, name: "Sam Test", plate: "LX20 ABC", lat: b.lat ?? null, lng: b.lng ?? null, at: new Date().toISOString(), seen_at: new Date().toISOString() }]; return reply({ ok: true, home: home() }); }
    if (b.action === "sos_ok") w.sos = [];
    return reply(home());
  });
  const page = await ctx.newPage(); page.on("pageerror", (e) => w.errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.goto(`http://localhost:${http.address().port}/driver-app.html?look=${look}&k=test-driver-key-0001`); await page.locator("#onoff button.on").waitFor(); await wait(400);
  const t = { page, w, text: () => page.locator("#n999").innerText(), shot: (n) => SHOTS && page.screenshot({ path: join(SHOTS, `${n}.png`) }), taps: () => page.evaluate(() => taps),
    sees: (s, ms = 9000) => page.waitForFunction((s) => document.querySelector("#n999").innerText.includes(s), s, { timeout: ms }),
    async hold(ms) { const b = await page.locator("#sosb").boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await wait(ms); await page.mouse.up(); } };
  try { await f(t); assert.deepEqual(w.errors, []); console.log(`ok  ${name}`); } catch (e) { console.error(`FAILED  ${name}`); await t.shot("failed"); throw e; } finally { await ctx.close(); }
}

check("a slip does nothing; a full hold sends the SOS and never rings", async (t) => {
  await t.hold(700); await wait(300); assert(!await t.page.locator("#n999").isVisible()); assert.equal(t.w.sent.length, 0);
  t.w.slow = 700; await t.hold(2200); await t.sees("hasn't gone through yet"); await t.sees("SOS sent at"); await t.sees("Praed Street, W2 1RH"); await t.sees("51.51540"); await t.sees("minus 0.17550"); await t.sees("LX20 ABC");
  assert.equal(t.w.sent.length, 1); assert.equal(t.w.sent[0].lat, 51.5154); assert(!("acc" in t.w.sent[0])); assert.deepEqual(await t.taps(), [], "nothing rung by itself"); await wait(500); await t.shot("phone");
  // the Call button stays the same element while the position's age moves on, so a tap can't be lost
  await t.page.evaluate(() => { globalThis.btn = document.querySelector(".n9call"); }); await wait(11000); assert(await t.page.evaluate(() => btn.isConnected));
  await t.page.locator(".n9call").click(); assert.deepEqual(await t.taps(), ["tel:999"]); await t.sees("Opening the keypad"); await t.sees("nobody has been called"); await t.shot("phone-nothing-opened");
  assert(!/999 (has been|was) called|help is (on|coming)/i.test(await t.text()));
  await t.page.locator('[data-n9="close"]').click(); await t.shot("phone-closed"); await t.page.locator("#sos999").click(); assert(await t.page.locator("#n999").isVisible());
  await t.page.locator('[data-n9="close"]').click(); await t.page.locator("#sosb").click(); assert(await t.page.locator("#n999").isVisible(), "a tap on SOS while it's on opens it"); await t.page.locator('[data-n9="ok"]').click();
  await t.page.locator("#n999").waitFor({ state: "hidden" }); assert.deepEqual(t.w.sos, []); assert.equal(await t.page.locator("#sosok").count(), 0);
});
check("the finger that held SOS can't press Call", async (t) => {
  await t.hold(2050); await t.page.evaluate(() => { const a = document.querySelector(".n9call"); a.click(); }); assert(!(await t.text()).includes("Opening the keypad"));
});
check("no signal: it says the office hasn't been told, and can send again", async (t) => {
  t.w.signal = false; await t.hold(2200); await t.sees("NOT been sent"); assert(await t.page.locator(".n9call").isVisible()); assert((await t.text()).includes("51.51540")); await t.shot("phone-no-signal");
  t.w.signal = true; await t.page.locator('[data-n9="again"]').click(); await t.sees("SOS sent at"); assert.equal(t.w.sent.length, 1);
});
check("a server that says ok but has no SOS isn't believed", async (t) => { t.w.ignored = true; await t.hold(2200); await t.sees("NOT been sent"); });
check("no location", async (t) => { await t.hold(2200); await t.sees("hasn't got your location"); await t.sees("SOS sent at"); }, { place: false });
check("a tablet in a browser: it may not work", async (t) => { await t.hold(2200); await t.sees("Ring 999 on your own phone"); await t.sees("may not be able to make calls"); await t.sees("Praed Street"); await fits(t); await t.shot("tablet-browser"); }, { ua: TABLET, width: 1180, height: 800 });
check("the Android app with no SIM: it can't, and says so", async (t) => {
  await t.hold(2200); await t.sees("Ring 999 on your own phone"); await t.sees("no SIM"); await t.sees("Praed Street"); await fits(t); assert.equal(await t.page.locator(".n9call").count(), 0); await t.shot("tablet-no-sim");
  await wait(600); await t.page.locator(".n9try").click(); await t.sees("999 has NOT been called"); assert.equal(await t.page.evaluate(() => keypads), 1);
}, { ua: TABLET, width: 1180, height: 800, plugin: { status: { calls: true, sim: "none" }, opened: false } });
check("the Android app with a SIM opens the keypad, and asks afterwards", async (t) => {
  await t.hold(2200); await t.sees("SOS sent at"); await t.sees("Praed Street"); await fits(t); await t.shot("tablet-sim"); assert.equal(await t.page.evaluate(() => keypads), 0, "not by itself"); await wait(600); await t.page.locator(".n9call").click();
  await t.page.evaluate(() => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); delete document.hidden; });
  await t.sees("Did you speak to 999?"); await wait(4500); assert((await t.text()).includes("Did you speak to 999?")); assert.equal(await t.page.evaluate(() => keypads), 1);
}, { ua: TABLET, width: 1180, height: 800, plugin: { status: { calls: true, sim: "ready" }, opened: true } });
for (const [n, width, height] of [["8 inch", 960, 552], ["10 inch", 1280, 720], ["upright", 800, 1280], ["small, upright", 600, 960]]) check(`a tablet that can't make calls even with a SIM: ${n}`, async (t) => {
  await t.hold(2200); await t.sees("Ring 999 on your own phone"); await t.sees("even with a SIM in"); await t.sees("LX20 ABC"); await fits(t); await t.shot(`tablet-${width}`);
}, { ua: TABLET, width, height, plugin: { status: { calls: false, sim: "ready" }, opened: false } });
check("the old look, on a small phone", async (t) => { await t.hold(2200); await t.sees("SOS sent at"); await t.shot("small-old"); assert(await t.page.evaluate(() => document.querySelector("#n999").scrollWidth <= innerWidth)); }, { width: 340, height: 640, look: "old" });
await Promise.all(runs);
await browser.close(); http.close(); console.log("all ok, and 999 was never rung");
