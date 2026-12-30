// Private messages between a passenger and one driver (106). The passenger writes from the driver's page in My Taxi App (web/cab.html); the driver reads and answers
// in the driver app's private box. The rules and limits are in the database. No firm sees them, and an alert never says what a message says: a passenger may see it.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { driverOf, ToolError } from "./taxicode_tools.ts";
import { pushTaxicode } from "./push.ts";

type Any = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, STICKER = /^[A-Z2-9]{8}$/, DEVICE = /^[0-9a-f]{32}$/;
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
/** Which of the drivers this phone has written to have answered: {news: {sticker: how many}} */
export async function chatNews(admin: SupabaseClient, list: unknown) {
  const p = (Array.isArray(list) ? list.slice(0, 30) : []).filter((x) => STICKER.test(String(x?.s)) && DEVICE.test(String(x?.d))).map((x) => ({ s: x.s, d: x.d }));
  return { news: p.length ? await ask(admin, "cab_chat_news", { p }) : {} };
}

/** The driver's side, signed in with their TaxiCode: chats_get, chat_open {id}, chat_say {id, text}, chat_set {id, to: block | unblock | delete} */
export async function chatDriver(admin: SupabaseClient, code: string, a: string, p: Any) {
  if (a === "chats_get") return { chats: await ask(admin, "cab_chats_open", { p_code: code }) };
  if (!UUID.test(String(p.id ?? ""))) throw new ToolError("Not found.");
  if (a === "chat_set") return { ok: await ask(admin, "cab_chat_set", { p_code: code, p_id: p.id, p_to: String(p.to ?? "") }) };
  const chat = a === "chat_say" ? await ask(admin, "cab_chat_answer", { p_code: code, p_id: p.id, p_text: words(p.text) }) : await ask(admin, "cab_chat_open", { p_code: code, p_id: p.id });
  if (!chat) throw new ToolError("That conversation has gone.");
  return { chat };
}
