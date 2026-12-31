// The Jobs tab: New jobs in one list, Private customers and History, on tablets and phones, in a browser against stand-ins for the servers.
//   node supabase/tests/jobs_tab.mjs [part of a name]       (SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, only = process.argv[2];
const TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, browser = await chromium.launch(), at = (h) => new Date(Date.now() + h * 36e5).toISOString(), id = (n) => `0a0a0a0a-0000-4000-8000-${String(n).padStart(12, "0")}`, LINE = id(900);
const TEN = { width: 1280, height: 800 }, EIGHT = { width: 1024, height: 640 }, PHONE = { width: 390, height: 844 };

function world() {
  const w = { calls: [], asked: [], status: "available", customers: [
    { id: id(1), name: "Mary Jones", phone: "07700 900711", pickup: "1 High Street, Barnet", note: "Two dogs", added: true, device: "ab".repeat(16) }, { id: id(2), name: "Fay Fan", phone: "07700 900700", added: false }, { id: id(3), name: "Mr Patel", phone: "07700 900733", note: "Airport most Mondays", added: true, device: "cd".repeat(16) }],
    jobs: [{ id: id(10), ref: "A110", cab: 1, cabs: 1, status: "allocated", pickup_at: at(3), pickup: "The Savoy, Strand", dropoff: "Heathrow Terminal 5", vias: [], pax: 2, bags: 2, passenger: "Pat Smith", pay_pence: 6500, pickup_lat: 51.5104, pickup_lng: -0.1204 }],
    offers: [{ id: id(20), ref: "A120", status: "offered", pickup_at: at(1), pickup: "King's Cross Station", dropoff: "Canary Wharf", vias: [], pax: 3, bags: 1, pay_pence: 4200, expires_at: at(0.2), cab: 1, cabs: 1 }],
    bids: [{ id: id(30), ref: "Q14", status: "sent", pickup_at: at(30), pickup: "Claridge's, Brook Street", dropoff: "Gatwick South", vias: [], pax: 4, bags: 4, offer_pence: 11000, expires_at: at(0.5) }],
    gd: [{ id: id(40), ref: "J40", pickup: "Paddington Station", pickup_lat: 51.51, pickup_lng: -0.17, dropoff: "Luton Airport", stops: [], pickup_at: at(26), people: 2, bags: 2, price_kind: "fixed", price_pence: 8800, booked_at: at(-1), held: false }],
    office: [{ kind: "office", id: id(50), firm: "Test Cabs", ref: "A098", at: at(-20), pickup: "Euston Station", dropoff: "Kew Gardens", pence: 3800 }, { kind: "office", id: id(51), firm: "Test Cabs", ref: "A091", at: at(-49), vip: true, pence: 9000 },
      { kind: "office", id: id(52), firm: "Test Cabs", ref: "A090", at: at(-52), pickup: "Harley Street", dropoff: "Richmond", pence: 5500, outcome: "no_show" }, { kind: "own", id: id(53), at: at(-24), pence: 4000 }],
    older: [{ kind: "office", id: id(54), firm: "Test Cabs", ref: "A050", at: at(-24 * 40), pickup: "Tate Modern", dropoff: "Wembley", pence: 4400 }],
    past: [{ id: id(60), ref: "J31", pickup: "12 Gosford Street", dropoff: "St Pancras Station", pickup_at: at(-22), price_kind: "fixed", price_pence: 1850 }, { id: id(61), ref: "J30", pickup: "Bank", dropoff: "", pickup_at: at(-50), price_kind: "meter", price_pence: null }] };
  const tools = () => ({ sticker: "MAWZBDTG", sticker_url: "https://example.com/cab.html#MAWZBDTG", remind_mins: [60], doc_alerts: true, docs: {}, cab: { name: "Ann Driver" }, langs: [], own: [], fans: [], ratings: { stars: null, count: 0, recent: [] },
    log: { year: 2026, from: "2026-04-06", to: "2027-04-05", fares_pence: 0, tips_pence: 0, costs_pence: 0, miles: 0, jobs: 0, days: 0 }, invite: null, profile: {}, going: null, mates: [], cover_auto: true, receipts: [], invoices: [], accounts: [], ...(w.customers ? { customers: w.customers } : {}) });
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: w.status, busy: false, jobs: w.jobs, offers: w.offers, bids: w.bids, inbox: [], boss: w.boss ?? null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, lines: { on: false }, dispatch: { on: true, topic: null, inbox: LINE, inbox_why: null, waiting: [], ring: null } });
  w.answer = (b) => {
    w.calls.push(b); if (b.k && !b.t && b.action === "home") return [200, home()];
    if (b.action === "status") w.status = b.on ? "available" : "off today";
    if (["home", "status"].includes(b.action)) return [200, { taxicode: { code: "AAAA", name: "Ann Driver", asks: [], joins: [] }, firms: [{ company_id: id(9), firm: "Test Cabs", home: home() }] }];
    if (b.action === "history") return w.down ? [500, { error: "no" }] : [200, { jobs: Date.parse(b.to) > Date.now() - 864e5 ? w.office : w.older }];
    if (b.action === "customer_save") { const c = { id: id(4), added: true, device: "ef".repeat(16), ...b.customer }; w.customers.push(c); return [200, { id: c.id, tools: tools() }]; }
    if (b.action === "tools") return [200, { tools: tools() }];
    return [200, { ok: true }];
  };
  w.signin = (b) => { w.calls.push(b); return b.action === "signin_start" ? [200, { sent: true, to: "a***@example.com" }] : b.pin === "123456" ? [200, { key: "c".repeat(64) }] : [400, { error: "That code isn't right" }]; };
  w.dispatcher = (b) => {
    w.asked.push(b); if (b.action === "inbox_history") return w.gdOld ? [400, { ok: false, error: "The action must be…" }] : w.gdDown ? [500, {}] : [200, { ok: true, past: Date.parse(b.to) > Date.now() - 864e5 ? w.past : [] }];
    return [200, { ok: true, jobs: w.gd }];
  };
  w.last = (a) => w.calls.findLast((c) => c.action === a); w.count = (a) => w.calls.filter((c) => c.action === a).length;
  return w;
}
async function check(name, f, { size = TEN, look = "new", setup, link = false } = {}) {
  if (only && !name.includes(only)) return;
  const w = world(), errors = []; setup?.(w);
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block" }), page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const u = new URL(r.request().url()), h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    const to = u.pathname.endsWith("/driver-line") ? w.dispatcher : u.pathname.endsWith("/driver") ? w.answer : u.pathname.endsWith("/taxicode") ? w.signin : null; if (!to) return r.abort();
    const [status, json] = to(r.request().postDataJSON() ?? {}); return r.fulfill({ status, headers: h, json }); });
  await page.goto(`${site}/driver-app.html?look=${look}${link ? "&k=firm-link-key-0123456789" : `#t=${"a".repeat(64)}`}`); await page.locator('[data-t="offers"]').waitFor(); if (size.width < 700) await page.locator('[data-t="offers"]').click();
  const main = page.locator("#main"), sees = (t) => main.getByText(t).first().waitFor(), pi = (i) => page.locator(`[data-pi="${i}"]`).click();
  const shot = async (n) => { if (SHOTS) { await page.waitForTimeout(400); await page.evaluate(() => document.querySelectorAll(".toast").forEach((t) => t.classList.remove("on"))); await page.screenshot({ path: join(SHOTS, `${n}.png`) }); } };
  try { await f({ w, page, main, sees, pi, shot }); assert.deepEqual(errors, []); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "too wide"); console.log(`ok  ${name}`); }
  catch (e) { await page.screenshot({ path: "/tmp/failed-tab.png" }).catch(() => {}); console.error(`FAILED  ${name}`, errors, e.message); process.exitCode = 1; } finally { await ctx.close(); }
}
const all = [];
for (const [inch, size] of [["10 inch", TEN], ["8 inch", EIGHT]]) all.push(() => check(`one list of new jobs, ${inch}`, async ({ page, main, sees, pi, shot }) => {
  await sees("King's Cross Station"); await sees("Paddington Station"); assert.deepEqual(await page.$$eval("[data-pi]", (b) => b.map((x) => x.innerText.trim().split("\n")[0])), ["New jobs", "Quotes", "My jobs", "My customers", "History"]);
  const text = await main.innerText(), order = ["King's Cross", "My way", "Paddington"].map((t) => text.indexOf(t)); assert(order.every((n, i) => n >= 0 && (!i || n > order[i - 1])), `the order: ${order}`);
  assert.equal(await main.getByText("Claridge").count(), 0, "a quote is only in Quotes"); assert.equal(await page.locator('[data-pi="new"] .n').innerText(), "2"); assert.equal(await page.locator('[data-pi="quotes"] .n').innerText(), "1"); await shot(`new-jobs-${size.width}`);
  await pi("quotes"); await sees("Claridge's"); assert.equal(await main.locator(".ibg .quote").count(), 1); assert.equal(await main.getByText("Paddington").count(), 0); await shot(`quotes-${size.width}`); await pi("new");
  await main.locator(".wayb").click(); await main.locator("#gtf").waitFor(); await main.locator(".bk").click(); await sees("King's Cross Station"); await pi("mine"); await sees("Pat Smith"); await shot(`my-jobs-${size.width}`);
}, { size }));
for (const [name, size] of [["tablet", TEN], ["small tablet", EIGHT], ["phone", PHONE]]) all.push(() => check(`the clearer names, ${name}: giving jobs out isn't called New jobs, and the Diary's page is Booked`, async ({ page, main, sees, shot }) => {
  const boss = page.locator('#tabs [data-t="boss"]'); assert.match(await boss.innerText(), /^Give out jobs/); assert(await boss.evaluate((b) => b.scrollWidth <= b.clientWidth + 1), "it fits"); await boss.click(); await sees("Nothing waiting"); await shot(`names-give-out-${size.width}`);
  if (size !== PHONE) { await page.locator('[data-t="rota"]').click(); assert.equal(await page.locator('[data-pi="jobs"]').innerText(), "Booked"); await shot(`names-diary-${size.width}`); }
}, { size, setup: (w) => { w.boss = { cabs: [], enquiries: [], drivers: [] }; } }));
all.push(() => check("nothing new", async ({ sees }) => { await sees("No new jobs"); }, { setup: (w) => { w.offers = []; w.bids = []; w.gd = []; w.jobs = []; } }));
all.push(() => check("private customers: open one, and add one", async ({ w, page, sees, pi, shot }) => {
  await pi("people"); await sees("Mary Jones"); await sees("Fay Fan"); await shot("private"); await page.locator(`[data-cup="${id(1)}"]`).click(); await page.locator("#chat").getByText("No messages yet").waitFor(); await shot("private-nothing-yet"); await page.locator("#chat [data-more]").click(); await page.getByText("Add a booking for Mary").waitFor(); await page.locator('dialog [value="close"]').click();
  await page.locator("#main [data-cunew]").click(); await page.fill('[name="cname"]', "Jo Fox"); await page.fill('[name="phone"]', "07700900744"); await page.locator('dialog [value="save"]').click(); await page.getByText("Send Jo their own booking link").waitFor(); await page.locator('dialog [value="close"]').last().click(); await sees("Jo Fox"); assert.equal(w.count("customer_save"), 1);
}));
all.push(() => check("history: every kind of booking, and earlier ones", async ({ w, page, main, sees, pi, shot }) => {
  await pi("past"); await sees("Kew Gardens"); await sees("12 Gosford Street"); await sees("VIP job"); await sees("No-show"); await sees("Meter fare"); await sees("Your own booking"); await shot("history");
  const text = await main.innerText(); assert(text.indexOf("Kew Gardens") < text.indexOf("Harley Street"), "newest first"); assert.equal(await main.getByText("Tate Modern").count(), 0);
  await main.locator("[data-pastmore]").click(); await sees("Tate Modern"); const [a, b] = w.calls.filter((c) => c.action === "history"); assert.equal(b.to, a.from, "the month before, with no gap"); assert.equal(await main.locator(".jx.done").count(), 7);
  assert.equal(w.asked.filter((q) => q.action === "inbox_history").length, 2);
}));
all.push(() => check("history: General Dispatcher without it yet, or not answering", async ({ w, page, main, sees, pi }) => {
  await pi("past"); await sees("Kew Gardens"); assert.equal(await main.getByText("may be missing").count(), 0);
  w.gdOld = false; w.gdDown = true; await page.reload(); await pi("past"); await sees("its jobs may be missing"); await sees("Kew Gardens");
}, { setup: (w) => { w.gdOld = true; } }));
all.push(() => check("history: no signal, then again", async ({ w, page, main, sees, pi }) => { await pi("past"); await sees("Can't load your history"); w.down = false; await main.locator("[data-pastagain]").click(); await sees("Kew Gardens"); }, { setup: (w) => { w.down = true; } }));
all.push(() => check("a passenger on board: no names, no history", async ({ page, main, sees, pi }) => {
  await pi("people"); await sees("your customers are hidden"); assert.equal(await main.getByText("Mary Jones").count(), 0); await main.locator("[data-cunew]").waitFor(); await pi("past"); await sees("your history is hidden");
}, { setup: (w) => { Object.assign(w.jobs[0], { on_way_at: at(-1), arrived_at: at(-0.5), pob_at: at(-0.2) }); } }));
for (const look of ["new", "old"]) all.push(() => check(`a phone, ${look} look: both from buttons under the jobs`, async ({ page, main, sees, shot }) => {
  await main.locator('[data-jobsub="quotes"]').click(); await sees("Claridge's"); await sees("King's Cross Station"); await shot(`phone-quotes-${look}`); await main.locator('[data-jobsub=""]').click(); assert.equal(await main.getByText("Claridge's").count(), 0, "a quote is only in Quotes"); await shot(`phone-jobs-${look}`);
  if (look === "old") await page.locator('[data-t="jobs"]').click();
  await main.locator('[data-jobsub="past"]').click(); await sees("Kew Gardens"); await shot(`phone-history-${look}`); await main.locator('[data-jobsub=""]').click(); await main.locator('[data-jobsub="people"]').click(); await sees("Mary Jones"); await shot(`phone-private-${look}`);
  if (look === "new") await sees("King's Cross Station");   // an offer still shows
  await page.locator(`[data-t="${look === "old" ? "jobs" : "offers"}"]`).click(); await sees("Pat Smith");
}, { size: PHONE, look }));
for (const [name, size, look] of [["tablet", TEN, "new"], ["phone", PHONE, "new"], ["phone old", PHONE, "old"]]) all.push(() => check(`here with a firm's link: Private says why, and signs in on the spot, ${name}`, async ({ w, page, main, sees, pi, shot }) => {
  const open = async () => { if (size === TEN) return pi("people"); await page.locator(`[data-t="${look === "old" ? "jobs" : "offers"}"]`).click(); await main.locator('[data-jobsub="people"]').click(); }, file = name.replace(" ", "-");
  await open(); await sees("they stay yours whichever firm"); await main.getByText("Get a TaxiCode").waitFor(); await shot(`sign-in-${file}`); await main.locator("[data-tcin]").click();
  const dlg = page.locator("dialog"); await dlg.locator('[name="code"]').fill("aaaa"); await dlg.getByText("Email me a sign-in code").click(); await dlg.getByText("We've emailed a code to a***@example.com").waitFor(); assert.equal(w.last("signin_start").code, "AAAA"); await shot(`sign-in-code-${file}`);
  await dlg.locator('[name="pin"]').fill("000000"); await dlg.locator("#pinf button").click(); await page.getByText("That code isn't right").first().waitFor(); await dlg.locator('[name="pin"]').fill("123456"); await dlg.locator("#pinf button").click();
  await page.waitForFunction(() => location.hash.includes("cccc") && !document.querySelector("dialog")); await page.locator('[data-t="offers"]').waitFor(); assert(page.url().includes("k=firm-link"), "the firm's link is kept");
  await open(); await sees("Mary Jones");
}, { size, look, link: true }));
await Promise.all([0, 1, 2].map(async () => { while (all.length) await all.shift()(); }));
await browser.close(); http.close();
