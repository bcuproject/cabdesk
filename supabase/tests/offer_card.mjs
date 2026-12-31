// A job offer from General Dispatcher on screens of every size (dispatchBody and offerFit in driver-app.html, .oj in driver-look.css): the fare, the seconds, when, the pickup,
// where it's going and any help needed can all be seen without scrolling, and nothing is under the Decline and Accept buttons.
//   node supabase/tests/offer_card.mjs [part of a name]        (SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" });
  if (f.endsWith("driver-offers.js")) { const js = readFileSync(f, "utf8"); return r.end(js.includes("help:") ? js : js.replace("favourite: j.favourite === true,", "$& help: j.help ?? \"\",")); }   // until the app is told about help (its own change)
  r.end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, only = process.argv[2], id = "0a0a0a0a-0000-4000-8000-000000000001";
const browser = await chromium.launch();

const SHORT = { pickup: "52A David Road, Coventry CV1 2BW", dropoff: "7 Russell Street, Coventry CV1 3BT", favourite: true };
const LONG = { pickup: "Flat 14, Jaguar House, 118 Upper Eastern Green Lane, Eastern Green, Coventry CV5 7DN", dropoff: "University Hospital Coventry and Warwickshire, Main Entrance, Clifford Bridge Road, Walsgrave, Coventry CV2 2DX", favourite: true, bags: 3, people: 4, language: "pl", pay: "account" };
const VIAS = { ...SHORT, stops: ["Pool Meadow Bus Station, Fairfax Street, Coventry CV1 5RN"] };
const HELP = "Wheelchair ramp needed. Needs help getting in and out. Has an assistance dog";
const JOBS = { short: SHORT, long: LONG, stop: VIAS, ramp: { ...SHORT, help: "Wheelchair ramp needed" }, "every help": { ...LONG, help: HELP } };
// The tablet in max's cab in a browser, other small ones on their side with and without the browser's bars, 10 inch ones, one held upright, and phones both ways
const SCREENS = [[960, 520], [1024, 552], [1024, 480], [800, 440], [854, 480], [1280, 660], [1280, 800], [800, 1200], [740, 360], [667, 330], [390, 780], [360, 600]];

async function check(name, [width, height], job, { open = false } = {}) {
  if (only && !name.includes(only)) return;
  const ends = Date.now() + 60000;
  const home = { name: "Ann Driver", company: "maxcabs", status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, lines: { on: false }, dispatch: { on: true, topic: null, waiting: [id], ring: null } };
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block" }), page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message)); page.setDefaultTimeout(15000); await page.addInitScript(() => localStorage.setItem("cabdesk.readJobs", "0"));
  await ctx.routeWebSocket(/.*/, (s) => s.close());
  await ctx.route((u) => u.hostname !== "localhost", async (r) => {
    const u = new URL(r.request().url()), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, say = (json) => r.fulfill({ status: 200, headers, json });
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
    const b = u.pathname.includes("/driver") ? r.request().postDataJSON() ?? {} : null; if (!b) return r.abort();
    if (u.pathname.endsWith("/driver-line")) return b.action === "inbox" ? say({ ok: true, prices: false, jobs: [] }) : say({ ok: true, offer: { status: "waiting", left: Math.ceil((ends - Date.now()) / 1000), started: true, km: 1.4, follow_on: false },
      job: { ref: "J1", status: "offered", stops: [], pickup_at: new Date().toISOString(), asap: true, people: 1, bags: 0, price_kind: "fixed", price_pence: 1060, ...job } });
    if (b.action === "offer_get") return say({ offers: [{ id, line: id, firm: "maxcabs" }] });
    if (b.action === "line_get") return say({ calls: [] });
    return say(b.action === "line_set" ? { ok: true } : home);
  });
  try {
    await page.goto(`${site}/driver-app.html?look=new&k=${"a".repeat(48)}`); await page.locator("[data-secs]").first().waitFor(); await page.waitForTimeout(400);
    if (!open && width >= 700) await page.evaluate(() => document.querySelector("#panc").click()); if (!open && width < 700) await page.evaluate(() => document.querySelector('.tabs [data-t="map"]').click());
    await page.waitForTimeout(500); if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name.replace(/\W+/g, "-")}.png`) });
    const got = await page.evaluate((open) => {
      const card = document.querySelector(open ? "#main .card.job" : "#peek"), at = (e) => e.getBoundingClientRect(), box = at(card), btn = at(card.querySelector(".big2.answer")), bad = [];
      const see = [...card.querySelectorAll(".ojp,.ojc,.ojs,.ojs em,.ojh,.ojs b,.answer .btn")];
      for (const e of see) {
        const r = at(e), mine = !!e.closest(".answer"), what = `${e.className || e.tagName} "${e.innerText.replace(/\s+/g, " ").slice(0, 40)}"`;
        if (!r.height || r.top < Math.max(box.top, 0) - 1 || r.bottom > Math.min(box.bottom, innerHeight) + 1 || r.left < box.left - 1 || r.right > box.right + 1) bad.push(`off the card: ${what}`);
        else if (!mine && r.bottom > btn.top + 1 && r.top < btn.bottom - 1 && r.right > btn.left + 1) bad.push(`under the buttons: ${what}`);
        if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth) bad.push(`cut short: ${what}`);
        { const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (t && !card.contains(t)) bad.push(`covered: ${what}`); }
      }
      return { bad, stops: card.querySelectorAll(".ojs").length, help: card.querySelector(".ojh")?.innerText ?? "", steps: card.className.replace(/^.*?job ?/, ""), tap: Math.min(...[...card.querySelectorAll(".answer .btn")].map((b) => at(b).height)), text: Math.min(...[...card.querySelectorAll(".ojs b")].map((b) => parseFloat(getComputedStyle(b).fontSize))), scrolls: card.scrollHeight - card.clientHeight };
    }, open);
    if (process.env.SAY) console.log(name, JSON.stringify(got));
    assert.deepEqual(got.bad, []); assert.equal(got.stops, 2 + (job.stops?.length ?? 0)); assert.ok(got.help.endsWith(job.help ?? "")); assert.ok(got.tap >= 56, `the buttons are ${got.tap} high`); assert.ok(got.text >= 17, `the addresses are ${got.text}px`); assert.deepEqual(errors, []); console.log(`ok  ${name}`);
  } catch (e) { console.error(`FAILED  ${name}\n   `, e.message.split("\n").slice(0, 14).join("\n    "), errors); process.exitCode = 1; } finally { await ctx.close(); }
}

for (const open of [false, true]) for (const [w, h] of SCREENS)
  await Promise.all(Object.entries(JOBS).map(([k, job]) => check(`${w}x${h} ${k}${open ? " in the Jobs panel" : ""}`, [w, h], job, { open })));
await browser.close(); http.close();
