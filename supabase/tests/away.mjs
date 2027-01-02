// The alarm that goes off with the Android app closed (web/driver-away.js): what the page tells the app, the alarm page in Settings, and nothing of it in a browser or an
// older app. The Android half is checked on a simulated tablet: android-app/test/tablet.mjs.
//   node supabase/tests/away.mjs [folder for pictures]      (needs Playwright with its Chromium)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { alarmFor } from "../../web/driver-away.js";
const { chromium } = createRequire(import.meta.url)("playwright"), pics = process.argv[2], ok = (t) => console.log("ok ", t), MIN = 60000;

const at = "2027-01-09T21:00:00Z", T = Date.parse(at);
assert.deepEqual(alarmFor("a", at, null), { id: "a", pickup: T, at: T - 30 * MIN, title: "Job at 9.00pm", body: "Open TaxiDesk to see it" });
assert.equal(alarmFor("a", at, 12).at, T - 30 * MIN); assert.deepEqual([alarmFor("a", at, 50).at, alarmFor("a", at, 50).title, alarmFor("a", at, 50).body], [T - 60 * MIN, "Time to set off: job at 9.00pm", "About 50 min drive"]);
ok("30 minutes before, or the drive and 10 minutes");

const WEB = new URL("../../web/", import.meta.url).pathname, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, b = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const ID = "0a0a0a0a-0000-4000-8000-000000000001", CALL = "0e0e0e0e-0000-4000-8000-000000000001", pickup = new Date(Math.ceil(Date.now() / MIN) * MIN + 120 * MIN).toISOString();
const job = (o = {}) => ({ id: ID, ref: "T1", status: "allocated", pickup: "1 Praed Street, London W2 1AA", dropoff: "10 Downing Street, London SW1A 2AA", vias: [], pickup_at: pickup, pax: 1, bags: 0, pay_pence: 2350, ...o });

async function open({ width = 1280, height = 800, away = true, android = true, jobs = [job()], leave = [{ id: ID, drive: 50, told: null, at: null }], key = true, needs = {}, more = {} } = {}) {
  const w = { status: "available", jobs, leave, more }, home = () => ({ name: "Sam Test", company: "Test Cabs", status: w.status, busy: false, jobs: w.jobs, leave: w.leave, offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false }, ...w.more });
  const c = await b.newContext({ viewport: { width, height }, screen: { width, height }, hasTouch: true, isMobile: true, serviceWorkers: "block" }), p = await c.newPage(), errors = [], asked = []; p.setDefaultTimeout(10000); p.on("pageerror", (e) => errors.push(e.message));
  await c.route((u) => u.hostname !== "localhost", (r) => {
    if (!r.request().url().includes("/driver")) return r.abort();
    if (r.request().url().endsWith("/driver-line") && r.request().method() === "POST") { const a = r.request().postDataJSON().action; asked.push(`gd ${a}`); return r.fulfill({ headers: CORS, json: { ok: true, call: { status: a === "answer" ? "answered" : "ringing", mins: 4 }, job: null } }); }
    if (r.request().method() === "OPTIONS") return r.fulfill({ headers: CORS });
    const a = r.request().postDataJSON() ?? {}; asked.push(a.action); if (a.action === "line_get") return r.fulfill({ headers: CORS, json: { calls: w.calls ?? [] } }); if (a.action === "status") w.status = a.on ? "available" : "off today";
    return r.fulfill({ headers: CORS, json: ["home", "status"].includes(a.action) ? home() : { ok: true } });
  });
  await p.addInitScript(({ android, away, needs }) => {
    globalThis.did = []; if (!android) return;
    const ok = async () => ({}), part = (o = {}) => new Proxy(o, { get: (t, f) => f === "then" ? undefined : t[f] ?? ok }), note = (n) => async (o) => { did.push([n, o]); return {}; };
    globalThis.Capacitor = { isNativePlatform: () => true, getPlatform: () => "android", isPluginAvailable: (n) => away && n === "CabAway", Plugins: {
      App: part({ exitApp: note("exitApp") }), CabScreen: part(), LocalNotifications: part({ schedule: note("note") }), TextToSpeech: part(), CabAudio: part(), Preferences: part({ get: async () => ({ value: null }) }), BackgroundGeolocation: part({ addWatcher: async () => "1" }),
      CapacitorHttp: part({ request: async (o) => { const r = await fetch(o.url, { method: o.method, headers: o.headers, body: JSON.stringify(o.data) }); return { status: r.status, data: await r.json() }; } }),
      ...(away ? { CabAway: part({ ...Object.fromEntries(["set", "now", "off", "clear", "tryIt", "fix"].map((n) => [n, note(n)])), wished: async () => { const w = globalThis.wish ?? {}; globalThis.wish = null; return w; }, status: async () => ({ alerts: true, exact: true, full: true, battery: true, ...needs }) }) } : {}) } };
  }, { android, away, needs });
  await p.goto(`http://localhost:${http.address().port}/driver-app.html${key ? "?k=test-driver-key-0001" : ""}`);
  await (key ? p.locator("#onoff button.on") : p.locator("#linkf")).waitFor();
  const calls = (n) => p.evaluate((n) => did.filter((d) => d[0] === n).map((d) => d[1]), n), last = async () => (await calls("set")).at(-1);
  return { p, w, errors, asked, calls, last, until: async (f, what) => { for (let i = 0; i < 60; i++) { if (f(await last())) return last(); await p.waitForTimeout(500); } assert.fail(`${what}: ${JSON.stringify(await last())}`); }, shot: (n) => pics && p.screenshot({ path: `${pics}/${n}.png` }) };
}
await Promise.all([
  (async () => {
    const { p, w, errors, calls, until } = await open();
    const s = await until((x) => x?.jobs?.length, "the job's alarm");
    assert.equal(s.on, true); assert.deepEqual(s.body, { k: "test-driver-key-0001" }); assert.match(s.url, /\/driver$/); assert.match(s.gd, /\/driver-line$/); assert.deepEqual([s.inbox, s.nos], [[], []]);
    assert.deepEqual(s.jobs, [alarmFor(ID, pickup, 50)]); assert(!JSON.stringify(s).includes("Praed")); ok("the app is told when to set off, without the address");
    w.more = { offers: [{ id: "offer-1", status: "interested", pickup: "A", dropoff: "B", vias: [], pickup_at: pickup, pay_pence: 1 }] };
    await p.locator('#onoff button[data-on="0"]').click(); await until((x) => x.on === false && x.jobs.length === 1, "DND"); ok("on DND it stops sharing, and the booked job's alarm stays");
    await p.locator("#exitb").tap(); await p.locator("dialog.exitd [data-close]").tap(); await p.waitForFunction(() => did.some((d) => d[0] === "exitApp")); assert.equal((await calls("off")).length, 1); ok("Close TaxiDesk: the app is told first");
    assert.deepEqual(errors, []);
  })(),
  (async () => {   // told while the page is off the screen: the alarm, and not the usual alert. On the screen: the popup, and no alarm after it
    const now = new Date().toISOString(), soon = new Date(Math.ceil(Date.now() / MIN) * MIN + 28 * MIN).toISOString(), told = { jobs: [job({ pickup_at: soon })], leave: [{ id: ID, drive: 8, told: soon, at: now }] };
    const a = await open({ jobs: [], leave: [] }); await a.p.evaluate(() => Object.defineProperty(document, "hidden", { get: () => true })); Object.assign(a.w, told);
    await a.p.waitForFunction(() => did.some((d) => d[0] === "now"), null, { timeout: 45000 }); const [n] = await a.calls("now"); assert.equal(n.id, ID); assert.match(n.title, /^Job in 2\d minutes/); assert(!(await a.calls("note")).some((x) => /Job in/.test(JSON.stringify(x)))); ok("off the screen: the alarm");
    const c = await open(told); await c.p.locator("dialog.leave").waitFor({ timeout: 30000 }); await c.until((x) => x.jobs.length === 0, "said already"); assert.equal((await c.calls("now")).length, 0); ok("on the screen: the popup, and no alarm after it");
  })(),
  (async () => {   // Answer on the alarm: the page that it brings back answers that call, and no other
    const { p, w, errors, asked } = await open({ more: { lines: { on: true, agreed: true, calls: [] } } }); w.calls = [{ id: CALL, line: CALL, answered: false, at: new Date().toISOString() }];
    await p.evaluate((id) => { globalThis.wish = { call: id }; document.dispatchEvent(new Event("visibilitychange")); }, CALL); await p.waitForFunction(() => globalThis.wish === null);
    for (let i = 0; i < 40 && !asked.includes("gd answer"); i++) await p.waitForTimeout(250); assert(asked.includes("gd answer"), asked.join()); assert.deepEqual(errors, []); ok("Answer on the alarm: the page answers the call");
    const r = await open({ more: { dispatch: { on: false, ring: { id: CALL, job: true, ref: "T1", left: 45, firm: "Test Cabs" } } } }); await r.p.locator("#rgyes").waitFor(); assert(!r.asked.includes("ring_reply")); await r.p.evaluate((id) => { globalThis.wish = { ring: id }; document.dispatchEvent(new Event("visibilitychange")); }, CALL);
    for (let i = 0; i < 40 && !r.asked.includes("ring_reply"); i++) await r.p.waitForTimeout(250); assert(r.asked.includes("ring_reply")); ok("and the passenger of a job they have");
  })(),
  (async () => { const { last, until } = await open({ more: { remind_mins: [] } }); await until((x) => x?.on, "told"); assert.deepEqual((await last()).jobs, []); ok("reminders all switched off: no alarm"); })(),
  (async () => { const { calls } = await open({ key: false }); assert.equal((await calls("clear")).length, 1); ok("signed out: the alarms go"); })(),
  ...[[1280, 800], [1000, 600], [412, 915]].map(async ([width, height]) => {
    const { p, calls, errors, shot } = await open({ width, height, needs: { battery: false, full: false } });
    if (width > 900) { await p.evaluate(() => document.querySelector('#tabs [data-t="me"]').click()); await p.locator('[data-pi="set"]').click(); await p.locator('[data-pdeep="alarm"]').click(); } else await p.evaluate(() => document.querySelector('#tabs [data-t="me"]').click());
    await p.locator("#awaytry").scrollIntoViewIfNeeded(); await shot(`alarm-${width}`);
    assert.equal(await p.locator("[data-awayfix]").count(), 2); await p.locator('[data-awayfix="battery"]').click(); assert.deepEqual(await calls("fix"), [{ what: "battery" }]);
    await p.locator("#awaytry").click(); assert.deepEqual(await calls("tryIt"), [{ secs: 30 }]); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); assert.deepEqual(errors, []); ok(`${width} x ${height}: the alarm page`);
  }),
  ...[[{ android: false }, "a browser"], [{ away: false }, "an older app"]].map(async ([o, name]) => { const { p, calls, errors } = await open(o); await p.waitForTimeout(6000); assert.deepEqual(await calls("set"), []); assert.equal(await p.locator('[data-pdeep="alarm"], #awaytry').count(), 0); assert.deepEqual(errors, []); ok(`${name}: as before`); }),
]);
await b.close(); http.close();
