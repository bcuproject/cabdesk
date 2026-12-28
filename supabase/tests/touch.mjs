// Taps in the driver app, with real touches in a browser against a stand-in for the driver function (web/driver-touch.js).
// Needs Node 22 and Playwright with its Chromium: node supabase/tests/touch.mjs        (a word after it runs only the checks with that in their name)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname;
const TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, browser = await chromium.launch(), pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const at = (h) => new Date(Date.now() + h * 36e5).toISOString(), id = (n) => `0a0a0a0a-0000-4000-8000-${String(n).padStart(12, "0")}`;
const offer = (n, pickup) => ({ id: id(n), ref: `A${n}`, status: "offered", pickup_at: at(1), pickup, dropoff: "Canary Wharf", vias: [], pax: 2, bags: 1, pay_pence: 4200, expires_at: at(0.2), cab: 1, cabs: 1 });

function world() {
  const w = { calls: [], offers: [offer(1, "King's Cross Station")], status: { status: "available", busy: false }, lag: {}, fail: {} };
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", jobs: [], offers: w.offers, bids: [], boss: null, sos: w.sos ?? [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "02079460000",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false }, passes: { on: false }, ...w.status });
  w.answer = (b) => {
    w.calls.push(b);
    if (b.action === "status") w.status = b.on ? { status: "available", busy: !!b.busy } : { status: "off today", busy: false };
    if (["accept", "decline"].includes(b.action)) { w.offers = w.offers.filter((o) => o.id !== b.offer); return { result: "accepted", home: home() }; }
    return ["home", "status"].includes(b.action) ? home() : b.action === "card" ? { linked: true, reader: "Solo", ready: true } : { ok: true };
  };
  w.sent = (...a) => w.calls.filter((c) => a.includes(c.action));
  return w;
}

const only = process.argv[2] && new RegExp(process.argv[2]), TABLET = { width: 1280, height: 800 }, PHONE = { width: 390, height: 844 };
async function check(name, f, size = TABLET) {
  if (only && !only.test(name)) return;
  const w = world(), errors = [], ctx = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true, serviceWorkers: "block" }), page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  await ctx.route((u) => u.hostname !== "localhost", async (r) => { const h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    if (!new URL(r.request().url()).pathname.endsWith("/driver")) return r.abort();
    const b = r.request().postDataJSON() ?? {}, fail = w.fail[b.action], json = fail ? { error: fail } : structuredClone(w.answer(b)); await pause(w.lag[b.action] ?? 0);   // answered as things were when it was asked
    return r.fulfill({ status: fail ? 500 : 200, headers: h, json }).catch(() => {}); });
  await page.addInitScript(() => { globalThis.clicks = 0; const start = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...a) { if (this.buffer?.duration < 0.05) globalThis.clicks++; return start.apply(this, a); }; });
  await page.goto(`${site}/driver-app.html?look=new&k=${"a".repeat(32)}`); await page.locator("#main [data-yes]").waitFor();
  const cdp = await ctx.newCDPSession(page), touch = (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  const x = { w, page, touch, has: (q, c) => page.locator(q).first().evaluate((b, k) => b.classList.contains(k), c), lit: () => page.$$eval("#onoff button.on", (all) => all.map((b) => b.dataset.on).join()),
    spot: async (q, n = 1) => { await page.locator(q).first().waitFor(); return page.evaluate(([to, i]) => { const el = document.querySelector(to); el.scrollIntoView({ block: "center" }); const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, id: i }; }, [q, n]); },
    tap: async (q) => { await touch("touchStart", await x.spot(q)); await pause(30); await touch("touchEnd"); },
    news: () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))) };   // asks for the jobs, as every 20 seconds
  try { await f(x); assert.deepEqual(errors, []); console.log(`ok  ${name}`); } catch (e) { console.error(`FAILED  ${name}`, errors); throw e; } finally { await ctx.close(); }
}

for (const [device, size] of [["tablet", TABLET], ["phone", PHONE]]) {
  await check(`a job landing mid-tap: Accept is still for the job under the finger, ${device}`, async ({ w, page, spot, touch, news }) => {
    await touch("touchStart", await spot("#main [data-yes]")); w.offers = [offer(2, "Croydon"), ...w.offers]; await news(); await pause(300);
    assert.equal(await page.locator("#main [data-yes]").count(), 1, "drawn under the finger");
    await touch("touchEnd"); await pause(200); assert.deepEqual(w.sent("accept", "decline").map((c) => [c.action, c.offer]), [["accept", id(1)]]);
    assert.equal(await page.locator("#no").innerText(), "1", "the new job is still waiting");
  }, size);
  await check(`two thumbs on the keypad: both keys count, each once, ${device}`, async ({ page, tap, spot, touch }) => {
    await tap('#tabs [data-t="pay"]'); const shows = (t) => page.waitForFunction((v) => document.querySelector(".payled output").innerText === v, t);
    const one = await spot('[data-key="1"]', 1), three = await spot('[data-key="3"]', 2);
    await touch("touchStart", one); await touch("touchStart", one, three); await touch("touchEnd", one); await touch("touchEnd"); await shows("£0.13");
    for (const k of ["5", "5"]) await tap(`[data-key="${k}"]`); await shows("£13.55"); await pause(200); await shows("£13.55");
  }, size);
}
await check("a finger that stays down doesn't stop the news, and lifting it doesn't press what moved under it", async ({ w, page, spot, touch, news }) => {
  await touch("touchStart", await spot("#main [data-yes]")); w.offers = [offer(2, "Croydon"), ...w.offers]; await news();
  await page.locator("#main").getByText("Croydon").first().waitFor(); await touch("touchEnd"); await pause(300); assert.deepEqual(w.sent("accept", "decline"), []);
});
await check("a box that pops up under the finger isn't pressed; tapped again, it is", async ({ page, touch, tap }) => {
  const box = () => page.evaluate(() => { const l = document.querySelector("#lines"); l.hidden = false; l.innerHTML = `<button id="yes" style="position:fixed;inset:200px;z-index:99">Accept</button>`; l.firstChild.onclick = () => { globalThis.pressed = true; }; });
  await touch("touchStart", { x: 700, y: 400 }); await box(); await touch("touchEnd"); await pause(150); assert.equal(await page.evaluate(() => globalThis.pressed), undefined);
  await tap("#yes"); await page.waitForFunction(() => globalThis.pressed);
});
await check("scrolling from a key doesn't type it", async ({ page, tap, spot, touch }) => {
  await tap('#tabs [data-t="pay"]'); const p = await spot('[data-key="5"]'); await touch("touchStart", p); for (let i = 1; i < 9; i++) { await touch("touchMove", { ...p, y: p.y - i * 12 }); await pause(16); } await touch("touchEnd");
  await pause(150); assert.equal(await page.locator(".payled output").innerText(), "£0.00"); assert.equal(await page.locator(".tapped").count(), 0);
}, { width: 390, height: 600 });
await check("a button lights as the finger lands, and pulses while it waits for the signal", async ({ w, spot, touch, has, page }) => {
  w.lag.accept = 600; const q = "#main [data-yes]"; await touch("touchStart", await spot(q)); assert(await has(q, "tapped")); await touch("touchEnd"); await pause(100);
  assert(!await has(q, "tapped")); assert(await has(q, "waiting")); await page.locator(q).waitFor({ state: "detached" });
});
await check("BUSY lights at once, before the office has it", async ({ w, tap, lit, has, page }) => {
  w.lag.status = 700; await tap('[data-on="busy"]'); await pause(60); assert.equal(await lit(), "busy"); assert(await has('[data-on="busy"]', "sending"));
  await page.locator(".toast.on").getByText("You're BUSY").waitFor(); assert(!await has('[data-on="busy"]', "sending")); assert.equal(await lit(), "busy");
});
await check("no signal: it goes back to what it was, and says so", async ({ w, tap, lit, page }) => {
  w.fail.status = "No signal"; await tap('[data-on="0"]'); await page.locator(".toast.on").getByText("No signal").waitFor(); assert.equal(await lit(), "1");
});
await check("BUSY, then ON straight after: the last one counts", async ({ w, tap, lit, page }) => {
  w.lag.status = 300; await tap('[data-on="busy"]'); await tap('[data-on="0"]'); await tap('[data-on="1"]'); assert.equal(await lit(), "1");
  await page.locator(".toast.on").getByText("You're ON").waitFor(); assert.deepEqual(w.sent("status").map((c) => [c.on, c.busy]), [[true, true], [true, false]]); assert.equal(await lit(), "1");
});
await check("an answer from before the tap doesn't undo it", async ({ w, tap, lit, news, page }) => {
  w.lag.home = 500; await news(); await pause(50); await tap('[data-on="busy"]'); await page.locator(".toast.on").getByText("You're BUSY").waitFor(); w.lag.home = 0;
  for (let i = 0; i < 8; i++) { await pause(100); assert.equal(await lit(), "busy"); }
});
const clicks = (page) => page.evaluate(() => globalThis.clicks);
for (const [device, size] of [["tablet", TABLET], ["phone", PHONE]]) await check(`each tap clicks once, and the switch in Me turns it off, ${device}`, async ({ page, tap, spot, touch }) => {
  await tap('#tabs [data-t="pay"]'); await pause(300); assert.equal(await clicks(page), 1, "a tab"); await tap('[data-key="5"]'); await pause(200); assert.equal(await clicks(page), 2, "a key");
  await touch("touchStart", { x: 5, y: size.height / 2 + 7 }); await touch("touchCancel"); await tap('#tabs [data-t="me"]'); await pause(200); if (device === "tablet") await tap('[data-pi="set"]'); await pause(200);
  const n = await clicks(page), box = page.locator("#tapsound"), sw = "label:has(#tapsound)"; assert(await box.isChecked()); await tap(sw); await pause(200); assert.equal(await clicks(page), n + 1, "the switch, once"); assert(!await box.isChecked());
  await tap('#tabs [data-t="pay"]'); await pause(200); await tap('[data-key="5"]'); await pause(200); assert.equal(await clicks(page), n + 1, "off");
}, size);
await check("no click over the translator", async ({ page, tap }) => {
  await tap('#tabs [data-t="pay"]'); await pause(200); const n = await clicks(page); assert.equal(n, 1); await page.evaluate(() => { document.querySelector("#talk").hidden = false; }); await tap("#talkx"); await pause(200); assert.equal(await clicks(page), n);
  await tap('[data-key="5"]'); await pause(200); assert.equal(await clicks(page), n + 1, "and back again after");
});
await check("no click while their own SOS is on", async ({ w, page, tap, news }) => {
  w.sos = [{ id: id(9), mine: true, name: "Ann Driver", at: at(0) }]; await news(); await page.locator("#sosok").waitFor(); await tap('#tabs [data-t="pay"]'); await pause(200); assert.equal(await clicks(page), 0);
});
await check("a keyboard still works", async ({ w, page }) => { await page.locator("#main [data-yes]").focus(); await page.keyboard.press("Enter"); await pause(200); assert.equal(w.sent("accept").length, 1); });
await browser.close(); http.close();
