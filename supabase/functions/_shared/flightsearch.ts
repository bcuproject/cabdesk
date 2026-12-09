// Flight suggestions for customers who ask on WhatsApp ("I need a flight to Italy on the 20th").
// The message reader (reader.ts) works out where from, where to and when; this file asks the Travelpayouts / Aviasales
// Data API for the cheapest flights it has seen, and writes the reply with a booking link that carries the firm's
// partner marker, so a ticket bought through it earns commission. Nothing is booked or paid here.
//
// Prices come from searches made on Aviasales in the last 48 hours, so they are a guide: the link shows the live price.
//
// Secrets (Supabase > Edge Functions > Secrets, never in the code):
//   TRAVELPAYOUTS_TOKEN    API token (Travelpayouts > Profile > API token). Turns flight suggestions on.
//   TRAVELPAYOUTS_MARKER   partner ID (same page). Put on every booking link, so bookings are credited.
//   TRAVELPAYOUTS_TRS      optional: project ID. With it, links are made by the partner links API (short, tracked).
// A firm can switch it off with settings.flight_search = false. Default departure city: settings.flight_from or LON.

const env = (k: string) => Deno.env.get(k) ?? "";
export const canSearchFlights = () => env("TRAVELPAYOUTS_TOKEN") !== "" && env("TRAVELPAYOUTS_MARKER") !== "";

const API = "https://api.travelpayouts.com";
const SITE = "https://www.aviasales.com";
const SHOW = 3;                     // options sent to the customer

export interface FlightAsk {
  from: string[];        // IATA city or airport codes, e.g. ["LON"]
  to: string[];          // up to 3, e.g. ["ROM", "MIL"] for "Italy"
  to_name: string;       // as the customer said it, tidied: "Italy"
  date: string;          // YYYY-MM-DD, or "" if they haven't said
  return_date: string;   // YYYY-MM-DD or ""
  direct: boolean;       // only non-stop flights
  adults: number;
}

export interface Flight {
  from_city: string; to_city: string; from_airport: string; to_airport: string;
  airline: string; flight_number: string; departs: string;   // departs: ISO with the airport's own offset
  minutes: number; stops: number; price: number;              // price in whole pounds
  return_at: string; return_stops: number; link: string;
}

/** Tidies what Claude sent back: real-looking IATA codes and dates only. */
export function cleanAsk(a: any, home = "LON"): FlightAsk | null {
  if (!a || typeof a !== "object") return null;
  const codes = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => String(x ?? "").trim().toUpperCase())
    .filter((x) => /^[A-Z]{3}$/.test(x)).filter((x, i, all) => all.indexOf(x) === i).slice(0, 3);
  const day = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : "";
  const to = codes(a.to);
  if (!to.length) return null;
  const from = codes(a.from).slice(0, 2);
  const adults = Number.isInteger(a.adults) ? Math.max(1, Math.min(9, a.adults)) : 1;
  return {
    from: from.length ? from : [/^[A-Z]{3}$/.test(home) ? home : "LON"], to,
    to_name: String(a.to_name ?? "").trim().slice(0, 60) || to.join("/"),
    date: day(a.date), return_date: day(a.return_date), direct: a.direct === true, adults,
  };
}

/** Aviasales search page for a route and date, e.g. LON2012ROM1 (or LON2012ROM27121 with a return on 27 Dec). */
export function searchPath(from: string, to: string, date: string, ret: string, adults: number): string {
  const dm = (d: string) => `${d.slice(8, 10)}${d.slice(5, 7)}`;
  return `/search/${from}${dm(date)}${to}${ret ? dm(ret) : ""}${adults}`;
}

/** A new SubID for one reply's links: Travelpayouts reports a booking with it (letters and digits only). */
export const newCode = () => "wa" + crypto.randomUUID().replace(/-/g, "").slice(0, 14);

/** Adds the partner marker (and SubID, as marker.subid) to an Aviasales link; the links API is used instead when set up. */
export function withMarker(pathOrUrl: string, marker: string, subId = ""): string {
  const u = new URL(pathOrUrl, SITE);
  if (u.hostname !== "www.aviasales.com" && u.hostname !== "aviasales.com") return `${SITE}/`;   // only Aviasales links
  u.searchParams.set("marker", /^\w+$/.test(subId) ? `${marker}.${subId}` : marker);
  return u.toString();
}

/** Picks the cheapest options, one per flight, cheapest first. */
export function pickFlights(rows: any[], n = SHOW): Flight[] {
  const seen = new Set<string>(), out: Flight[] = [];
  const list = rows.filter((r) => r && Number(r.price) > 0 && typeof r.departure_at === "string")
    .sort((a, b) => Number(a.price) - Number(b.price));
  for (const r of list) {
    const key = `${r.airline}${r.flight_number}${String(r.departure_at).slice(0, 16)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      from_city: String(r.origin ?? ""), to_city: String(r.destination ?? ""),
      from_airport: String(r.origin_airport ?? r.origin ?? ""), to_airport: String(r.destination_airport ?? r.destination ?? ""),
      airline: String(r.airline ?? ""), flight_number: String(r.flight_number ?? ""), departs: r.departure_at,
      minutes: Number(r.duration_to ?? r.duration) || 0, stops: Number(r.transfers) || 0, price: Math.round(Number(r.price)),
      return_at: typeof r.return_at === "string" ? r.return_at : "", return_stops: Number(r.return_transfers) || 0,
      link: typeof r.link === "string" ? r.link : "",
    });
    if (out.length >= n) break;
  }
  return out;
}

type Fetch = typeof fetch;

async function pricesFor(f: Fetch, from: string, to: string, a: FlightAsk): Promise<any[]> {
  const q = new URLSearchParams({
    origin: from, destination: to, departure_at: a.date, currency: "gbp", sorting: "price",
    direct: String(a.direct), limit: "30", one_way: a.return_date ? "false" : "true",
  });
  if (a.return_date) q.set("return_at", a.return_date);
  const r = await f(`${API}/aviasales/v3/prices_for_dates?${q}`, {
    headers: { "X-Access-Token": env("TRAVELPAYOUTS_TOKEN") }, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`Travelpayouts ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return j?.success && Array.isArray(j.data) ? j.data : [];
}

/** The cheapest flights for what they asked, from every departure city to every destination (at most 6 look-ups). */
export async function searchFlights(a: FlightAsk, f: Fetch = fetch): Promise<Flight[]> {
  const pairs = a.from.flatMap((o) => a.to.map((d) => [o, d] as const)).filter(([o, d]) => o !== d).slice(0, 6);
  const got = await Promise.allSettled(pairs.map(([o, d]) => pricesFor(f, o, d, a)));
  for (const g of got) if (g.status === "rejected") console.error("flight search:", g.reason);
  if (got.every((g) => g.status === "rejected")) throw new Error("flight search failed");
  return pickFlights(got.flatMap((g) => g.status === "fulfilled" ? g.value : []));
}

/** Booking links with the partner marker: short tracked links when TRAVELPAYOUTS_TRS is set, else ?marker= links. */
export async function partnerLinks(urls: string[], f: Fetch = fetch, subId = ""): Promise<string[]> {
  const marker = env("TRAVELPAYOUTS_MARKER"), trs = env("TRAVELPAYOUTS_TRS");
  const plain = urls.map((u) => withMarker(u, marker, subId));
  if (!trs || !urls.length) return plain;
  try {
    const r = await f(`${API}/links/v1/create`, {
      method: "POST", signal: AbortSignal.timeout(5000),
      headers: { "X-Access-Token": env("TRAVELPAYOUTS_TOKEN"), "Content-Type": "application/json" },
      body: JSON.stringify({ trs: Number(trs) || trs, marker: Number(marker) || marker, shorten: true,
        links: urls.map((u) => ({ url: new URL(u, SITE).toString(), sub_id: subId || "whatsapp" })) }),
    });
    const j = await r.json();
    const links: any[] = j?.result?.links ?? [];
    return plain.map((p, i) => links[i]?.code === "success" && /^https:\/\//.test(links[i]?.partner_url ?? "") ? links[i].partner_url : p);
  } catch (e) {
    console.error("partner links:", e);
    return plain;
  }
}

// ---------- names for codes ----------
// The commonest ones are here; the rest come from Travelpayouts' own lists (fetched once per server start).
const AIRPORT_NAMES: Record<string, string> = {
  LHR: "Heathrow", LGW: "Gatwick", STN: "Stansted", LTN: "Luton", LCY: "London City", SEN: "Southend",
  BHX: "Birmingham", MAN: "Manchester", BRS: "Bristol", EMA: "East Midlands",
  FCO: "Rome Fiumicino", CIA: "Rome Ciampino", MXP: "Milan Malpensa", LIN: "Milan Linate", BGY: "Milan Bergamo",
  VCE: "Venice Marco Polo", TSF: "Venice Treviso", NAP: "Naples", PSA: "Pisa", FLR: "Florence", BLQ: "Bologna",
  CTA: "Catania", PMO: "Palermo", BRI: "Bari", CDG: "Paris Charles de Gaulle", ORY: "Paris Orly", AMS: "Amsterdam",
  MAD: "Madrid", BCN: "Barcelona", AGP: "Malaga", ALC: "Alicante", PMI: "Palma", FAO: "Faro", LIS: "Lisbon",
  DUB: "Dublin", ATH: "Athens", IST: "Istanbul", DXB: "Dubai", JFK: "New York JFK", EWR: "Newark",
};
const AIRLINE_NAMES: Record<string, string> = {
  BA: "British Airways", FR: "Ryanair", U2: "easyJet", EC: "easyJet", W6: "Wizz Air", W9: "Wizz Air UK", LS: "Jet2",
  VS: "Virgin Atlantic", AZ: "ITA Airways", VY: "Vueling", IB: "Iberia", AF: "Air France", KL: "KLM",
  LH: "Lufthansa", EI: "Aer Lingus", TP: "TAP Air Portugal", EK: "Emirates", QR: "Qatar Airways", TK: "Turkish Airlines",
  BY: "TUI", "2L": "Helvetic", LX: "Swiss", SN: "Brussels Airlines", A3: "Aegean", DY: "Norwegian",
};
let lists: Promise<{ airports: Record<string, string>; airlines: Record<string, string> }> | null = null;
function loadLists(f: Fetch) {
  lists ??= (async () => {
    const get = async (what: string) => {
      try {
        const r = await f(`${API}/data/en/${what}.json`, { signal: AbortSignal.timeout(4000) });
        return r.ok ? await r.json() as any[] : [];
      } catch { return []; }
    };
    const [ap, al] = await Promise.all([get("airports"), get("airlines")]);
    const airports: Record<string, string> = {}, airlines: Record<string, string> = {};
    for (const a of ap) if (a?.code && a?.name) airports[a.code] = String(a.name);
    for (const a of al) if (a?.code && a?.name) airlines[a.code] = String(a.name);
    if (!ap.length || !al.length) lists = null;          // try again next time
    return { airports, airlines };
  })();
  return lists;
}

// ---------- the reply ----------
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const hm = (iso: string) => /T(\d{2}:\d{2})/.exec(iso)?.[1] ?? "";             // the airport's own local time
const dur = (m: number) => m > 0 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${String(m % 60).padStart(2, "0")}m` : ""}` : "";
const stopsText = (n: number) => n === 0 ? "direct" : `${n} stop${n === 1 ? "" : "s"}`;

export interface FlightReply { text: string; airport: string }   // airport: where most options leave from, for the cab

/** Writes the WhatsApp reply: the options with booking links, a live-price note, and the offer of a cab. */
export function flightText(a: FlightAsk, flights: Flight[], links: string[], searchLink: string,
  names: { airports: Record<string, string>; airlines: Record<string, string> } = { airports: {}, airlines: {} }): FlightReply {
  const ap = (c: string) => AIRPORT_NAMES[c] ?? names.airports[c] ?? c;
  const al = (c: string) => AIRLINE_NAMES[c] ?? names.airlines[c] ?? c;
  const people = a.adults > 1 ? `, ${a.adults} adults` : "";
  const ret = a.return_date ? `, back ${dayName(a.return_date)}` : "";
  if (!flights.length) {
    return {
      airport: "",
      text: `I couldn't find recent prices for flights to ${a.to_name} on ${dayName(a.date)}${ret}. You can see every flight and the live prices here:\n${searchLink}\n\n🚕 Need a cab to the airport? Tell me where to pick you up and when, and I'll sort it.`,
    };
  }
  const lines = flights.map((f, i) => {
    const fn = f.flight_number ? ` ${f.airline}${f.flight_number}` : "";
    return [
      `*${i + 1}. ${al(f.airline)}${fn}*`,
      `${ap(f.from_airport)} (${f.from_airport}) → ${ap(f.to_airport)} (${f.to_airport})`,
      `Departs ${dayName(f.departs.slice(0, 10))} ${hm(f.departs)}${f.minutes ? `, ${dur(f.minutes)}` : ""}, ${stopsText(f.stops)}`,
      f.return_at ? `Back ${dayName(f.return_at.slice(0, 10))} ${hm(f.return_at)}, ${stopsText(f.return_stops)}` : "",
      `From *£${f.price}* per person${a.return_date ? " return" : ""}`,
      `Book: ${links[i]}`,
    ].filter(Boolean).join("\n");
  });
  // the airport for the cab: the one the cheapest option leaves from
  const airport = ap(flights[0].from_airport);
  return {
    airport,
    text: [
      `✈️ Cheapest flights to ${a.to_name}, ${dayName(a.date)}${ret}${people}:`,
      ...lines,
      `Prices are the lowest seen recently and can change; the link shows the live price. More options: ${searchLink}`,
      `🚕 Need a cab to the airport? Tell me where to pick you up and which flight you're taking, and I'll sort it.`,
    ].join("\n\n"),
  };
}

/** Everything in one go: search, links, names, reply. Throws if Travelpayouts can't be reached. */
export async function suggestFlights(a: FlightAsk, f: Fetch = fetch, subId = ""): Promise<FlightReply> {
  const flights = await searchFlights(a, f);
  const search = searchPath(a.from[0], a.to[0], a.date, a.return_date, a.adults);
  const [links, names] = await Promise.all([
    partnerLinks([...flights.map((x) => x.link || search), search], f, subId),
    loadLists(f),
  ]);
  return flightText(a, flights, links.slice(0, flights.length), links[links.length - 1], names);
}
