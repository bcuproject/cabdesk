// A new job with the driver app off the screen or closed: the phone's alert (driver-sw.js) keeps sounding until it's answered or gone, and says what it is.
// A real service worker, against stand-ins for CabDesk and General Dispatcher, as in call_alert.mjs.   node supabase/tests/job_alert.mjs [part of a name]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await f()) return; assert.fail(`never happened: ${what}`); };
const id = (n) => `0a0a0a0a-0000-4000-8000-${String(n).padStart(12, "0")}`, LINE = id(900), OFFER = id(901), at = (m) => new Date(Date.now() + m * 6e4).toISOString();
const job = (n, more) => ({ id: id(n), ref: `J${n}`, pickup: "12 Gosford Street", dropoff: "The Station", stops: [], pickup_at: at(1), asap: false, people: 1, bags: 0, price_kind: "fixed", price_pence: 1850, booked_at: at(0), held: false, ...more });

async function phone() {
  const browser = await chromium.launch({ channel: "chromium" }), w = { jobs: [], offer: null, lines: true, asked: [] };
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [], bids: [], inbox: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "", push_key: "x",
    callacab: { on: false }, walkie: { on: false }, lines: { on: false }, dispatch: { on: true, topic: null, inbox: LINE, inbox_why: null, waiting: [], ring: null } });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, permissions: ["notifications"] });
  await ctx.addInitScript(() => { globalThis.notes = []; const was = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (t) { notes.push({ f: this.frequency.value, at: Date.now(), on: this.context.state }); return was.call(this, t); }; });
  await ctx.addInitScript(() => { globalThis.said = []; if (globalThis.speechSynthesis) speechSynthesis.speak = (u) => { if (u.text.trim()) said.push(u.text); setTimeout(() => u.onend?.(), 10); }; });
  await ctx.routeWebSocket(/.*/, (s) => s.close());
  await ctx.route((u) => u.hostname !== "localhost", (r) => {
    const u = new URL(r.request().url()), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, say = (json, status = 200) => r.fulfill({ status, headers, json });
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
    const b = u.pathname.includes("/driver") ? r.request().postDataJSON() ?? {} : null; if (!b) return r.abort(); w.asked.push(b.action);
    if (u.pathname.endsWith("/driver-line")) return b.line === OFFER ? say({ ok: true, offer: { status: w.offer, left: 25, started: true, follow_on: false }, job: job(9, { favourite: w.favourite === true }) }) : say({ ok: true, prices: true, jobs: w.jobs });
    if (b.action === "inbox_get") return w.lines ? say({ lines: [LINE] }) : say({ error: "Unknown action" }, 400);
    if (b.action === "offer_get") return say({ offers: w.offer ? [{ id: OFFER, line: OFFER }] : [] });
    if (b.action === "line_get") return say({ calls: [] });
    return say(home());
  });
  const page = await ctx.newPage(); w.errors = []; page.on("pageerror", (e) => w.errors.push(e.message)); page.setDefaultTimeout(15000);
  await page.goto(`${site}/driver-app.html?look=new&k=${"a".repeat(48)}`); await page.evaluate(() => navigator.serviceWorker.ready.then(() => 0));
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  await sw.evaluate(() => { self.shown = []; const was = ServiceWorkerRegistration.prototype.showNotification;
    ServiceWorkerRegistration.prototype.showNotification = function (title, o) { self.shown.push({ title, tag: o.tag, body: o.body, silent: !!o.silent }); return was.call(this, title, o); }; });
  await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => e.name.endsWith("/driver")));
  await page.evaluate(async (k) => { const url = performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.endsWith("/driver")); await (await caches.open("cabdesk-app")).put("driver-app-key", new Response(JSON.stringify({ url, key: "x", as: { k } }))); }, "a".repeat(48));
  const cdp = await ctx.newCDPSession(page); let reg; cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => { reg = e.registrations[0]?.registrationId ?? reg; }); await cdp.send("ServiceWorker.enable"); await until("the worker is registered", () => reg);
  const shown = () => sw.evaluate(() => self.shown), loud = async () => (await shown()).filter((n) => !n.silent);
  return Object.assign(w, { ctx, page, sw, shown, loud,
    up: () => sw.evaluate(async () => (await self.registration.getNotifications()).map((n) => n.tag)), swipe: () => sw.evaluate(async () => { for (const n of await self.registration.getNotifications()) n.close(); }),
    close: async () => { await page.goto("about:blank"); await until("the app is gone", () => sw.evaluate(async () => !(await self.clients.matchAll({ type: "window", includeUncontrolled: true })).length || !(await self.clients.matchAll({ type: "window", includeUncontrolled: true })).some((c) => c.url.includes("driver-app")))); },
    push: (more = {}) => cdp.send("ServiceWorker.deliverPushMessage", { origin: site, registrationId: reg, data: JSON.stringify({ title: "New job", body: "It's in your inbox. Tap to see it in TaxiDesk.", tag: "inbox", urgent: true, ttl: 80, ...more }) }),
    quiet: async (what) => { const n = (await loud()).length; await wait(6000); assert.equal((await loud()).length, n, what); },
    done: async () => { assert.deepEqual(w.errors, []); await browser.close(); } });
}
const only = process.argv[2], all = [];
const check = (name, f) => all.push(async () => { if (only && !name.includes(only)) return; try { await f(); console.log(`ok  ${name}`); } catch (e) { console.error(`FAILED  ${name}\n`, e.message); process.exitCode = 1; } });

check("needed now: it sounds again and again, says what it is, and stops when another driver has it", async () => {
  const p = await phone(); p.jobs = [job(1)]; await p.close(); await p.push(); await until("it sounds 4 times", async () => (await p.loud()).length >= 4, 20000);
  const last = (await p.shown()).at(-1); assert.equal(last.title, "New job: £18.50"); assert.match(last.body, /Pick up: 12 Gosford Street\nGoing to: The Station\nThe first to take it/); assert.deepEqual(await p.up(), ["inbox"], "one alert, not a pile");
  p.jobs = []; await until("the alert goes", async () => !(await p.up()).length, 6000); await p.quiet("and it's quiet"); await p.done();
});
check("to price: the same, until they've named one. A booking for later, or one held for somebody else, isn't there", async () => {
  const p = await phone(); p.jobs = [job(1, { price_kind: "driver_offers", price_pence: null, estimate_pence: 1200, my: null }), job(2, { pickup_at: at(300) }), job(3, { held: true })]; await p.close(); await p.push();
  await until("it says so", async () => (await p.loud()).some((n) => n.title === "New job: send your quote")); await until("and again", async () => (await p.loud()).length >= 4, 20000);
  p.jobs[0].my = { pence: 1300, left: 600 }; await until("the alert goes", async () => !(await p.up()).length, 6000); await p.quiet("priced"); await p.done();
});
check("swiped away: quiet, and only another job brings it back. Two at once are one alert", async () => {
  const p = await phone(); p.jobs = [job(1)]; await p.close(); await p.push(); await until("it says what it is", async () => (await p.shown()).some((n) => n.title.includes("£"))); await p.swipe(); await p.quiet("swiped away");
  p.jobs.push(job(2)); await p.push(); await until("both", async () => (await p.loud()).some((n) => n.title === "2 new jobs")); p.jobs.push(job(3)); await p.push(); await until("all three", async () => (await p.loud()).some((n) => n.title === "3 new jobs")); assert.deepEqual(await p.up(), ["inbox"]); await p.done();
});
check("the app is in front: no sound from the alert, and it goes. The app says it", async () => {
  const p = await phone(); await p.page.bringToFront(); p.jobs = [job(1)]; await p.push(); await p.page.waitForFunction(() => said.some((t) => /New job/.test(t))); await until("it goes", async () => !(await p.up()).length, 5000); assert.deepEqual(await p.loud(), []); await p.done();
});
check("the page is awake behind something else: a voice says New job until it's gone", async () => {
  const p = await phone(); await p.page.evaluate(() => Object.defineProperty(document, "hidden", { get: () => true })); await p.sw.evaluate(() => Object.defineProperty(WindowClient.prototype, "visibilityState", { get: () => "hidden" }));
  p.jobs = [job(1)]; await p.push(); await p.page.waitForFunction(() => said.filter((t) => t === "New job").length >= 2, null, { timeout: 25000 }); p.jobs = []; await until("the alert goes", async () => !(await p.up()).length, 6000);
  await p.page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.active)); await p.push(); await wait(3000); const n = await p.page.evaluate(() => said.length); await wait(8000); assert.equal(await p.page.evaluate(() => said.length), n, "quiet"); await p.done();
});
check("the voice never starts, as in Chrome on Android off the screen: the app's own notes go on, stop with a swipe, and start with another job", async () => {
  const p = await phone(), chimes = () => p.page.evaluate(() => notes.filter((n) => n.f === 784).length); await p.page.mouse.click(5, 5); await p.page.evaluate(() => { speechSynthesis.speak = () => {}; });
  await p.page.evaluate(() => Object.defineProperty(document, "hidden", { get: () => true })); await p.sw.evaluate(() => Object.defineProperty(WindowClient.prototype, "visibilityState", { get: () => "hidden" }));
  p.jobs = [job(1, { price_kind: "driver_offers", price_pence: null, estimate_pence: 1200, my: null })]; await p.push(); await until("it chimes 4 times", async () => await chimes() >= 8, 25000);
  const at = await p.page.evaluate(() => notes.filter((n) => n.f === 784).map((n) => n.at)); for (let i = 2; i < at.length; i += 2) assert.ok(at[i] - at[i - 2] < 6500 && at[i] - at[i - 2] > 2900, `every few seconds: ${at[i] - at[i - 2]}`);
  assert.ok(await p.page.evaluate(() => notes.filter((n) => n.f === 784).every((n) => n.on === "running")), "it can be heard");
  await wait(500); await p.swipe(); await wait(2000); const n = await chimes(); await wait(7000); assert.equal(await chimes(), n, "swiped away");
  p.jobs.push(job(2)); await p.push(); await until("another one", async () => await chimes() > n, 12000); p.jobs = []; await until("the alert goes", async () => !(await p.up()).length, 6000); await wait(1500); const m = await chimes(); await wait(7000); assert.equal(await chimes(), m, "gone"); await p.done();
});
check("a passenger's call is ringing: the job makes no sound over it", async () => {
  const p = await phone(); p.jobs = [job(1)]; await p.close(); await p.push({ tag: "ring", title: "📞 Your passenger is calling", ttl: 40 }); await until("the call", async () => (await p.up()).includes("ring")); await p.push(); await wait(6000);
  assert.deepEqual((await p.loud()).filter((n) => n.tag === "inbox"), []); await p.sw.evaluate(async () => { for (const n of await self.registration.getNotifications({ tag: "ring" })) n.close(); }); await until("then it sounds", async () => (await p.loud()).some((n) => n.tag === "inbox"), 8000); await p.done();
});
check("an offer to this driver alone sounds until it's gone. A job that's theirs, for half a minute", async () => {
  const p = await phone(); p.offer = "waiting"; await p.close(); await p.push({ tag: "dispatch", title: "New job offer", offer: true, ttl: 40 }); await until("the offer again and again", async () => (await p.loud()).filter((n) => n.title === "New job offer: £18.50").length >= 3, 20000);
  p.offer = "expired"; await until("it goes", async () => !(await p.up()).length, 6000); await p.quiet("gone"); p.offer = null;
  await p.push({ tag: "dispatch", title: "A passenger chose your price", job: true }); await until("theirs", async () => (await p.loud()).filter((n) => n.title === "A passenger chose your price").length >= 3, 15000); await wait(500); await p.swipe(); await p.quiet("seen"); await p.done();
});
check("from a passenger who saved them: the offer says so. The same job in their inbox, kept quiet, isn't alerted there", async () => {
  const p = await phone(); p.offer = "waiting"; p.favourite = true; await p.close(); await p.push({ tag: "dispatch", title: "New job offer", offer: true, ttl: 40 }); await until("the offer", async () => (await p.loud()).some((n) => n.title === "⭐ Your own customer: £18.50"));
  p.offer = "expired"; await until("it goes", async () => !(await p.up()).length, 6000); p.offer = null; p.jobs = [job(9, { favourite: true, quiet: true })]; await p.push(); await until("nothing to tell", async () => !(await p.up()).length, 8000); await p.quiet("silent"); await p.done();
});
check("a sign-in that can't tell what's waiting: it sounds, and not for ever", async () => {
  const p = await phone(); p.lines = false; await p.close(); await p.push(); await until("it sounds", async () => (await p.loud()).length >= 4, 20000); assert.equal((await p.loud()).at(-1).title, "New job"); await wait(26000); await p.quiet("stopped"); await p.done();
});
for (let i = 0; i < all.length; i += 4) await Promise.all(all.slice(i, i + 4).map((f) => f()));
http.close();
