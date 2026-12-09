// Flights: the customer's boarding card on the booking form, the pickup time we suggest for a flight out (042),
// and live flight status in the office.
import { $, esc, dispatch, publicApi, viasOf } from "./lib.js";

const LONDON = /^(LHR|LGW|STN|LTN|LCY|SEN)$/;
const AIRPORT = { LHR: "Heathrow", LGW: "Gatwick", STN: "Stansted", LTN: "Luton", LCY: "London City Airport", SEN: "Southend Airport" };
const tLondon = (iso) => iso ? new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" }) : "";
const dShort = (ymd) => ymd ? new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "";
const place = (iata, name) => [name, iata && !String(name ?? "").includes(iata) ? iata : ""].filter(Boolean).join(" ");
const term = (t) => t ? (/^t/i.test(t) ? ` ${t.toUpperCase()}` : ` T${t}`) : "";

/** One line for what a boarding card said. */
export function cardLine(c) {
  if (!c?.flight && !c?.airline && !c?.from_iata && !c?.to_iata) return "";
  return `${c.flight || c.airline || "Flight"}${c.date ? ` · ${dShort(c.date)}` : ""} · ${place(c.from_iata, c.from_name)}${c.dep_time ? ` ${c.dep_time}` : ""} → ${place(c.to_iata, c.to_name)}${term(c.arr_terminal)}${c.arr_time ? ` ${c.arr_time}` : ""}`;
}

// ---------- booking form: upload a boarding card ----------
/** Shrink a photo before sending: boarding cards read fine at 1600px, and phones take 4000px pictures. */
async function shrink(file) {
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) throw new Error("Please choose a photo or screenshot.");
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const cv = Object.assign(document.createElement("canvas"), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/jpeg", 0.85).split(",")[1];
}

/** Adds "Got a boarding card?" to a booking form. Returns a function that gives the card details to send with it. */
export function wireBoardingCard(f, slug, onRead = () => {}) {
  let card = null;
  const flight = f.elements.flight;
  flight.closest("label").insertAdjacentHTML("beforebegin", `<div class="panel stack bcard" style="grid-column:1/-1">
    <div><b>Flying in or out?</b> Upload your boarding card or a screenshot of your flight and we'll fill in the details.</div>
    <div class="acts" style="justify-content:flex-start"><label class="btn alt sm" style="cursor:pointer">📷 Upload boarding card<input type="file" accept="image/*" hidden></label></div>
    <p class="note" data-bc role="status">We only keep the flight details, not the picture.</p></div>`);
  const box = f.querySelector(".bcard"), msg = box.querySelector("[data-bc]"), input = box.querySelector("input[type=file]");
  input.onchange = async () => {
    const file = input.files?.[0]; input.value = "";
    if (!file) return;
    msg.className = "note"; msg.textContent = "Reading your boarding card…";
    try {
      const r = await publicApi(null, { c: slug, card: await shrink(file), mime: "image/jpeg" });
      if (!r.found) { msg.className = "err"; msg.textContent = "We couldn't find a flight in that picture. Please type the flight number below."; return; }
      card = r; fill(f, r);
      msg.className = ""; msg.innerHTML = `✅ <b>${esc(cardLine(r))}</b><br><span class="note">Please check the details below before you send.</span>`;
      onRead(r);
    } catch (e) { msg.className = "err"; msg.textContent = e.message; }
  };
  return () => (card && flight.value.replace(/\s+/g, "").toUpperCase() === card.flight ? card : null);
}

/** Fill the form from the card. Only fills empty boxes, so nothing the customer typed is lost. */
function fill(f, c) {
  const set = (name, v) => { const el = f.elements[name]; if (el && v && !el.value) el.value = v; };
  f.elements.flight.value = c.flight;
  if (LONDON.test(c.to_iata)) {                      // landing in London: pick up at the airport when it lands
    set("pickup", `${AIRPORT[c.to_iata]}${c.arr_terminal ? ` Terminal ${c.arr_terminal.replace(/^t(erminal)?\s*/i, "")}` : ""}`);
    if (c.date && c.arr_time && !f.elements.pickup_at.value) setDateTime(f.elements.pickup_at, c.arr_date || c.date, c.arr_time);
  } else if (LONDON.test(c.from_iata)) {             // flying out of London: drop off at the airport (they pick the time)
    set("dropoff", `${AIRPORT[c.from_iata]}${c.dep_terminal ? ` Terminal ${c.dep_terminal.replace(/^t(erminal)?\s*/i, "")}` : ""}`);
  }
}

/** Set a date-and-time box, including the date box and hour/minute lists shown in its place (lib.js). */
export function setDateTime(inp, date, time) {
  const [h, m] = time.split(":");
  const box = inp.nextElementSibling?.classList.contains("dt") ? inp.nextElementSibling : null;
  if (!box) { inp.value = `${date}T${time}`; return; }
  const [d, hh, mm] = [box.querySelector("[type=date]"), ...box.querySelectorAll("select")];
  for (const [s, v] of [[hh, h], [mm, m]]) {
    if (![...s.options].some((o) => o.value === v)) s.add(new Option(v, v));   // e.g. 16:37, off the 5-minute steps
    s.value = v;
  }
  d.value = date;
  d.dispatchEvent(new Event("change", { bubbles: true }));                     // lib.js copies it into the real box
}

// ---------- booking form: the pickup time we suggest for a flight out of London ----------
const FLIGHT_NO = /^[A-Z0-9]{2,3}\d{1,5}[A-Z]?$/;
const TO_AIRPORT = /heathrow|gatwick|stansted|luton airport|london city airport|southend airport|\bLHR\b|\bLGW\b|\bSTN\b|\bLTN\b|\bLCY\b/i;
const ymdLondon = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/London" });

/**
 * Under "When?": for a trip to a London airport with a boarding card or flight number, asks the server for the pickup
 * time that gets them there in time (departure − 2 or 3 hours − drive − spare) and offers "Use 06:00".
 * who() gives {c} or {k}; getCard() the boarding card read, if any; isAsap() whether ASAP is picked.
 * Returns a function to call when something changes outside the form's own boxes (a boarding card was read).
 */
export function wirePickupPlan(f, who, getCard, isAsap = () => false) {
  const at = f.elements.pickup_at, box = document.createElement("div");
  box.className = "panel stack plan hide"; box.setAttribute("role", "status"); box.style.marginTop = "8px";
  at.closest("label").after(box);
  let seq = 0, timer = 0, plan = null, why = "", lastKey = "";
  let check = null;
  const show = () => {
    if (!plan) { box.innerHTML = why ? `<span class="note">✈️ ${esc(why)}</span>` : ""; box.classList.toggle("hide", !why); return; }
    const chosen = isAsap() ? Date.now() : at.value ? Date.parse(at.value) : NaN, want = Date.parse(plan.pickup_at);
    const same = Math.abs(chosen - want) < 60000, level = same ? "ok" : check?.level ?? "";
    box.classList.remove("hide");
    box.style.borderColor = level === "late" ? "var(--c1, #c8371e)" : level === "tight" ? "#e0a100" : "";
    box.innerHTML = `${level === "late" || level === "tight" ? `<div class="${level === "late" ? "err" : ""}" style="${level === "tight" ? "color:#8a5a00;" : ""}font-weight:700">${level === "late" ? "⚠️" : "🕒"} ${esc(check.text)}</div>` : ""}
      <div${level === "late" || level === "tight" ? ` class="note"` : ""}>✈️ ${esc(plan.text)}</div>
      ${plan.assumed ? `<div class="note">We've assumed a flight within Europe. For a long-haul flight, allow another hour.</div>` : ""}
      ${same ? `<div><span class="pill ok">✅ Pickup set to ${tLondon(plan.pickup_at)}</span></div>`
        : `<div class="acts" style="justify-content:flex-start"><button type="button" class="btn brick sm" data-use>Use ${tLondon(plan.pickup_at)} on ${esc(dShort(ymdLondon(plan.pickup_at)))}</button></div>`}
      ${level === "ok" && check && !same ? `<div class="note">✅ Leaving then, you'd get to ${esc(plan.airport)} about ${tLondon(check.arrive_at)}: in good time.</div>` : ""}`;
    box.querySelector("[data-use]")?.addEventListener("click", () => { setDateTime(at, ymdLondon(plan.pickup_at), tLondon(plan.pickup_at)); show(); });
  };
  const run = async () => {
    const card = getCard(), flight = f.elements.flight.value.replace(/\s+/g, "").toUpperCase(), dropoff = f.elements.dropoff.value;
    if (!TO_AIRPORT.test(dropoff) || !(card?.dep_time || FLIGHT_NO.test(flight))) { plan = null; why = ""; lastKey = ""; show(); return; }
    const chosen = isAsap() ? new Date() : at.value ? new Date(at.value) : null;
    const ask = { pickup: f.elements.pickup.value, dropoff, vias: viasOf(f), card, flight, date: card?.date || at.value.slice(0, 10),
      at: chosen && !isNaN(chosen) ? new Date(Math.round(chosen / 300000) * 300000).toISOString() : null };
    const key = JSON.stringify(ask);
    if (key === lastKey) { show(); return; }
    lastKey = key;
    const n = ++seq;
    if (!plan) { box.classList.remove("hide"); box.innerHTML = `<span class="note">✈️ Working out the best pickup time for your flight…</span>`; }
    try {
      const r = await publicApi(null, { ...who(), plan: ask });
      if (n !== seq) return;
      plan = r.ok ? r.plan : null; check = r.ok ? r.check ?? null : null; why = r.ok ? "" : r.why ?? ""; show();
    } catch { if (n === seq) { plan = null; why = ""; show(); } }
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(run, 700); };
  const watch = (e) => {
    const n = e.target.name;
    if (["pickup", "dropoff", "via", "flight"].includes(n)) soon();
    else if (n === "pickup_at" || e.target.closest?.(".dt")) { show(); soon(); }   // new time: check it against the flight
  };
  f.addEventListener("input", watch); f.addEventListener("change", watch);
  return run;
}

// ---------- office: live flight status ----------
function liveLine(live) {
  const s = String(live.status ?? "Unknown"), late = live.delay_min ?? 0;
  const lateText = late >= 10 ? ` <span class="pill need">${late} min late</span>` : late <= -10 ? ` <span class="pill ok">${-late} min early</span>` : "";
  const landed = live.actual_arr || /^(Arrived|Landed)/i.test(s);
  const when = landed ? `Landed ${tLondon(live.actual_arr ?? live.est_arr)}` : /cancel/i.test(s) ? `<b>Cancelled</b>` : /divert/i.test(s) ? `<b>Diverted</b>`
    : live.est_arr ? `Due ${tLondon(live.est_arr)}${live.sched_arr && tLondon(live.est_arr) !== tLondon(live.sched_arr) ? ` (was ${tLondon(live.sched_arr)})` : ""}`
    : live.sched_arr ? `Due ${tLondon(live.sched_arr)} (scheduled)` : esc(s);
  const where = [live.arr_terminal ? `Terminal ${esc(live.arr_terminal)}` : "", live.baggage ? `bags belt ${esc(live.baggage)}` : ""].filter(Boolean).join(", ");
  return `<b>✈️ ${esc(live.flight)}</b> ${esc(live.from_iata ?? "")} → ${esc(live.to_iata ?? "")}: ${when}${lateText}${where ? ` · ${where}` : ""}
    <span class="note"> · ${esc(s)}${live.actual_dep ? `, took off ${tLondon(live.actual_dep)}` : ""}</span>`;
}

/** Office: the pickup time we'd suggest for a flight out, and a warning if the job's time is later than that. */
function planLine(p) {
  if (!p?.ok) return "";
  const x = p.plan, c = p.check;
  const flag = c?.level === "late" ? ` <span class="pill need">may miss check-in: gets there ${tLondon(c.arrive_at)}, closes ${tLondon(c.close_at)}</span>`
    : c?.level === "tight" ? ` <span class="pill">tight: gets there ${tLondon(c.arrive_at)}, ${c.before_min} min before the flight</span>` : "";
  return `<div style="margin-top:4px">🕒 <b>Suggested pickup ${tLondon(x.pickup_at)}</b> <span class="note">· at ${esc(x.airport)} by ${tLondon(x.arrive_by)}
    (${x.checkin_min / 60} h before the ${tLondon(x.dep_at)} flight${x.assumed ? ", Europe assumed" : x.long_haul ? ", long-haul" : ""}), ${x.drive_min} min drive, ${x.margin_min} min spare</span>${flag}</div>`;
}
/** Office: what the delay check has done to an airport pickup. */
function watchLine(w, pickupAt) {
  if (!w || !w.moved_min) return "";
  const late = w.moved_min > 0 ? `${w.moved_min} min late` : `${-w.moved_min} min early`;
  return pickupAt && Date.parse(pickupAt) !== Date.parse(w.first_pickup)
    ? `<div class="note">🔁 Flight ${late}: pickup moved automatically from ${tLondon(w.first_pickup)}. The driver was told.</div>`
    : `<div class="note">✈️ Flight ${late}: the driver was told (pickup time not moved).</div>`;
}

/** Shows live flight status in el for a job (kind "booking") or enquiry (kind "enquiry"). Never gets in the way if it fails. */
export async function showFlight(el, kind, id, pickupAt = null) {
  if (!el) return;
  el.innerHTML = `<span class="note">✈️ Checking the flight…</span>`;
  try {
    const r = await dispatch("flight_status", { kind, id });
    if (!el.isConnected) return;
    const card = r.card?.flight ? `<div class="note">From the customer's boarding card: ${esc(cardLine(r.card))}</div>` : "";
    el.innerHTML = (r.ok ? `<div>${liveLine(r.live)}</div><div class="note">Checked ${tLondon(r.checked_at)}. <a href="#" data-fr>Check again</a></div>${card}`
      : `${card}<span class="note">✈️ ${esc(r.why ?? "No live flight status.")}</span>`) + planLine(r.plan) + watchLine(r.watch, pickupAt);
    $("[data-fr]", el)?.addEventListener("click", (e) => { e.preventDefault(); showFlight(el, kind, id); });
  } catch (e) { el.innerHTML = `<span class="note">✈️ Live flight status not available (${esc(e.message)}).</span>`; }
}
