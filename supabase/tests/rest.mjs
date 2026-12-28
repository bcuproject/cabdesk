// Tiredness breaks (web/driver-rest.js), on a made-up clock and made-up drives: node supabase/tests/rest.mjs
// What the driver sees in the app itself is checked in power_cut.mjs ("a break reminder").
import assert from "node:assert/strict";
import { howLong, makeRest } from "../../web/driver-rest.js";
const MIN = 60000, HOUR = 60 * MIN;

function cab(kept = new Map(), t0 = 1.8e12) {
  const c = { now: t0, lat: 51.5, lng: -0.12, acc: 20, gps: true, on: true, busy: false, aboard: false, job: false, hold: false, pc: false, told: [], kept, fix: null };
  const start = () => { c.rest = makeRest({ clock: () => c.now, keep: { get: (k) => structuredClone(kept.get(k)) ?? null, set: (k, v) => kept.set(k, structuredClone(v)) }, working: () => c.on, fixes: () => [c.fix], aboard: () => c.aboard, onJob: () => c.job || c.aboard,
    busy: () => c.busy, hold: () => c.hold, fixed: () => c.pc, status: async (to) => { c.on = to !== "0"; c.busy = to === "busy"; return true; }, tell: (title, words, quiet) => c.told.push({ title, words, quiet, moving: c.speed > 0, at: c.now }), changed() {} }); };
  /** ms at a speed in metres a second, with a position every 10 seconds, never exactly right */
  c.go = (ms, speed = 0) => { c.speed = speed; for (const end = c.now + ms; c.now < end;) { c.now += 5000; c.lat += speed * 5 / 111195; if (c.gps && c.now % 10000 < 5000) c.fix = { lat: c.lat + Math.sin(c.now) * 0.00015, lng: c.lng, at: c.now, acc: c.acc }; c.rest.look(); } };
  /** London: 3 minutes on the move, a minute at the lights */
  c.town = (ms) => { for (const end = c.now + ms; c.now < end;) { c.go(3 * MIN, 6); c.go(MIN); } };
  c.shut = (ms, metres = 0) => { c.now += ms; c.fix = null; c.lat += metres / 111195; start(); };
  c.drive = () => (c.go(70000), kept.get("rest").drive / MIN);
  start(); return c;
}
const check = async (name, f) => { await f(); console.log(`ok  ${name}`); };
const near = (a, b, by, what) => assert(Math.abs(a - b) <= by, `${what}: ${a}, not about ${b}`);

await check("2 hours in town: told once, and only after stopping", () => {
  const c = cab(); c.town(118 * MIN); assert.equal(c.told.length, 0); c.town(20 * MIN); assert.equal(c.told.length, 0, "not at the lights, not on the move"); assert.equal(c.rest.banner(), "");
  c.go(3 * MIN); assert.equal(c.told.length, 1); assert(!c.told[0].moving); assert.match(c.told[0].words, /driven for about 2 hours \d+ minutes/); assert.match(c.rest.banner(), /Time to stop/);
  c.go(2 * MIN, 8); assert.equal(c.rest.banner(), "", "gone from the screen once moving"); c.go(5 * MIN); assert.equal(c.told.length, 1, "not said again so soon"); assert.match(c.rest.banner(), /Time to stop/);
});
await check("15 minutes stopped is a break, 10 isn't", () => {
  const c = cab(); c.town(100 * MIN); c.go(10 * MIN); near(c.drive(), 100, 6, "kept"); c.town(8 * MIN); c.go(16 * MIN); assert.equal(c.drive(), 0); c.town(90 * MIN); c.go(3 * MIN); assert.equal(c.told.length, 0);
});
await check("walking to a café isn't driving, and doesn't spoil the break", () => { const c = cab(); c.town(80 * MIN); c.go(3 * MIN, 1.4); c.go(14 * MIN); assert.equal(c.drive(), 0); });
await check("creeping up a rank isn't driving", () => { const c = cab(); for (let i = 0; i < 24; i++) { c.go(10 * MIN); c.go(10000, 1); } assert.equal(c.drive(), 0); });
await check("a rough position still counts the driving, and doesn't make any up", () => { const c = cab(); c.acc = 400; c.go(60 * MIN); assert.equal(c.drive(), 0); c.go(60 * MIN, 8); near(c.drive(), 60, 6, "driving"); });
await check("never with a passenger, a call or an offer: it waits", () => {
  const c = cab(); c.town(125 * MIN); c.aboard = true; c.go(10 * MIN); assert.equal(c.told.length, 0); c.town(5 * MIN); c.aboard = false; c.hold = true; c.go(MIN); assert.equal(c.told.length, 0); c.hold = false; c.go(15000); assert.equal(c.told.length, 1, "just after the drop-off");
});
await check("dropped off and straight to the next job: said once, with only an OK", () => {
  const c = cab(); c.aboard = true; c.town(125 * MIN); c.aboard = false; c.job = true; c.go(20000); assert.equal(c.told.length, 1); assert.match(c.rest.banner(), /after this job/); assert.doesNotMatch(c.rest.banner(), /BUSY/);
});
await check("driving off straight after the drop-off: not told on the move", () => { const c = cab(); c.aboard = true; c.town(125 * MIN); c.go(15000, 8); c.aboard = false; c.go(3 * MIN, 8); assert.equal(c.told.length, 0); });
await check("Not now: half an hour's peace", async () => {
  const c = cab(); c.town(124 * MIN); c.go(3 * MIN); await c.rest.tap("wait"); assert.equal(c.rest.banner(), ""); c.town(20 * MIN); c.go(4 * MIN); assert.equal(c.told.length, 1); c.town(12 * MIN); c.go(4 * MIN); assert.equal(c.told.length, 2);
});
await check("Take a break: BUSY, counts down, says when it's over, and never goes ON by itself", async () => {
  const c = cab(); c.town(124 * MIN); c.go(3 * MIN); await c.rest.tap("busy"); assert(c.busy); assert.match(c.rest.banner(), /15 minutes to go/); c.go(5 * MIN); assert.match(c.rest.banner(), /10 minutes to go/);
  c.go(11 * MIN); assert.equal(c.told.at(-1).title, "That's your 15 minutes"); assert(c.busy); await c.rest.tap("on"); assert(!c.busy); assert.equal(c.rest.banner(), ""); assert.equal(c.drive(), 0); assert.equal(c.told.length, 2);
});
await check("driving off during the break ends it, and the 2 hours stand", async () => { const c = cab(); c.town(124 * MIN); c.go(3 * MIN); await c.rest.tap("busy"); c.go(3 * MIN); c.go(12 * MIN, 8); c.go(3 * MIN); assert(c.drive() > 120); assert(!c.told.some((x) => x.title.startsWith("That's"))); });
await check("BUSY, maybe with a street passenger: no sound", () => { const c = cab(); c.busy = true; c.town(124 * MIN); c.go(3 * MIN); assert.equal(c.told[0].quiet, true); });
await check("a long day: at 10 hours ON, then not for 2 hours; a night off starts again", async () => {
  const c = cab(); c.pc = true; c.go(9.9 * HOUR); assert.equal(c.told.length, 0); c.go(0.2 * HOUR); assert.equal(c.told[0].title, "You've had a long day"); assert.match(c.rest.banner(), /Go to DND/); await c.rest.tap("wait"); c.go(1.8 * HOUR); assert.equal(c.told.length, 1); c.go(0.4 * HOUR); assert.equal(c.told.length, 2);
  await c.rest.tap("off"); assert(!c.on); c.go(7 * HOUR); c.on = true; c.go(MIN); assert(c.kept.get("rest").worked < 2 * MIN);
});
await check("a short time OFF doesn't start the day again", () => { const c = cab(); c.pc = true; c.go(5 * HOUR); c.on = false; c.go(HOUR); c.on = true; c.go(5.2 * HOUR); assert.equal(c.told.length, 1); });
await check("a flat battery: the driving is still counted", () => { const c = cab(); c.town(100 * MIN); c.shut(3 * MIN); c.town(24 * MIN); c.go(3 * MIN); assert.equal(c.told.length, 1); });
await check("closed while driving somewhere else, closed at a café, and closed overnight", () => {
  let c = cab(); c.town(60 * MIN); c.shut(20 * MIN, 4800); near(c.drive(), 80, 6, "both"); c = cab(); c.town(60 * MIN); c.shut(20 * MIN); assert.equal(c.drive(), 0);
  c = cab(); c.town(60 * MIN); c.shut(9 * HOUR, 9000); assert.equal(c.drive(), 0); assert(c.kept.get("rest").worked < 2 * MIN);
});
await check("no position: driving isn't guessed", () => { const c = cab(); c.gps = false; c.go(4 * HOUR, 8); c.go(5 * MIN); assert.equal(c.told.length, 0); });
await check("the words", () => { assert.equal(howLong(2 * HOUR), "2 hours"); assert.equal(howLong(61 * MIN), "1 hour 1 minute"); assert.equal(howLong(0), "0 minutes"); });
