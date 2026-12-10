// TaxiDesk booking emails (migration 047): Resend's inbound webhook, one address for every firm.
// Each firm has its own booking address, bookings-<web name>-<code>@<inbound domain>, which it forwards its bookings
// inbox to or gives to hotels and clients. For each email Resend tells us about:
//   1. the signature is checked (RESEND_WEBHOOK_SECRET), so nobody else can post here
//   2. the firm is found from the address (web name and code must both match); unknown addresses are ignored
//   3. it's logged once in that firm's Emails list (a webhook Resend sends twice is only read once)
//   4. the email is fetched from Resend, and (if the firm has "Read booking emails" on) the AI reads it:
//      trips become requests in New jobs, missing details are asked for, changes are flagged (email_reader.ts)
// Gmail's "confirm forwarding" email is shown in the Emails list with its link, so the firm can click it.
// Migration 048: firms can instead connect their own mailbox; a schedule posts here every minute (with its key from
// the Vault) and each connected inbox is checked for new emails (_shared/mailbox.ts), read the same way.
//
// Secrets: RESEND_API_KEY, RESEND_WEBHOOK_SECRET, ANTHROPIC_API_KEY, SITE_URL, and BOOKINGS_FROM (see _shared/mail.ts).
// Deploy with --no-verify-jwt (Resend can't log in; the signature is the check).
import { createClient } from "npm:@supabase/supabase-js@2";
import { inboxOf, parseAddress, plainText, verifySignature } from "../_shared/mail.ts";
import { doneFor, logIncoming, readIncoming } from "../_shared/email_inbound.ts";
import { checkMailboxes } from "../_shared/mailbox.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return new Response("TaxiDesk booking emails", { status: 200 });

  // the 1-minute inbox check (migration 048's schedule): read new emails in each firm's connected mailbox
  const checkKey = req.headers.get("x-check-key") ?? "";
  if (checkKey) {
    const { data: ok } = checkKey.length >= 32 ? await db.rpc("mail_check_key_ok", { p_key: checkKey }) : { data: false };
    if (ok !== true) return new Response("bad key", { status: 401 });
    const r = await checkMailboxes(db);
    if (r.read || r.failed) console.log("inbox check:", JSON.stringify(r));
    return Response.json(r);
  }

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
  const logId = await logIncoming(db, c, String(d.email_id), from?.email ?? String(d.from ?? ""), String(d.subject ?? ""));
  if (logId === null) return new Response("already done");      // Resend sent it again
  const done = doneFor(db, c, logId);

  // a firm that has connected its own mailbox is read from there: a copy forwarded from that mailbox (it was sent to
  // the firm's own address) would be read twice. Emails sent straight to the TaxiDesk address are still read here.
  const { data: box } = await db.from("mail_accounts").select("email").eq("company_id", c).is("last_error", null).maybeSingle();

  // the email itself (the webhook only has the envelope)
  const r = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(d.email_id)}`, { headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}` } })
    .catch(() => null);
  if (!r?.ok) { await done("office", `Couldn't fetch the email from Resend (${r?.status ?? "no answer"}).`); return new Response("fetch failed", { status: 200 }); }
  const m = await r.json();
  const text = plainText(m.text, m.html);
  const mail = {
    from, replyTo: parseAddress((m.reply_to ?? [])[0]) ?? from, subject: String(m.subject ?? ""), text,
    messageId: String(m.message_id ?? d.message_id ?? ""), headers: (m.headers ?? {}) as Record<string, string>, inbox: inbox.address,
    to: [...(m.to ?? d.to ?? []), ...(m.cc ?? d.cc ?? [])].map(String),
  };
  const sentToBox = !!box?.email && [...(d.to ?? []), ...(d.cc ?? [])].some((a: string) => parseAddress(a)?.email === box.email);
  if (sentToBox && !/forwarding-noreply@google\.com$/i.test(from?.email ?? "")) {
    await db.from("email_log").update({ body: text.slice(0, 4000) }).eq("id", logId).eq("company_id", c);
    await done("skipped", `Forwarded copy: your connected inbox (${box.email}) is read directly, so you can turn forwarding off.`);
    return new Response("connected mailbox");
  }
  await readIncoming(db, co as any, logId, mail);
  return new Response("ok");
}

Deno.serve(async (req) => {
  try { return await handle(req); }
  catch (e) { console.error("email:", e); return new Response("error", { status: 500 }); }   // Resend tries again later
});
