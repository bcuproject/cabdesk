// TaxiDesk driver app: shows job alerts pushed by the server, and opens the app when one is tapped.
// It only handles alerts; it doesn't cache pages, so the app is always the latest version.
//
// A job offer from General Dispatcher (089) lasts seconds, so its alert has Accept and Decline on it (Chrome and Edge; Safari
// shows no buttons, and a tap opens the app). What's pushed says only that there's an offer. This then does as the app does:
// asks CabDesk for the offer's secret line, and General Dispatcher for the job. The app leaves its sign-in for this in "cabdesk-app".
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
  e.waitUntil(a.offer ? offers(a) : (async () => {
    await show(a.title || "TaxiDesk", { body: a.body || "", tag: a.tag, renotify: !!a.tag, requireInteraction: !!a.urgent });
    await tell("refresh");
  })());
});

self.addEventListener("notificationclick", (e) => {
  const d = e.notification.data, yes = e.action === "accept";
  e.notification.close();
  if (d?.line && e.action === "decline") return e.waitUntil(answer(d, false));
  e.waitUntil(Promise.all([openApp().catch(() => {}), d?.line && yes ? answer(d, true) : null]));   // the window first: a tap only allows it for a moment
});
async function openApp() {
  const app = (await windows()).find((c) => c.url.includes("driver-app.html"));
  if (app) { app.postMessage("show offers"); return app.focus(); }
  return self.clients.openWindow("driver-app.html");
}

// ---------- job offers ----------
async function post(url, body, ms = 5000, headers = {}) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}
const gd = (o, action, ms) => post(GD, { line: o.line, action }, ms);
async function offers(a) {
  const end = Date.now() + Math.min(a.ttl || 60, 60) * 1000, open = (await windows()).filter((c) => c.url.includes("driver-app.html")), seen = open.some((c) => c.visibilityState === "visible");
  tell("offers");
  let list = [];
  try {
    const me = await (await (await caches.open("cabdesk-app")).match("driver-app-key"))?.json();
    if (me) list = (await post(me.url, { ...me.as, action: "offer_get" }, 5000, { apikey: me.key })).j.offers ?? [];
  } catch {}
  const up = [];
  await Promise.all(list.map(async (o) => {
    const { j } = await gd(o, "look").catch(() => ({})), tag = `offer-${o.id}`;
    if (j?.offer?.status !== "waiting" || !j.job || (await self.registration.getNotifications({ tag })).length) return;
    up.push({ ...o, tag }); await show(...words(j, { tag, renotify: true, silent: seen, requireInteraction: true, data: { id: o.id, line: o.line } }));
    if (!open.length && j.offer.started === false) gd(o, "heard").catch(() => {});   // the app is closed, so nothing will read it out: their time to answer starts now. An open one says when it has
  }));
  if (!up.length) {   // couldn't ask, or it's shown or over already
    if (!(await self.registration.getNotifications()).some((n) => n.tag.startsWith("offer-"))) await show(a.title || "New job offer", { body: a.body || "", tag: "offer", renotify: true, silent: seen });
    await wait(Math.min(20000, end - Date.now())); return close("offer");
  }
  await close("offer");
  while (up.length && Date.now() < end) {   // it goes when the offer does
    await wait(3000); if (!seen) tell("look");
    for (const o of [...up]) {
      const r = await gd(o, "look").catch(() => null);
      if (r && (r.status === 404 || (r.j?.offer && r.j.offer.status !== "waiting"))) { up.splice(up.indexOf(o), 1); await close(o.tag); }
      else if (r?.j?.offer?.started === false && r.j.offer.left < 6) gd(o, "heard").catch(() => {});   // the app hasn't said so, asleep perhaps: before it's lost
    }
  }
  for (const o of up) await close(o.tag);
}
const close = async (tag) => { for (const n of await self.registration.getNotifications({ tag })) n.close(); };
/** What's on the alert. One for after the job they're on may be seen by its passenger, so it says no more than that. */
function words({ offer, job }, o) {
  if (offer.follow_on) return ["Next job offer", { ...o, body: "Tap to see it in TaxiDesk." }];
  const at = new Date(job.pickup_at ?? Date.now()), day = at.toDateString() === new Date().toDateString() ? "Today" : at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const when = job.asap ? "As soon as possible" : at - Date.now() < 5 * 60000 ? "Now" : `${day} ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  return [`New job offer: ${job.price_kind === "fixed" && job.price_pence ? `£${(job.price_pence / 100).toFixed(2)}` : job.street ? "a passenger at your cab" : "on the meter"}`,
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
