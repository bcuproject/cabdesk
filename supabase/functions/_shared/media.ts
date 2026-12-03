// Photos, voice notes and documents on WhatsApp. Files are kept in the private "wa-media" bucket under the
// company's own folder: <company id>/in/... for what people send, <company id>/out/... for what the office sends.
// Used by the whatsapp function (saving what arrives) and the dispatch function (the office sending a file).
import { inWindow, type MessageEvent, type WhatsAppClient } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export const BUCKET = "wa-media";
const MAX_BYTES = 16 * 1024 * 1024;
const MEDIA_TYPES = new Set(["image", "audio", "video", "document", "sticker"]);
const EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a",
  "audio/aac": "aac", "audio/amr": "amr", "video/mp4": "mp4", "video/3gpp": "3gp", "application/pdf": "pdf", "text/plain": "txt",
};
const ext = (mime: string, filename?: string) =>
  EXT[mime.split(";")[0].trim()] ?? filename?.match(/\.([A-Za-z0-9]{1,8})$/)?.[1]?.toLowerCase() ?? "bin";

export const isMedia = (m: MessageEvent) => MEDIA_TYPES.has(m.type) && !!m.media?.id;

/** Saves a photo/file someone sent to the company's folder. Returns what to put on the log row (or an error note). */
export async function saveIncoming(db: SupabaseClient, wa: WhatsAppClient, company: string, m: MessageEvent):
  Promise<{ media_path?: string; media_mime?: string; filename?: string; note?: string }> {
  try {
    const { bytes, mime } = await wa.downloadMedia(m.media!.id);
    if (bytes.byteLength > MAX_BYTES) return { media_mime: mime, note: "file too big to keep (over 16 MB)" };
    const path = `${company}/in/${m.id.replace(/[^A-Za-z0-9_.=-]/g, "_")}.${ext(mime, m.media!.filename)}`;
    const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: mime, upsert: true });
    if (error) throw error;
    return { media_path: path, media_mime: mime, filename: m.media!.filename?.slice(0, 200) };
  } catch (e) {
    console.error(`media ${m.id} not saved:`, e);
    return { note: "file not saved" };
  }
}

/** A problem to show the office as it is. */
export class ShowError extends Error {}

/**
 * The office sends a file it has already put in <company>/out/ to a driver or customer. Only owners and dispatchers,
 * only their own company's files and line, and only to someone who has messaged the company in the last 24 hours
 * (WhatsApp doesn't allow files outside that window).
 */
export async function sendFile(user: SupabaseClient, admin: SupabaseClient, lineWa: () => Promise<WhatsAppClient>,
  p: { company_id: string; to: string; path: string; caption?: string; filename?: string }) {
  const company = String(p.company_id), to = String(p.to ?? "").replace(/\D/g, ""), path = String(p.path ?? "");
  const { data: ok } = await user.rpc("has_role", { c: company, roles: ["owner", "dispatcher"] });
  if (ok !== true) throw new ShowError("You don't have permission for that.");
  if (!/^\d{8,15}$/.test(to)) throw new ShowError("That WhatsApp number looks wrong.");
  if (!path.startsWith(`${company}/out/`) || path.includes("..")) throw new ShowError("That file isn't one of yours.");

  const [{ data: chat }, { data: driver }] = await Promise.all([
    admin.from("chats").select("last_inbound").eq("company_id", company).eq("wa_id", to).maybeSingle(),
    admin.from("drivers").select("wa_last_inbound").eq("company_id", company).eq("phone", to).maybeSingle(),
  ]);
  if (!inWindow(chat?.last_inbound) && !inWindow(driver?.wa_last_inbound)) {
    throw new ShowError("They haven't messaged you in the last 24 hours, so WhatsApp won't let you send a file yet.");
  }

  const { data: blob, error } = await admin.storage.from(BUCKET).download(path);
  if (error || !blob) throw new ShowError("Couldn't find that file, please attach it again.");
  if (blob.size > MAX_BYTES) throw new ShowError("That file is over 16 MB.");
  const mime = blob.type || "application/octet-stream";
  const name = (p.filename || path.split("/").pop() || "file").slice(0, 120);
  const caption = String(p.caption ?? "").slice(0, 1000) || undefined;
  const wa = await lineWa();
  const id = await wa.uploadMedia(new Uint8Array(await blob.arrayBuffer()), mime, name);
  // WhatsApp's own limits: photos up to 5 MB, video and audio 16 MB; anything else goes as a document.
  const sent = mime.startsWith("image/") && /jpeg|png/.test(mime) && blob.size <= 5 * 1024 * 1024 ? await wa.image(to, { id }, caption)
    : mime.startsWith("video/") && /mp4|3gpp/.test(mime) ? await wa.video(to, { id }, caption)
    : await wa.document(to, { id }, name, caption);
  await admin.from("wa_log").insert({ company_id: company, direction: "out", wa_id: to, kind: "file", body: caption ?? name,
    wa_message_id: sent.messageId, media_path: path, media_mime: mime, filename: name });
  return { sent: true };
}
