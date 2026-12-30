// Setting up a SumUp Solo in the driver app: log in, pair, check, £1 test, against a stand-in for the driver function.
//   node supabase/tests/solo_setup.mjs      (needs Playwright with its Chromium; SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, b = await chromium.launch(), site = `http://localhost:${http.address().port}`;
const home = { name: "Sam Test", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
  callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false } };

for (const [name, width, height] of [["phone", 412, 900], ["tablet", 1280, 800]]) {
  const w = { calls: [], solo: { online: false, battery: null }, card: { linked: false, reader: null, account: null, ready: true, oauth: true, via: null }, paid: false };
  const c = await b.newContext({ viewport: { width, height }, deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: true, isMobile: true, serviceWorkers: "block" }), p = await c.newPage(), errors = [];
  p.on("pageerror", (e) => errors.push(e.message)); p.on("dialog", (d) => d.accept());
  await c.route((u) => u.hostname !== "localhost", (r) => {
    if (r.request().url().includes("sumup.example")) return r.fulfill({ contentType: "text/html", body: "SumUp's own login" });
    if (!r.request().url().includes("/driver")) return r.abort();
    if (r.request().method() === "OPTIONS") return r.fulfill({ headers: CORS });
    const a = r.request().postDataJSON() ?? {}; w.calls.push(a);
    const say = (json, status = 200) => r.fulfill({ status, headers: CORS, json });
    if (a.action === "card_pair") { if (a.code !== "918MPQHZ") return say({ error: "That code didn't work. Make a fresh code on the Solo (it lasts 5 minutes)." }, 400); w.card = { ...w.card, reader: "TaxiDesk Sam" }; return say(w.card); }
    if (a.action === "card_unlink") { w.card = { ...w.card, linked: false, reader: null, account: null }; return say(w.card); }
    return say(a.action === "home" ? home : a.action === "card" ? w.card : a.action === "card_oauth_start" ? { url: "https://sumup.example/login" } : a.action === "card_solo" ? w.solo
      : a.action === "card_charge" ? { id: "pay-1", status: "sent", pence: a.pence, tip: 0 } : a.action === "card_check" ? { id: "pay-1", status: w.paid ? "paid" : "sent", pence: 100, tip: 0 } : {});
  });
  const shot = async (n) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, `${name}-${n}.png`) }); }, sees = (t) => p.locator("#cardp").getByText(t).first().waitFor({ timeout: 8000 });
  const step = () => p.locator(".solosteps [aria-current]").innerText().then((t) => t.replace(/\s+/g, " ").trim());
  const open = async () => { await p.goto(`${site}/driver-app.html?k=test-driver-key-0001`); await p.locator('[data-t="pay"]').first().click(); await p.locator("#paysetup").click(); };
  await open(); await sees("Log in to your own SumUp account"); assert.equal(await step(), "1 Log in"); await shot("1-log-in");
  // the small keyboard makes the box it types in read-only, which Playwright's own fill() won't touch
  const code = (t) => p.locator('#cppair [name="code"]').evaluate((e, v) => { e.focus(); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); }, t);
  await p.locator("#cpoauth").click(); await p.waitForURL("https://sumup.example/login");
  w.card = { ...w.card, linked: true, account: "Sam's Cab", via: "sumup" };
  await open(); await sees("Connections"); assert.equal(await step(), "2 Pair"); await shot("2-pair");
  await code("WRONG123"); await p.locator("#cppair button").click(); await p.getByText("That code didn't work").waitFor(); assert.equal(await p.locator("#cppair button").isEnabled(), true, "they can try again");
  await code("918MPQHZ"); await p.locator("#cppair button").click(); await sees("Check my Solo is on"); assert.equal(await step(), "3 Test");
  await p.locator("#cpcheck").click(); await sees("off or has no signal"); await shot("3-solo-off");
  w.solo = { online: true, battery: 82 }; await p.locator("#cpcheck").click(); await sees("on and ready. Battery 82%"); await shot("4-solo-on");
  await p.locator("#cptest").click(); await sees("tap, insert or swipe"); await shot("5-test"); assert.equal(w.calls.find((x) => x.action === "card_charge").pence, 100);
  w.paid = true; await sees("Paid by card"); await shot("6-works"); await p.locator("#cpdone").click();
  assert.equal(await p.locator("#cardp").isHidden(), true);
  assert.deepEqual(errors, []); console.log(`ok  ${name}`); await c.close();
}
await b.close(); http.close();
