// Driver's diary reminders (migration 066). Every 5 minutes the database calls the driver function (action "remind")
// with a key from its vault. job_reminders_due() marks and returns each job due a reminder (the times the driver
// chose in the app, migration 069: 24 hours, 2 hours, 1 hour or 30 minutes before; 1 hour unless they change it); the
// driver of that job, at that firm only, gets an app alert, and a WhatsApp message when they've written to the firm
// in the last 24 hours (a free message, no template needed).
import { inWindow, WhatsAppClient } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { pushDriver } from "./push.ts";

interface Due { company_id: string; cab_id: string; driver_id: string; ref: string; pickup_at: string; pickup: string | null;
  dropoff: string | null; vip: boolean; firm: string; cab: number; cabs: number; mins?: number }

export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });

/** "in 1 hour", "in 2 hours", "tomorrow" ...: the reminder the driver chose, or the time left. */
export function inTime(pickupAt: string, chosen?: number, now = Date.now()): string {
  const left = Math.round((new Date(pickupAt).getTime() - now) / 60000);
  const mins = chosen && Math.abs(left - chosen) <= 15 ? chosen : Math.max(5, Math.round(left / 5) * 5);
  if (mins >= 1200) {
    const day = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
    return day(new Date(pickupAt).getTime()) === day(now + 86400000) ? "tomorrow" : "in 24 hours";
  }
  if (mins >= 90) return `in ${Math.round(mins / 60)} hours`;
  if (mins >= 55) return "in 1 hour";
  return `in ${mins} minutes`;
}

/** The words of one reminder. A VIP job's addresses stay hidden, as in the app. */
export function reminderText(j: Due, now = Date.now()): { title: string; body: string } {
  const inWords = inTime(j.pickup_at, j.mins, now);
  const cab = j.cabs > 1 ? ` (cab ${j.cab} of ${j.cabs})` : "";
  const where = j.vip ? "VIP job: open the app for the address." : [j.pickup, j.dropoff ? `to ${j.dropoff}` : ""].filter(Boolean).join("\n");
  return { title: `Job ${j.ref}${cab} ${inWords}, at ${hhmm(j.pickup_at)}`, body: `${j.firm}\n${where}`.trim() };
}

export async function remindJobs(admin: SupabaseClient): Promise<{ due: number; pushed: number; whatsapp: number }> {
  const { data, error } = await admin.rpc("job_reminders_due");
  if (error) throw error;
  let pushed = 0, whatsapp = 0;
  for (const j of (data ?? []) as Due[]) {
    const { title, body } = reminderText(j);
    pushed += await pushDriver(admin, j.company_id, j.driver_id, { title, body, tag: `remind-${j.cab_id}`, urgent: true }).catch(() => 0);
    if (await whatsappDriver(admin, j.company_id, j.driver_id, `*${title}*\n${body}`)) whatsapp++;
  }
  return { due: (data ?? []).length, pushed, whatsapp };
}

async function whatsappDriver(admin: SupabaseClient, company: string, driverId: string, text: string): Promise<boolean> {
  const { data: d } = await admin.from("drivers").select("phone,is_test,wa_last_inbound").eq("id", driverId).eq("company_id", company).maybeSingle();
  if (!d?.phone || d.is_test || /^4477009009\d\d$/.test(d.phone) || !inWindow(d.wa_last_inbound)) return false;
  const { data: lines } = await admin.rpc("line_of_company", { c: company });
  const line = (lines as { token: string; phone_number_id: string }[] | null)?.[0];
  if (!line) return false;
  try {
    const r = await new WhatsAppClient({ token: line.token, phoneNumberId: line.phone_number_id }).text(d.phone, text);
    await admin.from("wa_log").insert({ company_id: company, direction: "out", wa_id: d.phone, kind: "reminder.driver", body: text.slice(0, 2000), wa_message_id: r.messageId });
    return true;
  } catch (e) { console.error("reminder whatsapp:", e); return false; }
}
