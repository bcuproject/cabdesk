// A firm's own connected mailbox (migration 048): its address and an app password, kept in the Vault.
//  - connect: Settings > Booking emails > Connect. We work out the mail servers from the address, log in to check the
//    password, and start reading from the next email to arrive (old mail is left alone).
//  - check: every minute (the email function, on its schedule) each connected inbox is looked at for emails newer than
//    the last one read; each is read like a forwarded booking email (email_inbound.ts). Emails aren't marked read,
//    moved or deleted: the firm's inbox looks exactly as before.
//  - send: customer emails (replies, prices, driver updates, the office's own) go out from the firm's address through
//    its mail server (port 465). If that fails, mail.ts sends them the usual way instead.
// A password the mail server refuses stops the mailbox being used, and Settings shows "Connect again".
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import PostalMime from "npm:postal-mime@2";
import { Imap, ImapError, type Conn } from "./imap.ts";
import { mime, SmtpError, smtpLogin, smtpSend } from "./smtp.ts";
import { parseAddress, plainText } from "./mail.ts";
import { logIncoming, readIncoming } from "./email_inbound.ts";
import { EmailError, mxOf } from "./office_email.ts";

export type Dial = (host: string, port: number) => Promise<Conn>;
const tls: Dial = (hostname, port) => Deno.connectTls({ hostname, port });
const PER_CHECK = 10;               // emails read per mailbox per minute (more wait for the next minute)
const MAX_SIZE = 5_000_000;         // bigger emails (big attachments) are noted, not read
const TIMEOUT = 25_000;

function timed<T>(p: Promise<T>, ms: number, conn?: Conn | null): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, no) => { t = setTimeout(() => { try { conn?.close(); } catch { /* */ } no(new ImapError("The mail server took too long to answer.")); }, ms); })])
    .finally(() => clearTimeout(t));
}

// ---------- which servers ----------
export interface Servers {
  kind: "google" | "microsoft" | "yahoo" | "aol" | "icloud" | "zoho" | "other";   // which step-by-step help Settings shows
  label: string; imap: string | null; smtp: string | null;
  help: string;            // where to make an app password
  note?: string;           // shown in Settings before connecting
}
/** The mail servers for an address, from its domain and MX records. imap null: can't be connected (use forwarding). */
export function serversFor(email: string, mx: string[]): Servers {
  const d = (email.split("@")[1] ?? "").toLowerCase();
  const hosts = mx.map((h) => h.toLowerCase().replace(/\.$/, ""));
  const mxIs = (re: RegExp) => hosts.some((h) => re.test(h));
  if (/^(gmail|googlemail)\.com$/.test(d) || mxIs(/(^|\.)(google|googlemail)\.com$/))
    return { kind: "google", label: /^(gmail|googlemail)\.com$/.test(d) ? "Gmail" : "Google Workspace (Gmail)", imap: "imap.gmail.com", smtp: "smtp.gmail.com",
      help: "https://myaccount.google.com/apppasswords", note: "Needs 2-Step Verification switched on in your Google account." };
  if (/^(outlook|hotmail|live|msn)\.(com|co\.uk)$/.test(d) || mxIs(/(^|\.)(outlook\.com|office365\.us)$/))
    return { kind: "microsoft", label: "Outlook / Microsoft 365", imap: null, smtp: null, help: "",
      note: "Microsoft doesn't allow app passwords for this any more. Use forwarding below instead." };
  if (/^(yahoo|ymail|rocketmail)\.(com|co\.uk)$/.test(d) || mxIs(/yahoodns\.net$/))
    return { kind: "yahoo", label: "Yahoo Mail", imap: "imap.mail.yahoo.com", smtp: "smtp.mail.yahoo.com", help: "https://login.yahoo.com/account/security/app-passwords" };
  if (/^(aol)\.(com|co\.uk)$/.test(d))
    return { kind: "aol", label: "AOL Mail", imap: "imap.aol.com", smtp: "smtp.aol.com", help: "https://login.aol.com/account/security/app-passwords" };
  if (/^(icloud|me|mac)\.com$/.test(d) || mxIs(/(^|\.)icloud\.com$/))
    return { kind: "icloud", label: "iCloud Mail", imap: "imap.mail.me.com", smtp: null, help: "https://account.apple.com/account/manage",
      note: "We can read iCloud, but replies go from TaxiDesk with \"reply to\" your address (iCloud only sends on a port we can't use)." };
  if (mxIs(/(^|\.)zoho\.eu$/)) return { kind: "zoho", label: "Zoho Mail", imap: "imap.zoho.eu", smtp: "smtp.zoho.eu", help: "https://accounts.zoho.eu/home#security/app_password" };
  if (mxIs(/(^|\.)zoho\.(com|in)$/)) return { kind: "zoho", label: "Zoho Mail", imap: "imap.zoho.com", smtp: "smtp.zoho.com", help: "https://accounts.zoho.com/home#security/app_password" };
  if (mxIs(/(^|\.)(ionos|1and1|kundenserver)\.(co\.uk|com|de)$/)) return { kind: "other", label: "IONOS", imap: "imap.ionos.co.uk", smtp: "smtp.ionos.co.uk", help: "" };
  if (mxIs(/(^|\.)secureserver\.net$/)) return { kind: "other", label: "GoDaddy", imap: "imap.secureserver.net", smtp: "smtpout.secureserver.net", help: "" };
  return { kind: "other", label: d ? `your email host (${d})` : "your email host", imap: d ? `mail.${d}` : null, smtp: d ? `mail.${d}` : null, help: "",
    note: "Use your mailbox password. If it doesn't connect, ask your email host for the IMAP and SMTP server names." };
}

const hostOk = (h: string) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(h) && h.length <= 120;

/** What Settings shows when the owner types their address: the email service and the servers we'll use. */
export async function mailServers(user: SupabaseClient, p: { company_id: string; email: string }, lookupMx = mxOf) {
  const { data: isOwner } = await user.rpc("has_role", { c: String(p.company_id), roles: ["owner"] });
  if (isOwner !== true) throw new EmailError("Only the owner can change this.");
  const email = parseAddress(String(p.email ?? ""))?.email;
  if (!email) throw new EmailError("That email address looks wrong.");
  return { email, ...serversFor(email, await lookupMx(email.split("@")[1]).catch(() => [] as string[])) };
}

// ---------- connecting ----------
/**
 * The owner connects the firm's mailbox: log in to it (and to its sending server), then keep it. Reading starts with
 * the next email to arrive. Owners only.
 */
export async function connectMailbox(user: SupabaseClient, admin: SupabaseClient,
  p: { company_id: string; email: string; password: string; imap_host?: string; smtp_host?: string; username?: string },
  dial: Dial = tls, lookupMx = mxOf) {
  const company = String(p.company_id);
  const { data: isOwner } = await user.rpc("has_role", { c: company, roles: ["owner"] });
  if (isOwner !== true) throw new EmailError("Only the owner can connect the firm's email.");
  const email = parseAddress(String(p.email ?? ""))?.email;
  if (!email || /^bookings-[a-z0-9-]+@/.test(email)) throw new EmailError("Put your firm's own email address here, e.g. bookings@yourfirm.co.uk.");
  const password = String(p.password ?? "").trim().replace(/^(.{4}) (.{4}) (.{4}) (.{4})$/, "$1$2$3$4");   // Google shows "abcd efgh ijkl mnop"
  if (!password) throw new EmailError("Paste the app password first.");
  const found = serversFor(email, await lookupMx(email.split("@")[1]).catch(() => [] as string[]));
  const imapHost = String(p.imap_host ?? "").trim().toLowerCase() || found.imap;
  if (!imapHost) throw new EmailError(found.note ?? "We can't connect this email. Use forwarding instead.");
  const smtpIn = p.smtp_host === undefined ? found.smtp : String(p.smtp_host).trim().toLowerCase() || null;
  if (!hostOk(imapHost) || (smtpIn && !hostOk(smtpIn))) throw new EmailError("That server name looks wrong.");
  const username = String(p.username ?? "").trim() || email;
  const hint = found.kind === "google" ? " Check it's the 16-letter app password (not your normal Gmail password) and that it was made while signed in as " + email + "."
    : found.help ? " Check it's an app password, not your normal password." : " Check the password, or ask your email host if IMAP is switched on.";

  // reading: log in and see where the inbox is up to
  let box: { validity: number; next: number };
  let conn: Conn | null = null;
  try {
    conn = await timed(dial(imapHost, 993), TIMEOUT);
    const imap = new Imap(conn);
    box = await timed((async () => { await imap.greeting(); await imap.login(username, password); const b = await imap.openInbox(); await imap.logout(); return b; })(), TIMEOUT, conn);
  } catch (e) {
    try { conn?.close(); } catch { /* */ }
    if (e instanceof ImapError && e.auth) throw new EmailError(`${found.label.replace(/ \(.*/, "")} didn't accept that password.${hint}`);
    throw new EmailError(`Couldn't reach ${imapHost}: ${(e as Error).message}`.slice(0, 200));
  }

  // sending: log in too. If it can't, we still read, and replies go from TaxiDesk with "reply to" the firm's address.
  let smtp = smtpIn, sendNote = "";
  if (smtp) {
    try { const c2 = await timed(dial(smtp, 465), TIMEOUT); await timed(smtpLogin(c2, username, password), TIMEOUT, c2); }
    catch (e) {
      sendNote = e instanceof SmtpError && e.auth ? "Its sending server didn't accept the password" : `Couldn't reach ${smtp} to send`;
      smtp = null;
    }
  }
  const { error } = await admin.rpc("save_mail_account", {
    p_company: company, p_email: email, p_username: username, p_imap_host: imapHost, p_smtp_host: smtp, p_password: password,
    p_uid_validity: box.validity, p_last_uid: Math.max(0, box.next - 1),
  });
  if (error) throw new EmailError("Couldn't save it. Please try again.");
  return { email, label: found.label, sends: !!smtp, note: sendNote ? `${sendNote}, so replies go from TaxiDesk with "reply to" ${email}.` : "" };
}

// ---------- the 1-minute check ----------
interface Account { email: string; username: string; imap_host: string; smtp_host: string | null; password: string; uid_validity: number | null; last_uid: number }

/** Checks one firm's inbox: reads each new email (up to PER_CHECK) and remembers where it got to. */
export async function checkMailbox(db: SupabaseClient, company: string, dial: Dial = tls): Promise<{ read: number; error?: string }> {
  const { data: rows } = await db.rpc("mail_account_of", { p_company: company });
  const a = (rows as Account[] | null)?.[0];
  if (!a) return { read: 0 };
  const { data: co } = await db.from("companies").select("id,name,slug,settings").eq("id", company).single();
  if (!co) return { read: 0 };
  let conn: Conn | null = null, read = 0;
  try {
    conn = await timed(dial(a.imap_host, 993), TIMEOUT);
    const imap = new Imap(conn);
    await timed(imap.greeting().then(() => imap.login(a.username, a.password)), TIMEOUT, conn);
    const box = await timed(imap.openInbox(), TIMEOUT, conn);
    if (a.uid_validity !== box.validity) {     // first look, or the inbox was rebuilt: start from now, don't re-read it all
      await db.rpc("mail_account_seen", { p_company: company, p_uid_validity: box.validity, p_last_uid: Math.max(0, box.next - 1) });
      await imap.logout();
      return { read: 0 };
    }
    const uids = box.next - 1 > a.last_uid ? (await timed(imap.uidsAfter(a.last_uid), TIMEOUT, conn)).slice(0, PER_CHECK) : [];
    const sizes = await timed(imap.sizes(uids), TIMEOUT, conn);
    for (const uid of uids) {
      const key = `imap:${box.validity}:${uid}`;
      const size = sizes.get(uid) ?? 0;
      if (size > MAX_SIZE) {
        const id = await logIncoming(db, company, key, "", "(a very large email)");
        if (id) await db.from("email_log").update({ outcome: "office", note: "Too big to read here: please look at it in your inbox." }).eq("id", id).eq("company_id", company);
      } else {
        const raw = await timed(imap.fetch(uid), TIMEOUT, conn);
        if (raw) { await takeRaw(db, co, key, raw, a.email); read++; }
      }
      await db.rpc("mail_account_seen", { p_company: company, p_uid_validity: box.validity, p_last_uid: uid });
    }
    if (!uids.length) await db.rpc("mail_account_seen", { p_company: company, p_uid_validity: box.validity, p_last_uid: a.last_uid });
    await imap.logout();
    return { read };
  } catch (e) {
    try { conn?.close(); } catch { /* */ }
    const msg = (e as Error).message;
    if (e instanceof ImapError && e.auth) {
      await db.rpc("mail_account_failed", { p_company: company, p_error: `${a.email} refused the password (was the app password removed?). Connect it again.` });
    }
    console.error(`[${co.slug}] inbox check:`, msg);
    return { read, error: msg };
  }
}

/** One email from the inbox, as a booking email for the firm. */
async function takeRaw(db: SupabaseClient, co: { id: string; name: string; slug: string; settings: Record<string, any> | null }, key: string, raw: Uint8Array, own: string) {
  const m = await PostalMime.parse(raw);
  const from = parseAddress(m.from?.address ? `${m.from.name ?? ""} <${m.from.address}>` : "");
  const replyTo = parseAddress(m.replyTo?.[0]?.address ? `${m.replyTo[0].name ?? ""} <${m.replyTo[0].address}>` : "") ?? from;
  const headers: Record<string, string> = {};
  for (const h of m.headers ?? []) headers[h.key.toLowerCase()] = h.value;
  const logId = await logIncoming(db, co.id, key, from?.email ?? "", String(m.subject ?? ""));
  if (logId === null) return;                  // read already
  await readIncoming(db, co, logId, {
    from, replyTo, subject: String(m.subject ?? ""), text: plainText(m.text, m.html), messageId: String(m.messageId ?? ""), headers, inbox: own,
    to: [...(m.to ?? []), ...(m.cc ?? [])].map((a) => a.address ?? "").filter(Boolean),
  }, own);
}

/** Checks every connected inbox, a few at a time. */
export async function checkMailboxes(db: SupabaseClient, dial: Dial = tls) {
  const { data } = await db.rpc("mail_accounts_due");
  const ids = ((data ?? []) as (string | { mail_accounts_due: string })[]).map((x) => typeof x === "string" ? x : x.mail_accounts_due);
  let read = 0, failed = 0, i = 0;
  const worker = async () => {
    while (i < ids.length) {
      const r = await checkMailbox(db, ids[i++], dial).catch((e) => ({ read: 0, error: String(e) }));
      read += r.read; if (r.error) failed++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, ids.length) }, worker));
  return { boxes: ids.length, read, failed };
}

// ---------- sending ----------
/** Sends from the firm's own mailbox. False when it has none that can send, or the send failed (the caller falls back). */
export async function sendFromMailbox(db: SupabaseClient, company: string,
  m: { fromName: string; to: string; subject: string; text: string; html: string; inReplyTo?: string }, dial: Dial = tls): Promise<boolean> {
  const a = await Promise.resolve(db.rpc("mail_account_of", { p_company: company })).then((r) => (r.data as Account[] | null)?.[0], () => undefined);
  if (!a?.smtp_host) return false;
  let conn: Conn | null = null;
  try {
    const { data } = mime({ fromName: m.fromName, from: a.email, to: m.to, subject: m.subject, text: m.text, html: m.html, inReplyTo: m.inReplyTo });
    conn = await timed(dial(a.smtp_host, 465), TIMEOUT);
    await timed(smtpSend(conn, { user: a.username, password: a.password, from: a.email, to: m.to, data }), TIMEOUT, conn);
    return true;
  } catch (e) {
    try { conn?.close(); } catch { /* */ }
    console.error(`[${company}] send from own mailbox:`, (e as Error).message);
    return false;
  }
}
