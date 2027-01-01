// The on-screen keyboard never covers the box being typed in, nor its Save button: three ways a tablet can tell the page (or not), and a phone.
//   node supabase/tests/typing.mjs      (needs Playwright with its Chromium; SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, b = await chromium.launch();
const home = { name: "Sam Test", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [{ id: "0a0a0a0a-0000-4000-8000-000000000020", ref: "A120", status: "offered", pickup_at: new Date(Date.now() + 36e5).toISOString(), pickup: "King's Cross Station", dropoff: "Canary Wharf", vias: [], pax: 3, bags: 1, pay_pence: 4200, expires_at: new Date(Date.now() + 72e4).toISOString(), cab: 1, cabs: 1 }], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [], callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false } };
const LONG = { sticker: "MAWZBDTG", sticker_url: "https://example.com/cab.html#MAWZBDTG", remind_mins: [60], doc_alerts: true, docs: {}, cab: { name: "Sam Test" }, langs: [], own: [], fans: [], ratings: { stars: null, count: 0, recent: [] },
  log: { year: 2026, from: "2026-04-06", to: "2027-04-05", fares_pence: 0, tips_pence: 0, costs_pence: 0, miles: 0, jobs: 0, days: 0 }, invite: null, profile: {}, going: null, mates: [], cover_auto: true, receipts: [], invoices: [], accounts: [], customers: [] };
const signedIn = { taxicode: { code: "AAAA", name: "Sam Test", asks: [], joins: [] }, firms: [{ company_id: "0a0a0a0a-0000-4000-8000-000000000009", firm: "Test Cabs", home }] };

// how: "view" Chrome makes visualViewport smaller, "page" the Android app makes the page smaller, "nothing" a full screen browser that says nothing
async function check(name, how, width, height, kb, { touch = true, ours = false } = {}) {
  const c = await b.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: "block", deviceScaleFactor: SHOTS ? 2 : 1 }), p = await c.newPage(), errors = []; p.setDefaultTimeout(8000);
  p.on("pageerror", (e) => errors.push(e.message));
  await c.route((u) => u.hostname !== "localhost", (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ headers: CORS }); if (!r.request().url().includes("/driver")) return r.abort();
    const a = r.request().postDataJSON() ?? {}; return r.fulfill({ headers: CORS, json: ["home", "status"].includes(a.action) ? signedIn : a.action === "tools" ? { tools: LONG } : { ok: true } });
  });
  if (!ours) await p.addInitScript(() => localStorage.setItem("cabdesk.keys.driver", "own"));   // the device's own keyboard, as someone who went back to it has
  await p.addInitScript(() => { Element.prototype.requestFullscreen = async () => {}; const v = new EventTarget(); v.hid = 0; v.scale = 1; v.offsetTop = v.offsetLeft = 0; Object.defineProperties(v, { height: { get: () => innerHeight - v.hid }, width: { get: () => innerWidth } }); Object.defineProperty(globalThis, "visualViewport", { value: v }); });
  const keyboard = async (up) => { if (how === "page") await p.setViewportSize({ width, height: up ? height - kb : height }); if (how === "view") await p.evaluate((h) => { visualViewport.hid = h; visualViewport.dispatchEvent(new Event("resize")); }, up ? kb : 0); };
  const above = async (l, what) => { const line = ours ? (await p.locator("#smallkeys").boundingBox()).y : touch ? height - kb : height, r = await l.boundingBox(); assert(r && r.y >= 0 && r.y + r.height <= line, `${what} is under the keyboard: ${JSON.stringify(r)}, keyboard from ${line}`); };
  try {
    await p.goto(`http://localhost:${http.address().port}/driver-app.html#t=${"a".repeat(64)}`); await p.locator('[data-t="offers"]').waitFor();
    if (width < 700) { await p.locator('[data-t="offers"]').click(); await p.locator('[data-jobsub="people"]').click(); } else await p.locator('[data-pi="people"]').click();
    await p.locator("#main [data-cunew]").click();
    const dlg = p.locator("dialog"), save = dlg.locator('[value="save"]'), before = await dlg.boundingBox();
    for (const n of ["cname", "phone", "email", "pickup", "note"]) {
      const i = dlg.locator(`[name="${n}"]`); await i.focus(); await keyboard(true); await p.waitForTimeout(n === "cname" ? 900 : 120);
      await above(i, n); await above(save, "Save"); const a = await i.boundingBox(), s = await save.boundingBox(); assert(a.y + a.height <= s.y, `${n} is under Save`);
      if (SHOTS && n === (ours ? "pickup" : "phone")) await p.screenshot({ path: join(SHOTS, `typing-${name.replace(/\W+/g, "-")}.png`) });
    }
    if (!touch) { assert.deepEqual(await dlg.boundingBox(), before); assert.equal(await p.locator("dialog.typing").count(), 0); }
    await dlg.locator('[name="cname"]').focus(); await p.keyboard.type("Jo"); await save.click(); await dlg.getByText("Give their name and mobile number.").waitFor();   // Save works with the keyboard up
    await keyboard(false); await p.waitForTimeout(450); assert.equal(await p.locator("dialog.typing").count(), 0, "back to the middle after"); await dlg.locator('[value="close"]').click();
    if (touch) {   // a box that isn't in a dialog, low on the page
    await p.evaluate(() => { const m = document.querySelector("#main"), d = document.createElement("div"); d.innerHTML = `<div style="height:${innerHeight}px"></div><input id="low">`; m.append(d); document.querySelector("#low").scrollIntoView({ block: "end" }); });
    await p.locator("#low").focus(); await keyboard(true); await p.waitForTimeout(900); await above(p.locator("#low"), "a box low on the page");
    // the longest form, and the note on the price keypad
    await p.evaluate(() => document.activeElement.blur()); await keyboard(false); await p.waitForTimeout(450);
    await p.locator('[data-t="rota"]').click(); await p.locator("#ownadd").first().click(); const last = dlg.locator('[name="note"]'); await last.focus(); await keyboard(true); await p.waitForTimeout(900);
    await above(last, "a booking's note"); await above(dlg.locator('[value="save"]'), "a booking's Save"); await p.evaluate(() => document.activeElement.blur()); await keyboard(false); await p.waitForTimeout(450); await dlg.locator('[value="close"]').click();
    await p.locator('[data-t="offers"]').click(); if (width >= 700) await p.locator('[data-pi="new"]').click(); await p.locator("[data-oc]").first().click(); const note = p.locator("#keypad input"); await note.focus(); await keyboard(true); await p.waitForTimeout(900); await above(note, "the keypad's note"); await above(p.locator("#keypad .kpg"), "the keypad's Send"); }
    assert.deepEqual(errors, []); console.log(`ok  ${name}`);
  } catch (e) { console.error(`FAILED  ${name}`, errors, e.message); process.exitCode = 1; await p.screenshot({ path: "/tmp/typing-failed.png" }).catch(() => {}); } finally { await c.close(); }
}
// "Where to?" on the map, on a small tablet lying down: a house number and a postcode are typed without changing keys, and every address can be reached above them
async function whereTo(name, width, height) {
  const c = await b.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, serviceWorkers: "block", deviceScaleFactor: SHOTS ? 2 : 1 }), p = await c.newPage(), errors = []; p.setDefaultTimeout(8000); p.on("pageerror", (e) => errors.push(e.message));
  const roads = ["Baker Street", "Baker Road", "Bakers Row", "Bakers Hill", "Baker Lane", "Baker Close", "Baker Mews", "Baker Court"];
  await c.route((u) => u.hostname !== "localhost", (r) => {
    const u = new URL(r.request().url()); if (r.request().method() === "OPTIONS") return r.fulfill({ headers: CORS });
    if (u.hostname === "photon.komoot.io") return r.fulfill({ headers: CORS, json: { features: roads.map((street, i) => ({ geometry: { coordinates: [-0.15 + i / 100, 51.52] }, properties: { osm_id: i, housenumber: "12", street, city: "London", postcode: `NW1 ${i}XE`, countrycode: "GB", osm_key: "building", osm_value: "house", type: "house" } })) } });
    if (!u.pathname.includes("/driver")) return r.abort();
    const a = r.request().postDataJSON() ?? {}; return r.fulfill({ headers: CORS, json: ["home", "status"].includes(a.action) ? signedIn : a.action === "tools" ? { tools: LONG } : { ok: true } });
  });
  await p.addInitScript(() => { Element.prototype.requestFullscreen = async () => {}; });
  try {
    await p.goto(`http://localhost:${http.address().port}/driver-app.html#t=${"a".repeat(64)}`); const q = p.locator("#srchq"), keys = p.locator("#smallkeys"), key = (k) => keys.locator(`[data-k="${k}"]`).tap(); await q.tap(); await keys.waitFor();
    assert.equal(await q.getAttribute("inputmode"), "none", "the tablet's own keyboard stays away");
    for (const k of ["1", "2", "space", "b", "a", "k", "e", "r"]) await key(k); assert.equal(await q.inputValue(), "12 baker");
    const list = p.locator("#srchl"), hits = list.locator("[data-hit]"); await hits.first().waitFor(); const n = await hits.count(), line = (await keys.boundingBox()).y, a = await list.boundingBox(), i = await q.boundingBox(); assert(n >= 4, `${n} addresses`);
    assert(line > height / 2, "over half the screen is left"); assert(i.y >= 0 && i.y + i.height < line, "the box shows"); assert(a.y + a.height <= line, `the addresses go under the keys: ${JSON.stringify(a)}, keys from ${line}`); assert(a.height >= 96, "room for two");
    if (SHOTS) await p.screenshot({ path: join(SHOTS, `where-to-${width}.png`) });
    await hits.last().evaluate((e) => e.scrollIntoView({ block: "nearest" })); const z = await hits.last().boundingBox(); assert(z.y + z.height <= line + 1, "the last address can be reached");
    const said = await hits.last().textContent(); await hits.last().tap(); await p.waitForTimeout(500); assert.equal(await keys.count(), 0, "the keys go once one is chosen"); assert.equal(await q.inputValue(), ""); assert(said);
    await q.tap(); await keys.waitFor(); for (const k of ["n", "w", "1", "space", "6", "x", "e"]) await key(k); assert.equal((await q.inputValue()).toUpperCase(), "NW1 6XE");
    assert.deepEqual(errors, []); console.log(`ok  ${name}`);
  } catch (e) { console.error(`FAILED  ${name}`, errors, e.message); process.exitCode = 1; await p.screenshot({ path: "/tmp/typing-failed.png" }).catch(() => {}); } finally { await c.close(); }
}
// "+ Add customer": the form opens with the cursor in its first box. The device's own keyboard is told to stay away before that, and in every box after it
async function addPrivate(name, width, height) {
  const c = await b.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, serviceWorkers: "block", deviceScaleFactor: SHOTS ? 2 : 1 }), p = await c.newPage(), errors = [], saved = []; p.setDefaultTimeout(8000); p.on("pageerror", (e) => errors.push(e.message));
  await c.route((u) => u.hostname !== "localhost", (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ headers: CORS }); if (!r.request().url().includes("/driver")) return r.abort();
    const a = r.request().postDataJSON() ?? {}; if (a.action === "customer_save") { saved.push(a.customer); return r.fulfill({ headers: CORS, status: 400, json: { error: "Kept for the test" } }); }
    return r.fulfill({ headers: CORS, json: ["home", "status"].includes(a.action) ? signedIn : a.action === "tools" ? { tools: LONG } : { ok: true } });
  });
  await p.addInitScript(() => { Element.prototype.requestFullscreen = async () => {}; globalThis.modes = []; addEventListener("focusin", (e) => { if (e.target.matches("dialog input")) modes.push(`${e.target.name} ${e.target.getAttribute("inputmode")} ${e.target.readOnly}`); }, true); });
  try {
    await p.goto(`http://localhost:${http.address().port}/driver-app.html#t=${"a".repeat(64)}`); await p.locator('[data-t="offers"]').waitFor(); if (width < 700) { await p.locator('[data-t="offers"]').tap(); await p.locator('[data-jobsub="people"]').tap(); } else await p.locator('[data-pi="people"]').tap();
    await p.locator("#main [data-cunew]").tap(); const keys = p.locator("#smallkeys"), type = async (t) => { for (const k of t) await keys.locator(`[data-k="${k === " " ? "space" : k.toLowerCase()}"]`).tap(); }, box = (n) => p.locator(`dialog [name="${n}"]`); await keys.waitFor();
    await type("Jo Fox"); assert.equal(await box("cname").inputValue(), "Jo fox");
    // the cursor is drawn where the next letter goes: at the end, and where it's tapped
    const cur = () => p.evaluate(() => { const c = document.querySelector("#smallcursor"), b = document.activeElement, r = c.getBoundingClientRect(), q = b.getBoundingClientRect(), s = getComputedStyle(b), g = document.createElement("canvas").getContext("2d"); g.font = s.font; return { x: r.x + 1 - q.x - parseFloat(s.paddingLeft) - parseFloat(s.borderLeftWidth), want: g.measureText(b.value.slice(0, b.selectionEnd)).width, at: b.selectionEnd, in: r.y >= q.y && r.bottom <= q.bottom, hid: c.hidden }; });
    let c1 = await cur(); assert(c1.at === 6 && Math.abs(c1.x - c1.want) < 2 && c1.in && !c1.hid, JSON.stringify(c1));
    const nb = await box("cname").boundingBox(); await p.touchscreen.tap(nb.x + 14, nb.y + nb.height / 2); await p.waitForTimeout(300); c1 = await cur(); assert(c1.at < 3 && Math.abs(c1.x - c1.want) < 2, `where it's tapped: ${JSON.stringify(c1)}`);
    assert.equal(await box("cname").evaluate((e) => e.readOnly), true, "still, after a tap in the box that has the cursor"); assert.equal(await box("note").evaluate((e) => e.readOnly), false, "the others can be checked");
    await box("cname").evaluate((e) => e.setSelectionRange(6, 6)); await p.keyboard.press("Backspace"); await p.keyboard.type("x!"); assert.equal(await box("cname").inputValue(), "Jo fox!", "a real keyboard types too"); await box("cname").evaluate((e) => { e.value = "Jo Fox"; });
    await box("phone").tap(); await p.locator("#smallkeys.num").waitFor(); await type("07700900744"); assert.equal(await box("phone").inputValue(), "07700900744"); if (SHOTS) await p.screenshot({ path: join(SHOTS, `add-private-${width}.png`) });
    await box("email").tap(); await p.locator("#smallkeys:not(.num)").waitFor(); await type("jo@fox.com"); assert.equal(await box("email").inputValue(), "jo@fox.com"); assert.equal(await keys.count(), 1);
    await box("email").evaluate((e) => e.setSelectionRange(2, 2)); await type("e"); assert.equal(await box("email").inputValue(), "joe@fox.com", "in the middle too"); await keys.locator('[data-k="enter"]').tap(); await keys.waitFor({ state: "detached" });
    assert.deepEqual(await p.evaluate(() => modes.filter((m, i) => m !== modes[i - 1])), ["cname none true", "phone none true", "email none true"], "read-only before the cursor is there, so no tablet has a keyboard for it");
    await p.locator('dialog [value="save"]').tap(); await p.getByText("Kept for the test").first().waitFor(); assert.equal(saved[0].phone, "07700900744"); assert.equal(saved[0].email, "joe@fox.com");
    await box("note").tap(); await keys.waitFor(); await p.setViewportSize({ width, height: height - 260 }); await keys.waitFor({ state: "detached" }); assert.equal(await p.evaluate(() => document.activeElement.name), "note", "a device that brings its own up all the same: never two");
    await p.setViewportSize({ width, height }); await box("pickup").tap(); await keys.waitFor();
    await keys.locator('[data-k="own"]').tap(); await keys.waitFor({ state: "detached" }); assert.deepEqual(await box("pickup").evaluate((e) => [e.readOnly, e.getAttribute("inputmode"), document.activeElement === e]), [false, null, true], "⌨: the device's own keyboard, in this box");
    await box("phone").tap(); await p.locator("#smallkeys.num").waitFor(); await p.waitForTimeout(400); await box("pickup").tap(); await p.locator("#smallkeys:not(.num)").waitFor(); assert.equal(await box("pickup").evaluate((e) => e.readOnly), true, "one press doesn't bring it back everywhere");
    assert.deepEqual(errors, []); console.log(`ok  ${name}`);
  } catch (e) { console.error(`FAILED  ${name}`, errors, e.message); process.exitCode = 1; await p.screenshot({ path: "/tmp/typing-failed.png" }).catch(() => {}); } finally { await c.close(); }
}
await Promise.all([addPrivate("Add private on a small tablet: one keyboard, ours", 960, 540), addPrivate("Add private on a phone", 390, 780), whereTo("\"Where to?\" on a small tablet", 960, 540), whereTo("\"Where to?\" on a bigger one", 1280, 800), check("tablet, full screen that says nothing", "nothing", 1280, 800, 420), check("tablet in Chrome", "view", 1280, 800, 420), check("tablet, the Android app", "page", 1280, 800, 420),
  check("small tablet in Chrome", "view", 1000, 560, 300), check("tablet upright", "view", 800, 1280, 450), check("phone", "view", 390, 800, 330), check("tablet with our own small keyboard", "ours", 1280, 800, 0, { ours: true }), check("small tablet with it", "ours", 1000, 560, 0, { ours: true }), check("phone with it", "ours", 390, 800, 0, { ours: true }),
  check("a computer is left alone", "none", 1280, 800, 0, { touch: false })]);
await b.close(); http.close();
