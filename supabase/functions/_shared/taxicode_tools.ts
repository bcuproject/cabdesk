// TaxiCode driver tools (migration 069), for drivers signed in to the driver app with their TaxiCode. Every call here
// is for one TaxiCode (the code the driver function got from the driver's own key), and only that code's rows are read
// or changed. Firm rows are only touched for the firms that added the driver through that code (taxicode_rows).
//   toolsView      → the Diary and Me tabs: own bookings, reminder times, document dates, sticker, favourites, ratings,
//                    and this tax year's earnings totals
//   ownAdd / ownEdit / ownSet / ownAnswer   → their own bookings (and regulars), and favourites' booking requests
//   remindSet      → when diary alerts come (firm jobs and own bookings)
//   docsSave       → document dates (on the TaxiCode and every firm that added them through it) and expiry alerts on/off
//   langsSave      → the languages they speak (on the TaxiCode; the database copies them to every firm that added them)
//   logAdd / logRemove / logList            → earnings and mileage log (tax year 6 April to 5 April)
//   earnList / earnAdd / earnFix            → earnings that fill themselves in (090): days and jobs from the database's taxicode_earnings,
//                                             what the app sends for it, and what the driver leaves out or changes
//   ratingHide     → hide or show a passenger's comment (the stars still count)
// And from the 5-minute schedule (driver function, action "remind"): remindOwn, docAlerts, watchOwnFlights.
// Public, from the cab sticker page (taxicode function): cabView, cabSave, cabRate, cabBook. From WhatsApp: cabAsk.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { pushTaxicode } from "./push.ts";
import { autoBookings, fitLine, fits } from "./diary_check.ts";
import { hhmm, inTime } from "./reminders.ts";
import { freeRoute, places, trafficRoute } from "./traffic.ts";
import { sendNotice, TAXICODE_SITE } from "./taxicode_signup.ts";
import { canCheckFlights, flightLive } from "./flights.ts";
import { MoreError, moreView, ownPass, passAnswer, passAsking, passBack } from "./taxicode_more.ts";

export class ToolError extends Error {}
const UUID = /^[0-9a-f-]{36}$/;
const REMIND = [1440, 120, 60, 30];
export const DOCS: Record<string, string> = { badge_expiry: "Badge", licence_expiry: "Driving licence", vehicle_licence_expiry: "Vehicle licence",
  insurance_expiry: "Insurance", mot_expiry: "MOT" };
/** Cab upkeep dates (071): on the TaxiCode only (firms' driver rows don't have them), with the same alerts. */
export const UPKEEP: Record<string, string> = { service_due: "Cab service", tax_due: "Road tax" };
const DATES: Record<string, string> = { ...DOCS, ...UPKEEP };
const text = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const orNull = (v: unknown, max: number) => text(v, max) || null;
const londonDay = (t: number | string | Date = Date.now()) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const dayWords = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short" });
const pounds = (p: number) => `£${(p / 100).toFixed(2)}`;
export const stickerUrl = (s: string) => `${TAXICODE_SITE()}/cab.html#${s}`;

/** The tax year a day is in: 6 April to 5 April. 2026 = 6 Apr 2026 to 5 Apr 2027. */
export function taxYearOf(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return m > 4 || (m === 4 && d >= 6) ? y : y - 1;
}
export const taxYearRange = (y: number) => ({ from: `${y}-04-06`, to: `${y + 1}-04-05` });

/** Pickup times for a booking and its repeats: none, daily, weekdays or weekly, up to `weeks` weeks (at most 12). */
export function repeatTimes(firstIso: string, repeat: string, weeks: number): string[] {
  const first = new Date(firstIso);
  if (isNaN(+first)) return [];
  if (!["daily", "weekdays", "weekly"].includes(repeat)) return [first.toISOString()];
  const firstDay = londonDay(first);
  const hm = first.toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
  const out: string[] = [];
  const days = Math.min(Math.max(1, Math.round(weeks) || 1), 12) * 7;
  for (let i = 0; i < days && out.length < 90; i++) {
    const d = new Date(`${firstDay}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + i);   // London calendar days: same clock time across the clocks changing
    const wd = d.getUTCDay();
    if (i > 0 && repeat === "weekdays" && (wd === 0 || wd === 6)) continue;
    if (i > 0 && repeat === "weekly" && i % 7 !== 0) continue;
    out.push(i === 0 ? first.toISOString() : londonTime(d.toISOString().slice(0, 10), hm).toISOString());
  }
  return out;
}
/** A London wall-clock time on a London day, as a Date. */
export function londonTime(day: string, hm: string): Date {
  const guess = new Date(`${day}T${hm}:00Z`);
  const shown = guess.toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
  const [h1, m1] = hm.split(":").map(Number), [h2, m2] = shown.split(":").map(Number);
  let diff = (h2 * 60 + m2) - (h1 * 60 + m1);
  if (diff > 720) diff -= 1440; if (diff < -720) diff += 1440;
  return new Date(+guess - diff * 60000);
}

// ---------- what the app shows ----------
export async function toolsView(admin: SupabaseClient, code: string, there?: EarnReport) {
  const { data: t, error } = await admin.from("taxicodes").select("code,name,sticker,remind_mins,doc_alerts,badge_expiry,licence_expiry,vehicle_licence_expiry,insurance_expiry,mot_expiry,service_due,tax_due,ref,model,colour,plate,langs").eq("code", code).single();
  if (error) throw error;
  const since = new Date(Date.now() - 12 * 3600000).toISOString();
  const { data: own } = await admin.from("taxicode_diary").select("id,status,source,series,pickup_at,pickup,dropoff,passenger,phone,flight,price_pence,note,flight_info,created_at,passed_to,passed_from,pass_was,pass_until")
    .eq("code", code).in("status", ["asked", "booked", "passing", "passed"]).gt("pickup_at", since).order("pickup_at").limit(300);
  const asking = await passAsking(admin, (own ?? []).filter((o) => o.status === "passing").map((o) => o.id));   // 091
  const { data: fans } = await admin.from("taxicode_fans").select("id,name,phone,email,created_at,last_seen_at").eq("code", code).eq("saved", true).order("last_seen_at", { ascending: false }).limit(200);
  const { data: rs } = await admin.from("taxicode_ratings").select("id,stars,comment,hidden,created_at").eq("code", code).order("created_at", { ascending: false }).limit(500);
  const ratings = rs ?? [];
  const year = taxYearOf(londonDay());
  const { from, to } = taxYearRange(year);
  const log = await earnTotals(admin, code, year, from, to, there);
  return {
    sticker: t.sticker, sticker_url: stickerUrl(t.sticker), remind_mins: t.remind_mins ?? [60], doc_alerts: t.doc_alerts,
    docs: Object.fromEntries(Object.keys(DATES).map((k) => [k, (t as Record<string, unknown>)[k] ?? null])),
    cab: { name: t.name, ref: t.ref, model: t.model, colour: t.colour, plate: t.plate },
    langs: t.langs ?? [],
    own: (own ?? []).map((o) => (o.status === "passing" ? { ...o, asking: asking[o.id] ?? [] } : o)),
    fans: (fans ?? []).map((f) => ({ ...f, asked: (own ?? []).filter((o) => o.status === "asked").length })),
    ratings: { stars: ratings.length ? Math.round(ratings.reduce((n, r) => n + r.stars, 0) / ratings.length * 10) / 10 : null, count: ratings.length,
      recent: ratings.filter((r) => r.comment).slice(0, 20) },
    log,
    ...(await moreView(admin, code)),   // 071: invite link, profile, mates, receipts and invoices
  };
}

// ---------- own bookings ----------
function bookingFields(p: Record<string, unknown>) {
  const at = new Date(String(p.pickup_at ?? ""));
  if (isNaN(+at)) throw new ToolError("Give the pickup date and time.");
  const pickup = text(p.pickup, 200);
  if (pickup.length < 2) throw new ToolError("Give the pickup address.");
  const flight = String(p.flight ?? "").replace(/\s+/g, "").toUpperCase();
  if (flight && !/^[A-Z0-9]{2,3}\d{1,5}[A-Z]?$/.test(flight)) throw new ToolError("That doesn't look like a flight number (e.g. BA117).");
  const price = p.price_pence == null || p.price_pence === "" ? null : Math.round(Number(p.price_pence));
  if (price != null && !(price >= 0 && price <= 10000000)) throw new ToolError("Check the price.");
  const phone = String(p.phone ?? "").replace(/[^\d+]/g, "").slice(0, 20) || null;
  return { at, row: { pickup, dropoff: orNull(p.dropoff, 200), passenger: orNull(p.passenger, 80), phone, flight: flight || null,
    price_pence: price, note: orNull(p.note, 300) } };
}

export async function ownAdd(admin: SupabaseClient, code: string, p: Record<string, unknown>) {
  const { at, row } = bookingFields(p);
  if (+at < Date.now() - 3600000) throw new ToolError("That time has already passed.");
  if (+at > Date.now() + 400 * 86400000) throw new ToolError("Book at most a year ahead.");
  const times = repeatTimes(at.toISOString(), String(p.repeat ?? "none"), Number(p.weeks ?? 4));
  const { count } = await admin.from("taxicode_diary").select("id", { count: "exact", head: true }).eq("code", code).eq("status", "booked").gt("pickup_at", new Date().toISOString());
  if ((count ?? 0) + times.length > 500) throw new ToolError("Your diary is full (500 bookings ahead). Remove some first.");
  const series = times.length > 1 ? crypto.randomUUID() : null;
  const { error } = await admin.from("taxicode_diary").insert(times.map((t) => ({ code, ...row, pickup_at: t, series })));
  if (error) throw new ToolError("Couldn't save that booking. Check the details.");
  return { added: times.length };
}

export async function ownEdit(admin: SupabaseClient, code: string, id: string, p: Record<string, unknown>) {
  if (!UUID.test(id)) throw new ToolError("Booking not found.");
  const { at, row } = bookingFields(p);
  const { data, error } = await admin.from("taxicode_diary").update({ ...row, pickup_at: at.toISOString() }).eq("id", id).eq("code", code)
    .in("status", ["booked", "asked"]).select("id");
  if (error || !data?.length) throw new ToolError("Couldn't change that booking.");
  return { ok: true };
}

/** Done or cancelled (a regular: this one, or this one and every later one with all). */
export async function ownSet(admin: SupabaseClient, code: string, id: string, status: string, all: boolean) {
  if (!UUID.test(id) || !["done", "cancelled"].includes(status)) throw new ToolError("Booking not found.");
  const { data: j } = await admin.from("taxicode_diary").select("id,series,pickup_at,source,status").eq("id", id).eq("code", code).maybeSingle();
  if (!j) throw new ToolError("Booking not found.");
  if (j.source === "mate" && status === "cancelled") {   // a mate's job goes back to them, never nowhere (091)
    const r = j.status === "asked" ? await passAnswer(admin, code, id, false) : await passBack(admin, code, id);
    return { changed: 1, ...r };
  }
  let q = admin.from("taxicode_diary").update({ status }).eq("code", code).in("status", ["booked", "asked"]);
  q = all && j.series ? q.eq("series", j.series).gte("pickup_at", j.pickup_at) : q.eq("id", id);
  const { data } = await q.select("id");
  return { changed: data?.length ?? 0 };
}

/** Yes or no to a favourite passenger's booking request, or to a mate who needs cover. cover: instead of a plain no, the
 *  drivers they share work with are asked first (091). With nobody to ask, or too close to the pickup, it's a plain no. */
export async function ownAnswer(admin: SupabaseClient, code: string, id: string, yes: boolean, cover = false) {
  if (!UUID.test(id)) throw new ToolError("Request not found.");
  const { data: r } = await admin.from("taxicode_diary").select("source").eq("id", id).eq("code", code).maybeSingle();
  if (r?.source === "mate") return await passAnswer(admin, code, id, yes);
  if (!yes && cover) {
    try { return await ownPass(admin, code, id); } catch (e) { if (!(e instanceof MoreError)) throw e; }
  }
  const { data } = await admin.from("taxicode_diary").update({ status: yes ? "booked" : "declined", answered_at: new Date().toISOString() })
    .eq("id", id).eq("code", code).eq("status", "asked").select("id");
  if (!data?.length) throw new ToolError("That request has already been answered.");
  return { ok: true };
}

// ---------- reminder times, documents ----------
interface FirmRow { company_id: string; driver_id: string }
export async function remindSet(admin: SupabaseClient, code: string, firms: FirmRow[], mins: unknown) {
  const list = [...new Set((Array.isArray(mins) ? mins : []).map(Number).filter((m) => REMIND.includes(m)))].sort((a, b) => b - a);
  const { error } = await admin.from("taxicodes").update({ remind_mins: list }).eq("code", code);
  if (error) throw error;
  for (const f of firms) await admin.from("drivers").update({ remind_mins: list }).eq("id", f.driver_id).eq("company_id", f.company_id);
  return { remind_mins: list };
}

/** A firm's own driver link (no TaxiCode): reminder times for that firm only. */
export async function remindSetFirm(admin: SupabaseClient, f: FirmRow, mins: unknown) {
  const list = [...new Set((Array.isArray(mins) ? mins : []).map(Number).filter((m) => REMIND.includes(m)))].sort((a, b) => b - a);
  const { error } = await admin.from("drivers").update({ remind_mins: list }).eq("id", f.driver_id).eq("company_id", f.company_id);
  if (error) throw error;
  return { remind_mins: list };
}

export async function docsSave(admin: SupabaseClient, code: string, firms: FirmRow[], p: Record<string, unknown>) {
  const set: Record<string, unknown> = {};
  for (const k of Object.keys(DATES)) {
    if (!(k in p)) continue;
    const v = String(p[k] ?? "").trim();
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ToolError("Check the dates.");
    if (v && (v < "2000-01-01" || v > "2045-12-31")) throw new ToolError("Check the dates.");
    set[k] = v || null;
  }
  const firmSet = Object.fromEntries(Object.entries(set).filter(([k]) => k in DOCS));   // firms' driver rows have no upkeep dates
  if (typeof p.doc_alerts === "boolean") set.doc_alerts = p.doc_alerts;
  if (!Object.keys(set).length) return { ok: true };
  const { error } = await admin.from("taxicodes").update({ ...set, updated_at: new Date().toISOString() }).eq("code", code);
  if (error) throw new ToolError("Check the dates.");
  // the same dates on each firm that added them through this TaxiCode (their own driver row, company on the row)
  if (Object.keys(firmSet).length) for (const f of firms) await admin.from("drivers").update(firmSet).eq("id", f.driver_id).eq("company_id", f.company_id).eq("taxicode", code);
  return { ok: true };
}

// ---------- languages (080) ----------
/** The driver's ticks. The database tidies them, keeps English, and copies them to every firm that added this TaxiCode. */
export async function langsSave(admin: SupabaseClient, code: string, langs: unknown) {
  if (!Array.isArray(langs) || langs.length > 60) throw new ToolError("Choose languages from the list");
  const { error } = await admin.rpc("taxicode_set_langs", { p_code: code, p_langs: langs.map((l) => text(l, 30)) });
  if (error?.code === "P0001") throw new ToolError(error.message);   // our own words: too many, or not in the list
  if (error) throw error;
  return { ok: true };
}

// ---------- earnings and mileage ----------
export async function logAdd(admin: SupabaseClient, code: string, p: Record<string, unknown>) {
  const day = String(p.day ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > londonDay(Date.now() + 86400000) || day < "2020-01-01") throw new ToolError("Pick the day.");
  const pn = (v: unknown, max: number) => { const n = Math.round(Number(v ?? 0)); if (!(n >= 0 && n <= max)) throw new ToolError("Check the amounts."); return n; };
  const miles = Math.round(Number(p.miles ?? 0) * 10) / 10;
  if (!(miles >= 0 && miles <= 5000)) throw new ToolError("Check the miles.");
  const row = { code, day, fares_pence: pn(p.fares_pence, 10000000), tips_pence: pn(p.tips_pence, 1000000), costs_pence: pn(p.costs_pence, 10000000),
    miles, jobs: pn(p.jobs, 200), note: orNull(p.note, 200),
    ...(p.on_top === true ? { on_top: true } : {}) };   // an app from before 090 sends the whole day's fares, so they aren't added to what was found
  if (!row.fares_pence && !row.tips_pence && !row.costs_pence && !row.miles) throw new ToolError("Enter fares, tips, costs or miles.");
  const { error } = await admin.from("taxicode_log").insert(row);
  if (error) throw new ToolError("Couldn't save that. Check the amounts.");
  return { ok: true };
}
export async function logRemove(admin: SupabaseClient, code: string, id: string) {
  if (!UUID.test(id)) throw new ToolError("Not found.");
  await admin.from("taxicode_log").delete().eq("id", id).eq("code", code);
  return { ok: true };
}
export async function logList(admin: SupabaseClient, code: string, year: unknown) {
  const y = Number(year) || taxYearOf(londonDay());
  if (y < 2020 || y > 2100) throw new ToolError("Pick a tax year.");
  const { from, to } = taxYearRange(y);
  const { data, error } = await admin.from("taxicode_log").select("id,day,fares_pence,tips_pence,costs_pence,miles,jobs,note").eq("code", code)
    .gte("day", from).lte("day", to).order("day", { ascending: false }).order("created_at", { ascending: false }).limit(2000);
  if (error) throw error;
  return { year: y, from, to, rows: data ?? [] };
}

// ---------- earnings that fill themselves in (090) ----------
interface EarnDay { day: string; jobs: number; fares: number; tips: number; costs: number; miles: number }
/** The report from TaxiCode, where it's kept while TaxiCode is followed (taxicode_server.ts). Without it, it's this database's own. */
export type EarnReport = (from: string, to: string, items: boolean) => Promise<{ days: EarnDay[]; items?: unknown[]; logs?: unknown[] }>;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** The Monday and the 1st of the month a day is in. */
export const weekStart = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
export const monthStart = (day: string) => `${day.slice(0, 8)}01`;

/** Added up: money in pence. */
export function earnSum(days: EarnDay[], from: string, to = "9999-12-31") {
  const inside = days.filter((d) => d.day >= from && d.day <= to), sum = (k: keyof EarnDay) => inside.reduce((n, d) => n + Number(d[k]), 0);
  return { fares_pence: sum("fares"), tips_pence: sum("tips"), costs_pence: sum("costs"), miles: Math.round(sum("miles") * 10) / 10, jobs: sum("jobs"), days: inside.length };
}

/** For the Me tab: this tax year, and today, this week and this month. */
async function earnTotals(admin: SupabaseClient, code: string, year: number, from: string, to: string, there?: EarnReport) {
  const today = londonDay(), week = weekStart(today), month = monthStart(today), first = [from, week, month].sort()[0];
  const { data, error } = there ? { data: await there(first, to, false).catch((e) => (console.error("earnings there:", e.message), null)), error: null }
    : await admin.rpc("taxicode_earnings", { p_code: code, p_from: first, p_to: to });
  if (there && !data) return { year, from, to, ...earnSum([], from), missing: true };   // TaxiCode didn't answer: the rest of the Me tab still opens
  if (error) {   // migration 090 isn't there yet: what they typed themselves, so the Me tab still opens
    console.error("earnings", error.message);
    const { data: log } = await admin.from("taxicode_log").select("day,jobs,fares:fares_pence,tips:tips_pence,costs:costs_pence,miles").eq("code", code).gte("day", from).lte("day", to);
    return { year, from, to, ...earnSum((log ?? []) as EarnDay[], from) };
  }
  const days = (data?.days ?? []) as EarnDay[];
  return { year, from, to, ...earnSum(days, from), today: earnSum(days, today, today), week: earnSum(days, week, addDays(week, 6)), month: earnSum(days, month, today) };
}

/** Each day from one date to another, and for up to 31 days each job and payment too. */
export async function earnList(admin: SupabaseClient, code: string, p: Record<string, unknown>, there?: EarnReport) {
  const from = String(p.from ?? ""), to = String(p.to ?? "");
  const n = DAY.test(from) && DAY.test(to) ? (Date.parse(to) - Date.parse(from)) / 86400000 : NaN;
  if (!(n >= 0 && n <= 366) || from < "2020-01-01" || to > "2100-12-31") throw new ToolError("Pick the dates.");
  if (there) return { from, to, ...await there(from, to, n <= 31) };
  const { data, error } = await admin.rpc("taxicode_earnings", { p_code: code, p_from: from, p_to: to, p_items: n <= 31 });
  if (error) throw error;
  return { from, to, ...data };
}

/** What the app has for the report: a payment on the Pay screen, or a linked system's job that's done. Sent again, it changes nothing. */
export function earnRow(code: string, x: Record<string, unknown>, now = Date.now()) {
  const id = (v: unknown) => (UUID.test(String(v ?? "")) ? String(v) : null), at = Date.parse(String(x.at ?? "")), pence = x.pence == null ? null : Math.round(Number(x.pence));
  const kind = x.kind === "job" ? "job" : x.kind === "pay" ? "pay" : null, how = x.how === "card" || x.how === "cash" ? x.how : null;
  if (!id(x.id) || !kind || !(at > now - 90 * 86400000 && at < now + 86400000)) return null;
  if (pence != null && !(pence >= 0 && pence <= 10000000)) return null;
  if (kind === "pay" && (pence == null || !how)) return null;
  const tip = kind === "pay" ? Math.round(Number(x.tip ?? 0)) : 0;
  if (!(tip >= 0 && tip <= 1000000)) return null;
  return { code, id: id(x.id), kind, at: new Date(at).toISOString(), pence, tip_pence: tip, how: kind === "pay" ? how : null, fare: id(x.fare), cab: id(x.cab), line: id(x.line), card: id(x.card) };
}
export function earnRows(code: string, rowsIn: unknown) {
  const sent = (Array.isArray(rowsIn) ? rowsIn : []).slice(0, 100) as Record<string, unknown>[];
  return sent.map((x) => earnRow(code, x ?? {})).filter((x) => x !== null);
}
export async function earnAdd(admin: SupabaseClient, code: string, rowsIn: unknown) {
  const rows = earnRows(code, rowsIn);
  if (rows.length) {
    const { error } = await admin.from("taxicode_takings").upsert(rows, { onConflict: "code,id", ignoreDuplicates: true });
    if (error) throw error;
  }
  return { ok: true, saved: rows.length };
}

/** Leave one out, put it back, or change its amount (null: as it was found). Only in the driver's own report. */
export async function earnFix(admin: SupabaseClient, code: string, p: Record<string, unknown>) {
  const item = String(p.item ?? "");
  if (!/^(job|gd|own|take):[0-9a-f-]{36}$/.test(item)) throw new ToolError("Not found.");
  const pence = p.pence == null ? null : Math.round(Number(p.pence));
  if (pence != null && !(pence >= 0 && pence <= 10000000)) throw new ToolError("Check the amount.");
  const off = p.off === true;
  const { error } = off || pence != null ? await admin.from("taxicode_earn_fix").upsert({ code, item, off, pence }, { onConflict: "code,item" })
    : await admin.from("taxicode_earn_fix").delete().eq("code", code).eq("item", item);
  if (error) throw error;
  return { ok: true };
}

export async function ratingHide(admin: SupabaseClient, code: string, id: string, hidden: boolean) {
  if (!UUID.test(id)) throw new ToolError("Not found.");
  await admin.from("taxicode_ratings").update({ hidden }).eq("id", id).eq("code", code);
  return { ok: true };
}

// ---------- the 5-minute schedule ----------
interface OwnDue { id: string; pickup_at: string; pickup: string; dropoff?: string | null; passenger?: string | null; flight?: string | null; mins: number }
export const remindAlert = (j: OwnDue) => ({ title: `Your booking ${inTime(j.pickup_at, j.mins)}, at ${hhmm(j.pickup_at)}`, tag: `own-${j.id}`, urgent: true,
  body: [j.passenger ? `${j.passenger}${j.flight ? ` (✈️ ${j.flight})` : ""}` : j.flight ? `✈️ ${j.flight}` : "", j.pickup, j.dropoff ? `to ${j.dropoff}` : ""].filter(Boolean).join("\n") });
/** Alerts for the driver's own bookings, at the times they chose. */
export async function remindOwn(admin: SupabaseClient) {
  const { data, error } = await admin.rpc("taxicode_reminders_due");
  if (error) throw error;
  let pushed = 0;
  for (const j of (data ?? []) as (OwnDue & { code: string })[]) {
    pushed += await pushTaxicode(admin, j.code, remindAlert(j)).catch(() => 0);
  }
  return { due: (data ?? []).length, pushed };
}

/** Document dates coming up (30, 14, 7, 1 days, and on the day): app alert and email. */
export function docText(doc: string, expiry: string, days: number) {
  const what = DATES[doc] ?? "A document";
  const on = new Date(`${expiry}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", year: "numeric" });
  const left = Math.round((+new Date(`${expiry}T12:00:00Z`) - +new Date(`${londonDay()}T12:00:00Z`)) / 86400000);
  if (doc in UPKEEP) {   // cab upkeep (071): due, not running out
    const title = left < 0 ? `${what} was due on ${on}` : left === 0 ? `${what} is due today` : left === 1 ? `${what} is due tomorrow` : `${what} is due in ${left} days`;
    const body = doc === "tax_due" ? (left <= 0 ? "Tax the cab before you drive it. Then put the next date in the app (Me tab)." : `It's due on ${on}. Once it's done, put the next date in the app (Me tab).`)
      : (left <= 0 ? "Book the service in. Once it's done, put the next date in the app (Me tab)." : `It's due on ${on}. Book it in, then put the next date in the app (Me tab).`);
    return { title, body, days };
  }
  const title = left < 0 ? `${what} ran out on ${on}` : left === 0 ? `${what} runs out today` : left === 1 ? `${what} runs out tomorrow` : `${what} runs out in ${left} days`;
  const body = left <= 0 ? "You can't take work until it's renewed. Once it is, put the new date in the app (Me tab)."
    : `It runs out on ${on}. Renew it in time, then put the new date in the app (Me tab), and every firm that added you sees it.`;
  return { title, body, days };
}
export async function docAlerts(admin: SupabaseClient) {
  const { data, error } = await admin.rpc("taxicode_docs_due");
  if (error) throw error;
  let pushed = 0, emailed = 0;
  for (const d of (data ?? []) as { code: string; name: string; email: string | null; doc: string; expiry: string; days: number }[]) {
    const m = docText(d.doc, d.expiry, d.days);
    pushed += await pushTaxicode(admin, d.code, { title: m.title, body: m.body, tag: `doc-${d.doc}` }).catch(() => 0);
    if (d.email && await sendNotice(d.email, d.name, m.title, [m.body], `doc-${d.code}-${d.doc}-${d.expiry}-${d.days}`).catch(() => false)) emailed++;
  }
  return { due: (data ?? []).length, pushed, emailed };
}

interface FlightJob { id: string; code: string; pickup_at: string; pickup: string; flight: string; flight_checked_at: string | null; flight_first_landing: string | null; flight_told: string[] | null }
/** Where the bookings are kept: here, or on TaxiCode while it's followed (taxicode_diary.ts). */
export interface FlightJobs { list(now: Date): Promise<FlightJob[]>; save(j: FlightJob, found: Record<string, unknown>): Promise<void> }
const flightsHere = (admin: SupabaseClient): FlightJobs => ({
  list: async (now) => (await admin.from("taxicode_diary").select("id,code,pickup_at,pickup,flight,flight_info,flight_checked_at,flight_first_landing,flight_told")
    .eq("status", "booked").not("flight", "is", null).gte("pickup_at", new Date(+now - 3 * 3600000).toISOString()).lte("pickup_at", new Date(+now + 6 * 3600000).toISOString()).limit(200)).data ?? [],
  save: async (j, found) => { await admin.from("taxicode_diary").update(found).eq("id", j.id).eq("code", j.code); },
});
/** Flight alerts on the driver's own airport bookings: later or earlier by 15 minutes or more, landed, cancelled. */
export async function watchOwnFlights(admin: SupabaseClient, kept: FlightJobs = flightsHere(admin), now = new Date()) {
  if (!canCheckFlights()) return { checked: 0 };
  let checked = 0, told = 0;
  for (const j of await kept.list(now)) {
    const hoursAway = (Date.parse(j.pickup_at) - +now) / 3600000;
    const age = j.flight_checked_at ? (+now - Date.parse(j.flight_checked_at)) / 60000 : Infinity;
    const doneAlready = (j.flight_told ?? []).some((x: string) => ["landed", "cancelled", "diverted"].includes(x));
    if (doneAlready || age < (hoursAway > 3 ? 60 : 15)) continue;
    try {
      const live = await flightLive(j.flight, j.pickup_at);
      checked++;
      const upd: Record<string, unknown> = { flight_checked_at: now.toISOString() };
      if (!live) { await kept.save(j, upd); continue; }
      upd.flight_info = live;
      const landing = live.actual_arr ?? live.est_arr ?? live.sched_arr ?? null;
      const first = j.flight_first_landing ?? live.sched_arr ?? landing;
      if (!j.flight_first_landing && first) upd.flight_first_landing = first;
      const toldList: string[] = [...(j.flight_told ?? [])];
      const say = async (title: string, body: string, tag: string) => { told++; await pushTaxicode(admin, j.code, { title, body, tag, urgent: true }).catch(() => 0); };
      const end = /cancel/i.test(live.status) ? "cancelled" : /divert/i.test(live.status) ? "diverted" : "";
      if (end) { toldList.push(end); await say(`✈️ ${j.flight} ${end.toUpperCase()}`, `Your booking at ${hhmm(j.pickup_at)} from ${j.pickup}: check with your passenger before going.`, `ownflight-${j.id}`); }
      else if (live.actual_arr || /^(Arrived|Landed)/i.test(live.status)) {
        toldList.push("landed");
        const where = [live.arr_terminal ? `Terminal ${live.arr_terminal}` : "", live.baggage ? `bags belt ${live.baggage}` : ""].filter(Boolean).join(", ");
        await say(`✈️ ${j.flight} has landed`, `Landed ${hhmm(live.actual_arr ?? landing ?? now.toISOString())}${where ? `, ${where}` : ""}. Your pickup at ${j.pickup}.`, `ownflight-${j.id}`);
      } else if (landing && first) {
        const late = Math.round((Date.parse(landing) - Date.parse(first)) / 60000);
        const lastMoved = Number((toldList.find((x) => x.startsWith("late:")) ?? "late:0").slice(5));
        if (Math.abs(late - lastMoved) >= 15) {
          const word = late >= 0 ? `${late} min late` : `${-late} min early`;
          const suggest = new Date(Date.parse(j.pickup_at) + (late - lastMoved) * 60000).toISOString();
          await say(`✈️ ${j.flight} ${word}: now due ${hhmm(landing)}`, `Your pickup is ${hhmm(j.pickup_at)} at ${j.pickup}. You may want to go for about ${hhmm(suggest)} instead.`, `ownflight-${j.id}`);
          const i = toldList.findIndex((x) => x.startsWith("late:"));
          if (i >= 0) toldList[i] = `late:${late}`; else toldList.push(`late:${late}`);
        }
      }
      upd.flight_told = toldList;
      await kept.save(j, upd);
    } catch (e) { console.error("own flight", j.id, e); }
  }
  return { checked, told };
}

// ---------- the cab sticker (public, no login) ----------
// The passenger's phone keeps a random 32-character id (device). Nothing here shows who else saved or rated a driver.
const STICKER = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/, DEVICE = /^[0-9a-f]{32}$/;
const MODELS: Record<string, string> = { TX: "LEVC TX", TX4: "TX4", VITO: "Mercedes Vito", DYN: "Nissan Dynamo" };
export async function driverOf(admin: SupabaseClient, s: unknown, device: unknown) {
  const sticker = String(s ?? "").toUpperCase(), dev = String(device ?? "");
  if (!STICKER.test(sticker)) throw new ToolError("This sticker isn't recognised.");
  if (!DEVICE.test(dev)) throw new ToolError("Please reload the page.");
  const { data: t } = await admin.from("taxicodes").select("code,name,model,colour,plate,badge,badge_years,langs,badge_check,about,face_photo,area").eq("sticker", sticker).maybeSingle();
  if (!t) throw new ToolError("This sticker isn't recognised.");
  return { t, dev };
}

/** What this passenger gave and asked for, when TaxiCode keeps it (fanThere in taxicode_diary.ts). Null: it's kept here. */
export type FanThere = ((action: "fan_view" | "fan_save" | "fan_book" | "fan_receipt" | "fan_talk" | "fan_there", details?: Record<string, unknown>) => Promise<{ me: Fan | null; bookings: Record<string, unknown>[]; receipt?: Asked | null }>) | null;
/** The receipt they asked the driver for in the last two days. */
interface Asked { id: string; status: "asked" | "made" | "no"; url: string | null }
interface Fan { saved: boolean; name: string | null; phone: string | null; email: string | null }
export const savedAlert = (name: string | null) => ({ title: "⭐ A passenger saved you as their favourite", body: name ? `${name} can now ask you for bookings.` : "They can now ask you for bookings." });
export const requestAlert = (name: string, j: { pickup_at: string; pickup: string; dropoff?: string | null }) => ({ title: `📅 Booking request from ${name}`,
  body: `${dayWords(j.pickup_at)} ${hhmm(j.pickup_at)}\n${j.pickup}${j.dropoff ? `\nto ${j.dropoff}` : ""}\nSay yes or no in the Diary.`, urgent: true });
export const receiptAlert = (name: string) => ({ title: `🧾 ${name} would like a receipt`, body: "Make it in the Me tab. It goes straight to them on WhatsApp." });
export const talkAlert = (name: string | null) => ({ title: `🌍 ${name ?? "Your passenger"} wants to talk in their language`, body: "When it's safe, tap Passenger QR in the app. They'll get the link by themselves.", tag: "fan-talk", urgent: true });
/** The passenger answers Arrived or a no-show on their driver's page. */
export const thereAlert = (name: string | null, j: { pickup_at: string; pickup: string; no_show?: boolean }) => j.no_show
  ? { title: `${name ?? "Your passenger"} says they were there`, body: `Your ${hhmm(j.pickup_at)} booking at ${j.pickup}. If you marked the no-show by mistake, take it back in the Diary.`, tag: "fan-there" }
  : { title: `👋 ${name ?? "Your passenger"} says they're here`, body: `Your ${hhmm(j.pickup_at)} pickup at ${j.pickup}.`, tag: "fan-there", urgent: true };

export async function cabView(admin: SupabaseClient, s: unknown, device: unknown, there: FanThere = null, known?: Awaited<ReturnType<NonNullable<FanThere>>>) {
  const { t, dev } = await driverOf(admin, s, device);
  const { data: rs } = await admin.from("taxicode_ratings").select("stars").eq("code", t.code).limit(2000);
  const kept = known ?? (there ? await there("fan_view") : null);
  const { data: fan } = kept ? { data: null } : await admin.from("taxicode_fans").select("id,name,phone,email,saved").eq("code", t.code).eq("device", dev).maybeSingle();
  const { data: mine } = fan ? await admin.from("taxicode_diary").select("id,status,pickup_at,pickup,dropoff,passed_to").eq("code", t.code).eq("fan_id", fan.id)
    .gt("pickup_at", new Date(Date.now() - 86400000).toISOString()).order("pickup_at").limit(20) : { data: [] };
  // who is coming, when a driver they trust took it (091): first name and cab, never their TaxiCode
  const others = [...new Set((mine ?? []).filter((b) => b.status === "passed" && b.passed_to).map((b) => b.passed_to as string))];
  const { data: ds } = others.length ? await admin.from("taxicodes").select("code,name,model,colour").in("code", others) : { data: [] };
  const by = new Map((ds ?? []).map((d) => [d.code, { name: String(d.name).trim().split(/\s+/)[0], cab: [d.colour, MODELS[d.model] ?? d.model].filter(Boolean).join(" ") }]));
  const { data: last } = await admin.from("taxicode_ratings").select("stars,comment,created_at").eq("code", t.code).eq("device", dev).order("created_at", { ascending: false }).limit(1);
  // the profile (071): their photo (a link that lasts an hour), a few lines about them, and passengers' recent words
  const { data: words } = await admin.from("taxicode_ratings").select("stars,comment,created_at").eq("code", t.code).eq("hidden", false)
    .not("comment", "is", null).gte("stars", 4).order("created_at", { ascending: false }).limit(5);
  const photo = t.face_photo ? (await admin.storage.from("taxicode-faces").createSignedUrl(t.face_photo, 3600)).data?.signedUrl ?? null : null;
  const parts = String(t.name).trim().replace(/^(mr|mrs|ms|miss|dr|mx)\.?\s+(?=\S)/i, "").split(/\s+/);   // not "MR P."
  // the passenger screen is open in this cab right now (072): the sticker also offers talking from their phone
  const { data: rows } = await admin.from("drivers").select("id").eq("taxicode", t.code).limit(20);
  const { data: live } = rows?.length ? await admin.from("pax_links").select("token").in("driver_id", rows.map((r) => r.id))
    .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1) : { data: [] };
  return {
    talk: live?.[0]?.token ?? null,
    can_skip: (await admin.rpc("scan_on", { p_code: t.code })).data === true,   // scans are on, so a ride can start without saying where to (112)
    can_talk: !!rows?.length,                 // the translator works for a driver on a firm's list
    receipt: kept?.receipt ?? null,
    plate: t.plate ?? null,                   // the cab's own number plate, so they can check it's the right cab
    driver: { name: parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0], cab: [t.colour, MODELS[t.model] ?? t.model].filter(Boolean).join(" "),
      badge: t.badge, years: t.badge_years, langs: t.langs ?? [], checked: t.badge_check === "ok", about: t.about ?? null, photo, area: t.area ?? null },
    words: (words ?? []).map((w) => ({ stars: w.stars, comment: w.comment, at: w.created_at })),
    rating: rs?.length ? { stars: Math.round(rs.reduce((n, r) => n + r.stars, 0) / rs.length * 10) / 10, count: rs.length } : null,
    me: kept ? kept.me : fan ? { saved: fan.saved, name: fan.name, phone: fan.phone, email: fan.email } : null,
    my_rating: last?.[0] ?? null,
    // auto: with the driver's automatic replies on, whether a request still waiting looks free (108)
    bookings: await autoBookings(admin, t.code, kept ? kept.bookings : (mine ?? []).map(({ passed_to, ...b }) => ({ ...b, by: (b.status === "passed" && by.get(passed_to)) || undefined, status: b.status === "booked" ? "accepted" : b.status === "passing" ? "asked" : b.status }))),
  };
}

export async function cabSave(admin: SupabaseClient, s: unknown, device: unknown, p: Record<string, unknown>, there: FanThere = null) {
  if (there) return await cabView(admin, s, device, there, await there("fan_save", { name: p.name, phone: p.phone, email: p.email, saved: p.saved !== false }));
  const { t, dev } = await driverOf(admin, s, device);
  const email = text(p.email, 120);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ToolError("Check your email address.");
  const phone = String(p.phone ?? "").replace(/[^\d+]/g, "").slice(0, 20);
  if (phone && phone.replace(/\D/g, "").length < 10) throw new ToolError("Check your mobile number.");
  const { data: had } = await admin.from("taxicode_fans").select("id,saved").eq("code", t.code).eq("device", dev).maybeSingle();
  const row = { name: orNull(p.name, 80), phone: phone || null, email: email || null, saved: p.saved !== false, last_seen_at: new Date().toISOString() };
  if (had) await admin.from("taxicode_fans").update(row).eq("id", had.id).eq("code", t.code);
  else {
    const { count } = await admin.from("taxicode_fans").select("id", { count: "exact", head: true }).eq("code", t.code).gt("created_at", new Date(Date.now() - 86400000).toISOString());
    if ((count ?? 0) >= 200) throw new ToolError("Please try again tomorrow.");
    await admin.from("taxicode_fans").insert({ code: t.code, device: dev, ...row });
  }
  if (row.saved && !had?.saved) await pushTaxicode(admin, t.code, savedAlert(row.name)).catch(() => 0);
  return await cabView(admin, s, device);
}

export async function cabRate(admin: SupabaseClient, s: unknown, device: unknown, p: Record<string, unknown>, there: FanThere = null) {
  const { t, dev } = await driverOf(admin, s, device);
  const stars = Math.round(Number(p.stars));
  if (!(stars >= 1 && stars <= 5)) throw new ToolError("Tap the stars first.");
  const comment = orNull(p.comment, 300);
  // one rating a trip: a second one from the same phone within 12 hours replaces the first
  const { data: last } = await admin.from("taxicode_ratings").select("id,created_at").eq("code", t.code).eq("device", dev).order("created_at", { ascending: false }).limit(1);
  if (last?.[0] && Date.now() - Date.parse(last[0].created_at) < 12 * 3600000) {
    await admin.from("taxicode_ratings").update({ stars, comment }).eq("id", last[0].id).eq("code", t.code);
  } else {
    const { count } = await admin.from("taxicode_ratings").select("id", { count: "exact", head: true }).eq("code", t.code).gt("created_at", new Date(Date.now() - 86400000).toISOString());
    if ((count ?? 0) >= 60) throw new ToolError("Please try again tomorrow.");
    await admin.from("taxicode_ratings").insert({ code: t.code, device: dev, stars, comment });
    await pushTaxicode(admin, t.code, { title: `${"⭐".repeat(stars)} from a passenger`, body: comment ?? "Thanks for a good ride." }).catch(() => 0);
  }
  return await cabView(admin, s, device, there);
}

export async function cabBook(admin: SupabaseClient, s: unknown, device: unknown, p: Record<string, unknown>, there: FanThere = null) {
  if (there) return await cabView(admin, s, device, there, await there("fan_book", { pickup_at: p.pickup_at, pickup: p.pickup, dropoff: p.dropoff, flight: p.flight, note: p.note }));
  const { t, dev } = await driverOf(admin, s, device);
  const { data: fan } = await admin.from("taxicode_fans").select("id,name,phone,saved").eq("code", t.code).eq("device", dev).maybeSingle();
  if (!fan?.saved || !fan.name || !fan.phone) throw new ToolError("Save the driver with your name and mobile first, so they can confirm with you.");
  const { at, row } = bookingFields(p);
  if (+at < Date.now() + 30 * 60000) throw new ToolError("Ask at least 30 minutes ahead. For a cab now, hail one or phone a firm.");
  if (+at > Date.now() + 180 * 86400000) throw new ToolError("Ask at most six months ahead.");
  const { count: open } = await admin.from("taxicode_diary").select("id", { count: "exact", head: true }).eq("code", t.code).eq("fan_id", fan.id).eq("status", "asked");
  if ((open ?? 0) >= 3) throw new ToolError("You've 3 requests waiting for this driver. Wait for an answer first.");
  const { count: today } = await admin.from("taxicode_diary").select("id", { count: "exact", head: true }).eq("code", t.code).eq("source", "favourite").gt("created_at", new Date(Date.now() - 86400000).toISOString());
  if ((today ?? 0) >= 20) throw new ToolError("Please try again tomorrow.");
  const { error } = await admin.from("taxicode_diary").insert({ code: t.code, ...row, passenger: fan.name, phone: fan.phone, price_pence: null,
    pickup_at: at.toISOString(), status: "asked", source: "favourite", fan_id: fan.id });
  if (error) throw new ToolError("Couldn't send that. Check the details.");
  const told = requestAlert(fan.name, { ...row, pickup_at: at.toISOString() }), line = fitLine((await fits(admin, t.code, [at.toISOString()]).catch(() => []))[0]);
  await pushTaxicode(admin, t.code, line ? { ...told, body: `${told.body}\n${line}` } : told).catch(() => 0);
  return await cabView(admin, s, device);
}

/** Asked from the driver's QR code on WhatsApp: a receipt, or to talk through the translator. On the sticker's page also "I'm here" (fan_there). Kept by TaxiCode, which alerts the driver. */
export async function cabAsk(admin: SupabaseClient, s: unknown, device: unknown, what: "fan_receipt" | "fan_talk" | "fan_there", p: Record<string, unknown>, there: FanThere) {
  if (!there) throw new ToolError("This isn't available yet.");
  return await cabView(admin, s, device, there, await there(what, what === "fan_there" ? { id: p.id } : { name: p.name, phone: p.phone }));
}

/** From the sticker in the cab (105): the translator, or where they're going, to this driver's app alone. Nothing starts until the driver, or the driver's app, says yes.
 *  nudge: tells the open app to look now. The passenger's page isn't told where the cab is, and where the phone is isn't kept. */
export async function cabAskNew(admin: SupabaseClient, s: unknown, device: unknown, p: Record<string, unknown>, nudge: (topic: string) => Promise<void>) {
  const { t, dev } = await driverOf(admin, s, device), kind = p.kind === "talk" ? "talk" : "ride";
  const num = (v: unknown, most: number) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= most ? v : null);
  const spot = (v: unknown) => { const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>, lat = num(o.lat, 90), lng = num(o.lng, 180); return lat === null || lng === null ? null : { lat, lng }; };
  const at = spot(p.at), acc = num((p.at as Record<string, unknown> | null)?.acc, 1e6), to = spot(p), dropoff = text(p.dropoff, 200);
  const { data, error } = await admin.rpc("cab_ask_new", { p_code: t.code, p_device: dev, p: { kind, dropoff, ...(p.skip === true && { skip: true }), ...(kind === "ride" && to), at: at && acc !== null ? { ...at, acc } : null } });
  if (error) { if (error.code === "P0001") throw new ToolError(error.message); throw error; }
  const r = data as { id: string; near: boolean; topics: string[] };
  await Promise.all([...r.topics.map(nudge), pushTaxicode(admin, t.code, kind === "ride"
    ? { title: "🚕 A passenger has scanned your sticker", body: dropoff ? `Going to: ${dropoff}` : "Tap to start the ride. They'll tell you where to.", tag: "cab-ask", urgent: true, ttl: 300 }
    : { title: "🌍 A passenger wants to talk in their language", body: "Open TaxiDesk to start the translator.", tag: "cab-ask", urgent: true, ttl: 180 }).catch(() => 0)]);
  return { id: r.id };
}
/** How it's going, asked every few seconds by the phone that asked. talk: the translator's link, once it's on. */
export async function cabAskView(admin: SupabaseClient, s: unknown, device: unknown, id: unknown) {
  const { t, dev } = await driverOf(admin, s, device);
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(id ?? ""))) throw new ToolError("Not found");
  const { data, error } = await admin.rpc("cab_ask_view", { p_code: t.code, p_device: dev, p_id: id });
  if (error) throw error;
  if (data?.status === "done") return { ...data, ride: await rideView(admin, t.code, dev, String(id)) };   // the end of the ride (112)
  if (data?.status !== "linked") return data ?? { status: "gone", seen: false };
  return { ...data, talk: await talkLink(admin, t.code) };
}
/** The fare, the receipt and TaxiPass for a ride that has ended. Null: scans are off (112). */
async function rideView(admin: SupabaseClient, code: string, dev: string, id: string) {
  const { data, error } = await admin.rpc("cab_ride_view", { p_code: code, p_device: dev, p_id: id });
  if (error) { console.error("scan ride:", error.message); return null; }
  return data ?? null;
}
/** The passenger says if the fare the driver typed is right. */
export async function cabRideAgree(admin: SupabaseClient, s: unknown, device: unknown, p: Record<string, unknown>) {
  const { t, dev } = await driverOf(admin, s, device);
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(p.id ?? "")) || !Number.isInteger(p.fare_pence) || typeof p.yes !== "boolean") throw new ToolError("Not found");
  const { data, error } = await admin.rpc("cab_ride_agree", { p_code: t.code, p_device: dev, p_id: p.id, p_pence: p.fare_pence, p_yes: p.yes });
  if (error) throw error;
  if (!data) throw new ToolError("This ride can't be changed any more.");
  if (!p.yes) await pushTaxicode(admin, t.code, { title: "Your passenger says the fare isn't right", body: "Check it in TaxiDesk.", tag: "cab-fare", urgent: true, ttl: 600 }).catch(() => 0);
  return { ride: data };
}
/** The ride on the passenger's map: where the cab is, when their own phone doesn't know, and the way to where they're going, in the traffic if it's to be had. Only while
 *  that ride is on. Where the phone is goes to the route service as a place on a road, never whose it is, and isn't kept. */
const ways = new Map<string, number>();
export async function cabWay(admin: SupabaseClient, s: unknown, device: unknown, p: Record<string, unknown>) {
  const { t, dev } = await driverOf(admin, s, device);
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(p.id ?? ""))) throw new ToolError("Not found");
  const { data, error } = await admin.rpc("cab_ride_where", { p_code: t.code, p_device: dev, p_id: p.id });
  if (error) throw error;
  if (!data) return { cab: null, route: null };
  // deno-lint-ignore no-explicit-any
  const spot = (v: any) => (typeof v?.lat === "number" && typeof v?.lng === "number" ? [v.lng, v.lat] : null), at = spot(p.at), cab = at ? null : data.cab, id = String(p.id);
  const points = p.route === true ? places([at ?? spot(cab), spot(p.to)]) : null, now = Date.now();
  if (!points || now - (ways.get(id) ?? 0) < 15000) return { cab, route: null };
  if (ways.size > 5000) ways.clear(); ways.set(id, now);
  const r = await trafficRoute(`ride ${id}`, points, { turns: true }) ?? await freeRoute(points), line = r?.geometry?.coordinates;
  return { cab, route: r && line && line.length > 1 ? { secs: Math.round(r.duration), line: line.map(([x, y]) => [Number(x.toFixed(5)), Number(y.toFixed(5))]) } : null };
}
/** One scan of the sticker, for the count of each driver's scans. Never in the way of the page. */
export async function cabScan(admin: SupabaseClient, s: unknown, device: unknown) {
  const { t, dev } = await driverOf(admin, s, device);
  const { error } = await admin.rpc("cab_scan", { p_code: t.code, p_device: dev });
  if (error) console.error("scan:", error.message);
}
/** The translator's link in this cab, while it's on (072). */
async function talkLink(admin: SupabaseClient, code: string): Promise<string | null> {
  const { data: rows } = await admin.from("drivers").select("id").eq("taxicode", code).limit(20);
  if (!rows?.length) return null;
  const { data } = await admin.from("pax_links").select("token").in("driver_id", rows.map((r) => r.id)).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1);
  return data?.[0]?.token ?? null;
}

export const _test = { pounds };
