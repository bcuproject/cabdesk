// Where the passenger is, live, on the driver app's map (driver-where.js), in a browser against stand-ins for the driver function and General
// Dispatcher. The rules about who may see it are General Dispatcher's (its passenger_live.sql).   node supabase/tests/passenger_live.mjs   (SHOTS=folder saves pictures)
// The map itself comes from General Dispatcher's copy of MapLibre: MAPLIBRE=its web/vendor folder, next to this repository if left out.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, MAPS = process.env.MAPLIBRE ?? new URL("../../../general-dispatcher/web/vendor/", import.meta.url).pathname, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] }), A = "0a0a0a0a-0000-4000-8000-00000000000", LINE = `${A}8`;
const LINE2 = `${A}9`;
const until = async (what, f) => { for (const end = Date.now() + 26000; Date.now() < end; await new Promise((ok) => setTimeout(ok, 100))) if (await f()) return; assert.fail(`never happened: ${what}`); };

async function check(name, w, f) {
  Object.assign(w, { spot: null, asked: [], over: [] }); const errors = [];
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: "available", busy: !!w.job, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: true, agreed: true, topic: null, calls: w.lines ? [`${A}7`, `${A}6`].slice(0, w.over.length ? 1 : 2) : w.over.length || w.wait ? [] : [`${A}7`] } });
  const ctx = await browser.newContext({ viewport: w.size ?? { width: 1280, height: 800 }, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block", geolocation: { latitude: 52.41, longitude: -1.505 }, permissions: ["geolocation", "microphone"] }), page = await ctx.newPage();
  page.setDefaultTimeout(20000); page.on("pageerror", (e) => errors.push(e.message)); await ctx.routeWebSocket(/.*/, (s) => s.close());
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const u = new URL(r.request().url()), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, say = (json, status = 200) => r.fulfill({ status, headers, json });
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
    if (/maplibre-gl.min/.test(u.pathname)) { const css = u.pathname.endsWith(".css"); return r.fulfill({ headers, contentType: css ? "text/css" : "text/javascript", body: readFileSync(join(MAPS, `maplibre-gl-4.7.1.${css ? "css" : "js"}`)) }); }
    if (/postcodes/.test(u.hostname)) return say({ status: 200, result: { latitude: 52.4085, longitude: -1.512 } });
    if (/style|styles/.test(u.pathname) && /tiles|map/.test(u.hostname)) return say({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#dfe3ea" } }] });
    if (u.pathname.endsWith("/driver-line")) { const b = r.request().postDataJSON(); w.asked.push(b); return w.gd(b, say); }
    if (!u.pathname.endsWith("/driver")) return r.abort();
    const b = r.request().postDataJSON() ?? {};
    if (b.action === "line_get") return say({ calls: [{ id: `${A}7`, line: LINE, answered: !!w.job, at: new Date().toISOString() }, ...(w.back === "ringing" ? [{ id: `${A}6`, line: LINE2, answered: false, at: new Date().toISOString() }] : [])] });
    if (b.action === "line_set") { if (b.to === "over") w.over.push(b.id); return say({ ok: true }); }
    if (b.action === "offer_get") return say({ offers: [] });
    return say(home()); });
  try { await page.goto(`http://localhost:${http.address().port}/driver-app.html?look=new&k=${"a".repeat(48)}`); await f({ w, page, see: (t) => page.getByText(t).first().waitFor(), shot: async (n) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${n}.png`) }); } }); assert.deepEqual(errors, []); console.log(`ok  ${name}`); }
  catch (e) { await page.screenshot({ path: "/tmp/failed.png" }).catch(() => {}); console.error(`FAILED  ${name}`, errors); throw e; } finally { await ctx.close(); }
}
const here = { lat: 52.4081, lng: -1.5105, accuracy: 14, ago: 2 };

const rang = () => ({ st: "ringing", gd(b, say) {
    if (b.action === "spot") return say({ ok: true, spot: this.spot });
    if (b.action === "take" || b.action === "refuse") { this.said = b.action; if (b.action === "refuse") this.st = "ended"; }
    if (b.action === "step") this.status = b.to;
    if (b.action === "answer") this.st = "answered"; if (b.action === "end") this.st = "ended";
    const decide = ["answered", "ended"].includes(this.st) && !this.said && !this.late;
    say({ ok: true, call: { status: this.st, left: 25, km: 0.6, follow_on: false, answer: this.st === "answered" ? "v=0" : null, ...(this.st === "ended" && !decide ? {} : { place: "David Road, CV1 2BW", lat: 52.408, lng: -1.51, mins: 3 }), ...(decide ? { decide: 500 } : {}) },
      job: this.said !== "take" ? null : { ref: "J8", status: this.status ?? "allocated", pickup: "David Road, CV1 2BW", pickup_lat: 52.4081, pickup_lng: -1.5105, dropoff: "", stops: [], people: 1, bags: 0, pickup_at: new Date().toISOString(), price_kind: "meter", price_pence: null, agreed: true, passenger_name: "WhatsApp passenger", notes: "" } });
  } });
const answer = async ({ page, see, shot }) => {
    await page.evaluate(() => { globalThis.RTCPeerConnection = class extends EventTarget { signalingState = "have-local-offer"; connectionState = "new"; iceGatheringState = "complete"; localDescription = { sdp: "x" }; addTrack() {} close() {} async createOffer() { return {}; } async setLocalDescription() {} async setRemoteDescription() { this.remoteDescription = {}; this.connectionState = "connected"; this.onconnectionstatechange?.(); } }; });
    await see("Passenger calling"); await see("David Road, CV1 2BW"); await see("3 minutes away"); await page.locator(".call-pin").waitFor(); await new Promise((ok) => setTimeout(ok, 1200));
    const box = await page.locator("#lines").boundingBox(), apart = async (q) => { const b = await page.locator(q).boundingBox(); assert.ok(b.y + b.height <= box.y || b.x >= box.x + box.width || b.x + b.width <= box.x, `${q} is clear of the call's box: ${JSON.stringify([b, box])}`); };
    assert.ok(box.height < 215, `a small box: ${box.height}`); await apart(".call-pin"); await apart(".me-cab"); await shot?.("ringing"); await page.click("#lnyes"); await page.getByText("Talking").waitFor(); await page.locator("#lntake").waitFor();
};

/** They have the trip on one line, and its passenger rings again on another */
const again = (status) => ({ job: true, status, back: "ringing", lines: 2, gd(b, say) {
    if (b.action === "spot") return say({ ok: true, spot: null });
    if (b.line !== LINE2) return say({ ok: true, call: { status: "ended", left: 0 }, job: { ref: "J8", status, pickup: "David Road, CV1 2BW", pickup_lat: 52.4081, pickup_lng: -1.5105, dropoff: "", stops: [], people: 1, bags: 0, pickup_at: new Date().toISOString(), price_kind: "meter", price_pence: null, agreed: true, passenger_name: "WhatsApp passenger", notes: "" } });
    if (b.action === "answer") this.back = "answered"; if (b.action === "end") this.back = this.back === "ringing" ? "declined" : "ended";
    say({ ok: true, call: { status: this.back, left: 25, km: null, mins: null, follow_on: false, several: false, place: null, answer: this.back === "answered" ? "v=0" : null, back: { ref: "J8", status, pickup: "David Road, CV1 2BW", name: null } }, job: null });
  } });

await Promise.all([
  check("their passenger calls back: an existing customer, with nothing to accept, and the trip goes on", again("allocated"), async ({ w, page, see, shot }) => {
    await page.evaluate(() => { globalThis.RTCPeerConnection = class extends EventTarget { signalingState = "have-local-offer"; connectionState = "new"; iceGatheringState = "complete"; localDescription = { sdp: "x" }; addTrack() {} close() {} async createOffer() { return {}; } async setLocalDescription() {} async setRemoteDescription() { this.remoteDescription = {}; this.connectionState = "connected"; this.onconnectionstatechange?.(); } }; });
    const box = page.locator("#lines"); await see("Existing customer calling back"); await box.getByText("Your customer · Job J8 · Pickup").waitFor(); await box.getByText("David Road, CV1 2BW").waitFor(); await box.getByText("It stays yours").waitFor(); await shot("back");
    assert.deepEqual((await box.locator("button").allInnerTexts()).map((t) => t.trim()), ["Decline", "Answer"]);
    await page.click("#lnyes"); await page.getByText("Talking").waitFor(); assert.deepEqual((await box.locator("button").allInnerTexts()).map((t) => t.trim()), ["Mute", "Hang up"], "nothing to accept"); await shot("back-talking");
    await page.click("#lnend"); await until("only the call's line is over", () => w.over.length); assert.deepEqual(w.over, [`${A}6`]); assert.equal(await page.locator("[data-lineto]").count() > 0, true, "the job is still there");
    assert.ok(!w.asked.some((b) => ["take", "refuse", "hand_back", "step"].includes(b.action)));
  }),
  check("and declined: the trip stays theirs", again("arrived"), async ({ w, page, see }) => {
    await see("Existing customer calling back"); await page.click("#lnno"); await until("the call's line is over", () => w.over.length); assert.deepEqual(w.over, [`${A}6`]); assert.ok(await page.locator("[data-lineto]").count() > 0);
  }),
  check("a job: the dot, how exact, how old, and gone once they're on board", { job: true, status: "allocated", gd(b, say) {
    if (b.action === "spot") return say({ ok: true, spot: this.spot });
    if (b.action === "step") this.status = b.to;
    say({ ok: true, call: null, offer: true, job: { ref: "J7", status: this.status, pickup: "West Orchards, CV1 1QX", pickup_lat: 52.409, pickup_lng: -1.511, dropoff: "", stops: [], people: 1, bags: 0, pickup_at: new Date().toISOString(), price_kind: "meter", price_pence: null, passenger_name: "Pat Smith", notes: "" } });
  } }, async ({ w, page, see, shot }) => {
    await see("West Orchards"); await until("it asks", () => w.asked.some((b) => b.action === "spot")); assert.equal(await page.locator(".pax-live").count(), 0);
    w.spot = here; await see("The passenger is sharing where they are now"); await see("Within about 15 metres"); await page.locator(".pax-live").waitFor(); await shot("job-live");
    assert.deepEqual(await page.locator("[data-wherenav]").allInnerTexts(), ["Sat nav to them"]);
    const at = () => page.locator(".pax-live").evaluate((e) => e.style.transform), was = await at(); w.spot = { ...here, lat: 52.4095, ago: 130 }; await until("the dot moves", async () => await at() !== was);
    await see("2 minutes ago. They may have moved"); await page.locator(".pax-live.old").waitFor();
    assert.ok(w.asked.every((b) => !("spot" in b)), "nothing about them goes back out");
    w.status = "on_board"; await until("on board: gone, and not asked for", async () => await page.locator(".pax-live").count() === 0 && await page.getByText("sharing where they are now").count() === 0);
  }),
  check("someone who rang from the map: the address, Sat nav and live place stay after the call, until the driver accepts", rang(), async ({ w, page, see, shot }) => {
    await answer({ page, see, shot }); await shot("rang-talking"); await page.click("#lnend");
    await see("Passenger who rang you"); await see("David Road, CV1 2BW"); assert.equal(w.over.length, 0, "the line stays"); await shot("rang");
    await page.reload(); await see("Passenger who rang you"); await see("David Road, CV1 2BW");   // the tablet restarted
    await page.locator(".jxp.pickup").click(); await shot("rang-map"); await page.click("#jobmap [data-jm=go]"); await page.locator("#navtop").waitFor({ state: "visible" }); await page.click("#navend");
    w.spot = here; await see("The passenger is sharing where they are now"); await page.locator(".pax-live").waitFor(); await shot("rang-live");
    await page.click("[data-whereyes]"); await see("The trip is yours"); await see("The price you agreed"); await see("Passenger call · J8"); assert.equal(await page.getByText("Passenger who rang you").count(), 0);
    await page.locator(".pax-live").waitFor(); await shot("rang-accepted"); assert.equal(w.over.length, 0);
  }),
  check("accepted on the call", rang(), async ({ w, page, see, shot }) => {
    await answer({ page, see, shot }); await page.click("#lntake"); await see("This trip is yours"); await page.getByText("Talking").waitFor(); assert.equal(w.said, "take"); await shot("accepted-talking");
    await page.click("#lnend"); await see("Passenger call · J8"); assert.equal(await page.getByText("Passenger who rang you").count(), 0);
  }),
  check("rejected on the call: it ends, and they're free", rang(), async ({ w, page, see, shot }) => {
    await answer({ page, see, shot }); await page.click("#lnrefuse"); await see("Rejected"); await until("over", () => w.over.length > 0); assert.equal(w.said, "refuse");
    assert.equal(await page.locator("#lines").isVisible(), false); assert.equal(await page.getByText("Passenger who rang you").count(), 0);
  }),
  check("no answer from the driver in time", rang(), async ({ w, page, see, shot }) => {
    await answer({ page, see, shot }); await page.click("#lnend"); await see("Passenger who rang you"); w.late = true; await see("isn't waiting for you any more"); await until("over", () => w.over.length > 0); assert.equal(await page.getByText("Passenger who rang you").count(), 0);
  }),
  check("on a phone: the box is small, over the map", { ...rang(), size: { width: 390, height: 844 }, wait: true }, async ({ w, page, see, shot }) => {
    await page.click('[data-t="map"]'); await page.locator(".me-cab").waitFor(); w.wait = false; await answer({ page, see, shot: (n) => shot(`phone-${n}`) }); await shot("phone-talking"); await page.click("#lnend"); await see("Passenger who rang you"); await shot("phone-rang");
  }),
  check("with the sat nav going: the cab stays clear of the box, and the drive goes on", { ...rang(), wait: true }, async ({ w, page, see, shot }) => {
    await page.locator(".me-cab").waitFor(); await page.fill("#srchq", "CV1 1AA"); await page.keyboard.press("Enter"); await page.locator("#navbot").waitFor(); w.wait = false;
    await answer({ page, see, shot: (n) => shot(`nav-${n}`) }); await page.click("#lnrefuse"); await see("Rejected"); assert.ok(await page.locator("#navbot").isVisible());
  }),
  check("the sat nav on a phone: the cab is above the box", { ...rang(), size: { width: 390, height: 844 }, wait: true }, async ({ w, page, see, shot }) => {
    await page.click('[data-t="map"]'); await page.locator(".me-cab").waitFor(); await page.fill("#srchq", "CV1 1AA"); await page.keyboard.press("Enter"); await page.locator("#navbot").waitFor(); w.wait = false;
    await answer({ page, see, shot: (n) => shot(`phone-nav-${n}`) }); await page.click("#lnend"); await see("Passenger who rang you");
  }),
  check("a booked passenger rings: from, to and the price in the same small box", { gd(b, say) {
    say({ ok: true, call: { status: "ringing", left: 25, km: 1.2, mins: 5, follow_on: false, answer: null }, job: { ref: "J9", status: "offered", pickup: "The Belgrade Theatre, Belgrade Square, Coventry, CV1 1GS", pickup_lat: 52.4095, pickup_lng: -1.5125, dropoff: "Birmingham Airport, B26 3QJ", stops: [], people: 2, bags: 1, pickup_at: new Date().toISOString(), price_kind: "fixed", price_pence: 3200, language: null } });
  } }, async ({ page, see, shot }) => { await see("Passenger calling"); await see("£32.00"); await see("Birmingham Airport"); await page.locator(".call-pin").waitFor(); await shot("booked-ringing"); }),
]);
await browser.close(); http.close();
