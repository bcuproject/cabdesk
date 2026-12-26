// The walkie-talkie with General Dispatcher's dispatcher (084). On by itself while a dispatcher has this driver on its list and the
// driver is ON or Busy. Hold the button to talk; what the dispatcher says plays out loud by itself. Short voice messages
// through CabDesk's server, not LiveKit: no live line to pay for, and one can wait until a passenger's call is over.
import { player, recorder } from "./walkie-sound.js";

const KEEP = "cabdesk.walkieOff";   // switched off on this device (the Radio button)
const REPLY = 2 * 60000;   // how long after a message the button answers that firm

/** x: { box, sb, api, esc, toast, homes(), firm(), free(), wait(): something is being read out, hold(yes), alert(title, body), changed() } */
export function makeWalkie(x) {
  const chans = new Map();
  let off = (() => { try { return localStorage.getItem(KEEP) === "1"; } catch { return false; } })(), sending = 0, fetching = null, again = false, held = false, last = null, talking = null;   // last: the firm just heard. talking: the firm this message is for
  const firms = () => x.homes().filter((h) => h.walkie?.on), on = () => firms().length > 0, live = () => on() && !off;
  const find = (id) => firms().find((h) => h.walkie.firm === id);
  const hear = (c) => { last = { firm: c.firm, at: Date.now(), screen: x.firm() }; };
  /** Who the button talks to: the firm being heard or just heard (unless the driver has changed firm since), else the one on screen. */
  function to() {
    const now = play.playing(), just = last && Date.now() - last.at < REPLY && last.screen === x.firm() ? last.firm : null;
    return find(now?.firm) ?? find(just) ?? find(x.firm()) ?? firms()[0];
  }
  const name = (id) => (firms().length > 1 ? find(id)?.company : null) ?? "Dispatcher";

  const play = player({ can: () => x.free() && !x.wait() && !rec.state(), change: () => draw(), say: (m) => x.toast(m, true), played: (c) => { hear(c); heard(c.id); } });
  const rec = recorder({ state: () => draw(), say: (m) => x.toast(m, true), clip: (c) => send(c, talking) });
  const heard = (id, tries = 3) => x.api("walkie_heard", { id }).catch(() => { if (tries) setTimeout(() => heard(id, tries - 1), 4000); });
  async function send(clip, firm) {
    sending++; draw();
    for (let n = 1; ; n++) {   // sending the same message again is safe: it has its own id
      try { await x.api("walkie_say", { to: firm, ...clip }); break; }
      catch (e) { if (n === 3) { x.toast(/fetch|load failed|network/i.test(e.message) ? "No signal, so your message didn't send. Try again." : e.message, true); break; } await new Promise((ok) => setTimeout(ok, 1500 * n)); }
    }
    sending--; draw();
  }

  async function fetchClips() {
    if (!live()) return;
    if (fetching) { again = true; return; }
    fetching = true;
    try { for (const c of (await x.api("walkie_get")).clips ?? []) { if (!play.playing() && !play.waiting()) x.alert("Dispatcher", "Voice message on the walkie-talkie"); play.add(c); } }
    catch {} finally { fetching = false; if (again) { again = false; fetchClips(); } }   // one that came meanwhile
  }
  /** After every home check: listen on the driver's channels, and fetch what's waiting. */
  function home() {
    const want = new Set(live() ? firms().map((h) => h.walkie.topic) : []);
    for (const [t, ch] of chans) if (!want.has(t)) { x.sb.removeChannel(ch); chans.delete(t); }
    for (const t of want) if (!chans.has(t)) chans.set(t, x.sb.channel(`ring-${t}`).on("broadcast", { event: "look" }, fetchClips).subscribe());
    if (!live()) { rec.cancel(); if (play.playing() || play.waiting()) play.clear(); }
    else if (firms().some((h) => h.walkie.waiting)) fetchClips();
    draw();
  }

  function draw() {
    const b = x.box, st = b.querySelector("#wkst"), btn = b.querySelector("#wkb"), show = live();
    b.hidden = !show; document.body.classList.toggle("walkie", show);
    const quiet = show && (!!play.playing() || !!rec.state()); if (quiet !== held) { held = quiet; x.hold(quiet); }
    if (!show) return;
    const now = play.playing(), s = rec.state(), here = to().walkie.desk, call = !x.free();
    st.textContent = s === "talking" ? (firms().length > 1 ? `Talking to ${name(talking)}` : "Talking: let go to send") : s ? "Wait for the beep" : now ? `🔊 ${name(now.firm)}` : play.blocked() ? "Tap to hear the dispatcher"
      : play.waiting() ? `${play.waiting()} waiting to play` : sending ? "Sending…" : here ? name(to().walkie.firm) : "No dispatcher there now";
    b.classList.toggle("rx", !!now || play.blocked()); btn.classList.toggle("tx", s === "talking"); btn.disabled = !s && (!here || call);
    btn.querySelector("span").textContent = s === "talking" ? "TALKING" : "HOLD TO TALK";
  }
  const btn = x.box.querySelector("#wkb");
  btn.addEventListener("pointerdown", (e) => { e.preventDefault(); if (!live() || !x.free()) return; btn.setPointerCapture?.(e.pointerId); if (rec.state()) return;
    const now = play.playing(); if (now) hear(now);
    talking = to().walkie.firm;   // settled as the button goes down, whatever comes on screen while they talk
    play.pause(); rec.start(); });
  ["pointerup", "lostpointercapture"].forEach((ev) => btn.addEventListener(ev, rec.stop)); btn.addEventListener("pointercancel", rec.stop);
  btn.addEventListener("contextmenu", (e) => e.preventDefault());

  return { home, draw, on, live, busy: () => !!play.playing() || !!rec.state(), listening: () => !off,
    /** A call is coming in: stop talking, and play messages when it's over */
    hush() { rec.cancel(); play.pause(); draw(); },
    toggle() { off = !off; try { localStorage.setItem(KEEP, off ? "1" : "0"); } catch {} home(); x.changed(); x.toast(off ? "Walkie-talkie off: the dispatcher can't reach you on it" : "Walkie-talkie on"); } };
}
