// A passenger's call answered or rejected by voice (driver-ears.js), in a browser with a stand-in for its speech recognition, which can't hear anything
// in a test. Whether a real tablet hears a driver over a real cab has to be tried in one: Me > Answer calls and jobs by voice > Try it.
//   node supabase/tests/call_voice.mjs        (SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await f()) return; assert.fail(`never happened: ${what}`); };
const ID = "0a0a0a0a-0000-4000-8000-000000000007", LINE = "0a0a0a0a-0000-4000-8000-000000000008", RINGID = "0a0a0a0a-0000-4000-8000-000000000009";
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });

/** The page's side: a recogniser that hears what the test says, a voice that says nothing for a moment, and a note of what had the microphone when */
function fakes({ on, broken }) {
  if (on) localStorage.setItem("cabdesk.callVoice", "1");
  globalThis.ears = { open: null, starts: 0, spoken: [], log: [] };
  globalThis.SpeechRecognition = undefined;
  globalThis.webkitSpeechRecognition = class {
    start() { ears.starts++; ears.log.push(speechSynthesis.speaking ? "LISTENING TO ITSELF" : "listen"); if (broken === true || ears.starts <= broken) return setTimeout(() => { this.onerror?.({ error: "network" }); this.onend?.(); }, 20); ears.open = this; }
    stop() { ears.log.push("end"); const said = ears.late; ears.late = null; if (said) hear(said); this.abort(); }
    abort() { if (ears.open === this) ears.open = null; setTimeout(() => { ears.log.push("let go"); this.onend?.(); }, 60); }
  };
  globalThis.hear = (...texts) => { const r = texts.map((transcript) => ({ transcript, confidence: 0 })); r.isFinal = true; ears.open?.onresult({ results: [r] }); };
  globalThis.talks = (yes, later) => { ears.late = later; ears.open?.[yes ? "onspeechstart" : "onspeechend"]?.(); };
  let speaking = false;
  Object.defineProperty(globalThis, "speechSynthesis", { value: { get speaking() { return speaking; }, pending: false, getVoices: () => [], cancel() { speaking = false; }, speak(u) { if (u.text.trim()) ears.spoken.push(u.text); speaking = true; setTimeout(() => { u.onstart?.(); setTimeout(() => { speaking = false; u.onend?.(); }, 300); }, 10); } } });
  const mic = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = (o) => { ears.log.push("mic"); return mic(o); };
  globalThis.RTCPeerConnection = class extends EventTarget { signalingState = "have-local-offer"; connectionState = "new"; iceGatheringState = "complete"; localDescription = { sdp: "x" }; addTrack() {} close() {} async createOffer() { return {}; } async setLocalDescription() {} async setRemoteDescription() { this.remoteDescription = {}; this.connectionState = "connected"; this.onconnectionstatechange?.(); } };
}
const only = process.argv[2];
/** kind: "line", a call from General Dispatcher, or "ring", the passenger of a job. */
async function check(name, f, { on = true, broken = false, kind = "line", more = {} } = {}) {
  if (only && !name.includes(only)) return;
  const w = { calls: false, tries: 0, st: "ringing", asked: [], replies: [], over: false };
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: true, topic: null, waiting: [], ring: w.calls && kind === "ring" && !w.replies.length ? { id: RINGID, firm: "Test Cabs", left: 45, miles: null, job: true, ref: "J7" } : null }, lines: { on: true, agreed: true, topic: null, calls: w.calls && kind === "line" && !w.over ? [ID] : [] } });
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block", permissions: ["microphone"] }), page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message)); page.setDefaultTimeout(15000); await page.addInitScript(fakes, { on, broken });
  await ctx.routeWebSocket(/.*/, (s) => s.close());
  await ctx.route((u) => u.hostname !== "localhost", (r) => {
    const u = new URL(r.request().url()), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, say = (json, status = 200) => r.fulfill({ status, headers, json });
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
    const b = u.pathname.includes("/driver") ? r.request().postDataJSON() ?? {} : null; if (!b) return r.abort();
    if (u.pathname.endsWith("/driver-line")) {
      w.asked.push(b.action); if (b.action === "answer") w.st = "answered"; if (b.action === "end") w.st = "declined";
      return say({ ok: true, call: { status: w.st, left: 40, km: 0.6, mins: 3, follow_on: false, several: true, place: "David Road, CV1 2BW", lat: 52.408, lng: -1.51, answer: w.st === "answered" && !w.lost ? "v=0" : null, ...more }, job: null });
    }
    if (b.action === "line_get") return say({ calls: w.calls && kind === "line" && !w.over ? [{ id: ID, line: LINE, answered: false, at: new Date().toISOString() }] : [] });
    if (b.action === "line_set") { if (b.to === "over") w.over = true; return say({ ok: true }); }
    if (b.action === "ring") return say({ ring: home().dispatch.ring });
    if (b.action === "ring_reply") { if (w.cut && ++w.tries <= w.cut) return b.do === "answer" ? r.abort() : say({ error: "Busy" }, 503); w.replies.push(b.do); return say({ status: b.do === "answer" ? "ended" : "declined" }); }
    if (b.action === "offer_get") return say({ offers: [] });
    return say(home());
  });
  const ears = () => page.evaluate(() => ({ open: !!globalThis.ears.open, starts: globalThis.ears.starts, spoken: globalThis.ears.spoken, log: globalThis.ears.log }));
  const t = { w, page, ears, box: page.locator(kind === "line" ? "#lines" : "#rings"), open: () => until("it listens", async () => (await ears()).open), hear: (...x) => page.evaluate((x) => hear(...x), x),
    call: async () => { w.calls = true; await page.reload(); await page.locator(kind === "line" ? "#lnyes" : "#rgyes").waitFor(); }, shot: async (n) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${n}.png`) }); } };
  try { await page.goto(`${site}/driver-app.html?look=new&k=${"a".repeat(48)}`); await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => e.name.endsWith("/driver"))); await f(t); assert.deepEqual(errors, []); assert.ok(!(await ears()).log.includes("LISTENING TO ITSELF")); console.log(`ok  ${name}`); }
  catch (e) { await page.screenshot({ path: "/tmp/failed.png" }).catch(() => {}); console.error(`FAILED  ${name}`, errors); throw e; } finally { await ctx.close(); }
}

await check("only the command by itself counts", async ({ page }) => {
  const say = (l) => page.evaluate(async (l) => { const { meant } = await import("./driver-ears.js"); return l.map(meant); }, l);
  for (const t of await say(["answer", "Answer.", "Answer it please", "yes, answer the call", "accept", "pick up", "answer answer"])) assert.equal(t, "yes");
  for (const t of await say(["and sir", "ansa", "the answer", "Hansa"])) assert.equal(t, "yes", "misheard");
  for (const t of await say(["eject", "I reject", "regect it"])) assert.equal(t, "no", "misheard");
  for (const t of await say(["reject", "Reject!", "no reject it", "decline the call", "rejected"])) assert.equal(t, "no");
  for (const t of await say(["", null, "yes", "no", "okay", "don't answer", "do not reject it", "I'll answer that later", "what's the answer to six across", "the answer is no", "eject the disc", "yes and sir would like",  "answer or reject", "answer me this", "the next question", "turn left then pick up my sister"])) assert.equal(t, null);
});
await check("the Android app: the tablet's own recogniser, asked again after each ring, and let go of at a tap", async ({ page }) => {
  const got = await page.evaluate(async () => {
    const { makeEars } = await import("./driver-ears.js"), wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), said = ["what time is it", "answer"], log = []; let end = null;
    const ca = { listen: ({ lang }) => new Promise((ok) => { log.push(lang); end = () => { end = null; ok({ text: "" }); }; const text = said.shift(); if (text) setTimeout(ok, 600, { text }); }), endListen: async () => { log.push("end"); end?.(); } };
    const ears = makeEars({ native: true, ca, say: async () => {}, hush() {}, hidden: () => false });
    const first = await new Promise((ok) => ears.start({ words: "", yes: () => ok("yes"), no: () => ok("no") })), heard = log.filter((l) => l === "en-GB").length;
    let called = false; const stop = ears.start({ words: "", yes: () => { called = true; }, no: () => { called = true; } }); while (!end) await wait(50); stop(); await ears.free();
    return { first, heard, called, free: end === null, none: makeEars({ native: true, ca: null }).able() };
  });
  assert.deepEqual(got, { first: "yes", heard: 2, called: false, free: true, none: false });
});
await Promise.all([
  check("answer: the call is answered, once the listening has let go of the microphone", async ({ w, page, ears, open, hear, call, box, shot }) => {
    await call(); await open(); await box.getByText("Listening: say").waitFor(); await shot("ringing"); assert.deepEqual((await ears()).spoken, ["Passenger calling. Say answer, or reject."]);
    await hear("answer"); await page.getByText("Talking").waitFor(); assert.equal(w.asked.filter((a) => a === "answer").length, 1);
    const { log, starts } = await ears(); assert.ok(log.indexOf("let go") >= 0 && log.indexOf("let go") < log.indexOf("mic"), log.join()); await wait(3000); assert.equal((await ears()).starts, starts, "it stops listening once they're talking");
  }),
  check("reject: the call goes, and isn't answered", async ({ w, open, hear, call, box }) => { await call(); await open(); await hear("reject"); await box.waitFor({ state: "hidden" }); await until("the no goes", () => w.asked.includes("end")); assert.ok(!w.asked.includes("answer")); }),
  check("other talk does nothing, not even when it starts with the word", async ({ w, page, ears, open, hear, call }) => {
    await call(); await open(); await hear("can you answer that for me"); await hear("answer"); await wait(200); await hear("answer me one thing"); await wait(1500); assert.ok(!w.asked.includes("answer")); assert.ok(await page.locator("#lnyes").isVisible());
    const n = (await ears()).starts; await until("it rings and listens again", async () => (await ears()).starts > n); await open(); await hear("hand sir", "answer"); await page.getByText("Talking").waitFor();
    assert.equal((await ears()).spoken.filter((t) => t.startsWith("Passenger calling")).length, 1, "who it is, is said once");
  }),
  check("the buttons still work", async ({ w, page, open, call }) => { await call(); await open(); await page.click("#lnyes"); await page.getByText("Talking").waitFor(); assert.equal(w.asked.filter((a) => a === "answer").length, 1); }),
  check("a follow-on job says what answering means first", async ({ ears, open, call }) => { await call(); await open(); const { spoken } = await ears(); assert.equal(spoken.length, 1); assert.match(spoken[0], /^Follow-on job.*yours to do next\. Say answer, or reject\.$/); }, { more: { follow_on: true } }),
  check("listening that doesn't work says so, and it rings on for a tap", async ({ w, page, ears, call, box }) => { await call(); await box.getByText("Voice isn't working just now").waitFor(); const n = (await ears()).starts; await wait(4000); assert.equal((await ears()).starts, n); await page.click("#lnno"); await until("the no goes", () => w.asked.includes("end")); }, { broken: true }),
  check("switched off, it never listens", async ({ page, ears, call }) => { await call(); await wait(4000); assert.equal((await ears()).starts, 0); assert.equal(await page.locator("#lines [data-ear]").count(), 0); }, { on: false }),
  check("still talking when the turn is up: it's heard out", async ({ page, open, call }) => { await call(); await open(); await wait(5000); await page.evaluate(() => talks(true, "answer")); await page.getByText("Talking").waitFor(); }),
  check("words that weren't the command: it says what to say, once", async ({ page, ears, open, hear, call, box }) => {
    await call(); await open(); await hear("what a lovely day"); await until("it says so", async () => (await ears()).spoken.length === 2); assert.equal((await ears()).spoken[1], "Say answer, or reject."); await open(); await box.getByText("Didn't catch that").waitFor();
    await hear("still a lovely day"); const n = (await ears()).starts; await until("it listens again", async () => (await ears()).starts > n); assert.equal((await ears()).spoken.length, 2); await hear("ansa"); await page.getByText("Talking").waitFor();
  }),
  check("a bad signal for a moment: it tries again by itself", async ({ page, open, hear, call, box }) => { await call(); await box.getByText("Voice isn't working just now").waitFor(); await open(); await box.getByText("Listening: say").waitFor(); await hear("answer"); await page.getByText("Talking").waitFor(); }, { broken: 2 }),
  check("the phone server lost the call: it gives up and says so out loud", async ({ w, page, ears, open, hear, call, box }) => {
    w.lost = true; await call(); await open(); await hear("answer"); await box.getByText("Connecting").waitFor(); const from = Date.now(); await page.getByText("Couldn't connect the call").waitFor(); assert.ok(Date.now() - from < 12000);
    await until("it's said", async () => (await ears()).spoken.at(-1).startsWith("Couldn't connect the call")); await until("the other side is told", () => w.asked.includes("end")); await box.waitFor({ state: "hidden" });
  }),
  check("the passenger of a job, no signal for a moment: the answer is sent again", async ({ w, open, hear, call }) => { await call(); w.cut = 1; await open(); await hear("answer"); await until("answered", () => w.replies.includes("answer")); assert.equal(w.replies[0], "answer"); }, { kind: "ring" }),
  check("the passenger of a job, no signal for a moment: the no is sent again, and it says Rejected", async ({ w, ears, open, hear, call }) => { await call(); w.cut = 2; await open(); await hear("reject"); await until("the no goes", () => w.replies.length); assert.deepEqual(w.replies, ["decline"]); assert.equal((await ears()).spoken.at(-1), "Rejected."); }, { kind: "ring" }),
  check("the switch in Me, and trying it with a pretend call", async ({ w, page, ears, open, hear, shot }) => {
    await page.click('.tabs [data-t="me"]'); await page.locator("#panh, #peek, #main").getByText("Settings", { exact: true }).first().click(); await page.click('[data-pdeep="calls"]'); await page.check("#earson"); await page.waitForFunction(() => localStorage.getItem("cabdesk.callVoice") === "1"); await shot("me-switch");
    await page.click("#earstry"); await open(); await hear("reject"); await page.getByText('Heard "reject"').waitFor(); assert.deepEqual(w.asked, [], "nothing is sent"); assert.deepEqual((await ears()).spoken, ["This is a pretend call. Say answer, or reject.", "Heard \"reject\""]);
  }, { on: false }),
  check("the passenger of a job: answer", async ({ w, open, hear, call }) => { await call(); await open(); await hear("answer it"); await until("answered", () => w.replies.includes("answer")); assert.equal(w.replies[0], "answer"); }, { kind: "ring" }),
  check("the passenger of a job: reject", async ({ w, open, hear, call, box }) => { await call(); await open(); await hear("reject"); await box.waitFor({ state: "hidden" }); await until("the no goes", () => w.replies.length); assert.deepEqual(w.replies, ["decline"]); }, { kind: "ring" }),
]);
await browser.close(); http.close(); http.closeAllConnections();
