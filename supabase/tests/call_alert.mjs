// A passenger's call with the driver app off the screen or closed: the phone's alert (driver-sw.js) keeps sounding while it rings, says where the
// pickup is, and has Answer and Decline on it. Real pages and a real service worker, against stand-ins for CabDesk and General Dispatcher. The alerts
// are pushed through the browser's developer tools, and what the worker does with a tap is asked of it directly, as a test can't touch the phone's own list.
//   node supabase/tests/call_alert.mjs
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
const ID = "0a0a0a0a-0000-4000-8000-000000000007", LINE = "0a0a0a0a-0000-4000-8000-000000000008";

/** One driver's phone. round: how the call stands, shared by everyone it rings. */
async function phone(name, round) {
  const browser = await chromium.launch({ channel: "chromium", args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  const w = { name, asked: [], over: false, calls: true, more: {} };
  w.status = () => w.declined ? "declined" : round.won ? (round.won === name ? "answered" : "gone") : round.ended ? "missed" : "ringing";
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "", push_key: "x",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: true, agreed: true, topic: null, calls: [] } });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, geolocation: { latitude: 52.41, longitude: -1.505 }, permissions: ["geolocation", "microphone", "notifications"] });
  await ctx.addInitScript(() => { globalThis.RTCPeerConnection = class extends EventTarget { signalingState = "have-local-offer"; connectionState = "new"; iceGatheringState = "complete"; localDescription = { sdp: "x" }; addTrack() {} close() {} async createOffer() { return {}; } async setLocalDescription() {} async setRemoteDescription() { this.remoteDescription = {}; this.connectionState = "connected"; this.onconnectionstatechange?.(); } }; });
  await ctx.routeWebSocket(/.*/, (s) => s.close());
  await ctx.route((u) => u.hostname !== "localhost", (r) => {
    const u = new URL(r.request().url()), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, say = (json, status = 200) => r.fulfill({ status, headers, json });
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
    const b = u.pathname.includes("/driver") ? r.request().postDataJSON() ?? {} : null; if (!b) return r.abort();
    if (u.pathname.endsWith("/driver-line")) {
      w.asked.push(b.action); assert.equal(b.line, LINE);
      if (b.action === "answer") { if (round.won) return say({ ok: false, error: "Another driver answered first" }, 409); round.won = name; }
      if (b.action === "end") { if (round.won === name) round.won = null, round.ended = true; else w.declined = true; }
      const st = w.status(); return say({ ok: true, call: { status: st, left: 25, km: 0.6, mins: 3, follow_on: false, several: true, place: "David Road, CV1 2BW", lat: 52.408, lng: -1.51, answer: st === "answered" ? "v=0" : null, ...w.more }, job: null });
    }
    if (b.action === "line_get" && w.dead) { w.asked.push("dead"); return r.abort(); }
    if (b.action === "line_get") return say({ calls: w.calls && !w.over ? [{ id: ID, line: LINE, answered: false, at: new Date().toISOString() }] : [] });
    if (b.action === "line_set") { if (b.to === "over") w.over = true; return say({ ok: true }); }
    if (b.action === "ring") return say({ ring: w.ring ?? null });
    if (b.action === "offer_get") return say({ offers: [] });
    return say(home());
  });
  const page = await ctx.newPage(); w.errors = []; page.on("pageerror", (e) => w.errors.push(e.message)); page.setDefaultTimeout(15000);
  await page.goto(`${site}/driver-app.html?look=new&k=${"a".repeat(48)}`); await page.evaluate(() => navigator.serviceWorker.ready.then(() => 0));
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  // Each time it sounds, and with what on it
  await sw.evaluate(() => { self.shown = []; const was = ServiceWorkerRegistration.prototype.showNotification;
    ServiceWorkerRegistration.prototype.showNotification = function (title, o) { self.shown.push({ title, tag: o.tag, body: o.body, silent: !!o.silent, again: !!o.renotify, actions: (o.actions ?? []).map((a) => a.action) }); return was.call(this, title, o); }; });
  // what the app leaves for the worker once alerts are on, which needs a real push service
  await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => e.name.endsWith("/driver")));
  await page.evaluate(async (k) => { const url = performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.endsWith("/driver")); await (await caches.open("cabdesk-app")).put("driver-app-key", new Response(JSON.stringify({ url, key: "x", as: { k } }))); }, "a".repeat(48));
  const cdp = await ctx.newCDPSession(page); let reg; cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => { reg = e.registrations[0]?.registrationId ?? reg; }); await cdp.send("ServiceWorker.enable"); await until("the worker is registered", () => reg);
  const other = await ctx.newPage(); await other.goto(`${site}/build.js`).catch(() => {});   // the app isn't the page in front
  return Object.assign(w, { ctx, page, sw, other,
    close: async () => { await page.goto("about:blank"); await until("the app is gone", () => sw.evaluate(async () => !(await self.clients.matchAll({ type: "window", includeUncontrolled: true })).some((c) => c.url.includes("driver-app")))); },
    push: (more = {}) => cdp.send("ServiceWorker.deliverPushMessage", { origin: site, registrationId: reg, data: JSON.stringify({ title: "📞 A passenger is calling you", body: "Tap to answer in TaxiDesk.", tag: "ring", urgent: true, ttl: 25, ...more }) }),
    shown: () => sw.evaluate(() => self.shown), up: () => sw.evaluate(async () => (await self.registration.getNotifications()).map((n) => n.tag)),
    /** As the phone does when a button on the alert is tapped. Only a real tap may open a window, so that part is noted instead. */
    tap: (action) => sw.evaluate(async (action) => { const [n] = await self.registration.getNotifications({ tag: "ring" }), all = []; self.opened = null; self.clients.openWindow = async (u) => { self.opened = u; }; WindowClient.prototype.focus = async function () { self.opened = "the open app"; };
      const e = new NotificationEvent("notificationclick", { notification: n, action }); e.waitUntil = (p) => all.push(p); self.dispatchEvent(e); await Promise.all(all); return self.opened; }, action),
    done: async () => { assert.deepEqual(w.errors, []); await browser.close(); } });
}
const only = process.argv[2];
const check = async (name, f) => { if (only && !name.includes(only)) return; try { await f(); console.log(`ok  ${name}`); } catch (e) { console.error(`FAILED  ${name}`); throw e; } };

for (const f of [
  () => check("app closed: it sounds again and again, says where, and Answer opens the app and answers", async () => {
    const round = {}, p = await phone("Ann", round); await p.close(); await p.push();
    await until("it sounds at least 4 times", async () => (await p.shown()).filter((n) => !n.silent && n.again).length >= 4);
    const all = await p.shown(), last = all.at(-1); assert.equal(last.body, "Pick up: David Road, CV1 2BW\n3 min away\nThe first driver to answer gets it."); assert.deepEqual(last.actions, ["answer", "decline"]);
    assert.deepEqual(await p.up(), ["ring"], "one alert, not a pile");
    const url = await p.tap("answer"); assert.equal(url, `driver-app.html?answer=${ID}`); const n = (await p.shown()).length;
    await p.page.goto(`${site}/${url}`); await p.page.getByText("Talking").waitFor(); assert.equal(round.won, "Ann"); assert.ok(!p.page.url().includes("answer="), "a reload doesn't answer again");
    await wait(5000); assert.equal((await p.shown()).length, n, "quiet once it's answered"); await p.done();
  }),
  () => check("three drivers at once: one answers, and the other two phones stop", async () => {
    const round = {}, all = await Promise.all(["Ann", "Bob", "Cat"].map((n) => phone(n, round))); await Promise.all(all.map((p) => p.close())); await Promise.all(all.map((p) => p.push()));
    for (const p of all) await until("every phone sounds", async () => (await p.shown()).filter((n) => !n.silent).length >= 3);
    const url = await all[1].tap("answer"); await all[1].page.goto(`${site}/${url}`); await all[1].page.getByText("Talking").waitFor(); assert.equal(round.won, "Bob");
    for (const p of [all[0], all[2]]) { await until("the alert goes", async () => !(await p.up()).length, 5000); const n = (await p.shown()).length; await wait(5000); assert.equal((await p.shown()).length, n, "and stays quiet, with nothing about a missed call"); }
    await Promise.all(all.map((p) => p.done()));
  }),
  () => check("two tap Answer at the same moment: one gets it, and the other is told", async () => {
    const round = {}, p = await phone("Ann", round); await p.close(); await p.push(); await until("it says where", async () => (await p.shown()).some((n) => n.actions.length)); const url = await p.tap("answer"); round.won = "Bob";
    await p.page.goto(`${site}/${url}`); await p.page.getByText("Another driver answered first").waitFor(); await p.done();
  }),
  () => check("app open behind something else: Answer goes to it", async () => {
    const round = {}, p = await phone("Ann", round); await p.page.evaluate(() => Object.defineProperty(document, "hidden", { get: () => true })); await p.sw.evaluate(() => Object.defineProperty(WindowClient.prototype, "visibilityState", { get: () => "hidden" }));
    await p.push(); await until("it says where", async () => (await p.shown()).some((n) => n.actions.length)); assert.equal(await p.tap("answer"), "the open app"); await p.page.getByText("Talking").waitFor(); assert.equal(round.won, "Ann"); await p.done();
  }),
  () => check("the alert itself is tapped, with the app behind something else: the ringing screen comes up, not the job offers", async () => {
    for (const calls of [true, false]) {   // false: the passenger of a job they have
      const p = await phone("Ann", {}); p.calls = calls; await p.page.evaluate(() => { Object.defineProperty(document, "hidden", { get: () => true }); globalThis.told = []; navigator.serviceWorker.addEventListener("message", (e) => told.push(e.data)); });
      await p.sw.evaluate(() => Object.defineProperty(WindowClient.prototype, "visibilityState", { get: () => "hidden" }));
      await p.push(); await until("the alert", async () => (await p.up()).includes("ring")); await p.page.evaluate(() => { told.length = 0; });
      if (!calls) p.ring = { id: "0b0b0b0b-0000-4000-8000-000000000001", job: true, ref: "T100", left: 40 };
      assert.equal(await p.tap(""), "the open app"); await p.page.locator(calls ? "#lines" : "#rings").getByText("Answer", { exact: true }).waitFor();
      assert.ok(!(await p.page.evaluate(() => told)).includes("show offers")); await p.done();
    }
  }),
  () => check("Decline: only this driver, without opening the app. The passenger hears nothing from it", async () => {
    const round = {}, p = await phone("Ann", round); await p.close(); await p.push(); await until("it says where", async () => (await p.shown()).some((n) => n.actions.length));
    assert.equal(await p.tap("decline"), null); assert.ok(p.asked.includes("end")); assert.ok(p.declined && !round.won && !round.ended); await wait(3000); assert.deepEqual(await p.up(), []); await p.done();
  }),
  () => check("no signal as the phone wakes: it rings on, and says where once there is some", async () => {
    const p = await phone("Ann", {}); p.dead = true; await p.close(); await p.push(); await until("it sounds again without knowing who", async () => (await p.shown()).filter((n) => !n.silent && !n.actions.length).length >= 2);
    p.dead = false; await until("it says where", async () => (await p.shown()).some((n) => n.actions.length)); assert.deepEqual(await p.up(), ["ring"]); await p.done();
  }),
  () => check("nobody answers: it stops, and leaves one quiet note", async () => {
    const round = {}, p = await phone("Ann", round); await p.close(); await p.push(); await until("it says where", async () => (await p.shown()).some((n) => n.actions.length)); round.ended = true;
    await until("the note", async () => (await p.up()).join() === "missed", 5000); assert.ok((await p.shown()).at(-1).silent); await p.done();
  }),
  () => check("a follow-on call says nothing about who or where: a passenger may see it", async () => {
    const p = await phone("Ann", {}); p.more = { follow_on: true }; await p.close(); await p.push(); await until("the buttons", async () => (await p.shown()).some((n) => n.actions.length));
    assert.ok(!JSON.stringify(await p.shown()).includes("David Road")); await p.done();
  }),
  () => check("the passenger of the trip they're on calls back: an existing customer, and nothing about a new job", async () => {
    const p = await phone("Ann", {}); p.more = { several: false, place: null, back: { ref: "T9", status: "allocated", pickup: "David Road, CV1 2BW", name: null } }; await p.close(); await p.push({ title: "📞 Existing customer calling back" });
    await until("the buttons", async () => (await p.shown()).some((n) => n.actions.length)); const n = (await p.shown()).at(-1);
    assert.equal(n.title, "📞 Existing customer calling back"); assert.equal(n.body, "You have their trip already: job T9."); assert.deepEqual(n.actions, ["answer", "decline"]); await p.done();
  }),
  () => check("the app is open, and where they are isn't known: no distance, and it appears once they share it", async () => {
    const p = await phone("Ann", {}); p.more = { place: null, lat: null, lng: null, km: null, mins: null }; await p.page.bringToFront(); await p.push(); await p.page.getByText("Not known. Ask them.").waitFor();
    assert.equal(await p.page.getByText(/ away/).count(), 0); if (process.env.SHOTS) await p.page.screenshot({ path: `${process.env.SHOTS}/app-unknown.png` });
    p.more = { km: null, mins: 4, place: "David Road, CV1 2BW (shared 7:16 pm)" }; await p.page.locator(".adk", { hasText: "shared 7:16 pm" }).waitFor(); await p.page.getByText(/4 min.* away/).first().waitFor(); if (process.env.SHOTS) await p.page.screenshot({ path: `${process.env.SHOTS}/app-shared.png` }); await p.done();
  }),
  () => check("the passenger of a job they have, ringing: the alert as it was sent", async () => {
    const p = await phone("Ann", {}); p.calls = false; await p.close(); await p.push({ title: "📞 Your passenger is calling" }); await wait(5000);
    assert.deepEqual((await p.shown()).map((n) => n.title), ["📞 Your passenger is calling"]);
    assert.equal(await p.tap(""), "driver-app.html", "a tap opens the app, which rings"); await p.done();
  }),
]) await f();
http.close();
