// My Taxi App at its address beside the sticker's page (cab-app.html): installed once, it opens any driver's page. The first checks need nothing. The rest
// run the real app from General Dispatcher, when that repository is beside this one or GD says where its web folder is. Its database is a stand-in.
//   node supabase/tests/cab_app.mjs        (SHOTS=folder for pictures)
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";

const WEB = new URL("../../web/", import.meta.url).pathname, GD = process.env.GD ?? new URL("../../../general-dispatcher/web/", import.meta.url).pathname, SHOTS = process.env.SHOTS;
const file = (f) => readFileSync(join(WEB, f), "utf8"), page_ = file("cab-app.html"), SITE = "https://cabdesk.im-tech.uk", FROM = "https://general-dispatcher.sweetspot-till.workers.dev";
const [android, ios] = ["cab-app", "cab-app-iphone"].map((n) => JSON.parse(file(`${n}.webmanifest`)));
for (const m of [android, ios]) {
  assert.ok(page_.includes(`<title>${m.name}</title>`)); assert.equal(m.short_name, m.name); assert.ok(m.short_name.length <= 12, "it fits under the icon");
  for (const p of ["/cab-app.html", "/cab.html"]) assert.ok(p.startsWith(m.scope), `${p} is part of the app`);
  assert.ok(!"/driver-app.html".startsWith(m.scope)); for (const i of m.icons) assert.ok(existsSync(join(WEB, i.src)));
}
assert.equal(android.start_url, "/cab-app.html?app"); assert.equal(ios.start_url, undefined, "an iPhone's app opens the address it was added from");
assert.ok(page_.includes(`src="${FROM}/ride-start.js"`)); assert.ok(file("cab-app-sw.js").includes(`importScripts("${FROM}/ride-sw.js")`));
console.log("ok the name, the icons and what the app covers");
if (!existsSync(join(GD, "ride-start.js"))) { console.log("My Taxi App: passed (General Dispatcher isn't here, so the app itself wasn't run)"); process.exit(); }

assert.equal(readFileSync(join(GD, "config.js"), "utf8").match(/APP_NAME = "(.+?)"/)[1], android.name);
const { chromium, devices } = createRequire(import.meta.url)("playwright"), ID = "K7PX2345", PX = "abcdefghijklmnopqrstuvwx", DESK = "11111111-1111-4111-8111-111111111111";
const TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" }, H = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
const driver = { name: "Sam Test", cab: "Black TXE", badge: "All London", checked: true, langs: [] };
const browser = await chromium.launch(), errors = [], missing = [], asked = [];
async function phone(device, { home = false, code } = {}) {
  const ctx = await browser.newContext({ ...devices[device], locale: "en-GB", permissions: ["geolocation"], serviceWorkers: "block" });
  await ctx.addInitScript(({ home, code }) => {
    if (home) { const real = matchMedia.bind(globalThis); globalThis.matchMedia = (q) => (q.includes("standalone") ? { matches: true, addEventListener() {} } : real(q)); }
    if (code && navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => {   // the camera sees this code
      const s = document.createElement("script"); s.src = "/vendor/qrcode-1.4.4.js"; await new Promise((ok) => { s.onload = ok; document.head.append(s); });
      const q = globalThis.qrcode(0, "M"); q.addData(code); q.make(); const n = q.getModuleCount(), c = Object.assign(document.createElement("canvas"), { width: 480, height: 480 }), g = c.getContext("2d"), w = Math.floor(400 / n);
      const draw = () => { g.fillStyle = "#fff"; g.fillRect(0, 0, 480, 480); g.fillStyle = "#000"; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect(40 + x * w, 40 + y * w, w, w); }; draw(); setInterval(draw, 100); return c.captureStream(10);
    };
  }, { home, code });
  await ctx.route("**/*", (r) => {
    const q = r.request(), u = new URL(q.url()), at = u.origin === SITE ? WEB : u.origin === FROM ? GD : null, name = u.pathname.split("/").pop();
    if (q.method() === "OPTIONS") return r.fulfill({ status: 204, headers: H });
    if (at) { const f = join(at, u.pathname); if (!existsSync(f)) { missing.push(u.href); return r.fulfill({ status: 404 }); } return r.fulfill({ headers: { ...H, "content-type": TYPE[extname(f)] ?? "application/octet-stream" }, body: readFileSync(f) }); }
    if (name === "passenger_app") return r.fulfill({ headers: H, json: { desk_id: DESK, desk_name: "Test desk", desk_phone: "020 7946 0000", calls: true } });
    if (name === "taxicode") { asked.push(q.postDataJSON()); return r.fulfill({ headers: H, json: { driver, plate: "AB12 CDE", words: [], bookings: [] } }); }
    if (name === "public") return r.fulfill({ headers: H, json: { ok: true, driver: "Sam", replies: [] } });
    return r.abort();
  });
  const page = await ctx.newPage(); page.setDefaultTimeout(15000); page.on("pageerror", (e) => errors.push(e.message)); return page;
}
const shot = (p, n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}.png` });
try {
  // Installed: Scan opens the page of whichever cab they're in, at the same address, and that page knows the same phone in the next cab
  let page = await phone("Pixel 7", { home: true, code: `${SITE}/cab.html#${ID}` }); await page.goto(`${SITE}/cab-app.html?app`); await page.locator("#scan").waitFor(); await shot(page, "1-home");
  await page.tap("#scan"); await page.waitForURL(`${SITE}/cab.html#${ID}`); await page.getByText("Sam Test").first().waitFor(); await shot(page, "2-cab"); assert.equal(await page.locator("#getapp").isVisible(), false);
  await page.tap("#apphome"); await page.locator("#scan").waitFor(); await page.goBack(); await page.getByText("Sam Test").first().waitFor();
  assert.equal(asked.at(-1).s, ID); const device = asked.at(-1).device; await page.goto("about:blank"); await page.goto(`${SITE}/cab.html#M2QR2345`); await page.getByText("Sam Test").first().waitFor();
  assert.equal(asked.at(-1).s, "M2QR2345"); assert.equal(asked.at(-1).device, device); await page.context().close();
  console.log("ok installed: scan the sticker in any cab");

  page = await phone("Pixel 7", { home: true, code: `${SITE}/cab-app.html#talk=${PX}` }); await page.goto(`${SITE}/cab-app.html?app`); await page.tap("#scan"); await page.locator(".street h1", { hasText: "Sam" }).waitFor(); await shot(page, "3-screen"); await page.context().close();
  console.log("ok the code on a driver's screen");

  // Not installed, from the sticker's page: Android has one button, once the browser offers it
  page = await phone("Pixel 7"); await page.goto(`${SITE}/cab.html#${ID}`); await page.getByText("Sam Test").first().waitFor(); assert.equal(await page.locator("#apphome").isVisible(), false); await page.locator("#getapp").scrollIntoViewIfNeeded(); await shot(page, "4a-get"); await page.tap("#getapp"); await page.getByText("use in any cab").waitFor();
  assert.match(await page.getAttribute("link[rel=manifest]", "href"), /^cab-app\.webmanifest$/); assert.equal(await page.locator("#install").isVisible(), false);
  await page.evaluate(() => { const e = new Event("beforeinstallprompt"); e.prompt = async () => { globalThis.prompted = true; }; dispatchEvent(e); }); await shot(page, "4-android"); await page.tap("#install"); assert.equal(await page.evaluate(() => prompted), true); await page.context().close();
  page = await phone("Pixel 7"); await page.goto(`${SITE}/cab.html?book#${ID}`); await page.getByText("Sam Test").first().waitFor(); assert.equal(await page.locator("#getapp").isVisible(), false, "not on a booking link"); await page.context().close();
  console.log("ok Android: install");

  // An iPhone's app starts at the address it was added from: that cab's page the first time, then its own home page
  page = await phone("iPhone 15"); await page.goto(`${SITE}/cab-app.html#keep=&cab=${ID}`); await page.getByText("Add to Home Screen").waitFor(); assert.equal(await page.getAttribute("link[rel=manifest]", "href"), "cab-app-iphone.webmanifest"); await shot(page, "5-iphone"); await page.context().close();
  page = await phone("iPhone 15", { home: true }); await page.goto(`${SITE}/cab-app.html#keep=&cab=${ID}`); await page.waitForURL(`${SITE}/cab.html#${ID}`); await page.goto(`${SITE}/cab-app.html#keep=&cab=${ID}`); await page.locator("#scan, [data-no]").first().waitFor(); assert.ok(page.url().includes("cab-app")); await page.context().close();
  console.log("ok an iPhone");
  assert.deepEqual(missing, [], "every file is found from the app's address"); assert.deepEqual(errors, []); console.log("My Taxi App: all passed");
} finally { await browser.close(); }
