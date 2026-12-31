// The sticker in the back of the cab (105): the passenger's page, and what they ask for on the driver's app. Both pages are real; CabDesk's server,
// the address search and the voice are stand-ins, and the driver is made up. Needs Node 22 and Playwright:
//   node supabase/tests/cab_sticker.mjs        (ONLY="the driver" for the checks with those words in their name)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { _all, _end } from "../../web/cab-words.js";
import { stickerPage } from "../../web/sticker.js";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const SITE = `http://localhost:${http.address().port}`, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, what, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await f()) return; assert.fail(`never happened: ${what}`); };
// A map that does nothing, and says it's ready
const MAP = `(() => { const any = (o = {}) => new Proxy(function () {}, { get: (_, p) => p in o ? o[p] : p === "then" ? undefined : p === Symbol.toPrimitive ? () => 0 : any(), apply: () => any(), construct: () => any() });
  const make = { on(e, f, g) { if (e === "load" || e === "style.load") setTimeout(f, 30); return m; }, once(e, f) { setTimeout(f, 30); return m; }, isStyleLoaded: () => true, loaded: () => true, getSource: () => undefined, getLayer: () => undefined,
    getStyle: () => ({ layers: [] }), getZoom: () => 14, getBearing: () => 0, getPitch: () => 0, getCenter: () => ({ lng: 0, lat: 0 }), getContainer: () => document.createElement("div"), getCanvas: () => document.createElement("canvas") };
  const m = any(make); globalThis.maplibregl = new Proxy({}, { get: (_, p) => p === "then" ? undefined : p === "Map" ? function () { return m; } : any() }); })();`;
const HEAD = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };

async function open(url, { width = 390, height = 800, locale = "en-GB", server, more = () => null, plain = false, permissions = ["geolocation"] }) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width, height }, locale, geolocation: { latitude: 51.5154, longitude: -0.1755 }, permissions, serviceWorkers: "block", deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.addInitScript(() => { globalThis.spoke = []; speechSynthesis.speak = (u) => { if (u.text.trim()) spoke.push(u.text); setTimeout(() => u.onend?.(), 80); }; });
  await ctx.route((u) => u.hostname !== "localhost", async (r) => {
    const u = new URL(r.request().url()), say = (json, status = 200) => r.fulfill({ status, headers: HEAD, json });
    if (r.request().method() === "OPTIONS") return say({});
    if (u.pathname.endsWith("maplibre-gl.min.js")) return r.fulfill({ contentType: "text/javascript", body: plain ? "globalThis.maplibregl = { Map: function () { throw new Error('no WebGL'); } }" : MAP });
    const b = r.request().method() === "POST" ? r.request().postDataJSON() ?? {} : {}, other = more(u, b); if (other) return say(other);
    if (!/\/(driver|taxicode)$/.test(u.pathname)) return r.abort();
    const a = server(b); return a?.error ? say(a, 400) : say(a ?? {});
  });
  const page = await ctx.newPage(), errors = []; page.setDefaultTimeout(12000); page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.goto(url);
  return { page, shot: (n) => SHOTS && page.screenshot({ path: join(SHOTS, `${n}.png`) }), done: async () => { await browser.close(); assert.deepEqual(errors, [], "no errors on the page"); } };
}

// Wikipedia: one place by the cab, which the French one has too
function wiki(u, w) {
  w.wiki = [...w.wiki ?? [], u.href];
  if (u.hostname.startsWith("fr")) return { query: { pages: { 1: { title: "Gare de Paddington", extract: "Une grande gare de Londres." } } } };
  return u.search.includes("geosearch") ? { query: { pages: { 1: { pageid: 1, title: "Paddington Hall", coordinates: [{ lat: 51.5155, lon: -0.1756 }], extract: "A grand hall, opened in 1854.", langlinks: [{ lang: "fr", "*": "Gare de Paddington" }] } } } } : { query: { pages: {} } };
}
async function passenger(opt = {}) {
  const w = { asks: [], status: "asked", seen: false, talk: null, live: null, ...opt.w };
  const server = (b) => ({
    cab_view: () => (w.scans = [...w.scans ?? [], b.details.scan], { driver: { name: "Sam Test", cab: "Black LEVC TX", badge: "All London", years: 12, langs: [], checked: true, photo: null, about: "" }, plate: "TE57 CAB", words: [], rating: null, me: w.me ?? null, my_rating: null, bookings: [], talk: w.live, can_talk: w.can ?? true, can_skip: w.skip }),
    cab_ask: () => { if (w.refuse) return { error: w.refuse }; w.asks.push(b.details); w.status = "asked"; return { id: "11111111-2222-4333-8444-555555555555" }; },
    cab_ask_view: () => ({ status: w.status, seen: w.seen, talk: w.talk, ride: w.ride }),
    cab_way: () => { (w.ways ??= []).push(b.details); return { cab: b.details.at ? null : { lat: 51.52, lng: -0.17 }, route: b.details.route ? { secs: 600, line: [[-0.1755, 51.5154], [-0.15, 51.522], [-0.1238, 51.5308]] } : null }; },
    cab_ride_agree: () => { (w.said ??= []).push(b.details); return { ride: w.ride = { ...w.ride, agreed: b.details.yes, ...(b.details.yes && { claim: "AB12CD34EF56", whatsapp: "447700900123" }) } }; },
  }[b.action]?.());
  const more = (u) => /wikipedia/.test(u.hostname) ? wiki(u, w) : u.hostname === "photon.komoot.io" ? { features: [{ geometry: { coordinates: [-0.1238, 51.5308] }, properties: { name: "Kings Cross Station", city: "London", countrycode: "GB", osm_key: "railway", osm_value: "station", type: "house" } }] } : u.pathname.endsWith("/public") ? { driver: "Sam", drv_lang: "en-GB", replies: w.replies?.splice(0) ?? [] } : null;
  return { w, ...await open(`${SITE}/cab.html${opt.book ? "?book" : ""}#ABCD2345`, { server, more, ...opt }) };
}

async function driver({ trips = true, asks = [], width = 390, height = 800 } = {}) {
  const w = { asks, trip: null, sets: [], link: null, ends: 0 };
  const home = () => ({ name: "Sam Test", company: "Test Cabs", status: "available", busy: false, jobs: w.jobs ?? [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: true, agreed: true, topic: null, calls: [], trips, trip: w.trip } });
  const every = () => ({ taxicode: { code: "TEST", name: "Sam Test", cab_asks: w.asks.length + (w.due?.length ?? 0) }, firms: [{ company_id: "11111111-1111-4111-8111-111111111111", firm: "Test Cabs", home: home() }] });
  const server = (b) => ({
    home: every, status: every,
    asks_get: () => ({ asks: w.asks, due: w.due }),
    asks_fare: () => { (w.fares ??= []).push(b); w.due = b.fare_pence == null ? [] : [{ ...w.due[0], pence: b.fare_pence, state: "wait" }]; return { ok: true, receipt: true }; },
    asks_set: () => { w.sets.push(b.to); const a = w.asks.find((x) => x.id === b.id); if (a) a.status = b.to; if (b.to === "done" && w.scan) w.due = [{ id: a.id, to: a.to, pence: null, state: "fare" }]; if (b.to !== "on_board") w.asks = w.asks.filter((x) => x !== a); return { status: b.to }; },
    line_trip: () => { w.trip = b.trip ? { lat: b.trip.lat, lng: b.trip.lng, until: new Date(Date.now() + b.trip.secs * 1000).toISOString() } : null; return { ok: true, ...every() }; },
    line_get: () => ({ calls: [] }),
    pax_link: () => { w.link ??= { token: "token-number-1-abcdefghijkl", pax_lang: null }; return w.link; },
    pax_poll: () => ({ msgs: [], pax_lang: null, token: w.link?.token ?? null }),
    pax_end: () => { w.ends++; w.link = null; return { ok: true }; },
  }[b.action]?.());
  const more = (u) => u.hostname === "api.postcodes.io" ? { status: 200, result: { postcode: "NW1 2DB", longitude: -0.1337, latitude: 51.5282, admin_district: "Camden" } } : null;
  const d = await open(`${SITE}/driver-app.html?look=new#t=${"0123456789abcdef".repeat(4)}`, { width, height, server, more, permissions: ["geolocation", "microphone"] });
  await d.page.locator("#onoff button.on").waitFor();
  return { w, ...d };
}
const ride = (o = {}) => ({ id: "11111111-2222-4333-8444-555555555555", kind: "ride", to: "Kings Cross Station", lat: 51.5308, lng: -0.1238, near: true, status: "asked", at: new Date().toISOString(), ...o });
const failed = [];
const check = async (name, f) => { if (process.env.ONLY && !name.includes(process.env.ONLY)) return; try { await f(); console.log(`ok  ${name}`); } catch (e) { failed.push(name); console.error(`FAILED  ${name}\n${e.stack}`); } };

await check("every language has every line", async () => { for (const [k, v] of Object.entries(_all)) { assert.equal(v.length, 16, k); assert(v.every(Boolean), k); assert.equal(_end[k]?.length, 12, k); assert(_end[k].every(Boolean) && _end[k][8].includes("{name}") && _end[k][10].includes("{time}"), k); } });
await check("the sticker: the name can't break out of the page", async () => { assert(!stickerPage({ name: "<b>x", id: "A", qr: "" }).includes("<b>x")); });
await Promise.all([
  check("the page: who's driving, a picture that says it's a test, the plate, and a destination that reaches the driver", async () => {
    const d = await passenger(), { w, page } = d;
    await page.getByText("Is this your driver?").waitFor(); assert.match(await page.locator("#dface").getAttribute("alt"), /Test picture/); await page.getByText("TE57 CAB").waitFor(); await d.shot("scan-page");
    await page.locator("#gowhere").click(); await page.locator("#askbox input").fill("Kings Cr"); await page.locator("#places button").first().click(); await d.shot("scan-destination");
    await page.locator("#askbox button.big").click(); await until(() => w.asks.length, "sent");
    assert.equal(w.asks[0].kind, "ride"); assert.match(w.asks[0].dropoff, /Kings Cross/); assert.equal(w.asks[0].lat, 51.5308); assert.equal(w.asks[0].at.lat, 51.5154);
    await page.getByText("Waiting for your driver to say yes").waitFor(); await page.reload(); await page.getByText("Waiting for your driver to say yes").waitFor();
    w.status = "on_board"; await page.getByText("Your driver has it").waitFor(); assert(await page.locator("#gotalk").isEnabled(), "and they can still translate"); await d.shot("scan-taken");
    await page.locator("#askagain").click(); assert.match(await page.locator("#askbox input").inputValue(), /Kings Cross/); await d.done();
  }),
  check("typed words go as they are, the driver says no, and the words can be shown", async () => {
    const d = await passenger(), { w, page } = d;
    await page.locator("#gowhere").click(); await page.locator("#askbox input").fill("My hotel"); await page.locator("#askbox button.big").click(); await until(() => w.asks.length, "sent"); assert.equal(w.asks[0].lat, undefined);
    w.status = "no"; await page.getByText("Please tell them where you're going").waitFor(); await page.locator(".askto", { hasText: "My hotel" }).waitFor(); await d.done();
  }),
  check("translate: once the driver's app starts it, the passenger's phone goes there", async () => {
    const d = await passenger({ locale: "fr-FR" }), { w, page } = d;
    await page.getByText("Où allez-vous ?").waitFor(); await d.shot("scan-french"); await page.locator("#gotalk").click(); await until(() => w.asks.length, "asked"); assert.equal(w.asks[0].kind, "talk"); await page.locator("#gotalk", { hasText: "En attente" }).waitFor();
    w.status = "linked"; w.talk = "token-number-1-abcdefghijkl"; await page.locator("#talksheet.up iframe").waitFor(); assert.match(await page.locator("#talksheet iframe").getAttribute("src"), /talk\.html#token-number-1/); await d.done();
  }),
  check("talking opens over the page, closes, and opens again when the driver answers", async () => {
    const d = await passenger({ w: { live: "token-number-1-abcdefghijkl" } }), { page } = d;
    await page.locator("#gotalk").click(); await page.locator("#talksheet.up iframe").waitFor(); await page.frameLocator("#talksheet iframe").getByText("Choose your language").waitFor(); await page.frameLocator("#talksheet iframe").locator("[data-l=en]").click(); await d.shot("talk-sheet");
    await page.locator("#talkshut").click(); await until(async () => !await page.locator("#talksheet.up").count(), "closed"); d.w.replies = [{ id: 3, text: "Ten minutes" }];
    await page.locator("#talksheet.up").waitFor(); await page.frameLocator("#talksheet iframe").getByText("Ten minutes").waitFor(); await page.locator("#talkshut").click();
    await page.evaluate(() => { location.hash = "#EFGH2345"; }); await page.waitForFunction(() => !document.querySelector("#talksheet iframe")); await d.done();
  }),
  check("the map and guide: a sight near them, in their language, read out when asked, and their place only roughly to Wikipedia", async () => {
    const d = await passenger({ locale: "fr-FR" }), { w, page } = d;
    await page.locator("#gomap").click(); await page.locator(".tsight h3", { hasText: "Gare de Paddington" }).waitFor(); await page.getByText("Une grande gare de Londres.").waitFor(); await d.shot("tour-french");
    assert(w.wiki.length && w.wiki.every((u) => !u.includes("51.51540")), "rounded"); assert(w.wiki.some((u) => u.includes("51.51500")));
    assert.deepEqual(await page.evaluate(() => spoke), [], "quiet until asked"); await page.locator("[data-say]").click(); await until(() => page.evaluate(() => spoke.length), "read out");
    await page.locator(".tshut").click(); await page.locator("#gomap").waitFor(); assert(await page.locator("#tour").isHidden()); await d.done();
  }),
  check("too far from the cab is refused, in words", async () => {
    const d = await passenger({ w: { refuse: "You don't seem to be in this cab." } }), { page } = d;
    await page.locator("#gowhere").click(); await page.locator("#askbox input").fill("My hotel"); await page.locator("#askbox button.big").click(); await page.getByText("You don't seem to be in this cab.").waitFor(); assert(await page.locator("#askbox button.big").isEnabled()); await d.done();
  }),
  check("the end of a ride: the fare, the receipt, the points and the favourite, also after the page was closed", async () => {
    const d = await passenger(), { w, page } = d;
    await page.locator("#gowhere").click(); await page.locator("#askbox input").fill("My hotel"); await page.locator("#askbox button.big").click(); await until(() => w.asks.length, "sent"); w.status = "done"; w.ride = { fare_pence: null, said: false, agreed: null };
    await page.getByText("Thank you for riding").waitFor(); await page.locator("#endfav", { hasText: "Save Sam as a favourite driver" }).waitFor(); assert.equal(await page.locator("[data-right], #getpoints, #getreceipt").count(), 0, "nothing to say before there's a fare");
    w.ride = { fare_pence: 1840, paid: "cash", said: true, agreed: null, receipt: "https://cabdesk.example/receipt.html#r=1" }; await page.locator(".askto", { hasText: "£18.40" }).waitFor(); assert.equal(await page.locator("#getpoints").count(), 0, "no points before they agree"); await d.shot("end-fare");
    await page.locator("[data-right=no]").click(); await page.getByText("asked your driver to check").waitFor(); assert.equal(await page.locator("#getreceipt").count(), 0, "not a receipt that's wrong");
    w.ride = { ...w.ride, fare_pence: 1480, agreed: null }; await page.locator(".askto", { hasText: "£14.80" }).waitFor(); await page.reload(); await page.locator("[data-right=yes]").click(); await page.locator("#getpoints").waitFor();
    assert.deepEqual(w.said.map((x) => [x.fare_pence, x.yes]), [[1840, false], [1480, true]]); assert.equal(new URL(await page.locator("#getpoints").getAttribute("href")).searchParams.get("text"), "My TaxiPass ride code AB12-CD34-EF56"); assert.match(await page.locator("#getreceipt").getAttribute("href"), /receipt\.html/); await d.shot("end-points");
    await page.locator("#endfav").click(); assert.equal(await page.evaluate(() => document.activeElement.name), "name"); assert(w.scans.every((x) => x === true)); await page.locator("#newride").click(); await page.locator("#askbox input").waitFor(); assert(await page.locator("#gotalk").isVisible(), "and a new ride can start"); await d.done();
    const e = await passenger({ book: true }); await e.page.locator("#bf").waitFor(); assert.deepEqual(e.w.scans, [false], "a booking link isn't a scan"); await e.done();
  }),
  check("skipping where to: only while scans are on, and the ride still starts", async () => {
    const d = await passenger({ w: { skip: true } }), { w, page } = d; await page.locator("#skipto").waitFor(); assert(!await page.locator("#gowhere").isVisible(), "asked without a tap"); assert.notEqual(await page.evaluate(() => document.activeElement.name), "to", "the keyboard stays down"); await d.shot("skip"); await page.locator("#skipto").click(); await until(() => w.asks.length, "sent");
    assert.equal(w.asks[0].skip, true); assert.equal(w.asks[0].dropoff, undefined); w.status = "on_board"; await page.getByText("Your driver has it").waitFor(); assert.equal(await page.locator(".askto").count(), 0); await page.locator("#askagain").click(); await page.locator("#askbox input").fill("My hotel"); await page.locator("#askbox button.brick").click();
    await until(() => w.asks.length === 2, "they can still say where to"); assert.equal(w.asks[1].dropoff, "My hotel"); await d.done();
  }),
  check("the driver: a ride with no destination starts, and ends with the fare", async () => {
    const d = await driver({ asks: [ride({ to: null, lat: null, lng: null })] }), { w, page } = d; w.scan = true; await page.locator("#cabask", { hasText: "Start this ride?" }).waitFor(); assert(!/null|undefined/.test(await page.locator("#cabask").innerText())); await d.shot("driver-skip");
    await page.locator("[data-ask=yes]").click(); await until(() => w.sets.includes("on_board"), "taken"); await page.getByText("The ride has started").waitFor(); assert.equal(w.trip, null); if (!await page.locator("[data-askend]").first().isVisible().catch(() => false)) await page.locator("#tabs button").nth(1).click();
    await page.locator("[data-askend]").first().click(); await page.locator("#scanfare").waitFor(); assert(!/null|undefined/.test(await page.locator("#cabask").innerText())); await d.done();
  }),
  check("the ride on the map: from the driver's yes, how far and when, as the cab moves, until it's over", async () => {
    const d = await passenger({ w: { skip: true }, plain: true }), { w, page } = d; await page.locator("#skipto").waitFor(); await page.locator("#askbox input").fill("Kings Cross"); await page.locator("#places button").first().click(); await page.locator("#askbox button.brick").click(); await until(() => w.asks.length, "sent");
    await wait(3500); assert(await page.locator("#tour").isHidden(), "not before the driver's yes"); w.status = "on_board"; await page.locator(".tway b", { hasText: /^Arriving about \d\d:\d\d$/ }).waitFor(); await page.locator(".tway span", { hasText: /^10 min · 2\.5 miles$/ }).waitFor(); assert.match(await page.locator(".tway small").innerText(), /Kings Cross Station/);
    assert.equal(await page.locator(".tcab svg").count(), 1); assert.equal(await page.locator(".tflag svg").count(), 1); assert.equal(await page.locator("canvas.flatmap").count(), 1, "a phone without WebGL has a map too"); assert(await page.locator("canvas.flatmap").evaluate(async (c) => { for (let n = 0; n < 40; n++) { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) if (d[i] === 37 && d[i + 1] === 99 && d[i + 2] === 235) return true; await new Promise((ok) => setTimeout(ok, 100)); } return false; }), "with the way there drawn on it"); assert.equal(w.wiki, undefined, "no guide until they ask"); assert.deepEqual(w.ways[0], { id: "11111111-2222-4333-8444-555555555555", at: { lat: 51.5154, lng: -0.1755 }, to: { lat: 51.5308, lng: -0.1238 }, route: true });
    await page.context().setGeolocation({ latitude: 51.522, longitude: -0.15 }); await page.locator(".tway span", { hasText: /^5 min · 1\.3 miles$/ }).waitFor(); assert.equal(w.ways.length, 1, "it counts down by itself");
    await page.context().setGeolocation({ latitude: 51.5307, longitude: -0.124 }); await page.locator(".tway b", { hasText: "Nearly there" }).waitFor(); await page.locator(".tshut").click(); await page.locator("#gomap").click(); await page.locator(".tcab").waitFor(); await until(() => w.wiki, "the guide, now they've asked");
    await page.locator(".tshut").click(); w.status = "done"; w.ride = { fare_pence: null, said: false, agreed: null }; await page.reload(); await page.getByText("Thank you for riding").waitFor(); assert(await page.locator("#tour").isHidden(), "over"); await d.done();
  }),
  check("the ride on the map without this phone's place: the driver's app says where the cab is, and it goes at the end", async () => {
    const d = await passenger({ w: { skip: true }, plain: true, permissions: [] }), { w, page } = d; await page.locator("#skipto").click(); await until(() => w.asks.length, "sent"); w.status = "on_board"; await page.locator(".tcab").waitFor(); assert(await page.locator(".tway").isHidden(), "skipped: only the cab"); assert.equal(await page.locator(".tflag").count(), 0);
    assert(w.ways.every((x) => x.at === null && !x.route)); assert(await page.locator(".tnote").isHidden()); await page.locator("#askagain").click(); await page.locator("#askbox input").fill("Kings Cross"); await page.locator("#askbox button.brick").click(); await until(() => w.asks.length === 2, "where to, after all"); w.status = "on_board"; await page.locator(".tway b", { hasText: "Arriving about" }).waitFor();
    w.status = "done"; w.ride = { fare_pence: null, said: false, agreed: null }; await page.getByText("Thank you for riding").waitFor({ timeout: 26000 }); assert(await page.locator("#tour").isHidden(), "the cab isn't followed any more"); const n = w.ways.length; await wait(11000); assert.equal(w.ways.length, n); await d.done();
  }),
  check("the end of a ride while scans are off: the page goes back to the start", async () => {
    const d = await passenger(), { w, page } = d; await page.locator("#gowhere").click(); await page.locator("#askbox input").fill("My hotel"); assert.equal(await page.locator("#skipto").count(), 0); await page.locator("#askbox button.big").click(); await until(() => w.asks.length, "sent"); w.status = "on_board"; await page.getByText("Your driver has it").waitFor(); assert(await page.locator("#tour").isHidden(), "and no map of the ride"); w.status = "done"; w.ride = null;
    await page.locator("#gowhere").waitFor({ timeout: 26000 }); assert(await page.locator("#askbox").isHidden()); await d.done();
  }),
  ...[[390, 800], [1024, 600]].map(([width, height]) => check(`the driver at ${width} x ${height}: the fare after a scanned ride, and again when the passenger says it's wrong`, async () => {
    const d = await driver({ width, height, trips: false, asks: [ride()] }), { w, page } = d; w.scan = true;
    await page.locator("[data-ask=yes]").click(); await until(() => w.sets.includes("on_board"), "taken"); if (!await page.locator("[data-askend]").first().isVisible().catch(() => false)) { await page.locator("#tabs button").nth(1).click(); if (width > 700) await page.locator("text=My jobs >> visible=true").first().click(); } await page.locator("[data-askend]").first().click();
    await page.locator("#scanfare").waitFor(); for (const q of ["#scanfare", "[data-fare=cash]", "[data-fare=card]"]) { const b = await page.locator(q).boundingBox(); assert(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height, `${q} is off the screen, ${JSON.stringify(b)}`); }
    await page.locator("[data-fare=cash]").click(); await page.getByText("Type the fare first").waitFor(); assert.equal(w.fares, undefined);
    await page.locator("#scanfare").fill("18.4"); await d.shot(`driver-fare-${width}`); await wait(6000); assert.equal(await page.locator("#scanfare").inputValue(), "18.4", "what they typed stays");
    await page.locator("[data-fare=cash]").click(); await until(() => w.fares, "sent"); assert.equal(w.fares[0].fare_pence, 1840); assert.equal(w.fares[0].paid, "cash"); await page.locator("#cabask").waitFor({ state: "hidden" });
    w.due[0].state = "wrong"; await page.reload(); await page.getByText("says the fare isn't right").waitFor(); assert.equal(await page.locator("#scanfare").inputValue(), "18.40"); await page.locator('[data-fare=""]').click(); await page.locator("#cabask").waitFor({ state: "hidden" }); assert.equal(w.fares[1].fare_pence, null); await d.done();
  })),
  check("a booking link has no in-cab buttons, and no translator without a firm", async () => {
    const d = await passenger({ book: true }); await d.page.locator("#bf").waitFor(); assert(!await d.page.locator("#incab").isVisible()); assert(!await d.page.locator("#dface").isVisible()); assert(await d.page.locator("#bookme").isVisible()); await d.done();
    const e = await passenger({ w: { can: false } }); await e.page.locator("#gotalk", { hasText: "isn't on in this cab right now" }).waitFor(); assert(await e.page.locator("#gotalk").isDisabled()); await e.done();
  }),
  check("the driver: yes makes them BUSY until they drop off, then it's over", async () => {
    const d = await driver({ asks: [ride()] }), { w, page } = d;
    await page.locator("#cabask", { hasText: "Kings Cross Station" }).waitFor(); await d.shot("driver-asked"); assert.deepEqual(w.sets, [], "nothing without a tap");
    await page.locator("[data-ask=yes]").click(); await until(() => w.trip, "BUSY"); assert.deepEqual(w.sets, ["on_board"]);
    await page.locator("#cabask").waitFor({ state: "hidden" }); await wait(1500); await d.shot("driver-taken"); assert.equal(await page.locator("#stickercard").count(), 0, "one card, not two");
    await page.reload(); await page.locator("#onoff button.on").waitFor(); await wait(2500); assert.deepEqual(w.sets, ["on_board"], "a restart doesn't end it");
    if (!await page.locator("[data-tripend]").first().isVisible()) await page.locator("#tabs button").nth(1).click(); await page.locator("[data-tripend]").first().click(); await until(() => w.sets.includes("done"), "over"); assert.equal(w.trip, null); await d.done();
  }),
  ...[[390, 800], [360, 640], [1280, 800], [1024, 600], [800, 1280], [960, 600]].map(([width, height]) => check(`the driver's screen at ${width} x ${height}: all of the card shows, with the panel shut and with the sat nav on`, async () => {
    const d = await driver({ width, height, asks: [ride({ near: null, to: "The Royal Borough Hotel and Conference Centre, 100 Westminster Bridge Road, London" })] }), { page } = d;
    const fits = async (when) => { await page.locator("#cabask").waitFor(); await wait(400); for (const q of ["#cabask", "[data-ask=no]", "[data-ask=yes]"]) {
      const b = await page.locator(q).boundingBox(); assert(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height, `${when}: ${q} is off the screen, ${JSON.stringify(b)}`);
      assert(await page.locator(q).evaluate((el) => { const r = el.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return el.contains(at); }), `${when}: ${q} is covered`); } };
    await fits("to start with"); await d.shot(`card-${width}`);
    if (await page.locator("#soundoff").isVisible()) await page.locator("#soundoff").click();
    if (await page.locator("#panc").isVisible()) { await page.locator("#panc").click(); await fits("panel shut"); }
    if (width < 700) await page.click('[data-t="map"]');
    await page.fill("#srchq", "NW1 2DB"); await page.keyboard.press("Enter"); await page.locator("#navbot").waitFor(); await fits("sat nav on"); await d.shot(`card-nav-${width}`); await d.done();
  })),
  check("the driver: a firm without trips, and no", async () => {
    const d = await driver({ trips: false, asks: [ride({ near: null })] }), { w, page } = d;
    await page.getByText("Not checked that this phone is in your cab").waitFor(); await d.shot("driver-unchecked"); await page.locator("[data-ask=yes]").click(); await until(() => w.sets.includes("on_board"), "taken");
    if (!await page.locator("[data-askend]").first().isVisible().catch(() => false)) await page.locator("#tabs button").nth(1).click(); await page.locator("[data-askend]").first().click(); await until(() => w.sets.includes("done"), "over"); await d.done();
    const e = await driver({ asks: [ride()] }); await e.page.locator("[data-ask=no]").click(); await until(() => e.w.sets[0] === "no", "no"); await e.page.locator("#cabask").waitFor({ state: "hidden" }); assert.equal(e.w.trip, null); await e.done();
  }),
  check("the driver: with a job on, yes only sets the sat nav", async () => {
    const d = await driver(), { w, page } = d;
    w.jobs = [{ id: "99999999-2222-4333-8444-555555555555", status: "allocated", pickup: "W2 1HB", dropoff: "NW1 2DB", pickup_at: new Date().toISOString(), on_way_at: new Date().toISOString(), pay_pence: 2000, pickup_lat: 51.5, pickup_lng: -0.17, vias: [] }]; w.asks = [ride()];
    await page.reload(); await page.getByText("Yes only sets the sat nav").waitFor(); await page.locator("[data-ask=yes]").click(); await until(() => w.sets[0] === "noted", "noted"); assert.equal(w.trip, null); await d.done();
  }),
  check("the driver: the translator starts by itself by the cab, and waits for a yes when that isn't known", async () => {
    const d = await driver({ asks: [ride({ kind: "talk", to: null })] }); await until(() => d.w.sets[0] === "linked", "on"); assert(d.w.link); await d.done();
    const e = await driver({ asks: [ride({ kind: "talk", to: null, near: null })] }); await e.page.getByText("wants the translator").waitFor(); await wait(1000); assert.equal(e.w.link, null); await e.page.locator("[data-ask=yes]").click(); await until(() => e.w.sets[0] === "linked", "on"); await e.done();
  }),
]);
http.close(); process.exit(failed.length ? 1 : 0);
