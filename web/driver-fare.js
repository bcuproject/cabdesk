// After a General Dispatcher trip with no fixed price, the driver types what was paid (its 181). The passenger is asked if it's right, and can then have a
// Privilege Pass. Which trips still need one comes with the job inbox (driver-inbox.js), so it's still asked after a restart, for a day.
// There are none unless that firm has the pass on, so nothing shows for anyone else.
import { address } from "./driver-address.js";
import { plainPounds } from "./driver-keypad.js";

/** x: { esc, money, hhmm, toast, pad: the keypad, list() → the trips, from the inbox, send(fare, pence), hide() → a passenger can see the screen, changed() } */
export function makeFares(x) {
  const skipped = new Set(), drafts = new Map();   // drafts: a fare being typed when the keypad was shut
  let sending = null;
  // Sent and waiting for the passenger: nothing for the driver to do. If they say no, it comes back
  const due = () => x.hide() ? [] : x.list().filter((f) => (f.pence == null || f.agreed === false) && !skipped.has(`${f.job_id}:${f.pence ?? ""}`));
  const find = (id) => due().find((f) => f.job_id === id);
  function html() {
    return due().map((f) => { const id = x.esc(f.job_id), off = sending ? " disabled" : "";
      return `<section class="card ibx" data-fare="${id}"><div class="ibt"><b>What was the fare?</b></div><div class="ibr"><div><i></i><span>${address(f.pickup, true)}</span></div></div>
        <div class="ibf">${[f.firm, f.ref, `Finished ${x.hhmm(f.done_at)}`].filter(Boolean).map(x.esc).join(" · ")}</div>
        <p class="ibn">${f.agreed === false ? `Your passenger says it wasn't ${x.esc(x.money(f.pence))}. Please type it again.` : "Your passenger will be asked if it's right."}</p>
        <div class="ibb"><button class="btn alt" data-fareskip="${id}"${off}>Skip</button><button class="btn brick" data-faretype="${id}"${off}>${sending === f.job_id ? "Sending…" : "Type the fare"}</button></div></section>`; }).join("");
  }
  function type(id) {
    const f = find(id); if (!f) return;
    x.pad.open({ title: "What was the fare?", stops: [f.pickup], facts: `${f.ref} · Finished ${x.hhmm(f.done_at)}`, text: drafts.get(id) ?? "", empty: "Type the fare", gone: "That fare isn't needed any more", send: (p) => `Send ${p}`,
      still: () => !!find(id), typed: (t) => drafts.set(id, t), closed: () => x.changed(), done: (pence) => send(f, pence) });
  }
  async function send(f, pence) {
    if (sending) return; sending = f.job_id; x.changed();
    try { await x.send(f, pence); drafts.delete(f.job_id); x.toast(`${x.money(pence)} sent. Your passenger is asked if it's right`); }
    catch (e) { drafts.set(f.job_id, plainPounds(pence)); x.toast(e.status === 409 ? e.message : "That didn't go through. Check your signal and try again.", true); }
    finally { sending = null; x.changed(); }
  }
  function wire(root) {
    root.querySelectorAll("[data-faretype]").forEach((b) => (b.onclick = () => type(b.dataset.faretype)));
    root.querySelectorAll("[data-fareskip]").forEach((b) => (b.onclick = () => { const f = find(b.dataset.fareskip); if (f) skipped.add(`${f.job_id}:${f.pence ?? ""}`); x.changed(); }));
  }
  return { html, wire, count: () => due().length };
}
