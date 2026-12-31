// My jobs in the driver app: one box for each job, addresses in two lines at most, the map from an address, and the no-show button only at the pickup.
// In a browser against stand-ins for the servers.   node supabase/tests/job_boxes.mjs   (SHOTS=folder saves pictures; a word after it runs only the checks with that in their name)
// The map itself comes from General Dispatcher's copy of MapLibre: MAPLIBRE=its web/vendor folder, next to this repository if left out.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { shortAddress } from "../../web/driver-address.js";
const { chromium } = createRequire(import.meta.url)("playwright");

const only = process.argv[2] && new RegExp(process.argv[2]), PHONE = { width: 390, height: 844 }, SMALL = { width: 360, height: 700 }, TABLET = { width: 1280, height: 800 }, EIGHT = { width: 1024, height: 640 };
{ // the house number, the street and the postcode are always there
  const said = (t) => { const a = shortAddress(t); return a.whole ?? [a.pre, a.key, a.town, a.post].join("|"); };
  assert.equal(said("Coventry Station"), "Coventry Station");
  assert.equal(said("12 Gosford Street, Coventry CV1 5DD"), "|12 Gosford Street|Coventry|CV1 5DD");
  assert.equal(said("12, High Street, Kenilworth, Warwickshire, CV8 1LZ, UK"), "|12 High Street|Kenilworth, Warwickshire|CV8 1LZ");
  assert.equal(said("Flat 3, 114 Walsgrave Road, Coventry CV2 4ED"), "Flat 3|114 Walsgrave Road|Coventry|CV2 4ED");
  assert.equal(said("99 dovey road b99 9nt, Birmingham"), "|99 dovey road|Birmingham|B99 9NT");
  assert(shortAddress("Flat 9 Burton Court, Franklin's Row, London SW3 4SZ").low, "the street goes beside the postcode when the building fills the first line");
}

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, MAPS = process.env.MAPLIBRE ?? new URL("../../../general-dispatcher/web/vendor/", import.meta.url).pathname, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, browser = await chromium.launch(), at = (h) => new Date(Date.now() + h * 36e5).toISOString(), id = (n) => `0a0a0a0a-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LONG = "University Hospital Coventry and Warwickshire, Clifford Bridge Road, Walsgrave, Coventry, West Midlands CV2 2DX, United Kingdom", PIN = { lat: 52.4081, lng: -1.5105 }, AWAY = { lat: 52.44, lng: -1.56 }, CV2 = { lat: 52.4212, lng: -1.4386 };
const job = (n, h, more) => ({ id: id(n), ref: `A${n}`, cab: 1, cabs: 1, status: "allocated", pickup_at: at(h), pickup: "12 Gosford Street, Coventry CV1 5DD", pickup_lat: PIN.lat, pickup_lng: PIN.lng, dropoff: LONG, vias: [], pax: 2, bags: 1, passenger: "Pat Example", pay_pence: 4200, ...more });
const until = async (what, f) => { for (const end = Date.now() + 9000; Date.now() < end; await new Promise((ok) => setTimeout(ok, 60))) if (await f()) return; assert.fail(`never happened: ${what}`); };

async function check(name, { size = PHONE, look = "new", here = AWAY, ...more }, f) {
  if (only && !only.test(name)) return;
  const w = { jobs: [], offers: [], routes: [], steps: [], refuse: "", ...more }, errors = [], ctx = await browser.newContext({ viewport: size, serviceWorkers: "block", geolocation: { latitude: here.lat, longitude: here.lng, accuracy: 10 }, permissions: ["geolocation"] }), page = await ctx.newPage();
  page.setDefaultTimeout(9000); page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: "available", busy: false, jobs: w.jobs, offers: w.offers, bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "02079460000", callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false }, passes: { on: false } });
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const u = new URL(r.request().url()), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, say = (json, status = 200) => r.fulfill({ status, headers, json });
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
    if (/maplibre-gl.min/.test(u.pathname)) { const css = u.pathname.endsWith(".css"); return r.fulfill({ headers, contentType: css ? "text/css" : "text/javascript", body: readFileSync(join(MAPS, `maplibre-gl-4.7.1.${css ? "css" : "js"}`)) }); }
    if (/postcodes/.test(u.hostname)) return say({ status: 200, result: { latitude: CV2.lat, longitude: CV2.lng } });
    if (/osrm/.test(u.hostname)) { const c = u.pathname.split("/").pop().split(";").map((p) => p.split(",").map(Number)); w.routes.push(c); return say({ routes: [{ duration: 660, distance: 6437, geometry: { type: "LineString", coordinates: c }, legs: c.slice(1).map((p) => ({ duration: 660, distance: 6437, steps: [{ distance: 6437, duration: 660, name: "Road", maneuver: { type: "depart", location: c[0] }, geometry: { type: "LineString", coordinates: c }, intersections: [] }, { distance: 0, duration: 0, name: "", maneuver: { type: "arrive", location: p }, geometry: { type: "LineString", coordinates: [p, p] }, intersections: [] }] })) }] }); }
    if (/styles/.test(u.pathname)) return say({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#dfe3ea" } }] });
    if (!u.pathname.endsWith("/driver")) return r.abort();
    const b = r.request().postDataJSON() ?? {};
    if (b.action === "step") { w.steps.push(b); if (w.refuse && b.step === "no_show") return say({ error: w.refuse }, 409); const j = w.jobs.find((x) => x.id === b.cab); if (b.step === "no_show") Object.assign(j, { status: "done", outcome: "no_show", done_at: at(0) }); else j[`${b.step}_at`] = at(0); }
    return say(home()); });
  const x = { w, page, main: page.locator("#main"), move: (p) => ctx.setGeolocation({ latitude: p.lat, longitude: p.lng, accuracy: p.acc ?? 10 }), shot: async (n) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${n}.png`) }); },
    tap: (to, n = 1) => page.locator(`#main [data-jobmap="${id(n)}"][data-to="${to}"]`).click(), card: page.locator("#jobmap") };
  try { await page.goto(`${site}/driver-app.html?look=${look}&k=${"a".repeat(48)}`);
    if (size.width > 700) { await page.locator('[data-pi="mine"]').click(); } else await page.locator(`#tabs [data-t="${look === "old" ? "jobs" : "offers"}"]`).click();
    await f(x); assert.deepEqual(errors, []); console.log(`ok  ${name}`); }
  catch (e) { await page.screenshot({ path: `/tmp/failed-${name.replace(/\W+/g, "-").slice(0, 40)}.png` }).catch(() => {}); console.error(`FAILED  ${name}`, errors); throw e; } finally { await ctx.close(); }
}
const near = (a, b) => Math.abs(a[0] - b.lng) < 0.002 && Math.abs(a[1] - b.lat) < 0.002;
const NOSHOW = '[data-step="no_show"]', arrived = (more) => [job(1, 0.1, { on_way_at: at(-0.4), arrived_at: at(-0.1), ...more })];
const three = () => [job(1, 0.5), job(2, 5, { pickup: LONG, dropoff: "Coventry Station" }), job(3, 26, { vias: ["Kenilworth Castle, Castle Green, Off Castle Road, Kenilworth, Warwickshire CV8 1NG"] })];

const checks = [];
for (const [what, o] of [["phone", {}], ["small phone", { size: SMALL }], ["old look", { look: "old" }], ["tablet", { size: TABLET }], ["8 inch tablet", { size: EIGHT }]])
  checks.push(() => check(`each job once, in its own box, addresses in two lines: ${what}`, { ...o, jobs: three() }, async ({ page, main, shot }) => {
    await main.locator(".jx").nth(2).waitFor(); assert.equal(await main.getByText(/^(Sat nav|Google)$/).count(), 0, "the way there is on the addresses only"); assert.equal(await main.locator(".jx").count(), 3);
    for (const n of [1, 2, 3]) assert.equal(await main.getByText(new RegExp(`\\bA${n}\\b`)).count(), 1, `A${n} is said once`);
    const boxes = await main.locator(".jx").evaluateAll((all) => all.map((b) => b.getBoundingClientRect().toJSON())); for (let i = 1; i < 3; i++) assert(boxes[i].top >= boxes[i - 1].bottom + 6, "a gap between the boxes");
    const lines = await main.locator(".jxp .ad").evaluateAll((all) => all.map((a) => { const s = getComputedStyle(a), post = a.querySelector(".adc")?.getBoundingClientRect(), own = a.closest(".jxp").getBoundingClientRect(); return { n: a.getBoundingClientRect().height / parseFloat(s.lineHeight), cut: post && (post.right > own.right || post.width < 20), street: [...a.querySelectorAll(".street")].every((k) => k.scrollWidth <= k.clientWidth + 1) }; }));
    assert(lines.length >= 7); for (const l of lines) { assert(l.n < 2.1, `${l.n} lines`); assert(!l.cut, "the postcode shows"); assert(l.street, "the street shows"); }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing wider than the screen"); await shot(`boxes-${what}`);
  }));
for (const [what, o] of [["small phone", { size: SMALL }], ["old look", { look: "old" }], ["tablet", { size: TABLET }]])
  checks.push(() => check(`a note is behind the i, and a tap opens it: ${what}`, { ...o, jobs: [job(1, 0.5, { notes: "Flight BA1234.\nPassenger: \u201cCall me when you're <b>outside</b>\u201d" }), job(2, 5), job(3, 26, { notes: "Meet at the river entrance" })] }, async ({ page, main, shot }) => {
    const i = main.locator("[data-jobnote]"), box = page.locator("dialog.jnote"); await i.nth(1).waitFor(); assert.equal(await i.count(), 2, "none without a note");
    assert.equal(await page.getByText(/Call me when|river entrance/).count(), 0, "the words aren't on the box"); assert.equal(await main.locator(".jxi.new").count(), 2); const b = await i.first().boundingBox(); assert(b.width >= 44 && b.height >= 44, "big enough to tap");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await shot(`note-closed-${what}`);
    await i.first().click(); await box.getByText("\u201cCall me when you're <b>outside</b>\u201d").waitFor(); await box.getByText("Note from your passenger").waitFor(); await box.getByText("Flight BA1234.").waitFor(); await shot(`note-open-${what}`);
    await box.getByText("OK").click(); await box.waitFor({ state: "detached" }); assert.equal(await main.locator(".jxi.new").count(), 1, "read");
    await i.nth(1).click(); await box.getByText("Meet at the river entrance").waitFor(); await page.mouse.click(4, 4); await box.waitFor({ state: "detached" });
  }));
checks.push(
  () => check("an offer: two lines, and a tap shows the whole address", { offers: [{ id: id(20), ref: "A120", status: "offered", pickup_at: at(1), pickup: LONG, dropoff: "Coventry Station", vias: [], pax: 3, bags: 1, pay_pence: 4200, expires_at: at(0.2), cab: 1, cabs: 1 }] }, async ({ main, shot }) => {
    const a = main.locator("[data-ad]").first(); await a.waitFor(); const was = (await a.boundingBox()).height; assert.match(await a.innerText(), /Clifford Bridge Road[\s\S]*CV2 2DX/); await shot("offer");
    await a.click(); await until("the whole address", async () => (await a.innerText()).trim() === LONG); assert((await a.boundingBox()).height > was); await a.click(); await until("short again", async () => (await a.boundingBox()).height === was);
  }),
  () => check("the pickup: the way there from the cab, back to the list, then Navigate", { jobs: [job(1, 0.5)] }, async ({ w, page, card, tap, shot }) => {
    await tap("pickup"); await card.getByText(/^\d+ min · 4.0 miles from you$/).waitFor(); await card.getByText("12 Gosford Street, Coventry CV1 5DD").waitFor(); assert(near(w.routes[0][0], AWAY) && near(w.routes[0].at(-1), PIN), "from the cab to the pickup"); await page.waitForTimeout(800); await shot("map-pickup");
    await card.locator('[data-jm="shut"]').click(); await page.locator("#main .jx").waitFor(); assert(!await card.isVisible());
    await tap("pickup"); await card.getByText("Google Maps").waitFor(); await card.getByText("Navigate").click(); await page.locator("#navtop").waitFor({ state: "visible" }); assert(!await card.isVisible());
  }),
  () => check("the destination: from the pickup, with the full address", { jobs: [job(1, 0.5)] }, async ({ w, card, tap, page, shot }) => {
    await tap("dropoff"); await card.getByText("miles from the pickup").waitFor(); await card.getByText(LONG).waitFor(); assert(near(w.routes[0][0], PIN) && near(w.routes[0].at(-1), CV2)); await page.waitForTimeout(800); await shot("map-destination");
    await card.getByText("Navigate").click(); await page.locator("#navtop").waitFor({ state: "visible" });
  }),
  () => check("the destination with the passenger aboard: from the cab", { jobs: [job(1, 0, { on_way_at: at(-1), arrived_at: at(-0.5), pob_at: at(-0.1) })] }, async ({ w, card, tap }) => {
    await tap("dropoff"); await card.getByText("miles from you").waitFor(); assert(near(w.routes[0][0], AWAY) && near(w.routes[0].at(-1), CV2));
  }),
  () => check("on a tablet the map is beside the list", { size: TABLET, jobs: [job(1, 0.5)] }, async ({ card, tap, page, shot }) => {
    await tap("pickup"); await card.getByText("miles from you").waitFor(); assert(await page.locator("#main .jx").isVisible()); await page.waitForTimeout(800); await shot("map-tablet");
  }),
  () => check("a place the map can't find: Google Maps instead", { jobs: [job(1, 0.5, { dropoff: "Grandma's house" })] }, async ({ card, tap }) => { await tap("dropoff"); await card.getByText("The map can't find this address").waitFor(); await card.getByText("Open Google Maps").waitFor(); }),
  () => check("a VIP job that isn't theirs yet: no address to tap", { jobs: [job(1, 0.5, { vip: true, pickup: null, dropoff: null, pickup_lat: null, pickup_lng: null })] }, async ({ main }) => { await main.getByText("VIP job").first().waitFor(); assert.equal(await main.locator("[data-jobmap]").count(), 0); }),
  () => check("no-show: hidden away from the pickup, there at it, and the place goes with it", { jobs: arrived() }, async ({ w, main, move, shot }) => {
    await main.getByText("appears here when you're at the pickup").waitFor(); assert(!await main.locator(NOSHOW).isVisible()); await shot("noshow-away");
    await move(PIN); await main.locator(NOSHOW).waitFor(); await shot("noshow-near"); await move(AWAY); await main.locator(NOSHOW).waitFor({ state: "hidden" }); await move(PIN); await main.locator(NOSHOW).click();
    await until("sent", () => w.steps.length); assert.equal(w.steps[0].step, "no_show"); assert(near([w.steps[0].lng, w.steps[0].lat], PIN));
  }),
  () => check("Arrived miles away: grey, asks first, and a Yes doesn't bring up the no-show button", { jobs: [job(1, 0.1, { on_way_at: at(-0.4) })] }, async ({ w, main, page, move, shot }) => {
    const b = main.locator('[data-step="arrived"]'), ask = page.locator("dialog.askat"); await main.locator(".btn.far").waitFor(); assert.equal((await b.innerText()).trim(), "Arrived"); assert.equal(await b.count(), 1); await shot("arrived-away");
    await b.click(); await ask.getByText("Are you at the pickup?").waitFor(); await shot("arrived-asks"); await ask.getByText("Not yet").click(); await ask.waitFor({ state: "detached" }); assert.equal(w.steps.length, 0);
    await b.click(); await page.keyboard.press("Escape"); await ask.waitFor({ state: "detached" }); assert.equal(w.steps.length, 0, "closing it isn't a Yes");
    await b.click(); await ask.getByText("Yes", { exact: true }).click(); await until("sent", () => w.steps.length); assert.equal(w.steps[0].step, "arrived");
    await main.getByText("appears here when you're at the pickup").waitFor(); await page.waitForTimeout(2500); assert(!await main.locator(NOSHOW).isVisible(), "still away from the pickup"); await move(PIN); await main.locator(NOSHOW).waitFor();
  }),
  () => check("no-show: not before Arrived, nor with the passenger aboard", { here: PIN, jobs: [job(1, 0.1, { on_way_at: at(-0.4) }), job(2, 0, { on_way_at: at(-1), arrived_at: at(-0.5), pob_at: at(-0.1) })] }, async ({ main, page }) => { await main.locator(".jx").nth(1).waitFor(); await page.waitForTimeout(2500); assert.equal(await main.locator(NOSHOW).count(), 0); }),
  () => check("no-show: a pickup found by its postcode", { here: CV2, jobs: arrived({ pickup: LONG, pickup_lat: null, pickup_lng: null }) }, async ({ main }) => { await main.locator(NOSHOW).waitFor(); }),
  () => check("no-show: a pickup with no place on the map isn't a trap", { jobs: arrived({ pickup: "Grandma's house", pickup_lat: null, pickup_lng: null }) }, async ({ main }) => { await main.locator(NOSHOW).waitFor(); }),
  () => check("no-show: the server's no is said, and the job stays", { here: PIN, refuse: "You're not at the pickup. If you are, ask the office to mark it.", jobs: arrived() }, async ({ main, page }) => { await main.locator(NOSHOW).click(); await page.locator(".toast").getByText("ask the office to mark it").waitFor(); await main.locator(".jx.now").waitFor(); }),
);
// The page for one job, from the link an office sends: the server says whether the button may show, and gets the place with the step.
checks.push(async () => {
  const name = "the single job's page: the no-show button only once the server says they're there"; if (only && !only.test(name)) return;
  const ctx = await browser.newContext({ viewport: PHONE, serviceWorkers: "block", geolocation: { latitude: AWAY.lat, longitude: AWAY.lng, accuracy: 10 }, permissions: ["geolocation"] }), page = await ctx.newPage(), sent = [], errors = []; page.setDefaultTimeout(9000); page.on("dialog", (d) => d.accept()); page.on("pageerror", (e) => errors.push(e.message));
  const one = { ...arrived()[0], when: at(0.1) };
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }; if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers }); if (!r.request().url().includes("/public")) return r.abort();
    const b = r.request().postDataJSON() ?? {}; sent.push(b); return r.fulfill({ headers, json: b.can ? { ok: near([b.lng, b.lat], PIN) } : b.step ? { ...one, status: "done", outcome: "no_show" } : one }); });
  try {
    await page.goto(`${site}/driver.html#t=${"a".repeat(48)}`); const b = page.locator(NOSHOW); await page.getByText("appears here when you're at the pickup").waitFor(); await until("the server is asked", () => sent.some((x) => x.can)); assert(!await b.isVisible());
    await ctx.setGeolocation({ latitude: PIN.lat, longitude: PIN.lng, accuracy: 10 }); await b.waitFor({ timeout: 40000 }); await b.click(); await until("sent with the place", () => sent.some((x) => x.step === "no_show" && near([x.lng, x.lat], PIN))); assert.deepEqual(errors, []); console.log(`ok  ${name}`);
  } catch (e) { await page.screenshot({ path: "/tmp/failed-single.png" }).catch(() => {}); console.error(`FAILED  ${name}`, errors, JSON.stringify(sent).slice(0, 400)); throw e; } finally { await ctx.close(); }
});
let failed = 0; const run = async () => { for (let f; (f = checks.shift());) await f().catch((e) => { failed++; console.error(String(e.message).slice(0, 500)); }); };
await Promise.all(Array.from({ length: 4 }, run)); await browser.close(); http.close(); process.exit(failed ? 1 : 0);
