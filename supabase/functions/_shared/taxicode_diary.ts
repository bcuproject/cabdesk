// While TaxiCode is followed (taxicode_server.ts), a driver's own bookings, their favourite passengers and the drivers they share work with are
// kept there, and so are the rules for them (taxicode-server, 007_diary.sql). Every question goes with the driver's own key. Here:
//   ownThere      → passes on what the driver does in the app, under the names the app uses
//   diaryThere    → what the app shows, and two copies TaxiDesk needs: the sticker's id, and who shares work (for passing on office jobs, 096)
//   fanThere      → what a passenger does on the sticker's page (cab.html), or on WhatsApp after scanning the driver's QR code
//   stickerThere  → whose a sticker is, when TaxiDesk hasn't seen it yet
//   alertsThere   → TaxiCode sends no phone alerts itself: collects the ones waiting there and sends them
//   flightsThere  → which of their airport bookings to check, and what was found
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { pushTaxicode } from "./push.ts";
import { fitLine, fits } from "./diary_check.ts";
import { backAlert, coverAlert, mateAsksAlert, mateYesAlert, nobodyAlert, tookAlert } from "./taxicode_more.ts";
import { type FlightJobs, receiptAlert, remindAlert, requestAlert, savedAlert, stickerUrl, talkAlert, thereAlert } from "./taxicode_tools.ts";
import { asTaxiDesk, mine, noKey } from "./taxicode_server.ts";

// deno-lint-ignore no-explicit-any
type Any = Record<string, any>;

/** What the driver does. Null: not one of these. */
export async function ownThere(key: string, a: string, p: Any): Promise<Any | null> {
  const id = String(p.id ?? ""), send = (action: string, more: Any = {}) => mine(key, { action, ...more });
  const booking = { pickup_at: p.pickup_at, pickup: p.pickup, dropoff: p.dropoff, passenger: p.passenger, phone: p.phone, flight: p.flight, price_pence: p.price_pence, note: p.note, repeat: p.repeat, weeks: p.weeks };
  switch (a) {
    case "own_add": return await send("diary_add", { booking, ...(p.customer ? { customer: String(p.customer) } : {}) });
    // Their own private customers (taxicode-server, 012): TaxiCode checks each one is in this driver's list
    case "customer_save": return await send("customer_save", { ...(p.id ? { id } : {}), customer: p.customer });
    case "customer_remove": return await send("customer_remove", { id });
    case "own_edit": return await send("diary_edit", { id, booking });
    case "own_set": return await send("diary_set", { id, status: p.status, all: p.all === true });
    case "own_answer": return await send("diary_answer", { id, yes: p.yes === true, cover: p.cover === true });
    // Arrived and No-show on their own booking. Where the phone is goes with the question; TaxiCode compares it with the pickup and doesn't keep it.
    case "own_arrived": case "own_no_show": return await send(a === "own_arrived" ? "diary_arrived" : "diary_no_show", { id, lat: p.lat, lng: p.lng, acc: p.acc, anyway: p.anyway === true });
    case "own_show_undo": return await send("diary_show_undo", { id });
    case "receipt_ask_no": return await send("receipt_ask_no", { id });
    case "own_pass": return await send("diary_pass", { id, to: p.to });
    case "pass_cancel": return await send("diary_pass_stop", { id, no: p.no === true });
    case "mate_ask": return await send("mate_ask", { code: p.code });
    case "mate_answer": return await send("mate_answer", { code: p.code, yes: p.yes === true });
    case "mate_remove": return await send("mate_remove", { code: p.code });
    case "going_share": return await send("work_set", { going: p.going ?? null });
  }
  return null;
}
export const workThere = (key: string, set: { remind_mins?: number[]; cover_auto?: boolean }) => mine(key, { action: "work_set", ...set });

/** For the Diary and Me tabs. If TaxiCode doesn't answer the rest still opens, and the app says so. */
export async function diaryThere(admin: SupabaseClient, key: string, code: string): Promise<Any> {
  const v = await mine(key, { action: "diary" }, 5000).catch((e) => (console.error("diary there:", e.message), null));
  if (!v) return { own: [], fans: [], mates: [], receipt_asks: [], going: null, diary_missing: true };
  const { data: t } = await admin.from("taxicodes").select("sticker").eq("code", code).maybeSingle();
  const [{ error }, took] = await Promise.all([
    t && t.sticker !== v.sticker ? admin.from("taxicodes").update({ sticker: v.sticker }).eq("code", code) : { error: null },
    admin.rpc("taxicode_mates_took", { p_code: code, p_mates: (v.mates as Any[]).filter((m) => m.status === "yes").map((m) => m.code) })]);
  for (const e of [error, took.error]) if (e) console.error("diary there: a copy wasn't kept:", e.message);
  return { ...v, sticker_url: stickerUrl(v.sticker) };
}

/** A new driver's QR code is in their sign-up email before their sticker's id was ever copied here (diaryThere): ask whose it is, once. */
export async function stickerThere(admin: SupabaseClient, s: unknown) {
  const sticker = String(s ?? "").toUpperCase();
  if (!/^[A-Z2-9]{8}$/.test(sticker)) return;
  const { data } = await admin.from("taxicodes").select("code").eq("sticker", sticker).maybeSingle();
  if (data) return;
  const { code } = await asTaxiDesk({ action: "system_sticker", s: sticker }).catch((e) => (console.error("sticker there:", e.message), { code: null }));
  if (!code) return;
  const { error } = await admin.from("taxicodes").update({ sticker }).eq("code", code);
  if (error) console.error("sticker there: a copy wasn't kept:", error.message);
}
/** What this passenger gave and asked for: {me, bookings, receipt}. */
export const fanThere = (action: "fan_view" | "fan_save" | "fan_book" | "fan_receipt" | "fan_talk" | "fan_there", s: unknown, device: unknown, details?: Any) => noKey({ action, s, device, details });

/** The words of an alert that was waiting there. */
export function alertText(kind: string, d: Any) {
  switch (kind) {
    case "remind": return remindAlert(d as Parameters<typeof remindAlert>[0]);
    case "request": return requestAlert(d.name, d as Parameters<typeof requestAlert>[1]);
    case "fan_receipt": return receiptAlert(d.name ?? "A passenger");
    case "fan_talk": return talkAlert(d.name ?? null);
    case "fan_there": return thereAlert(d.name ?? null, d as Parameters<typeof thereAlert>[1]);
    case "saved": return savedAlert(d.name ?? null);
    case "mate_asks": return mateAsksAlert(d.name);
    case "mate_yes": return mateYesAlert(d.name);
    case "cover_asked": return coverAlert(d as Parameters<typeof coverAlert>[0]);
    case "cover_taken": return tookAlert(d as Parameters<typeof tookAlert>[0], d.name);
    case "cover_none": return nobodyAlert(d as Parameters<typeof nobodyAlert>[0]);
    case "cover_back": return backAlert(d as Parameters<typeof backAlert>[0], d.name);
    case "cover_lost": return backAlert(d as Parameters<typeof backAlert>[0], "The driver who took it");
  }
  return null;   // a newer TaxiCode's: nothing to say here yet
}
/** due: also the reminders and unanswered jobs that are due by the clock (the 5-minute schedule). */
export async function alertsThere(admin: SupabaseClient, due = false) {
  const { alerts } = await asTaxiDesk({ action: "system_alerts", due }) as { alerts: { code: string; kind: string; data: Any }[] };
  let pushed = 0;
  await Promise.all(alerts.map(async (x) => { const t = alertText(x.kind, x.data);
    if (t && (x.kind === "request" || x.kind === "cover_asked") && x.data.pickup_at) t.body = [t.body, fitLine((await fits(admin, x.code, [x.data.pickup_at]).catch(() => []))[0])].filter(Boolean).join("\n");   // 108
    if (t) pushed += await pushTaxicode(admin, x.code, t).catch(() => 0); }));
  return { due: alerts.length, pushed };
}

export const flightsThere: FlightJobs = {
  list: async () => (await asTaxiDesk({ action: "system_flights" })).flights,
  save: async (j, found) => { await asTaxiDesk({ action: "system_flight", id: j.id, flight: j.flight, found }); },
};
