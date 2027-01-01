// "Time to set off" and the grey start button of a job booked ahead (web/driver-leave.js). The driver app is real; the servers are stand-ins. Needs Node 22 and Playwright:
//   node supabase/tests/set_off.mjs      (SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { clock, clockDay, opens } from "../../web/driver-leave.js";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" }, MIN = 60000;
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const browser = await chromium.launch(), LINE = "11111111-2222-4333-8444-555555555555", NOW = Date.parse("2027-01-10T18:00:00Z"), inMin = (m) => new Date(NOW + m * MIN).toISOString();

/** line, firm: minutes to the pickup of a linked system's job and of a firm's. aboard: a passenger is in the cab, on a job before it */
async function driver({ line, firm, aboard = false, size = [1180, 620], look = "new" }) {
  const w = { leave: [], api: [], line: line == null ? null : { ref: "J10", status: "allocated", pickup: "1 High Street, Coventry CV1 5RE", pickup_lat: 52.4, pickup_lng: -1.51, dropoff: "Birmingham Airport", stops: [], pickup_at: inMin(line), people: 1, bags: 0, price_kind: "meter", price_pence: null, passenger_name: "Gail", notes: "" } };
  const job = (id, m, more = {}) => ({ id, ref: "B7", status: "allocated", pickup_at: inMin(m), pickup: "22 Park Road, Coventry CV5 6LA", dropoff: "Coventry Station", vias: [], passenger: "Ann", pax: 1, bags: 0, pay_pence: 2500, pickup_lat: 52.41, pickup_lng: -1.52, cabs: 1, cab: 1, on_way_at: null, arrived_at: null, pob_at: null, ...more });
  w.jobs = [...(aboard ? [job("cab-0", -10, { on_way_at: inMin(-30), arrived_at: inMin(-12), pob_at: inMin(-9) })] : []), ...(firm == null ? [] : [job("cab-1", firm)])];
  const home = () => ({ name: "Sam Test", company: "Test Cabs", status: "available", busy: false, jobs: w.jobs, offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "", leave: w.leave,
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: true, agreed: true, topic: null, calls: w.line ? ["line-id-0"] : [], trips: true, trip: null } });
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, geolocation: { latitude: 52.3, longitude: -1.4 }, permissions: ["geolocation"], serviceWorkers: "block", timezoneId: "Europe/London", deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.route((u) => u.hostname !== "localhost", (r) => {
    const u = new URL(r.request().url()), say = (json) => r.fulfill({ headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json });
    if (r.request().method() === "OPTIONS") return say({});
    const b = r.request().method() === "POST" ? r.request().postDataJSON() ?? {} : {};
    if (u.pathname.endsWith("/driver")) {
      if (["step", "line_set"].includes(b.action)) w.api.push(b);
      const due = w.line && Date.parse(w.line.pickup_at) - 45 * MIN;
      return say(b.action === "line_get" ? { calls: w.line ? [{ id: "line-id-0", line: LINE, answered: true, at: inMin(-900), due: new Date(due).toISOString() }] : [] }
        : ["home", "status"].includes(b.action) ? { taxicode: { code: "K7PX", name: "Sam Test", asks: [], joins: [] }, firms: [{ company_id: "0a0a0a0a-0000-4000-8000-000000000001", firm: "Test Cabs", home: home() }] } : b.action === "step" ? home() : {});
    }
    return u.pathname.endsWith("/driver-line") ? say({ ok: true, offer: { status: "accepted" }, job: w.line }) : r.abort();
  });
  const page = await ctx.newPage(), errors = [], asked = []; page.setDefaultTimeout(8000); page.on("pageerror", (e) => errors.push(e.stack)); await page.clock.install({ time: NOW });
  w.yes = false; page.on("dialog", (d) => { asked.push(d.message()); return w.yes ? d.accept() : d.dismiss(); });
  await page.goto(`http://localhost:${http.address().port}/driver-app.html?look=${look}#t=${"ab".repeat(32)}`); await page.locator('[data-t="offers"]').first().waitFor(); if (size[0] < 700) await page.locator('[data-t="offers"]').first().click();   // on a tablet it's open already, and a tap shuts it
  const later = async (mins) => { for (let s = 0; s < mins * 60; s += 15) { await page.clock.runFor(15000); await new Promise((ok) => setTimeout(ok, 20)); } };
  return { w, page, asked, later, start: page.locator("[data-linestart]:visible"), step: page.locator('[data-step="on_way"]:visible'), pop: page.locator("dialog.leave"), shot: (n) => SHOTS && page.screenshot({ path: join(SHOTS, `${n}.png`) }), done: async () => { assert.deepEqual(errors, []); await ctx.close(); } };
}
let failed = 0; const all = [], check = (name, f) => all.push([name, f]), run = async ([name, f]) => { try { await f(); console.log(`ok  ${name}`); } catch (e) { failed++; console.error(`FAILED  ${name}\n${e.stack}`); } };

check("the words and the times", () => {
  assert.equal(clock("2027-01-10T21:00:00Z"), "9.00pm"); assert.equal(clock("2027-07-10T11:05:00Z"), "12.05pm");
  assert.equal(clockDay("2027-01-11T09:00:00Z", NOW), "9.00am tomorrow"); assert.match(clockDay("2027-01-16T09:00:00Z", NOW), /^9\.00am, Sat 16 Jan$/);
  assert.deepEqual([null, 20, 35, 60].map((d) => (Date.parse(inMin(200)) - opens(inMin(200), d)) / MIN), [45, 45, 45, 70]);
});
check("booked for tomorrow: grey, says when, and asks before it starts", async () => {
  const d = await driver({ line: 27 * 60 }); await d.start.waitFor(); assert.equal(await d.start.innerText(), "Start from 8.15pm tomorrow"); await d.shot("1-grey-tablet");
  assert.equal(await d.start.evaluate((b) => getComputedStyle(b).backgroundColor), "rgb(58, 61, 66)", "grey"); await d.start.click(); assert.match(d.asked[0], /for 9\.00pm tomorrow\. Start it now\? You'll be BUSY/); assert.equal(await d.start.count(), 1, "still there after No");
  const n = d.w.api.length; d.w.yes = true; await d.start.click(); await d.start.waitFor({ state: "detached" }); await d.later(0.5); assert(d.w.api.slice(n).some((b) => b.to === "answered" && !b.due), "Busy now"); await d.done();
});
check("a long drive: it opens earlier, by itself", async () => {
  const d = await driver({ line: 90 }); await d.start.waitFor(); assert.equal(await d.start.innerText(), "Start from 6.45pm");
  d.w.leave = [{ id: "line-id-0", drive: 75, told: null, at: null }]; await d.later(1); assert.equal(await d.start.innerText(), "Start from 6.05pm"); await d.later(5);
  assert.equal(await d.start.innerText(), "I'm starting this job"); assert.equal(await d.start.getAttribute("data-early"), null); await d.shot("2-open-tablet"); await d.start.click(); assert.equal(d.asked.length, 0); await d.done();
});
check("a firm's job: On my way is grey too, and sends nothing until they're sure", async () => {
  const d = await driver({ firm: 180, size: [412, 800] }); await d.step.waitFor(); assert.equal(await d.step.innerText(), "Start from 8.15pm"); await d.shot("3-grey-phone"); await d.step.click(); assert.match(d.asked[0], /The passenger is told/);
  assert(!d.w.api.some((b) => b.action === "step")); d.w.yes = true; await d.step.click(); await d.later(0.2); assert(d.w.api.some((b) => b.action === "step" && b.step === "on_way")); await d.done();
});
check("a job for now has its usual button", async () => { const d = await driver({ firm: 10 }); await d.step.waitFor(); assert.equal(await d.step.innerText(), "On my way"); await d.done(); });
for (const [name, size] of [["tablet", [1180, 620]], ["short tablet", [960, 440]], ["phone", [360, 560]]]) check(`time to set off: one popup that fits, on a ${name}`, async () => {
  const d = await driver({ line: 62, size }); await d.start.waitFor(); d.w.leave = [{ id: "line-id-0", drive: 50, told: inMin(62), at: inMin(0) }]; await d.later(1); await d.pop.waitFor(); await d.shot(`4-popup-${name.replace(" ", "-")}`);
  assert.deepEqual(await d.pop.locator("h2, p").allInnerTexts(), ["Time to set off", "Pickup at 7.02pm", "About 50 min drive", "1 High Street, Coventry CV1 5RE"]);
  const fits = await d.pop.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && el.scrollHeight <= el.clientHeight + 1; }); assert(fits, "it scrolls, or is cut off");
  assert.equal(await d.start.innerText(), "I'm starting this job", "open, as they've been told"); await d.pop.locator("[data-see]").click(); await d.later(2); assert.equal(await d.pop.count(), 0, "only once"); await d.page.reload(); await d.later(1); assert.equal(await d.pop.count(), 0, "nor after a restart"); await d.done();
});
check("30 minutes before, near by", async () => { const d = await driver({ firm: 31 }); await d.step.waitFor(); d.w.leave = [{ id: "cab-1", drive: 8, told: inMin(31), at: inMin(0) }]; await d.later(1); await d.pop.getByText(/^Job in 3[01] min$/).waitFor(); await d.pop.getByText("About 8 min drive").waitFor(); await d.pop.locator("[data-ok]").click(); await d.done(); });
check("with a passenger on board: no popup, and no address", async () => {
  const d = await driver({ firm: 31, aboard: true }); await d.page.getByText("Passenger on board").first().waitFor(); d.w.leave = [{ id: "cab-1", drive: 25, told: inMin(31), at: inMin(0) }]; let seen = ""; await d.page.exposeFunction("seen", (t) => { seen += t; });
  await d.page.evaluate(() => new MutationObserver(() => { for (const el of document.querySelectorAll("body *")) if (!el.children.length && /^Next job at/.test(el.textContent)) window.seen(el.textContent); }).observe(document.body, { childList: true, subtree: true, characterData: true }));
  await d.later(1); assert.match(seen, /Next job at 6\.31pm\. About 25 min drive/); assert.equal(await d.pop.count(), 0); await d.done();
});
check("told long ago, with the app closed: no popup now", async () => { const d = await driver({ firm: 40 }); d.w.leave = [{ id: "cab-1", drive: 50, told: inMin(40), at: inMin(-20) }]; await d.later(1); assert.equal(await d.pop.count(), 0); await d.done(); });
await Promise.all([0, 1, 2, 3].map(async () => { while (all.length) await run(all.shift()); }));   // four at a time
await browser.close(); http.close();
if (failed) process.exit(1);
