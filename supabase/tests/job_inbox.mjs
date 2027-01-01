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
  const home = () => ({ name: "Ann Driver", company: "Sweet Spot Cabs", status: w.status, busy: w.busy, first_accept: w.first, jobs: w.jobs, offers: w.offers, bids: w.bids ?? [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "", ...(w.noInbox ? {} : { inbox: w.office }),
    callacab: { on: false }, walkie: { on: false }, lines: { on: false }, dispatch: w.noInbox ? { on: false } : { on: true, topic: null, inbox: LINE, inbox_why: w.why, waiting: w.given && !w.got ? [GIVEN] : [], ring: null } });
  const everyone = () => ({ taxicode: { code: "AAAA", name: "Ann Driver", asks: [], joins: [] }, firms: [{ company_id: id(1), firm: "Sweet Spot Cabs", home: home() }] });
  w.answer = (b) => {
    w.calls.push(b); const o = w.office.find((j) => j.id === b.cab);
    if (b.action === "status") { w.status = b.on ? "available" : "off today"; w.busy = !!b.busy; }
    if (["home", "status"].includes(b.action)) return everyone();
    if (b.action === "inbox_no") { w.office = w.office.filter((j) => j !== o); return { result: "declined", home: home() }; }
    if (b.action === "inbox_take") { w.office = w.office.filter((j) => j !== o); if (w.gone) return { result: "gone", home: home() };
      if (w.first) w.jobs = [{ ...o, status: "allocated", passenger: "Pat" }]; else w.offers = [{ ...o, id: id(77), status: "interested", bid_pence: o.pay_pence, expires_at: at(1) }]; return { result: w.first ? "accepted" : "interested", home: home() }; }
    if (b.action === "bid") return home();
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
    if (b.action === "inbox_no") w.gd = w.gd.filter((q) => q !== j);
    if (b.action === "inbox_wants") { if (w.refuse) return [500, {}]; w.wants = { skips: b.skips, trips: b.trips, long_miles: b.long_miles }; }
    return [200, { ok: true, jobs: w.gd.filter((q) => !w.wants?.skips || (q.pay ?? "cash") !== w.wants.skips), ...(w.prices ? { prices: true } : {}), ...(w.wants ? { wants: w.wants } : {}) }];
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

all.push(() => check("help the passenger needs is there before they take it", async ({ page, card, shot }) => {
  await card("Savoy").getByText("♿ Wheelchair ramp needed. Has an assistance dog").waitFor(); assert.equal(await card("Savoy").locator("[data-ibtake]").isEnabled(), true); assert.doesNotMatch(await card("Gosford").innerText(), /♿/); await shot("phone-help");
}, { setup: (w) => { w.gd[1].help = ["ramp", "dog"]; w.gd[0].help = []; } }));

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
  const c = card("Gosford"), box = c.locator("[data-ibprice]"), send = pad(page).locator(".kpg"); await page.locator('[data-jobsub="quotes"]').click(); await sees("Est. £12"); assert.match(await box.innerText(), /^Quote\s+Est. £12$/); assert.equal(await c.locator("[data-ibtake]").count(), 0); await shot("price-ask"); await quiet();
  await box.click(); await shot("keypad-open"); for (const t of ["12 Gosford Street", "St Pancras Station"]) await pad(page).getByText(t).waitFor();
  await type(page, page.locator("#keypad output"), "0.5"); assert.equal(await send.isDisabled(), true); assert.equal(await send.innerText(), "£1 to £9,999"); assert.equal(w.last("inbox_price"), undefined);
  for (const k of "xxx10.507") await pad(page).locator(`[data-kp="${k}"]`).click(); assert.equal(await pad(page).locator("output").innerText(), "£10.50"); await shot("keypad-typed");
  await pad(page).locator('[data-kp="more"]').click(); assert.equal(await send.innerText(), "Send £11.50"); await send.click(); await sees("£11.50 sent to the passenger"); assert.equal(await pad(page).count(), 0); assert.deepEqual([w.last("inbox_price").pence, w.last("inbox_price").job], [1150, id(11)]);
  await sees("Sent £11.50 ✅ · 10 min left"); await page.locator(".toast.on").waitFor({ state: "detached" }); await shot("price-sent");
  await c.locator("[data-ibprice]").click(); await pad(page).locator('[data-kp="less"]').click(); await send.click(); await sees("Sent £10.50 ✅");
  await c.locator("[data-ibprice]").click(); await pad(page).getByText("Take it back").click(); await sees("taken your price back"); await sees("Est. £12"); assert.match(await box.innerText(), /^Quote/);
  await box.click(); await page.keyboard.type("13"); await page.keyboard.press("Enter"); await sees("£13 sent"); await quiet();
  w.given = w.gd[0]; w.gd = w.gd.slice(1); w.given.price_kind = "fixed"; w.given.price_pence = 1300; await page.getByText("A passenger chose your £13").first().waitFor({ timeout: 30000 }); await sees("Go to the pickup"); await shot("price-chosen"); assert.deepEqual([w.last("status").on, w.last("status").busy], [true, true]);
}, { setup: (w) => { w.prices = true; w.gd[0] = ask(w, 11); } }));

all.push(() => check("prices, while ON: heard about once, and not for me", async ({ w, page, sees, shot, card }) => {
  await sees("Inbox"); assert.equal(await page.locator("[data-ibprice]").count(), 0); w.gd.push(ask(w, 14, { pickup: "Harley Street" })); await card("Harley").waitFor({ timeout: 15000 }); await page.locator('[data-jobsub="quotes"][aria-pressed="true"]').waitFor(); assert.equal(await page.locator("[data-inbox]").count(), 1, "only quotes there"); assert.equal(await page.locator("#no").innerText(), "1"); await shot("price-on");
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
  const box = page.locator(".ibfav"); await box.locator("[data-inbox]", { hasText: "Harley" }).waitFor(); assert.equal(await box.locator("[data-inbox]").count(), 1); assert.equal(await page.locator("[data-inbox]").count(), 3); await sees("2 jobs nobody has taken yet"); await shot("favourites-off");
  await page.locator('[data-ibkind="cash"]').click(); assert.equal(await page.locator(".inbox [data-inbox]").count(), 1); assert.equal(await box.locator("[data-inbox]").count(), 1); assert.equal(await page.locator("[data-ibprice]").count(), 0);
  await page.locator('[data-ibkind=""]').click(); await box.locator("[data-ibno]").first().click(); await box.waitFor({ state: "detached" }); await page.locator('[data-jobsub="quotes"]').click(); await card("Euston").getByText("⭐ Favourite").waitFor(); assert.equal(await page.locator("[data-inbox]").count(), 1); await quiet();
}, { setup: (w) => { w.prices = true; w.gd[0].pay = "account"; w.gd.push(w.make(40, { pickup: "Harley Street", pay: "account", pickup_at: noon, favourite: true, only_favourites: true }), ask(w, 41, { pickup: "Euston Road", favourite: true, only_favourites: true })); w.gd[1].pay = "cash"; } }));

all.push(() => check("Favourites: hidden with a passenger on board", async ({ page, sees }) => {
  await sees("Passenger on board, so your inbox is hidden"); await sees("3 jobs waiting"); assert.equal(await page.locator(".ibfav").count(), 0); assert.equal(await page.getByText("Harley").count(), 0);
}, { setup: (w) => { w.gd.push(w.make(40, { pickup: "Harley Street", favourite: true, only_favourites: true })); w.jobs = [{ ...office(30), status: "allocated", passenger: "Pat", pob_at: at(-0.1), arrived_at: at(-0.2), on_way_at: at(-0.3) }]; } }));

all.push(() => check("a price that can't be named now, and what's typed stays", async ({ w, page, sees, card }) => {
  await sees("You already have a job at 14:00, so you can't take this one"); assert.equal(await card("Gosford").locator("[data-ibprice]").count(), 0); assert.equal(await card("Gosford").locator("[data-ibno]").count(), 1);
  const box = card("Savoy").locator("[data-ibprice]"); assert.equal(await box.innerText(), "Quote"); await box.click(); await pad(page).getByText("Type your price").waitFor(); await page.keyboard.press("Escape");
  await type(page, box, "42"); w.gd.push(ask(w, 15, { pickup: "Euston Road" })); await card("Euston").waitFor({ timeout: 15000 }); assert.equal(await pad(page).locator("output").innerText(), "£42", "a new job doesn't shut the keypad"); await pad(page).locator("[data-kpclose]").click(); await box.click(); assert.equal(await pad(page).locator("output").innerText(), "£42", "kept");
}, { setup: (w) => { w.prices = true; w.gd = [ask(w, 11, { why: "You already have a job at 14:00" }), ask(w, 12, { pickup: "The Savoy", pickup_at: at(26), estimate_pence: null })]; } }));

all.push(() => check("another driver gets it while they type: the keypad shuts and says so", async ({ w, page, sees, card }) => {
  await page.locator('[data-jobsub="quotes"]').click(); await type(page, card("Gosford").locator("[data-ibprice]"), "15"); await pad(page).getByText("whichever is less").waitFor(); w.gd = w.gd.slice(1); await page.getByText("you can't price that job any more").waitFor({ timeout: 25000 }); assert.equal(await pad(page).count(), 0);
}, { setup: (w) => { w.prices = true; w.gd[0] = ask(w, 11, { meter_most: true }); } }));

all.push(() => check("a call shuts the keypad and keeps the price, and it opens over a call they're on", async ({ page, card }) => {
  const box = card("Gosford").locator("[data-ibprice]"), call = (on) => page.evaluate((on) => { const l = document.querySelector("#lines"); l.innerHTML = "<p style='height:200px'>A call</p>"; l.hidden = !on; }, on);
  await page.locator('[data-jobsub="quotes"]').click(); await type(page, box, "15"); await call(true); await pad(page).waitFor({ state: "detached" });
  await box.evaluate((b) => b.click()); assert.equal(await pad(page).locator("output").innerText(), "£15"); await pad(page).locator('[data-kp="8"]').click(); await call(true); await page.waitForTimeout(200); assert.equal(await pad(page).locator("output").innerText(), "£8"); await call(false); await pad(page).locator("[data-kpclose]").click();
}, { setup: (w) => { w.prices = true; w.gd[0] = ask(w, 11); } }));

const kinds = (w) => { w.wants = { skips: null, trips: null, long_miles: 10 }; w.prices = true; w.gd = [w.make(11, { pay: "account", miles: 12.4, advance: false }), ask(w, 12, { pickup: "The Savoy", pickup_at: at(8), pay: "cash", advance: true, miles: 1 }), w.make(13, { pickup: "Harley Street", pickup_at: at(9), pay: "cash", advance: true, miles: null })]; };
all.push(() => check("each job says what it is, and cash or account can be shown alone", async ({ w, page, card, sees, shot, quiet }) => {
  const tags = async (t) => (await card(t).locator(".ibg i").allInnerTexts()).join(); await card("Gosford").waitFor(); assert.deepEqual([await tags("Gosford"), await tags("Harley")], ["Account,ASAP", "Advance"]); assert.equal(await card("Savoy").count(), 0, "a quote is only in Quotes");
  await page.locator('[data-jobsub="quotes"]').click(); await card("Savoy").waitFor();  assert.equal(await page.locator("[data-inbox]").count(), 1); assert.match(await card("Savoy").innerText(), /\b1 mile\b/); await shot("kinds-quotes"); await page.locator('[data-jobsub=""]').click(); await sees("About 12 miles"); assert.match(await card("Gosford").innerText(), /Don't take payment/); await shot("kinds");
  await page.locator('[data-ibkind="account"]').click(); assert.equal(await page.locator("[data-inbox]").count(), 1); await card("Gosford").waitFor(); await page.locator('[data-ibkind="cash"]').click(); assert.equal(await page.locator("[data-inbox]").count(), 1); assert.equal(await card("Gosford").count(), 0);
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

all.push(() => check("quotes, ON: one for later leaves the page alone, one for now comes to the front, and never over a job to take", async ({ w, page, sees, card }) => {
  const lit = (q) => page.locator(`[data-jobsub="${q}"][aria-pressed="true"]`).waitFor(), heard = (n) => page.waitForFunction((n) => said.length === n, n, { timeout: 20000 });
  await lit(""); w.gd.push(ask(w, 14, { pickup: "Harley Street", pickup_at: at(30) })); await heard(1); assert.ok(await page.evaluate(() => sounds) > 0); await lit(""); assert.match(await page.locator('[data-jobsub="quotes"]').innerText(), /1/); assert.equal(await card("Harley").count(), 0);
  w.gd.push(ask(w, 15, { pickup: "Euston Road" })); await heard(2); await lit("quotes"); await card("Euston").waitFor(); await card("Harley").locator("[data-ibprice]").click(); await pad(page).locator(".kpg").click(); await sees("You've quoted"); await lit("quotes"); assert.match(await page.locator('[data-jobsub="quotes"]').innerText(), /1/);
  await card("Euston").locator("[data-ibprice]").click(); await pad(page).getByText("Not for me").click(); await card("Euston").waitFor({ state: "detached" }); assert.equal(w.last("inbox_no").job, id(15)); w.gd.push(w.make(16, { pickup: "Bank", booked_at: at(0) })); await heard(3); await lit(""); await card("Bank").waitFor();
  w.gd.push(ask(w, 17, { pickup: "Holborn" })); await heard(4); await lit(""); assert.equal(await card("Bank").count(), 1); assert.equal(await card("Holborn").count(), 0);
}, { setup: (w) => { w.status = "available"; w.prices = true; w.gd = []; } }));

for (const [name, width, height, look, least] of [["small phone", 360, 640, "new", 2], ["phone", 390, 844, "new", 4], ["phone, old look", 390, 844, "old", 4], ["small tablet", 1024, 600, "new", 3], ["8 inch tablet", 1280, 800, "new", 4], ["upright tablet", 800, 1280, "new", 7]]) all.push(() => check(`several quotes fit with no scrolling, ${name}`, async ({ page, card, shot }) => {
  await page.locator(width < 700 ? '[data-jobsub="quotes"]' : '[data-pi="quotes"]').click(); await card("Gosford").first().waitFor(); if (await page.locator(".toast.on").count()) await page.locator(".toast.on").waitFor({ state: "detached" }); await shot(`quote-fits-${name.replace(/\W+/g, "-")}`);
  const fit = await page.evaluate(() => { const nav = document.querySelector("#tabs").getBoundingClientRect(), floor = nav.width > nav.height ? nav.top : innerHeight, all = [...document.querySelectorAll(".qb")]; return { whole: all.filter((c) => c.getBoundingClientRect().bottom <= floor).length, heights: all.map((c) => Math.round(c.getBoundingClientRect().height)), y: scrollY, out: all.flatMap((c) => [...c.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > c.getBoundingClientRect().right)).map((e) => e.textContent), cut: [...document.querySelectorAll(".qbt")].filter((e) => e.scrollWidth > e.clientWidth || e.clientHeight > 30).length }; });
  assert.ok(fit.whole >= least, `${fit.whole} fit: ${fit.heights}`); assert.equal(fit.y, 0); assert.deepEqual([fit.out, fit.cut], [[], 0]); assert.match(await page.locator(".qbt").first().innerText(), /^30th Sep 10\.30pm \((today|tomorrow|\d+ days)\)$/);
  await page.locator("[data-ibprice]").first().click(); await pad(page).getByText("whichever is less").waitFor(); await shot(`quote-popup-${name.replace(/\W+/g, "-")}`);
  assert.deepEqual(await page.evaluate(() => { const k = document.querySelector(".kp"); return [k.scrollHeight - k.clientHeight <= 1, k.getBoundingClientRect().top >= 0, [...k.querySelectorAll(".kpf button")].some((b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().bottom > innerHeight)]; }), [true, true, false], "the popup fits too");
}, { width, height, look, setup: (w) => { w.status = "available"; w.prices = true; w.gd = [11, 12, 13, 14, 15, 16, 17, 18].map((n) => ask(w, n, { pickup_at: `${new Date().getFullYear()}-09-30T21:30:00Z`, advance: true, meter_most: true, ...(n === 11 ? { pay: "account", favourite: true, only_favourites: true, miles: 3 } : {}) })); } }));
all.push(() => check("the office's price requests: quoted at the offer, at their own price, and turned down", async ({ w, page, sees }) => {
  const bid = (n) => page.locator(`[data-bid="${id(n)}"]`); await bid(30).locator("button").click(); await pad(page).getByText("The office offers £110").waitFor(); await pad(page).getByText("Send £110").click(); await sees("accepted the price offered"); assert.deepEqual([w.last("bid").answer, w.last("bid").bid], ["accept", id(30)]);
  await type(page, bid(31).locator("button"), "125"); await pad(page).locator(".kpg").click(); await sees("your price is with the office"); assert.deepEqual([w.last("bid").answer, w.last("bid").pence], ["counter", 12500]);
  await bid(32).locator("button").click(); await pad(page).getByText("Not for me").click(); await sees("Declined"); assert.deepEqual([w.last("bid").answer, w.last("bid").bid], ["decline", id(32)]); assert.equal(await pad(page).count(), 0);
}, { setup: (w) => { w.status = "available"; w.gd = []; w.bids = [30, 31, 32].map((n) => ({ ...office(n), pay_pence: undefined, status: "sent", offer_pence: 11000, expires_at: at(0.5) })); } }));
for (const [name, more] of [["phone", {}], ["phone, old look", { look: "old" }], ["tablet", { width: 1280, height: 800 }]]) all.push(() => check(`each quote is a block of its own colour, ${name}`, async ({ page, card, shot }) => {
  await page.locator(more.width ? '[data-pi="quotes"]' : '[data-jobsub="quotes"]').click(); await card("Harley").waitFor(); if (await page.locator(".toast.on").count()) await page.locator(".toast.on").waitFor({ state: "detached" }); await shot(`quote-blocks-${name.replace(/\W+/g, "-")}`);
  const look = await page.evaluate(() => { const rgb = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number), lum = (c) => { const [r, g, b] = rgb(c).map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }, ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
    const all = [...document.querySelectorAll(".qwait, .qsent")], bg = (e) => getComputedStyle(e).backgroundColor;
    return { kinds: all.map((e) => e.classList.contains("qsent") ? "sent" : "wait"), colours: new Set(all.map(bg)).size, gaps: all.slice(1).map((e, i) => e.getBoundingClientRect().top - all[i].getBoundingClientRect().bottom), words: Math.min(...all.flatMap((e) => [...e.querySelectorAll(".qbt, .qbf, .ibr span, .ibn, .left")].map((t) => ratio(getComputedStyle(t).color, bg(e))))) }; });
  assert.deepEqual(look.kinds, ["wait", "wait", "wait", "sent"]); assert.equal(look.colours, 2); assert.ok(look.gaps.every((g) => g >= 8), `gaps ${look.gaps}`); assert.ok(look.words >= 4.5, `words ${look.words}`);
}, { height: 1400, ...more, setup: (w) => { w.status = "available"; w.prices = true; w.bids = [{ ...office(30), pay_pence: undefined, status: "sent", offer_pence: 11000, expires_at: at(0.5) }]; w.gd = [ask(w, 11, { meter_most: true }), ask(w, 12, { pickup: "The Savoy", pickup_at: at(30), advance: true }), ask(w, 13, { pickup: "Harley Street", pickup_at: at(50), advance: true, my: { pence: 1400, left: 1500 } })]; } }));

const LONG = { pickup: "University Hospitals Coventry and Warwickshire, Clifford Bridge Road, Walsgrave, Coventry CV2 2DX", dropoff: "Birmingham International Railway Station, Station Way, Birmingham B40 1PA", stops: ["Coventry Train Station"] };
for (const [name, width, height, look] of [["small phone", 360, 640, "new"], ["phone", 390, 844, "new"], ["phone, old look", 390, 844, "old"], ["narrowest tablet", 700, 1100, "new"], ["small tablet", 1024, 600, "new"], ["8 inch tablet", 1280, 800, "new"]]) all.push(() => check(`a quote's addresses have the whole width, ${name}`, async ({ page, card, shot }) => {
  await page.locator(width < 700 ? '[data-jobsub="quotes"]' : '[data-pi="quotes"]').click(); await card("David Road").waitFor(); if (await page.locator(".toast.on").count()) await page.locator(".toast.on").waitFor({ state: "detached" }); await shot(`quote-wide-${name.replace(/\W+/g, "-")}`);
  const q = await page.evaluate(() => { const c = document.querySelector(".qb"), box = (s) => c.querySelector(s).getBoundingClientRect(), b = box(".qbm > .btn"), r = box(".ibr"), f = box(".qbf"); return { under: b.top >= r.bottom, beside: f.right <= b.left && f.height <= b.height + 1, wide: r.width / c.clientWidth > .85, cut: [...c.querySelectorAll(".adk, .adp, .adc")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline").map((e) => e.textContent), height: Math.round(c.getBoundingClientRect().height) }; });
  const broke = await page.evaluate(() => { const t = document.querySelector(".qbt"), was = t.innerHTML, one = t.getBoundingClientRect().height, bad = ["30th Sep 10.30pm <small>(tomorrow)</small>", "30th Apr 10.30pm <small>(tomorrow)</small>", "22nd Mar 10.30am <small>(272 days)</small>"].filter((q) => { t.innerHTML = q; const r = t.getBoundingClientRect(); return t.scrollWidth > t.clientWidth || r.height > one + 1 || r.right > t.parentElement.getBoundingClientRect().right; }); t.innerHTML = was; return bad; });
  assert.deepEqual(broke, [], "the longest dates stay on one line, with the days off in the bracket");
  assert.match(await page.locator(".qbt").innerText(), /^\d+(st|nd|rd|th) \w+ \d+\.\d\d[ap]m \(2 days\)$/); assert.deepEqual([q.under, q.beside, q.wide, q.cut], [true, true, true, []]); assert.ok(q.height <= 190, `${q.height} high`);
}, { width, height, look, setup: (w) => { w.status = "available"; w.prices = true; w.gd = [ask(w, 11, { pickup: "52A David Road, Coventry CV1 2BW", dropoff: "Coventry Train Station, Station Square, Coventry CV1 2GT", pickup_at: at(48), miles: 1.1, favourite: true })]; } }));
for (const [name, width, height, job] of [["tablet", 1024, 600], ["tablet, short", 1024, 520], ["tablet, very short", 1024, 470], ["tablet, long words", 1024, 520, "long"], ["wide tablet, short", 1280, 560], ["narrow tablet, short", 800, 500], ["small phone, short", 360, 560], ["phone, short", 390, 660], ["phone, long words", 360, 640, "long"]]) all.push(() => check(`the Quote popup shows its buttons without scrolling, ${name}`, async ({ page, shot }) => {
  await page.locator(width < 700 ? '[data-jobsub="quotes"]' : '[data-pi="quotes"]').click(); await page.locator("[data-ibprice]").first().click(); await pad(page).getByText("whichever is less").waitFor(); await shot(`quote-popup-${name.replace(/\W+/g, "-")}`);
  const q = await page.evaluate(() => { const k = document.querySelector(".kp"), j = k.querySelector(".kpj"), stops = [...k.querySelectorAll(".kpr > div")].map((e) => e.getBoundingClientRect()), foot = [...k.querySelectorAll(".kpf button")].map((b) => b.getBoundingClientRect()); return { scrolls: j.scrollHeight - j.clientHeight > 1 || k.scrollHeight - k.clientHeight > 1, buttons: foot.length === 2 && foot.every((b) => b.top >= 0 && b.bottom <= innerHeight && b.height >= 44), keys: Math.min(...[...k.querySelectorAll(".kpn button")].map((b) => b.getBoundingClientRect().height)), beside: stops[0].top === stops[1].top, cut: [...k.querySelectorAll(".adk, .adp, .adc")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline").map((e) => e.textContent) }; });
  assert.deepEqual([q.scrolls, q.buttons], [false, true]); assert.ok(q.keys >= 36, `keys ${q.keys}`); if (!job) assert.deepEqual(q.cut, []); if (width >= 700 && height > 480) assert.equal(q.beside, true, "drop-off beside pickup");
}, { width, height, setup: (w) => { w.status = "available"; w.prices = true; w.gd = [ask(w, 11, { pickup: "52A David Road, Coventry CV1 2BW", dropoff: "Coventry Train Station, Station Square, Coventry CV1 2GT", pickup_at: at(48), miles: 1.1, favourite: true, meter_most: true, ...(job ? { ...LONG, pay: "account" } : {}) })]; } }));
for (const [name, width, height] of [["phone", 390, 844], ["small phone, short", 360, 560], ["8 inch tablet", 1280, 800]]) all.push(() => check(`another company's job: whose it is, to take and to quote for, ${name}`, async ({ w, page, card, sees, shot }) => {
  const go = (q, pi) => page.locator(width < 700 ? `[data-jobsub="${q}"]` : `[data-pi="${pi}"]`).first().click();
  await go("quotes", "quotes"); await card("Terminal 5").getByText("From Airport Cars").waitFor(); if (await page.locator(".toast.on").count()) await page.locator(".toast.on").waitFor({ state: "detached" }); await shot(`partner-quote-${name.replace(/\W+/g, "-")}`);
  await card("Terminal 5").locator("[data-ibprice]").click(); await pad(page).getByText("For Airport Cars. The dispatcher chooses. On account: don't take payment.").waitFor(); await shot(`partner-popup-${name.replace(/\W+/g, "-")}`);
  assert.equal(await page.evaluate(() => { const k = document.querySelector(".kp"), j = k.querySelector(".kpj"); return j.scrollHeight - j.clientHeight > 1 || [...k.querySelectorAll(".kpf button")].some((b) => b.getBoundingClientRect().bottom > innerHeight); }), false, "it fits");
  for (const k of "48") await pad(page).locator(`[data-kp="${k}"]`).click(); await pad(page).locator(".kpg").click(); await sees("£48 sent to the dispatcher"); assert.equal(w.last("inbox_price").pence, 4800);
  await go("", "new"); if (await page.locator('[data-ibopen][aria-expanded="false"]').count()) await page.locator("[data-ibopen]").click(); await card("Savoy").getByText("From Airport Cars").waitFor(); assert.doesNotMatch(await card("Gosford").innerText(), /From /); await shot(`partner-take-${name.replace(/\W+/g, "-")}`);
  w.gd = w.gd.filter((j) => j.ref !== "J41"); w.given = w.make(41, { pickup: "Heathrow Terminal 5", partner: "Airport Cars", pay: "account", price_pence: 4800 }); await page.getByText("Your £48 was chosen for Airport Cars's job").first().waitFor({ timeout: 30000 }); await page.locator(".linejob").getByText("From Airport Cars").first().waitFor({ state: "attached" });
}, { width, height, setup: (w) => { w.status = "available"; w.prices = true; w.gd = [w.gd[0], { ...w.gd[1], partner: "Airport Cars", pay: "account" }, ask(w, 41, { pickup: "Heathrow Terminal 5", dropoff: "Harrow", pickup_at: at(30), partner: "Airport Cars", pay: "account" })]; } }));
all.push(() => check("how far off a quote is, in UK calendar days", async ({ page }) => {
  const said = await page.evaluate(async () => { const { daysOff } = await import("./driver-quote.js"); return [["2027-01-01T23:30Z", "2027-01-01T00:35Z"], ["2027-01-02T00:10Z", "2027-01-01T23:50Z"], ["2027-01-06T21:30Z", "2027-01-01T23:50Z"], ["2027-03-29T08:00Z", "2027-03-27T23:30Z"], ["2027-06-01T23:30Z", "2027-06-01T12:00Z"]].map(([a, b]) => daysOff(a, Date.parse(b))); });
  assert.deepEqual(said, ["today", "tomorrow", "5 days", "2 days", "tomorrow"]);
}));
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
