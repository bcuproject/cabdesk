// Checks a trip's places against the free map data (migration 053, loaded by the "Map data" workflow):
//  - a street ("43 Derby Road, Birmingham"): is there a road of that name in that town? If not, and one name there is
//    clearly the closest ("Dovey Road"), we can ask "Did you mean Dovey Road?"; else ask them to spell it.
//  - a place name with no street ("Sweet Spot, Coventry"): a shop, pub, club, station... of that name in that town
//    on OpenStreetMap becomes its address ("Sweet Spot, Far Gosford Street, Coventry").
// The customer's own past places win for place names (never changed) and rank first among similar streets; a street
// is still checked even if they've used it, since that past request may have been misheard. A town that
// isn't loaded is never questioned. Map data: Contains OS data © Crown copyright and database right;
// © OpenStreetMap contributors (ODbL).
import { AIRPORTS, postcodeOf } from "./fare.ts";
import { pick } from "./phone_call.ts";

export interface MapTrip { pickup: string; dropoff: string; vias: string[]; postcodes: { pickup: string; dropoff: string; vias: string[] } }
/** A street near what we heard: d letters apart, sd sounds apart, mine if the customer has used it, km from the other end. */
export interface Similar { name: string; score?: number; d: number; sd?: number; mine?: boolean; km?: number | null }
/** found with street/venue: a place name was said before the street ("peppers far gosford street"), place is its match. */
export interface StreetCheck { known: boolean; found?: boolean; pc_district?: string; similar?: Similar[]; street?: string; venue?: string; place?: PlaceHit | null }
export interface PlaceHit { name: string; kind?: string; housenumber?: string; street?: string; town?: string; district?: string; postcode?: string; s: number }
/** The two lookups (the database functions map_check_street and map_find_place); injectable for tests. */
export interface MapLookups {
  street: (street: string, town: string, known: string[], near: string) => Promise<StreetCheck | null>;
  place: (name: string, town: string) => Promise<PlaceHit[]>;
}
/** A street we couldn't find: the question to ask, the key so we ask only once, and a line for the office. */
export interface Missing { key: string; heard: string; town: string; guess: string; ask: string; note: string }

const ROAD = /\b(road|rd|street|st|lane|ln|avenue|ave|close|cl|drive|dr|way|crescent|cres|grove|place|pl|terrace|tce|gardens|gdns|court|hill|walk|row|square|sq|parade|green|rise|mews|park|view|vale|boulevard|wharf|end|croft|fields|meadow|road east|road west|road north|road south|cresc|crs|cr|clo|drv|grv|gro|gr|wy|wk|wlk|mws|pk|pde|grn|hl|mt|ter|terr|ct|crt|gdn|blvd|hwy|cft|fld|flds)\.?$/i;
const STREET_END = /\b(road|rd|street|st|lane|avenue|ave|close|drive|crescent|terrace|gardens|mews)\.?$/i;
const NOT_A_VENUE = /\b(station|airport|terminal|hospital|town cent(re|er)|city cent(re|er)|university|home|my house)\b/i;

/** "43 Derby Road, Moseley, Birmingham B13 9XX" -> venue "", number "43", street "Derby Road", town "Birmingham". */
export function partsOf(place: string): { venue: string; number: string; street: string; town: string } {
  const bits = place.replace(/["“”‘’]/g, "").split(",").map((b) => b.trim()).filter(Boolean);
  const out = { venue: "", number: "", street: "", town: "" };
  if (!bits.length) return out;
  if (bits.length > 1) {
    const last = bits.at(-1)!;
    const pc = postcodeOf(last);
    const town = (pc ? last.toUpperCase().replace(/\s*[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\s*$/, "") : last).trim();
    if (town && !STREET_END.test(town) && !/^\d/.test(town)) { out.town = town.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\B\w+/g, (w) => w.toLowerCase()); bits.pop(); }
    else if (!town) bits.pop();
  }
  for (const b of bits) {
    const m = b.match(/^(\d+[a-z]?(?:\s*-\s*\d+[a-z]?)?)\s+(.+)$/i);
    const name = m ? m[2] : b;
    if (!out.street && ROAD.test(name) && !/\d/.test(name)) { out.street = name; out.number = m ? m[1] : ""; }
    else if (!out.venue && !out.street && !/\d/.test(b)) out.venue = b;
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Is this place one the customer has used before (in the known-places text the reader gets)? */
export function isKnown(place: string, known: string): boolean {
  const p = norm(place);
  return !!p && known.split("\n").some((l) => l.startsWith("- ") && norm(l.slice(2)) === p);
}

/** The one clear match for a place name, or null: a close name, and no other place nearly as close somewhere else. */
export function bestPlace(name: string, hits: PlaceHit[]): PlaceHit | null {
  const [a, b] = hits.filter((h) => h.street);
  if (!a || a.s < 0.6 || norm(a.name).length < 3) return null;
  if (b && b.s > a.s - 0.1 && norm(b.street ?? "") !== norm(a.street ?? "")) return null;   // two different places
  return a;
}

/**
 * The one or two streets they most likely meant. The database scores each street in the town from 0 to 1 (sound and
 * spelling, scaled to the name's length, plus a bonus for the customer's own streets: migration 057) and lists the
 * best first. We offer the top one when it scores OFFER or more and is clearly ahead, the top two when they're within
 * TIE of each other, and none ([]: they're asked to spell it) when nothing scores OFFER.
 * The office's address test (web/whatsapp.js) shows the same.
 */
export const OFFER = 0.55, TIE = 0.05;
export function guesses(similar: Similar[] = []): string[] {
  const [a, b] = similar;
  if (!a || (a.score ?? 0) < OFFER) return [];
  return b && (b.score ?? 0) >= OFFER && (b.score ?? 0) >= (a.score ?? 0) - TIE ? [a.name, b.name] : [a.name];
}

/** "Dovey Road" / "Dovey Road or Davey Road" */
const either = (names: string[]) => names.join(" or ");

/**
 * Checks every stop. Returns the trip with any place names turned into addresses (and their postcodes for pricing),
 * and the streets that weren't found in their town, in trip order.
 */
export async function checkTrip<T extends MapTrip>(trip: T, known: string, look: MapLookups, homeTown = ""): Promise<{ trip: T; missing: Missing[] }> {
  const stops = [trip.pickup, ...trip.vias, trip.dropoff];
  const mine = [...new Set(known.split("\n").filter((l) => l.startsWith("- ")).map((l) => partsOf(l.slice(2)).street).filter(Boolean))].slice(0, 40);
  const streetOf = (i: number) => partsOf(stops[i] ?? "").street;
  const pcs = [trip.postcodes.pickup, ...trip.vias.map((_, i) => trip.postcodes.vias[i] ?? ""), trip.postcodes.dropoff];
  const results = await Promise.all(stops.map(async (place, i) => {
    if (!place || AIRPORTS.test(place)) return null;
    const p = partsOf(place);
    if (!p.town) p.town = homeTown.trim();          // no town given: the firm's home town
    try {
      // a place name they've used before keeps its address; a street is always checked, as a past request may
      // itself have been misheard ("Beccary Street" went in once, then was offered back as a known place)
      if (p.venue && !p.street && !NOT_A_VENUE.test(p.venue)) {
        if (isKnown(place, known)) return null;
        const hit = bestPlace(p.venue, await look.place(p.venue, p.town));
        if (!hit) return null;
        const town = hit.town || p.town;
        const where = `${hit.housenumber ? `${hit.housenumber} ` : ""}${hit.street}`;
        return { i, place: [hit.name, where, town].filter(Boolean).join(", "), pc: postcodeOf(hit.postcode ?? "") };
      }
      if (p.street && p.town) {
        const r = await look.street(p.street, p.town, mine, streetOf(i === 0 ? stops.length - 1 : 0));
        if (r?.known && r.found && r.street && r.venue) {
          // "Peppers Far Gosford Street": the street is real, and the words before it are a place on it
          const title = (v: string) => v.replace(/\b\w/g, (c) => c.toUpperCase());
          const name = r.place?.name || title(r.venue);
          const num = r.place?.housenumber || p.number;
          return { i, place: [name, `${num ? `${num} ` : ""}${r.street}`, p.town].join(", "), pc: postcodeOf(r.place?.postcode ?? "") };
        }
        // the same street with its spaces as the map has them ("Lakeview Road" is Lake View Road)
        if (r?.known && r.found && r.street && !r.venue && r.street !== p.street) return { i, place: place.replace(p.street, r.street), pc: "" };
        if (!r?.known || r.found) return null;
        const guess = either(guesses(r.similar));
        const heard = p.street.replace(/\b\w/g, (c) => c.toUpperCase());
        const miss: Missing = {
          key: `${norm(p.street)}|${norm(p.town)}`, heard, town: p.town, guess,
          ask: guess ? pick([`Just to check, I can't find ${heard} in ${p.town}. Did you mean ${guess}?`,
              `Hmm, I can't see ${heard} in ${p.town}. Was it ${guess}?`, `I'm not finding ${heard} in ${p.town}. Is it ${guess}?`,
              `Just checking, I can't see ${heard} in ${p.town}. Do you mean ${guess}?`])
            : pick([`Hmm, I can't find ${heard} in ${p.town}. Could you spell the street name for me, letter by letter?`,
              `I'm not finding ${heard} in ${p.town}. Could you spell that street for me, letter by letter?`]),
          note: `⚠ Street not found on the map: ${heard}, ${p.town}${guess ? ` (maybe ${guess}?)` : ""}`,
        };
        return { i, miss };
      }
    } catch (e) { console.error("map check:", (e as Error).message); }
    return null;
  }));
  const out = { ...trip, vias: [...trip.vias], postcodes: { ...trip.postcodes, vias: [...trip.postcodes.vias] } };
  const missing: Missing[] = [];
  for (const r of results) {
    if (!r) continue;
    if ("miss" in r) { missing.push(r.miss!); continue; }
    const last = stops.length - 1;
    const pc = r.pc || pcs[r.i];
    if (r.i === 0) { out.pickup = r.place!; out.postcodes.pickup = pc; }
    else if (r.i === last) { out.dropoff = r.place!; out.postcodes.dropoff = pc; }
    else { out.vias[r.i - 1] = r.place!; out.postcodes.vias[r.i - 1] = pc; }
  }
  return { trip: out, missing };
}

/** The lookups against the database (service role). */
export function dbLookups(db: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }): MapLookups {
  return {
    street: async (street, town, known, near) => {
      const { data, error } = await db.rpc("map_check_street", { p_street: street, p_town: town, p_known: known, p_near: near });
      return error ? null : data as StreetCheck;
    },
    place: async (name, town) => {
      const { data, error } = await db.rpc("map_find_place", { p_name: name, p_town: town });
      return error || !Array.isArray(data) ? [] : data as PlaceHit[];
    },
  };
}
