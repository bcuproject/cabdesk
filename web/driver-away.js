// The alarm that goes off with the Android app closed, and what goes on then (android-app: CabAwayPlugin.java, AwayService.java). The page tells the app how things
// stand: the sign-in, whether the driver is ON, and when to set off for each booked job. The app sets Android's alarm clock for those, which needs no signal and no
// running app, and while the driver is ON it goes on sending where they are once the page has gone. A browser, an iPhone or an older app has none of this.
import { clock } from "./driver-leave.js";
const MIN = 60000, LEAST = 30, SPARE = 10, BEAT = 25000;      // LEAST, SPARE: as in _shared/leave.ts
const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** One alarm. drive: minutes to the pickup, or null when that isn't known. No address: a passenger may see the screen. The app makes the same one (Away.leave) */
export function alarmFor(id, pickupAt, drive) {
  const pickup = Date.parse(pickupAt), far = drive != null && drive + SPARE > LEAST;
  return { id, pickup, at: pickup - Math.max(LEAST, drive == null ? 0 : drive + SPARE) * MIN, title: `${far ? "Time to set off: job" : "Job"} at ${clock(pickup)}`, body: drive == null ? "Open TaxiDesk to see it" : `About ${drive} min drive` };
}

const NEEDS = [["alerts", "Alerts are switched off", "Without them there is no alarm."], ["exact", "Alarms aren't allowed", "The alarm could come late."],
  ["full", "It can't show over the lock screen", "It still sounds."], ["battery", "Battery saving may stop it", "Let TaxiDesk run in the background."]];

/** x: { app: the Android app's CabAway part, or null. ready() → signed in and loaded, on() → sharing where they are, login() → { url, key, body, gd }, jobs() → [{ id, pickup_at }] still to set off for, drive(id) → minutes or null, said(job) → they've
 *  been told on the screen, unsure() → ids of jobs that are theirs, without their details yet, offers() → ids they know of, inbox() → the same for the inbox, nos() → [job, pence] they said no to, late() → { id: n } already said, answer({ call } or { ring }) → the call they tapped Answer on, toast, changed() } */
export function makeAway(x) {
  let was = "", at = 0, closing = false, st = null;
  /** Every few seconds, and whenever ON or DND changes */
  function look() {
    if (!x.app || closing || !x.ready()) return;
    const now = { on: !!x.on(), ...x.login(), jobs: x.jobs().filter((j) => Date.parse(j.pickup_at) > Date.now() && !x.said(j)).map((j) => alarmFor(j.id, j.pickup_at, x.drive(j.id))), keep: x.unsure(), offers: x.offers(), inbox: x.inbox(), nos: x.nos(), late: x.late() }, is = JSON.stringify(now);
    if (is === was && Date.now() - at < BEAT) return;
    was = is; at = Date.now(); x.app.set(now).catch(() => { was = ""; });
  }
  const check = () => x.app?.status().then((s) => { const c = JSON.stringify(s) !== JSON.stringify(st); st = s; if (c) x.changed(); }).catch(() => {});
  /** A call answered on the alarm, which opened or brought back this page (Live.java) */
  const wished = () => x.app?.wished?.().then((w) => { if (w?.call || w?.ring) x.answer(w); }).catch(() => {});   // an older app can't say
  if (x.app) { check(); document.addEventListener("visibilitychange", () => { if (!document.hidden) { at = 0; check(); look(); wished(); } }); }   // back from Android's settings
  return {
    able: !!x.app, look, wished,
    /** Time to set off, with the page off the screen. False: this app hasn't got the alarm */
    ring: (id, title, body) => !!x.app && (x.app.now({ id, title, body }).catch(() => {}), true),
    clear: () => { x.app?.clear().catch(() => {}); },
    off: async () => { closing = true; await x.app?.off().catch(() => {}); },
    card() {
      if (!x.app) return "";
      const bad = NEEDS.filter(([k]) => st && !st[k]);
      return `<div class="card"><h2>Alarm when TaxiDesk is closed</h2><p>It sounds when it's time to set off for a booked job, like an alarm clock, even with TaxiDesk closed or the screen off. While you're ON it also rings for new jobs and passengers' calls, with Accept or Answer on it, and the office can still see where you are.</p>
        ${bad.map(([k, t, w]) => `<div class="banner"><b>${e(t)}.</b> ${e(w)}<br><button class="btn brick" data-awayfix="${k}">Allow it</button></div>`).join("")}
        <button class="btn alt bigbtn" id="awaytry">Try the alarm</button><p class="note">It can't sound if the device is switched off, or if you press Force stop for TaxiDesk in Android's settings. To stop sharing where you are, tap DND.</p></div>`;
    },
    wire(el = document) {
      el.querySelectorAll("[data-awayfix]").forEach((b) => (b.onclick = () => x.app.fix({ what: b.dataset.awayfix }).catch(() => {})));
      const b = el.querySelector("#awaytry"); if (b) b.onclick = () => x.app.tryIt({ secs: 30 }).then(() => x.toast("The alarm sounds in 30 seconds. Close TaxiDesk or lock the screen now"), () => x.toast("That didn't work. Try again.", true));
    },
  };
}
