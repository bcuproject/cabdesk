// A passenger off the street scans the driver's QR code (104): what the code opens, the TaxiCode beside it, and the job that comes when they type where
// they're going, on the meter or at the driver's price. The driver app is real; the servers and the voice are stand-ins. Needs Node 22 and Playwright:
//   node supabase/tests/street_qr.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, what, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await f()) return; assert.fail(`never happened: ${what}`); };
const gdJob = (status, ref = "J12") => ({ ref, status, pickup: "Paddington Station", pickup_lat: 51.5154, pickup_lng: -0.1756, dropoff: "Kings Cross Station", dropoff_lat: 51.5308, dropoff_lng: -0.1238, stops: [], pickup_at: new Date().toISOString(), people: 1, bags: 0,
  price_kind: "fixed", price_pence: 1400, passenger_name: "Gail Passenger", notes: "" });

async function driver({ status = null, width = 1180 } = {}) {
  const w = { gd: status && gdJob(status), id: "line-id-1", link: null, made: 0, ends: 0, msgs: [], said: [], polls: [] };
  const home = () => ({ name: "Sam Test", company: "Test Cabs", status: "available", busy: !!w.gd, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: true, topic: null, waiting: w.offer ? [w.offer.id] : [] }, lines: { on: true, agreed: true, topic: null, calls: w.gd ? [w.id] : [], trips: true, trip: null } });
  const everyone = () => ({ taxicode: { code: "K7PX", name: "Sam Test", asks: [], joins: [] }, firms: [{ company_id: "0a0a0a0a-0000-4000-8000-000000000001", firm: "Test Cabs", home: home() }] });
  // General Dispatcher's side of one street job (its street_qr.sql has the rules): waiting, priced, then the driver's
  w.street = () => { w.offer = { id: "offer-1", state: "waiting", pence: null }; w.asked = []; };
  const line = (b) => {
    w.asked.push(b); const o = w.offer;
    if (o?.state === "waiting" && b.action === "accept") { o.state = b.pence ? "priced" : "accepted"; o.pence = b.pence ?? null; } else if (o && b.action === "decline") o.state = "declined";
    const mine = o?.state === "accepted"; if (mine && !w.gd) w.gd = { ...gdJob("arrived"), street: true, price_kind: o.pence ? "fixed" : "meter", price_pence: o.pence, passenger_name: "Street passenger" };
    if (b.action === "step" && w.gd) w.gd.status = b.to;
    return { ok: true, offer: { status: o.state, left: 110, km: 0, follow_on: false, started: true, ...(o.state === "priced" && { pence: o.pence }) }, job: mine ? w.gd : ["waiting", "priced"].includes(o.state) ? { ...gdJob("offered"), street: true, asap: true, price_kind: "meter", price_pence: null, passenger_name: undefined } : null };
  };
  const cabdesk = (b) => ({
    home: everyone, status: everyone, offer_get: () => ({ offers: w.offer && !w.offer.over ? [{ id: w.offer.id, line: "21111111-2222-4333-8444-555555555555", firm: "Test Cabs" }] : [] }), line_set: () => { if (b.to === "over" && w.offer) w.offer.over = true; return { ok: true }; },
    line_get: () => ({ calls: w.gd && !w.offer ? [{ id: w.id, line: "11111111-2222-4333-8444-555555555555", answered: true, at: new Date().toISOString(), due: null }] : [] }),
    pax_link: () => { w.link ??= { token: `token-number-${++w.made}-abcdefghijkl`, pax_lang: null }; return w.link; },
    pax_poll: () => { w.polls.push(b); return w.link ? { msgs: w.msgs.filter((m) => m.id > b.since), pax_lang: w.link.pax_lang, token: w.link.token } : { msgs: [], pax_lang: null, token: null }; },
    pax_end: () => { w.ends++; w.link = null; w.msgs = []; return { ok: true }; },
    pax_say: () => { w.said.push(b); return { ok: !!w.link?.pax_lang }; },
    translate: () => { w.asked = b; return { heard: "Yes, no problem", heard_lang: "en-GB", text: "Oui, pas de problème", lang: b.to }; },
  }[b.action]?.() ?? {});
  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, geolocation: { latitude: 51.5154, longitude: -0.1755 }, permissions: ["geolocation", "microphone"], serviceWorkers: "block", deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.addInitScript(() => { globalThis.spoke = []; speechSynthesis.speak = (u) => { if (u.text.trim()) spoke.push([u.text, u.lang]); setTimeout(() => u.onend?.(), 80); }; });
  await ctx.route((u) => u.hostname !== "localhost", async (r) => {
    const u = new URL(r.request().url()), say = (json, status = 200) => r.fulfill({ status, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json });
    if (r.request().method() === "OPTIONS") return say({});
    const b = r.request().method() === "POST" ? r.request().postDataJSON() ?? {} : {};
    if (u.pathname.endsWith("/driver")) return say(cabdesk(b));
    if (u.pathname.endsWith("/driver-line")) return w.offer ? say(line(b)) : w.gd ? say({ ok: true, call: { status: "ended", left: 0, km: 1 }, job: w.gd }) : say({ ok: false }, 404);
    return r.abort();
  });
  const page = await ctx.newPage(), errors = []; page.setDefaultTimeout(12000); page.on("pageerror", (e) => { errors.push(e.message); console.error(e.stack); }); page.on("dialog", (d) => d.accept());
  await page.goto(`http://localhost:${http.address().port}/driver-app.html?look=new#t=${"ab".repeat(32)}`); await page.locator("#onoff button.on").waitFor();
  const words = () => page.evaluate(() => spoke.map((x) => x[0]));
  return { w, page, words, shot: (n) => SHOTS && page.screenshot({ path: join(SHOTS, `${n}.png`) }), done: async () => { await browser.close(); assert.deepEqual(errors, [], "no errors on the page"); } };
}
const failed = [];
const check = async (name, f) => { try { await f(); console.log(`ok  ${name}`); } catch (e) { failed.push(name); console.error(`FAILED  ${name}\n${e.stack}`); } };


const offer = async (d) => { await d.page.locator("[data-dprice]:visible").first().waitFor({ timeout: 25000 }); };
await Promise.all([
  check("the QR code opens the passenger app, with the TaxiCode under it", async () => {
    const d = await driver({ width: 390 }), { w, page } = d;
    await page.evaluate(async () => { const m = await import("./driver-passenger.js"); globalThis.link = m.qrLink("token-number-1-abcdefghijkl"); });
    assert.equal(await page.evaluate(() => link), "https://general-dispatcher.sweetspot-till.workers.dev/ride.html#talk=token-number-1-abcdefghijkl");
    await page.locator("#passb").evaluate((b) => b.click()); await page.locator("#passqr svg").waitFor(); assert.match(await page.locator("#passqr .tc").innerText(), /TaxiCode\s+K7PX/); await d.shot("street-qr"); assert.equal(w.made, 1); await d.done();
  }),
  check("on the meter: one tap, and the passenger stays linked", async () => {
    const d = await driver({ width: 390 }), { w, page } = d;
    await page.locator("#passb").evaluate((b) => b.click()); await page.locator("#passqr svg").waitFor(); w.link.pax_lang = "fr"; await page.locator("#passqr").waitFor({ state: "hidden" }); const token = w.link.token, ends = w.ends;
    w.street(); await offer(d); await page.getByText("Passenger at your cab").first().waitFor(); await page.getByText("Kings Cross Station").first().waitFor(); await d.shot("street-offer");
    await until(async () => (await d.words()).some((t) => /passenger at your cab. Going to: Kings Cross/.test(t)), "read out");
    await page.locator("[data-dyes]:visible").first().click(); await page.getByText("Passenger on board").first().waitFor(); assert.equal(w.asked.find((b) => b.action === "accept").pence, undefined); await d.shot("street-job");
    await wait(4500); assert.equal(w.link?.token, token, "the same link"); assert.equal(w.ends, ends, "never ended"); await d.done();
  }),
  check("a price, which the passenger accepts", async () => {
    const d = await driver(), { w, page } = d; w.street(); await offer(d); await page.locator("[data-dprice]:visible").first().click();
    await page.keyboard.type("0.5"); await page.getByText("£1 to £9,999").waitFor(); assert.equal(await page.locator("#keypad .kpg").isDisabled(), true); await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace");
    for (const k of ["1", "2", ".", "5", "0"]) await page.locator(`#keypad [data-kp="${k}"]`).click(); await d.shot("street-price"); await page.locator("#keypad .kpg", { hasText: "Send £12.50" }).click(); await page.getByText("Waiting for them to accept").first().waitFor(); assert.equal(w.asked.find((b) => b.action === "accept").pence, 1250); await d.shot("street-waiting");
    await wait(3000); assert.equal(await page.getByText("Waiting for them to accept").first().isVisible(), true); w.offer.state = "accepted"; await page.getByText("Passenger on board").first().waitFor(); await d.done();
  }),
  check("they don't take the price, and one taken back", async () => {
    const d = await driver(), { w, page } = d; w.street(); await offer(d); const send = async () => { await page.locator("[data-dprice]:visible").first().click(); await page.keyboard.type("20"); await page.locator("#keypad .kpg").click(); await page.getByText("Waiting for them to accept").first().waitFor(); };
    await send(); w.offer.state = "gone"; await page.getByText("didn't take your price").waitFor(); await page.getByText("Waiting for them to accept").first().waitFor({ state: "detached" }); await d.done();
    const e = await driver(); e.w.street(); await offer(e); await e.page.locator("[data-dprice]:visible").first().click(); await e.page.keyboard.type("20"); await e.page.locator("#keypad .kpg").click();
    await e.page.getByText("Take it back").first().click(); await until(() => e.w.asked.some((b) => b.action === "decline"), "told"); await e.done();
  }),
]);
http.close(); if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
