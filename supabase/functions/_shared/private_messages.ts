// Private messages between a passenger and one driver (106). The passenger writes from the driver's page in My Taxi App (web/cab.html); the driver reads and answers
// in the driver app's private box. The rules and limits are in the database. No firm sees them, and an alert never says what a message says: a passenger may see it.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { driverOf, ToolError } from "./taxicode_tools.ts";
import { pushTaxicode } from "./push.ts";

type Any = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, STICKER = /^[A-Z2-9]{8}$/, DEVICE = /^[0-9a-f]{32}$/;
// General Dispatcher's WhatsApp function: a driver's answer to a passenger who wrote from there (107). Fixed: never taken from a request
const WHATSAPP = Deno.env.get("GD_WHATSAPP_URL") ?? "https://ylvvifxxhmabmxsvpsea.supabase.co/functions/v1/whatsapp-taxi";
const SOUND = /^audio\/(ogg|mp4|mpeg|aac|amr|webm)(;codecs=[a-z0-9.]+)?$/;
const words = (v: unknown) => (typeof v === "string" ? v.slice(0, 2000) : "");
async function ask(admin: SupabaseClient, fn: string, args: Any) {
  const { data, error } = await admin.rpc(fn, args);
  if (error) { if (error.code === "P0001") throw new ToolError(error.message); throw error; }   // P0001: words for whoever is asking
  return data;
}

/** The passenger's side: {name, msgs: [{id, mine, text, at}], seen: the last id the driver has read}. Asking marks the answers as read. */
export async function chatView(admin: SupabaseClient, s: unknown, device: unknown) {
  const { t, dev } = await driverOf(admin, s, device);
  return await ask(admin, "cab_chat_get", { p_code: t.code, p_device: dev });
}
/** nudge: tells the driver's open app to look now. The phone is alerted once, not for every line they add before it's read. */
export async function chatWrite(admin: SupabaseClient, s: unknown, device: unknown, p: Any, nudge: (topic: string) => Promise<void>) {
  const { t, dev } = await driverOf(admin, s, device);
  const r = await ask(admin, "cab_chat_write", { p_code: t.code, p_device: dev, p_name: words(p.name), p_text: words(p.text) }) as { chat: string; name: string; first: boolean; topics: string[] };
  await Promise.all([...r.topics.map(nudge), r.first ? pushTaxicode(admin, t.code, { title: `✉️ Private message from ${r.name}`, body: "Tap to read it in TaxiDesk.", tag: `chat-${r.chat}`, ttl: 86400 }).catch(() => 0) : 0]);
  return await ask(admin, "cab_chat_get", { p_code: t.code, p_device: dev });
}
/** From a passenger on General Dispatcher's WhatsApp, for one of its own drivers (107): {code, device, name, line, text} or voice: {mime, secs, audio in base64}. The caller has checked the driver is */
export async function chatWhatsapp(admin: SupabaseClient, p: Any, nudge: (topic: string) => Promise<void>) {
  const v = p.voice as Any | undefined, mime = String(v?.mime ?? "").toLowerCase().replace(/\s/g, ""), secs = Number(v?.secs), audio = typeof v?.audio === "string" ? v.audio : "";
  if (!DEVICE.test(String(p.device)) || !UUID.test(String(p.line))) throw new ToolError("Send code, device and line.");
  if (v && (!SOUND.test(mime) || !(secs >= 0 && secs < 3600) || !audio || audio.length > 900_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio))) throw new ToolError("That voice note couldn't be sent. Try a shorter one.");
  const r = await ask(admin, "cab_chat_whatsapp", { p_code: p.code, p_device: p.device, p_name: words(p.name), p_text: words(p.text), p_line: p.line, p_voice: v ? { mime, secs, audio } : null }) as { chat: string; name: string; first: boolean; topics: string[] };
  await Promise.all([...r.topics.map(nudge), r.first ? pushTaxicode(admin, String(p.code), { title: `✉️ Private ${v ? "voice note" : "message"} from ${r.name}`, body: `Tap to ${v ? "hear" : "read"} it in TaxiDesk.`, tag: `chat-${r.chat}`, ttl: 86400 }).catch(() => 0) : 0]);
  return { sent: true };
}
/** The driver's answer, to the passenger's WhatsApp. "" when it went, or what to tell the driver */
async function toWhatsapp(line: string, text: string): Promise<string> {
  try {
    const r = await fetch(WHATSAPP, { method: "POST", signal: AbortSignal.timeout(12000), headers: { "content-type": "application/json" }, body: JSON.stringify({ answer: line, text }) }), j = await r.json();
    if (j.sent === true) return "";
    if (j.why === "late") return "Not delivered. WhatsApp only lets you answer within a day of their last message.";
  } catch (e) { console.error("answer to WhatsApp:", (e as Error)?.name); }
  return "Not delivered to their WhatsApp. Please try again.";
}
/** Which of the drivers this phone has written to have answered: {news: {sticker: how many}} */
export async function chatNews(admin: SupabaseClient, list: unknown) {
  const p = (Array.isArray(list) ? list.slice(0, 30) : []).filter((x) => STICKER.test(String(x?.s)) && DEVICE.test(String(x?.d))).map((x) => ({ s: x.s, d: x.d }));
  return { news: p.length ? await ask(admin, "cab_chat_news", { p }) : {} };
}

/** The driver's side, signed in with their TaxiCode: chats_get, chat_open {id}, chat_say {id, text}, chat_voice {id, message}, chat_set {id, to: block | unblock | delete}.
 *  chat_say has undelivered, words for the driver, when the passenger is on WhatsApp and it didn't get there */
export async function chatDriver(admin: SupabaseClient, code: string, a: string, p: Any) {
  if (a === "chats_get") return { chats: await ask(admin, "cab_chats_open", { p_code: code }) };
  if (!UUID.test(String(p.id ?? ""))) throw new ToolError("Not found.");
  if (a === "chat_set") return { ok: await ask(admin, "cab_chat_set", { p_code: code, p_id: p.id, p_to: String(p.to ?? "") }) };
  if (a === "chat_voice") {
    const voice = Number.isSafeInteger(p.message) ? await ask(admin, "cab_chat_voice", { p_code: code, p_id: p.id, p_message: p.message }) : null;
    if (!voice) throw new ToolError("That voice note has gone.");
    return { voice };
  }
  const chat = a === "chat_say" ? await ask(admin, "cab_chat_answer", { p_code: code, p_id: p.id, p_text: words(p.text) }) : await ask(admin, "cab_chat_open", { p_code: code, p_id: p.id });
  if (!chat) throw new ToolError("That conversation has gone.");
  const line = a === "chat_say" ? await ask(admin, "cab_chat_line", { p_code: code, p_id: p.id }).catch(() => null) : null;      // before 107 there are none
  const undelivered = line ? await toWhatsapp(line, words(p.text).trim()) : "";
  return { chat, ...(undelivered ? { undelivered } : {}) };
}
