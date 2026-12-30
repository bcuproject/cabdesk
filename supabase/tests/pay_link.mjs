// "Request payment" (110): the driver asks for a price they've agreed, by a link to SumUp's page: into the passenger's WhatsApp chat for General Dispatcher's
// jobs, as a code or a link for anyone else. The driver app is real; the servers are stand-ins. Needs Node 22 and Playwright:
//   node supabase/tests/pay_link.mjs      (SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const until = async (f, what, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((ok) => setTimeout(ok, 100))) if (await f()) return; assert.fail(`never happened: ${what}`); };
const browser = await chromium.launch(), URL1 = "https://checkout.sumup.com/pay/8f9316a3-cda9-42a9-9771-54d534315676", CAB = "0b0b0b0b-0000-4000-8000-000000000002";

async function driver({ gd = null, office = false, width = 412, height = 900, tab = "offers", look = "new" } = {}) {
  const w = { calls: [], sent: [], pay: null, status: "sent", refuse: null, no: null, linked: true, cards: {} };
  w.gd = gd && { ref: "J12", status: "allocated", pickup: "Paddington Station", pickup_lat: 51.5154, pickup_lng: -0.1756, dropoff: "Kings Cross Station", dropoff_lat: 51.5308, dropoff_lng: -0.1238, stops: [], pickup_at: new Date().toISOString(), people: 1, bags: 0, price_kind: "fixed", price_pence: 1400, passenger_name: "Gail", notes: "", ...gd };
  const now = new Date().toISOString(), job = { id: CAB, ref: "B77", status: "allocated", pickup_at: now, pickup: "Euston Station", vias: [], dropoff: "The Savoy", passenger: "Pat", pay_pence: 2000, fare_pence: 2500, pax: 1, bags: 0, cabs: 1, cab: 1, on_way_at: now };
  const home = () => ({ name: "Sam Test", company: "Test Cabs", status: "available", busy: !!w.gd, jobs: office ? [job] : [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: w.cards, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: true, agreed: true, topic: null, calls: w.gd ? ["line-id-1"] : [], trips: true, trip: null } });
  const card = () => ({ ...w.pay, status: w.status, ...(w.status === "paid" ? { code: "TEST1234", url: null } : w.status === "cancelled" ? { why: "Not paid. The link is closed." } : {}) });
  const answer = (b) => ({
    line_get: () => ({ calls: w.gd ? [{ id: "line-id-1", line: "11111111-2222-4333-8444-555555555555", answered: true, at: now, due: null }] : [] }), card: () => ({ linked: w.linked, reader: w.linked ? "Solo" : null, ready: true, account: "Sam" }), earn_add: () => ({ ok: true }),
    card_ask: () => { if (w.no) return [{ error: w.no, code: w.code }, 400]; w.status = "sent"; return w.pay = { id: `0a0a0a0a-0000-4000-8000-00000000000${++w.n || (w.n = 1)}`, via: "link", status: "sent", pence: b.pence, tip: 0, url: URL1, at: new Date().toISOString(), until: new Date(Date.now() + 30 * 6e4).toISOString(), code: null }; },
    card_link: () => { w.no = w.code = null; return { linked: true, reader: "Solo", ready: true, account: "Sam", via: "key", oauth: true }; }, card_check: card, card_cancel: () => { if (w.status === "sent") w.status = "cancelled"; return card(); },
  }[b.action]?.() ?? (["home", "status"].includes(b.action) ? { taxicode: { code: "K7PX", name: "Sam Test", asks: [], joins: [] }, firms: [{ company_id: "0a0a0a0a-0000-4000-8000-000000000001", firm: "Test Cabs", home: home() }] } : {}));
  const ctx = await browser.newContext({ viewport: { width, height }, geolocation: { latitude: 51.5154, longitude: -0.1755 }, permissions: ["geolocation"], serviceWorkers: "block", deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.addInitScript(() => { globalThis.opened = []; globalThis.open = (u) => { opened.push(u); }; });
  await ctx.route((u) => u.hostname !== "localhost", (r) => {
    const u = new URL(r.request().url()), say = (json, status = 200) => r.fulfill({ status, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json });
    if (r.request().method() === "OPTIONS") return say({});
    const b = r.request().method() === "POST" ? r.request().postDataJSON() ?? {} : {};
    if (u.pathname.endsWith("/driver")) { w.calls.push(b); const a = answer(b); return Array.isArray(a) ? say(...a) : say(a); }
    if (u.pathname.endsWith("/driver-line")) { if (b.action === "pay") { w.sent.push(b); if (w.refuse) return say({ ok: false, error: w.refuse }, 409); } if (b.action === "step") w.gd.status = b.to; return say({ ok: true, call: { status: "ended", left: 0, km: 1 }, job: w.gd }); }
    return r.abort();
  });
  const page = await ctx.newPage(), errors = [], asked = []; page.setDefaultTimeout(12000); page.on("pageerror", (e) => { errors.push(e.message); console.error(e.stack); }); page.on("dialog", (d) => { asked.push(d.message()); w.say === false ? d.dismiss() : d.accept(); });
  const load = async () => { await page.goto("about:blank"); await page.goto(`http://localhost:${http.address().port}/driver-app.html?look=${look}#t=${"ab".repeat(32)}`); await page.locator(`[data-t="${tab}"]`).first().click(); }; await load();
  const dlg = page.locator("dialog.paylink"), sees = (t) => dlg.getByText(t).first().waitFor();
  return { w, page, dlg, sees, asked, load, last: (a) => w.calls.findLast((c) => c.action === a), rows: () => w.calls.filter((c) => c.action === "earn_add").flatMap((c) => c.rows),
    shot: (n) => SHOTS && page.screenshot({ path: join(SHOTS, `${n}.png`) }), done: async () => { assert.deepEqual(errors, [], "no errors on the page"); await ctx.close(); } };
}
const digits = async (page, s) => { for (const n of s) await page.locator(`[data-key="${n}"]`).click(); };
const failed = [], check = async (name, f) => { try { await f(); console.log(`ok  ${name}`); } catch (e) { failed.push(name); if (SHOTS) for (const c of browser.contexts()) for (const g of c.pages()) await g.screenshot({ path: join(SHOTS, `failed-${g.viewportSize().width}.png`) }).catch(() => {}); console.error(`FAILED  ${name}\n${e.stack}`); } };

await Promise.all([
  check("a WhatsApp job: the fixed price is filled in, it goes into their chat, and Paid shows once", async () => {
    const d = await driver({ gd: {} }), { w, page, dlg, sees } = d, tile = page.locator("[data-lineask]:visible"); await tile.waitFor(); await d.shot("job"); await tile.click();
    assert.equal(await dlg.locator("[name=pounds]").inputValue(), "14.00"); await d.shot("ask");
    await dlg.locator("[name=pounds]").fill("20"); await dlg.getByText("Send link").click(); await sees("The price for this job is £14.00"); assert.equal(await dlg.locator("[name=pounds]").inputValue(), "20"); assert.equal(d.last("card_ask"), undefined);
    await dlg.locator("[name=pounds]").fill("£14"); await dlg.getByText("Send link").click(); await sees("Sent to their WhatsApp."); await dlg.locator(".plq svg").waitFor(); await d.shot("sent");
    assert.deepEqual([d.last("card_ask").pence, d.last("card_ask").cab, w.sent.length, w.sent[0].url, w.sent[0].pence], [1400, null, 1, URL1, 1400]); assert.equal(await dlg.locator("#plwa").count(), 0);
    await dlg.locator("[data-close]").click(); await page.locator("[data-lineask]:visible", { hasText: "Not paid yet" }).click(); await sees("Waiting for them to pay"); w.status = "paid"; await sees("SumUp receipt TEST1234"); await d.shot("paid"); await dlg.getByText("Done").click();
    await page.locator("[data-lineask]:visible", { hasText: "Paid" }).waitFor(); await until(() => d.rows().length, "in their earnings"); const [row, ...more] = d.rows(); assert.deepEqual([row.id, row.pence, row.how, row.line, row.card, more.length], [w.pay.id, 1400, "card", "line-id-1", w.pay.id, 0]);
    await page.locator('[data-t="pay"]').first().click(); await page.getByText(/J12/).last().waitFor(); assert.equal(w.calls.filter((c) => c.action === "card_ask").length, 1); await d.done();
  }),
  check("they can't be messaged: the driver is told why, and shows the code", async () => {
    const d = await driver({ gd: { status: "arrived", price_kind: "meter", price_pence: null } }), { w, page, dlg, sees } = d; w.refuse = "We can't message this passenger. Show them the code, or share the link";
    await page.locator("[data-lineask]:visible").click(); assert.equal(await dlg.locator("[name=pounds]").inputValue(), ""); await dlg.getByText("Send link").click(); await sees("Type a price between £1 and £1,000."); await dlg.locator("[name=pounds]").fill("9.5"); await dlg.getByText("Send link").click();
    await sees("We can't message this passenger."); await dlg.locator(".plq svg").waitFor(); assert.equal(d.last("card_ask").pence, 950);
    await dlg.locator("#plwa").fill("07700 900123"); await dlg.locator("[data-wa]").click(); const [u] = await page.evaluate(() => opened); assert.match(u, /^https:\/\/wa\.me\/447700900123\?text=/); assert.ok(decodeURIComponent(u).endsWith(`Pay your driver securely here: ${URL1}`)); await d.done();
  }),
  check("no tile on an account job", async () => { const d = await driver({ gd: { pay: "account" } }); await d.page.locator("[data-lineqr]:visible").waitFor(); assert.equal(await d.page.locator("[data-lineask]").count(), 0); await d.done(); }),
  check("a street passenger, on a tablet: it's kept over a restart, and one that ran out isn't counted", async () => {
    const d = await driver({ width: 1280, height: 800, tab: "pay" }), { w, page, dlg, sees } = d; await page.locator("[data-paylink]:visible").waitFor(); await d.shot("tablet"); await page.locator("[data-paylink]:visible").click(); await dlg.locator("[name=pounds]").fill("30"); await dlg.getByText("Make link").click(); await sees("Their WhatsApp number"); await d.shot("tablet-code"); await dlg.locator("[data-close]").click();
    await page.locator("[data-ask]:visible", { hasText: "£30.00" }).waitFor(); await d.shot("tablet-waiting"); assert.equal(await page.evaluate(() => { const b = document.querySelector(".payend").getBoundingClientRect(); return b.bottom <= innerHeight; }), true, "Cash and Card still fit");
    await page.waitForTimeout(800); await d.load(); await page.locator("[data-ask]:visible").click(); await sees("Waiting for them to pay"); await dlg.locator("[data-close]").click();
    w.status = "cancelled"; await page.getByText("The £30.00 link has closed. It wasn't paid.").waitFor(); await page.locator("[data-ask]").waitFor({ state: "detached" }); assert.equal(d.rows().length, 0); await d.done();
  }),
  check("an office job: taking cash closes the link, and one that's paid asks first", async () => {
    const d = await driver({ office: true }), { w, page, dlg, sees } = d; await page.locator("[data-askjob]:visible").click(); assert.equal(await dlg.locator("[name=pounds]").inputValue(), "25.00"); await dlg.getByText("Make link").click(); await sees("Waiting for them to pay"); assert.equal(d.last("card_ask").cab, CAB); await dlg.locator("[data-close]").click();
    await page.locator("[data-payjob]:visible").click(); await page.locator('[data-how="cash"]').click(); await page.locator("#paygo").click(); await page.getByText("Paid in cash").waitFor(); assert.equal(w.status, "cancelled"); await page.locator("#paynext").click();
    await page.locator('[data-t="offers"]').first().click(); await page.locator("[data-askjob]:visible").click(); await dlg.getByText("Make link").click(); await sees("Waiting for them to pay"); await dlg.locator("[data-close]").click(); w.status = "paid"; w.say = false;
    await page.locator("[data-payjob]:visible").click(); await page.locator('[data-how="cash"]').click(); await page.locator("#paygo").click(); await until(() => d.asked.some((t) => t.includes("already paid £25.00 by the link")), "asked"); assert.equal(await page.getByText("Paid in cash").count(), 0);
    await until(() => d.rows().length >= 2, "both in earnings"); assert.deepEqual(d.rows().map((r) => r.how), ["cash", "card"]); await d.done();
  }),
  check("SumUp's no is said in full, the price stays, and a request can be cancelled", async () => {
    const d = await driver({ tab: "pay" }), { w, page, dlg, sees } = d; w.no = "SumUp said no (500). Try again."; await page.locator("[data-paylink]:visible").waitFor(); await d.shot("pay-phone"); await page.locator("[data-paylink]:visible").click();
    await dlg.locator("[name=pounds]").fill("18.75"); await dlg.getByText("Make link").click(); await sees("SumUp said no (500)"); assert.equal(await dlg.locator("[data-key-add]").count(), 0); assert.equal(await dlg.locator("[name=pounds]").inputValue(), "18.75"); await d.shot("refused");
    w.no = null; await dlg.getByText("Make link").click(); await sees("Waiting for them to pay"); await dlg.getByText("Cancel request").click(); await dlg.waitFor({ state: "detached" }); assert.equal(w.status, "cancelled"); assert.equal(await page.locator("[data-ask]").count(), 0); await d.done();
  }),
  check("logged in with SumUp, which won't make links: they add their own key, and it works", async () => {
    const d = await driver({ gd: {} }), { w, page, dlg, sees } = d; w.no = "To send payment links, add a key from your own SumUp account. You only do this once."; w.code = "own_key";
    await page.locator("[data-lineask]:visible").click(); await dlg.getByText("Send link").click(); await sees("add a key from your own SumUp account"); await d.shot("key-ask"); await dlg.locator("[data-key-add]").click();
    await page.locator("#cardp").getByText("Switch on payment links").waitFor(); await d.shot("key-add"); await page.locator("#cpkey [name=key]").evaluate((e) => { e.value = "sup_sk_abcdefghij12"; }); await page.locator("#cpkey button").click(); await page.locator("#cardp").getByText("Test your Solo").waitFor(); assert.equal(d.last("card_link").key, "sup_sk_abcdefghij12");
    await page.locator("#cpx").click(); await page.locator("[data-lineask]:visible").click(); await dlg.getByText("Send link").click(); await sees("Sent to their WhatsApp."); await d.done();
  }),
  check("no SumUp yet: they're sent to set it up", async () => { const d = await driver({ gd: {} }), { w, page, sees } = d; w.linked = false; await d.load(); await page.locator("[data-lineask]:visible").click(); await sees("Link your SumUp account first"); await d.done(); }),
  check("the older look has it on the job too", async () => { const d = await driver({ gd: {}, look: "old", tab: "jobs" }), { dlg, sees, page } = d; await page.locator("[data-lineask]:visible").click(); await dlg.getByText("Send link").click(); await sees("Sent to their WhatsApp."); await d.shot("old"); await d.done(); }),
]);
await browser.close(); http.close(); if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
