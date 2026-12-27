// The job inbox (098): jobs nobody has taken yet, bookings for later included, to look through in their own time. For a driver who is OFF or
// BUSY it's where job offers go instead: no sound, no alert, nothing read out. A job leaves it by itself once another driver has it.
// Two kinds in one list: the office's own jobs (home's inbox, from CabDesk), and General Dispatcher's, which the app reads straight from there with
// a secret line that CabDesk hands it (home's dispatch.inbox), as for offers. The line stays in this page's memory: never shown, saved or logged.
import { gdAsk } from "./driver-line.js";

const SHOWN = 15000, HIDDEN = 60000;   // how often to look, with the list on screen and without
const SOON = 45 * 60000;               // a job for sooner than this makes them BUSY (as in 089)
const COMES = 90000;                   // how long a job they took may take to arrive here
const FEW = 6;

/** x: { esc, money, dayName, hhmm, toast, api, send, firms() → [{ company_id, firm, home }], quiet() → OFF or BUSY, off(), hide() → a passenger can see the screen, showing() → it's on screen, live() → the page is awake,
 * towards(item) → on their way home, busy() → set them BUSY, has(ref) → that job is theirs here now, pick() → fetch what has come, took(result, home, company_id) → an office job was taken, language(code), changed() } */
export function makeInbox(x) {
  const lines = new Map();   // line → { firm, company_id, why, jobs, at, bad, looking }
  let coming = [], moving = null, open = null, all = false;   // coming: jobs taken from General Dispatcher that haven't arrived yet. open: null = as they're working or not

  // ---------- General Dispatcher's ----------
  const pack = (l, r) => { const was = JSON.stringify([l.jobs, l.bad]); l.jobs = r.jobs ?? []; l.at = Date.now(); l.bad = false; return was !== JSON.stringify([l.jobs, l.bad]); };
  function look(line) {
    const l = lines.get(line); if (!l) return Promise.resolve();
    return l.looking ??= (async () => {
      const n = l.did;
      try { const r = await gdAsk(x.send, line, "inbox"); if (n === l.did && pack(l, r)) x.changed(); }
      catch (e) {
        l.at = Date.now(); if (n !== l.did) return;
        if (e.status === 404 && l.jobs.length) { l.jobs = []; x.changed(); }   // they don't work for that firm any more
        else if (!l.bad && e.status !== 404) { l.bad = true; x.changed(); }
      } finally { l.looking = null; }
    })();
  }
  const lookAll = (every = 0) => { for (const [line, l] of lines) if (Date.now() - l.at >= every) look(line); };
  setInterval(() => { if (!x.live()) return; tidy(); lookAll(x.showing() ? SHOWN : HIDDEN); }, 3000);
  /** After every home check */
  function home() {
    const now = x.firms().filter((f) => f.home?.dispatch?.on && f.home.dispatch.inbox);
    for (const line of lines.keys()) if (!now.some((f) => f.home.dispatch.inbox === line)) lines.delete(line);
    for (const f of now) {
      const line = f.home.dispatch.inbox, l = lines.get(line) ?? { jobs: [], at: 0, did: 0, bad: false, looking: null };
      Object.assign(l, { firm: f.firm, company_id: f.company_id, why: f.home.dispatch.inbox_why ?? null }); lines.set(line, l);
    }
    tidy(); lookAll(x.showing() ? SHOWN : HIDDEN);
  }
  /** What they took has arrived, or it isn't going to */
  function tidy() {
    const was = coming.length;
    coming = coming.filter((c) => {
      if (x.has(c.ref)) return false;
      if (Date.now() - c.at < COMES) return true;
      x.toast(`${c.ref} hasn't come through. Ask the dispatcher about it.`, true); return false;
    });
    if (was !== coming.length) x.changed();
  }

  // ---------- the list ----------
  const stops = (j) => (j.stops ?? []).map((s) => (typeof s === "string" ? s : s?.address ?? "")).filter(Boolean);
  function list() {
    const gd = [...lines.entries()].flatMap(([line, l]) => l.jobs.filter((j) => !coming.some((c) => c.id === j.id)).map((j) => ({ key: `g${j.id}`, id: j.id, line, firm: l.firm, ref: j.ref, pickup: j.pickup, pickup_lat: j.pickup_lat, pickup_lng: j.pickup_lng, dropoff: j.dropoff || "",
      vias: stops(j), pickup_at: j.pickup_at, asap: j.asap === true, pax: j.people ?? 1, bags: j.bags ?? 0, language: j.language, meter: j.price_kind !== "fixed", pay_pence: j.price_kind === "fixed" ? j.price_pence : null, held: j.held === true, why: l.why })));
    const office = x.firms().flatMap((f) => (f.home?.inbox ?? []).map((j) => ({ ...j, key: `c${j.id}`, company_id: f.company_id, firm: f.firm || f.home.company || "", picks: !f.home.first_accept })));
    return [...gd, ...office].sort((a, b) => new Date(a.pickup_at) - new Date(b.pickup_at));
  }
  /** Is there one? Not before both sides know about it. */
  const on = () => lines.size > 0 || x.firms().some((f) => Array.isArray(f.home?.inbox));
  const isOpen = () => open ?? x.quiet();
  const when = (o) => { const m = Math.round((new Date(o.pickup_at) - Date.now()) / 6e4); return o.asap || m <= 0 ? "Now" : m < 60 ? `In ${m} min` : x.hhmm(o.pickup_at); };
  const pay = (o) => o.meter ? "Meter fare" : x.money(o.pay_pence);
  const WHY = { documents: "One of your documents is out of date, so you can't take this one." };
  /** What stops them taking it now, in words for the driver */
  const stopped = (o) => o.held ? "Another driver is being asked first. Look again in a minute." : o.why ? WHY[o.why] ?? "You can't take this one now. Ask the office." : "";
  const words = (n) => `${n} job${n === 1 ? "" : "s"}`;
  const comes = () => coming.map((c) => `<div class="card ibx"><b>${x.esc(c.ref)} is yours ✅</b><p class="note" style="margin:4px 0 0">Getting the details…</p></div>`).join("");

  function card(o) {
    const no = stopped(o), stop = (dot, t) => `<div><i class="${dot}"></i><span>${x.esc(t)}</span></div>`;
    const facts = [o.firm, o.ref, `${o.pax} ${o.pax === 1 ? "person" : "people"}`, o.bags ? `${o.bags} bag${o.bags === 1 ? "" : "s"}` : "", o.flight ? `Flight ${o.flight}` : "", o.cabs > 1 ? `cab ${o.cab} of ${o.cabs}` : "", o.language ? `Speaks ${x.language(o.language)}` : "", x.towards(o) ? "On your way" : ""].filter(Boolean);
    return `<div class="card ibx" data-inbox="${x.esc(o.key)}"><div class="ibt"><b>${x.esc(when(o))}</b><b class="ibp">${x.esc(pay(o))}</b></div>
      <div class="ibr">${o.vip && !o.pickup ? `<div><i></i><span>VIP job. Where and who, once it's yours.</span></div>` : stop("", o.pickup) + o.vias.map((v) => stop("v", v)).join("") + stop("e", o.dropoff || "Ask the passenger")}</div>
      <div class="ibf">${facts.map(x.esc).join(" · ")}</div>${no ? `<p class="ibn">${x.esc(no)}</p>` : ""}
      <div class="ibb"><button class="btn alt" data-ibno="${x.esc(o.key)}"${moving ? " disabled" : ""}>Not for me</button><button class="btn brick" data-ibtake="${x.esc(o.key)}"${moving || no ? " disabled" : ""}>${moving === o.key ? "Sending…" : o.picks ? "I can do it" : "Take it"}</button></div></div>`;
  }
  /** The jobs, by day */
  function jobs() {
    const got = list(); let day = "", out = comes();
    if (x.hide()) return `${out}<div class="card ibx"><p class="note" style="margin:0">Passenger on board, so your inbox is hidden${got.length ? `. ${words(got.length)} waiting` : ""}.</p></div>`;
    for (const o of all ? got : got.slice(0, FEW)) { const d = o.asap ? "Today" : x.dayName(o.pickup_at); if (d !== day) out += `<div class="ibd">${x.esc(d)}</div>`; day = d; out += card(o); }
    if (!all && got.length > FEW) out += `<button class="btn alt bigbtn" data-iball>Show ${got.length - FEW} more</button>`;
    if ([...lines.values()].some((l) => l.bad)) out += `<p class="note">Can't reach the dispatcher just now, so this may be out of date.</p>`;
    return out || `<p class="empty" style="padding:18px 10px">Your inbox is empty.<br>Jobs nobody has taken wait here, without a sound.</p>`;
  }
  /** The part of the Jobs page: open while they're OFF or BUSY, else one line until it's tapped */
  function html() {
    if (!on()) return "";
    const n = list().length, show = isOpen(); if (!n && !coming.length && !x.quiet()) return "";
    return `<section class="inbox"><button class="ibh" data-ibopen aria-expanded="${show}"><span><b>Inbox</b><small>${n ? `${words(n)} nobody has taken yet` : "Nothing waiting"}</small></span>${n ? `<i class="n">${n}</i>` : ""}<em>${show ? "Hide" : "Show"}</em></button>${show ? jobs() : ""}</section>`;
  }

  // ---------- taking one, or not ----------
  async function act(key, take) {
    const o = list().find((q) => q.key === key); if (!o || moving) return; moving = key; x.changed();
    try {
      if (o.line) await dispatchJob(o, take); else await officeJob(o, take);
    } catch (e) {
      x.toast(e.status === 409 ? e.message : e.status === 404 ? "Sorry, that job has gone" : e.status || !o.line ? e.message : "That didn't go through. Check your signal and try again.", true);
      if (o.line) { const l = lines.get(o.line); if (l) { l.did++; l.looking = null; look(o.line); } }
    } finally { moving = null; x.changed(); }
  }
  async function dispatchJob(o, take) {
    const l = lines.get(o.line); let r; l.did++;
    for (let i = 0; ; i++) {   // both are safe to send twice, so no reply isn't the end of it
      try { r = await gdAsk(x.send, o.line, take ? "inbox_take" : "inbox_no", { job: o.id }); break; }
      catch (e) { if ((e.status && e.status < 500) || i >= 3) throw e; if (!i) x.toast("Weak signal. Trying again…"); await new Promise((ok) => setTimeout(ok, 1500)); }
    }
    l.did++; pack(l, r);
    if (!take) return x.toast("OK, you won't be asked about that one");
    coming.push({ id: o.id, ref: o.ref, at: Date.now() });
    const soon = new Date(o.pickup_at) - Date.now() < SOON;
    x.toast("The job is yours ✅");
    for (const s of [1500, 4000, 8000, 15000, 30000]) setTimeout(() => { if (coming.some((c) => c.id === o.id)) x.pick(); }, s);   // it comes as a job the desk gave
    // so their passenger can see and ring them. BUSY, not ON: still no offers
    if (soon && x.off()) await x.busy().then(() => x.toast("The job is yours ✅ You're BUSY while you do it"), () => {});
  }
  async function officeJob(o, take) {
    const r = await x.api(take ? "inbox_take" : "inbox_no", { cab: o.id, firm: o.company_id });
    x.took(take ? r.result : "declined", r.home, o.company_id);
  }

  function wire(root) {
    const each = (q, f) => root.querySelectorAll(q).forEach((b) => (b.onclick = () => f(b)));
    each("[data-ibopen]", () => { open = !isOpen(); if (open) lookAll(3000); x.changed(); });
    each("[data-iball]", () => { all = true; x.changed(); });
    each("[data-ibtake]", (b) => act(b.dataset.ibtake, true)); each("[data-ibno]", (b) => act(b.dataset.ibno, false));
  }
  return { home, html, jobs, wire, on, list, count: () => list().length + coming.length, quiet: () => x.quiet(), mine: (ref) => coming.some((c) => c.ref === ref), status: () => { open = null; lookAll(3000); } };
}
