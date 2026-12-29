// The passenger talks from their phone while the driver has the ordinary app open: the QR code, their words shown and said, the answer, and the
// end of the job. The driver app is real; CabDesk's server, General Dispatcher and the voice are stand-ins. Needs Node 22 and Playwright:
//   node supabase/tests/passenger_phone.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, what, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await f()) return; assert.fail(`never happened: ${what}`); };
const gdJob = (status, ref = "J12") => ({ ref, status, pickup: "Paddington Station", pickup_lat: 51.5154, pickup_lng: -0.1756, dropoff: "Kings Cross Station", dropoff_lat: 51.5308, dropoff_lng: -0.1238, stops: [], pickup_at: new Date().toISOString(), people: 1, bags: 0,
  price_kind: "fixed", price_pence: 1400, passenger_name: "Gail Passenger", notes: "" });

// Half a second of quiet, two seconds of someone talking (a wavering tone), then quiet
const WAV = join(mkdtempSync(join(tmpdir(), "voice-")), "a.wav");
{ const rate = 16000, n = rate * 14, b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) { const t = i / rate; b.writeInt16LE(t > 1.5 && t < 4 ? Math.round(12000 * Math.sin(2 * Math.PI * 220 * t) * (0.6 + 0.4 * Math.sin(20 * t))) : 0, 44 + i * 2); } writeFileSync(WAV, b); }

async function driver({ status = null, width = 1180, voice = null } = {}) {
  const w = { gd: status && gdJob(status), id: "line-id-1", link: null, made: 0, ends: 0, msgs: [], said: [], polls: [] };
  const home = () => ({ name: "Sam Test", company: "Test Cabs", status: "available", busy: !!w.gd, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: true, agreed: true, topic: null, calls: w.gd ? [w.id] : [], trips: true, trip: null } });
  const cabdesk = (b) => ({
    home, status: home,
    line_get: () => ({ calls: w.gd ? [{ id: w.id, line: "11111111-2222-4333-8444-555555555555", answered: true, at: new Date().toISOString(), due: null }] : [] }),
    pax_link: () => { w.link ??= { token: `token-number-${++w.made}-abcdefghijkl`, pax_lang: null }; return w.link; },
    pax_poll: () => { w.polls.push(b); return w.link ? { msgs: w.msgs.filter((m) => m.id > b.since), pax_lang: w.link.pax_lang, token: w.link.token } : { msgs: [], pax_lang: null, token: null }; },
    pax_end: () => { w.ends++; w.link = null; w.msgs = []; return { ok: true }; },
    pax_say: () => { w.said.push(b); return { ok: !!w.link?.pax_lang }; },
    translate: () => { w.asked = b; return { heard: "Yes, no problem", heard_lang: "en-GB", text: "Oui, pas de problème", lang: b.to }; },
  }[b.action]?.() ?? {});
  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", ...(voice ? [`--use-file-for-fake-audio-capture=${voice}%noloop`] : [])] });
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, geolocation: { latitude: 51.5154, longitude: -0.1755 }, permissions: ["geolocation", "microphone"], serviceWorkers: "block", deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.addInitScript(() => { globalThis.spoke = []; speechSynthesis.speak = (u) => { if (u.text.trim()) spoke.push([u.text, u.lang]); setTimeout(() => u.onend?.(), 80); }; });
  await ctx.route((u) => u.hostname !== "localhost", async (r) => {
    const u = new URL(r.request().url()), say = (json, status = 200) => r.fulfill({ status, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json });
    if (r.request().method() === "OPTIONS") return say({});
    const b = r.request().method() === "POST" ? r.request().postDataJSON() ?? {} : {};
    if (u.pathname.endsWith("/driver")) return say(cabdesk(b));
    if (u.pathname.endsWith("/driver-line")) return w.gd ? say({ ok: true, call: { status: "ended", left: 0, km: 1 }, job: w.gd }) : say({ ok: false }, 404);
    return r.abort();
  });
  const page = await ctx.newPage(), errors = []; page.setDefaultTimeout(12000); page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.goto(`http://localhost:${http.address().port}/driver-app.html?look=new&k=test-driver-key-0001`); await page.locator("#onoff button.on").waitFor();
  const words = () => page.evaluate(() => spoke.map((x) => x[0]));
  return { w, page, words, shot: (n) => SHOTS && page.screenshot({ path: join(SHOTS, `${n}.png`) }), done: async () => { await browser.close(); assert.deepEqual(errors, [], "no errors on the page"); } };
}
const failed = [];
const check = async (name, f) => { if (process.env.ONLY && !name.includes(process.env.ONLY)) return; try { await f(); console.log(`ok  ${name}`); } catch (e) { failed.push(name); console.error(`FAILED  ${name}\n${e.stack}`); } };

await Promise.all([
  check("at the pickup it listens by itself, says what they say, and sends the answer", async () => {
    const d = await driver({ status: "arrived" }), { w, page } = d;
    await until(() => w.link, "a link, without a tap"); assert.equal(w.ends, 1, "the last passenger's ended first");
    w.link.pax_lang = "fr"; w.msgs.push({ id: 5, text: "Can you wait two minutes?", heard: "Pouvez-vous attendre deux minutes ?", lang: "fr-FR", quick: null });
    await page.locator("#pass .big", { hasText: "Can you wait two minutes?" }).waitFor(); await until(async () => (await d.words()).includes("Can you wait two minutes?"), "said to the driver");
    assert.match(await page.locator("#pass .hd b").innerText(), /French/); await d.shot("driver-hears");
    const b = await page.locator("#pass .ans").boundingBox(); await page.mouse.move(b.x + 40, b.y + 30); await page.mouse.down(); await page.waitForTimeout(1200); await d.shot("driver-answers"); await page.mouse.up();
    await until(() => w.said.length, "the answer"); assert.equal(w.asked.to, "fr-FR"); assert.equal(w.said[0].text, "Oui, pas de problème"); await page.locator("#pass", { hasText: "You said" }).waitFor();
    assert(!JSON.stringify(await page.evaluate(() => ({ ...localStorage }))).match(/minutes|probl/), "the words aren't kept");
    // a reload carries on with the same link and says nothing twice
    await page.reload(); const n = w.polls.length; await until(() => w.polls.length > n, "listening again"); assert.equal(w.polls.at(-1).since, 5); assert.equal(w.made, 1); assert.deepEqual((await d.words()).filter((x) => /wait/.test(x)), []);
    // the job ends, and so does the link
    w.gd = null; await until(() => !w.link, "the link ended with the job", 30000); await wait(3500); assert.equal(w.made, 1, "and no new one"); await d.done();
  }),
  check("hands-free: the driver answers without touching anything, once", async () => {
    const d = await driver({ status: "arrived", voice: WAV }), { w } = d; await until(() => w.link, "a link"); w.link.pax_lang = "fr"; w.msgs.push({ id: 5, text: "How long will it take?", heard: "x", lang: "fr-FR", quick: null });
    await d.page.getByText("Listening… just speak").waitFor(); await d.shot("driver-hands-free"); await until(() => w.said.length, "the answer went"); assert.match(w.asked.to, /^fr/); await wait(2500); assert.equal(w.said.length, 1); await d.done();
  }),
  check("the QR code before the pickup, on a phone, and switching it off", async () => {
    const d = await driver({ status: "allocated", width: 390 }), { w, page } = d;
    await page.locator("[data-lineqr]").first().waitFor(); await wait(3500); assert.equal(w.link, null, "not before the pickup, unless they ask");
    await page.locator("[data-lineqr]").first().click(); await page.locator("#passqr svg").waitFor(); await d.shot("driver-qr"); const first = w.link.token;
    w.link = null; await until(async () => w.link && w.link.token !== first, "a new code when it was ended on another device");
    w.link.pax_lang = "pl"; await page.locator("#passqr").waitFor({ state: "hidden" }); await page.getByText("Your passenger is linked: Polish").waitFor();
    await page.locator("[data-lineqr]").first().click(); await page.locator("[data-off]").click(); await until(() => !w.link, "off");
    w.gd.status = "arrived"; await wait(4000); assert.equal(w.link, null, "and it stays off for this job"); await d.done();
  }),
  check("no job: the QR code in the translator, then the next job's passenger gets their own link", async () => {
    const d = await driver(), { w, page } = d; await wait(500); assert.equal(w.link, null);
    await page.locator("#talkb").click(); await page.locator("#passb").click(); await page.locator("#passqr svg").waitFor(); const street = w.link.token; await page.locator("[data-shut]").click(); await page.locator("#talkx").click();
    w.gd = gdJob("arrived"); await page.reload(); await until(() => w.link && w.link.token !== street, "a new link for the new passenger"); await d.done();
  }),
  check("the passenger screen shares the link, and closing it doesn't cut the passenger off", async () => {
    const d = await driver({ status: "on_board" }), { w, page } = d; await until(() => w.link, "a link"); const one = w.link.token, ends = w.ends;
    w.link.pax_lang = "fr"; w.msgs.push({ id: 9, text: "First words", heard: "x", lang: "fr", quick: null }); await until(async () => (await d.words()).includes("First words"), "said");
    await page.locator("#talkb").click(); await page.locator("#paxb").click(); await page.locator("#pxqrc svg").waitFor(); w.msgs.push({ id: 10, text: "Second words", heard: "y", lang: "fr", quick: null });
    await page.locator("#pxlog", { hasText: "Second words" }).waitFor({ timeout: 20000 }); assert.equal(await page.locator("#pxlog", { hasText: "First words" }).count(), 0, "not said again");
    const c = await page.locator("#pxclose").boundingBox(); await page.mouse.move(c.x + 10, c.y + 10); await page.mouse.down(); await page.waitForTimeout(1500); await page.mouse.up(); await page.locator("#paxs").waitFor({ state: "hidden" });
    await wait(3000); assert.equal(w.link.token, one); assert.equal(w.ends, ends); assert.equal((await d.words()).filter((x) => x === "Second words").length, 1, "said once"); await d.done();
  }),
]);
http.close(); process.exit(failed.length ? 1 : 0);
