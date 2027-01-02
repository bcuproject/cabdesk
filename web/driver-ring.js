// A passenger ringing the driver inside the driver app (078). The app hears about it at once on the driver's own secret
// channel, or at its next 20-second check if that's down. Rings only while this page is open; a closed browser gets the
// phone alert instead (job alerts on), and tapping that opens the ringing screen.
// The passenger of a General Dispatcher job rings the same way, from the tracking page (093): call.job is true and call.ref is the job's
// reference. The driver is on that job, so Busy doesn't matter, and only the driver answers it: a tap, or saying so (driver-ears.js).
// And the driver rings that passenger back from the job's card, on the same tracking page (094): call.out is true. If the page isn't open,
// Sweet Spot rings their WhatsApp instead and answers for them, which looks just the same from here.
// Live translation (111), when the server offers it for this driver: call-translate.js. The passenger can switch it on too, and then the driver is told out loud and needn't touch anything.
import { askMic, joinCall, minutes, mmss, pip, player, ring } from "./app-call.js";
import { makeTranslate, TONGUES, tongue } from "./call-translate.js";
import { LANGUAGES } from "./languages.js";
const KEY = "cabdesk.ringAuto", AUTO_SECS = 4;
const RINGS = 50000, OPENS = 15000;   // a call rings for 45 seconds. A page that's open looks every 5, so by now it would be ringing

/** x: { box, sb, api, esc, toast, homes(), canTalk(), free() → the screen is the driver's and no other call is on, who(ref) → that job's passenger and pickup, if they may show, or asks: what they're ringing about, when it isn't the driver's job yet, hush(yes), say(text, lang) → out loud, speaks() → the driver's own language, ears (driver-ears.js), alert(title, body) } */
export function makeRing(x) {
  const C = { at: "idle", call: null, room: null, stop: null, poll: null, tick: null, since: 0, muted: false, play: null, due: 0, why: "", again: null, tr: null };   // at: idle, ringing, joining, talking. When the driver rings: calling, and sorry (why: what went wrong)
  const chans = new Map(), over = new Set();   // over: calls already dealt with on this device
  let want = null;   // { id, until }: they tapped Answer on the Android app's alarm for this call
  const auto = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };

  function draw() {
    // small once answered, so the map shows
    const b = x.box; b.hidden = C.at === "idle"; b.classList.toggle("talk", C.at === "talking" || C.at === "joining"); if (b.hidden) { b.innerHTML = ""; return; }
    const c = C.call, far = c.miles == null ? "" : `Customer about ${minutes(null, Number(c.miles) * 1.609344)} away`;
    const left = Math.max(0, Math.ceil((C.due - Date.now()) / 1000)), j = c.job ? x.who(c.ref) : null, ringing = C.at === "ringing";
    const head = c.job ? j?.name || (j?.asks ? "A passenger" : "Your passenger") : "Passenger", about = !c.job ? far : [j?.asks ?? (ringing && "Existing customer"), c.ref && `Job ${c.ref}`, ringing && j?.pickup].filter(Boolean).join(" · ");
    const st = ringing ? (C.due ? `Answering in ${left}…` : c.job ? "They're ringing from the tracking page. They don't see your number." : "Agree the ride and the price with them")
      : C.at === "sorry" ? C.why : C.at === "calling" ? (c.seen ? "Ringing their phone…" : "Calling…") : C.at === "joining" ? "Connecting…" : `Talking · ${mmss((Date.now() - C.since) / 1000)}`;
    const hangUp = `<button class="rg no" id="rgend">Hang up</button>`;
    b.innerHTML = `<div class="in"><small>${x.esc(c.firm ?? "")}</small><h1>${x.esc(head)}${ringing ? (c.job ? " is calling" : " calling") : ""}</h1><p>${x.esc(about)}</p>
      <p class="st" id="rgst" role="status">${x.esc(st)}</p>${ringing && !C.due && x.ears.on() ? `<p class="ear" data-ear>${x.esc(x.ears.hint())}</p>` : ""}
      ${C.play ? `<button class="rg play" id="rgplay">Tap to hear them</button>` : ""}${C.at === "talking" && C.tr ? translating(C.tr.state()) : ""}
      <div class="rgb">${ringing ? `<button class="rg no" id="rgno">Decline</button><button class="rg yes" id="rgyes">Answer</button>`
        : C.at === "sorry" ? `<button class="rg mute" id="rgshut">Close</button><button class="rg yes" id="rgagain">Try again</button>` : C.at === "calling" ? hangUp
        : `<button class="rg mute" id="rgmute" aria-pressed="${C.muted}">${C.muted ? "Unmute" : "Mute"}</button>${hangUp}`}</div></div>`;
    const on = (id, f) => { const e = b.querySelector(id); if (e) e.onclick = f; };
    on("#rgno", decline); on("#rgyes", answer); on("#rgend", () => C.room ? C.room.leave() : finish(""));
    on("#rgshut", () => idle()); on("#rgagain", () => { const again = C.again; idle(); callOut(again); });
    on("#rgmute", () => { C.muted = !C.muted; C.room?.mute(C.muted); draw(); });
    on("#rgtr", () => { const t = C.tr; if (t) t.state().at === "off" ? t.on() : t.off(); });
    on("#rgplay", () => { C.play?.(); C.play = null; draw(); });
  }
  // ---------- live translation ----------
  const tname = (l) => (l === "en" ? "English" : LANGUAGES[l] ?? TONGUES[l]?.[0] ?? l);
  const WHY = { old: "The passenger's phone can't translate this call.", failed: "Translation stopped working. You're still on the call.", them: "The passenger switched translation off." };
  function translating(s) {
    const words = s.at === "off" ? WHY[s.why] ?? "" : s.at === "on" ? `Translating ${tname(s.theirs)}. Say a sentence, then wait.` : s.at === "same" ? `You're both set to ${tname(s.mine)}. The passenger can choose their language on their phone.` : "Starting translation…";
    return `${words ? `<p class="trs" role="status">${x.esc(words)}</p>` : ""}<button class="rg mute" id="rgtr" style="width:100%;margin-top:10px">${s.at === "off" ? "🌐 Translate" : "Stop translating"}</button>`;
  }
  /** They may be driving, so what matters is said out loud, once each time it changes */
  function translate(room, langs) {
    if (!langs?.length || !room.room) return;
    let was = "off"; const c = C.call, lang = tongue(x.speaks(), langs), own = player();
    C.tr = makeTranslate({ room: room.room, langs, lang, voice: room.voice, player: own, ask: async (to) => (await x.api("call_translate", { id: c.id, to })).pass,
      changed: (s) => {
        if (C.call !== c) return; draw();
        if (s.at === "on" && was !== "on") { was = "on"; x.say(TONGUES[lang][1], lang === "en" ? "en-GB" : lang); }
        else if (s.at === "off") { if (s.why || was === "on") x.say(WHY[s.why] ?? "Translation is off.", "en-GB"); was = "off"; }
      } });
  }

  function quiet() { C.stop?.(); C.stop = null; clearInterval(C.poll); C.poll = null; C.due = 0; }
  function idle(msg, bad) { quiet(); C.tr?.close(); C.tr = null; clearInterval(C.tick); if (C.call) over.add(C.call.id); Object.assign(C, { at: "idle", call: null, room: null, muted: false, play: null, again: null }); x.hush(false); draw(); if (msg) x.toast(msg, bad); }
  function finish(why) {   // an answered call has ended, from either side
    const c = C.call; if (!c) return;
    end(c);
    idle(why || "Call ended", !!why);
  }
  const end = (c) => c.id && x.api(c.out ? "pax_ring" : "ring_reply", { id: c.id, do: "end" }).catch(() => {});
  /** With no signal it's sent again, or the passenger would go on hearing it ring */
  const reply = async (id, what, tries = 3) => { try { return await x.api("ring_reply", { id, do: what }); } catch (e) { if (tries < 2 || (e.status && e.status < 500)) throw e; await new Promise((ok) => setTimeout(ok, 1500)); return reply(id, what, tries - 1); } };
  function decline() { if (C.at !== "ringing") return; const id = C.call.id; idle(); reply(id, "decline").catch(() => {}); }

  /** The voice, once it's answered. */
  async function join(voice) {
    const c = C.call, still = () => C.call === c;
    const room = await joinCall(voice, { over: (why) => { if (still()) finish(why); },
      live: () => { if (!still()) return; C.at = "talking"; C.since = Date.now(); pip(); draw(); clearInterval(C.tick); C.tick = setInterval(() => { const s = x.box.querySelector("#rgst"); if (s) s.textContent = `Talking · ${mmss((Date.now() - C.since) / 1000)}`; }, 1000); },
      silent: () => { if (still() && !C.muted) x.toast("They can't hear you: this device's microphone is silent. Check that it's switched on and is the right one.", true); },
      blocked: (play) => { C.play = play; draw(); } });
    if (!still()) return room.leave();
    C.room = room; if (C.muted) room.mute(true);
    translate(room, voice.translate); if (C.tr) draw();
  }

  /** Rings the passenger of a job on their tracking page. line: CabDesk's id for the job's line. tell(call): has General Dispatcher ring the page. message(): the page isn't open, so has it message them instead → the words for the driver. */
  async function callOut(job) {
    if (C.at !== "idle" || !x.free()) return;
    const c = C.call = { out: true, job: true, ref: job.ref, seen: false }, still = () => C.call === c;
    const sorry = (why) => { if (!still()) return; end(c); quiet(); Object.assign(C, { at: "sorry", why, again: job }); x.hush(false); draw(); setTimeout(() => { if (still()) idle(); }, 30000); };
    C.at = "calling"; x.hush(true); draw();
    try {
      await askMic(); if (!still()) return;   // first, so their page doesn't ring for a call that can't be made
      const { call } = await x.api("pax_ring", { id: job.line, do: "start" }); c.id = call;
      if (!still()) return void end(c);
      const told = await job.tell(call); if (!still()) return;   // alerted: their phone was told as well, so give them time to open the page
      C.stop = ring(false);
      const from = Date.now(); let r = null;
      while (Date.now() - from < RINGS) {
        await new Promise((ok) => setTimeout(ok, 1500)); if (!still()) return;
        r = await x.api("pax_ring", { id: call, pass: true }).catch(() => null); if (!still()) return;
        if (r && r.status !== "ringing") break;
        if (r?.seen && !c.seen) { c.seen = true; draw(); }
        if (r && !r.seen && !told?.alerted && Date.now() - from > OPENS) return sorry(await job.message());
      }
      quiet();
      if (r?.status !== "answered") return sorry(r?.status === "declined" ? "They can't talk right now." : !r ? "No signal, so the call didn't connect." : "They didn't answer.");
      C.at = "joining"; draw(); await join(r.voice);
    } catch (e) { sorry(e.message || "Couldn't make the call. Try again."); }
  }

  async function answer() {
    if (C.at !== "ringing") return;
    const id = C.call.id; quiet(); C.at = "joining"; x.hush(true); draw();
    try {
      await x.ears.free(); await askMic();
      let again = false; const r = await x.api("ring_reply", { id, do: "answer" }).catch(async (e) => { if (e.status) throw e; again = true; await new Promise((ok) => setTimeout(ok, 700)); if (C.call?.id !== id) throw e; return x.api("ring_reply", { id, do: "answer" }); });
      if (again && r.status === "taken") throw new Error("Couldn't connect the call.");   // the first one did get there, but its pass for the voice was lost
      if (C.call?.id !== id) { if (r.status === "answered") x.api("ring_reply", { id, do: "end" }).catch(() => {}); return; }   // hung up while it was connecting
      if (r.status !== "answered") { const why = r.status === "taken" ? "Answered on your other device" : "They've rung off"; x.ears.report(why); return idle(why); }
      await join(r.voice);
    } catch (e) {
      if (C.call?.id !== id) return;
      reply(id, "decline").then((r) => r.status === "answered" && reply(id, "end")).catch(() => {});
      idle(e.message || "Couldn't connect the call.", true); x.ears.report(e.message || "Couldn't connect the call.");
    }
  }

  function start(call) {
    if (over.has(call.id)) return;
    if (C.at === "sorry") idle();   // they're ringing back
    if (C.at !== "idle") return;
    if (!(call.job ? x.free() : x.canTalk())) { over.add(call.id); x.api("ring_reply", { id: call.id, do: "decline" }).catch(() => {}); return; }   // a passenger is using the screen
    C.call = call; C.at = "ringing"; x.hush(true);
    if (want?.id === call.id && want.until > Date.now()) { want = null; return void answer(); }
    if (auto() && !call.job) C.due = Date.now() + AUTO_SECS * 1000;
    C.stop = !C.due && x.ears.on() ? x.ears.start({ words: call.job ? "Your passenger is calling." : "Passenger calling.", yes: answer, no: () => { decline(); x.ears.report("Rejected."); } }) : ring(true);
    x.alert(call.job ? "Your passenger is calling" : "Passenger calling", "Open TaxiDesk to answer");
    let n = 0; const until = Date.now() + call.left * 1000;
    C.poll = setInterval(async () => {
      if (C.due) { if (Date.now() >= C.due) return void (x.canTalk() ? answer() : decline()); const s = x.box.querySelector("#rgst"); if (s) s.textContent = `Answering in ${Math.ceil((C.due - Date.now()) / 1000)}…`; }
      if (Date.now() > until) return idle("Missed a passenger's call");
      if (++n % 3) return;   // every 3 seconds: have they rung off, or did another device answer?
      const r = await x.api("ring").catch(() => null);
      if (r && C.at === "ringing" && C.call?.id === call.id && r.ring?.id !== call.id) idle("They've rung off");
    }, 1000);
    draw();
  }
  async function look() { if (["idle", "sorry"].includes(C.at)) { const r = await x.api("ring").catch(() => null); if (r?.ring) start(r.ring); } }

  /** After every home check: listen on the driver's channels, and show a call that's already ringing. */
  function home() {
    const hs = x.homes().map((h) => h.callacab).filter((c) => c?.on && c.agreed && c.calls), want = new Set(hs.map((c) => c.topic).filter(Boolean));
    for (const [t, ch] of chans) if (!want.has(t)) { x.sb.removeChannel(ch); chans.delete(t); }
    for (const t of want) if (!chans.has(t)) chans.set(t, x.sb.channel(`ring-${t}`).on("broadcast", { event: "look" }, look).subscribe());
    const r = hs.map((c) => c.ring).find(Boolean) ?? x.homes().map((h) => h.dispatch?.ring).find(Boolean); if (r) start(r);
  }
  /** Answer it now, or as soon as this page has it */
  function answerIt(id) { if (C.at === "ringing" && C.call.id === id) return void answer(); want = { id, until: Date.now() + 45000 }; look(); }
  async function setAuto(yes) { if (yes) await askMic(); try { localStorage.setItem(KEY, yes ? "1" : "0"); } catch {} }
  return { home, look, answerIt, callOut, auto, setAuto, busy: () => C.at !== "idle" };
}
