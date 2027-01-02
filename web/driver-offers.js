// Job offers from General Dispatcher in the driver app (089). It picked this driver and holds the job; CabDesk only hands the app a secret "line"
// for the offer, and the app asks General Dispatcher what the job is and answers it there (as for a passenger's call: driver-line.js).
// There can be several at once, each with its own line. Nothing here ever accepts by itself, and letting one run out isn't a no.
// One from a passenger at the cab, who scanned the QR code (job.street, 104), is taken on the meter or at a price typed here. The passenger accepts the price
// first: until then the offer is "priced", and stays on the screen.
// An accepted job goes to driver-line.js, which has the job card, the steps and Busy.
import { helpWords } from "./driver-help.js";
import { gdAsk } from "./driver-line.js";

const LOOK = 5000, AGAIN = 30000;   // how often to look at one that's waiting, and to sound again until it's answered
const OURS = "You have accepted this booking.", NOT = "You have rejected this booking.", UNSENT = "Your rejection hasn't gone through yet. Still trying.", GONE = "Job no longer available.";
const SHORT = 60000, QUICK = 2000, NEAR = 12000, SAY = 7000, TICKS = 30, SLOW = 8000, PRICED = 5 * 60000;   // an offer this short (they're 30 seconds) is looked at more often, and isn't read out again near its end. The seconds tick from 30

// The jobs they've declined, on this device: not shown again unless it pays more, even if the no didn't get through before the offer ran out and it's sent again
const NOS = "cabdesk.declinedJobs", KEEP = 12 * 36e5;
const nos = () => { try { return JSON.parse(localStorage.getItem(NOS) || "[]").filter(([, at]) => Date.now() - at < KEEP); } catch { return []; } };
const keepNo = (key, pence) => { try { localStorage.setItem(NOS, JSON.stringify([...nos().filter(([k]) => k !== key), [key, Date.now(), pence ?? null]].slice(-200))); } catch {} };

/** x: { sb, api, send, homes(), toast, where(), on() → ON, not Busy by choice, quiet() → a call is on, busy() → on a job or trip, news(offer, again), tick(seconds left, id) → once a second, ended(id) → answered, gone or run out, given(offer), adopt(offer, reply), nudged() → something came on the channel, perhaps a passenger ringing (093), changed() } */
export function makeOffers(x) {
  let wished = null;   // { id, yes, at }: answered on its notification before this page had the offer
  let offers = [], picking = false, again = false;
  const chans = new Map(), over = new Set(), here = (o) => offers.includes(o);
  // Time to tell General Dispatcher "heard". Another of their devices, one that reads nothing out, may have said so already: read tells it this one really did,
  // and their time starts again (General Dispatcher's 214). sent: 1 for "heard", 2 with read. knows: it understands "heard" at all
  const due = (o) => o.heard && o.knows && (o.read ? o.sent < 2 : !o.started && !o.sent);
  const held = (o) => !o.started || o.aloud || (o.read && due(o));   // no countdown yet: it's being read out here, whatever the other devices say
  const waiting = (o) => o.status === "waiting" && o.until > Date.now();
  const priced = (o) => o.status === "priced";
  /** The ones to show, the one that runs out first at the top */
  const list = () => x.on() ? offers.filter((o) => waiting(o) || priced(o)).sort((a, b) => a.until - b.until).map(shape) : [];
  const stops = (j) => (j.stops ?? []).map((s) => (typeof s === "string" ? s : s?.address ?? "")).filter(Boolean);
  /** As the app's own offers are */
  function shape(o) {
    const j = o.job;
    return { id: o.id, dispatch: true, firm: o.firm, ref: j.ref, pickup: j.pickup, pickup_lat: j.pickup_lat, pickup_lng: j.pickup_lng, dropoff: j.dropoff || "", vias: stops(j), pickup_at: j.pickup_at ?? new Date().toISOString(),
      pax: j.people ?? 1, bags: j.bags ?? 0, asap: j.asap === true, language: j.language, help: helpWords(j.help), pay_pence: j.price_kind === "fixed" ? j.price_pence : null, meter: j.price_kind !== "fixed" && !j.street, street: j.street === true, account: j.pay === "account", favourite: j.favourite === true, said: priced(o) ? o.pence : null, expires_at: new Date(o.until).toISOString(), km: o.km,
      total: o.total, held: held(o), mute: o.mute, follow: o.follow, moving: o.moving, blocked: !o.follow && x.busy() };
  }

  const gd = (o, action, extra) => gdAsk(x.send, o.line, action, extra);
  function next(o, ms) { clearTimeout(o.timer); o.timer = here(o) ? setTimeout(look, ms ?? (priced(o) ? QUICK : Math.max(300, Math.min(o.until - Date.now() < SHORT ? QUICK : LOOK, o.until - Date.now() + 300))), o) : null; }
  function look(o) {
    if (!here(o)) return Promise.resolve();
    return o.looking ??= (async () => {
      const n = o.did; if (o.due && Date.now() >= o.due) { o.heard = true; o.due = 0; } const tell = due(o), read = o.read;   // the browser holds timers back on a minimised page
      try { const r = await gd(o, tell ? "heard" : "look", { ...x.where(), ...(tell && read ? { read } : {}) }); if (tell) o.sent = read ? 2 : 1; if (here(o) && n === o.did) take(o, r); }
      catch (e) { if (here(o) && e.status === 404) forget(o); else if (e.status === 400) console.error("driver-line: the request was refused (400)"); }   // no signal: at the next look
      finally { o.looking = null; next(o, o.status ? undefined : QUICK); }
    })();
  }
  /** What General Dispatcher says is so. mine: they've just tapped Accept here. */
  function take(o, r, mine) {
    const st = r.offer?.status, was = o.status, seen = JSON.stringify([was, o.job, o.follow, held(o)]);
    if (st === "accepted" && r.job) {
      const j = o.job = r.job; drop(o); x.adopt(o, r);
      if (!mine) x.given({ ...shape(o), kind: "job" });   // the desk gave it, or they took it on another device
      return void j;
    }
    const wish = wished?.id === o.id && Date.now() - wished.at < 60000 ? wished : null; if (wish) wished = null;
    if (st === "priced" && r.job) {   // the passenger is looking at the price
      if (was !== "priced") o.until = Date.now() + PRICED;
      Object.assign(o, { status: st, job: r.job, pence: r.offer.pence, started: true }); if (was !== "priced") x.changed(); return;
    }
    if (st !== "waiting" || !r.job) {
      if (wish) x.toast("Sorry, that job has gone", true);
      forget(o);
      if (!was && !wish && st === "expired" && x.on()) x.toast("You missed a job offer: its time ran out", true);   // opened from the alert too late
      if (was === "priced" && x.on() && !mine) return x.toast("The passenger didn't take your price", true);
      if (was === "waiting" && x.on() && !mine && !x.has(o.job?.ref)) x.toast(st === "expired" ? "That job offer ran out" : st === "declined" ? "Declined" : "That job offer has gone", st === "gone");
      return;
    }
    if (nos().some(([k, , pence]) => k === jobKey(o, r.job) && !(pence != null && r.job.price_pence > pence))) { o.job = r.job; return void no(o); }
    const left = Math.max(0, Number(r.offer.left) || 0) * 1000, more = Date.now() + left > o.until + 1500;   // more: their time has started again
    const until = Date.now() + left, was_ = o.started; o.started = r.offer.started !== false; o.knows = "started" in r.offer;   // not started: still being read out. Their full time starts when General Dispatcher is told "heard", or it's over when this runs out
    Object.assign(o, { status: st, job: r.job, km: r.offer.km ?? null, follow: r.offer.follow_on === true });
    if (was_ !== o.started || !(Math.abs(until - o.until) < 1500)) o.until = until;   // it's told in whole seconds: don't let the clock on screen jump
    if (!was_ || !o.total || more) o.total = left;   // for the bar that empties
    if (wish) return void answer(o.id, wish.yes);
    sound(o);
    if (held(o) && left < SAY) heard(o.id, 0, o.aloud);   // still waiting to be read out (a call, the radio): start it before it's lost
    if (seen !== JSON.stringify([o.status, o.job, o.follow, held(o)])) x.changed();
  }
  /** The beep and the voice: when it comes, and again every 30 seconds until they answer. Never over a call. */
  function sound(o) {
    if (!waiting(o) || !x.on() || x.quiet() || o.moving || Date.now() - (o.told ?? 0) < AGAIN - 1000) return;
    if (o.told && o.until - Date.now() < NEAR) return;
    const first = !o.told; o.told = Date.now();
    x.news({ ...shape(o), kind: o.follow ? "after" : "offer" }, !first);
  }
  /** It's about to be read out here */
  function aloud(id) { const o = offers.find((q) => q.id === id); if (o && !o.heard && !o.aloud) { o.aloud = true; x.changed(); } }
  /** The reading has ended (read), or there won't be one: their time to answer starts. Tried again at the next look if it doesn't get through. */
  function heard(id, wait = 0, read = false) {   // wait: ms to leave them first, as long as the voice would have taken, when it couldn't be read out
    const o = offers.find((q) => q.id === id); if (!o || o.heard) return; clearTimeout(o.hold); o.aloud = false;
    if (wait > 0) { o.due = Date.now() + wait; o.hold = setTimeout(heard, wait, id); if (!o.mute) { o.mute = true; x.changed(); } return; }
    o.heard = true; o.read = read; if (o.told) o.told = Date.now();   // the next reading is counted from the end of this one: a long one would otherwise start over at once, and nobody listens for "accept" while it reads
    if (due(o)) Promise.resolve(o.looking).then(() => { if (here(o) && due(o)) look(o); }); x.changed();
  }
  /** The voice has started on it: wait for that instead */
  function reading(id) { const o = offers.find((q) => q.id === id); if (!o || o.heard) return; clearTimeout(o.hold); o.due = 0; o.aloud = true; if (o.mute) { o.mute = false; x.changed(); } }
  setInterval(() => {   // the seconds ticking away, for the one that runs out first
    const o = offers.filter((q) => waiting(q) && !held(q) && !q.moving).sort((a, b) => a.until - b.until)[0], s = o && Math.ceil((o.until - Date.now()) / 1000);
    if (o && s <= TICKS && x.on() && !x.quiet()) x.tick(s, o.id);
  }, 1000);
  function drop(o) { clearTimeout(o.timer); clearTimeout(o.hold); over.add(o.id); offers = offers.filter((q) => q !== o); x.ended(o.id); x.changed(); }
  function forget(o) { if (here(o)) { drop(o); tellOver(o.id); } }
  const tellOver = (id, tries = 4) => x.api("line_set", { id, to: "over" }).catch(() => tries && setTimeout(() => tellOver(id, tries - 1), 5000));

  const jobKey = (o, j) => `${o.firm}|${j.ref}`;
  /** No: it goes from the screen at once, and is sent until it gets through → whether General Dispatcher took it */
  async function no(o) {
    keepNo(jobKey(o, o.job), o.job.price_pence); drop(o);
    let took = false;
    for (let i = 0; i < 20; i++) {
      try { await gd(o, "decline"); took = true; break; } catch (e) { if (e.status >= 400 && e.status < 500) break; await new Promise((ok) => setTimeout(ok, Math.min(1500 * (i + 1), 10000))); }
    }
    tellOver(o.id); return took;
  }

  /** → words for a driver who isn't looking, once General Dispatcher has answered. yes: accept, else decline. pence: the price for a passenger at the cab, or nothing for the meter. Both are safe to send twice, so after no reply it's sent again until the offer runs out. */
  async function answer(id, yes, pence) {
    const o = offers.find((q) => q.id === id); if (!o || o.moving) return;
    if (!yes) { x.toast(priced(o) ? "Taken back" : "Declined"); return Promise.race([no(o).then((took) => (took ? NOT : GONE)), new Promise((ok) => setTimeout(ok, SLOW, UNSENT))]); }
    if (shape(o).blocked) { x.toast("Finish the job you're on first", true); return "Finish the job you're on first."; }
    o.moving = true; o.did++; x.changed();
    try {
      let r;
      for (let i = 0; ; i++) {
        try { r = await gd(o, "accept", pence ? { pence } : {}); break; }
        catch (e) { if ((e.status && e.status < 500) || i >= 4 || !here(o)) throw e; if (!i) x.toast("Weak signal. Trying again…"); await new Promise((ok) => setTimeout(ok, 1500)); }
      }
      if (!here(o)) return x.has(o.job?.ref) ? OURS : GONE;
      o.did++; o.moving = false; take(o, r, true);
      if (r.offer?.status === "priced") { next(o); x.toast("Price sent to the passenger"); return "Price sent."; }
      x.toast(r.offer?.status === "accepted" ? "The job is yours ✅" : "Sorry, that job has gone", r.offer?.status !== "accepted"); return r.offer?.status === "accepted" ? OURS : GONE;
    } catch (e) {
      if (!here(o)) return x.has(o.job?.ref) ? OURS : GONE;
      o.moving = false; o.did++; x.toast(e.status === 409 ? e.message : e.status === 404 ? "Sorry, that job has gone" : "That didn't go through. Check your signal and try again.", true);
      if (e.status === 404) forget(o); else { x.changed(); look(o); }
      return e.status === 404 || (e.status === 409 && /gone|run out/i.test(e.message)) ? GONE : e.status === 409 ? e.message : "That didn't go through.";
    }
  }

  /** Answered on the notification. It may be before this page has the offer, if Android had closed it. */
  function wish(id, yes) {
    if (list().some((o) => o.id === id)) return answer(id, yes);
    if (over.has(id)) return x.toast("Sorry, that job has gone", true);
    wished = { id, yes, at: Date.now() }; pick();
  }
  async function pick() {   // CabDesk has something for this driver: fetch the lines this page hasn't got. A nudge also means look again.
    if (picking) { again = true; return; } picking = true;
    try {
      const r = await x.api("offer_get"), add = (r.offers ?? []).filter((c) => !over.has(c.id) && !offers.some((o) => o.id === c.id));
      offers.push(...add.map((c) => ({ id: c.id, line: c.line, firm: c.firm, status: null, job: null, until: 0, km: null, follow: false, told: 0, did: 0, started: true, knows: false, aloud: false, heard: false, read: false, sent: 0, mute: false, due: 0, hold: null, moving: false, timer: null, looking: null })));
      await Promise.all(offers.map(look));
    } catch {} finally { picking = false; if (again) { again = false; pick(); } }
  }
  // Offers are too short for the 20-second home check, so while the live channel is down ask every 5 seconds instead
  // A passenger's call is short too, and comes while they're Busy on the job
  setInterval(() => { if ([...chans.values()].some((c) => c.state !== "joined")) { x.nudged?.(); if (x.on()) pick(); } }, 5000);
  /** After every home check */
  function home() {
    const hs = x.homes().map((h) => h.dispatch).filter((d) => d?.on), want = new Set(hs.map((d) => d.topic).filter(Boolean));
    for (const [t, ch] of chans) if (!want.has(t)) { x.sb.removeChannel(ch); chans.delete(t); }
    for (const t of want) if (!chans.has(t)) chans.set(t, x.sb.channel(`ring-${t}`).on("broadcast", { event: "look" }, () => { pick(); x.nudged?.(); }).subscribe());
    if (hs.some((d) => d.waiting?.some((id) => !over.has(id) && !offers.some((o) => o.id === id)))) pick();
  }
  /** Is this job from the inbox one that's offered to them now? */
  const offered = (j) => x.on() && offers.some((o) => o.job && (waiting(o) || priced(o)) && o.job.ref === j.ref && o.job.pickup === j.pickup);
  return { home, list, offered, nos: () => nos().map(([k, , pence]) => [k, pence ?? -1]), answer, heard, aloud, reading, wish, pick, has: (id) => list().some((o) => o.id === id), look: () => Promise.all(offers.map(look)) };
}
