// The sat-nav's voice (web/driver-voice.js): one direction at a time, never a stale one, and never over a call or a message.
// node supabase/tests/nav_voice.mjs
import { mock } from "node:test";
import { makeDirections, navVoice, ownVoice, rankVoices } from "../../web/driver-voice.js";
mock.timers.enable({ apis: ["setTimeout", "Date"] });
let bad = 0;
const ok = (what, yes, got = "") => { console.log(yes ? "ok " : "BAD", what, got); if (!yes) bad++; };
/** A pretend voice: 3 seconds for anything, and a log of what was said and what was cut off */
function desk() {
  const d = { said: [], cut: [], busy: false, other: false }; let stop = null;
  d.say = (text) => new Promise((done) => { stop?.(); d.said.push(text);
    const end = (how) => { if (stop !== me) return; stop = null; clearTimeout(t); if (how) d.cut.push(text); done(how); }, me = () => end("cut"), t = setTimeout(end, 3000); stop = me; });
  d.v = makeDirections({ say: d.say, hush: () => stop?.(), busy: () => d.busy, speaking: () => d.other || !!stop });
  return d;
}
const wait = async (ms) => { for (let i = 0; i < ms; i += 50) { mock.timers.tick(50); for (let k = 0; k < 6; k++) await null; } };
let d = desk();
d.v.turn("a", () => "A"); await wait(500); d.v.turn("b", () => "B"); await wait(2000);
ok("the second direction waits for the first", d.said.join() === "A", d.said); await wait(2000);
ok("then it's said, and nothing was cut off", d.said.join() === "A,B" && !d.cut.length, d.said);
d = desk(); let far = 200;
d.v.turn("a", () => "A"); d.v.turn("b", () => (far ? `B ${far}` : null)); far = 120; await wait(4000);
ok("a direction that waited says the distance now", d.said.join() === "A,B 120", d.said);
d = desk(); far = 50;
d.v.turn("a", () => "A"); d.v.turn("b", () => (far ? "B" : null)); far = 0; await wait(8000);
ok("one that's too late isn't said", d.said.join() === "A", d.said);
d = desk();
d.v.turn("a", () => "A"); d.v.turn("b", () => "B"); d.v.turn("c", () => "C"); await wait(8000);
ok("only the newest waits", d.said.join() === "A,C", d.said);
d = desk();
d.v.turn("a", () => "A"); await wait(4000); d.v.turn("a", () => "A"); await wait(1000);
ok("a new route doesn't repeat the turn just said", d.said.join() === "A", d.said); await wait(15000);
d.v.turn("a", () => "A"); await wait(1000); ok("the same turn is said again later", d.said.join() === "A,A", d.said);
d = desk(); d.busy = true;
d.v.turn("a", () => "A"); await wait(2000); ok("quiet during a call", !d.said.length, d.said);
d.busy = false; await wait(500); ok("said after it, if it's still right", d.said.join() === "A", d.said);
d.busy = true; d.v.check(); await wait(2000); ok("a call cuts a direction off", d.cut.join() === "A", d.cut);
d.busy = false; await wait(5000); ok("and it's said once more", d.said.join() === "A,A", d.said);
d = desk();
d.v.note("train"); await wait(500); d.v.turn("a", () => "A"); await wait(9000);
ok("a direction goes before a train alert, which follows", d.said.join() === "train,A,train", d.said);
d = desk();
d.v.turn("a", () => "A"); d.v.turn("b", () => "B"); d.v.clear(); await wait(8000); ok("End stops everything", d.said.join() === "A" && !d.v.busy() && !d.v.waiting(), d.said);
const V = (name, lang, localService) => ({ name, lang, localService });
const edge = [V("Microsoft David - English (United States)", "en-US", true), V("Microsoft Hazel - English (United Kingdom)", "en-GB", true), V("Microsoft Maisie Online (Natural)", "en-GB", false), V("Microsoft Sonia Online (Natural)", "en-GB", false)];
ok("directions use the natural voice, not the child's", navVoice(edge) === edge[3]);
ok("or the one the driver picked", navVoice(edge, edge[1].name) === edge[1]);
ok("or the best, if their pick has gone", navVoice(edge, "Gone") === edge[3]);
ok("Chrome: Google's British voice", navVoice([edge[1], V("Google US English", "en-US", false), V("Google UK English Female", "en-GB", false)]).name === "Google UK English Female");
ok("only English voices are offered", rankVoices([...edge, V("Google français", "fr-FR", false)]).length === 4);
ok("everything else uses the device's own voice", ownVoice(edge, "en-GB") === edge[1]);
ok("Android's en_GB counts too", ownVoice([edge[0], V("x", "en_GB", true)], "en-GB").name === "x");
ok("another English if there's no British one", ownVoice(edge.slice(0, 1), "en-GB") === edge[0]);
ok("no voices yet", navVoice([]) === null && ownVoice([], "en-GB") === null);
process.exit(bad ? 1 : 0);
