// After a General Dispatcher trip with no fixed price, the driver says how many rode and what was paid (its 181). The passenger is asked if
// that's right. TaxiPass points come from it once it's confirmed as paid (188), or Privilege Passes: one for each full £10, up to the number who rode. Which trips still need one comes with the job inbox (driver-inbox.js), so it's still asked after a restart, for a day.
// There are none unless that firm has one of them on, so nothing shows for anyone else.
import { address } from "./driver-address.js";
import { plainPounds } from "./driver-keypad.js";

/** x: { esc, money, hhmm, toast, pad: the keypad, list() → the trips, from the inbox, send(fare, pence, people), hide() → a passenger can see the screen, changed() } */
export function makeFares(x) {
  const skipped = new Set(), drafts = new Map();   // drafts: a fare being typed when the keypad was shut
  const counts = new Map();   // how many rode, by trip
  let sending = null;
  const people = (f) => counts.get(f.job_id) ?? f.people ?? 1, riders = (n) => `${n} passenger${n === 1 ? "" : "s"}`;
  // Sent and waiting for the passenger: nothing for the driver to do. If they say no, it comes back
  const due = () => x.hide() ? [] : x.list().filter((f) => (f.pence == null || f.agreed === false) && !skipped.has(`${f.job_id}:${f.pence ?? ""}`));
  const find = (id) => due().find((f) => f.job_id === id);
  function html() {
    return due().map((f) => { const id = x.esc(f.job_id), off = sending ? " disabled" : "";
      return `<section class="card ibx" data-fare="${id}"><div class="ibt"><b>What was the fare?</b></div><div class="ibr"><div><i></i><span>${address(f.pickup, true)}</span></div></div>
        <div class="ibf">${[f.firm, f.ref, `Finished ${x.hhmm(f.done_at)}`].filter(Boolean).map(x.esc).join(" · ")}</div>
        <p class="ibn">${f.agreed === false ? `Your passenger says it wasn't ${x.esc(x.money(f.pence))} for ${riders(f.people ?? 1)}. Please send it again.` : "Your passenger will be asked if it's right."}</p>
        <div class="ibq"><button class="btn alt" data-fareless="${id}" aria-label="One passenger fewer"${people(f) <= 1 ? " disabled" : off}>−</button><div class="ibv" role="status" style="text-align:center"><b>${people(f)}</b><small>${people(f) === 1 ? "passenger" : "passengers"}</small></div><button class="btn alt" data-faremore="${id}" aria-label="One passenger more"${people(f) >= (f.seats ?? 1) ? " disabled" : off}>+</button></div>
        <div class="ibb"><button class="btn alt" data-fareskip="${id}"${off}>Skip</button><button class="btn brick" data-faretype="${id}"${off}>${sending === f.job_id ? "Sending…" : "Type the fare"}</button></div></section>`; }).join("");
  }
  function type(id) {
    const f = find(id); if (!f) return;
    x.pad.open({ title: "What was the fare?", stops: [f.pickup], facts: `${riders(people(f))} · ${f.ref} · Finished ${x.hhmm(f.done_at)}`, text: drafts.get(id) ?? "", empty: "Type the fare", gone: "That fare isn't needed any more", send: (p) => `Send ${p}`,
      still: () => !!find(id), typed: (t) => drafts.set(id, t), closed: () => x.changed(), done: (pence) => send(f, pence) });
  }
  async function send(f, pence) {
    if (sending) return; sending = f.job_id; x.changed();
    try { const n = people(f); await x.send(f, pence, n); counts.delete(f.job_id); drafts.delete(f.job_id); x.toast(`${x.money(pence)} for ${riders(n)} sent. Your passenger is asked if it's right`); }
    catch (e) { drafts.set(f.job_id, plainPounds(pence)); x.toast(e.status === 409 ? e.message : "That didn't go through. Check your signal and try again.", true); }
    finally { sending = null; x.changed(); }
  }
  function wire(root) {
    const by = (q, d, n) => root.querySelectorAll(q).forEach((b) => (b.onclick = () => { const f = find(b.dataset[d]); if (f) counts.set(f.job_id, Math.min(f.seats ?? 1, Math.max(1, people(f) + n))); x.changed(); }));
    by("[data-fareless]", "fareless", -1); by("[data-faremore]", "faremore", 1);
    root.querySelectorAll("[data-faretype]").forEach((b) => (b.onclick = () => type(b.dataset.faretype)));
    root.querySelectorAll("[data-fareskip]").forEach((b) => (b.onclick = () => { const f = find(b.dataset.fareskip); if (f) skipped.add(`${f.job_id}:${f.pence ?? ""}`); x.changed(); }));
  }
  return { html, wire, count: () => due().length };
}
