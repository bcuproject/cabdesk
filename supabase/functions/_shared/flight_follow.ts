// Taxi offer after a flight suggestion (migration 043). Runs in the 10-minute "flights" schedule.
//  * Booked: Travelpayouts' statistics API reports bookings with the SubID we put on that reply's links. When one
//    comes in, we WhatsApp the customer once: "you've booked your flight, want a cab to the airport?"
//  * Follow-up: 2 hours after the flights were sent, if nothing is booked yet, they haven't written since and they
//    haven't asked for a cab, we ask once.
// Either way their reply carries on as a cab request (the draft to the airport is put back). Sent on the firm's Meta
// line inside WhatsApp's 24-hour window, else through the desktop backup to a customer who wrote to it. Never to a
// firm that has switched flight suggestions or the message reader off, and never twice.
// Every query is pinned to the suggestion's firm.
import { inWindow, WhatsAppClient } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { canSearchFlights } from "./flightsearch.ts";
import { backupOf, customerWroteToBackup } from "./backup.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const FOLLOW_H = 2;          // ask after this long without a booking
const LOOK_DAYS = 3;         // bookings reported this long after the links were sent still count

export interface Suggestion {
  id: string; company_id: string; wa_id: string; code: string; to_name: string | null; fly_date: string | null;
  airport: string | null; draft: Record<string, unknown> | null; sent_at: string; booked_at: string | null;
  told_booked_at: string | null; followed_up_at: string | null;
}

/** Bookings Travelpayouts has seen since `since` (YYYY-MM-DD): sub_id → action, cancelled ones left out. */
export async function bookingsSince(since: string, f: typeof fetch = fetch): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let offset = 0; offset < 1000; offset += 200) {
    const r = await f("https://api.travelpayouts.com/statistics/v1/execute_query", {
      method: "POST", signal: AbortSignal.timeout(15000),
      headers: { "X-Access-Token": env("TRAVELPAYOUTS_TOKEN"), "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: ["action_id", "sub_id", "state", "created_at"],
        filters: [{ field: "type", op: "eq", value: "action" }, { field: "date", op: "ge", value: since }],
        sort: [{ field: "created_at", order: "desc" }], offset, limit: 200,
      }),
    });
    if (!r.ok) throw new Error(`Travelpayouts statistics ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    const rows: any[] = Array.isArray(j?.results) ? j.results : [];
    for (const x of rows) {
      if (/cancel/i.test(String(x?.state ?? ""))) continue;
      // the SubID comes back as "code" or ".code" (the part after the marker)
      const code = /(wa[0-9a-f]{14})/.exec(String(x?.sub_id ?? ""))?.[1];
      if (code && !out.has(code)) out.set(code, String(x?.action_id ?? ""));
    }
    if (rows.length < 200) break;
  }
  return out;
}

const day = (d: string | null) => d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }) : "";

/** The two messages. Pure, for tests. */
export function bookedText(s: Pick<Suggestion, "to_name" | "fly_date" | "airport">) {
  return `✈️ Looks like you've booked your flight${s.to_name ? ` to ${s.to_name}` : ""}${s.fly_date ? ` on ${day(s.fly_date)}` : ""}, have a great trip!\n\n🚕 Want a cab to ${s.airport || "the airport"}? Just tell me where to pick you up and your flight time, and I'll sort it.`;
}
export function followText(s: Pick<Suggestion, "to_name" | "fly_date" | "airport">) {
  return `Did you get your flight${s.to_name ? ` to ${s.to_name}` : ""} sorted?\n\n🚕 If you'd like a cab to ${s.airport || "the airport"}${s.fly_date ? ` on ${day(s.fly_date)}` : ""}, just tell me where to pick you up and your flight time.`;
}

/**
 * Whether to message: a cab already asked for, or the customer writing since, means they're sorted. Pure.
 * lastIn: their latest message on any channel (Meta line or desktop backup).
 */
export function shouldMessage(kind: "booked" | "follow", s: Suggestion, ctx: { lastIn: string | null; cabAsked: boolean }, now = new Date()) {
  if (s.told_booked_at || ctx.cabAsked) return false;
  if (kind === "follow") {
    if (s.booked_at || s.followed_up_at) return false;
    if (now.getTime() - Date.parse(s.sent_at) < FOLLOW_H * 3600_000) return false;
    if (ctx.lastIn && Date.parse(ctx.lastIn) > Date.parse(s.sent_at)) return false;   // they've written since
  }
  return true;
}

export async function followFlights(db: SupabaseClient, now = new Date(), f: typeof fetch = fetch) {
  if (!canSearchFlights()) return { off: true };
  const since = new Date(now.getTime() - LOOK_DAYS * 86400_000);
  const { data: rows, error } = await db.from("flight_suggestions").select("*").gte("sent_at", since.toISOString())
    .is("told_booked_at", null).order("sent_at").limit(500);
  if (error) return { error: error.message };                       // migration 043 not applied yet
  const list = (rows ?? []) as Suggestion[];
  if (!list.length) return { open: 0 };

  let booked = new Map<string, string>();
  try { booked = await bookingsSince(since.toISOString().slice(0, 10), f); }
  catch (e) { console.error("flight follow: statistics:", e); }

  const firms = new Map<string, { on: boolean; wa: WhatsAppClient | null }>();
  const firm = async (c: string) => {
    if (!firms.has(c)) {
      const { data: co } = await db.from("companies").select("settings").eq("id", c).maybeSingle();
      const on = co?.settings?.read_messages === true && co?.settings?.flight_search !== false;
      const { data: lines } = on ? await db.rpc("line_of_company", { c }) : { data: null };
      const line = (lines as { token: string; phone_number_id: string }[] | null)?.[0];
      firms.set(c, { on, wa: line ? new WhatsAppClient({ token: line.token, phoneNumberId: line.phone_number_id }) : null });
    }
    return firms.get(c)!;
  };

  let told = 0, followed = 0;
  for (const s of list) {
    const action = booked.get(s.code);
    if (action && !s.booked_at) {
      s.booked_at = now.toISOString();
      await db.from("flight_suggestions").update({ booked_at: s.booked_at, action_id: action || null }).eq("id", s.id).eq("company_id", s.company_id);
      await db.from("audit_log").insert({ company_id: s.company_id, action: "whatsapp.flight_booked", details: { to: s.to_name, date: s.fly_date } }).then(() => {}, () => {});
    }
    const kind = s.booked_at ? "booked" : "follow";
    if (kind === "follow" && (s.followed_up_at || now.getTime() - Date.parse(s.sent_at) < FOLLOW_H * 3600_000)) continue;

    const { data: chat } = await db.from("chats").select("last_inbound,state").eq("company_id", s.company_id).eq("wa_id", s.wa_id).maybeSingle();
    const { count } = await db.from("enquiries").select("id", { count: "exact", head: true })
      .eq("company_id", s.company_id).eq("contact_phone", s.wa_id).gte("created_at", s.sent_at);
    const { data: last } = await db.from("wa_log").select("created_at").eq("company_id", s.company_id).eq("wa_id", s.wa_id)
      .eq("direction", "in").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const go = shouldMessage(kind, s, { lastIn: last?.created_at ?? null, cabAsked: (count ?? 0) > 0 }, now);
    const done = { [kind === "booked" ? "told_booked_at" : "followed_up_at"]: now.toISOString() };
    const fm = go ? await firm(s.company_id) : null;
    // the Meta line inside the 24-hour window, else the office PC's WhatsApp (only to someone who wrote to it)
    const send = !fm?.on ? null
      : fm.wa && inWindow(chat?.last_inbound, now.getTime()) ? { via: "meta" as const, wa: fm.wa }
      : await customerWroteToBackup(db, s.company_id, s.wa_id) ? await backupOf(db, s.company_id).then((b) => b ? { via: "backup" as const, b } : null)
      : null;
    if (go && fm?.on && !send) {
      // nothing can carry it right now (window shut, office PC offline): try again next time, the follow-up for a day
      if (kind === "booked" || now.getTime() - Date.parse(s.sent_at) < 24 * 3600_000) continue;
    }
    if (go && send) {
      const text = kind === "booked" ? bookedText(s) : followText(s);
      try {
        const id = send.via === "meta" ? (await send.wa.text(s.wa_id, text)).messageId : (await send.b.text(s.wa_id, text, `flight.${kind}`)).messageId;
        await db.from("wa_log").insert({ company_id: s.company_id, direction: "out", wa_id: s.wa_id, kind: `flight.${kind}`,
          body: send.via === "backup" ? `${text} (desktop backup)` : text, wa_message_id: id });
        // their answer carries on as a cab request to the airport
        if (s.draft) await db.from("chats").update({ state: { ...(chat?.state ?? {}), reader_draft: { trip: s.draft, at: now.toISOString(), card: null } } })
          .eq("company_id", s.company_id).eq("wa_id", s.wa_id);
        kind === "booked" ? told++ : followed++;
      } catch (e) {
        console.error(`flight follow ${s.code}:`, e);
        continue;                                                    // try again next time
      }
    }
    await db.from("flight_suggestions").update(done).eq("id", s.id).eq("company_id", s.company_id);
  }
  return { open: list.length, booked: booked.size, told, followed };
}
