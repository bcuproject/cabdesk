// "On my way" on a job from General Dispatcher whose passenger booked on WhatsApp (its 248): the passenger gets the link to follow the cab only then.
// The driver app is real; the servers are stand-ins. Needs Node 22 and Playwright:
//   node supabase/tests/on_my_way.mjs      (SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const until = async (f, what, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((ok) => setTimeout(ok, 100))) if (await f()) return; assert.fail(`never happened: ${what}`); };
const browser = await chromium.launch(), LINES = ["11111111-2222-4333-8444-555555555555", "11111111-2222-4333-8444-666666666666"];

/** jobs: one for each line, the one they're on first */
async function driver(...jobs) {
  const now = new Date().toISOString(), w = { steps: [], down: false, pictures: [], ticket: null, flights: [] };
  w.jobs = jobs.map((j, i) => ({ ref: `J1${i}`, status: "allocated", pickup: "Paddington Station", pickup_lat: 51.5154, pickup_lng: -0.1756, dropoff: "Kings Cross Station", dropoff_lat: 51.5308, dropoff_lng: -0.1238, stops: [], pickup_at: now, people: 1, bags: 0, price_kind: "meter", price_pence: null, passenger_name: "Gail", notes: "", ...j }));
  const home = () => ({ name: "Sam Test", company: "Test Cabs", status: "available", busy: true, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: true, agreed: true, topic: null, calls: w.jobs.map((_, i) => `line-id-${i}`), trips: true, trip: null } });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 900 }, geolocation: { latitude: 51.5154, longitude: -0.1755 }, permissions: ["geolocation"], serviceWorkers: "block", deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.route((u) => u.hostname !== "localhost", (r) => {
    const u = new URL(r.request().url()), say = (json, status = 200) => r.fulfill({ status, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json });
    if (r.request().method() === "OPTIONS") return say({});
    const b = r.request().method() === "POST" ? r.request().postDataJSON() ?? {} : {};
    if (b.action === "read_ticket") { w.pictures.push(b); return w.ticket ? say({ ticket: w.ticket }) : say({ error: "We couldn't read that picture. Please type the flight number instead." }, 400); }
    if (u.pathname.endsWith("/driver")) return say(b.action === "line_get" ? { calls: w.jobs.map((_, i) => ({ id: `line-id-${i}`, line: LINES[i], answered: true, at: now, due: null })) }
      : ["home", "status"].includes(b.action) ? { taxicode: { code: "K7PX", name: "Sam Test", asks: [], joins: [] }, firms: [{ company_id: "0a0a0a0a-0000-4000-8000-000000000001", firm: "Test Cabs", home: home() }] } : {});
    if (u.pathname.endsWith("/driver-line")) {
      if (w.down) return r.abort();
      const j = w.jobs[LINES.indexOf(b.line)];
      if (b.action === "step") { w.steps.push(b.to); if (b.to === "on_way") j.on_way = true; else { j.status = b.to; delete j.on_way; } }
      if (b.action === "flight") { w.flights.push(b.flight); if (b.flight === "ZZ99") return say({ ok: false, error: "This job isn't yours any more" }, 409); j.flight_no = b.flight; }
      return say({ ok: true, call: { status: "ended", left: 0, km: 1 }, job: j });
    }
    return r.abort();
  });
  const page = await ctx.newPage(), errors = []; page.setDefaultTimeout(12000); page.on("pageerror", (e) => errors.push(e.stack)); await page.clock.install();
  await page.goto(`http://localhost:${http.address().port}/driver-app.html?look=new#t=${"ab".repeat(32)}`); await page.locator('[data-t="offers"]').first().click();
  const card = (i = 0) => page.locator(`.linejob[data-line="line-id-${i}"]:visible`), step = (to) => card().locator(`[data-lineto="${to}"]`);
  const nag = page.getByText("Have you set off? Tap On my way"), later = async (mins) => { for (let s = 0; s < mins * 60; s += 20) { await page.clock.runFor(20000); await new Promise((ok) => setTimeout(ok, 25)); } };
  return { w, page, card, step, nag, later, shot: (n) => SHOTS && page.screenshot({ path: join(SHOTS, `${n}.png`) }), done: async () => { assert.deepEqual(errors, []); await ctx.close(); } };
}
let failed = 0; const check = async (name, f) => { try { await f(); console.log(`ok  ${name}`); } catch (e) { failed++; console.error(`FAILED  ${name}\n${e.stack}`); } };

await check("On my way first, then Arrived. Each is sent once", async () => {
  const d = await driver({ on_way: false }), { w, card, step } = d; await step("on_way").waitFor(); assert.equal(await step("arrived").count(), 0); await card().getByText("Your passenger then gets a link to follow you").waitFor(); await d.shot("1-accepted");
  await step("on_way").click(); await step("arrived").waitFor(); await card().getByText("On the way to the pickup").waitFor(); assert.equal(await step("on_way").count(), 0); await d.shot("2-on-my-way");
  await step("arrived").click(); await step("on_board").waitFor(); assert.deepEqual(w.steps, ["on_way", "arrived"]); await d.done();
});
await check("a job that doesn't ask goes straight to Arrived", async () => {
  const d = await driver({}); await d.step("arrived").waitFor(); assert.equal(await d.step("on_way").count(), 0); await d.later(3); assert.equal(await d.nag.count(), 0); await d.done();
});
await check("a note left after booking: said, and behind the i. A follow-on job's waits", async () => {
  const d = await driver({}, { notes: "Passenger: \u201cthe next one\u201d" }), i = d.page.locator("[data-jobnote]:visible"); await d.card(1).waitFor(); assert.equal(await i.count(), 0, "the passenger in the cab could read it");
  d.w.jobs[0].notes = "Passenger: \u201cI'm outside\u201d"; await d.later(1); await d.page.getByText("Your passenger sent a note for job J10. Tap the i to read it").first().waitFor(); assert.equal(await d.page.getByText("I'm outside").count(), 0); await i.click(); await d.page.locator("dialog.jnote").getByText("I'm outside").waitFor(); await d.done();
});
await check("the flight of an airport pickup (General Dispatcher's 270): on the job, and said when it changes", async () => {
  const due = new Date(Date.now() + 30 * 60000).toISOString(), f = { no: "BA1234", state: "due", due, late: 0, terminal: "5", belt: null };
  const d = await driver({ pickup: "Heathrow Airport", flight: f }), toast = d.page.getByText(/^Job J10: Flight BA1234/); await d.card().getByText(/Flight BA1234 lands \d\d:\d\d, on time\. Terminal 5/).waitFor(); await d.later(1); assert.equal(await toast.count(), 0);
  d.w.jobs[0].flight = { ...f, late: 75 }; d.w.jobs[0].pickup_at = new Date(Date.now() + 40 * 60000).toISOString(); await d.later(1); await d.page.getByText(/^Job J10: Flight BA1234 lands .*1 hr 15 min late.*Your pickup is now/).first().waitFor(); await d.card().getByText("1 hr 15 min late").waitFor(); await d.shot("4-flight-late");
  d.w.jobs[0].flight = { ...f, state: "landed", late: 75, belt: "7" }; await d.later(1); await d.card().getByText(/Flight BA1234 landed \d\d:\d\d\. Terminal 5\. Bags at belt 7/).waitFor(); await d.page.getByText(/^Job J10: Flight BA1234 landed/).first().waitFor(); await d.done();
  const u = await driver({ pickup: "Heathrow Airport", flight: { no: "BA1", state: "unknown" } }); await u.card().getByText("Flight BA1 can't be followed. Check it with your passenger.").waitFor(); await u.done();
});
await check("a flight can be added to an airport pickup, typed or from a picture of the ticket (General Dispatcher's 273)", async () => {
  const d = await driver({ pickup: "Heathrow Airport", airport: "LHR", flight_no: null }, { airport: "LHR" }), { w, page, card } = d, add = card().locator("[data-lineflight]"), dlg = page.locator('dialog[aria-label="Flight"]'), save = dlg.getByText("Save flight");
  await card(1).waitFor(); assert.equal(await page.locator("[data-lineflight]").count(), 1, "not on a follow-on job"); await add.getByText("Add flight").waitFor(); await add.click(); await d.shot("5-add-flight");
  await dlg.locator("[name=flight]").fill("hello"); await save.click(); await dlg.getByText("That doesn't look like a flight number").waitFor(); assert.deepEqual(w.flights, []);
  const png = { name: "t.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") }, pick = (f) => dlg.locator("input[type=file]").setInputFiles(f);
  await pick({ ...png, buffer: Buffer.from("no") }); await dlg.getByText("Please choose a photo, a screenshot or a PDF").waitFor(); assert.equal(w.pictures.length, 0);
  await pick(png); await dlg.getByText("We couldn't read that picture").waitFor(); w.ticket = { found: false }; await pick(png); await dlg.getByText("There's no flight on that").waitFor();
  w.ticket = { found: true, flight: "BA106", date: "2027-02-01", from_name: "Dubai", to_name: "Heathrow", to_iata: "LHR", dep_time: "23:10", arr_time: "05:35", arr_date: "" }; await pick(png); await dlg.getByText("BA106, Dubai to Heathrow, lands 05:35 Tue 2 Feb").waitFor();
  assert.equal(w.pictures.at(-1).mime, "image/jpeg"); const ba106 = w.ticket, back = { ...ba106, flight: "BA107", from_name: "Heathrow", from_iata: "LHR", to_name: "Dubai", to_iata: "DXB" };
  w.ticket = { ...back, flights: [back] }; await pick(png); await dlg.getByText("no flight that lands at Heathrow Airport").waitFor();
  w.ticket = { ...back, flights: [back, ba106] }; await pick({ name: "t.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 x") }); await dlg.getByText("BA106, Dubai to Heathrow, lands 05:35 Tue 2 Feb").waitFor(); assert.deepEqual([w.pictures.at(-1).mime, Buffer.from(w.pictures.at(-1).image, "base64").toString()], ["application/pdf", "%PDF-1.4 x"]); assert.deepEqual(w.flights, [], "nothing is sent until they save"); await d.shot("6-ticket-read"); await save.click(); await dlg.waitFor({ state: "detached" }); assert.deepEqual(w.flights, ["BA106"]);
  await add.getByText("Change flight").waitFor(); await add.click(); assert.equal(await dlg.locator("[name=flight]").inputValue(), "BA106"); await dlg.locator("[name=flight]").fill("zz 99"); await save.click(); await dlg.getByText("This job isn't yours any more").waitFor(); await dlg.getByText("Close").click(); await d.done();
  const n = await driver({}); await n.card().waitFor(); assert.equal(await n.page.locator("[data-lineflight]").count(), 0, "not from anywhere else"); await n.done();
});
await check("not pressed: they're reminded, and not once it's pressed", async () => {
  const d = await driver({ on_way: false }); await d.step("on_way").waitFor(); await d.later(1); assert.equal(await d.nag.count(), 0, "not at once"); await d.later(1.4); await d.nag.first().waitFor(); await d.shot("3-reminder"); await d.done();
  const e = await driver({ on_way: false }); await e.step("on_way").click(); await e.step("arrived").waitFor(); await e.later(7); assert.equal(await e.nag.count(), 0); await e.done();
});
await check("a follow-on job has no button, and no reminder, until it's the one they're on", async () => {
  const d = await driver({ status: "on_board" }, { on_way: false }); await d.card(1).waitFor(); await d.later(3); assert.equal(await d.page.locator('[data-lineto="on_way"]').count(), 0); assert.equal(await d.nag.count(), 0);
  await d.step("done").click(); await d.card(1).locator('[data-lineto="on_way"]').waitFor(); await d.done();
});
await check("no signal: it's kept, and goes by itself, in order", async () => {
  const d = await driver({ on_way: false }), { w, step } = d; await step("on_way").waitFor(); w.down = true; await step("on_way").click(); await step("arrived").waitFor(); assert.deepEqual(w.steps, []);
  await d.later(0.5); await step("arrived").click(); w.down = false; await d.later(1); await until(() => w.steps.length === 2, "both sent"); assert.deepEqual(w.steps, ["on_way", "arrived"]); await d.done();
});
await browser.close(); http.close();
if (failed) process.exit(1);
