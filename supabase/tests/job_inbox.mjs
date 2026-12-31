// The job inbox in the driver app (098, web/driver-inbox.js), in a browser against stand-ins for the driver function and General Dispatcher.
// The rules themselves are in job_inbox.sql, and in General Dispatcher's own tests. Needs Node 22 and Playwright with its Chromium:
//   node supabase/tests/job_inbox.mjs [part of a name]       (SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS;
const TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, browser = await chromium.launch();
const noon = new Date(new Date().setHours(36, 0, 0, 0)).toISOString();   // tomorrow, whatever the time is now
const at = (h) => new Date(Date.now() + h * 36e5).toISOString(), id = (n) => `0a0a0a0a-0000-4000-8000-${String(n).padStart(12, "0")}`, LINE = id(900), GIVEN = id(901);

function world() {
  const gd = (n, more) => ({ id: id(n), ref: `J${n}`, pickup: "12 Gosford Street", pickup_lat: 51.51, pickup_lng: -0.12, dropoff: "St Pancras Station", stops: [], pickup_at: at(0.3), asap: false, people: 2, bags: 1, price_kind: "fixed", price_pence: 1850, language: null, booked_at: at(-1), held: false, ...more });
  const w = { calls: [], gdCalls: [], status: "off today", busy: false, why: null, offers: [], jobs: [], office: [], given: null, first: false, noInbox: false, down: false,
    gd: [gd(11), gd(12, { pickup: "The Savoy, Strand", dropoff: "Heathrow Terminal 5", pickup_at: noon, people: 3, bags: 4, price_pence: 6500 })], make: gd };
  const home = () => ({ name: "Ann Driver", company: "Sweet Spot Cabs", status: w.status, busy: w.busy, first_accept: w.first, jobs: w.jobs, offers: w.offers, bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "", ...(w.noInbox ? {} : { inbox: w.office }),
    callacab: { on: false }, walkie: { on: false }, lines: { on: false }, dispatch: w.noInbox ? { on: false } : { on: true, topic: null, inbox: LINE, inbox_why: w.why, waiting: w.given && !w.got ? [GIVEN] : [], ring: null } });
  const everyone = () => ({ taxicode: { code: "AAAA", name: "Ann Driver", asks: [], joins: [] }, firms: [{ company_id: id(1), firm: "Sweet Spot Cabs", home: home() }] });
  w.answer = (b) => {
    w.calls.push(b); const o = w.office.find((j) => j.id === b.cab);
    if (b.action === "status") { w.status = b.on ? "available" : "off today"; w.busy = !!b.busy; }
    if (["home", "status"].includes(b.action)) return everyone();
    if (b.action === "inbox_no") { w.office = w.office.filter((j) => j !== o); return { result: "declined", home: home() }; }
    if (b.action === "inbox_take") { w.office = w.office.filter((j) => j !== o); if (w.gone) return { result: "gone", home: home() };
      if (w.first) w.jobs = [{ ...o, status: "allocated", passenger: "Pat" }]; else w.offers = [{ ...o, id: id(77), status: "interested", bid_pence: o.pay_pence, expires_at: at(1) }]; return { result: w.first ? "accepted" : "interested", home: home() }; }
    if (b.action === "counter") { Object.assign(w.offers[0], { status: "interested", bid_pence: b.pence, note: b.note }); return { result: "interested", home: home() }; }
    if (b.action === "offer_get") return { offers: w.given ? [{ id: GIVEN, line: id(902), firm: "Sweet Spot Cabs" }] : [] };
    if (b.action === "line_get") return { calls: [] };
    if (b.action === "tools") return { tools: { sticker: "MAWZBDTG", sticker_url: "https://example.com/cab.html#MAWZBDTG", remind_mins: [60], doc_alerts: true, docs: {}, cab: { name: "Ann Driver" }, langs: ["fr", "es"], own: [], fans: [], ratings: { stars: 4.9, count: 12, recent: [] }, log: { year: 2026, from: "2026-04-06", to: "2027-04-05", fares_pence: 0, tips_pence: 0, costs_pence: 0, miles: 0, jobs: 0, days: 0, today: { fares_pence: 14200, tips_pence: 500, jobs: 4 }, week: { fares_pence: 81000, tips_pence: 2100, jobs: 21 }, month: { fares_pence: 310000, tips_pence: 9000, jobs: 80 } }, invite: { url: "https://example.com/i", invited: [], earned: 0, given: 0 }, profile: {}, going: null, mates: [], cover_auto: true, receipts: [], invoices: [], accounts: [] } };
    return { ok: true };
  };
  w.dispatcher = (b) => {   // General Dispatcher's driver-line
    w.gdCalls.push(b); if (w.down) return [503, {}];
    if (b.line === id(902)) return [200, { ok: true, offer: { status: "accepted", left: 0, started: true }, job: { ...w.given, status: "allocated", passenger_name: "Pat" } }];
    assert.equal(b.line, LINE); const j = w.gd.find((q) => q.id === b.job);
    if (b.action === "inbox_take") { if (!j || w.gone) { w.gd = w.gd.filter((q) => q !== j); return [409, { ok: false, error: "Sorry, that job has gone" }]; } w.gd = w.gd.filter((q) => q !== j); setTimeout(() => (w.given = j), w.slow ?? 500); }
    if (b.action === "inbox_price") { if (w.gone) { w.gd = w.gd.filter((q) => q !== j); return [409, { ok: false, error: "Sorry, that job has gone" }]; } j.my = { pence: b.pence, left: 600 }; }
    if (b.action === "inbox_unprice") j.my = null;
    if (b.action === "inbox_fare") { if (w.lost-- > 0) return [503, {}]; if (w.agreed) { w.fares = []; return [409, { ok: false, error: "Your passenger has agreed the fare already" }]; } Object.assign(w.fares.find((f) => f.job_id === b.job), { pence: b.pence, people: b.people, agreed: null }); }
    if (b.action === "inbox_passes") return [200, { ok: true, passes: w.passes }];
    if (b.action === "inbox_points") return [200, { ok: true, points: w.points }];
    if (b.action === "inbox_no") w.gd = w.gd.filter((q) => q !== j);
    if (b.action === "inbox_wants") { if (w.refuse) return [500, {}]; w.wants = { skips: b.skips, trips: b.trips, long_miles: b.long_miles }; }
    return [200, { ok: true, jobs: w.gd.filter((q) => !w.wants?.skips || (q.pay ?? "cash") !== w.wants.skips), ...(w.prices ? { prices: true } : {}), ...(w.wants ? { wants: w.wants } : {}), ...(w.fares?.length ? { fares: w.fares } : {}), ...(w.passes ? { pass: true } : {}), ...(w.points ? { points: true } : {}), ...(w.says ? { says: w.says } : {}) }];
  };
  w.last = (a) => [...w.calls, ...w.gdCalls].findLast((c) => c.action === a);
  return w;
}
const office = (n, more) => ({ id: id(n), ref: `CD${n}`, pickup: "Claridge's, Brook Street", dropoff: "London City Airport", vias: [], pickup_at: at(50), pax: 1, bags: 1, pay_pence: 4200, cab: 1, cabs: 1, vip: false, flight: "BA2491", ...more });

const only = process.argv[2];
async function check(name, f, { look = "new", width = 412, height = 900, setup } = {}) {
  if (only && !name.includes(only)) return;
  const w = world(), errors = []; setup?.(w);
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block" }), page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.addInitScript(() => { globalThis.sounds = 0; const p = AudioContext.prototype.createOscillator; AudioContext.prototype.createOscillator = function () { globalThis.sounds++; return p.call(this); }; globalThis.said = []; if (globalThis.speechSynthesis) speechSynthesis.speak = (u) => { if (u.text.trim()) said.push(u.text); setTimeout(() => u.onend?.(), 10); }; });
  await ctx.route((u) => u.hostname !== "localhost", async (r) => { const u = new URL(r.request().url()), h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    if (u.pathname.endsWith("/driver-line")) { const [status, json] = w.dispatcher(r.request().postDataJSON()); return r.fulfill({ status, headers: h, json }); }
    return u.pathname.endsWith("/driver") ? r.fulfill({ headers: h, json: w.answer(r.request().postDataJSON() ?? {}) }) : r.abort(); });
  await page.goto(`${site}/driver-app.html?look=${look}#t=${"a".repeat(64)}`);
  await page.locator('[data-t="offers"]').waitFor(); if (width < 700) await page.locator('[data-t="offers"]').click();   // on a tablet that would close the panel
  const sees = (t) => page.getByText(t).first().waitFor({ timeout: 8000 }), gone = (t) => page.getByText(t).first().waitFor({ state: "detached", timeout: 8000 });
  const shot = async (n) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: join(SHOTS, `${n}.png`) }); } };
  const card = (t) => page.locator("[data-inbox]", { hasText: t }), quiet = async () => assert.deepEqual(await page.evaluate(() => [sounds, said]), [0, []], "not a sound");
  try { await f({ w, page, sees, gone, shot, card, quiet }); assert.deepEqual(errors, []); assert.ok(!(await page.content()).includes(LINE), "the line is never in the page"); console.log(`ok  ${name}`); }
  catch (e) { await page.screenshot({ path: `/tmp/failed-${name.slice(0, 12).replace(/\W/g, "-")}.png` }).catch(() => {}); console.error(`FAILED  ${name}`, errors, e.message); process.exitCode = 1; } finally { await ctx.close(); }
}
// the keypad: types a price as a driver would. The phone's own keyboard has nothing to open for
const pad = (page) => page.locator("#keypad"), type = async (page, box, text) => { await box.click(); for (const k of text) await pad(page).locator(`[data-kp="${k}"]`).click(); assert.equal(await page.evaluate(() => !!document.activeElement?.matches("input, textarea")), false, "no phone keyboard"); };
const all = [];

all.push(() => check("OFF: jobs for now and for later wait, without a sound", async ({ w, page, sees, shot, card, quiet }) => {
  await sees("3 jobs nobody has taken yet"); await sees("12 Gosford Street"); await sees("Tomorrow"); await sees("London City Airport"); await sees("nothing disturbs you"); await shot("phone-off");
  assert.equal(await page.locator("[data-inbox]").count(), 3); assert.equal(await page.locator("#no").innerText(), "3"); assert.match(await card("Savoy").innerText(), /£65/);
  w.gd.push(w.make(13, { pickup: "Harley Street" })); await card("Harley Street").waitFor({ timeout: 25000 }); await quiet();
}, { setup: (w) => { w.office = [office(21)]; } }));

all.push(() => check("another driver takes one: it goes by itself", async ({ w, card, quiet, page }) => {
  await card("Gosford").waitFor(); w.gd = w.gd.slice(1); await card("Gosford").waitFor({ state: "detached", timeout: 25000 }); assert.equal(await page.locator("[data-inbox]").count(), 1); await quiet();
}));

all.push(() => check("taking a job for now: BUSY, and it opens as theirs", async ({ w, page, sees, shot, card, quiet }) => {
  await card("Gosford").locator("[data-ibtake]").click(); await sees("J11 is yours"); await sees("You're BUSY while you do it"); assert.deepEqual([w.last("status").on, w.last("status").busy], [true, true]); assert.equal(w.last("inbox_take").job, id(11));
  await sees("Go to the pickup"); assert.equal(await card("Gosford").count(), 0); await page.getByText("J11 is yours").waitFor({ state: "detached" }); await shot("phone-taken"); await quiet();
}));

all.push(() => check("taking one for later: they stay OFF", async ({ w, page, sees, card }) => {
  await card("Savoy").locator("[data-ibtake]").click(); await sees("J12 is yours"); await page.getByText("J12 is yours").waitFor({ state: "detached" }); assert.equal(w.last("status"), undefined); assert.equal(w.status, "off today"); await card("Gosford").waitFor();
}));

all.push(() => check("too late, not for me, and one that's being offered to somebody else", async ({ w, page, sees, card }) => {
  await sees("Another driver is being asked first"); assert.equal(await card("Savoy").locator("[data-ibtake]").isDisabled(), true);
  await card("Savoy").locator("[data-ibno]").click(); await card("Savoy").waitFor({ state: "detached" }); assert.equal(w.last("inbox_no").job, id(12));
  w.gone = true; await card("Gosford").locator("[data-ibtake]").click(); await sees("Sorry, that job has gone"); await card("Gosford").waitFor({ state: "detached" }); await sees("Your inbox is empty");
}, { setup: (w) => { w.gd[1].held = true; } }));

all.push(() => check("the office's own jobs: the office picks, or the first gets it", async ({ w, page, sees, card, quiet }) => {
  await card("Claridge").getByText("I can do it").click(); await sees("You said yes at £42"); assert.equal(w.last("inbox_take").cab, id(21)); assert.equal(w.last("inbox_take").firm, id(1)); assert.equal(await card("Claridge").count(), 0);
  w.first = true; w.offers = []; w.office = [office(22, { pickup: "The Ritz" }), office(23, { pickup: "Euston" })]; await page.reload(); await card("Euston").locator("[data-ibno]").click(); await card("Euston").waitFor({ state: "detached" });
  await card("Ritz").getByText("Take it").click(); await sees("The job is yours"); await sees("On my way"); await quiet();
}, { setup: (w) => { w.gd = []; w.office = [office(21)]; } }));

all.push(() => check("ON: one line until it's tapped, and nothing at all when it's empty", async ({ w, page, sees, shot }) => {
  await sees("2 jobs nobody has taken yet"); assert.equal(await page.locator("[data-inbox]").count(), 0); assert.equal(await page.locator("#no").isVisible(), false); await shot("phone-on");
  await page.locator("[data-ibopen]").click(); assert.equal(await page.locator("[data-inbox]").count(), 2);
  await page.locator('[data-on="busy"]').click(); await sees("go quietly to your inbox"); await page.locator('[data-on="1"]').click(); await page.waitForTimeout(300); assert.equal(await page.locator("[data-inbox]").count(), 0);
  w.gd = []; await page.locator(".inbox").waitFor({ state: "detached", timeout: 70000 });
}, { setup: (w) => { w.status = "available"; } }));

all.push(() => check("a passenger on board, or a document out of date", async ({ w, page, sees }) => {
  await sees("Passenger on board, so your inbox is hidden"); assert.equal(await page.getByText("Gosford").count(), 0);
  w.jobs = []; w.why = "documents"; await page.reload(); await page.locator('[data-t="offers"]').click(); await sees("One of your documents is out of date"); assert.equal(await page.locator("[data-ibtake]").first().isDisabled(), true);
}, { setup: (w) => { w.jobs = [{ ...office(30), status: "allocated", passenger: "Pat", pob_at: at(-0.1), arrived_at: at(-0.2), on_way_at: at(-0.3) }]; } }));

const ask = (w, n, more) => w.make(n, { price_kind: "driver_offers", price_pence: null, estimate_pence: 1200, my: null, why: null, ...more });
all.push(() => check("prices, while OFF: named without a sound, changed, taken back, and chosen", async ({ w, page, sees, gone, shot, card, quiet }) => {
  const c = card("Gosford"), box = c.locator("[data-ibprice] b"), send = pad(page).locator(".kpg"); await sees("The passenger was told about £12"); await sees("Send quote"); assert.equal(await box.innerText(), "£12"); assert.equal(await c.locator("[data-ibtake]").count(), 0); await shot("price-ask"); await quiet();
  await box.click(); await shot("keypad-open"); for (const t of ["12 Gosford Street", "St Pancras Station", "The passenger was told about £12"]) await pad(page).getByText(t).waitFor();
  await type(page, page.locator("#keypad output"), "0.5"); assert.equal(await send.isDisabled(), true); assert.equal(await send.innerText(), "£1 to £9,999"); assert.equal(w.last("inbox_price"), undefined);
  for (const k of "xxx10.507") await pad(page).locator(`[data-kp="${k}"]`).click(); assert.equal(await pad(page).locator("output").innerText(), "£10.50"); await shot("keypad-typed");
  await pad(page).locator('[data-kp="more"]').click(); assert.equal(await send.innerText(), "Send £11.50"); await send.click(); await sees("£11.50 sent to the passenger"); assert.equal(await pad(page).count(), 0); assert.deepEqual([w.last("inbox_price").pence, w.last("inbox_price").job], [1150, id(11)]);
  await sees("It lasts 10 more minutes"); await page.locator(".toast.on").waitFor({ state: "detached" }); await shot("price-sent");
  await c.locator("[data-ibless]").click(); await c.locator("[data-ibsend]").click(); await sees("may ring you"); await page.waitForFunction(() => document.querySelector(".ibp")?.textContent === "£10.50");
  await c.locator("[data-ibback]").click(); await sees("taken your price back"); await sees("Send quote"); assert.equal(await box.innerText(), "£12");
  await box.click(); await page.keyboard.type("13"); await page.keyboard.press("Enter"); await sees("£13 sent"); await quiet();
  w.given = w.gd[0]; w.gd = w.gd.slice(1); w.given.price_kind = "fixed"; w.given.price_pence = 1300; await page.getByText("A passenger chose your £13").first().waitFor({ timeout: 30000 }); await sees("Go to the pickup"); await shot("price-chosen"); assert.deepEqual([w.last("status").on, w.last("status").busy], [true, true]);
}, { setup: (w) => { w.prices = true; w.gd[0] = ask(w, 11); } }));

all.push(() => check("prices, while ON: heard about once, and not for me", async ({ w, page, sees, shot, card }) => {
  await sees("Inbox"); assert.equal(await page.locator("[data-ibprice]").count(), 0); w.gd.push(ask(w, 14, { pickup: "Harley Street" })); await card("Harley").waitFor({ timeout: 15000 }); await sees("1 job waiting for your price"); assert.equal(await page.locator("#no").innerText(), "1"); await shot("price-on");
  await page.waitForFunction(() => said.length === 1); const [first] = await page.evaluate(() => said); assert.match(first, /New job: send your quote.*Harley Street.*St Pancras/s); assert.ok(await page.evaluate(() => sounds) > 0);
  await page.waitForTimeout(12000); assert.equal(await page.evaluate(() => said.length), 1, "once");
  await type(page, card("Harley").locator("[data-ibprice]"), "9"); w.gone = true; await pad(page).locator(".kpg").click(); await sees("Sorry, that job has gone"); await card("Harley").waitFor({ state: "detached" });
}, { setup: (w) => { w.status = "available"; w.prices = true; } }));

all.push(() => check("needed now, while ON: heard about once, open, and the first to take it gets it", async ({ w, page, sees, shot, card }) => {
  await sees("2 jobs nobody has taken yet"); w.gd.push(w.make(16, { pickup: "Harley Street", booked_at: at(0) }), w.make(17, { pickup: "Euston Road", booked_at: at(0), held: true }), w.make(18, { pickup: "Bank", booked_at: at(0), pickup_at: at(5) }));
  await card("Harley").waitFor({ timeout: 20000 }); await sees("1 job needed now"); assert.equal(await page.locator("#no").innerText(), "1"); await shot("now-on");
  await page.waitForFunction(() => said.length === 1); assert.match((await page.evaluate(() => said))[0], /first to take it.*Harley Street.*It pays 18 pounds 50/s); assert.ok(await page.evaluate(() => sounds) > 0);
  await page.waitForTimeout(17000); assert.equal(await page.evaluate(() => said.length), 1, "once, and not the others");
  await card("Harley").locator("[data-ibtake]").click(); await sees("J16 is yours"); assert.equal(w.last("inbox_take").job, id(16)); assert.equal(w.last("status"), undefined);
}, { setup: (w) => { w.status = "available"; } }));

all.push(() => check("first to price, then to take at the estimate: heard about again. BUSY: never", async ({ w, page, sees, card }) => {
  await card("Gosford").waitFor(); await page.waitForFunction(() => said.length === 1); Object.assign(w.gd[0], { price_kind: "fixed", price_pence: 1200 }); await page.waitForFunction(() => said.length === 2, null, { timeout: 15000 }); await sees("Take it");
  await page.locator('[data-on="busy"]').click(); await sees("go quietly to your inbox"); w.gd.push(w.make(19, { pickup: "Harley Street", booked_at: at(0) })); await card("Harley").waitFor({ timeout: 20000 }); await page.waitForTimeout(1000); assert.equal(await page.evaluate(() => said.length), 2);
}, { setup: (w) => { w.status = "available"; w.prices = true; w.gd[0] = ask(w, 11, { booked_at: at(0) }); } }));

all.push(() => check("Favourites, ON: a box of its own at the top, heard about even for tomorrow, and not cut short", async ({ w, page, sees, gone, shot, card }) => {
  await sees("2 jobs nobody has taken yet"); const box = page.locator(".ibfav"); assert.equal(await box.count(), 0);
  w.gd.push(w.make(40, { pickup: "Harley Street", pickup_at: noon, advance: true, favourite: true, only_favourites: true })); await box.locator("[data-inbox]", { hasText: "Harley" }).waitFor({ timeout: 20000 });
  await sees("New job from your own customer"); await sees("Only this customer's favourite drivers can see it"); await sees("2 jobs nobody has taken yet"); assert.equal(await page.locator("[data-inbox]").count(), 1, "the rest stays one line"); assert.equal(await page.locator("#no").innerText(), "1"); await page.locator(".toast.on").waitFor({ state: "detached" }); await shot("favourites-on");
  await page.waitForFunction(() => said.length === 1); assert.match((await page.evaluate(() => said))[0], /New job from your own customer.*Tomorrow at 12 pm.*Harley Street/s); assert.ok(await page.evaluate(() => sounds) > 0);
  assert.ok(await page.evaluate(() => document.querySelector(".ibfav").getBoundingClientRect().top < document.querySelector(".inbox").getBoundingClientRect().top));
  Object.assign(w.gd.at(-1), { only_favourites: false }); await page.getByText("Other drivers can see it now too").waitFor({ timeout: 20000 }); assert.equal(await page.evaluate(() => said.length), 1, "once");
  await card("Harley").locator("[data-ibtake]").click(); await sees("J40 is yours"); assert.equal(w.last("inbox_take").job, id(40)); await box.waitFor({ state: "detached" });
}, { setup: (w) => { w.status = "available"; } }));

all.push(() => check("Favourites, OFF: in the box without a sound, once each, and the kinds shown don't hide them", async ({ w, page, sees, shot, card, quiet }) => {
  const box = page.locator(".ibfav"); await box.locator("[data-inbox]", { hasText: "Harley" }).waitFor(); assert.equal(await box.locator("[data-inbox]").count(), 2); assert.equal(await page.locator("[data-inbox]").count(), 4); await sees("2 jobs nobody has taken yet"); await shot("favourites-off");
  await page.locator('[data-ibkind="cash"]').click(); assert.equal(await page.locator(".inbox [data-inbox]").count(), 1); assert.equal(await box.locator("[data-inbox]").count(), 2); assert.equal(await box.locator("[data-ibprice]").count(), 1);
  await page.locator('[data-ibkind=""]').click(); await box.locator("[data-ibno]").first().click(); await page.waitForFunction(() => document.querySelectorAll(".ibfav [data-inbox]").length === 1); await quiet();
}, { setup: (w) => { w.prices = true; w.gd[0].pay = "account"; w.gd.push(w.make(40, { pickup: "Harley Street", pay: "account", pickup_at: noon, favourite: true, only_favourites: true }), ask(w, 41, { pickup: "Euston Road", favourite: true, only_favourites: true })); w.gd[1].pay = "cash"; } }));

all.push(() => check("Favourites: hidden with a passenger on board", async ({ page, sees }) => {
  await sees("Passenger on board, so your inbox is hidden"); await sees("3 jobs waiting"); assert.equal(await page.locator(".ibfav").count(), 0); assert.equal(await page.getByText("Harley").count(), 0);
}, { setup: (w) => { w.gd.push(w.make(40, { pickup: "Harley Street", favourite: true, only_favourites: true })); w.jobs = [{ ...office(30), status: "allocated", passenger: "Pat", pob_at: at(-0.1), arrived_at: at(-0.2), on_way_at: at(-0.3) }]; } }));
const owed = (n, more) => ({ job_id: id(n), ref: `T${n}`, pickup: "12 Gosford Street, Coventry CV1 5DD", done_at: at(-0.05), pence: null, people: null, agreed: null, seats: 5, ...more });
for (const [what, o] of [["phone", {}], ["old look", { look: "old" }], ["tablet", { width: 1280, height: 800 }]]) all.push(() => check(`the fare after a trip without a price: ${what}`, async ({ w, page, sees, gone, shot }) => {
  const box = page.locator("[data-fare]"), send = pad(page).locator(".kpg"); await sees("What was the fare?"); await box.getByText("Gosford Street").first().waitFor();
  const count = box.locator(".ibv b"), more = page.locator("[data-faremore]"); assert.equal(await count.innerText(), "1"); assert.equal(await page.locator("[data-fareless]").isDisabled(), true);
  for (let i = 0; i < 4; i++) await more.click(); assert.equal(await count.innerText(), "5"); assert.equal(await more.isDisabled(), true, "no more than the car holds"); await page.locator("[data-fareless]").click(); await shot(`fare-ask-${what}`);
  await page.locator("[data-faretype]").click(); assert.equal(await send.innerText(), "Type the fare"); await pad(page).getByText("4 passengers").waitFor(); assert.equal(await send.isDisabled(), true);
  for (const k of "21.5") await pad(page).locator(`[data-kp="${k}"]`).click(); await shot(`fare-keypad-${what}`);
  await pad(page).locator("[data-kpclose]").click(); await page.locator("[data-faretype]").click(); assert.equal(await pad(page).locator("output").innerText(), "£21.5", "what was typed is kept");
  w.lost = 1; await send.click(); await sees("Weak signal"); await sees("£21.50 for 4 passengers sent"); await box.waitFor({ state: "detached" }); assert.deepEqual([w.last("inbox_fare").pence, w.last("inbox_fare").people, w.last("inbox_fare").job], [2150, 4, id(60)]);
  w.fares[0].agreed = false; await page.reload(); await sees("Your passenger says it wasn't £21.50 for 4 passengers"); await shot(`fare-again-${what}`);
  await page.locator("[data-faretype]").click(); w.agreed = true; await page.keyboard.type("18"); await page.keyboard.press("Enter"); await sees("Your passenger has agreed the fare already"); await box.waitFor({ state: "detached" });
}, { ...o, setup: (w) => { w.status = "available"; w.gd = []; w.fares = [owed(60)]; } }));

all.push(() => check("the fare: skipped, not over a payment or with a passenger on board, and none when the pass is off", async ({ w, page, sees }) => {
  const box = page.locator("[data-fare]"); await box.waitFor(); await page.locator("[data-faretype]").click(); w.fares = []; await page.getByText("That fare isn't needed any more").waitFor({ timeout: 40000 }); assert.equal(await pad(page).count(), 0); assert.equal(await box.count(), 0);
  w.fares = [owed(61)]; await box.waitFor({ timeout: 40000 }); await page.locator("[data-fareskip]").click(); assert.equal(await box.count(), 0);
  w.fares = [owed(62)]; await box.waitFor({ timeout: 40000 }); await page.locator('#tabs [data-t="pay"]').click(); assert.equal(await box.count(), 0, "not beside a payment");
  w.jobs = [{ ...office(30), status: "allocated", passenger: "Pat", pob_at: at(-0.1), arrived_at: at(-0.2), on_way_at: at(-0.3) }]; await page.reload(); await page.locator('[data-t="offers"]').click(); await sees("Passenger on board"); await page.waitForTimeout(1500); assert.equal(await box.count(), 0, "a passenger can see the screen");
}, { setup: (w) => { w.status = "available"; w.gd = []; w.fares = [owed(60)]; } }));

const PASSES = { on: true, whatsapp: "447700900999", settled: 300, due: 200, visits: 5, rides: [{ ref: "T70", done_at: at(-1), state: "have", pence: 4000, people: 4, n: 4, claimed: 3, expires_at: at(150) }, { ref: "T71", done_at: at(-2), state: "office", pence: 9500, people: 5, n: null, claimed: 0 }, { ref: "T72", done_at: at(-3), state: "low", pence: 850, people: 1, n: null, claimed: 0 }],
  entries: [{ venue: "<b>The Copper Pan</b>", at: at(-1), kind: "due", pence: 100, ref: "T70", why: null }, { venue: "Lantern Kitchen", at: at(-4), kind: "settled", pence: 100, ref: "T64", why: null }, { venue: "Button Cafe", at: at(-5), kind: "reversed", pence: 100, ref: "T64", why: "Meal refunded" }] };
for (const [what, o] of [["phone", {}], ["old look", { look: "old" }], ["tablet", { width: 1280, height: 800 }]]) all.push(() => check(`passes and points: ${what}`, async ({ w, page, sees, shot }) => {
  await page.locator('#tabs [data-t="me"]').click(); if (what === "tablet") { await page.locator('[data-pi="set"]').click(); await page.locator('[data-pdeep="passes"]').click(); } else await page.locator("[data-rwopen]").click();
  await sees("T70 · £40 · 4 passengers"); await sees("4 passes, 3 claimed. Claim by"); await sees("The office is checking the fare"); await sees("Under £10, so no pass"); await sees("<b>The Copper Pan</b>"); await sees("Taken back: Meal refunded");
  assert.deepEqual([await page.locator("[data-rwset]").innerText(), await page.locator("[data-rwdue]").innerText()], ["£3", "£2"]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "fits");
  await page.locator("[data-rwqr]").click(); await page.locator("[data-rwcode] svg").waitFor(); const to = await page.locator("[data-rwcode]").getAttribute("data-rwcode"); assert.equal(to, "https://wa.me/447700900999?text=My%20Privilege%20Pass"); await shot(`rewards-${what}`);
  w.passes = { ...PASSES, due: 300 }; await page.getByText("300 points").nth(1).waitFor({ timeout: 40000 });
  w.passes = null; await page.reload(); await page.locator('#tabs [data-t="me"]').click(); await page.waitForTimeout(1500); assert.equal(await page.locator("[data-rwopen], [data-rewards]").count(), 0, "gone when the firm switches it off");
}, { ...o, setup: (w) => { w.status = "available"; w.gd = []; w.passes = PASSES; } }));
const POINTS = { name: "TaxiPass", whatsapp: "447700900999", card: null, settled: 130, due: 70, paid: 100, coming: 25, payouts: [{ at: at(-24).slice(0, 10), pence: 100, reference: "BACS <1>" }], rides: [{ ref: "T80", at: at(1), state: "estimate", points: 155 }, { ref: "T81", at: at(-1), state: "have", points: 400 }, { ref: "T82", at: at(-2), state: "unpaid", pence: 2150, people: 2, points: 215 }, { ref: "T83", at: at(-3), state: "fare_check", pence: 900, people: 1 }],
  entries: [{ venue: "<b>The Copper Pan</b>", at: "2026-12-20", kind: "due", pence: 70 }, { venue: "Lantern Kitchen", at: "2026-12-12", kind: "settled", pence: 100 }, { venue: "Button Cafe", at: "2026-12-10", kind: "reversed", pence: 30 }] };
for (const [what, o] of [["phone", {}], ["old look", { look: "old" }], ["tablet", { width: 1280, height: 800 }]]) all.push(() => check(`TaxiPass: ${what}`, async ({ page, sees, shot }) => {
  await page.locator('#tabs [data-t="me"]').click(); if (what === "tablet") { await page.locator('[data-pi="set"]').click(); await page.locator('[data-pdeep="passes"]').getByText("TaxiPass").waitFor(); await page.locator('[data-pdeep="passes"]').click(); } else await page.locator("[data-rwopen]").click();
  await sees("About 155 points for your passenger, once it's paid"); await sees("Earned your passenger 400 points"); await sees("About 215 points for your passenger, once the fare is confirmed as paid"); await sees("Waiting for your passenger to say the fare is right"); await sees("<b>The Copper Pan</b>");
  assert.deepEqual([await page.locator("[data-rwset]").innerText(), await page.locator("[data-rwdue]").innerText()], ["£1.30", "£0.70"]); assert.equal(await page.locator("[data-rwpaid]").innerText(), "£1"); await sees("£0.25 is approved and on its way to you"); await sees("Reference BACS <1>"); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "fits");
  assert.ok(!/Privilege Pass/.test(await page.locator("#main").innerText())); await page.locator("[data-rwqr]").click(); assert.equal(await page.locator("[data-rwcode]").getAttribute("data-rwcode"), "https://wa.me/447700900999?text=My%20TaxiPass"); await shot(`taxipass-${what}`);
}, { ...o, setup: (w) => { w.status = "available"; w.gd = []; w.points = POINTS; } }));
all.push(() => check("what the next passenger says", async ({ w, page, sees, gone, shot }) => {
  await sees("Your passenger says they'll be there"); await sees("T90"); await shot("says-coming"); w.says = [{ ref: "T90", says: "help" }]; await page.locator('[data-says="help"]').waitFor({ timeout: 20000 }); assert.equal(await page.locator("[data-says]").count(), 1); w.says = []; await page.locator("[data-says]").waitFor({ state: "detached", timeout: 20000 });
}, { setup: (w) => { w.status = "available"; w.gd = []; w.points = POINTS; w.says = [{ ref: "T90", says: "coming" }, { ref: "T91", says: "something new" }]; } }));
all.push(() => check("no passes shown for a firm without them", async ({ page }) => {
  await page.locator('#tabs [data-t="me"]').click(); await page.waitForTimeout(1500); assert.equal(await page.locator("[data-rwopen]").count(), 0);
}));

all.push(() => check("a price that can't be named now, and what's typed stays", async ({ w, page, sees, card }) => {
  await sees("You already have a job at 14:00, so you can't take this one"); assert.equal(await card("Gosford").locator("[data-ibsend]").isDisabled(), true); assert.equal(await card("Gosford").locator("[data-ibprice]").isDisabled(), true);
  const box = card("Savoy").locator("[data-ibprice]"); assert.match(await box.innerText(), /Tap to type/); await card("Savoy").locator("[data-ibsend]").click(); await pad(page).waitFor(); await page.keyboard.press("Escape");
  await type(page, box, "42"); w.gd.push(w.make(15, { pickup: "Euston Road" })); await card("Euston").waitFor({ timeout: 15000 }); assert.equal(await pad(page).locator("output").innerText(), "£42", "a new job doesn't shut the keypad"); await pad(page).locator("[data-kpclose]").click(); assert.match(await box.innerText(), /£42/);
}, { setup: (w) => { w.prices = true; w.gd = [ask(w, 11, { why: "You already have a job at 14:00" }), ask(w, 12, { pickup: "The Savoy", pickup_at: at(26), estimate_pence: null })]; } }));

all.push(() => check("another driver gets it while they type: the keypad shuts and says so", async ({ w, page, sees, card }) => {
  await type(page, card("Gosford").locator("[data-ibprice]"), "15"); w.gd = w.gd.slice(1); await page.getByText("you can't price that job any more").waitFor({ timeout: 25000 }); assert.equal(await pad(page).count(), 0);
}, { setup: (w) => { w.prices = true; w.gd[0] = ask(w, 11); } }));

all.push(() => check("a call shuts the keypad and keeps the price, and it opens over a call they're on", async ({ page, card }) => {
  const box = card("Gosford").locator("[data-ibprice]"), call = (on) => page.evaluate((on) => { const l = document.querySelector("#lines"); l.innerHTML = "<p style='height:200px'>A call</p>"; l.hidden = !on; }, on);
  await type(page, box, "15"); await call(true); await pad(page).waitFor({ state: "detached" }); assert.match(await box.innerText(), /£15/);
  await box.evaluate((b) => b.click()); await pad(page).locator('[data-kp="8"]').click(); await call(true); await page.waitForTimeout(200); assert.equal(await pad(page).locator("output").innerText(), "£8"); await call(false); await pad(page).locator("[data-kpclose]").click();
}, { setup: (w) => { w.prices = true; w.gd[0] = ask(w, 11); } }));

const kinds = (w) => { w.wants = { skips: null, trips: null, long_miles: 10 }; w.prices = true; w.gd = [w.make(11, { pay: "account", miles: 12.4, advance: false }), ask(w, 12, { pickup: "The Savoy", pickup_at: at(8), pay: "cash", advance: true, miles: 1 }), w.make(13, { pickup: "Harley Street", pickup_at: at(9), pay: "cash", advance: true, miles: null })]; };
all.push(() => check("each job says what it is, and cash or account can be shown alone", async ({ w, page, card, sees, shot, quiet }) => {
  const tags = async (t) => (await card(t).locator(".ibg i").allInnerTexts()).join(); await card("Gosford").waitFor(); assert.deepEqual([await tags("Gosford"), await tags("Savoy"), await tags("Harley")], ["Account,ASAP", "Quote,Advance", "Advance"]);
  await sees("About 12 miles"); assert.match(await card("Savoy").innerText(), /About 1 mile\b/); assert.match(await card("Gosford").innerText(), /Don't take payment/); await shot("kinds");
  await page.locator('[data-ibkind="account"]').click(); assert.equal(await page.locator("[data-inbox]").count(), 1); await card("Gosford").waitFor(); await page.locator('[data-ibkind="cash"]').click(); assert.equal(await page.locator("[data-inbox]").count(), 2); assert.equal(await card("Gosford").count(), 0);
  w.gd = w.gd.slice(0, 1); await page.getByText("No cash jobs here just now").waitFor({ timeout: 25000 }); await page.locator('[data-ibkind=""]').click(); await card("Gosford").waitFor(); await quiet();
}, { setup: kinds }));
for (const [name, size] of [["phone", {}], ["tablet", { width: 1280, height: 800 }]]) all.push(() => check(`they choose the jobs they're sent, ${name}`, async ({ w, page, card, sees, shot }) => {
  await card("Gosford").waitFor(); await page.locator('[data-t="me"]').click(); if (size.width) { await page.locator('[data-pi="set"]').click(); await page.locator('[data-pdeep="wants"]').click(); }
  await sees("Jobs you're sent"); await page.locator('[data-ibwant="skips"][data-to="account"]').click(); await page.locator('[data-ibwant="trips"][data-to="local"]').click(); for (let i = 0; i < 3; i++) await page.locator('[data-ibmiles="1"]').click(); await sees("13 miles"); await shot(`wants-${name}`);
  await sees("Saved"); assert.deepEqual(w.wants, { skips: "account", trips: "local", long_miles: 13 }); assert.equal(w.gdCalls.filter((c) => c.action === "inbox_wants").length, 1, "sent once, when they've stopped tapping"); assert.equal(await page.locator('[data-ibwant="skips"][aria-pressed="true"]').innerText(), "Cash only");
  w.refuse = true; await page.locator('[data-ibwant="skips"][data-to=""]').click(); await sees("wasn't saved"); assert.equal(await page.locator('[data-ibwant="skips"][aria-pressed="true"]').innerText(), "Cash only", "as it was");
  await page.locator('[data-t="offers"]').click(); if (size.width) await page.locator('[data-pi="new"]').click(); await sees("You aren't sent account jobs or long trips"); assert.equal(await card("Gosford").count(), 0); await card("Harley").waitFor();
}, { ...size, setup: kinds }));
all.push(() => check("a job of theirs goes from cash to account: they're told", async ({ w, page, sees, card, shot }) => {
  await card("Harley").locator("[data-ibtake]").click(); await page.getByText("J13 is yours").first().waitFor(); await page.locator('.linejob').waitFor(); assert.equal(await page.getByText("On account").count(), 0);
  w.given = { ...w.given, pay: "account" }; await page.getByText("Job J13 is on account now. Don't take payment").first().waitFor({ timeout: 65000 }); await page.locator(".linejob").getByText("don't take payment").first().waitFor({ state: "attached" }); await shot("account-now"); assert.ok(await page.evaluate(() => sounds) > 0);
}, { setup: (w) => { kinds(w); w.gd = [w.make(13, { pickup: "Harley Street", pay: "cash" })]; } }));

const LONG = { pickup: "University Hospitals Coventry and Warwickshire, Clifford Bridge Road, Walsgrave, Coventry CV2 2DX", dropoff: "Birmingham International Railway Station, Station Way, Birmingham B40 1PA", stops: ["Coventry Train Station"] };
for (const [name, width, height, look] of [["small phone", 360, 640, "new"], ["phone", 390, 844, "new"], ["phone lying down", 740, 360, "new"], ["8 inch tablet", 1280, 800, "new"], ["phone, old look", 390, 844, "old"]]) all.push(() => check(`keypad fits, ${name}`, async ({ page, card, shot }) => {
  await type(page, card("University").locator("[data-ibprice]"), "17.5"); await shot(`keypad-${name.replace(/\W+/g, "-")}`);
  const fit = await page.evaluate(() => { const k = document.querySelector(".kp"), r = k.getBoundingClientRect(), all = [...k.querySelectorAll("button, output, .kpr div, .kpj p")].map((e) => [e.textContent, e.getBoundingClientRect()]); return { out: all.filter(([, b]) => b.top < 0 || b.left < 0 || b.bottom > innerHeight + 1 || b.right > innerWidth + 1).map(([t]) => t), small: all.filter(([, b]) => b.height < 16).map(([t]) => t), scroll: k.scrollHeight - k.clientHeight, share: r.height / innerHeight }; });
  assert.deepEqual([fit.out, fit.small], [[], []]); assert.ok(fit.scroll <= 1, `scrolls by ${fit.scroll}`);
}, { width, height, look, setup: (w) => { w.prices = true; w.gd = [ask(w, 11, { ...LONG, estimate_pence: 1450 })]; } }));

for (const look of ["new", "old"]) all.push(() => check(`an office's offer: their own price and a note, ${look} look`, async ({ w, page, sees, shot }) => {
  await page.locator("[data-oc]").first().click(); await pad(page).getByText("The office offers £42").waitFor(); await pad(page).getByText("Offer ends in").waitFor();
  for (const k of "55") await pad(page).locator(`[data-kp="${k}"]`).click(); await pad(page).locator("input").fill("includes parking"); await shot(`keypad-office-${look}`); await page.keyboard.press("Enter"); await pad(page).locator(".kpg").click();
  await sees("your price is with the office"); const c = w.last("counter"); assert.deepEqual([c.offer, c.pence, c.note], [id(20), 5500, "includes parking"]);
}, { look, setup: (w) => { w.status = "available"; w.offers = [{ ...office(20, { ref: "A120" }), status: "offered", expires_at: at(0.2) }]; } }));

all.push(() => check("no signal: said, and taken on the next try", async ({ w, page, sees, card }) => {
  await card("Savoy").waitFor(); w.down = true; await card("Savoy").locator("[data-ibtake]").click(); await sees("Weak signal"); w.down = false; await sees("J12 is yours");
}));

all.push(() => check("a CabDesk without inboxes looks as it did", async ({ page, sees }) => { await sees("you won't get new offers"); assert.equal(await page.locator(".inbox").count(), 0); }, { setup: (w) => { w.noInbox = true; } }));

all.push(() => check("the old look", async ({ sees, shot, card, page }) => { await card("Gosford").waitFor(); await sees("Tomorrow"); await shot("phone-old-look"); await card("Savoy").locator("[data-ibtake]").click(); await sees("J12 is yours"); }, { look: "old" }));

for (const [name, width, height] of [["8 inch tablet", 1280, 800], ["10 inch tablet", 1340, 800], ["upright tablet", 800, 1280]]) all.push(() => check(`${name}: its own icon`, async ({ page, card, shot, sees, quiet }) => {
  await card("Gosford").waitFor(); assert.equal(await page.locator('[data-pi="new"].on').count(), 1, "it opens there while OFF"); await shot(name.replaceAll(" ", "-"));
  const fits = await page.evaluate(() => [...document.querySelectorAll("#pani button, .ibb button, .ibt b")].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent)); assert.deepEqual(fits, []);
  await page.locator('[data-pi="mine"]').click(); await page.locator('[data-pi="new"]').click(); await card("Savoy").locator("[data-ibtake]").click(); await sees("The job is yours"); await quiet();
}, { width, height, setup: (w) => { w.office = [office(21, { vip: true, pickup: null, dropoff: null, flight: null })]; } }));

for (let i = 0; i < all.length; i += 7) await Promise.all(all.slice(i, i + 7).map((f) => f()));
await browser.close(); http.close();
