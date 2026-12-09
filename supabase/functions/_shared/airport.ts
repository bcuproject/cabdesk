// Airport trips and booking notice. Pure rules (no database, no network) so they can be tested on their own.
//  rules(settings)      the firm's settings for these, with the defaults filled in (companies.settings)
//  noticeProblem(...)   a pickup sooner than the firm's minimum notice: the earliest time it can do instead
//  driveMinutes(...)    door to airport at that time of day, from road miles (London speeds; no live traffic)
//  planPickup(...)      for a trip TO a London airport: the pickup time that gets them there in time for their flight
// Settings (Settings > "Airport trips and notice" in the office):
//  min_notice_minutes      0 = take any time, else at least this long between booking and pickup
//  airport_short_hours     be at the airport this long before a flight within Europe (default 2)
//  airport_long_hours      ...and before a long-haul flight (default 3)
//  airport_margin_minutes  spare time added to the drive (default 15)
//  checkin_close_short_minutes  check-in / bag drop closes this long before a flight in Europe (default 45)
//  checkin_close_long_minutes   ...and before a long-haul flight (default 60)
//  flight_alerts           false = don't check flights for delays (default on)
//  flight_move_pickup      false = tell the driver and office about a delay but leave the pickup time (default on)
//  flight_tell_customer    true = also WhatsApp the passenger when the pickup moves (default off)

export interface Pt { lat: number; lng: number }
export interface Rules {
  noticeMin: number; shortH: number; longH: number; marginMin: number; closeShortMin: number; closeLongMin: number;
  alerts: boolean; movePickup: boolean; tellCustomer: boolean;
}

const num = (v: unknown, d: number, lo: number, hi: number) => {
  if (v === null || v === undefined || v === "") return d;
  const x = Number(v);
  return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d;
};
export function rules(st: Record<string, unknown> | null | undefined): Rules {
  const s = st ?? {};
  return {
    noticeMin: Math.round(num(s.min_notice_minutes, 0, 0, 2880)),
    shortH: num(s.airport_short_hours, 2, 0.5, 6), longH: num(s.airport_long_hours, 3, 0.5, 8),
    marginMin: Math.round(num(s.airport_margin_minutes, 15, 0, 120)),
    closeShortMin: Math.round(num(s.checkin_close_short_minutes, 45, 0, 240)), closeLongMin: Math.round(num(s.checkin_close_long_minutes, 60, 0, 240)),
    alerts: s.flight_alerts !== false, movePickup: s.flight_move_pickup !== false, tellCustomer: s.flight_tell_customer === true,
  };
}

// ---------- London clock ----------
/** Wall-clock London date + time → UTC ISO string, or "" if not a real time. */
export function londonToUtc(date: string, time: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return "";
  const [y, mo, d] = date.split("-").map(Number), [h, mi] = time.split(":").map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return "";
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // London is UTC+0 or UTC+1: find the offset at that moment
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(guess));
  const lh = Number(parts.find((p) => p.type === "hour")?.value), lm = Number(parts.find((p) => p.type === "minute")?.value);
  let off = (lh * 60 + lm) - (h * 60 + mi);
  if (off > 720) off -= 1440; if (off < -720) off += 1440;
  const t = new Date(guess - off * 60_000);
  const check = new Date(Date.UTC(y, mo - 1, d)).getUTCDate() === d;
  return check ? t.toISOString() : "";
}
export const hhmm = (iso: string | number | Date) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
export const londonDate = (iso: string | number | Date) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const dayWord = (iso: string, now: Date) => {
  const d = londonDate(iso), t = londonDate(now), tm = londonDate(+now + 86400000);
  return d === t ? "today" : d === tm ? "tomorrow" : new Date(iso).toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short" });
};
function londonClock(at: number) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(new Date(at));
  const h = Number(parts.find((p) => p.type === "hour")?.value), wd = parts.find((p) => p.type === "weekday")?.value ?? "";
  return { h, weekend: wd === "Sat" || wd === "Sun" };
}

// ---------- minimum notice ----------
/** "1 hour's", "90 minutes'", "2 hours'" (as in "... notice") */
export function noticeWords(min: number) {
  if (min === 60) return "1 hour's";
  return min % 60 === 0 ? `${min / 60} hours'` : `${min} minutes'`;
}
const GRACE_MIN = 5;   // the customer took a few minutes to fill the form in
/** The earliest pickup this firm takes from now (to the next 5 minutes). */
export const earliestPickup = (noticeMin: number, now = new Date()) => new Date(Math.ceil((+now + noticeMin * 60_000) / 300_000) * 300_000).toISOString();
/** null if the pickup is fine, else the earliest time and a line for the customer. */
export function noticeProblem(pickupIso: string, r: Pick<Rules, "noticeMin">, now = new Date()): { earliest: string; text: string } | null {
  if (!r.noticeMin) return null;
  const at = Date.parse(pickupIso);
  if (!Number.isFinite(at) || at >= +now + (r.noticeMin - GRACE_MIN) * 60_000) return null;
  const earliest = earliestPickup(r.noticeMin, now);
  return { earliest, text: `We need at least ${noticeWords(r.noticeMin)} notice, so the earliest pickup is ${hhmm(earliest)} ${dayWord(earliest, now)}.` };
}

// ---------- London airports ----------
export const LONDON_AIRPORTS: Record<string, { name: string; pt: Pt; test: RegExp }> = {
  LHR: { name: "Heathrow", pt: { lat: 51.4700, lng: -0.4543 }, test: /heathrow|\bLHR\b/i },
  LGW: { name: "Gatwick", pt: { lat: 51.1537, lng: -0.1821 }, test: /gatwick|\bLGW\b/i },
  STN: { name: "Stansted", pt: { lat: 51.8860, lng: 0.2389 }, test: /stansted|\bSTN\b/i },
  LTN: { name: "Luton", pt: { lat: 51.8747, lng: -0.3683 }, test: /luton airport|\bLTN\b/i },
  LCY: { name: "London City Airport", pt: { lat: 51.5048, lng: 0.0495 }, test: /london city airport|city airport|\bLCY\b/i },
  SEN: { name: "Southend Airport", pt: { lat: 51.5703, lng: 0.6933 }, test: /southend airport|\bSEN\b/i },
};
/** The London airport a place is, or "" ("Heathrow Terminal 5" → LHR). */
export function airportOf(place: string): string {
  for (const [code, a] of Object.entries(LONDON_AIRPORTS)) if (a.test.test(String(place ?? ""))) return code;
  return "";
}
export const terminalOf = (place: string) => String(place ?? "").match(/\b(?:terminal|T)\s*(\d|north|south)\b/i)?.[1] ?? "";

// ---------- drive time ----------
/** Road miles between two points (straight line x 1.3, as for fares). */
export const roadMiles = (a: Pt, b: Pt) => {
  const r = (x: number) => (x * Math.PI) / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return (2 * 6371 * Math.asin(Math.sqrt(h)) * 1.3) / 1.609;
};
/** Average town speed (mph) leaving at that London time: slowest in the weekday rush hours, quickest at night. */
export function townMph(at: number) {
  const { h, weekend } = londonClock(at);
  if (h >= 22 || h < 6) return 23;
  if (weekend) return h < 8 ? 20 : 15;
  if ((h >= 7 && h < 10) || (h >= 16 && h < 19)) return 11;
  if (h >= 19) return 17;
  if (h < 7) return 18;
  return 14;
}
const TOWN_MILES = 6;   // the first miles are town streets; after that it's mostly A-roads and motorway, nearly twice as quick
/** Minutes from the door to the airport drop-off, leaving at `at`: 10 minutes to load up and drop off, plus the drive. */
export function driveMinutes(miles: number, at: number) {
  const town = townMph(at), open = Math.min(40, town * 1.8);
  const a = Math.min(miles, TOWN_MILES), b = Math.max(0, miles - TOWN_MILES);
  return Math.round(10 + (a / town) * 60 + (b / open) * 60);
}

// ---------- the suggested pickup ----------
export interface Plan {
  pickup_at: string;      // suggested pickup (UTC ISO, to 5 minutes)
  arrive_by: string;      // be at the airport by
  dep_at: string;         // flight departs (scheduled)
  airport: string;        // "Heathrow"
  terminal: string;
  flight: string;
  long_haul: boolean;
  assumed: boolean;       // long-haul or not wasn't known: Europe assumed
  checkin_min: number; drive_min: number; margin_min: number; miles: number;
  stops: number;          // stops on the way (5 minutes each)
  close_min: number;      // check-in closes this long before the flight
  text: string;           // one line for the customer
}
export interface PlanIn {
  route: Pt[];            // pickup, then any stops (the airport is added at the end)
  airport: string;        // LHR, LGW...
  terminal?: string;
  dep_at: string;         // scheduled departure, UTC ISO
  long_haul: boolean | null;
  flight?: string;
}
/** Works backwards from the flight: departure − airport time − margin − drive time. */
export function planPickup(p: PlanIn, r: Pick<Rules, "shortH" | "longH" | "marginMin"> & Partial<Pick<Rules, "closeShortMin" | "closeLongMin">>): Plan | null {
  const a = LONDON_AIRPORTS[p.airport], dep = Date.parse(p.dep_at);
  if (!a || !Number.isFinite(dep) || !p.route.length) return null;
  const pts = [...p.route, a.pt];
  const miles = pts.slice(1).reduce((n, q, i) => n + roadMiles(pts[i], q), 0);
  const stops = Math.max(0, p.route.length - 1);
  const long = p.long_haul === true, checkin = Math.round((long ? r.longH : r.shortH) * 60);
  const arriveBy = dep - checkin * 60_000;
  // the drive depends on when they leave, which depends on the drive: guess, then work it out again from the guess
  let drive = driveMinutes(miles, arriveBy - 60 * 60_000) + 5 * stops;
  drive = driveMinutes(miles, arriveBy - (r.marginMin + drive) * 60_000) + 5 * stops;
  const pickup = Math.floor((arriveBy - (r.marginMin + drive) * 60_000) / 300_000) * 300_000;
  const term = p.terminal ? (/^\d$/.test(p.terminal) ? ` T${p.terminal}` : ` ${p.terminal[0].toUpperCase()}${p.terminal.slice(1).toLowerCase()} Terminal`) : "";
  const hrs = checkin % 60 === 0 ? `${checkin / 60} hour${checkin === 60 ? "" : "s"}` : `${checkin} minutes`;
  const text = `${p.flight ? `Flight ${p.flight}` : "Your flight"} leaves ${a.name}${term} at ${hhmm(dep)}. To be there by ${hhmm(arriveBy)} `
    + `(${hrs} before${long ? ", long-haul" : ""}), with about ${drive} minutes' drive and ${r.marginMin} minutes to spare, we suggest pickup at ${hhmm(pickup)}.`;
  return {
    pickup_at: new Date(pickup).toISOString(), arrive_by: new Date(arriveBy).toISOString(), dep_at: new Date(dep).toISOString(),
    airport: a.name, terminal: p.terminal ?? "", flight: p.flight ?? "", long_haul: long, assumed: p.long_haul === null,
    checkin_min: checkin, drive_min: drive, margin_min: r.marginMin, miles: Math.round(miles * 100) / 100, stops,
    close_min: long ? r.closeLongMin ?? 60 : r.closeShortMin ?? 45, text,
  };
}

// ---------- the time the passenger picked: will they make it? ----------
export interface Check {
  level: "ok" | "tight" | "late";   // ok: there by the recommended time; tight: before check-in closes; late: after it closes
  arrive_at: string;                 // when they'd get to the airport
  before_min: number;                // that long before the flight
  close_at: string;                  // check-in closes
  drive_min: number;
  text: string;                      // for the customer ("" when ok)
}
const span = (min: number) => min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}` : `${Math.max(0, min)} min`;
/** Leaving at atIso: when they'd reach the airport, and whether that's fine, tight or after check-in closes. */
export function judgePickup(p: Plan, atIso: string): Check | null {
  const at = Date.parse(atIso), dep = Date.parse(p.dep_at);
  if (!Number.isFinite(at)) return null;
  const drive = driveMinutes(p.miles, at) + 5 * (p.stops ?? 0);
  const arrive = at + drive * 60_000, close = dep - (p.close_min ?? 45) * 60_000;
  const before = Math.round((dep - arrive) / 60_000);
  const level = arrive <= Date.parse(p.arrive_by) ? "ok" : arrive <= close ? "tight" : "late";
  const text = level === "ok" ? ""
    : level === "tight"
    ? `Leaving at ${hhmm(at)}, you'd get to ${p.airport} about ${hhmm(arrive)}, ${span(before)} before your flight. That's tighter than we'd suggest: we'd pick you up at ${hhmm(p.pickup_at)}.`
    : `You may miss check-in: leaving at ${hhmm(at)}, you'd get to ${p.airport} about ${hhmm(arrive)}, and check-in usually closes about ${hhmm(close)}. We'd suggest pickup at ${hhmm(p.pickup_at)}.`;
  return { level, arrive_at: new Date(arrive).toISOString(), before_min: before, close_at: new Date(close).toISOString(), drive_min: drive, text };
}

/** Long-haul from the timetable: more than 4½ hours in the air. null if we can't tell. */
export function longHaulFromTimes(depIso?: string, arrIso?: string): boolean | null {
  const d = Date.parse(depIso ?? ""), a = Date.parse(arrIso ?? "");
  return Number.isFinite(d) && Number.isFinite(a) && a > d ? a - d > 4.5 * 3600_000 : null;
}
