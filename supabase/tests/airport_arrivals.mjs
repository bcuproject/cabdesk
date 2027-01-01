// Airport arrivals in the driver app, on a phone and a tablet, in both looks, in a browser against a stand-in for the driver function.
//   node supabase/tests/airport_arrivals.mjs       (SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const browser = await chromium.launch(), at = (m) => new Date(Date.now() + m * 60000).toISOString(), COV = { latitude: 52.4068, longitude: -1.5197 };
const f = (no, from, due, late = 0, more = {}) => ({ no, from, due: at(due), at: at(due + late), state: "due", ...more });
const BHX = [f("FR10", "Dublin", -25, 5, { state: "landed", belt: "3" }), f("LS7", "Alicante", 30, 0, { state: "cancelled" }), f("EK39", "Dubai", 35, 75), f("KL1425", "Amsterdam <b>", 130)];
const LHR = Array.from({ length: 60 }, (_, i) => f(`BA${100 + i}`, `City ${i}`, 5 + i * 3, 0, { terminal: i % 2 ? "5" : "3" }));

async function check(name, run, { size, look = "new", geo = true, arrivals } = {}) {
  const errors = [], calls = [], home = { name: "Sam Test", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "", callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false } };
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block", ...(geo ? { geolocation: COV, permissions: ["geolocation"] } : {}) }), page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  await ctx.route((u) => u.hostname !== "localhost", (r) => { const h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }; if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    if (!new URL(r.request().url()).pathname.endsWith("/driver")) return r.abort();
    const b = r.request().postDataJSON() ?? {}; calls.push(b);
    const [status, json] = b.action === "arrivals" ? arrivals?.(b) ?? [200, { airport: b.airport, flights: b.airport === "LHR" ? LHR : BHX, checked_at: at(-12), late: false }]
      : b.action === "flight_find" ? [200, { no: b.flight, checked_at: at(0), late: false, flight: b.flight === "BA117" ? { status: "EnRoute", from_name: "New York", to_name: "Heathrow", sched_arr: at(60), est_arr: at(50), arr_terminal: "5" } : null }] : [200, home];
    return r.fulfill({ status, headers: h, json }); });
  await page.goto(`http://localhost:${http.address().port}/driver-app.html?look=${look}&k=${"a".repeat(48)}`); await page.locator('#tabs [data-t="ranks"]').click();
  await page.locator('#airgo, [data-pi="air"]').first().click(); const air = page.locator("#airl"); await air.waitFor();
  const shot = async (n) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: join(SHOTS, `${n}.png`) }); } };
  try { await run({ page, air, calls, shot, asked: (a) => calls.filter((c) => c.action === a) }); assert.deepEqual(errors, []); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "too wide"); console.log(`ok  ${name}`); }
  catch (e) { await page.screenshot({ path: "/tmp/failed-air.png" }).catch(() => {}); console.error(`FAILED  ${name}`, errors, e.message); process.exitCode = 1; } finally { await ctx.close(); }
}
const PHONE = { width: 390, height: 844 }, TABLET = { width: 1280, height: 800 };
for (const [name, size, look] of [["phone", PHONE, "new"], ["tablet", TABLET, "new"], ["phone, old look", PHONE, "old"]]) await check(`the nearest airport's list, ${name}`, async ({ page, air, asked, shot }) => {
  await air.getByText("Dubai").waitFor(); assert.equal(await air.locator("[data-air].on").innerText(), "Birmingham"); assert.deepEqual(asked("arrivals").map((c) => c.airport), ["BHX"]);
  const text = await air.innerText(); for (const t of ["Just landed · 1 flight", "Bags at belt 3", "1 hr 15 min late", "Cancelled", "On time", "Amsterdam <b>", "Updated at"]) assert(text.toLowerCase().includes(t.toLowerCase()), t);
  await shot(`arrivals-${size.width}-${look}`);
  await air.locator('[data-air="LHR"]').click(); await air.getByText("City 1", { exact: true }).waitFor(); assert.equal(await air.locator(".rank").count(), 40); await shot(`heathrow-${size.width}-${look}`);
  await air.locator("#airall").click(); assert.equal(await air.locator(".rank").count(), 60); await air.locator('[data-airt="5"]').click(); assert.equal(await air.locator(".rank").count(), 30); assert(!(await air.innerText()).includes("Terminal 3 ·"));
  await air.locator('[data-air="BHX"]').click(); await air.getByText("Dubai").waitFor(); assert.equal(asked("arrivals").length, 2, "a list a few minutes old isn't asked for again");
}, { size, look });
await check("search: in the list first, and one flight is looked up only on a tap", async ({ page, air, asked, shot }) => {
  await air.getByText("Dubai").waitFor(); const q = page.locator("#airq"); await q.fill("dub"); assert.equal(await air.locator(".rank").count(), 2); await q.fill("ek 39"); assert.equal(await air.locator(".rank").count(), 1); assert.equal(await page.locator("#airfind").count(), 0);
  await q.fill("ba 117"); await page.locator("#airfind").click(); await page.locator("#airone").getByText("New York").waitFor(); const t = await page.locator("#airone").innerText(); for (const x of ["10 min early", "to Heathrow", "Terminal 5"]) assert(t.includes(x), x); await shot("one-flight");
  await q.fill("zz9"); await q.press("Enter"); await page.locator("#airone").getByText("No times for ZZ9 today").waitFor(); assert.deepEqual(asked("flight_find").map((c) => c.flight), ["BA117", "ZZ9"]);
}, { size: PHONE });
await check("without a position the driver chooses, and what went wrong is said", async ({ page, air, asked }) => {
  await air.getByText("Choose an airport.").waitFor(); assert.equal(asked("arrivals").length, 0); await air.locator('[data-air="LGW"]').click(); await air.getByText("Try again tomorrow").waitFor(); assert.equal(asked("arrivals").length, 1, "not asked again and again");
  await page.locator("#airback").click(); await page.locator("#rankq").waitFor(); await page.locator("#airgo").click(); await air.waitFor();
}, { size: PHONE, geo: false, arrivals: () => [400, { error: "That's all the flight look-ups for now. Try again tomorrow." }] });
await browser.close(); http.close();
