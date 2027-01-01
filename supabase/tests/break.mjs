// The Break screen in a browser: the video is as big as the screen allows, nothing covers it, the advert is never beside it, and
// it stops for a job offer and when the cab moves. YouTube itself is a stand-in. Needs Node 22 and Playwright with its Chromium:
//   node supabase/tests/break.mjs        (SHOTS=folder saves pictures; a word after it runs only the checks with that in their name)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { ADVERT, advertHtml } from "../../web/driver-break.js";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, only = process.argv[2] && new RegExp(process.argv[2]);
const TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, browser = await chromium.launch();
const PLAYER = `<body style="margin:0;height:100vh;display:grid;place-items:center;background:linear-gradient(135deg,#27357a,#7a2760);color:#fff;font:700 6vw sans-serif">Video plays here</body>`;
const API = `window.YT={Player:class{constructor(f,o){this.s=1;window.yt=this;setTimeout(()=>o.events.onReady(),0)}getPlayerState(){return this.s}pauseVideo(){this.s=2}playVideo(){this.s=1}getCurrentTime(){return 60}getVideoData(){return{video_id:"aaaaaaaaaaa"}}}};onYouTubeIframeAPIReady()`;

async function check(name, size, f) {
  if (only && !only.test(name)) return;
  const errors = [], offers = [];
  const home = () => ({ name: "Ann Driver", company: "Test Cabs", status: "available", busy: false, jobs: [], offers, bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "02079460000", callacab: { on: false },
    walkie: { on: true, firm: "Test Cabs", topic: "t1", desk: false, waiting: 0 }, dispatch: { on: false }, lines: { on: false }, passes: { on: false } });
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: true, serviceWorkers: "block", geolocation: { latitude: 51.5117, longitude: -0.1232, accuracy: 5 }, permissions: ["geolocation"] }), page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const u = new URL(r.request().url()), h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    if (u.pathname.startsWith("/embed/")) return r.fulfill({ contentType: "text/html", body: PLAYER }); if (u.pathname === "/iframe_api") return r.fulfill({ contentType: "text/javascript", body: API });
    return u.pathname.endsWith("/driver") ? r.fulfill({ headers: h, json: { taxicode: { code: "AAAA", name: "Ann Driver", asks: [], joins: [] }, firms: [{ company_id: "0a0a0a0a-0000-4000-8000-000000000001", firm: "Test Cabs", home: home() }] } }) : r.abort(); });
  const shot = async (n) => { if (SHOTS) { await page.evaluate(() => document.querySelectorAll(".toast").forEach((t) => t.classList.remove("on"))); await page.waitForTimeout(300); await page.screenshot({ path: join(SHOTS, `${size.width}x${size.height}-${n}.png`) }); } };
  const gps = { latitude: 51.5117, longitude: -0.1232, accuracy: 5 }, again = setInterval(() => ctx.setGeolocation({ ...gps }).catch(() => {}), 2000);   // a real GPS keeps sending: an old position isn't trusted
  const box = (q) => page.locator(q).first().boundingBox();
  try {
    await page.goto(`${site}/driver-app.html?look=new#t=${"a".repeat(64)}`); await page.locator("#onoff button.on").waitFor();
    await page.locator("#brkb").click(); assert.equal(await page.locator(".brkad").count(), 0, "no advert until it's known to be parked");
    await page.locator(".brkm").waitFor({ timeout: 40000 });
    await f({ page, gps, offers, shot, box }); assert.deepEqual(errors, []); console.log(`ok  ${name}`);
  } catch (e) { await page.screenshot({ path: "/tmp/failed.png" }).catch(() => {}); console.error(`FAILED  ${name}`, errors); throw e; } finally { clearInterval(again); await ctx.close(); }
}
const clash = (a, b) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;

// what the video has to fill, as a share of the screen's width (on its side) or all the width beside the menu (upright)
for (const [what, width, height, share] of [["tablet on its side", 1280, 752, .7], ["small tablet on its side", 940, 470, .66], ["tablet upright", 800, 1232, .88], ["phone upright", 390, 844, .99], ["phone on its side", 844, 390, .6]])
  await check(`layout, ${what}`, { width, height }, async ({ page, shot, box }) => {
    await page.locator("#walkie").waitFor(); const talk = async () => [await box("#wkb"), await box("#wkst")];
    await shot("menu"); assert.equal(await page.locator(".brkad").count(), 1); assert.match(await page.locator(".brkadl").innerText(), /^Advert/);
    for (const t of await talk()) for (const q of [".brkad", ".brkm"]) assert(!clash(t, await box(q)) || (await box(q)).y + (await box(q)).height > height, `${q} is under Hold to talk`);
    await page.locator('[data-go="watch"]').click(); await shot("channels"); assert.equal(await page.locator(".brkad").count(), 0, "advert on the Watch screen");
    await page.locator('[data-ch="5"]').click(); await page.frameLocator("#brkp iframe").getByText("Video plays here").waitFor(); await shot("playing");
    const v = await box("#brkp"); console.log(`    ${what}: video ${Math.round(v.width)} x ${Math.round(v.height)}`);
    assert(v.width >= width * share, `video is only ${v.width} wide`); assert(Math.abs(v.width / v.height - 16 / 9) < .03); assert(v.height >= 200);
    assert(v.x >= 0 && v.x + v.width <= width + 1 && v.y + v.height <= height + 1, "video runs off the screen"); assert.equal(await page.locator(".brkad").count(), 0, "advert beside the video");
    const list = await box("#brks"); for (const o of [...await talk(), list, await box(".brkh"), await box("header"), await box("#tabs")]) assert(!clash(v, o), `something covers the video: ${JSON.stringify(o)}`);
    for (const t of await talk()) assert(!clash(t, list), "Hold to talk covers the channels");
    await page.locator('[data-ch="7"]').scrollIntoViewIfNeeded(); const last = await box('[data-ch="7"]'); assert(last.y + last.height <= list.y + list.height + 1, "the last channel can't be reached");
    await page.locator('[data-bt="menu"]').click(); assert.equal(await page.locator("#brkp iframe").count(), 0, "still playing behind the menu"); await page.getByText("Carry on with BBC").waitFor();
    await page.locator('[data-go="quiz"]').click(); await shot("quiz"); assert.equal(await page.locator(".brkad").count(), 1);
    await page.locator("[data-qnew]").click(); await page.locator("[data-qa]").first().waitFor(); await shot("question"); assert.equal(await page.locator(".brkad").count(), 0, "advert by the answers"); if (height >= 470) { const d = await box('[data-qa="3"]'); assert(d.y + d.height <= height, "an answer is off the screen"); }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  });
await check("stops for a job offer and when the cab moves", { width: 1280, height: 752 }, async ({ page, gps, offers }) => {
  const watch = async () => { await page.locator('[data-go="watch"]').click(); await page.locator('[data-ch="0"]').click(); await page.waitForFunction(() => window.yt); };
  await watch(); gps.latitude = 51.5137;
  await page.getByText("Locked until you're parked").waitFor({ timeout: 15000 }); assert.equal(await page.locator("#brkp iframe").count(), 0); assert.equal(await page.locator(".brkad").count(), 0);
  await page.locator(".brkch").waitFor({ timeout: 40000 }); await page.locator("[data-more]").click(); await page.locator("#brkp iframe").waitFor();
  offers.push({ id: "0a0a0a0a-0000-4000-8000-000000000020", ref: "A120", status: "offered", pickup_at: new Date(Date.now() + 36e5).toISOString(), pickup: "King's Cross Station", dropoff: "Canary Wharf", vias: [], pax: 3, bags: 1, pay_pence: 4200, expires_at: new Date(Date.now() + 9e5).toISOString(), cab: 1, cabs: 1 });
  await page.evaluate(() => dispatchEvent(new Event("online"))); await page.locator("#brk").waitFor({ state: "hidden", timeout: 60000 });
  assert.equal(await page.locator("#brkp iframe").count(), 0); assert.equal(await page.evaluate(() => document.body.classList.contains("onbreak")), false);
});
if (!only) {   // a sold advert opens the firm's own page; the example and anything that isn't https don't
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), sold = { by: "A Firm", title: "<b>", line: "x", url: "https://example.com" };
  assert.match(advertHtml(sold, esc), /href="https:\/\/example\.com"[^>]*sponsored/); assert(!advertHtml(sold, esc).includes("<b><b>")); assert(!advertHtml({ ...sold, url: "javascript:1" }, esc).includes("href"));
  assert(!advertHtml(ADVERT, esc).includes("href")); assert.equal(advertHtml(null, esc), ""); console.log("ok  the advert's label and link");
}
await browser.close(); http.close();
