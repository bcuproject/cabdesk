// The suggested pickup for a trip to a London airport, from what we know about the flight: the customer's boarding
// card, or the flight number looked up (AeroDataBox, cached per firm + flight + date, see flights.ts).
// Used by the booking page (public), the WhatsApp reader and the office (dispatch). Every lookup is for one firm.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { airportOf, type Check, judgePickup, londonToUtc, longHaulFromTimes, type Plan, planPickup, type Pt, rules, terminalOf } from "./airport.ts";
import { type Geocode, postcodeOf, postcodesIo } from "./fare.ts";
import { canCheckFlights, flightStatus } from "./flights.ts";

export interface PlanAsk {
  pickup: string; dropoff: string; vias?: string[];
  card?: Record<string, any> | null;     // boarding card as read (CardInfo or enquiries.flight_info)
  flight?: string | null;                 // flight number typed
  date?: string | null;                   // YYYY-MM-DD the trip is on (for a typed flight number)
  at?: string | null;                     // the pickup time they picked (UTC ISO): checked against the flight
}
export type PlanResult = { ok: true; plan: Plan; check: Check | null } | { ok: false; why: string };

const FLIGHT = /^[A-Z0-9]{2,3}\d{1,5}[A-Z]?$/;

/** The suggested pickup, or why there isn't one. lookups: false never calls AeroDataBox (only the card is used). */
export async function planFor(admin: SupabaseClient, company: string, settings: Record<string, unknown> | null | undefined, a: PlanAsk,
  opts: { lookups?: boolean; geocode?: Geocode } = {}): Promise<PlanResult> {
  const airport = airportOf(a.dropoff);
  if (!airport) return { ok: false, why: "Not a trip to a London airport." };
  const flight = String(a.flight ?? a.card?.flight ?? "").replace(/\s+/g, "").toUpperCase();
  const card = a.card && (!a.flight || !a.card.flight || flight === a.card.flight) ? a.card : null;
  let dep = "", long: boolean | null = null, term = terminalOf(a.dropoff);

  // 1. the boarding card: departure date and time, local time at a London airport
  if (card?.date && card?.dep_time && (!card.from_iata || airportOf(card.from_iata))) {
    dep = londonToUtc(card.date, card.dep_time);
    long = card.long_haul === true || card.long_haul === "yes" ? true : card.long_haul === false || card.long_haul === "no" ? false : null;
    term ||= String(card.dep_terminal ?? "").replace(/^t(erminal)?\s*/i, "");
  }
  // 2. the flight number, looked up (only when the firm has live flight status switched on)
  if (!dep && FLIGHT.test(flight) && opts.lookups !== false && canCheckFlights()) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(a.date ?? "") ? a.date! : card?.date;
    if (!date) return { ok: false, why: "Which day is the flight?" };
    const s = await flightStatus(admin, company, flight, `${date}T12:00:00Z`, date).catch((e) => ({ ok: false as const, why: (e as Error).message }));
    if (!s.ok) return { ok: false, why: s.why ?? "Flight not found." };
    const live = (s as any).live;
    if (live.from_iata && airportOf(live.from_iata) !== airport) return { ok: false, why: `${flight} leaves from ${live.from_iata}, not ${airport}.` };
    dep = live.sched_dep ?? "";
    long = longHaulFromTimes(live.sched_dep, live.sched_arr);
  }
  if (!dep) return { ok: false, why: flight ? "We don't know when the flight leaves." : "No flight details yet." };
  if (Date.parse(dep) < Date.now()) return { ok: false, why: "That flight has already left." };

  // where they leave from: every place needs a postcode (or is a London airport)
  const geo = opts.geocode ?? postcodesIo;
  const pts: Pt[] = [];
  for (const place of [a.pickup, ...(a.vias ?? [])]) {
    const ap = airportOf(place);
    const pc = postcodeOf(place);
    const pt = ap ? null : pc ? await geo(pc) : null;
    if (!pt) return { ok: false, why: "Add the pickup postcode and we'll suggest a pickup time." };
    pts.push(pt);
  }
  const plan = planPickup({ route: pts, airport, terminal: term, dep_at: dep, long_haul: long, flight }, rules(settings));
  if (!plan) return { ok: false, why: "We couldn't work out a pickup time." };
  return { ok: true, plan, check: a.at ? judgePickup(plan, a.at) : null };
}
