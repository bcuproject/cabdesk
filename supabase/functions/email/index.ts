// TaxiDesk booking emails (migration 047): Resend's inbound webhook, one address for every firm.
// Each firm has its own booking address, bookings-<web name>-<code>@<inbound domain>, which it forwards its bookings
// inbox to or gives to hotels and clients. For each email Resend tells us about:
//   1. the signature is checked (RESEND_WEBHOOK_SECRET), so nobody else can post here
//   2. the firm is found from the address (web name and code must both match); unknown addresses are ignored
//   3. it's logged once in that firm's Emails list (a webhook Resend sends twice is only read once)
//   4. the email is fetched from Resend, and (if the firm has "Read booking emails" on) the AI reads it:
//      trips become requests in New jobs, missing details are asked for, changes are flagged (email_reader.ts)
// Gmail's "confirm forwarding" email is shown in the Emails list with its link, so the firm can click it.
//
// Secrets: RESEND_API_KEY, RESEND_WEBHOOK_SECRET, ANTHROPIC_API_KEY, SITE_URL, and BOOKINGS_FROM (see _shared/mail.ts).
// Deploy with --no-verify-jwt (Resend can't log in; the signature is the check).
import { createClient } from "npm:@supabase/supabase-js@2";
import { forwardingConfirm, inboxOf, mayReply, parseAddress, plainText, verifySignature } from "../_shared/mail.ts";
import { canReadEmails, readBookingEmail } from "../_shared/email_reader.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const PER_SENDER_DAY = 30;        // emails read from one address per firm per day (cost guard)
const PER_FIRM_DAY = 400;         // emails read per firm per day

async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return new Response("TaxiDesk booking emails", { status: 200 });
  const body = await req.text();
  const ok = await verifySignature(env("RESEND_WEBHOOK_SECRET"), body, {
    id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature"),
  });
  if (!ok) return new Response("bad signature", { status: 401 });
  let ev: any;
  try { ev = JSON.parse(body); } catch { return new Response("bad body", { status: 400 }); }
  if (ev?.type !== "email.received" || !ev.data?.email_id) return new Response("ignored");
  const d = ev.data;

  // which firm: the address it was sent to (or forwarded for)
  const inbox = inboxOf([...(d.to ?? []), ...(d.received_for ?? []), ...(d.cc ?? [])]);
  if (!inbox) { console.log(`email ${d.email_id}: not a booking address`); return new Response("no firm"); }
  const { data: co } = await db.from("companies").select("id,name,slug,settings,email_key").eq("slug", inbox.slug).eq("email_key", inbox.key).maybeSingle();
  if (!co) { console.log(`email ${d.email_id}: no firm for ${inbox.slug}`); return new Response("no firm"); }
  const c = co.id as string;
  const { data: blocked } = await db.rpc("company_blocked", { c }).then((r) => r, () => ({ data: false }));
  if (blocked) return new Response("firm blocked");

  const from = parseAddress(d.from);
  const { data: logRow, error: logErr } = await db.from("email_log").insert({
    company_id: c, direction: "in", address: from?.email ?? String(d.from ?? "").slice(0, 200), subject: String(d.subject ?? "").slice(0, 300),
    outcome: "received", resend_id: String(d.email_id),
  }).select("id").single();
  if (logErr) {
    if (logErr.code === "23505") return new Response("already done");      // Resend sent it again
    throw logErr;
  }
  const done = (outcome: string, note: string, extra: Record<string, unknown> = {}) =>
    db.from("email_log").update({ outcome, note: note.slice(0, 300), ...extra }).eq("id", logRow.id).eq("company_id", c);
  try { return await read(c, co, d, from, inbox, logRow.id, done); }
  catch (e) {   // logged once already, so a retry wouldn't read it: leave it for the office instead
    console.error(`[${co.slug}] email ${d.email_id}:`, e);
    await done("office", "Something went wrong reading this email: please look at it yourself.");
    return new Response("failed, left for the office");
  }
}

type Done = (outcome: string, note: string, extra?: Record<string, unknown>) => PromiseLike<unknown>;
async function read(c: string, co: Record<string, any>, d: Record<string, any>, from: { name: string; email: string } | null,
  inbox: { address: string }, logId: number, done: Done): Promise<Response> {

  // the email itself (the webhook only has the envelope)
  const r = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(d.email_id)}`, { headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}` } });
  if (!r.ok) { await done("office", `Couldn't fetch the email from Resend (${r.status}).`); return new Response("fetch failed", { status: 200 }); }
  const m = await r.json();
  const text = plainText(m.text, m.html);
  const headers = (m.headers ?? {}) as Record<string, string>;
  const replyTo = parseAddress((m.reply_to ?? [])[0]) ?? from;
  await db.from("email_log").update({ body: text.slice(0, 4000) }).eq("id", logId).eq("company_id", c);

  const fwd = forwardingConfirm(from?.email ?? "", String(m.subject ?? ""), text);
  if (fwd) {
    await done("forwarding", `Gmail wants to confirm forwarding to this address${fwd.code ? ` (code ${fwd.code})` : ""}. Open the link to say yes.`, { link: fwd.link || null });
    return new Response("forwarding");
  }
  if (co.settings?.read_emails !== true) { await done("skipped", "Reading booking emails is off (Settings)."); return new Response("off"); }
  if (!canReadEmails()) { await done("skipped", "The AI isn't set up (ANTHROPIC_API_KEY)."); return new Response("no ai"); }
  if (!replyTo?.email) { await done("office", "No sender address."); return new Response("no sender"); }

  const since = new Date(Date.now() - 86400_000).toISOString();
  const [{ count: bySender }, { count: byFirm }] = await Promise.all([
    db.from("email_log").select("id", { count: "exact", head: true }).eq("company_id", c).eq("direction", "in").eq("address", from?.email ?? "").gte("created_at", since),
    db.from("email_log").select("id", { count: "exact", head: true }).eq("company_id", c).eq("direction", "in").gte("created_at", since),
  ]);
  if ((bySender ?? 0) > PER_SENDER_DAY || (byFirm ?? 0) > PER_FIRM_DAY) { await done("office", "Daily limit reached: not read by the AI."); return new Response("limit"); }

  const res = await readBookingEmail(db, { company_id: c, name: co.name, slug: co.slug, settings: co.settings }, {
    from: replyTo.email, fromName: replyTo.name, subject: String(m.subject ?? ""), text, messageId: String(m.message_id ?? d.message_id ?? ""),
    inbox: inbox.address, canReply: mayReply(replyTo.email, headers),
  });
  await done(res.outcome, res.note, { refs: res.refs });
  return new Response("ok");
}

Deno.serve(async (req) => {
  try { return await handle(req); }
  catch (e) { console.error("email:", e); return new Response("error", { status: 500 }); }   // Resend tries again later
});
