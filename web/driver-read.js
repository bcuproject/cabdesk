// New jobs read out loud, so the driver doesn't have to look at the screen. It uses the device's own voice (nothing to pay
// for, nothing sent anywhere) and is on until switched off in Me, on this device. A passenger may be listening, so it never
// says a passenger's name, number or notes. The help they need is said, because a driver can accept by voice. With someone on board it leaves out the addresses and the pay as well.
// Anything that matters more goes first: a call, the walkie-talkie, the radio, an SOS, a sat-nav turn. A job cut off by one
// is read again afterwards, unless it has gone by then.
import { helpWords } from "./driver-help.js";
const KEY = "cabdesk.readJobs", TRIES = 3, MANY = 3;

// ---------- the words ----------
const HEAD = { offer: "New job offer", after: "Follow-on job offer", bid: "New job: send your quote", now: "New job, for the first to take it", fav: "New job from your own customer", job: "You've got a job", boss: "New job waiting for a driver", enquiry: "New price request", line: "Your passenger's trip", next: "Your follow-on job" };
const POSTCODE = /,?\s*\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/gi;   // read letter by letter it takes longer than the address
export function place(p) {
  const all = String(p ?? "").replace(/\s+/g, " ").trim();
  return all.replace(POSTCODE, "").replace(/(,\s*(UK|United Kingdom|England))+\s*$/i, "").replace(/^[\s,.]+|[\s,.]+$/g, "") || all;
}
export function pounds(p) {
  const l = Math.floor(p / 100), r = Math.round(p % 100);
  return `${l} pound${l === 1 ? "" : "s"}${r ? ` ${r}` : ""}`;
}
export function whenWords(iso, now = new Date()) {
  const d = new Date(iso), t = new Date(now), on = (a) => a.toDateString() === d.toDateString(), today = on(t); t.setDate(t.getDate() + 1);
  const h = d.getHours(), m = d.getMinutes();
  return `${today ? "Today" : on(t) ? "Tomorrow" : d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })} at ${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}
/** "0.9 miles", "1 mile", "12 miles" */
export function milesText(m) { const r = m < 10 ? Math.max(0.1, Math.round(m * 10) / 10) : Math.round(m); return `${r} mile${r === 1 ? "" : "s"}`; }
/** j: { kind, firm, pickup_at, pickup, dropoff, vias, vip, pay_pence, meter, away() → { miles, mins } }. aboard: a passenger can hear. */
export function words(j, aboard = false, now) {
  if (j.street && !aboard) return `A passenger at your cab. Going to: ${place(j.dropoff)}. The meter, or your price?`;   // they scanned the QR code (104)
  const far = (!aboard && j.away?.()) || {}, m = far.mins, n = (x, w) => `${x} ${w}${x === 1 ? "" : "s"}`;   // minutes to the pickup, if they're known
  const out = [`${HEAD[j.kind]}${j.favourite && j.kind === "offer" ? " from your own customer" : ""}${j.firm ? ` from ${j.firm}` : ""}${far.miles != null ? `, ${milesText(far.miles)}${m ? "" : " away"}` : ""}${m ? `, about ${m < 60 ? n(m, "minute") : `${n(Math.floor(m / 60), "hour")}${m % 60 ? ` ${n(m % 60, "minute")}` : ""}`} away` : ""}`];
  const now_ = j.dispatch && j.kind !== "job" && new Date(j.pickup_at) - (now ?? Date.now()) < 20 * 60000;   // 30 seconds to answer: no time for the time, unless it's for later
  if (j.asap) out.push("As soon as possible"); else if (j.pickup_at && !now_) out.push(whenWords(j.pickup_at, now));
  if (aboard) return `${out.join(". ")}. The details are on your screen.`;
  if (j.vip) out.push("VIP job");
  else {
    const vias = (j.vias ?? []).map(place).filter(Boolean);
    if (j.pickup) out.push(`Pickup: ${place(j.pickup)}`);
    if (vias.length) out.push(vias.length > 2 ? `${vias.length} stops on the way` : `Stopping at ${vias.join(", then ")}`);
    if (j.dropoff) out.push(`Going to: ${place(j.dropoff)}`);
  }
  if (j.help?.length) out.push(helpWords(j.help));
  if (j.account) out.push("It's an account job");
  if (j.meter) out.push("It's on the meter");
  if (j.pay_pence > 0 && ["offer", "after", "bid", "job", "now", "fav"].includes(j.kind)) out.push(`${j.kind === "bid" ? "They're offering" : "It pays"} ${pounds(j.pay_pence)}`);
  return `${out.join(". ")}.`;
}

/** About how long a voice takes to say it, in ms */
export const sayTime = (text) => Math.min(20000, 600 + text.length * 70);

// ---------- reading them, one at a time ----------
/**
 * x: { say(text) → "cut" if something stopped it, "failed" if the browser wouldn't, hush(), busy(): something matters more, speaking(): another voice is
 * going, aboard(), still(job): it hasn't gone, changed(reading), hidden(): the page is minimised, where the browser holds timers back }
 * A job's own reading() is called when the reading of it starts, and heard(wait) when it's over, however that went, or when there won't be one.
 * tail(): more words for the end of it. heard(wait, read): read is true if it really was read out.
 * wait: ms the voice would still have needed, when it failed or "finished" too soon to have said it. Their time to answer mustn't start before that.
 */
export function makeReader(x) {
  let queue = [], now = null, timer = null;
  const on = () => { try { return localStorage.getItem(KEY) !== "0"; } catch { return true; } };
  const soon = (ms = 400) => { clearTimeout(timer); timer = now || queue.length ? setTimeout(look, ms) : null; };
  function look() {
    if (now) { if (x.busy() || !(now.many || x.still(now))) x.hush(); }   // hush cuts it off, and it goes back in the queue. One that's been answered or has gone is dropped there
    else if (!x.busy() && !x.speaking()) {
      queue = queue.filter((j) => x.still(j));
      if (queue.length > MANY) { queue = queue.filter((j) => !j.text); const n = queue.length; const all = queue; queue = []; read({ many: n, reading: () => all.forEach((j) => j.reading?.()), heard: (ms, read) => all.forEach((j) => j.heard?.(ms, read)) }); }
      else if (queue.length) read(queue.shift());
    }
    soon();
  }
  async function read(j) {
    now = j; x.changed(true); j.reading?.();
    const text = j.many ? `You have ${j.many} new jobs. They're on your screen.` : j.text ?? words(j, x.aboard()) + (j.tail?.() ?? ""), from = Date.now(), needs = sayTime(text);
    const how = await x.say(text).catch(() => "failed"), took = Date.now() - from;
    if (now !== j) return;   // switched off meanwhile
    now = null; x.changed(false);
    const again = (how === "cut" || how === "failed") && (j.tries = (j.tries ?? 0) + 1) < TRIES;
    if (again) queue.unshift(j);
    if (!again || how === "failed") { const left = how !== "cut" && took < needs / 3 ? needs - took : 0; j.heard?.(left, !left); }   // failed: it may never get read, so their time is set going, and held again if it does
    soon();
  }
  return {
    on, busy: () => !!now, needs: (j) => sayTime(j.text ?? words(j, x.aboard())),
    /** New jobs to read, after the beep. One with its own text (a break reminder) is read as it is. */
    add(jobs) { if (!on()) jobs.forEach((j) => j.heard?.()); if (!on() || !jobs.length) return; queue.push(...jobs.filter((j) => !(j.id && [now, ...queue].some((q) => q?.id === j.id && q.kind === j.kind)))); if (now) return; if (x.hidden()) look(); else soon(jobs.some((j) => j.dispatch) ? 500 : 900); },
    /** Something more important may have started */
    check() { if (now && x.busy()) x.hush(); },
    set(yes) { try { localStorage.setItem(KEY, yes ? "1" : "0"); } catch {} if (!yes) { [now, ...queue].forEach((j) => j?.heard?.()); queue = []; if (now) { now = null; x.changed(false); x.hush(); } clearTimeout(timer); } },
  };
}
