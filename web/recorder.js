// Audio recording for the driver's protection (TaxiCode app). Built to follow ICO guidance on recording in vehicles
// and TfL's description of in-cab audio:
//   - Off by default. It only records when the driver taps Record (a "trigger switch"), never all the time.
//   - Passengers are told: the app says it out loud when recording starts, there's a big "show the passenger" notice,
//     and the driver agrees to display the printed sign (recording-sign.html) in the cab.
//   - Each recording stops by itself after 15 minutes (the driver can start another).
//   - Recordings stay on this phone only. Nothing is uploaded to TaxiCode, TaxiDesk or any firm.
//   - They delete themselves after 28 days. The driver can share one (police, TfL, insurer, a complaint) or delete it.
// Uses MediaRecorder (Chrome, Android, iPhone Safari 14.5+) and IndexedDB on the phone.

const MAX_MS = 15 * 60 * 1000, KEEP_DAYS = 28, OK_KEY = "taxicode_rec_ok_v1";
const ANNOUNCE = "This journey is now being audio recorded, for the safety of everyone in the cab.";

// ---------- storage on the phone ----------
let dbp = null;
function db() {
  dbp ??= new Promise((ok, no) => {
    const r = indexedDB.open("taxicode-recordings", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("recs", { keyPath: "id" });
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  return dbp;
}
async function tx(mode, f) {
  const d = await db();
  return new Promise((ok, no) => { const t = d.transaction("recs", mode), s = t.objectStore("recs"), out = f(s); t.oncomplete = () => ok(out?.result ?? out); t.onerror = () => no(t.error); });
}
const put = (rec) => tx("readwrite", (s) => s.put(rec));
const del = (id) => tx("readwrite", (s) => s.delete(id));
const all = () => tx("readonly", (s) => s.getAll());
async function purge() {
  const old = Date.now() - KEEP_DAYS * 864e5;
  for (const r of await all().catch(() => [])) if (r.at < old) await del(r.id).catch(() => {});
}

// ---------- recording ----------
const R = { mr: null, stream: null, chunks: [], id: null, at: 0, timer: null, tick: null, wake: null };
export const recording = () => !!R.mr;
const pickMime = () => ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg"].find((m) => globalThis.MediaRecorder?.isTypeSupported?.(m)) ?? "";
const extOf = (mime) => mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
const mmss = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder && globalThis.indexedDB);

async function save() {
  if (!R.id || !R.chunks.length) return;
  const mime = R.mr?.mimeType || R.chunks[0]?.type || "audio/webm";
  await put({ id: R.id, at: R.at, ms: Date.now() - R.at, mime, blob: new Blob(R.chunks, { type: mime }) }).catch(() => {});
}

async function start(ui) {
  if (R.mr) return;
  try { R.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true } }); }
  catch (e) { return ui.toast(e.name === "NotAllowedError" ? "Allow the microphone for this app in your phone's settings, then try again." : "The microphone isn't available.", true); }
  const mime = pickMime();
  R.mr = new MediaRecorder(R.stream, mime ? { mimeType: mime } : undefined);
  R.chunks = []; R.at = Date.now(); R.id = `rec-${R.at}`;
  R.mr.ondataavailable = (e) => { if (e.data?.size) { R.chunks.push(e.data); save(); } };   // saved every 10 seconds: a crash keeps what was said
  R.mr.onstop = async () => { await save(); R.stream?.getTracks().forEach((t) => t.stop()); R.mr = null; R.stream = null; R.id = null; bar(ui); };
  R.mr.start(10000);
  R.timer = setTimeout(() => { stop(ui); ui.toast("Recording stopped after 15 minutes and saved. Tap 🎙 to record again."); }, MAX_MS);
  R.tick = setInterval(() => bar(ui), 1000);
  try { R.wake = await navigator.wakeLock?.request("screen"); } catch { R.wake = null; }      // a locked screen can stop it
  bar(ui);
  ui.say?.(ANNOUNCE);
}
function stop(ui) {
  if (!R.mr) return;
  clearTimeout(R.timer); clearInterval(R.tick);
  R.wake?.release?.().catch?.(() => {}); R.wake = null;
  try { R.mr.requestData(); } catch {}
  R.mr.stop();
  ui.toast("Recording saved on this phone only.");
}

// ---------- what the driver sees ----------
const css = `
.recbar{position:fixed;left:10px;right:10px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:60;background:#c81e1e;color:#fff;border-radius:14px;padding:10px 12px;display:flex;gap:10px;align-items:center;box-shadow:0 4px 18px #0005;max-width:580px;margin:0 auto}
.recbar .dot{width:14px;height:14px;border-radius:50%;background:#fff;animation:recp 1s infinite}@keyframes recp{50%{opacity:.25}}
.recbar .t{flex:1;font-weight:800;line-height:1.25}.recbar .t span{display:block;font-weight:500;font-size:13px;opacity:.9}
.recbar button{border:0;border-radius:99px;font-weight:800;min-height:42px;padding:0 14px;background:#fff;color:#c81e1e}
.recbar button.alt{background:#0003;color:#fff}
.recsheet{position:fixed;inset:0;z-index:70;background:#0008;display:grid;align-items:end}
.recsheet>div{background:var(--panel,#fff);color:var(--ink,#111);border-radius:18px 18px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom));max-height:88vh;overflow:auto;max-width:640px;width:100%;margin:0 auto;box-sizing:border-box}
.recsheet h2{margin:0 0 8px}.recsheet ul{margin:6px 0 10px;padding-left:20px}.recsheet li{margin:4px 0}
.recsheet label.ck{display:flex;gap:10px;align-items:flex-start;margin:8px 0;font-weight:600}.recsheet label.ck input{width:22px;height:22px;flex:none;margin-top:1px}
.recitem{border:1px solid var(--line,#ddd);border-radius:12px;padding:10px;margin:8px 0}.recitem audio{width:100%;margin:6px 0}
.recitem .acts{display:flex;gap:8px;flex-wrap:wrap}
.recshow{position:fixed;inset:0;z-index:80;background:#c81e1e;color:#fff;display:grid;place-items:center;text-align:center;padding:24px;font-size:30px;font-weight:800;line-height:1.3}
.recshow small{display:block;font-size:18px;font-weight:500;margin-top:16px;opacity:.9}`;
function addCss() { if (document.getElementById("reccss")) return; const s = document.createElement("style"); s.id = "reccss"; s.textContent = css; document.head.append(s); }

function bar(ui) {
  let b = document.getElementById("recbar");
  ui.button?.classList.toggle("on", !!R.mr);
  if (!R.mr) { b?.remove(); return; }
  if (!b) {
    b = document.createElement("div"); b.id = "recbar"; b.className = "recbar"; b.setAttribute("role", "status");
    b.innerHTML = `<div class="dot"></div><div class="t">Recording sound <span id="rect"></span></div><button class="alt" id="recshowb">Show passenger</button><button id="recstop">Stop</button>`;
    document.body.append(b);
    b.querySelector("#recstop").onclick = () => stop(ui);
    b.querySelector("#recshowb").onclick = () => showPassenger();
  }
  b.querySelector("#rect").textContent = `${mmss(Date.now() - R.at)} of 15:00 · this phone only`;
}
function showPassenger() {
  const s = document.createElement("div"); s.className = "recshow";
  s.innerHTML = `<div>🎙 This journey is being audio recorded<br>for everyone's safety.<small>The recording stays on the driver's phone, is only shared if there's an incident or complaint, and is deleted after ${KEEP_DAYS} days.<br><br>Tap to close</small></div>`;
  s.onclick = () => s.remove(); document.body.append(s);
}

const when = (t) => new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
async function sheet(ui) {
  const agreed = (() => { try { return localStorage.getItem(OK_KEY) === "1"; } catch { return false; } })();
  const recs = (await all().catch(() => [])).sort((a, b) => b.at - a.at);
  const urls = [];
  const s = document.createElement("div"); s.className = "recsheet";
  const close = () => { urls.forEach((u) => URL.revokeObjectURL(u)); s.remove(); };
  const list = recs.length ? recs.map((r) => { const u = URL.createObjectURL(r.blob); urls.push(u);
      return `<div class="recitem" data-id="${r.id}"><b>${when(r.at)}</b> · ${mmss(r.ms)}<audio controls preload="none" src="${u}"></audio>
        <div class="acts"><button class="btn alt sm" data-share>Save or share</button><button class="btn alt sm" data-del>Delete</button></div>
        <div class="r" style="font-size:13px;opacity:.8">Deletes itself ${new Date(r.at + KEEP_DAYS * 864e5).toLocaleDateString("en-GB")}</div></div>`; }).join("")
    : `<p class="note">No recordings on this phone.</p>`;
  s.innerHTML = `<div>
    <h2>🎙 Record for your protection</h2>
    <p>If a journey turns difficult, tap <b>Start recording</b> so you have a record if there's ever a dispute or complaint.</p>
    <ul>
      <li>It only records when you start it, and stops by itself after 15 minutes.</li>
      <li>The app tells the passenger out loud when it starts, and you can show them a notice on screen.</li>
      <li>Recordings stay on <b>this phone only</b>. Nothing is sent to TaxiCode or any circuit.</li>
      <li>They delete themselves after ${KEEP_DAYS} days unless you save one first.</li>
    </ul>
    ${agreed ? "" : `<p class="note">The law (UK GDPR) makes you responsible for recordings you make. Before your first one, please agree:</p>
    <label class="ck"><input type="checkbox" id="ck1">I'll display the "audio may be recorded" sign where passengers can see it.</label>
    <label class="ck"><input type="checkbox" id="ck2">I'll only record when there's a reason (a threat, abuse, a dispute), not every journey.</label>
    <label class="ck"><input type="checkbox" id="ck3">I'll only share a recording with the police, TfL, my insurer or my circuit about an incident, and give a passenger a copy of their own recording if they ask.</label>
    <p class="note"><a href="recording-sign.html" target="_blank" rel="noopener">Print the sign for your cab</a></p>`}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 4px"><button class="btn brick bigbtn" id="recgo" style="flex:1">Start recording</button><button class="btn alt" id="recx">Close</button></div>
    <h3 style="margin:18px 0 4px">On this phone</h3>${list}
    ${agreed ? `<p class="note" style="margin-top:10px"><a href="recording-sign.html" target="_blank" rel="noopener">Print the sign for your cab</a></p>` : ""}
  </div>`;
  document.body.append(s);
  s.onclick = (e) => { if (e.target === s) close(); };
  s.querySelector("#recx").onclick = close;
  s.querySelector("#recgo").onclick = () => {
    if (!agreed) {
      if (!["#ck1", "#ck2", "#ck3"].every((q) => s.querySelector(q).checked)) return ui.toast("Tick all three to start.", true);
      try { localStorage.setItem(OK_KEY, "1"); } catch {}
    }
    close(); start(ui);
  };
  s.querySelectorAll(".recitem").forEach((el) => {
    const r = recs.find((x) => x.id === el.dataset.id);
    el.querySelector("[data-del]").onclick = async () => { if (!confirm("Delete this recording? It can't be got back.")) return; await del(r.id); el.remove(); };
    el.querySelector("[data-share]").onclick = async () => {
      const name = `taxicode-recording-${new Date(r.at).toISOString().slice(0, 16).replace(/[:T]/g, "-")}.${extOf(r.mime)}`;
      const file = new File([r.blob], name, { type: r.mime });
      if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: "Cab recording" }); return; } catch { /* cancelled */ return; } }
      const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };
  });
}

/** Wires the 🎙 button. ui: {button, toast(msg, bad), say(text)} */
export function initRecorder(ui) {
  addCss(); purge();
  ui.button.onclick = () => (R.mr ? stop(ui) : sheet(ui));
  addEventListener("pagehide", () => { if (R.mr) save(); });
}
