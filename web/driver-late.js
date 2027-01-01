// A driver who is going to be late for a pickup (General Dispatcher's 285, part 31 of its cabdesk-calls.md): said out loud, with a popup to keep the job or give it to a
// closer driver. General Dispatcher works it out from where they are and the traffic, and says when there's something new to say (job.late.n). It alerts the phone
// itself, so this is for the open app. A passenger may be in the cab, so neither the voice nor the popup says who or where the next one is.
const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const at = (iso) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
export const long = (m) => m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`;
const spoken = (m) => { const n = (x, w) => `${x} ${w}${x === 1 ? "" : "s"}`; return m < 60 ? n(m, "minute") : `${n(Math.floor(m / 60), "hour")}${m % 60 ? ` ${n(m % 60, "minute")}` : ""}`; };

/** On the job's card. late: { mins, at, n, passenger } */
export const lateWords = (l) => `Running about ${long(l.mins)} late. You should be there about ${at(l.at)}`;
/** Out loud */
export const lateSay = (l) => `Your booking is running late, by about ${spoken(l.mins)}. ${l.passenger === "told" ? "Your passenger is being told. " : l.passenger === "ring" ? "Please call your passenger. " : ""}If you can't make it, give it to a closer driver.`;

const KEY = "cabdesk.lateTold", kept = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };      // which ones this device has said: CabDesk's id for the job, and n

/** x: { quiet() → a popup may come now, beep(), say(id, ref, text) } */
export function makeLate(x) {
  let open = null;      // { id, d }
  const close = (id) => { if (open && (!id || open.id === id)) open.d.close(); };
  /** After every look at a job. late: null when it isn't late, or isn't theirs any more. give() hands the job back */
  function see(id, ref, late, give) {
    if (!late) return close(id);
    const seen = kept(); if ((seen[id] ?? 0) >= late.n || !x.quiet(open)) return;      // over a call, an offer or an SOS it waits for the next look, 20 seconds away
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...Object.entries(seen).filter(([k]) => k !== id).slice(-9), [id, late.n]]))); } catch {}
    close(); x.beep(); x.say(`late-${id}-${late.n}`, ref, lateSay(late));
    const d = document.createElement("dialog"); d.className = "jnote late"; d.setAttribute("aria-label", "Running late");
    d.innerHTML = `<h2>Running ${e(long(late.mins))} late</h2><p class="q">Job ${e(ref)}: you should be there about ${e(at(late.at))}</p>${
      late.passenger === "told" ? "<p>Your passenger is being told.</p>" : late.passenger === "ring" ? "<p><b>Please call your passenger.</b></p>" : ""}<p>Can't make it? We'll find a closer driver.</p>
      <div class="big2 answer"><button class="btn alt" data-give>Give it back</button><button class="btn brick" data-keep>Keep the job</button></div>`;
    d.querySelector("[data-keep]").onclick = () => d.close(); d.querySelector("[data-give]").onclick = () => { d.close(); give(); };
    d.addEventListener("close", () => { d.remove(); if (open?.d === d) open = null; }); document.body.append(d); open = { id, d }; d.showModal(); d.querySelector("[data-keep]").focus();
  }
  return { see, close };
}
