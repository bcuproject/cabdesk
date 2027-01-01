// A note with a job ("Call me when you're outside"), behind a small i on its box, so the box stays short: a tap opens it in a popup. The i stands out until it's been
// read. General Dispatcher puts what the passenger said on a line of its own, in quotes (its migration 255); an office's note is as they typed it. The words stay in
// this page's memory: never saved, never logged, never read out.
const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const NOTES = new Map(), READ = new Map();      // a job's id -> its note, and the note as it was when they opened it

export function noteButton(job, note) {
  if (!note) { NOTES.delete(job); return ""; }
  NOTES.set(job, note); const fresh = READ.get(job) !== note;
  return `<button class="jxi${fresh ? " new" : ""}" data-jobnote="${e(job)}" aria-label="${fresh ? "New note" : "Note"} for this job. Tap to read it"><i>i</i></button>`;
}
export function openNote(job) {
  const note = NOTES.get(job); if (!note || document.querySelector("dialog.jnote")) return;
  READ.set(job, note); document.querySelectorAll("[data-jobnote]").forEach((b) => { if (b.dataset.jobnote === job) b.classList.remove("new"); });
  const said = [], other = [];
  for (const l of note.split("\n").map((x) => x.trim()).filter(Boolean)) { const m = l.match(/^Passenger: \u201c(.+)\u201d$/); if (m) said.push(m[1]); else other.push(l); }
  popup(`<h2>${said.length ? "Note from your passenger" : "Note"}</h2>${said.map((x) => `<p class="q">\u201c${e(x)}\u201d</p>`).join("")}${other.map((x) => `<p>${e(x)}</p>`).join("")}`);
}
/** What needn't be on the box all the time, behind the same i, which doesn't stand out. lines: plain words */
const INFO = new Map();
export function infoButton(id, lines) { INFO.set(id, lines); return `<button class="jxi" data-jobinfo="${e(id)}" aria-label="About this job"><i>i</i></button>`; }
function popup(html) {
  const d = document.createElement("dialog"); d.className = "jnote";
  d.innerHTML = `${html}<button class="btn brick bigbtn">OK</button>`;
  d.querySelector("button").onclick = () => d.close(); d.addEventListener("click", (ev) => { if (ev.target === d) d.close(); });      // a tap beside it shuts it as well
  d.addEventListener("close", () => d.remove()); document.body.append(d); d.showModal();
}
globalThis.document?.addEventListener("click", (ev) => { const b = ev.target.closest?.("[data-jobnote]"); if (b) openNote(b.dataset.jobnote);
  const i = ev.target.closest?.("[data-jobinfo]"), lines = i && INFO.get(i.dataset.jobinfo); if (lines && !document.querySelector("dialog.jnote")) popup(`<h2>About this job</h2>${lines.map((l) => `<p>${e(l)}</p>`).join("")}`); });
