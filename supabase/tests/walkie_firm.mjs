// A driver of two firms that both use the walkie-talkie (084): the message goes to the firm just heard, settled as the button goes
// down. Runs the real web/walkie.js with a stand-in page, microphone and speaker. Needs only Node 22.7 or newer:
//   node supabase/tests/walkie_firm.mjs
import assert from "node:assert/strict";

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const element = () => { const on = {}; return { on, classList: { toggle() {} }, hidden: false, disabled: false, textContent: "", addEventListener: (k, f) => { (on[k] ??= []).push(f); }, fire: (k) => on[k]?.forEach((f) => f({ preventDefault() {}, pointerId: 1 })) }; };
const parts = { "#wkst": element(), "#wkb": Object.assign(element(), { querySelector: () => element() }) }, box = Object.assign(element(), { querySelector: (s) => parts[s] });
let speaker;
globalThis.addEventListener = () => {};
globalThis.document = { body: element() };
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.Audio = class { constructor() { speaker = this; } setAttribute() {} pause() {} play() { return Promise.resolve(); } };
globalThis.MediaRecorder = class { static isTypeSupported = () => true; state = "inactive"; mimeType = "audio/mp4"; start() { this.state = "recording"; } stop() { this.state = "inactive"; this.ondataavailable({ data: new Blob(["sound"]) }); this.onstop(); } };
globalThis.FileReader = class { async readAsDataURL(b) { this.result = `data:;base64,${Buffer.from(await b.arrayBuffer()).toString("base64")}`; this.onload(); } };
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } } });

const { makeWalkie } = await import("../../web/walkie.js");
const firm = (id) => ({ company: `Firm ${id}`, walkie: { on: true, firm: id, topic: id, desk: true, waiting: false } }), A = firm("A"), B = firm("B");
let screen = "A", inbox = [], n = 0; const sent = [];
const channel = { on: () => channel, subscribe: () => channel };
const walkie = makeWalkie({ box, sb: { channel: () => channel, removeChannel() {} }, esc: String, toast: (m) => assert.fail(m), homes: () => [A, B], firm: () => screen, free: () => true, wait: () => false, hold() {}, alert() {}, changed() {},
  api: async (a, b) => { if (a === "walkie_say") sent.push(b.to); if (a === "walkie_get") { const clips = inbox; inbox = []; return { clips }; } return { ok: true }; } });
const button = parts["#wkb"], says = () => parts["#wkst"].textContent;
const hears = async (id) => { inbox = [{ id: ++n, firm: id, mime: "audio/mp4", secs: 1, audio: "QUJD" }]; B.walkie.waiting = true; walkie.home(); B.walkie.waiting = false; await wait(30); assert.equal(says(), `🔊 Firm ${id}`); };
const talk = async (during) => { button.fire("pointerdown"); await wait(300); during?.(); walkie.home(); await wait(350); button.fire("pointerup"); await wait(350); return sent.at(-1); };

walkie.home();
assert.equal(await talk(), "A", "nobody heard yet: the firm on screen");
await hears("B"); speaker.onended();
assert.equal(says(), "Firm B", "the button says who it will answer");
assert.equal(await talk(), "B", "the firm just heard, though A is on screen");
assert.equal(await talk(() => { assert.equal(says(), "Talking to Firm B"); screen = "B"; }), "B", "the screen changes firm while they talk");
screen = "A"; await hears("A"); speaker.onended();
assert.equal(await talk(() => { screen = "B"; }), "A", "and the other way round");
assert.equal(await talk(), "B", "the driver has changed firm since: the one on screen");
screen = "A"; await hears("B");
assert.equal(await talk(), "B", "answering while it still plays");
speaker.onended?.();
const real = Date.now; Date.now = () => real() + 3 * 60000;
assert.equal(await talk(), "A", "three minutes later: the firm on screen again");
assert.equal(sent.length, 7);
console.log("walkie-talkie, two firms: all passed"); process.exit(0);
