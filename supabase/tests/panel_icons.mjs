// The icons along the top of a tablet's panel, and passing a job on to the TaxiCode club, in a browser against a stand-in for the driver function (092).
// The rules themselves are in pass_office_jobs.sql. Needs Node 22 and Playwright with its Chromium:
//   node supabase/tests/panel_icons.mjs        (SHOTS=folder saves pictures; a word after it runs only the checks with that in their name)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS;
const TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, browser = await chromium.launch();
const at = (h) => new Date(Date.now() + h * 36e5).toISOString(), on = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), id = (n) => `0a0a0a0a-0000-4000-8000-${String(n).padStart(12, "0")}`;
const F1 = id(1), F2 = id(2);
const job = (n, h, more) => ({ id: id(n), ref: `A10${n}`, cab: 1, cabs: 1, status: "allocated", pickup_at: at(h), pickup: "The Savoy, Strand", dropoff: "Heathrow Terminal 5", vias: [], pax: 2, bags: 2, passenger: "Pat Smith", pay_pence: 6500, fare_pence: 7000, pickup_lat: 51.5104, pickup_lng: -0.1204, ...more });

function world() {
  const w = { calls: [], club: 2, d1: { status: "available" }, pay: null, result: { status: "paid" }, asked: false, asks: [],
    jobs: [job(10, 2, { notes: "Meet at the river entrance" }), job(11, 26, { pickup: "Paddington Station", dropoff: "Luton Airport", pay_pence: 8800 })],
    offers: [{ id: id(20), ref: "A120", status: "offered", pickup_at: at(1), pickup: "King's Cross Station", dropoff: "Canary Wharf", vias: [], pax: 3, bags: 1, pay_pence: 4200, expires_at: at(0.2), cab: 1, cabs: 1 }],
    bids: [{ id: id(30), ref: "Q14", status: "sent", pickup_at: at(30), pickup: "Claridge's", dropoff: "Gatwick South", vias: ["Victoria Station"], pax: 4, bags: 4, offer_pence: 11000, expires_at: at(0.5), flight: "BA117" }],
    own: [{ id: id(40), status: "booked", source: "driver", pickup_at: at(5), pickup: "Harley Street", dropoff: "Richmond", passenger: "Mrs Lane", phone: "447700900699", price_pence: 5500, created_at: at(-5) },
      { id: id(41), status: "asked", source: "driver", pickup_at: at(50), pickup: "Chelsea Harbour", dropoff: "City Airport", passenger: "Jo Fox", phone: "447700900698", price_pence: null, created_at: at(-1) }],
    mates: [{ code: "BBBB", name: "Bob Driver", status: "yes", phone: "447700900602", going: null }, { code: "CCCC", name: "Cat Driver", status: "yes", phone: "447700900603", going: { q: "Croydon" } }, { code: "DDDD", name: "Dee Driver", status: "asks_me", phone: null, going: null }] };
  const tools = () => ({ sticker: "MAWZBDTG", sticker_url: "https://example.com/cab.html#MAWZBDTG", remind_mins: [60], doc_alerts: true, docs: { badge_expiry: on(400), licence_expiry: on(300), vehicle_licence_expiry: on(21), insurance_expiry: on(9), mot_expiry: on(120), service_due: null, tax_due: on(90) }, cab: { name: "Ann Driver" }, langs: ["fr", "es"], own: w.own, fans: [], ratings: { stars: 4.9, count: 12, recent: [] },
    log: { year: 2026, from: "2026-04-06", to: "2027-04-05", fares_pence: 0, tips_pence: 0, costs_pence: 0, miles: 0, jobs: 0, days: 0, today: { fares_pence: 14200, tips_pence: 500, jobs: 4 }, week: { fares_pence: 81000, tips_pence: 2100, jobs: 21 }, month: { fares_pence: 310000, tips_pence: 9000, jobs: 80 } },
    invite: { url: "https://example.com/i", invited: [], earned: 0, given: 0 }, profile: {}, going: null, mates: w.mates, cover_auto: true, receipts: [], invoices: [], accounts: [] });
  const home = (company, more) => ({ name: "Ann Driver", company, status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "02079460000",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false }, passes: { on: true, club: w.club, asking: [], asks: [], done: [] }, ...more });
  const one = () => home("Test Cabs", { jobs: w.jobs, offers: w.offers, bids: w.bids, rota: [{ id: id(50), mine: true, kind: "holiday", s: at(72), e: at(96), note: "" }],
    passes: { on: true, club: w.club, asking: w.asked ? [{ cab: id(10), until: at(1), who: [{ name: "Bob Driver", no: true }, { name: "Cat Driver", no: false }] }] : [], asks: [], done: [{ ref: "A099", pickup_at: at(7), pickup: "Euston Station", to: "Bob Driver", back: false }] } });
  const two = () => home("Other Cabs", { passes: { on: true, club: 1, asking: [], asks: w.asks, done: [] }, jobs: w.taken ?? [] });
  const everyone = () => ({ taxicode: { code: "AAAA", name: "Ann Driver", asks: [], joins: [] }, firms: [{ company_id: F1, firm: "Test Cabs", home: one() }, { company_id: F2, firm: "Other Cabs", home: two() }] });
  w.answer = (b) => {
    w.calls.push(b); const o = w.own.find((x) => x.id === b.id), h = () => (b.firm === F2 ? two() : one());
    if (["home", "status"].includes(b.action)) return everyone();
    if (b.action === "accept") { const f = w.offers.shift(); w.jobs.unshift(job(20, 1, { ...f, status: "allocated", passenger: "Al Reed" })); return { result: "accepted", home: h() }; }
    if (b.action === "step") { const j = w.jobs.find((x) => x.id === b.cab); j[{ on_way: "on_way_at", arrived: "arrived_at", pob: "pob_at", done: "done_at" }[b.step]] = at(0); if (b.step === "done") j.status = "done"; return everyone(); }
    if (b.action === "cab_pass") { w.asked = true; return { result: "asking", asked: 2, home: h() }; }
    if (b.action === "cab_pass_stop") { w.asked = false; return { result: "stopped", home: h() }; }
    if (b.action === "cab_pass_answer") { w.asks = []; if (b.yes) w.taken = [job(60, 4, { ref: "B7" })]; return { result: b.yes ? "accepted" : "declined", home: h() }; }
    if (b.action === "cab_back") { w.jobs = w.jobs.filter((x) => x.id !== b.cab); return { result: "back", home: h() }; }
    if (b.action === "own_pass") { Object.assign(o, { pass_was: o.status, status: "passing", asking: ["BBBB", "CCCC"], pass_until: at(1) }); return { ok: true, asking: 2, tools: tools() }; }
    if (b.action === "own_arrived") { if (!b.anyway) return { ask: "far", m: 1700, tools: tools() }; Object.assign(o, { arrived_at: at(0), no_show_from: at(0.35) }); return { ok: true, tools: tools() }; }
    if (b.action === "own_no_show") { Object.assign(o, { status: "no_show", no_show_at: at(0), no_show_check: "disputed" }); return { ok: true, tools: tools() }; }
    if (b.action === "own_show_undo") { Object.assign(o, { status: "booked", no_show_at: null }); return { ok: true, tools: tools() }; }
    if (b.action === "own_set") { w.own = w.own.filter((x) => x !== o); return { changed: 1, tools: tools() }; }
    if (b.action === "pass_cancel") { o.status = o.pass_was; return { ok: true, tools: tools() }; }
    if (b.action === "mate_answer") { w.mates.find((m) => m.code === b.code).status = b.yes ? "yes" : "no"; return { ok: true, tools: tools() }; }
    if (b.action === "mate_ask") { w.mates.push({ code: b.code, name: "Eve Driver", status: "asked", phone: null, going: null }); return { ok: true, tools: tools() }; }
    if (b.action === "history") return { jobs: w.past ?? [{ kind: "office", id: id(80), firm: "Test Cabs", ref: "A098", at: at(-26), pickup: "Euston Station", dropoff: "Kew Gardens", pence: 3800 }] };
    if (b.action === "tools") return { tools: tools() };
    if (b.action === "card") return w.card ?? { linked: true, reader: "Solo 1234", ready: true, account: "Ann" };
    if (b.action === "card_charge") { w.pay = { id: "pay-1", pence: b.pence, tip: b.tip ?? 0 }; return { ...w.pay, status: "sent", asked: false }; }
    if (b.action === "card_check") return { ...w.pay, ...w.result };
    if (b.action === "perks") return { perks: [] };
    if (b.action === "rank_cabs") return { counts: {} };
    if (b.action === "rank_reports") return { reports: {} };
    if (b.action === "busy") return { items: [{ id: "e1", kind: "event", title: "Show ends 22:30", detail: "The O2", lat: 51.5, lng: 0, miles: 2 }] };
    return { ok: true };
  };
  w.last = (a) => w.calls.findLast((c) => c.action === a);
  return w;
}

const only = process.argv[2] && new RegExp(process.argv[2]), EIGHT = { width: 1024, height: 640 }, TEN = { width: 1280, height: 800 };
async function check(name, f, { size = EIGHT, look = "new", setup } = {}) {
  if (only && !only.test(name)) return;
  const w = world(), errors = []; setup?.(w);
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block", geolocation: { latitude: 51.5117, longitude: -0.1232 }, permissions: ["geolocation"] }), page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => { w.said = d.message(); d.accept(); });
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const u = new URL(r.request().url()), h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    return u.pathname.endsWith("/driver") ? r.fulfill({ headers: h, json: w.answer(r.request().postDataJSON() ?? {}) }) : r.abort(); });
  await page.goto(`${site}/driver-app.html?look=${look}#t=${"a".repeat(64)}`); await page.locator("#onoff button.on").waitFor();
  const shot = async (n) => { if (SHOTS) { await page.evaluate(() => document.querySelectorAll(".toast").forEach((t) => t.remove())); await page.screenshot({ path: join(SHOTS, `${size.width}-${n}.png`) }); } };
  const x = { w, page, shot, sees: (t) => page.locator("#main").getByText(t).first().waitFor({ timeout: 8000 }), toast: (t) => page.locator(".toast").getByText(t).first().waitFor({ timeout: 8000 }),
    // a tab, and one of its icons
    open: async (tab, icon) => { if (!(await page.locator(`#tabs [data-t="${tab}"]`).evaluate((b) => b.classList.contains("on")))) await page.locator(`#tabs [data-t="${tab}"]`).click(); if (icon) await page.locator(`[data-pi="${icon}"]`).click(); await page.locator(`.pn[data-pane="${tab}.${icon ?? ""}"], .pn`).first().waitFor(); },
    tap: (q) => page.locator(`#main ${q}`).first().click(),
    // how far the panel has to be scrolled, and anything wider than it
    scroll: () => page.evaluate(() => document.documentElement.scrollHeight - innerHeight),
    wide: () => page.evaluate(() => { const m = document.querySelector("#main").getBoundingClientRect(); return [...document.querySelectorAll("#main *, #pani *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > m.right + 1 || r.left < m.left - 1); }).map((e) => e.outerHTML.slice(0, 120)); }) };
  try { await f(x); assert.deepEqual(errors, []); console.log(`ok  ${name}`); }
  catch (e) { await page.screenshot({ path: "/tmp/failed.png" }).catch(() => {}); console.error(`FAILED  ${name}`, errors); throw e; } finally { await ctx.close(); }
}

const PANES = { offers: ["new", "quotes", "mine", "people", "past"], pay: ["take", "today", "earn", "reader"], rota: ["jobs", "ask", "cover", "off", "remind"], ranks: ["near", "find", "busy", "air", "fare"], me: ["prof", "docs", "club", "set"] };
for (const [inch, size] of [["8 inch", EIGHT], ["10 inch", TEN]]) await check(`every icon shows its page, ${inch}`, async ({ page, open, shot, wide }) => {
  for (const [tab, icons] of Object.entries(PANES)) {
    await open(tab); assert.deepEqual(await page.$$eval("[data-pi]", (all) => all.map((b) => b.dataset.pi)), icons);
    for (const i of icons) {
      await open(tab, i); await page.waitForTimeout(150);
      assert.equal(await page.locator(".pn").getAttribute("data-pane"), `${tab}.${i}`); assert.equal(await page.locator("[data-pi].on").getAttribute("data-pi"), i);
      assert((await page.locator(".pn").innerText()).trim().length > 3, `${tab}.${i} is empty`); assert.deepEqual(await wide(), [], `${tab}.${i}`); await shot(`${tab}-${i}`);
    }
  }
}, { size });
for (const size of [{ width: 1024, height: 552 }, EIGHT, TEN]) await check(`a card payment fits on one screen, ${size.width} by ${size.height}`, async ({ w, page, open, tap, scroll, sees }) => {
  await open("pay"); assert((await scroll()) <= 0, `scrolls by ${await scroll()}`);
  await tap('[data-pick="split"]'); assert((await scroll()) <= 0); await tap('[data-split="1"]');
  await tap('[data-pick="tip"]'); await tap('[data-ptip="200"]'); for (const k of ["1", "8", "6", "0"]) await tap(`[data-key="${k}"]`);
  await tap('[data-take="card"]'); await sees("Paid by card"); assert((await scroll()) <= 0);
  assert.deepEqual([w.last("card_charge").pence, w.last("card_charge").tip], [1860, 200]); await tap("#paynext"); assert.equal(await page.locator(".payled output").innerText(), "£0.00");
}, { size });
for (const look of ["new", "old"]) for (const size of [{ width: 360, height: 740 }, { width: 390, height: 844 }, EIGHT, TEN]) await check(`a clock at the top, and the TaxiCode only in Me, ${look} look, ${size.width} wide`, async ({ page, open, shot }) => {
  const top = () => page.locator("header").innerText(); assert.doesNotMatch(await top(), /AAAA/);
  if (look === "new") {
    await page.clock.setFixedTime(new Date(2026, 0, 5, 9, 7)); await page.waitForFunction(() => document.querySelector("#led").textContent === "09:07");
    await page.clock.setFixedTime(new Date(2026, 0, 5, 20, 48)); await page.waitForFunction(() => document.querySelector("#led").textContent === "20:48");
    assert(await page.evaluate(() => { const a = document.querySelector("#led").getBoundingClientRect(), b = document.querySelector(".tled").getBoundingClientRect(); return a.width > 40 && a.left >= b.left && a.right <= b.right && document.documentElement.scrollWidth <= innerWidth; }), "the clock doesn't fit");
  }
  await shot(`${look}-jobs`); await page.locator(`#tabs [data-t="me"]`).click(); await page.locator("#mycode").getByText("AAAA").waitFor(); assert.doesNotMatch(await top(), /AAAA/); await shot(`${look}-me`);
}, { size, look });
await check("a split fare, card then cash", async ({ w, open, tap, sees }) => {
  await open("pay"); await tap('[data-pick="split"]'); await tap('[data-split="2"]'); for (const k of ["2", "0", "00"]) await tap(`[data-key="${k}"]`);
  await tap('[data-take="card"]'); await sees("Passenger 2 of 2"); assert.equal(w.last("card_charge").pence, 1000); await tap('[data-take="cash"]'); await sees("Paid by 2 passengers");
});
await check("no card reader yet: Set up card in place of Card, and cash still works", async ({ open, tap, sees, page }) => {
  await open("pay"); await sees("Set up card"); await tap('[data-key="9"]'); await tap('[data-key="00"]'); await tap('[data-take="cash"]'); await sees("Paid in cash"); await tap("#paynext"); await open("pay", "today"); await sees("£9.00"); assert(await page.locator(".pn .rw").count());
}, { setup: (w) => { w.card = { linked: false, oauth: true }; } });
await check("an offer, then the job: My jobs opens by itself, and the next step", async ({ w, page, open, tap, sees }) => {
  await open("offers"); await sees("King's Cross Station"); await tap("[data-yes]"); await sees("Al Reed");
  assert.equal(await page.locator("[data-pi].on").getAttribute("data-pi"), "mine"); assert.equal(w.offers.length, 0);
  await tap('[data-step="on_way"]'); await page.locator("#main [data-arrive]").waitFor(); await sees("Luton Airport"); const later = page.locator(`#job-${id(11)}`), pay = later.locator("[data-payjob]");
  assert(!await pay.isVisible(), "a later job keeps its buttons under Options"); await later.locator("summary").click(); await pay.waitFor();
});
await check("pass an office job on, see who's asked, take it back, give it back to the office", async ({ w, page, open, tap, sees, toast, shot }) => {
  await open("offers", "mine"); await tap("[data-pass]"); await toast("Asking 2 drivers"); assert.equal(w.last("cab_pass").cab, id(10)); await tap('[data-pgo="rota.cover"]'); await sees("Cat Driver"); await sees("Can't"); await shot("asking");
  await tap("[data-pstop]"); await toast("Taken back"); await open("offers", "mine"); await tap("[data-pback]"); await toast("Given back"); assert.match(w.said, /back to the office/); assert.equal(await page.locator(`#job-${id(10)}`).count(), 0);
});
await check("nobody in the club works for that office: straight to the club page", async ({ w, page, open, tap, toast, sees }) => {
  await open("offers", "mine"); await tap("[data-pass]"); await toast("Nobody in your club"); await sees("TaxiCode Club"); assert.equal(w.last("cab_pass"), undefined);
  await page.locator("#mateadd input").fill("EEEE"); await page.locator("#mateadd button").click(); await sees("Eve Driver"); await tap('[data-mans="DDDD"][data-yes="1"]'); await page.waitForTimeout(200); assert.equal(w.last("mate_answer").yes, true);
}, { setup: (w) => { w.club = 0; } });
const ASK = { id: id(70), from: "Bob Driver", until: at(1), ref: "B7", vip: false, pickup_at: at(4), pickup: "Tate Modern", dropoff: "Wembley", vias: [], pax: 1, bags: 0, pay_pence: 5000 };
await check("another firm's job, passed to me: Accept puts it in the diary under that firm", async ({ w, open, tap, sees, toast }) => {
  await open("rota", "ask"); await sees("Tate Modern"); await tap("[data-pans][data-y='1']"); await toast("The job is yours"); assert.deepEqual([w.last("cab_pass_answer").firm, w.last("cab_pass_answer").pass], [F2, id(70)]);
  await open("rota", "jobs"); await sees("Heathrow Terminal 5"); await open("offers", "mine"); await sees("Pat Smith");
}, { setup: (w) => { w.asks = [ASK]; } });
const MINE = (more) => ({ id: id(40), status: "booked", source: "favourite", pickup_at: at(0.2), pickup: "Bank EC3V 3LA", dropoff: "Kew", passenger: "Fay Fan", phone: "447700900700", price_pence: 3000, created_at: at(-5), arrived_at: null, no_show_at: null, there_at: null, ...more });
for (const size of [{ width: 360, height: 740 }, EIGHT, TEN]) await check(`Arrived, the wait, No-show and taking it back, ${size.width} wide`, async ({ w, page, tap, sees, toast, shot }) => {
  await page.locator('#tabs [data-t="rota"]').click(); const wide = async () => assert((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, "too wide");
  await tap('[data-show="own_arrived"]'); await toast("Your waiting time has started"); assert.deepEqual(w.calls.filter((c) => c.action === "own_arrived").map((c) => c.anyway ?? false), [false, true]); assert.match(w.said, /0\.9|1\.\d miles/); await sees("Arrived");
  assert(await page.locator('[data-show="own_no_show"]').isDisabled(), "not before the wait is over"); await page.getByText(/^No-show from \d\d:\d\d$/).waitFor(); await wide(); await shot(`own-arrived-${size.width}`);
  w.own[0].no_show_from = at(-0.01); w.own[0].there_at = at(0); await page.reload(); await page.locator('#tabs [data-t="rota"]').click(); await sees("they're here"); await tap('[data-show="own_no_show"]:enabled'); await toast("Marked as a no-show"); await sees("Your passenger says they were there"); await wide(); await shot(`own-no-show-${size.width}`);
  assert.equal(await page.locator("[data-own]").count(), 0, "nothing to edit on a no-show"); await tap('[data-show="own_show_undo"]'); await toast("Undone"); await tap('[data-show="done"]'); await toast("Marked done"); assert.equal(w.last("own_set").status, "done");
}, { size, setup: (w) => { w.own = [MINE()]; } });
await check("no Arrived button hours before, or while TaxiCode doesn't have it yet", async ({ page, open }) => {
  await open("rota", "jobs"); await page.locator(`[data-own="${id(40)}"], [data-pdiary="${id(40)}"]`).first().waitFor(); assert.equal(await page.locator("[data-show]").count(), 0);
}, { setup: (w) => { const { arrived_at, ...old } = MINE(); w.own = [MINE({ pickup_at: at(3) }), { ...old, id: id(41) }]; } });
await check("my own booking: one tap asks the whole club", async ({ w, open, tap, sees, toast }) => {
  await open("rota", "jobs"); await tap(`[data-pdiary="${id(40)}"]`); await tap("[data-ppass]"); await toast("Asking 2 drivers"); assert.deepEqual([w.last("own_pass").id, w.last("own_pass").to], [id(40), undefined]); await open("rota", "cover"); await sees("Bob Driver"); await tap("[data-pcx]"); await toast("Taken back");
});
await check("a page from a tile, and the way back", async ({ page, open, tap, sees }) => {
  await open("me"); for (const p of ["ratings", "sticker", "who"]) { await tap(`[data-pdeep="${p}"]`); assert((await page.locator(".dp").innerText()).length > 20); await tap(".bk"); await sees("Languages"); }
});
await check("the X closes the panel, a tab opens it at its first icon", async ({ page, open }) => {
  await open("ranks", "fare"); await page.locator("#panc").click(); assert(await page.locator("#main").isHidden()); await page.locator('#tabs [data-t="ranks"]').click(); assert.equal(await page.locator("[data-pi].on").getAttribute("data-pi"), "near");
});
for (const look of ["new", "old"]) await check(`a phone, ${look} look: the long pages as before, with Pass on and the club's asks`, async ({ w, page, tap, sees, toast }) => {
  assert(await page.locator("#pani").isHidden()); await page.locator('#tabs [data-t="rota"]').click(); await sees("Bob Driver"); await tap("[data-pans][data-y='0']"); await toast("Said no");
  await page.locator(`#tabs [data-t="${look === "new" ? "offers" : "jobs"}"]`).click(); await tap("[data-pass]"); await toast("Asking 2 drivers"); await tap("[data-pstop]"); await toast("Taken back"); assert(w.last("cab_pass_stop"));
}, { size: { width: 412, height: 900 }, look, setup: (w) => { w.asks = [ASK]; } });
await browser.close(); http.close();
