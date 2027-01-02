// "Send to group chat" on a job (114): the job offer as a post in the firm's drivers' WhatsApp group, sent by the office PC (026).
// Never the passenger's name, phone or the office's notes; a VIP job's addresses and flight are left out too, as in offers to drivers.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { ShowError } from "./media.ts";
import { money, when } from "./offers.ts";
import { backupOf } from "./backup.ts";
import { routeLine } from "./route.ts";

const Bad = ShowError;

/** Without text: the words to check first, and whether the PC can post them. With text: posts it. The caller checks the person's role. */
export async function groupOffer(admin: SupabaseClient, company: string, uid: string, cabId: string, text?: string) {
  const { data: cab } = await admin.from("booking_cabs").select("id,n,pax,bags,driver_pay_pence,status,booking:bookings(*,profile:driver_profiles(name))")
    .eq("id", cabId).eq("company_id", company).maybeSingle();
  if (!cab) throw new Bad("Job not found.");
  const b = cab.booking as any;
  if (!["open", "offered"].includes(cab.status) || b.status === "cancelled") throw new Bad("That cab is already allocated or cancelled.");
  if (b.is_test) throw new Bad("This is a test job, so it isn't posted to your real group.");
  const [{ data: relay }, online] = await Promise.all([
    admin.from("wa_relays").select("group_id,group_name").eq("company_id", company).maybeSingle(), backupOf(admin, company)]);

  if (text === undefined) {
    const [{ data: co }, { count }] = await Promise.all([admin.from("companies").select("name").eq("id", company).single(),
      admin.from("booking_cabs").select("id", { count: "exact", head: true }).eq("booking_id", b.id).eq("company_id", company)]);
    const lines = [`🚕 *Job offer from ${co?.name ?? ""}* (${b.ref})`, "", `🕒 ${when(b.pickup_at)}`,
      `📍 ${b.vip ? "VIP job: pickup and passenger details once it's yours" : routeLine(b)}`,
      `👥 ${cab.pax} passenger${cab.pax === 1 ? "" : "s"}, ${cab.bags} bag${cab.bags === 1 ? "" : "s"}${(count ?? 1) > 1 ? ` (cab ${cab.n} of ${count})` : ""}`,
      b.profile?.name ? `⭐ ${b.profile.name}` : null, b.flight && !b.vip ? `✈️ ${b.flight}` : null,
      cab.driver_pay_pence ? `💷 Pay: ${money(cab.driver_pay_pence)}` : null, "", "Reply here if you can do it. The office will confirm who gets it."];
    return { text: lines.filter((l) => l !== null).join("\n"), group: relay?.group_id ? relay.group_name : null, online: !!online };
  }

  const body = text.trim();
  if (!body || body.length > 4000) throw new Bad("Write the message first (up to 4,000 characters).");
  if (!relay?.group_id) throw new Bad("Choose your group chat first: Settings > WhatsApp desktop backup.");
  if (!online) throw new Bad("The office PC isn't online with WhatsApp signed in, so it can't post. Open TaxiDesk on it and try again.");
  const { data: dup } = await admin.from("wa_outbox").select("id").eq("company_id", company).eq("cab_id", cab.id).eq("kind", "group")
    .in("status", ["queued", "sending", "sent"]).gt("created_at", new Date(Date.now() - 60_000).toISOString()).limit(1);
  if (dup?.length) throw new Bad("It was sent to the group less than a minute ago.");
  const { error } = await admin.from("wa_outbox").insert({ company_id: company, wa_id: relay.group_id, body, kind: "group", cab_id: cab.id });
  if (error) throw error;
  await admin.from("audit_log").insert({ company_id: company, user_id: uid, action: "job.group_post", details: { ref: b.ref, cab: cab.n } });
  return { queued: true, group: relay.group_name };
}
