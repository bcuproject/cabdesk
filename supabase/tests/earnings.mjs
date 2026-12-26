// Earnings that fill themselves in (090): the periods, the sums and what the app sends, then the driver app itself against stand-ins for the
// servers. Needs Node 22.6+ and Playwright with its Chromium:  node --experimental-strip-types supabase/tests/earnings.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS;
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// ---------- the driver app ----------
const TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const site = `http://localhost:${http.address().port}`, T = "ab".repeat(32);
const now = Date.now(), W = { rows: new Map(), logs: [], fixes: [], signal: true, asked: [], gd: null, meter: false };
const day = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const past = {};   // made up: the days before today
for (let i = 1; i <= 260; i++) if (i % 7 !== 3) past[day(now - i * 864e5)] = { firm: (i * 2711) % 9000, gd: (i * 1777) % 8000, street: 4000 + (i * 3331) % 9000 };
function days(from, to) {
  const all = Object.entries(past).map(([d, x]) => ({ day: d, jobs: 9, fares: x.firm + x.gd + x.street, tips: 0, costs: 0, miles: 0, own: 0, hand: 0, card: x.street, cash: 0, no_fare: 0, typed: false, note: null, ...x }));
  const t = { day: day(now), jobs: 0, fares: 0, tips: 0, costs: 0, miles: 0, firm: 0, gd: 0, street: 0, own: 0, hand: 0, card: 0, cash: 0, no_fare: 0, typed: false, note: null };
  for (const i of items()) { t.jobs++; t.fares += i.pence ?? 0; t[i.kind] += i.pence ?? 0; if (i.pence == null) t.no_fare++; }
  for (const x of W.rows.values()) if (x.kind === "pay") t[x.how] += x.pence;
  for (const l of W.logs) { t.tips += l.tips_pence; t.costs += l.costs_pence; t.miles += l.miles; }
  return [...all, t].filter((d) => d.day >= from && d.day <= to).sort((a, b) => (a.day < b.day ? -1 : 1));
}
const items = () => { const rows = [...W.rows.values()], base = { day: day(now), changed: false, off: false, typed: false };
  return [{ ...base, item: `job:${uuid(1)}`, kind: "firm", at: new Date(now).toISOString(), pence: 4000, name: "Test Cabs", ref: "T100" },
    ...rows.filter((x) => x.kind === "job").map((g) => { const paid = rows.filter((x) => x.line === g.id).reduce((n, x) => n + x.pence, 0); return { ...base, item: `gd:${g.id}`, kind: "gd", at: g.at, pence: Math.max(g.pence ?? 0, paid) || null }; }),
    ...rows.filter((x) => x.kind === "pay" && !x.line).map((x) => ({ ...base, item: `take:${x.id}`, kind: "street", at: x.at, pence: x.pence, how: x.how }))]
    .map((i) => { const f = W.fixes.findLast((y) => y.item === i.item); return f?.pence != null ? { ...i, pence: f.pence, changed: true } : i; }); };
const sum = (from) => { const d = days(from, "9999"); return { fares_pence: d.reduce((n, x) => n + x.fares, 0), tips_pence: d.reduce((n, x) => n + x.tips, 0), costs_pence: 0, miles: 0, jobs: d.reduce((n, x) => n + x.jobs, 0), days: d.length }; };
const tools = () => ({ sticker: "ABCDEFGH", sticker_url: "https://x/cab.html#ABCDEFGH", remind_mins: [60], doc_alerts: true, docs: {}, cab: { name: "Sam Test" }, langs: [], own: [], fans: [], ratings: { stars: null, count: 0, recent: [] },
  invite: { url: "https://x", invited: [], earned: 0, given: 0 }, profile: {}, mates: [], receipts: [], invoices: [], accounts: [], log: { year: 2026, ...sum("2026-04-06"), today: sum(day(now)), week: sum(E.period("week", day(now)).from), month: sum(E.period("month", day(now)).from) } });
const home = () => ({ name: "Sam Test", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "", callacab: { on: false }, walkie: { on: false }, dispatch: { on: false },
  lines: { on: true, agreed: true, topic: null, calls: W.gd ? [uuid(77)] : [], trips: true, trip: null } });
const reply = (b) => {
  W.asked.push(b);
  if (b.action === "tools") return { tools: tools() };
  if (b.action === "earn_add") { for (const x of b.rows) if (!W.rows.has(x.id)) W.rows.set(x.id, x); return { ok: true }; }
  if (b.action === "earn_list") return { ...b, days: days(b.from, b.to), ...(Date.parse(b.to) - Date.parse(b.from) <= 31 * 864e5 ? { items: b.to >= day(now) && b.from <= day(now) ? items() : [], logs: b.to >= day(now) && b.from <= day(now) ? W.logs.map((l, i) => ({ id: uuid(500 + i), day: l.day, fares: 0, tips: l.tips_pence, costs: l.costs_pence, miles: l.miles, note: l.note })) : [] } : {}) };
  if (b.action === "earn_fix") { W.fixes.push(b); return { tools: tools() }; }
  if (b.action === "log_add") { W.logs.push(b); return { tools: tools() }; }
  if (b.action === "line_get") return { calls: W.gd ? [{ id: uuid(77), line: uuid(88), answered: true, at: new Date().toISOString(), due: null }] : [] };
  if (b.action === "card") return { off: true };
  if (b.action === "line_set") { if (b.to === "over") W.gd = null; return { ok: true }; }
  if (b.action === "home") return { taxicode: { code: "K7PX", name: "Sam Test", asks: [], joins: [] }, firms: [{ company_id: uuid(9), firm: "Test Cabs", home: home() }] };
  return {};
};
const browser = await chromium.launch(), ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: "block", permissions: ["geolocation"], geolocation: { latitude: 51.5154, longitude: -0.1755 } });
await ctx.route((u) => u.hostname !== "localhost", (r) => {
  const u = new URL(r.request().url()), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, b = r.request().method() === "POST" ? r.request().postDataJSON() ?? {} : {};
  if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
  if (!W.signal) return r.abort();
  if (u.pathname.endsWith("/driver")) return r.fulfill({ headers, json: reply(b) });
  if (u.pathname.endsWith("/driver-line")) { if (b.action === "step") W.gd.status = b.to; return r.fulfill({ headers, json: { ok: true, call: { status: "ended", left: 0 }, job: W.gd } }); }
  return r.abort();
});
const page = await ctx.newPage(), errors = []; page.setDefaultTimeout(8000); page.on("pageerror", (e) => errors.push(e.stack)); page.on("dialog", (d) => d.accept());
await page.goto(`${site}/build.js`); const E = await (async () => { const src = readFileSync(join(WEB, "driver-earn.js"), "utf8").replace(/^import .*$/m, "const pence = (v) => Math.round(parseFloat(v) * 100);"); return import(`data:text/javascript,${encodeURIComponent(src)}`); })();
const until = async (f, what, ms = 25000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((ok) => setTimeout(ok, 100))) if (await f()) return; assert.fail(`never happened: ${what}`); };
const shot = (n) => SHOTS && page.screenshot({ path: join(SHOTS, `${n}.png`) });

// ---------- the periods and the sums ----------
assert.deepEqual(E.period("week", "2026-12-27"), { from: "2026-12-21", to: "2026-12-27" });   // a Sunday belongs to the week before
assert.deepEqual(E.period("week", "2027-01-01"), { from: "2026-12-28", to: "2027-01-03" });
assert.deepEqual(E.period("month", "2028-02-10"), { from: "2028-02-01", to: "2028-02-29" });
assert.deepEqual(E.period("year", "2026-04-05"), { from: "2025-04-06", to: "2026-04-05" });
assert.deepEqual(E.period("year", "2026-04-06"), { from: "2026-04-06", to: "2027-04-05" });
assert.equal(E.londonDay(Date.parse("2026-07-06T23:30:00Z")), "2026-07-07");
assert.equal(E.bars("week", E.period("week", "2026-03-29"), []).length, 7);   // the clocks change that day
assert.equal(E.bars("month", E.period("month", "2026-10-10"), []).length, 31);
assert.equal(E.bars("year", E.period("year", "2026-10-10"), [{ day: "2026-05-02", fares: 100, tips: 20 }]).find((b) => b.key === "2026-05").pence, 120);
assert.equal(E.named("week", E.period("week", "2026-12-26"), "2026-12-26"), "This week");
assert.match(E.csv([{ day: "2026-07-06", jobs: 1, fares: 150, tips: 0, costs: 0, miles: 0, firm: 150, note: '=1+1 "x"' }]), /"2026-07-06","1","1\.50".*"'=1\+1 ""x"""\r\n"Total","1","1\.50"/);
if (process.features.typescript) {   // the server's own check of what the app sends
  const src = readFileSync(new URL("../functions/_shared/taxicode_tools.ts", import.meta.url), "utf8"), cut = src.slice(src.indexOf("/** What the app has for the report"), src.indexOf("export async function earnAdd"));
  const { stripTypeScriptTypes } = await import("node:module"); const { earnRow } = await import(`data:text/javascript,${encodeURIComponent(`const UUID = /^[0-9a-f-]{36}$/;${stripTypeScriptTypes(cut)}`)}`);
  const pay = { id: uuid(1), kind: "pay", at: new Date().toISOString(), pence: 500, how: "cash" };
  assert.equal(earnRow("K7PX", pay).code, "K7PX");
  for (const bad of [{ pence: -1 }, { pence: null }, { how: "iou" }, { id: "1" }, { kind: "gift" }, { at: "2020-01-01" }, { pence: "x" }]) assert.equal(earnRow("K7PX", { ...pay, ...bad }), null, JSON.stringify(bad));
  assert.equal(earnRow("K7PX", { id: uuid(2), kind: "job", at: pay.at, pence: null, code: "ABCD" }).code, "K7PX");
}

// ---------- on the phone ----------
const keys = async (n) => { for (const c of String(n)) await page.locator(`[data-key="${c}"]`).click(); };
const tab = (n) => page.locator(`#tabs [data-t="${n}"]`).click();
W.gd = { ref: "J12", status: "on_board", pickup: "Paddington Station", pickup_lat: 51.5154, pickup_lng: -0.1756, dropoff: "Kings Cross Station", dropoff_lat: 51.53, dropoff_lng: -0.12, stops: [], pickup_at: new Date().toISOString(), people: 1, bags: 0, price_kind: "meter", price_pence: null, passenger_name: "Gail Passenger", notes: "Blue coat" };
await page.goto(`${site}/driver-app.html?look=new#t=${T}`);
await page.locator("[data-lineto=done]").click();
await until(() => W.rows.has(uuid(77)), "the dispatcher's job goes to the earnings when it's done");
assert.deepEqual(Object.keys(W.rows.get(uuid(77))).sort(), ["at", "id", "kind", "pence"], "nothing about who or where");
assert.equal(W.rows.get(uuid(77)).pence, null);

await tab("pay"); await page.locator("[data-how=cash]").click(); await keys("1850");
assert.match(await page.locator(".payled").innerText(), /Job J12/i);
await page.locator("#paygo").click();
await until(() => W.rows.size === 2, "the cash goes there too");
assert.equal([...W.rows.values()][1].line, uuid(77), "for the job just finished");
await page.locator("#paynext").click();

W.signal = false; await page.evaluate(() => { const n = Date.now; Date.now = () => n() + 6 * 60000; });   // later on, with no signal
await page.locator("[data-how=cash]").click(); await keys("900"); await page.locator("[data-split='2']").click();
assert.match(await page.locator(".payled").innerText(), /£4\.50/);
await page.locator("#paygo").click(); await page.locator("#paygo").click();
await until(async () => await page.locator("#paynext").isVisible(), "paid");
assert.equal(W.rows.size, 2);
await page.locator("#payearn").click(); await page.locator("dialog.earn .err").waitFor(); await shot("no-signal");
W.signal = true; await page.locator("[data-again]").click();
await until(() => W.rows.size === 4, "both halves arrive when there's signal");
const [a, b] = [...W.rows.values()].slice(2); assert.ok(a.fare === b.fare && a.id !== b.id && !a.line, "one street fare, in two payments");
await page.locator("dialog.earn .payled").waitFor(); await shot("day");
assert.match(await page.locator("dialog.earn .payled").innerText(), /£67\.50/);   // 40 + 18.50 + 9

await page.locator("dialog.earn [data-more]").click(); await page.fill("[name=costs]", "20"); await page.fill("[name=tips]", "3.5"); await page.keyboard.press("Enter");
await until(() => W.logs.length === 1, "tips and costs saved"); assert.ok(W.logs[0].on_top === true && W.logs[0].costs_pence === 2000 && W.logs[0].tips_pence === 350);
await until(async () => /£71\.00/.test(await page.locator("dialog.earn .payled").innerText().catch(() => "")), "tips added");
await page.locator(`[data-item="gd:${uuid(77)}"]`).click(); await page.fill("[name=amt]", "19"); await page.keyboard.press("Enter");
await until(() => W.fixes.length === 1, "an amount put right"); assert.equal(W.fixes[0].pence, 1900); assert.equal(W.fixes[0].off, false);
for (const v of ["week", "month", "year"]) { await page.locator(`dialog.earn [data-view=${v}]`).click(); await page.locator("dialog.earn .eachart").waitFor(); await shot(v);
  const wide = await page.evaluate(() => { const d = document.querySelector("dialog.earn"); return d.scrollWidth - d.clientWidth; }); assert.ok(wide <= 0, `${v} is ${wide}px too wide`); }
const tall = await page.locator("dialog.earn .eachart button").evaluateAll((bs) => bs.map((b) => [Number(b.title.split("£")[1].replace(",", "")), b.querySelector(".eab").getBoundingClientRect().height]).filter(([p]) => p));
const top = tall.reduce((a, b) => (b[0] > a[0] ? b : a)); for (const [p, h] of tall) assert.ok(Math.abs(h - top[1] * p / top[0]) < 3, `a bar of £${p} is ${h}px, the top one £${top[0]} is ${top[1]}px`);
const [file] = await Promise.all([page.waitForEvent("download"), page.locator("[data-csv]").click()]); assert.match(file.suggestedFilename(), /^earnings-\d{4}-04-06-to-/);
await page.locator("[data-close]").click(); await tab("me"); assert.deepEqual(errors, []); await page.locator(".eabox").first().waitFor(); await shot("me");
await page.setViewportSize({ width: 1180, height: 800 }); await tab("pay"); await page.locator("[data-pi=earn]").click(); await page.locator("#main [data-earn=week]").first().click(); await page.locator("dialog.earn .eachart").waitFor(); await shot("tablet");
assert.deepEqual(errors, []);
await browser.close(); http.close(); console.log("ok");
