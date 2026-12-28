// A passenger's call from General Dispatcher ringing in the driver app (081), and the job that comes with it.
// CabDesk only hands the app a secret "line" for the call. With it the app talks straight to General Dispatcher: is it still
// ringing, answer, hang up, move the job on. The sound goes straight between this device and their phone server (WebRTC, no
// LiveKit). Answering takes the job, so nothing here ever answers by itself: only a tap on Answer does.
// A driver with a job can be rung for the next one (085): a follow-on job. So there can be a line for each job and one that rings,
// but only ever one call. The line, the passenger's name, where they are and the notes stay in this page's memory: never saved, never logged, never sent to CabDesk.
// Someone who rang from the WhatsApp map ("hail") brings no job by itself. After talking, the driver accepts the trip or rejects it: on the call, or on a
// card (driver-where.js) for up to 10 minutes after it. Until then the line stays, so they're Busy. Accepted, the job comes on the same line.
// A step that didn't get through is kept (x.taps, driver-keep.js: CabDesk's id for the line, and the step) and sent when there's signal.
import { askMic, minutes, mmss, pip, ring } from "./app-call.js";
import { LANGUAGES } from "./languages.js";

const GD = "https://ylvvifxxhmabmxsvpsea.supabase.co/functions/v1/driver-line";   // fixed: never taken from a request
const EVERY = { ringing: 1000, asking: 1000, joining: 400, talking: 2000, job: 20000 };
const LIVE = ["allocated", "arrived", "on_board"], NEXT = { allocated: ["arrived", "Arrived"], arrived: ["on_board", "Passenger on board"], on_board: ["done", "Job done"] };
const NAME = Object.fromEntries(Object.values(NEXT));
const RANK = { allocated: 0, arrived: 1, on_board: 2, done: 3 };
const TITLE = { allocated: "Go to the pickup", arrived: "At the pickup", on_board: "Passenger on board" };
const MINE = "cabdesk.lineCall";   // which call this device answered (CabDesk's id for it, not the line), to tidy up after a reload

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

/** x: { box, sb, api, send(url, body) → {status, j}, esc, toast, homes(), free(), hush(yes), say(text), unsay(), alert(title, body), beep(), where(), changed(), jobShown(job, next), qr() → show the passenger's QR code (driver-passenger.js), call({ line, ref, tell, message }) → ring the passenger's tracking page (driver-ring.js), trip() → a passenger off the rank is on board (087), so these jobs come after, maps(q, via), nav(job), arrive (driver-arrive.js), refresh(), spots (driver-where.js: where a passenger is, live), taps (driver-keep.js), waits(tap, name) → the words for one that's waiting, done({ id, at, pence }) → a job is finished, for the driver's earnings (pence: a fixed fare, or null on the meter) } */
export function makeLine(x) {
  // The lines, in the order they were answered. told, talked: what CabDesk knows. did: actions so far, so a look that was already on its way can't undo one.
  let lines = [];
  // The call, on one of them. at: idle, ringing, asking (for the microphone, then for the call), joining (waiting for the sound), talking.
  const C = { on: null, at: "idle", until: 0, stop: null, pc: null, mic: null, sound: null, since: 0, muted: false, play: null, late: null, tell: null };
  const chans = new Map(), over = new Set();
  let took = 0;   // when they last accepted a trip: that passenger's earlier calls then go too, and need no words
  let picking = false, again = false, clock = null, last = null;   // last: the job just finished, as its passenger may pay now
  const at = (l) => C.on === l ? C.at : "idle", here = (l) => lines.includes(l), isLive = (l) => LIVE.includes(l.job?.status);
  /** When a job for later starts to keep them Busy (089): only one from an offer, until they say they're starting. Null: it's on now. */
  const due = (l) => { const at = l.offer && !l.started && l.job?.status === "allocated" && l.job.pickup_at ? Date.parse(l.job.pickup_at) - SOON : 0; return at > Date.now() ? at : null; };
  const isAboard = (l) => l.job?.status === "on_board" || (isLive(l) && RANK[x.taps.get(l.id)?.to] >= 2);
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
    if (e.status === 404) { const had = isLive(l); if (C.on === l) hangUp(false); forget(l); if (had) x.toast("This job has ended", true); return; }
    if (e.status === 400) console.error("driver-line: the request was refused (400)");
    if (at(l) === "ringing" && Date.now() > C.until) missed(l);   // no signal: the screen stays, and the next look tries again
  }

  /** What General Dispatcher says is so. */
  function take(l, r) {
    const was = l.job, st = r.call?.status, wasLive = isLive(l), first = jobs()[0];
    const waited = undecided(l); l.call = r.call ?? null; l.job = r.job ?? null; if (r.call?.place) l.place = r.call.place; if (r.offer) l.offer = true;   // offer: it came as a job offer (089), not a call
    if (st === "ringing") {
      const until = Date.now() + Math.max(0, Number(r.call.left) || 0) * 1000;
      if (C.on === l) C.until = until;
      if (at(l) === "idle") { start(l, until); if (!here(l)) return; } else if (C.at === "ringing" && Date.now() >= C.until) return missed(l);
    } else if (st === "answered") {
      if (at(l) === "ringing") { quiet(); Object.assign(C, { on: null, at: "idle" }); x.hush(false); draw(); x.toast("Answered on your other device"); }
      else if (at(l) === "joining") joined(r.call.answer);
      else if (at(l) === "idle" && mine.get() === l.id) { mine.set(null); gd(l, "end").catch(() => {}); }   // this page was reloaded in the middle of the call: the sound is gone
    } else if (at(l) !== "idle") {
      const how = C.at; hangUp(false);
      x.toast(how === "talking" ? "The passenger has hung up" : st === "gone" ? "Another driver answered first" : st === "missed" && how === "ringing" ? "Missed a passenger's call" : "They've rung off");
    }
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
    if (JSON.stringify(was) !== JSON.stringify(l.job)) x.changed();
    if (undecided(l) && at(l) !== "talking" && at(l) !== "joining" && !x.spots.waits(l.id)) x.spots.talking({ id: l.id, line: l.line, place: l.place });   // the app was restarted
    if (at(l) === "talking" && waited !== undecided(l)) { if (!waited) x.spots.talking({ id: l.id, line: l.line, place: l.place }); draw(); }
    if (waited && !undecided(l)) { x.spots.gone(l.id); if (!isLive(l) && !l.said && Date.now() - took > 30000) x.toast("The passenger who rang isn't waiting for you any more"); }   // their time is up, or another driver has them
    if (at(l) === "idle" && !isLive(l) && !["ringing", "answered"].includes(st) && !undecided(l)) return forget(l);
    catchUp(l);
  }
  /** A step they tapped that General Dispatcher hasn't had, now or before the tablet went off: sent one at a time, as it takes them. */
  function catchUp(l) {
    const p = x.taps.get(l.id); if (!p || l.moving || !isLive(l)) return;
    if (!(RANK[p.to] > RANK[l.job.status])) return x.taps.drop(l.id);   // it did get there
    if (x.taps.late(p)) { x.taps.drop(l.id); x.toast(`"${NAME[p.to]}" didn't get through. Tap it again if it's still right.`, true); return x.changed(); }
    const to = NEXT[l.job.status][0]; move(l, "step", { to }, `Sent: ${NAME[to]}`);
  }
  /** Finished with this line: CabDesk forgets it, and undoes Busy after the last. */
  function forget(l) {
    if (!here(l)) return;
    clearTimeout(l.timer); over.add(l.id); x.spots.gone(l.id); if (mine.get() === l.id) mine.set(null);
    lines = lines.filter((o) => o !== l); l.call = l.job = null;
    x.taps.drop(l.id); x.changed(); tellOver(l.id);
  }
  const tellOver = (id, tries = 4) => x.api("line_set", { id, to: "over" }).then(() => x.refresh(), () => tries && setTimeout(() => tellOver(id, tries - 1), 5000));

  // ---------- the call ----------
  function start(l, until) {
    if (C.at !== "idle" || !x.free()) { gd(l, "end").catch(() => {}); return forget(l); }   // a passenger is using the screen, or another call is on
    Object.assign(C, { on: l, at: "ringing", until, stop: ring(true) }); x.hush(true); draw();
    x.alert(l.call.follow_on === true ? "Follow-on job calling" : "Passenger calling", "Open TaxiDesk to answer");
    if (l.call.follow_on === true) C.tell = setTimeout(tell, 1700, l);
  }
  /** After the first ring: say that it's a follow-on job, with the ring stopped, then ring on. */
  async function tell(l) {
    if (at(l) !== "ringing") return;
    C.stop?.(); C.stop = null;
    await Promise.race([x.say(FOLLOW), new Promise((ok) => setTimeout(ok, 7000))]).catch(() => {});
    if (at(l) === "ringing" && !C.stop) C.stop = ring(true);
  }
  function quiet() { clearTimeout(C.tell); if (C.tell) x.unsay(); C.tell = null; C.stop?.(); C.stop = null; }
  function missed(l) { hangUp(false); forget(l); x.toast("Missed a passenger's call"); }
  /** Ends the call here; tell: and there. The job, if there is one, stays the driver's. */
  function hangUp(tell) {
    const l = C.on; if (!l) return;
    quiet(); clearInterval(clock); clearTimeout(C.late);
    C.mic?.getTracks().forEach((t) => t.stop()); if (C.pc) { C.pc.onconnectionstatechange = null; C.pc.close(); } C.sound?.remove();
    Object.assign(C, { on: null, at: "idle", pc: null, mic: null, sound: null, muted: false, play: null });
    if (mine.get() === l.id) mine.set(null);
    x.hush(false); draw();
    if (tell) end(l.line);
    next(l, tell ? 700 : undefined);
  }
  const end = (line, tries = 3) => x.send(GD, { line, action: "end" }).then((r) => { if (r.status >= 500) throw 0; }).catch(() => { if (tries) setTimeout(() => end(line, tries - 1), 1500); });

  async function answer() {
    if (C.at !== "ringing") return;
    const l = C.on, still = () => at(l) === "asking"; quiet(); C.at = "asking"; draw(); next(l);
    try {
      if (!globalThis.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't make calls. Open TaxiDesk in Chrome or Safari.");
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
          clearTimeout(C.late); C.at = "talking"; C.since = Date.now(); pip(); draw(); next(l); if (undecided(l)) x.spots.talking({ id: l.id, line: l.line, place: l.place });
          clearInterval(clock); clock = setInterval(() => { const s = x.box.querySelector("#lnst"); if (s) s.textContent = talk(); }, 1000);
        } else if (pc.connectionState === "failed") failed();
      };
      await pc.setLocalDescription(await pc.createOffer());
      if (pc.iceGatheringState !== "complete") await new Promise((ok) => { const t = setTimeout(ok, 1500); pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); ok(); } }); });
      if (!still()) return;
      const r = await take_it(l, pc.localDescription.sdp, still); if (!r) return;
      mine.set(l.id); C.at = "joining"; l.told = true;
      x.api("line_set", { id: l.id, to: "answered" }).then(() => x.refresh(), () => { l.told = false; });
      C.late = setTimeout(() => { if (at(l) === "joining") failed(); }, 15000);
      draw(); take(l, r); next(l);
    } catch (e) {
      if (at(l) === "idle") return;
      hangUp(e.status !== 409); x.toast(e.message, true); look(l);
    }
  }
  /** Sends the offer. With no reply it may or may not have arrived, so ask how things stand before sending it again. */
  async function take_it(l, offer, still) {
    for (;;) {
      try { const r = await gd(l, "answer", { offer }); l.did++; return still() ? r : null; }
      catch (e) {
        if (!still()) return null;
        if (e.status && e.status < 500) throw e;
      }
      await new Promise((ok) => setTimeout(ok, 700)); if (!still()) return null;
      const r = await gd(l, "look").catch(() => null); if (!still()) return null;
      if (r?.call?.status === "answered") { l.did++; return r; }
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
  function failed() { const j = C.on && isLive(C.on); hangUp(true); x.toast(j ? "The sound didn't connect. The job is still yours." : "Couldn't connect the call.", true); }

  // ---------- the ringing screen ----------
  const talk = () => `Talking · ${mmss((Date.now() - C.since) / 1000)}`;
  const stops = (j) => (j.stops ?? []).map((s) => (typeof s === "string" ? s : s?.address ?? "")).filter(Boolean);
  const price = (j) => j.agreed ? "The price you agreed" : j.price_kind === "fixed" && j.price_pence != null ? `£${(j.price_pence / 100).toFixed(2)}` : "On the meter";
  const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const time = (iso) => new Date(iso).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const later = (j) => j.pickup_at && new Date(j.pickup_at) - Date.now() > 20 * 60000 ? time(j.pickup_at) : "";
  const speaks = (j) => j.language ? `Asked for a driver who speaks ${LANGUAGES[j.language] ?? j.language}` : "";
  function draw() {
    const b = x.box, e = x.esc, small = ["joining", "talking"].includes(C.at), l = C.on, j = l?.job, follow = l?.call?.follow_on === true; b.hidden = C.at === "idle"; b.classList.toggle("talk", small);
    if (b.hidden) { b.innerHTML = ""; return; }
    const km = l.call?.km, far = km == null ? "" : `Customer about ${minutes(l.call.mins, km)} ${follow ? "from your drop-off" : "away"}`;   // mins: in the traffic now, when General Dispatcher could ask
    const trip = j && !small ? `<div class="lntrip"><div><small>Pickup${later(j) ? ` · ${e(later(j))}` : ""}</small><b>${e(j.pickup)}</b></div>${stops(j).map((s) => `<div><small>Stop</small><b>${e(s)}</b></div>`).join("")}
      ${j.dropoff ? `<div><small>Drop-off</small><b>${e(j.dropoff)}</b></div>` : ""}<p><b>${price(j)}</b> · ${count(j.people ?? 1, "passenger")}${j.bags ? ` · ${count(j.bags, "bag")}` : ""}</p>${speaks(j) ? `<p>${e(speaks(j))}</p>` : ""}</div>` : "";
    const place = j || l.call?.place === undefined ? "" : l.call.place ? `<div class="lntrip"><div><small>Passenger is at</small><b>${e(l.call.place)}</b></div></div>` : `<p>Passenger's location isn't known</p>`;   // someone who picked this driver on WhatsApp: stays during the call
    const st = C.at === "ringing" ? (follow ? "If you answer, this job is yours to do next, after the one you're on." : j ? "If you answer, this job is yours." : "Agree the ride and the price with them") : C.at === "talking" ? talk() : "Connecting…";
    b.innerHTML = `<div class="in"><h1>${follow ? "Follow-on job" : C.at === "ringing" ? "Passenger calling" : "Passenger"}</h1>${small || !far ? "" : `<p>${far}</p>`}${trip}${place}<p class="st" id="lnst" role="status">${st}</p>
      ${C.play ? `<button class="rg play" id="lnplay">Tap to hear them</button>` : ""}
      <div class="rgb">${C.at === "ringing" ? `<button class="rg no" id="lnno">Decline</button><button class="rg yes" id="lnyes">Answer</button>`
        : `<button class="rg mute" id="lnmute" aria-pressed="${C.muted}">${C.muted ? "Unmute" : "Mute"}</button><button class="rg no" id="lnend">Hang up</button>`}</div>
      ${C.at === "talking" && undecided(l) ? `<p>Do you want this trip?</p><div class="rgb"><button class="rg mute" id="lnrefuse" ${l.deciding ? "disabled" : ""}>Reject</button><button class="rg yes" id="lntake" ${l.deciding ? "disabled" : ""}>Accept trip</button></div>` : small && j && !follow && l.said ? "<p><b>This trip is yours</b></p>" : ""}</div>`;
    const on = (id, f) => { const el = b.querySelector(id); if (el) el.onclick = f; };
    on("#lnyes", answer); on("#lntake", () => decide(l.id, true)); on("#lnrefuse", () => decide(l.id, false)); on("#lnno", () => { hangUp(true); forget(l); }); on("#lnend", () => hangUp(true));
    on("#lnmute", () => { C.muted = !C.muted; C.mic?.getAudioTracks().forEach((t) => { t.enabled = !C.muted; }); draw(); });
    on("#lnplay", () => { C.play?.(); C.play = null; draw(); });
  }

  // ---------- the job cards ----------
  const card = () => { const all = jobs(); return all.map((l, i) => one(l, i + (x.trip() ? 1 : 0), all.length)).join("") + x.spots.cards(); };
  /** One job. after: how many come before it. The passenger in the cab can see this screen, so a follow-on job's name and notes wait until it's the one they're on. */
  function one(l, after, n) {
    const j = l.job, later_ = !!due(l), e = x.esc, via = stops(j), p = x.taps.get(l.id), nx = NEXT[p?.to ?? j.status], off = l.moving ? "disabled" : "", row = (a, b) => b ? `<span>${a}</span><b>${e(b)}</b>` : "";
    return `<div class="card linejob" data-line="${e(l.id)}"><div style="display:flex;justify-content:space-between;gap:8px"><div><div class="when">${later_ ? "Booked for later" : after ? "Follow-on job" : TITLE[p?.to ?? j.status] ?? TITLE.on_board}</div><div class="r">${l.offer ? "From the dispatcher" : "Passenger call"} · ${e(j.ref)}${later(j) ? ` · ${e(later(j))}` : ""}</div></div><div class="pay">${price(j)}</div></div>
      <div class="route"><div>📍 <b>${e(j.pickup)}</b></div>${via.map((s, i) => `<div>➕ Stop ${i + 1}: ${e(s)}</div>`).join("")}${j.dropoff ? `<div>🏁 ${e(j.dropoff)}</div>` : ""}</div>
      <div class="sum">${row("Passenger", after ? "" : j.passenger_name)}${row("People / bags", `${j.people ?? 1} / ${j.bags ?? 0}`)}${row("Language", j.language && (LANGUAGES[j.language] ?? j.language))}</div>
      ${j.notes && !after ? `<div class="msg"><b>Notes:</b> ${e(j.notes)}</div>` : ""}
      ${later_ ? (after ? "" : `<button class="btn brick bigbtn" data-linestart ${off}>I'm starting this job</button>`) : after ? "" : `<div class="acts" style="justify-content:flex-start">${j.status === "on_board" ? "" : `<button class="btn alt sm" data-linecall>📞 Call passenger</button>`}<button class="btn alt sm" data-linenav>Sat nav</button><button class="btn alt sm" data-lineqr>🌍 Passenger QR</button><a class="btn alt sm" href="${e(x.maps(j.pickup))}" target="_blank" rel="noopener">Maps: pickup</a>
        ${j.dropoff ? `<a class="btn alt sm" href="${e(x.maps(j.dropoff, via))}" target="_blank" rel="noopener">Maps: drop-off</a>` : ""}</div>
      ${x.spots.strip(l.id)}${p ? x.waits(p, NAME[p.to]) : ""}
      ${!nx ? "" : nx[0] === "arrived" ? x.arrive.html(j.pickup_lat, j.pickup_lng, `data-lineto="arrived"`, l.moving) : `<button class="btn brick bigbtn" data-lineto="${nx[0]}" ${off}>${nx[1]}</button>`}`}
      ${j.status === "on_board" || p ? "" : `<button class="btn alt bigbtn" data-lineback ${off}>I can't do this job</button>`}
      <p class="note" style="margin:8px 0 0">${later_ ? `You're free for other work until ${e(time(new Date(due(l)).toISOString()))}. Then you're BUSY for this one. Tap above if you need to set off sooner.` : after ? "It starts when you finish the job you're on. The name and any notes show then." : `You're BUSY until ${n > 1 ? "both jobs are" : "this job is"} done, so no firm offers you other work.${n > 1 || !x.homes().some((h) => h.lines?.agreed) ? "" : " You may be rung for a follow-on job."}`}</p></div>`;
  }
  async function move(l, action, extra, done) {
    if (l.moving) return;
    l.moving = true; const kept = x.taps.get(l.id); if (action === "step" && !(RANK[kept?.to] >= RANK[extra.to])) x.taps.set(l.id, extra.to);   // kept before it's sent
    x.changed();
    try { const r = await gd(l, action, extra); l.did++; if (action === "hand_back" || x.taps.get(l.id)?.to === extra.to) x.taps.drop(l.id); if (here(l)) { l.moving = false; if (action === "hand_back") l.job = null; x.toast(done); take(l, r); x.changed(); next(l); } }
    catch (e) { if (!here(l)) return; l.moving = false; const no = e.status >= 400 && e.status < 500, saved = action === "step" && !no; if (no && action === "step") x.taps.drop(l.id);
      if (!saved || !kept) x.toast(e.status === 409 ? e.message : saved ? "No signal. It's saved, and goes by itself when there's signal." : "That didn't go through. Try again.", !saved); x.changed(); if (e.status === 404) trouble(l, e); else look(l); }
  }
  function wire(root) {
    x.spots.wire(root);
    root.querySelectorAll(".linejob[data-line]").forEach((el) => {
      const l = lines.find((o) => o.id === el.dataset.line), on = (q, f) => el.querySelector(q)?.addEventListener("click", f); if (!l) return;
      el.querySelectorAll("[data-lineto]").forEach((b) => b.onclick = () => { const to = b.dataset.lineto; if (!x.arrive.ok(b)) return;
        if (x.taps.get(l.id)) { x.taps.set(l.id, to); x.changed(); return void look(l); }   // the one before is still waiting: they go in order
        move(l, "step", { to }, to === "done" ? (jobs().length > 1 ? "Job done. Now your follow-on job" : "Job done") : NEXT[to] ? TITLE[to] : "Saved"); });
      on("[data-untap]", () => { x.taps.drop(l.id); x.changed(); });
      on("[data-linestart]", () => { l.started = true; l.told = false; look(l); x.toast("You're BUSY until this job is done"); x.changed(); });
      on("[data-lineback]", () => { if (confirm(`Give ${jobs()[0] === l && !x.trip() ? "this" : "the follow-on"} job back? The desk will find another driver.`)) { if (C.on === l) hangUp(true); move(l, "hand_back", {}, "You've given the job back"); } });
      on("[data-linenav]", () => x.nav(forNav(l)));
      on("[data-lineqr]", () => x.qr());
      on("[data-linecall]", () => x.call({ line: l.id, ref: l.job.ref, tell: (call) => gd(l, "ring", { call }).catch((e) => { throw e.status === 409 ? e : new Error("Can't reach the dispatcher. Check your signal and try again."); }),
        message: () => gd(l, "message").then(() => "Their tracking page isn't open. We're sending them a WhatsApp asking them to call you back. If they don't, ask the dispatcher to ring them.",
          (e) => e.status === 409 ? e.message : "Their tracking page isn't open, so it can't ring. Ask the dispatcher to ring them.") }));
    });
  }
  function forNav(l) {
    const j = l.job, aboard = isAboard(l) && j.dropoff;
    return { line: l.id, pickup: j.pickup, pickup_lat: j.pickup_lat, pickup_lng: j.pickup_lng, dropoff: j.dropoff, vias: stops(j), pob_at: aboard ? "yes" : null, to: aboard ? { lat: j.dropoff_lat, lng: j.dropoff_lng } : null,
      there: j.status === "arrived" || RANK[x.taps.get(l.id)?.to] === 1, drop: j.dropoff ? { lat: j.dropoff_lat, lng: j.dropoff_lng } : null };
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
      <p class="note">From ${x.esc(hs.map((h) => h.company).join(", "))}. They check your badge before the first call. Keep the app open on screen to hear them ring.</p>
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
  const current = () => { const l = x.trip() ? null : jobs().find(isNow); return l ? { id: l.id, status: l.job.status } : null; };
  /** The passenger ringing about one of these jobs (093). Their name only for the job they're on, as on its card: someone else may be in the cab. */
  const who = (ref) => { const l = lines.find((o) => isLive(o) && o.job.ref === ref); return l ? { name: !x.trip() && jobs()[0] === l ? l.job.passenger_name : "", pickup: !x.trip() && jobs()[0] === l ? l.job.pickup : "" } : null; };
  /** The job a payment taken now is for: the one at the pickup or on board, or one finished in the last 5 minutes. */
  const paying = () => { if (x.trip()) return null; const l = lines.find(isAboard) ?? lines.find((o) => o.job?.status === "arrived"); return l ? { id: l.id, ref: l.job.ref } : last && Date.now() - last.at < PAYS ? { id: last.id, ref: last.ref } : null; };
  /** Jobs whose passenger is still to be picked up, and may be sharing where they are */
  const meeting = () => lines.filter((l) => isNow(l) && !isAboard(l)).map((l) => ({ id: l.id, line: l.line }));
  return { home, decide, adopt, meeting, kept, current, who, paying, practice, card, wire, switchCard, wireSwitch, live, count: () => jobs().length + x.spots.count(), has: (ref) => lines.some((l) => isLive(l) && l.job.ref === ref),
    aboard: () => lines.some(isAboard), look: lookAll, busy: () => C.at !== "idle" };
}
