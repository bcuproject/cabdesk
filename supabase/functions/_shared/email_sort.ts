// Telling booking emails from ordinary mail, before and after the AI reads them (email_inbound.ts, email_reader.ts).
// A firm that connects its normal inbox (migration 048) gets every email there: newsletters, invoices, suppliers, long
// threads. Three layers decide:
//   1. The address. An email sent to a bookings address (the firm's TaxiDesk address, the booking email it set in
//      Settings, or any bookings@ / reservations@ style address) is treated as a booking email.
//   2. Cheap checks, no AI. The signature, disclaimer and quoted earlier emails are stripped off first. From the
//      normal inbox, mailing lists, automatic emails (noreply, notifications, digest, invoice … in the sender's
//      address) and anything with an unsubscribe link are left as normal mail, and so is a long email that never
//      mentions a cab, a trip or a pickup.
//   3. The AI, told the stripped length. A booking is usually short (about 200 characters or less). It says whether
//      it is sure. Not sure, or a long email from the normal inbox it calls a booking without being sure, goes to the
//      office as "Needs a look" instead of becoming a request.
// no imports: mail.ts leads (through offers.ts) back to email_reader.ts, which uses this file

/** The email address in "Name <a@b.com>" or "a@b.com", lower case; "" if none. */
const addressOf = (raw: string | null | undefined) => (String(raw ?? "").match(/<([^<>\s]+@[^<>\s]+)>/) ?? String(raw ?? "").match(/([^\s<>"',;]+@[^\s<>"',;]+\.[a-z]{2,})/i))?.[1].toLowerCase() ?? "";

export const SHORT = 200;            // characters of the stripped email: a typical booking is about this long
export const LONG = 1500;            // longer than this from the normal inbox, with no booking words: normal mail
const AI_MAX = 6000;                 // what the AI is given at most (the stripped email plus the signature)

const QUOTE_START = [
  /^on .{3,250}\bwrote:\s*$/i,                                  // Gmail / Apple: On Tue, 10 Dec 2026, Jo <jo@x> wrote:
  /^el .{3,250}\bescribi[oó]:\s*$/i,                            // same, in Spanish
  /^-{2,}\s*original message\s*-{2,}\s*$/i,                     // Outlook (older)
  /^_{10,}\s*$/,                                                // Outlook (newer): a line of underscores, then From:
];
const SIGNATURE_START = [
  /^--\s*$/,                                                    // the standard signature line
  /^sent from my \w+/i, /^get outlook for /i, /^sent from (outlook|mail|yahoo mail)\b/i, /^enviado desde mi /i,
];
const DISCLAIMER = /^(\*+\s*)?(this (e-?mail|message|communication)\b.{0,60}\b(confidential|intended|privileged)|confidentiality notice|disclaimer\b|the information (contained )?in this (e-?mail|message)|please consider the environment before printing|registered (office|in england))/i;
const SIGN_OFF = /^(many thanks|thanks( again| very much| so much)?|thank you( very much)?|kind regards|best regards|warm regards|regards|best( wishes)?|cheers|sincerely|yours (sincerely|faithfully|truly)|saludos( cordiales)?|gracias|un saludo)[,.!]?\s*$/i;
const FORWARDED = /^(-{2,}\s*forwarded message\s*-{2,}|begin forwarded message:|-{2,}\s*mensaje reenviado\s*-{2,})/im;

/** Words that show an email is about a cab journey (used only to leave long emails without them as normal mail). */
export const BOOKING_WORDS = /\b(taxi|taxis|cab|cabs|minicab|car|cars|mpv|executive|pick ?-?up|picked up|collect(ion)?|drop ?-?off|airport|heathrow|gatwick|stansted|luton|terminal|flight|station|transfer|driver|journey|ride|passengers?|pax|luggage|bags|arriv(e|es|al|ing)|depart(ure|ing)?|book(ing|ed)?|reserv(e|ation)|remise|traslado|aeropuerto|vuelo)\b/i;

export interface Stripped {
  core: string;        // what they actually wrote this time: no signature, disclaimer or quoted earlier emails
  forAi: string;       // the core plus the signature (it can hold the name and phone number); never the quoted thread
  forwarded: boolean;  // a forwarded email: the forwarded part IS the booking, so it is kept
}

/** Splits an email (plain text, see mail.ts plainText) into what was written this time and the rest. */
export function stripEmail(text: string, subject = ""): Stripped {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  const forwarded = /^\s*(fwd?|fw|rv|reenv)\s*:/i.test(subject) || FORWARDED.test(text);
  const kept: string[] = [];
  let sigAt = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], t = line.trim();
    if (DISCLAIMER.test(t)) break;                                         // legal small print: nothing useful after it
    if (!forwarded) {
      if (QUOTE_START.some((re) => re.test(t))) break;                     // an earlier email quoted under the reply
      if (/^on .{3,250}$/i.test(t) && /^.{0,120}\bwrote:\s*$/i.test((lines[i + 1] ?? "").trim())) break;   // wrapped "On … / wrote:"
      if (/^from:\s*\S/i.test(t) && lines.slice(i + 1, i + 5).some((l) => /^(sent|date|to|subject):/i.test(l.trim()))) break;   // Outlook header block
      if (t.startsWith(">")) continue;                                     // quoted lines inside the reply
    }
    if (sigAt < 0 && kept.some((l) => l.trim()) && SIGNATURE_START.some((re) => re.test(t))) sigAt = kept.length;
    if (sigAt < 0 && kept.some((l) => l.trim()) && SIGN_OFF.test(t)) sigAt = kept.length;
    kept.push(line);
  }
  const tidy = (ls: string[]) => ls.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const core = tidy(sigAt < 0 ? kept : kept.slice(0, sigAt));
  const sig = sigAt < 0 ? "" : tidy(kept.slice(sigAt).slice(0, 12));     // a signature longer than this is a letterhead
  return { core, forAi: [core, sig].filter(Boolean).join("\n\n").slice(0, AI_MAX), forwarded };
}

const BOOKING_LOCAL = /^(bookings?|reservations?|reservas?|cabs?|taxis?|transfers?|dispatch|despacho)([._+-].*)?$/i;

/** Was this sent to a bookings address: the firm's TaxiDesk address, the booking email in its Settings, or one
 * whose name says bookings (bookings@, reservations@, cabs@ …). */
export function toBookingAddress(addresses: (string | null | undefined)[], ownBookingEmail = ""): boolean {
  const own = String(ownBookingEmail ?? "").trim().toLowerCase();
  return addresses.some((a) => {
    const e = addressOf(a);
    if (!e) return false;
    const local = e.split("@")[0];
    return /^bookings-[a-z0-9-]+@/.test(e) || (!!own && e === own) || BOOKING_LOCAL.test(local);
  });
}

// Words in a sender's address that mean a machine or a mailing list sent it: notifications-noreply@linkedin.com,
// english-quora-digest@quora.com, invoice+statements@runwayml.com. Matched as whole words of the part before the @.
const ROBOT_WORDS = new Set(["noreply", "donotreply", "notification", "notifications", "notify", "digest", "digests",
  "newsletter", "newsletters", "news", "marketing", "promo", "promos", "promotions", "offers", "deals", "invoice", "invoices",
  "receipt", "receipts", "statement", "statements", "billing", "mailer", "daemon", "postmaster", "bounce", "bounces",
  "alerts", "automated"]);

/** Does the sender's address say it's a machine or a mailing list (noreply, notifications, digest, invoice …)? */
export function robotSender(from: string): boolean {
  const local = String(from ?? "").toLowerCase().split("@")[0] ?? "";
  if (/(^|[._+-])(no-?reply|do-?not-?reply|no_reply)([._+-]|$)/.test(local)) return true;
  if (local.split(/[._+-]+/).some((w) => ROBOT_WORDS.has(w))) return true;
  return false;
}

/** Mailing lists, newsletters and anything sent by a machine. */
export function isBulk(from: string, headers: Record<string, string>): boolean {
  const h = (k: string) => String(headers[k] ?? headers[k.toLowerCase()] ?? "").toLowerCase();
  if (robotSender(from)) return true;
  if (h("List-Unsubscribe") || h("List-Id")) return true;
  if (/bulk|junk|list/.test(h("Precedence"))) return true;
  if (h("Auto-Submitted") && h("Auto-Submitted") !== "no") return true;
  return false;
}

export interface Sorting {
  read: boolean;               // false: normal mail, not sent to the AI
  reason: string;              // for the Emails list when read is false
  bookingAddress: boolean;     // sent to a bookings address
  length: number;              // characters in the stripped email
  short: boolean;              // length <= SHORT
  text: string;                // what the AI should read
}

/** Before the AI: should this email be read as a possible booking at all? */
export function sortEmail(m: { from: string; subject: string; text: string; headers: Record<string, string>; to: string[]; ownBookingEmail?: string }): Sorting {
  const s = stripEmail(m.text, m.subject);
  const bookingAddress = toBookingAddress(m.to, m.ownBookingEmail);
  const length = s.core.length;
  const base = { bookingAddress, length, short: length <= SHORT, text: s.forAi || m.text.slice(0, AI_MAX) };
  if (bookingAddress) return { ...base, read: true, reason: "" };
  if (isBulk(m.from, m.headers)) return { ...base, read: false, reason: "Normal email: a mailing list or automatic email, not read by the AI." };
  if (/\bunsubscribe\b|email preferences|manage (your )?preferences|opt[ -]out/i.test(m.text)) {
    return { ...base, read: false, reason: "Normal email: it has an unsubscribe link (a newsletter or advert), not read by the AI." };
  }
  if (length > LONG && !BOOKING_WORDS.test(`${m.subject}\n${s.core}`)) {
    return { ...base, read: false, reason: `Normal email: long (${length} characters) and never mentions a cab or a trip, so not read by the AI.` };
  }
  return { ...base, read: true, reason: "" };
}

/** After the AI: go ahead as it says, or hand it to the office because nobody is sure. */
export function afterReading(kind: "booking" | "change" | "other", sure: boolean, s: Pick<Sorting, "bookingAddress" | "short">, mentionsTrip: boolean): "go" | "check" {
  if (kind === "other") return !sure && s.short && mentionsTrip ? "check" : "go";   // a short note about a cab it can't place
  if (sure) return "go";
  return s.bookingAddress && s.short ? "go" : "check";                              // short, to a bookings address: a booking
}
