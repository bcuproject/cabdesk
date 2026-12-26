// Test page: OpenAI's live translator beside the cab's own, on the same microphone. Platform admins only (the server
// checks). A test stops by itself after 3 minutes, or after 30 seconds of quiet, because OpenAI charges by the minute.
// Nothing said here is saved.
import "./vendor/supabase-2.119.2.js";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const sb = globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, storageKey: "cabdesk-admin-auth", detectSessionInUrl: false } });
const $ = (s) => document.querySelector(s);
const TO = [["en", "English", "en-GB"], ["fr", "French", "fr-FR"], ["es", "Spanish", "es-ES"], ["de", "German", "de-DE"], ["it", "Italian", "it-IT"],
  ["pt", "Portuguese", "pt-PT"], ["ru", "Russian", "ru-RU"], ["zh", "Chinese", "zh-CN"], ["ja", "Japanese", "ja-JP"], ["ko", "Korean", "ko-KR"],
  ["hi", "Hindi", "hi-IN"], ["id", "Indonesian", "id-ID"], ["vi", "Vietnamese", "vi-VN"]];
$("#to").innerHTML = TO.map(([c, n]) => `<option value="${c}">${n}</option>`).join("");

const MAX_MS = 180_000, QUIET_MS = 30_000, END_MS = 1100, EARLY_MS = 500;
const X = { on: false, n: 0 };
const msg = (t) => ($("#msg").textContent = t);

async function call(action, body) {
  const { data: { session } } = await sb.auth.getSession();
  const r = await fetch(`${SUPABASE_URL}/functions/v1/dispatch`, { method: "POST", body: JSON.stringify({ action, ...body }),
    headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: `Bearer ${session?.access_token}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Failed (${r.status})`);
  return j;
}
function row(box) {
  const d = document.createElement("div"); d.className = "say"; d.innerHTML = `<div class="big"></div><div class="orig"></div><div class="ms"></div>`;
  $(box).prepend(d); return { big: d.children[0], orig: d.children[1], ms: d.children[2], el: d };
}
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

// ---- the cab's own way: cut at each pause, with the head start the tablet has ----
function newRec(stream) {
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : {}), parts = []; let waiting = null;
  const blob = () => new Blob(parts, { type: rec.mimeType || type });
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); waiting?.(blob()); waiting = null; };
  rec.done = new Promise((ok) => { rec.onstop = () => ok(blob()); });
  rec.soFar = () => new Promise((ok) => { waiting = ok; rec.requestData(); });
  rec.start(); return rec;
}
const b64 = (blob) => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.readAsDataURL(blob); });
const ask = async (blob) => call("live_compare", { audio: await b64(blob), mime: blob.type, to: TO.find(([c]) => c === X.to)[2] });
function tick() {
  if (!X.on) return;
  const a = new Float32Array(X.an.fftSize); X.an.getFloatTimeDomainData(a); let x = 0; for (const v of a) x += v * v;
  const l = Math.sqrt(x / a.length), now = Date.now(), left = Math.max(0, MAX_MS - (now - X.at));
  $("#left").textContent = `${Math.ceil(left / 1000)} s left`;
  if (!left) return stop("The 3 minutes are up. Press Start to go again.");
  if (now - X.heardAt > QUIET_MS) return stop("Stopped after 30 seconds of quiet, so it doesn't cost anything while nobody talks.");
  if (!X.speech) X.floor = X.floor * 0.97 + Math.min(l, 0.2) * 0.03;
  if (l > Math.max(0.013, X.floor * 1.7)) { X.early = null; X.lastSound = now; }
  if (l > Math.max(0.02, X.floor * 2.5)) { if (!X.speech) { X.speech = true; X.speechAt = now; liveNext(now); } X.lastVoice = X.heardAt = now; }
  const talked = X.lastVoice - X.speechAt > 600;
  if (X.speech && talked && !X.early && X.earlyN < 3 && now - X.lastSound > EARLY_MS && /webm/.test(X.rec.mimeType)) {
    X.earlyN++; X.early = X.rec.soFar().then(ask); X.early.catch(() => {});
  }
  if (X.speech && (now - X.lastVoice > END_MS || now - X.speechAt > 20_000)) cut(talked);
  else if (!X.speech && now - X.recAt > 12_000) cut(false);
}
function cut(send) {
  const old = X.rec, early = X.early, ended = X.lastVoice, run = X.n;
  X.speech = false; X.early = null; X.earlyN = 0; X.rec = newRec(X.stream); X.recAt = Date.now(); old.stop();
  if (!send) return;
  const r = row("#ours"); r.big.textContent = "…";
  (early ? early.catch(() => old.done.then(ask)) : old.done.then(ask)).then((j) => {
    r.big.textContent = j.text; r.orig.textContent = j.heard; r.ms.textContent = `Ready ${secs(Date.now() - ended)} after they stopped talking`;
    if (X.on && run === X.n && $("#hear").value === "ours" && globalThis.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(j.text), lang = TO.find(([c]) => c === X.to)[2];
      u.lang = lang; u.voice = speechSynthesis.getVoices().find((v) => v.lang.split(/[-_]/)[0] === X.to) ?? null; speechSynthesis.speak(u);
    }
  }, (e) => { if (/catch that/i.test(e.message)) r.el.remove(); else { r.big.textContent = ""; r.orig.textContent = e.message; } });
}

// ---- OpenAI's way: the microphone goes straight to it, and words and speech come back as they talk ----
function liveNext(now) { X.next = { at: now }; }   // they've started a new bit of speech: the next words back start a new row
function liveEvent(e) {
  let m; try { m = JSON.parse(e.data); } catch { return; }
  if (m.type === "session.closed") return X.closed?.();
  if (m.type === "error") return msg(`OpenAI: ${m.error?.message ?? "something went wrong"}`);
  if (m.type === "session.input_transcript.delta") { if (X.row) X.row.orig.textContent += m.delta ?? ""; else X.pre = (X.pre ?? "") + (m.delta ?? ""); return; }
  if (m.type !== "session.output_transcript.delta") return;
  if (!X.row || (X.next && Date.now() - X.lastLive > 1500)) {
    X.row = row("#live"); X.row.orig.textContent = X.pre ?? ""; X.pre = "";
    if (X.next) X.row.ms.textContent = `First words ${secs(Date.now() - X.next.at)} after they started talking`;
    X.next = null;
  }
  X.lastLive = Date.now(); X.row.big.textContent += m.delta ?? "";
}
function whyNot(status, e = {}) {   // OpenAI's reason, in plain words
  if (e?.type === "insufficient_quota" || /credit|quota|billing/.test(e?.code ?? "")) return "Your OpenAI account has no credit left. Add some on OpenAI's billing page (platform.openai.com/settings/organization/billing), then press Start again.";
  if (status === 429) return "OpenAI is getting too many requests just now. Wait a minute, then press Start again.";
  return `OpenAI couldn't start (${status})${e?.message ? `: ${e.message}` : "."}`;
}
async function liveStart(run) {
  const { pass } = await call("live_pass", { to: X.to });
  if (run !== X.n) return;
  const pc = X.pc = new RTCPeerConnection();
  pc.ontrack = (e) => { X.audio.srcObject = e.streams[0] ?? new MediaStream([e.track]); X.audio.play().catch(() => {}); };
  pc.onconnectionstatechange = () => { if (pc === X.pc && pc.connectionState === "failed") msg("The line to OpenAI dropped. Press Stop, then Start."); };
  X.stream.getAudioTracks().forEach((t) => pc.addTrack(t, X.stream));
  X.dc = pc.createDataChannel("oai-events"); X.dc.onmessage = liveEvent;
  await pc.setLocalDescription(await pc.createOffer());
  const r = await fetch("https://api.openai.com/v1/realtime/translations/calls", { method: "POST", body: pc.localDescription.sdp,
    headers: { Authorization: `Bearer ${pass}`, "Content-Type": "application/sdp" } });
  if (!r.ok) throw new Error(whyNot(r.status, (await r.json().catch(() => ({}))).error));
  const sdp = await r.text();
  if (run !== X.n) return pc.close();
  await pc.setRemoteDescription({ type: "answer", sdp });
}
const mute = () => { if (X.audio) X.audio.muted = $("#hear").value !== "live"; if ($("#hear").value !== "ours") globalThis.speechSynthesis?.cancel(); };
$("#hear").onchange = mute;

async function start() {
  msg(""); $("#go").disabled = true; const run = ++X.n;
  try {
    X.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch { $("#go").disabled = false; return msg("Allow the microphone for this page, then press Start."); }
  try {
    $("#ours").replaceChildren(); $("#live").replaceChildren();   // only this test's lines, all in the language picked
    X.to = $("#to").value; X.audio ??= new Audio(); mute();
    X.ctx ??= new AudioContext(); await X.ctx.resume();
    X.an = X.ctx.createAnalyser(); X.an.fftSize = 1024; X.ctx.createMediaStreamSource(X.stream).connect(X.an);
    Object.assign(X, { row: null, next: null, pre: "", lastLive: 0 });
    await liveStart(run);
    const now = Date.now();
    Object.assign(X, { on: true, at: now, heardAt: now, recAt: now, speech: false, speechAt: 0, lastVoice: 0, lastSound: now, floor: 0.01, early: null, earlyN: 0, rec: newRec(X.stream) });
    X.timer = setInterval(tick, 100); $("#to").disabled = true;
    $("#go").textContent = "Stop"; $("#go").classList.add("on");
  } catch (e) { stop(e.message); }
  $("#go").disabled = false;
}
function stop(why = "") {
  const { pc, dc, stream, rec } = X, mins = X.on ? (Date.now() - X.at) / 60_000 : 0;
  X.n++; X.on = false; clearInterval(X.timer); X.pc = X.dc = null;
  if (rec?.state === "recording") rec.stop();
  stream?.getTracks().forEach((t) => t.stop());   // the microphone goes off at once
  if (pc) {   // tell OpenAI we've finished, let the last words arrive, then hang up (within 3 seconds whatever happens)
    const end = () => pc.close(), t = setTimeout(end, 3000); X.closed = () => { clearTimeout(t); end(); };
    try { dc.send(JSON.stringify({ type: "session.close" })); } catch { X.closed(); }
  }
  if (mins) $("#cost").textContent = `Last test: ${secs(mins * 60_000)}, about $${(mins * 0.034).toFixed(3)}`;
  $("#go").textContent = "Start the test"; $("#go").classList.remove("on"); $("#to").disabled = false; $("#left").textContent = ""; msg(why);
}
$("#go").onclick = () => (X.on ? stop() : start());
addEventListener("pagehide", () => { if (X.on || X.pc) { stop(); } });
document.addEventListener("visibilitychange", () => { if (document.hidden && X.on) stop("Stopped because the page was hidden."); });

const { data: { session } } = await sb.auth.getSession();
const { data: ok } = session ? await sb.rpc("is_platform_admin") : { data: false };
$(ok ? "#ui" : "#out").hidden = false;
