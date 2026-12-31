// TaxiDesk driver app: shows job alerts pushed by the server, and opens the app when one is tapped.
// It only handles alerts; it doesn't cache pages, so the app is always the latest version.
//
// A job offer from General Dispatcher (089) lasts seconds, so its alert has Accept and Decline on it (Chrome and Edge; Safari
// shows no buttons, and a tap opens the app). What's pushed says only that there's an offer. This then does as the app does:
// asks CabDesk for the offer's secret line, and General Dispatcher for the job. The app leaves its sign-in for this in "cabdesk-app".
// It sounds again until it's answered or gone, and so does a new job in the inbox. A web page's alert can only make the phone's own sound: it can't speak.
// Android may play only the first of these (Notification cooldown), so while the app's page is awake it sounds as well (driver-alarm.js), in time with this.
//
// A passenger's call (081) comes as a "ring" alert. An alert only sounds once, so with the app off the screen this sounds it again
// every few seconds for as long as the call rings, with Answer and Decline on it. It stops when another driver or device answers.
// An iPhone sounds it once whatever is done here.
const GD = "https://ylvvifxxhmabmxsvpsea.supabase.co/functions/v1/driver-line";   // as in driver-line.js
const LOOK = { icon: "driver-icon-192.png", badge: "driver-icon-192.png", vibrate: [300, 120, 300, 120, 300] };
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });
const tell = async (what) => { for (const c of await windows()) c.postMessage(what); };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const show = (title, o) => self.registration.showNotification(title, { ...LOOK, ...o, ...(o.silent ? { vibrate: undefined } : {}) });   // a silent one mustn't vibrate, or it's refused

self.addEventListener("push", (e) => {
  let a = {};
  try { a = e.data ? e.data.json() : {}; } catch { a = { title: "TaxiDesk", body: e.data?.text() ?? "" }; }
  e.waitUntil(a.offer ? offers(a) : a.tag === "ring" ? ringing(a) : a.tag === "inbox" ? inbox(a) : a.job ? given(a) : (async () => {
    await show(a.title || "TaxiDesk", { body: a.body || "", tag: a.tag, renotify: !!a.tag, requireInteraction: !!a.urgent });
    await tell("refresh");
  })());
});

// ---------- new jobs ----------
// An alert sounds once, so with the app off the screen this sounds it again until the job is answered or gone, or they swipe it away. Never over a call.
const JOB_AGAIN = 4000, JOB_LOUD = 90000, JOB_LAST = 240000, SOON = 45 * 60000;   // how often, for how long, and how long it's kept right after that, without a sound
const inFront = async () => (await windows()).some((c) => c.url.includes("driver-app.html") && c.visibilityState === "visible");   // the app shows and says it itself
const isUp = async (tag) => (await self.registration.getNotifications({ tag })).length > 0;
const quietNow = async () => await inFront() || await isUp("ring");

/** A job that's theirs now: a passenger chose their price, or the desk gave it to them */
async function given(a) {
  const end = Date.now() + 30000, o = { body: a.body || "", tag: a.tag, requireInteraction: true };
  await show(a.title, { ...o, renotify: true, silent: await quietNow() }); await tell("refresh");
  while (Date.now() < end) {
    await wait(JOB_AGAIN); if (!await isUp(a.tag) || await inFront()) return;
    if (!await isUp("ring")) { await show(a.title, { ...o, renotify: true }); await tell("job again"); }
  }
}

let going = null;   // one alert for all the jobs waiting in the inbox
function inbox(a) {
  tell("inbox");
  if (going) { going.loud = Date.now() + JOB_LOUD; going.last = Date.now() + JOB_LAST; going.more = true; return going.done; }
  const g = going = { loud: Date.now() + JOB_LOUD, last: Date.now() + JOB_LAST, more: false };
  return g.done = jobAlert(g, a).finally(() => { if (going === g) going = null; });
}
async function jobAlert(g, a) {
  let title = a.title || "New job", o = { body: a.body || "", tag: "inbox", requireInteraction: true }, at = 0, asked = 0, lines = null;
  const sound = async () => { const silent = Date.now() >= g.loud || await quietNow(); await show(title, { ...o, renotify: !silent, silent }); at = Date.now(); };
  const again = async () => { await sound(); await tell("job again"); };
  const gone = async () => { await close("inbox"); await tell("job hush"); };
  await sound();   // at once: what it is comes with the next one
  while (Date.now() < g.last) {
    if (Date.now() - asked >= (Date.now() < g.loud ? 3000 : 10000)) {
      asked = Date.now(); const list = await waiting(lines ??= await inboxLines());
      if (!list && lines && !lines.length) g.loud = Math.min(g.loud, at + 30000);   // it can't tell when the job goes, so it doesn't go on for long
      if (list && !list.length) return gone();   // taken, answered or gone
      if (list && !g.more && !await isUp("inbox")) return tell("job hush");
      if (list) { const was = title + o.body; [title, o] = jobWords(list, o); if (was !== title + o.body) { g.more = false; await sound(); } }
    }
    await wait(1000);
    if (await inFront()) return close("inbox");
    if (g.more) { g.more = false; await sound(); } else if (!await isUp("inbox")) return tell("job hush");   // swiped away: only another job brings it back
    if (Date.now() < g.loud && Date.now() - at >= JOB_AGAIN && !await isUp("ring")) await again();
  }
  await close("inbox");
}
/** The secret lines of their inboxes, as the app has them. Null: no reply, so ask again. */
async function inboxLines() { const m = await mine("inbox_get"); return m && (m.lines ?? []); }
/** The jobs there to answer now, as driver-inbox.js counts them. Null when that isn't known. */
async function waiting(lines) {
  if (!lines?.length) return null;
  const got = await Promise.all(lines.map((line) => gd({ line }, "inbox").then((r) => r.status === 404 ? [] : r.status < 400 ? r.j.jobs ?? null : null, () => null)));
  if (got.includes(null)) return null;
  const till = (j) => new Date(j.pickup_at);
  return got.flat().filter((j) => !j.quiet && !j.held && !j.why && !j.my && till(j) - Date.now() < SOON && till(j) - new Date(j.booked_at) < SOON);
}
function jobWords(list, o) {
  if (list.length > 1) return [`${list.length} new jobs`, { ...o, body: "Tap to see them in TaxiDesk." }];
  const [j] = list, ask = j.price_kind === "driver_offers", mins = Math.round((new Date(j.pickup_at) - Date.now()) / 6e4);
  return [`New job: ${ask ? "send your quote" : j.price_kind === "fixed" && j.price_pence ? `£${(j.price_pence / 100).toFixed(2)}` : "on the meter"}`,
    { ...o, body: `${mins > 1 ? `In ${mins} min` : "Now"}${j.pay === "account" ? ". Account job" : ""}\nPick up: ${j.pickup}\nGoing to: ${j.dropoff || "Ask the passenger"}${j.help?.length ? "\n♿ The passenger needs some help. It says what in TaxiDesk." : ""}${ask ? "" : "\nThe first to take it gets it."}` }];
}

self.addEventListener("notificationclick", (e) => {
  const d = e.notification.data, yes = e.action === "accept";
  e.notification.close();
  if (d?.call && e.action === "decline") return e.waitUntil(hangUp(d));
  if (d?.ring) return e.waitUntil(openApp(e.action === "answer" ? d.call : null).catch(() => {}));   // the ringing screen, also when it's the passenger of a job they have
  if (d?.line && e.action === "decline") return e.waitUntil(answer(d, false));
  e.waitUntil(Promise.all([openApp().catch(() => {}), d?.line && yes ? answer(d, true) : null]));   // the window first: a tap only allows it for a moment
});
/** answer: the call they tapped Answer on (CabDesk's id for it, not the line). The app answers it as it opens. */
async function openApp(answer) {
  const app = (await windows()).find((c) => c.url.includes("driver-app.html"));
  if (app) { app.postMessage(answer === undefined ? "show offers" : answer ? { answer } : "calls"); return app.focus(); }
  return self.clients.openWindow(`driver-app.html${answer ? `?answer=${answer}` : ""}`);
}

// ---------- job offers ----------
async function post(url, body, ms = 5000, headers = {}) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}
const gd = (o, action, ms) => post(GD, { line: o.line, action }, ms);
/** Asks CabDesk as the app would. Null when there's no reply, and {} when the app hasn't left its sign-in: asking again won't help. */
async function mine(action) {
  try {
    const me = await (await (await caches.open("cabdesk-app")).match("driver-app-key"))?.json(); if (!me) return {};
    const r = await post(me.url, { ...me.as, action }, 5000, { apikey: me.key }); return r.status < 500 ? r.j : null;
  } catch { return null; }
}
async function offers(a) {
  const end = Date.now() + Math.min(a.ttl || 60, 60) * 1000, open = (await windows()).filter((c) => c.url.includes("driver-app.html")), seen = open.some((c) => c.visibilityState === "visible");
  tell("offers");
  const list = (await mine("offer_get"))?.offers ?? [];
  const up = [];
  await Promise.all(list.map(async (o) => {
    const { j } = await gd(o, "look").catch(() => ({})), tag = `offer-${o.id}`;
    if (j?.offer?.status !== "waiting" || !j.job || (await self.registration.getNotifications({ tag })).length) return;
    const alert = words(j, { tag, renotify: true, silent: seen, requireInteraction: true, data: { id: o.id, line: o.line } });
    up.push({ ...o, tag, alert }); await show(...alert);
    if (!open.length && j.offer.started === false) gd(o, "heard").catch(() => {});   // the app is closed, so nothing will read it out: their time to answer starts now. An open one says when it has
  }));
  if (!up.length) {   // couldn't ask, or it's shown or over already
    if (!(await self.registration.getNotifications()).some((n) => n.tag.startsWith("offer-"))) await show(a.title || "New job offer", { body: a.body || "", tag: "offer", renotify: true, silent: seen });
    await wait(Math.min(20000, end - Date.now())); return close("offer");
  }
  await close("offer");
  let at = Date.now();
  while (up.length && Date.now() < end) {   // it goes when the offer does, and sounds until then
    await wait(2000); if (!seen) tell("look");
    for (const o of [...up]) {
      const r = await gd(o, "look").catch(() => null);
      if (r && (r.status === 404 || (r.j?.offer && r.j.offer.status !== "waiting"))) { up.splice(up.indexOf(o), 1); await close(o.tag); }
      else if (r?.j?.offer?.started === false && r.j.offer.left < 6) gd(o, "heard").catch(() => {});   // the app hasn't said so, asleep perhaps: before it's lost
    }
    if (Date.now() - at >= JOB_AGAIN && !await quietNow()) for (const o of up) if (await isUp(o.tag)) { await show(o.alert[0], { ...o.alert[1], silent: false }); at = Date.now(); tell("job again"); break; }   // one swiped away stays away
  }
  for (const o of up) await close(o.tag);
}
const close = async (tag) => { for (const n of await self.registration.getNotifications({ tag })) n.close(); };
/** What's on the alert. One for after the job they're on may be seen by its passenger, so it says no more than that. */
function words({ offer, job }, o) {
  if (offer.follow_on) return ["Next job offer", { ...o, body: "Tap to see it in TaxiDesk." }];
  const at = new Date(job.pickup_at ?? Date.now()), day = at.toDateString() === new Date().toDateString() ? "Today" : at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const when = job.asap ? "As soon as possible" : at - Date.now() < 5 * 60000 ? "Now" : `${day} ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  return [`${job.favourite ? "⭐ Your own customer" : "New job offer"}: ${job.price_kind === "fixed" && job.price_pence ? `£${(job.price_pence / 100).toFixed(2)}` : job.street ? "a passenger at your cab" : "on the meter"}`,
    { ...o, body: `${when}\nPick up: ${job.pickup}\nGoing to: ${job.dropoff || "Ask the passenger"}`, actions: job.street ? [] : [{ action: "accept", title: "Accept" }, { action: "decline", title: "Decline" }] }];   // a street job asks which fare, in the app
}
/** Safe to send twice, so after no reply it's sent again. The app opens as well, sees that the job is theirs and takes it from there. */
async function answer(d, yes) {
  let r = null;
  for (let i = 0; i < 4 && !(r && r.status < 500); i++) { if (i) await wait(1000); r = await gd(d, yes ? "accept" : "decline", 8000).catch(() => null); }
  await tell("offers");
  const st = r?.j?.offer?.status, say = (title, body) => show(title, { body, tag: "answered", renotify: true });
  if (yes && st === "accepted") return say("The job is yours ✅", "Tap to see it in TaxiDesk.");
  if (!r || r.status >= 500) return say("That didn't go through", `Check your signal, then ${yes ? "accept" : "decline"} it in TaxiDesk.`);
  if (yes) return say("Sorry, that job has gone", r.status === 409 && r.j?.error ? r.j.error : "Someone else has it, or its time ran out.");
}

// ---------- a passenger's call ----------
const AGAIN = 4000, LOOK_EVERY = 1500;   // how often it sounds, and how often it asks if it's still ringing
async function ringing(a) {
  const end = Date.now() + Math.min(a.ttl || 40, 60) * 1000;
  const seen = async () => (await windows()).some((c) => c.url.includes("driver-app.html") && c.visibilityState === "visible");   // the app is in front of them, and rings itself
  const here = async () => (await self.registration.getNotifications({ tag: "ring" })).length > 0;
  let title = a.title || "Passenger calling", o = { body: a.body || "", tag: "ring", data: { ring: true }, requireInteraction: true, vibrate: [600, 250, 600, 250, 600] };
  const sound = async () => show(title, { ...o, renotify: true, silent: await seen() });
  await sound(); let at = Date.now();   // at once: who it is comes with the next one
  await tell("refresh"); await tell("calls");
  let call = null, r = null;
  for (;;) {
    const m = await mine("line_get"); let lost = !m;
    for (const c of (m?.calls ?? []).filter((c) => !c.answered)) {
      const x = await gd(c, "look").catch(() => null); if (!x || x.status >= 500) lost = true;
      if (x?.j?.call?.status === "ringing") { call = c; r = x.j; break; }
    }
    if (call || !lost || Date.now() >= end) break;
    await wait(LOOK_EVERY); if (!await here()) return;   // no signal yet, as when a phone has just woken up: it rings on, and asks again
    if (await seen()) return;
    if (Date.now() - at >= AGAIN) { await sound(); at = Date.now(); }
  }
  if (!call) return;   // the passenger of a job they have, or it couldn't ask: the alert stays as it was sent
  if (!await here()) return;   // swiped away or tapped already
  [title, o] = callWords(r, { ...o, data: { ring: true, call: call.id, line: call.line } });
  await sound(); at = Date.now();
  let how = "ringing";
  while (Date.now() < end) {
    await wait(LOOK_EVERY);
    if (!await here()) return;   // they've dealt with it: never put it back
    const x = await gd(call, "look").catch(() => null);
    how = x?.status === 404 ? "over" : x?.j?.call?.status ?? how;   // no signal: it rings on until its time is up
    if (how !== "ringing") break;
    if (await seen()) { await close("ring"); return; }
    if (Date.now() - at >= AGAIN && await here()) { await sound(); at = Date.now(); }
  }
  if (!await here()) return;
  await close("ring");
  if ((how === "ringing" || how === "missed") && !await seen()) await show("Missed a passenger's call", { body: "Tap to open TaxiDesk.", tag: "missed", silent: true });
}
/** A passenger in the cab may see a follow-on job's alert, so it doesn't say where. */
function callWords({ call, job }, o) {
  const actions = [{ action: "answer", title: "Answer" }, { action: "decline", title: "Decline" }];
  if (call.back) return ["📞 Existing customer calling back", { ...o, actions, body: `You have their trip already: job ${call.back.ref}.` }];
  if (call.follow_on) return ["📞 Follow-on job calling", { ...o, actions, body: "Answer, and it's yours to do next." }];
  const mins = call.mins ? `${call.mins} min away` : call.km != null ? `${(call.km / 1.609344).toFixed(1)} miles away` : "";
  return ["📞 Passenger calling", { ...o, actions, body: [`Pick up: ${job?.pickup || call.place || "Ask them"}`, mins, job ? "Answer, and this job is yours." : call.several ? "The first driver to answer gets it." : ""].filter(Boolean).join("\n") }];
}
async function hangUp(d) {
  let r = null;
  for (let i = 0; i < 4 && !(r && r.status < 500); i++) { if (i) await wait(1000); r = await gd(d, "end", 8000).catch(() => null); }
  await tell("calls");
}
