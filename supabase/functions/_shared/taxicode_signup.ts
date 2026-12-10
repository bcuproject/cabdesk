// TaxiCode sign-up extras (migration 049): the badge photo and the welcome email.
//   Badge photo: checked here (a real JPEG, PNG or WebP under 4 MB), saved in the private "taxicode-badges" bucket as
//   <code>/<random>.jpg. Nobody but the platform admin can open it.
//   Welcome email: the code, the driver's private page link and the app link, through Resend. Needs RESEND_API_KEY and
//   a sender: TAXICODE_FROM (e.g. "TaxiCode <hello@yourdomain.co.uk>"), else BOOKINGS_FROM or INVOICE_FROM.
//   The app link is the TAXICODE_APP_URL secret (the driver app's address). Change it there, no code change needed.
//   Without it the email has no app button, just the code and the private page.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { decodeBase64 } from "jsr:@std/encoding@1/base64";
import { parseAddress } from "./mail.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
export const MAX_PHOTO = 4 * 1024 * 1024;
const SITE = () => (env("SITE_URL") || "https://bcuproject.github.io/cabdesk").replace(/\/$/, "");
/** The driver app's address from the TAXICODE_APP_URL secret, or "" when it isn't set (only http(s) links count). */
export const appUrl = () => /^https?:\/\/\S+$/.test(env("TAXICODE_APP_URL").trim()) ? env("TAXICODE_APP_URL").trim() : "";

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

export const canEmail = () => env("RESEND_API_KEY") !== "" && sender() !== "";
function sender() {
  const raw = env("TAXICODE_FROM") || env("BOOKINGS_FROM") || env("INVOICE_FROM");
  const a = parseAddress(raw);
  return a ? `TaxiCode <${a.email}>` : "";
}
const escH = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The lines of the welcome email (kept apart so it can be tested without sending anything). */
export function welcomeEmail(name: string, code: string, key: string) {
  const page = `${SITE()}/taxicode.html#k=${key}`, app = appUrl();
  const first = name.split(" ")[0] || "there";
  const subject = `Your TaxiCode is ${code}`;
  const text = [`Hi ${first},`, "", `Welcome to TaxiCode. Your code is: ${code}`, "",
    "Give these four characters to any circuit on TaxiDesk you want to work for. You'll be asked \"Yes or no?\" before they see anything about you.", "",
    `Your private TaxiCode page (keep this link to yourself, it's how you answer circuits and update your details):`, page, "",
    ...(app ? [`The TaxiCode app, where jobs from your circuits arrive:`, app, ""] : []),
    "Ride safe,", "TaxiCode"].join("\n");
  const btn = (href: string, label: string) => `<a href="${escH(href)}" style="background:#141210;color:#ffcc00;padding:11px 18px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:700;margin:4px 0">${escH(label)}</a>`;
  const html = `<div style="font:15px/1.5 Arial,sans-serif;color:#111;max-width:560px">
    <p>Hi ${escH(first)},</p><p>Welcome to TaxiCode. Your code is:</p>
    <p style="font-size:40px;font-weight:800;letter-spacing:.18em;margin:6px 0 14px">${escH(code)}</p>
    <p>Give these four characters to any circuit on TaxiDesk you want to work for. You'll be asked "Yes or no?" before they see anything about you.</p>
    <p>${btn(page, "Open my TaxiCode page")}<br><span style="color:#555;font-size:13px">Keep this link to yourself: it's how you answer circuits and update your details.</span></p>
    ${app ? `<p>${btn(app, "Open the TaxiCode app")}<br><span style="color:#555;font-size:13px">Jobs from your circuits arrive here.</span></p>` : ""}
    <p>Ride safe,<br>TaxiCode</p></div>`;
  return { subject, text, html };
}

/** Sends it. True if Resend took it. */
export async function sendWelcome(db: SupabaseClient, to: string, name: string, code: string, key: string): Promise<boolean> {
  if (!to) return false;
  if (!canEmail()) {
    console.warn(`taxicode welcome not sent: ${env("RESEND_API_KEY") ? "no sender address (set TAXICODE_FROM)" : "RESEND_API_KEY is not set"}`);
    return false;
  }
  const m = welcomeEmail(name, code, key);
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: sender(), to: [to], subject: m.subject, text: m.text, html: m.html }),
  }).catch((e) => { console.error("taxicode welcome:", e); return null; });
  if (r && !r.ok) console.error(`taxicode welcome ${r.status}:`, await r.text().catch(() => ""));
  if (r?.ok) await db.rpc("taxicode_welcome_sent", { p_code: code });
  return !!r?.ok;
}

/** The page where a driver answers one firm's request from the email link (the request id and a one-off token). */
export const answerPage = (request: string, token: string) => `${SITE()}/taxicode.html#a=${request}.${token}`;

/** Emails the driver that a firm wants to add them, with a link to answer Yes or No (052). True if Resend took it. */
export async function sendRequestEmail(db: SupabaseClient, requestId: string): Promise<boolean> {
  if (!canEmail()) { console.warn("taxicode request email not sent: email isn't set up (RESEND_API_KEY and TAXICODE_FROM)"); return false; }
  const { data, error } = await db.rpc("taxicode_answer_token", { p_request: requestId });
  if (error) { console.error("taxicode request email:", error.message); return false; }
  const n = data as { token: string; email: string | null; name: string; code: string; firm: string } | null;
  if (!n?.email) return false;
  const link = answerPage(requestId, n.token), first = n.name.split(" ")[0] || "there";
  const subject = `${n.firm} wants to add you as a driver`;
  const why = "If you say yes, they get your name, number, cab, badge and document dates. Nobody sees anything until you say yes.";
  const text = [`Hi ${first},`, "", `${n.firm} wants to add you as a driver with your TaxiCode ${n.code}.`, "", why, "",
    "Answer Yes or No here:", link, "", "If you don't know this firm, just say No.", "", "TaxiCode"].join("\n");
  const html = `<div style="font:15px/1.5 Arial,sans-serif;color:#111;max-width:560px">
    <p>Hi ${escH(first)},</p><p><b>${escH(n.firm)}</b> wants to add you as a driver with your TaxiCode <b style="letter-spacing:.12em">${escH(n.code)}</b>.</p>
    <p>${escH(why)}</p>
    <p><a href="${escH(link)}" style="background:#141210;color:#ffcc00;padding:11px 18px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:700">Answer Yes or No</a></p>
    <p style="color:#555;font-size:13px">If you don't know this firm, just say No.</p><p>TaxiCode</p></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: sender(), to: [n.email], subject, text, html }),
  }).catch((e) => { console.error("taxicode request email:", e); return null; });
  if (r && !r.ok) console.error(`taxicode request email ${r.status}:`, await r.text().catch(() => ""));
  return !!r?.ok;
}
