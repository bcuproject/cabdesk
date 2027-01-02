// A passenger's call from General Dispatcher ringing in the driver app (081), and the job that comes with it.
// CabDesk only hands the app a secret "line" for the call. With it the app talks straight to General Dispatcher: is it still
// ringing, answer, hang up, move the job on. The sound goes straight between this device and their phone server (WebRTC, no
// LiveKit). Answering takes the job, so nothing here ever answers by itself: only the driver does, with a tap on Answer,
// here or on the phone's alert (driver-sw.js), or by saying so (driver-ears.js).
// A driver with a job can be rung for the next one (085): a follow-on job. So there can be a line for each job and one that rings,
// but only ever one call. The line, the passenger's name, where they are and the notes stay in this page's memory: never saved, never logged, never sent to CabDesk.
// Someone who rang from the WhatsApp map ("hail") brings no job by itself. After talking, the driver accepts the trip or rejects it: on the call, or on a
// card (driver-where.js) for up to 10 minutes after it. Until then the line stays, so they're Busy. Accepted, the job comes on the same line.
// A passenger who called from their own page (General Dispatcher's passenger app: call.by_page) has no phone server between them and this device. Answering
// takes the job straight away, without sound, and then this app rings their page (x.call, 094), which is waiting for it and picks up by itself.
// If they ring again while the driver has their trip, call.back says which trip (GD's 196): there's nothing to accept, and the trip's own line goes on.
// A step that didn't get through is kept (x.taps, driver-keep.js: CabDesk's id for the line, and the step) and sent when there's signal.
import { sure } from "./driver-leave.js";
import { address } from "./driver-address.js";
import { askMic, minutes, mmss, pip, ring } from "./app-call.js";
import { flightWords } from "./driver-flight.js";
import { helpWords } from "./driver-help.js";
import { lateWords } from "./driver-late.js";
import { LANGUAGES } from "./languages.js";
import { jobBox, jobGo, jobTile, people } from "./driver-jobs.js";

export const GD = "https://ylvvifxxhmabmxsvpsea.supabase.co/functions/v1/driver-line";   // fixed: never taken from a request
const EVERY = { ringing: 1000, asking: 1000, joining: 400, talking: 2000, job: 20000 };
const LIVE = ["allocated", "arrived", "on_board"], NEXT = { allocated: ["arrived", "Arrived"], on_way: ["arrived", "Arrived"], arrived: ["on_board", "Passenger on board"], on_board: ["done", "Job done"] };
// A passenger who booked on WhatsApp gets the link to follow the cab when the driver taps "On my way", not before: they may be finishing another trip.
// General Dispatcher's 248 sends job.on_way for those jobs: false until it's tapped. The job stays allocated. Without it there's no such step.
const ON_WAY = ["on_way", "On my way"], NUDGE = [2 * 60000, 6 * 60000];   // NUDGE: how long after a job became the one they're on they're reminded to tap it
const stepOf = (j) => j.status === "allocated" && j.on_way === true ? "on_way" : j.status;
const nextOf = (j, tapped) => (tapped ?? j.status) === "allocated" && j.on_way === false ? ON_WAY : NEXT[tapped ?? stepOf(j)];
const NAME = Object.fromEntries([ON_WAY, ...Object.values(NEXT)]);
const RANK = { allocated: 0, on_way: 1, arrived: 2, on_board: 3, done: 4 };
const TITLE = { allocated: "Go to the pickup", on_way: "On the way to the pickup", arrived: "At the pickup", on_board: "Passenger on board" };
const MINE = "cabdesk.lineCall";   // which call this device answered (CabDesk's id for it, not the line), to tidy up after a reload

const NOBODY = 8000;   // answered, with a signal, and still nothing from the phone server: it normally takes 1 or 2 seconds
const SOON = 45 * 60000;   // a job for later leaves them free until this long before pickup
const PAYS = 5 * 60000;    // how long after a job is done a payment still counts as its fare
const LIVELY = { on_board: 0, arrived: 1, allocated: 2 };
const FOLLOW = "Follow-on job. A passenger is calling. If you answer, it's yours to do next.";   // out loud: a passenger may be listening, so nothing about who or where

/** Asks General Dispatcher about one line. Refused, or no reply: an error with its status (0 for none), in words for the driver. */
export async function gdAsk(send, line, action, extra = {}) {
  let t; const r = await Promise.race([send(GD, { line, action, ...extra }), new Promise((_, no) => { t = setTimeout(() => no(new Error("slow")), action === "look" ? 5000 : 8000); })])
    .catch(() => ({ status: 0 })).finally(() => clearTimeout(t));
  if (r.status >= 200 && r.status < 300 && r.j?.ok) return r.j;
  throw Object.assign(new Error(r.status === 409 && r.j?.error ? r.j.error : "Can't reach the dispatcher. Trying again."), { status: r.status });
}

/** x: { box, sb, api, send(url, body) → {status, j}, esc, toast, homes(), free(), hush(yes), say(text), unsay(), alert(title, body), ringing(title, body) → the same, for a call, beep(), mark({ lat, lng, id } or null, on) → the pickup on the map (on: the call is on), where(), changed(), jobShown(job, next), qr() → show the passenger's QR code (driver-passenger.js), ask(job) → "Request payment" (driver-paylink.js), asked(id) → its tile's words, or null for no tile, call({ line, ref, tell, message }) → ring the passenger's tracking page (driver-ring.js), trip() → a passenger off the rank is on board (087), so these jobs come after, maps(q, via), when(iso) → day and time, opened(id) → they opened its options, nav(job), arrive (driver-arrive.js), late (driver-late.js: running late), refresh(), ears (driver-ears.js), spots (driver-where.js: where a passenger is, live), taps (driver-keep.js), waits(tap, name) → the words for one that's waiting, done({ id, at, pence }) → a job is finished, for the driver's earnings (pence: a fixed fare, or null on the meter) } */
export function makeLine(x) {
  // The lines, in the order they were answered. told, talked: what CabDesk knows. did: actions so far, so a look that was already on its way can't undo one.
  let lines = [];
  // The call, on one of them. at: idle, ringing, asking (for the microphone, then for the call), joining (waiting for the sound), talking.
  const C = { on: null, at: "idle", until: 0, stop: null, pc: null, mic: null, sound: null, since: 0, muted: false, play: null, late: null, tell: null };
  const chans = new Map(), over = new Set();
  let took = 0;   // when they last accepted a trip: that passenger's earlier calls then go too, and need no words
  let want = null;   // { id, until }: they tapped Answer on the phone's alert for this call
  let picking = false, again = false, clock = null, last = null;   // last: the job just finished, as its passenger may pay now
  const at = (l) => C.on === l ? C.at : "idle", here = (l) => lines.includes(l), isLive = (l) => LIVE.includes(l.job?.status);
  /** When a job for later starts to keep them Busy (089): only one from an offer, until they say they're starting. Null: it's on now. */
  const due = (l) => { const at = l.offer && !l.started && l.job?.status === "allocated" && l.job.pickup_at ? Date.parse(l.job.pickup_at) - SOON : 0; return at > Date.now() ? at : null; };
  const isAboard = (l) => l.job?.status === "on_board" || (isLive(l) && RANK[x.taps.get(l.id)?.to] >= RANK.on_board);
  const isNow = (l) => isLive(l) && !due(l);
  /** 1 for a job they left open when they set themselves ON (099), once they have a newer one that isn't a follow-on job: that one is the job they're on. */
  const behind = (l) => Number(!!l.aside && lines.some((o) => isNow(o) && !o.aside && o.call?.follow_on !== true));
  /** The jobs still going: the one they're on, then the ones after it. */
  const jobs = () => lines.filter(isLive).sort((a, b) => (due(a) ?? 0) - (due(b) ?? 0) || behind(a) - behind(b) || (LIVELY[a.job.status] ?? 2) - (LIVELY[b.job.status] ?? 2));   // same status: as answered
  const live = () => lines.some(isNow);
  /** They've talked to someone from the WhatsApp map, and haven't said yet if they'll go */
  const undecided = (l) => l.call?.decide > 0 && !isLive(l);
  const mine = { get: () => { try { return localStorage.getItem(MINE); } catch { return null; } }, set: (v) => { try { v ? localStorage.setItem(MINE, v) : localStorage.removeItem(MINE); } catch {} } };

  // ---------- talking to General Dispatcher ----------
  const gd = (l, action, extra) => gdAsk(x.send, l.line, action, extra);
  function next(l, ms) { clearTimeout(l.timer); l.timer = here(l) ? setTimeout(look, ms ?? EVERY[at(l)] ?? (isLive(l) && due(l) ? 60000 : EVERY.job), l) : null; }
  /** How does this one stand? One look at a time for each line; each look books the next. */
  function look(l) {
    if (!here(l)) return Promise.resolve();
    return l.looking ??= (async () => {
      const n = l.did;
      try { const where = isNow(l) ? x.where() : null, r = await gd(l, "look", where ?? {}); if (here(l) && n === l.did) take(l, r); }
      catch (e) { if (here(l)) trouble(l, e); }
      finally { l.looking = null; next(l); }
    })();
  }
  const lookAll = () => Promise.all(lines.map(look));
  function trouble(l, e) {
    if (e.status === 404 && want?.id === l.id) tooLate("They've rung off");
    if (e.status === 404) { const had = isLive(l); if (C.on === l) hangUp(false); forget(l); if (had) x.toast("This job has ended", true); return; }
    if (e.status === 400) console.error("driver-line: the request was refused (400)");
    if (at(l) === "ringing" && Date.now() > C.until) missed(l);   // no signal: the screen stays, and the next look tries again
  }

  /** What General Dispatcher says is so. */
  function take(l, r) {
    const was = l.job, st = r.call?.status, wasLive = isLive(l), first = jobs()[0];
    const seen = `${l.place}|${l.call?.mins}|${was?.pickup}`, waited = undecided(l); l.call = r.call ?? null; l.job = r.job ?? null; if (r.call?.place) Object.assign(l, { place: r.call.place, lat: r.call.lat, lng: r.call.lng }); if (r.offer) l.offer = true;   // offer: it came as a job offer (089), not a call
    if (want?.id === l.id && st !== "ringing") tooLate(st === "gone" ? "Another driver answered first" : st === "answered" ? "Answered on your other device" : "They've rung off");
    if (st === "ringing") {
      const until = Date.now() + Math.max(0, Number(r.call.left) || 0) * 1000;
      if (C.on === l) C.until = until;
      if (at(l) === "idle") { start(l, until); if (!here(l)) return; } else if (C.at === "ringing" && Date.now() >= C.until) return missed(l);
    } else if (st === "answered") {
      if (at(l) === "ringing") { quiet(); Object.assign(C, { on: null, at: "idle" }); x.hush(false); draw(); x.toast("Answered on your other device"); }
      else if (at(l) === "joining") { if (r.call.answer) joined(r.call.answer); else if (Date.now() - C.took > NOBODY) return failed(); }   // their phone server has lost the call
      else if (at(l) === "idle" && mine.get() === l.id) { mine.set(null); gd(l, "end").catch(() => {}); }   // this page was reloaded in the middle of the call: the sound is gone
    } else if (at(l) !== "idle") {
      const how = C.at; hangUp(false); if (["asking", "joining"].includes(how)) x.ears.report(st === "gone" ? "Another driver answered first" : "They've rung off");
      x.toast(how === "talking" ? "The passenger has hung up" : st === "gone" ? "Another driver answered first" : st === "missed" && how === "ringing" ? "Missed a passenger's call" : "They've rung off");
    }
    if (seen !== `${l.place}|${l.call?.mins}|${l.job?.pickup}`) { if (C.on === l) draw(); if (was?.pickup && was.pickup !== l.job?.pickup) x.changed(); }   // the passenger has just shared where they are
    if (isLive(l)) {
      if (was?.pickup_at && was.pickup_at !== l.job.pickup_at) l.started = false;   // the desk moved it
      const d = due(l);
      if (!l.told || l.due !== d) {
        if (l.told && l.due && !d && !l.started) { x.beep(); x.toast("Your booked job is coming up"); x.alert("Your booked job is coming up", "Open TaxiDesk"); }
        l.told = true; l.due = d; x.api("line_set", { id: l.id, to: "answered", ...(d ? { due: new Date(d).toISOString() } : {}) }).then(() => x.refresh(), () => { l.told = false; });
      }
      else if (!l.talked && at(l) === "idle" && !["ringing", "answered"].includes(st)) {   // only the job is left, so a follow-on job can ring
        l.talked = true; x.api("line_set", { id: l.id, to: "talked" }).then((a) => { if (!a?.ok) l.talked = false; }, () => { l.talked = false; });
      }
      if (!wasLive) x.jobShown(l.job, jobs()[0] !== l || x.trip() || !!due(l));
    } else if (wasLive && l.job?.status !== "done") {
      const which = first && (first !== l || x.trip()) ? "follow-on" : l.offer ? "dispatcher's" : "passenger's"; x.beep(); x.alert(which === "follow-on" ? "Follow-on job cancelled" : "Job cancelled", "Open TaxiDesk");
      x.toast(l.job?.status === "cancelled" ? `The ${which} job was cancelled` : which === "follow-on" ? "The follow-on job isn't yours any more" : "This job isn't yours any more", true);
    }
    if (wasLive && l.job?.status === "done") {
      last = { id: l.id, ref: l.job.ref, at: Date.now() };
      x.done?.({ id: l.id, at: new Date().toISOString(), pence: l.job.price_kind === "fixed" ? l.job.price_pence ?? null : null });
    }
    if (wasLive && isLive(l) && was.pay && l.job.pay && was.pay !== l.job.pay) {   // the office changed it
      const acc = l.job.pay === "account", t = acc ? `Job ${l.job.ref} is on account now` : `Job ${l.job.ref} is cash now`; x.beep(); x.toast(`${t}. ${acc ? "Don't take payment" : "The passenger pays you"}`); x.alert(t, acc ? "Don't take payment from the passenger." : "The passenger pays you.");
    }
    if (wasLive && isLive(l) && l.job.help && String(was.help ?? "") !== String(l.job.help)) {   // the passenger said so after booking (General Dispatcher's 244)
      const t = l.job.help.length ? `Job ${l.job.ref}: ${helpWords(l.job.help)}` : `Job ${l.job.ref}: no help needed now`; x.beep(); x.toast(t); x.alert(`Job ${l.job.ref} has changed`, "Open TaxiDesk");
    }
    if (wasLive && isLive(l) && l.job.notes && (was.notes ?? "") !== l.job.notes) {   // the passenger left a note after booking (General Dispatcher's 255). The words are behind the i on the job
      x.beep(); x.toast(`Your passenger sent a note for job ${l.job.ref}. Tap the i to read it`); x.alert(`Job ${l.job.ref}: a note from your passenger`, "Open TaxiDesk to read it");
    }
    const fl = l.job?.flight, fw = was?.flight;
    if (wasLive && isLive(l) && fl && fl.state !== "unknown" && (fl.state !== (fw?.state ?? "due") || was.pickup_at !== l.job.pickup_at || Math.abs((fl.late ?? 0) - (l.late ?? fw?.late ?? 0)) >= 15)) {   // General Dispatcher's 270. CabDesk alerts the phone (partner_job_news), so this is only for the open app
      l.late = fl.late ?? 0; x.beep(); x.toast(`Job ${l.job.ref}: ${flightWords(fl)}${was.pickup_at !== l.job.pickup_at ? `. Your pickup is now ${x.when(l.job.pickup_at)}` : ""}`);
    }
    const gone = x.taps.get(l.id), lt = isLive(l) && l.job.status === "allocated" && !(RANK[gone?.to] >= RANK.arrived) ? l.job.late : null;   // running late (General Dispatcher's 285)
    if (wasLive || lt) x.late?.see(l.id, l.job?.ref, lt, () => giveBack(l));
    if (JSON.stringify(was) !== JSON.stringify(l.job)) x.changed();
    if (undecided(l) && at(l) !== "talking" && at(l) !== "joining" && !x.spots.waits(l.id)) x.spots.talking(chat(l));   // the app was restarted
    if (at(l) === "talking" && waited !== undecided(l)) { if (!waited) x.spots.talking(chat(l)); draw(); }
    if (waited && !undecided(l)) { x.spots.gone(l.id); if (!isLive(l) && !l.said && Date.now() - took > 30000) x.toast("The passenger who rang isn't waiting for you any more"); }   // their time is up, or another driver has them
    if (at(l) === "idle" && !isLive(l) && !["ringing", "answered"].includes(st) && !undecided(l)) return forget(l);
    if (at(l) === "idle") mark();
    catchUp(l); nudge();
  }
  /** They're on this job, and its passenger still has no link: the app reminds them, twice at most. Not while someone is in the cab, on a call, or before a job for later. */
  function nudge() {
    const l = jobs()[0], wait = l && isNow(l) && !x.trip() && nextOf(l.job, x.taps.get(l.id)?.to) === ON_WAY;
    for (const o of lines) if (o !== l || !wait) o.waiting = null;
    if (!wait) return;
    l.waiting ??= Date.now(); l.nudged ??= 0;
    if (C.at !== "idle" || l.nudged >= NUDGE.length || Date.now() - l.waiting < NUDGE[l.nudged]) return;
    l.nudged++; x.beep(); x.toast("Have you set off? Tap On my way, so your passenger can follow you"); x.alert("Have you set off?", "Tap On my way in TaxiDesk, so your passenger can follow you.");
  }
  /** A step they tapped that General Dispatcher hasn't had, now or before the tablet went off: sent one at a time, as it takes them. */
  function catchUp(l) {
    const p = x.taps.get(l.id); if (!p || l.moving || !isLive(l)) return;
    if (!(RANK[p.to] > RANK[stepOf(l.job)])) return x.taps.drop(l.id);   // it did get there
    if (x.taps.late(p)) { x.taps.drop(l.id); x.toast(`"${NAME[p.to]}" didn't get through. Tap it again if it's still right.`, true); return x.changed(); }
    const to = nextOf(l.job)[0]; move(l, "step", { to }, `Sent: ${NAME[to]}`);
  }
  /** Finished with this line: CabDesk forgets it, and undoes Busy after the last. */
  function forget(l) {
    if (!here(l)) return;
    clearTimeout(l.timer); over.add(l.id); x.spots.gone(l.id); x.late?.close(l.id); if (mine.get() === l.id) mine.set(null);
    lines = lines.filter((o) => o !== l); l.call = l.job = null; mark();
    x.taps.drop(l.id); x.changed(); tellOver(l.id);
  }
  const tellOver = (id, tries = 4) => x.api("line_set", { id, to: "over" }).then(() => x.refresh(), () => tries && setTimeout(() => tellOver(id, tries - 1), 5000));

  // ---------- the call ----------
  function start(l, until) {
    if (C.at !== "idle" || !x.free()) { gd(l, "end").catch(() => {}); return forget(l); }   // a passenger is using the screen, or another call is on
    const yes = want?.id === l.id && want.until > Date.now(); if (yes) want = null;
    Object.assign(C, { on: l, at: "ringing", until, stop: null }); x.hush(true); const voice = !yes && x.ears.on();
    if (!yes) C.stop = voice ? x.ears.start({ words: l.call.follow_on === true ? FOLLOW : l.call.back ? "Existing customer calling back." : "Passenger calling.", yes: answer, no: () => { decline(); x.ears.report("Rejected."); } }) : ring(true); if (yes) return void answer(); draw();
    x.ringing(l.call.back ? "Existing customer calling back" : l.call.follow_on === true ? "Follow-on job calling" : "Passenger calling", "Open TaxiDesk to answer");
    if (l.call.follow_on === true && !voice) C.tell = setTimeout(tell, 1700, l);
  }
  /** After the first ring: say that it's a follow-on job, with the ring stopped, then ring on. */
  async function tell(l) {
    if (at(l) !== "ringing") return;
    C.stop?.(); C.stop = null;
    await Promise.race([x.say(FOLLOW), new Promise((ok) => setTimeout(ok, 7000))]).catch(() => {});
    if (at(l) === "ringing" && !C.stop) C.stop = ring(true);
  }
  function quiet() { clearTimeout(C.tell); if (C.tell) x.unsay(); C.tell = null; C.stop?.(); C.stop = null; }
  function decline() { const l = C.on; if (C.at !== "ringing") return; hangUp(true); forget(l); }
  function missed(l) { hangUp(false); forget(l); x.toast("Missed a passenger's call"); }
  /** Ends the call here; tell: and there. The job, if there is one, stays the driver's. */
  function hangUp(tell) {
    const l = C.on; if (!l) return;
    quiet(); clearInterval(clock); clearTimeout(C.late);
    C.mic?.getTracks().forEach((t) => t.stop()); if (C.pc) { C.pc.onconnectionstatechange = null; C.pc.close(); } C.sound?.remove();
    Object.assign(C, { on: null, at: "idle", pc: null, mic: null, sound: null, muted: false, play: null });
    if (mine.get() === l.id) mine.set(null);
    x.hush(false); draw();
    if (undecided(l) && !l.said) x.spots.talking(chat(l));   // now its card shows, to accept or reject
    if (tell) end(l.line);
    next(l, tell ? 700 : undefined);
  }
  const end = (line, tries = 3) => x.send(GD, { line, action: "end" }).then((r) => { if (r.status >= 500) throw 0; }).catch(() => { if (tries) setTimeout(() => end(line, tries - 1), 1500); });

  async function answer() {
    if (C.at !== "ringing") return;
    const l = C.on, still = () => at(l) === "asking"; quiet(); C.at = "asking"; draw(); next(l);
    if (l.call?.by_page) return byPage(l, still);
    try {
      if (!globalThis.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't make calls. Open TaxiDesk in Chrome or Safari.");
      await x.ears.free(); if (!still()) return;
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .catch((e) => { throw new Error(e.name === "NotFoundError" ? "No microphone found on this device." : "Allow the microphone for TaxiDesk, then you can answer calls."); });
      if (!still()) return mic.getTracks().forEach((t) => t.stop());   // they rang off while the phone was asking
      C.mic = mic; const pc = C.pc = new RTCPeerConnection({ iceServers: [] });
      mic.getTracks().forEach((t) => pc.addTrack(t, mic));
      pc.ontrack = ({ track }) => {
        const s = C.sound = Object.assign(document.createElement("audio"), { autoplay: true, hidden: true, srcObject: new MediaStream([track]) });
        s.setAttribute("playsinline", ""); document.body.append(s); s.play().catch((e) => { if (e.name === "NotAllowedError" && C.sound === s) { C.play = () => s.play().catch(() => {}); draw(); } });
      };
      pc.onconnectionstatechange = () => {
        if (C.pc !== pc) return;
        if (pc.connectionState === "connected" && C.at !== "talking") {
          clearTimeout(C.late); C.at = "talking"; C.since = Date.now(); pip(); draw(); next(l); if (undecided(l)) x.spots.talking(chat(l));
          clearInterval(clock); clock = setInterval(() => { const s = x.box.querySelector("#lnst"); if (s) s.textContent = talk(); }, 1000);
        } else if (pc.connectionState === "failed") failed();
      };
      await pc.setLocalDescription(await pc.createOffer());
      if (pc.iceGatheringState !== "complete") await new Promise((ok) => { const t = setTimeout(ok, 1500); pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); ok(); } }); });
      if (!still()) return;
      const r = await take_it(l, pc.localDescription.sdp, still); if (!r) return;
      mine.set(l.id); C.at = "joining"; C.took = Date.now(); l.told = true;
      x.api("line_set", { id: l.id, to: "answered" }).then(() => x.refresh(), () => { l.told = false; });
      C.late = setTimeout(() => { if (at(l) === "joining") failed(); }, 15000);
      draw(); take(l, r); next(l);
    } catch (e) {
      if (at(l) === "idle") return;
      hangUp(e.status !== 409); x.toast(e.message, true); x.ears.report(e.message); look(l);
    }
  }
  /** Takes the job of someone waiting on their page, and has it ring there. */
  async function byPage(l, still) {
    try {
      await askMic(); if (!still()) return;   // first, so nobody's job is taken by a driver who can't talk to them
      const r = await take_it(l, null, still); if (!r) return;
      if (!LIVE.includes(r.job?.status)) throw Object.assign(new Error("They've rung off"), { status: 409 });
      Object.assign(C, { on: null, at: "idle" }); x.hush(false); l.told = true; draw(); take(l, r);
      const told = () => x.api("line_set", { id: l.id, to: "answered" });   // CabDesk only lets this app ring about a job that it has
      await told().catch(() => new Promise((ok) => setTimeout(ok, 700)).then(told)).then(() => x.refresh(), () => { l.told = false; });
      if (isLive(l)) ringBack(l);
    } catch (e) {
      if (at(l) === "idle") return;
      hangUp(e.status !== 409); x.toast(e.message, true); look(l);
    }
  }
  const ringBack = (l) => x.call({ line: l.id, ref: l.job.ref, tell: (call) => gd(l, "ring", { call }).catch((e) => { throw e.status === 409 ? e : new Error("Can't reach the dispatcher. Check your signal and try again."); }),
    message: () => gd(l, "message").then(() => "Their tracking page isn't open. We're sending them a WhatsApp asking them to call you back. If they don't, ask the dispatcher to ring them.",
      (e) => e.status === 409 ? e.message : "Their tracking page isn't open, so it can't ring. Ask the dispatcher to ring them.") });
  /** Sends the offer. With no reply it may or may not have arrived, so ask how things stand before sending it again. */
  async function take_it(l, offer, still) {
    for (;;) {
      try { const r = await gd(l, "answer", offer ? { offer } : {}); l.did++; return still() ? r : null; }
      catch (e) {
        if (!still()) return null;
        if (e.status && e.status < 500) throw e;
      }
      await new Promise((ok) => setTimeout(ok, 700)); if (!still()) return null;
      const r = await gd(l, "look").catch(() => null); if (!still()) return null;
      if (r?.call?.status === "answered" || (!offer && LIVE.includes(r?.job?.status))) { l.did++; return r; }
      if (r && r.call?.status !== "ringing") throw new Error(r.call?.status === "gone" ? "Another driver answered first" : "They've rung off");
      if (Date.now() > C.until + 5000) throw new Error("No signal, so the call didn't connect.");
    }
  }
  function joined(sdp) {
    const pc = C.pc; if (!sdp || !pc || pc.remoteDescription || pc.signalingState !== "have-local-offer" || pc.setting) return;
    pc.setting = true; pc.setRemoteDescription({ type: "answer", sdp }).catch(() => { if (C.pc === pc) failed(); });
  }
  /** Accepts the trip or rejects it, from the call or the card after it. Rejecting ends the call. */
  async function decide(id, yes) {
    const l = lines.find((o) => o.id === id); if (!l || l.deciding || !undecided(l)) return;
    l.deciding = true; l.said = true; if (yes) took = Date.now(); draw(); x.changed();
    try {
      const r = await gd(l, yes ? "take" : "refuse"); l.did++; l.deciding = false; if (!here(l)) return;
      if (!yes && C.on === l) hangUp(false);
      x.toast(yes ? "The trip is yours. The passenger is being told" : "Rejected. The passenger is being told");
      take(l, r); draw(); x.changed(); next(l);
    } catch (e) { l.deciding = l.said = false; if (!here(l)) return; x.toast(e.status === 409 ? e.message : "That didn't go through. Try again.", true); draw(); x.changed(); if (e.status === 404) trouble(l, e); else look(l); }
  }
  function failed() { const j = C.on && isLive(C.on); const why = j ? "The sound didn't connect. The job is still yours." : "Couldn't connect the call. They may ring again."; hangUp(true); x.toast(why, true); x.ears.report(why); }

  // ---------- the ringing screen ----------
  const talk = () => `Talking · ${mmss((Date.now() - C.since) / 1000)}`;
  const stops = (j) => (j.stops ?? []).map((s) => (typeof s === "string" ? s : s?.address ?? "")).filter(Boolean);
  const price = (j) => j.agreed ? "The price you agreed" : j.price_kind === "fixed" && j.price_pence != null ? `£${(j.price_pence / 100).toFixed(2)}${j.meter_most ? ", or the meter if it's less" : ""}` : "On the meter";
  const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const time = (iso) => new Date(iso).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const later = (j) => j.pickup_at && new Date(j.pickup_at) - Date.now() > 20 * 60000 ? time(j.pickup_at) : "";
  const speaks = (j) => j.language ? `Asked for a driver who speaks ${LANGUAGES[j.language] ?? j.language}` : "";
  const away = (l) => l.call?.km == null && l.call?.mins == null ? "" : `${minutes(l.call.mins, l.call.km)} ${l.call.follow_on === true ? "from your drop-off" : "away"}`;   // in the traffic now, when General Dispatcher could ask
  const chat = (l) => ({ id: l.id, line: l.line, place: l.place, lat: l.lat, lng: l.lng, mins: away(l) });
  /** Where the pickup is, for the map: of the call that's on, or of someone they've talked to and not answered yet */
  function mark() {
    const l = C.on ?? lines.find(undecided), j = l?.job, at = !l ? null : j ? { lat: j.pickup_lat, lng: j.pickup_lng } : { lat: l.lat, lng: l.lng };
    x.mark(at?.lat == null ? null : { ...at, id: l.id }, !!C.on);
  }
  /** A small box over the map: where the pickup is comes first, and the map marks it (x.mark) */
  function draw() {
    const b = x.box, e = x.esc, small = ["joining", "talking"].includes(C.at), l = C.on, j = l?.job, follow = l?.call?.follow_on === true, back = l?.call?.back; b.hidden = C.at === "idle";
    if (b.hidden) { b.innerHTML = ""; return mark(); }
    const mins = away(l), at = j ? j.pickup : back ? back.pickup : l.call?.place, ask = C.at === "talking" && undecided(l);
    const st = C.at === "ringing" ? (back ? "Existing customer calling back" : follow ? "Follow-on job" : "Passenger calling") : C.at === "talking" ? talk() : "Connecting…";
    const more = !j || small ? "" : `${stops(j).map((s) => `<p>Stop: ${address(s)}</p>`).join("")}${j.dropoff ? `<p>To: ${address(j.dropoff)}</p>` : ""}<p>${[later(j), price(j), j.pay === "account" ? "On account" : "", ...people(j.people, j.bags), speaks(j)].filter(Boolean).map(e).join(" · ")}</p>${j.help?.length ? `<p><b>♿ ${e(helpWords(j.help))}</b></p>` : ""}`;
    const note = C.at !== "ringing" ? "" : back ? "You have their trip already. It stays yours, whether you answer or decline." : follow ? "Answer, and it's yours to do next, after the one you're on." : j ? "Answer, and this job is yours." : l.call?.several ? "The first driver to answer gets it." : "";
    const talkb = `<button class="rg mute" id="lnmute" aria-pressed="${C.muted}">${C.muted ? "Unmute" : "Mute"}</button><button class="rg no" id="lnend">Hang up</button>`;
    b.innerHTML = `<div class="in"><div class="cbh"><h1 class="st" id="lnst" role="status">${st}</h1>${ask ? `<div class="cbt">${talkb}</div>` : mins ? `<span>${e(mins)}</span>` : ""}</div>
      ${back && back.status === "on_board" ? "" : `<div class="cbp"><i aria-hidden="true"></i><div><small>${back ? `Your customer · Job ${e(back.ref)} · ` : ""}Pickup${ask && mins ? ` · ${e(mins)}` : ""}</small><b>${at ? address(at) : "Not known. Ask them."}</b>${more}</div></div>`}${note ? `<p class="cbn">${note}</p>` : ""}${C.at === "ringing" && x.ears.on() ? `<p class="cbn ear" data-ear>${e(x.ears.hint())}</p>` : ""}
      ${C.play ? `<button class="rg play" id="lnplay">Tap to hear them</button>` : ""}${small && j && !follow && l.said ? "<p class=\"cbn\"><b>This trip is yours</b></p>" : ""}
      <div class="rgb">${C.at === "ringing" ? `<button class="rg no" id="lnno">Decline</button><button class="rg yes" id="lnyes">Answer</button>`
        : ask ? `<button class="rg mute" id="lnrefuse" ${l.deciding ? "disabled" : ""}>Reject</button><button class="rg yes" id="lntake" ${l.deciding ? "disabled" : ""}>Accept trip</button>` : talkb}</div></div>`;
    mark();
    const on = (id, f) => { const el = b.querySelector(id); if (el) el.onclick = f; };
    on("#lnyes", answer); on("#lntake", () => decide(l.id, true)); on("#lnrefuse", () => decide(l.id, false)); on("#lnno", decline); on("#lnend", () => hangUp(true));
    on("#lnmute", () => { C.muted = !C.muted; C.mic?.getAudioTracks().forEach((t) => { t.enabled = !C.muted; }); draw(); });
    on("#lnplay", () => { C.play?.(); C.play = null; draw(); });
  }

  // ---------- the job cards ----------
  /** For the list of every job (jobOrder in driver-jobs.js) */
  const boxes = () => jobs().map((l, i) => { const after = i + (x.trip() ? 1 : 0), later_ = !!due(l); return { now: !after && !later_, follow: after && !later_, at: l.job.pickup_at ?? new Date().toISOString(), html: (full) => one(l, after, full) }; });
  /** On the other tabs: now, only the one they're on */
  const card = (now = false) => boxes().filter((b) => !now || b.now).map((b) => b.html(b.now)).join("") + x.spots.cards();
  /** One job. after: how many come before it. full: its buttons are out. The passenger in the cab can see this screen, so a follow-on job's name and notes wait until it's the one they're on. */
  function one(l, after, full) {
    const j = l.job, later_ = !!due(l), e = x.esc, via = stops(j), p = x.taps.get(l.id), nx = nextOf(j, p?.to), off = l.moving ? "disabled" : "", on = !after && !later_, aboard = isAboard(l);
    return jobBox({ job: l.id, cls: "linejob", attrs: `data-line="${e(l.id)}"`, status: later_ ? "Booked for later" : after ? "Follow-on job" : TITLE[p?.to ?? stepOf(j)] ?? TITLE.on_board, tone: on ? "now" : full ? "next" : "",
      when: later(j) ? x.when(j.pickup_at) : aboard || after ? "" : "Now", price: price(j), from: `${j.partner ? `From ${j.partner}` : l.offer ? "From the dispatcher" : "Passenger call"} · ${j.ref}`, route: { pickup: j.pickup, vias: via, dropoff: j.dropoff },
      facts: [j.pay === "account" ? "Account" : "", after ? "" : j.passenger_name, ...people(j.people, j.bags), j.language ? `Speaks ${LANGUAGES[j.language] ?? j.language}` : ""], notes: after ? "" : j.notes,
      extra: (j.late && j.status === "allocated" && !(RANK[p?.to] >= RANK.arrived) ? `<p class="jxa">⏰ <b>${e(lateWords(j.late))}</b></p>` : "") + (j.flight ? `<p class="jxa">✈️ <b>${e(flightWords(j.flight))}</b></p>` : "") + (j.help?.length && !after ? `<p class="jxa"><b>♿ ${e(helpWords(j.help))}</b></p>` : "") + (j.pay === "account" ? `<p class="jxa">On account: <b>don't take payment</b>. You're paid at the end of the month.</p>` : "") + (on ? x.spots.strip(l.id) + (p ? x.waits(p, NAME[p.to]) : "") : ""),
      go: later_ ? (after ? "" : startGo(l, off)) : after ? "" : (!nx ? "" : nx[0] === "arrived" ? x.arrive.html(j.pickup_lat, j.pickup_lng, `data-lineto="arrived"`, l.moving) : jobGo(nx[1], `data-lineto="${nx[0]}" ${off}`)) + (on && nx === ON_WAY ? `<p class="jxf">Tap <b>On my way</b> when you set off. Your passenger then gets a link to follow you.</p>` : "") + (on && !p ? noShow(l, off) : ""),
      tiles: (on ? (j.status === "on_board" ? "" : jobTile("phone", "Call", `data-linecall aria-label="Call passenger"`)) + jobTile("qr", "Translate", `data-lineqr aria-label="Passenger QR code, to translate"`) : "")
        + (!after && !p && j.pay !== "account" && x.asked?.(l.id) ? jobTile("card", x.asked(l.id), `data-lineask aria-label="Request payment by link"`) : "")
        + (j.airport && !after && !p && j.status !== "on_board" ? jobTile("plane", j.flight_no ? "Change flight" : "Add flight", `data-lineflight ${off}`) : "")
        + (j.status === "on_board" || p ? "" : jobTile("back", "Can't do", `data-lineback ${off}`)),
      foot: later_ ? `You're free for other work until ${e(time(new Date(due(l)).toISOString()))}.` : after ? "It starts when you finish the job you're on. The name, any notes and any help they need show then." : "", shut: !full, open: x.opened(l.id) });
  }
  /** Grey, with when it opens, until it's nearly time (driver-leave.js): started, they're BUSY at every firm until it's done */
  function startGo(l, off) {
    const wait = x.early?.(l.id, l.job.pickup_at, "You'll be BUSY until it's done.");
    return jobGo(wait?.name ?? "I'm starting this job", `data-linestart ${wait?.attrs ?? ""} ${off}`, !wait);
  }
  /** They never came, or took a passing cab: closes the job, so it isn't sent to another driver (General Dispatcher's 230). From the time it says; an older one doesn't say, and has no button. */
  function noShow(l, off) {
    const j = l.job, from = j.status === "arrived" && j.no_show_from ? Date.parse(j.no_show_from) : 0; if (!from) return "";
    if (from > Date.now()) { clearTimeout(l.wait); l.wait = setTimeout(() => here(l) && x.changed(), from - Date.now() + 500); return `<p class="jxf">If they don't show, you can close this job from ${x.esc(new Date(Math.ceil(from / 6e4) * 6e4).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }))}.</p>`; }
    return x.arrive.noShow(j.pickup_lat == null || j.pickup_lng == null ? null : { lat: j.pickup_lat, lng: j.pickup_lng }, `data-linenoshow ${off}`);
  }
  const giveBack = (l) => { if (!here(l) || !isLive(l)) return; if (C.on === l) hangUp(true); move(l, "hand_back", {}, "You've given the job back"); };
  async function move(l, action, extra, done) {
    if (l.moving) return;
    l.moving = true; const kept = x.taps.get(l.id); if (action === "step" && !(RANK[kept?.to] >= RANK[extra.to])) x.taps.set(l.id, extra.to);   // kept before it's sent
    x.changed();
    try { const r = await gd(l, action, extra); l.did++; if (action === "hand_back" || x.taps.get(l.id)?.to === extra.to) x.taps.drop(l.id); if (here(l)) { l.moving = false; if (action === "hand_back" || action === "no_show") l.job = null; x.toast(done); take(l, r); x.changed(); next(l); } }
    catch (e) { if (!here(l)) return; l.moving = false; const no = e.status >= 400 && e.status < 500, saved = action === "step" && !no; if (no && action === "step") x.taps.drop(l.id);
      if (!saved || !kept) x.toast(e.status === 409 ? e.message : saved ? "No signal. It's saved, and goes by itself when there's signal." : "That didn't go through. Try again.", !saved); x.changed(); if (e.status === 404) trouble(l, e); else look(l); }
  }
  function wire(root) {
    x.spots.wire(root);
    root.querySelectorAll(".linejob[data-line]").forEach((el) => {
      const l = lines.find((o) => o.id === el.dataset.line), on = (q, f) => el.querySelector(q)?.addEventListener("click", f); if (!l) return;
      el.querySelectorAll("[data-lineto]").forEach((b) => b.onclick = async () => { const to = b.dataset.lineto; if (!await x.arrive.ok(b)) return;
        if (x.taps.get(l.id)) { x.taps.set(l.id, to); x.changed(); return void look(l); }   // the one before is still waiting: they go in order
        move(l, "step", { to }, to === "done" ? (jobs().length > 1 ? "Job done. Now your follow-on job" : "Job done") : NEXT[to] ? TITLE[to] : "Saved"); });
      on("[data-untap]", () => { x.taps.drop(l.id); x.changed(); });
      on("[data-linestart]", (ev) => { if (!sure(ev.currentTarget)) return; l.started = true; l.told = false; look(l); x.toast("You're BUSY until this job is done"); x.changed(); });
      on("[data-lineback]", () => { if (confirm(`Give ${jobs()[0] === l && !x.trip() ? "this" : "the follow-on"} job back? The desk will find another driver.`)) giveBack(l); });
      on("[data-linenoshow]", () => { if (confirm("Passenger didn't show? Only if you've waited and tried to ring them. This closes the job, and they're told.")) move(l, "no_show", x.arrive.here(), "Job closed. You're free for the next one"); });
      on("[data-lineask]", () => x.ask({ kind: "line", id: l.id, ref: l.job.ref, ...(l.job.price_kind === "fixed" && l.job.price_pence ? { pence: l.job.price_pence, fixed: l.job.price_pence } : {}) }));
      on("[data-lineflight]", () => x.flight(l.job.ref, l.job.flight_no ?? "", l.job.airport, (no) => setFlight(l.id, no)));
      on("[data-lineqr]", () => x.qr());
      on("[data-linecall]", () => ringBack(l));
    });
  }
  /** "Request payment" (driver-paylink.js): sends SumUp's page to the passenger in their WhatsApp chat (part 23). An error has words for the driver when its status is 409. */
  async function sendPay(id, url, pence) { const l = lines.find((o) => o.id === id); if (!l) throw Object.assign(new Error("This job is over."), { status: 409 }); await gd(l, "pay", { url, pence }); }
  /** The flight of an airport pickup (General Dispatcher's 273): from then on it's followed. Drawn once the form has closed: the app doesn't draw behind an open one */
  async function setFlight(id, no) {
    const l = lines.find((o) => o.id === id); if (!l) throw new Error("This job is over.");
    let r; try { r = await gd(l, "flight", { flight: no }); } catch (e) { throw e.status === 409 ? e : new Error("That didn't go through. Try again."); }
    l.did++; if (!here(l)) return; take(l, r); setTimeout(x.changed); x.toast(`Flight ${no} is on job ${l.job?.ref ?? ""}`);
  }
  function forNav(l) {
    const j = l.job, aboard = isAboard(l) && j.dropoff;
    return { line: l.id, pickup: j.pickup, pickup_lat: j.pickup_lat, pickup_lng: j.pickup_lng, dropoff: j.dropoff, vias: stops(j), pob_at: aboard ? "yes" : null, to: aboard ? { lat: j.dropoff_lat, lng: j.dropoff_lng } : null,
      there: j.status === "arrived" || x.taps.get(l.id)?.to === "arrived", drop: j.dropoff ? { lat: j.dropoff_lat, lng: j.dropoff_lng } : null };
  }

  // ---------- a run-through on the booking's tracking map ----------
  /** Shows the sat nav's run-through of this job on its tracking map, as practice. at: { lat, lng, heading }, or null when it's over. Its own action, never
      a look: a look's position is where the driver really is, and that one chooses drivers. True if General Dispatcher took it. One that doesn't know the action isn't asked again. */
  async function practice(id, at) {
    const l = lines.find((o) => o.id === id);
    if (!l || l.noPractice || (at && (l.showing || !isLive(l)))) return false;   // no signal: the next position goes instead of queueing
    if (!at) await l.showing;   // the end goes last, so a position still on its way can't bring it back
    const sent = l.showing = gd(l, "practice", at ?? {}).then(() => true, (e) => { if (e.status === 400) l.noPractice = true; return false; });
    const ok = await sent; if (l.showing === sent) l.showing = null;
    return ok;
  }

  // ---------- hearing about a call ----------
  /** A job offer they've accepted, or the desk gave them (089, driver-offers.js): from here on it's like a call's job after the call. r: how it stands. */
  function adopt({ id, line }, r) {
    if (lines.some((l) => l.id === id)) return;
    const l = { id, line, offer: true, told: false, due: null, started: false, talked: false, call: null, job: null, moving: false, timer: null, looking: null, did: 0 };
    lines.push(l); take(l, r); next(l, 1500);
  }
  /** Which jobs were left open when they set themselves ON, as the last home check said */
  function putAside() { const ids = new Set(x.homes().flatMap((h) => h.lines?.aside ?? [])); for (const l of lines) l.aside = ids.has(l.id); }
  async function pick() {   // CabDesk has something for this driver: fetch the lines this page hasn't got, and see how each stands
    if (picking) { again = true; return; } picking = true;
    try {
      const { calls } = await x.api("line_get"), add = (calls ?? []).filter((c) => !over.has(c.id) && !lines.some((l) => l.id === c.id));
      const made = add.map((c) => ({ id: c.id, line: c.line, told: c.answered, due: c.due ? Date.parse(c.due) : null, started: c.answered && !c.due, talked: false, call: null, job: null, moving: false, timer: null, looking: null, did: 0 }));
      lines.push(...made); putAside(); await Promise.all(made.map(look));
    } catch {} finally { picking = false; if (again) { again = false; pick(); } }   // one that came meanwhile
  }
  const tooLate = (why) => { want = null; x.toast(why); };
  /** They tapped Answer on the phone's alert: answer it now, or as soon as this page has it. */
  function answerIt(id) {
    if (C.on?.id === id) return void answer();
    if (C.at !== "idle") return;
    want = { id, until: Date.now() + 45000 }; pick();
  }
  /** After every home check: listen on the driver's channels, and pick up a call that's waiting (or a job, after a restart). */
  function home() {
    const hs = x.homes().map((h) => h.lines).filter((l) => l?.on), want = new Set(hs.filter((l) => l.agreed).map((l) => l.topic).filter(Boolean));
    putAside();
    for (const [t, ch] of chans) if (!want.has(t)) { x.sb.removeChannel(ch); chans.delete(t); }
    for (const t of want) if (!chans.has(t)) chans.set(t, x.sb.channel(`ring-${t}`).on("broadcast", { event: "look" }, pick).subscribe());
    if (hs.some((l) => l.calls?.some((id) => !over.has(id) && !lines.some((o) => o.id === id)))) pick();
  }

  // ---------- the switch (Me tab) ----------
  function switchCard() {
    const hs = x.homes().filter((h) => h.lines?.on); if (!hs.length) return "";
    const yes = hs.some((h) => h.lines.agreed);
    return `<div class="card"><h2>Passenger calls with a job</h2>
      <p>${yes ? "On. When a passenger near you is on the phone and wants a cab, this app rings while you're ON and free. It can also ring near the end of one of these jobs, for a follow-on job." : "When a passenger near you is on the phone and wants a cab, this app can ring so you can talk to them and take the job."}</p>
      ${hs.some((h) => h.lines.agreed && h.lines.trips) ? `<p><b>Passenger off the rank?</b> Type where they're going into the sat nav and tap Yes to <b>Passenger on board?</b> Then you can be rung for a follow-on job near there. ${x.esc(hs.filter((h) => h.lines.agreed && h.lines.trips).map((h) => h.company).join(", "))} gets roughly where that trip ends, only until it's over. If you don't tap Yes, nothing is sent.</p>` : ""}
      <p><b>If you answer, the job is yours.</b> These calls are never answered for you. On the call, neither of you sees the other's number.</p>
      <p class="note">From ${x.esc(hs.map((h) => h.company).join(", "))}. They check your badge before the first call. ${x.alerts() ? "With the app off the screen, your phone's alert rings instead: tap Answer on it." : "Keep the app open on screen to hear them ring, or turn on job alerts."}</p>
      <button class="btn ${yes ? "alt" : "brick"} bigbtn" data-lineyes="${yes ? 0 : 1}">${yes ? "Stop these calls" : "Take these calls"}</button></div>`;
  }
  function wireSwitch(root, set) {
    root.querySelector("[data-lineyes]")?.addEventListener("click", async (ev) => {
      const b = ev.currentTarget, yes = b.dataset.lineyes === "1"; b.disabled = true;
      try { if (yes) await askMic(); set(await x.api("line_agree", { yes })); home(); x.toast(yes ? "Passengers' calls will ring here" : "These calls are off"); x.changed(); }   // the microphone now, so the first ring doesn't stop to ask
      catch (e) { x.toast(e.message, true); b.disabled = false; }
    });
  }
  /** For the sat nav after a restart: the job if it's still theirs, null if it's over, undefined while it isn't known yet. */
  const kept = (id) => { const l = lines.find((o) => o.id === id); return l && isLive(l) ? forNav(l) : over.has(id) || !x.homes().some((h) => h.lines?.calls?.includes(id)) ? null : undefined; };
  /** The job they're on now, for the passenger's translator: none while someone else is in the cab. */
  const current = () => { const l = x.trip() ? null : jobs().find(isNow); return l ? { id: l.id, status: l.job.status, street: l.job.street === true } : null; };
  /** The passenger ringing about one of these jobs (093). Their name only for the job they're on, as on its card: someone else may be in the cab. */
  const who = (ref) => { const l = lines.find((o) => isLive(o) && o.job.ref === ref); return l ? { name: !x.trip() && jobs()[0] === l ? l.job.passenger_name : "", pickup: !x.trip() && jobs()[0] === l ? l.job.pickup : "" } : null; };
  /** The job a payment taken now is for: the one at the pickup or on board, or one finished in the last 5 minutes. */
  const paying = () => { if (x.trip()) return null; const l = lines.find(isAboard) ?? lines.find((o) => o.job?.status === "arrived"); return l ? { id: l.id, ref: l.job.ref } : last && Date.now() - last.at < PAYS ? { id: last.id, ref: last.ref } : null; };
  /** Jobs whose passenger is still to be picked up, and may be sharing where they are */
  const meeting = () => lines.filter((l) => isNow(l) && !isAboard(l)).map((l) => ({ id: l.id, line: l.line }));
  return { home, pick, answerIt, decide, adopt, meeting, kept, current, who, paying, sendPay, practice, card, boxes, wire, switchCard, wireSwitch, live, coming: () => jobs().filter((l) => l.offer && !l.started && l.job.status === "allocated" && l.job.on_way !== true && l.job.pickup_at).map((l) => ({ id: l.id, pickup_at: l.job.pickup_at, pickup: l.job.pickup })), count: () => jobs().length + x.spots.count(), has: (ref) => lines.some((l) => isLive(l) && l.job.ref === ref),
    aboard: () => lines.some(isAboard), look: lookAll, onCall: (id) => C.on?.id === id, busy: () => C.at !== "idle" };
}
