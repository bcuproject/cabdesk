// A short, soft click as a button is tapped. It's made once and kept ready, so it's heard with the tap and doesn't slow it down.
// It gives way to anything the driver needs to hear, and to a microphone that's on. While an SOS is on it never sounds. The switch is in Me, on this device only.
const KEY = "cabdesk.tapSound", IDLE = 15000, LATE = 120;   // the sound is let go after a while without a tap, for the battery; one that can't start at once isn't played late

/** x: { quiet() → something matters more, Ctx, clock } */
export function makeTap({ quiet, Ctx = globalThis.AudioContext, clock = () => performance.now() }) {
  let ac = null, sound = null, idle = null;
  const on = () => { try { return localStorage.getItem(KEY) !== "0"; } catch { return true; } };
  const may = () => { try { return !!Ctx && on() && !quiet(); } catch { return false; } };   // or the page is still starting
  function make() {
    ac = new Ctx({ latencyHint: "interactive" });
    const n = Math.round(ac.sampleRate * 0.03), data = (sound = ac.createBuffer(1, n, ac.sampleRate)).getChannelData(0);
    for (let i = 0; i < n; i++) { const t = i / ac.sampleRate; data[i] = 0.16 * Math.min(1, t / 0.001) * Math.exp(-t / 0.006) * Math.sin(2 * Math.PI * 1100 * t); }
  }
  /** The finger has landed: have it ready for when it lifts */
  function ready() {
    if (!may()) return;
    try { if (!ac) make(); if (ac.state !== "running") ac.resume().catch(() => {}); clearTimeout(idle); idle = setTimeout(() => ac.suspend().catch(() => {}), IDLE); } catch {}
  }
  function play() {
    if (!may()) return;
    ready(); const at = clock(), go = () => { if (clock() - at > LATE || !may()) return; const s = ac.createBufferSource(); s.buffer = sound; s.connect(ac.destination); s.start(); };
    try { if (ac.state === "running") go(); else ac.resume().then(go).catch(() => {}); } catch {}
  }
  return { ready, play, on, set: (yes) => { try { localStorage.setItem(KEY, yes ? "1" : "0"); } catch {} } };
}
