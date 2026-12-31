// Does a passenger's private message ask for a cab at a clear day and time? "John, can you pick me up next Friday at 5pm?" → that time. Anything that could be read
// two ways is null, because a wrong time is worse than none: no day, two times, or "at 5" without morning, afternoon, am or pm. Fixed rules: no message leaves here to be read.
import { londonTime } from "./taxicode_tools.ts";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"], MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const ROAD = "(?!\\s+(?:street|st|road|rd|avenue|ave|close|lane|way|drive|court|place|gardens?|terrace|square)\\b)";
const HOURS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const ASKS = /\b(?:pick(?:ing)?\s*(?:me|us|him|her|them|my|up)|pick-?up|collect|book(?:ing|ed)?|taxi|cab|ride|lift|drive\s+(?:me|us)|drop\s+(?:me|us)|take\s+(?:me|us|my)|get\s+(?:me|us)|(?:are|r)\s+(?:you|u)\s+(?:free|available|about|around|working)|you\s+(?:free|available)|availab\w+|need\s+(?:you|to\s+(?:go|get|be))|can\s+(?:you|u)\s+(?:do|come|be))\b/i;
const NOT = /\b(?:cancel\w*|no longer|don'?t need|do not need|can'?t make|won'?t need|thank(?:s| you) for)\b/i;

const ymd = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const plus = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const real = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d, 12)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null; };

/** The time as ISO, or null when it isn't clear, has passed, or is over a year away. */
export function whenAsked(message: string, now = Date.now()): string | null {
  if (!ASKS.test(message) || NOT.test(message)) return null;
  const today = ymd(now), year = Number(today.slice(0, 4)), days = new Set<string>(), named = new Set<number>(), times = new Set<string>();
  let bad = false, coming = false;   // coming: a weekday by itself, which may be today
  let s = ` ${message.toLowerCase().replace(/[’`]/g, "'").replace(/\bgood\s+(?:morning|afternoon|evening|night)\b/g, " ").replace(/£\s*\d+(?:[.,]\d+)?/g, " ").replace(/\b(?:tmrw|tmw|tomoz|tommorow|tommorrow|tomorow|2moro)\b/g, "tomorrow").replace(/\b(?:tonite|2nite)\b/g, "tonight")} `;
  const take = (re: RegExp, f: (m: RegExpMatchArray) => void) => { s = s.replace(re, (...m) => { f(m as unknown as RegExpMatchArray); return " , "; }); };
  const add = (d: string | null) => { if (d) days.add(d); else bad = true; };
  /** A date without a year is the next one to come */
  const date = (d: number, m: number, y?: string) => { if (y) return add(real(Number(y.length === 2 ? `20${y}` : y), m, d)); const a = real(year, m, d); add(a && a >= today ? a : real(year + 1, m, d)); };

  // ---- the day ----
  take(/\bday after tomorrow\b/g, () => add(plus(today, 2)));
  take(/\btomorrow\b/g, () => add(plus(today, 1)));
  take(/\btoday\b/g, () => add(today));
  s = s.replace(/\b(?:tonight|this (morning|afternoon|evening))\b/g, (_, part) => { add(today); return part ?? "night"; });   // the part of the day is still needed below
  const month = (w: string) => MONTHS.indexOf(w.slice(0, 3)) + 1;
  take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH})\\b${ROAD}(?:,?\\s+(20\\d\\d)\\b)?`, "g"), (m) => date(Number(m[1]), month(m[2]), m[3]));
  take(new RegExp(`\\b(${MONTH})\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\b(?![:.]\\d|\\s*[ap]\\.?m)(?:,?\\s+(20\\d\\d)\\b)?`, "g"), (m) => date(Number(m[2]), month(m[1]), m[3]));
  take(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(20\d\d|\d\d))?(?![\d/])/g, (m) => date(Number(m[1]), Number(m[2]), m[3]));   // day first, as in the UK
  take(new RegExp(`\\bthe\\s+(\\d{1,2})(?:st|nd|rd|th)\\b${ROAD}`, "g"), (m) => {
    const d = Number(m[1]), [y, mo] = today.split("-").map(Number); let found: string | null = null;
    for (let i = 0; i < 3 && !found; i++) { const a = real(y + Math.floor((mo - 1 + i) / 12), (mo - 1 + i) % 12 + 1, d); if (a && a >= today) found = a; }
    add(found);
  });
  const nth = (w: string) => DAYS.findIndex((d) => d.startsWith(w.slice(0, 3)));
  take(new RegExp(`\\b(?:(next|this|on|coming)\\s+)?(${DAYS.join("|")}|mon|tues?|wed|thur?s?|fri)\\b(\\s+(?:next\\s+)?week)?${ROAD}|\\b(next|this|on)\\s+(sat|sun)\\b`, "g"), (m) => {
    const n = nth(m[2] ?? m[5]), ahead = (n - weekday(today) + 7) % 7;
    if (m[3]) { bad = true; return; }                                                   // "Friday week": people mean different things
    named.add(n);
    if ((m[1] ?? m[4]) === "next") add(plus(today, 7 - (weekday(today) + 6) % 7 + (n + 6) % 7));   // the one in next week, Monday to Sunday
    else if (!days.size) { coming = ahead === 0; add(plus(today, ahead)); }                // "Friday 8 January": the date says which
  });
  if (/\b(?:next week|every|each|daily|weekly|weekdays)\b/.test(s)) bad = true;
  if (bad || days.size !== 1) return null;
  let day = [...days][0];
  if (named.size > 1 || (named.size === 1 && weekday(day) !== [...named][0])) return null;   // the day and the date don't agree

  // ---- the time ----
  const parts = new Set([...s.matchAll(/\b(morning|afternoon|evening|night)\b/g)].map((m) => m[1])), part = parts.size === 1 ? [...parts][0] : null;
  const clock = (h: number, m: number, half?: string, zero = false) => {
    if (h > 23 || m > 59) return void (bad = true);
    if (half) { if (h > 12 || h < 1) return void (bad = true); h = h % 12 + (half[0] === "p" ? 12 : 0); }
    else if (h >= 1 && h <= 12 && !zero) {
      if (part === "morning" && h < 12) { /* as it is */ } else if (part === "afternoon" && (h === 12 || h <= 6)) h = h % 12 + 12;
      else if (part === "evening" && h >= 4 && h < 12) h += 12; else if (part === "night" && h >= 6 && h < 12) h += 12; else return void (bad = true);
    }
    times.add(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
  };
  const HALF = "(?:\\s*([ap])\\.?\\s?m\\b\\.?)", hour = (w: string) => (HOURS.indexOf(w) + 1) || Number(w), H = `(\\d{1,2}|${HOURS.join("|")})`;
  take(new RegExp(`\\b(half|quarter|ten|twenty|five|10|20|5)\\s+(past|to)\\s+${H}\\b${HALF}?`, "g"), (m) => {
    const n = { half: 30, quarter: 15, ten: 10, twenty: 20, five: 5 }[m[1]] ?? Number(m[1]), h = hour(m[3]);
    if (h < 1 || h > 12 || (m[2] === "to" && n === 30)) return void (bad = true);
    if (m[2] === "past") return clock(h, n, m[4]);
    if (h === 12 || h === 1) return void (bad = true);                                   // "quarter to one pm" crosses noon
    clock(h - 1, 60 - n, m[4]);
  });
  take(new RegExp(`(?<![\\d:.])(\\d{1,2})\\s?[:.]\\s?([0-5]\\d)${HALF}`, "g"), (m) => clock(Number(m[1]), Number(m[2]), m[3]));
  take(new RegExp(`(?<![\\d:.])${H}${HALF}`, "g"), (m) => clock(hour(m[1]), 0, m[2]));
  take(/(?<![\d:.])(\d{1,2}):([0-5]\d)(?![\d:])/g, (m) => clock(Number(m[1]), Number(m[2]), undefined, m[1][0] === "0"));
  take(/\b(at|by|for|around|about)\s+(\d{1,2})\.([0-5]\d)(?![\d.])/g, (m) => clock(Number(m[2]), Number(m[3]), undefined, m[2][0] === "0"));
  take(/\b(?:at|by|for|around|about)\s+([01]\d|2[0-3])([0-5]\d)\s*(?:hrs|hours)?\b/g, (m) => clock(Number(m[1]), Number(m[2]), undefined, m[1][0] === "0"));
  take(/\b(?:noon|midday)\b/g, () => { times.add("12:00"); });
  if (/\bmidnight\b/.test(s)) return null;                                               // which side of the day?
  take(new RegExp(`\\b(?:at|by|around|about)\\s+${H}(?:\\s*o'?\\s?clock)?\\b(?!\\s+(?:[a-z']+\\s+){0,2}(?:street|st|road|rd|avenue|ave|close|lane|drive|court|gardens?|people|passengers?|bags?|minutes?|mins?|hours?)\\b)`, "g"), (m) => clock(hour(m[1]), 0));
  if (bad || times.size !== 1) return null;

  const hm = [...times][0]; let at = +londonTime(day, hm);
  if (coming && at <= now) { day = plus(day, 7); at = +londonTime(day, hm); }            // "Friday at 9am", said on Friday at noon
  return at > now + 5 * 60000 && at < now + 370 * 86400000 ? new Date(at).toISOString() : null;
}
