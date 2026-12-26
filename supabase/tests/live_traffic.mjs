// The route in the live traffic, or from the free route server when there's no traffic to be had (web/driver-road.js).
// node supabase/tests/live_traffic.mjs
import assert from "node:assert/strict";
import { mock } from "node:test";
import { delayAhead, differs, jamShapes, makeRoad } from "../../web/driver-road.js";
mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 });
const A = [-0.1, 51.5], B = [-0.12, 51.52], FREE = { duration: 300, distance: 2000 }, LIVE = { duration: 600, distance: 2100, delay: 200 };
let answer, asked = [], free = [];
globalThis.fetch = async (u) => { free.push(u); return { json: async () => ({ routes: [FREE] }) }; };
const fresh = () => { asked = []; free = []; return makeRoad(async (action, body) => { asked.push([action, body]); return answer(); }); };

answer = () => ({ route: LIVE }); let road = fresh();
assert.deepEqual(await road.find([A, B], { turns: true, heading: 90 }), { ...LIVE, live: true });
assert.deepEqual([asked, free], [[["route", { points: [A, B], turns: true, heading: 90 }]], []]); console.log("ok  the live route is used, and the free one isn't asked");

answer = () => ({ route: null }); road = fresh();
assert.deepEqual(await road.find([A, B]), FREE); assert.equal(await road.live([A, B]), null); assert.equal(asked.length, 1);
mock.timers.tick(11 * 60000); await road.find([A, B]); assert.equal(asked.length, 2); console.log("ok  no live traffic: the free route, and the server is left alone for 10 minutes");

answer = () => { throw new Error("no signal"); }; road = fresh(); assert.deepEqual(await road.find([A, B]), FREE); await road.find([A, B]); assert.equal(asked.length, 2); console.log("ok  a fault: the free route, and it's tried again next time");
answer = () => ({}); road = fresh(); assert.deepEqual(await road.find([A, B]), FREE); console.log("ok  a server without this yet: the free route");
answer = () => new Promise(() => {}); road = fresh(); const slow = road.find([A, B]); for (let i = 0; i < 9; i++) await null; mock.timers.tick(6000); assert.deepEqual(await slow, FREE); console.log("ok  a slow server doesn't hold the driver up");

const line = [0, 1, 2, 3, 4].map((n) => [-0.1, 51.5 + n / 100]), jams = [{ from: 1, to: 2, secs: 120, bad: true }, { from: 3, to: 4, secs: 60, bad: false }];
assert.deepEqual(jamShapes(line, jams).features.map((f) => [f.properties.bad, f.geometry.coordinates]), [[1, line.slice(1, 3)], [0, line.slice(3, 5)]]);
assert.deepEqual([0, 2, 4].map((at) => delayAhead(jams, at)), [180, 60, 0]); console.log("ok  the hold-ups still ahead");
assert.equal(differs(line, line.slice(1)), false); assert.equal(differs(line, [...line.slice(0, 3), [-0.11, 51.53], line[4]]), true); console.log("ok  a different way is noticed, and the rest of the same way isn't");
