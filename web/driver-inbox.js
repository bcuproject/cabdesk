// The job inbox (098): jobs nobody has taken yet, bookings for later included, to look through in their own time. For a driver who is OFF or
// BUSY it's where job offers go instead: no sound, no alert, nothing read out. A job leaves it by itself once another driver has it.
// Two kinds in one list: the office's own jobs (home's inbox, from CabDesk), and General Dispatcher's, which the app reads straight from there with
// a secret line that CabDesk hands it (home's dispatch.inbox), as for offers. The line stays in this page's memory: never shown, saved or logged.
// Some of General Dispatcher's have no price yet: each driver names theirs, and the passenger chooses, or rings them first. Those don't wait long, so a
// driver who is ON hears about a new one. OFF or BUSY, they wait without a sound like the rest. A price that's chosen brings the job, as one the desk gave.
import { address } from "./driver-address.js";
import { gdAsk } from "./driver-line.js";
import { penceOf, plainPounds } from "./driver-keypad.js";

const SHOWN = 15000, HIDDEN = 60000;   // how often to look, with the list on screen and without
const PRICES = 8000;                   // while passengers wait for drivers' prices, for a driver who is ON, or has the list open
const SOON = 45 * 60000;               // a job for sooner than this makes them BUSY (as in 089)
const COMES = 90000;                   // how long a job they took may take to arrive here
const FEW = 6;

/** x: { esc, money, dayName, hhmm, toast, api, send, firms() → [{ company_id, firm, home }], quiet() → OFF or BUSY, off(), hide() → a passenger can see the screen, showing() → it's on screen, live() → the page is awake,
 * towards(item) → on their way home, busy() → set them BUSY, has(ref) → that job is theirs here now, pick() → fetch what has come, took(result, home, company_id) → an office job was taken, language(code), pad: the keypad (driver-keypad.js), priced(jobs) → new ones to name a price for, changed() } */
export function makeInbox(x) {
  const lines = new Map();   // line → { firm, company_id, why, jobs, at, bad, looking }
  const drafts = new Map(), told = new Set(), sent = new Map();   // drafts: a price being typed, by key. told: jobs to price they've heard about. sent: prices named, by the job's reference
  let coming = [], moving = null, open = null, all = false;   // coming: jobs taken from General Dispatcher that haven't arrived yet. open: null = as they're working or not

  // ---------- General Dispatcher's ----------
  const pack = (l, r) => { const seen = () => JSON.stringify([l.jobs.map((j) => (j.my ? { ...j, my: j.my.pence } : j)), l.bad, l.prices, l.fares, l.says, l.pass, l.points]), was = seen();
    l.jobs = r.jobs ?? []; l.fares = r.fares ?? []; l.says = r.says ?? []; l.pass = r.pass === true; l.points = r.points === true; for (const j of l.jobs) if (j.my) sent.set(j.ref, { pence: j.my.pence, pickup: j.pickup, pickup_at: j.pickup_at });
    l.prices = r.prices === true; l.at = Date.now(); l.bad = false; news(l); return was !== seen();
  };
  const asks = (j) => j.price_kind === "driver_offers";
  /** Tells a driver who is ON about new jobs to price */
  function news(l) {
    const fresh = l.jobs.filter((j) => asks(j) && !told.has(j.id)); if (!fresh.length || x.quiet()) return;   // still new when they're back ON
    fresh.forEach((j) => told.add(j.id)); const ask = fresh.filter((j) => !j.my && !j.why && !l.why);
    if (ask.length) x.priced(ask.map((j) => ({ kind: "bid", inbox: true, id: j.id, ref: j.ref, firm: l.firm, pickup: j.pickup, pickup_lat: j.pickup_lat, pickup_lng: j.pickup_lng, dropoff: j.dropoff, vias: stops(j), pickup_at: j.pickup_at, asap: j.asap === true })));
  }

  function look(line) {
    const l = lines.get(line); if (!l) return Promise.resolve();
    return l.looking ??= (async () => {
      const n = l.did;
      try { const r = await gdAsk(x.send, line, "inbox"); if (n === l.did && pack(l, r)) x.changed(); }
      catch (e) {
        l.at = Date.now(); if (n !== l.did) return;
        if (e.status === 404 && (l.jobs.length || l.fares?.length)) { l.jobs = []; l.fares = []; x.changed(); }   // they don't work for that firm any more
        else if (!l.bad && e.status !== 404) { l.bad = true; x.changed(); }
      } finally { l.looking = null; }
    })();
  }
  const lookAll = (every = 0) => { for (const [line, l] of lines) if (Date.now() - l.at >= (l.prices && (x.showing() || !x.quiet()) ? Math.min(every, PRICES) : every)) look(line); };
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
      vias: stops(j), pickup_at: j.pickup_at, asap: j.asap === true, pax: j.people ?? 1, bags: j.bags ?? 0, language: j.language, meter: j.price_kind !== "fixed" && !asks(j), pay_pence: j.price_kind === "fixed" ? j.price_pence : null, held: j.held === true, why: j.why || l.why, ask: asks(j), about: j.estimate_pence ?? null, my: j.my?.pence ?? null, ends: j.my ? l.at + j.my.left * 1000 : null })));
    const office = x.firms().flatMap((f) => (f.home?.inbox ?? []).map((j) => ({ ...j, key: `c${j.id}`, company_id: f.company_id, firm: f.firm || f.home.company || "", picks: !f.home.first_accept })));
    return [...gd, ...office].sort((a, b) => new Date(a.pickup_at) - new Date(b.pickup_at));
  }
  /** Is there one? Not before both sides know about it. */
  const on = () => lines.size > 0 || x.firms().some((f) => Array.isArray(f.home?.inbox));
  const toPrice = () => list().filter((o) => o.ask && !stopped(o));
  const isOpen = () => open ?? (x.quiet() || toPrice().length > 0);
  const when = (o) => { const m = Math.round((new Date(o.pickup_at) - Date.now()) / 6e4); return o.asap || m <= 0 ? "Now" : m < 60 ? `In ${m} min` : x.hhmm(o.pickup_at); };
  const pay = (o) => o.ask ? (o.my != null ? x.money(o.my) : "Your price?") : o.meter ? "Meter fare" : x.money(o.pay_pence);
  const WHY = { documents: "One of your documents is out of date, so you can't take this one." };
  /** What stops them taking it now, in words for the driver */
  const stopped = (o) => o.held ? "Another driver is being asked first. Look again in a minute." : o.why ? WHY[o.why] ?? (/\s/.test(o.why) ? `${o.why}, so you can't take this one.` : "You can't take this one now. Ask the office.") : "";
  const words = (n) => `${n} job${n === 1 ? "" : "s"}`;
  const comes = () => coming.map((c) => `<div class="card ibx"><b>${x.esc(c.ref)} is yours ✅</b><p class="note" style="margin:4px 0 0">Getting the details…</p></div>`).join("");

  const typedFor = (o) => { const p = o.my ?? o.about; return drafts.get(o.key) ?? (p != null ? plainPounds(p) : ""); };
  /** Naming a price: the passenger's estimate is already there, so a good one takes one tap */
  function priceBox(o, no) {
    const text = typedFor(o), key = x.esc(o.key), off = moving || no ? " disabled" : "", m = o.ends ? Math.max(1, Math.round((o.ends - Date.now()) / 6e4)) : 0;
    const said = o.my != null ? `<p class="ibn">Sent ✅ The passenger can see your ${x.esc(x.money(o.my))} and may ring you.${m && m < 60 ? ` It lasts ${m} more minute${m === 1 ? "" : "s"}.` : ""}</p>` : `<p class="ibf">${o.about != null ? `The passenger was told about ${x.esc(x.money(o.about))}. ` : ""}Send what you'd do it for. They choose.</p>`;
    return `${said}<div class="ibq"><button class="btn alt" data-ibless="${key}" aria-label="£1 less"${off}>−</button><button class="ibv" data-ibprice="${key}"${off}><b>${text ? `£${x.esc(text)}` : "£ ?"}</b><small>${text ? "Tap to change" : "Tap to type"}</small></button><button class="btn alt" data-ibmore="${key}" aria-label="£1 more"${off}>+</button></div>
      <div class="ibb">${o.my != null ? `<button class="btn alt" data-ibback="${key}"${moving ? " disabled" : ""}>Take it back</button>` : `<button class="btn alt" data-ibno="${key}"${moving ? " disabled" : ""}>Not for me</button>`}<button class="btn brick" data-ibsend="${key}"${off}>${moving === o.key ? "Sending…" : o.my != null ? "Change price" : "Send price"}</button></div>`;
  }
  function card(o) {
    const no = stopped(o), stop = (dot, t) => `<div><i class="${dot}"></i><span>${address(t, true)}</span></div>`;
    const facts = [o.firm, o.ref, `${o.pax} ${o.pax === 1 ? "person" : "people"}`, o.bags ? `${o.bags} bag${o.bags === 1 ? "" : "s"}` : "", o.flight ? `Flight ${o.flight}` : "", o.cabs > 1 ? `cab ${o.cab} of ${o.cabs}` : "", o.language ? `Speaks ${x.language(o.language)}` : "", x.towards(o) ? "On your way" : ""].filter(Boolean);
    return `<div class="card ibx" data-inbox="${x.esc(o.key)}"><div class="ibt"><b>${x.esc(when(o))}</b><b class="ibp">${x.esc(pay(o))}</b></div>
      <div class="ibr">${o.vip && !o.pickup ? `<div><i></i><span>VIP job. Where and who, once it's yours.</span></div>` : stop("", o.pickup) + o.vias.map((v) => stop("v", v)).join("") + stop("e", o.dropoff || "Ask the passenger")}</div>
      <div class="ibf">${facts.map(x.esc).join(" · ")}</div>${no ? `<p class="ibn">${x.esc(no)}</p>` : ""}
      ${o.ask ? priceBox(o, no) : `<div class="ibb"><button class="btn alt" data-ibno="${x.esc(o.key)}"${moving ? " disabled" : ""}>Not for me</button><button class="btn brick" data-ibtake="${x.esc(o.key)}"${moving || no ? " disabled" : ""}>${moving === o.key ? "Sending…" : o.picks ? "I can do it" : "Take it"}</button></div>`}</div>`;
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
    const n = list().length, p = toPrice().filter((o) => o.my == null).length, show = isOpen(); if (!n && !coming.length && !x.quiet()) return "";
    return `<section class="inbox"><button class="ibh" data-ibopen aria-expanded="${show}"><span><b>Inbox</b><small>${p ? `${words(p)} waiting for your price` : n ? `${words(n)} nobody has taken yet` : "Nothing waiting"}</small></span>${n ? `<i class="n">${n}</i>` : ""}<em>${show ? "Hide" : "Show"}</em></button>${show ? jobs() : ""}</section>`;
  }

  // ---------- taking one, or not ----------
  /** how: take, no, price (pence) or unprice */
  async function act(key, how, pence) {
    const o = list().find((q) => q.key === key), take = how === "take"; if (!o || moving) return; moving = key; x.changed();
    try {
      if (o.line) await dispatchJob(o, how, pence); else await officeJob(o, take);
    } catch (e) {
      x.toast(e.status === 409 ? e.message : e.status === 404 ? "Sorry, that job has gone" : e.status || !o.line ? e.message : "That didn't go through. Check your signal and try again.", true);
      if (o.line) { const l = lines.get(o.line); if (l) { l.did++; l.looking = null; look(o.line); } }
    } finally { moving = null; x.changed(); }
  }
  async function tell(line, how, more) {
    const l = lines.get(line); let r; l.did++;
    for (let i = 0; ; i++) {   // all are safe to send twice, so no reply isn't the end of it
      try { r = await gdAsk(x.send, line, `inbox_${how}`, more); break; }
      catch (e) { if ((e.status && e.status < 500) || i >= 3) throw e; if (!i) x.toast("Weak signal. Trying again…"); await new Promise((ok) => setTimeout(ok, 1500)); }
    }
    l.did++; pack(l, r);
  }
  /** Finished trips that need a fare (driver-fare.js), and sending one */
  /** What the passenger of a job they have already said on the trip's page (General Dispatcher's 189): they're coming, they're there, or they need help */
  const SAYS = { coming: "says they'll be there", change: "wants to change something. The office will sort it out", here: "says they're at the pickup", help: "needs help getting to the cab" };
  const says = () => [...lines.values()].flatMap((l) => (l.says ?? []).filter((s) => SAYS[s.says]).map((s) => `<div class="card ibx" role="status" data-says="${x.esc(s.says)}"><b>${s.says === "help" ? "⚠️ " : ""}Your passenger ${SAYS[s.says]}</b><p class="note" style="margin:4px 0 0">${x.esc(s.ref)}</p></div>`)).join("");
  const fares = () => [...lines.entries()].flatMap(([line, l]) => (l.fares ?? []).map((f) => ({ ...f, line, firm: l.firm })));
  const fare = (f, pence, people) => tell(f.line, "fare", { job: f.job_id, pence, people }).catch((e) => { look(f.line); throw e; });
  /** The firms with TaxiPass (points) or the Privilege Pass on, never both, and this driver's passes, points and rewards with one of them (driver-rewards.js). Only the key is shared, never the line */
  const passFirms = () => [...lines.values()].filter((l) => l.pass || l.points).map((l) => ({ key: l.company_id, firm: l.firm, points: !!l.points }));
  const passes = (key) => { const at = [...lines].find(([, l]) => l.company_id === key); return at ? gdAsk(x.send, at[0], at[1].points ? "inbox_points" : "inbox_passes").then((r) => (at[1].points ? { ...r.points, taxipass: true } : r.passes)) : Promise.reject(new Error("gone")); };
  async function dispatchJob(o, how, pence) {
    await tell(o.line, how, { job: o.id, ...(how === "price" ? { pence } : {}) });
    if (how === "price") { drafts.delete(o.key); return x.toast(`${x.money(pence)} sent to the passenger ✅`); }
    if (how === "unprice") { sent.delete(o.ref); drafts.delete(o.key); return x.toast("OK, you've taken your price back"); }
    if (how === "no") return x.toast("OK, you won't be asked about that one");
    coming.push({ id: o.id, ref: o.ref, at: Date.now() });
    const soon = new Date(o.pickup_at) - Date.now() < SOON;
    x.toast("The job is yours ✅");
    for (const s of [1500, 4000, 8000, 15000, 30000]) setTimeout(() => { if (coming.some((c) => c.id === o.id)) x.pick(); }, s);   // it comes as a job the desk gave
    // so their passenger can see and ring them. BUSY, not ON: still no offers
    if (soon && x.off()) await x.busy().then(() => x.toast("The job is yours ✅ You're BUSY while you do it"), () => {});
  }
  /** A passenger chose their price, and the job is here. The words for it, or null when it's another job. OFF, they're set BUSY for one that's soon, as when they take one. */
  function chosen(ref) {
    const p = sent.get(ref); if (!p) return null; sent.delete(ref);
    if (new Date(p.pickup_at) - Date.now() < SOON && x.off()) x.busy().catch(() => {});
    return `A passenger chose your ${x.money(p.pence)} ✅`;
  }
  /** The passenger ringing about a price, before they choose (driver-ring.js) */
  const who = (ref) => { const p = sent.get(ref); return p ? { name: "", asks: `About your ${x.money(p.pence)}`, pickup: p.pickup } : null; };
  async function officeJob(o, take) {
    const r = await x.api(take ? "inbox_take" : "inbox_no", { cab: o.id, firm: o.company_id });
    x.took(take ? r.result : "declined", r.home, o.company_id);
  }

  function wire(root) {
    const each = (q, f) => root.querySelectorAll(q).forEach((b) => (b.onclick = () => f(b)));
    each("[data-ibopen]", () => { open = !isOpen(); if (open) lookAll(3000); x.changed(); });
    each("[data-iball]", () => { all = true; x.changed(); });
    each("[data-ibtake]", (b) => act(b.dataset.ibtake, "take")); each("[data-ibno]", (b) => act(b.dataset.ibno, "no")); each("[data-ibback]", (b) => act(b.dataset.ibback, "unprice"));
    each("[data-ibprice]", (b) => type(b.dataset.ibprice)); each("[data-ibless]", (b) => step(b.dataset.ibless, -100)); each("[data-ibmore]", (b) => step(b.dataset.ibmore, 100));
    each("[data-ibsend]", (b) => { const o = find(b.dataset.ibsend), pence = o && penceOf(typedFor(o)); if (pence) act(o.key, "price", pence); else if (o) type(o.key); });   // no price yet: they type one
  }
  const find = (key) => list().find((q) => q.key === key);
  function step(key, by) { const o = find(key); if (!o) return; const p = penceOf(plainPounds(Math.round((parseFloat(typedFor(o)) || 0) * 100) + by)); if (p) drafts.set(key, plainPounds(p)); x.changed(); }
  /** Their price, on the keypad, with the job in sight. Closed before it's sent, the price stays in the box. */
  function type(key) {
    const o = find(key); if (!o) return;
    x.pad.open({ title: o.my != null ? "Change your price" : "Your price", stops: [o.pickup, ...o.vias, o.dropoff || "Ask the passenger"], facts: [o.about != null ? `The passenger was told about ${x.money(o.about)}` : "", when(o)].filter(Boolean).join(" · "),
      text: typedFor(o), send: (p) => `Send ${p}`, still: () => { const now = find(key); return !!now && !stopped(now) && !x.hide(); }, typed: (t) => drafts.set(key, t), closed: () => x.changed(), done: (pence) => act(key, "price", pence) });
  }
  return { home, html, jobs, wire, on, list, says, fares, fare, passFirms, passes, look: () => lookAll(0), count: () => list().length + coming.length, waiting: () => toPrice().filter((o) => o.my == null).length, asking: (id) => list().some((o) => o.id === id && o.ask && o.my == null), chosen, who, quiet: () => x.quiet(), mine: (ref) => coming.some((c) => c.ref === ref), status: () => { open = null; lookAll(3000); } };
}
