// The voice part of a call between a passenger (callacab.html) and a driver (driver-app.html, driver-ring.js), migration 078.
// Both join a private LiveKit room for that one call with a pass the server gives out only once the driver has answered.
let lkLoad = null;
export const loadLk = () => lkLoad ??= new Promise((ok, no) => {
  if (globalThis.LivekitClient) return ok(globalThis.LivekitClient);
  const s = document.createElement("script"); s.src = "./vendor/livekit-client-2.26.3.js";
  s.onload = () => ok(globalThis.LivekitClient); s.onerror = () => { lkLoad = null; no(new Error("Couldn't start the call. Check your signal.")); };
  document.head.append(s);
});
export const MAX_CALL = 10 * 60;   // seconds, as in callacab_live (078)
/** How far as minutes of driving. n: in the traffic now, when a server could say. Otherwise a guess from the straight line: roads a third longer, at 20 miles an hour. */
export const minutes = (n, km) => { const m = n ?? Math.max(1, Math.round(km * 1.33 / 32 * 60)); return `${m} minute${m === 1 ? "" : "s"}`; };
export const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Asks for the microphone before anyone's phone rings. Throws words to show if it isn't allowed. */
export async function askMic() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't make calls. Open this page in Chrome or Safari, or ring the number.");
  try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); }
  catch (e) { throw new Error(e.name === "NotFoundError" ? "No microphone found on this device." : "Allow the microphone for this page, then try again."); }
}

// Ringing sounds. Browsers only play them once the page has been tapped, so the sound starts from the first tap.
let ac = null;
const wake = () => { try { ac ??= new AudioContext(); if (ac.state === "suspended") ac.resume().catch(() => {}); } catch {} };
addEventListener("pointerdown", wake, { passive: true });
function burst(freqs, at, len, vol) {
  for (const f of freqs) {
    const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.02); g.gain.setValueAtTime(vol, at + len - 0.03); g.gain.linearRampToValueAtTime(0, at + len);
    o.connect(g).connect(ac.destination); o.start(at); o.stop(at + len + 0.01);
  }
}
/** ring(true): the driver's loud ring. ring(false): the soft UK "ring ring" the caller hears. Returns how to stop it. */
export function ring(loud) {
  const go = () => { wake(); if (!ac) return; try { const t = ac.currentTime + 0.02, f = loud ? [880, 1108] : [400, 450], v = loud ? 0.22 : 0.05; burst(f, t, 0.4, v); burst(f, t + 0.6, 0.4, v); if (loud) navigator.vibrate?.([400, 200, 400]); } catch {} };
  go(); const i = setInterval(go, 3000);
  return () => { clearInterval(i); if (loud) navigator.vibrate?.(0); };
}
/** A new job, from the app itself: as loud as a call, but two short notes going up, twice */
export function chime() { wake(); if (!ac) return; try { const t = ac.currentTime + 0.02; for (const s of [0, 0.36]) { burst([784], t + s, 0.15, 0.25); burst([1175], t + s + 0.16, 0.17, 0.25); } navigator.vibrate?.([300, 120, 300]); } catch {} }
/** "Your turn to speak": soft and low, so it isn't taken for the ring */
export function cue() { wake(); try { burst([523], ac.currentTime + 0.01, 0.12, 0.1); } catch {} }
export function pip() { wake(); try { burst([1000], ac.currentTime + 0.01, 0.15, 0.1); } catch {} }

/** Call this from the tap that starts a call, and give it to joinCall as on.sound. WhatsApp's own browser on Android only plays a call through a
 *  player that a tap started, so without it the passenger can't hear the driver. There's nothing to play yet, so it only waits. */
export function player() { const a = new Audio(); a.play().catch(() => {}); return a; }

/**
 * Joins the call. on.live(): the other person can be heard. on.over(why): it has finished ("", or words to show), called once.
 * on.silent(): nothing at all is coming from this device's microphone. on.sound: a player() started by the tap, if there was one.
 * on.blocked(play): the browser wants a tap before it plays sound; run play() from that tap.
 * Answers { mute(yes), leave(), room, voice(): the player with the other person's voice }: the last two for call-translate.js.
 */
export async function joinCall(pass, on) {
  if (!pass || pass.off) throw new Error("Calls in the app aren't set up yet.");
  const LK = await loadLk(), E = LK.RoomEvent;
  const room = new LK.Room({ adaptiveStream: false, dynacast: false, audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  let done = false, live = false, hush = null;
  const els = [], late = setTimeout(() => finish("Couldn't connect the call. Try again."), 25000), most = setTimeout(() => finish("Calls stop after 10 minutes."), MAX_CALL * 1000);
  const finish = (why) => { if (done) return; done = true; clearTimeout(late); clearTimeout(most); clearTimeout(hush); els.forEach((x) => x.remove()); room.disconnect().catch(() => {}); on.over(why); };
  room.on(E.TrackSubscribed, (track) => {
    if (track.kind !== "audio") return;
    const el = track.attach(els.includes(on.sound) ? undefined : on.sound); el.hidden = true; document.body.append(el); els.push(el);
    if (!live) { live = true; clearTimeout(late); on.live(); }
  }).on(E.ParticipantDisconnected, () => finish(""))
    .on(E.AudioPlaybackStatusChanged, () => { if (!room.canPlaybackAudio) on.blocked?.(() => room.startAudio().catch(() => {})); })
    .on(E.Disconnected, () => finish(live ? "The call was cut off." : "Couldn't connect the call. Try again."));
  try {
    await room.connect(pass.url, pass.token, { autoSubscribe: true });
    if (done) throw new Error("");
    room.startAudio().catch(() => {});
    await room.localParticipant.setMicrophoneEnabled(true);
    if (on.silent && !done) hush = setTimeout(async () => {   // a real microphone always picks up something, even in a quiet room
      const mic = room.localParticipant.getTrackPublication(LK.Track.Source.Microphone), stats = await mic?.track?.getRTCStatsReport().catch(() => null);
      if (done || !stats || mic.isMuted) return;
      for (const s of stats.values()) if (s.type === "media-source" && s.totalAudioEnergy === 0) on.silent();
    }, 5000);
  } catch (e) {
    console.error("call", e);
    finish(/permission|notallowed/i.test(`${e?.name} ${e?.message}`) ? "Allow the microphone for this page, then try again." : "Couldn't connect the call. Try again.");
  }
  return { mute: (yes) => room.localParticipant.setMicrophoneEnabled(!yes).catch(() => {}), leave: () => finish(""), room, voice: () => els[0] };
}
