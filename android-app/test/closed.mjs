// The Android app swiped away on a simulated tablet (.github/workflows/android-app.yml): the location and the alarms go on. AwayService.java, Alarms.java.
//     node test/closed.mjs live.apk check.apk pictures/        (live.apk isn't used: nothing here touches CabDesk)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const [, check, pics] = process.argv.slice(2), APP = "app.taxidesk.driver", KEY = "test-driver-key-0001";
mkdirSync(pics, { recursive: true });
const adb = (...a) => execFileSync("adb", a, { maxBuffer: 1e8 }), sh = (c) => String(adb("shell", c)), wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
const picture = (name) => writeFileSync(`${pics}/${name}.png`, adb("exec-out", "screencap", "-p"));
const ok = (t) => console.log("ok ", t);
async function until(what, secs, f, every = 2) {
  let last; const end = Date.now() + secs * 1000;
  while (Date.now() < end) { try { last = await f(); if (last) { ok(what); return last; } } catch (e) { last = e.message; } await wait(every); }
  picture("failed"); console.log(sh(`dumpsys activity activities | grep -iE 'ResumedActivity|KeyguardShowing'; dumpsys notification --noredact | grep -A40 NotificationRecord | grep -E 'NotificationRecord|android.title|android.text' | head -40; dumpsys alarm | grep -B2 -A6 ${APP} | head -60; dumpsys activity services ${APP} | head -40; logcat -d -s CabAway AndroidRuntime | tail -60`));
  try {   // what the app sent last, what's on the screen, and what its page said
    console.log((await log()).slice(-25).map((x) => `${new Date(x.at).toISOString().slice(11, 19)} ${x.action}${x.to ? ` ${x.to}` : ""}${x.can_ring != null ? ` can_ring ${x.can_ring}` : ""}`).join("\n"));
    sh("uiautomator dump /sdcard/ui.xml"); console.log([...sh("cat /sdcard/ui.xml").matchAll(/text="([^"]+)"/g)].map((m) => m[1]).join(" | ")); console.log(sh("logcat -d | grep -iE 'Capacitor/Console|chromium|AudioRecord' | tail -40"));
  } catch (e) { console.log(e.message); }
  assert.fail(`${what}: not within ${secs}s (${JSON.stringify(last)})`);
}
const test = async (p) => (await fetch(`http://localhost:8787/test/${p}`)).json(), log = () => test("log");
let n = 0;
function gps() { sh("appops set 2000 android:mock_location allow; cmd location set-location-enabled true"); for (const p of ["gps", "network"]) sh(`cmd location providers add-test-provider ${p}; cmd location providers set-test-provider-enabled ${p} true`); }
const at = (lng, lat) => { for (const p of ["gps", "network"]) sh(`cmd location providers set-test-provider-location ${p} --location ${lat},${(lng + (n++ % 5) * 1e-5).toFixed(6)} --accuracy 5`); };
const task = () => sh("am stack list").match(new RegExp(`taskId=(\\d+): ${APP}/${APP}\\.MainActivity`))?.[1];
const swipe = () => { const id = task(); assert(id, "the app is in the recent apps"); sh("input keyevent KEYCODE_HOME"); sh(`am stack remove ${id}`); };      // as swiping it out of the recent apps does
const service = () => /isForeground=true/.test(sh(`dumpsys activity services ${APP}/.AwayService`));
/** The alarm that's sounding: its title. Android lists what it's playing at the alarm volume */
const alarm = () => { const d = sh("dumpsys notification --noredact").split("NotificationRecord(").find((x) => x.includes(`pkg=${APP}`) && /channel=alarm\b/.test(x) && !x.includes("ranker_group:")); return d?.match(/android\.title=\S+ \((.*)\)/)?.[1]; };
const heard = () => /usage=USAGE_ALARM[^\n]*/.test(sh("dumpsys audio | grep -iE 'state:started' || true"));
const clocks = () => /Alarm\{[^}]*app\.taxidesk\.driver\}/.test(sh("dumpsys alarm"));      // waiting, not one in its history
const awake = () => /mWakefulness=Awake/.test(sh("dumpsys power")), front = () => /ResumedActivity.*AlarmActivity/.test(sh("dumpsys activity activities | grep ResumedActivity || true"));
const lock = async () => { sh("input keyevent KEYCODE_SLEEP"); await until("the screen is off and locked", 20, () => !awake(), 1); };
async function tap(words) {
  const at = await until(`"${words}" is on the screen`, 30, () => { sh("uiautomator dump /sdcard/ui.xml"); return sh("cat /sdcard/ui.xml").match(new RegExp(`text="${words}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`, "i")); });
  sh(`input tap ${(+at[1] + +at[3]) / 2} ${(+at[2] + +at[4]) / 2}`);
}
const clock = (iso) => { const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).split(":"); return `${h % 12 || 12}.${m}${h < 12 ? "am" : "pm"}`; };
// the lock screen doesn't always go at the first try here, and Android only lets an app that's really on the screen start sharing where it is
const open = () => until("the app is on the screen", 60, () => { sh(`input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; am start -W -n ${APP}/.MainActivity`); return /ResumedActivity.*MainActivity/.test(sh("dumpsys activity activities | grep ResumedActivity || true")) && !/isKeyguardShowing=true|mKeyguardShowing=true/.test(sh("dumpsys activity activities | grep -i keyguardshowing || true")); });
const since = async (t, f) => (await log()).some((x) => x.at > t && f(x));

gps(); sh("settings put secure immersive_mode_confirmations confirmed"); adb("install", check); at(-0.1755, 51.5154); adb("reverse", "tcp:8787", "tcp:8787");
for (const p of ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "POST_NOTIFICATIONS", "RECORD_AUDIO"]) sh(`pm grant ${APP} android.permission.${p}`);
sh(`am start -W -a android.intent.action.VIEW -d 'taxidesk://driver?k=${KEY}' ${APP}`);
await until("the app is open, ON, and its second half runs beside it", 120, service);
sh("locksettings set-pin 1234");

// ---- swiped away while ON
swipe(); await until("swiped away: the app's page is gone", 20, () => !task()); await wait(5); assert(service(), "still running"); let t = Date.now();
await until("closed: where the cab is still goes to the office", 120, async () => { at(-0.14, 51.501); return since(t, (x) => x.action === "location" && Math.abs(x.lat - 51.501) < 0.001); });
assert(!(await log()).some((x) => x.at > t && x.action === "ring"), "the page really is gone");
await until("there's one \"you're ON\" alert, and it says the app is closed", 10, () => { const s = sh("dumpsys notification --noredact"); return s.includes("TaxiDesk is closed.") && (s.match(new RegExp(`NotificationRecord\\([^\\n]*pkg=${APP}[^\\n]*id=28351`, "g")) ?? []).length === 1; });
await lock(); await test("offer");
await until("closed and locked: a job offer sounds the alarm", 120, () => alarm() === "New job offer"); await until("it can be heard", 10, heard, 1);
await until("and it's on the whole screen, over the lock", 15, () => awake() && front(), 1); await wait(2); picture("1-offer-closed-and-locked");
await tap("Stop"); await until("Stop: quiet", 10, () => !alarm() && !heard(), 1); await test("nooffer");
await lock(); await test("late"); await until("a booking that's going to be late sounds it too", 120, () => alarm() === "Running 12 min late"); await until("on the screen", 15, front, 1); await wait(2); picture("2-late"); await tap("Stop");
await until("and the cab moves on the passenger's page", 60, async () => { at(-0.14, 51.501); return since(t, (x) => x.action === "line look" && Math.abs(x.lat - 51.501) < 0.001); });
await test("lateoff");

// ---- what rings only for seconds, with its answer on it: closed and locked
const rings = async (what, title, pic) => { const t = Date.now(); await until(`closed and locked: ${what} rings`, 45, () => alarm() === title, 1); console.log(`   after ${Math.round((Date.now() - t) / 1000)}s`); await until("it can be heard", 10, heard, 1); await until("over the lock", 15, () => awake() && front(), 1); await wait(2); picture(pic); };
const quiet = (what) => until(`${what}: quiet`, 20, () => !alarm() && !heard() && !front(), 1);
await lock(); t = Date.now(); await until("the server hears that it can ring", 40, () => since(t, (x) => x.action === "home" && x.dispatch === true && x.can_ring === true), 1);
await test("gd?offer"); await rings("a dispatcher's job offer", "New job offer: £23.50", "3-dispatcher-offer"); await until("the driver's time to answer starts", 10, () => since(t, (x) => x.action === "line heard"), 1);
await tap("Decline"); await until("Decline is sent", 15, () => since(t, (x) => x.action === "line decline"), 1); await quiet("declined"); await test("gd");
await lock(); await test("gd?offer"); await rings("an offer that somebody else gets", "New job offer: £23.50", "offer-2"); await test("gd"); await quiet("gone");
await lock(); await test("gd?call"); await rings("a passenger's call", "Passenger calling", "4-passenger-calling"); await test("gd"); await quiet("rung off");
await lock(); await test("ring"); await rings("the passenger of a job they have", "Your passenger is calling", "5-your-passenger"); await test("ringoff"); await quiet("rung off");
await lock(); await test("gd?inbox"); await rings("a job in the inbox", "New job in your inbox", "6-inbox"); await tap("Stop"); await quiet("Stop"); await test("gd");
await lock(); await test("gd?offer"); await rings("another offer", "New job offer: £23.50", "offer-3"); t = Date.now(); await tap("Accept");
await until("Accept is sent at once, before the tablet is unlocked", 15, () => since(t, (x) => x.action === "line accept"), 1); await until("and CabDesk knows it's theirs", 15, () => since(t, (x) => x.action === "line_set" && x.to === "answered"), 1); await wait(2); picture("7-accepted");
sh("locksettings clear --old 1234"); await open(); await test("gd"); await wait(8); picture("8-accepted-and-open");
swipe(); await until("swiped away again", 20, () => !task()); await wait(5); await lock(); await test("gd?call"); await rings("a passenger's call", "Passenger calling", "call-2"); t = Date.now(); await tap("Answer");
await until("Answer opens the app, which answers that call by itself", 60, () => { sh("wm dismiss-keyguard"); return since(t, (x) => x.action === "line answer"); }, 1); picture("9-answered"); assert(!alarm(), "the alarm is quiet on the call"); await test("gd"); await wait(3);

// ---- DND, and nothing of the app running at all: two booked jobs, and the first is taken away
await test("jobs?mins="); await open(); await until("open again", 60, async () => (await log()).filter((x) => x.action === "home").at(-1)?.at > Date.now() - 5000);
const jobs = await test("jobs?mins=33,34"); await wait(25);
sh("am start -W -a android.settings.SETTINGS"); await open(); await wait(5);
await fetch("http://localhost:8787/x/driver", { method: "POST", body: JSON.stringify({ action: "status", on: false }) });
await until("DND: it stops sharing where they are", 60, () => !service()); assert(clocks(), "Android's alarm clock is set");
sh("locksettings set-pin 1234"); swipe(); await wait(3); sh(`am kill ${APP}`); await until("nothing of the app is running", 20, () => { try { return !sh(`pidof ${APP} || true`).trim(); } catch { return true; } });
await test("jobs?drop=0"); await lock();
const title = `Job at ${clock(jobs[1].pickup_at)}`; let other = null;
await until("with nothing running, the alarm sounds 30 minutes before the job", 330, () => { const a = alarm(); if (a && a !== title) other = a; return a === title; });
assert.equal(other, null, "the job that was taken away doesn't ring"); const off = Math.round((Date.now() - (Date.parse(jobs[1].pickup_at) - 30 * 60000)) / 1000); console.log(`   ${off}s after it was due`); assert(off > -3 && off < 30);
await until("it can be heard", 10, heard, 1); await until("over the lock screen", 15, () => awake() && front(), 1); await wait(2); picture("10-time-to-set-off");
await until("not stopped: quiet after a minute", 80, () => !alarm(), 2); await until("and again three minutes after the first", 150, () => alarm() === title); await tap("Stop"); await until("Stop: quiet, and no more of it", 10, () => !alarm() && !clocks(), 1);

// ---- restarted: Android forgets its alarms, so they're set again
sh("locksettings clear --old 1234"); await fetch("http://localhost:8787/x/driver", { method: "POST", body: JSON.stringify({ action: "status", on: true }) }); await test("jobs?mins=90"); await open();
await until("ON again, with a job booked", 90, () => service() && clocks()); adb("reboot"); await wait(10);
execFileSync("timeout", ["240", "adb", "wait-for-device", "shell", 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done']);
await until("restarted: the alarm is set again, without opening the app", 120, clocks); await until("and it asks them to open it", 20, () => sh("dumpsys notification --noredact").includes("TaxiDesk isn't running")); picture("11-restarted");
