// TaxiDesk WhatsApp webhook: one address for every company's line.
// Each delivery is checked against Meta's signature, then each event goes only to the company that owns the
// number it was sent to (line_for), using that company's own token. Driver and customer replies are checked
// against that same company before anything changes.
//
// Secrets (supabase secrets set …): META_APP_SECRET, META_VERIFY_TOKEN, SITE_URL. Deploy with --no-verify-jwt.
// Optional, for answering WhatsApp calls with a voice agent: LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET.
import { chatKey, type MessageEvent, type StatusEvent, type WebhookEvent, WhatsAppKit, WhatsAppRouter } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { tellCustomer } from "../_shared/notify.ts";
import { pushDriver } from "../_shared/push.ts";
import { offerCustomerBooking } from "../_shared/offers.ts";
import { isMedia, saveIncoming } from "../_shared/media.ts";
import { callHandler, livekitFromEnv, recordCallEnds } from "../_shared/calls.ts";
import { routeLine, stopLines } from "../_shared/route.ts";
import { canTranscribe, transcribe, voiceLine } from "../_shared/voice.ts";
import { readCustomerCard, readCustomerMessage } from "../_shared/reader.ts";
import { callacabUrl, callacabWords } from "../_shared/callacab.ts";
import { aiIsOff } from "../_shared/office_chat.ts";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { TC_PHONE_ID, taxicodeConfig, taxicodeHandler } from "../_shared/taxicode.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const APP_SECRET = env("META_APP_SECRET");
const VERIFY_TOKEN = env("META_VERIFY_TOKEN");
const SITE = env("SITE_URL").replace(/\/$/, "");
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const LIVEKIT = livekitFromEnv();

interface Line { company_id: string; name: string; slug: string; token: string; settings: Record<string, unknown> }
const co = (kit: WhatsAppKit) => kit.context as Line;

// Hang-ups are saved to the call log here, before each company's own handlers run (the signature is already checked).
class TaxiDeskRouter extends WhatsAppRouter {
  override async dispatch(events: WebhookEvent[]) {
    await recordCallEnds(db, events).catch((e) => console.error("call log:", e));
    return super.dispatch(events);
  }
}

const router = new TaxiDeskRouter({
  appSecret: APP_SECRET,
  verifyToken: VERIFY_TOKEN,
  cacheMs: 5 * 60_000,
  background: (p) => (globalThis as any).EdgeRuntime?.waitUntil?.(p),
  resolve: async (phoneNumberId) => {
    // TaxiCode: the platform's own number (no firm owns it). Off until its secrets are set: see _shared/taxicode.ts
    const tc = TC_PHONE_ID && phoneNumberId === TC_PHONE_ID ? taxicodeConfig() : null;
    if (tc) return new WhatsAppKit({ tenant: "taxicode", whatsapp: tc, appSecret: APP_SECRET, verifyToken: VERIFY_TOKEN,
      onMessage: taxicodeHandler(db), onCall: () => "reject", log: (msg) => console.log(`[taxicode] ${msg}`) });
    const { data, error } = await db.rpc("line_for", { p_phone_number_id: phoneNumberId });
    if (error) throw new Error(`line lookup failed: ${error.message}`);
    const line = (data as Line[] | null)?.[0];
    if (!line) return null;
    return new WhatsAppKit({
      tenant: line.company_id,
      context: line,
      whatsapp: { token: line.token, phoneNumberId },
      appSecret: APP_SECRET,
      verifyToken: VERIFY_TOKEN,
      onMessage,
      onStatus,
      livekit: LIVEKIT,
      onCall: callHandler(db, line, !!LIVEKIT),
      log: (msg) => console.log(`[${line.slug}] ${msg}`),
    });
  },
  onUnknown: (id, evs) => console.log(`no company has line ${id} (${evs.length} event(s))`),
});

const money = (p: number) => `£${(p / 100).toFixed(p % 100 ? 2 : 0)}`;
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

async function log(c: string, direction: "in" | "out" | "status", waId: string, kind: string, body: string, id?: string, status?: string,
  media: { media_path?: string; media_mime?: string; filename?: string } = {}) {
  await db.from("wa_log").insert({ company_id: c, direction, wa_id: waId, kind, body: body.slice(0, 2000), wa_message_id: id, status, ...media });
}

async function onMessage(m: MessageEvent, kit: WhatsAppKit) {
  const line = co(kit), c = line.company_id;
  let photo = "";      // where a customer's photo was saved, for the boarding card reader
  let said = m.type === "text" ? m.text ?? "" : "";   // what they wrote, or said in a voice note (voice.ts)
  if (isMedia(m)) {   // photo, voice note, video or document: kept in the company's own folder
    const { note, ...media } = await saveIncoming(db, kit.wa, c, m);
    if (m.type === "image" && media.media_path) photo = media.media_path;
    await log(c, "in", m.from, m.type, [m.text ?? m.media?.filename ?? "", note ? `(${note})` : ""].filter(Boolean).join(" "), m.id, undefined, media);
    if (m.type === "audio" && media.media_path && line.settings?.read_messages === true && canTranscribe()) {
      const { data: blob } = await db.storage.from("wa-media").download(media.media_path);
      said = blob ? await transcribe(new Uint8Array(await blob.arrayBuffer()), media.media_mime || blob.type || "audio/ogg") : "";
      if (said) await db.from("wa_log").update({ body: voiceLine(said).slice(0, 2000) }).eq("company_id", c).eq("wa_message_id", m.id).eq("direction", "in");
    }
  } else await log(c, "in", m.from, m.type, m.text ?? m.replyId ?? "", m.id);
  const now = new Date().toISOString();
  // chat state is per company line + customer (chatKey), never per phone alone
  await db.from("chats").upsert({ company_id: c, wa_id: m.from, last_inbound: now, updated_at: now }, { onConflict: "company_id,wa_id" });
  const { data: driver } = await db.from("drivers").update({ wa_last_inbound: now })
    .eq("company_id", c).eq("phone", m.from).select("id,name").maybeSingle();
  // Blue ticks, plus "typing…" when an automatic reply is on its way (never when the message waits for the office)
  const read = (typing: boolean) => kit.wa.markRead(m.id, typing).catch(() => {});

  const [kind, id, answer] = (m.replyId ?? "").split(":");
  const tapped = (m.type === "button" || m.type === "list") && !!id;
  if (tapped && kind === "ofr") { read(true); return await offerReply(kit, m, id, answer === "y"); }
  if (tapped && kind === "qte") { read(true); return await quoteReply(kit, m, id, answer === "y"); }

  const cabs = await callacabUrl(db, c, m.from, said);   // CALLACAB: the link to ring a driver near them (077)
  if (cabs) {
    read(true);
    const r = await kit.wa.ctaUrl(m.from, callacabWords(line.name), "Drivers near me", cabs);
    await log(c, "out", m.from, "callacab", "callacab link", r.messageId);
    return;
  }

  if (driver && m.type === "text" && await availability(kit, m, driver)) return;
  if (driver) {   // a driver can book a cab too (the reader only acts on bookings from a driver); the rest waits for the office
    const sendD = async (text: string, kind: string) => { const r = await kit.wa.text(m.from, text); await log(c, "out", m.from, kind, text, r.messageId); };
    if (said) await readCustomerMessage(db, line, m.from, said, sendD, undefined, { driver: true })
      .catch((e) => { console.error(`chat ${chatKey(m)} reader:`, e); return false; });
    read(false);
    return;
  }
  // A customer writing in: if the firm has the message reader on, Claude turns trip details into a request, asks for
  // anything missing, or adds a note to their job (reader.ts). Otherwise, or if it can't tell, the booking form link.
  // The office switched the AI off for this customer (switch on the chat): no AI, no automatic link; it waits for the office
  if (await aiIsOff(db, c, m.from).catch(() => false)) { read(false); return; }
  const send = async (text: string, kind: string) => {
    const r = await kit.wa.text(m.from, text);
    await log(c, "out", m.from, kind, text, r.messageId);
  };
  if (photo) {         // a boarding card or flight screenshot: the flight goes on their request or job (reader.ts)
    const { data: blob } = await db.storage.from("wa-media").download(photo);
    const mime = (blob?.type || "image/jpeg").split(";")[0];
    const handled = blob && await readCustomerCard(db, line, m.from, encodeBase64(new Uint8Array(await blob.arrayBuffer())), mime, send)
      .catch((e) => { console.error(`chat ${chatKey(m)} card:`, e); return false; });
    if (handled) { read(false); return; }
  }
  if (said) {
    read(true);
    const handled = await readCustomerMessage(db, line, m.from, said, send).catch((e) => { console.error(`chat ${chatKey(m)} reader:`, e); return false; });
    if (handled) return;
  }
  // Point them at the booking form, at most every 12 hours
  const { data: chat } = await db.from("chats").select("state").eq("company_id", c).eq("wa_id", m.from).single();
  const st = (chat?.state ?? {}) as Record<string, unknown>;
  if (st.helped_at && Date.now() - Date.parse(String(st.helped_at)) < 12 * 3600_000) { read(false); return; }
  read(true);
  const link = SITE ? `${SITE}/book.html?c=${line.slug}` : "";
  const r = link
    ? await kit.wa.ctaUrl(m.from, `Thanks for messaging ${line.name}. To get a price, send us the trip details here and we'll come back to you with a quote.`, "Request a quote", link)
    : await kit.wa.text(m.from, `Thanks for messaging ${line.name}. We'll get back to you shortly.`);
  await log(c, "out", m.from, "auto", "booking link", r.messageId);
  await db.from("chats").update({ state: { ...st, helped_at: now } }).eq("company_id", c).eq("wa_id", m.from);
  console.log(`chat ${chatKey(m)} sent booking link`);
}

// Drivers set their own status by texting one word: ON (available), BUSY (ON, but no offers), OFF (off today) or STATUS (what the office sees).
// Only the driver's own row in this company changes, matched on the phone the message came from.
const AVAIL: Record<string, "available" | "busy" | "off today" | "ask"> = {
  on: "available", in: "available", available: "available", free: "available", clear: "available",
  off: "off today", dnd: "off today", out: "off today", busy: "busy", break: "busy", "off today": "off today", finished: "off today", done: "off today",
  status: "ask", "?": "ask",
};
async function availability(kit: WhatsAppKit, m: MessageEvent, driver: { id: string; name: string }) {
  const word = (m.text ?? "").trim().toLowerCase().replace(/[.!]+$/, "");
  const want = AVAIL[word];
  if (!want) return false;
  const c = co(kit).company_id;
  kit.wa.markRead(m.id, true).catch(() => {});
  const { data: d } = await db.from("drivers").select("status, busy").eq("id", driver.id).eq("company_id", c).single();
  const now = d?.busy ? "busy" : d?.status;
  let reply: string;
  if (want === "ask") reply = `You're showing as *${now ?? "unknown"}*. Text ON when you're working, BUSY for a break and OFF when you finish.`;
  else if (now === want) reply = want === "available" ? "You're already showing as available. 👍" : `You're already showing as ${want}.`;
  else {
    await db.from("drivers").update({ status: want === "busy" ? "available" : want, busy: want === "busy" }).eq("id", driver.id).eq("company_id", c);
    await db.from("audit_log").insert({ company_id: c, action: "driver.status", details: { driver: driver.id, from: now, to: want, via: "whatsapp" } })
      .then(() => {}, () => {});
    reply = want === "available"
      ? `Thanks ${driver.name.split(" ")[0]}, you're now *available* for jobs.${d?.status === "on a job" ? " (You were marked as on a job; tell the office if that's still running.)" : ""}`
      : want === "busy" ? `Thanks ${driver.name.split(" ")[0]}, you're now *busy*. No job offers until you text ON.`
      : `Thanks ${driver.name.split(" ")[0]}, you're now *off today*. You won't be offered jobs until you text ON.`;
  }
  const r = await kit.wa.text(m.from, reply);
  await log(c, "out", m.from, "driver.status", want === "ask" ? "status" : want, r.messageId);
  return true;
}

async function offerReply(kit: WhatsAppKit, m: MessageEvent, offerId: string, yes: boolean) {
  const c = co(kit).company_id;
  if (!/^[0-9a-f-]{36}$/.test(offerId)) return;
  if (!yes) {
    const { data } = await db.rpc("decline_offer_as_server", { p_company: c, p_offer: offerId, p_phone: m.from });
    if (data === "declined") await kit.wa.text(m.from, "No problem, thanks for letting us know.");
    return;
  }
  const { data, error } = await db.rpc("accept_offer_as_server", { p_company: c, p_offer: offerId, p_phone: m.from });
  if (error) throw error;
  const r = (data as { result: string }[])[0]?.result;
  if (r === "not_yours") return;
  if (r === "gone") {
    await kit.wa.text(m.from, "Sorry, that job has already gone to another driver. Thanks for being quick, we'll send you the next one.");
    return;
  }
  if (r === "interested") {   // the office decides who gets it (migration 024)
    const sent = await kit.wa.text(m.from, "Thanks, you're down for it. The office will confirm who gets the job, and we'll message you if it's yours.");
    await log(c, "out", m.from, "offer.interested", offerId, sent.messageId);
    return;
  }
  const { data: offer } = await db.from("offers").select("token").eq("id", offerId).eq("company_id", c).single();
  const { data: job } = await db.rpc("driver_job", { p_token: offer!.token });
  if (!job) return;
  const lines = [
    `✅ *Job ${job.ref}${job.cabs > 1 ? `, cab ${job.cab} of ${job.cabs}` : ""} is yours.*`,
    ``, `🕒 ${when(job.pickup_at)}`, `📍 Pick up: ${job.pickup}`, ...stopLines(job.vias), `🏁 Drop off: ${job.dropoff}`,
    `👤 ${job.passenger}${job.label ? ` (${job.label})` : ""}, ${job.pax} passenger${job.pax === 1 ? "" : "s"}, ${job.bags} bag${job.bags === 1 ? "" : "s"}`,
    job.flight ? `✈️ ${job.flight}` : "", job.notes ? `📝 ${job.notes}` : "", `💷 Your pay: ${money(job.pay_pence)}`,
  ].filter((l) => l !== "");
  const res = SITE
    ? await kit.wa.ctaUrl(m.from, lines.join("\n"), "Open job", `${SITE}/driver.html?t=${offer!.token}`)
    : await kit.wa.text(m.from, lines.join("\n"));
  await log(c, "out", m.from, "offer.confirmed", job.ref, res.messageId);
  const cab = (data as { cab_id: string }[])[0]?.cab_id;
  if (r === "accepted" && cab) await tellCustomer(db, c, cab, "allocated");
}

async function quoteReply(kit: WhatsAppKit, m: MessageEvent, enquiryId: string, yes: boolean) {
  const c = co(kit).company_id;
  if (!/^[0-9a-f-]{36}$/.test(enquiryId)) return;
  const { data: e } = await db.from("enquiries").select("*")
    .eq("id", enquiryId).eq("company_id", c).maybeSingle();
  if (!e || e.contact_phone !== m.from) return;                 // only the person the quote was sent to
  if (e.status !== "quoted") {
    await kit.wa.text(m.from, e.status === "accepted" ? `You're already booked (${e.ref}). See you then!` : "This quote is no longer open. Please message us for a new one.");
    return;
  }
  if (!yes) {
    await db.from("enquiries").update({ status: "declined", answered_at: new Date().toISOString() }).eq("id", e.id).eq("company_id", c);
    await kit.wa.text(m.from, "Thanks for letting us know. Message us any time if you need a cab.");
    // drivers the office had picked for it (driver app) are told it's off
    const { data: off } = await db.from("enquiry_bids").select("driver_id").eq("company_id", c).eq("enquiry_id", e.id).eq("outcome", "off");
    for (const b of off ?? []) {
      await pushDriver(db, c, b.driver_id, { title: "That job isn't going ahead", body: `${when(e.pickup_at)}: the customer said no. Thanks for pricing it.`, tag: `bidoff-${e.id}` }).catch(() => 0);
    }
    return;
  }
  const { data: bookingId, error } = await db.rpc("book_enquiry_as_server", { p_company: c, p_enquiry: e.id });
  if (error) throw error;
  const { data: b } = await db.from("bookings").select("ref").eq("id", bookingId).eq("company_id", c).single();
  const r = await kit.wa.text(m.from, `Booked ✅ ${b?.ref}\n${when(e.pickup_at)}\n${routeLine(e)}\n${money(e.quote_pence ?? 0)}\n\nWe'll send your driver's details before pickup.`);
  await log(c, "out", m.from, "quote.booked", b?.ref ?? "", r.messageId);
  // drivers who priced it and were picked now have the cabs (set by the database): buzz them and tell the customer who's coming
  const { data: cabs } = await db.from("booking_cabs").select("id,driver_id").eq("company_id", c).eq("booking_id", bookingId).eq("status", "allocated");
  for (const cab of cabs ?? []) {
    if (cab.driver_id) await pushDriver(db, c, cab.driver_id, { title: `It's booked: the job is yours (${b?.ref ?? ""})`, body: `${when(e.pickup_at)}\n${e.pickup}`, tag: `job-${cab.id}`, urgent: true }).catch(() => 0);
    await tellCustomer(db, c, cab.id, "allocated").catch(() => {});
  }
  await offerCustomerBooking(db, c, bookingId);
}

async function onStatus(s: StatusEvent, kit: WhatsAppKit) {
  const c = co(kit).company_id;
  await log(c, "status", s.recipient, s.status, s.error ? `${s.error.code} ${s.error.title ?? ""}` : "", s.id, s.status);
  if (s.status === "failed") {
    const why = `${s.error?.code ?? ""} ${s.error?.title ?? "not delivered"}`.trim();
    // A driver with the app still has the offer there, so it stays open for them; only the note changes.
    const { data: os } = await db.from("offers").select("id,driver_id").eq("company_id", c).eq("wa_message_id", s.id).in("status", ["sending", "sent"]);
    for (const o of os ?? []) {
      const { count } = await db.from("driver_app_keys").select("driver_id", { count: "exact", head: true }).eq("company_id", c).eq("driver_id", o.driver_id);
      await db.from("offers").update(count ? { error: `WhatsApp: ${why}. Sent to the app.` } : { status: "failed", error: why })
        .eq("id", o.id).eq("company_id", c).in("status", ["sending", "sent"]);
    }
  }
}

Deno.serve((req) => router.handle(req));
