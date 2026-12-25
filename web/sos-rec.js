// Emergency sound recording linked to SOS. SWITCHED OFF for everyone (SOS_RECORDING in config.js) until TfL has said it's
// OK: their rules say sound recording in a cab is normally off, and need approved equipment and signs for passengers.
// When it's on: it starts only after the driver holds SOS, a red bar shows it's recording the whole time, and it stops by
// itself after 3 minutes (or on Stop, or I'm OK). The recording stays on this device, for the driver to give to the police.
// It is never sent to the office, the firm or our server, and nobody can start it or listen in from anywhere else.
export const LIMIT_MS = 3 * 60000;

const open = () => new Promise((ok, no) => {
  const r = indexedDB.open("cabdesk-sos", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("rec", { keyPath: "id" });
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run(mode, fn) {
  const db = await open();
  try { return await new Promise((ok, no) => { const t = db.transaction("rec", mode), q = fn(t.objectStore("rec")); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); }); }
  finally { db.close(); }
}
export const recordings = async () => (await run("readonly", (s) => s.getAll())).sort((a, b) => b.id - a.id);
export const removeRecording = (id) => run("readwrite", (s) => s.delete(id));

/** One recorder for the page. on: the switch. changed(): called when a recording has been saved. */
export function makeSosRec({ on, limit = LIMIT_MS, toast, changed = () => {} }) {
  let cur = null;
  const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  function bar() {
    let b = document.getElementById("sosrec");
    if (!cur) return b?.remove();
    if (!b) {
      b = document.createElement("div"); b.id = "sosrec"; b.setAttribute("role", "status");
      b.innerHTML = `<i></i><span><b>SOUND IS BEING RECORDED</b> SOS emergency · stops in <u></u></span><button>Stop</button>`;
      b.querySelector("button").onclick = stop; document.body.append(b);
    }
    b.querySelector("u").textContent = mmss(Math.max(0, cur.ends - Date.now()));
  }
  // Never throws and never waits for anything the SOS needs: the SOS itself has already gone.
  async function start() {
    if (!on || cur) return;
    const me = cur = { ends: Date.now() + limit, parts: [], id: Date.now() };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (cur !== me) return stream.getTracks().forEach((t) => t.stop());   // I'm OK came first
      me.stream = stream; me.ends = Date.now() + limit;
      const rec = me.rec = new MediaRecorder(stream);
      const save = () => run("readwrite", (s) => s.put({ id: me.id, ms: Date.now() - me.id, blob: new Blob(me.parts, { type: rec.mimeType }) }));
      rec.ondataavailable = (e) => { if (e.data.size) { me.parts.push(e.data); me.saved = save().catch(() => { me.bad = true; }); } };   // every 5 seconds, in case the tablet goes off
      rec.onstop = async () => { await me.saved; toast(me.bad ? "The SOS recording couldn't be saved on this device." : "SOS recording saved on this device. It's in Me.", !!me.bad); changed(); };
      rec.start(5000);
      me.timer = setInterval(() => { if (Date.now() >= me.ends) stop(); else bar(); }, 500); bar();
    } catch { if (cur === me) stop(); toast("SOS sent, but the microphone isn't allowed, so there's no recording.", true); }
  }
  function stop() {
    const me = cur; if (!me) return; cur = null; clearInterval(me.timer);
    try { if (me.rec && me.rec.state !== "inactive") me.rec.stop(); } catch {}
    me.stream?.getTracks().forEach((t) => t.stop()); bar();
  }
  return { start, stop, get active() { return !!cur; } };
}

/** A demo of the above, to show people how it works. It sends no SOS, never opens the microphone and saves nothing. */
export function sosDemo({ say, hush }) {
  if (document.getElementById("sosdemo")) return;
  const d = document.createElement("div"); d.id = "sosdemo"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "Demo of the SOS recording"); document.body.append(d);
  let timer = null, playing = 0;
  const quiet = () => { playing++; hush(); };
  const page = (html, wire) => { clearInterval(timer);
    d.innerHTML = `<div class="sdtop"><b>DEMO</b><span>No SOS is sent and the microphone is off</span><button class="btn alt sm" data-x>Close</button></div><div class="sdin">${html}</div>`;
    d.querySelector("[data-x]").onclick = () => { clearInterval(timer); quiet(); d.remove(); }; wire?.(d); };
  const one = () => page(`<h2>Hold SOS for 2 seconds</h2><button class="sosb sdsos"><span>SOS</span></button><p>In an emergency the driver holds this. It can't go off from a quick tap.</p>`, () => {
    const b = d.querySelector(".sdsos"); let t = null;
    const off = () => { clearTimeout(t); b.classList.remove("hold"); };
    b.onpointerdown = (e) => { e.preventDefault(); off(); b.classList.add("hold"); t = setTimeout(two, 2000); };
    for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, off);
    b.oncontextmenu = (e) => e.preventDefault();
  });
  const two = () => {
    const t0 = Date.now(), run = 9000;   // three minutes, speeded up
    page(`<div class="sdbar"><i></i><span><b>SOUND IS BEING RECORDED</b> SOS emergency · stops in <u>3:00</u></span></div>
      <h2>Everyone in the cab can see it's recording</h2><p>In a real emergency the office and the firm's drivers would now see where the cab is. The sound stays on this device: nobody can listen in.</p>
      <button class="btn alt bigbtn" data-stop>Stop early</button><p class="note">It stops by itself after 3 minutes. Speeded up here.</p>`, () => {
      d.querySelector("[data-stop]").onclick = three;
      timer = setInterval(() => { const left = 180 * (1 - (Date.now() - t0) / run); if (left <= 0) return three(); d.querySelector("u").textContent = `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}`; }, 100);
    });
  };
  const three = () => page(`<h2>It has stopped by itself</h2><p>Only the driver has the recording. They can save it for the police, or delete it.</p>
    <div class="blk"><span><b>Sample recording</b><small>Made up for this demo, read by a computer voice</small></span><button class="btn brick" data-play>Play</button></div>
    <button class="btn alt bigbtn" data-again>Show it again</button><p class="note">The real recording is switched off until TfL has said it's OK. Passengers would be told by a sign in the cab.</p>`, () => {
    const b = d.querySelector("[data-play]");
    b.onclick = async () => {
      if (b.textContent === "Stop") { quiet(); b.textContent = "Play"; return; }
      const me = ++playing; b.textContent = "Stop";
      await say("This is a made up sample. Driver: Please stay calm, I'm pulling over now. Passenger: Just keep driving. Driver: I've called for help, and this is being recorded.", "en-GB");
      if (me === playing) b.textContent = "Play";
    };
    d.querySelector("[data-again]").onclick = () => { quiet(); one(); };
  });
  one();
}
