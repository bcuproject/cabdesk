// Finding cover from the drivers you share work with, and tips on the Pay screen, in a browser against a stand-in for the driver function (091).
// The rules themselves are in cover.sql and sumup_test.ts. Needs Node 22 and Playwright with its Chromium:
//   node supabase/tests/cover_and_tips.mjs        (SHOTS=folder saves pictures)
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
const at = (h) => new Date(Date.now() + h * 36e5).toISOString(), A = "0a0a0a0a-0000-4000-8000-00000000000";

function world() {
  const w = { calls: [], own: [], mates: [{ code: "BBBB", name: "Bob Driver", status: "yes", mine: true, phone: "447700900602", going: null }, { code: "CCCC", name: "Cat Driver", status: "yes", mine: true, phone: "447700900603", going: null }],
    auto: true, pay: null, result: null, asked: true };
  const tools = () => ({ sticker: "MAWZBDTG", sticker_url: "https://example.com/cab.html#MAWZBDTG", remind_mins: [60], doc_alerts: true, docs: {}, cab: { name: "Ann Driver" }, langs: [], own: w.own, fans: [], ratings: { stars: null, count: 0, recent: [] },
    log: { year: 2026, from: "2026-04-06", to: "2027-04-05", fares_pence: 0, tips_pence: 0, costs_pence: 0, miles: 0, jobs: 0, days: 0 }, invite: null, profile: {}, going: null, mates: w.mates, cover_auto: w.auto, receipts: [], invoices: [], accounts: [] });
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false } });
  const everyone = () => ({ taxicode: { code: "AAAA", name: "Ann Driver", asks: [], joins: [] }, firms: [{ company_id: `${A}1`, firm: "Test Cabs", home: home() }] });
  w.answer = (b) => {
    w.calls.push(b); const o = w.own.find((x) => x.id === b.id);
    if (["home", "status"].includes(b.action)) return everyone();
    if (b.action === "own_pass" || (b.action === "own_answer" && b.cover)) { const codes = b.to ? [b.to] : w.mates.map((m) => m.code); Object.assign(o, { pass_was: o.status, status: "passing", asking: codes, pass_until: at(1) }); return { ok: true, asking: codes.length, tools: tools() }; }
    if (b.action === "own_answer") { if (w.gone) { w.own = w.own.filter((x) => x !== o); return { ok: true, gone: true, tools: tools() }; } o.status = b.yes ? "booked" : "declined"; return { ok: true, tools: tools() }; }
    if (b.action === "pass_cancel") { o.status = b.no ? "declined" : o.pass_was; return { ok: true, tools: tools() }; }
    if (b.action === "own_set") { w.own = w.own.filter((x) => x !== o); return { changed: 1, tools: tools() }; }
    if (b.action === "profile_save") { w.auto = b.profile.cover_auto; return { ok: true, tools: tools() }; }
    if (b.action === "tools") return { tools: tools() };
    if (b.action === "earn_add") return { ok: true };
    if (b.action === "card") return { linked: true, reader: "Solo", ready: true, account: "Ann" };
    if (b.action === "card_charge") { w.pay = { id: "pay-1", pence: b.pence, tip: b.tip ?? 0 }; return { ...w.pay, status: "sent", asked: !!b.ask_tip && w.asked }; }
    if (b.action === "card_check") return w.result ? { ...w.pay, ...w.result } : { ...w.pay, status: "sent" };
    return {};
  };
  w.last = (a) => w.calls.findLast((c) => c.action === a);
  return w;
}
const booking = (more) => ({ id: `${A}2`, status: "booked", source: "driver", pickup_at: at(26), pickup: "The Savoy, Strand", dropoff: "Heathrow Terminal 5", passenger: "Pat Smith", phone: "447700900699", price_pence: 6500, created_at: at(-5), ...more });

const only = process.argv[2];
async function check(name, tab, f, { look = "new", width = 412, setup } = {}) {
  if (only && !name.includes(only)) return;
  const w = world(), errors = []; setup?.(w);
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block" }), page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => { w.asked1 = d.message(); d.accept(); });
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const u = new URL(r.request().url()), h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    return u.pathname.endsWith("/driver") ? r.fulfill({ headers: h, json: w.answer(r.request().postDataJSON() ?? {}) }) : r.abort(); });
  await page.goto(`${site}/driver-app.html?look=${look}#t=${"a".repeat(64)}`);
  await page.locator(`[data-t="${tab}"]`).first().click();
  const sees = (t) => page.getByText(t).first().waitFor({ timeout: 8000 }), shot = async (n) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${n}.png`) }); };
  try { await f({ w, page, sees, shot }); assert.deepEqual(errors, []); console.log(`ok  ${name}`); }
  catch (e) { await page.screenshot({ path: "/tmp/failed.png" }).catch(() => {}); console.error(`FAILED  ${name}`, errors); throw e; } finally { await ctx.close(); }
}
const digits = async (page, s) => { for (const n of s) await page.locator(`[data-key="${n}"]`).click(); };

await check("a passenger's request: Can't do it asks the others, and it can be taken back or refused", "rota", async ({ w, page, sees, shot }) => {
  await sees("The 2 drivers you share work with are asked for you"); await shot("request");
  await page.getByText("Can't do it", { exact: true }).click(); await sees("Asking 2 drivers to cover it"); await sees("Asking Bob Driver and Cat Driver"); await sees("If nobody can, the passenger is told no"); await shot("asking");
  assert.equal(w.asked1, undefined, "nothing to confirm"); assert.equal(w.last("own_answer").cover, true);
  await page.getByText("Take back").click(); await sees("asked to book you"); await page.getByText("Can't do it", { exact: true }).click(); await page.getByText("Just say no").click();
  await sees("Said no"); assert.equal(w.last("pass_cancel").no, true);
}, { setup: (w) => { w.own = [booking({ status: "asked", source: "favourite", price_pence: null })]; } });

await check("switched off, or nobody to ask: No is just no", "rota", async ({ w, page }) => {
  assert.equal(await page.locator("[data-cover]").count(), 0); await page.locator('[data-oa][data-yes="0"]').click(); await page.getByText("Said no").waitFor(); assert.equal(w.last("own_answer").cover, undefined); assert.match(w.asked1, /Say no/);
}, { setup: (w) => { w.auto = false; w.own = [booking({ status: "asked", source: "favourite" })]; } });

await check("my own booking: ask everyone at once, or one", "rota", async ({ w, page, sees, shot }) => {
  await page.locator("[data-own]").click(); await page.locator("#opass").click(); await sees("Ask all 2: first yes gets it"); await shot("find-cover"); await page.locator('[data-pto=""]').click(); await sees("Asking 2 drivers"); assert.equal("to" in w.last("own_pass"), false);
  await page.getByText("Take back").click(); await page.locator("[data-own]").click(); await page.locator("#opass").click(); await page.locator('[data-pto="CCCC"]').click(); await sees("Asking Cat Driver"); assert.equal(w.last("own_pass").to, "CCCC");
}, { setup: (w) => { w.own = [booking()]; } });

await check("covering for someone: no name until yes, too late is said, and it can be given back", "rota", async ({ w, page, sees, shot }) => {
  await sees("needs cover for this job"); await sees("Bob Driver is doing it"); await shot("cover-for-a-mate"); w.gone = true; await page.locator(`[data-oa="${A}2"][data-yes="1"]`).click(); await sees("Too late: another driver has it");
  await page.locator(`[data-own="${A}3"]`).click(); assert.equal(await page.locator("#opass").count(), 0, "not passed on again"); await page.getByText("Give it back to Cat Driver").click(); await sees("Given back"); assert.match(w.asked1, /Give this job back/); assert.equal(w.last("own_set").status, "cancelled");
}, { setup: (w) => { w.own = [booking({ status: "asked", source: "mate", passed_from: "BBBB", passenger: null, phone: null }), booking({ id: `${A}3`, source: "mate", passed_from: "CCCC", pickup_at: at(30) }), booking({ id: `${A}4`, status: "passed", passed_to: "BBBB", pickup_at: at(50) })]; } });

await check("the switch is in Me", "me", async ({ w, page, sees, shot }) => { await sees("Find cover by itself"); await page.locator("#coverauto").scrollIntoViewIfNeeded(); await shot("switch"); await page.locator("#coverauto").click(); await sees("Off: No means no"); assert.equal(w.auto, false); });

await check("a £2 tip goes on top of the fare, and is kept apart", "pay", async ({ w, page, sees, shot }) => {
  await digits(page, "1850"); await page.locator('[data-ptip="200"]').click(); await sees("Charge £20.50 (£2.00 tip)"); await shot("tip"); await page.locator("#paygo").click(); await sees("tap, insert or swipe");
  const c = w.last("card_charge"); assert.deepEqual([c.pence, c.tip, c.ask_tip], [1850, 200, undefined]); w.result = { status: "paid" }; await sees("Includes a £2.00 tip"); await shot("tip-paid");
  const e = w.last("earn_add").rows[0]; assert.deepEqual([e.pence, e.tip, e.card], [1850, 200, "pay-1"], "the tip is in their earnings too");
  assert.match(await page.locator(".payled output").innerText(), /20\.50/); assert.match(await page.locator(".paytot").innerText(), /£20\.50/); await page.locator("#payreceipt").click(); assert.equal(await page.locator('[name="tip"]').inputValue(), "2.00"); assert.equal(await page.locator('[name="fare"]').inputValue(), "18.50");
  await page.locator('dialog [value="close"]').click(); await page.locator("#paynext").click(); await digits(page, "500"); await sees("Charge £5.00");
});

await check("the Solo asks: whatever they add is counted, and the choice is remembered", "pay", async ({ w, page, sees, shot }) => {
  await digits(page, "2000"); await page.locator('[data-ptip="ask"]').click(); await page.locator("#paygo").click(); await sees("The Solo asks them about a tip first"); await shot("solo-asks"); assert.equal(w.last("card_charge").ask_tip, true);
  w.result = { status: "paid", tip: 300 }; await sees("Includes a £3.00 tip"); await page.locator("#paynext").click(); assert.equal(await page.locator('[data-ptip="ask"]').getAttribute("aria-pressed"), "true");
  await page.locator('[data-how="cash"]').click(); assert.equal(await page.locator('[data-ptip="ask"]').count(), 0); await digits(page, "1000"); await page.locator('[data-ptip="100"]').click(); await page.locator("#paygo").click(); await sees("Paid in cash"); assert.match(await page.locator(".paytot").innerText(), /£34\.00[\s\S]*£23\.00[\s\S]*£11\.00/);
});

await check("a card charged for another amount never says no money was taken", "pay", async ({ w, page, sees }) => {
  await digits(page, "2000"); await page.locator("#paygo").click(); await sees("tap, insert or swipe"); w.result = { status: "failed", taken: true, why: "The card was charged, but not for the amount we sent." }; await sees("The card was charged"); assert.equal(await page.getByText("No money was taken").count(), 0);
});

await check("a split fare: each passenger's own tip", "pay", async ({ w, page, sees }) => {
  await digits(page, "2000"); await page.locator('[data-split="2"]').click(); await page.locator('[data-ptip="100"]').click(); await page.locator("#paygo").click(); w.result = { status: "paid" }; await sees("Still to pay"); await sees("£11.00"); assert.equal(await page.locator('[data-ptip="0"]').getAttribute("aria-pressed"), "true");
  w.result = null; await page.locator("#paygo").click(); await sees("tap, insert or swipe"); const c = w.last("card_charge"); assert.deepEqual([c.pence, c.tip, c.split_total], [1000, undefined, 2000]); w.result = { status: "paid" }; await sees("Paid by 2 passengers"); assert.match(await page.locator(".payled output").innerText(), /21\.00/);
});

await check("the old look: tip kept apart from the fare", "jobs", async ({ w, page, sees }) => {
  await page.locator(".cardbox [data-cardpay]").click(); await page.fill('[name="amt"]', "18.50"); await page.locator('#cpamt [data-tip="2"]').click(); assert.equal(await page.locator('[name="amt"]').inputValue(), "18.50"); await page.locator("#cpamt .bigbtn").click(); await sees("£20.50");
  const c = w.last("card_charge"); assert.deepEqual([c.pence, c.tip], [1850, 200]); w.result = { status: "paid" }; await sees("Includes a £2 tip");
}, { look: "old" });
await browser.close(); http.close();
