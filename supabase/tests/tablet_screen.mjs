// The driver app in a tablet's browser: full screen on the first tap, the screen kept on while ON, the offer to install it, and a layout that fits.
//   node supabase/tests/tablet_screen.mjs      (needs Playwright with its Chromium)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const WEB = new URL("../../web/", import.meta.url).pathname, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, b = await chromium.launch();

async function open(width, height, touch = true) {
  const w = { status: "available" }, home = () => ({ name: "Sam Test", company: "Test Cabs", status: w.status, busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
    callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false } });
  const c = await b.newContext({ viewport: { width, height }, screen: { width, height: touch ? Math.max(height, 600) : height }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" }), p = await c.newPage(), errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await c.route((u) => u.hostname !== "localhost", (r) => {
    if (!r.request().url().includes("/driver")) return r.abort();
    if (r.request().method() === "OPTIONS") return r.fulfill({ headers: CORS });
    const a = r.request().postDataJSON() ?? {}; if (a.action === "status") w.status = a.on ? "available" : "off today";
    return r.fulfill({ headers: CORS, json: ["home", "status"].includes(a.action) ? home() : { ok: true } });
  });
  await p.addInitScript(() => { globalThis.lit = 0; Object.defineProperty(navigator, "wakeLock", { value: { request: async () => { lit++; const l = new EventTarget(); l.release = async () => { lit--; l.dispatchEvent(new Event("release")); }; return l; } } }); });
  await p.goto(`http://localhost:${http.address().port}/driver-app.html?k=test-driver-key-0001`); await p.locator("#onoff button.on").waitFor();
  return { p, errors, full: () => p.evaluate(() => !!document.fullscreenElement), lit: () => p.evaluate(() => lit) };
}

{ const { p, errors, full, lit } = await open(1000, 472);
  assert.equal(await full(), false); assert.equal(await lit(), 1); console.log("ok  ON: the screen is kept on");
  const tabs = await p.$$eval("#tabs button", (all) => all.filter((x) => x.offsetHeight).map((x) => { const r = x.getBoundingClientRect(); return [x.textContent, Math.round(r.top), Math.round(r.bottom), innerHeight]; }));
  assert(tabs.length >= 6 && tabs.every(([, t, bottom, h]) => t >= 0 && bottom <= h), JSON.stringify(tabs)); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); console.log("ok  a tablet on its side, in a browser: every menu button shows");
  await p.locator('[data-t="me"]').tap(); await p.waitForFunction(() => document.fullscreenElement); console.log("ok  the first tap goes full screen");
  await p.locator('#onoff [data-on="0"]').tap(); await p.waitForFunction(() => lit === 0); console.log("ok  OFF: the screen may go off again");
  await p.evaluate(() => { const e = new Event("beforeinstallprompt"); e.prompt = () => { globalThis.prompted = true; }; e.userChoice = Promise.resolve({}); dispatchEvent(e); });
  await p.locator('[data-t="offers"]').tap(); await p.locator('[data-scr="install"]').tap(); assert(await p.evaluate(() => globalThis.prompted)); console.log("ok  Install asks the browser to install it");
  const cdp = await p.context().newCDPSession(p), m = await cdp.send("Page.getAppManifest"), bad = (await cdp.send("Page.getInstallabilityErrors")).installabilityErrors.map((e) => e.errorId).filter((e) => e !== "in-incognito");
  assert.deepEqual([m.errors, bad, JSON.parse(m.data).display], [[], [], "fullscreen"]); console.log("ok  the browser says it can be installed");
  assert.deepEqual(errors, []); }
{ const { p, full, lit } = await open(1280, 800, false);
  await p.locator('[data-t="me"]').click(); await p.waitForTimeout(500); assert.equal(await full(), false); assert.equal(await lit(), 0); console.log("ok  a computer is left alone"); }
await b.close(); http.close();
