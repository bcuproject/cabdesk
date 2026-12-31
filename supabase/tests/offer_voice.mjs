// A job offer from General Dispatcher: the countdown waits for the reading, whatever the driver's other devices say, and then "accept" or "reject" said out loud
// answers it (driver-offers.js, driver-ears.js). In a browser with a stand-in for its voice and its speech recognition, as in call_voice.mjs.
//   node supabase/tests/offer_voice.mjs [part of a name]        (SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), only = process.argv[2];
const until = async (what, f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await f()) return; assert.fail(`never happened: ${what}`); };
const id = (n) => `0a0a0a0a-0000-4000-8000-${String(n).padStart(12, "0")}`, READING = 4000;
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });

function fakes({ on, reads, READING }) {
  if (on) localStorage.setItem("cabdesk.callVoice", "1"); if (!reads) localStorage.setItem("cabdesk.readJobs", "0");
  globalThis.ears = { open: null, starts: 0, spoken: [], log: [], quiet: 0 }; let speaking = false;
  globalThis.SpeechRecognition = undefined;
  globalThis.webkitSpeechRecognition = class {
    start() { ears.starts++; if (speaking) ears.log.push("LISTENING TO ITSELF"); if (Date.now() - ears.quiet < 300) ears.log.push("too soon after the voice"); ears.open = this; }
    stop() { this.abort(); }
    abort() { if (ears.open === this) ears.open = null; setTimeout(() => this.onend?.(), 60); }
  };
  globalThis.hear = (...texts) => { const r = texts.map((transcript) => ({ transcript, confidence: 0 })); r.isFinal = true; ears.open?.onresult({ results: [r] }); };
  Object.defineProperty(globalThis, "speechSynthesis", { value: { get speaking() { return speaking; }, pending: false, getVoices: () => [], cancel() { speaking = false; },
    speak(u) { if (!u.text.trim()) return; ears.spoken.push(u.text); speaking = true; setTimeout(() => { u.onstart?.(); setTimeout(() => { speaking = false; ears.quiet = Date.now(); u.onend?.(); }, u.text.startsWith("New job") ? READING : 300); }, 10); } } });
  const was = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (...a) { if (ears.open) ears.log.push(`sound ${Math.round(this.frequency.value)}`); return was.apply(this, a); };
}
/** gd: General Dispatcher, which knows "read" (214) or not (old) */
async function check(name, f, { on = true, reads = true, old = false, aboard = false, n = 1, long = READING, inbox = 0, fav = null } = {}) {
  if (only && !name.includes(only)) return;
  const w = { pence: 1850, on: false, asked: [], offers: Array.from({ length: n }, (_, i) => ({ id: id(i + 1), status: "waiting", ends: 0, heard: false, read: false })) };
  const heard = (o, read) => { if (o.read || (o.heard && (!read || old))) return; o.heard = true; o.read = !!read && !old; o.ends = Date.now() + 30000; };
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: "available", busy: false, jobs: aboard ? [{ id: id(50), ref: "B1", status: "allocated", pickup: "A", dropoff: "B", pickup_at: new Date().toISOString(), pob_at: new Date().toISOString() }] : [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, lines: { on: false }, dispatch: { on: true, topic: null, waiting: w.on ? w.offers.map((o) => o.id) : [], ring: null, ...(inbox ? { inbox: id(90) } : {}) } });
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block", permissions: ["microphone"] }), page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message)); page.setDefaultTimeout(15000); await page.addInitScript(fakes, { on, reads, READING: long });
  await ctx.routeWebSocket(/.*/, (s) => s.close());
  await ctx.route((u) => u.hostname !== "localhost", async (r) => {
    const u = new URL(r.request().url()), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, say = (json, status = 200) => r.fulfill({ status, headers, json });
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
    const b = u.pathname.includes("/driver") ? r.request().postDataJSON() ?? {} : null; if (!b) return r.abort();
    if (u.pathname.endsWith("/driver-line") && b.action === "inbox") {   // the same job, in their inbox too: from the start, or a while after the offer
      return say({ ok: true, prices: false, jobs: w.on && Date.now() > (w.later ?? 0) && (fav || w.offers[0].status === "waiting") ? [{ ...(fav ? { favourite: true, only_favourites: true, quiet: w.quiet ?? true } : {}), id: id(70), ref: "J1", pickup: "12 Gosford Street, Coventry", dropoff: "The Station", stops: [], pickup_at: new Date().toISOString(), booked_at: new Date().toISOString(), asap: true, people: 1, bags: 0, price_kind: "fixed", price_pence: w.pence, held: false }] : [] });
    }
    if (u.pathname.endsWith("/driver-line")) {
      if (inbox && b.action === "look") await wait(inbox);
      const o = w.offers.find((q) => q.id === b.line); w.asked.push({ do: b.action, read: b.read, at: Date.now() }); if (!o) return say({ ok: false, error: "This has ended" }, 404);
      if (b.action === "heard") heard(o, b.read); if (b.action === "accept") { if (w.slow) await wait(w.slow); if (w.gone) { o.status = "gone"; return say({ ok: false, error: "Sorry, that job has gone" }, 409); } o.status = "accepted"; } if (b.action === "decline") { if (w.deaf) return r.abort(); o.status = "declined"; }
      return say({ ok: true, offer: { status: o.status, left: Math.max(0, Math.ceil((o.ends - Date.now()) / 1000)), started: o.heard, km: 1, follow_on: false },
        job: { ref: `J${b.line.at(-1)}`, status: o.status === "accepted" ? "allocated" : "offered", pickup: "12 Gosford Street, Coventry", dropoff: "The Station", stops: [], pickup_at: new Date().toISOString(), asap: true, people: 1, bags: 0, price_kind: "fixed", price_pence: w.pence, ...(w.help ? { help: w.help } : {}), ...(fav ? { favourite: true } : {}) } });
    }
    if (b.action === "offer_get") return say({ offers: w.on ? w.offers.filter((o) => o.status === "waiting").map((o) => ({ id: o.id, line: o.id, firm: "Test Cabs" })) : [] });
    if (b.action === "line_get") return say({ calls: [] });
    if (b.action === "line_set") return say({ ok: true });
    return say(home());
  });
  const ears = () => page.evaluate(() => ({ open: !!globalThis.ears.open, starts: globalThis.ears.starts, spoken: globalThis.ears.spoken, log: globalThis.ears.log }));
  const t = { w, page, ears, other: () => heard(w.offers[0], false), clock: () => page.locator("[data-secs] b").first().innerText(), open: () => until("it listens", async () => (await ears()).open), hear: (...x) => page.evaluate((x) => hear(...x), x),
    did: (a) => w.asked.filter((q) => q.do === a), send: async () => { w.offers.forEach((o) => { o.ends = Date.now() + 60000; }); w.on = true; await page.reload(); await page.mouse.click(500, 5); await page.locator("[data-secs]").first().waitFor(); }, shot: async (n) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${n}.png`) }); } };
  try { await page.goto(`${site}/driver-app.html?look=new&k=${"a".repeat(48)}`); await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => e.name.endsWith("/driver"))); await wait(500); await f(t); assert.deepEqual(errors, []); assert.deepEqual((await ears()).log, [], "nothing sounds while it listens"); console.log(`ok  ${name}`); }
  catch (e) { await page.screenshot({ path: "/tmp/failed.png" }).catch(() => {}); console.error(`FAILED  ${name}`, errors, w.asked.filter((a) => a.do !== "look")); process.exitCode = 1; console.error(e.message); } finally { await ctx.close(); }
}
const reading = (t) => until("it's read out", async () => (await t.ears()).spoken.some((s) => s.startsWith("New job")));

await Promise.all([
  check("another device reads nothing out and says so at once: here there's no countdown until the voice has finished, then all 30 seconds", async (t) => {
  await t.send(); await reading(t); t.other(); await wait(2600); assert.equal(await t.clock(), "Reading…", "not counting yet"); await t.shot("reading");
  await until("read is sent", () => t.did("heard").length); assert.deepEqual(t.did("heard").map((a) => a.read), [true]); await until("the countdown", async () => /^(30|29|28) sec$/.test(await t.clock()), 3000); await wait(2500); assert.equal(t.did("heard").length, 1, "once");
}),
  check("accept: asked for after the job, then heard. No ticking meanwhile", async (t) => {
  await t.send(); await reading(t); assert.match((await t.ears()).spoken[0], /It pays 18 pounds 50\. Please say accept, or reject\.$/); assert.equal((await t.ears()).starts, 0, "not over the reading");
  await t.open(); await t.page.getByText('Listening: say "accept" or "reject"').waitFor(); await t.shot("listening"); await wait(3000); await t.open(); await t.hear("accept"); await until("it's accepted", () => t.did("accept").length); await until("it says so", async () => (await t.ears()).spoken.at(-1) === "You have accepted this booking.");
  const n = (await t.ears()).starts; await wait(2000); assert.equal((await t.ears()).starts, n, "and it stops listening"); assert.equal(t.did("accept").length, 1);
}),
  check("help the passenger needs is read out before it asks for an answer", async (t) => { t.w.help = ["ramp"]; await t.send(); await reading(t); assert.match((await t.ears()).spoken[0], /Wheelchair ramp needed\..*Please say accept, or reject\.$/); }),
  check("confirmed only once General Dispatcher says so", async (t) => { t.w.slow = 2500; await t.send(); await t.open(); await t.hear("accept job"); await until("it's sent", () => t.did("accept").length); await wait(1500); assert.equal((await t.ears()).spoken.length, 1, "nothing said yet"); await until("then it is", async () => (await t.ears()).spoken.at(-1) === "You have accepted this booking."); }),
  check("another driver got it first", async (t) => { t.w.gone = true; await t.send(); await t.open(); await t.hear("accept"); await until("it says so", async () => (await t.ears()).spoken.at(-1) === "Job no longer available."); assert.ok(!(await t.ears()).spoken.includes("You have accepted this booking.")); }),
  check("anything unclear never accepts a job", async (t) => {
    const got = await t.page.evaluate(async () => { const { sureOf } = await import("./driver-ears.js"); return [["accept"], ["except", "accept"], ["I accept"], ["accept the job please"], ["a sept", "accept"], ["don't accept"], ["I can’t accept", "accept"], ["accept", "don't accept"], ["accept", "acceptance", "exception"], ["accept this booking"], ["accept", "reject"], ["accept no"], ["do not accept", "accept"], ["I might accept that one", "accept"], ["12 High Street"], [""], ["reject"], ["accept reject"], ["reject", "accept"]].map(sureOf); });
    assert.deepEqual(got, ["yes", "yes", "yes", "yes", "yes", null, null, null, "yes", "yes", null, null, null, null, null, null, "no", null, null]);
    await t.send(); await t.open(); await t.hear("I can't accept", "accept"); await wait(2500); assert.equal(t.did("accept").length + t.did("decline").length, 0); await until("it asks again", async () => (await t.ears()).spoken.at(-1) === "Please say accept, or reject.");
  }),
  check("the Android app: the tablet's own recogniser, asked again until they've said it, with no ringing", async (t) => {
    const got = await t.page.evaluate(async () => {
      const { makeEars } = await import("./driver-ears.js"), heard = ["", "I can't accept", "accept"], said = []; let n = 0;
      const ears = makeEars({ native: true, ca: { listen: () => new Promise((ok) => { n++; setTimeout(ok, 700, { text: heard.shift() }); }), endListen: async () => {} }, say: async (x) => { said.push(x); }, hush() {}, hidden: () => false });
      const how = await new Promise((ok) => ears.start({ job: true, yes: () => ok("yes"), no: () => ok("no") })); return { how, n, said };
    });
    assert.deepEqual(got, { how: "yes", n: 3, said: ["Please say accept, or reject."] });
  }),
  ...[[1, "is told only as an offer"], [1500, "heard of from the inbox first: that's cut short for the offer"]].map(([inbox, what]) => check(`a job that's in their inbox too ${what}`, async (t) => {
    await t.send(); await reading(t); await until("the offer is read", async () => (await t.ears()).spoken.some((s) => s.startsWith("New job offer"))); await t.open(); await wait(9000); const said = (await t.ears()).spoken;
    assert.equal(said.filter((s) => s.startsWith("New job offer")).length, 1); assert.ok(said.findLastIndex((s) => s.startsWith("New job,")) < said.findIndex((s) => s.startsWith("New job offer")), said.join(" | ")); assert.equal(await t.page.locator("[data-inbox]").count(), 0, "not on the list as well");
    await t.open(); await t.hear("accept"); await until("it's accepted", () => t.did("accept").length);
  }, { inbox })),
  check("a job that comes to their inbox after the offer isn't read out again while it listens", async (t) => {
    t.w.later = Date.now() + 5000; await t.send(); await reading(t); await wait(20000); const said = (await t.ears()).spoken; assert.equal(said.filter((s) => s.startsWith("New job")).length, 1, said.join(" | "));
    await t.open(); await t.hear("accept"); await until("it's accepted", () => t.did("accept").length);
  }, { inbox: 1 }),
  check("a favourite passenger's job: one alert, marked as their own customer's, answered by voice", async (t) => {
    await t.send(); await reading(t); const said = (await t.ears()).spoken; assert.match(said[0], /^New job offer from your own customer.*Please say accept, or reject\.$/); await t.page.getByText("⭐ Your own customer").first().waitFor(); await t.shot("own-customer");
    await t.open(); await t.hear("accept"); await until("it's accepted", () => t.did("accept").length);
  }, { inbox: 1, fav: true }),
  check("a favourite passenger's job that comes to the inbox first is silent there, and after it's missed it waits in the box without a sound", async (t) => {
    t.w.offers[0].status = "none"; t.w.on = true; await t.page.reload(); await t.page.mouse.click(500, 5); await t.page.locator("[data-inbox]").first().waitFor(); await wait(5000); assert.deepEqual((await t.ears()).spoken, [], "silent before the offer");
    t.w.offers[0].ends = Date.now() + 60000; t.w.offers[0].status = "waiting"; await t.page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: "offers" })));   // CabDesk's alert, as driver-sw.js passes it on: by itself the page only looks every 20 seconds
    await reading(t); await t.open(); assert.equal(await t.page.locator("[data-inbox]").count(), 0, "once on the screen");
    t.w.offers[0].status = "expired"; await t.page.locator(".ibfav [data-ibtake]").waitFor(); await wait(18000); assert.equal((await t.ears()).spoken.filter((s) => s.startsWith("New job")).length, 1, (await t.ears()).spoken.join(" | ")); await t.shot("own-customer-missed");
  }, { inbox: 1, fav: true }),
  check("a favourite passenger's job that can't come as an offer: the inbox tells them after all, once", async (t) => {
    t.w.offers[0].status = "none"; t.w.on = true; await t.page.reload(); await t.page.mouse.click(500, 5); await t.page.locator("[data-inbox]").first().waitFor(); await wait(2000); assert.deepEqual((await t.ears()).spoken, []); t.w.quiet = false;
    await until("it's told", async () => (await t.ears()).spoken.some((s) => s.startsWith("New job from your own customer")), 25000); await wait(17000); assert.equal((await t.ears()).spoken.filter((s) => s.startsWith("New job")).length, 1);
  }, { inbox: 1, fav: true }),
  check("reject", async (t) => { await t.send(); await t.open(); await t.hear("reject"); await until("the no goes", () => t.did("decline").length); assert.equal(t.did("accept").length, 0); await until("it says so", async () => (await t.ears()).spoken.at(-1) === "You have rejected this booking."); }),
  check("rejected with no signal: it doesn't say it's done until it is", async (t) => { t.w.deaf = true; await t.send(); await t.open(); await t.hear("reject"); await until("it says so", async () => (await t.ears()).spoken.at(-1) === "Your rejection hasn't gone through yet. Still trying."); assert.ok(!(await t.ears()).spoken.includes("You have rejected this booking.")); }),
  check("a long reading isn't started again while it listens for the answer", async (t) => { await t.send(); await reading(t); await wait(20000); await t.open(); await wait(12000); assert.equal((await t.ears()).spoken.filter((s) => s.startsWith("New job")).length, 1, "read once"); await t.open(); await t.hear("accept this booking"); await until("it's accepted", () => t.did("accept").length); }, { long: 24000 }),
  check("rejected: the same job never shows again, even if it's sent, unless it pays more", async (t) => {
    await t.send(); await t.open(); await t.hear("reject"); await until("the no goes", () => t.did("decline").length); const again = (n, pence) => { t.w.pence = pence; t.w.offers.push({ id: id(n * 10 + 1), status: "waiting", ends: Date.now() + 60000, heard: false, read: false }); };
    again(2, 1850); await until("no is said again by itself", () => t.did("decline").length === 2, 25000); assert.equal(await t.page.locator("[data-secs]").count(), 0); again(3, 2400); await t.page.getByText("£24").first().waitFor({ timeout: 25000 });
  }),
  check("other talk does nothing, and it says what to say, once", async (t) => {
  await t.send(); await t.open(); await t.hear("I might accept that one"); await until("it says so", async () => (await t.ears()).spoken.at(-1) === "Please say accept, or reject."); await t.open(); await t.hear("lovely day"); await wait(7000); assert.equal((await t.ears()).spoken.length, 2);
  assert.equal(t.did("accept").length + t.did("decline").length, 0); await t.open(); await t.hear("accept"); await until("it's accepted", () => t.did("accept").length);
}),
  check("a tap still works while it listens", async (t) => { await t.send(); await t.open(); await t.page.locator("[data-dyes]").first().click(); await until("it's accepted", () => t.did("accept").length); assert.equal(t.did("accept").length, 1); }),
  check("two offers: it doesn't guess which one is meant", async (t) => { await t.send(); await reading(t); await wait(READING * 2 + 4000); assert.equal((await t.ears()).starts, 0); assert.ok((await t.ears()).spoken.every((s) => !s.includes("Please say"))); }, { n: 2 }),
  check("a passenger on board: it doesn't listen", async (t) => { await t.send(); await wait(READING + 4000); assert.equal((await t.ears()).starts, 0); }, { aboard: true }),
  check("switched off: it never listens or asks", async (t) => { await t.send(); await reading(t); await wait(READING + 3000); const e = await t.ears(); assert.equal(e.starts, 0); assert.ok(!e.spoken[0].includes("Please say")); assert.equal(await t.page.locator("[data-voice]").count(), 0); }, { on: false }),
  check("reading switched off: the time starts at once, as nothing read out, and it listens", async (t) => { await t.send(); await until("heard", () => t.did("heard").length); assert.equal(t.did("heard")[0].read, undefined); await t.open(); await t.hear("accept"); await until("it's accepted", () => t.did("accept").length); }, { reads: false }),
  check("a General Dispatcher without 214: the countdown still starts, and nothing is sent over and over", async (t) => { await t.send(); await reading(t); t.other(); await until("a countdown", async () => /sec$/.test(await t.clock())); await wait(5000); assert.equal(t.did("heard").length, 1); }, { old: true }),
]);
await browser.close(); http.close(); http.closeAllConnections();
