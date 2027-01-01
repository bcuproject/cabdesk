// A driver who is going to be late for a pickup (General Dispatcher's 285): read out, with a popup to keep the job or give it to a closer driver (web/driver-late.js).
// The driver app is real; the servers and the voice are stand-ins. Needs Node 22 and Playwright:
//   node supabase/tests/running_late.mjs      (SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { lateSay, lateWords } from "../../web/driver-late.js";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const browser = await chromium.launch(), LINES = ["11111111-2222-4333-8444-555555555555", "11111111-2222-4333-8444-666666666666"];
const late = (mins, n, passenger = null) => ({ mins, n, passenger, at: "2027-01-10T19:45:00Z" });

assert.equal(lateWords(late(15, 1)), "Running about 15 min late. You should be there about 19:45");
assert.equal(lateSay(late(61, 1, "told")), "Your booking is running late, by about 1 hour 1 minute. Your passenger is being told. If you can't make it, give it to a closer driver.");

async function driver(size, ...jobs) {
  const now = new Date().toISOString(), w = { backs: 0, down: false, ready: false };      // ready: the page is open on the jobs, so what's late can come
  w.jobs = jobs.map((j, i) => ({ ref: `J1${i}`, status: "allocated", pickup: "Paddington Station", pickup_lat: 51.5154, pickup_lng: -0.1756, dropoff: "Kings Cross Station", dropoff_lat: 51.5308, dropoff_lng: -0.1238, stops: [], pickup_at: now, people: 1, bags: 0, price_kind: "meter", price_pence: null, passenger_name: "Gail", notes: "", ...j }));
  const home = () => ({ name: "Sam Test", company: "Test Cabs", status: "available", busy: true, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: true, agreed: true, topic: null, calls: w.jobs.map((_, i) => `line-id-${i}`), trips: true, trip: null } });
  const ctx = await browser.newContext({ viewport: size, geolocation: { latitude: 51.55, longitude: -0.1755 }, permissions: ["geolocation"], serviceWorkers: "block", deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.addInitScript(() => { window.SAID = []; window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
    const s = { speaking: false, pending: false, paused: false, getVoices: () => [{ name: "Test", lang: "en-GB", localService: true, default: true }], addEventListener() {}, removeEventListener() {}, cancel() {}, resume() {}, pause() {}, speak(u) { window.SAID.push(u.text); setTimeout(() => { u.onstart?.({}); setTimeout(() => u.onend?.({}), 3000); }, 10); } };
    Object.defineProperty(window, "speechSynthesis", { value: s, configurable: true }); });
  await ctx.route((u) => u.hostname !== "localhost", (r) => {
    const u = new URL(r.request().url()), say = (json, status = 200) => r.fulfill({ status, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json });
    if (r.request().method() === "OPTIONS") return say({});
    const b = r.request().method() === "POST" ? r.request().postDataJSON() ?? {} : {};
    if (u.pathname.endsWith("/driver")) return say(b.action === "line_get" ? { calls: w.jobs.map((_, i) => ({ id: `line-id-${i}`, line: LINES[i], answered: true, at: now, due: null })) }
      : ["home", "status"].includes(b.action) ? { taxicode: { code: "K7PX", name: "Sam Test", asks: [], joins: [] }, firms: [{ company_id: "0a0a0a0a-0000-4000-8000-000000000001", firm: "Test Cabs", home: home() }] } : {});
    if (u.pathname.endsWith("/driver-line")) {
      const i = LINES.indexOf(b.line); if (b.action === "hand_back") { w.backs++; if (w.down) return say({ ok: false, error: "J10 can't be handed back now" }, 409); w.jobs[i] = null; }
      return say({ ok: true, call: { status: "ended", left: 0, km: 1 }, job: w.jobs[i] && !w.ready ? { ...w.jobs[i], late: undefined } : w.jobs[i] });
    }
    return r.abort();
  });
  const page = await ctx.newPage(), errors = []; page.setDefaultTimeout(12000); page.on("pageerror", (e) => errors.push(e.stack)); await page.clock.install();
  await page.goto(`http://localhost:${http.address().port}/driver-app.html?look=new#t=${"ab".repeat(32)}`); await page.locator('[data-t="offers"]').first().click(); w.ready = true;
  const pop = page.locator("dialog.late"), card = (i = 0) => page.locator(`.linejob[data-line="line-id-${i}"]:visible`), later = async (mins) => { for (let s = 0; s < mins * 60; s += 5) { await page.clock.runFor(5000); await new Promise((ok) => setTimeout(ok, 15)); } };
  const said = async () => (await page.evaluate(() => window.SAID)).filter((t) => /running late/.test(t));
  return { w, page, pop, card, later, said, shot: (n) => SHOTS && page.screenshot({ path: join(SHOTS, `${n}.png`) }), done: async () => { assert.deepEqual(errors, []); await ctx.close(); } };
}
const PHONE = { width: 412, height: 900 }, TABLET = { width: 1024, height: 560 };
let failed = 0; const check = async (name, f) => { try { await f(); console.log(`ok  ${name}`); } catch (e) { failed++; console.error(`FAILED  ${name}\n${e.stack}`); } };

await check("in time: nothing. Late: read out and a popup, once. Keep the job, and it's on the card. Later still: again", async () => {
  const d = await driver(PHONE, {}), { w, pop, card, later } = d; await card().waitFor(); await later(1); assert.equal(await pop.count(), 0);
  w.jobs[0].late = late(15, 1); await later(0.5); await pop.getByText("Running 15 min late").waitFor(); await later(0.2); assert.deepEqual(await d.said(), ["Your booking is running late, by about 15 minutes. If you can't make it, give it to a closer driver."]); await d.shot("1-late-phone");
  await pop.getByText("Keep the job").click(); await pop.waitFor({ state: "detached" }); w.jobs[0].late = late(17, 1); await later(1); assert.equal(await pop.count(), 0); await card().getByText("Running about 17 min late. You should be there about 19:45").waitFor(); assert.equal((await d.said()).length, 1); await d.shot("2-on-the-card");
  w.jobs[0].late = late(28, 2, "ring"); await later(0.5); await pop.getByText("Please call your passenger").waitFor(); await later(0.2); assert.match((await d.said())[1], /28 minutes\. Please call your passenger\./);
  w.jobs[0].late = null; await later(0.5); assert.equal(await pop.count(), 0, "the traffic cleared"); assert.equal(w.backs, 0); await d.done();
});
await check("give it back: it goes, from a small tablet, with nothing to scroll", async () => {
  const d = await driver(TABLET, { late: late(25, 1, "told") }), { w, pop, card } = d; await d.later(0.5); await pop.getByText("Your passenger is being told").waitFor(); await d.shot("3-late-tablet");
  const b = await pop.locator("[data-give]").boundingBox(); assert.ok(b.y + b.height <= TABLET.height, "the buttons are in view"); assert.ok(await pop.evaluate((x) => x.scrollHeight <= x.clientHeight + 1), "no scrolling");
  await pop.getByText("Give it back").click(); await d.page.getByText("You've given the job back").first().waitFor(); assert.equal(w.backs, 1); await d.later(0.5); assert.equal(await card().count(), 0); assert.equal(await pop.count(), 0); await d.done();
});
await check("too late to give it back: it says why, and the job stays", async () => {
  const d = await driver(PHONE, { late: late(12, 1) }); d.w.down = true; await d.later(0.5); await d.pop.getByText("Give it back").click(); await d.page.getByText("J10 can't be handed back now").first().waitFor(); await d.card().waitFor(); await d.done();
});
await check("the next booking, with a passenger on board: no name and no address, said or shown", async () => {
  const d = await driver(PHONE, { status: "on_board" }, { pickup: "9 Secret Street", late: late(20, 1) }); await d.later(0.5); await d.pop.getByText("Job J11").waitFor(); await d.later(0.2);
  assert.ok(!/Secret|Gail/.test(await d.pop.textContent() + (await d.said()).join())); assert.equal((await d.said()).length, 1); await d.pop.getByText("Keep the job").click();
  // Told once on this device, also after a restart
  await d.page.reload(); await d.later(0.6); assert.equal(await d.pop.count(), 0); await d.done();
});
await browser.close(); http.close();
if (failed) process.exit(1);
