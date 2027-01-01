// The job inbox (098): jobs nobody has taken yet, bookings for later included, to look through in their own time. For a driver who is OFF or
// BUSY it's where job offers go instead: no sound, no alert, nothing read out. A job leaves it by itself once another driver has it.
// Two kinds in one list: the office's own jobs (home's inbox, from CabDesk), and General Dispatcher's, which the app reads straight from there with
// a secret line that CabDesk hands it (home's dispatch.inbox), as for offers. The line stays in this page's memory: never shown, saved or logged.
// Some of General Dispatcher's have no price yet: each driver names theirs, and the passenger chooses, or rings them first. Those don't wait long, so a
// driver who is ON hears about a new one. OFF or BUSY, they wait without a sound like the rest. The same goes for a cab needed now, which is anyone's for a minute or two
// before the nearest driver is rung: whoever takes it first has it. A cab needed soon is only in the inboxes near it; one booked hours ahead is in everyone's.
// A booking from a passenger who saved this driver as a favourite (they scanned the cab's QR code) comes in a box of its own at the top, the Favourites box. Only that passenger's
// favourites have it at first, and everyone else only once the passenger has said yes to that. A driver who is ON hears about a new one, even for days ahead: for a cab now that's a job offer, to accept or reject, and the box has it without a sound.
// Each is cash or on account (the driver is paid at the end of the month). In Me they choose which kinds they're sent, and local or long trips (General Dispatcher's 202). A price that's chosen brings the job, as one the desk gave.
import { address } from "./driver-address.js";
import { helpWords } from "./driver-help.js";
import { gdAsk } from "./driver-line.js";
import { infoButton } from "./driver-note.js";
import { penceOf, plainPounds } from "./driver-keypad.js";

const SHOWN = 15000, HIDDEN = 60000;   // how often to look, with the list on screen and without
const PRICES = 8000;                   // while passengers wait for drivers' prices, for a driver who is ON, or has the list open
const SOON = 45 * 60000;               // a job for sooner than this makes them BUSY (as in 089)
const COMES = 90000;                   // how long a job they took may take to arrive here
const FEW = 6;

/** x: { clash(item) → a warning when the diary has something then, esc, money, dayName, hhmm, toast, api, send, firms() → [{ company_id, firm, home }], quiet() → OFF or BUSY, off(), hide() → a passenger can see the screen, showing() → it's on screen, live() → the page is awake,
 * place() → what this list is called on screen, towards(item) → on their way home, where() → where these settings are, in words, busy() → set them BUSY, has(ref) → that job is theirs here now, offered(job) → that job is on their screen as an offer now, pick() → fetch what has come, took(result, home, company_id) → an office job was taken, language(code), pad: the keypad (driver-keypad.js), priced(jobs) → new ones to name a price for, toTake(jobs) → new ones for whoever takes them first (kind "fav": from a passenger who saved them, later: not needed now), changed() } */
export function makeInbox(x) {
  const lines = new Map();   // line → { firm, company_id, why, jobs, at, bad, looking }
  const drafts = new Map(), told = new Set(), sent = new Map();   // drafts: a price being typed, by key. told: jobs to price they've heard about. sent: prices named, by the job's reference
  let kind = "", wish = null, wishing = null;   // kind: the ones on the list, cash or account, or all. wish: the jobs they've just said they take, until it's saved
  let coming = [], moving = null, open = null, all = false;   // coming: jobs taken from General Dispatcher that haven't arrived yet. open: null = as they're working or not

  // ---------- General Dispatcher's ----------
  const pack = (l, r) => { const seen = () => JSON.stringify([l.jobs.map((j) => (j.my ? { ...j, my: j.my.pence } : j)), l.bad, l.prices, l.wants]), was = seen();
    l.jobs = r.jobs ?? []; for (const j of l.jobs) if (j.my) sent.set(j.ref, { pence: j.my.pence, pickup: j.pickup, pickup_at: j.pickup_at });
    l.wants = r.wants ?? null; l.prices = r.prices === true; l.at = Date.now(); l.bad = false; news(l); return was !== seen();
  };
  const asks = (j) => j.price_kind === "driver_offers";
  /** A cab needed now, and booked for now: one for later has been in the inbox long enough, and rings when it's time */
  const now = (j) => !asks(j) && !j.held && new Date(j.pickup_at) - Date.now() < SOON && new Date(j.pickup_at) - new Date(j.booked_at) < SOON;
  /** From a passenger who saved this driver, theirs to take. It's told however far ahead it is. */
  const fromFan = (j) => j.favourite === true && !asks(j) && !j.held;
  const forReader = (l, j) => ({ inbox: true, id: j.id, ref: j.ref, firm: l.firm, pickup: j.pickup, pickup_lat: j.pickup_lat, pickup_lng: j.pickup_lng, dropoff: j.dropoff, vias: stops(j), pickup_at: j.pickup_at, asap: j.asap === true, account: j.pay === "account" });
  /** Tells a driver who is ON about new jobs: those to price, and those to take now. Each once, and once more when a job that was to price can be taken. */
  function news(l) {
    // One that's offered to them is told as an offer, and only so: read out twice, the second time would take the seconds they have to answer it
    // quiet (General Dispatcher's 229): it comes as an offer, or did and they missed it, so it's only on the list. It isn't told then, so it still can be if no offer could be made
    if (!x.quiet()) l.jobs.filter((j) => (now(j) || fromFan(j)) && x.offered(j)).forEach((j) => told.add(`now ${j.id}`));
    const take = x.quiet() || x.hide() ? [] : l.jobs.filter((j) => (now(j) || fromFan(j)) && !j.quiet && !j.why && !l.why && !told.has(`now ${j.id}`));
    take.forEach((j) => told.add(`now ${j.id}`));
    if (take.length) x.toTake(take.map((j) => ({ ...forReader(l, j), kind: fromFan(j) ? "fav" : "now", later: !now(j), dispatch: true, meter: j.price_kind !== "fixed", pay_pence: j.price_kind === "fixed" ? j.price_pence : null })));
    const fresh = l.jobs.filter((j) => asks(j) && !told.has(j.id)); if (!fresh.length || x.quiet()) return;   // still new when they're back ON
    fresh.forEach((j) => told.add(j.id)); const ask = fresh.filter((j) => !j.my && !j.why && !l.why);
    if (ask.length) x.priced(ask.map((j) => ({ ...forReader(l, j), kind: "bid" })));
  }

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
  const lookAll = (every = 0) => { for (const [line, l] of lines) if (Date.now() - l.at >= (l.prices && (x.showing() || !x.quiet()) ? Math.min(every, PRICES) : x.quiet() ? every : Math.min(every, SHOWN))) look(line); };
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
    const gd = [...lines.entries()].flatMap(([line, l]) => l.jobs.filter((j) => !coming.some((c) => c.id === j.id) && !x.offered(j)).map((j) => ({ key: `g${j.id}`, id: j.id, line, firm: l.firm, ref: j.ref, pickup: j.pickup, pickup_lat: j.pickup_lat, pickup_lng: j.pickup_lng, dropoff: j.dropoff || "",
      vias: stops(j), pickup_at: j.pickup_at, asap: j.asap === true, pax: j.people ?? 1, bags: j.bags ?? 0, language: j.language, help: j.help, meter: j.price_kind !== "fixed" && !asks(j), pay_pence: j.price_kind === "fixed" ? j.price_pence : null, held: j.held === true, why: j.why || l.why, account: j.pay === "account", advance: j.advance === true, miles: j.miles ?? null, now: now(j), fav: j.favourite === true, only: j.only_favourites === true, fresh: now(j) || fromFan(j), ask: asks(j), most: j.meter_most === true, about: j.estimate_pence ?? null, my: j.my?.pence ?? null, ends: j.my ? l.at + j.my.left * 1000 : null })));
    const office = x.firms().flatMap((f) => (f.home?.inbox ?? []).map((j) => ({ ...j, key: `c${j.id}`, company_id: f.company_id, firm: f.firm || f.home.company || "", picks: !f.home.first_accept })));
    return [...gd, ...office].sort((a, b) => new Date(a.pickup_at) - new Date(b.pickup_at));
  }
  /** Is there one? Not before both sides know about it. */
  const on = () => lines.size > 0 || x.firms().some((f) => Array.isArray(f.home?.inbox));
  const toPrice = () => list().filter((o) => o.ask && !stopped(o));
  const toTake = () => list().filter((o) => o.fresh && !stopped(o));
  const isOpen = () => open ?? (x.quiet() || toTake().some((o) => !o.fav || x.hide()) || coming.length > 0);
  const when = (o) => { const m = Math.round((new Date(o.pickup_at) - Date.now()) / 6e4); return o.asap || m <= 0 ? "Now" : m < 60 ? `In ${m} min` : x.hhmm(o.pickup_at); };
  const pay = (o) => o.meter ? "Meter fare" : x.money(o.pay_pence);
  const WHY = { documents: "One of your documents is out of date, so you can't take this one." };
  /** What stops them taking it now, in words for the driver */
  const stopped = (o) => o.held ? "Another driver is being asked first. Look again in a minute." : o.why ? WHY[o.why] ?? (/\s/.test(o.why) ? `${o.why}, so you can't take this one.` : "You can't take this one now. Ask the office.") : "";
  const words = (n) => `${n} job${n === 1 ? "" : "s"}`;
  const comes = () => coming.map((c) => `<div class="card ibx"><b>${x.esc(c.ref)} is yours ✅</b><p class="note" style="margin:4px 0 0">Getting the details…</p></div>`).join("");

  const typedFor = (o) => { const p = o.my ?? o.about; return drafts.get(o.key) ?? (p != null ? plainPounds(p) : ""); };
  /** A job to quote for, with as few words as will do, so it fits on the screen with its buttons: the rest is behind the i. The passenger's estimate is already in the
   * box, so a good one takes one tap. That they pay the quote or the meter, whichever is less, is the law on a local trip, so that always shows. */
  function quoteCard(o) {
    const no = stopped(o), text = typedFor(o), key = x.esc(o.key), off = moving || no ? " disabled" : "", busy = moving ? " disabled" : "", m = o.ends ? Math.max(1, Math.round((o.ends - Date.now()) / 6e4)) : 0, sent = o.my != null;
    const at = when(o), day = o.asap || at.startsWith("In ") || at === "Now" ? "" : x.dayName(o.pickup_at), stop = (dot, t) => `<div><i class="${dot}"></i><span>${address(t, true)}</span></div>`;
    const facts = [`${o.pax} ${o.pax === 1 ? "person" : "people"}`, o.bags ? `${o.bags} bag${o.bags === 1 ? "" : "s"}` : "", milesOf(o), o.language ? `Speaks ${x.language(o.language)}` : "", x.towards(o) ? "On your way" : ""].filter(Boolean);
    const about = infoButton(o.key, [[o.firm, o.ref].filter(Boolean).join(" · "), `${o.about != null ? `The passenger was told about ${x.money(o.about)}. ` : ""}You name your price, and they choose a driver. They may ring you first.`, o.most ? "They pay your quote or the meter, whichever is less, so run the meter too." : "", o.fav ? FAV(o) : "", o.account ? ACCOUNT : ""].filter(Boolean));
    const tag = [o.fav ? "⭐ Favourite" : "", o.account ? "Account" : ""].filter(Boolean).map((t) => `<i class="${t.toLowerCase()}">${t}</i>`).join("");
    return `<div class="card ibx ibo" data-inbox="${key}"><div class="ibt"><b>${x.esc([day, at].filter(Boolean).join(" "))}</b>${sent ? `<b class="ibp">${x.esc(x.money(o.my))}</b>` : o.about != null ? `<span>Est. ${x.esc(x.money(o.about))}</span>` : ""}${about}</div>
      <div class="ibr">${stop("", o.pickup)}${o.vias.map((v) => stop("v", v)).join("")}${stop("e", o.dropoff || "Ask the passenger")}</div>
      <div class="ibf">${tag}${x.esc(facts.join(" · "))}</div>${o.help?.length ? `<p class="ibn">♿ ${x.esc(helpWords(o.help))}</p>` : ""}${o.most ? `<p class="ibf">Your quote or the meter, whichever is less</p>` : ""}${no ? `<p class="ibn">${x.esc(no)}</p>` : x.clash(o)}
      ${sent ? `<p class="ibn">Sent ✅${m && m < 60 ? ` ${m} min left` : ""}</p>
      <div class="ibb"><button class="btn alt" data-ibback="${key}"${busy}>Take it back</button><button class="btn alt" data-ibprice="${key}"${off}>${moving === o.key ? "Sending…" : "Change"}</button></div>`
      : `<div class="ibq"><button class="btn alt" data-ibless="${key}" aria-label="£1 less"${off}>−</button><button class="ibv" data-ibprice="${key}"${text ? ' aria-label="Your quote. Tap to change"' : ""}${off}><b>${text ? `£${x.esc(text)}` : "£ ?"}</b>${text ? "" : "<small>Tap to type</small>"}</button><button class="btn alt" data-ibmore="${key}" aria-label="£1 more"${off}>+</button></div>
      <div class="ibb"><button class="btn alt" data-ibno="${key}"${busy}>Not for me</button><button class="btn brick" data-ibsend="${key}"${off}>${moving === o.key ? "Sending…" : "Send quote"}</button></div>`}</div>`;
  }
  const ACCOUNT = "On account: you're paid at the end of the month. Don't take payment.";
  const FAV = (o) => o.only ? `Only this customer's favourite drivers can see it.${o.ask ? "" : " The first to take it gets it."}` : "Other drivers can see it now too.";
  const milesOf = (o) => o.miles != null ? `About ${o.miles < 10 ? o.miles : Math.round(o.miles)} mile${o.miles === 1 ? "" : "s"}` : "";
  const tags = (o) => { const t = [o.account ? "Account" : "", o.line ? (o.advance ? "Advance" : new Date(o.pickup_at) - Date.now() < SOON ? "ASAP" : "") : ""].filter(Boolean); return t.length ? `<div class="ibg">${t.map((q) => `<i class="${q.toLowerCase()}">${q}</i>`).join("")}</div>` : ""; };
  function card(o) {
    const no = stopped(o), stop = (dot, t) => `<div><i class="${dot}"></i><span>${address(t, true)}</span></div>`;
    const facts = [o.firm, o.ref, `${o.pax} ${o.pax === 1 ? "person" : "people"}`, o.bags ? `${o.bags} bag${o.bags === 1 ? "" : "s"}` : "", milesOf(o), o.flight ? `Flight ${o.flight}` : "", o.cabs > 1 ? `cab ${o.cab} of ${o.cabs}` : "", o.language ? `Speaks ${x.language(o.language)}` : "", x.towards(o) ? "On your way" : ""].filter(Boolean);
    return `<div class="card ibx" data-inbox="${x.esc(o.key)}"><div class="ibt"><b>${x.esc(when(o))}</b><b class="ibp">${x.esc(pay(o))}</b></div>${tags(o)}
      <div class="ibr">${o.vip && !o.pickup ? `<div><i></i><span>VIP job. Where and who, once it's yours.</span></div>` : stop("", o.pickup) + o.vias.map((v) => stop("v", v)).join("") + stop("e", o.dropoff || "Ask the passenger")}</div>
      <div class="ibf">${facts.map(x.esc).join(" · ")}</div>${o.help?.length ? `<p class="ibn">♿ ${x.esc(helpWords(o.help))}</p>` : ""}${o.fav ? `<p class="ibf">${FAV(o)}</p>` : ""}${o.account ? `<p class="ibf">${ACCOUNT}</p>` : ""}${no ? `<p class="ibn">${x.esc(no)}</p>` : x.clash(o)}
      <div class="ibb"><button class="btn alt" data-ibno="${x.esc(o.key)}"${moving ? " disabled" : ""}>Not for me</button><button class="btn brick" data-ibtake="${x.esc(o.key)}"${moving || no ? " disabled" : ""}>${moving === o.key ? "Sending…" : o.picks ? "I can do it" : "Take it"}</button></div></div>`;
  }
  /** Bookings from passengers who saved this driver, above the rest and always open. None: no box. */
  function favourites() {
    const got = list().filter((o) => o.fav && !o.ask); if (!got.length || x.hide()) return ""; let day = "", out = "";
    for (const o of got) { const d = o.asap ? "Today" : x.dayName(o.pickup_at); if (d !== day) out += `<div class="ibd">${x.esc(d)}</div>`; day = d; out += card(o); }
    return `<section class="ibfav" aria-label="Favourites"><h2>⭐ Favourites <i>${got.length}</i></h2><p>From your own customers: they saved you as a favourite driver.</p>${out}</section>`;
  }
  /** The jobs, by day, without those for a quote. empty: say so when there are none */
  function jobs(favs = true, empty = true) {
    const own = favs ? favourites() : "", every = list().filter((o) => !o.ask && (x.hide() || !o.fav)), got = every.filter((o) => !kind || (o.account ? "account" : "cash") === kind); let day = "", out = own + comes();
    if (x.hide()) return `${out}<div class="card ibx"><p class="note" style="margin:0">Passenger on board, so ${x.place()} is hidden${got.length ? `. ${words(got.length)} waiting` : ""}.</p></div>`;
    if (kind || every.some((o) => o.account)) out += `<div class="ibk" role="group" aria-label="Show">${[["", "All"], ["cash", "Cash"], ["account", "Account"]].map(([k, t]) => `<button class="btn ${k === kind ? "brick" : "alt"}" data-ibkind="${k}" aria-pressed="${k === kind}">${t}</button>`).join("")}</div>`;
    if (every.length && !got.length) out += `<p class="empty" style="padding:18px 10px">No ${kind} jobs here just now.</p>`;
    for (const o of all ? got : got.slice(0, FEW)) { const d = o.asap ? "Today" : x.dayName(o.pickup_at); if (d !== day) out += `<div class="ibd">${x.esc(d)}</div>`; day = d; out += card(o); }
    if (!all && got.length > FEW) out += `<button class="btn alt bigbtn" data-iball>Show ${got.length - FEW} more</button>`;
    if ([...lines.values()].some((l) => l.bad)) out += `<p class="note">Can't reach the dispatcher just now, so this may be out of date.</p>`;
    const w = wants(), not = w && [w.skips ? `${w.skips} jobs` : "", w.trips ? `${w.trips === "local" ? "long" : "local"} trips` : ""].filter(Boolean).join(" or "); if (not) out += `<p class="note">You aren't sent ${not}. You can change that in ${x.where()}.</p>`;
    return out || !empty ? out : `<p class="empty" style="padding:18px 10px">Your inbox is empty.<br>Jobs nobody has taken wait here, without a sound.</p>`;
  }
  /** The part of the Jobs page: open while they're OFF or BUSY, else one line until it's tapped */
  function html() {
    if (!on()) return "";
    const favs = favourites(), rest = (o) => !o.ask && (!favs || !o.fav), n = list().filter(rest).length, t = x.quiet() ? 0 : toTake().filter(rest).length, show = isOpen(); if (!n && !coming.length && !x.quiet()) return favs;
    return `${favs}<section class="inbox"><button class="ibh" data-ibopen aria-expanded="${show}"><span><b>Inbox</b><small>${t ? `${words(t)} needed now. First to take ${t === 1 ? "it gets it" : "one gets it"}` : n ? `${words(n)} nobody has taken yet` : "Nothing waiting"}</small></span>${n ? `<i class="n">${n}</i>` : ""}<em>${show ? "Hide" : "Show"}</em></button>${show ? jobs(false) : ""}</section>`;
  }

  // ---------- quotes: jobs where each driver names a price, on a page of their own ----------
  const unquoted = () => toPrice().filter((o) => o.my == null);
  /** done: the ones they've sent a quote for, else those still waiting for it, soonest first */
  function quotes(done) {
    const got = list().filter((o) => o.ask && (o.my != null) === done); let out = "";
    if (x.hide()) { const n = list().filter((o) => o.ask).length; return done || !n ? "" : `<div class="card ibx"><p class="note" style="margin:0">Passenger on board, so your quotes are hidden. ${words(n)} waiting.</p></div>`; }
    out += got.map(quoteCard).join("");
    if (!done && [...lines.values()].some((l) => l.bad)) out += `<p class="note">Can't reach the dispatcher just now, so this may be out of date.</p>`;
    return out;
  }

  // ---------- the jobs they're sent ----------
  const wants = () => wish ?? [...lines.values()].find((l) => l.wants)?.wants ?? null;
  /** For Me. Nothing until General Dispatcher knows about it. */
  function wantsCard() {
    const w = wants(); if (!w) return "";
    const three = (name, now, all) => `<div class="ibk" role="group" aria-label="${name}">${all.map(([v, t]) => `<button class="btn ${v === (now ?? "") ? "brick" : "alt"}" data-ibwant="${name}" data-to="${v}" aria-pressed="${v === (now ?? "")}">${t}</button>`).join("")}</div>`;
    return `<div class="card"><h2>Jobs you're sent</h2><p>You aren't sent the kinds you leave out, in your inbox or as an offer.</p>
      ${three("skips", w.skips, [["", "Cash and account"], ["account", "Cash only"], ["cash", "Account only"]])}<p class="note">On account, you're paid at the end of the month and take nothing from the passenger.</p>
      ${three("trips", w.trips, [["", "All trips"], ["local", "Local only"], ["long", "Long only"]])}
      <div class="ibq"><button class="btn alt" data-ibmiles="-1" aria-label="1 mile less"${w.long_miles <= 1 ? " disabled" : ""}>−</button><p class="ibm"><b>${w.long_miles} mile${w.long_miles === 1 ? "" : "s"}</b><small>or more is a long trip</small></p><button class="btn alt" data-ibmiles="1" aria-label="1 mile more"${w.long_miles >= 200 ? " disabled" : ""}>+</button></div>
      <p class="note">From the pickup to the drop-off. If a job has no drop-off yet, you still get it.</p></div>`;
  }
  /** Shown at once, and sent when they've stopped tapping, to every firm */
  function want(more) {
    const w = wants(); if (!w) return; wish = { ...w, ...more }; x.changed(); clearTimeout(wishing); wishing = setTimeout(saveWants, 700);
  }
  async function saveWants() {
    const w = wish, to = [...lines].filter(([, l]) => l.wants);
    try {
      for (const [line, l] of to) { l.did++; const r = await gdAsk(x.send, line, "inbox_wants", { skips: w.skips, trips: w.trips, long_miles: w.long_miles }); l.did++; pack(l, r); }
      if (wish === w) { wish = null; x.toast("Saved ✅"); }
    } catch { if (wish === w) { wish = null; x.toast("That wasn't saved. Check your signal and try again.", true); lookAll(); } }
    x.changed();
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
  async function dispatchJob(o, how, pence) {
    const l = lines.get(o.line); let r; l.did++;
    for (let i = 0; ; i++) {   // all are safe to send twice, so no reply isn't the end of it
      try { r = await gdAsk(x.send, o.line, `inbox_${how}`, { job: o.id, ...(how === "price" ? { pence } : {}) }); break; }
      catch (e) { if ((e.status && e.status < 500) || i >= 3) throw e; if (!i) x.toast("Weak signal. Trying again…"); await new Promise((ok) => setTimeout(ok, 1500)); }
    }
    l.did++; pack(l, r);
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
    each("[data-ibkind]", (b) => { kind = b.dataset.ibkind; all = false; x.changed(); });
    each("[data-ibwant]", (b) => want({ [b.dataset.ibwant]: b.dataset.to || null })); each("[data-ibmiles]", (b) => want({ long_miles: Math.min(200, Math.max(1, wants().long_miles + Number(b.dataset.ibmiles))) }));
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
  /** Finished jobs between two times, for their history (driver-past.js; General Dispatcher's 213). bad: one didn't answer */
  async function past(from, to) {
    let bad = false; const got = await Promise.all([...lines].map(([line, l]) => gdAsk(x.send, line, "inbox_history", { from, to }).then((r) => (r.past ?? []).map((j) => ({ ...j, kind: "gd", firm: l.firm, at: j.pickup_at, pence: j.price_kind === "meter" ? null : j.price_pence, meter: j.price_kind === "meter" })),
      (e) => { if (![400, 404].includes(e.status)) bad = true; return []; })));   // 400: it doesn't know about this yet. 404: they don't work for that firm any more
    return { jobs: got.flat(), bad };
  }
  return { home, html, jobs, quotes, past, wantsCard, wire, on, list, count: () => list().filter((o) => !o.ask).length + coming.length, toQuote: () => unquoted().length, toTake: () => toTake().length, asking: (id) => list().some((o) => o.id === id && (o.fresh || o.ask && o.my == null)), look: () => lookAll(), chosen, who, quiet: () => x.quiet(), mine: (ref) => coming.some((c) => c.ref === ref), status: () => { open = null; lookAll(3000); } };
}
