// A passenger's call from General Dispatcher ringing in the driver app (081), and the job that comes with it.
// CabDesk only hands the app a secret "line" for the call. With it the app talks straight to General Dispatcher: is it still
// ringing, answer, hang up, move the job on. The sound goes straight between this device and their phone server (WebRTC, no
// LiveKit). Answering takes the job, so nothing here ever answers by itself: only a tap on Answer does.
// The line, the passenger's name and the notes stay in this page's memory: never saved, never logged, never sent to CabDesk.
import { askMic, mmss, pip, ring } from "./app-call.js";
import { LANGUAGES } from "./languages.js";

const GD = "https://ylvvifxxhmabmxsvpsea.supabase.co/functions/v1/driver-line";   // fixed: never taken from a request
const EVERY = { ringing: 1000, asking: 1000, joining: 400, talking: 2000, job: 20000 };
const LIVE = ["allocated", "arrived", "on_board"], NEXT = { allocated: ["arrived", "Arrived"], arrived: ["on_board", "Passenger on board"], on_board: ["done", "Job done"] };
const TITLE = { allocated: "Go to the pickup", arrived: "At the pickup", on_board: "Passenger on board" };
const MINE = "cabdesk.lineCall";   // which call this device answered (CabDesk's id for it, not the line), to tidy up after a reload

/** x: { box, sb, api, send(url, body) → {status, j}, esc, toast, homes(), free(), hush(yes), alert(title, body), beep(), where(), changed(), jobShown(job), maps(q, via), refresh() } */
export function makeLine(x) {
  // at: idle, ringing, asking (for the microphone, then for the call), joining (waiting for the sound), talking. A job can be live in any of them.
  const L = { id: null, line: null, told: false, call: null, job: null, at: "idle", until: 0, stop: null, pc: null, mic: null, sound: null, since: 0, muted: false, play: null, late: null, moving: false };
  const chans = new Map(), over = new Set();
  let timer = null, looking = null, picking = false, clock = null, did = 0;   // did: actions so far, so a look that was already on its way can't undo one
  const live = () => LIVE.includes(L.job?.status);
  const mine = { get: () => { try { return localStorage.getItem(MINE); } catch { return null; } }, set: (v) => { try { v ? localStorage.setItem(MINE, v) : localStorage.removeItem(MINE); } catch {} } };

  // ---------- talking to General Dispatcher ----------
  async function gd(action, extra = {}) {
    let t; const r = await Promise.race([x.send(GD, { line: L.line, action, ...extra }), new Promise((_, no) => { t = setTimeout(() => no(new Error("slow")), action === "look" ? 5000 : 8000); })])
      .catch(() => ({ status: 0 })).finally(() => clearTimeout(t));
    if (r.status >= 200 && r.status < 300 && r.j?.ok) return r.j;
    throw Object.assign(new Error(r.status === 409 && r.j?.error ? r.j.error : "Can't reach the dispatcher. Trying again."), { status: r.status });
  }
  function next(ms) { clearTimeout(timer); timer = L.line ? setTimeout(look, ms ?? EVERY[L.at] ?? EVERY.job) : null; }
  /** How do things stand? One at a time; each look books the next. */
  function look() {
    if (!L.line) return Promise.resolve();
    return looking ??= (async () => {
      const id = L.id, n = did;
      try { const at = live() ? x.where() : null, r = await gd("look", at ?? {}); if (L.id === id && n === did) take(r); }
      catch (e) { if (L.id === id) trouble(e); }
      finally { looking = null; if (L.id === id) next(); }
    })();
  }
  function trouble(e) {
    if (e.status === 404) { const had = live(); hangUp(false); forget(); if (had) x.toast("This job has ended", true); return; }
    if (e.status === 400) console.error("driver-line: the request was refused (400)");
    if (L.at === "ringing" && Date.now() > L.until) missed();   // no signal: the screen stays, and the next look tries again
  }

  /** What General Dispatcher says is so. */
  function take(r) {
    const was = L.job, st = r.call?.status, wasLive = live();
    L.call = r.call ?? null; L.job = r.job ?? null;
    if (st === "ringing") {
      L.until = Date.now() + Math.max(0, Number(r.call.left) || 0) * 1000;
      if (L.at === "idle") start(); else if (L.at === "ringing" && Date.now() >= L.until) missed();
    } else if (st === "answered") {
      if (L.at === "ringing") { quiet(); L.at = "idle"; x.hush(false); draw(); x.toast("Answered on your other device"); }
      else if (L.at === "joining") joined(r.call.answer);
      else if (L.at === "idle" && mine.get() === L.id) { mine.set(null); gd("end").catch(() => {}); }   // this page was reloaded in the middle of the call: the sound is gone
    } else if (L.at !== "idle") {
      const how = L.at; hangUp(false);
      x.toast(how === "talking" ? "The passenger has hung up" : st === "gone" ? "Another driver answered first" : st === "missed" && how === "ringing" ? "Missed a passenger's call" : "They've rung off");
    }
    if (live()) {
      if (!L.told) { L.told = true; x.api("line_set", { id: L.id, to: "answered" }).then(() => x.refresh(), () => { L.told = false; }); }
      if (!wasLive) x.jobShown(L.job);
    } else if (wasLive && L.job?.status !== "done") { x.beep(); x.alert("Job cancelled", "Open TaxiDesk"); x.toast(L.job?.status === "cancelled" ? "The passenger's job was cancelled" : "This job isn't yours any more", true); }
    if (JSON.stringify(was) !== JSON.stringify(L.job)) x.changed();
    if (L.at === "idle" && !live() && !["ringing", "answered"].includes(st)) forget();
  }
  /** Finished with this line: CabDesk forgets it and undoes Busy. */
  function forget() {
    const id = L.id; if (!id) return;
    clearTimeout(timer); over.add(id); if (mine.get() === id) mine.set(null);
    Object.assign(L, { id: null, line: null, told: false, call: null, job: null, moving: false });
    x.changed(); tellOver(id);
  }
  const tellOver = (id, tries = 4) => x.api("line_set", { id, to: "over" }).then(() => x.refresh(), () => tries && setTimeout(() => tellOver(id, tries - 1), 5000));

  // ---------- the call ----------
  function start() {
    if (over.has(L.id)) return;
    if (!x.free()) { gd("end").catch(() => {}); return forget(); }   // a passenger is using the screen, or another call is on
    L.at = "ringing"; L.stop = ring(true); x.hush(true); draw();
    x.alert("Passenger calling", "Open TaxiDesk to answer");
  }
  function quiet() { L.stop?.(); L.stop = null; }
  function missed() { hangUp(false); forget(); x.toast("Missed a passenger's call"); }
  /** Ends the call here; tell: and there. The job, if there is one, stays the driver's. */
  function hangUp(tell) {
    quiet(); clearInterval(clock); clearTimeout(L.late);
    L.mic?.getTracks().forEach((t) => t.stop()); if (L.pc) { L.pc.onconnectionstatechange = null; L.pc.close(); } L.sound?.remove();
    const on = L.at !== "idle"; Object.assign(L, { at: "idle", pc: null, mic: null, sound: null, muted: false, play: null });
    if (mine.get() === L.id) mine.set(null);
    if (on) { x.hush(false); draw(); }
    if (tell) end(L.line);
    next(tell ? 700 : undefined);
  }
  const end = (line, tries = 3) => x.send(GD, { line, action: "end" }).then((r) => { if (r.status >= 500) throw 0; }).catch(() => { if (tries) setTimeout(() => end(line, tries - 1), 1500); });

  async function answer() {
    if (L.at !== "ringing") return;
    const id = L.id, here = () => L.id === id && L.at === "asking"; quiet(); L.at = "asking"; draw(); next();
    try {
      if (!globalThis.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't make calls. Open TaxiDesk in Chrome or Safari.");
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .catch((e) => { throw new Error(e.name === "NotFoundError" ? "No microphone found on this device." : "Allow the microphone for TaxiDesk, then you can answer calls."); });
      if (!here()) return mic.getTracks().forEach((t) => t.stop());   // they rang off while the phone was asking
      L.mic = mic; const pc = L.pc = new RTCPeerConnection({ iceServers: [] });
      mic.getTracks().forEach((t) => pc.addTrack(t, mic));
      pc.ontrack = ({ track }) => {
        const s = L.sound = Object.assign(document.createElement("audio"), { autoplay: true, hidden: true, srcObject: new MediaStream([track]) });
        s.setAttribute("playsinline", ""); document.body.append(s); s.play().catch((e) => { if (e.name === "NotAllowedError" && L.sound === s) { L.play = () => s.play().catch(() => {}); draw(); } });
      };
      pc.onconnectionstatechange = () => {
        if (L.pc !== pc) return;
        if (pc.connectionState === "connected" && L.at !== "talking") {
          clearTimeout(L.late); L.at = "talking"; L.since = Date.now(); pip(); draw(); next();
          clearInterval(clock); clock = setInterval(() => { const s = x.box.querySelector("#lnst"); if (s) s.textContent = talk(); }, 1000);
        } else if (pc.connectionState === "failed") failed();
      };
      await pc.setLocalDescription(await pc.createOffer());
      if (pc.iceGatheringState !== "complete") await new Promise((ok) => { const t = setTimeout(ok, 1500); pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); ok(); } }); });
      if (!here()) return;
      const r = await take_it(pc.localDescription.sdp, here); if (!r) return;
      mine.set(id); L.at = "joining"; L.told = true;
      x.api("line_set", { id, to: "answered" }).then(() => x.refresh(), () => { if (L.id === id) L.told = false; });
      L.late = setTimeout(() => { if (L.id === id && L.at === "joining") failed(); }, 15000);
      draw(); take(r); next();
    } catch (e) {
      if (L.id !== id || L.at === "idle") return;
      hangUp(e.status !== 409); x.toast(e.message, true); look();
    }
  }
  /** Sends the offer. With no reply it may or may not have arrived, so ask how things stand before sending it again. */
  async function take_it(offer, here) {
    for (;;) {
      try { const r = await gd("answer", { offer }); did++; return here() ? r : null; }
      catch (e) {
        if (!here()) return null;
        if (e.status && e.status < 500) throw e;
      }
      await new Promise((ok) => setTimeout(ok, 700)); if (!here()) return null;
      const r = await gd("look").catch(() => null); if (!here()) return null;
      if (r?.call?.status === "answered") { did++; return r; }
      if (r && r.call?.status !== "ringing") throw new Error(r.call?.status === "gone" ? "Another driver answered first" : "They've rung off");
      if (Date.now() > L.until + 5000) throw new Error("No signal, so the call didn't connect.");
    }
  }
  function joined(sdp) {
    const pc = L.pc; if (!sdp || !pc || pc.remoteDescription || pc.signalingState !== "have-local-offer" || pc.setting) return;
    pc.setting = true; pc.setRemoteDescription({ type: "answer", sdp }).catch(() => { if (L.pc === pc) failed(); });
  }
  function failed() { const j = live(); hangUp(true); x.toast(j ? "The sound didn't connect. The job is still yours." : "Couldn't connect the call.", true); }

  // ---------- the ringing screen ----------
  const talk = () => `Talking · ${mmss((Date.now() - L.since) / 1000)}`;
  const stops = (j) => (j.stops ?? []).map((s) => (typeof s === "string" ? s : s?.address ?? "")).filter(Boolean);
  const price = (j) => j.price_kind === "fixed" && j.price_pence != null ? `£${(j.price_pence / 100).toFixed(2)}` : "On the meter";
  const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const time = (iso) => new Date(iso).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const later = (j) => j.pickup_at && new Date(j.pickup_at) - Date.now() > 20 * 60000 ? time(j.pickup_at) : "";
  const speaks = (j) => j.language ? `Asked for a driver who speaks ${LANGUAGES[j.language] ?? j.language}` : "";
  function draw() {
    const b = x.box, e = x.esc, small = ["joining", "talking"].includes(L.at), j = L.job; b.hidden = L.at === "idle"; b.classList.toggle("talk", small);
    if (b.hidden) { b.innerHTML = ""; return; }
    const mi = L.call?.km == null ? null : L.call.km / 1.609344, far = mi == null ? "" : mi < 0.2 ? "Very close to you" : `${mi.toFixed(1)} miles away`;
    const trip = j && !small ? `<div class="lntrip"><div><small>Pickup${later(j) ? ` · ${e(later(j))}` : ""}</small><b>${e(j.pickup)}</b></div>${stops(j).map((s) => `<div><small>Stop</small><b>${e(s)}</b></div>`).join("")}
      ${j.dropoff ? `<div><small>Drop-off</small><b>${e(j.dropoff)}</b></div>` : ""}<p><b>${price(j)}</b> · ${count(j.people ?? 1, "passenger")}${j.bags ? ` · ${count(j.bags, "bag")}` : ""}</p>${speaks(j) ? `<p>${e(speaks(j))}</p>` : ""}</div>` : "";
    const st = L.at === "ringing" ? (j ? "If you answer, this job is yours." : "Agree the ride and the price with them") : L.at === "talking" ? talk() : "Connecting…";
    b.innerHTML = `<div class="in"><h1>${L.at === "ringing" ? "Passenger calling" : "Passenger"}</h1>${small ? "" : `<p>${far}</p>`}${trip}<p class="st" id="lnst" role="status">${st}</p>
      ${L.play ? `<button class="rg play" id="lnplay">Tap to hear them</button>` : ""}
      <div class="rgb">${L.at === "ringing" ? `<button class="rg no" id="lnno">Decline</button><button class="rg yes" id="lnyes">Answer</button>`
        : `<button class="rg mute" id="lnmute" aria-pressed="${L.muted}">${L.muted ? "Unmute" : "Mute"}</button><button class="rg no" id="lnend">Hang up</button>`}</div></div>`;
    const on = (id, f) => { const el = b.querySelector(id); if (el) el.onclick = f; };
    on("#lnyes", answer); on("#lnno", () => { hangUp(true); forget(); }); on("#lnend", () => hangUp(true));
    on("#lnmute", () => { L.muted = !L.muted; L.mic?.getAudioTracks().forEach((t) => { t.enabled = !L.muted; }); draw(); });
    on("#lnplay", () => { L.play?.(); L.play = null; draw(); });
  }

  // ---------- the job card ----------
  function card() {
    const j = L.job; if (!live()) return "";
    const e = x.esc, via = stops(j), nx = NEXT[j.status], row = (a, b) => b ? `<span>${a}</span><b>${e(b)}</b>` : "";
    return `<div class="card linejob"><div style="display:flex;justify-content:space-between;gap:8px"><div><div class="when">${TITLE[j.status]}</div><div class="r">Passenger call · ${e(j.ref)}${later(j) ? ` · ${e(later(j))}` : ""}</div></div><div class="pay">${price(j)}</div></div>
      <div class="route"><div>📍 <b>${e(j.pickup)}</b></div>${via.map((s, i) => `<div>➕ Stop ${i + 1}: ${e(s)}</div>`).join("")}${j.dropoff ? `<div>🏁 ${e(j.dropoff)}</div>` : ""}</div>
      <div class="sum">${row("Passenger", j.passenger_name)}${row("People / bags", `${j.people ?? 1} / ${j.bags ?? 0}`)}${row("Language", j.language && (LANGUAGES[j.language] ?? j.language))}</div>
      ${j.notes ? `<div class="msg"><b>Notes:</b> ${e(j.notes)}</div>` : ""}
      <div class="acts" style="justify-content:flex-start"><button class="btn alt sm" data-linenav>Sat nav</button><a class="btn alt sm" href="${e(x.maps(j.pickup))}" target="_blank" rel="noopener">Maps: pickup</a>
        ${j.dropoff ? `<a class="btn alt sm" href="${e(x.maps(j.dropoff, via))}" target="_blank" rel="noopener">Maps: drop-off</a>` : ""}</div>
      <button class="btn brick bigbtn" data-lineto="${nx[0]}" ${L.moving ? "disabled" : ""}>${nx[1]}</button>
      ${j.status === "on_board" ? "" : `<button class="btn alt bigbtn" data-lineback ${L.moving ? "disabled" : ""}>I can't do this job</button>`}
      <p class="note" style="margin:8px 0 0">You're BUSY until this job is done, so no firm offers you other work.</p></div>`;
  }
  async function move(action, extra, done) {
    if (L.moving) return;
    const id = L.id; L.moving = true; x.changed();
    try { const r = await gd(action, extra); did++; if (L.id === id) { L.moving = false; if (action === "hand_back") L.job = null; x.toast(done); take(r); x.changed(); next(); } }
    catch (e) { if (L.id !== id) return; L.moving = false; x.toast(e.status === 409 ? e.message : "That didn't go through. Try again.", true); x.changed(); if (e.status === 404) trouble(e); else look(); }
  }
  function wire(root) {
    root.querySelector("[data-lineto]")?.addEventListener("click", (ev) => { const to = ev.currentTarget.dataset.lineto; move("step", { to }, to === "done" ? "Job done" : NEXT[to] ? TITLE[to] : "Saved"); });
    root.querySelector("[data-lineback]")?.addEventListener("click", () => { if (confirm("Give this job back? The desk will find another driver.")) { if (L.at !== "idle") hangUp(true); move("hand_back", {}, "You've given the job back"); } });
    root.querySelector("[data-linenav]")?.addEventListener("click", () => {
      const j = L.job, on = j.status === "on_board" && j.dropoff;
      x.nav({ pickup: j.pickup, pickup_lat: j.pickup_lat, pickup_lng: j.pickup_lng, dropoff: j.dropoff, vias: stops(j), pob_at: on ? "yes" : null, to: on ? { lat: j.dropoff_lat, lng: j.dropoff_lng } : null });
    });
  }

  // ---------- hearing about a call ----------
  async function pick() {   // CabDesk has a line for this driver: fetch it and see how it stands
    if (L.line) return look();
    if (picking) return; picking = true;
    try { const { call: c } = await x.api("line_get"); if (c && !L.line && !over.has(c.id)) { Object.assign(L, { id: c.id, line: c.line, told: c.answered }); await look(); } }
    catch {} finally { picking = false; }
  }
  /** After every home check: listen on the driver's channels, and pick up a call that's waiting (or a job, after a restart). */
  function home() {
    const hs = x.homes().map((h) => h.lines).filter((l) => l?.on), want = new Set(hs.filter((l) => l.agreed).map((l) => l.topic).filter(Boolean));
    for (const [t, ch] of chans) if (!want.has(t)) { x.sb.removeChannel(ch); chans.delete(t); }
    for (const t of want) if (!chans.has(t)) chans.set(t, x.sb.channel(`ring-${t}`).on("broadcast", { event: "look" }, pick).subscribe());
    if (!L.line && hs.some((l) => l.waiting)) pick();
  }

  // ---------- the switch (Me tab) ----------
  function switchCard() {
    const hs = x.homes().filter((h) => h.lines?.on); if (!hs.length) return "";
    const yes = hs.some((h) => h.lines.agreed);
    return `<div class="card"><h2>Passenger calls with a job</h2>
      <p>${yes ? "On. When a passenger near you is on the phone and wants a cab, this app rings while you're ON and free." : "When a passenger near you is on the phone and wants a cab, this app can ring so you can talk to them and take the job."}</p>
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
  return { home, card, wire, switchCard, wireSwitch, live, aboard: () => L.job?.status === "on_board", look, busy: () => L.at !== "idle" };
}
