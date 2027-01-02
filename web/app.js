// TaxiDesk office app and customer portal. Everything is read and written as the logged-in user, so the
// database's access rules decide what they see. Every query is also filtered to the company picked in the
// header, so someone who works for two firms never sees them mixed.
import { TAXICODE_SIGNUP } from "./config.js";
import { refresh, watchVersion } from "./lib.js";
import { $, $$, day, dialog, dispatch, esc, form, fromLocalInput, geocode, hhmm, money, must, pence, phone, sb, toast, toLocalInput, when, dateOnly, FN, vehicleFields, wireVehicleFields, wantsOf, describeWants, suggestFare, TARIFF_DEFAULT, tripMinutes, travelMinutes, MPH, viaFields, wireVias, viasOf, routeText, geocodeRoute, routeMinutes, fixedToText, fixedFromText, zonesToText, zonesFromText, authLanding } from "./lib.js";
import { addBackupPanel, addressTestForm, wireAddressTest, applyCalling, callsFields, wireCallsFields, chatBox, showConversation, viewWhatsAppLog } from "./whatsapp.js";
import { showFlight } from "./flight.js";
import { oldPlace } from "./sos-age.js";
import { langBoxes, langOptions, langsTicked, langWords } from "./languages.js";
import { emailBox, emailPanel, showEmailConversation, viewEmails, wireEmailPanel } from "./email.js";
watchVersion();   // "A new version of TaxiDesk is ready: Refresh" after each publish

const S = { user: null, offices: [], cust: [], co: null, role: null, view: "jobs", profiles: [], drivers: [], accounts: [],
  day: new Date().toISOString().slice(0, 10), q: "", booking: null, cab: null, picked: new Set(), enq: null, acct: null, chan: null };
const app = $("#app");
const can = (...roles) => roles.includes(S.role);
const MODELS = { TX: "LEVC TX", TX4: "TX4", VITO: "Mercedes Vito", DYN: "Dynamo Taxi" };
const TOGGLES = [["plain", "No adverts on cab"], ["zec", "Electric"], ["privacy", "Privacy glass"], ["card", "Card machine"], ["wifi", "Wifi"], ["carpet", "Carpets"], ["charger", "Phone chargers"],
  ["child", "Child seats"], ["swivel", "Swivel seat"], ["allLondon", "All London badge"], ["nda", "NDA signed"], ["vip", "VIP-vetted"],
  ["dbs", "Enhanced DBS"], ["suit", "Suited"], ["female", "Female driver"], ["airport", "Airport specialist"], ["avail", "Not off today"]];
const DRIVER_FLAGS = [["plain", "No adverts"], ["privacy", "Privacy glass"], ["wifi", "Wifi"], ["carpet", "Carpets"], ["charger", "Phone chargers"], ["child", "Child seats"], ["swivel", "Swivel seat"],
  ["card", "Card machine"], ["female", "Female"], ["nda", "NDA"], ["vip", "VIP-vetted"], ["dbs", "Enhanced DBS"], ["suit", "Suit"], ["airport", "Airport"]];
const T = (q) => q.eq("company_id", S.co.id);          // always this company
const EXTRAS = { waiting: "Waiting time", parking: "Parking", airport_parking: "Airport parking", airport_fee: "Airport drop-off / pick-up fee", tolls: "Tolls", congestion: "Congestion Charge", other: "Extras" };
const STEPS = [["on_way_at", "On the way"], ["arrived_at", "Arrived"], ["pob_at", "Passenger on board"], ["done_at", "Done"]];
const cabState = (c) => c.outcome === "no_show" ? "no-show" : c.outcome === "cancel_fee" ? "cancellation fee"
  : c.status === "allocated" ? (c.pob_at ? "on board" : c.arrived_at ? "arrived" : c.on_way_at ? "on the way" : "allocated") : c.status;

// ---------- start ----------
// A free-trial sign-up link from TaxiDesk (?trial=...). Kept until it's used, so it survives the confirm-your-email step.
const TRIAL_KEY = "taxidesk.trial";
const trialToken = () => { const t = new URLSearchParams(location.search).get("trial"); if (t && /^[0-9a-f]{64}$/.test(t)) { try { localStorage.setItem(TRIAL_KEY, t); } catch { /* private mode */ } return t; }
  try { return localStorage.getItem(TRIAL_KEY); } catch { return null; } };
function dropTrialToken() {
  try { localStorage.removeItem(TRIAL_KEY); } catch { /* private mode */ }
  if (new URLSearchParams(location.search).has("trial")) history.replaceState(null, "", location.pathname + location.hash);
}
// Back from a "reset your password" email: they're signed in by the link, but must choose a new password first.
let recovering = authLanding.recovery, landingError = authLanding.error;
sb.auth.onAuthStateChange((e, session) => {
  if (e === "PASSWORD_RECOVERY") { recovering = true; if (session) return renderNewPassword(); }
  if ((session?.user?.id ?? null) !== (S.user?.id ?? null)) boot(session);
});
sb.auth.getSession().then(({ data }) => boot(data.session));

let booting = false;
async function boot(session) {
  if (booting) return; booting = true;
  try {
    S.user = session?.user ?? null;
    if (!S.user) { const bad = landingError; landingError = null; if (bad) history.replaceState(null, "", location.pathname + location.search); return renderAuth(bad ? "That email link has run out or was already used. Ask for a new one below." : ""); }
    if (recovering) return renderNewPassword();
    await sb.rpc("accept_invites");
    const trial = trialToken();
    if (trial) {
      const { data: firm, error } = await sb.rpc("claim_trial", { p_token: trial });
      // keep a live link if it was refused (say, signed in with the wrong email), so they can sign out and try again
      if (!error || !(await sb.rpc("trial_link_info", { p_token: trial })).data) dropTrialToken();
      if (error) toast(error.message, true);
      else { try { localStorage.setItem("cabdesk.co", firm); } catch { /* private mode */ } toast("Welcome to TaxiDesk. Your free trial has started."); }
    }
    S.offices = must(await sb.from("members").select("company_id,role,companies(id,name,slug,settings,wa_phone_number_id,wa_display_number,wa_offer_template,wa_quote_template,wa_update_template)").eq("user_id", S.user.id));
    S.cust = must(await sb.from("customer_users").select("company_id,account_id,accounts(id,alias,kind,terms_days,credit_limit_pence),companies(name,slug)").eq("user_id", S.user.id));
    if (S.offices.length) {
      const saved = localStorage.getItem("cabdesk.co");
      pickCompany(S.offices.find((o) => o.company_id === saved) ?? S.offices[0]);
    } else if (S.cust.length) renderPortal();
    else if ((await sb.rpc("my_blocked_firms")).data?.length) renderSuspended();
    else renderSetup();
  } catch (e) { app.innerHTML = `<div class="auth"><div class="panel"><p class="err">${esc(e.message)}</p><button class="btn" id="out">Sign out</button></div></div>`; $("#out").onclick = () => sb.auth.signOut(); }
  finally { booting = false; }
}

async function pickCompany(m) {
  S.co = m.companies; S.role = m.role; S.booking = S.cab = S.enq = S.acct = null; S.picked.clear();
  try { localStorage.setItem("cabdesk.co", S.co.id); } catch { /* private mode */ }
  S.trial = null;
  await loadRef();
  S.trial = (await sb.rpc("firm_trial", { c: S.co.id })).data ?? null;
  if (can("owner", "dispatcher")) sb.rpc("make_regular_jobs", { p_company: S.co.id }).then(({ data }) => { if (data > 0) { toast(`${data} job${data === 1 ? "" : "s"} added from regular bookings`); renderView(); } });
  live();
  sosCheck(); radioBox();
  S.view = hashView() || "jobs";
  renderShell();
}

// "#settings/airports" opens Settings on that tab.
function hashView() { const [v, tab] = location.hash.slice(1).split("/"); if (tab) S.setTab = tab; return v; }

async function loadRef() {
  [S.profiles, S.drivers, S.accounts] = await Promise.all([
    T(sb.from("driver_profiles").select("*")).order("sort").then(must),
    T(sb.from("drivers").select("*")).order("name").then(must),
    T(sb.from("accounts").select("*")).order("alias").then(must),
  ]);
}

function live() {
  if (S.chan) sb.removeChannel(S.chan);
  const f = `company_id=eq.${S.co.id}`;
  let t;
  const again = () => { clearTimeout(t); t = setTimeout(() => { if (["jobs", "enquiries"].includes(S.view)) renderView(); }, 400); };
  S.chan = sb.channel(`co-${S.co.id}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "offers", filter: f }, (p) => {
      if (p.eventType === "UPDATE" && p.new?.status === "interested" && p.old?.status !== "interested") toast("A driver has said yes to a job");
      again();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "booking_cabs", filter: f }, again)
    .on("postgres_changes", { event: "*", schema: "public", table: "driver_alerts", filter: f }, (p) => { if (p.eventType === "INSERT") sosAlarm(); sosCheck(); })
    .on("postgres_changes", { event: "*", schema: "public", table: "enquiries", filter: f }, (p) => { if (p.eventType === "INSERT") toast("New enquiry"); again(); newBadge(); })
    .on("postgres_changes", { event: "*", schema: "public", table: "enquiry_bids", filter: f }, (p) => {
      if (S.view === "enquiries" && p.new?.enquiry_id === S.enq && $("#ebids")) { const e = S.enqRow; if (e) enquiryBids(e, $("#ebids")); }
      if (p.eventType === "UPDATE" && ["accepted", "countered"].includes(p.new?.status) && p.old?.status !== p.new?.status) toast("A driver has priced an enquiry");
    })
    .subscribe();
  // a driver passed a job on, or gave one back (092). On its own channel, so the ones above work before that migration.
  if (S.passChan) sb.removeChannel(S.passChan);
  S.passChan = sb.channel(`pass-${S.co.id}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "cab_passes", filter: f }, async (p) => {
      const x = p.new, name = (id) => S.drivers.find((d) => d.id === id)?.name ?? "A driver";
      if (!["taken", "back"].includes(x?.status)) return;
      again();
      const { data } = await sb.from("booking_cabs").select("bookings(ref)").eq("id", x.cab_id).eq("company_id", x.company_id).maybeSingle();
      const ref = data?.bookings?.ref ?? "a job";
      if (x.status === "taken") toast(`${name(x.from_driver)} passed ${ref} to ${name(x.to_driver)}`);
      else toast(`${ref} needs a driver: ${name(x.from_driver)} can't do it`, true);
    })
    .subscribe();
}

// ---------- SOS from a driver (migration 044): a red bar on every office screen until it's dealt with ----------
let sosTimer = null;
async function sosCheck() {
  clearTimeout(sosTimer); sosTimer = setTimeout(sosCheck, 60000);
  if (!S.co) return;
  const { data, error } = await sb.from("driver_alerts").select("id,driver_id,lat,lng,created_at,seen_at").eq("company_id", S.co.id).is("cleared_at", null).order("created_at");
  let bar = $("#sosbar");
  if (error || !data?.length) { if (bar) bar.hidden = true; return; }
  if (!bar) { bar = document.createElement("div"); bar.id = "sosbar"; document.body.prepend(bar); }
  bar.hidden = false;
  bar.innerHTML = data.map((a) => {
    const d = S.drivers.find((x) => x.id === a.driver_id);
    const where = a.lat != null ? `<a href="https://www.google.com/maps?q=${a.lat},${a.lng}" target="_blank" rel="noopener">See where on the map</a> ${oldPlace(a.seen_at) ? `<b>(${esc(oldPlace(a.seen_at))}: where they were at ${esc(hhmm(a.seen_at))})</b>` : `(updated ${esc(hhmm(a.seen_at ?? a.created_at))})`}` : "No location from their phone";
    return `<div class="sosrow"><div><b>🆘 SOS: ${esc(d?.name ?? "A driver")}${d?.plate ? ` (${esc(d.plate)})` : ""} needs help</b> since ${esc(hhmm(a.created_at))}.
      ${where}${d?.phone ? ` · <a href="tel:+${esc(d.phone)}">Call ${esc(d.phone)}</a>` : ""}</div>
      ${can("owner", "dispatcher") ? `<button class="btn" data-sosclear="${a.id}">Dealt with</button>` : ""}</div>`;
  }).join("");
  bar.querySelectorAll("[data-sosclear]").forEach((b) => (b.onclick = async () => {
    if (!confirm("Mark this SOS as dealt with? It goes off every screen.")) return;
    const { error: e } = await sb.rpc("clear_driver_alert", { p_alert: b.dataset.sosclear });
    if (e) toast(e.message, true); else { toast("SOS marked as dealt with"); sosCheck(); }
  }));
}
// ---------- Push-to-talk radio with the drivers (owner and dispatcher): a small box, bottom right ----------
// Tap Radio to listen. Hold the button (or the space bar, when not typing) to talk to every driver on the radio.
const OR = { room: null, on: false, busy: false, talking: false, co: null };
let orLk = null;
const orLoad = () => orLk ??= new Promise((ok, no) => {
  if (globalThis.LivekitClient) return ok(globalThis.LivekitClient);
  const s = document.createElement("script"); s.src = "./vendor/livekit-client-2.26.3.js";
  s.onload = () => ok(globalThis.LivekitClient); s.onerror = () => { orLk = null; no(new Error("Couldn't load the radio.")); };
  document.head.append(s);
});
function radioBox() {
  let box = $("#oradio");
  if (!S.co || !can("owner", "dispatcher")) { if (box) box.hidden = true; if (OR.room) orOff(); return; }
  if (OR.co && OR.co !== S.co.id && OR.room) orOff();   // switched firm: leave the other firm's radio
  if (!box) {
    box = document.createElement("div"); box.id = "oradio"; document.body.append(box);
    box.innerHTML = `<button class="btn alt" id="orb">📡 Radio</button><span id="orst"></span><button class="btn" id="orp" hidden>🎙 Hold to talk</button>`;
    $("#orb").onclick = () => (OR.on ? orOff() : orOn());
    const p = $("#orp");
    p.addEventListener("pointerdown", (e) => { p.setPointerCapture?.(e.pointerId); orTalk(true); });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach((ev) => p.addEventListener(ev, () => orTalk(false)));
    document.addEventListener("keydown", (e) => { if (e.code === "Space" && !e.repeat && OR.room && !e.target.closest("input,textarea,select,button,[contenteditable]")) { e.preventDefault(); orTalk(true); } });
    document.addEventListener("keyup", (e) => { if (e.code === "Space" && OR.talking) { e.preventDefault(); orTalk(false); } });
  }
  box.hidden = false; orDraw();
}
function orDraw() {
  const r = OR.room; if (!$("#oradio")) return;
  const who = r ? [...r.remoteParticipants.values()].filter((p) => [...p.audioTrackPublications.values()].some((t) => t.isSubscribed && !t.isMuted)).map((p) => p.name || "Someone") : [];
  $("#orb").textContent = OR.on ? "📡 Radio on" : "📡 Radio"; $("#orb").classList.toggle("on", OR.on);
  $("#orp").hidden = !r; $("#orp").classList.toggle("tx", OR.talking); $("#orp").textContent = OR.talking ? "🔴 You're on air" : "🎙 Hold to talk";
  $("#orst").innerHTML = !OR.on ? "" : OR.busy ? "Connecting…" : !r ? "Off line" : who.length ? `<b>🔊 ${esc(who.join(", "))}</b>`
    : `${r.remoteParticipants.size} listening · or hold the space bar`;
  $("#oradio").classList.toggle("rx", who.length > 0 && !OR.talking);
}
async function orOn() {
  OR.on = true; OR.busy = true; OR.co = S.co.id; orDraw();
  try {
    const [LK, pass] = await Promise.all([orLoad(), dispatch("radio", { company_id: S.co.id })]);
    if (pass.off) { OR.on = false; toast("The radio isn't switched on yet: it needs the LiveKit settings added in Supabase.", true); return; }
    const room = new LK.Room(), E = LK.RoomEvent;
    room.on(E.TrackSubscribed, (t) => { if (t.kind === "audio") { const el = t.attach(); el.hidden = true; document.body.append(el); } orDraw(); })
      .on(E.TrackUnsubscribed, (t) => { t.detach().forEach((el) => el.remove()); orDraw(); })
      .on(E.TrackMuted, orDraw).on(E.TrackUnmuted, orDraw).on(E.ParticipantConnected, orDraw).on(E.ParticipantDisconnected, orDraw)
      .on(E.Disconnected, () => { if (OR.room === room) { OR.room = null; OR.talking = false; OR.on = false; orDraw(); } });
    await room.connect(pass.url, pass.token, { autoSubscribe: true });
    OR.room = room; await room.startAudio().catch(() => {});
  } catch (e) { OR.on = false; toast(e.message || "Couldn't join the radio.", true); }
  finally { OR.busy = false; orDraw(); }
}
function orOff() { const r = OR.room; OR.room = null; OR.on = false; OR.talking = false; r?.disconnect(); orDraw(); }
async function orTalk(on) {
  const r = OR.room; if (!r || OR.talking === on) return;
  OR.talking = on; orDraw();
  if (on) { try { await r.localParticipant.setMicrophoneEnabled(true); } catch { OR.talking = false; orDraw(); return toast("Allow the microphone to talk on the radio.", true); }
    if (!OR.talking) r.localParticipant.setMicrophoneEnabled(false).catch(() => {}); }
  else setTimeout(() => { if (!OR.talking) r.localParticipant.setMicrophoneEnabled(false).catch(() => {}); }, 250);
}
// a loud beeping for a new SOS
function sosAlarm() {
  try {
    const ac = new AudioContext(), o = ac.createOscillator(), g = ac.createGain();
    o.type = "square"; o.frequency.value = 880; o.connect(g); g.connect(ac.destination);
    [0, 0.5, 1, 1.5].forEach((t, i) => g.gain.setValueAtTime(i % 2 ? 0 : 0.15, ac.currentTime + t));
    o.start(); o.stop(ac.currentTime + 2);
  } catch { /* sound blocked until the page is clicked */ }
  toast("🆘 A driver has pressed SOS", true);
}

// Number of new enquiries on the Enquiries tab, pulsing until someone deals with them (quotes, books or declines).
async function newBadge() {
  if (!S.co) return;
  const { count } = await sb.from("enquiries").select("id", { count: "exact", head: true }).eq("company_id", S.co.id).eq("status", "new");
  const a = $('nav a[data-v="enquiries"]');
  if (!a) return;
  const n = count ?? 0;
  a.classList.toggle("alert", n > 0);
  a.innerHTML = n > 0 ? `Enquiries <span class="count" aria-label="${n} new">${n}</span>` : "Enquiries";
  document.title = `${n > 0 ? `(${n}) ` : ""}${S.co.name} · TaxiDesk`;
}

// ---------- drivers for an enquiry ----------
// Who could take this trip: cab, checks, documents and rota come from the database (enquiry_drivers); then each
// fitting driver's other jobs that day are checked for overlaps, allowing for the trip length and the travel time
// between drop-off and the next pickup (worked out from postcodes; without one, Settings "job length" is used).
async function enquiryDrivers(e, box) {
  const fallback = Number(S.co.settings?.job_minutes ?? 60) || 60;
  const [pa, pb] = await Promise.all([geocode(e.pickup), geocode(e.dropoff)]);
  const mins = (e.vias ?? []).length ? routeMinutes(await geocodeRoute(e.pickup, e.vias, e.dropoff)) : tripMinutes(pa, pb);
  const start = Date.parse(e.pickup_at), end = start + (mins ?? fallback) * 60000;
  const [rows, jobs] = await Promise.all([
    sb.rpc("enquiry_drivers", { p_enquiry: e.id, p_minutes: mins }).then(must),
    T(sb.from("bookings").select("*,booking_cabs(driver_id,status)"))
      .gte("pickup_at", new Date(start - 14 * 3600000).toISOString()).lte("pickup_at", new Date(start + 14 * 3600000).toISOString())
      .neq("status", "cancelled").then(must),
  ]);
  if (!$("#edrv") || $("#edrv") !== box) return;   // the office moved on to another enquiry
  const dayOf = (t) => new Date(t).toLocaleDateString("en-GB", { timeZone: "Europe/London" });
  const myDay = dayOf(start);
  // every job each driver already has (accepted or allocated), with its own length
  const byDriver = new Map();
  await Promise.all(jobs.flatMap((j) => (j.booking_cabs ?? []).filter((c) => c.driver_id && ["allocated", "done"].includes(c.status)).map(async (c) => {
    const [a, b] = await Promise.all([geocode(j.pickup), geocode(j.dropoff)]);
    const s0 = Date.parse(j.pickup_at), len = ((j.vias ?? []).length ? routeMinutes(await geocodeRoute(j.pickup, j.vias, j.dropoff)) : tripMinutes(a, b)) ?? fallback;
    const list = byDriver.get(c.driver_id) ?? [];
    list.push({ ref: j.ref, s: s0, e: s0 + len * 60000, from: a, to: b, sameDay: dayOf(s0) === myDay });
    byDriver.set(c.driver_id, list);
  })));
  const gapNeeded = (x, y) => travelMinutes(x, y) ?? 20;   // minutes from one drop-off to the next pickup
  const free = [], tight = [], clash = [], no = new Map();
  for (const d of rows) {
    if (d.reason) { no.set(d.reason, [...(no.get(d.reason) ?? []), d.name]); continue; }
    const list = (byDriver.get(d.driver_id) ?? []).sort((x, y) => x.s - y.s);
    const day = list.filter((j) => j.sameDay).length;
    let worst = null, slack = Infinity;
    for (const j of list) {
      // spare minutes between the two jobs once travel is allowed for (negative = they overlap)
      const spare = j.s <= start ? (start - j.e) / 60000 - gapNeeded(j.to, pa) : (j.s - end) / 60000 - gapNeeded(pb, j.from);
      if (spare < slack) { slack = spare; worst = j; }
    }
    const row = { d, day, worst, slack, list };
    (slack < 0 ? clash : slack < 15 ? tight : free).push(row);
  }
  const t = (ms) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
  const jobsLine = (r) => r.day ? `${r.day} other job${r.day === 1 ? "" : "s"} that day: ${r.list.filter((j) => j.sameDay).map((j) => `${esc(j.ref)} ${t(j.s)}–${t(j.e)}`).join(", ")}` : "No other jobs that day";
  const ask = can("owner", "dispatcher") && S.bidsReady;
  const card = (r, kind) => `<div class="trip"><div>${ask && kind !== "clash" ? `<input type="checkbox" data-ask="${r.d.driver_id}" ${kind === "free" ? "checked" : ""} aria-label="Ask ${esc(r.d.name)}" style="width:18px;height:18px;vertical-align:-3px;margin-right:6px;accent-color:var(--brick)">` : ""}<b>${esc(r.d.name)}</b>${S.appKeys?.has(r.d.driver_id) ? ` <span class="pill ok" title="Has the driver app">App</span>` : ""}${r.d.ref ? ` <span class="r">${esc(r.d.ref)}</span>` : ""} <span class="r">${esc(MODELS[r.d.model] ?? r.d.model)} · ${Number(r.d.rating).toFixed(2)}★</span>
      <div class="r">${jobsLine(r)}</div>
      ${kind === "clash" ? `<div class="err" style="margin:2px 0 0">Clashes with ${esc(r.worst.ref)} (${t(r.worst.s)}–${t(r.worst.e)}): ${Math.round(-r.slack)} min short, counting travel</div>`
        : kind === "tight" ? `<div class="r" style="color:var(--brick)">Tight: only ${Math.round(r.slack)} min to spare around ${esc(r.worst.ref)}</div>` : ""}</div>
    <span class="pill ${kind === "free" ? "ok" : kind === "clash" ? "need" : ""}">${kind === "free" ? "Free" : kind === "tight" ? "Tight" : "Clash"}</span></div>`;
  const by = (a, b) => b.d.rating - a.d.rating;
  box.innerHTML = `<h3 class="s">Drivers for this trip</h3>
    <p class="note">${t(start)} to about ${t(end)} (${mins ? `${mins} min from the postcodes` : `${fallback} min: add postcodes for a better estimate`}). ${e.cabs_needed > 1 ? `<b>${e.cabs_needed} cabs needed</b>, ` : ""}<b>${free.length}</b> free${tight.length ? `, ${tight.length} tight` : ""}${clash.length ? `, ${clash.length} with a clash` : ""}.
      ${free.length < e.cabs_needed ? `<span class="pill need">Not enough free drivers</span>` : ""}</p>
    ${[...free.sort(by).map((r) => card(r, "free")), ...tight.sort((a, b) => b.slack - a.slack).map((r) => card(r, "tight")), ...clash.map((r) => card(r, "clash"))].join("") || `<p class="empty">No driver fits this trip.</p>`}
    ${no.size ? `<details class="excl"><summary>${[...no.values()].flat().length} not suitable</summary>${[...no.entries()].sort((a, b) => b[1].length - a[1].length).map(([why, names]) => `<p><b>${esc(why)}</b>: ${names.map(esc).join(", ")}</p>`).join("")}</details>` : ""}
    <p class="note">Times assume ${MPH} mph average plus loading, and travel from each drop-off to the next pickup.</p>
    ${ask && free.length + tight.length ? `<div class="send" id="askbar"><label class="f">Pay offered per cab £<input name="offer" inputmode="decimal" id="askpay"></label>
      <label class="f" style="max-width:150px">Answer within (min)<input id="askmins" type="number" min="5" max="1440" value="${Number(S.co.settings?.bid_minutes ?? 30)}"></label>
      <button class="btn brick" id="askgo">Ask ticked drivers for a price</button>
      <p class="note" style="flex-basis:100%;margin:0">Ticked drivers get it in the driver app (with a buzz if they've turned alerts on) and can accept your pay, counter-offer or decline. Drivers without the app won't see it.</p></div>` : ""}`;
  if (!$("#askgo", box)) return;
  // pay to offer: the tariff price with the firm's mark-up taken back off, so driver price + mark-up = the usual fare
  suggestFare(S.co.settings?.tariff, e.pickup, e.dropoff, e.pickup_at, S.accounts.find((x) => x.id === e.account_id), e.vias).then((f) => { if (!f.error && !$("#askpay", box).value) $("#askpay", box).value = (Math.round(f.pence / (1 + markupPct() / 100)) / 100).toFixed(2); });
  $("#askgo", box).onclick = async () => {
    const ids = $$("[data-ask]", box).filter((c) => c.checked).map((c) => c.dataset.ask), offer = pence($("#askpay", box).value);
    if (!ids.length) return toast("Tick the drivers to ask", true);
    if (!offer) return toast("Enter the pay you're offering", true);
    $("#askgo", box).disabled = true;
    try {
      const r = await dispatch("ask_drivers", { enquiry_id: e.id, driver_ids: ids, offer_pence: offer, minutes: Number($("#askmins", box).value) || null });
      toast(`Asked ${r.asked} driver${r.asked === 1 ? "" : "s"}${r.not_on_app ? `; ${r.not_on_app} without the app won't see it` : ""}`, !!r.not_on_app && !r.with_app);
      if ($("#ebids")) enquiryBids(e, $("#ebids"));
    } catch (err) { toast(err.message, true); } finally { if ($("#askgo", box)) $("#askgo", box).disabled = false; }
  };
}

// The firm's mark-up on a driver's price (Settings). Until it's set, it matches Driver pay % (80% pay = 25% on top).
const markupPct = () => {
  const m = S.co.settings?.markup_percent;
  if (m !== undefined && m !== null && m !== "" && Number.isFinite(Number(m))) return Number(m);
  return Math.round((100 / (Number(S.co.settings?.driver_pay_percent ?? 80) || 80) - 1) * 100);
};

// ---------- drivers' prices for an enquiry ----------
// Answers come in live. Pick one driver per cab; the quote is then filled in with your usual margin on top
// (Settings "Mark-up on driver prices %", changeable per job as a % or as what you want to earn), which you can
// still change. The customer never sees the drivers' prices.
async function enquiryBids(e, box) {
  const { data: bids, error } = await T(sb.from("enquiry_bids").select("id,driver_id,status,offer_pence,bid_pence,note,picked,outcome,expires_at,answered_at,sent_at")).eq("enquiry_id", e.id).order("sent_at");
  if (error) { S.bidsReady = false; box.remove(); return; }   // database not updated yet (migration 022)
  S.bidsReady = true;
  if (box !== $("#ebids")) return;
  if (!bids.length) { box.innerHTML = ""; return; }
  const edit = can("owner", "dispatcher") && ["new", "quoted"].includes(e.status) && !e.booking_id;
  const now = Date.now(), name = (id) => S.drivers.find((d) => d.id === id)?.name ?? "Driver";
  const late = (b) => b.status === "sent" && Date.parse(b.expires_at) < now;
  const priced = bids.filter((b) => ["accepted", "countered"].includes(b.status)).sort((a, b) => a.bid_pence - b.bid_pence);
  const waiting = bids.filter((b) => b.status === "sent" && !late(b)), other = bids.filter((b) => !priced.includes(b) && !waiting.includes(b));
  const picked = priced.filter((b) => b.picked), legs = e.return_at ? 2 : 1;
  const drivers = picked.reduce((n, b) => n + Number(b.bid_pence), 0) * legs;   // what the picked drivers get, return included
  S.markup ??= {};
  const mk = S.markup[e.id] ?? markupPct();
  const ends = Math.max(...bids.map((b) => Date.parse(b.expires_at)));
  const row = (b) => `<div class="trip"><div>${edit && priced.includes(b) ? `<input type="checkbox" data-pick="${b.id}" ${b.picked ? "checked" : ""} aria-label="Pick ${esc(name(b.driver_id))}" style="width:18px;height:18px;vertical-align:-3px;margin-right:6px;accent-color:var(--brick)">` : ""}<b>${esc(name(b.driver_id))}</b>
      ${b.note ? `<div class="r">"${esc(b.note)}"</div>` : ""}${b.outcome ? `<div class="r">${{ booked: "Got the job", off: "Told it's off", closed: "Not used" }[b.outcome]}</div>` : ""}</div>
    <div style="text-align:right">${priced.includes(b) ? `<b>${money(b.bid_pence)}</b><div class="r">${b.status === "accepted" ? "accepted your pay" : `counter (you offered ${money(b.offer_pence)})`}</div>`
      : `<span class="pill ${b.status === "declined" || b.status === "withdrawn" || late(b) ? "need" : ""}">${late(b) ? "no answer" : b.status === "sent" ? "waiting" : b.status}</span>`}</div></div>`;
  box.innerHTML = `<h3 class="s">Drivers' prices</h3>
    <p class="note">${priced.length} priced, ${waiting.length} still to answer${other.length ? `, ${other.length} declined or no answer` : ""}.
      ${waiting.length ? `Time to answer ends ${hhmm(new Date(ends).toISOString())}.` : priced.length ? "" : `<span class="pill need">Nobody has priced it yet</span> Ask more drivers or quote anyway.`}</p>
    ${[...priced, ...waiting, ...other].map(row).join("")}
    ${edit && priced.length ? `<div class="msg">${picked.length ? `Picked ${picked.length} of ${e.cabs_needed} cab${e.cabs_needed === 1 ? "" : "s"}: drivers get <b>${money(drivers)}</b>${legs > 1 ? " (both ways)" : ""}.
      ${picked.length < e.cabs_needed ? ` <span class="err">Pick ${e.cabs_needed - picked.length} more for every cab.</span>` : ""}
      <div class="rowx" style="margin-top:8px;align-items:flex-end"><label class="f" style="max-width:130px">Mark-up %<input id="mk" inputmode="decimal" value="${mk}"></label>
        <label class="f" style="max-width:150px">We earn £<input id="earn" inputmode="decimal"></label>
        <div><span class="r">Customer quote</span><div class="big" style="font-size:26px" id="qt"></div></div>
        <button type="button" class="btn sm" id="usebids">Use this price</button></div>`
      : `Tick a driver for each cab (${e.cabs_needed}) to work out the quote. If the customer books, those drivers get the cabs at their price.`}</div>` : ""}`;
  // the mark-up and what we earn are two views of the same number: typing either updates the other and the quote
  let earn = Math.round(drivers * mk / 100);
  const showQuote = () => { if ($("#qt", box)) $("#qt", box).textContent = money(drivers + earn); };
  if ($("#mk", box)) {
    $("#earn", box).value = (earn / 100).toFixed(2); showQuote();
    $("#mk", box).oninput = () => { const m = parseFloat($("#mk", box).value); if (!Number.isFinite(m)) return; S.markup[e.id] = m; earn = Math.round(drivers * m / 100); $("#earn", box).value = (earn / 100).toFixed(2); showQuote(); };
    $("#earn", box).oninput = () => { const v = $("#earn", box).value.trim(); if (v === "") return; earn = pence(v); const m = drivers ? Math.round(earn * 1000 / drivers) / 10 : 0; S.markup[e.id] = m; $("#mk", box).value = m; showQuote(); };
  }
  $$("[data-pick]", box).forEach((c) => (c.onchange = async () => {
    try { must(await sb.rpc("pick_bid", { p_bid: c.dataset.pick, p_on: c.checked })); } catch (err) { toast(err.message, true); }
    enquiryBids(e, box);
  }));
  $("#usebids", box)?.addEventListener("click", () => {
    if (!$("#qf")) return;
    $("#qf").price.value = ((drivers + earn) / 100).toFixed(2);
    $("#farewhy").textContent = `Drivers ${money(drivers)} + you earn ${money(earn)} (${$("#mk", box).value}% mark-up). Change it if you like.`;
    $("#qf").price.focus();
  });
}

// ---------- demo mode ----------
// Plays the whole flow on the real screens with five test drivers and a test customer (migration 023). Each step is
// a real change in the database, made by demo_step, so the Enquiries and Jobs screens show it as it happens.
// Nothing is ever sent on WhatsApp: the test drivers and customer are on numbers nobody owns, and the server skips them.
const demoFirst = (name) => String(name ?? "the driver").replace(" (test)", "").split(" ")[0];
const DEMO = [
  ["enquiry", null, (r) => `A customer asks for a price on your booking form: Heathrow T5 to The Savoy, 2 people, ${when(r.pickup_at)}. It lands in Enquiries as ${r.ref}.`],
  ["ask", "e", () => "You ask four drivers to price it, offering £40. They get it in the driver app with Accept, Counter-offer and Decline."],
  ["sam_prices", "e", () => "Sam accepts your £40."],
  ["priya_counters", "e", () => "Priya counter-offers £36: \"I'm 5 minutes away\"."],
  ["dave_declines", "e", () => "Dave declines. Lee hasn't answered."],
  ["pick", "e", (r) => `You pick ${demoFirst(r.driver)}, the cheapest at ${money(r.driver_pence)}. With your margin on top, the quote is ${money(r.quote_pence)}. The customer never sees the drivers' prices.`],
  ["book", "e", (r) => `The customer taps Book it. Job ${r.ref} is made and goes straight to ${demoFirst(r.driver)}: ${r.status}.`],
  ["job", null, (r) => `Now a phone booking: ${r.ref}, Kings Cross to Canary Wharf, ${when(r.pickup_at)}, paying the driver £40.`],
  ["offer", "j", () => "It's offered to Sam, Dave, Lee and Mo at £40. Drivers say yes or counter-offer, and you decide who gets it."],
  ["dave_says_no", "j", () => "Dave taps Decline."],
  ["mo_accepts", "j", () => "Mo taps Accept, happy to do it for £40. Nothing is allocated yet."],
  ["sam_accepts", "j", () => "Sam says yes too. Both answers wait for you at the top of the drivers list."],
  ["give", "j", (r) => `You tap Give job next to ${demoFirst(r.driver)}. The job is allocated, and Sam is told it's gone to another driver.`],
];
// Spoken narration: the browser's own voice reads each step (nothing leaves the computer). Remembered per browser.
const voiceOk = () => "speechSynthesis" in window;
const soundOn = () => voiceOk() && localStorage.getItem("cabdesk.demoSound") !== "off";
// Each line is spoken to the end before the demo moves on: the browser is asked whether it is still talking, as
// Chrome can lose the "finished" signal (and Safari can send it early), which used to let the screens run ahead.
let talking = null;   // keeps the current line alive: Chrome can otherwise drop it part-way and never say it ended
function speak(text, run) {
  if (!soundOn() || run.stop) return Promise.resolve();
  return new Promise((done) => {
    const u = talking = new SpeechSynthesisUtterance(text.replace(/\b([EJ])0*(\d+)\b/g, "$1 $2"));
    const voices = speechSynthesis.getVoices();
    u.voice = voices.find((v) => v.lang === "en-GB" && /natural|google|daniel|libby|sonia|serena/i.test(v.name)) ?? voices.find((v) => v.lang === "en-GB") ?? null;
    u.lang = "en-GB"; u.rate = 1;
    let started = false, ended = false, t0 = Date.now();
    u.onstart = () => { started = true; };
    u.onend = () => { ended = true; };
    u.onerror = (e) => { if (!["interrupted", "canceled"].includes(e?.error) || run.stop || !soundOn()) ended = true; };
    const busy = () => speechSynthesis.speaking || speechSynthesis.pending;
    const check = setInterval(() => {
      if (busy()) started = true;
      const quiet = started && !busy() && !run.paused;
      const noVoice = !started && Date.now() - t0 > 3000;              // nothing came out: carry on silently
      const tooLong = Date.now() - t0 > 8000 + text.length * 150 && !run.paused;  // last resort
      if ((ended && !busy()) || quiet || noVoice || tooLong || run.stop || !soundOn()) { clearInterval(check); if (talking === u) talking = null; done(); }
    }, 150);
    const go = () => { if (!run.stop) speechSynthesis.speak(u); };
    if (busy()) { speechSynthesis.cancel(); setTimeout(go, 120); } else go();   // speaking straight after cancel can be dropped
  });
}
const demoError = (msg) => /demo_step|demo_clear|is_test|schema cache/.test(msg) ? "Demo mode needs its database update first (migration 023)." : msg;

function demoDialog() {
  const d = dialog(`<form method="dialog" id="dmf"><h2>Demo mode</h2>
    <p>Shows the whole flow on your real screens, one step every few seconds:</p>
    <ol class="note" style="margin:6px 0 10px 18px"><li>An enquiry arrives and four test drivers price it (accept, counter-offer, decline)</li>
      <li>You pick the cheapest, the customer says yes, and the job goes straight to that driver</li>
      <li>A second job is offered first-to-accept: one driver declines, one gets it, one is too late</li></ol>
    <p class="note">It uses five test drivers (Sam, Priya, Dave, Lee and Mo), made the first time you run it. Everything is marked <span class="pill test">TEST</span>,
      stays in ${esc(S.co.name)}, and <b>nothing is sent on WhatsApp</b>. Test drivers are never offered your real jobs.</p>
    ${voiceOk() ? `<label class="note" style="display:block;margin-bottom:8px"><input type="checkbox" name="sound" ${soundOn() ? "checked" : ""}> Read each step out loud (turn your sound up)</label>` : ""}
    <label class="f" style="max-width:220px">Seconds between steps<select name="pace"><option>2</option><option selected>4</option><option>7</option></select></label>
    <hr style="border:0;border-top:1px solid var(--line);margin:14px 0">
    <p class="note">Clear demo removes every TEST enquiry and job in ${esc(S.co.name)}, and nothing else.</p>
    <label class="note"><input type="checkbox" name="drivers"> Also remove the five test drivers</label>
    <div class="acts"><button class="btn alt" value="cancel" formnovalidate>Close</button><button class="btn alt" value="clear">Clear demo</button><button class="btn brick" value="run">Run demo</button></div></form>`);
  $("#dmf", d).addEventListener("submit", async (ev) => {
    const go = ev.submitter?.value, v = form(ev.target);
    if (go === "run") { if (voiceOk()) localStorage.setItem("cabdesk.demoSound", v.sound ? "on" : "off"); runDemo(Number(v.pace) * 1000); }
    if (go === "clear") {
      try {
        const r = must(await sb.rpc("demo_clear", { p_company: S.co.id, p_drivers: !!v.drivers }));
        toast(`Demo cleared: ${r.enquiries} enquir${r.enquiries === 1 ? "y" : "ies"} and ${r.jobs} job${r.jobs === 1 ? "" : "s"}${r.drivers ? `, ${r.drivers} test drivers` : ""} removed.`);
        $(".demo")?.remove(); S.booking = S.enq = null; await loadRef(); renderView();
      } catch (e) { toast(demoError(e.message), true); }
    }
  });
}

async function runDemo(pace) {
  if (S.demo) return toast("The demo is already running.");
  const run = S.demo = { paused: false, stop: false, e: null, j: null };
  $(".demo")?.remove();
  const box = document.createElement("aside");
  box.className = "demo"; box.setAttribute("aria-live", "polite");
  box.innerHTML = `<div class="dh"><b>Demo mode</b> <span class="pill test">TEST</span><span style="margin-left:auto"></span>${voiceOk() ? `<button class="btn alt sm" id="dms" aria-pressed="${soundOn()}"></button>` : ""}<button class="btn alt sm" id="dmp">Pause</button><button class="btn alt sm" id="dmx">Stop</button></div>
    <ol class="ds">${DEMO.map(([k], i) => `<li data-k="${k}" value="${i + 1}"></li>`).join("")}</ol><p class="dn note">Starting…</p>`;
  document.body.append(box);
  const soundLabel = () => { const b = $("#dms", box); if (b) { b.textContent = soundOn() ? "🔊 Sound" : "🔇 Muted"; b.title = soundOn() ? "Reading steps aloud. Click to mute." : "Muted. Click to read steps aloud."; b.setAttribute("aria-pressed", soundOn()); } };
  soundLabel();
  $("#dms", box)?.addEventListener("click", () => {
    localStorage.setItem("cabdesk.demoSound", soundOn() ? "off" : "on"); soundLabel();
    if (soundOn()) { const now = $(".ds li.now", box); if (now) speak(now.textContent, run); } else speechSynthesis.cancel();
  });
  $("#dmp", box).onclick = () => {
    run.paused = !run.paused; $("#dmp", box).textContent = run.paused ? "Carry on" : "Pause";
    if (voiceOk()) run.paused ? speechSynthesis.pause() : speechSynthesis.resume();
  };
  $("#dmx", box).onclick = () => { run.stop = true; if (voiceOk()) speechSynthesis.cancel(); box.remove(); };
  const wait = async (ms) => { for (let t = 0; t < ms || run.paused; t += 200) { if (run.stop) throw new Error("stopped"); await new Promise((r) => setTimeout(r, 200)); } };
  const show = (view) => { S.view = view; if (location.hash.slice(1) !== view) history.replaceState(null, "", `#${view}`); $$("nav a").forEach((x) => x.classList.toggle("on", x.dataset.v === view)); };
  try {
    await Promise.all([speak("Demo mode. Everything you'll see is test data, and no messages are sent to anyone.", run), wait(1000)]);
    for (const [i, [step, ref, say]] of DEMO.entries()) {
      if (run.stop) return;
      const r = must(await sb.rpc("demo_step", { p_company: S.co.id, p_step: step, p_ref: ref === "e" ? run.e : ref === "j" ? run.j : null }));
      if (step === "enquiry") { run.e = r.enquiry; await loadRef(); S.enqFilter = "open"; S.enq = r.enquiry; show("enquiries"); }
      if (step === "book" || step === "job") {
        if (step === "job") run.j = r.booking;
        const b = must(await T(sb.from("bookings").select("pickup_at")).eq("id", r.booking).single());
        S.booking = r.booking; S.cab = null; S.day = toLocalInput(b.pickup_at).slice(0, 10); show("jobs");
      }
      await renderView();
      if (run.stop || !box.isConnected) return;
      const li = $(`[data-k="${step}"]`, box);
      $$(".ds li.now", box).forEach((l) => l.classList.replace("now", "done"));
      $$(".ds li.done", box).slice(0, -1).forEach((l) => l.classList.add("old"));   // keep the panel small: last step and this one
      const text = say(r);
      li.textContent = text; li.className = "now";
      $(".dn", box).textContent = `Step ${i + 1} of ${DEMO.length}`;
      li.scrollIntoView({ block: "nearest" });
      (ref === "e" ? $("#ebids") : ref === "j" ? $("#match") : null)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      // move on when the voice has finished and the chosen gap has passed, whichever is later
      await Promise.all([speak(text, run), wait(step === "book" || step === "give" ? pace * 1.5 : pace)]);
      await wait(soundOn() ? 600 : 0);
    }
    $$(".ds li", box).forEach((l) => { l.classList.replace("now", "done"); l.classList.remove("old"); });
    $(".dn", box).innerHTML = `That's the whole flow. The TEST enquiry and jobs stay so you can look round. <a href="#" id="dmc">Clear demo</a> removes them.`;
    $("#dmp", box).remove(); $("#dmx", box).textContent = "Close";
    speak("That's the whole flow. The test enquiry and jobs stay so you can look round. Clear demo removes them.", run);
    $("#dmc", box).onclick = (e) => { e.preventDefault(); demoDialog(); };
  } catch (e) {
    if (e.message !== "stopped") { toast(demoError(e.message), true); $(".dn", box).textContent = demoError(e.message); }
  } finally { S.demo = null; }
}

// A firm the platform admin has blocked: its staff see this instead of the set-up form.
async function renderSuspended() {
  const ended = (await sb.rpc("my_ended_trials")).data ?? [];
  app.innerHTML = `<div class="auth"><div class="panel stack">${ended.length
    ? `<h2>Your free trial has ended</h2><p>The TaxiDesk free trial for ${esc(ended.join(", "))} has ended. Your jobs, drivers and clients are all kept. Contact TaxiDesk to carry on using it.</p>`
    : `<h2>Account suspended</h2><p>This firm's TaxiDesk account has been suspended. Contact TaxiDesk if you think this is a mistake.</p>`}
    <div class="rowx"><button class="btn alt" id="out">Sign out</button></div></div></div>`;
  $("#out").onclick = () => sb.auth.signOut();
}

// ---------- sign in ----------
async function renderAuth(msg = "") {
  document.title = "TaxiDesk";
  const token = trialToken();
  const trial = token ? (await sb.rpc("trial_link_info", { p_token: token })).data : null;
  if (token && !trial) dropTrialToken();
  app.innerHTML = `<div class="auth"><div class="brand" style="font-size:34px;margin-bottom:12px">Taxi<span style="color:var(--brick)">Desk</span></div>
  ${trial ? `<div class="panel stack" style="margin-bottom:12px"><h2>Start your ${trial.days}-day free trial</h2>
    <p>TaxiDesk has been set up for <b>${esc(trial.name)}</b>. Create your login below${trial.email_locked ? " with the email this link was sent to" : ""}, or sign in if you already have one. You'll be the firm's owner.</p>
    <p class="note">Your ${trial.days} days start when you first sign in. No card needed.</p></div>`
    : token ? `<div class="panel" style="margin-bottom:12px"><p class="err">This trial link has run out or has already been used. Ask TaxiDesk for a new one.</p></div>` : ""}
  <div class="panel"><form id="f" class="stack">
    <h2>${trial ? "Create your login" : "Sign in"}</h2>
    <label class="f">Email<input name="email" type="email" autocomplete="email" required></label>
    <label class="f">Password<input name="password" type="password" autocomplete="current-password" minlength="8"></label>
    <div class="rowx"><button class="btn" name="go" value="in">Sign in</button><button class="btn alt" name="go" value="up">Create account</button>
    <button class="btn alt" name="go" value="link" formnovalidate>Email me a link</button></div>
    <p class="note"><a href="#" id="forgot">Forgot your password?</a></p>
    <p class="note">${trial ? "Already have a TaxiDesk login? Sign in and the firm is added to it." : "New cab firm? Create an account, then set up your company. Invited by a firm? Sign in with the email they invited."}</p>
    <p id="m" class="${msg.startsWith("✓") ? "okc" : "err"}">${esc(msg)}</p></form></div></div>`;
  $("#forgot").onclick = (e) => { e.preventDefault(); renderForgot($("#f").email.value); };
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    const { email, password } = form(ev.target), go = ev.submitter?.value;
    $("#m").textContent = "";
    try {
      if (go === "link") { must(await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href.split("#")[0] } })); return renderAuth("✓ Check your email for the sign-in link."); }
      if (!password || password.length < 8) throw new Error("Password needs at least 8 characters.");
      if (go === "up") {
        const r = must(await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.href.split("#")[0] } }));
        if (!r.session) return renderAuth("✓ Account made. Check your email to confirm it, then sign in.");
      } else must(await sb.auth.signInWithPassword({ email, password }));
    } catch (e) { $("#m").className = "err"; $("#m").textContent = e.message; }
  };
}

// Forgot password: Supabase emails a reset link that brings them back here to choose a new one.
function renderForgot(email = "", msg = "") {
  document.title = "Reset password · TaxiDesk";
  app.innerHTML = `<div class="auth"><div class="brand" style="font-size:34px;margin-bottom:12px">Taxi<span style="color:var(--brick)">Desk</span></div>
  <div class="panel"><form id="f" class="stack">
    <h2>Forgot your password?</h2>
    <p class="note">Type the email you sign in with. We'll email you a link to choose a new password.</p>
    <label class="f">Email<input name="email" type="email" autocomplete="email" required value="${esc(email)}"></label>
    <div class="rowx"><button class="btn">Send reset link</button><button class="btn alt" type="button" id="back">Back to sign in</button></div>
    <p id="m" class="${msg.startsWith("✓") ? "okc" : "err"}">${esc(msg)}</p></form></div></div>`;
  $("#back").onclick = () => renderAuth();
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    const { email } = form(ev.target), btn = ev.submitter;
    if (btn) btn.disabled = true;
    try {
      must(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split("#")[0] }));
      renderForgot(email, "✓ If that email has a TaxiDesk login, a reset link is on its way. Check your junk folder too. The link works once.");
    } catch (e) { $("#m").className = "err"; $("#m").textContent = e.message; if (btn) btn.disabled = false; }
  };
}

// Arrived from the reset email: they're signed in, so ask for the new password before anything else.
function renderNewPassword(msg = "") {
  document.title = "New password · TaxiDesk";
  app.innerHTML = `<div class="auth"><div class="brand" style="font-size:34px;margin-bottom:12px">Taxi<span style="color:var(--brick)">Desk</span></div>
  <div class="panel"><form id="f" class="stack">
    <h2>Choose a new password</h2>
    <label class="f">New password<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
    <label class="f">Type it again<input name="again" type="password" autocomplete="new-password" minlength="8" required></label>
    <div class="rowx"><button class="btn">Save new password</button><button class="btn alt" type="button" id="out">Cancel</button></div>
    <p id="m" class="err">${esc(msg)}</p></form></div></div>`;
  $("#out").onclick = () => { recovering = false; sb.auth.signOut(); };
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    const { password, again } = form(ev.target), btn = ev.submitter;
    if (password !== again) { $("#m").textContent = "The two passwords don't match."; return; }
    if (btn) btn.disabled = true;
    try {
      must(await sb.auth.updateUser({ password }));
      recovering = false; S.user = null;
      toast("Password changed. You're signed in.");
      boot((await sb.auth.getSession()).data.session);
    } catch (e) { $("#m").textContent = e.message; if (btn) btn.disabled = false; }
  };
}

function renderSetup() {
  app.innerHTML = `<div class="auth"><div class="panel"><form id="f" class="stack">
    <h2>Set up your cab company</h2>
    <p class="note">Signed in as ${esc(S.user.email)}. If a firm invited you, ask them to check the email they used.</p>
    <label class="f">Company name<input name="name" required minlength="2" maxlength="80" placeholder="Acme Cabs London"></label>
    <label class="f">Short web name (for your booking form link)<input name="slug" required pattern="[a-z0-9][a-z0-9-]{2,40}" placeholder="acme-cabs"></label>
    <div class="rowx"><button class="btn">Create company</button><button class="btn alt" type="button" id="out">Sign out</button></div>
    <p id="m" class="err"></p></form></div></div>`;
  const f = $("#f");
  f.name.oninput = () => { if (!f.slug.dataset.touched) f.slug.value = f.name.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40); };
  f.slug.oninput = () => (f.slug.dataset.touched = "1");
  $("#out").onclick = () => sb.auth.signOut();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    try { must(await sb.rpc("create_company", { p_name: f.name.value, p_slug: f.slug.value })); S.user = null; boot((await sb.auth.getSession()).data.session); }
    catch (e) { $("#m").textContent = /duplicate|unique/i.test(e.message) ? "That web name is taken, try another." : e.message; }
  };
}

// ---------- office shell ----------
const TABS = [["jobs", "Jobs", null], ["enquiries", "Enquiries", null], ["clients", "Clients", null], ["money", "Money owed", ["owner", "accounts", "dispatcher", "viewer"]],
  ["map", "Map", null], ["reports", "Reports", ["owner", "accounts", "dispatcher", "viewer"]],
  ["drivers", "Drivers", null], ["rota", "Rota", ["owner", "dispatcher", "viewer"]], ["profiles", "Driver profiles", null], ["log", "WhatsApp log", ["owner", "dispatcher"]], ["emails", "Emails", ["owner", "dispatcher"]], ["settings", "Settings", ["owner"]]];

function renderShell() {
  document.title = `${S.co.name} · TaxiDesk`;
  const tabs = TABS.filter(([, , r]) => !r || can(...r));
  if (!tabs.some(([v]) => v === S.view)) S.view = "jobs";
  app.innerHTML = `<header><div class="brand">Taxi<span>Desk</span></div>
    <div class="co">${S.offices.length > 1 ? `<select id="co" aria-label="Company">${S.offices.map((o) => `<option value="${o.company_id}" ${o.company_id === S.co.id ? "selected" : ""}>${esc(o.companies.name)}</option>`).join("")}</select>` : `<b>${esc(S.co.name)}</b>`}
    <span class="pill">${esc(S.role)}</span></div>
    <nav>${tabs.map(([v, n]) => `<a href="#${v}" data-v="${v}" class="${v === S.view ? "on" : ""}">${n}</a>`).join("")}</nav>
    <div class="stats">${can("owner", "dispatcher") ? `<a href="#" id="demo" style="color:inherit">Demo</a>` : ""}${winApp()}<a href="#" id="reload" style="color:inherit" title="Load the newest version of TaxiDesk">⟳ Refresh</a><span>${esc(S.user.email)}</span><a href="#" id="out" style="color:inherit">Sign out</a></div></header>
    ${trialBar()}
    ${S.co.wa_phone_number_id ? "" : `<div class="sample">WhatsApp isn't connected yet, so offers and quotes can't be sent. ${can("owner") ? `<a href="#settings/connect">Connect it in Settings</a>.` : "Ask the owner to connect it."}</div>`}
    <main id="main"></main>`;
  $("#out").onclick = (e) => { e.preventDefault(); sb.auth.signOut(); };
  $("#reload").onclick = async (e) => { e.preventDefault(); toast("Refreshing…"); if (!await refresh()) toast("No signal, so it couldn't refresh. Try again.", true); };
  $("#demo")?.addEventListener("click", (e) => { e.preventDefault(); demoDialog(); });
  $("#co")?.addEventListener("change", (e) => pickCompany(S.offices.find((o) => o.company_id === e.target.value)));
  $$("nav a").forEach((a) => (a.onclick = () => { S.view = a.dataset.v; $$("nav a").forEach((x) => x.classList.toggle("on", x === a)); renderView(); }));
  renderView();
}
// "Windows app" link in the header: only on Windows browsers, and not inside the Windows app itself.
function winApp() {
  const url = "https://github.com/bcuproject/cabdesk/releases/download/windows-app/TaxiDesk.zip";   // zipped: browsers block an unsigned .exe less often
  if (window.cabdeskDesktop || !/Windows/.test(navigator.userAgent)) return "";
  return `<a href="${url}" style="color:inherit" title="TaxiDesk for Windows: the office screens plus the WhatsApp backup. Download, extract the zip and run TaxiDesk.exe.">Windows app</a>`;
}

function trialBar() {
  if (!S.trial?.ends_at) return "";
  const left = Math.max(0, Math.ceil((Date.parse(S.trial.ends_at) - Date.now()) / 864e5));
  return `<div class="sample"><span class="pill ${left <= 7 ? "need" : "ok"}">Free trial</span> ${left === 0 ? "Ends today" : `${left} day${left === 1 ? "" : "s"} left`}, until ${dateOnly(S.trial.ends_at)}. Contact TaxiDesk to keep using it after that.</div>`;
}
window.addEventListener("hashchange", () => { const v = hashView(); if (S.co && v && (v !== S.view || location.hash.includes("/"))) { S.view = v; renderShell(); } });

async function renderView() {
  const main = $("#main");
  if (!main) return;
  try {
    await ({ jobs: viewJobs, enquiries: viewEnquiries, clients: viewClients, money: viewMoney, map: viewMap, reports: viewReports, drivers: viewDrivers, rota: viewRota, profiles: viewProfiles, log: viewLog, emails: (m) => viewEmails(m, S.co), settings: viewSettings }[S.view] ?? viewJobs)(main);
  } catch (e) { main.innerHTML = `<p class="err">${esc(e.message)}</p>`; console.error(e); }
  newBadge().catch(() => {});
}

// ---------- criteria editor (profiles, clients, single cabs) ----------
function critEditor(crit, only = null) {
  const c = crit ?? {};
  const on = (k) => c[k] === true;
  const show = (k) => !only || only.includes(k);
  return `<div class="crit">
    <div class="row2">
      ${show("minRating") ? `<label class="f">Lowest rating<input type="number" name="minRating" min="0" max="5" step="0.05" value="${c.minRating ?? ""}" placeholder="any"></label>` : ""}
      ${show("minYears") ? `<label class="f">Years on badge, at least<input type="number" name="minYears" min="0" max="50" value="${c.minYears ?? ""}" placeholder="any"></label>` : ""}
      ${show("maxAge") ? `<label class="f">Cab no older than (years)<input type="number" name="maxAge" min="0" max="25" value="${c.maxAge ?? ""}" placeholder="any"></label>` : ""}
      ${show("maxKm") ? `<label class="f">Driver within (km)<input type="number" name="maxKm" min="1" max="200" value="${c.maxKm ?? ""}" placeholder="any"></label>` : ""}
      ${show("colour") ? `<label class="f">Cab colour<select name="colour"><option value="">Any</option>${["Black", "Silver", "White", "Blue", "Burgundy"].map((x) => `<option ${c.colour === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>` : ""}
      ${show("lang") ? `<label class="f">Speaks<select name="lang">${langOptions(c.lang)}</select></label>` : ""}
    </div>
    ${show("models") ? `<h3 class="s">Cab models (none ticked = any)</h3><div class="chips">${Object.entries(MODELS).map(([k, n]) => `<label class="chip ${(c.models ?? []).includes(k) ? "on" : ""}"><input type="checkbox" name="model" value="${k}" class="hide" ${(c.models ?? []).includes(k) ? "checked" : ""}>${n}</label>`).join("")}</div>` : ""}
    <h3 class="s">Must have</h3><div class="chips">${TOGGLES.filter(([k]) => show(k)).map(([k, n]) => `<label class="chip ${on(k) ? "on" : ""}"><input type="checkbox" name="t_${k}" class="hide" ${on(k) ? "checked" : ""}>${n}</label>`).join("")}</div>
  </div>`;
}
function bindChips(root) { $$(".chip input", root).forEach((i) => (i.onchange = () => i.parentElement.classList.toggle("on", i.checked))); }
function readCrit(root, keepFalse = false) {
  const out = {};
  for (const k of ["minRating", "minYears", "maxAge", "maxKm"]) { const el = root.querySelector(`[name=${k}]`); if (el && el.value !== "") out[k] = Number(el.value); }
  for (const k of ["colour", "lang"]) { const el = root.querySelector(`[name=${k}]`); if (el && el.value) out[k] = el.value.trim(); }
  const models = $$("[name=model]:checked", root).map((i) => i.value); if (models.length) out.models = models;
  for (const [k] of TOGGLES) { const el = root.querySelector(`[name=t_${k}]`); if (el && (el.checked || keepFalse)) out[k] = el.checked; }
  return out;
}

// The boss picks first (migration 034): only the owner ticks it, and only once the column exists.
const bossOk = () => can("owner") && S.drivers.some((z) => "sees_new_jobs" in z);
const bosses = () => S.drivers.filter((z) => z.sees_new_jobs && z.active);

// With auto-offer on (Settings), a new job's cabs go straight out to the best drivers on WhatsApp and the driver app.
// While a driver is ticked "Sees new jobs first", new jobs wait for the boss instead (their phone is buzzed).
async function autoOfferJob(bookingId) {
  if (!S.co.settings?.auto_offer && !bosses().length) return;
  const cabs = must(await T(sb.from("booking_cabs").select("id")).eq("booking_id", bookingId).eq("status", "open"));
  if (!cabs.length) return;
  if (bosses().length) { dispatch("boss_alert", { booking_id: bookingId }).catch(() => {}); toast(`Sent to ${bosses().map((z) => z.name).join(", ")} to pick first`); return; }
  let sent = 0;
  for (const c of cabs) { try { const r = await dispatch("auto_offer", { cab_id: c.id }); sent += (r.results ?? []).filter((x) => x.status === "sent").length; } catch { /* shown on the job */ } }
  if (sent) toast(`Offered to ${sent} driver${sent === 1 ? "" : "s"} automatically`);
}

// Before booking for an account: warn when this job would take it over its credit limit. Returns false to stop.
async function creditOk(accountId, addPence) {
  if (!accountId) return true;
  const r = (await sb.rpc("account_exposure", { p_account: accountId }))?.data?.[0];
  if (!r || !Number(r.limit_pence)) return true;
  const total = Number(r.owed_pence) + Number(r.unbilled_pence) + Number(r.booked_pence) + Number(addPence || 0);
  if (total <= Number(r.limit_pence)) return true;
  return confirm(`This takes the client to ${money(total)} against a credit limit of ${money(r.limit_pence)} (owed ${money(r.owed_pence)}, finished but not invoiced ${money(r.unbilled_pence)}, booked ${money(r.booked_pence)}). Book it anyway?`);
}

// Driver documents: what has run out and what runs out within 30 days.
const DOCS = [["badge_expiry", "Badge"], ["licence_expiry", "Driving licence"], ["vehicle_licence_expiry", "Vehicle licence"], ["insurance_expiry", "Insurance"], ["mot_expiry", "MOT"]];
// Firms can switch document checks off in Settings; then expiry dates are only kept for reference.
const docsOn = () => S.co?.settings?.check_documents !== false;
function docState(d) {
  if (!docsOn()) return { expired: [], due: [] };
  const today = new Date().toISOString().slice(0, 10), soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const expired = DOCS.filter(([k]) => d[k] && d[k] < today).map(([, n]) => n), due = DOCS.filter(([k]) => d[k] && d[k] >= today && d[k] <= soon).map(([k, n]) => `${n} ${dateOnly(d[k])}`);
  return { expired, due };
}

// ---------- list order ----------
// Each list can show the newest booking (by when it came in) at the top, or go by pick-up time. The choice is kept on this device.
const ORDER_KEY = (list) => `cabdesk.order.${list}`;
const orderOf = (list, dflt) => { try { const v = localStorage.getItem(ORDER_KEY(list)); return v === "new" || v === "pickup" ? v : dflt; } catch { return dflt; } };
const orderPick = (list, cur) => `<span class="seg" role="group" aria-label="Order">${[["new", "Newest first"], ["pickup", "By pick-up time"]].map(([k, n]) => `<button type="button" class="${k === cur ? "on" : ""}" data-order="${list}:${k}" aria-pressed="${k === cur}">${n}</button>`).join("")}</span>`;
const wireOrder = () => $$("[data-order]").forEach((b) => (b.onclick = () => { const [list, k] = b.dataset.order.split(":"); try { localStorage.setItem(ORDER_KEY(list), k); } catch { /* private mode */ } renderView(); }));
const cameIn = (t) => { const m = Math.round((Date.now() - Date.parse(t)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""} ago` : when(t); };

// ---------- JOBS ----------
async function viewJobs(main) {
  const start = new Date(`${S.day}T00:00:00`), end = new Date(start.getTime() + 86400000);
  const jobs = must(await T(sb.from("bookings").select("*,accounts(alias,kind),booking_cabs(*)")).gte("pickup_at", start.toISOString()).lt("pickup_at", end.toISOString()).neq("status", "cancelled").order("pickup_at"));
  jobs.forEach((j) => j.booking_cabs.sort((a, b) => a.n - b.n));
  const order = orderOf("jobs", "pickup");
  if (order === "new") jobs.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  if (!S.booking || !jobs.some((j) => j.id === S.booking)) { S.booking = jobs.find((j) => j.booking_cabs.some((c) => ["open", "offered"].includes(c.status)))?.id ?? jobs[0]?.id ?? null; S.cab = null; }
  const job = jobs.find((j) => j.id === S.booking);
  if (job && (!S.cab || !job.booking_cabs.some((c) => c.id === S.cab))) S.cab = (job.booking_cabs.find((c) => ["open", "offered"].includes(c.status)) ?? job.booking_cabs[0])?.id;
  const need = jobs.reduce((n, j) => n + j.booking_cabs.filter((c) => ["open", "offered"].includes(c.status)).length, 0);
  main.innerHTML = `<div class="daybar"><h1 style="margin:0 12px 0 0">Jobs</h1>
      <button class="btn alt sm" id="prev" aria-label="Previous day">‹</button><input type="date" id="day" value="${S.day}"><button class="btn alt sm" id="next" aria-label="Next day">›</button>
      <span class="pill ${need ? "need" : "ok"}">${need ? `${need} cab${need === 1 ? "" : "s"} to allocate` : "All allocated"}</span>
      <form id="find" style="margin-left:auto;display:flex;gap:6px"><input type="search" name="q" value="${esc(S.q)}" placeholder="Find a job: ref, client, passenger, address" aria-label="Find a job" style="width:280px"></form>
      ${orderPick("jobs", order)}
      ${can("owner", "dispatcher") ? `<button class="btn alt" id="regs">Regular bookings</button><button class="btn brick" id="new">New job</button>` : ""}</div>
    ${(() => { const bad = S.drivers.filter((d) => d.active && docState(d).expired.length), due = S.drivers.filter((d) => d.active && !docState(d).expired.length && docState(d).due.length);
      return bad.length || due.length ? `<div class="sample">${bad.length ? `${bad.length} driver${bad.length === 1 ? " has" : "s have"} expired documents and won't be offered jobs. ` : ""}${due.length ? `${due.length} driver${due.length === 1 ? "'s" : "s'"} documents run out within 30 days. ` : ""}<a href="#drivers">See Drivers</a>.</div>` : ""; })()}
    <div id="found"></div>
    ${jobs.length ? `<div class="alloc"><div class="jobs">${jobs.map((j) => `<button class="job ${j.id === S.booking ? "on" : ""}" data-j="${j.id}">
        <div class="t">${hhmm(j.pickup_at)} <span class="r">${esc(j.ref)}</span> ${j.vip ? `<span class="pill vip">VIP</span>` : ""}${j.is_test ? ` <span class="pill test">TEST</span>` : ""}</div>
        <div><b>${esc(j.accounts?.alias ?? j.alias)}</b>${j.return_of ? ` <span class="pill">return</span>` : ""}</div><div class="r">${esc(routeText(j.pickup, j.vias, j.dropoff))}</div>${order === "new" ? `<div class="r came">Came in ${esc(cameIn(j.created_at))}</div>` : ""}
        <div class="tags">${j.booking_cabs.filter((c) => c.status !== "cancelled").map((c) => `<span class="pill ${c.status === "allocated" || c.status === "done" ? "ok" : "need"}">${j.booking_cabs.length > 1 ? `Cab ${c.n}: ` : ""}${cabState(c)}</span>`).join("")}</div></button>`).join("")}</div>
      <div class="panel" id="cabp"></div><div class="panel" id="match"></div></div>`
      : `<div class="panel empty">No jobs on ${day(start.toISOString())}.${can("owner", "dispatcher") ? " Add one with New job, or price an enquiry." : ""}</div>`}`;
  const go = (d) => { S.day = d; S.booking = null; renderView(); };
  $("#day").onchange = (e) => go(e.target.value);
  $("#prev").onclick = () => go(new Date(new Date(S.day).getTime() - 86400000).toISOString().slice(0, 10));
  $("#next").onclick = () => go(new Date(new Date(S.day).getTime() + 86400000).toISOString().slice(0, 10));
  $("#new")?.addEventListener("click", () => jobDialog());
  $("#regs")?.addEventListener("click", () => regularsDialog());
  wireOrder();
  $("#find").onsubmit = (e) => { e.preventDefault(); S.q = e.target.q.value.trim(); findJobs(); };
  $("#find").q.onsearch = (e) => { if (!e.target.value) { S.q = ""; findJobs(); } };
  if (S.q) findJobs();
  $$("[data-j]").forEach((b) => (b.onclick = () => { S.booking = b.dataset.j; S.cab = null; S.picked.clear(); renderView(); }));
  if (job) await cabPanel(job);
}

// Search every date: ref, client alias, the name drivers see, addresses, and (for office staff) the passenger's name.
async function findJobs() {
  const box = $("#found");
  if (!box) return;
  if (S.q.length < 2) { box.innerHTML = ""; return; }
  const q = S.q.replace(/[%,()*\\]/g, " ").trim(), like = `%${q}%`;
  const [direct, accts, priv] = await Promise.all([
    T(sb.from("bookings").select("id,ref,pickup_at,pickup,dropoff,alias,status,accounts(alias)")).or(`ref.ilike.${like},alias.ilike.${like},pickup.ilike.${like},dropoff.ilike.${like}`).order("pickup_at", { ascending: false }).limit(30).then(must),
    Promise.resolve(S.accounts.filter((a) => a.alias.toLowerCase().includes(q.toLowerCase())).map((a) => a.id)),
    can("owner", "dispatcher") ? T(sb.from("booking_private").select("booking_id")).ilike("passenger_name", like).limit(30).then(must) : [],
  ]);
  const more = [];
  if (accts.length) more.push(...must(await T(sb.from("bookings").select("id,ref,pickup_at,pickup,dropoff,alias,status,accounts(alias)")).in("account_id", accts).order("pickup_at", { ascending: false }).limit(30)));
  if (priv.length) more.push(...must(await T(sb.from("bookings").select("id,ref,pickup_at,pickup,dropoff,alias,status,accounts(alias)")).in("id", priv.map((p) => p.booking_id)).limit(30)));
  const all = [...new Map([...direct, ...more].map((b) => [b.id, b])).values()].sort((a, b) => (a.pickup_at < b.pickup_at ? 1 : -1)).slice(0, 40);
  box.innerHTML = `<div class="panel"><div class="reshead"><b>${all.length ? `${all.length} job${all.length === 1 ? "" : "s"} found for "${esc(S.q)}"` : `Nothing found for "${esc(S.q)}"`}</b><button class="btn alt sm" id="clearq">Clear</button></div>
    <div class="results">${all.map((b) => `<button class="job" data-f="${b.id}" data-d="${toLocalInput(b.pickup_at).slice(0, 10)}"><div class="t">${when(b.pickup_at)} <span class="r">${esc(b.ref)}</span> <span class="pill">${esc(b.status)}</span></div>
      <div><b>${esc(b.accounts?.alias ?? b.alias)}</b></div><div class="r">${esc(b.pickup)} → ${esc(b.dropoff)}</div></button>`).join("")}</div></div>`;
  $("#clearq").onclick = () => { S.q = ""; renderView(); };
  $$("[data-f]", box).forEach((b) => (b.onclick = () => { S.day = b.dataset.d; S.booking = b.dataset.f; S.cab = null; S.q = ""; renderView(); }));
}

async function cabPanel(job) {
  const cab = job.booking_cabs.find((c) => c.id === S.cab);
  const [priv, crit, offers, cards, changes, passes] = await Promise.all([
    can("owner", "dispatcher") ? sb.from("booking_private").select("*").eq("booking_id", job.id).maybeSingle().then(must) : null,
    sb.rpc("cab_criteria", { p_cab: cab.id }).then(must),
    T(sb.from("offers").select("*,drivers(name)")).eq("cab_id", cab.id).order("sent_at", { ascending: false }).then(must),
    sb.from("card_payments").select("amount_pence,transaction_code,updated_at").eq("cab_id", cab.id).eq("status", "paid").then((r) => r.data ?? [], () => []),   // 045: paid on the driver's Solo
    sb.from("cab_price_changes").select("*").eq("cab_id", cab.id).order("created_at", { ascending: false }).then((r) => r.data ?? [], () => []),   // 046
    sb.from("cab_passes").select("from_driver,to_driver,status,ended_at").eq("cab_id", cab.id).in("status", ["taken", "back"]).order("ended_at", { ascending: false }).then((r) => r.data ?? [], () => []),   // 092
  ]);
  const driver = S.drivers.find((d) => d.id === cab.driver_id);
  const edit = can("owner", "dispatcher");
  $("#cabp").innerHTML = `<h2>${esc(job.ref)} · ${when(job.pickup_at)}</h2>
    <div class="sum"><span>Client</span><b>${esc(job.accounts?.alias ?? "Private")}${job.accounts?.kind ? ` (${job.accounts.kind})` : ""}</b>
      <span>Name drivers see</span><b>${esc(job.alias)}</b>
      ${priv?.passenger_name ? `<span>Passenger</span><b>${esc(priv.passenger_name)}</b>` : ""}${priv?.passenger_phone ? `<span>Phone</span><b>+${esc(priv.passenger_phone)}<a href="#" id="jchat" class="sub">See WhatsApp messages</a></b>` : ""}
      <span>From</span><b>${esc(job.pickup)}</b>${(job.vias ?? []).map((v, i) => `<span>Stop ${i + 1}</span><b>${esc(v)}</b>`).join("")}<span>To</span><b>${esc(job.dropoff)}</b>${job.flight ? `<span>Flight</span><b>${esc(job.flight)}</b>` : ""}</div>
    ${job.flight ? `<div class="msg" id="fstat"></div>` : ""}
    ${priv?.notes ? `<div class="msg">${esc(priv.notes)}</div>` : ""}${priv?.passenger_phone && !job.is_test ? `<details class="excl" id="jtalkd"><summary>Message the passenger on WhatsApp</summary><div id="jtalk"></div></details>` : ""}${job.driver_notes ? `<div class="msg"><b>For the driver:</b> ${esc(job.driver_notes)}</div>` : ""}
    ${job.booking_cabs.length > 1 ? `<div class="cars">${job.booking_cabs.map((c) => `<button data-c="${c.id}" class="${c.id === cab.id ? "on" : ""}">Cab ${c.n}${c.label ? `: ${esc(c.label)}` : ""} · ${c.status}</button>`).join("")}</div>` : ""}
    ${job.return_of ? `<p class="note">This is the return of an earlier job.</p>` : ""}
    <div class="sum"><span>Passengers / bags</span><b>${cab.pax} / ${cab.bags}</b><span>Price</span><b>${money(cab.price_pence)}</b><span>Driver pay</span><b>${money(cab.driver_pay_pence)}${edit && !cab.invoice_id && cab.status !== "cancelled" ? ` <a href="#" id="chprice" class="sub">Change price</a>` : ""}</b>${cards.map((c) => `<span>Card</span><b>💳 Paid ${money(c.amount_pence)} on the driver's SumUp, ${hhmm(c.updated_at)}${c.transaction_code ? ` (${esc(c.transaction_code)})` : ""}</b>`).join("")}</div>
    ${changes.length ? `<details class="excl" open><summary>Price changes (${changes.length})</summary>${changes.map(priceChangeRow).join("")}</details>` : ""}
    ${(cab.extras ?? []).length ? `<div class="extras">${cab.extras.map((x, i) => `<div><span>${esc(EXTRAS[x.kind] ?? x.kind)}${x.note ? ` (${esc(x.note)})` : ""}</span><span>${money(x.pence)}${edit && !cab.invoice_id ? ` <a href="#" data-rx="${i}" aria-label="Remove">✕</a>` : ""}</span></div>`).join("")}</div>` : ""}
    ${driver ? `<div class="assigned"><b>${esc(driver.name)}</b> · ${esc(MODELS[driver.model])}${driver.plate ? ` · ${esc(driver.plate)}` : ""} · +${esc(driver.phone)}
      <div class="prog">${STEPS.map(([k, n]) => `<span class="pill ${cab[k] ? "ok" : ""}">${cab[k] ? `${n} ${hhmm(cab[k])}` : n}</span>`).join("")}${cab.outcome === "no_show" ? `<span class="pill need">No-show</span>` : ""}</div><div class="acts">
      ${edit && cab.status === "allocated" ? `<button class="btn sm" id="done">Mark done</button><button class="btn alt sm" id="noshow">No-show</button><button class="btn alt sm" id="unalloc">Take off driver</button>` : ""}${cab.status === "done" ? `<span class="pill ok">${cab.outcome ? esc(cabState(cab)) : "Done"}</span>` : ""}</div></div>` : ""}
    ${passes.map((x) => { const n = (id) => esc(S.drivers.find((d) => d.id === id)?.name ?? "A driver"); return `<p class="note">${x.status === "back" ? `${n(x.from_driver)} gave it back` : `${n(x.from_driver)} passed it to ${n(x.to_driver)}`}, ${when(x.ended_at)}</p>`; }).join("")}
    ${edit && !cab.invoice_id && cab.status !== "cancelled" ? `<details class="excl"><summary>Add airport fees, waiting time, parking, tolls or other extras</summary>
      <form id="xf" class="rowx"><label class="f">What<select name="kind">${Object.entries(EXTRAS).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
        <label class="f">Amount £<input name="amt" inputmode="decimal" required></label><label class="f">Note<input name="note" placeholder="e.g. 25 min at Heathrow"></label><button class="btn alt sm">Add</button></form>
      <p class="note">Airport fees, parking, tolls and the Congestion Charge go to the driver in full. Waiting time and other extras are shared like the fare.</p></details>` : ""}
    ${edit ? `<div class="profile"><span class="note">Profile</span><select id="prof"><option value="">None</option>${S.profiles.map((p) => `<option value="${p.id}" ${p.id === job.profile_id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div>
    <details class="excl" ${Object.keys(cab.crit_extra ?? {}).length ? "open" : ""}><summary>Criteria for this cab${Object.keys(cab.crit_extra ?? {}).length ? " (changed)" : ""}</summary>
      <form id="cf">${critEditor(crit)}<div class="acts"><button class="btn sm">Save for this cab</button><button type="button" class="btn alt sm" id="reset">Back to profile</button></div></form></details>
    <div class="acts"><button class="btn alt sm" id="editjob">Edit job</button><button class="btn alt sm" id="addret">Add return</button><button class="btn alt sm" id="canceljob">Cancel job</button></div>` : ""}
    ${offers.length ? `<h3 class="s">Offers</h3><div class="offers">${offers.map((o) => `<div><span>${esc(o.drivers?.name)}</span><span class="st-${o.status}" title="${esc(o.error ?? "")}">${o.status === "interested" ? `said yes${o.bid_pence ? ` at ${money(o.bid_pence)}` : ""}` : o.status}${o.error ? " ⚠" : ""}</span></div>`).join("")}</div>` : ""}`;
  $$("[data-c]").forEach((b) => (b.onclick = () => { S.cab = b.dataset.c; S.picked.clear(); renderView(); }));
  if (job.flight) showFlight($("#fstat"), "booking", job.id, job.pickup_at);
  $("#jtalkd")?.addEventListener("toggle", (ev) => { if (ev.target.open && !$("#jtalk").firstChild) chatBox($("#jtalk"), S.co.id, priv.passenger_phone, priv.passenger_name ?? "", { limit: 30, small: true }); });
  $("#jchat")?.addEventListener("click", (ev) => { ev.preventDefault(); showConversation(S.co.id, priv.passenger_phone, priv.passenger_name ?? ""); });
  const act = (fn) => async () => { try { await fn(); await renderView(); } catch (e) { toast(e.message, true); } };
  $("#done") && ($("#done").onclick = act(async () => must(await sb.rpc("finish_cab", { p_cab: cab.id }))));
  $("#unalloc") && ($("#unalloc").onclick = act(async () => must(await sb.rpc("unallocate_cab", { p_cab: cab.id }))));
  $("#noshow") && ($("#noshow").onclick = () => { if (confirm("Mark this cab as a no-show? It stays chargeable at its full price.")) act(async () => must(await sb.rpc("mark_no_show", { p_cab: cab.id })))(); });
  $("#xf") && ($("#xf").onsubmit = (e) => { e.preventDefault(); const v = form(e.target); act(async () => { must(await sb.rpc("add_extra", { p_cab: cab.id, p_kind: v.kind, p_pence: pence(v.amt), p_note: v.note || null })); toast(`${EXTRAS[v.kind]} added`); })(); });
  $$("[data-rx]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); if (confirm("Remove this extra?")) act(async () => must(await sb.rpc("remove_extra", { p_cab: cab.id, p_index: Number(a.dataset.rx) })))(); }));
  if (edit) {
    $("#prof").onchange = act(async () => must(await sb.from("bookings").update({ profile_id: $("#prof").value || null }).eq("id", job.id).eq("company_id", S.co.id)));
    bindChips($("#cf"));
    $("#cf").onsubmit = (e) => { e.preventDefault(); act(async () => { must(await sb.from("booking_cabs").update({ crit_extra: readCrit($("#cf"), true) }).eq("id", cab.id).eq("company_id", S.co.id)); toast("Saved for this cab"); })(); };
    $("#reset").onclick = act(async () => must(await sb.from("booking_cabs").update({ crit_extra: {} }).eq("id", cab.id).eq("company_id", S.co.id)));
    $("#editjob").onclick = () => jobDialog(job, priv);
    $("#chprice")?.addEventListener("click", (e) => { e.preventDefault(); priceDialog(job, cab, offers, cards, priv); });
    $("#canceljob").onclick = () => cancelDialog(job);
    $("#addret").onclick = () => returnDialog(job);
  }
  S.cabOffers = offers;
  await matchPanel(job, cab);
}

// ---------- change a cab's price after it has gone out (046) ----------
// Owners and dispatchers fix a wrong price or driver pay on a cab that's been offered, said yes to, allocated or done
// (never once it's on an invoice). The history is kept on the cab; drivers are told, the customer only if ticked.
function priceChangeRow(c) {
  const t = c.told ?? {}, bits = [];
  if (c.old_price_pence !== c.new_price_pence) bits.push(`Price ${money(c.old_price_pence)} → <b>${money(c.new_price_pence)}</b>`);
  if (c.old_pay_pence !== c.new_pay_pence) bits.push(`Driver pay ${money(c.old_pay_pence)} → <b>${money(c.new_pay_pence)}</b>`);
  const told = [t.driver, t.offers?.length && `${t.offers.join(", ")} (offer)`, t.asked_again?.length && `${t.asked_again.join(", ")} asked again`,
    t.not_told?.length && `couldn't reach ${t.not_told.join(", ")}`, t.customer && `customer: ${t.customer}`].filter(Boolean);
  return `<div class="pchg"><div>${bits.join(" · ")}</div><div class="r">"${esc(c.reason)}" · ${esc(c.changed_by_email ?? "office")}, ${when(c.created_at)}${c.cab_status !== "allocated" && c.cab_status !== "done" ? ` (while ${esc(c.cab_status)})` : ""}</div>
    ${told.length ? `<div class="r">Told: ${esc(told.join("; "))}</div>` : ""}</div>`;
}

function priceDialog(job, cab, offers, cards, priv) {
  const pf = (p) => (Number(p) / 100).toFixed(2), name = (id) => S.drivers.find((x) => x.id === id)?.name ?? "a driver";
  const driver = cab.driver_id && ["allocated", "done"].includes(cab.status) ? name(cab.driver_id) : null;
  const live = ["open", "offered"].includes(cab.status) ? offers : [];
  const waiting = live.filter((o) => ["sent", "sending"].includes(o.status) && new Date(o.expires_at) > new Date());
  const yes = live.filter((o) => o.status === "interested" && Number(o.bid_pence) === Number(cab.driver_pay_pence));
  const counter = live.filter((o) => o.status === "interested" && Number(o.bid_pence) !== Number(cab.driver_pay_pence));
  const paidCard = cards.reduce((n, c) => n + Number(c.amount_pence), 0);
  const pct = cab.price_pence ? Math.round((100 * cab.driver_pay_pence) / cab.price_pence) : Number(S.co.settings?.driver_pay_percent ?? 80);
  const d = dialog(`<form method="dialog" id="pf"><h2>Change price · ${esc(job.ref)}${job.booking_cabs.length > 1 ? ` cab ${cab.n}` : ""}</h2>
    <p class="note">Now: price <b>${money(cab.price_pence)}</b>, driver pay <b>${money(cab.driver_pay_pence)}</b> (${pct}%).</p>
    <div class="row2"><label class="f">New price £ (customer pays)<input name="price" inputmode="decimal" required value="${pf(cab.price_pence)}"></label>
      <label class="f">New driver pay £<input name="pay" inputmode="decimal" required value="${pf(cab.driver_pay_pence)}"></label></div>
    <label class="f"><input type="checkbox" name="keep" checked style="display:inline;width:auto"> Keep driver pay at ${pct}% of the price</label>
    <label class="f">Reason (kept on the job, not sent to anyone)<input name="reason" required maxlength="300" placeholder="e.g. Wrong postcode, should be Heathrow T2"></label>
    <div class="msg" id="who"></div>
    ${paidCard ? `<p class="pill need" style="display:block;margin:6px 0">💳 This cab was already paid ${money(paidCard)} by card. Changing the price won't charge or refund the difference.</p>` : ""}
    <label class="f"><input type="checkbox" name="tell" ${priv?.passenger_phone ? "" : "disabled"} style="display:inline;width:auto"> Tell the customer the new price on WhatsApp${priv?.passenger_phone ? "" : " (no passenger mobile on this job)"}</label>
    <p class="err" id="m"></p><div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">Change price</button></div></form>`);
  const f = $("#pf", d);
  const who = () => {
    const pay = pence(f.pay.value), price = pence(f.price.value), down = pay < Number(cab.driver_pay_pence), payCh = pay !== Number(cab.driver_pay_pence);
    const list = (xs) => xs.map((o) => esc(o.drivers?.name ?? name(o.driver_id))).join(", ");
    const lines = [];
    if (driver) lines.push(payCh ? `<b>${esc(driver)}</b> has this job and gets an app alert and a WhatsApp with the new pay.` : `<b>${esc(driver)}</b> has this job. Their pay isn't changing, so they're not told.`);
    if (waiting.length) lines.push(`${waiting.length} still deciding (${list(waiting)}): ${payCh ? "they see the new pay and get an alert." : "nothing changes for them."}`);
    if (yes.length) lines.push(`${yes.length} said yes at ${money(cab.driver_pay_pence)} (${list(yes)}): ${down ? "<b>their yes is cleared and they're asked again</b> at the new pay." : payCh ? "their yes stays, and they're told about the higher pay." : "their yes stays."}`);
    if (counter.length) lines.push(`${counter.length} offered their own price (${list(counter)}): that stays as it is.`);
    if (!driver && !live.length) lines.push("Nobody has been offered this cab yet.");
    if (price !== Number(cab.price_pence)) lines.push(f.tell.checked ? "The customer gets a WhatsApp with the new price." : "The customer isn't told unless you tick the box below.");
    if (Math.abs(pay - Number(cab.driver_pay_pence)) > 0 && pay > price) lines.push(`<span class="pill need">Driver pay is more than the price</span>`);
    $("#who", d).innerHTML = lines.join("<br>");
  };
  f.price.addEventListener("input", () => { if (f.keep.checked) f.pay.value = pf(Math.round((pence(f.price.value) * pct) / 100)); who(); });
  f.pay.addEventListener("input", () => { f.keep.checked = false; who(); });
  f.tell.addEventListener("change", who);
  who();
  f.onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault(); const v = form(ev.target); ev.submitter.disabled = true;
    try {
      const r = await dispatch("change_price", { cab_id: cab.id, price_pence: pence(v.price), pay_pence: pence(v.pay), reason: v.reason.trim(), tell_customer: !!v.tell });
      d.close();
      const said = [r.driver && `Told ${r.driver}.`, r.asked_again ? `${r.asked_again} driver${r.asked_again === 1 ? "" : "s"} asked again.` : "",
        r.not_told?.length ? `Couldn't reach ${r.not_told.join(", ")}: please call them.` : "", r.customer && `Customer: ${r.customer}.`].filter(Boolean).join(" ");
      toast(`Price changed. ${said}`.trim(), !!r.not_told?.length);
      renderView();
    } catch (e) { $("#m", d).textContent = e.message; ev.submitter.disabled = false; }
  };
}

// Drivers who said yes to a job offer (or offered their own price), cheapest first. The office picks one: Give job.
function answersBlock(cab, offers, edit) {
  const said = offers.filter((o) => o.status === "interested").map((o) => ({ ...o, p: Number(o.bid_pence ?? cab.driver_pay_pence) })).sort((a, b) => a.p - b.p);
  if (!said.length) {
    return offers.some((o) => ["sent", "sending"].includes(o.status)) && !S.co.settings?.first_accept && offers.some((o) => "bid_pence" in o)
      ? `<p class="note">Drivers who say yes or counter-offer appear here, and you pick who gets it.</p>` : "";
  }
  return `<div class="msg" id="said"><b>${said.length} driver${said.length === 1 ? "" : "s"} said yes</b>, cheapest first. Pick who gets it:
    ${said.map((o) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--line)">
      <div><b>${esc(o.drivers?.name)}</b> · ${money(o.p)}${o.p !== Number(cab.driver_pay_pence) ? ` <span class="r">(you offered ${money(cab.driver_pay_pence)})</span>` : ""}
        ${o.note ? `<div class="r">"${esc(o.note)}"</div>` : ""}</div>
      ${edit ? `<button class="btn sm" data-give="${o.id}">Give job</button>` : ""}</div>`).join("")}
    ${edit ? `<p class="note" style="margin:6px 0 0">The driver you pick gets the job at their price (driver pay changes to match). The others are told it's gone.</p>` : ""}</div>`;
}

async function matchPanel(job, cab) {
  const box = $("#match");
  if (!["open", "offered"].includes(cab.status)) { box.innerHTML = `<h2>Drivers</h2><p class="note">This cab is ${cab.status}.</p>`; return; }
  const [list, misses, inbox, posts] = await Promise.all([sb.rpc("cab_matches", { p_cab: cab.id }).then(must), sb.rpc("cab_misses", { p_cab: cab.id }).then(must), can("owner", "dispatcher") ? sb.rpc("cab_inbox", { p_cab: cab.id }).then((r) => r.data) : null,
    can("owner", "dispatcher") ? T(sb.from("wa_outbox").select("status,error,created_at")).eq("cab_id", cab.id).eq("kind", "group").order("created_at", { ascending: false }).limit(1).then((r) => r.data ?? []) : []]);   // inbox: null before migration 098; posts: 114
  list.sort((a, b) => b.score - a.score);
  const top = Number(S.co.settings?.top_n ?? 5), best = list[0]?.score || 1, edit = can("owner", "dispatcher");
  box.innerHTML = answersBlock(cab, S.cabOffers ?? [], edit) + `<div class="reshead"><div><div class="big">${list.length}</div><div class="note">drivers fit this cab, best first</div></div>
      ${edit && list.length ? `<div class="acts">${list.some((d) => !d.offer_status) && list.some((d) => d.offer_status) ? `<button class="btn alt sm" id="nextn">Offer to the next ${Math.min(Number(S.co.settings?.auto_offer_n ?? top), list.filter((d) => !d.offer_status).length)}</button>` : ""}<button class="btn alt sm" id="topn">Tick top ${Math.min(top, list.length)}</button><button class="btn brick" id="send">Send offer (<span id="pc">${S.picked.size}</span>)</button></div>` : ""}</div>
    ${list.map((d) => { const dr = S.drivers.find((x) => x.id === d.driver_id); return `<div class="drv">
      ${edit ? `<input type="checkbox" data-p="${d.driver_id}" ${S.picked.has(d.driver_id) ? "checked" : ""} aria-label="Offer to ${esc(d.name)}">` : "<span></span>"}
      <div><div class="dn">${esc(d.name)} ${d.offer_status ? `<span class="pill st-${d.offer_status}">${d.offer_status}</span>` : ""}</div>
        <div class="why">${esc(MODELS[dr?.model] ?? "")}${dr ? `, ${dr.year}, ${esc(dr.colour)}` : ""} · ${d.reasons.map(esc).join(" · ")}</div>
        <div class="bar" title="Match compared with the best driver for this cab"><i style="width:${Math.round(100 * d.score / best)}%"></i></div></div>
      <div><div class="score" title="How well this driver fits this cab. Higher is better.">${d.score}<small>match</small></div>${edit ? `<div class="acts"><button class="btn alt sm" data-a="${d.driver_id}">Allocate</button></div>` : ""}</div></div>`; }).join("") || `<p class="note">Nobody fits every rule. See why below, or ease the criteria for this cab.</p>`}
    ${!inbox || !edit ? "" : `<div class="msg" id="inbox"><b>Drivers' inbox</b><p class="note" style="margin:4px 0 0">${inbox.at || inbox.drivers ? `This job is in the inbox of ${inbox.drivers} driver${inbox.drivers === 1 ? "" : "s"}, DND and BUSY ones too, until somebody has it.` : "Drivers who are on DND or BUSY aren't sent offers, but can look at jobs in their app without being disturbed."}</p>${inbox.at || inbox.drivers ? "" : `<button class="btn alt sm" id="toinbox" style="margin-top:8px">Put it in drivers' inbox</button>`}</div>`}
    ${!edit || job.is_test ? "" : `<div class="msg" id="grp"><b>WhatsApp group</b><p class="note" style="margin:4px 0 0">${posts[0] ? groupPostWords(posts[0]) : "Post this job in your drivers' group chat. You check the words first."}</p><button class="btn alt sm" id="togroup" style="margin-top:8px">${posts[0] ? "Send to group chat again" : "Send to group chat"}</button></div>`}
    ${misses.length ? `<details class="excl" ${list.length ? "" : "open"}><summary>Why other drivers don't fit</summary>${misses.map((m) => `<div>${esc(m.reason)}: ${m.drivers}</div>`).join("")}</details>` : ""}`;
  $$("[data-p]").forEach((i) => (i.onchange = () => { i.checked ? S.picked.add(i.dataset.p) : S.picked.delete(i.dataset.p); $("#pc").textContent = S.picked.size; }));
  $$("[data-give]", box).forEach((b) => (b.onclick = async () => {
    $$("[data-give]", box).forEach((x) => (x.disabled = true));
    try {
      const r = await dispatch("give_job", { offer_id: b.dataset.give }); S.picked.clear();
      toast(`Given to ${r.driver ?? "the driver"}.${r.customer === "sent" ? " The customer has been told who is coming." : ""}`); renderView();
    } catch (e) { toast(e.message, true); $$("[data-give]", box).forEach((x) => (x.disabled = false)); }
  }));
  $("#toinbox")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try { const r = must(await sb.rpc("cab_inbox", { p_cab: cab.id, p_put: true })); toast(r.drivers ? `${r.drivers} driver${r.drivers === 1 ? "" : "s"} can see it now` : "Nobody fits this job yet. Drivers who do will see it."); matchPanel(job, cab); }
    catch (err) { toast(err.message, true); e.target.disabled = false; }
  });
  $("#togroup")?.addEventListener("click", () => groupDialog(job, cab));
  $("#nextn")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try { const r = await dispatch("auto_offer", { cab_id: cab.id }); const n = (r.results ?? []).filter((x) => x.status === "sent").length; toast(n ? `Offered to ${n} more driver${n === 1 ? "" : "s"}` : r.note ?? "Nobody sent", !n); renderView(); }
    catch (err) { toast(err.message, true); e.target.disabled = false; }
  });
  $("#topn")?.addEventListener("click", () => { S.picked = new Set(list.slice(0, top).map((d) => d.driver_id)); matchPanel(job, cab); });
  $$("[data-a]").forEach((b) => (b.onclick = async () => {
    try {
      const away = must(await sb.rpc("cab_driver_away", { p_cab: cab.id, p_driver: b.dataset.a }));
      if (away && !confirm(`${S.drivers.find((x) => x.id === b.dataset.a)?.name ?? "This driver"}: ${away.toLowerCase()} at this pickup time. Allocate anyway?`)) return;
      must(await sb.rpc("allocate_cab", { p_cab: cab.id, p_driver: b.dataset.a })); S.picked.clear();
      const r = await dispatch("notify_allocated", { cab_id: cab.id }).catch(() => ({}));
      toast(`Allocated. Let the driver know.${r.customer === "sent" ? " The customer has been told who is coming." : ""}`); renderView();
    } catch (e) { toast(e.message, true); }
  }));
  $("#send")?.addEventListener("click", async (e) => {
    if (!S.picked.size) return toast("Tick the drivers to offer it to", true);
    e.target.disabled = true;
    try {
      const r = await dispatch("send_offers", { cab_id: cab.id, driver_ids: [...S.picked] });
      const sent = r.results.filter((x) => x.status === "sent").length, bad = r.results.filter((x) => x.status !== "sent");
      toast(`Offer sent to ${sent} driver${sent === 1 ? "" : "s"}${bad.length ? `. Not sent: ${bad.map((x) => `${x.driver} (${x.error})`).join(", ")}` : ""}`, bad.length > 0 && !sent);
      S.picked.clear(); renderView();
    } catch (err) { toast(err.message, true); e.target.disabled = false; }
  });
}

// ---------- send a job to the drivers' WhatsApp group (114) ----------
function groupPostWords(x) {
  const at = when(x.created_at);
  return x.status === "sent" ? `Posted in the group, ${at}. Replies come in on WhatsApp; press Allocate when you've picked a driver.`
    : x.status === "queued" || x.status === "sending" ? `On its way from the office PC, ${at}.`
    : x.status === "unknown" ? `Not sure it was posted, ${at}. Check the group before sending it again.`
    : `<span class="err">Not posted</span>, ${at}${x.error ? `: ${esc(x.error)}` : ""}.`;
}
async function groupDialog(job, cab) {
  let r;
  try { r = await dispatch("group_offer", { cab_id: cab.id }); } catch (e) { return toast(e.message, true); }
  const ready = r.group && r.online;
  const d = dialog(`<form method="dialog" id="gf"><h2>Send ${esc(job.ref)} to group chat</h2>
    <p class="note">${ready ? `Goes to <b>${esc(r.group)}</b> from the office PC.` : r.group ? `The office PC is offline, so it can't post to <b>${esc(r.group)}</b> by itself. Use the button below to send it from your own WhatsApp.`
      : `Send it from your own WhatsApp with the button below.${can("owner") ? ` To post with one press, choose your group in <a href="#settings/connect" id="gset">Settings</a> on the office PC.` : ""}`} Everyone in the group sees it, so check the addresses.</p>
    <label class="f">Message<textarea name="text" rows="11" maxlength="4000" required>${esc(r.text)}</textarea></label>
    <p class="err" id="m"></p><div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Cancel</button><a class="btn ${ready ? "alt" : "brick"}" id="gown" target="_blank" rel="noopener">Use my own WhatsApp</a>${ready ? `<button class="btn brick" value="save">Send to group</button>` : ""}</div></form>`);
  const f = $("#gf", d), own = $("#gown", d);
  // no number in the link: WhatsApp opens and asks which chat to send it to
  const link = () => { own.href = `https://wa.me/?text=${encodeURIComponent(f.text.value)}`; };
  link(); f.text.oninput = link;
  $("#gset", d)?.addEventListener("click", () => d.close());
  f.onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault(); ev.submitter.disabled = true;
    try {
      const x = await dispatch("group_offer", { cab_id: cab.id, text: f.text.value });
      d.close(); toast(`Sending to ${x.group}`);
      const again = () => { if (S.cab === cab.id && $("#grp")) matchPanel(job, cab).catch(() => {}); };
      again(); setTimeout(again, 20_000);   // the PC checks every 15 seconds
    } catch (e) { $("#m", d).textContent = e.message; ev.submitter.disabled = false; }
  };
}

function cancelDialog(job) {
  const d = dialog(`<form method="dialog" id="kf"><h2>Cancel ${esc(job.ref)}</h2>
    <p class="note">Drivers who have this job are sent a WhatsApp to say it's cancelled, and open offers are withdrawn.</p>
    <div class="row2"><label class="f">Cancellation fee £ (optional)<input name="fee" inputmode="decimal" placeholder="0"></label>
      <label class="f">Reason (shown to the driver)<input name="reason" maxlength="300" placeholder="e.g. Client's meeting moved"></label></div>
    <p class="note">With a fee, the job stays on the client's bill as a cancellation fee.</p>
    <p class="err" id="m"></p><div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Keep the job</button><button class="btn brick" value="save">Cancel job</button></div></form>`);
  $("#kf", d).onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault(); const v = form(ev.target); ev.submitter.disabled = true;
    try {
      const r = await dispatch("cancel_job", { booking_id: job.id, fee_pence: pence(v.fee), reason: v.reason.trim() });
      d.close(); S.booking = null;
      toast(`${r.ref} cancelled.${r.told.length ? ` Told ${r.told.join(", ")}.` : ""}${r.not_told.length ? ` Couldn't message ${r.not_told.join(", ")}: please call them.` : ""}`, r.not_told.length > 0);
      renderView();
    } catch (e) { $("#m", d).textContent = e.message; ev.submitter.disabled = false; }
  };
}

function returnDialog(job) {
  const total = job.booking_cabs.filter((c) => c.status !== "cancelled").reduce((n, c) => n + Number(c.price_pence), 0);
  const d = dialog(`<form method="dialog" id="rf"><h2>Return for ${esc(job.ref)}</h2>
    <p class="note">A new job from ${esc(job.dropoff)} back to ${esc(job.pickup)}${(job.vias ?? []).length ? `, calling at the same stops in reverse order` : ""}, with the same cabs, passengers and rules.</p>
    <div class="row2"><label class="f">Date and time<input name="at" type="datetime-local" required value="${toLocalInput(new Date(new Date(job.pickup_at).getTime() + 3 * 3600000).toISOString())}"></label>
      <label class="f">Price for the return £ (all cabs)<input name="price" inputmode="decimal" required value="${(total / 100).toFixed(2)}"></label></div>
    <p class="err" id="m"></p><div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">Add return</button></div></form>`);
  $("#rf", d).onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault(); const v = form(ev.target);
    try {
      const id = must(await sb.rpc("add_return", { p_booking: job.id, p_at: fromLocalInput(v.at), p_total_pence: pence(v.price) }));
      d.close(); S.booking = id; S.cab = null; S.day = v.at.slice(0, 10); toast("Return added"); renderView();
    } catch (e) { $("#m", d).textContent = e.message; }
  };
}

function cabRow(c = {}) {
  return `<div class="qline cabrow"><label class="f">Label<input name="label" value="${esc(c.label ?? "")}" placeholder="e.g. Principal"></label>
    <label class="f">Passengers<input name="pax" type="number" min="1" max="8" value="${c.pax ?? 1}"></label>
    <label class="f">Bags<input name="bags" type="number" min="0" max="10" value="${c.bags ?? 0}"></label>
    <label class="f">Price £<input name="price" inputmode="decimal" value="${c.price_pence != null ? (c.price_pence / 100).toFixed(2) : ""}"></label>
    <label class="f">Driver pay £<input name="pay" inputmode="decimal" value="${c.driver_pay_pence != null ? (c.driver_pay_pence / 100).toFixed(2) : ""}" placeholder="auto"></label></div>`;
}

// The airport fees and extras typed on the new job form, as extras for each cab.
function feesOf(v) {
  return [["airport_parking", v.x_airport_parking], ["airport_fee", v.x_airport_fee], ["other", v.x_other]].map(([kind, amt]) => {
    if (!String(amt ?? "").trim()) return null;
    const p = pence(amt);
    if (!(p > 0) || p > 1000000) throw new Error(`Check the amount for ${EXTRAS[kind]}`);
    return { kind, pence: p, note: kind === "other" ? (String(v.x_note ?? "").trim() || null) : null };
  }).filter(Boolean);
}

function jobDialog(job = null, priv = null) {
  const pay = Number(S.co.settings?.driver_pay_percent ?? 80);
  const d = dialog(`<form method="dialog" id="jf"><h2>${job ? `Edit ${esc(job.ref)}` : "New job"}</h2>
    <div class="row2"><label class="f">Client account<select name="account"><option value="">Private (no account)</option>${S.accounts.map((a) => `<option value="${a.id}" ${a.id === job?.account_id ? "selected" : ""}>${esc(a.alias)} (${a.kind})</option>`).join("")}</select></label>
      <label class="f">Profile<select name="profile"><option value="">From the account / none</option>${S.profiles.map((p) => `<option value="${p.id}" ${p.id === job?.profile_id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      <label class="f">Passenger name<input name="pname" value="${esc(priv?.passenger_name ?? "")}"></label>
      <label class="f">Passenger mobile<input name="pphone" inputmode="tel" value="${priv?.passenger_phone ? "+" + esc(priv.passenger_phone) : ""}"></label>
      <label class="f">Pick up (add the postcode for distances)<input name="pickup" required value="${esc(job?.pickup ?? "")}"></label>
      <label class="f">Drop off<input name="dropoff" required value="${esc(job?.dropoff ?? "")}"></label>
      <label class="f">Date and time<input name="at" type="datetime-local" required value="${toLocalInput(job?.pickup_at ?? new Date(Math.ceil((Date.now() + 3600000) / 300000) * 300000).toISOString())}"></label>
      ${job ? "" : `<label class="f">Return (optional: adds a second job the other way)<input name="ret" type="datetime-local"></label>`}
      <label class="f">Flight<input name="flight" value="${esc(job?.flight ?? "")}"></label>
      <label class="f">Name drivers see<input name="alias" value="${esc(job?.alias ?? "")}" placeholder="account alias or first name"></label>
      <label class="f" style="align-self:end"><input type="checkbox" name="vip" ${job?.vip ? "checked" : ""} style="display:inline;width:auto"> VIP: pickup and name only after a driver accepts</label></div>
    <label class="f">Notes for the driver<textarea name="dnotes" rows="2">${esc(job?.driver_notes ?? "")}</textarea></label>
    <label class="f">Office notes (private)<textarea name="notes" rows="2">${esc(priv?.notes ?? "")}</textarea></label>
    ${job ? "" : `<h3 class="s">Cabs (one row per cab; driver pay defaults to ${pay}%; with a return, enter the price for both ways and it's split evenly)</h3><div id="cabs">${cabRow()}</div><div class="rowx" style="align-items:center"><button type="button" class="btn alt sm" id="addcab">Add another cab</button><button type="button" class="btn alt sm" id="fare">Suggest prices from your tariff</button><span class="note" id="farewhy"></span></div>
    <h3 class="s">Airport fees and extras (per cab, added to the price)</h3>
    <div class="qline" id="fees"><label class="f">Airport parking £<input name="x_airport_parking" inputmode="decimal" placeholder="0.00"></label>
      <label class="f">Airport drop-off / pick-up fee £<input name="x_airport_fee" inputmode="decimal" placeholder="0.00"></label>
      <label class="f">Extras £<input name="x_other" inputmode="decimal" placeholder="0.00"></label>
      <label class="f">What the extras are for<input name="x_note" maxlength="80" placeholder="e.g. child seat, meet and greet"></label></div>
    <p class="note" id="feesum">Airport fees go to the driver in full. Extras are shared like the fare. With a return, these go on the outward job only; add the return's fees on that job.</p>`}
    <p class="err" id="m"></p><div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">${job ? "Save" : "Create job"}</button></div></form>`);
  const f = $("#jf", d);
  f.pickup.closest("label").insertAdjacentHTML("afterend", viaFields(job?.vias ?? []));
  wireVias(f);
  f.account.onchange = () => { const a = S.accounts.find((x) => x.id === f.account.value); if (a) { if (!f.alias.value) f.alias.value = a.alias; f.vip.checked = a.kind === "VIP"; if (a.profile_id && !f.profile.value) f.profile.value = a.profile_id; } };
  $("#addcab", d)?.addEventListener("click", () => $("#cabs", d).insertAdjacentHTML("beforeend", cabRow()));
  $("#fare", d)?.addEventListener("click", async () => {
    const one = await suggestFare(S.co.settings?.tariff, f.pickup.value, f.dropoff.value, fromLocalInput(f.at.value), S.accounts.find((x) => x.id === f.account.value), viasOf(f));
    if (one.error) { $("#farewhy", d).textContent = one.error; return; }
    const legs = f.ret?.value ? 2 : 1;
    $$(".cabrow [name=price]", d).forEach((i) => (i.value = ((one.pence * legs) / 100).toFixed(2)));
    $("#farewhy", d).textContent = `${money(one.pence)} a cab (${one.how})${legs > 1 ? ", × 2 for the return" : ""}.`;
  });
  f.onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault();
    const v = form(f);
    try {
      const geo = await geocode(v.pickup);
      const vias = viasOf(f);
      // stops are only sent when there are some, or when editing a job that already has the stops column
      const base = { pickup: v.pickup.trim(), dropoff: v.dropoff.trim(), pickup_at: fromLocalInput(v.at), flight: v.flight || null,
        ...(vias.length || Array.isArray(job?.vias) ? { vias } : {}) };
      const privRow = { passenger_name: v.pname || null, passenger_phone: phone(v.pphone) || null, notes: v.notes || null };
      if (job) {
        must(await sb.from("bookings").update({ ...base, account_id: v.account || null, profile_id: v.profile || null, alias: v.alias || "Passenger", vip: !!v.vip,
          driver_notes: v.dnotes || null, ...(geo ? { pickup_lat: geo.lat, pickup_lng: geo.lng } : {}) }).eq("id", job.id).eq("company_id", S.co.id));
        must(await sb.from("booking_private").upsert({ booking_id: job.id, company_id: S.co.id, ...privRow }));
      } else {
        const cabs = $$(".cabrow", d).map((r) => { const g = (n) => r.querySelector(`[name=${n}]`).value; const p = pence(g("price"));
          return { label: g("label") || null, pax: Number(g("pax")) || 1, bags: Number(g("bags")) || 0, price_pence: p, driver_pay_pence: g("pay") ? pence(g("pay")) : Math.round(p * pay / 100) }; });
        const acct = S.accounts.find((a) => a.id === v.account);
        const fees = feesOf(v);
        const feeTotal = fees.reduce((n, x) => n + x.pence, 0) * cabs.length;
        if (!(await creditOk(v.account, cabs.reduce((n, c) => n + c.price_pence, 0) + feeTotal))) return;
        const e = must(await sb.from("enquiries").insert({ company_id: S.co.id, account_id: v.account || null, source: "office", contact_name: v.pname || null,
          contact_phone: privRow.passenger_phone, ...base, return_at: fromLocalInput(v.ret), pax: cabs.reduce((n, c) => n + c.pax, 0), bags: cabs.reduce((n, c) => n + c.bags, 0), cabs_needed: cabs.length,
          notes: v.notes || null, profile_id: v.profile || acct?.profile_id || null, quote_pence: cabs.reduce((n, c) => n + c.price_pence, 0), created_by: S.user.id }).select("id").single());
        const bid = must(await sb.rpc("book_enquiry", { p_enquiry: e.id, p_cabs: cabs }));
        if (fees.length) {
          const ids = must(await T(sb.from("booking_cabs").select("id")).eq("booking_id", bid).order("n")).map((c) => c.id);
          for (const id of ids) for (const x of fees) must(await sb.rpc("add_extra", { p_cab: id, p_kind: x.kind, p_pence: x.pence, p_note: x.note }));
        }
        must(await sb.from("bookings").update({ alias: v.alias || acct?.alias || (v.pname || "Passenger").split(" ")[0], vip: !!v.vip, driver_notes: v.dnotes || null,
          ...(geo ? { pickup_lat: geo.lat, pickup_lng: geo.lng } : {}) }).eq("id", bid).eq("company_id", S.co.id));
        S.booking = bid; S.cab = null; S.day = toLocalInput(base.pickup_at).slice(0, 10);
        await autoOfferJob(bid);
      }
      d.close(); toast(job ? "Job saved" : "Job created"); S.view = "jobs"; renderShell();
    } catch (e) { $("#m", d).textContent = e.message; }
  };
}

// ---------- REGULAR BOOKINGS ----------
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
async function regularsDialog(edit = null) {
  const list = must(await T(sb.from("regular_bookings").select("*")).order("at_time"));
  const r = edit ?? {};
  const d = dialog(`<form method="dialog" id="gf"><h2>Regular bookings</h2>
    <p class="note">Jobs that repeat every week, like school runs or a client's Monday airport trip. TaxiDesk adds them to Jobs two weeks ahead, and you allocate them like any other job.</p>
    ${list.length ? `<div class="results">${list.map((x) => `<div class="trip"><div><b>${x.at_time.slice(0, 5)} ${x.weekdays.map((w) => DAYS[w - 1]).join(", ")}</b> · ${esc(S.accounts.find((a) => a.id === x.account_id)?.alias ?? x.alias)}${x.active ? "" : ` <span class="pill">paused</span>`}
      <div class="r">${esc(x.pickup)} → ${esc(x.dropoff)} · ${x.cabs.length} cab${x.cabs.length === 1 ? "" : "s"}, ${money(x.cabs.reduce((n, c) => n + Number(c.price_pence || 0), 0))}${x.ends_on ? ` · until ${dateOnly(x.ends_on)}` : ""}</div></div>
      <div class="acts"><button type="button" class="btn alt sm" data-ge="${x.id}">Edit</button><button type="button" class="btn alt sm" data-gp="${x.id}">${x.active ? "Pause" : "Restart"}</button><button type="button" class="btn alt sm" data-gd="${x.id}">Delete</button></div></div>`).join("")}</div>` : ""}
    <h3 class="s">${edit ? "Edit regular booking" : "Add a regular booking"}</h3><div class="row2">
      <label class="f">Client account<select name="account"><option value="">Private (no account)</option>${S.accounts.map((a) => `<option value="${a.id}" ${a.id === r.account_id ? "selected" : ""}>${esc(a.alias)}</option>`).join("")}</select></label>
      <label class="f">Name drivers see<input name="alias" value="${esc(r.alias ?? "")}" placeholder="account alias or first name"></label>
      <label class="f">Passenger name<input name="pname" value="${esc(r.passenger_name ?? "")}"></label>
      <label class="f">Passenger mobile<input name="pphone" inputmode="tel" value="${r.passenger_phone ? "+" + esc(r.passenger_phone) : ""}"></label>
      <label class="f">Pick up (with postcode)<input name="pickup" required value="${esc(r.pickup ?? "")}"></label>
      <label class="f">Drop off<input name="dropoff" required value="${esc(r.dropoff ?? "")}"></label>
      <label class="f">Pickup time<input name="time" type="time" required value="${esc((r.at_time ?? "08:00").slice(0, 5))}"></label>
      <label class="f">Price per cab £<input name="price" inputmode="decimal" required value="${r.cabs ? (Number(r.cabs[0]?.price_pence ?? 0) / 100).toFixed(2) : ""}"></label>
      <label class="f">Cabs<input name="cabs" type="number" min="1" max="10" value="${r.cabs?.length ?? 1}"></label>
      <label class="f">Passengers per cab<input name="pax" type="number" min="1" max="8" value="${r.cabs?.[0]?.pax ?? 1}"></label>
      <label class="f">Starts<input name="starts" type="date" value="${esc(r.starts_on ?? new Date().toISOString().slice(0, 10))}"></label>
      <label class="f">Ends (optional)<input name="ends" type="date" value="${esc(r.ends_on ?? "")}"></label></div>
    <div class="chips" style="margin:8px 0">${DAYS.map((n, i) => `<label class="chip ${(r.weekdays ?? [1, 2, 3, 4, 5]).includes(i + 1) ? "on" : ""}"><input type="checkbox" class="hide" name="day" value="${i + 1}" ${(r.weekdays ?? [1, 2, 3, 4, 5]).includes(i + 1) ? "checked" : ""}>${n}</label>`).join("")}</div>
    <label class="f">Notes for the driver<input name="dnotes" value="${esc(r.driver_notes ?? "")}"></label>
    <p class="err" id="m"></p><div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">${edit ? "Save" : "Add"}</button></div></form>`);
  bindChips(d);
  const again = async (id) => { d.close(); await regularsDialog(id ? (await T(sb.from("regular_bookings").select("*")).eq("id", id).single()).data : null); };
  $$("[data-ge]", d).forEach((b) => (b.onclick = () => again(b.dataset.ge)));
  $$("[data-gp]", d).forEach((b) => (b.onclick = async () => { const x = list.find((y) => y.id === b.dataset.gp); try { must(await sb.from("regular_bookings").update({ active: !x.active }).eq("id", x.id).eq("company_id", S.co.id)); again(); } catch (e) { $("#m", d).textContent = e.message; } }));
  $$("[data-gd]", d).forEach((b) => (b.onclick = async () => { if (!confirm("Delete this regular booking? Jobs already made stay in Jobs.")) return; try { must(await sb.from("regular_bookings").delete().eq("id", b.dataset.gd).eq("company_id", S.co.id)); again(); } catch (e) { $("#m", d).textContent = e.message; } }));
  $("#gf", d).onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault(); const v = form(ev.target), days = new FormData(ev.target).getAll("day").map(Number);
    try {
      if (!days.length) throw new Error("Pick at least one day");
      const pay = Number(S.co.settings?.driver_pay_percent ?? 80), p = pence(v.price), n = Math.max(1, Number(v.cabs) || 1);
      const acct = S.accounts.find((a) => a.id === v.account), geo = await geocode(v.pickup);
      const row = { company_id: S.co.id, account_id: v.account || null, profile_id: acct?.profile_id ?? null, alias: v.alias || acct?.alias || (v.pname || "Passenger").split(" ")[0],
        vip: acct?.kind === "VIP", passenger_name: v.pname || null, passenger_phone: phone(v.pphone) || null, pickup: v.pickup.trim(), dropoff: v.dropoff.trim(),
        pickup_lat: geo?.lat ?? null, pickup_lng: geo?.lng ?? null, at_time: v.time, weekdays: days, starts_on: v.starts, ends_on: v.ends || null, driver_notes: v.dnotes || null,
        cabs: Array.from({ length: n }, (_, i) => ({ label: n > 1 ? `Cab ${i + 1}` : null, pax: Number(v.pax) || 1, bags: 0, price_pence: p, driver_pay_pence: Math.round(p * pay / 100) })) };
      if (edit) must(await sb.from("regular_bookings").update({ ...row, made_until: null }).eq("id", edit.id).eq("company_id", S.co.id));
      else must(await sb.from("regular_bookings").insert({ ...row, created_by: S.user.id }));
      const made = must(await sb.rpc("make_regular_jobs", { p_company: S.co.id }));
      toast(`Saved${made ? `: ${made} job${made === 1 ? "" : "s"} added` : ""}`); again(); renderView();
    } catch (e) { $("#m", d).textContent = e.message; }
  };
}

// ---------- MAP ----------
let leaflet = null;
function loadLeaflet() {
  if (leaflet) return leaflet;
  leaflet = new Promise((ok, bad) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css"; document.head.append(css);
    const js = document.createElement("script"); js.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"; js.onload = () => ok(globalThis.L); js.onerror = () => { leaflet = null; bad(new Error("The map couldn't load. Check the internet connection.")); };
    document.head.append(js);
  });
  return leaflet;
}

async function viewMap(main) {
  const start = new Date(`${S.day}T00:00:00`), end = new Date(start.getTime() + 86400000);
  const [drivers, jobs, busy] = await Promise.all([
    T(sb.from("drivers").select("id,name,model,plate,status,live_lat,live_lng,live_at,lat,lng,area,active")).eq("active", true).then(must),
    T(sb.from("bookings").select("id,ref,pickup,dropoff,pickup_at,pickup_lat,pickup_lng,alias,booking_cabs(status,driver_id)")).gte("pickup_at", start.toISOString()).lt("pickup_at", end.toISOString()).neq("status", "cancelled").not("pickup_lat", "is", null).then(must),
    T(sb.from("booking_cabs").select("driver_id")).eq("status", "allocated").not("driver_id", "is", null).then(must),
  ]);
  // Drivers send their GPS from the driver app while they're ON (green: on a job, blue: free). A pin goes after
  // 15 minutes with no update (2 hours for a driver on a job, as before).
  const onJob = new Set(busy.map((c) => c.driver_id));
  const fresh = (d) => d.live_at && d.live_lat != null && Date.now() - Date.parse(d.live_at) < (onJob.has(d.id) ? 2 * 3600000 : 15 * 60000);
  const live = drivers.filter(fresh), home = drivers.filter((d) => !fresh(d) && d.lat != null);
  main.innerHTML = `<div class="daybar"><h1 style="margin:0 12px 0 0">Map</h1><span class="note">${live.length} driver${live.length === 1 ? "" : "s"} sharing location (<span style="color:#1f8a4c">●</span> on a job, <span style="color:#2563eb">●</span> ON and free) · ${jobs.length} pickup${jobs.length === 1 ? "" : "s"} on ${day(start.toISOString())}</span>
    <label class="note" style="margin-left:auto"><input type="checkbox" id="home" ${S.mapHome ? "checked" : ""}> Show other drivers' home areas</label></div>
    <div id="map" class="panel" style="height:calc(100vh - 170px);min-height:420px;padding:0;overflow:hidden"></div>
    <p class="note">Drivers with the driver app share their location while they're ON and the app is open on their phone (it pauses while the phone is locked). Pickups show for the day picked on Jobs. Map data © OpenStreetMap contributors.</p>`;
  $("#home").onchange = (e) => { S.mapHome = e.target.checked; renderView(); };
  try {
    const L = await loadLeaflet();
    const map = L.map("map").setView([51.507, -0.128], 11);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
    const pts = [];
    const dot = (colour) => L.divIcon({ className: "", html: `<span style="display:block;width:16px;height:16px;border-radius:50%;background:${colour};border:2px solid #fff;box-shadow:0 0 0 1px #0006"></span>`, iconSize: [16, 16] });
    for (const d of live) { pts.push([d.live_lat, d.live_lng]); L.marker([d.live_lat, d.live_lng], { icon: dot(onJob.has(d.id) ? "#1f8a4c" : "#2563eb") }).addTo(map).bindPopup(`<b>${esc(d.name)}</b> ${onJob.has(d.id) ? "(on a job)" : "(ON, free)"}<br>${esc(MODELS[d.model] ?? "")}${d.plate ? ` · ${esc(d.plate)}` : ""}<br>Seen ${hhmm(d.live_at)}`); }
    if (S.mapHome) for (const d of home) L.marker([d.lat, d.lng], { icon: dot("#8a8a8a") }).addTo(map).bindPopup(`<b>${esc(d.name)}</b> (home area)<br>${esc(d.area ?? "")}<br>${esc(d.status)}`);
    for (const j of jobs) {
      const open = j.booking_cabs.some((c) => ["open", "offered"].includes(c.status));
      pts.push([j.pickup_lat, j.pickup_lng]);
      L.marker([j.pickup_lat, j.pickup_lng], { icon: dot(open ? "#c8381e" : "#1b1b1b") }).addTo(map).bindPopup(`<b>${hhmm(j.pickup_at)} ${esc(j.ref)}</b> ${open ? "(needs a driver)" : ""}<br>${esc(j.alias)}<br>${esc(j.pickup)} → ${esc(j.dropoff)}`);
    }
    if (pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 13 });
  } catch (e) { $("#map").innerHTML = `<p class="err" style="padding:16px">${esc(e.message)}</p>`; }
}

// ---------- REPORTS ----------
async function viewReports(main) {
  const now = new Date();
  S.rFrom ??= toLocalInput(new Date(now.getFullYear(), now.getMonth(), 1).toISOString()).slice(0, 10);
  S.rTo ??= toLocalInput(now.toISOString()).slice(0, 10);
  const from = new Date(`${S.rFrom}T00:00:00`), to = new Date(new Date(`${S.rTo}T00:00:00`).getTime() + 86400000);
  const rows = must(await T(sb.from("booking_cabs").select("status,outcome,price_pence,driver_pay_pence,driver_id,bookings!inner(id,pickup_at,status,account_id,accounts(alias))"))
    .gte("bookings.pickup_at", from.toISOString()).lt("bookings.pickup_at", to.toISOString()).limit(10000));
  const done = rows.filter((r) => r.status === "done"), sum = (a, k) => a.reduce((n, r) => n + Number(r[k]), 0);
  const revenue = sum(done, "price_pence"), pay = sum(done, "driver_pay_pence");
  const jobs = new Set(rows.map((r) => r.bookings.id)).size, cancelled = new Set(rows.filter((r) => r.bookings.status === "cancelled").map((r) => r.bookings.id)).size;
  const group = (key, name) => Object.values(done.reduce((m, r) => { const k = key(r); (m[k] ??= { name: name(r), cabs: 0, rev: 0, pay: 0 }); m[k].cabs++; m[k].rev += Number(r.price_pence); m[k].pay += Number(r.driver_pay_pence); return m; }, {})).sort((a, b) => b.rev - a.rev);
  const byClient = group((r) => r.bookings.account_id ?? "-", (r) => r.bookings.accounts?.alias ?? "Private");
  const byDriver = group((r) => r.driver_id ?? "-", (r) => S.drivers.find((d) => d.id === r.driver_id)?.name ?? "No driver");
  const byDay = Object.entries(done.reduce((m, r) => { const k = toLocalInput(r.bookings.pickup_at).slice(0, 10); m[k] = (m[k] ?? 0) + Number(r.price_pence); return m; }, {})).sort();
  const peak = Math.max(1, ...byDay.map(([, v]) => v));
  const table = (title, list, who) => `<div class="panel"><h2>${title}</h2><div class="scroll"><table><thead><tr><th>${who}</th><th class="n">Cabs</th><th class="n">Takings</th><th class="n">Driver pay</th><th class="n">Kept</th></tr></thead><tbody>
    ${list.map((x) => `<tr><td>${esc(x.name)}</td><td class="n">${x.cabs}</td><td class="n">${money(x.rev)}</td><td class="n">${money(x.pay)}</td><td class="n">${money(x.rev - x.pay)}</td></tr>`).join("") || `<tr><td colspan="5" class="note">Nothing finished in these dates.</td></tr>`}</tbody></table></div></div>`;
  main.innerHTML = `<div class="daybar"><h1 style="margin:0 12px 0 0">Reports</h1><label class="note">From <input type="date" id="rf" value="${S.rFrom}"></label><label class="note">To <input type="date" id="rt" value="${S.rTo}"></label>
      <button class="btn alt sm" id="csvout">Download CSV</button></div>
    <div class="kpis"><div class="kpi"><span class="note">Takings (finished)</span><b>${money(revenue)}</b></div><div class="kpi"><span class="note">Driver pay</span><b>${money(pay)}</b></div>
      <div class="kpi"><span class="note">Kept by the firm</span><b>${money(revenue - pay)}</b></div><div class="kpi"><span class="note">Jobs / cabs finished</span><b>${jobs} / ${done.length}</b></div>
      <div class="kpi hot"><span class="note">Cancelled jobs / no-shows</span><b>${cancelled} / ${done.filter((r) => r.outcome === "no_show").length}</b></div></div>
    <div class="panel"><h2>Takings by day</h2><div class="bars">${byDay.map(([k, v]) => `<div title="${dateOnly(k)}: ${money(v)}"><i style="height:${Math.round(100 * v / peak)}%"></i><span>${k.slice(8)}</span></div>`).join("") || `<p class="note">Nothing finished in these dates.</p>`}</div></div>
    <div class="grid2">${table("By client", byClient, "Client")}${table("By driver", byDriver, "Driver")}</div>`;
  $("#rf").onchange = (e) => { S.rFrom = e.target.value; renderView(); };
  $("#rt").onchange = (e) => { S.rTo = e.target.value; renderView(); };
  $("#csvout").onclick = () => {
    const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const csv = ["Date,Client,Driver,Status,Outcome,Price,Driver pay", ...rows.map((r) => [toLocalInput(r.bookings.pickup_at).slice(0, 10), r.bookings.accounts?.alias ?? "Private", S.drivers.find((d) => d.id === r.driver_id)?.name ?? "", r.status, r.outcome ?? "", (r.price_pence / 100).toFixed(2), (r.driver_pay_pence / 100).toFixed(2)].map(q).join(","))].join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `taxidesk-${S.rFrom}-to-${S.rTo}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
}

// ---------- ENQUIRIES ----------
async function viewEnquiries(main) {
  const status = S.enqFilter ?? "open", order = orderOf("enquiries", "new");
  let q = T(sb.from("enquiries").select("*,accounts(alias,kind)")).order(order === "new" ? "created_at" : "pickup_at", { ascending: order !== "new" }).limit(300);
  q = status === "open" ? q.in("status", ["new", "quoted"]) : status === "all" ? q : q.eq("status", status);
  const list = must(await q);
  const e = list.find((x) => x.id === S.enq) ?? list[0];
  S.enq = e?.id ?? null;
  main.innerHTML = `<div class="daybar"><h1 style="margin:0 12px 0 0">Enquiries</h1>
      <select id="flt" class="pill">${[["open", "Waiting (new + quoted)"], ["new", "New"], ["quoted", "Quoted"], ["accepted", "Booked"], ["declined", "Declined"], ["cancelled", "Cancelled"], ["all", "All"]].map(([k, n]) => `<option value="${k}" ${k === status ? "selected" : ""}>${n}</option>`).join("")}</select>
      ${orderPick("enquiries", order)}
      ${can("owner", "dispatcher") ? `<button class="btn brick" id="new" style="margin-left:auto">New enquiry</button>` : ""}
      <a class="btn alt sm" href="book.html?c=${esc(S.co.slug)}" target="_blank" rel="noopener">Open your booking form</a>
      <a class="btn alt sm" href="poster.html?c=${encodeURIComponent(S.co.slug)}&firm=${encodeURIComponent(S.co.name)}" target="_blank" rel="noopener" title="A4 poster for a taxi rank with a QR code to your booking form">Rank poster</a></div>
    ${list.length ? `<div class="grid2"><div class="panel">${list.map((x) => `<button class="enq ${x.id === S.enq ? "on" : ""}" data-e="${x.id}">
        <b>${esc(x.ref)}</b> <span class="pill ${x.status === "new" ? "need" : x.status === "accepted" ? "ok" : ""}">${x.status}</span>${x.is_test ? ` <span class="pill test">TEST</span>` : ""}${x.demo_paid_at ? ` <span class="pill ok">Card authorised (demo)</span>` : ""} <span class="r">${x.customer_id ? "own link" : esc(x.source)}</span>
        <div><b>${esc(x.accounts?.alias ?? x.contact_name ?? "")}</b> · ${when(x.pickup_at)}${x.cabs_needed > 1 ? ` · <b>${x.cabs_needed} cabs</b>` : ""}${x.vehicle_type ? ` · ${esc(describeWants(x.vehicle_type, []))}` : ""}</div>
        <div class="r">${esc(routeText(x.pickup, x.vias, x.dropoff))}</div>${order === "new" ? `<div class="r came">Came in ${esc(cameIn(x.created_at))}</div>` : ""}</button>`).join("")}</div><div class="panel" id="ed"></div></div>`
      : `<div class="panel empty">Nothing here. Share your booking form link with customers, or add a phone enquiry.</div>`}`;
  $("#flt").onchange = (ev) => { S.enqFilter = ev.target.value; S.enq = null; renderView(); };
  wireOrder();
  $("#new")?.addEventListener("click", () => enquiryDialog());
  $$("[data-e]").forEach((b) => (b.onclick = () => { S.enq = b.dataset.e; renderView(); }));
  if (!e) return;
  const edit = can("owner", "dispatcher") && ["new", "quoted"].includes(e.status);
  const byEmail = e.source === "email" && !!e.contact_email;   // came in by email (047): the price goes back by email
  $("#ed").innerHTML = `<h2>${esc(e.ref)} · ${esc(e.accounts?.alias ?? e.contact_name ?? "")}</h2>
    <div class="sum"><span>When</span><b>${when(e.pickup_at)}</b>${e.return_at ? `<span>Return</span><b>${when(e.return_at)}</b>` : ""}
      <span>From</span><b>${esc(e.pickup)}</b>${(e.vias ?? []).map((v, i) => `<span>Stop ${i + 1}</span><b>${esc(v)}</b>`).join("")}<span>To</span><b>${esc(e.dropoff)}</b>
      <span>People / bags</span><b>${e.pax} / ${e.bags}</b><span>Cabs</span><b>${e.cabs_needed}</b>${describeWants(e.vehicle_type, e.wants) ? `<span>Asked for</span><b>${esc(describeWants(e.vehicle_type, e.wants))}</b>` : ""}${e.flight ? `<span>Flight</span><b>${esc(e.flight)}</b>` : ""}
      ${e.customer_id ? `<span>Customer</span><b>Saved customer, booked on their own link</b>` : ""}${e.contact_phone ? `<span>WhatsApp</span><b>+${esc(e.contact_phone)}${can("owner", "dispatcher") ? ` · <a href="#" id="echat">See messages</a>` : ""}</b>` : ""}${e.contact_email ? `<span>Email</span><b>${esc(e.contact_email)}${can("owner", "dispatcher") && !e.is_test ? ` · <a href="#" id="emailthem">Email them</a>` : ""}</b>` : ""}
      ${e.quote_pence ? `<span>Quote</span><b>${money(e.quote_pence)}${e.quoted_at ? ` (sent ${when(e.quoted_at)})` : ""}</b>` : ""}</div>
    ${e.flight || e.flight_info ? `<div class="msg" id="efstat"></div>` : ""}
    ${e.notes ? `<div class="msg">${esc(e.notes)}</div>` : ""}
    ${e.contact_phone && !e.is_test && can("owner", "dispatcher") ? `<div id="etalk"></div>` : ""}
    ${byEmail && !e.is_test && can("owner", "dispatcher") ? `<div id="etalkmail"></div>` : ""}
    ${edit ? `<form id="qf" class="stack" style="margin-top:12px"><div class="rowx"><label class="f">Price for the whole trip £<input name="price" inputmode="decimal" required value="${e.quote_pence ? (e.quote_pence / 100).toFixed(2) : ""}"></label>
        <label class="f">Note with the price<input name="note" value="${esc(e.quote_note ?? "")}" placeholder="e.g. includes 30 min wait"></label></div>
      <div class="rowx" style="align-items:center"><button type="button" class="btn alt sm" id="fare">Suggest a price from your tariff</button><span class="note" id="farewhy"></span></div>
      <div class="acts" style="justify-content:flex-start"><button class="btn brick" name="go" value="send">${byEmail ? "Send quote by email" : "Send quote on WhatsApp"}</button><button class="btn" name="go" value="book">Customer said yes: book it</button>
      <button class="btn alt" name="go" value="decline" formnovalidate>Mark declined</button></div><p class="note">${byEmail ? `The price is emailed to ${esc(e.contact_email)} from your firm, with a link to their own page. If they tap Book it there, the job is created automatically. If they reply by email instead, the AI reads it.`
        : `Quotes go out on your WhatsApp line with "Book it" and "No thanks" buttons. If they tap Book it, the job is created automatically.`}</p></form>` : ""}
    ${e.booking_id ? `<p><a href="#jobs" id="tojob">Open the job</a></p>` : ""}
    <div id="ebids"></div>
    ${can("owner", "dispatcher") && ["new", "quoted"].includes(e.status) ? `<div id="edrv" class="drvfit"><h3 class="s">Drivers for this trip</h3><p class="note">Checking drivers and their other jobs…</p></div>` : ""}`;
  S.enqRow = e;
  if ($("#efstat")) showFlight($("#efstat"), "enquiry", e.id, e.pickup_at);
  if (!S.appKeys) S.appKeys = new Map((await T(sb.from("driver_app_keys").select("driver_id")).then((r) => r.data ?? [])).map((k) => [k.driver_id, k]));
  await enquiryBids(e, $("#ebids")).catch(() => {});
  if ($("#edrv")) enquiryDrivers(e, $("#edrv")).catch((err) => {
    const b = $("#edrv"); if (!b) return;
    if (/enquiry_drivers/.test(err.message)) b.remove();   // database not updated yet (migration 015): leave the page as it was
    else b.innerHTML = `<h3 class="s">Drivers for this trip</h3><p class="err">${esc(err.message)}</p>`;
  });
  if ($("#etalk")) chatBox($("#etalk"), S.co.id, e.contact_phone, e.contact_name ?? "", { limit: 30, small: true, title: "Message the customer" });
  $("#echat")?.addEventListener("click", (ev) => { ev.preventDefault(); showConversation(S.co.id, e.contact_phone, e.contact_name ?? ""); });
  if ($("#etalkmail")) emailBox($("#etalkmail"), S.co.id, e.contact_email, { small: true, title: "Email the customer" });
  $("#emailthem")?.addEventListener("click", (ev) => { ev.preventDefault(); showEmailConversation(S.co.id, e.contact_email); });
  $("#tojob")?.addEventListener("click", () => { S.booking = e.booking_id; S.day = toLocalInput(e.pickup_at).slice(0, 10); });
  $("#fare")?.addEventListener("click", async () => {
    const one = await suggestFare(S.co.settings?.tariff, e.pickup, e.dropoff, e.pickup_at, S.accounts.find((x) => x.id === e.account_id), e.vias);
    if (one.error) { $("#farewhy").textContent = one.error; return; }
    const legs = e.return_at ? 2 : 1, total = one.pence * e.cabs_needed * legs;
    $("#qf").price.value = (total / 100).toFixed(2);
    $("#farewhy").textContent = `${money(one.pence)} a cab (${one.how})${e.cabs_needed > 1 ? ` × ${e.cabs_needed} cabs` : ""}${legs > 1 ? " × 2 for the return" : ""}. Change it if you like.`;
  });
  $("#qf")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const v = form(ev.target), go = ev.submitter?.value, p = pence(v.price);
    try {
      if (go === "decline") { must(await sb.from("enquiries").update({ status: "declined", answered_at: new Date().toISOString() }).eq("id", e.id).eq("company_id", S.co.id)); if (S.bidsReady) dispatch("bids_off", { enquiry_id: e.id }).catch(() => {}); }
      else if (!p) throw new Error("Enter the price");
      else if (go === "send") { const r = await dispatch("send_quote", { enquiry_id: e.id, quote_pence: p, note: v.note }); toast(r.note ?? (r.sent ? "Quote sent on WhatsApp" : "Price saved"), r.sent === false && byEmail); }
      else {
        if (!(await creditOk(e.account_id, p))) return;
        must(await sb.from("enquiries").update({ quote_pence: p, quote_note: v.note || null }).eq("id", e.id).eq("company_id", S.co.id));
        const bid = must(await sb.rpc("book_enquiry", { p_enquiry: e.id }));
        const geo = await geocode(e.pickup); if (geo) await sb.from("bookings").update({ pickup_lat: geo.lat, pickup_lng: geo.lng }).eq("id", bid).eq("company_id", S.co.id);
        const got = must(await T(sb.from("booking_cabs").select("id")).eq("booking_id", bid).eq("status", "allocated"));
        for (const c of got) await dispatch("notify_allocated", { cab_id: c.id }).catch(() => {});   // buzz the picked drivers, tell the customer
        toast(got.length ? `Booked. ${got.length} cab${got.length === 1 ? "" : "s"} went to the drivers you picked.` : "Booked. Now allocate the drivers."); await autoOfferJob(bid); S.booking = bid; S.day = toLocalInput(e.pickup_at).slice(0, 10); S.view = "jobs"; return renderShell();
      }
      renderView();
    } catch (err) { toast(err.message, true); }
  });
}

function enquiryDialog() {
  const d = dialog(`<form method="dialog" id="ef"><h2>New enquiry</h2><div class="row2">
    <label class="f">Client account<select name="account"><option value="">Private / new customer</option>${S.accounts.map((a) => `<option value="${a.id}">${esc(a.alias)}</option>`).join("")}</select></label>
    <label class="f">Name<input name="name"></label><label class="f">Mobile (for the WhatsApp quote)<input name="phone" inputmode="tel"></label>
    <label class="f">Email<input name="email" type="email"></label>
    <label class="f">Pick up<input name="pickup" required></label><label class="f">Drop off<input name="dropoff" required></label>
    <label class="f">Date and time<input name="at" type="datetime-local" required></label><label class="f">Return (optional)<input name="ret" type="datetime-local"></label>
    <label class="f">People<input name="pax" type="number" min="1" value="1"></label><label class="f">Bags<input name="bags" type="number" min="0" value="0"></label>
    <label class="f">Cabs needed<input name="cabs_needed" type="number" min="1" max="40" value="1"></label><label class="f">Flight<input name="flight"></label>${vehicleFields()}</div>
    <label class="f">Notes<textarea name="notes" rows="2"></textarea></label><p class="err" id="m"></p>
    <div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">Add enquiry</button></div></form>`);
  wireVehicleFields($("#ef", d));
  $("#ef", d).pickup.closest("label").insertAdjacentHTML("afterend", viaFields());
  wireVias($("#ef", d));
  $("#ef", d).onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault();
    const v = form(ev.target), a = S.accounts.find((x) => x.id === v.account);
    try {
      const r = must(await sb.from("enquiries").insert({ company_id: S.co.id, account_id: v.account || null, source: "phone", contact_name: v.name || null, contact_phone: phone(v.phone) || null,
        contact_email: v.email || null, pickup: v.pickup, dropoff: v.dropoff, pickup_at: fromLocalInput(v.at), return_at: fromLocalInput(v.ret), pax: Number(v.pax) || 1, bags: Number(v.bags) || 0,
        cabs_needed: Number(v.cabs_needed) || 1, flight: v.flight || null, notes: v.notes || null, profile_id: a?.profile_id ?? null, created_by: S.user.id,
        vehicle_type: v.vehicle_type || null, wants: wantsOf(ev.target), ...(viasOf(ev.target).length ? { vias: viasOf(ev.target) } : {}) }).select("id").single());
      S.enq = r.id; S.enqFilter = "open"; d.close(); renderView();
    } catch (e) { $("#m", d).textContent = e.message; }
  };
}

// ---------- CLIENTS ----------
async function viewClients(main) {
  const a = S.accounts.find((x) => x.id === S.acct) ?? S.accounts[0];
  S.acct = a?.id ?? null;
  const edit = can("owner", "dispatcher");
  main.innerHTML = `<div class="daybar"><h1 style="margin:0 12px 0 0">Clients</h1>${edit ? `<button class="btn brick" id="new" style="margin-left:auto">New client</button>` : ""}</div>
    ${S.accounts.length ? `<div class="grid2"><div class="panel">${S.accounts.map((x) => `<button class="enq ${x.id === S.acct ? "on" : ""}" data-a="${x.id}"><b>${esc(x.alias)}</b> <span class="pill ${x.kind === "VIP" ? "vip" : ""}">${x.kind}</span>
      <div class="r">${esc(S.profiles.find((p) => p.id === x.profile_id)?.name ?? "No profile")}${x.terms_days ? ` · ${x.terms_days}-day terms` : ""}</div></button>`).join("")}</div><div class="panel" id="ad"></div></div>`
      : `<div class="panel empty">No clients yet.</div>`}`;
  $("#new")?.addEventListener("click", () => clientDialog());
  $$("[data-a]").forEach((b) => (b.onclick = () => { S.acct = b.dataset.a; renderView(); }));
  if (!a) return;
  const [priv, trips, logins] = await Promise.all([
    edit ? sb.from("account_private").select("*").eq("account_id", a.id).maybeSingle().then(must) : null,
    T(sb.from("bookings").select("id,ref,pickup_at,pickup,dropoff,status,booking_cabs(price_pence,status)")).eq("account_id", a.id).order("pickup_at", { ascending: false }).limit(30).then(must),
    can("owner") ? T(sb.from("invites").select("email,accepted_at")).eq("account_id", a.id).then(must) : [],
  ]);
  const name = (ids) => ids.map((id) => S.drivers.find((d) => d.id === id)?.name).filter(Boolean).map(esc).join(", ") || "none";
  $("#ad").innerHTML = `<h2>${esc(a.alias)}</h2>
    ${priv ? `<div class="sum">${priv.real_name ? `<span>Who they are</span><b>${esc(priv.real_name)}</b>` : ""}${priv.contact_name ? `<span>Contact</span><b>${esc(priv.contact_name)}${priv.contact_phone ? `, ${esc(priv.contact_phone)}` : ""}</b>` : ""}</div>
      ${priv.about ? `<div class="msg">${esc(priv.about)}</div>` : ""}${priv.notes ? `<div class="msg"><b>Notes:</b> ${esc(priv.notes)}</div>` : ""}` : ""}
    <div class="sum"><span>Profile</span><b>${esc(S.profiles.find((p) => p.id === a.profile_id)?.name ?? "None")}</b><span>Terms</span><b>${a.terms_days ? `${a.terms_days} days` : "Pays on the day"}</b>
      <span>Credit limit</span><b>${a.credit_limit_pence ? money(a.credit_limit_pence) : "none"}</b>${a.billing_email ? `<span>Invoices to</span><b>${esc(a.billing_email)}</b>` : ""}
      <span>Favourite drivers</span><b>${name(a.fav)}</b><span>Never send</span><b>${name(a.block)}</b></div>
    ${edit ? `<div class="acts" style="justify-content:flex-start"><button class="btn" id="edit">Edit client</button></div>` : ""}
    ${can("owner") ? `<h3 class="s">Customer logins (they see this client's trips, quotes and invoices)</h3>
      ${logins.map((l) => `<div class="note">${esc(l.email)} · ${l.accepted_at ? "active" : "invited"}</div>`).join("") || `<p class="note">None yet.</p>`}
      <form id="inv" class="rowx"><label class="f">Email<input name="email" type="email" required></label><button class="btn alt sm">Invite</button></form>` : ""}
    <h3 class="s">Recent trips</h3>${trips.map((t) => `<div class="trip"><div><b>${esc(t.ref)}</b> ${when(t.pickup_at)}<div class="r">${esc(t.pickup)} → ${esc(t.dropoff)}</div></div><div>${money(t.booking_cabs.reduce((n, c) => n + c.price_pence, 0))}<div class="r">${t.status}</div></div></div>`).join("") || `<p class="note">No trips yet.</p>`}`;
  $("#edit")?.addEventListener("click", () => clientDialog(a, priv));
  $("#inv")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try { must(await sb.from("invites").insert({ company_id: S.co.id, email: form(ev.target).email.trim().toLowerCase(), role: "customer", account_id: a.id, invited_by: S.user.id }));
      toast("Invited. Ask them to create an account with that email on this site."); renderView(); } catch (e) { toast(e.message, true); }
  });
}

function clientDialog(a = null, priv = null) {
  const opts = (sel) => S.drivers.map((d) => `<option value="${d.id}" ${(sel ?? []).includes(d.id) ? "selected" : ""}>${esc(d.name)}${d.ref ? ` (${esc(d.ref)})` : ""}</option>`).join("");
  const d = dialog(`<form method="dialog" id="cf"><h2>${a ? `Edit ${esc(a.alias)}` : "New client"}</h2><div class="row2">
    <label class="f">Name drivers and screens see<input name="alias" required value="${esc(a?.alias ?? "")}" placeholder="e.g. Falcon"></label>
    <label class="f">Type<select name="kind">${["Account", "VIP", "Private"].map((k) => `<option ${a?.kind === k ? "selected" : ""}>${k}</option>`).join("")}</select></label>
    <label class="f">Driver profile<select name="profile"><option value="">None</option>${S.profiles.map((p) => `<option value="${p.id}" ${p.id === a?.profile_id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
    <label class="f">Payment terms (days, 0 = pays on the day)<input name="terms" type="number" min="0" max="120" value="${a?.terms_days ?? 30}"></label>
    <label class="f">Credit limit £<input name="limit" inputmode="decimal" value="${a ? (a.credit_limit_pence / 100).toFixed(0) : ""}"></label>
    <label class="f">Invoice email<input name="billing" type="email" value="${esc(a?.billing_email ?? "")}"></label>
    <label class="f">WhatsApp for quotes<input name="phone" inputmode="tel" value="${a?.phone ? "+" + esc(a.phone) : ""}"></label></div>
    <h3 class="s">Private (only owners and dispatchers see this)</h3><div class="row2">
    <label class="f">Who they really are<input name="real" value="${esc(priv?.real_name ?? "")}"></label>
    <label class="f">Contact name<input name="cname" value="${esc(priv?.contact_name ?? "")}"></label>
    <label class="f">Contact phone<input name="cphone" value="${esc(priv?.contact_phone ?? "")}"></label>
    <label class="f">Regular places (comma separated)<input name="places" value="${esc((priv?.places ?? []).join(", "))}"></label></div>
    <label class="f">About<textarea name="about" rows="2">${esc(priv?.about ?? "")}</textarea></label>
    <label class="f">Notes<textarea name="notes" rows="2">${esc(priv?.notes ?? "")}</textarea></label>
    ${!a || "fixed_prices" in a ? `<label class="f">This client's fixed prices, one per line: place or zone | place or zone | £ (used first by "Suggest a price")<textarea name="fixed" rows="2" placeholder="Heathrow | Central | 85">${esc(fixedToText(a?.fixed_prices))}</textarea></label>` : ""}
    <h3 class="s">Extra driver rules for this client (on top of the profile)</h3><div id="pr">${critEditor(a?.prefs ?? {})}</div>
    <div class="row2"><label class="f">Favourite drivers (score higher)<select name="fav" multiple size="6">${opts(a?.fav)}</select></label>
    <label class="f">Never send these drivers<select name="block" multiple size="6">${opts(a?.block)}</select></label></div>
    <p class="err" id="m"></p><div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">Save</button></div></form>`);
  bindChips(d);
  $("#cf", d).onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault();
    const f = ev.target, v = form(f), sel = (n) => [...f[n].selectedOptions].map((o) => o.value);
    const row = { company_id: S.co.id, alias: v.alias.trim(), kind: v.kind, profile_id: v.profile || null, terms_days: Number(v.terms) || 0, credit_limit_pence: pence(v.limit),
      billing_email: v.billing || null, phone: phone(v.phone) || null, prefs: readCrit($("#pr", d)), fav: sel("fav"), block: sel("block") };
    if (f.fixed && ((a && "fixed_prices" in a) || v.fixed.trim())) row.fixed_prices = fixedFromText(v.fixed, pence);   // only sent once the database has the column
    try {
      const saved = a ? must(await sb.from("accounts").update(row).eq("id", a.id).eq("company_id", S.co.id).select().single()) : must(await sb.from("accounts").insert(row).select().single());
      must(await sb.from("account_private").upsert({ account_id: saved.id, company_id: S.co.id, real_name: v.real || null, contact_name: v.cname || null, contact_phone: v.cphone || null,
        about: v.about || null, notes: v.notes || null, places: v.places.split(",").map((s) => s.trim()).filter(Boolean) }));
      await loadRef(); S.acct = saved.id; d.close(); renderView();
    } catch (e) { $("#m", d).textContent = e.message; }
  };
}

// ---------- MONEY OWED ----------
async function viewMoney(main) {
  const rows = must(await T(sb.from("account_balances").select("*")).order("owed_pence", { ascending: false }));
  const sum = (k) => rows.reduce((n, r) => n + Number(r[k]), 0);
  const a = rows.find((r) => r.account_id === S.acct) ?? rows.find((r) => r.owed_pence > 0 || r.unbilled_pence > 0) ?? rows[0];
  S.acct = a?.account_id ?? null;
  const pay = can("owner", "accounts");
  main.innerHTML = `<h1>Money owed</h1>
    <div class="kpis"><div class="kpi"><span class="note">Owed to you</span><b>${money(sum("owed_pence"))}</b></div>
      <div class="kpi hot"><span class="note">Overdue</span><b>${money(sum("overdue_1_30_pence") + sum("overdue_31_60_pence") + sum("overdue_60_plus_pence"))}</b></div>
      <div class="kpi"><span class="note">Not due yet</span><b>${money(sum("not_due_pence"))}</b></div>
      <div class="kpi"><span class="note">Finished, not invoiced</span><b>${money(sum("unbilled_pence"))}</b></div></div>
    <div class="bill"><div class="panel scroll"><table><thead><tr><th>Client</th><th class="n">Owed</th><th class="n">1-30 late</th><th class="n">31-60</th><th class="n">60+</th><th class="n">To invoice</th></tr></thead>
      <tbody>${rows.map((r) => `<tr data-b="${r.account_id}" class="${r.account_id === S.acct ? "sel" : ""}"><td><b>${esc(r.alias)}</b><div class="r">${r.terms_days ? `${r.terms_days}-day terms` : "on the day"}</div>
        ${r.credit_limit_pence > 0 ? `<div class="lim"><i class="${r.owed_pence > r.credit_limit_pence ? "over" : ""}" style="width:${Math.min(100, Math.round(100 * r.owed_pence / r.credit_limit_pence))}%"></i></div>` : ""}</td>
        <td class="n">${money(r.owed_pence)}</td><td class="n">${money(r.overdue_1_30_pence)}</td><td class="n">${money(r.overdue_31_60_pence)}</td><td class="n">${money(r.overdue_60_plus_pence)}</td><td class="n">${money(r.unbilled_pence)}</td></tr>`).join("")}</tbody></table></div>
    <div class="panel" id="ld"></div></div>`;
  $$("tr[data-b]").forEach((t) => (t.onclick = () => { S.acct = t.dataset.b; renderView(); }));
  if (!a) return;
  const [ledger, invoices] = await Promise.all([
    T(sb.from("account_ledger").select("*")).eq("account_id", a.account_id).order("on_date").then(must),
    T(sb.from("invoices").select("*")).eq("account_id", a.account_id).order("issued_on", { ascending: false }).limit(20).then(must),
  ]);
  let bal = 0;
  $("#ld").innerHTML = `<h2>${esc(a.alias)}</h2>
    ${pay ? `<div class="acts" style="justify-content:flex-start"><button class="btn" id="inv" ${a.unbilled_pence > 0 ? "" : "disabled"}>Invoice finished trips (${money(a.unbilled_pence)})</button></div>
    <form id="pf" class="payf"><label class="f">Payment £<input name="amt" inputmode="decimal" required></label><label class="f">How<select name="method"><option>Bank transfer</option><option>Card</option><option>Cash</option><option>Cheque</option></select></label>
      <label class="f">Reference<input name="ref"></label><button class="btn brick">Record payment</button></form>` : ""}
    <div class="scroll"><table><thead><tr><th>Date</th><th>What</th><th class="n">Charged</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead>
    <tbody>${ledger.map((l) => { bal += Number(l.debit_pence) - Number(l.credit_pence); return `<tr><td>${dateOnly(l.on_date)}</td><td>${esc(l.what)}${l.due_on ? `<div class="r">due ${dateOnly(l.due_on)}</div>` : ""}</td>
      <td class="n">${l.debit_pence ? money(l.debit_pence) : ""}</td><td class="n">${l.credit_pence ? money(l.credit_pence) : ""}</td><td class="n">${money(bal)}</td></tr>`; }).join("") || `<tr><td colspan="5" class="note">Nothing yet.</td></tr>`}</tbody></table></div>
    ${invoices.length ? `<h3 class="s">Invoices</h3>${invoices.map((i) => `<div class="trip"><div><b>${esc(i.number)}</b> ${dateOnly(i.issued_on)}<div class="r">due ${dateOnly(i.due_on)}${i.status === "void" ? " · void" : ""}</div></div><div>${money(i.total_pence)} <button class="btn alt sm" data-print="${i.id}">Print</button>${pay && i.status === "open" ? ` <button class="btn alt sm" data-mail="${i.id}" title="${i.emailed_at ? `Emailed ${esc(when(i.emailed_at))} to ${esc(i.emailed_to ?? "")}` : "Not emailed yet"}">${i.emailed_at ? "Email again" : "Email"}</button>` : ""}</div></div>`).join("")}` : ""}`;
  $("#inv")?.addEventListener("click", async () => { try { must(await sb.rpc("create_invoice", { p_account: a.account_id })); toast("Invoice created"); renderView(); } catch (e) { toast(e.message, true); } });
  $("#pf")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const v = form(ev.target);
    try { must(await sb.from("payments").insert({ company_id: S.co.id, account_id: a.account_id, amount_pence: pence(v.amt), method: v.method, reference: v.ref || null, created_by: S.user.id })); toast("Payment recorded"); renderView(); }
    catch (e) { toast(e.message, true); }
  });
  $$("[data-print]").forEach((b) => (b.onclick = () => printInvoice(b.dataset.print)));
  $$("[data-mail]").forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { const r = await dispatch("email_invoice", { invoice_id: b.dataset.mail }); toast(`Invoice emailed to ${r.to}`); renderView(); }
    catch (e) { toast(e.message, true); b.disabled = false; }
  }));
}

async function printInvoice(id) {
  const inv = must(await T(sb.from("invoices").select("*,accounts(alias,billing_email)")).eq("id", id).single());
  const lines = must(await T(sb.from("booking_cabs").select("n,label,price_pence,extras,outcome,bookings(ref,pickup_at,pickup,dropoff)")).eq("invoice_id", id));
  lines.sort((x, y) => (x.bookings.pickup_at < y.bookings.pickup_at ? -1 : 1));
  const w = window.open("", "_blank");
  if (!w) return toast("Allow pop-ups to print invoices", true);
  w.document.write(`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>${esc(inv.number)}</title><style>body{font:14px/1.45 system-ui,sans-serif;max-width:760px;margin:30px auto;padding:0 20px;color:#111}
    h1{font-size:26px;margin:0}table{width:100%;border-collapse:collapse;margin-top:18px}td,th{padding:6px;border-bottom:1px solid #ddd;text-align:left}td.n,th.n{text-align:right}tfoot td{font-weight:700;border-top:2px solid #111}</style></head><body>
    <h1>${esc(S.co.name)}</h1><p>Invoice <b>${esc(inv.number)}</b><br>Issued ${dateOnly(inv.issued_on)} · Due ${dateOnly(inv.due_on)}</p>
    <p>To: <b>${esc(inv.accounts.alias)}</b>${inv.accounts.billing_email ? `<br>${esc(inv.accounts.billing_email)}` : ""}</p>
    <table><thead><tr><th>Date</th><th>Job</th><th>Trip</th><th class="n">Amount</th></tr></thead><tbody>${lines.map((l) => `<tr><td>${dateOnly(l.bookings.pickup_at)}</td><td>${esc(l.bookings.ref)}${l.label ? ` · ${esc(l.label)}` : ""}</td><td>${esc(l.bookings.pickup)} → ${esc(l.bookings.dropoff)}${l.outcome === "cancel_fee" ? " (cancellation fee)" : l.outcome === "no_show" ? " (no-show)" : ""}${(l.extras ?? []).length ? `<br><small>Includes ${l.extras.map((x) => `${esc(EXTRAS[x.kind] ?? x.kind)}${x.note ? ` (${esc(x.note)})` : ""} ${money(x.pence)}`).join(", ")}</small>` : ""}</td><td class="n">${money(l.price_pence)}</td></tr>`).join("")}</tbody>
    <tfoot><tr><td colspan="3">Total</td><td class="n">${money(inv.total_pence)}</td></tr></tfoot></table>${inv.note ? `<p>${esc(inv.note)}</p>` : ""}<script>print()<\/script></body></html>`);
  w.document.close();
}

// ---------- DRIVERS ----------
async function viewDrivers(main) {
  const edit = can("owner", "dispatcher"), q = (S.dq ?? "").toLowerCase();
  S.appKeys = new Map((await T(sb.from("driver_app_keys").select("driver_id,created_at,last_seen_at")).then((r) => r.data ?? [])).map((k) => [k.driver_id, k]));
  const tc = await T(sb.from("taxicode_requests").select("id,code,status,created_at,answered_at,driver_id")).in("status", ["waiting", "yes"])
    .gte("created_at", new Date(Date.now() - 14 * 864e5).toISOString()).order("created_at", { ascending: false });
  const linked = await T(sb.from("taxicode_requests").select("code,driver_id")).eq("status", "yes");
  S.tcLinked = new Set((linked.data ?? []).map((r) => `${r.driver_id} ${r.code}`));
  // passenger ratings of drivers who joined by TaxiCode (069): from their cab sticker, numbers and comments only
  const pr = await sb.rpc("firm_taxicode_ratings", { p_company: S.co.id });
  S.paxRate = new Map((pr.error ? [] : pr.data ?? []).map((r) => [r.driver_id, r]));
  S.tcOn = !tc.error; S.tcWaiting = (tc.data ?? []).filter((r) => r.status === "waiting");
  // drivers who said Yes in the last 7 days: shown at the top so the office knows they're in and ready for jobs
  S.tcJoined = (tc.data ?? []).filter((r) => r.status === "yes" && r.driver_id && Date.parse(r.answered_at) > Date.now() - 7 * 864e5)
    .map((r) => ({ ...r, d: S.drivers.find((x) => x.id === r.driver_id) })).filter((r) => r.d);
  const list = S.drivers.filter((d) => !q || `${d.name} ${d.ref ?? ""} ${d.phone} ${d.area ?? ""} ${MODELS[d.model]}`.toLowerCase().includes(q));
  main.innerHTML = `<div class="daybar"><h1 style="margin:0 12px 0 0">Drivers <span class="r">${S.drivers.length}</span></h1>
      <input id="q" type="search" placeholder="Search name, badge, phone, area" value="${esc(S.dq ?? "")}" style="flex:1;max-width:360px">
      ${can("owner", "dispatcher", "accounts") ? `<button class="btn alt" id="stmt">Pay statements</button>` : ""}
      ${edit ? `<button class="btn alt" id="csv">Import from spreadsheet</button>${S.tcOn ? `<button class="btn alt" id="tcb">Add by TaxiCode${S.tcWaiting.length ? ` <span class="pill">${S.tcWaiting.length} waiting</span>` : ""}</button>` : ""}<button class="btn brick" id="new">Add driver</button>` : ""}</div>
    ${S.tcJoined?.length ? `<div class="panel" style="margin:0 0 8px;padding:10px 14px"><span class="pill ok">Just joined by TaxiCode</span>
      ${S.tcJoined.map((r) => `<b>${esc(r.d.name)}</b> <span class="r">(${esc(r.code)}, ${esc(when(r.answered_at))})</span>`).join(", ")}.
      <span class="r">Their details are filled in and they're ready to be offered jobs. Open a driver to check them or send their app link.</span></div>` : ""}
    <p class="note" style="margin:0 0 8px">Drivers can text <b>ON</b>, <b>BUSY</b> (on a break: no offers) or <b>OFF</b> to your WhatsApp line, and <b>STATUS</b> to check.
      Drivers with the <b>driver app</b> (open a driver, then App link) get job offers, their jobs and their rota on their phone, and can book their own time off.</p>
    <div class="panel scroll"><table><thead><tr><th>Driver</th><th>Cab</th><th>Badge</th><th class="n">Rating</th><th>Area</th><th>Checks and extras</th><th>Documents</th><th>Today</th></tr></thead><tbody>
    ${list.slice(0, 400).map((d) => `<tr data-d="${d.id}" style="cursor:${edit ? "pointer" : "default"}"><td><b>${esc(d.name)}</b>${d.is_test ? ` <span class="pill test" title="Demo mode test driver: never sent WhatsApp messages or real jobs">TEST</span>` : d.active ? "" : ` <span class="pill need">inactive</span>`}${S.appKeys.has(d.id) ? ` <span class="pill ok" title="Has the driver app">App</span>` : ""}${d.taxicode ? ` <span class="pill${S.tcJoined?.some((r) => r.driver_id === d.id) ? " ok" : ""}" title="Added with TaxiCode ${esc(d.taxicode)}">${S.tcJoined?.some((r) => r.driver_id === d.id) ? "New · " : ""}TaxiCode</span>` : ""}<div class="r">${esc(d.ref ?? "")} · +${esc(d.phone)}</div></td>
      <td>${esc(MODELS[d.model])}<div class="r">${esc(d.colour)}${d.plain ? "" : ", adverts"} · ${d.year}</div></td><td>${esc(d.badge)}<div class="r">${d.badge_years} yrs</div></td>
      <td class="n">${Number(d.rating).toFixed(2)}${S.paxRate?.get(d.id) ? `<div class="r" title="${esc(`Passengers rated this driver from their TaxiCode cab sticker${(S.paxRate.get(d.id).comments ?? []).map((c) => `\n${"★".repeat(c.stars)} “${c.comment}”`).join("")}`)}">⭐ ${Number(S.paxRate.get(d.id).stars).toFixed(1)} from ${S.paxRate.get(d.id).ratings} passenger${S.paxRate.get(d.id).ratings === 1 ? "" : "s"}</div>` : ""}</td><td>${esc(d.area ?? "")}</td>
      <td>${DRIVER_FLAGS.filter(([k]) => d[k]).map(([, n]) => n).concat(d.langs ?? []).map(esc).join(", ")}</td>
      <td>${(() => { const st = docState(d); return st.expired.length ? `<span class="pill need">Expired: ${esc(st.expired.join(", "))}</span>` : st.due.length ? `<span class="pill">Soon: ${esc(st.due.join(", "))}</span>` : DOCS.some(([k]) => d[k]) ? `<span class="pill ok">In date</span>` : `<span class="r">not recorded</span>`; })()}</td>
      <td>${edit ? `<select data-s="${d.id}" aria-label="Status of ${esc(d.name)}">${["available", "on a job", "off today"].map((s) => `<option ${d.status === s ? "selected" : ""}>${s}</option>`).join("")}</select>` : esc(d.status)}${d.busy ? `<div><span class="pill need" title="Tapped Busy in the driver app: still ON, but no job offers until they tap ON">Busy, on a break</span></div>` : ""}</td></tr>`).join("") || `<tr><td colspan="8" class="empty">No drivers yet. Add them one by one or import a spreadsheet.</td></tr>`}</tbody></table></div>`;
  $("#q").oninput = (e) => { S.dq = e.target.value; clearTimeout(S.dqt); S.dqt = setTimeout(() => { viewDrivers(main); $("#q").focus(); $("#q").setSelectionRange(S.dq.length, S.dq.length); }, 250); };
  $("#new")?.addEventListener("click", () => driverDialog());
  $("#tcb")?.addEventListener("click", () => taxicodeDialog());
  $("#csv")?.addEventListener("click", csvDialog);
  $("#stmt")?.addEventListener("click", () => statementDialog());
  $$("[data-s]").forEach((s) => { s.onclick = (e) => e.stopPropagation(); s.onchange = async () => { try { must(await sb.from("drivers").update({ status: s.value }).eq("id", s.dataset.s).eq("company_id", S.co.id)); S.drivers.find((d) => d.id === s.dataset.s).status = s.value; } catch (e) { toast(e.message, true); } }; });
  if (edit) $$("tr[data-d]").forEach((t) => (t.onclick = () => driverDialog(S.drivers.find((d) => d.id === t.dataset.d))));
}

const langList = (l) => (l ?? []).filter((n) => n !== "English").join(", ") || "none";
function driverDialog(d = null) {
  const ownLangs = !!d?.taxicode && S.tcLinked?.has(`${d.id} ${d.taxicode}`);   // joined with their TaxiCode: the driver sets their languages (080)
  const x = d ?? { model: "TX", seats: 6, bags: 4, year: new Date().getFullYear() - 3, colour: "Black", plain: true, card: true, dbs: true, badge: "All London", rating: 4.5, punctuality: 95, active: true, status: "available", fuel: "Electric (range extender)" };
  const dlg = dialog(`<form method="dialog" id="df"><h2>${d ? `Edit ${esc(d.name)}` : "Add driver"}</h2><div class="row2">
    <label class="f">Name<input name="name" required value="${esc(x.name ?? "")}"></label><label class="f">WhatsApp mobile<input name="phone" required inputmode="tel" value="${x.phone ? "+" + esc(x.phone) : ""}"></label>
    <label class="f">Badge or driver number<input name="ref" value="${esc(x.ref ?? "")}"></label><label class="f">Home area (add a postcode for distances)<input name="area" value="${esc(x.area ?? "")}"></label>
    <label class="f">Cab model<select name="model">${Object.entries(MODELS).map(([k, n]) => `<option value="${k}" ${x.model === k ? "selected" : ""}>${n}</option>`).join("")}</select></label>
    <label class="f">Year<input name="year" type="number" min="1990" max="2035" value="${x.year}"></label>
    <label class="f">Colour<select name="colour">${["Black", "Silver", "White", "Blue", "Burgundy"].map((c) => `<option ${x.colour === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
    <label class="f">Number plate (sent to customers)<input name="plate" maxlength="12" value="${esc(x.plate ?? "")}" style="text-transform:uppercase"></label>
    <label class="f">Fuel<select name="fuel">${["Electric (range extender)", "Electric", "Diesel", "Hybrid"].map((c) => `<option ${x.fuel === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
    <label class="f">Seats<input name="seats" type="number" min="1" max="8" value="${x.seats}"></label><label class="f">Bags<input name="bags" type="number" min="0" max="10" value="${x.bags}"></label>
    <label class="f">Badge<select name="badge">${["All London", "Suburban"].map((c) => `<option ${x.badge === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
    <label class="f">Years on badge<input name="badge_years" type="number" min="0" max="60" value="${x.badge_years ?? 0}"></label>
    <label class="f">Rating (0-5)<input name="rating" type="number" min="0" max="5" step="0.01" value="${x.rating}"></label><label class="f">On time %<input name="punctuality" type="number" min="0" max="100" value="${x.punctuality}"></label>
    <label class="f">Status<select name="status">${["available", "on a job", "off today"].map((s) => `<option ${x.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></label></div>
    ${ownLangs ? `<p class="note" style="margin:10px 0">Speaks <b>${esc(langWords(x.langs))}</b>. The driver sets this on their TaxiCode, in the driver app.</p>`
      : `<details class="excl"><summary>Languages besides English: <span id="langw">${esc(langList(x.langs))}</span></summary>${langBoxes(x.langs)}</details>`}
    ${docsOn() ? `<h3 class="s">Documents (expiry dates; a driver with anything expired isn't offered jobs)</h3>` : `<details class="excl"><summary>Documents (optional: checks are off in Settings, so these don't affect jobs)</summary>`}<div class="row2">
      ${DOCS.map(([k, n]) => `<label class="f">${n}<input type="date" name="${k}" value="${esc(x[k] ?? "")}"></label>`).join("")}</div>${docsOn() ? "" : "</details>"}
    <h3 class="s">Cab and checks</h3><div class="chips">${DRIVER_FLAGS.map(([k, n]) => `<label class="chip ${x[k] ? "on" : ""}"><input type="checkbox" class="hide" name="f_${k}" ${x[k] ? "checked" : ""}>${n}</label>`).join("")}
      <label class="chip ${x.active ? "on" : ""}"><input type="checkbox" class="hide" name="f_active" ${x.active ? "checked" : ""}>Active</label>
      ${bossOk() ? `<label class="chip ${x.sees_new_jobs ? "on" : ""}" title="For the boss who drives too: every new job shows in their driver app first, to keep, give to a driver or offer out"><input type="checkbox" class="hide" name="f_sees_new_jobs" ${x.sees_new_jobs ? "checked" : ""}>Sees new jobs first (boss)</label>` : ""}</div>
    <label class="f">Notes<textarea name="notes" rows="2">${esc(x.notes ?? "")}</textarea></label>
    <p class="err" id="m"></p><div class="dlgacts">${d && can("owner") ? `<button class="btn alt" value="del" formnovalidate style="margin-right:auto">Remove driver</button>` : ""}${d ? `<button type="button" class="btn alt" id="appb">App link</button><button type="button" class="btn alt" id="rotab">Rota and time away</button>` : ""}<button value="cancel" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">Save</button></div></form>`);
  bindChips(dlg);
  dlg.addEventListener("change", () => { const w = $("#langw", dlg); if (w) w.textContent = langList(langsTicked(dlg)); });
  $("#rotab", dlg)?.addEventListener("click", () => { dlg.close(); rotaDialog(d); });
  $("#appb", dlg)?.addEventListener("click", () => { dlg.close(); appLinkDialog(d); });
  $("#df", dlg).onsubmit = async (ev) => {
    const go = ev.submitter?.value;
    if (go === "cancel") return;
    ev.preventDefault();
    try {
      if (go === "del") {
        if (!confirm(`Remove ${d.name}? Past jobs keep their history but lose the driver's name.`)) return;
        must(await sb.from("drivers").delete().eq("id", d.id).eq("company_id", S.co.id));
      } else {
        const v = form(ev.target), geo = await geocode(v.area);
        const row = { company_id: S.co.id, name: v.name.trim(), phone: phone(v.phone), ref: v.ref || null, area: v.area || null, model: v.model, year: Number(v.year), colour: v.colour, plate: v.plate.trim().toUpperCase() || null, fuel: v.fuel,
          seats: Number(v.seats), bags: Number(v.bags), badge: v.badge, badge_years: Number(v.badge_years) || 0, rating: Number(v.rating), punctuality: Number(v.punctuality),
          ...(ownLangs ? {} : { langs: [...(x.langs ?? []).filter((n) => n === "English"), ...langsTicked(ev.target)] }), status: v.status, notes: v.notes || null, active: !!v.f_active,
          ...Object.fromEntries(DOCS.map(([k]) => [k, v[k] || null])),
          ...Object.fromEntries(DRIVER_FLAGS.map(([k]) => [k, !!v[`f_${k}`]])), ...(geo ? { lat: geo.lat, lng: geo.lng } : {}),
          ...(bossOk() ? { sees_new_jobs: !!v.f_sees_new_jobs } : {}) };
        if (row.phone.length < 10) throw new Error("Check the mobile number");
        must(d ? await sb.from("drivers").update(row).eq("id", d.id).eq("company_id", S.co.id) : await sb.from("drivers").insert(row));
      }
      await loadRef(); dlg.close(); renderView();
    } catch (e) { $("#m", dlg).textContent = /drivers_company_id_phone/.test(e.message) ? "Another driver already has that number." : e.message; }
  };
}

// TaxiCode: a driver gives the firm their 4-character code. The driver is asked to say yes (on their TaxiCode page,
// and on WhatsApp once the TaxiCode number is live); only then are their details copied into this firm's drivers.
function taxicodeDialog() {
  const added = () => S.tcJoined?.length ? `<h3 class="s">Said yes: in your drivers, ready for jobs</h3>${S.tcJoined.map((r) => `<div style="display:flex;gap:10px;align-items:center;padding:4px 0">
      <b style="letter-spacing:.12em;min-width:70px">${esc(r.code)}</b><span style="flex:1">${esc(r.d.name)} <span class="r">added ${esc(when(r.answered_at))}</span></span><span class="pill ok">Added ✅</span></div>`).join("")}` : "";
  const list = () => added() + (S.tcWaiting.length ? `<h3 class="s">Waiting for the driver to say yes</h3>${S.tcWaiting.map((r) => `<div class="row" style="display:flex;gap:10px;align-items:center;padding:4px 0">
      <b style="letter-spacing:.12em;min-width:70px">${esc(r.code)}</b><span class="r" style="flex:1">asked ${esc(when(r.created_at))}</span>
      <button type="button" class="btn alt" data-cx="${r.id}">Cancel</button></div>`).join("")}` : "");
  const d = dialog(`<form method="dialog" id="tf"><h2>Add a driver by TaxiCode</h2>
    <p class="note">Ask the driver for their TaxiCode: 4 letters and numbers, like K7PX. We'll ask them to say yes, then they appear in your drivers with their details filled in. You won't see anything about them until they say yes.</p>
    <label class="f">TaxiCode<input name="code" required maxlength="6" autocomplete="off" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.2em;font-size:22px;font-weight:700;max-width:180px"></label>
    <p class="note" style="margin:4px 0 0">Drivers without a code can get one free at <a href="${TAXICODE_SIGNUP}" target="_blank" rel="noopener">${esc(TAXICODE_SIGNUP.replace(/^https?:\/\//, ""))}</a></p>
    <div id="out"></div><div id="wait">${list()}</div><p class="err" id="m"></p>
    <div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="ask">Ask the driver</button></div></form>`);
  const wire = () => $$("[data-cx]", d).forEach((b) => (b.onclick = async () => {
    try { await dispatch("taxicode_cancel", { request: b.dataset.cx }); S.tcWaiting = S.tcWaiting.filter((r) => r.id !== b.dataset.cx); $("#wait", d).innerHTML = list(); wire(); }
    catch (e) { $("#m", d).textContent = e.message; }
  }));
  wire();
  d.addEventListener("close", () => renderView());
  $("#tf", d).onsubmit = async (ev) => {
    if (ev.submitter?.value === "cancel") return;
    ev.preventDefault();
    $("#m", d).textContent = ""; $("#out", d).innerHTML = "";
    const code = form(ev.target).code.replace(/[\s-]/g, "").toUpperCase();
    try {
      const r = await dispatch("taxicode_ask", { company_id: S.co.id, code });
      if (!S.tcWaiting.some((x) => x.id === r.id)) S.tcWaiting.unshift({ id: r.id, code: r.code, status: "waiting", created_at: new Date().toISOString() });
      $("#out", d).innerHTML = `<p><span class="pill ok">Asked</span> ${r.again ? "Asked again. " : ""}We've asked the driver with code <b>${esc(r.code)}</b> to say yes ${[r.emailed && "by email", r.whatsapp && "on WhatsApp", "on their TaxiCode page"].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " or $1")}. When they do, they appear in your drivers with their details filled in, ready to be offered jobs.</p>`;
      $("#wait", d).innerHTML = list(); wire(); ev.target.reset();
    } catch (e) { $("#m", d).textContent = e.message; }
  };
}

// ---------- ROTA ----------
// When each driver works and when they're away. Matching skips drivers who are away or off shift at pickup time.
// The driver app: each driver gets a personal link. Only a scrambled copy of the key is kept, so a link can be
// shown once; making a new one stops the old one working (for a lost or changed phone).
async function appLinkDialog(drv) {
  const k = must(await T(sb.from("driver_app_keys").select("created_at,last_seen_at")).eq("driver_id", drv.id).maybeSingle());
  const first = drv.name.split(" ")[0];
  const d = dialog(`<form method="dialog" id="af"><h2>${esc(drv.name)}: driver app</h2>
    <p class="note">The driver app is a page on their phone: job offers to accept or decline, their jobs with On my way and Done buttons, their rota, booking their own time off, and an On / Off switch. Nothing to download.</p>
    <p>${k ? `<span class="pill ok">Set up</span> Link made ${esc(when(k.created_at))}. ${k.last_seen_at ? `Last opened ${esc(when(k.last_seen_at))}.` : "Not opened yet."}` : `<span class="pill">Not set up</span>`}</p>
    <div id="out"></div><p class="err" id="m"></p>
    <div class="dlgacts">${k ? `<button type="button" class="btn alt" id="stop" style="margin-right:auto">Turn off app</button>` : ""}<button value="cancel" class="btn alt" formnovalidate>Close</button>
      <button type="button" class="btn brick" id="make">${k ? "Make a new link" : "Make link"}</button></div></form>`);
  $("#make", d).onclick = async () => {
    if (k && !confirm(`Make a new link for ${drv.name}? Their old link will stop working.`)) return;
    try {
      const key = must(await sb.rpc("make_driver_app_link", { p_driver: drv.id }));
      const link = new URL(`driver-app.html?k=${key}`, location.href).href;
      const text = `Hi ${first}, here's your TaxiDesk driver app for ${S.co.name}. Open it on your phone, then add it to your home screen (Share > Add to Home Screen on iPhone, or the ⋮ menu > Add to Home screen on Android). Keep this link private.\n\n${link}`;
      $("#out", d).innerHTML = `<label class="f">${esc(first)}'s link (shown once: send it now)<input readonly value="${esc(link)}" id="lnk"></label>
        <div class="acts" style="margin-top:8px"><button type="button" class="btn alt" id="cp">Copy link</button>
        <a class="btn brick" target="_blank" rel="noopener" href="https://wa.me/${esc(drv.phone)}?text=${encodeURIComponent(text)}">Send on WhatsApp</a></div>
        <p class="note">Send on WhatsApp opens your own WhatsApp with the message ready. Anyone with the link can see ${esc(first)}'s jobs, so only send it to them.</p>`;
      $("#cp", d).onclick = () => { navigator.clipboard.writeText(link).then(() => toast("Copied"), () => { $("#lnk", d).select(); }); };
      $("#make", d).hidden = true; S.appKeys?.set(drv.id, { driver_id: drv.id });
    } catch (e) { $("#m", d).textContent = e.message; }
  };
  $("#stop", d)?.addEventListener("click", async () => {
    if (!confirm(`Turn off the app for ${drv.name}? Their link stops working straight away.`)) return;
    try { must(await sb.rpc("stop_driver_app", { p_driver: drv.id })); S.appKeys?.delete(drv.id); toast("App turned off"); d.close(); }
    catch (e) { $("#m", d).textContent = e.message; }
  });
  d.addEventListener("close", () => { if (S.view === "drivers") renderView(); });
}

const ROTA_KINDS = { shift: "Working hours", holiday: "Holiday", school_run: "School run", other: "Other commitment" };
const monday = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const rotaWhen = (x) => x.weekdays
  ? `Every ${x.weekdays.length === 7 ? "day" : x.weekdays.map((w) => DAYS[w - 1]).join(", ")}, ${x.from_time.slice(0, 5)} to ${x.to_time.slice(0, 5)}${x.starts_on ? ` from ${dateOnly(x.starts_on)}` : ""}${x.ends_on ? ` until ${dateOnly(x.ends_on)}` : ""}`
  : `${day(x.starts_at)} ${hhmm(x.starts_at)} to ${day(x.ends_at)} ${hhmm(x.ends_at)}`;

async function viewRota(main) {
  const edit = can("owner", "dispatcher");
  const start = monday(new Date()); start.setDate(start.getDate() + 7 * (S.rotaWeek ?? 0));
  const days = Array.from({ length: 7 }, (_, i) => { const a = new Date(start); a.setDate(a.getDate() + i); const b = new Date(a); b.setDate(b.getDate() + 1); return [a, b]; });
  const end = days[6][1];
  const [blocks, rows] = await Promise.all([
    sb.rpc("rota_period", { p_company: S.co.id, p_from: start.toISOString(), p_to: end.toISOString() }).then(must),
    T(sb.from("driver_rota").select("driver_id,kind,weekdays,starts_on,ends_on")).then(must)]);
  const drivers = S.drivers.filter((d) => d.active);
  const onRota = (id, a) => rows.some((r) => r.driver_id === id && r.kind === "shift" && r.weekdays && (!r.starts_on || r.starts_on <= ymd(a)) && (!r.ends_on || r.ends_on >= ymd(a)));
  const cell = (d, [a, b]) => {
    const here = blocks.filter((x) => x.driver_id === d.id && new Date(x.s) < b && new Date(x.e) > a);
    const whole = here.find((x) => x.kind !== "shift" && new Date(x.s) <= a && new Date(x.e) >= b);
    if (whole) return { free: false, html: `<span class="pill need">${esc(ROTA_KINDS[whole.kind])}</span>` };
    const shifts = here.filter((x) => x.kind === "shift"), away = here.filter((x) => x.kind !== "shift");
    const t = (x) => `${new Date(x.s) < a ? "…" : hhmm(x.s)}–${new Date(x.e) > b ? "…" : hhmm(x.e)}`;
    const off = onRota(d.id, a) && !shifts.length;
    return { free: !off, html: [off ? `<span class="r">Off</span>` : "", ...shifts.map((x) => `<span class="pill ok">${t(x)}</span>`),
      ...away.map((x) => `<span class="pill need" title="${esc(x.note ?? "")}">${esc(ROTA_KINDS[x.kind].replace(" commitment", ""))} ${t(x)}</span>`)].join(" ") || `<span class="r">Any time</span>` };
  };
  const grid = drivers.map((d) => [d, days.map((dd) => cell(d, dd))]);
  main.innerHTML = `<div class="daybar"><h1 style="margin:0 12px 0 0">Rota</h1>
      <button class="btn alt sm" id="rp" aria-label="Previous week">‹</button><b>Week of ${day(start.toISOString())}</b><button class="btn alt sm" id="rn" aria-label="Next week">›</button>
      ${S.rotaWeek ? `<button class="btn alt sm" id="rt">This week</button>` : ""}</div>
    <p class="note">Green is working hours, red is time away. Drivers with no working hours set count as available any time. Jobs are only offered to drivers who are free at pickup; you can still allocate anyone by hand.${edit ? " Click a driver to change their rota." : ""}</p>
    <div class="panel scroll"><table class="rota"><thead><tr><th>Driver</th>${days.map(([a]) => `<th>${day(a.toISOString())}</th>`).join("")}</tr></thead><tbody>
    ${grid.map(([d, cs]) => `<tr data-rd="${d.id}" style="cursor:${edit ? "pointer" : "default"}"><td><b>${esc(d.name)}</b>${d.status === "off today" ? `<div class="r">off today</div>` : ""}</td>${cs.map((c) => `<td>${c.html}</td>`).join("")}</tr>`).join("")
      || `<tr><td colspan="8" class="empty">No active drivers yet.</td></tr>`}</tbody>
    ${drivers.length ? `<tfoot><tr><td><b>Free some of the day</b></td>${days.map((_, i) => `<td><b>${grid.filter(([, cs]) => cs[i].free).length}</b></td>`).join("")}</tr></tfoot>` : ""}</table></div>`;
  $("#rp").onclick = () => { S.rotaWeek = (S.rotaWeek ?? 0) - 1; renderView(); };
  $("#rn").onclick = () => { S.rotaWeek = (S.rotaWeek ?? 0) + 1; renderView(); };
  $("#rt")?.addEventListener("click", () => { S.rotaWeek = 0; renderView(); });
  if (edit) $$("tr[data-rd]").forEach((t) => (t.onclick = () => rotaDialog(S.drivers.find((d) => d.id === t.dataset.rd))));
}

async function rotaDialog(drv) {
  const list = must(await T(sb.from("driver_rota").select("*")).eq("driver_id", drv.id).order("created_at"));
  const today = ymd(new Date()), live = list.filter((x) => x.weekdays ? !x.ends_on || x.ends_on >= today : x.ends_at > new Date().toISOString());
  const d = dialog(`<form method="dialog" id="rf"><h2>${esc(drv.name)}: rota and time away</h2>
    <p class="note">Set working hours if ${esc(drv.name.split(" ")[0])} only works set times; without them they count as available any time. Add holidays, school runs and other commitments so jobs aren't offered when they're away.</p>
    ${live.length ? `<div class="results">${live.map((x) => `<div class="trip"><div><span class="pill ${x.kind === "shift" ? "ok" : "need"}">${ROTA_KINDS[x.kind]}</span> ${esc(rotaWhen(x))}${x.by_driver ? ` <span class="r">(booked by the driver in the app)</span>` : ""}${x.note ? `<div class="r">${esc(x.note)}</div>` : ""}</div>
      <div class="acts"><button type="button" class="btn alt sm" data-rx="${x.id}">Remove</button></div></div>`).join("")}</div>` : `<p class="note">Nothing set yet.</p>`}
    <h3 class="s">Add</h3><div class="row2">
      <label class="f">What<select name="kind">${Object.entries(ROTA_KINDS).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
      <label class="f">How often<select name="rep"><option value="week">Every week</option><option value="once">Once (dates)</option></select></label></div>
    <div id="wk"><div class="chips" style="margin:8px 0">${DAYS.map((n, i) => `<label class="chip ${i < 5 ? "on" : ""}"><input type="checkbox" class="hide" name="day" value="${i + 1}" ${i < 5 ? "checked" : ""}>${n}</label>`).join("")}</div>
      <div class="row2"><label class="f">From<input name="from" type="time" value="07:00"></label><label class="f">To (earlier than From = past midnight)<input name="to" type="time" value="17:00"></label>
      <label class="f">Starting (optional)<input name="starts" type="date"></label><label class="f">Until (optional)<input name="ends" type="date"></label></div></div>
    <div id="on" hidden><div class="row2"><label class="f">From<input name="s" type="datetime-local"></label><label class="f">To<input name="e" type="datetime-local"></label></div></div>
    <label class="f">Note (only the office sees it)<input name="note" maxlength="200"></label>
    <p class="err" id="m"></p><div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">Add</button></div></form>`);
  bindChips(d);
  const f = $("#rf", d), again = () => { d.close(); rotaDialog(drv); if (S.view === "rota") renderView(); };
  const flip = () => { const once = f.rep.value === "once"; $("#wk", d).hidden = once; $("#on", d).hidden = !once; };
  f.kind.onchange = () => { if (f.kind.value === "holiday") f.rep.value = "once"; if (f.kind.value === "school_run") { f.from.value = "08:00"; f.to.value = "09:15"; } flip(); };
  f.rep.onchange = flip;
  $$("[data-rx]", d).forEach((b) => (b.onclick = async () => { try { must(await sb.from("driver_rota").delete().eq("id", b.dataset.rx).eq("company_id", S.co.id)); again(); } catch (e) { $("#m", d).textContent = e.message; } }));
  f.onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault(); const v = form(f), row = { company_id: S.co.id, driver_id: drv.id, kind: v.kind, note: v.note.trim() || null, created_by: S.user.id };
    try {
      if (v.rep === "once") {
        if (!v.s || !v.e) throw new Error("Give the start and end");
        if (new Date(v.e) <= new Date(v.s)) throw new Error("The end must be after the start");
        Object.assign(row, { starts_at: fromLocalInput(v.s), ends_at: fromLocalInput(v.e) });
      } else {
        const days = new FormData(f).getAll("day").map(Number);
        if (!days.length) throw new Error("Pick at least one day");
        if (!v.from || !v.to || v.from === v.to) throw new Error("Give a start and end time");
        if (v.starts && v.ends && v.ends < v.starts) throw new Error("Until must be after Starting");
        Object.assign(row, { weekdays: days, from_time: v.from, to_time: v.to, starts_on: v.starts || null, ends_on: v.ends || null });
      }
      must(await sb.from("driver_rota").insert(row)); toast("Added"); again();
    } catch (e) { $("#m", d).textContent = e.message; }
  };
}

// What each driver earned over a period: finished cabs (including no-shows and cancellation fees) with their pay.
function statementDialog() {
  const now = new Date(), first = new Date(now.getFullYear(), now.getMonth(), 1);
  const d = dialog(`<form method="dialog" id="sf"><h2>Driver pay statement</h2><div class="row3">
    <label class="f">Driver<select name="driver"><option value="">All drivers (summary)</option>${S.drivers.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select></label>
    <label class="f">From<input type="date" name="from" value="${toLocalInput(first.toISOString()).slice(0, 10)}"></label>
    <label class="f">To<input type="date" name="to" value="${toLocalInput(now.toISOString()).slice(0, 10)}"></label></div>
    <div class="acts"><button class="btn" value="show">Show</button><button class="btn alt" value="print">Print</button></div><div id="sr" class="scroll" style="margin-top:10px"></div>
    <div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Close</button></div></form>`);
  $("#sf", d).onsubmit = async (ev) => {
    const go = ev.submitter?.value; if (go === "cancel") return;
    ev.preventDefault(); const v = form(ev.target);
    try {
      let q = T(sb.from("booking_cabs").select("n,label,price_pence,driver_pay_pence,extras,outcome,driver_id,bookings!inner(ref,pickup_at,pickup,dropoff)"))
        .eq("status", "done").not("driver_id", "is", null).gte("bookings.pickup_at", new Date(`${v.from}T00:00:00`).toISOString()).lt("bookings.pickup_at", new Date(new Date(`${v.to}T00:00:00`).getTime() + 86400000).toISOString());
      if (v.driver) q = q.eq("driver_id", v.driver);
      const rows = must(await q).sort((a, b) => (a.bookings.pickup_at < b.bookings.pickup_at ? -1 : 1));
      const name = (id) => S.drivers.find((x) => x.id === id)?.name ?? "Removed driver";
      const total = rows.reduce((n, r) => n + Number(r.driver_pay_pence), 0);
      const body = v.driver
        ? `<table><thead><tr><th>Date</th><th>Job</th><th>Trip</th><th class="n">Pay</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${dateOnly(r.bookings.pickup_at)}</td><td>${esc(r.bookings.ref)}${r.label ? ` · ${esc(r.label)}` : ""}</td>
            <td>${esc(r.bookings.pickup)} → ${esc(r.bookings.dropoff)}${r.outcome ? ` (${r.outcome === "no_show" ? "no-show" : "cancellation fee"})` : ""}${(r.extras ?? []).length ? `<br><small>Includes ${r.extras.map((x) => `${esc(EXTRAS[x.kind] ?? x.kind)} ${money(x.pay_pence)}`).join(", ")}</small>` : ""}</td><td class="n">${money(r.driver_pay_pence)}</td></tr>`).join("") || `<tr><td colspan="4" class="note">No finished jobs in these dates.</td></tr>`}</tbody>
            <tfoot><tr><td colspan="3"><b>Total for ${rows.length} job${rows.length === 1 ? "" : "s"}</b></td><td class="n"><b>${money(total)}</b></td></tr></tfoot></table>`
        : `<table><thead><tr><th>Driver</th><th class="n">Jobs</th><th class="n">Pay</th></tr></thead><tbody>${Object.entries(rows.reduce((m, r) => { (m[r.driver_id] ??= []).push(r); return m; }, {})).sort((a, b) => name(a[0]).localeCompare(name(b[0])))
            .map(([id, rs]) => `<tr><td>${esc(name(id))}</td><td class="n">${rs.length}</td><td class="n">${money(rs.reduce((n, r) => n + Number(r.driver_pay_pence), 0))}</td></tr>`).join("") || `<tr><td colspan="3" class="note">No finished jobs in these dates.</td></tr>`}</tbody>
            <tfoot><tr><td><b>Total</b></td><td class="n"><b>${rows.length}</b></td><td class="n"><b>${money(total)}</b></td></tr></tfoot></table>`;
      if (go === "print") {
        const w = window.open("", "_blank"); if (!w) return toast("Allow pop-ups to print statements", true);
        w.document.write(`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>Pay statement</title><style>body{font:14px/1.45 system-ui,sans-serif;max-width:760px;margin:30px auto;padding:0 20px;color:#111}table{width:100%;border-collapse:collapse;margin-top:14px}td,th{padding:6px;border-bottom:1px solid #ddd;text-align:left}td.n,th.n{text-align:right}tfoot td{border-top:2px solid #111}</style></head><body>
          <h1>${esc(S.co.name)}</h1><p>Pay statement${v.driver ? ` for <b>${esc(name(v.driver))}</b>` : ""}, ${dateOnly(v.from)} to ${dateOnly(v.to)}</p>${body}<script>print()<\/script></body></html>`);
        w.document.close();
      } else $("#sr", d).innerHTML = body;
    } catch (e) { $("#sr", d).innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  };
}

function csvDialog() {
  const cols = ["name", "phone", "ref", "model", "year", "colour", "plate", "seats", "bags", "badge", "badge_years", "rating", "area", "langs", ...DRIVER_FLAGS.map(([k]) => k)];
  const d = dialog(`<form method="dialog" id="xf"><h2>Import drivers</h2>
    <p class="note">Copy the rows from your spreadsheet (with the heading row) and paste them here. Columns it understands: <span class="mono">${cols.join(", ")}</span>. Only name and phone are needed. Yes/no columns take yes, y, 1 or true. Drivers with the same phone number are updated, not duplicated.</p>
    <textarea class="csv" name="t" placeholder="name,phone,model,rating&#10;Dave Smith,07700900111,TX,4.8"></textarea><p id="m" class="err"></p>
    <div class="dlgacts"><button value="cancel" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">Import</button></div></form>`);
  $("#xf", d).onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault();
    const text = ev.target.t.value.trim(), sep = text.split("\n")[0].includes("\t") ? "\t" : ",";
    const parse = (line) => { const out = []; let cur = "", q = false; for (const ch of line) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out.map((s) => s.trim()); };
    const [head, ...rows] = text.split(/\r?\n/).filter(Boolean).map(parse);
    const h = head.map((s) => s.toLowerCase().replace(/\s+/g, "_"));
    const yes = (s) => /^(y|yes|1|true)$/i.test(s ?? "");
    const modelOf = (s) => { const u = String(s ?? "").toUpperCase(); return u.includes("TX4") ? "TX4" : u.includes("VITO") ? "VITO" : u.includes("DYN") ? "DYN" : "TX"; };
    try {
      if (!h.includes("name") || !h.includes("phone")) throw new Error("The heading row needs name and phone columns.");
      const out = rows.map((r) => { const g = (k) => r[h.indexOf(k)]; const row = { company_id: S.co.id, name: g("name"), phone: phone(g("phone")) };
        if (h.includes("ref")) row.ref = g("ref") || null; if (h.includes("model")) row.model = modelOf(g("model"));
        for (const k of ["year", "seats", "bags", "badge_years"]) if (h.includes(k) && g(k)) row[k] = parseInt(g(k));
        if (h.includes("rating") && g("rating")) row.rating = parseFloat(g("rating"));
        if (h.includes("colour") && g("colour")) row.colour = g("colour");
        if (h.includes("plate")) row.plate = (g("plate") ?? "").trim().toUpperCase().slice(0, 12) || null;
        if (h.includes("badge") && g("badge")) row.badge = /sub/i.test(g("badge")) ? "Suburban" : "All London";
        if (h.includes("area")) row.area = g("area") || null;
        if (h.includes("langs")) row.langs = (g("langs") ?? "").split(/[;|]/).map((s) => s.trim()).filter(Boolean);
        for (const [k] of DRIVER_FLAGS) if (h.includes(k)) row[k] = yes(g(k));
        return row; }).filter((r) => r.name && r.phone.length >= 10);
      if (!out.length) throw new Error("No rows with a name and a phone number.");
      for (let i = 0; i < out.length; i += 200) must(await sb.from("drivers").upsert(out.slice(i, i + 200), { onConflict: "company_id,phone" }));
      toast(`${out.length} drivers imported`); await loadRef(); d.close(); renderView();
    } catch (e) { $("#m", d).textContent = e.message; }
  };
}

// ---------- PROFILES ----------
async function viewProfiles(main) {
  const edit = can("owner", "dispatcher");
  main.innerHTML = `<div class="daybar"><h1 style="margin:0 12px 0 0">Driver profiles</h1><p class="note" style="margin:0">Each job has a profile. Only drivers who meet every rule are listed for it.</p>
    ${edit ? `<button class="btn brick" id="new" style="margin-left:auto">New profile</button>` : ""}</div>
    <div class="cards">${S.profiles.map((p) => `<form class="panel" data-p="${p.id}"><label class="f">Name<input name="name" value="${esc(p.name)}" ${edit ? "" : "disabled"}></label>
      <label class="f">What it's for<input name="description" value="${esc(p.description ?? "")}" ${edit ? "" : "disabled"}></label>${critEditor(p.crit)}
      ${edit ? `<div class="acts"><button class="btn alt sm" name="go" value="del">Delete</button><button class="btn sm" name="go" value="save">Save</button></div>` : ""}</form>`).join("")}</div>`;
  bindChips(main);
  $("#new")?.addEventListener("click", async () => { try { must(await sb.from("driver_profiles").insert({ company_id: S.co.id, name: `New profile ${S.profiles.length + 1}`, crit: { minRating: 4.5 }, sort: S.profiles.length + 1 })); await loadRef(); renderView(); } catch (e) { toast(e.message, true); } });
  $$("form[data-p]").forEach((f) => (f.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      if (ev.submitter?.value === "del") { if (!confirm("Delete this profile? Jobs and clients using it will have none.")) return; must(await sb.from("driver_profiles").delete().eq("id", f.dataset.p).eq("company_id", S.co.id)); }
      else must(await sb.from("driver_profiles").update({ name: f.name.value.trim(), description: f.description.value || null, crit: readCrit(f, true) }).eq("id", f.dataset.p).eq("company_id", S.co.id));
      await loadRef(); toast("Saved"); renderView();
    } catch (e) { toast(e.message, true); }
  }));
}

// ---------- WHATSAPP LOG ----------
async function viewLog(main) {
  await viewWhatsAppLog(main, { co: S.co, drivers: S.drivers });   // messages, photos and files, calls: see whatsapp.js
}

// ---------- SETTINGS ----------
// Six tabs, one subject each. Every form saves only its own settings, merged into the latest saved copy, so saving
// one tab never undoes another. "#settings/<tab>" opens a tab directly (e.g. "Connect it in Settings").
const SET_TABS = [["firm", "Firm"], ["bookings", "Bookings & prices"], ["drivers", "Drivers & offers"], ["airports", "Airports"], ["messages", "Messages"], ["passenger", "Passenger screen"], ["connect", "Connections"]];
const tick = (name, on, text) => `<label class="f tick"><input type="checkbox" name="${name}" ${on ? "checked" : ""}> <span>${text}</span></label>`;
async function saveSettings(patch, extra = {}) {
  const { settings } = must(await sb.from("companies").select("settings").eq("id", S.co.id).single());
  const next = { ...(settings ?? {}), ...patch };
  must(await sb.from("companies").update({ ...extra, settings: next }).eq("id", S.co.id));
  Object.assign(S.co, extra, { settings: next });
  return next;
}
// Adverts on the passenger screen (068): banners along the top of the tablet facing the back seat (driver app and
// TaxiDesk Translator). Kept in settings.passenger_ads; off until the owner ticks the box. Views come from ad_views.
const adRow = (a = {}) => `<div class="adrow rowx" data-ad="${esc(a.id ?? `ad${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`)}">
  <label class="f" style="flex:2">Headline<input name="text" maxlength="90" value="${esc(a.text ?? "")}" placeholder="Dishoom Covent Garden: 10% off tonight"></label>
  <label class="f" style="flex:2">Second line<input name="sub" maxlength="70" value="${esc(a.sub ?? "")}" placeholder="Show this screen · 2 minutes from here"></label>
  <label class="f" style="flex:2">Picture link (https, optional)<input name="image" maxlength="500" value="${esc(a.image ?? "")}" placeholder="https://…/logo.png"></label>
  <label class="f" style="flex:1">Show until<input name="until" type="date" value="${esc(a.until ?? "")}"></label>
  <span class="note adv" style="flex:0 0 80px;align-self:center"></span><button type="button" class="btn alt sm" data-adx style="align-self:center">Remove</button></div>`;
const adsPanel = (pa = {}) => `<form class="panel stack" id="pa" style="grid-column:1/-1"><h2>Adverts on the passenger screen</h2>
  <p class="note">A banner along the top of the tablet facing the passenger: each advert slides in, stays about 9 seconds, then slides out for the next. It's never read out and never covers the tour guide or the translator.</p>
  ${tick("adson", pa.on, "Show adverts on the passenger screen")}
  <div id="adlist">${(pa.ads ?? []).map(adRow).join("")}</div>
  <div class="acts"><button type="button" class="btn alt" id="adadd">Add an advert</button><button class="btn">Save</button></div>
  <p class="note">Views are counted per advert (last 30 days). Nothing about passengers is kept.</p></form>`;
function wireAds(co) {
  const f = $("#pa"); if (!f) return;
  const wire = () => $$("[data-adx]", f).forEach((b) => (b.onclick = () => b.closest(".adrow").remove()));
  $("#adadd").onclick = () => { $("#adlist").insertAdjacentHTML("beforeend", adRow()); wire(); };
  wire();
  const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  T(sb.from("ad_views").select("ad_id,views")).gte("day", since).then(must).then((rows) => {
    const n = {}; for (const r of rows) n[r.ad_id] = (n[r.ad_id] ?? 0) + r.views;
    $$(".adrow", f).forEach((r) => { $(".adv", r).textContent = `${n[r.dataset.ad] ?? 0} views`; });
  }).catch(() => {});
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const ads = $$(".adrow", f).map((r) => ({ id: r.dataset.ad, text: $("[name=text]", r).value.trim(), sub: $("[name=sub]", r).value.trim(),
      image: $("[name=image]", r).value.trim(), until: $("[name=until]", r).value || null })).filter((a) => a.text);
    if (ads.some((a) => a.image && !/^https:\/\//.test(a.image))) return toast("Picture links must start with https://", true);
    const on = f.adson.checked;
    if (on && !co.settings?.passenger_ads?.on && !confirm("Passengers will see these adverts on the tablet. Switch them on?")) return;
    try { await saveSettings({ passenger_ads: { on, ads } }); co.settings = S.co.settings; toast(on ? `Adverts on (${ads.length})` : "Saved: adverts are off"); }
    catch (e) { toast(e.message, true); }
  };
}
// TaxiCode for the firm's own booking system (migration 069): the owner makes a key and pastes it into that system,
// which can then ask drivers by TaxiCode and collect the details of those who say yes. Shown once; only a hash is kept.
async function addTaxicodeKeyPanel(main, companyId) {
  const grid = $(".grid2", main);
  if (!grid) return;
  const p = document.createElement("div");
  p.className = "panel stack"; p.id = "tckey";
  grid.append(p);
  const draw = async () => {
    const r = await sb.from("taxicode_partners").select("created_at,last_used_at,drivers_join").eq("company_id", companyId).maybeSingle();
    if (r.error) { p.innerHTML = `<h2>TaxiCode in your own system</h2><p class="note">Needs database update 082 first.</p>`; return; }
    const k = r.data;
    p.innerHTML = `<h2>TaxiCode in your own system</h2>
      <p class="note">If you also run drivers on your own booking system, it can add drivers by TaxiCode too. Make a key here and paste it into that system. Drivers are asked to say yes just as when you type their code under Drivers, and they also appear on your Drivers list here.</p>
      <p>${k ? `Key made ${when(k.created_at)}${k.last_used_at ? `, last used ${when(k.last_used_at)}` : ", not used yet"}.` : "No key yet."}</p>
      ${k ? `<label class="tog"><input type="checkbox" id="tckjoin"${k.drivers_join ? " checked" : ""}> Drivers can sign up to ${esc(S.co.name)} themselves in the driver app, with their TaxiCode</label>
      <p class="note">Every driver signed in to the driver app will see it. Your own system still decides when they can work, such as after a badge check.</p>` : ""}
      <div id="tckout"></div>
      <div class="acts">${k ? `<button class="btn alt" data-k="off">Stop the key</button>` : ""}<button class="btn brick" data-k="make">${k ? "Make a new key" : "Make a key"}</button></div>`;
    $("#tckjoin", p)?.addEventListener("change", async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try { must(await sb.rpc("set_taxicode_partner_join", { c: companyId, p_on: b.checked })); toast(b.checked ? "Drivers can sign up in the driver app" : "Drivers can't sign up by themselves now"); }
      catch (er) { b.checked = !b.checked; toast(er.message, true); }
      b.disabled = false;
    });
    $$("[data-k]", p).forEach((b) => (b.onclick = async () => {
      try {
        if (b.dataset.k === "off") {
          if (!confirm("Stop the TaxiCode key? Your other system can't add drivers by TaxiCode until you make a new one.")) return;
          must(await sb.rpc("stop_taxicode_partner", { c: companyId })); toast("TaxiCode key stopped"); return draw();
        }
        if (k && !confirm("Make a new key? The old one stops working straight away.")) return;
        const key = must(await sb.rpc("make_taxicode_partner_key", { c: companyId }));
        await draw();
        $("#tckout", p).innerHTML = `<p class="note">Copy this key now: it won't be shown again. Paste it where your system asks for its TaxiCode key.</p>
          <div class="rowx"><input id="tcklnk" class="mono" readonly value="${esc(key)}"><button type="button" class="btn alt sm" id="tckcp">Copy</button></div>`;
        $("#tckcp", p).onclick = () => navigator.clipboard.writeText(key).then(() => toast("Copied"), () => $("#tcklnk", p).select());
      } catch (e) { toast(e.message, true); }
    }));
  };
  await draw();
}

// The firm's entry in TaxiCode's list of firms offering work, which every driver with a TaxiCode sees on their page. Kept on TaxiCode.
async function addTaxicodeListPanel(main, companyId) {
  const grid = $(".grid2", main);
  if (!grid) return;
  const l = await dispatch("taxicode_listing", { company_id: companyId });
  if (l.off || !grid.isConnected) return;
  const p = document.createElement("form");
  p.className = "panel stack"; p.id = "tclist";
  grid.append(p);
  const draw = (x) => {
    p.innerHTML = `<h2>Find drivers on TaxiCode</h2>
      <p class="note">Drivers with a TaxiCode see a list of firms offering work, and can join yours from it. A driver who joins goes straight onto your Drivers list and can be offered jobs, so check their badge before their first one.</p>
      ${tick("listed", x.listed, `Show ${esc(S.co.name)} in the list and let drivers join`)}
      ${x.drivers_join && !x.listed ? `<p class="note">Your firm is in the list already, because drivers can sign up themselves (Settings > Connections).</p>` : ""}
      <label class="f">Area you cover<input name="area" maxlength="80" value="${esc(x.area ?? "")}" placeholder="Such as East London and Essex"></label>
      <div class="note">Type of work</div>
      ${x.all_types.map((t) => `<label class="f tick"><input type="checkbox" name="types" value="${esc(t)}"${x.types.includes(t) ? " checked" : ""}> <span>${esc(t)}</span></label>`).join("")}
      <label class="f">A few words to drivers (optional)<textarea name="about" rows="3" maxlength="300" placeholder="Such as how you pay, and when you're busiest">${esc(x.about ?? "")}</textarea></label>
      ${tick("needs", x.needs, `We need drivers now. Puts you at the top of the list for 14 days${x.needs_until ? `, until ${esc(dateOnly(x.needs_until))}` : ""}. Saving again starts the 14 days again.`)}
      <p class="err" role="alert"></p>
      <div class="acts"><button class="btn">Save</button></div>`;
  };
  draw(l);
  p.onsubmit = async (ev) => {
    ev.preventDefault();
    const f = p.elements, b = $("button", p); b.disabled = true; $(".err", p).textContent = "";
    try {
      const r = await dispatch("taxicode_listing", { company_id: companyId, listing: { listed: f.listed.checked, area: f.area.value, about: f.about.value, needs: f.needs.checked,
        types: $$("[name=types]:checked", p).map((i) => i.value) } });
      draw(r); toast(r.listed || r.drivers_join ? "Saved: drivers can see it now" : "Saved: drivers don't see it");
    } catch (e) { $(".err", p).textContent = e.message; b.disabled = false; }
  };
}

async function viewSettings(main) {
  const co = must(await sb.from("companies").select("*").eq("id", S.co.id).single());
  const [members, invites] = await Promise.all([T(sb.from("members").select("user_id,role,name,created_at")).then(must), T(sb.from("invites").select("*")).is("accepted_at", null).neq("role", "customer").then(must)]);
  const st = co.settings ?? {}, site = location.href.split("#")[0].replace(/[^/]*$/, "");
  const tab = SET_TABS.some(([k]) => k === S.setTab) ? S.setTab : "firm";
  const t = { ...TARIFF_DEFAULT, ...(st.tariff ?? {}) }, pf = (p) => (Number(p) / 100).toFixed(2);
  const sec = (k, html) => `<section class="stab${k === tab ? " on" : ""}" data-tab="${k}" role="tabpanel"><div class="grid2">${html}</div></section>`;
  main.innerHTML = `<h1>Settings</h1>
    <div class="stabs" role="tablist">${SET_TABS.map(([k, n]) => `<button type="button" role="tab" data-st="${k}" aria-selected="${k === tab}">${n}</button>`).join("")}</div>
  ${sec("firm", `
    <form class="panel stack" id="fm"><h2>Your firm</h2>
      <label class="f">Name<input name="name" value="${esc(co.name)}" required></label>
      <label class="f">Reply-to email on invoices<input name="replyto" type="email" value="${esc(st.invoice_reply_to ?? "")}" placeholder="accounts@yourfirm.co.uk"></label>
      <div class="acts"><button class="btn">Save</button></div></form>
    <div class="panel"><h2>Team</h2>${members.map((m) => `<div class="trip"><div><b>${esc(m.name || (m.user_id === S.user.id ? S.user.email : "Team member"))}</b><div class="r">since ${dateOnly(m.created_at)}</div></div>
      <div>${m.user_id === S.user.id ? `<span class="pill">${m.role} (you)</span>` : `<select data-m="${m.user_id}">${["owner", "dispatcher", "accounts", "viewer"].map((r) => `<option ${m.role === r ? "selected" : ""}>${r}</option>`).join("")}<option value="remove">remove</option></select>`}</div></div>`).join("")}
      ${invites.map((i) => `<div class="note">Invited: ${esc(i.email)} as ${esc(i.role)} <a href="#" data-x="${i.id}">cancel</a></div>`).join("")}
      <form id="ti" class="rowx" style="margin-top:10px"><label class="f">Invite by email<input name="email" type="email" required></label><label class="f" style="flex:0 0 140px">As<select name="role"><option>dispatcher</option><option>accounts</option><option>viewer</option><option>owner</option></select></label><button class="btn alt sm">Invite</button></form>
      <p class="note">Dispatchers run jobs, drivers and clients. Accounts handle invoices and payments. Viewers can only look. Owners can do everything, including this page.</p></div>`)}
  ${sec("bookings", `
    <form class="panel stack" id="bk"><h2>Bookings</h2>
      <p class="note">Your booking form: <a class="mono" href="${site}book.html?c=${esc(co.slug)}" target="_blank" rel="noopener">${esc(site)}book.html?c=${esc(co.slug)}</a></p>
      <label class="f" style="max-width:340px">Minimum notice for bookings (minutes, 0 = any time)<input name="notice" type="number" min="0" max="2880" step="5" value="${st.min_notice_minutes ?? 0}"></label>
      ${tick("autoquote", st.auto_quote, "Send prices automatically: when the AI makes a request from a WhatsApp message and the price is certain (a fixed price, or postcodes it could check), the customer gets your tariff price straight away with Book it / No thanks. Anything else waits for you.")}
      <label class="f" style="max-width:340px">…but only up to £ (blank = no limit)<input name="aqmax" inputmode="decimal" value="${st.auto_quote_max_pence ? (st.auto_quote_max_pence / 100).toFixed(2) : ""}"></label>
      <div class="acts"><button class="btn">Save</button></div></form>
    <form class="panel stack" id="tf"><h2>Tariff</h2>
      <p class="note">Used for "Suggest a price": start charge plus a rate per road mile, never less than the minimum. Nights (8pm to 6am) and weekends add the percentage.</p>
      <div class="row3">
        <label class="f">Start charge £<input name="base" inputmode="decimal" value="${pf(t.base_pence)}"></label>
        <label class="f">Per mile £<input name="mile" inputmode="decimal" value="${pf(t.per_mile_pence)}"></label>
        <label class="f">Minimum fare £<input name="min" inputmode="decimal" value="${pf(t.min_pence)}"></label>
        <label class="f">Nights and weekends +%<input name="night" type="number" min="0" max="200" value="${t.night_pct}"></label>
        <label class="f">Airport fee £<input name="air" inputmode="decimal" value="${pf(t.airport_pence)}"></label>
        <label class="f">Charge per extra stop £<input name="stop" inputmode="decimal" value="${pf(t.stop_pence ?? 0)}"></label></div>
      <details class="more" ${t.zones?.length || t.fixed?.length ? "open" : ""}><summary>Zones and fixed prices${t.fixed?.length ? ` (${t.fixed.length})` : ""}</summary>
        <p class="note">Fixed prices win over the tariff, and a client's own prices (on the client's page) win over those. The airport fee is added to any trip to or from a London airport. Trips with stops are priced on the miles through every stop, plus the charge per stop.</p>
        <label class="f">Zones, one per line: name: postcodes or places (optional)<textarea name="zones" rows="3" placeholder="Central: W1, SW1, WC1, WC2, EC1&#10;Docklands: E14, E16, Canary Wharf">${esc(zonesToText(t.zones))}</textarea></label>
        <label class="f">Fixed prices, one per line: place or zone | place or zone | £ (works both ways)<textarea name="fixed" rows="3" placeholder="Heathrow | Central | 95&#10;Gatwick | Mayfair | 140">${esc(fixedToText(t.fixed))}</textarea></label></details>
      <div class="acts"><button class="btn">Save tariff</button></div></form>`)}
  ${sec("drivers", `
    <form class="panel stack" id="dr"><h2>Pay and job offers</h2>
      <div class="row2"><label class="f">Driver pay % of price<input name="pay" type="number" min="0" max="100" value="${st.driver_pay_percent ?? 80}"></label>
      <label class="f">Mark-up on a driver's price % (to make the customer quote)<input name="markup" type="number" min="0" max="500" step="0.5" value="${st.markup_percent ?? markupPct()}"></label>
      <label class="f">Offers last (minutes)<input name="mins" type="number" min="1" max="240" value="${st.offer_minutes ?? 15}"></label>
      <label class="f">Auto-offer to how many drivers at a time<input name="auton" type="number" min="1" max="50" value="${st.auto_offer_n ?? st.top_n ?? 5}"></label></div>
      ${tick("auto", st.auto_offer, "Auto-offer new jobs (WhatsApp and the driver app)")}
      ${tick("firstacc", st.first_accept, "First driver to accept a job offer gets it (for last-minute work). Off: drivers say yes or counter-offer, and you pick who gets it.")}
      ${tick("checkdocs", st.check_documents !== false, "Check driver documents: a driver with an expired badge, licence, insurance or MOT isn't offered jobs (off: expiry dates are ignored)")}
      <details class="more"><summary>More options</summary><div class="row3">
        <label class="f">Drivers have this long to price an enquiry (minutes)<input name="bidmins" type="number" min="5" max="1440" value="${st.bid_minutes ?? 30}"></label>
        <label class="f">"Tick top" picks this many drivers<input name="top" type="number" min="1" max="50" value="${st.top_n ?? 5}"></label>
        <label class="f">A job keeps a driver busy for (minutes, for the rota)<input name="jobmins" type="number" min="0" max="720" value="${st.job_minutes ?? 60}"></label></div></details>
      <div class="acts"><button class="btn">Save</button></div></form>`)}
  ${sec("airports", `
    <form class="panel stack" id="af"><h2>Airport trips</h2>
      <p class="note">For a trip <b>to</b> an airport with the passenger's flight, the booking page, the WhatsApp AI and the job show a suggested pickup: flight time, minus time at the airport, minus the drive, minus spare time.</p>
      <div class="row3">
        <label class="f">At the airport before a flight in Europe (hours)<input name="shorth" type="number" min="0.5" max="6" step="0.5" value="${st.airport_short_hours ?? 2}"></label>
        <label class="f">...before a long-haul flight (hours)<input name="longh" type="number" min="0.5" max="8" step="0.5" value="${st.airport_long_hours ?? 3}"></label>
        <label class="f">Spare time on top of the drive (minutes)<input name="margin" type="number" min="0" max="120" step="5" value="${st.airport_margin_minutes ?? 15}"></label></div>
      <details class="more"><summary>Check-in closing times</summary>
        <p class="note">If the pickup a passenger picks would get them there after check-in closes, they're warned they may miss it and offered the suggested time. It never stops the booking.</p>
        <div class="row2"><label class="f">Check-in closes before a flight in Europe (minutes)<input name="closes" type="number" min="0" max="240" step="5" value="${st.checkin_close_short_minutes ?? 45}"></label>
        <label class="f">...before a long-haul flight (minutes)<input name="closel" type="number" min="0" max="240" step="5" value="${st.checkin_close_long_minutes ?? 60}"></label></div></details>
      <h3 class="s">Pickups from an airport</h3>
      <p class="note">The flight is checked every 10 minutes from 6 hours before. If it's 15 minutes or more late or early, the driver is told. Needs live flight status (AeroDataBox) switched on.</p>
      ${tick("falerts", st.flight_alerts !== false, "Check flights for airport pickups and tell the driver about delays, landings and cancellations")}
      ${tick("fmove", st.flight_move_pickup !== false, "Move the pickup time with the delay (off: the driver and office are told, the time stays)")}
      ${tick("fcust", st.flight_tell_customer, "Also WhatsApp the passenger when their pickup moves (only if they've messaged you in the last 24 hours)")}
      <div class="acts"><button class="btn">Save</button></div></form>`)}
  ${sec("messages", `
    <form id="mg" class="msgs">
      <div class="panel stack"><h2>WhatsApp</h2>
        ${tick("readmsgs", st.read_messages, `Read customers' messages with AI<small class="hint">Trip details become a request in New jobs and anything missing is asked for. Changes and cancellations are flagged for you. Streets and place names are checked against map data: contains OS data © Crown copyright and database right; © OpenStreetMap contributors.</small>`)}
        ${tick("notify", st.notify_customers, `Send customers trip updates<small class="hint">Driver details, on the way, and outside.</small>`)}
        <div class="sub">${tick("sharephone", st.share_driver_phone !== false, `Include the driver's phone number in updates`)}</div>
        <label class="f">Home town<input name="home_town" maxlength="60" value="${esc(st.home_town ?? "")}" placeholder="e.g. Coventry"><small class="hint">When a caller or customer gives a street without a town (often the pickup), the AI takes it as here, and checks the street is really in this town.</small></label>
        ${tick("callacab", st.callacab === true, `Let customers ring drivers directly (callacab)<small class="hint">A customer texts CALLACAB, opens the link and sees your nearest free drivers, and can call one in the driver's TaxiDesk app or on their number. Only drivers who are ON and have agreed in their app (Me tab) are listed. You won't see these rides here.</small>`)}
        <h3 class="s">Calls</h3>
        ${callsFields(st)}</div>
      ${emailPanel(co)}
      <div class="savebar"><span id="mgm" class="note"></span><button class="btn">Save</button></div></form>
    ${addressTestForm(st.home_town)}`)}
  ${sec("passenger", adsPanel(st.passenger_ads))}
  ${sec("connect", `
    <form class="panel stack" id="ws"><h2>WhatsApp line</h2>
      <p class="note">${co.wa_phone_number_id ? `Connected: <b>${esc(co.wa_display_number ?? co.wa_phone_number_id)}</b>.` : "Not connected yet."} Your token is stored encrypted and is never shown again. Paste a new one only to replace it.</p>
      <div class="row2"><label class="f">Phone number ID (from Meta)<input name="pid" inputmode="numeric" value="${esc(co.wa_phone_number_id ?? "")}" required></label>
      <label class="f">Number customers see<input name="disp" value="${esc(co.wa_display_number ?? "")}" placeholder="+44 20 7946 0000"></label></div>
      <label class="f">Access token<input name="tok" type="password" autocomplete="off" placeholder="${co.wa_token_secret ? "saved: leave blank to keep it" : "paste the permanent token"}"></label>
      <details class="more"><summary>Message templates and the webhook</summary>
        <div class="row3"><label class="f">Job offer template<input name="ot" value="${esc(co.wa_offer_template ?? "")}" placeholder="job_offer"></label>
        <label class="f">Quote template<input name="qt" value="${esc(co.wa_quote_template ?? "")}" placeholder="trip_quote"></label>
        <label class="f">Customer update template<input name="ut" value="${esc(co.wa_update_template ?? "")}" placeholder="trip_update"></label></div>
        <div class="excl"><p>Messages to a driver or customer who hasn't messaged you in 24 hours must use a template Meta has approved. Create these in WhatsApp Manager, language English (UK), each with two Quick reply buttons:</p>
        <p><b>Job offer</b>, body with 4 values: <span class="mono">New job {{1}} at {{2}}: {{3}}. Pay {{4}}. Tap Accept if you can do it.</span> Buttons: Accept, Decline.</p>
        <p><b>Quote</b>, body with 3 values: <span class="mono">Hi {{1}}, your price for {{2}} is {{3}}. Shall we book it?</span> Buttons: Book it, No thanks.</p>
        <p><b>Customer update</b> (Utility, no buttons), body with 1 value: <span class="mono">Update on your taxi booking: {{1}} Any questions, just reply to this message.</span> Only needed if you switch on customer updates; without it, updates only reach customers who have messaged you in the last 24 hours.</p>
        <p>Webhook address for the Meta app: <span class="mono">${esc(FN)}/whatsapp</span></p></div></details>
      <div class="acts">${co.wa_phone_number_id ? `<button class="btn alt" name="go" value="test" formnovalidate>Test the line</button><button class="btn alt" name="go" value="off" formnovalidate>Disconnect</button>` : ""}<button class="btn brick" name="go" value="save">Save line</button></div><p id="wm" class="note"></p></form>`)}`;

  const pane = (k) => $(`.stab[data-tab="${k}"]`, main);
  const bar = $(".stabs", main), on = $("[aria-selected=true]", bar);   // on a phone, scroll the open tab into sight
  bar.scrollLeft = on.getBoundingClientRect().left - bar.getBoundingClientRect().left - 16;
  $$("[data-st]", main).forEach((b) => (b.onclick = () => {
    S.setTab = b.dataset.st;
    $$("[data-st]", main).forEach((x) => x.setAttribute("aria-selected", x === b));
    $$(".stab", main).forEach((s) => s.classList.toggle("on", s.dataset.tab === b.dataset.st));
    history.replaceState(null, "", `#settings/${b.dataset.st}`);
  }));
  const saver = (id, build) => ($(`#${id}`).onsubmit = async (ev) => {
    ev.preventDefault();
    try { const [patch, extra, msg] = build(form(ev.target)); await saveSettings(patch, extra); toast(msg ?? "Saved"); if (extra?.name) renderShell(); }
    catch (e) { toast(e.message, true); }
  });
  const n = (x, d) => (x === "" || !Number.isFinite(Number(x)) ? d : Number(x));
  saver("fm", (v) => [{ invoice_reply_to: v.replyto.trim() || null }, v.name.trim() !== S.co.name ? { name: v.name.trim() } : {}]);
  saver("bk", (v) => [{ min_notice_minutes: Math.max(0, Math.round(n(v.notice, 0))), auto_quote: !!v.autoquote, auto_quote_max_pence: pence(v.aqmax) > 0 ? pence(v.aqmax) : null }]);
  saver("tf", (v) => {
    const fixed = fixedFromText(v.fixed, pence), zones = zonesFromText(v.zones);
    return [{ tariff: { base_pence: pence(v.base), per_mile_pence: pence(v.mile), min_pence: pence(v.min), night_pct: Number(v.night) || 0, airport_pence: pence(v.air), stop_pence: pence(v.stop) || 0, fixed, zones } },
      {}, `Tariff saved${fixed.length ? ` with ${fixed.length} fixed price${fixed.length === 1 ? "" : "s"}` : ""}`];
  });
  saver("dr", (v) => [{ driver_pay_percent: Number(v.pay), markup_percent: v.markup === "" ? null : Number(v.markup), offer_minutes: Number(v.mins), auto_offer: !!v.auto, auto_offer_n: Number(v.auton) || 5,
    first_accept: !!v.firstacc, check_documents: !!v.checkdocs, bid_minutes: Number(v.bidmins) || 30, top_n: Number(v.top), job_minutes: n(v.jobmins, 60) }]);
  saver("af", (v) => [{ airport_short_hours: n(v.shorth, 2), airport_long_hours: n(v.longh, 3), airport_margin_minutes: Math.max(0, Math.round(n(v.margin, 15))),
    checkin_close_short_minutes: Math.max(0, Math.round(n(v.closes, 45))), checkin_close_long_minutes: Math.max(0, Math.round(n(v.closel, 60))), flight_alerts: !!v.falerts, flight_move_pickup: !!v.fmove, flight_tell_customer: !!v.fcust }]);
  wireAds(co);
  // Messages: one Save for WhatsApp, calls and email.
  const mail = wireEmailPanel(co, (settings) => { S.co.settings = settings; });
  wireCallsFields($("#mg"));
  const share = () => { const on = $("#mg [name=notify]").checked; $("#mg [name=sharephone]").disabled = !on; $("#mg .sub").classList.toggle("off", !on); };
  $("#mg [name=notify]").addEventListener("change", share); share();
  $("#mg").onsubmit = async (ev) => {
    ev.preventDefault(); const v = form(ev.target), m = $("#mgm"), was = S.co.settings?.calls;
    m.className = "note"; m.textContent = "Saving…";
    try {
      await mail?.before();
      await saveSettings({ read_messages: !!v.readmsgs, callacab: !!v.callacab, notify_customers: !!v.notify, share_driver_phone: $("#mg [name=sharephone]").checked, home_town: String(v.home_town ?? "").trim().slice(0, 60),
        calls: v.calls, call_agent: (v.call_agent ?? "").trim() || "cabdesk", call_notes: (v.call_notes ?? "").trim(), ...(mail?.patch() ?? {}) });
      const note = await applyCalling(co.id, was, v.calls);
      m.className = "okc"; m.textContent = `Saved.${note ? ` ${note}` : ""}`; toast("Saved");
    } catch (e) { m.className = "err"; m.textContent = e.message; }
  };
  $("#ws").onsubmit = async (ev) => {
    ev.preventDefault(); const v = form(ev.target), go = ev.submitter?.value, m = $("#wm");
    try {
      if (go === "test") { const r = await dispatch("test_line", { company_id: co.id }); m.className = "okc"; m.textContent = `Working: ${r.info.verified_name ?? ""} ${r.info.display_phone_number ?? ""}, quality ${r.info.quality_rating ?? "n/a"}`; return; }
      if (go === "off") { if (!confirm("Disconnect WhatsApp? Offers and quotes will stop until you connect it again.")) return; must(await sb.rpc("clear_whatsapp_line", { c: co.id })); }
      else {
        must(await sb.rpc("set_whatsapp_line", { c: co.id, p_phone_number_id: v.pid.trim(), p_display: v.disp, p_token: v.tok.trim() }));
        must(await sb.from("companies").update({ wa_offer_template: v.ot.trim() || null, wa_quote_template: v.qt.trim() || null, wa_update_template: v.ut.trim() || null }).eq("id", co.id));
      }
      ev.target.tok.value = "";
      const fresh = must(await sb.from("companies").select("id,name,slug,settings,wa_phone_number_id,wa_display_number,wa_offer_template,wa_quote_template,wa_update_template").eq("id", co.id).single());
      S.co = fresh; S.offices.find((o) => o.company_id === co.id).companies = fresh; toast(go === "off" ? "Disconnected" : "WhatsApp line saved"); renderShell();
    } catch (e) { m.className = "err"; m.textContent = e.message; }
  };
  $$("[data-m]").forEach((s) => (s.onchange = async () => {
    try { must(s.value === "remove" ? await sb.from("members").delete().eq("company_id", co.id).eq("user_id", s.dataset.m) : await sb.from("members").update({ role: s.value }).eq("company_id", co.id).eq("user_id", s.dataset.m)); toast("Team updated"); renderView(); } catch (e) { toast(e.message, true); }
  }));
  $$("[data-x]").forEach((a) => (a.onclick = async (e) => { e.preventDefault(); must(await sb.from("invites").delete().eq("id", a.dataset.x).eq("company_id", co.id)); renderView(); }));
  $("#ti").onsubmit = async (ev) => {
    ev.preventDefault(); const v = form(ev.target);
    try { must(await sb.from("invites").insert({ company_id: co.id, email: v.email.trim().toLowerCase(), role: v.role, invited_by: S.user.id })); toast("Invited. They create an account with that email on this site."); renderView(); }
    catch (e) { toast(/duplicate|unique/i.test(e.message) ? "Already invited" : e.message, true); }
  };
  wireAddressTest(pane("messages"));
  addBackupPanel(pane("connect"), co.id).catch((e) => console.error("backup panel:", e));
  addTaxicodeKeyPanel(pane("connect"), co.id).catch((e) => console.error("taxicode key panel:", e));
  addTaxicodeListPanel(pane("drivers"), co.id).catch((e) => console.error("taxicode list panel:", e));
  addCustomersPanel(pane("bookings")).catch((e) => console.error("customers panel:", e));
}

// ---------- SAVED CUSTOMERS with their own booking link (039) ----------
// The firm saves a customer once. Their link opens the booking form with their name and number already known,
// so they only type the trip. Requests from it are normal booking-form requests with the customer on them.
const customerLink = (x) => new URL(`book.html?k=${x.link_token}`, location.href).href;
const customerText = (x) => `Hi ${x.name.trim().split(" ")[0]}, here's your own booking link for ${S.co.name}. Tap it any time to book a cab: we already have your details, so you only need to say where and when. Save it or add it to your home screen. Please keep it to yourself.\n\n${customerLink(x)}`;
async function addCustomersPanel(main) {
  const grid = $(".grid2", main);
  if (!grid) return;
  const p = document.createElement("div");
  p.className = "panel stack"; p.id = "custs";
  grid.append(p);
  const r = await T(sb.from("saved_customers").select("*")).order("name");
  if (r.error) { p.innerHTML = `<h2>Customers with their own booking link</h2><p class="note">Needs database update 039 first.</p>`; return; }
  const list = r.data ?? [], edit = can("owner", "dispatcher");
  p.innerHTML = `<h2>Customers with their own booking link</h2>
    <p class="note">Save a regular customer once and send them their own link. When they book through it, their name, mobile and email are filled in for them, so they only type the trip, and the request shows here as theirs. Their usual pickup and drop-off are filled in too (they can change them).</p>
    ${list.map((x) => `<div class="trip"><div><b>${esc(x.name)}</b>${x.active ? "" : ` <span class="pill">off</span>`}<div class="r">+${esc(x.phone)}${x.usual_pickup ? ` · ${esc(x.usual_pickup)}` : ""}</div>
        <div class="r">${x.last_used_at ? `Last booked on the link ${when(x.last_used_at)}` : "Not used yet"}</div></div>
      <div class="acts" style="flex-wrap:wrap">${x.active ? `<button type="button" class="btn alt sm" data-cc="${x.id}">Copy link</button>
        <a class="btn alt sm" style="text-decoration:none;display:inline-flex;align-items:center" target="_blank" rel="noopener" href="https://wa.me/${esc(x.phone)}?text=${encodeURIComponent(customerText(x))}">Send on WhatsApp</a>` : ""}
        ${edit ? `<button type="button" class="btn alt sm" data-ce="${x.id}">Edit</button>` : ""}</div></div>`).join("") || `<p class="note">No saved customers yet.</p>`}
    ${edit ? `<div class="acts"><button type="button" class="btn brick" id="cadd">Add customer</button></div>` : ""}`;
  const byId = (id) => list.find((x) => x.id === id);
  $$("[data-cc]", p).forEach((b) => (b.onclick = () => navigator.clipboard.writeText(customerLink(byId(b.dataset.cc))).then(() => toast("Link copied"), () => toast(customerLink(byId(b.dataset.cc))))));
  $$("[data-ce]", p).forEach((b) => (b.onclick = () => customerDialog(byId(b.dataset.ce))));
  $("#cadd", p)?.addEventListener("click", () => customerDialog());
}

async function customerDialog(x = null) {
  const trips = x ? must(await T(sb.from("enquiries").select("ref,status,pickup_at,pickup,dropoff")).eq("customer_id", x.id).order("created_at", { ascending: false }).limit(5)) : [];
  const d = dialog(`<form method="dialog" id="sf"><h2>${x ? `Edit ${esc(x.name)}` : "New customer"}</h2><div class="row2">
    <label class="f">Name<input name="name" required maxlength="80" value="${esc(x?.name ?? "")}"></label>
    <label class="f">Mobile (quotes and updates go here on WhatsApp)<input name="phone" required inputmode="tel" value="${x ? "+" + esc(x.phone) : ""}"></label>
    <label class="f">Email (optional)<input name="email" type="email" maxlength="120" value="${esc(x?.email ?? "")}"></label>
    <label class="f">Usual pickup, with postcode (optional)<input name="usual_pickup" maxlength="200" value="${esc(x?.usual_pickup ?? "")}"></label>
    <label class="f">Usual drop-off (optional)<input name="usual_dropoff" maxlength="200" value="${esc(x?.usual_dropoff ?? "")}"></label></div>
    <label class="f">Office notes (never shown to the customer)<textarea name="notes" rows="2" maxlength="1000">${esc(x?.notes ?? "")}</textarea></label>
    ${x ? `<label class="f"><input type="checkbox" name="active" ${x.active ? "checked" : ""} style="display:inline;width:auto"> Link is on (untick to stop it working)</label>
      <h3 class="s">Recent requests on the link</h3>${trips.map((t) => `<div class="note"><b>${esc(t.ref)}</b> ${when(t.pickup_at)} · ${esc(t.pickup)} → ${esc(t.dropoff)} · ${esc(t.status)}</div>`).join("") || `<p class="note">None yet.</p>`}` : ""}
    <p class="err" id="m"></p>
    <div class="dlgacts">${x ? `<button type="button" class="btn alt" id="del" style="margin-right:auto">Remove</button><button type="button" class="btn alt" id="relink">New link</button>` : ""}
      <button value="cancel" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">${x ? "Save" : "Add customer"}</button></div></form>`);
  const done = () => { d.close(); if (S.view === "settings") renderView(); };
  $("#sf", d).onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault();
    const v = form(ev.target), ph = phone(v.phone);
    if (!/^[0-9]{10,15}$/.test(ph)) { $("#m", d).textContent = "Enter a mobile number we can WhatsApp, e.g. 07700 900123"; return; }
    const row = { name: v.name.trim(), phone: ph, email: v.email.trim() || null, usual_pickup: v.usual_pickup.trim() || null, usual_dropoff: v.usual_dropoff.trim() || null, notes: v.notes.trim() || null };
    try {
      if (x) must(await sb.from("saved_customers").update({ ...row, active: !!v.active }).eq("id", x.id).eq("company_id", S.co.id));
      else {
        const made = must(await sb.from("saved_customers").insert({ ...row, company_id: S.co.id, created_by: S.user.id }).select("*").single());
        toast(`${made.name} added. Use Copy link or Send on WhatsApp to share their link.`);
      }
      done();
    } catch (e) { $("#m", d).textContent = e.message; }
  };
  $("#relink", d)?.addEventListener("click", async () => {
    if (!confirm(`Make a new link for ${x.name}? Their old link will stop working, so send them the new one.`)) return;
    try { must(await sb.rpc("new_customer_link", { p_customer: x.id })); toast("New link made. Send it to them from the list."); done(); }
    catch (e) { $("#m", d).textContent = e.message; }
  });
  $("#del", d)?.addEventListener("click", async () => {
    if (!confirm(`Remove ${x.name}? Their link stops working. Their past requests and jobs are kept.`)) return;
    try { must(await sb.from("saved_customers").delete().eq("id", x.id).eq("company_id", S.co.id)); toast("Customer removed"); done(); }
    catch (e) { $("#m", d).textContent = e.message; }
  });
}

// ---------- CUSTOMER PORTAL ----------
async function renderPortal() {
  const me = S.cust[S.portalIx ?? 0];
  document.title = `${me.companies.name} · Your trips`;
  const [trips, quotes, bal] = await Promise.all([
    sb.from("bookings").select("ref,pickup_at,pickup,dropoff,status,booking_cabs(n,label,price_pence,status)").eq("company_id", me.company_id).eq("account_id", me.account_id).order("pickup_at", { ascending: false }).limit(50).then(must),
    sb.from("enquiries").select("ref,pickup_at,pickup,dropoff,status,quote_pence,cabs_needed").eq("company_id", me.company_id).eq("account_id", me.account_id).in("status", ["new", "quoted"]).order("pickup_at").then(must),
    sb.from("account_balances").select("owed_pence,overdue_1_30_pence,overdue_31_60_pence,overdue_60_plus_pence").eq("company_id", me.company_id).eq("account_id", me.account_id).maybeSingle().then(must),
  ]);
  const now = new Date().toISOString(), upcoming = trips.filter((t) => t.pickup_at >= now && t.status !== "cancelled").reverse(), past = trips.filter((t) => t.pickup_at < now || t.status === "cancelled");
  const tripRow = (t) => `<div class="trip"><div><b>${when(t.pickup_at)}</b> <span class="r">${esc(t.ref)}</span><div class="r">${esc(t.pickup)} → ${esc(t.dropoff)}${t.booking_cabs.length > 1 ? ` · ${t.booking_cabs.length} cabs` : ""}</div></div><div>${money(t.booking_cabs.reduce((n, c) => n + c.price_pence, 0))}<div class="r">${t.status}</div></div></div>`;
  app.innerHTML = `<header><div class="brand">${esc(me.companies.name)}</div>
    ${S.cust.length > 1 ? `<select id="acc" class="pill">${S.cust.map((c, i) => `<option value="${i}" ${i === (S.portalIx ?? 0) ? "selected" : ""}>${esc(c.accounts.alias)} · ${esc(c.companies.name)}</option>`).join("")}</select>` : `<span>${esc(me.accounts.alias)}</span>`}
    <div class="stats"><span>${esc(S.user.email)}</span><a href="#" id="out" style="color:inherit">Sign out</a></div></header>
    <main><div class="grid2"><div class="stack">
      <form class="panel stack" id="rq"><h2>Ask for a trip</h2><p class="note">We'll send you a price. Nothing is booked until you say yes.</p><div class="row2">
        <label class="f">Pick up<input name="pickup" required></label><label class="f">Drop off<input name="dropoff" required></label>
        <label class="f">Date and time<input name="pickup_at" type="datetime-local" required></label><label class="f">Return (optional)<input name="return_at" type="datetime-local"></label>
        <label class="f">People<input name="pax" type="number" min="1" value="1"></label><label class="f">Bags<input name="bags" type="number" min="0" value="0"></label>
        <label class="f">Cabs needed<input name="cabs_needed" type="number" min="1" max="40" value="1"></label><label class="f">Flight<input name="flight"></label>
        ${vehicleFields()}
        <label class="f">Your name<input name="contact_name"></label><label class="f">Mobile for WhatsApp<input name="contact_phone" inputmode="tel"></label></div>
        <label class="f">Anything we should know<textarea name="notes" rows="2"></textarea></label><div class="acts"><button class="btn brick">Send request</button></div></form>
      ${quotes.length ? `<div class="panel"><h2>Waiting for a price or your answer</h2>${quotes.map((q) => `<div class="trip"><div><b>${when(q.pickup_at)}</b> <span class="r">${esc(q.ref)}</span><div class="r">${esc(q.pickup)} → ${esc(q.dropoff)}</div></div><div>${q.quote_pence ? money(q.quote_pence) : "pricing"}<div class="r">${q.status === "quoted" ? "answer on WhatsApp" : "with the office"}</div></div></div>`).join("")}</div>` : ""}
    </div><div class="stack">
      ${bal && me.accounts.terms_days ? `<div class="panel"><h2>Your account</h2><div class="sum"><span>Balance</span><b>${money(bal.owed_pence)}</b><span>Overdue</span><b>${money(Number(bal.overdue_1_30_pence) + Number(bal.overdue_31_60_pence) + Number(bal.overdue_60_plus_pence))}</b></div></div>` : ""}
      <div class="panel"><h2>Coming up</h2>${upcoming.map(tripRow).join("") || `<p class="note">No trips booked.</p>`}</div>
      <div class="panel"><h2>Past trips</h2>${past.map(tripRow).join("") || `<p class="note">None yet.</p>`}</div></div></div></main>`;
  $("#out").onclick = (e) => { e.preventDefault(); sb.auth.signOut(); };
  $("#acc")?.addEventListener("change", (e) => { S.portalIx = Number(e.target.value); renderPortal(); });
  wireVehicleFields($("#rq"));
  $("#rq").pickup.closest("label").insertAdjacentHTML("afterend", viaFields());
  wireVias($("#rq"));
  $("#rq").onsubmit = async (ev) => {
    ev.preventDefault(); const v = form(ev.target); delete v.via;
    try { const ref = must(await sb.rpc("request_trip", { p_account: me.account_id, p: { ...v, wants: wantsOf(ev.target), vias: viasOf(ev.target), pickup_at: fromLocalInput(v.pickup_at), return_at: fromLocalInput(v.return_at) } }));
      toast(`Request ${ref} sent. We'll come back to you with a price.`); renderPortal(); } catch (e) { toast(e.message, true); }
  };
}
