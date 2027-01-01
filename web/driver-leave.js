// "Time to set off" (migration 113, _shared/leave.ts). The server says when: 30 minutes before a job booked ahead, or earlier when the drive there takes longer. It
// alerts the phone itself; here the open app says it once, in a popup. With a passenger on board, who can see and hear this, only a line at the bottom, without the address.
// Until it's nearly time, the button that starts a job booked ahead is grey and says when it opens: starting makes the driver BUSY, or tells the passenger they're on
// their way. Pressing it anyway asks first, so a wrong position or drive can't leave anyone stuck.
const MIN = 60000, OPEN = 45, SPARE = 10;      // OPEN: a linked system's job starts by itself this long before (SOON in driver-line.js), so none opens later than that
const FRESH = 15 * MIN;                        // told longer ago than this, with the app closed: the phone's alert was enough
const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const LONDON = "Europe/London", DAY = new Intl.DateTimeFormat("en-CA", { timeZone: LONDON }), SHORT = new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, weekday: "short", day: "numeric", month: "short" });
const CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** "9.00pm" */
export function clock(t) { const [h, m] = CLOCK.format(new Date(t)).split(":"); return `${h % 12 || 12}.${m}${h < 12 ? "am" : "pm"}`; }
/** "9.00pm", "9.00pm tomorrow", "9.00pm, Sat 9 Jan" */
export function clockDay(t, now = Date.now()) {
  const n = Math.round((Date.parse(DAY.format(new Date(t))) - Date.parse(DAY.format(now))) / 864e5);
  return clock(t) + (n <= 0 ? "" : n === 1 ? " tomorrow" : `, ${SHORT.format(new Date(t)).replace(",", "")}`);
}
/** When the button opens. drive: minutes to the pickup, or null when that isn't known yet */
export const opens = (pickupAt, drive) => Date.parse(pickupAt) - Math.max(OPEN, drive == null ? 0 : drive + SPARE) * MIN;

/** x: { homes(), jobs() → [{ id, pickup_at, pickup, vip }] not started yet, aboard(), quiet() → a popup may come now, now?, beep(), toast(text), say(text), alert(job, title, body), show() → the page with their jobs, changed() } */
export function makeLeave(x) {
  const now = () => x.now?.() ?? Date.now(), of = (id) => x.homes().flatMap((h) => h.leave ?? []).find((l) => l.id === id);
  const told = (id, pickupAt) => { const l = of(id); return !!l?.told && Math.abs(Date.parse(l.told) - Date.parse(pickupAt)) <= MIN; };   // for this pickup time: a job that was moved is told again
  const KEY = "cabdesk.leaveTold", kept = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };   // which ones this device has shown: ids and times only
  let was = "";
  /** The button for starting this job early: { name, attrs }. Null: it's time, so the usual one. then: what starting it does */
  function early(id, pickupAt, then) {
    const t = opens(pickupAt, of(id)?.drive); if (!(t > now()) || told(id, pickupAt)) return null;   // told to set off: it's open, a few minutes sooner or not
    return { name: `Start from ${clockDay(t, now())}`, attrs: `data-early="${e(`This job is for ${clockDay(pickupAt, now())}. Start it now? ${then}`)}"` };
  }
  function popup(title, lines) {
    document.querySelector("dialog.leave")?.close();
    const d = document.createElement("dialog"); d.className = "jnote leave";
    d.innerHTML = `<h2>${e(title)}</h2>${lines.map((l, i) => `<p${i ? "" : ' class="q"'}>${e(l)}</p>`).join("")}<div class="big2"><button class="btn alt" data-ok>OK</button><button class="btn brick" data-see>Show the job</button></div>`;
    d.querySelector("[data-ok]").onclick = () => d.close(); d.querySelector("[data-see]").onclick = () => { d.close(); x.show(); };
    d.addEventListener("close", () => d.remove()); document.body.append(d); d.showModal();
  }
  function tell(j, l) {
    const left = Math.max(1, Math.round((Date.parse(j.pickup_at) - now()) / MIN)), far = l.drive != null && l.drive + SPARE > 30, at = clock(j.pickup_at);
    const title = far ? "Time to set off" : `Job in ${left} min`, drive = l.drive == null ? "" : `About ${l.drive} min drive`; x.beep();
    x.alert(j, far ? `Time to set off: job at ${at}` : `Job in ${left} minutes, at ${at}`, drive || "Open TaxiDesk");
    if (x.aboard()) return x.toast(`Next job at ${at}${drive ? `. ${drive}` : ""}`);
    x.say(`${far ? "Time to set off" : `You have a job in ${left} minute${left === 1 ? "" : "s"}`}. The pickup is at ${at.replace(".00", "").replace(".", ":")}${drive ? `, about ${l.drive} minute${l.drive === 1 ? "" : "s"} away` : ""}.`);
    popup(title, [`Pickup at ${at}`, drive, j.vip ? "" : j.pickup].filter(Boolean));
  }
  /** Every few seconds: anything to tell, and has a button just opened? */
  function look() {
    const all = x.jobs(), seen = kept();
    for (const j of all) {
      const l = of(j.id); if (!told(j.id, j.pickup_at) || seen[j.id] === l.told || !(Date.parse(j.pickup_at) > now())) continue;
      const late = now() - Date.parse(l.at) > FRESH; if (!late && !x.quiet()) continue;   // over a call, an offer or an SOS: it waits
      try { localStorage.setItem(KEY, JSON.stringify({ ...Object.fromEntries(Object.entries(seen).filter(([, t]) => Date.parse(t) > now())), [j.id]: l.told })); } catch {}
      if (!late) { tell(j, l); break; }
    }
    const is = all.map((j) => `${j.id}${opens(j.pickup_at, of(j.id)?.drive) > now() && !told(j.id, j.pickup_at)}`).join();
    if (is !== was) { const first = !was; was = is; if (!first) x.changed(); }
  }
  /** They've had the popup for it, or it was too late for one */
  const said = (j) => told(j.id, j.pickup_at) && kept()[j.id] === of(j.id).told;
  return { early, look, said, drive: (id) => of(id)?.drive ?? null, coming: () => x.jobs() };
}
/** A tap on a start button. False: it was too early, and they'd rather wait */
export const sure = (b) => !b.dataset.early || confirm(b.dataset.early);
