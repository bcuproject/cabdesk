// Customer updates on WhatsApp: driver given the job, on the way, outside. Shared by the whatsapp, dispatch and
// public functions. Each update goes at most once per cab, only when the company has switched updates on, and
// always on the line of the company that owns the cab.
import { inWindow, WhatsAppClient } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { backupOf, customerWroteToBackup } from "./backup.ts";

export type CustomerEvent = "allocated" | "on_way" | "arrived";

const MODELS: Record<string, string> = { TX: "black LEVC TX", TX4: "black cab (TX4)", VITO: "Mercedes Vito taxi", DYN: "Nissan Dynamo taxi" };
const time = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Sends one update to the passenger. Never throws: returns what happened, for the log. */
export async function tellCustomer(db: SupabaseClient, company: string, cabId: string, event: CustomerEvent): Promise<string> {
  try {
    const { data: j } = await db.rpc("customer_update_info", { p_company: company, p_cab: cabId });
    if (!j) return "no job";
    if (!j.on) return "updates off";
    if (!j.phone) return "no passenger mobile";
    // Demo mode's test jobs never message anyone (before migration 023 the lookup fails and this check is skipped).
    const { data: bc } = await db.from("booking_cabs").select("bookings(is_test)").eq("id", cabId).eq("company_id", company).maybeSingle();
    if ((bc as any)?.bookings?.is_test === true || /^4477009009\d\d$/.test(j.phone)) return "test job";
    if ((j.told ?? []).includes(event)) return "already told";
    const { data: lines } = await db.rpc("line_of_company", { c: company });
    const line = (lines as { token: string; phone_number_id: string }[] | null)?.[0];

    const cab = [j.colour && j.colour !== "Black" ? j.colour.toLowerCase() : "", MODELS[j.model] ?? "taxi"].filter(Boolean).join(" ");
    const who = `${j.driver ?? "Your driver"}${j.cabs > 1 ? ` (cab ${j.cab} of ${j.cabs})` : ""}`;
    const plate = j.plate ? `, reg ${j.plate}` : "";
    // The driver's mobile, so the passenger can call them (Settings > "Give passengers the driver's phone number", on unless switched off).
    const phone = await driverPhone(db, company, cabId);
    const call = phone ? ` Driver's phone: ${phone}` : "";
    const text = event === "allocated"
      ? `Your driver for ${j.ref} on ${time(j.pickup_at)} is ${who} in a ${cab}${plate}.${call}`
      : event === "on_way"
      ? `${who} is on the way to ${j.pickup} for ${j.ref}, in a ${cab}${plate}.`
      : `${who} is outside at ${j.pickup}, in a ${cab}${plate}.${call}`;

    const { data: chat } = await db.from("chats").select("last_inbound").eq("company_id", company).eq("wa_id", j.phone).maybeSingle();
    const open = inWindow(chat?.last_inbound);
    if (!line || (!open && !j.template)) {
      // Desktop backup (office PC), only for a customer who has written to the backup number.
      const backup = await backupOf(db, company);
      if (!backup) return line ? "customer outside 24 hours and no update template" : "no WhatsApp line";
      if (!(await customerWroteToBackup(db, company, j.phone))) return "customer hasn't written to the desktop backup";
      const { data: first } = await db.rpc("mark_told", { p_company: company, p_cab: cabId, p_event: event });
      if (first !== true) return "already told";
      const r = await backup.text(j.phone, `${text}\n\n${j.company}`, `customer.${event}`);
      await db.from("wa_log").insert({ company_id: company, direction: "out", wa_id: j.phone, kind: `customer.${event}`, body: `${text} (desktop backup)`.slice(0, 2000), wa_message_id: r.messageId });
      return "sent";
    }

    // Only one of these per cab, even if two taps arrive at once.
    const { data: first } = await db.rpc("mark_told", { p_company: company, p_cab: cabId, p_event: event });
    if (first !== true) return "already told";

    const wa = new WhatsAppClient({ token: line.token, phoneNumberId: line.phone_number_id });
    const id = open
      ? (await wa.text(j.phone, `${text}\n\n${j.company}`)).messageId
      : (await wa.template(j.phone, j.template, "en_GB", WhatsAppClient.bodyParams([text]))).messageId;
    await db.from("wa_log").insert({ company_id: company, direction: "out", wa_id: j.phone, kind: `customer.${event}`, body: text.slice(0, 2000), wa_message_id: id });
    return "sent";
  } catch (e) {
    console.error(`customer update ${event} for cab ${cabId}:`, e);
    await db.from("wa_log").insert({ company_id: company, direction: "out", kind: `customer.${event}`, body: `not sent: ${(e as Error).message}`.slice(0, 2000) });
    return "failed";
  }
}

/** The cab's driver's number as +44..., or null when the firm has switched it off or there's no real number. */
async function driverPhone(db: SupabaseClient, company: string, cabId: string): Promise<string | null> {
  const { data: co } = await db.from("companies").select("settings").eq("id", company).maybeSingle();
  if (co?.settings?.share_driver_phone === false) return null;
  const { data: bc } = await db.from("booking_cabs").select("driver_id").eq("id", cabId).eq("company_id", company).maybeSingle();
  if (!bc?.driver_id) return null;
  const { data: d } = await db.from("drivers").select("phone").eq("id", bc.driver_id).eq("company_id", company).maybeSingle();
  const p = String(d?.phone ?? "");
  return /^[0-9]{8,15}$/.test(p) && !/^4477009009\d\d$/.test(p) ? `+${p}` : null;
}
