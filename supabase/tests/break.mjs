// The Break screen in a browser: it fills the screen with nothing about jobs on it, everything fits without scrolling on phones and
// tablets both ways round (with the year's longest quiz questions), nothing covers the video, an offer and the radio are heard over it, and it
// stops when the cab moves. YouTube itself is a stand-in. Needs Node 22 and Playwright with its Chromium:
//   node supabase/tests/break.mjs        (SHOTS=folder saves pictures; a word after it runs only the checks with that in their name)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { ADVERTS, advertHtml } from "../../web/driver-break.js";
import { quizDate } from "../../web/driver-quiz.js";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, only = process.argv[2] && new RegExp(process.argv[2]);
const TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, browser = await chromium.launch();
// the year's questions: every day has ten good ones, and the longest are the ones to test with
const YEAR = Object.assign({}, ...readdirSync(join(WEB, "quiz")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(WEB, "quiz", f), "utf8"))));
const size = (q) => q.slice(0, 5).join("").length + q[7].length, LONG = Object.values(YEAR).flat().sort((a, b) => size(b) - size(a)).slice(0, 10), TODAY = quizDate();
const PLAYER = `<body style="margin:0;height:100vh;display:grid;place-items:center;background:linear-gradient(135deg,#27357a,#7a2760);color:#fff;font:700 6vw sans-serif">Video plays here</body>`;
const API = `window.YT={Player:class{constructor(f,o){this.s=1;window.yt=this;setTimeout(()=>o.events.onReady(),0)}getPlayerState(){return this.s}setVolume(v){this.v=v}pauseVideo(){this.s=2}playVideo(){this.s=1}getCurrentTime(){return 60}getVideoData(){return{video_id:"aaaaaaaaaaa"}}}};onYouTubeIframeAPIReady()`;

async function check(name, size, f) {
  if (only && !only.test(name)) return;
  const errors = [], offers = [], sent = new Set();
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: "available", busy: false, jobs: [], offers, bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "02079460000", callacab: { on: false },
    walkie: { on: true, firm: "Test Cabs", topic: "t1", desk: false, waiting: 0 }, dispatch: { on: false }, lines: { on: false }, passes: { on: false } });
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: true, serviceWorkers: "block", geolocation: { latitude: 51.5117, longitude: -0.1232, accuracy: 5 }, permissions: ["geolocation"] }), page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const u = new URL(r.request().url()), h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    if (u.pathname.startsWith("/embed/")) return r.fulfill({ contentType: "text/html", body: PLAYER }); if (u.pathname === "/iframe_api") return r.fulfill({ contentType: "text/javascript", body: API });
    if (u.pathname.endsWith("/driver")) sent.add(r.request().postDataJSON().action);
    return u.pathname.endsWith("/driver") ? r.fulfill({ headers: h, json: { taxicode: { code: "AAAA", name: "Ann Driver", asks: [], joins: [] }, firms: [{ company_id: "0a0a0a0a-0000-4000-8000-000000000001", firm: "Test Cabs", home: home() }] } }) : r.abort(); });
  await ctx.route("**/quiz/*.json", (r) => r.fulfill({ json: { [TODAY]: LONG } }));
  await ctx.route("**/driver-break.js*", (r) => { const t = readFileSync(join(WEB, "driver-break.js"), "utf8"); assert(t.includes("ADVERT_SECS = 20;")); return r.fulfill({ contentType: "text/javascript", body: t.replace("ADVERT_SECS = 20;", `ADVERT_SECS = ${SHOTS ? 3 : 1};`) }); });   // the adverts take turns quickly here
  const shot = async (n) => { if (SHOTS) { await page.evaluate(() => document.querySelectorAll(".toast").forEach((t) => t.classList.remove("on"))); await page.waitForTimeout(300); await page.screenshot({ path: join(SHOTS, `${size.width}x${size.height}-${n}.png`) }); } };
  const gps = { latitude: 51.5117, longitude: -0.1232, accuracy: 5 }, again = setInterval(() => ctx.setGeolocation({ ...gps }).catch(() => {}), 2000);   // a real GPS keeps sending: an old position isn't trusted
  const box = (q) => page.locator(q).first().boundingBox();
  try {
    await page.goto(`${site}/driver-app.html?look=new#t=${"a".repeat(64)}`); await page.locator("#onoff button.on").waitFor();
    await page.locator("#brkb").click(); assert.equal(await page.locator(".brkad").isVisible(), false, "no advert until it's known to be parked"); await fits(page, "locked");
    await page.locator(".brkm").waitFor({ timeout: 40000 });
    await f({ page, gps, offers, shot, box }); assert.deepEqual(errors, []);
    for (const a of sent) assert(["home", "tools", "chats_get", "location"].includes(a), `a tap in Break sent the server "${a}"`);   // the job cards' buttons are found by their data- names: Break's mustn't share one
    console.log(`ok  ${name}`);
  } catch (e) { await page.screenshot({ path: `/tmp/failed-${size.width}.png` }).catch(() => {}); console.error(`FAILED  ${name}`, errors, e.message.slice(0, 1500)); process.exitCode = 1; } finally { clearInterval(again); await ctx.close(); }
}
const clash = (a, b) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
/** Nothing in Break is cut off, off the screen, on top of something else, too small to read or too small to tap */
async function fits(page, what) {
  const bad = await page.evaluate(() => {
    const out = [], box = document.querySelector("#brk"), all = [...box.querySelectorAll("*")].filter((e) => e.checkVisibility() && e.getClientRects().length);
    if (box.getBoundingClientRect().width !== innerWidth || box.getBoundingClientRect().height !== innerHeight) out.push("Break doesn't fill the screen");
    for (const e of all) {
      const r = e.getBoundingClientRect(), n = `${e.tagName}.${e.className} "${e.textContent.trim().slice(0, 30)}"`;
      if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`off the screen: ${n}`);
      for (let p = e.parentElement; p && p !== box; p = p.parentElement) { const q = p.getBoundingClientRect(); if (getComputedStyle(p).overflow !== "visible" && (r.right > q.right + 1.5 || r.bottom > q.bottom + 1.5 || r.left < q.left - 1.5 || r.top < q.top - 1.5)) { out.push(`cut off by ${p.className || p.id}: ${n}`); break; } }
      if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth && getComputedStyle(e).display !== "inline") out.push(`too wide: ${n}`);
      if (e.matches("button,a") && e.scrollHeight > e.clientHeight + 1) out.push(`words too tall: ${n}`);
      if ([...e.childNodes].some((t) => t.nodeType === 3 && t.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 9) out.push(`tiny ${getComputedStyle(e).fontSize}: ${n}`);
      if (e.matches("button,a") && (r.height < 43 || r.width < 43)) out.push(`hard to tap, ${r.width | 0} by ${r.height | 0}: ${n}`);
    }
    const tap = all.filter((e) => e.matches("button,a,h2,p,iframe,.brkadl,.brkadt,.brkadi")).map((e) => [e, e.getBoundingClientRect()]);
    tap.forEach(([a, p], i) => tap.slice(i + 1).forEach(([b, q]) => { if (!a.contains(b) && !b.contains(a) && p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) out.push(`overlap: ${a.textContent.slice(0, 20)} / ${b.textContent.slice(0, 20)}`); }));
    const at = document.elementFromPoint(innerWidth / 2, 4); if (!box.contains(at)) out.push("the app's top bar shows");
    return out;
  });
  assert.deepEqual(bad, [], what);
}

const SIZES = [["small tablet on its side", 940, 470, .7], ["tablet on its side", 1280, 752, .7], ["tablet on its side in a browser", 1024, 552, .7], ["tablet upright", 800, 1232, .99], ["small tablet upright", 600, 912, .99], ["phone upright", 390, 844, .99], ["small phone upright", 360, 612, .99], ["phone on its side", 844, 390, .6], ["small phone on its side", 667, 331, .6]];
await Promise.all(SIZES.map(([what, width, height, share]) => check(`layout, ${what}`, { width, height }, async ({ page, shot, box }) => {
    const text = (q) => page.locator(q).first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize).toFixed(0));
    // every advert gets its turn, and fits
    const adverts = async (where, name) => { for (const [i, a] of ADVERTS.entries()) { await page.locator(".brkadt b", { hasText: a.title }).waitFor({ timeout: 15000 }); await page.waitForFunction(() => [...document.querySelectorAll(".brkadi img")].every((i) => i.complete && i.naturalWidth)); await fits(page, `${where}, advert ${a.by}`); if (where === "watch") await shot(`${name}-ad${i}`); } };
    await fits(page, "menu"); await shot("1-menu"); await adverts("menu"); assert.match(await page.locator(".brkadl").innerText(), /^(Advert|Example · not real)$/); assert.doesNotMatch(await page.locator("#brk").innerText(), /job|offer|dispatcher|SOS|hold to talk/i);
    await page.locator('[data-bgo="watch"]').click(); await page.frameLocator("#brkp iframe").getByText("Video plays here").waitFor(); await page.locator('[data-ch="5"]').click(); await page.frameLocator("#brkp iframe").getByText("Video plays here").waitFor();
    await fits(page, "watch"); await shot("2-watch"); assert.equal(await page.locator(".brkad").isVisible(), true, "the advert shows while the video plays");
    await adverts("watch", "2-watch");
    const v = await box("#brkp"); assert(v.width >= width * share, `video is only ${v.width} wide`); assert(Math.abs(v.width / v.height - 16 / 9) < .03); assert(v.height >= 190);
    for (const q of [".brkad", "#brks", ".brkh"]) assert(!clash(v, await box(q)), `${q} covers the video`);
    await page.locator('[data-link="1"]').click(); await fits(page, "link"); assert.equal(await page.locator("#brkp iframe").count(), 1); await page.locator('[data-link="0"]').click();
    await page.locator('[data-bt="quiz"]').click(); assert.equal(await page.locator("iframe").count(), 0, "the video goes on behind the quiz"); await page.locator(".lq0 img").evaluate((i) => i.decode()); await fits(page, "quiz start"); await shot("3-quiz"); assert.equal(await page.locator(".brkad").isVisible(), false);
    await page.locator('[data-lq="start"]').click(); let small = 99;
    for (let n = 0; n < 10; n++) {
      await page.locator(`[data-lqa="${n % 4}"]`).waitFor(); await fits(page, `question ${n + 1}`); small = Math.min(small, await text(".lqo span")); if (!n) await shot("4-question");
      await page.locator(`[data-lqa="${n % 4}"]`).click(); await fits(page, `answer ${n + 1}`); if (!n) await shot("5-answer"); await page.waitForTimeout(260); await page.locator('[data-lq="next"]').click();
    }
    await page.locator(".lqr").waitFor(); await fits(page, "score"); await shot("6-score"); await page.locator('[data-lq="look"]').click();
    for (let n = 0; n < 10; n++) { if (n < 2) await fits(page, `look back ${n}`); await page.locator('[data-lq="on"]').click(); } await page.locator(".lqr").waitFor();
    console.log(`    ${what}: video ${Math.round(v.width)} x ${Math.round(v.height)}, smallest answers ${small}px`);
    await page.locator(".brkx").click(); assert.equal(await page.locator("#brk").isVisible(), false); await page.locator("#onoff").waitFor();
})).concat(check("an offer is only heard, and the video stops when the cab moves", { width: 1280, height: 752 }, async ({ page, gps, offers }) => {
  await page.evaluate(() => { window.beeps = 0; const s = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (...a) { window.beeps++; return s.apply(this, a); }; });
  await page.locator('[data-bgo="watch"]').click(); await page.waitForFunction(() => window.yt?.v === 100); const before = await page.evaluate(() => window.beeps);
  offers.push({ id: "0a0a0a0a-0000-4000-8000-000000000020", ref: "A120", status: "offered", pickup_at: new Date(Date.now() + 36e5).toISOString(), pickup: "King's Cross Station", dropoff: "Canary Wharf", vias: [], pax: 3, bags: 1, pay_pence: 4200, expires_at: new Date(Date.now() + 9e5).toISOString(), cab: 1, cabs: 1 });
  await page.evaluate(() => dispatchEvent(new Event("online"))); await page.waitForFunction((n) => window.beeps > n, before, { timeout: 60000 });
  assert.equal(await page.locator("#brk").isVisible(), true); assert.equal(await page.locator("#brkp iframe").count(), 1); assert.equal(await page.evaluate(() => window.yt.s), 1, "the video plays on"); await fits(page, "offer");
  assert.doesNotMatch(await page.locator("#brk").innerText(), /King's Cross|offer/i);
  gps.latitude = 51.5137; await page.getByText("Locked until you're parked").waitFor({ timeout: 15000 }); assert.equal(await page.locator("#brkp iframe").count(), 0); assert.equal(await page.locator(".brkad").isVisible(), false); await fits(page, "moving");
  await page.locator(".brkx").click(); await page.getByText("King's Cross Station").first().waitFor();   // End break, and there it is
}), check("the radio turns the video down, a call pauses it", { width: 1024, height: 552 }, async ({ page }) => {
  await page.evaluate(async () => { const { makeBreak } = await import("./driver-break.js"), box = document.querySelector("#brk").cloneNode(false); document.body.append(box); window.b2 = makeBreak({ box, esc: String, changed() {}, ios: false }); window.b2.show(); });
  await page.waitForFunction(() => window.b2.state === "parked", null, { timeout: 40000 }); await page.locator('[data-bgo="watch"]').last().click(); await page.waitForFunction(() => window.yt?.v === 100);
  const now = (f, on) => page.evaluate(([f, on]) => { window.b2[f](on); return [window.yt.v, window.yt.s]; }, [f, on]);
  assert.deepEqual([await now("hush", true), await now("hush", false), await now("hold", true), await now("hold", false)], [[15, 1], [100, 1], [100, 2], [100, 1]]);
})));
if (!only) {
  assert.equal(Object.keys(YEAR).length, 365); for (const [d, qs] of Object.entries(YEAR)) { assert.equal(qs.length, 10, d); for (const q of qs) assert(q.length === 8 && new Set(q.slice(1, 5)).size === 4 && "ABCD".includes(q[5]) && "ABCD".includes(q[6]) && q[5] !== q[6], d); }
  for (const [t, d] of [["2027-01-01T11:59:00Z", "2027-12-31"], ["2027-01-01T12:00:00Z", "2027-01-01"], ["2027-07-01T10:59:00Z", "2027-06-30"], ["2027-07-01T11:00:00Z", "2027-07-01"], ["2028-01-01T13:00:00Z", "2027-01-01"]]) assert.equal(quizDate(new Date(t)), d, t);
  console.log("ok  a year of questions, and each day's starts at midday in London");   // a sold advert opens the firm's own page; the example and anything that isn't https don't
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), sold = { by: "A Firm", title: "<b>", line: "x", url: "https://example.com" };
  assert.match(advertHtml(sold, esc), /href="https:\/\/example\.com"[^>]*sponsored/); assert(!advertHtml(sold, esc).includes("<b><b>")); assert(!advertHtml({ ...sold, url: "javascript:1" }, esc).includes("href"));
  for (const a of ADVERTS) { assert(a.example && !advertHtml(a, esc).includes("href")); if (a.img) assert(existsSync(join(WEB, a.img)), a.img); } assert.equal(advertHtml(null, esc), ""); console.log("ok  the advert's label and link");
}
await browser.close(); http.close();
