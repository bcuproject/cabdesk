// A passenger ringing the driver inside the driver app (078). The app hears about it at once on the driver's own secret
// channel, or at its next 20-second check if that's down. Rings only while this page is open; a closed browser gets the
// phone alert instead (job alerts on), and tapping that opens the ringing screen.
// The passenger of a General Dispatcher job rings the same way, from the tracking page (093): call.job is true and call.ref is the job's
// reference. The driver is on that job, so Busy doesn't matter, and only a tap answers it.
import { askMic, joinCall, mmss, pip, ring } from "./app-call.js";
const KEY = "cabdesk.ringAuto", AUTO_SECS = 4;

/** x: { box, sb, api, esc, toast, homes(), canTalk(), free() → the screen is the driver's and no other call is on, who(ref) → that job's passenger and pickup, if they may show, hush(yes), alert(title, body) } */
export function makeRing(x) {
  const C = { at: "idle", call: null, room: null, stop: null, poll: null, tick: null, since: 0, muted: false, play: null, due: 0 };   // at: idle, ringing, joining, talking
  const chans = new Map(), over = new Set();   // over: calls already dealt with on this device
  const auto = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };

  function draw() {
    // small once answered, so the map shows
    const b = x.box; b.hidden = C.at === "idle"; b.classList.toggle("talk", C.at === "talking" || C.at === "joining"); if (b.hidden) { b.innerHTML = ""; return; }
    const far = C.call.miles == null ? "" : Number(C.call.miles) < 0.2 ? "Very close to you" : `${C.call.miles} mile${Number(C.call.miles) === 1 ? "" : "s"} away`;
    const left = Math.max(0, Math.ceil((C.due - Date.now()) / 1000)), j = C.call.job ? x.who(C.call.ref) : null;
    const head = C.call.job ? j?.name || "Your passenger" : "Passenger", about = !C.call.job ? far : [C.call.ref && `Job ${C.call.ref}`, C.at === "ringing" && j?.pickup].filter(Boolean).join(" · ");
    b.innerHTML = `<div class="in"><small>${x.esc(C.call.firm)}</small><h1>${x.esc(head)}${C.at === "ringing" ? (C.call.job ? " is calling" : " calling") : ""}</h1><p>${x.esc(about)}</p>
      <p class="st" id="rgst" role="status">${C.at === "ringing" ? (C.due ? `Answering in ${left}…` : C.call.job ? "They're ringing from the tracking page. They don't see your number." : "Agree the ride and the price with them") : C.at === "joining" ? "Connecting…" : `Talking · ${mmss((Date.now() - C.since) / 1000)}`}</p>
      ${C.play ? `<button class="rg play" id="rgplay">Tap to hear them</button>` : ""}
      <div class="rgb">${C.at === "ringing" ? `<button class="rg no" id="rgno">Decline</button><button class="rg yes" id="rgyes">Answer</button>`
        : `<button class="rg mute" id="rgmute" aria-pressed="${C.muted}">${C.muted ? "Unmute" : "Mute"}</button><button class="rg no" id="rgend">Hang up</button>`}</div></div>`;
    const on = (id, f) => { const e = b.querySelector(id); if (e) e.onclick = f; };
    on("#rgno", decline); on("#rgyes", answer); on("#rgend", () => C.room ? C.room.leave() : finish(""));
    on("#rgmute", () => { C.muted = !C.muted; C.room?.mute(C.muted); draw(); });
    on("#rgplay", () => { C.play?.(); C.play = null; draw(); });
  }
  function quiet() { C.stop?.(); C.stop = null; clearInterval(C.poll); C.poll = null; C.due = 0; }
  function idle(msg, bad) { quiet(); clearInterval(C.tick); if (C.call) over.add(C.call.id); Object.assign(C, { at: "idle", call: null, room: null, muted: false, play: null }); x.hush(false); draw(); if (msg) x.toast(msg, bad); }
  function finish(why) {   // an answered call has ended, from either side
    const id = C.call?.id; if (!id) return;
    x.api("ring_reply", { id, do: "end" }).catch(() => {});
    idle(why || "Call ended", !!why);
  }
  function decline() { const id = C.call.id; idle(); x.api("ring_reply", { id, do: "decline" }).catch(() => {}); }

  async function answer() {
    if (C.at !== "ringing") return;
    const id = C.call.id; quiet(); C.at = "joining"; x.hush(true); draw();
    try {
      await askMic();
      const r = await x.api("ring_reply", { id, do: "answer" });
      if (C.call?.id !== id) { if (r.status === "answered") x.api("ring_reply", { id, do: "end" }).catch(() => {}); return; }   // hung up while it was connecting
      if (r.status !== "answered") return idle(r.status === "taken" ? "Answered on your other device" : "They've rung off");
      const room = await joinCall(r.voice, { over: (why) => { if (C.call?.id === id) finish(why); },
        live: () => { if (C.call?.id !== id) return; C.at = "talking"; C.since = Date.now(); pip(); draw(); clearInterval(C.tick); C.tick = setInterval(() => { const s = x.box.querySelector("#rgst"); if (s) s.textContent = `Talking · ${mmss((Date.now() - C.since) / 1000)}`; }, 1000); },
        blocked: (play) => { C.play = play; draw(); } });
      if (C.call?.id !== id) return room.leave();
      C.room = room; if (C.muted) room.mute(true);
    } catch (e) {
      if (C.call?.id !== id) return;
      x.api("ring_reply", { id, do: "decline" }).then((r) => r.status === "answered" && x.api("ring_reply", { id, do: "end" })).catch(() => {});
      idle(e.message || "Couldn't connect the call.", true);
    }
  }

  function start(call) {
    if (C.at !== "idle" || over.has(call.id)) return;
    if (!(call.job ? x.free() : x.canTalk())) { over.add(call.id); x.api("ring_reply", { id: call.id, do: "decline" }).catch(() => {}); return; }   // a passenger is using the screen
    C.call = call; C.at = "ringing"; C.stop = ring(true); x.hush(true);
    x.alert(call.job ? "Your passenger is calling" : "Passenger calling", "Open TaxiDesk to answer");
    if (auto() && !call.job) C.due = Date.now() + AUTO_SECS * 1000;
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
  async function look() { if (C.at === "idle") { const r = await x.api("ring").catch(() => null); if (r?.ring) start(r.ring); } }

  /** After every home check: listen on the driver's channels, and show a call that's already ringing. */
  function home() {
    const hs = x.homes().map((h) => h.callacab).filter((c) => c?.on && c.agreed && c.calls), want = new Set(hs.map((c) => c.topic).filter(Boolean));
    for (const [t, ch] of chans) if (!want.has(t)) { x.sb.removeChannel(ch); chans.delete(t); }
    for (const t of want) if (!chans.has(t)) chans.set(t, x.sb.channel(`ring-${t}`).on("broadcast", { event: "look" }, look).subscribe());
    const r = hs.map((c) => c.ring).find(Boolean) ?? x.homes().map((h) => h.dispatch?.ring).find(Boolean); if (r) start(r);
  }
  async function setAuto(yes) { if (yes) await askMic(); try { localStorage.setItem(KEY, yes ? "1" : "0"); } catch {} }
  return { home, look, auto, setAuto, busy: () => C.at !== "idle" };
}
