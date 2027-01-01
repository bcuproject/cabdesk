// What TfL, Ticketmaster and Skiddle say, made into what the driver app shows (news.ts asks them). Nothing here goes on the internet.
// deno-lint-ignore no-explicit-any
type Any = any;
export type Disruption = Any;

// ---------- TfL's road problems ----------
export interface TflItem { id: string; state: "live" | "planned"; event: boolean; closed: boolean; title: string; detail: string | null; road: string | null; lat: number; lng: number;
  severity: string | null; starts_at: string | null; ends_at: string | null }

// "Lane four (of four) closed" and a shut pavement or bus stop still leave a way through. A road called Park Lane doesn't count as a lane.
const PART = /\blanes?\b(?! \()|^\s*Lanes?\b|\b(?:[Ff]ootway|[Ff]ootpath|[Pp]avement|[Cc]ycle|[Bb]us stop|[Ss]tation (?:is|entrance)|[Hh]ard shoulder)\b/;
const SHUT = /\b(?:is|are|been|remains?|fully|completely|roads?|street|bridge|tunnel|carriageway)\s+(?:(?:currently|fully|completely|now|also|both)\s+)?closed\b/i;
const NOT = /\b(?:will be|to be|not|no longer|was|were|previously)\b[^.]*\bclosed\b|\bre-?open(?:ed)?\b/i;
const LANE = /\bLanes? (?:one|two|three|four|five|\d)\b/;
/** No way through, at least in one direction. TfL's own hasClosures is always false, so its streets and its words decide. */
export function closed(d: Disruption): boolean {
  const says = `${d?.currentUpdate ?? ""}. ${d?.comments ?? ""}`.split(/\.\s|\n/), part = (s: string) => PART.test(s) || LANE.test(s);
  if (says.some((s) => /\ball lanes (?:are |remain )?closed\b/i.test(s) || (SHUT.test(s) && !part(s) && !NOT.test(s)))) return true;
  // the streets can say Closed when it's one lane of them
  return (d?.streets ?? []).some((s: Any) => /^closed$/i.test(s?.closure ?? "")) && !says.some((s) => LANE.test(s) && SHUT.test(s));
}

const time = (x: unknown) => { const t = Date.parse(String(x ?? "")); return Number.isFinite(t) ? t : null; };
/** One problem as the app shows it, or null when it's over, has no place, or doesn't matter to a driver. */
export function tflItem(d: Disruption, now: number): TflItem | null {
  const m = String(d?.point ?? "").match(/^\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]$/), shut = closed(d);
  if (!d?.id || !m || (!shut && /^(?:minimal|no impact)$/i.test(d.severity ?? ""))) return null;
  let starts = time(d.startDateTime), ends = time(d.endDateTime);
  if (ends !== null && ends < now) return null;
  // Works only at night, say: the one on now, or the next
  const turns = (d.recurringSchedules ?? []).map((r: Any) => [time(r?.startTime), time(r?.endTime)]).filter(([a, b]: Any) => a !== null && b !== null).sort((a: Any, b: Any) => a[0] - b[0]);
  if (turns.length) {
    const next = turns.find(([, b]: Any) => b >= now);
    if (!next) return null;
    [starts, ends] = next;
  }
  const planned = starts !== null ? starts > now : d.status === "Scheduled";
  if (planned && starts === null) return null;   // nobody knows when
  const words = [...new Set([d.comments, d.currentUpdate].map((x) => String(x ?? "").replace(/\s+/g, " ").trim()).filter(Boolean))].join(" ");
  return { id: `tfl:${d.id}`, state: planned ? "planned" : "live", event: /event/i.test(d.category ?? ""), closed: shut, title: [d.category, d.subCategory].filter(Boolean).join(": ") || "Road disruption",
    detail: words.length > 300 ? `${words.slice(0, 297).trimEnd()}...` : words || null, road: typeof d.location === "string" ? d.location.replace(/^\[[^\]]*\]\s*/, "").trim() || null : null,
    lat: Number(m[2]), lng: Number(m[1]), severity: d.severity ?? null, starts_at: starts === null ? null : new Date(starts).toISOString(), ends_at: ends === null ? null : new Date(ends).toISOString() };
}

// ---------- events ----------
/** about: the finish is worked out from the kind of event, because nobody gave one. */
export interface Happening { id: string; title: string; venue: string; lat: number; lng: number; starts_at: string; ends_at: string; about: boolean; big: boolean; source: string }
// Thousands come out of these at once. Checked against the venue's name only.
const BIG = new RegExp(["^the o2(?: arena)?(?:,|$)", "^o2 arena", "wembley", "royal albert hall", "emirates stadium", "tottenham hotspur stadium", "stamford bridge", "london stadium", "selhurst park", "craven cottage",
  "twickenham", "allianz stadium", "alexandra palace", "ally pally", "excel london", "olympia", "eventim apollo", "brixton", "roundhouse", "hyde park", "the oval", "lord'?s",
  "coventry building society arena", "cbs arena", "coventry arena", "resorts world arena", "bp pulse live", "national exhibition centre", "^(?:the )?nec\\b", "utilita arena birmingham", "villa park", "st andrew'?s",
  "symphony hall", "edgbaston"].join("|"), "i");
const day = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const HOUR = 3600000;
function happening(x: Omit<Happening, "starts_at" | "ends_at" | "about" | "big">, start: number | null, end: number | null, lasts: number): Happening[] {
  if (start === null || !x.title || !x.venue || !x.lat || !x.lng || !Number.isFinite(x.lat) || !Number.isFinite(x.lng)) return [];
  const known = end !== null && end > start && end - start <= 12 * HOUR;
  return [{ ...x, starts_at: new Date(start).toISOString(), ends_at: new Date(known ? end : start + lasts * HOUR).toISOString(), about: !known, big: BIG.test(x.venue) }];
}

const B32 = "0123456789bcdefghjkmnpqrstuvwxyz";
/** A place as Ticketmaster takes it. */
export function geohash(lat: number, lng: number, length = 7) {
  const la = [-90, 90], ln = [-180, 180];
  let out = "";
  for (let i = 0, n = 0; i < length * 5; i++) {
    const r = i % 2 ? la : ln, v = i % 2 ? lat : lng, mid = (r[0] + r[1]) / 2, up = v >= mid;
    r[up ? 0 : 1] = mid; n = n * 2 + +up;
    if (i % 5 === 4) { out += B32[n]; n = 0; }
  }
  return out;
}
export function ticketmasterUrl(key: string, at: { lat: number; lng: number }, radius: number, now: number) {
  const t = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;
  return `https://app.ticketmaster.com/discovery/v2/events.json?${new URLSearchParams({ apikey: key, geoPoint: geohash(at.lat, at.lng), radius: String(radius), unit: "miles", countryCode: "GB", size: "199", sort: "date,asc",
    startDateTime: t(now - 6 * HOUR), endDateTime: t(now + 24 * HOUR) })}`;
}
export function ticketmasterEvents(j: Any): Happening[] {
  return (j?._embedded?.events ?? []).flatMap((e: Any) => {
    const v = e?._embedded?.venues?.[0], s = e?.dates?.start ?? {}, f = e?.dates?.end ?? {}, kind = e?.classifications?.[0]?.segment?.name;
    if (/^(?:cancell?ed|postponed)$/i.test(e?.dates?.status?.code ?? "") || s.timeTBA || s.noSpecificTime) return [];
    return happening({ id: `tm:${e.id}`, title: String(e.name ?? ""), venue: String(v?.name ?? ""), lat: Number(v?.location?.latitude), lng: Number(v?.location?.longitude), source: "Ticketmaster" },
      time(s.dateTime), f.approximate || f.noSpecificTime ? null : time(f.dateTime), kind === "Sports" ? 2 : kind === "Arts & Theatre" ? 2.5 : 3);
  });
}
export function skiddleEvents(j: Any): Happening[] {
  return (j?.results ?? []).flatMap((e: Any) => String(e?.cancelled ?? "0") === "1" ? [] :
    happening({ id: `sk:${e.id}`, title: String(e.eventname ?? ""), venue: String(e.venue?.name ?? ""), lat: Number(e.venue?.latitude), lng: Number(e.venue?.longitude), source: "Skiddle" }, time(e.startdate), time(e.enddate), 3));
}
const plain = (s: string) => s.toLowerCase().replace(/^the /, "").replace(/[^a-z0-9]/g, "");
/** Both lists as one: today's, not over yet, each event once, the first to finish at the top. */
export function merge(a: Happening[], b: Happening[], now: number): Happening[] {
  const out: Happening[] = [];
  for (const e of [...a, ...b]) {
    const from = Date.parse(e.starts_at);
    if (Date.parse(e.ends_at) < now || (from > now && day(from) !== day(now))) continue;
    // tickets for one show are often listed several times (VIP, parking, the other seller)
    const same = out.find((x) => plain(x.venue) === plain(e.venue) && Math.abs(Date.parse(x.starts_at) - from) <= 45 * 60000);
    if (!same) out.push({ ...e }); else if (same.about && !e.about) { same.ends_at = e.ends_at; same.about = false; }
  }
  return out.sort((x, y) => Date.parse(x.ends_at) - Date.parse(y.ends_at));
}
