// A driver's own private customers: the list and booking links in the driver app, and the page a customer opens, in a browser against a stand-in for the server.
// The rules themselves are in taxicode-server (supabase/tests/customers.sql). Needs Node 22 and Playwright with its Chromium:
//   node supabase/tests/customers.mjs        (SHOTS=folder saves pictures; a word after it runs only the checks with that in their name)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, only = process.argv[2];
const TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, browser = await chromium.launch(), LINK = "ab".repeat(16), id = (n) => `0a0a0a0a-0000-4000-8000-00000000000${n}`;
const mary = { id: id(1), name: "Mary Jones", phone: "07700900711", email: null, pickup: "1 High Street, Barnet", note: "Two dogs", added: true, device: LINK };
const fay = { id: id(2), name: "Fay Fan", phone: "07700900700", email: null, pickup: null, note: null, added: false, device: null };

function world() {
  const w = { calls: [], customers: [], own: [], me: null, bookings: [] };
  const tools = () => ({ sticker: "MAWZBDTG", sticker_url: "https://example.com/cab.html#MAWZBDTG", remind_mins: [60], doc_alerts: true, docs: {}, cab: { name: "Ann Driver" }, langs: [], own: w.own, fans: [], ratings: { stars: null, count: 0, recent: [] },
    log: { year: 2026, from: "2026-04-06", to: "2027-04-05", fares_pence: 0, tips_pence: 0, costs_pence: 0, miles: 0, jobs: 0, days: 0 }, invite: null, profile: {}, going: null, mates: [], cover_auto: true, receipts: [], invoices: [], accounts: [], ...(w.customers ? { customers: w.customers } : {}) });
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false } });
  w.answer = (b) => {
    w.calls.push(b);
    if (["home", "status"].includes(b.action)) return { taxicode: { code: "AAAA", name: "Ann Driver", asks: [], joins: [] }, firms: [{ company_id: id(9), firm: "Test Cabs", home: home() }] };
    if (b.action === "customer_save") { const c = b.id ? w.customers.find((x) => x.id === b.id) : { id: id(1), added: true, device: LINK }; Object.assign(c, b.customer); if (!b.id) w.customers.push(c); return { id: c.id, tools: tools() }; }
    if (b.action === "customer_remove") { w.customers = w.customers.filter((c) => c.id !== b.id); return { ok: true, tools: tools() }; }
    if (b.action === "own_add") { w.own.push({ id: id(5), status: "booked", source: "driver", pickup_at: b.pickup_at, pickup: b.pickup, passenger: b.passenger, phone: b.phone, price_pence: b.price_pence }); return { added: b.repeat === "weekly" ? 4 : 1, tools: tools() }; }
    if (b.action === "tools") return { tools: tools() };
    if (b.action === "read_ticket") return { ticket: w.ticket };
    return {};
  };
  w.page = (b) => {   // the taxicode function, for cab.html
    w.calls.push(b); const d = b.details ?? {};
    if (b.action === "cab_save") w.me = { saved: d.saved, name: d.name, phone: d.phone, email: d.email ?? null };
    if (b.action === "cab_book") { if (w.refuse) return [400, { error: w.refuse }]; w.bookings.push({ id: id(6), status: "asked", pickup_at: d.pickup_at, pickup: d.pickup, dropoff: d.dropoff }); }
    return [200, { talk: null, driver: { name: "Ann D.", cab: "Black LEVC TX", badge: "All London", langs: [], checked: true }, words: [], rating: null, me: w.me, my_rating: null, bookings: w.bookings }];
  };
  w.last = (a) => w.calls.findLast((c) => c.action === a);
  return w;
}
async function check(name, where, f, { width = 412, setup } = {}) {
  if (only && !name.includes(only)) return;
  const w = world(), errors = []; setup?.(w);
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block" }), page = await ctx.newPage();
  await page.addInitScript(() => { Object.defineProperty(navigator, "share", { value: undefined }); navigator.clipboard.writeText = async (t) => { globalThis.copied = t; }; });
  page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => { w.said = d.message(); d.accept(); });
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const u = new URL(r.request().url()), h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    if (u.pathname.endsWith("/taxicode")) { const [status, json] = w.page(r.request().postDataJSON()); return r.fulfill({ status, headers: h, json }); }
    return u.pathname.endsWith("/driver") ? r.fulfill({ headers: h, json: w.answer(r.request().postDataJSON() ?? {}) }) : r.abort(); });
  if (process.env.LOG) { page.on("console", (m) => console.log(m.text().slice(0, 300))); page.on("pageerror", (e) => console.log(e.stack)); }
  await page.goto(where === "app" ? `${site}/driver-app.html?look=new#t=${"a".repeat(64)}` : `${site}/${where}`);
  if (where === "app") { await page.locator("#onoff button.on").waitFor(); await page.locator(`#tabs [data-t="rota"]`).click(); }
  const sees = (t) => page.getByText(t).first().waitFor({ timeout: 8000 }), shot = async (n) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, `${n}.png`) }); } };
  try { await f({ w, page, sees, shot }); assert.deepEqual(errors, []); console.log(`ok  ${name}`); }
  catch (e) { await page.screenshot({ path: "/tmp/failed.png" }).catch(() => {}); console.error(`FAILED  ${name}`, errors); throw e; } finally { await ctx.close(); }
}

await check("add a customer, and send them their own link", "app", async ({ w, page, sees, shot }) => {
  await page.locator("#custs").click(); await sees("Nobody yet"); await page.locator("#culink").click(); assert.equal(await page.evaluate(() => globalThis.copied), "https://example.com/cab.html?book#MAWZBDTG");
  await page.locator("#cunew").click(); await page.locator('dialog [value="save"]').click(); await sees("Give their name and mobile number"); assert.equal(w.last("customer_save"), undefined);
  await page.fill('[name="cname"]', "Mary Jones"); await page.fill('[name="phone"]', "07700 900711"); await page.fill('dialog [name="pickup"]', "1 High Street, Barnet"); await page.fill('[name="note"]', "Two dogs"); await shot("add"); await page.locator('dialog [value="save"]').click();
  await sees("Send Mary their own booking link"); await shot("customer"); const wa = new URL(await page.locator("#cuwa").getAttribute("href")); assert.equal(wa.pathname, "/447700900711"); assert.ok(wa.searchParams.get("text").endsWith(`cab.html?book#MAWZBDTG.${LINK}`), wa.href);
  assert.match(await page.locator("#cusms").getAttribute("href"), /^sms:\+447700900711\?&body=Hi%20Mary/);
});

await check("add a booking for a customer: it's filled in, and they can be told", "app", async ({ w, page, sees, shot }) => {
  await page.locator("#custs").click(); await shot("customers"); await page.locator(`[data-cu="${id(1)}"]`).click(); await page.locator("#cubook").click();
  assert.equal(await page.inputValue('[name="passenger"]'), "Mary Jones"); assert.equal(await page.inputValue('[name="pickup"]'), "1 High Street, Barnet");
  await page.selectOption('[name="customer"]', id(2)); assert.equal(await page.inputValue('[name="passenger"]'), "Fay Fan"); assert.equal(await page.inputValue('[name="pickup"]'), "");
  await page.selectOption('[name="customer"]', id(1)); await page.fill('[name="pickup"]', "Her sister's"); await page.selectOption('[name="customer"]', ""); assert.equal(await page.inputValue('[name="pickup"]'), "Her sister's", "what the driver typed stays"); assert.equal(await page.inputValue('[name="passenger"]'), "");
  await page.selectOption('[name="customer"]', id(1)); await page.fill('[name="price"]', "40"); await shot("booking"); await page.locator('dialog [value="save"]').click(); await sees("Tell Mary it's booked?"); await shot("tell");
  const b = w.last("own_add"); assert.deepEqual([b.customer, b.passenger, b.phone, b.price_pence], [id(1), "Mary Jones", "07700900711", 4000]); assert.match(new URL(await page.locator("#cuwa").getAttribute("href")).searchParams.get("text"), /is booked for .+ from Her sister's\./);
}, { setup: (w) => { w.customers = [{ ...mary }, { ...fay }]; } });

await check("someone who saved the driver: their details are theirs, and a customer can be removed", "app", async ({ w, page, sees }) => {
  await page.locator("#custs").click(); await page.locator(`[data-cu="${id(2)}"]`).click(); await sees("Send Fay your booking link"); assert.ok(!(await page.locator("#cuwa").getAttribute("href")).includes(LINK));
  await page.locator("#cuedit").click(); assert.ok(await page.locator('[name="cname"]').isDisabled()); await page.fill('dialog [name="note"]', "Quiet"); await page.locator('dialog [value="save"]').click(); await sees("Saved"); assert.equal(w.last("customer_save").customer.note, "Quiet");
  await page.locator("#curm").click(); await sees("Removed"); assert.match(w.said, /Remove Fay Fan/); assert.equal(w.customers.length, 0);
}, { setup: (w) => { w.customers = [{ ...fay }]; } });

await check("a tablet: Customers beside Add job", "app", async ({ page, sees, shot }) => { await page.locator(".ptl#custs").click(); await sees("Your booking link"); await shot("tablet"); }, { width: 1280, setup: (w) => { w.customers = [{ ...mary }]; } });
await check("before TaxiCode has it: no button, and bookings as before", "app", async ({ w, page }) => { await page.locator("#ownadd").click(); assert.equal(await page.locator("#custs").count(), 0); assert.equal(await page.locator('[name="customer"]').count(), 0);
  await page.fill('[name="pickup"]', "Bank"); await page.locator('dialog [value="save"]').click(); await page.getByText("Added to your diary").waitFor(); assert.equal("customer" in w.last("own_add"), false); }, { setup: (w) => { w.customers = null; } });

await check("a booking from a picture of the ticket: the empty boxes are filled in, and what they typed stays", "app", async ({ w, page, sees, shot }) => {
  const png = { name: "t.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") }, pick = () => page.locator("dialog .tkt input").setInputFiles(png), v = (n) => page.inputValue(`dialog [name="${n}"]`);
  w.ticket = { found: true, flight: "BA106", date: "2027-02-01", from_iata: "DXB", from_name: "Dubai", to_name: "Heathrow", to_iata: "LHR", dep_time: "23:10", arr_time: "05:35", arr_date: "2027-02-02", arr_terminal: "5" };
  await page.locator("#ownadd").click(); await pick(); await sees("BA106, Dubai to Heathrow"); await shot("own-ticket");
  assert.deepEqual([await v("flight"), await v("pickup"), await v("d"), await v("t")], ["BA106", "Heathrow Airport Terminal 5", "2027-02-02", "05:35"]);
  const there = { ...w.ticket, flight: "BA107", date: "2027-01-20", from_iata: "LHR", from_name: "Heathrow", to_iata: "DXB", to_name: "Dubai", arr_terminal: "", arr_date: "" }; w.ticket = { ...there, flights: [there, w.ticket] };
  await pick(); await sees("Which flight is it?"); await shot("own-which"); await page.getByRole("button", { name: /^BA106/ }).click(); await sees("Check it before you save"); assert.equal(await page.getByRole("button", { name: /^BA107/ }).count(), 0); assert.equal(await v("flight"), "BA106");
  w.ticket = w.ticket.flights[1]; await page.locator('dialog [value="save"]').click(); await sees("Added to your diary"); const b = w.last("own_add"); assert.deepEqual([b.flight, b.pickup], ["BA106", "Heathrow Airport Terminal 5"]);
  await page.locator("#ownadd").click(); await page.fill('dialog [name="pickup"]', "The Savoy"); await pick(); await sees("BA106, Dubai to Heathrow"); assert.equal(await v("pickup"), "The Savoy");
});

const trip = async (page) => { await page.fill('[name="t"]', "09:30"); await page.fill('[name="pickup"]', "Bank EC3V 3LA"); await page.fill('[name="dropoff"]', "Heathrow"); await page.fill('#bf [name="note"]', "Two bags"); };
await check("the booking link: somebody new books in one go", "cab.html?book#MAWZBDTG", async ({ w, page, sees, shot }) => {
  await sees("Your name"); assert.equal(await page.getByText("How was your ride?").isVisible(), false); assert.equal(await page.locator("#savebox").isVisible(), false); await shot("page-new");
  await page.fill('[name="who"]', "Nia New"); await page.fill('#bf [name="phone"]', "07700 900722"); await trip(page); w.refuse = "Ask at least 30 minutes ahead."; await page.getByRole("button", { name: "Ask Ann" }).click(); await sees("Ask at least 30 minutes ahead."); assert.equal(await page.inputValue('#bf [name="pickup"]'), "Bank EC3V 3LA", "nothing to type again");
  w.refuse = null; await page.getByRole("button", { name: "Ask Ann" }).click(); await sees("Waiting for the driver"); assert.equal(w.last("cab_save").details.name, "Nia New"); await shot("page-asked"); assert.equal(await page.locator('[name="who"]').count(), 0, "known from now on");
});
await check("a customer's own link: known already", `cab.html?book#MAWZBDTG.${LINK}`, async ({ w, page, sees, shot }) => {
  await sees("Booked ✓"); assert.equal(await page.locator('[name="who"]').count(), 0); await shot("page-known"); await trip(page); await page.getByRole("button", { name: "Ask Ann" }).click(); await sees("Waiting for the driver"); assert.equal(w.last("cab_book").device, LINK); assert.equal(w.last("cab_save"), undefined);
}, { setup: (w) => { w.me = { saved: true, name: "Mary Jones", phone: "07700900711", email: null }; w.bookings = [{ id: id(7), status: "accepted", pickup_at: new Date(Date.now() + 9e7).toISOString(), pickup: "1 High Street, Barnet", dropoff: "Heathrow" }]; } });
await check("the sticker in the cab is as it was", "cab.html#MAWZBDTG", async ({ page, sees }) => { await sees("How was your ride?"); await sees("Save Ann as your favourite above"); assert.equal(await page.locator("#bf").count(), 0); });

// ---------- the diary is checked before the driver answers (108) ----------
const inDays = (n, h) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
const wants = (w) => { w.own = [{ id: id(5), status: "asked", source: "favourite", pickup_at: inDays(3, 17), pickup: "Bank EC3V 3LA", dropoff: "Heathrow", passenger: "Fay Fan", phone: "07700900700", fit: { at: inDays(3, 17), free: false, why: "job", job_at: inDays(3, 16) } },
  { id: id(4), status: "asked", source: "favourite", pickup_at: inDays(4, 9), pickup: "Kew Gardens", passenger: "Mary Jones", phone: "07700900711", fit: { at: inDays(4, 9), free: true } }]; };
for (const [name, width] of [["a phone", 412], ["a tablet", 1280]]) await check(`${name}: a request says if the diary is free, and automatic replies switch on`, "app", async ({ w, page, shot }) => {
  if (width > 700) await page.locator('[data-pi="ask"]').click();
  await page.locator(".fit.bad", { hasText: "You have a job at 16:00" }).waitFor(); await page.locator(".fit.ok", { hasText: "You're free then" }).waitFor(); assert.equal(await page.locator("#autoreply").isChecked(), false); await shot(`diary-check-${width}`);
  await page.locator("#autoreply").check({ force: true }); await page.getByText("On: passengers are told").waitFor(); assert.deepEqual(w.last("profile_save").profile, { auto_reply: true });
}, { width, setup: wants });
await check("the passenger's page: free or not, straight away", "cab.html#MAWZBDTG", async ({ sees, shot }) => { await sees("Ann looks free then"); await sees("sorry, Ann isn't available then"); await shot("page-auto"); },
  { setup: (w) => { w.me = { saved: true, name: "Fay Fan", phone: "07700900700", email: null }; w.bookings = [["free", 4], ["busy", 3]].map(([auto, n]) => ({ id: id(n), status: "asked", pickup_at: inDays(n, 17), pickup: "Bank", auto })); } });
const { inTheWay } = await import("../../web/driver-fit.js");
{ const now = Date.parse("2027-01-08T12:00Z"), jobs = [{ id: "a", ref: "A1", pickup_at: "2027-01-08T17:00Z" }, { id: "b", pickup_at: "2027-01-08T11:30Z" }], way = (at, more) => inTheWay({ id: "o", pickup_at: at, ...more }, jobs, now)?.job_at ?? null;
  assert.deepEqual([way("2027-01-08T17:59Z"), way("2027-01-08T18:00Z"), way("2027-01-08T12:10Z"), way("2027-01-08T17:00Z", { ref: "A1" }), way("2027-01-08T17:00Z", { fit: {} })], [jobs[0].pickup_at, null, null, null, null]); console.log("ok  a job offer: warned of a booking less than an hour away, not of the job they're on"); }
await browser.close(); http.close();
