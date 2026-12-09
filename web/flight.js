// Flights: the customer's boarding card on the booking form, and live flight status in the office.
import { $, esc, dispatch, publicApi } from "./lib.js";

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
export function wireBoardingCard(f, slug) {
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
function setDateTime(inp, date, time) {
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

/** Shows live flight status in el for a job (kind "booking") or enquiry (kind "enquiry"). Never gets in the way if it fails. */
export async function showFlight(el, kind, id) {
  if (!el) return;
  el.innerHTML = `<span class="note">✈️ Checking the flight…</span>`;
  try {
    const r = await dispatch("flight_status", { kind, id });
    if (!el.isConnected) return;
    const card = r.card?.flight ? `<div class="note">From the customer's boarding card: ${esc(cardLine(r.card))}</div>` : "";
    el.innerHTML = r.ok ? `<div>${liveLine(r.live)}</div><div class="note">Checked ${tLondon(r.checked_at)}. <a href="#" data-fr>Check again</a></div>${card}`
      : `${card}<span class="note">✈️ ${esc(r.why ?? "No live flight status.")}</span>`;
    $("[data-fr]", el)?.addEventListener("click", (e) => { e.preventDefault(); showFlight(el, kind, id); });
  } catch (e) { el.innerHTML = `<span class="note">✈️ Live flight status not available (${esc(e.message)}).</span>`; }
}
