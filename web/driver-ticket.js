// "Add a flight" in the driver app: type the number, or send a picture of the ticket. CabDesk reads the flight off the picture and doesn't keep it
// (the driver function's read_ticket), as it does for passengers on the booking form (flight.js).
const PORT = { LHR: "Heathrow Airport", LGW: "Gatwick Airport", STN: "Stansted Airport", LTN: "Luton Airport", LCY: "London City Airport", SEN: "Southend Airport", BHX: "Birmingham Airport",
  EMA: "East Midlands Airport", MAN: "Manchester Airport", LPL: "Liverpool John Lennon Airport", BRS: "Bristol Airport" };
const terminal = (t) => t ? ` Terminal ${String(t).replace(/^t(erminal)?\s*/i, "")}` : "";
export const flightNo = (v) => { const no = String(v ?? "").replace(/\s+/g, "").toUpperCase(); return /^([A-Z]{2}|[A-Z]\d|\d[A-Z])\d{1,4}$/.test(no) ? no : null; };
const day = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
/** The day it lands. Much earlier on the clock than it left is the next morning, when the ticket doesn't say so */
const lands = (t) => t.arr_date || (t.date && t.dep_time && t.arr_time && parseInt(t.dep_time) - parseInt(t.arr_time) > 3 ? new Date(Date.parse(t.date) + 864e5).toISOString().slice(0, 10) : t.date);
/** What the ticket said, for the driver to check */
export const ticketWords = (t) => [t.flight || t.airline || "Flight", [t.from_name || t.from_iata, t.to_name || t.to_iata].filter(Boolean).join(" to "),
  t.arr_time ? `lands ${t.arr_time}${lands(t) ? ` ${day(lands(t))}` : ""}` : t.date ? day(t.date) : ""].filter(Boolean).join(", ");
/** The places and time of a booking of the driver's own, as the ticket has them */
export function ticketTrip(t) {
  if (PORT[t.to_iata]) return { pickup: PORT[t.to_iata] + terminal(t.arr_terminal), ...(t.arr_time && lands(t) ? { d: lands(t), t: t.arr_time } : {}) };
  return PORT[t.from_iata] ? { dropoff: PORT[t.from_iata] + terminal(t.dep_terminal), ...(t.date ? { d: t.date } : {}) } : {};
}

/** Small enough to send on a poor signal: a ticket reads fine at 1600 pixels */
async function shrink(file) {
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) throw new Error("Please choose a photo or a screenshot of the ticket.");
  const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = Object.assign(document.createElement("canvas"), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}

export const ticketBox = () => `<div class="tkt" style="margin-top:8px"><label class="btn alt" style="display:block;text-align:center;cursor:pointer">📷 Picture of the ticket<input type="file" accept="image/*" aria-label="Picture of the ticket" style="position:absolute;opacity:0;width:1px;height:1px"></label>
  <p class="note" data-tkt role="status">The flight is read from it. The picture isn't kept.</p></div>`;
/** api: the app's own. got: what to do with the flight. Nothing is saved until the driver says so */
export function wireTicket(root, { api, got }) {
  const input = root.querySelector(".tkt input"), msg = root.querySelector("[data-tkt]");
  const tell = (text, bad = false) => { msg.className = bad ? "err" : "note"; msg.textContent = text; };
  input.onchange = async () => {
    const file = input.files?.[0]; input.value = "";
    if (!file || input.disabled) return;
    input.disabled = true; tell("Reading the ticket…");
    try {
      const { ticket: t } = await api("read_ticket", { image: await shrink(file), mime: "image/jpeg" });
      if (!t?.found) return tell("There's no flight in that picture. Please type the number.", true);
      got(t); tell(`✅ ${ticketWords(t)}. ${t.flight ? "Check it before you save." : "The flight number isn't on it, so please type it."}`);
    } catch (e) { tell(e.message, true); }
    finally { input.disabled = false; }
  };
}

/** For a job from General Dispatcher. save(no) sends it there, and its error has words for the driver. pictures: only when signed in with a TaxiCode */
export function flightDialog({ esc, api, ref, now = "", pictures = true, save }) {
  const dlg = document.createElement("dialog"); dlg.setAttribute("aria-label", "Flight");
  dlg.innerHTML = `<form method="dialog"><h2>✈️ Flight for job ${esc(ref)}</h2><label class="f">Flight number<input name="flight" maxlength="8" autocomplete="off" value="${esc(now)}" placeholder="e.g. BA117" style="text-transform:uppercase"></label>${pictures ? ticketBox() : ""}
    <p class="note">You're told if it's early, late or cancelled, and when it lands. If it's 15 minutes or more out, your pickup time moves with it.</p>
    <p class="err" data-m role="alert"></p><div class="dlgacts"><button value="close" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">Save flight</button></div></form>`;
  document.body.append(dlg); dlg.addEventListener("close", () => dlg.remove()); dlg.showModal();
  const f = dlg.querySelector("form"), m = dlg.querySelector("[data-m]");
  if (pictures) wireTicket(dlg, { api, got: (t) => { f.flight.value = t.flight || ""; m.textContent = ""; } });
  f.onsubmit = async (ev) => {
    if (ev.submitter?.value === "close") return;
    ev.preventDefault();
    const no = flightNo(f.flight.value), b = f.querySelector('[value="save"]');
    if (!no) { m.textContent = "That doesn't look like a flight number. It's like BA117."; return; }
    b.disabled = true; m.textContent = "";
    try { await save(no); dlg.close(); } catch (e) { m.textContent = e.message; b.disabled = false; }
  };
}
