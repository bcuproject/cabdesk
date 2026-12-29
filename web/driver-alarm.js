// A new job while the app is off the screen: two notes and "New job", again and again until it's answered or gone, they swipe the phone's alert away, or they
// come back to the app. It sounds from the page itself, as a call's ringing does: Android plays the alert of an app that has just made a sound quietly or not
// at all (Notification cooldown), so the alert that driver-sw.js puts up again every few seconds may only be heard once. If the page is asleep, that's all there is.
const EVERY = 4000, GAP = 3000, LONGEST = 90000;

/** x: { hidden(), busy() → a call, the radio or a voice that can be heard is going, sound(), talking() → something is being said, or waits to be, say(text) } */
export function makeAlarm(x) {
  const jobs = new Map(); let timer = null, at = 0;
  function stop() { clearInterval(timer); timer = null; jobs.clear(); }
  function turn() {
    if (!x.hidden()) return stop();   // they've seen it
    for (const [id, j] of jobs) if (Date.now() > j.end || !j.still()) jobs.delete(id);
    if (!jobs.size) return stop();
    if (x.busy() || Date.now() - at < GAP) return;
    at = Date.now(); x.sound();
    setTimeout(() => { if (jobs.size && x.hidden() && !x.busy() && !x.talking()) x.say(jobs.size > 1 ? `${jobs.size} new jobs` : "New job"); }, 800);   // after the notes
  }
  return {
    /** After it has been announced once. still(): it's there to answer. box: it's one of the inbox's, which share one alert */
    add(id, still, { longest = LONGEST, box = false } = {}) { if (!x.hidden()) return; if (!jobs.size) at = Date.now(); jobs.set(id, { still, box, end: Date.now() + longest }); timer ??= setInterval(turn, EVERY); },
    /** The phone's alert sounds again: a browser holds back the timers of a page that's off the screen, but not this */
    turn: () => { if (jobs.size) turn(); },
    /** The inbox's alert was swiped away, or its jobs have gone */
    hush() { for (const [id, j] of jobs) if (j.box) jobs.delete(id); if (!jobs.size) stop(); },
  };
}
