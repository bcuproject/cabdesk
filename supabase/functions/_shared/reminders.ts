// Driver's diary reminders (migration 066). Every 5 minutes the database calls the driver function (action "remind")
// with a key from its vault. job_reminders_due() marks and returns each job whose pickup is about an hour away; the
// driver of that job, at that firm only, gets an app alert, and a WhatsApp message when they've written to the firm
// in the last 24 hours (a free message, no template needed).
import { inWindow, WhatsAppClient } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { pushDriver } from "./push.ts";

interface Due { company_id: string; cab_id: string; driver_id: string; ref: string; pickup_at: string; pickup: string | null;
  dropoff: string | null; vip: boolean; firm: string; cab: number; cabs: number }

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });

/** The words of one reminder. A VIP job's addresses stay hidden, as in the app. */
export function reminderText(j: Due, now = Date.now()): { title: string; body: string } {
  const mins = Math.max(5, Math.round((new Date(j.pickup_at).getTime() - now) / 60000 / 5) * 5);
  const inWords = mins >= 55 ? "in 1 hour" : `in ${mins} minutes`;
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
