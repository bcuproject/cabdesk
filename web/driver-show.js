// Arrived and No-show on a driver's own bookings (not firms' jobs: those have their own buttons). TaxiCode sets the times and has the rules
// (taxicode-server, 011_arrived.sql). This shows the right button at the right time, and sends where the phone is with each tap so that TaxiCode can
// compare it with the pickup. Only its answer is kept there, never the place. The buttons need signal: a tap that isn't sent isn't counted.
const EARLY = 30 * 60000, LATE = 6 * 3600000;
const WHY = { typed: "You typed this booking in, so there's no passenger who can confirm it.", place: "Your phone couldn't be seen at the pickup, so it's kept as not checked.",
  late: "You tapped Arrived more than 10 minutes after the pickup time, so it's kept as not checked.", moved: "You changed the time or place of this booking, so it's kept as not checked.",
  disputed: "Your passenger says they were there. Please ring them to sort it out." };
/** What this booking needs now: "" nothing, open (Arrived), arrived (No-show or Job done), no_show. No arrived_at at all: TaxiCode is too old for this. */
export function phase(o, now = Date.now()) {
  if (!("arrived_at" in o)) return "";
  if (o.status === "no_show") return "no_show";
  if (o.status !== "booked") return "";
  if (o.arrived_at) return "arrived";
  const at = +new Date(o.pickup_at);
  return now >= at - EARLY && now <= at + LATE ? "open" : "";
}

/** x: { esc, hhmm, toast, milesToGo, where(), own(), send(button, action, body), draw() } */
export function makeShow(x) {
  const drawn = new Map();   // id → the phase on the screen, so it's drawn again when the time comes
  /** What goes under a booking. panel: the tablet's buttons, { btn, btns } from driver-panel.js. */
  function html(o, panel = null) {
    const is = phase(o); drawn.set(o.id, is);
    if (!is) return "";
    const attrs = (what) => `data-show="${what}" data-sid="${x.esc(o.id)}"`;
    const early = o.no_show_from && Date.now() < +new Date(o.no_show_from);
    const no = `${attrs("own_no_show")} data-from="${x.esc(o.no_show_from ?? "")}" ${early ? "disabled" : ""}`, noName = early ? `No-show from ${x.hhmm(o.no_show_from)}` : "No-show";
    let say = "";
    if (is === "arrived") say = `Arrived ${x.hhmm(o.arrived_at)}${o.there_at ? " · 👋 Your passenger says they're here" : ""}`;
    if (is === "no_show") say = `No-show ${x.hhmm(o.no_show_at)}${WHY[o.no_show_check] ? `. ${WHY[o.no_show_check]}` : ""}`;
    const line = say ? `<div class="msg" role="status">${x.esc(say)}</div>` : "";
    if (panel) {
      const { btn, btns } = panel;
      if (is === "open") return btns(btn("pin", "Arrived", attrs("own_arrived"), true));
      if (is === "no_show") return line + btns(btn("back", "Undo No-show", attrs("own_show_undo")));
      return line + btns(btn("x", noName, no), btn("tick", "Job done", attrs("done"), true)) + btns(btn("back", "Undo Arrived", attrs("own_show_undo")));
    }
    let out = `<button class="btn alt sm" ${attrs("own_show_undo")}>Undo No-show</button>`;
    if (is === "open") out = `<button class="btn brick bigbtn" ${attrs("own_arrived")}>Arrived</button>`;
    if (is === "arrived") out = `<div class="big2" style="grid-template-columns:1fr 1fr"><button class="btn alt" ${no}>${noName}</button><button class="btn brick" ${attrs("done")}>Job done</button></div>
      <button class="btn alt sm" style="margin-top:8px" ${attrs("own_show_undo")}>Undo Arrived</button>`;
    return `<div class="showbox" style="margin:-2px 0 12px">${line}${out}</div>`;
  }
  async function tap(b) {
    const what = b.dataset.show, id = b.dataset.sid;
    try {
      if (what === "done") { await x.send(b, "own_set", { id, status: "done" }); return x.toast("Marked done"); }
      if (what === "own_show_undo") { await x.send(b, what, { id }); return x.toast("Undone"); }
      const no = what === "own_no_show";
      if (no && !confirm("Mark this as a no-show? Only if you've waited and tried to ring the passenger. They can say they were there.")) return;
      b.disabled = true;
      const at = await x.where();
      let r = await x.send(b, what, { id, ...at });
      if (r.ask) {
        const far = r.ask === "far" ? `Your phone is about ${x.milesToGo(r.m)} from the pickup.` : "We can't check that your phone is at the pickup.";
        if (!confirm(`${far} Are you really there? If you carry on, it's kept as not checked.`)) return;
        r = await x.send(null, what, { id, ...at, anyway: true });
      }
      x.toast(no ? "Marked as a no-show" : "Arrived. Your waiting time has started.");
    } catch { b.disabled = false; }   // send has said why
  }
  const wire = () => document.querySelectorAll("[data-show][data-sid]").forEach((b) => (b.onclick = () => tap(b)));
  setInterval(() => {
    document.querySelectorAll("[data-show][data-from]:disabled").forEach((b) => {
      if (Date.now() < +new Date(b.dataset.from)) return;
      b.disabled = false; (b.querySelector("span") ?? b).textContent = "No-show";
    });
    if (x.own().some((o) => drawn.has(o.id) && drawn.get(o.id) !== phase(o))) x.draw();
  }, 5000);
  return { html, wire };
}
