// The office typing its own WhatsApp messages to a customer or driver (the box under the chat in the office app).
// While the office is talking to someone, the AI reader and the automatic "booking link" reply stay quiet for that
// person (chats.state.office_until), so the two don't talk over each other. Used by dispatch, whatsapp and relay.
// Every query is pinned to the company that owns the chat.
import { inWindow, type WhatsAppClient } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { backupOf, customerWroteToBackup } from "./backup.ts";

export class ChatError extends Error {}
/** How long the AI stays quiet after the office sends a message (each message starts it again). */
export const QUIET_HOURS = 2;
const DAY = 24 * 3600_000;

/** True while the office has taken over this person's chat: no AI replies, no automatic booking link. */
export async function officeHasChat(db: SupabaseClient, company: string, waId: string, now = Date.now()): Promise<boolean> {
  const { data } = await db.from("chats").select("state").eq("company_id", company).eq("wa_id", waId).maybeSingle();
  const until = (data?.state as Record<string, unknown> | null)?.office_until;
  return typeof until === "string" && Date.parse(until) > now;
}

async function setQuiet(db: SupabaseClient, company: string, waId: string, until: string | null) {
  const { data } = await db.from("chats").select("state").eq("company_id", company).eq("wa_id", waId).maybeSingle();
  const st = { ...((data?.state as Record<string, unknown> | null) ?? {}) };
  if (until) st.office_until = until; else delete st.office_until;
  await db.from("chats").upsert({ company_id: company, wa_id: waId, state: st, updated_at: new Date().toISOString() }, { onConflict: "company_id,wa_id" });
}

async function mustOffice(user: SupabaseClient, company: string) {
  const { data } = await user.rpc("has_role", { c: company, roles: ["owner", "dispatcher"] });
  if (data !== true) throw new ChatError("You don't have permission for that.");
}
const phoneOf = (to: unknown) => {
  const w = String(to ?? "").replace(/\D/g, "");
  if (!/^\d{8,15}$/.test(w)) throw new ChatError("That WhatsApp number looks wrong.");
  return w;
};

/** What the box under the chat needs to know: can a typed message go, which way, and is the AI paused. */
export async function chatInfo(user: SupabaseClient, admin: SupabaseClient, p: { company_id: string; to: string }) {
  const company = String(p.company_id), to = phoneOf(p.to);
  await mustOffice(user, company);
  const [{ data: chat }, { data: driver }, { data: line }, backup] = await Promise.all([
    admin.from("chats").select("last_inbound,state").eq("company_id", company).eq("wa_id", to).maybeSingle(),
    admin.from("drivers").select("wa_last_inbound").eq("company_id", company).eq("phone", to).maybeSingle(),
    admin.from("companies").select("wa_phone_number_id").eq("id", company).maybeSingle(),
    backupOf(admin, company).catch(() => null),
  ]);
  const last = [chat?.last_inbound, driver?.wa_last_inbound].filter(Boolean).map((t) => Date.parse(String(t))).sort().pop();
  const viaLine = !!line?.wa_phone_number_id && !!last && Date.now() - last < DAY;
  const viaBackup = !viaLine && !!backup && (!!driver || await customerWroteToBackup(admin, company, to).catch(() => false));
  const until = (chat?.state as Record<string, unknown> | null)?.office_until;
  return {
    can_send: viaLine ? "line" : viaBackup ? "backup" : null,
    window_ends: viaLine ? new Date(last! + DAY).toISOString() : null,
    office_until: typeof until === "string" && Date.parse(until) > Date.now() ? until : null,
    is_driver: !!driver,
  };
}

/** Sends the office's own typed text: the WhatsApp line inside 24 hours, otherwise the desktop backup. */
export async function sendOfficeText(user: SupabaseClient, admin: SupabaseClient, lineWa: () => Promise<WhatsAppClient>,
  p: { company_id: string; to: string; text: string }) {
  const company = String(p.company_id), to = phoneOf(p.to), body = String(p.text ?? "").trim().slice(0, 4000);
  await mustOffice(user, company);
  if (!body) throw new ChatError("Type a message first.");
  const [{ data: chat }, { data: driver }] = await Promise.all([
    admin.from("chats").select("last_inbound").eq("company_id", company).eq("wa_id", to).maybeSingle(),
    admin.from("drivers").select("id,is_test,wa_last_inbound").eq("company_id", company).eq("phone", to).maybeSingle(),
  ]);
  if (driver?.is_test) throw new ChatError("That's a demo test driver, so nothing is sent.");
  let messageId = "", via = "";
  if (inWindow(chat?.last_inbound) || inWindow(driver?.wa_last_inbound)) {
    const wa = await lineWa().catch(() => null);
    if (wa) {
      try { messageId = (await wa.text(to, body)).messageId; via = "line"; } catch (e) { console.error("office text:", e); }
    }
  }
  if (!messageId) {
    const bk = await backupOf(admin, company).catch(() => null);
    if (bk && (driver || await customerWroteToBackup(admin, company, to).catch(() => false))) {
      messageId = (await bk.text(to, body, "text")).messageId; via = "backup";
    }
  }
  if (!messageId) throw new ChatError("They haven't messaged you in the last 24 hours, so WhatsApp won't let you send a typed message. Use “Open in my WhatsApp” instead.");
  await admin.from("wa_log").insert({ company_id: company, direction: "out", wa_id: to, kind: "text",
    body: (via === "backup" ? `${body} (desktop backup)` : body).slice(0, 2000), wa_message_id: messageId });
  const until = new Date(Date.now() + QUIET_HOURS * 3600_000).toISOString();
  if (!driver) await setQuiet(admin, company, to, until);
  return { sent: true, via, office_until: driver ? null : until };
}

/** The office hands the chat back to the AI (or takes it over without sending anything yet). */
export async function setOfficeChat(user: SupabaseClient, admin: SupabaseClient, p: { company_id: string; to: string; on: boolean }) {
  const company = String(p.company_id), to = phoneOf(p.to);
  await mustOffice(user, company);
  const until = p.on ? new Date(Date.now() + QUIET_HOURS * 3600_000).toISOString() : null;
  await setQuiet(admin, company, to, until);
  return { office_until: until };
}
