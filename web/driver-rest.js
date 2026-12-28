// Tiredness breaks: reminds a driver to stop after about 2 hours of driving without 15 minutes stopped (Highway Code rule 91), and again after a
// long day. It only reminds: nothing is locked, nobody is taken off jobs, and neither the office nor any firm is told.
// Never while the cab is moving, with a passenger on board, or over a call, the radio, an SOS or a job offer: it waits for the first quiet moment.
// The times are kept on this device only (driver-keep.js), so a flat battery doesn't start them again.

const MIN = 60000, HOUR = 60 * MIN;
export const DRIVE = 2 * HOUR, REST = 15 * MIN;   // the Highway Code's two numbers
export const DAY = 10 * HOUR, NIGHT = 6 * HOUR;   // a long day, and the time off that ends it
const AGAIN = 30 * MIN, DAYAGAIN = 2 * HOUR;      // asked to wait, or not answered
const STOPPED = 2 * MIN;                          // longer than most red lights
const LIGHTS = 5 * MIN;                           // a shorter stop is still driving: lights, a queue, someone getting out
const FRESH = 3 * MIN, WINDOW = 5 * MIN;
const PACE = 2.5;                                 // metres a second: faster than walking to a café, slower than London traffic
const KEY = "cabdesk.restRemind";
const R = 6371000, rad = (d) => d * Math.PI / 180;
const metres = (a, b) => Math.hypot(rad(b.lng - a.lng) * Math.cos(rad((a.lat + b.lat) / 2)), rad(b.lat - a.lat)) * R;
const slack = (a, b) => (a.acc || 0) + (b.acc || 0);
const apart = (a, b) => metres(a, b) > Math.max(150, slack(a, b));   // more than the positions could be wrong by

/** The newest position, or a more exact one from about the same time. fixes: [{ lat, lng, at, acc }], some may be null */
export function bestFix(fixes) {
  const all = fixes.filter((f) => f && Number.isFinite(f.lat) && Number.isFinite(f.lng) && f.at > 0), top = Math.max(...all.map((f) => f.at));
  return all.filter((f) => top - f.at < 30000).sort((a, b) => (a.acc || 0) - (b.acc || 0))[0] ?? null;
}

/**
 * Adds up the driving and the working day. was: what save() gave before.
 * drive: ms at the wheel since the last proper break. worked: ms ON or BUSY since the last long time off. ev: when it was last seen driving.
 * still: where and since when the cab has been stopped. off: since when they've been OFF.
 */
export function restClock(was) {
  const s = { drive: 0, worked: 0, seen: 0, ev: 0, still: null, last: null, off: 0, ...was };
  let track = [];
  const rested = () => { s.drive = 0; };
  function place(f) {
    if (!f || (s.last && f.at <= s.last.at)) return;
    const last = s.last, gap = last ? f.at - last.at : 0; s.last = { lat: f.lat, lng: f.lng, at: f.at, acc: f.acc || 0 };
    if (!last) { s.still = s.last; track = [s.last]; return; }
    if (gap > WINDOW) {   // the app was closed or had no signal: it may have been driven meanwhile
      track = [s.last]; const d = metres(last, f);
      if (d > 500 + slack(last, f)) {
        const drove = Math.min(gap, d / 4 * 1000);   // about 9 mph in a straight line
        if (gap - drove >= HOUR) rested();
        s.drive += drove; s.ev = f.at; s.still = s.last; return;
      }
    } else {
      track = track.filter((q) => f.at - q.at <= WINDOW); track.push(s.last);
      const here = track[track.findLastIndex((q) => apart(q, f)) + 1];   // since when it has been about here
      const from = track.findLast((q) => q.at < here.at && apart(q, here) && metres(q, here) / ((here.at - q.at) / 1000) >= PACE);
      if (from && here.at > s.ev) { s.drive += s.ev && here.at - s.ev <= LIGHTS ? here.at - s.ev : here.at - from.at; s.ev = here.at; s.still = here; }
    }
    if (metres(s.still, f) > 500 + slack(s.still, f)) s.still = s.last;   // creeping along: not driving, but not a break either
    else if (f.at - s.still.at >= REST) rested();
  }
  return {
    s,
    /** working: ON, BUSY or on a job. fix: from bestFix */
    step(now, working, fix) {
      const dt = s.seen ? Math.max(0, now - s.seen) : 0;
      if (!working) { s.off ||= s.seen || now; s.last = s.still = null; s.ev = 0; track = []; if (now - s.off >= REST) rested(); if (now - s.off >= NIGHT) s.worked = 0; }
      else {
        if (s.off) { if (now - s.off >= REST) rested(); if (now - s.off >= NIGHT) s.worked = 0; s.off = 0; }
        else if (dt >= NIGHT) { s.worked = 0; rested(); s.last = s.still = null; s.ev = 0; }
        else if (dt <= 2 * HOUR) s.worked += dt;   // off for longer: nobody knows if they were working
        place(fix);
      }
      s.seen = now;
    },
    /** On the move this moment, as far as the last positions say */
    moving: () => track.some((q) => s.last.at - q.at <= 30000 && metres(q, s.last) > Math.max(30, slack(q, s.last))),
    /** Stopped for a couple of minutes, and sure of it: a rougher position takes longer to show that */
    stopped: (now) => !!s.still && now - s.last.at < FRESH && now - s.still.at >= STOPPED + Math.max(150, 2 * s.last.acc) / 4 * 1000,
    save: () => ({ ...s }),
  };
}

/** "2 hours", "1 hour 25 minutes", "10 minutes" */
export function howLong(ms) {
  const m = Math.floor(ms / MIN), h = Math.floor(m / 60), n = (x, w) => `${x} ${w}${x === 1 ? "" : "s"}`;
  return [h && n(h, "hour"), (m % 60 || !h) && n(m % 60, "minute")].filter(Boolean).join(" ");
}

/**
 * x: { keep, working(), fixes(), aboard(), onJob(), busy() → BUSY, hold() → something matters more, fixed() → a PC that stays put, status("0" | "1" | "busy"),
 * tell(title, words, quiet), changed(), clock }
 */
export function makeRest(x) {
  const clock = x.clock ?? Date.now, c = restClock(x.keep.get("rest")), s = c.s;
  let aboard = null, free = 0, shown = "", savedAt = 0;
  const on = () => { try { return localStorage.getItem(KEY) !== "0"; } catch { return true; } };
  const due = (now = clock()) => !on() || !x.working() ? null : s.worked >= DAY && now >= (s.dayWait ?? 0) ? "day" : s.drive >= DRIVE && now >= (s.wait ?? 0) ? "drive" : null;
  /** Stopped with nobody on board: for a couple of minutes, or because a passenger has just been dropped off (10 seconds later, when they're no longer BUSY) */
  function quiet(now) {
    if (x.aboard() || x.hold() || c.moving()) return false;
    if (free && now - free > 10000 && now - free < 3 * MIN && s.ev <= free + 15000) return true;
    return !x.onJob() && (x.fixed() || c.stopped(now));
  }
  const words = (kind) => kind === "day" ? `You've been working for ${howLong(s.worked)}` : `You've driven for about ${howLong(s.drive)} without a proper break`;
  const save = () => { savedAt = clock(); x.keep.set("rest", c.save()); };
  function banner() {
    const now = clock(); if (!x.working() || !quiet(now)) return "";
    if (s.brk) {
      const left = Math.ceil((REST - (now - s.brk)) / MIN);
      return `<div class="banner" id="rest"><b>${left > 0 ? `On a break: ${left} minute${left === 1 ? "" : "s"} to go` : "That's your 15 minutes"}</b><br>You're BUSY, so job offers won't disturb you. ${left > 0 ? "A coffee or a short nap helps." : "Feel ready? Go ON. If not, take longer."}
        <br><button class="btn ${left > 0 ? "alt" : "brick"}" data-rest="on">Go ON</button></div>`;
    }
    const kind = due(now); if (!kind) return "";
    return `<div class="banner" id="rest"><b>${words(kind)}. ${kind === "day" ? "Time to finish?" : "Time to stop for 15 minutes?"}</b><br>${kind === "day" ? "That's a long day, and tiredness creeps up." : "The Highway Code says at least 15 minutes for every 2 hours of driving."} It's up to you, and the office isn't told.
      ${x.onJob() ? `<br><button class="btn brick" data-rest="wait">OK, after this job</button></div>` : `<div class="big2"><button class="btn alt" data-rest="wait">Not now</button>${kind === "day" ? `<button class="btn brick" data-rest="off">Go to DND</button>` : x.busy() ? `<button class="btn brick" data-rest="have">Taking it now</button>` : `<button class="btn brick" data-rest="busy">Take a break (BUSY)</button>`}</div></div>`}`;
  }
  function look() {
    const now = clock(), ab = x.aboard(); if (aboard && !ab) free = now; aboard = ab;
    c.step(now, x.working(), bestFix(x.fixes()));
    if (s.brk && ((now - s.brk > 10000 && !x.busy()) || s.ev > s.brk + MIN)) s.brk = 0;   // ON or OFF again, or driving
    if (s.brk && !s.brkTold && now - s.brk >= REST) { s.brkTold = 1; s.drive = 0; if (quiet(now)) x.tell("That's your 15 minutes", "That's your 15 minutes. You're still busy: go on when you're ready.", false); save(); }
    const kind = s.brk ? null : due(now);
    if (kind && quiet(now) && now - (s.told?.[kind] ?? 0) >= AGAIN) {
      s.told = { ...s.told, [kind]: now }; save();
      x.tell(kind === "day" ? "You've had a long day" : "Time for a break", `${words(kind)}. ${kind === "day" ? "Think about finishing" : "Stop for 15 minutes when you can"}.`, x.busy());   // BUSY may be a street passenger
    }
    if (now - savedAt >= MIN) save();
    const b = banner(); if (b !== shown) { shown = b; x.changed(); }
  }
  async function tap(what) {
    const now = clock(), kind = due(now);
    if (what === "wait") { if (kind === "day") s.dayWait = now + DAYAGAIN; else s.wait = now + AGAIN; }
    else if (what === "busy" || what === "have") { if (what === "busy" && !(await x.status("busy"))) return; s.brk = clock(); s.brkTold = 0; }
    else if (what === "on") { if (!(await x.status("1"))) return; s.brk = 0; }
    else if (what === "off") return x.status("0");
    save(); shown = banner(); x.changed();
  }
  const card = () => `<div class="card"><h2>Break reminders</h2><p>A reminder to stop after about 2 hours of driving without 15 minutes off, and after a 10-hour day. It waits until you're stopped with nobody on board. The office isn't told.</p>
    <label class="rauto"><input type="checkbox" id="restremind"${on() ? " checked" : ""}> <span><b>Remind me to take a break</b><br><small>On this device only.</small></span></label>
    ${x.working() ? `<p class="note">Driving since your last break: ${howLong(s.drive)}. Working today: ${howLong(s.worked)}.</p>` : ""}</div>`;
  const set = (yes) => { try { localStorage.setItem(KEY, yes ? "1" : "0"); } catch {} shown = banner(); x.changed(); };
  return { look, banner, card, tap, set, on, due: () => !s.brk && !!due() && quiet(clock()) };
}
