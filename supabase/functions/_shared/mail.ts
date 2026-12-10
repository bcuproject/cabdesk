// Booking emails (migration 047): the pieces shared by the "email" server function (Resend inbound webhook), the
// office's quotes (offers.ts) and the customer's page (public): checking Resend's signature, finding the firm from the
// address, deciding who (if anyone) we may write back to, and sending the customer an email through Resend.
//
// Secrets: RESEND_API_KEY (already used for invoices), RESEND_WEBHOOK_SECRET (the receiving webhook's signing secret,
// whsec_...), and BOOKINGS_FROM, the address replies come from on a domain verified in Resend, e.g.
// bookings@yourdomain.co.uk (falls back to the address in INVOICE_FROM). The firm's name is put in front of it.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { decodeBase64, encodeBase64 } from "jsr:@std/encoding@1/base64";
import { routeLine } from "./route.ts";
import { sendFromMailbox } from "./mailbox.ts";

const env = (k: string) => Deno.env.get(k) ?? "";

// ---------- Resend's webhook signature (Svix) ----------
/**
 * True when the body was signed by Resend with our webhook secret, less than 5 minutes ago.
 * Signed text is "<svix-id>.<svix-timestamp>.<body>", HMAC-SHA256 with the secret's base64 part; the header holds
 * one or more "v1,<base64>" (several while a secret is being rolled).
 */
export async function verifySignature(secret: string, body: string, h: { id: string | null; timestamp: string | null; signature: string | null }, now = Date.now()): Promise<boolean> {
  if (!secret || !h.id || !h.timestamp || !h.signature) return false;
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 300) return false;
  let keyBytes: Uint8Array<ArrayBuffer>;
  try { keyBytes = new Uint8Array(decodeBase64(secret.replace(/^whsec_/, ""))); } catch { return false; }
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${h.id}.${h.timestamp}.${body}`)));
  const want = encodeBase64(mac);
  return h.signature.split(" ").some((part) => {
    const [v, sig] = part.split(",");
    return v === "v1" && !!sig && sig.length === want.length && timingSafe(sig, want);
  });
}
function timingSafe(a: string, b: string) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---------- addresses ----------
/** "Jo Bloggs <Jo@Example.com>" → { name: "Jo Bloggs", email: "jo@example.com" }; null if there's no address in it. */
export function parseAddress(raw: string | null | undefined): { name: string; email: string } | null {
  const s = String(raw ?? "").trim();
  const m = s.match(/<([^<>\s]+@[^<>\s]+)>/) ?? s.match(/([^\s<>"',;]+@[^\s<>"',;]+\.[a-z]{2,})/i);
  if (!m) return null;
  const email = m[1].toLowerCase();
  if (!/^[^@\s]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,}$/.test(email)) return null;
  const name = s.replace(m[0], "").replace(/["<>]/g, "").trim().slice(0, 80);
  return { name, email };
}

/**
 * The firm a booking email was sent to: "bookings-<web name>-<code>@<any domain>". Both the web name and the code
 * have to match the same firm, so a guessed web name alone gets nowhere. Returns the address it matched.
 */
export function inboxOf(addresses: (string | null | undefined)[]): { slug: string; key: string; address: string } | null {
  for (const a of addresses) {
    const p = parseAddress(a);
    const m = p?.email.match(/^bookings-([a-z0-9][a-z0-9-]{2,40})-([a-z0-9]{6,16})@/);
    if (m) return { slug: m[1], key: m[2], address: p!.email };
  }
  return null;
}

/** The firm's own booking address, for the office's Settings page and as reply-to on our emails. */
export const inboxAddress = (slug: string, key: string, domain: string) => `bookings-${slug}-${key}@${domain}`;

/** Senders we never write back to: robots, bounces, mailing lists and anything automatic (stops two systems ping-ponging). */
export function mayReply(email: string, headers: Record<string, string>): boolean {
  if (/^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|notifications?)([+.-]|@)/i.test(email)) return false;
  if (/^bookings-[a-z0-9-]+@/i.test(email)) return false;                     // one firm's inbox writing to another's
  const h = (k: string) => String(headers[k] ?? headers[k.toLowerCase()] ?? "").toLowerCase();
  if (h("Auto-Submitted") && h("Auto-Submitted") !== "no") return false;
  if (/bulk|junk|list|auto_reply/.test(h("Precedence"))) return false;
  if (h("X-Autoreply") || h("X-Autorespond") || h("List-Id") || h("List-Unsubscribe")) return false;
  return true;
}

/**
 * A newsletter or mailing-list email (an unsubscribe link, a list id, or marked as bulk): never a person's booking, so
 * it's logged without asking the AI. Robots that send one email at a time (no-reply booking systems) are still read.
 */
export function isNewsletter(headers: Record<string, string>): boolean {
  const h = (k: string) => String(headers[k] ?? headers[k.toLowerCase()] ?? "").trim().toLowerCase();
  return !!(h("List-Unsubscribe") || h("List-Id")) || /^(bulk|list|junk)$/.test(h("Precedence"));
}

/** Gmail's "confirm forwarding" email, so the office can click it: the link (and code) inside, else null. */
export function forwardingConfirm(from: string, subject: string, text: string): { link: string; code: string } | null {
  if (!/forwarding-noreply@google\.com$/i.test(from) && !/forwarding confirmation/i.test(subject)) return null;
  const link = text.match(/https:\/\/(?:mail-settings\.google\.com|mail\.google\.com)\/\S+/)?.[0]?.replace(/[)>.,]+$/, "") ?? "";
  const code = (subject + " " + text).match(/confirmation code[^0-9]{0,20}(\d{6,12})/i)?.[1] ?? subject.match(/\((?:#)?(\d{6,12})\)/)?.[1] ?? "";
  return link || code ? { link, code } : null;
}

/** UK mobile or landline as digits for WhatsApp/phone ("07700 900123" → "447700900123"); "" if it doesn't look like one. */
export function phoneDigits(raw: string): string {
  let d = String(raw ?? "").replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = "44" + d.slice(1);
  return /^\d{8,15}$/.test(d) ? d : "";
}

/** The plain text of an email: the text part, or the HTML with tags taken out. Clipped. */
export function plainText(text: string | null | undefined, html: string | null | undefined, max = 12000): string {
  if (text && text.trim()) return text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
  return String(html ?? "")
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n\s*\n\s*(\n\s*)+/g, "\n\n").trim().slice(0, max);
}

// ---------- sending ----------
export const canSendEmail = () => env("RESEND_API_KEY") !== "" && fromAddress() !== "";
/** Can this firm email a customer: our sender is set up, or it has connected a mailbox that can send (048). */
export async function firmCanSend(db: SupabaseClient, company: string): Promise<boolean> {
  if (canSendEmail()) return true;
  const { data } = await Promise.resolve(db.from("mail_accounts").select("smtp_host").eq("company_id", company).is("last_error", null).maybeSingle())
    .catch(() => ({ data: null }));
  return !!data?.smtp_host;
}
function fromAddress() {
  const raw = env("BOOKINGS_FROM") || env("INVOICE_FROM");
  return parseAddress(raw)?.email ?? "";
}
const escH = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const cleanName = (n: string) => n.replace(/[^\p{L}\p{N} &'.-]/gu, "").trim().slice(0, 60) || "Bookings";

export interface Outgoing {
  company_id: string; firm: string; to: string; subject: string; lines: string[];
  button?: { text: string; url: string }; replyTo?: string; inReplyTo?: string; kind: string;
  settings?: Record<string, unknown> | null;   // the firm's: sender name and its own booking email (Settings > Booking emails)
}

// Domains verified for sending in Resend, looked up at most every 10 minutes. A firm whose own email is on one of
// these sends from it; anyone else sends from the shared address with their name on it.
let verified: { at: number; names: Set<string> } | null = null;
export async function sendingDomains(fetcher: typeof fetch = fetch, now = Date.now()): Promise<Set<string>> {
  if (verified && now - verified.at < 10 * 60_000) return verified.names;
  let names = new Set<string>();
  try {
    const r = await fetcher("https://api.resend.com/domains", { headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}` } });
    if (r.ok) {
      const j = await r.json() as { data?: { name: string; status: string; capabilities?: { sending?: string } }[] };
      names = new Set((j.data ?? []).filter((d) => d.status === "verified" && (d.capabilities?.sending ?? "enabled") === "enabled").map((d) => d.name.toLowerCase()));
    }
  } catch (e) { console.error("resend domains:", e); }
  verified = { at: now, names };
  return names;
}

/**
 * Who an email to a customer is from, and where their reply goes, for one firm:
 *  - sender name: the firm's "Sender name", else the firm's name
 *  - from: the firm's own booking email when its domain is verified in Resend, else the shared TaxiDesk address
 *  - reply to: the firm's own booking email when it has one (its inbox forwards to TaxiDesk), else its TaxiDesk address
 */
export function senderFor(firm: string, settings: Record<string, unknown> | null | undefined, inbox: string, domains: Set<string>, shared: string) {
  const name = cleanName(String(settings?.email_from_name ?? "") || firm);
  const own = parseAddress(String(settings?.email_own ?? ""))?.email ?? "";
  const ownDomain = own.split("@")[1] ?? "";
  const from = own && domains.has(ownDomain) ? own : shared;
  return { from: `${name} <${from}>`, replyTo: own || inbox || "", ownDomain: !!own && from === own };
}

/**
 * Sends one email to a customer from the firm, and logs it in the firm's Emails list. Returns false if not sent.
 * A firm with its own mailbox connected (migration 048) sends from it; otherwise, or if that fails, through Resend.
 */
export async function sendEmail(db: SupabaseClient, m: Outgoing): Promise<boolean> {
  const sig = cleanName(String(m.settings?.email_from_name ?? "") || m.firm);
  const text = [...m.lines, m.button ? `\n${m.button.text}: ${m.button.url}` : "", `\n${sig}`].join("\n");
  const html = `<div style="font:15px/1.5 Arial,sans-serif;color:#111;max-width:560px">${m.lines.map((l) => l === "" ? "<br>" : `<div>${escH(l)}</div>`).join("")}
    ${m.button ? `<p style="margin:18px 0"><a href="${escH(m.button.url)}" style="background:#111;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;display:inline-block">${escH(m.button.text)}</a></p>` : ""}
    <p style="color:#555">${escH(sig)}</p></div>`;
  const log = (ok: boolean, note: string | null) => db.from("email_log").insert({ company_id: m.company_id, direction: "out", address: m.to,
    subject: m.subject.slice(0, 200), body: text.slice(0, 4000), outcome: m.kind, note: ok ? note : "Not sent: the email service refused it" }).then(() => {}, () => {});

  if (await sendFromMailbox(db, m.company_id, { fromName: sig, to: m.to, subject: m.subject.slice(0, 200), text, html, inReplyTo: m.inReplyTo })) {
    await log(true, null);
    return true;
  }
  if (!canSendEmail()) return false;
  const who = senderFor(m.firm, m.settings, m.replyTo ?? "", m.settings?.email_own ? await sendingDomains() : new Set(), fromAddress());
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: who.from, to: [m.to], subject: m.subject.slice(0, 200), text, html,
      ...(who.replyTo ? { reply_to: who.replyTo } : {}),
      headers: { "Auto-Submitted": "auto-replied", ...(m.inReplyTo ? { "In-Reply-To": m.inReplyTo, References: m.inReplyTo } : {}) },
    }),
  }).catch((e) => { console.error(`[${m.company_id}] email send:`, e); return null; });
  const ok = !!r?.ok;
  if (r && !r.ok) console.error(`[${m.company_id}] email send ${r.status}:`, await r.text().catch(() => ""));
  await log(ok, null);
  return ok;
}

const money = (p: number) => `£${(p / 100).toFixed(p % 100 ? 2 : 0)}`;
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const pageLink = (slug: string, token: string) => {
  const site = env("SITE_URL").replace(/\/$/, "");
  return site && token ? `${site}/book.html?c=${slug}&q=${token}` : "";
};

/**
 * An email request's price or booking, emailed to the customer (the office's quote, or Book it on their page).
 * Only for requests that came in by email with the customer's address. Returns true if it went.
 */
export async function emailEnquiry(db: SupabaseClient, e: Record<string, any>, kind: "quote" | "booked", ref = ""): Promise<boolean> {
  if (e.source !== "email" || !e.contact_email || e.is_test) return false;
  const { data: co } = await db.from("companies").select("name,slug,email_key,settings").eq("id", e.company_id).single();
  if (!co) return false;
  const { data: chat } = await db.from("email_chats").select("state").eq("company_id", e.company_id).eq("address", e.contact_email).maybeSingle();
  const st = (chat?.state ?? {}) as Record<string, any>;
  const first = String(e.contact_name ?? "").split(" ")[0];
  const trip = `${when(e.pickup_at)}, ${routeLine(e as any)}`;
  const link = pageLink(co.slug, e.track_token);
  const lines = kind === "quote"
    ? [`Hi${first ? ` ${first}` : ""},`, "", `Here's your price for ${e.ref}:`, trip, `${money(e.quote_pence ?? 0)}${e.cabs_needed > 1 ? ` (${e.cabs_needed} cabs)` : ""}`,
       ...(e.quote_note ? [e.quote_note] : []), "", link ? "Tap Book it on your page to confirm, or reply to this email." : "Reply to this email to book it."]
    : [`Hi${first ? ` ${first}` : ""},`, "", `You're booked ✅ ${ref || e.ref}`, trip, money(e.quote_pence ?? 0), "", "We'll send your driver's details before pickup."];
  return await sendEmail(db, {
    company_id: e.company_id, firm: co.name, to: e.contact_email, kind, settings: co.settings,
    subject: kind === "quote" ? `Your price from ${co.name} (${e.ref})` : `Booked: ${ref || e.ref}, ${when(e.pickup_at)}`,
    lines, button: link ? { text: kind === "quote" ? "See price and book" : "Your booking", url: link } : undefined,
    replyTo: st.inbox || undefined, inReplyTo: st.message_id || undefined,
  });
}
