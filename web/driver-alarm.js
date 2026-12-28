// A new job while the app is off the screen: "New job", out loud, again and again until it's answered or gone, or they come back to the app. The Android
// app goes on running there. In a browser the page may be asleep, and then it's only the phone's own alert that keeps sounding (driver-sw.js).
const EVERY = 6000, LONGEST = 90000;

/** x: { hidden(), busy() → a call, the radio or a voice is going, sound(), say(text) } */
export function makeAlarm(x) {
  const jobs = new Map(); let timer = null;
  function stop() { clearInterval(timer); timer = null; jobs.clear(); }
  function turn() {
    if (!x.hidden()) return stop();   // they've seen it
    for (const [id, j] of jobs) if (Date.now() > j.end || !j.still()) jobs.delete(id);
    if (!jobs.size) return stop();
    if (x.busy()) return;
    x.sound(); x.say(jobs.size > 1 ? `${jobs.size} new jobs` : "New job");
  }
  /** After it has been announced once. still(): it's there to answer */
  return { add(id, still, longest = LONGEST) { if (!x.hidden()) return; jobs.set(id, { still, end: Date.now() + longest }); timer ??= setInterval(turn, EVERY); } };
}
