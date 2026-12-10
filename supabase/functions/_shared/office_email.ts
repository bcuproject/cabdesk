// The office typing its own email to a customer (the box under an email conversation in the Emails tab), and the AI
// on/off switch on each email conversation, the same idea as WhatsApp (office_chat.ts). With the AI switched off for
// an address (email_chats.state.ai_off), the email reader leaves that customer's emails to the office until it is
// switched back on. No timer: it stays as set, and sending an email doesn't change it. Their emails still arrive and
// show in the conversation. Used by dispatch. Every query is pinned to the company that owns the conversation.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { firmCanSend, inboxAddress, parseAddress, sendEmail, sendingDomains } from "./mail.ts";

export class EmailError extends Error {}

async function mustOffice(user: SupabaseClient, company: string) {
  const { data } = await user.rpc("has_role", { c: company, roles: ["owner", "dispatcher"] });
  if (data !== true) throw new EmailError("You don't have permission for that.");
}
const addressOf = (to: unknown) => {
  const a = parseAddress(String(to ?? ""));
  if (!a || /^bookings-[a-z0-9-]+@/.test(a.email)) throw new EmailError("That email address looks wrong.");
  return a.email;
};

/** True when the office has switched the AI off for this address. */
export async function emailAiIsOff(db: SupabaseClient, company: string, address: string): Promise<boolean> {
  const { data } = await db.from("email_chats").select("state").eq("company_id", company).eq("address", address).maybeSingle();
  return (data?.state as Record<string, unknown> | null)?.ai_off === true;
}

/** What the box needs: can an email go, and is the AI switched off for them. */
export async function emailInfo(user: SupabaseClient, admin: SupabaseClient, p: { company_id: string; to: string }) {
  const company = String(p.company_id), to = addressOf(p.to);
  await mustOffice(user, company);
  return { can_send: await firmCanSend(admin, company), ai_off: await emailAiIsOff(admin, company, to) };
}

/** Sends the office's own typed email, from the firm (its sender name and own address, mail.ts senderFor). */
export async function sendOfficeEmail(user: SupabaseClient, admin: SupabaseClient, p: { company_id: string; to: string; text: string; subject?: string }) {
  const company = String(p.company_id), to = addressOf(p.to), body = String(p.text ?? "").trim().slice(0, 8000);
  await mustOffice(user, company);
  if (!body) throw new EmailError("Type a message first.");
  if (!(await firmCanSend(admin, company))) throw new EmailError("Email isn't set up yet: connect your email in Settings › Messages.");
  const [{ data: co }, { data: chat }, { data: last }] = await Promise.all([
    admin.from("companies").select("name,slug,email_key,settings").eq("id", company).single(),
    admin.from("email_chats").select("state").eq("company_id", company).eq("address", to).maybeSingle(),
    admin.from("email_log").select("subject").eq("company_id", company).eq("address", to).eq("direction", "in").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!co) throw new EmailError("Company not found.");
  const st = (chat?.state ?? {}) as Record<string, any>;
  const was = String(p.subject ?? "").trim() || String(last?.subject ?? "").trim();
  const subject = was ? (/^re:/i.test(was) ? was : `Re: ${was}`) : `A message from ${co.name}`;
  const domain = String(st.inbox ?? "").split("@")[1] ?? "";
  const ok = await sendEmail(admin, {
    company_id: company, firm: co.name, to, subject: subject.slice(0, 200), lines: body.split("\n"), kind: "office", settings: co.settings,
    replyTo: st.inbox || (domain ? inboxAddress(co.slug, co.email_key, domain) : undefined), inReplyTo: st.message_id || undefined,
  });
  if (!ok) throw new EmailError("The email service didn't take it. Please try again.");
  return { sent: true };
}

/** The AI on/off switch on an email conversation. */
export async function setEmailAi(user: SupabaseClient, admin: SupabaseClient, p: { company_id: string; to: string; ai_on: boolean }) {
  const company = String(p.company_id), to = addressOf(p.to);
  await mustOffice(user, company);
  const { data } = await admin.from("email_chats").select("state").eq("company_id", company).eq("address", to).maybeSingle();
  const st = { ...((data?.state as Record<string, unknown> | null) ?? {}) };
  if (p.ai_on) delete st.ai_off; else st.ai_off = true;
  await admin.from("email_chats").upsert({ company_id: company, address: to, state: st, updated_at: new Date().toISOString() }, { onConflict: "company_id,address" });
  return { ai_off: !p.ai_on };
}

// ---------- which email service a firm uses, so Settings shows the right forwarding steps ----------
export type Provider = "google" | "microsoft" | "other";
/** From the email's domain and its MX servers: Gmail / Google Workspace, Outlook / Microsoft 365, or something else. */
export function providerOf(domain: string, mx: string[]): { kind: Provider; label: string } {
  const d = domain.toLowerCase(), hosts = mx.map((h) => h.toLowerCase().replace(/\.$/, ""));
  if (/^(gmail|googlemail)\.com$/.test(d)) return { kind: "google", label: "Gmail" };
  if (/^(outlook|hotmail|live|msn)\.(com|co\.uk)$/.test(d)) return { kind: "microsoft", label: "Outlook.com" };
  if (hosts.some((h) => /(^|\.)(google\.com|googlemail\.com)$/.test(h))) return { kind: "google", label: "Google Workspace (Gmail)" };
  if (hosts.some((h) => /(^|\.)(outlook\.com|protection\.outlook\.com|office365\.us)$/.test(h))) return { kind: "microsoft", label: "Microsoft 365 (Outlook)" };
  const host = hosts[0] ?? "";
  return { kind: "other", label: host ? `another email service (${host.split(".").slice(-2).join(".")})` : "an email service we couldn't identify" };
}

/** The domain's mail servers: the runtime's DNS, or Google's public DNS-over-HTTPS if that isn't allowed. */
export async function mxOf(domain: string): Promise<string[]> {
  try { return (await Deno.resolveDns(domain, "MX")).map((r) => r.exchange); }
  catch {
    const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`);
    const j = await r.json() as { Answer?: { type: number; data: string }[] };
    return (j.Answer ?? []).filter((a) => a.type === 15).map((a) => a.data.split(" ").pop() ?? "");
  }
}

/**
 * The firm types its own booking email: work out its email service and whether we can send from its domain, and keep
 * both in Settings (settings.email_own, settings.email_provider). Owners only.
 */
export async function detectEmail(user: SupabaseClient, admin: SupabaseClient, p: { company_id: string; email: string },
  lookupMx: (d: string) => Promise<string[]> = mxOf) {
  const company = String(p.company_id);
  const { data: isOwner } = await user.rpc("has_role", { c: company, roles: ["owner"] });
  if (isOwner !== true) throw new EmailError("Only the owner can change this.");
  const raw = String(p.email ?? "").trim();
  const { data: co } = await admin.from("companies").select("settings").eq("id", company).single();
  const settings = { ...((co?.settings as Record<string, unknown> | null) ?? {}) };
  if (!raw) {
    delete settings.email_own; delete settings.email_provider;
    await admin.from("companies").update({ settings }).eq("id", company);
    return { email: null, provider: null };
  }
  const own = parseAddress(raw)?.email;
  if (!own || /^bookings-[a-z0-9-]+@/.test(own)) throw new EmailError("Put your firm's own email address here, e.g. bookings@yourfirm.co.uk.");
  const domain = own.split("@")[1];
  const mx = await lookupMx(domain).catch(() => [] as string[]);
  const prov = providerOf(domain, mx);
  const sends = (await sendingDomains()).has(domain);
  const provider = { ...prov, domain, sends_from_own: sends, checked_at: new Date().toISOString() };
  settings.email_own = own; settings.email_provider = provider;
  await admin.from("companies").update({ settings }).eq("id", company);
  return { email: own, provider };
}
