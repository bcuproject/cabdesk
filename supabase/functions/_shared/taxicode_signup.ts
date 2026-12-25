// TaxiCode sign-up extras (migration 049): the badge photo and the welcome email.
//   Badge photo: checked here (a real JPEG, PNG or WebP under 4 MB), saved in the private "taxicode-badges" bucket as
//   <code>/<random>.jpg. Nobody but the platform admin can open it.
//   Emails (the welcome, and a firm's request in 052) go through Resend, all from CabDesk: RESEND_API_KEY (the one
//   booking emails already use) and a sender on a domain verified in Resend, TAXICODE_FROM (e.g.
//   "TaxiCode <taxicode@yourdomain.co.uk>"), else BOOKINGS_FROM or INVOICE_FROM.
//   Fallback only: if Resend isn't set up or refuses, and TAXICODE_EMAIL_SECRET is set, the BCU Lovable app's email
//   (TAXICODE_EMAIL_URL overrides its address) sends it instead.
//   The app link is the TAXICODE_APP_URL secret (the driver app's address), else CabDesk's driver app (064), which the
//   link signs in with the driver's key. Change it there, no code change needed.
//   Without it the email has no app button, just the code and the private page.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { decodeBase64 } from "jsr:@std/encoding@1/base64";
import { parseAddress } from "./mail.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
// The TaxiCode page drivers see is CabDesk's own taxicode.html: #k=<key> is their private page, #a=<request>.<token>
// answers one firm's request. TAXICODE_SITE overrides the site. Keys stay after the #, so they never reach a server log.
// (Older emails linked to taxicode.blackcabunite.co.uk/me and /answer; those pages call this same server, so they still work.)
export const TAXICODE_SITE = () => (env("TAXICODE_SITE") || "https://cabdesk.im-tech.uk").replace(/\/$/, "");
export const privatePage = (key: string) => `${TAXICODE_SITE()}/taxicode.html#k=${key}`;
export const MAX_PHOTO = 4 * 1024 * 1024;
/** The driver app's address: the TAXICODE_APP_URL secret, else CabDesk's own driver app (064: one driver app for
 *  firm links and TaxiCode alike). Only http(s) links count. */
export const appUrl = () => /^https?:\/\/\S+$/.test(env("TAXICODE_APP_URL").trim()) ? env("TAXICODE_APP_URL").trim() : `${TAXICODE_SITE()}/driver-app.html`;
/** The app link in an email: CabDesk's driver app signs itself in with the driver's key after the # (never sent to a server). */
export const appLink = (key: string) => /\/driver-app\.html$/.test(appUrl().replace(/[?#].*$/, "")) ? `${appUrl().replace(/#.*$/, "")}#t=${key}` : appUrl();

/** What kind of picture the bytes are, from their first bytes (never the name the browser gave). */
export function photoKind(b: Uint8Array): "jpg" | "png" | "webp" | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

/** A photo sent from the page as base64 (a "data:image/...;base64," start is fine). Throws a message for the driver. */
export function readPhoto(raw: unknown): { bytes: Uint8Array; kind: "jpg" | "png" | "webp" } {
  const s = String(raw ?? "").replace(/^data:[^,]{0,60},/, "");
  if (!s) throw new PhotoError("Please add a photo of your badge.");
  if (s.length > Math.ceil(MAX_PHOTO / 3) * 4 + 8) throw new PhotoError("That photo is too big. Please try another one.");
  let bytes: Uint8Array;
  try { bytes = decodeBase64(s); } catch { throw new PhotoError("That photo didn't come through. Please try again."); }
  const kind = photoKind(bytes);
  if (!kind) throw new PhotoError("Please use a photo (JPEG or PNG) of your badge.");
  if (bytes.length < 2000) throw new PhotoError("That photo is too small to read. Please take a clearer one.");
  return { bytes, kind };
}
export class PhotoError extends Error {}

/** Saves the photo against the code and removes the one it replaces. */
export async function saveBadgePhoto(db: SupabaseClient, code: string, photo: { bytes: Uint8Array; kind: string }) {
  const path = `${code}/${crypto.randomUUID()}.${photo.kind}`;
  const type = photo.kind === "jpg" ? "image/jpeg" : `image/${photo.kind}`;
  const up = await db.storage.from("taxicode-badges").upload(path, photo.bytes, { contentType: type, upsert: false });
  if (up.error) throw up.error;
  const { data: old, error } = await db.rpc("taxicode_set_badge", { p_code: code, p_path: path });
  if (error) { await db.storage.from("taxicode-badges").remove([path]); throw error; }
  if (old) await db.storage.from("taxicode-badges").remove([String(old)]).catch(() => {});
}

// The BCU Lovable app's taxicode-email function (TAXICODE_EMAIL_URL can point elsewhere).
const RELAY_URL = () => env("TAXICODE_EMAIL_URL") || "https://kmgfujpoltysmlxwbpaj.supabase.co/functions/v1/taxicode-email";
const relay = () => /^https:\/\/\S+$/.test(RELAY_URL()) && env("TAXICODE_EMAIL_SECRET") !== "";
const resend = () => env("RESEND_API_KEY") !== "" && sender() !== "";
export const canEmail = () => resend() || relay();
/** How TaxiCode emails go out: "resend", "lovable" (fallback only), or null when neither is set up. */
export const emailVia = () => resend() ? "resend" : relay() ? "lovable" : null;
/** The domain of the Resend sender, so the GET check can say whether Resend has it verified. Not the address. */
export const senderDomain = () => sender().replace(/^.*@/, "").replace(/>$/, "").toLowerCase();
const whyNot = () => "email isn't set up (RESEND_API_KEY and TAXICODE_FROM)";

/** Sends one email through Resend with our own lines; if Resend isn't set up or refuses it, through the Lovable app's
 *  taxicode-email function when that is set up (it has its own templates and gets only the details).
 *  True if it was taken. Never logs the links. */
async function deliver(kind: "welcome" | "firm_request" | "signin" | "notice", eventId: string, to: string, details: Record<string, string>,
  m: { subject: string; text: string; html: string }): Promise<boolean> {
  const send = async (via: string, url: string, init: RequestInit) => {
    const r = await fetch(url, init).catch((e) => { console.error(`taxicode ${kind} email (${via}):`, e); return null; });
    if (r && !r.ok) console.error(`taxicode ${kind} email (${via}) ${r.status}:`, (await r.text().catch(() => "")).slice(0, 300));
    return !!r?.ok;
  };
  if (resend() && await send("resend", "https://api.resend.com/emails", { method: "POST",
    headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json", "Idempotency-Key": eventId },
    body: JSON.stringify({ from: sender(), to: [to], reply_to: replyTo() || undefined, subject: m.subject, text: m.text, html: m.html }) })) return true;
  if (relay() && (kind === "welcome" || kind === "firm_request")) return await send("lovable", RELAY_URL(), { method: "POST",
    headers: { "x-taxicode-secret": env("TAXICODE_EMAIL_SECRET"), "Content-Type": "application/json" },
    body: JSON.stringify({ kind, event_id: eventId, to, ...lovableLinks(details) }) });
  return false;
}
/** The Lovable email only takes links to its own site, so the fallback sends its /me and /answer pages instead
 *  (they call this same server, so they work the same). */
const LOVABLE_SITE = "https://taxicode.blackcabunite.co.uk";
function lovableLinks(d: Record<string, string>) {
  const here = `${TAXICODE_SITE()}/taxicode.html#`;
  const swap = (u: string | undefined, path: string) => u?.startsWith(here) ? `${LOVABLE_SITE}/${path}#${u.slice(here.length)}` : u;
  return { ...d, ...(d.page_url ? { page_url: swap(d.page_url, "me")! } : {}), ...(d.answer_url ? { answer_url: swap(d.answer_url, "answer")! } : {}) };
}
/** Where drivers' replies go: TAXICODE_REPLY_TO if set (e.g. info@yourdomain.co.uk), else the sender itself. */
const replyTo = () => parseAddress(env("TAXICODE_REPLY_TO"))?.email ?? "";
function sender() {
  const raw = env("TAXICODE_FROM") || env("BOOKINGS_FROM") || env("INVOICE_FROM");
  const a = parseAddress(raw);
  return a ? `TaxiCode <${a.email}>` : "";
}
const escH = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The lines of the welcome email (kept apart so it can be tested without sending anything). */
export function welcomeEmail(name: string, code: string, key: string) {
  const page = privatePage(key), app = appLink(key);
  const first = name.split(" ")[0] || "there";
  const subject = `Your TaxiCode is ${code}`;
  const text = [`Hi ${first},`, "", `Welcome to TaxiCode. Your code is: ${code}`, "",
    "Give these four characters to any circuit on TaxiDesk you want to work for. Some firms, such as General Dispatcher, see your name, number, cab, badge and languages when they type it. No firm can see where you are or ring you in the app until you say yes.", "",
    `Your private TaxiCode page (keep this link to yourself, it's how you answer circuits and update your details):`, page, "",
    ...(app ? [`The TaxiCode app, where jobs from your circuits arrive:`, app, ""] : []),
    "Ride safe,", "TaxiCode"].join("\n");
  const btn = (href: string, label: string) => `<a href="${escH(href)}" style="background:#141210;color:#ffcc00;padding:11px 18px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:700;margin:4px 0">${escH(label)}</a>`;
  const html = `<div style="font:15px/1.5 Arial,sans-serif;color:#111;max-width:560px">
    <p>Hi ${escH(first)},</p><p>Welcome to TaxiCode. Your code is:</p>
    <p style="font-size:40px;font-weight:800;letter-spacing:.18em;margin:6px 0 14px">${escH(code)}</p>
    <p>Give these four characters to any circuit on TaxiDesk you want to work for. Some firms, such as General Dispatcher, see your name, number, cab, badge and languages when they type it. No firm can see where you are or ring you in the app until you say yes.</p>
    <p>${btn(page, "Open my TaxiCode page")}<br><span style="color:#555;font-size:13px">Keep this link to yourself: it's how you answer circuits and update your details.</span></p>
    ${app ? `<p>${btn(app, "Open the TaxiCode app")}<br><span style="color:#555;font-size:13px">Jobs from your circuits arrive here.</span></p>` : ""}
    <p>Ride safe,<br>TaxiCode</p></div>`;
  return { subject, text, html };
}

/** Sends it. True if it was taken. */
export async function sendWelcome(db: SupabaseClient, to: string, name: string, code: string, key: string): Promise<boolean> {
  if (!to) return false;
  if (!canEmail()) { console.warn(`taxicode welcome not sent: ${whyNot()}`); return false; }
  const app = appLink(key);
  const ok = await deliver("welcome", `welcome-${code}-${key.slice(0, 12)}`, to,
    { name, code, page_url: privatePage(key), ...(app ? { app_url: app } : {}) }, welcomeEmail(name, code, key));
  if (ok) await db.rpc("taxicode_welcome_sent", { p_code: code });
  return ok;
}

/** The 6-digit code that signs the driver app in on a new phone (064). Resend only: the Lovable fallback has no
 *  template for it. True if it was taken. */
export async function sendSignInCode(to: string, name: string, code: string, pin: string): Promise<boolean> {
  if (!resend()) { console.warn("taxicode sign-in code not sent: Resend isn't set up"); return false; }
  const first = name.split(" ")[0] || "there";
  const subject = `${pin} is your TaxiDesk sign-in code`;
  const text = [`Hi ${first},`, "", `Your code to sign in to the driver app with TaxiCode ${code} is:`, "", pin, "",
    "It works for 15 minutes. If you didn't ask for it, ignore this email: nobody can sign in without it.", "", "TaxiCode"].join("\n");
  const html = `<div style="font:15px/1.5 Arial,sans-serif;color:#111;max-width:560px">
    <p>Hi ${escH(first)},</p><p>Your code to sign in to the driver app with TaxiCode <b style="letter-spacing:.12em">${escH(code)}</b> is:</p>
    <p style="font-size:40px;font-weight:800;letter-spacing:.18em;margin:6px 0 14px">${escH(pin)}</p>
    <p style="color:#555;font-size:13px">It works for 15 minutes. If you didn't ask for it, ignore this email: nobody can sign in without it.</p><p>TaxiCode</p></div>`;
  return await deliver("signin", `signin-${code}-${pin}-${Date.now()}`, to, {}, { subject, text, html });
}

/** A short notice to a TaxiCode driver (069: a document running out). Resend only. True if it was taken. */
export async function sendNotice(to: string, name: string, subject: string, lines: string[], eventId: string): Promise<boolean> {
  if (!to || !resend()) return false;
  const first = name.split(" ")[0] || "there";
  const text = [`Hi ${first},`, "", ...lines, "", "TaxiCode"].join("\n");
  const html = `<div style="font:15px/1.5 Arial,sans-serif;color:#111;max-width:560px"><p>Hi ${escH(first)},</p>`
    + lines.filter(Boolean).map((l) => `<p>${escH(l)}</p>`).join("") + `<p>TaxiCode</p></div>`;
  return await deliver("notice", eventId, to, {}, { subject, text, html });
}

/** The page where a driver answers one firm's request from the email link (the request id and a one-off token). */
export const answerPage = (request: string, token: string) => `${TAXICODE_SITE()}/taxicode.html#a=${request}.${token}`;

/** Emails the driver that a firm wants to add them, with a link to answer Yes or No (052). True if it was taken. */
export async function sendRequestEmail(db: SupabaseClient, requestId: string): Promise<boolean> {
  if (!canEmail()) { console.warn(`taxicode request email not sent: ${whyNot()}`); return false; }
  const { data, error } = await db.rpc("taxicode_answer_token", { p_request: requestId });
  if (error) { console.error("taxicode request email:", error.message); return false; }
  const n = data as { token: string; email: string | null; name: string; code: string; firm: string } | null;
  if (!n?.email) return false;
  const link = answerPage(requestId, n.token), first = n.name.split(" ")[0] || "there";
  const subject = `${n.firm} wants to add you as a driver`;
  const why = "If you say yes, they get your name, number, cab, badge and document dates. Some firms, such as General Dispatcher, already see your name, number, cab, badge and languages. No firm sees your document dates or where you are until you say yes.";
  const text = [`Hi ${first},`, "", `${n.firm} wants to add you as a driver with your TaxiCode ${n.code}.`, "", why, "",
    "Answer Yes or No here:", link, "", "If you don't know this firm, just say No.", "", "TaxiCode"].join("\n");
  const html = `<div style="font:15px/1.5 Arial,sans-serif;color:#111;max-width:560px">
    <p>Hi ${escH(first)},</p><p><b>${escH(n.firm)}</b> wants to add you as a driver with your TaxiCode <b style="letter-spacing:.12em">${escH(n.code)}</b>.</p>
    <p>${escH(why)}</p>
    <p><a href="${escH(link)}" style="background:#141210;color:#ffcc00;padding:11px 18px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:700">Answer Yes or No</a></p>
    <p style="color:#555;font-size:13px">If you don't know this firm, just say No.</p><p>TaxiCode</p></div>`;
  return await deliver("firm_request", `request-${requestId}-${n.token.slice(0, 12)}`, n.email,
    { name: n.name, code: n.code, firm: n.firm, answer_url: link }, { subject, text, html });
}
