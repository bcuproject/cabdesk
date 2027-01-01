// Flights for drivers who work the airports, with no job for them: what's landing at an airport, and how one flight stands.
// Every driver shares one saved copy (migration 112), which is looked up again only when a driver is looking and it's old. Booked pickups
// use the same plan with the flight service, so these stop at an allowance of their own:
//   FLIGHT_BOARD_MONTH   units a month, 2 a look-up (120 of the free plan's 400). A fifteenth of it a day at most
//   FLIGHT_BOARD_MIN     how old a list can be, in minutes (60)
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { askFlights, canCheckFlights, type FlightLive, flightLive, iso } from "./flights.ts";

const num = (k: string, d: number, lo: number) => { const n = Number(Deno.env.get(k) || d); return Number.isFinite(n) ? Math.max(lo, Math.round(n)) : d; };
export const AIRPORTS: Record<string, string> = { BHX: "Birmingham", LHR: "Heathrow", LGW: "Gatwick", STN: "Stansted", LTN: "Luton", LCY: "London City" };
/** Said as it is to the driver. */
export class BoardError extends Error {}

/** due: when it was meant to land. at: when it will, or did */
export interface Landing { no: string; from: string; due: string; at: string; state: "due" | "landed" | "cancelled" | "unsure" | "diverted"; terminal?: string; belt?: string }

/** AeroDataBox's arrivals, soonest first. Pure, for tests */
// deno-lint-ignore no-explicit-any
export function landings(out: any, now = Date.now()): Landing[] {
  const rows: Landing[] = [], seen = new Set<string>();
  for (const f of Array.isArray(out?.arrivals) ? out.arrivals : []) {
    const m = f.movement ?? f.arrival ?? {}, from = f.movement?.airport ?? f.departure?.airport ?? {}, status = String(f.status ?? "");
    const due = iso(m.scheduledTime), runway = iso(m.runwayTime), est = runway ?? iso(m.revisedTime) ?? iso(m.predictedTime), at = est ?? due, no = String(f.number ?? "").replace(/\s+/g, "").toUpperCase();
    if (!at || !no || f.isCargo === true || /^IsCodeshared$/i.test(f.codeshareStatus ?? "")) continue;
    const key = `${no} ${due ?? at}`; if (seen.has(key)) continue; seen.add(key);
    const state = /^cancell?ed$/i.test(status) ? "cancelled" : /^cancell?eduncertain$/i.test(status) ? "unsure" : /^diverted$/i.test(status) ? "diverted" : /^arrived$/i.test(status) || (runway && Date.parse(runway) <= now) ? "landed" : "due";
    rows.push({ no, from: String(from.name ?? from.iata ?? from.icao ?? "").slice(0, 60), due: due ?? at, at, state, ...(m.terminal ? { terminal: String(m.terminal).slice(0, 10) } : {}), ...(m.baggageBelt ? { belt: String(m.baggageBelt).slice(0, 10) } : {}) });
  }
  return rows.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
}

// The saved copy, looked up again if it's time. late: it's old, and the allowance has gone or the service didn't answer
async function shared<T>(admin: SupabaseClient, key: string, look: () => Promise<T>): Promise<{ info: T; checked_at: string; late: boolean }> {
  if (!canCheckFlights()) throw new BoardError("Live flights aren't switched on yet.");
  const month = num("FLIGHT_BOARD_MONTH", 120, 0);
  const { data: b, error } = await admin.rpc("flight_board_take", { p_key: key, p_fresh_min: num("FLIGHT_BOARD_MIN", 60, 5), p_day: Math.ceil(month / 15), p_month: month });
  if (error) throw error;
  if (b.go) {
    try {
      const info = await look(), checked_at = new Date().toISOString();
      const { error } = await admin.from("flight_boards").upsert({ key, info: info ?? false, checked_at });
      if (error) throw error;
      return { info, checked_at, late: false };
    } catch (e) { console.error("flight board:", key, (e as Error).message); if (b.checked_at == null) throw new BoardError("The flight service didn't answer. Try again in a few minutes."); }
  }
  if (b.checked_at == null) throw new BoardError(b.spent ? "That's all the flight look-ups for now. Try again tomorrow." : "Getting the flights. Try again in a moment.");
  return { info: (b.info || null) as T, checked_at: b.checked_at, late: b.go || b.spent };
}

/** What lands at an airport, from an hour ago to 11 hours ahead */
export async function arrivals(admin: SupabaseClient, airport: unknown) {
  const code = String(airport ?? "");
  if (!Object.hasOwn(AIRPORTS, code)) throw new BoardError("Choose an airport.");
  const r = await shared(admin, code, async () => landings(await askFlights(`/flights/airports/iata/${code}?offsetMinutes=-60&durationMinutes=720&withLeg=false&direction=Arrival&withCancelled=true&withCodeshared=false&withCargo=false&withPrivate=false&withLocation=false`)));
  return { airport: code, flights: r.info ?? [], checked_at: r.checked_at, late: r.late };
}

/** How one flight stands today */
export async function oneFlight(admin: SupabaseClient, flight: unknown) {
  const no = String(flight ?? "").replace(/\s+/g, "").toUpperCase(), now = new Date();
  if (!/^([A-Z]{2}|[A-Z]\d|\d[A-Z])\d{1,4}$/.test(no)) throw new BoardError("That doesn't look like a flight number. It's like BA117.");
  const r = await shared<FlightLive | null>(admin, `${no} ${now.toLocaleDateString("en-CA", { timeZone: "Europe/London" })}`, () => flightLive(no, now.toISOString()));
  return { no, flight: r.info, checked_at: r.checked_at, late: r.late };
}
