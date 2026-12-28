// The driver app after a flat battery: the browser is killed (SIGKILL, nothing gets to tidy up) and opened again on the same storage, against
// stand-ins for CabDesk's server, General Dispatcher, the route server and the map. Needs Node 22 and Playwright with its Chromium:
//   node supabase/tests/power_cut.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, KEY = "test-driver-key-0001", SHOTS = process.env.SHOTS;
const TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}/driver-app.html`;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, what, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (await f()) return; assert.fail(`never happened: ${what}`); };
const HERE = { latitude: 51.5154, longitude: -0.1755 }, soon = () => new Date(Date.now() + 9e5).toISOString();

// A map that does nothing, and says it's ready
const MAP = `(() => { const any = (o = {}) => new Proxy(function () {}, { get: (_, p) => p in o ? o[p] : p === "then" ? undefined : p === Symbol.toPrimitive ? () => 0 : any(), apply: () => any(), construct: () => any() });
  const make = { on(e, f, g) { if (e === "load" || e === "style.load") setTimeout(f, 30); return m; }, once(e, f) { setTimeout(f, 30); return m; }, isStyleLoaded: () => true, loaded: () => true, getSource: () => undefined, getLayer: () => undefined,
    getStyle: () => ({ layers: [] }), getZoom: () => 14, getBearing: () => 0, getPitch: () => 0, getCenter: () => ({ lng: 0, lat: 0 }), getContainer: () => document.createElement("div"), getCanvas: () => document.createElement("canvas") };
  const m = any(make); globalThis.maplibregl = new Proxy({}, { get: (_, p) => p === "then" ? undefined : p === "Map" ? function () { return m; } : any() }); })();`;

/** One driver, with everything the servers know about them. */
function world() {
  const w = { status: "available", busy: false, jobs: [], gd: null, trip: null, cards: {}, signal: true, steps: [], gdSteps: [], places: [], charge: "sent", rings: [] };
  const home = () => ({ name: "Sam Test", company: "Test Cabs", status: w.status, busy: w.busy, jobs: w.jobs, offers: w.offers ?? [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: w.cards, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: w.gd || w.trip !== null ? { on: true, agreed: true, topic: null, calls: w.gd ? ["line-id-1"] : [], trips: true, trip: w.trip || null } : { on: false } });
  w.cabdesk = (b) => {
    if (b.action === "home") { w.rings.push(b.can_ring); return home(); }
    if (b.action === "status") { w.status = b.on ? "available" : "off today"; w.busy = !!b.busy; return home(); }
    if (b.action === "location") { w.places.push([b.lat, b.lng]); return { ok: true }; }
    if (b.action === "step") { w.steps.push(b.step); const j = w.jobs.find((x) => x.id === b.cab), at = new Date().toISOString(); if (j?.status !== "allocated") return [400, { error: "This job is finished or no longer yours." }];
      for (const s of ["on_way", "arrived", "pob", "done"]) { j[`${s}_at`] ??= at; if (s === b.step) break; } if (b.step === "done") j.status = "done"; return home(); }
    if (b.action === "line_get") return { calls: w.gd ? [{ id: "line-id-1", line: "11111111-2222-4333-8444-555555555555", answered: true, at: new Date().toISOString(), due: null }] : [] };
    if (b.action === "line_set") return { ok: true };
    if (b.action === "line_trip") { w.trip = b.trip ? { lat: +b.trip.lat.toFixed(3), lng: +b.trip.lng.toFixed(3), until: new Date(Date.now() + b.trip.secs * 1000).toISOString() } : false; w.busy = !!b.trip; return { ok: true, home: home() }; }
    if (b.action === "card") return { linked: true, reader: "Solo", ready: true, account: "Sam" };
    if (b.action === "card_charge") return { id: "pay-1", status: "sent", pence: b.pence };
    if (b.action === "card_check") return { id: b.id, status: w.charge, pence: 1850 };
    return {};
  };
  w.dispatcher = (b) => {
    if (!w.gd) return [404, { ok: false }];
    if (b.action === "step") { w.gdSteps.push(b.to); if (b.to !== { allocated: "arrived", arrived: "on_board", on_board: "done" }[w.gd.status]) return [409, { ok: false, error: "Not that step" }]; w.gd.status = b.to; }
    return { ok: true, call: { status: "ended", left: 0, km: 1 }, job: w.gd };
  };
  return w;
}
const job = (more) => ({ id: "0a0a0a0a-0000-4000-8000-000000000001", ref: "T100", cab: 1, cabs: 1, status: "allocated", pickup: "1 Praed Street, London W2 1AA", pickup_lat: 51.5155, pickup_lng: -0.1756, dropoff: "10 Downing Street, London SW1A 2AA", vias: [],
  pickup_at: soon(), pax: 1, bags: 0, pay_pence: 2000, fare_pence: 2500, passenger: "Pat Passenger", notes: "Ring the top bell", on_way_at: null, arrived_at: null, pob_at: null, done_at: null, ...more });
const gdJob = (status) => ({ ref: "J12", status, pickup: "Paddington Station", pickup_lat: 51.5154, pickup_lng: -0.1756, dropoff: "Kings Cross Station", dropoff_lat: 51.5308, dropoff_lng: -0.1238, stops: [], pickup_at: soon(), people: 1, bags: 0,
  price_kind: "fixed", price_pence: 1400, passenger_name: "Gail Passenger", notes: "Blue coat" });

/** A tablet with its own storage: open() starts the app on it, cut() is the battery going. */
function tablet(w) {
  const dir = mkdtempSync(join(tmpdir(), "powercut-")), t = { page: null, errors: [] }; let ctx = null;
  t.open = async ({ away = 0, width = 1180, on = true, look = "new" } = {}) => {
    ctx = await chromium.launchPersistentContext(dir, { viewport: { width, height: 800 }, geolocation: HERE, permissions: ["geolocation"], serviceWorkers: "block" });
    if (away) await ctx.clock.install({ time: Date.now() + away });
    const reply = (r, x) => w.signal ? r.fulfill({ status: Array.isArray(x) ? x[0] : 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json: Array.isArray(x) ? x[1] : x }) : r.abort();
    await ctx.route((u) => u.hostname !== "localhost", async (r) => {
      const u = new URL(r.request().url()), b = r.request().method() === "POST" ? r.request().postDataJSON() ?? {} : {};
      if (r.request().method() === "OPTIONS") return reply(r, {});
      if (u.pathname.endsWith("/driver")) return w.signal ? reply(r, w.cabdesk(b)) : r.abort();
      if (u.pathname.endsWith("/driver-line")) return w.signal ? reply(r, w.dispatcher(b)) : r.abort();
      if (u.pathname.endsWith("maplibre-gl.min.js")) return r.fulfill({ contentType: "text/javascript", body: MAP });
      if (u.hostname.includes("osrm")) { const [a, z] = u.pathname.split("/").pop().split(";").map((p) => p.split(",").map(Number)); w.route = z;
        return reply(r, { routes: [{ geometry: { type: "LineString", coordinates: [a, z] }, legs: [{ steps: [{ name: "Road", distance: 3000, duration: 600, maneuver: { type: "depart", location: a } }, { name: "", distance: 0, duration: 0, maneuver: { type: "arrive", location: z } }] }] }] }); }
      if (u.hostname.includes("postcodes")) return reply(r, { status: 200, result: { postcode: "SW1A 2AA", latitude: 51.5034, longitude: -0.1276, admin_district: ["Westminster"] } });
      return r.abort();
    });
    t.page = ctx.pages()[0] ?? await ctx.newPage(); t.page.on("pageerror", (e) => t.errors.push(e.message)); t.page.on("dialog", (d) => d.accept());
    await t.page.goto(`${site}?look=${look === "new" ? "new" : "old"}&k=${KEY}`);
    if (on) await t.page.locator("#onoff button.on").waitFor();
  };
  t.cut = async () => { try { execFileSync("pkill", ["-9", "-f", dir]); } catch {} await ctx.close().catch(() => {}); };
  t.end = async () => { await ctx.close().catch(() => {}); assert.deepEqual(t.errors, [], "no errors on the page"); rmSync(dir, { recursive: true, force: true }); };
  t.sees = (text, ms) => until(async () => (await t.page.locator("body").innerText()).toLowerCase().includes(text.toLowerCase()), `on screen: ${text}`, ms);
  t.shot = async (name) => SHOTS && t.page.screenshot({ path: join(SHOTS, `${name}.png`) });
  t.kept = () => t.page.evaluate(() => new Promise((ok) => { const r = indexedDB.open("cabdesk-keep"); r.onsuccess = () => { const s = r.result.transaction("now").objectStore("now"), k = s.getAllKeys(), v = s.getAll(); v.onsuccess = () => { r.result.close(); ok(Object.fromEntries(k.result.map((x, i) => [x, v.result[i]]))); }; }; }));
  /** The sat nav from a job's address: the map with the way there first */
  t.go = async (to) => { await t.page.locator(`[data-jobmap][data-to="${to}"]`).first().click(); await t.page.locator('#jobmap [data-jm="go"]').click(); };
  /** Arrived. When the app can't be sure where the cab is (its last position is old), it asks */
  t.arrived = async (q) => { await t.page.locator(q).first().click(); await wait(200); const yes = t.page.locator('dialog.askat [value="yes"]'); if (await yes.count()) await yes.click(); };
  t.nav = () => t.page.locator("#navbot").isVisible();
  return t;
}
const only = process.argv[2];
async function check(name, f, w = world()) { if (only && !new RegExp(only).test(name)) return; const t = tablet(w); try { await f(t, w); await t.end(); console.log(`ok  ${name}`); } catch (e) { await t.shot("failed").catch(() => {}); console.error(`FAILED  ${name}\n${t.errors.join("\n")}`); throw e; } }

await check("a CabDesk job comes back at its step, with the sat nav going to the drop-off", async (t, w) => {
  w.jobs = [job({ on_way_at: soon(), arrived_at: soon(), pob_at: soon() })];
  await t.open(); await t.go("dropoff"); await until(t.nav, "sat nav on"); await wait(400);
  const k = JSON.stringify(await t.kept()); for (const x of ["Pat", "Downing", "Praed", "bell", KEY]) assert(!k.includes(x), `${x} isn't kept on the device`);
  await t.cut(); w.route = null; await t.open();
  await until(t.nav, "sat nav back on"); await until(() => w.route, "a route"); assert.deepEqual(w.route, [-0.1276, 51.5034]); await t.shot("nav-back");
  await t.cut(); w.jobs[0].status = "done"; await t.open(); await wait(5000); assert(!await t.nav(), "the job was finished while it was off: no sat nav");
});

await check("a step tapped with no signal goes when it's back on", async (t, w) => {
  w.jobs = [job({ on_way_at: soon(), arrived_at: soon() })]; await t.open(); w.signal = false;
  await t.page.locator('[data-step="pob"]').click(); await t.sees("You tapped Passenger on board"); await t.shot("tap-saved");
  assert(await t.page.locator('[data-step="done"]').isVisible(), "the next step can be tapped");
  await t.cut(); w.signal = true; assert.deepEqual(w.steps, []); await t.open();
  await until(() => w.steps.length, "the step sent"); assert.deepEqual(w.steps, ["pob"]); assert(w.jobs[0].pob_at);
  await until(async () => !(await t.page.locator("[data-untap]").count()), "the note goes"); await wait(1500); assert.equal(w.steps.length, 1, "once only"); assert.equal((await t.kept()).taps, undefined);
});

await check("an old Arrived isn't sent, and one the office already has isn't sent twice", async (t, w) => {
  w.jobs = [job({ on_way_at: soon() })]; await t.open(); w.signal = false; await t.arrived('[data-step="arrived"]'); await t.sees("You tapped Arrived");
  await t.cut(); w.signal = true; await t.open({ away: 20 * 60000 }); await t.sees("never reached the office"); assert.deepEqual(w.steps, []);
  w.signal = false; await t.arrived('[data-step="arrived"]'); await t.sees("You tapped Arrived"); await t.cut(); w.signal = true; w.jobs[0].arrived_at = soon(); await t.open({ away: 21 * 60000 }); await wait(2000); assert.deepEqual(w.steps, []);
});

await check("a General Dispatcher job comes back at its step, and its taps go in order", async (t, w) => {
  w.gd = gdJob("allocated"); await t.open(); await t.sees("Gail Passenger"); await t.go("pickup"); await until(t.nav, "sat nav on"); await t.page.locator("#navend").click();
  await t.page.locator("#pano").click().catch(() => {}); w.signal = false;
  await t.arrived('[data-lineto="arrived"]'); await t.sees("You tapped Arrived"); await t.page.locator('[data-lineto="on_board"]').click(); await t.sees("You tapped Passenger on board");
  const k = JSON.stringify(await t.kept()); for (const x of ["Gail", "Blue", "Kings", "11111111-"]) assert(!k.includes(x), `${x} isn't kept on the device`);
  await t.cut(); w.signal = true; await t.open(); await until(() => w.gd.status === "on_board", "both steps"); assert.deepEqual(w.gdSteps, ["arrived", "on_board"]); await t.sees("Job done");
  await t.go("dropoff"); await until(t.nav, "sat nav on"); await wait(300); await t.cut(); w.route = null; await t.open(); await until(t.nav, "sat nav back on"); await until(() => w.route, "a route"); assert.deepEqual(w.route, [-0.1238, 51.5308]);
  await t.cut(); w.gd = null; await t.open(); await wait(4000); assert(!await t.nav(), "the job ended while it was off");
});

await check("a passenger off the rank: the trip, where to, and the sat nav", async (t, w) => {
  w.trip = false; await t.open(); await t.page.fill("#srchq", "SW1A 2AA"); await t.page.press("#srchq", "Enter"); await t.page.locator('[data-tp="yes"]').click(); await until(() => w.trip, "the trip"); await wait(400);
  await t.cut(); await t.open(); await until(t.nav, "sat nav back on"); await t.page.locator("#pano").click(); await t.sees("SW1A 2AA, Westminster"); await t.sees("Passenger dropped off");
  await t.cut(); w.trip = false; w.busy = false; await t.open({ away: 60 * 60000 }); await wait(4000); assert(!await t.nav(), "it ended an hour ago"); assert.equal((await t.kept()).trip, undefined);
});

await check("a card payment on the Solo is picked up again, and counted once", async (t, w) => {
  await t.open(); await t.page.locator('[data-t="pay"]').click(); for (const n of "1850") await t.page.locator(`[data-key="${n}"]`).click(); await t.page.locator('[data-take="card"]').click(); await t.sees("tap, insert or swipe"); await wait(300);
  await t.cut(); await t.open(); await t.sees("tap, insert or swipe"); await t.shot("pay-back"); w.charge = "paid"; await t.sees("Paid by card"); await t.cut(); await t.open(); await t.page.locator('[data-t="pay"]').click(); await t.page.locator('[data-pi="today"]').click();
  const tot = await t.page.locator("#paybox .tls").innerText(); assert(tot.includes("£18.50"), tot); assert.equal(await t.page.locator("#paybox .rw").count(), 1);
});

await check("a split fare half paid carries on", async (t) => {
  await t.open(); await t.page.locator('[data-t="pay"]').click(); for (const n of "2000") await t.page.locator(`[data-key="${n}"]`).click(); await t.page.locator('[data-pick="split"]').click(); await t.page.locator('[data-split="2"]').click(); await t.page.locator('[data-take="cash"]').click(); await t.sees("Passenger 2 of 2"); await wait(300);
  await t.cut(); await t.open(); await t.sees("Passenger 2 of 2"); assert.equal(await t.page.locator(".payled output").innerText(), "£10.00");
});

await check("still ON from hours ago: asks first, and shares nothing until they say", async (t, w) => {
  await t.open(); await until(async () => (await t.kept()).seen, "seen", 9000); await t.cut(); w.places = []; w.rings = [];
  await t.open({ away: 5 * 36e5 }); await t.sees("Are you working now?"); await t.shot("still-on"); await wait(2500); assert.deepEqual(w.places, []); assert(w.rings.every((x) => x === false));
  await t.page.locator('[data-still="1"]').click(); await until(() => w.places.length, "position shared again"); assert.equal(await t.page.locator("#still").count(), 0);
  await wait(300); await t.cut(); await t.open({ away: 5 * 36e5 + 60000 }); await wait(1500); assert.equal(await t.page.locator("#still").count(), 0, "off for a minute: not asked");
  await t.cut(); await t.open({ away: 12 * 36e5 }); await t.page.locator('[data-still="0"]').click(); await until(() => w.status === "off today", "OFF");
});

await check("not asked in the middle of a job", async (t, w) => { w.jobs = [job({ on_way_at: soon() })]; await t.open(); await until(async () => (await t.kept()).seen, "seen", 9000); await t.cut(); await t.open({ away: 5 * 36e5 }); await wait(1500); assert.equal(await t.page.locator("#still").count(), 0); await until(() => w.places.length, "position shared"); });

await check("a phone, and the old look: job, sat nav and a payment", async (t, w) => {
  w.jobs = [job({ on_way_at: soon(), arrived_at: soon(), pob_at: soon() })]; await t.open({ width: 390 }); await t.go("dropoff"); await until(t.nav, "sat nav on"); await wait(400); await t.cut(); await t.open({ width: 390 }); await until(t.nav, "sat nav back on");
  await t.page.locator("#navend").click(); await wait(300); await t.cut(); await t.open({ width: 390, look: "old" }); assert(!await t.nav(), "stopped by the driver, so it stays off");
  await t.page.locator('[data-t="jobs"]').click(); await t.page.locator('.cardbox [data-cardpay]').click(); await t.page.fill('[name="amt"]', "18.50"); await t.page.locator("#cpamt .bigbtn").click(); await t.sees("tap, insert or swipe"); await wait(300);
  await t.cut(); await t.open({ width: 390, look: "old" }); await t.sees("tap, insert or swipe"); w.charge = "paid"; await t.sees("Paid by card");
});

await check("a break reminder: the driving counted before the cut, BUSY for the break, and not over an offer", async (t, w) => {
  const put = () => t.page.evaluate(([lat, lng]) => new Promise((ok) => { const n = Date.now(), at = { lat, lng, at: n - 6e5, acc: 20 }; const r = indexedDB.open("cabdesk-keep"); r.onsuccess = () => { const x = r.result.transaction("now", "readwrite");
    x.objectStore("now").put({ drive: 125 * 6e4, worked: 3 * 36e5, seen: n, ev: n - 6e5, still: at, last: { ...at, at: n - 5000 }, off: 0 }, "rest"); x.oncomplete = () => { r.result.close(); ok(); }; }; }), [HERE.latitude, HERE.longitude]);
  await t.open(); await wait(6000); await put(); await t.cut(); await t.open({ width: 390 }); await t.sees("Time to stop for 15 minutes?"); await t.shot("rest-phone");
  await put(); await t.cut(); await t.open(); await t.sees("driven for about 2 hours 5 minutes"); await t.shot("rest-due");
  w.offers = [{ id: "of-1", status: "sent", pickup: "Paddington", dropoff: "Soho", vias: [], pickup_at: soon(), pay_pence: 1500, pax: 1, bags: 0 }]; await until(async () => !(await t.page.locator("#rest").count()), "gone while there's an offer", 30000);
  w.offers = []; await until(() => t.page.locator("#rest").count(), "back when it has gone", 30000);
  await t.page.locator('[data-rest="busy"]').click(); await t.sees("On a break: 15 minutes to go"); assert(w.busy); await t.shot("rest-break"); await t.page.locator('[data-rest="on"]').click(); await until(() => !w.busy, "ON again"); assert.equal(w.status, "available");
  await t.page.locator('[data-t="me"]').click(); await t.page.locator('[data-pi="set"]').click(); await t.shot("rest-set"); await t.page.locator('[data-pdeep="rest"]').click(); await t.sees("Break reminders"); await t.page.locator("#restremind").scrollIntoViewIfNeeded(); await t.shot("rest-me"); await t.page.locator("#restremind").uncheck(); await t.sees("No more break reminders");
});

await check("someone else signs in: nothing of the last driver's is kept", async (t, w) => {
  await t.open(); await until(async () => (await t.kept()).seen, "seen", 9000); await t.page.locator('[data-t="pay"]').click(); await t.page.locator('[data-key="5"]').click(); await until(async () => (await t.kept()).pay, "a fare"); await t.page.goto("about:blank"); await t.page.goto(`${site}?k=another-driver-key-2`); await t.page.locator("#onoff button.on").waitFor(); assert.equal((await t.kept()).pay, undefined);
});
http.close();
