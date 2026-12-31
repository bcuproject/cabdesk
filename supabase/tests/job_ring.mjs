// The passenger of a General Dispatcher job ringing the driver inside the driver app (093), and the driver ringing them back (094), in a browser against stand-ins for the driver function
// and General Dispatcher. The rules are in job_calls.sql and driver_rings.sql, and the voice is the same as in Call driver (078). Needs Node 22 and Playwright with its Chromium:
//   node supabase/tests/job_ring.mjs        (SHOTS=folder saves pictures)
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
const site = `http://localhost:${http.address().port}`, browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const A = "0a0a0a0a-0000-4000-8000-00000000000", LINE = `${A}8`;

function world() {
  const w = { calls: [], ring: null, homes: 0, n: 0 };
  w.call = (more) => (w.ring = { id: `${A.slice(0, -1)}${++w.n}0`, firm: "Test Cabs", left: 45, miles: null, job: true, ref: "J7", ...more });
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: "busy", busy: true, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: true, topic: "t".repeat(32), waiting: [], ring: w.inHome ? w.ring : null }, lines: { on: true, agreed: true, topic: "u".repeat(32), calls: [`${A}7`] } });
  const everyone = () => { w.homes++; return { taxicode: { code: "AAAA", name: "Ann Driver", asks: [], joins: [] }, firms: [{ company_id: `${A}1`, firm: "Test Cabs", home: home() }] }; };
  w.answer = (b) => {
    w.calls.push(b);
    if (["home", "status"].includes(b.action)) return everyone();
    if (b.action === "ring") return { ring: w.ring };
    if (b.action === "ring_reply") { w.ring = null; return { status: w.taken ? "taken" : { answer: "ended", decline: "declined", end: "ended" }[b.do] }; }
    if (b.action === "pax_ring") {
      if (b.do === "start") { w.out = { status: "ringing", seen: false }; return { call: `${A}9` }; }
      if (b.do === "end") w.out.status = "ended"; return w.out;
    }
    if (b.action === "line_get") return { calls: [{ id: `${A}7`, line: LINE, answered: !w.page, at: new Date().toISOString() }] };
    if (b.action === "offer_get") return { offers: [] };
    if (b.action === "line_set") w.sets = [...(w.sets ?? []), b.to];
    return {};
  };
  w.asked = []; w.gd = (b) => w.asked.push(b) && w.gone && b.action === "ring" ? { ok: false, error: "This job isn't yours any more" } : w.old && b.action === "message" ? { ok: false, error: "Ask the desk instead" } : ({ ok: true, call: null, offer: true, job: { ref: "J7", status: "allocated", pickup: "Paddington Station", pickup_lat: 51.5154, pickup_lng: -0.1756, dropoff: "Kings Cross Station", dropoff_lat: 51.5308, dropoff_lng: -0.1238, stops: [],
    people: 1, bags: 0, pickup_at: new Date().toISOString(), price_kind: "meter", price_pence: null, passenger_name: "Pat Smith", notes: "", ...w.job } });
  // A passenger who called from their own page: ringing until it's answered, and then only a job
  const job = w.gd; w.byPage = (more = {}) => { w.page = { status: "ringing", ...more }; w.gd = (b) => {
    if (b.action === "answer") { w.asked.push(b); if (w.page.status !== "ringing") return { ok: false, error: "Another driver answered first" }; w.page.status = w.page.gone ? "missed" : "ended"; if (w.page.lost) { w.page.lost = false; return { lost: true }; } }
    const r = job(b), mine = w.page.status === "ended"; if (b.action === "ring") return { ...r, alerted: !!w.page.alerted };
    return { ...r, offer: undefined, call: { status: w.page.status, by_page: true, km: 1, left: 20, follow_on: false }, job: w.page.status === "missed" ? null : { ...r.job, status: mine ? "allocated" : "new", ...(mine ? {} : { passenger_name: undefined }) } }; }; };
  w.did = (what) => w.calls.filter((c) => c.action === "ring_reply" && c.do === what);
  return w;
}

const only = process.argv[2];
async function check(name, f, { setup, auto, at } = {}) {
  if (only && !name.includes(only)) return;
  const w = world(), errors = []; setup?.(w);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block", ...(at ? { geolocation: at, permissions: ["geolocation", "microphone"] } : {}) }), page = await ctx.newPage();
  page.setDefaultTimeout(12000); page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => { globalThis.lit = 0; Object.defineProperty(navigator, "wakeLock", { value: { request: async () => { lit++; const l = new EventTarget(); l.release = async () => { lit--; l.dispatchEvent(new Event("release")); }; return l; } } }); });
  if (auto) await page.addInitScript(() => localStorage.setItem("cabdesk.ringAuto", "1"));
  await ctx.routeWebSocket(/.*/, (s) => s.close());   // never the real live channel
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const u = new URL(r.request().url()), h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    return u.pathname.endsWith("/driver") ? r.fulfill({ headers: h, json: w.answer(r.request().postDataJSON() ?? {}) }) : u.pathname.endsWith("/driver-line") ? ((j) => j.lost ? r.abort() : r.fulfill({ status: j.ok ? 200 : 409, headers: h, json: j }))(w.gd(r.request().postDataJSON())) : r.abort(); });
  const box = page.locator("#rings"), rings = (t) => page.locator("#rings", { hasText: t }).waitFor(), shot = async (n) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${n}.png`) }); };
  try { await page.goto(`${site}/driver-app.html?look=new#t=${"a".repeat(64)}`); await page.getByText("Paddington Station").first().waitFor(); await f({ w, page, box, rings, shot }); assert.deepEqual(errors, []); console.log(`ok  ${name}`); }
  catch (e) { await page.screenshot({ path: "/tmp/failed.png" }).catch(() => {}); console.error(`FAILED  ${name}`, errors); throw e; } finally { await ctx.close(); }
}
const until = async (what, f) => { for (const end = Date.now() + 12000; Date.now() < end; await new Promise((ok) => setTimeout(ok, 100))) if (await f()) return; assert.fail(`never happened: ${what}`); };

// The live channel is cut off here, so the app asks every 5 seconds, Busy or not
await Promise.all([
  check("rings while Busy on the job, with the passenger's name, and Decline says no", async ({ w, page, box, rings, shot }) => {
    w.call(); await rings("Pat Smith is calling"); await rings("Job J7 · Paddington Station"); await rings("They don't see your number"); await shot("driver-ringing"); assert.equal(await page.evaluate(() => lit), 1, "the screen is kept on while it rings");
    await page.click("#rgno"); await box.waitFor({ state: "hidden" }); await page.waitForFunction(() => lit === 0); await until("the no goes", () => w.did("decline").length === 1);
  }),
  check("found at the home check too, and stops when they ring off", async ({ w, page, box, rings }) => {
    w.inHome = true; w.call(); await page.reload(); await rings("is calling"); w.ring = null; await box.waitFor({ state: "hidden" }); await page.getByText("They've rung off").waitFor(); assert.equal(w.did("decline").length, 0);
  }),
  check("never answers by itself, whatever the driver chose for callacab", async ({ w, page, rings }) => {
    w.call(); await rings("Pat Smith is calling"); await page.waitForTimeout(6000); await rings("Pat Smith is calling"); assert.equal(w.did("answer").length, 0);
    await page.click("#rgyes"); await until("a tap answers", () => w.did("answer").length === 1);
  }, { auto: true }),
  check("a call about another job doesn't show this passenger's name", async ({ w, box, rings }) => {
    w.call({ ref: "J9" }); await rings("Your passenger is calling"); assert.doesNotMatch(await box.innerText(), /Pat|Paddington/);
  }),
  check("Call passenger rings their tracking page, and says what came of it", async ({ w, page, box, rings, shot }) => {
    await shot("driver-call-button"); await page.click("[data-linecall]"); await rings("Pat Smith"); await rings("Calling…");
    await until("General Dispatcher is told", () => w.asked.some((b) => b.action === "ring" && b.call === `${A}9` && b.line === LINE)); assert.equal(w.calls.find((c) => c.do === "start").id, `${A}7`);
    w.out.seen = true; await rings("Ringing their phone"); await shot("driver-calling"); w.out.status = "declined"; await rings("They can't talk right now"); await shot("driver-sorry");
    await page.click("#rgagain"); await rings("Calling…"); await page.click("#rgend"); await box.waitFor({ state: "hidden" }); await until("hung up", () => w.out.status === "ended");
    w.gone = true; await page.click("[data-linecall]"); await rings("This job isn't yours any more"); w.gone = false; await page.click("#rgshut"); await box.waitFor({ state: "hidden" });
  }),
  check("their page isn't open: they're sent a WhatsApp within 15 seconds or so, and they can ring back", async ({ w, page, box, rings, shot }) => {
    const waits = (t) => page.locator("#rings", { hasText: t }).waitFor({ timeout: 20000 });
    await page.click("[data-linecall]"); await rings("Calling…"); await waits("We're sending them a WhatsApp"); await shot("driver-message"); assert.equal(w.out.status, "ended");
    assert.deepEqual(w.asked.filter((b) => b.action === "message"), [{ line: LINE, action: "message" }]); w.call(); await rings("Pat Smith is calling"); await page.click("#rgno"); await box.waitFor({ state: "hidden" });
    w.old = true; await page.click("[data-linecall]"); await waits("Ask the desk instead");   // General Dispatcher can't send one, and says what to do
  }),
  check("a passenger who called from their page: Answer takes the job, then rings the page by itself", async ({ w, page, rings, shot }) => {
    await page.locator("#lines", { hasText: "this job is yours" }).waitFor(); await shot("driver-page-call"); await page.click("#lnyes");
    await rings("Pat Smith"); await until("the page is rung", () => w.asked.some((b) => b.action === "ring" && b.call === `${A}9`)); assert.ok(!("offer" in w.asked.find((b) => b.action === "answer")), "no sound on the first call");
    assert.ok(w.calls.findIndex((c) => c.action === "line_set" && c.to === "answered") < w.calls.findIndex((c) => c.do === "start"), "CabDesk has the job first"); assert.equal(w.asked.filter((b) => b.action === "answer").length, 1);
    await page.waitForTimeout(17000); await rings("Calling…");   // their phone was told, so it's given time to open the page
  }, { setup: (w) => w.byPage({ alerted: true, lost: true }) }),
  check("their page had closed: no job, and nothing rings", async ({ w, page, box }) => {
    await page.locator("#lines", { hasText: "Passenger calling" }).waitFor(); await page.click("#lnyes"); await page.getByText("They've rung off").waitFor(); await page.waitForTimeout(1500); assert.equal(await box.isVisible(), false); assert.ok(!w.calls.some((c) => c.do === "start"));
  }, { setup: (w) => w.byPage({ gone: true }) }),
  // They set themselves ON with J7 still open (099), and answered a call for J8. More names what J8 is
  ...[["the new job is the one they're on, and the one left open waits behind it", {}, ["J8", "J7"]], ["but a follow-on job still waits for the job before it", { follow_on: true }, ["J7", "J8"]]].map(([name, more, order]) =>
    check(name, async ({ page, shot }) => {
      await page.getByText("Follow-on job", { exact: true }).waitFor(); const cards = await page.locator(".linejob").allInnerTexts();
      assert.deepEqual(cards.map((c) => c.match(/J\d/)[0]), order); assert.match(cards[0], /GO TO THE PICKUP/i); assert.match(cards[1], /Follow-on job/i); if (!more.follow_on) await shot("driver-back-on");
    }, { setup: (w) => {
      const { answer, gd } = w, second = `${A}6`;
      w.answer = (b) => { const r = answer(b);
        if (b.action === "line_get") r.calls.push({ id: second, line: second, answered: true, at: new Date().toISOString() });
        for (const f of r.firms ?? []) { f.home.lines.calls = [`${A}7`, second]; f.home.lines.aside = [`${A}7`]; } return r; };
      w.gd = (b) => { const r = gd(b); return b.line === second ? { ...r, call: { ...r.call, ...more }, job: { ...r.job, ref: "J8" } } : r; };
    } })),
  check("Passenger didn't show: from the time General Dispatcher gives, at the pickup, and the job closes", async ({ w, page, shot }) => {
    const b = page.locator("[data-linenoshow]"); await page.getByText("If they don't show, you can close this job from").waitFor(); assert.equal(await b.count(), 0);
    await b.waitFor(); await shot("driver-no-show"); const seen = []; page.on("dialog", (d) => { seen.push(d.message()); seen.length === 1 ? d.dismiss() : d.accept(); });
    await b.click(); assert.equal(w.asked.filter((a) => a.action === "no_show").length, 0, "only after a yes");
    await b.click(); await page.getByText("Job closed. You're free for the next one").waitFor(); assert.match(seen[1], /tried to ring them/);
    const a = w.asked.find((q) => q.action === "no_show"); assert.ok(Math.abs(a.lat - 51.5154) < 0.001 && a.acc >= 0, JSON.stringify(a)); await until("Busy ends", () => w.sets?.includes("over")); assert.equal(await page.getByText("was cancelled").count(), 0);
  }, { at: { latitude: 51.5155, longitude: -0.1756, accuracy: 10 }, setup: (w) => { const { gd } = w; w.job = { status: "arrived", no_show_from: new Date(Date.now() + 9000).toISOString() }; w.gd = (b) => { if (b.action === "no_show") w.job = { status: "cancelled" }; return gd(b); }; } }),
  check("away from the pickup there's no no-show button, and with an older General Dispatcher nothing at all", async ({ w, page }) => {
    await page.getByText("appears here when you're at the pickup").waitFor(); assert.equal(await page.locator("[data-linenoshow]:visible").count(), 0);
    w.job = { status: "arrived" }; await page.reload(); await page.locator("[data-lineto=on_board]").waitFor(); assert.equal(await page.locator("[data-noshow]").count(), 0);
  }, { at: { latitude: 51.55, longitude: -0.1756, accuracy: 10 }, setup: (w) => { w.job = { status: "arrived", no_show_from: new Date(Date.now() - 1000).toISOString() }; } }),
  check("no button once they're on board", async ({ page }) => { assert.equal(await page.locator("[data-linecall]").count(), 0); }, { setup: (w) => { w.job = { status: "on_board" }; } }),
]);
await browser.close(); http.close(); http.closeAllConnections();
