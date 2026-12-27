// The driver app inside the Android app: Capacitor's own bridge script, as the APK puts it in the page, with a stand-in phone behind it. The page once
// called something the bridge hasn't got, and every phone stopped at "Loading". (The iPhone app is checked in a simulator: .github/workflows/ios-app.yml.)
// Needs Playwright with its Chromium, and the app's packages:   npm ci --prefix android-app && node supabase/tests/phone_app.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const ROOT = new URL("../../", import.meta.url).pathname, WEB = join(ROOT, "web"), KEY = "test-driver-key-0001";
const BRIDGE = readFileSync(join(ROOT, "android-app/node_modules/@capacitor/android/capacitor/src/main/assets/native-bridge.js"), "utf8");
const TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));

// What each part of the app can do. CabAudio is left out: older apps and the iPhone haven't got it
const PARTS = { Preferences: ["get", "set", "remove"], App: ["getLaunchUrl", "getInfo"], LocalNotifications: ["createChannel", "registerActionTypes", "schedule", "requestPermissions", "removeDeliveredNotifications"],
  TextToSpeech: ["speak", "stop"], BackgroundGeolocation: ["removeWatcher"], CapacitorHttp: ["request"] };
const home = { name: "Sam Test", company: "Test Cabs", status: "available", busy: false, jobs: [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [60], cards: {}, office: "",
  callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false } };

/** In the page, before anything else: what JSExport.java writes, and a phone that answers */
function phone({ PARTS, home, link }) {
  const C = globalThis.Capacitor, sent = globalThis.sent = [];
  for (const [part, can] of Object.entries(PARTS)) {
    const p = C.Plugins[part] = { addListener: (e, f) => C.addListener(part, e, f) };
    for (const f of can) p[f] = (o) => C.nativePromise(part, f, o);
  }
  C.Plugins.BackgroundGeolocation.addWatcher = (o, f) => C.nativeCallback("BackgroundGeolocation", "addWatcher", o, f);
  globalThis.answer = (m) => {
    sent.push({ what: `${m.pluginId}.${m.methodName}`, body: m.options?.data });
    const data = m.methodName === "getLaunchUrl" ? { url: link } : m.methodName === "addWatcher" ? { latitude: 51.5154, longitude: -0.1755, accuracy: 5, time: Date.now() }
      : m.methodName === "request" ? { status: 200, data: m.options.data.action === "home" ? home : { ok: true } } : {};
    if (m.methodName !== "addListener") setTimeout(() => C.fromNative({ callbackId: m.callbackId, pluginId: m.pluginId, methodName: m.methodName, success: true, data, save: m.methodName === "addWatcher" }), 5);
  };
}

const b = await chromium.launch();
async function open(link) {
  const p = await b.newPage({ viewport: { width: 393, height: 852 } }), errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route((u) => u.hostname !== "localhost", (r) => r.abort());
  await p.addInitScript(`globalThis.Capacitor = { DEBUG: false, isLoggingEnabled: false, Plugins: {} }; globalThis.androidBridge = { postMessage: (s) => answer(JSON.parse(s)) };\n${BRIDGE}\n(${phone})(${JSON.stringify({ PARTS, home, link })});`);
  await p.goto(`http://localhost:${http.address().port}/driver-app.html`);
  return { p, errors, sent: () => p.evaluate(() => globalThis.sent) };
}

{ const { p, errors } = await open();
  await p.getByText("Sign in with your TaxiCode").waitFor({ timeout: 10000 }).catch(() => {});
  assert.deepEqual(errors, []); assert.match(await p.locator("#main").innerText(), /Sign in with your TaxiCode/); console.log("ok  a new phone: the sign-in page"); }
{ const { p, errors, sent } = await open(`taxidesk://driver?k=${KEY}`);
  await p.locator("#onoff button.on").waitFor({ timeout: 15000 });
  await p.waitForFunction(() => globalThis.sent.some((s) => s.body?.action === "location"), null, { timeout: 15000 });
  const all = await sent(), at = all.find((s) => s.body?.action === "location").body; assert.deepEqual([at.k, at.lat, at.lng], [KEY, 51.5154, -0.1755]);
  assert(all.some((s) => s.what === "LocalNotifications.requestPermissions"), "asks to show alerts"); assert.deepEqual(errors, []); console.log("ok  the driver's link signs them in, and the phone's location goes to the office"); }
await b.close(); http.close();
