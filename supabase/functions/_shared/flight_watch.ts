// Flight delays on airport pickups (migration 042). Runs every 10 minutes (pg_cron calls the "flights" function).
// For each booked job picked up at a London airport in the next 6 hours that has a flight number:
//  * looks the flight up (flights.ts: cached per firm + flight + date; every 15 minutes within 3 hours of pickup,
//    hourly before that), and remembers the landing time it first saw (flight_watch)
//  * when the landing time moves by 15 minutes or more, moves the pickup by the same amount (unless the firm has
//    switched that off), and tells the driver (app alert + WhatsApp) and the office (a note on the job)
//  * when it lands, is cancelled or diverted, tells the driver once
//  * optionally WhatsApps the passenger when the pickup moves (Settings: off unless switched on)
// If the office changes the pickup by hand, that becomes the new starting point: we never undo the office.
// Every query is pinned to the job's firm.
import { inWindow, WhatsAppClient } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { airportOf, hhmm, rules } from "./airport.ts";
import { canCheckFlights, flightStatus, type FlightLive } from "./flights.ts";
import { pushDriver } from "./push.ts";

const AHEAD_H = 6;          // watch pickups up to this far ahead
const BEHIND_H = 3;         // ...and this long after the (moved) pickup, while the passenger may still be waiting
export const MOVE_MIN = 15; // move the pickup when the landing time has moved this much since we last moved it
const EARLIEST_MIN = 20;    // never move a pickup to less than this from now (an early landing)

export interface Watch {
  booking_id: string; company_id: string; flight: string;
  first_landing: string | null; first_pickup: string; our_pickup: string;
  landing: string | null; status: string | null; moved_min: number; told: string[];
}

/** The landing time we go by: actual, else expected, else scheduled. */
export const landingOf = (l: FlightLive) => l.actual_arr ?? l.est_arr ?? l.sched_arr ?? null;
const ended = (s: string) => /cancel/i.test(s) ? "cancelled" : /divert/i.test(s) ? "diverted" : "";
const landed = (l: FlightLive) => !!l.actual_arr || /^(Arrived|Landed)/i.test(l.status ?? "");

/**
 * What to do with one job, given what we remembered and the flight now. Pure, for tests.
 * pickupNow: the job's pickup time in the database now.
 */
export function decide(w: Watch | null, pickupNow: string, live: FlightLive, movePickup: boolean, now = new Date()) {
  const landing = landingOf(live);
  // first look, or the office moved the pickup by hand: start again from here
  const base: Watch = !w || Date.parse(w.our_pickup) !== Date.parse(pickupNow)
    ? { ...(w ?? { booking_id: "", company_id: "", flight: live.flight, told: [] as string[], status: null }),
        first_landing: w ? landing : (live.sched_arr ?? landing), first_pickup: pickupNow, our_pickup: pickupNow, landing, moved_min: 0,
        told: w?.told ?? [] } as Watch
    : { ...w, landing };
  base.status = live.status ?? null;
  const out = { watch: base, move: null as null | { from: string; to: string; late_min: number }, event: "" as "" | "landed" | "cancelled" | "diverted" };

  const end = ended(live.status ?? "");
  if (end && !base.told.includes(end)) { out.event = end; return out; }
  if (end) return out;
  if (landed(live) && !base.told.includes("landed")) out.event = "landed";
  if (!landing || !base.first_landing) return out;
  const late = Math.round((Date.parse(landing) - Date.parse(base.first_landing)) / 60_000);   // since we first looked
  if (Math.abs(late - base.moved_min) < MOVE_MIN) return out;
  base.moved_min = late;
  if (!movePickup) { out.move = { from: pickupNow, to: pickupNow, late_min: late }; return out; }   // tell, don't move
  const want = Math.round(late / 5) * 5;
  const to = Math.max(Date.parse(base.first_pickup) + want * 60_000, Math.ceil((+now + EARLIEST_MIN * 60_000) / 300_000) * 300_000);
  if (to === Date.parse(pickupNow)) return out;
  out.move = { from: pickupNow, to: new Date(to).toISOString(), late_min: late };
  base.our_pickup = out.move.to;
  return out;
}

/** Text the driver: app alert, and WhatsApp when they've messaged the firm in the last 24 hours (a free message). */
async function tellDriver(admin: SupabaseClient, company: string, driverId: string, title: string, body: string, tag: string) {
  await pushDriver(admin, company, driverId, { title, body, tag, urgent: true }).catch(() => 0);
  const { data: d } = await admin.from("drivers").select("phone,is_test,wa_last_inbound").eq("id", driverId).eq("company_id", company).maybeSingle();
  if (!d || d.is_test || /^4477009009\d\d$/.test(d.phone ?? "") || !inWindow(d.wa_last_inbound)) return;
  const { data: lines } = await admin.rpc("line_of_company", { c: company });
  const line = (lines as { token: string; phone_number_id: string }[] | null)?.[0];
  if (!line) return;
  try {
    const r = await new WhatsAppClient({ token: line.token, phoneNumberId: line.phone_number_id }).text(d.phone, `*${title}*\n${body}`);
    await admin.from("wa_log").insert({ company_id: company, direction: "out", wa_id: d.phone, kind: "flight.driver", body: `${title}: ${body}`.slice(0, 2000), wa_message_id: r.messageId });
  } catch (e) { console.error("flight driver whatsapp:", e); }
}

/** The passenger, only while their WhatsApp chat is open (no template needed) and only if the firm switched it on. */
async function tellPassenger(admin: SupabaseClient, company: string, enquiryId: string | null, text: string) {
  if (!enquiryId) return;
  const { data: e } = await admin.from("enquiries").select("contact_phone,is_test").eq("id", enquiryId).eq("company_id", company).maybeSingle();
  if (!e?.contact_phone || e.is_test || /^4477009009\d\d$/.test(e.contact_phone)) return;
  const { data: chat } = await admin.from("chats").select("last_inbound").eq("company_id", company).eq("wa_id", e.contact_phone).maybeSingle();
  if (!inWindow(chat?.last_inbound)) return;
  const { data: lines } = await admin.rpc("line_of_company", { c: company });
  const line = (lines as { token: string; phone_number_id: string }[] | null)?.[0];
  if (!line) return;
  try {
    const r = await new WhatsAppClient({ token: line.token, phoneNumberId: line.phone_number_id }).text(e.contact_phone, text);
    await admin.from("wa_log").insert({ company_id: company, direction: "out", wa_id: e.contact_phone, kind: "flight.customer", body: text.slice(0, 2000), wa_message_id: r.messageId });
  } catch (err) { console.error("flight passenger whatsapp:", err); }
}

async function addNote(admin: SupabaseClient, company: string, bookingId: string, line: string) {
  const stamp = new Date().toLocaleString("en-GB", { timeZone: "Europe/London", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const { data: p } = await admin.from("booking_private").select("notes").eq("company_id", company).eq("booking_id", bookingId).maybeSingle();
  const notes = [p?.notes, `${line} [auto ${stamp}]`].filter(Boolean).join("\n").slice(-4000);
  if (p) await admin.from("booking_private").update({ notes }).eq("company_id", company).eq("booking_id", bookingId);
  else await admin.from("booking_private").insert({ company_id: company, booking_id: bookingId, notes });
}

/** One run over every firm. Returns a short summary for the log. */
export async function watchFlights(admin: SupabaseClient, now = new Date()) {
  if (!canCheckFlights()) return { checked: 0, why: "AERODATABOX_KEY not set" };
  const from = new Date(+now - BEHIND_H * 3600_000).toISOString(), to = new Date(+now + AHEAD_H * 3600_000).toISOString();
  const { data: jobs, error } = await admin.from("bookings").select("id,company_id,ref,pickup,pickup_at,flight,enquiry_id,status,is_test")
    .in("status", ["booked", "allocated"]).not("flight", "is", null).gte("pickup_at", from).lte("pickup_at", to).limit(500);
  if (error) throw error;
  const todo = (jobs ?? []).filter((j) => !j.is_test && airportOf(j.pickup) && String(j.flight).trim());
  if (!todo.length) return { checked: 0 };
  const firms = [...new Set(todo.map((j) => j.company_id))];
  const { data: cos } = await admin.from("companies").select("id,settings").in("id", firms);
  const settingsOf = new Map((cos ?? []).map((c) => [c.id, c.settings ?? {}]));
  const { data: rows } = await admin.from("flight_watch").select("*").in("booking_id", todo.map((j) => j.id));
  const watchOf = new Map((rows ?? []).map((w) => [w.booking_id, w as Watch]));
  let checked = 0, moved = 0, told = 0;

  for (const j of todo) {
    const c = j.company_id, r = rules(settingsOf.get(c));
    if (!r.alerts) continue;
    try {
      const { data: e } = j.enquiry_id ? await admin.from("enquiries").select("flight_info").eq("id", j.enquiry_id).eq("company_id", c).maybeSingle() : { data: null };
      const card = (e as any)?.flight_info;
      const flight = String(j.flight).replace(/\s+/g, "").toUpperCase();
      const date = card?.flight === flight ? card.date : undefined;
      const hoursAway = (Date.parse(j.pickup_at) - +now) / 3600_000;
      const s = await flightStatus(admin, c, flight, j.pickup_at, date, hoursAway > 3 ? 60 : 15);
      checked++;
      if (!s.ok) continue;
      const live = (s as any).live as FlightLive;
      const { data: cabs } = await admin.from("booking_cabs").select("id,driver_id,on_way_at,arrived_at,pob_at").eq("company_id", c).eq("booking_id", j.id).neq("status", "cancelled");
      const drivers = [...new Set((cabs ?? []).map((x) => x.driver_id as string).filter(Boolean))];
      const started = (cabs ?? []).some((x) => x.on_way_at || x.arrived_at || x.pob_at);   // a driver is on the way: leave the time alone

      const w = watchOf.get(j.id) ?? null;
      const d = decide(w ? { ...w, told: w.told ?? [] } : null, j.pickup_at, live, r.movePickup, now);
      if (started) { d.move = null; d.watch.our_pickup = j.pickup_at; }
      const watch = { ...d.watch, booking_id: j.id, company_id: c, flight };
      const due = landingOf(live);

      if (d.move) {
        const late = d.move.late_min, word = late >= 0 ? `${late} min late` : `${-late} min early`;
        const changed = d.move.to !== d.move.from;
        if (changed) {
          // only if nobody changed it in the meantime
          const { data: upd } = await admin.from("bookings").update({ pickup_at: d.move.to }).eq("id", j.id).eq("company_id", c).eq("pickup_at", j.pickup_at).select("id");
          if (!upd?.length) continue;
          moved++;
        }
        const line = changed
          ? `✈️ ${flight} now due ${due ? hhmm(due) : "?"} (${word}): pickup moved ${hhmm(d.move.from)} → ${hhmm(d.move.to)}.`
          : `✈️ ${flight} now due ${due ? hhmm(due) : "?"} (${word}). Pickup left at ${hhmm(d.move.from)} (moving it is switched off).`;
        await addNote(admin, c, j.id, line);
        for (const dr of drivers) {
          await tellDriver(admin, c, dr, changed ? `${j.ref}: flight ${word}, pickup now ${hhmm(d.move.to)}` : `${j.ref}: flight ${word}`,
            changed ? `${flight} is now due ${due ? hhmm(due) : "later"}. Your pickup at ${j.pickup} is moved from ${hhmm(d.move.from)} to ${hhmm(d.move.to)}.`
              : `${flight} is now due ${due ? hhmm(due) : "later"}. The pickup is still ${hhmm(d.move.from)}: check with the office.`, `flight-${j.id}`);
          told++;
        }
        if (changed && r.tellCustomer) {
          await tellPassenger(admin, c, j.enquiry_id, `✈️ We're tracking your flight ${flight}: it's now due ${due ? hhmm(due) : "later"}. `
            + `We've moved your pickup (${j.ref}) to ${hhmm(d.move.to)} and your driver knows. No need to do anything.`);
        }
        await admin.from("audit_log").insert({ company_id: c, action: "flight.moved", details: { ref: j.ref, flight, from: d.move.from, to: d.move.to, late_min: late } }).then(() => {}, () => {});
      }
      if (d.event) {
        watch.told = [...(watch.told ?? []), d.event];
        const title = d.event === "landed" ? `${j.ref}: ${flight} has landed` : `${j.ref}: ${flight} ${d.event.toUpperCase()}`;
        const where = [live.arr_terminal ? `Terminal ${live.arr_terminal}` : "", live.baggage ? `bags belt ${live.baggage}` : ""].filter(Boolean).join(", ");
        const body = d.event === "landed" ? `Landed ${hhmm(live.actual_arr ?? due ?? now)}${where ? `, ${where}` : ""}. Pickup at ${j.pickup}.`
          : `The flight is ${d.event}. Please wait for the office before going.`;
        if (d.event !== "landed") await addNote(admin, c, j.id, `⚠ ✈️ ${flight} ${d.event.toUpperCase()}: driver told to wait for the office.`);
        for (const dr of drivers) { await tellDriver(admin, c, dr, title, body, `flight-${d.event}-${j.id}`); told++; }
      }
      await admin.from("flight_watch").upsert({ ...watch, checked_at: now.toISOString() }, { onConflict: "booking_id" });
    } catch (err) {
      console.error(`flight watch ${j.ref}:`, err);
    }
  }
  return { checked, moved, told };
}
