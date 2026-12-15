// One booking email arriving for one firm, however it came: forwarded to its TaxiDesk address (Resend's webhook) or
// picked up from its own connected mailbox (the 1-minute inbox check, mailbox.ts). Logged once in the firm's Emails
// list, then (if "Read booking emails" is on, within the daily limits) sorted from normal mail (email_sort.ts) and read
// by the AI (email_reader.ts).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { forwardingConfirm, isNewsletter, mayReply } from "./mail.ts";
import { canReadEmails, readBookingEmail } from "./email_reader.ts";
import { sortEmail } from "./email_sort.ts";

const PER_SENDER_DAY = 30;        // emails read from one address per firm per day (cost guard)
const PER_FIRM_DAY = 400;         // emails read per firm per day

export interface Firm { id: string; name: string; slug: string; settings: Record<string, any> | null }
export interface Incoming {
  from: { name: string; email: string } | null;     // who sent it
  replyTo: { name: string; email: string } | null;  // where an answer goes (their Reply-To, else the sender)
  subject: string; text: string; messageId: string;
  headers: Record<string, string>;
  inbox: string;                                    // the firm's address it came in on
  to?: string[];                                    // who it was written to (To and Cc), to spot a bookings address
}

type Done = (outcome: string, note: string, extra?: Record<string, unknown>) => PromiseLike<unknown>;

/** Logs an email in the firm's list once: the row's id, or null if it was logged before (`key` is unique per firm). */
export async function logIncoming(db: SupabaseClient, c: string, key: string, from: string, subject: string): Promise<number | null> {
  const { data, error } = await db.from("email_log").insert({
    company_id: c, direction: "in", address: from.slice(0, 200), subject: subject.slice(0, 300), outcome: "received", resend_id: key,
  }).select("id").single();
  if (error) { if (error.code === "23505") return null; throw error; }
  return data.id as number;
}

export const doneFor = (db: SupabaseClient, c: string, id: number): Done => (outcome, note, extra = {}) =>
  db.from("email_log").update({ outcome, note: note.slice(0, 300), ...extra }).eq("id", id).eq("company_id", c);

/** Reads a logged email. Never throws: anything that goes wrong leaves it for the office. */
export async function readIncoming(db: SupabaseClient, co: Firm, logId: number, m: Incoming, ownAddress = ""): Promise<string> {
  const c = co.id, done = doneFor(db, c, logId);
  try {
    await db.from("email_log").update({ body: m.text.slice(0, 4000) }).eq("id", logId).eq("company_id", c);
    const fwd = forwardingConfirm(m.from?.email ?? "", m.subject, m.text);
    if (fwd) {
      await done("forwarding", `Gmail wants to confirm forwarding to this address${fwd.code ? ` (code ${fwd.code})` : ""}. Open the link to say yes.`, { link: fwd.link || null });
      return "forwarding";
    }
    if (ownAddress && m.from?.email === ownAddress) { await done("skipped", "Sent from your own address."); return "own"; }
    if (isNewsletter(m.headers)) { await done("newsletter", "Newsletter or mailing list: not read by the AI."); return "newsletter"; }
    if (co.settings?.read_emails !== true) { await done("skipped", "Reading booking emails is off (Settings)."); return "off"; }
    if (!canReadEmails()) { await done("skipped", "The AI isn't set up (ANTHROPIC_API_KEY)."); return "no ai"; }
    if (!m.replyTo?.email) { await done("office", "No sender address."); return "no sender"; }

    // booking or normal mail (email_sort.ts): mailing lists and long emails that never mention a trip stop here
    const sorting = sortEmail({ from: m.from?.email ?? "", subject: m.subject, text: m.text, headers: m.headers, to: m.to ?? [], ownBookingEmail: co.settings?.email_own });
    if (!sorting.read) { await done("not_booking", sorting.reason); return "mail"; }

    const since = new Date(Date.now() - 86400_000).toISOString();
    const [{ count: bySender }, { count: byFirm }] = await Promise.all([
      db.from("email_log").select("id", { count: "exact", head: true }).eq("company_id", c).eq("direction", "in").eq("address", m.from?.email ?? "").gte("created_at", since),
      db.from("email_log").select("id", { count: "exact", head: true }).eq("company_id", c).eq("direction", "in").gte("created_at", since),
    ]);
    if ((bySender ?? 0) > PER_SENDER_DAY || (byFirm ?? 0) > PER_FIRM_DAY) { await done("office", "Daily limit reached: not read by the AI."); return "limit"; }

    const res = await readBookingEmail(db, { company_id: c, name: co.name, slug: co.slug, settings: co.settings }, {
      from: m.replyTo.email, fromName: m.replyTo.name, subject: m.subject, text: sorting.text, messageId: m.messageId,
      inbox: m.inbox, canReply: mayReply(m.replyTo.email, m.headers) && m.replyTo.email !== ownAddress,
      sorting: { bookingAddress: sorting.bookingAddress, short: sorting.short, length: sorting.length },
    });
    await done(res.outcome, res.note, { refs: res.refs });
    return "ok";
  } catch (e) {   // logged once already, so a retry wouldn't read it: leave it for the office instead
    console.error(`[${co.slug}] email ${logId}:`, e);
    await done("office", "Something went wrong reading this email: please look at it yourself.");
    return "failed";
  }
}
