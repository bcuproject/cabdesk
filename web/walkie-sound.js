// The sound part of the walkie-talkie: recording while a button is held, and playing messages one after another.
// The same file is in CabDesk (the driver app) and General Dispatcher (the dispatcher): change them together.
const MOST = 30;   // seconds in one message
const TYPES = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg"];   // mp4 first: every phone plays it

let ac = null;
const wake = () => { try { ac ??= new AudioContext(); if (ac.state === "suspended") ac.resume().catch(() => {}); } catch {} };
addEventListener("pointerdown", wake, { passive: true });   // browsers only play sound once the page has been tapped
function chirp(up) {
  wake();
  try { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime; o.type = "square"; o.frequency.setValueAtTime(up ? 1200 : 900, t); if (!up) o.frequency.setValueAtTime(700, t + 0.07);
    g.gain.setValueAtTime(0.06, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.16); } catch {}
}

/**
 * on.state(s): "" | "starting" | "talking". on.clip({said, mime, secs, audio}): a finished message, audio in base64.
 * on.say(words): something to tell the person. Answers { start(), stop(), cancel(), state() }.
 */
export function recorder(on) {
  let now = null, state = "";
  const set = (s) => { state = s; on.state(s); };
  async function start() {
    if (now) return;
    const me = now = { held: true, keep: true };
    const done = () => { me.mic?.getTracks().forEach((t) => t.stop()); clearTimeout(me.late); if (now === me) { now = null; set(""); } };
    set("starting");
    try {
      if (!globalThis.MediaRecorder || !navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't record. Open the page in Chrome or Safari.");
      me.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .catch((e) => { throw new Error(e.name === "NotFoundError" ? "No microphone found on this device." : "Allow the microphone, then hold the button to talk."); });
      if (!me.held) { done(); if (me.keep) on.say("Hold the button until you've finished talking."); return; }   // let go while the microphone was starting
      const type = TYPES.find((t) => MediaRecorder.isTypeSupported?.(t)) ?? "", rec = me.rec = new MediaRecorder(me.mic, { ...(type && { mimeType: type }), audioBitsPerSecond: 32000 }), parts = [];
      rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      rec.onerror = () => { me.keep = false; done(); on.say("The microphone stopped. Try again."); };
      rec.onstop = async () => {
        const secs = Math.min(MOST, (Date.now() - me.at) / 1000), blob = new Blob(parts); done();
        if (!me.keep) return;
        if (secs < 0.5 || !blob.size) return on.say("Hold the button until you've finished talking.");
        chirp(false);
        on.clip({ said: crypto.randomUUID(), mime: (rec.mimeType || type || "audio/webm").split(";")[0], secs: Math.round(secs * 10) / 10, audio: await base64(blob) });
      };
      rec.start(); me.at = Date.now(); chirp(true); navigator.vibrate?.(40); set("talking");
      me.late = setTimeout(stop, MOST * 1000);
    } catch (e) { done(); on.say(e.message); }
  }
  function stop() {
    const me = now; if (!me?.held) return;
    me.held = false; clearTimeout(me.late);
    if (me.rec) setTimeout(() => { if (me.rec.state !== "inactive") me.rec.stop(); }, me.keep ? 250 : 0);   // keep the last word
  }
  return { start, stop, cancel: () => { if (now) { now.keep = false; stop(); } }, state: () => state };
}
const base64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(",") + 1)); r.onerror = no; r.readAsDataURL(blob); });

/**
 * Plays messages in order, each once. on.can(): may it play now? If not, they wait. on.change(): something to redraw.
 * on.played(clip): it finished. on.say(words) as above.
 * Answers { add(clip), again(clip), pause(), clear(), playing(), waiting(), blocked() }.
 */
export function player(on) {
  const el = new Audio(), seen = new Set(), queue = [];
  let cur = null, finish = null, blocked = false, timer = null;
  el.setAttribute("playsinline", "");
  const soon = () => { clearTimeout(timer); timer = setTimeout(next, 700); };
  function next() {
    clearTimeout(timer);
    if (cur || blocked || !queue.length) return;
    if (!on.can()) return soon();
    const c = cur = queue.shift(), url = URL.createObjectURL(new Blob([Uint8Array.from(atob(c.audio), (x) => x.charCodeAt(0))], { type: c.mime }));
    const late = setTimeout(() => done("played"), (Number(c.secs) + 10) * 1000);   // never stuck behind one that won't finish
    // how: played, back (to the front of the queue, for later) or dropped
    const done = finish = (how) => {
      if (finish !== done) return;
      finish = cur = null; clearTimeout(late); el.onended = el.onerror = null; el.pause(); URL.revokeObjectURL(url);
      if (how === "back") queue.unshift(c);
      if (how === "played") on.played(c);
      on.change(); if (queue.length) soon();
    };
    el.onended = () => done("played");
    el.onerror = () => { on.say("A voice message couldn't be played on this device."); done("dropped"); };
    el.src = url; on.change();
    el.play().catch((e) => {
      if (finish !== done || e.name !== "NotAllowedError") return;   // a sound it can't play comes to onerror
      blocked = true; done("back");
      addEventListener("pointerup", () => { blocked = false; next(); on.change(); }, { once: true });   // the browser wants a tap first
    });
  }
  return {
    add(c) { if (seen.has(c.id)) return; seen.add(c.id); queue.push(c); on.change(); next(); },
    again(c) { queue.push(c); on.change(); next(); },
    pause: () => finish?.("back"),   // a call is coming in: it starts again afterwards
    clear() { queue.length = 0; finish?.("dropped"); on.change(); },
    playing: () => cur, waiting: () => queue.length, blocked: () => blocked,
  };
}
