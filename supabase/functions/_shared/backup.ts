// WhatsApp desktop backup (migration 026): when a firm's Meta line is down or not set up, messages are queued in
// wa_outbox and the firm's office PC (desktop/ app, signed in to WhatsApp Web with a second number) sends them.
// Shared by dispatch, whatsapp, public and relay. Every query is pinned to the company that owns the message.
//
// To keep the backup number from being banned, it never messages a customer who hasn't written to that number
// first (in the last 30 days). Drivers are the firm's own people and can be messaged any time.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const ONLINE_MS = 10 * 60_000;          // the PC checks in every few seconds; 10 minutes of silence = offline
const CUSTOMER_DAYS = 30;

export interface Backup {
  company: string;
  /** Queues one text for the PC. Returns an id like "bk:<uuid>" for wa_log. */
  text(to: string, body: string, kind: string): Promise<{ messageId: string }>;
}

/** The firm's desktop backup if its PC has checked in recently and WhatsApp Web is signed in, otherwise null. */
export async function backupOf(db: SupabaseClient, company: string): Promise<Backup | null> {
  const { data: r } = await db.from("wa_relays").select("ready,last_seen_at").eq("company_id", company).maybeSingle();
  if (!r?.ready || !r.last_seen_at || Date.now() - Date.parse(r.last_seen_at) > ONLINE_MS) return null;
  return {
    company,
    async text(to, body, kind) {
      const wa = String(to).replace(/\D/g, "");
      const { data, error } = await db.from("wa_outbox").insert({ company_id: company, wa_id: wa, body: body.slice(0, 4000), kind })
        .select("id").single();
      if (error || !data) throw new Error(`backup queue: ${error?.message ?? "not saved"}`);
      return { messageId: `bk:${data.id}` };
    },
  };
}

/** True when this customer wrote to the firm's backup number in the last 30 days (set by the relay function). */
export async function customerWroteToBackup(db: SupabaseClient, company: string, waId: string): Promise<boolean> {
  const { data } = await db.from("chats").select("state").eq("company_id", company).eq("wa_id", waId).maybeSingle();
  const at = (data?.state as Record<string, unknown> | null)?.backup_in;
  return typeof at === "string" && Date.now() - Date.parse(at) < CUSTOMER_DAYS * 86_400_000;
}

/** WhatsApp Web has no tap buttons, so offers and quotes ask for a one-word reply instead. */
export const replyWords = (yes: string, no: string) => `\n\nReply *YES* to ${yes} or *NO* to ${no}.`;
