// The Android app on a simulated tablet (.github/workflows/android-app.yml, job "tablet"). Two builds of the app:
//   live.apk   the app as drivers get it: opens the live driver page. Only looked at, signed out.
//   check.apk  this branch's pages inside the app, talking to test/server.mjs on this machine, never to CabDesk.
//     node test/tablet.mjs live.apk check.apk pictures/
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const [live, check, pics] = process.argv.slice(2), APP = "app.taxidesk.driver", KEY = "test-driver-key-0001";
mkdirSync(pics, { recursive: true });
const adb = (...a) => execFileSync("adb", a, { maxBuffer: 1e8 }), sh = (c) => String(adb("shell", c)), wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
const picture = (name) => writeFileSync(`${pics}/${name}.png`, adb("exec-out", "screencap", "-p"));
async function until(what, secs, f) {
  let last; const end = Date.now() + secs * 1000;
  while (Date.now() < end) { try { last = await f(); if (last) { console.log("ok ", what); return last; } } catch (e) { last = e.message; } await wait(2); }
  picture("failed"); console.log(sh("settings get secure location_mode; dumpsys location | head -60; cmd notification list; dumpsys notification --noredact | grep -A60 NotificationRecord | grep -E 'NotificationRecord|android.title|android.text|channel=' | head -40")); sh("cmd statusbar expand-notifications"); await wait(3); picture("failed-alerts"); assert.fail(`${what}: not within ${secs}s (${JSON.stringify(last)})`);
}
/** Runs js in the app's page */
async function page(js) {
  const pid = sh(`pidof ${APP}`).trim(); adb("forward", "tcp:9222", `localabstract:webview_devtools_remote_${pid}`);
  const tab = (await (await fetch("http://localhost:9222/json")).json()).find((x) => x.type === "page"), ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  const r = await new Promise((ok) => { ws.onmessage = (m) => ok(JSON.parse(m.data)); ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: js, awaitPromise: true, returnByValue: true } })); });
  ws.close(); return r.result.result.value;
}
function install(apk) {
  try { adb("uninstall", APP); } catch { /* not there yet */ }
  adb("install", apk);
  for (const p of ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "POST_NOTIFICATIONS"]) sh(`pm grant ${APP} android.permission.${p}`);
}
const turn = async (sideways) => { sh("settings put system accelerometer_rotation 0"); sh(`settings put system user_rotation ${sideways ? 0 : 1}`); await wait(5); };   // this tablet is sideways to start with
const fits = () => page("document.documentElement.scrollWidth <= innerWidth && innerWidth + 'x' + innerHeight");
// Where the tablet thinks it is. Android's own stand-in GPS, because the emulator's (adb emu geo fix) never gave a position on GitHub's machines
let n = 0;
function gps() {
  sh("appops set 2000 android:mock_location allow; cmd location set-location-enabled true");
  for (const p of ["gps", "network"]) sh(`cmd location providers add-test-provider ${p}; cmd location providers set-test-provider-enabled ${p} true`);
}
const at = (lng, lat) => { for (const p of ["gps", "network"]) sh(`cmd location providers set-test-provider-location ${p} --location ${lat},${(lng + (n++ % 5) * 1e-5).toFixed(6)} --accuracy 5`); };   // never quite still, as a real one
const log = async () => (await fetch("http://localhost:8787/test/log")).json();

gps(); sh("settings put secure immersive_mode_confirmations confirmed"); install(live); sh(`am start -W -n ${APP}/.MainActivity`);
await until("the live page opens: sign in", 120, () => page("document.querySelector('#main')?.innerText.includes('Sign in with your TaxiCode')"));
console.log("   at", await page("location.href"), "| WebView", await page("navigator.userAgent.match(/Chrome\\/\\S+/)[0]"));
picture("1-live-sideways"); await turn(false); picture("2-live-upright"); await turn(true);
await until("and has the app's own parts (location and alerts behind other apps)", 10, () => page("!!globalThis.Capacitor?.isNativePlatform?.() && !!Capacitor.Plugins.BackgroundGeolocation"));

adb("reverse", "tcp:8787", "tcp:8787"); install(check); at(-0.1755, 51.5154);
sh(`am start -W -a android.intent.action.VIEW -d 'taxidesk://driver?k=${KEY}' ${APP}`);
await until("the driver's link signs them in", 120, async () => (await log()).some((x) => x.action === "home" && x.k === KEY));
await until("the tablet's location is sent", 150, async () => { at(-0.1755, 51.5154); return (await log()).some((x) => x.action === "location" && Math.abs(x.lat - 51.5154) < 0.001); });
await wait(8); assert(await fits()); picture("3-signed-in-sideways"); await turn(false); assert(await fits()); picture("4-signed-in-upright"); await turn(true);
const tall = () => page("innerHeight === screen.height && innerWidth === screen.width"); assert(await tall(), "no Android bars");
assert.match(sh("dumpsys window windows"), /KEEP_SCREEN_ON/); console.log("ok  full screen, and the screen is kept on");
sh("am start -W -a android.settings.SETTINGS");
await until("behind another app: a new place is sent", 150, async () => { at(-0.14, 51.501); return (await log()).some((x) => x.action === "location" && Math.abs(x.lat - 51.501) < 0.001); });
const alerts = () => sh("cmd notification list").split("\n").filter((x) => x.includes(`|${APP}|`)), before = alerts();   // the "you're ON" one is there already
await wait(120);   // Android slows down what isn't on screen, after a while
console.log("   behind another app, the page says it is", await page("document.visibilityState"));
await fetch("http://localhost:8787/test/offer");
await until("behind another app: a new job shows an alert", 90, () => alerts().some((x) => !before.includes(x)));
console.log("   alerts before:", before, "now:", alerts());
picture("5-alert"); sh("cmd statusbar expand-notifications"); await wait(3); picture("6-alert-list"); sh("cmd statusbar collapse");
sh(`am start -W -n ${APP}/.MainActivity`);
await until("back in the app: the job is there", 30, () => page("document.querySelector('#main').innerText.includes('Praed Street')"));
await wait(3); picture("7-offer-sideways"); await turn(false); assert(await fits()); picture("8-offer-upright");

// A passenger's call with the screen off and a PIN on the tablet: it lights up on the call by itself, and is locked again after it
await turn(true); await fetch("http://localhost:8787/test/ringoff");
const awake = () => /mWakefulness=Awake/.test(sh("dumpsys power")), ringing = () => page("!document.querySelector('#rings').hidden && document.querySelector('#rings').innerText.includes('is calling')");
sh("locksettings set-pin 1234"); sh("input keyevent KEYCODE_SLEEP");
await until("the screen is off", 20, () => !awake()); await wait(10);
await fetch("http://localhost:8787/test/ring");
await until("a call wakes the screen", 60, awake);
await until("and the app is in front, over the lock, ringing", 15, async () => await ringing() && await page("document.visibilityState") === "visible");
await wait(2); picture("9-call-over-lock"); assert(/(isKeyguardLocked|mInputRestricted|mShowingLockscreen|isStatusBarKeyguard|KeyguardShowing|showing)=true/i.test(sh("dumpsys window policy; dumpsys window | grep -i keyguard")), "still locked underneath");
await fetch("http://localhost:8787/test/ringoff");
await until("they ring off: the lock is back", 30, async () => !await ringing() && await page("document.visibilityState") === "hidden"); picture("10-locked-again");
sh("locksettings clear --old 1234"); await wait(2);
// With another app in front it's an alert, and it goes when they ring off
await until("unlocked, with another app in front", 60, () => { sh("input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; am start -a android.settings.SETTINGS"); return /ResumedActivity.*settings/i.test(sh("dumpsys activity activities | grep ResumedActivity")); });
await wait(3); const quiet = alerts();
await fetch("http://localhost:8787/test/ring");
let seen; await until("a call behind another app shows an alert", 100, async () => { seen = await page("document.visibilityState + ', ringing: ' + !document.querySelector('#rings').hidden"); return alerts().some((x) => !quiet.includes(x)); }).catch((e) => { console.log("   the page was", seen); throw e; }); picture("11-call-alert");
await fetch("http://localhost:8787/test/ringoff");
await until("which goes when they ring off", 30, () => alerts().every((x) => quiet.includes(x)));
// Exit: the home screen leaves the app running, Close says DND and shuts it down
const front = () => sh("dumpsys activity activities | grep ResumedActivity; true"), inFront = () => front().includes(APP), tapIn = (s) => page(`(document.querySelector('${s}').click(), true)`);
sh(`am start -W -n ${APP}/.MainActivity`); await until("the app is in front again", 30, inFront); await wait(2);
await tapIn("#exitb"); await wait(1); picture("12-exit"); await tapIn("dialog.exitd [data-hide]");
await until("Exit, the home screen: another screen is in front", 20, () => !inFront()); picture("13-home");
assert.equal(await page("document.visibilityState"), "hidden"); const seen1 = (await log()).length; await until("and the app still talks to the office", 60, async () => (await log()).length > seen1);
assert(!(await log()).some((x) => x.action === "status"), "still ON");
sh(`am start -W -n ${APP}/.MainActivity`); await until("back in the app", 30, inFront); await wait(2);
await tapIn("#exitb"); await wait(1); await tapIn("dialog.exitd [data-close]");
await until("Close: the app has gone", 30, () => !inFront() && !sh(`dumpsys activity activities | grep -E 'ActivityRecord.*${APP}'; true`).trim()); picture("14-closed");
assert((await log()).some((x) => x.action === "status"), "the office was told DND");
await until("and so has its location notice", 30, () => !sh(`dumpsys activity services ${APP}`).includes("isForeground=true"));
const quietAt = (await log()).length; await wait(20); assert.equal((await log()).length, quietAt); console.log("ok  and it's silent");
sh(`am start -W -n ${APP}/.MainActivity`); await until("it opens again, signed in", 90, () => page("!document.querySelector('#onoff').hidden && document.querySelector('#onoff button.on').dataset.on === '0'")); picture("15-open-again");
