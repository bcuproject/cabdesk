// TaxiDesk WhatsApp desktop backup (migration 026). The office PC app (desktop/) signs in with the key the owner
// made in Settings. Every request is a POST {k, action, ...}; the key decides the company and nothing else in the
// request can. Deploy with --no-verify-jwt.
//   hello {number, ready}          → the PC checks in; says whether WhatsApp Web is signed in
//   pull {number, ready}           → checks in too (every 15 seconds), and gets up to 10 messages to send, each handed out once
//   result {id, state, provider_id, error}   → what happened to one of them (sent, unknown or failed)
//   contacts                       → the firm's customers and clients with a phone, [{phone, name}], for the PC to save as
//                                    WhatsApp contacts (it remembers which it has saved)
//   call_start {call_id, from, name}   → a customer is calling the backup number and the office hasn't picked up: whether
//                                    the AI should answer (settings.pc_calls), and if so its greeting as speech (base64 MP3)
//   call_turn {call_id, from, audio | text, turn, misses, stream?}   → one thing the caller said: a 16 kHz WAV (base64), or the
//                                    words when the PC streams the call to Fish's live transcription itself. The AI's
//                                    answer as words and speech, and hangup: true once the booking is made (or it gives up).
//                                    With stream: true (TaxiDesk 1.0.8+) the reply is one JSON line, then the speech as raw
//                                    16 kHz PCM as Fish makes it, so the PC starts playing straight away.
//   call_end {call_id, seconds}    → the call is over
//   call_seen {call_id, from, why}  → a call the PC saw but didn't answer, and why (written in the WhatsApp log)
//   incoming {messages: [{id, from, name, text, kind, image?, quoted?}]}   (quoted: the id of our message they swiped to reply to)   → new one-to-one messages the PC received
//                                    (kind text, audio or image; image is a base64 JPEG, audio the voice note itself
//                                    (base64, with its mime type), each sent one per request)
//
// Incoming messages get the same handling as the Meta line, using words instead of buttons:
//   drivers: ON / BUSY / OFF / STATUS, and YES / NO to their latest open job offer
//   customers: YES / NO to a quote; anything else goes to the message reader, or gets the booking-form link (at most every 12 h)
// A YES / NO only answers a quote or job offer when it replies to that message: swiped to it, or it's the last thing we
// sent them. Otherwise it's part of the conversation (e.g. "yes" to the reader's question), so the reader gets it.
// Replies go back out through the same PC.
import { cleanHeard } from "../_shared/call_noise.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { tellCustomer } from "../_shared/notify.ts";
import { offerCustomerBooking } from "../_shared/offers.ts";
import { routeLine, stopLines } from "../_shared/route.ts";
import { canReadMessages, readCustomerCard, readCustomerMessage } from "../_shared/reader.ts";
import { callacabUrl, callacabWords } from "../_shared/callacab.ts";
import { aiIsOff } from "../_shared/office_chat.ts";
import { decodeBase64 } from "jsr:@std/encoding@1/base64";
import { canTranscribe, MAX_VOICE_BYTES, transcribe, voiceLine } from "../_shared/voice.ts";
import { callSettings, canSpeak, DETAILS, fallback, FILLERS, pick, shuffle, FINISHED, firstName, greet, isTestNumber, liveToken, MAX_CALL_S, speak, speakable, speakStream } from "../_shared/phone_call.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const SITE = env("SITE_URL").replace(/\/$/, "");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const UUID = /^[0-9a-f-]{36}$/, PHONE = /^\d{8,15}$/;
const MAX_IMAGE = 4_000_000;   // base64 characters (about 3 MB); the PC shrinks photos well under this
class Bad extends Error {}

interface Firm { company_id: string; name: string; slug: string }

const money = (p: number) => `£${(p / 100).toFixed(p % 100 ? 2 : 0)}`;
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

async function say(f: Firm, to: string, body: string, kind: string, note = body) {
  const { data, error } = await admin.from("wa_outbox").insert({ company_id: f.company_id, wa_id: to, body: body.slice(0, 4000), kind }).select("id").single();
  if (error) throw error;
  await admin.from("wa_log").insert({ company_id: f.company_id, direction: "out", wa_id: to, kind, body: `${note} (desktop backup)`.slice(0, 2000), wa_message_id: `bk:${data.id}` });
}

async function hello(f: Firm, p: Record<string, unknown>) {
  const number = typeof p.number === "string" && PHONE.test(p.number) ? p.number : null;
  await admin.from("wa_relays").update({ last_seen_at: new Date().toISOString(), ready: p.ready === true, ...(number ? { number } : {}) })
    .eq("company_id", f.company_id);
  return { company: f.name };
}

async function pull(f: Firm, p: Record<string, unknown>) {
  await hello(f, p);
  const calls = await callsFor(f);
  if (p.ready !== true) return { messages: [], calls };
  const { data, error } = await admin.rpc("wa_outbox_take", { p_company: f.company_id, p_limit: 10 });
  if (error) throw error;
  return { messages: ((data ?? []) as { id: string; wa_id: string; body: string }[]).map((m) => ({ id: m.id, to: m.wa_id, body: m.body })), calls };
}

// Customers (saved on the Customers page) and clients (their contact on the client's page), each phone once.
async function contacts(f: Firm) {
  const c = f.company_id, out = new Map<string, string>();
  const tidy = (n: unknown) => String(n ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  const [{ data: sc, error: e1 }, { data: ap, error: e2 }] = await Promise.all([
    admin.from("saved_customers").select("name,phone").eq("company_id", c).eq("active", true).not("phone", "is", null).limit(3000),
    admin.from("account_private").select("account_id,contact_name,contact_phone").eq("company_id", c).not("contact_phone", "is", null).limit(3000),
  ]);
  if (e1 || e2) throw e1 ?? e2;
  const ids = (ap ?? []).map((a) => a.account_id as string);
  const { data: ac } = ids.length ? await admin.from("accounts").select("id,alias").eq("company_id", c).in("id", ids) : { data: [] };
  const alias = new Map(((ac ?? []) as { id: string; alias: string }[]).map((a) => [a.id, a.alias]));
  for (const a of (ap ?? []) as { account_id: string; contact_name: string | null; contact_phone: string }[]) {
    const al = alias.get(a.account_id);
    const name = tidy(a.contact_name && al ? `${a.contact_name} (${al})` : a.contact_name || al);
    if (PHONE.test(a.contact_phone) && name) out.set(a.contact_phone, name);
  }
  for (const x of (sc ?? []) as { name: string; phone: string }[]) if (PHONE.test(x.phone) && tidy(x.name)) out.set(x.phone, tidy(x.name));
  return { contacts: [...out].map(([phone, name]) => ({ phone, name })) };
}

async function result(f: Firm, p: Record<string, unknown>) {
  const id = String(p.id ?? ""), state = String(p.state ?? "");
  if (!UUID.test(id) || !["sent", "unknown", "failed"].includes(state)) throw new Bad("bad result");
  const error = p.error ? String(p.error).slice(0, 300) : null;
  const { data: m } = await admin.from("wa_outbox").update({ status: state, error, provider_id: p.provider_id ? String(p.provider_id).slice(0, 200) : null,
    sent_at: state === "sent" ? new Date().toISOString() : null }).eq("id", id).eq("company_id", f.company_id).eq("status", "sending")
    .select("kind,wa_id").maybeSingle();
  if (!m) return { ok: false };
  if (m.kind === "group") return { ok: true };   // a post in the drivers' group (114): shown on the job, not in anyone's chat
  await admin.from("wa_log").insert({ company_id: f.company_id, direction: "status", wa_id: m.wa_id, kind: state, body: error ?? "", wa_message_id: `bk:${id}`, status: state });
  if (state === "failed" && m.kind === "offer") {
    // same as a failed Meta offer: drivers with the app still have it there
    const { data: os } = await admin.from("offers").select("id,driver_id").eq("company_id", f.company_id).eq("wa_message_id", `bk:${id}`).in("status", ["sending", "sent"]);
    for (const o of os ?? []) {
      const { count } = await admin.from("driver_app_keys").select("driver_id", { count: "exact", head: true }).eq("company_id", f.company_id).eq("driver_id", o.driver_id);
      await admin.from("offers").update(count ? { error: `Desktop backup: ${error ?? "not sent"}. Sent to the app.` } : { status: "failed", error: `Desktop backup: ${error ?? "not sent"}` })
        .eq("id", o.id).eq("company_id", f.company_id).in("status", ["sending", "sent"]);
    }
  }
  return { ok: true };
}

const AVAIL: Record<string, "available" | "busy" | "off today" | "ask"> = {
  on: "available", in: "available", available: "available", free: "available", clear: "available",
  off: "off today", dnd: "off today", out: "off today", busy: "busy", break: "busy", "off today": "off today", finished: "off today", done: "off today",
  status: "ask", "?": "ask",
};
const YES = new Set(["yes", "y", "yeah", "yep", "ok", "accept", "book", "book it", "👍"]);
const NO = new Set(["no", "n", "nope", "decline", "no thanks"]);

async function incoming(f: Firm, p: Record<string, unknown>) {
  const list = Array.isArray(p.messages) ? p.messages.slice(0, 20) : [];
  const done: string[] = [];
  for (const raw of list as Record<string, unknown>[]) {
    const id = String(raw.id ?? "").slice(0, 200), from = String(raw.from ?? ""), text = String(raw.text ?? "").slice(0, 4000);
    const quoted = typeof raw.quoted === "string" && /^[A-Za-z0-9]{6,80}$/.test(raw.quoted) ? raw.quoted : "";
    if (!id) continue;
    done.push(id);                         // acknowledged even if skipped, so the PC doesn't keep sending it
    if (!PHONE.test(from)) continue;
    const { count } = await admin.from("wa_log").select("id", { count: "exact", head: true }).eq("company_id", f.company_id).eq("wa_message_id", `bkin:${id}`);
    if (count) continue;                   // already had this one
    const kind = raw.kind === "audio" ? "audio" : raw.kind === "image" ? "image" : "text";
    // a photo (shrunk to a JPEG by the PC) is kept in the firm's own folder, like photos on the Meta line
    const image = kind === "image" && typeof raw.image === "string" && raw.image.length <= MAX_IMAGE && /^[A-Za-z0-9+/=]+$/.test(raw.image) ? raw.image : "";
    // a voice note (TaxiDesk 1.0.6 and later): kept like the Meta line's, and read out when the firm has the reader on
    const audioMime = typeof raw.mime === "string" && /^audio\/[a-z0-9.+-]+(;.*)?$/i.test(raw.mime) ? raw.mime.split(";")[0].toLowerCase() : "audio/ogg";
    const audio = kind === "audio" && typeof raw.audio === "string" && raw.audio.length * 0.75 <= MAX_VOICE_BYTES && /^[A-Za-z0-9+/=]+$/.test(raw.audio) ? raw.audio : "";
    let media: { media_path?: string; media_mime?: string } = {};
    if (audio) {
      const path = `${f.company_id}/in/bk_${id.replace(/[^A-Za-z0-9_.=-]/g, "_")}.${audioMime.includes("mpeg") ? "mp3" : audioMime.includes("mp4") ? "m4a" : "ogg"}`;
      const { error } = await admin.storage.from("wa-media").upload(path, decodeBase64(audio), { contentType: audioMime, upsert: true });
      if (!error) media = { media_path: path, media_mime: audioMime };
    }
    if (image) {
      const path = `${f.company_id}/in/bk_${id.replace(/[^A-Za-z0-9_.=-]/g, "_")}.jpg`;
      const { error } = await admin.storage.from("wa-media").upload(path, decodeBase64(image), { contentType: "image/jpeg", upsert: true });
      if (!error) media = { media_path: path, media_mime: "image/jpeg" };
    }
    const { data: row } = await admin.from("wa_log").insert({ company_id: f.company_id, direction: "in", wa_id: from, kind, wa_message_id: `bkin:${id}`, ...media,
      body: (kind === "audio" ? (audio ? "(voice note) (desktop backup)" : "(voice note: listen on the office PC)") : kind === "image" ? `${text || "(photo)"} (desktop backup)` : `${text} (desktop backup)`).slice(0, 2000) })
      .select("id").single();
    try {
      if (kind === "image") { if (image) await photo(f, from, image); }
      else if (kind === "audio") await handle(f, from, audio ? await heard(f, from, audio, audioMime, row?.id) : "", quoted);
      else await handle(f, from, text, quoted);
    } catch (e) { console.error(`[${f.slug}] backup message:`, e); }
  }
  return { ack: done };
}

/** The words in a voice note, when the firm reads messages and transcription is set up; also shown in the log. */
async function heard(f: Firm, from: string, audio: string, mime: string, logId?: string): Promise<string> {
  if (!canTranscribe()) { console.error(`[${f.slug}] voice note not read: the FISH_AUDIO_API_KEY secret isn't set for this project`); return ""; }
  const { data: co } = await admin.from("companies").select("settings").eq("id", f.company_id).single();
  if ((co?.settings as Record<string, unknown> | null)?.read_messages !== true) return "";
  const text = await transcribe(decodeBase64(audio), mime);
  if (text && logId) await admin.from("wa_log").update({ body: `${voiceLine(text)} (desktop backup)`.slice(0, 2000) }).eq("id", logId).eq("company_id", f.company_id);
  return text;
}

// A photo from a customer: the boarding card reader (reader.ts) puts the flight on their request or job.
async function photo(f: Firm, from: string, image: string) {
  const c = f.company_id, now = new Date().toISOString();
  const { data: chat } = await admin.from("chats").select("state").eq("company_id", c).eq("wa_id", from).maybeSingle();
  await admin.from("chats").upsert({ company_id: c, wa_id: from, state: { ...(chat?.state ?? {}), backup_in: now, call_held: "", call_check: null, map_asked: [], pax_asked: false }, updated_at: now }, { onConflict: "company_id,wa_id" });
  const { data: driver } = await admin.from("drivers").select("id").eq("company_id", c).eq("phone", from).maybeSingle();
  if (driver) return;                      // drivers' photos wait for the office (WhatsApp log)
  if (await aiIsOff(admin, c, from).catch(() => false)) return;   // the office switched the AI off for them
  const { data: co } = await admin.from("companies").select("settings").eq("id", c).single();
  await readCustomerCard(admin, { company_id: c, name: f.name, settings: co?.settings }, from, image, "image/jpeg", (body, kind) => say(f, from, body, kind));
}

interface Said { kind: string; body: string; wa_message_id: string | null }
/** The message of ours they are answering: the one they swiped to reply to, else the last one we sent them. */
async function answering(c: string, from: string, quoted: string): Promise<Said & { swiped: boolean } | null> {
  if (quoted) {
    const { data: ob } = await admin.from("wa_outbox").select("id").eq("company_id", c).eq("wa_id", from)
      .like("provider_id", `%\\_${quoted}`).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (ob) {
      const { data: l } = await admin.from("wa_log").select("kind,body,wa_message_id").eq("company_id", c).eq("wa_id", from)
        .eq("direction", "out").eq("wa_message_id", `bk:${ob.id}`).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (l) return { ...(l as Said), swiped: true };
    }
  }
  const { data: last } = await admin.from("wa_log").select("kind,body,wa_message_id").eq("company_id", c).eq("wa_id", from)
    .eq("direction", "out").order("created_at", { ascending: false }).limit(1).maybeSingle();
  return last ? { ...(last as Said), swiped: false } : null;
}
const refOf = (body: string) => (body.match(/^([A-Z]+\d+)\b/) ?? [])[1] ?? "";

async function handle(f: Firm, from: string, text: string, quoted = "") {
  const c = f.company_id, now = new Date().toISOString();
  // Remember they wrote to the backup number. last_inbound is left alone: that is the Meta line's 24-hour window.
  const { data: chat } = await admin.from("chats").select("state").eq("company_id", c).eq("wa_id", from).maybeSingle();
  const st = (chat?.state ?? {}) as Record<string, unknown>;
  await admin.from("chats").upsert({ company_id: c, wa_id: from, state: { ...st, backup_in: now }, updated_at: now }, { onConflict: "company_id,wa_id" });
  const word = text.trim().toLowerCase().replace(/[.!]+$/, "");

  const cabs = await callacabUrl(admin, c, from, text);   // CALLACAB: the link to ring a driver near them (077)
  if (cabs) return await say(f, from, `${callacabWords(f.name)}\n${cabs}`, "callacab", "callacab link");

  const { data: driver } = await admin.from("drivers").select("id,name,status,busy").eq("company_id", c).eq("phone", from).maybeSingle();
  if (driver) {
    const want = AVAIL[word];
    if (want) return await availability(f, from, driver, want);
    if (YES.has(word) || NO.has(word)) {
      const to = await answering(c, from, quoted);
      if (to?.kind === "offer") return await offerWord(f, from, driver, YES.has(word), to.wa_message_id);
    }
    // a driver can book a cab too (the reader only acts on bookings from a driver); anything else waits for the office
    const { data: co } = await admin.from("companies").select("settings").eq("id", c).single();
    await readCustomerMessage(admin, { company_id: c, name: f.name, settings: co?.settings }, from, text,
      (body, kind) => say(f, from, body, kind), undefined, { driver: true }).catch((e) => console.error(`[${f.slug}] reader:`, e));
    return;
  }
  const to = await answering(c, from, quoted);
  if ((YES.has(word) || NO.has(word)) && to?.kind === "quote" && refOf(to.body)) {
    const { data: e } = await admin.from("enquiries").select("*")
      .eq("company_id", c).eq("contact_phone", from).eq("ref", refOf(to.body)).eq("status", "quoted").maybeSingle();
    if (e) return await quoteWord(f, from, e, YES.has(word));
  }
  if (await aiIsOff(admin, c, from).catch(() => false)) return;   // the office switched the AI off for them
  // The message reader (reader.ts), when the firm has it on; replies go out through this same PC
  if (text.trim()) {
    const { data: co } = await admin.from("companies").select("settings").eq("id", c).single();
    const replyTo = to?.swiped ? to.body.replace(/ \(desktop backup\)$/, "") : "";
    const handled = await readCustomerMessage(admin, { company_id: c, name: f.name, settings: co?.settings }, from, text,
      (body, kind) => say(f, from, body, kind), undefined, { replyTo }).catch((e) => { console.error(`[${f.slug}] reader:`, e); return false; });
    if (handled) return;
  }
  if (st.backup_helped_at && Date.now() - Date.parse(String(st.backup_helped_at)) < 12 * 3600_000) return;
  await say(f, from, SITE
    ? `Thanks for messaging ${f.name}. To get a price, send us the trip details here and we'll come back to you with a quote:\n${SITE}/book.html?c=${f.slug}`
    : `Thanks for messaging ${f.name}. We'll get back to you shortly.`, "auto", "booking link");
  await admin.from("chats").update({ state: { ...st, backup_in: now, backup_helped_at: now } }).eq("company_id", c).eq("wa_id", from);
}

async function availability(f: Firm, from: string, d: { id: string; name: string; status: string; busy: boolean }, want: "available" | "busy" | "off today" | "ask") {
  const first = d.name.split(" ")[0], now = d.busy ? "busy" : d.status;
  let reply: string;
  if (want === "ask") reply = `You're showing as *${now}*. Text ON when you're working, BUSY for a break and OFF when you finish.`;
  else if (now === want) reply = want === "available" ? "You're already showing as available. 👍" : `You're already showing as ${want}.`;
  else {
    await admin.from("drivers").update({ status: want === "busy" ? "available" : want, busy: want === "busy" }).eq("id", d.id).eq("company_id", f.company_id);
    await admin.from("audit_log").insert({ company_id: f.company_id, action: "driver.status", details: { driver: d.id, from: now, to: want, via: "whatsapp backup" } }).then(() => {}, () => {});
    reply = want === "available" ? `Thanks ${first}, you're now *available* for jobs.`
      : want === "busy" ? `Thanks ${first}, you're now *busy*. No job offers until you text ON.` : `Thanks ${first}, you're now *off today*. You won't be offered jobs until you text ON.`;
  }
  await say(f, from, reply, "driver.status", want === "ask" ? "status" : want);
}

async function offerWord(f: Firm, from: string, d: { id: string }, yes: boolean, msgId: string | null = null) {
  const c = f.company_id;
  let q = admin.from("offers").select("id,token").eq("company_id", c).eq("driver_id", d.id).eq("status", "sent")
    .gt("expires_at", new Date().toISOString());
  if (msgId) q = q.eq("wa_message_id", msgId);           // the offer they're answering
  const { data: o } = await q.order("sent_at", { ascending: false }).limit(1).maybeSingle();
  if (!o) return await say(f, from, "You don't have a job offer open right now.", "offer.none");
  if (!yes) {
    const { data } = await admin.rpc("decline_offer_as_server", { p_company: c, p_offer: o.id, p_phone: from });
    if (data === "declined") await say(f, from, "No problem, thanks for letting us know.", "offer.declined");
    return;
  }
  const { data, error } = await admin.rpc("accept_offer_as_server", { p_company: c, p_offer: o.id, p_phone: from });
  if (error) throw error;
  const row = (data as { result: string; cab_id?: string }[])[0];
  if (!row || row.result === "not_yours") return;
  if (row.result === "gone") return await say(f, from, "Sorry, that job has already gone to another driver. Thanks for being quick, we'll send you the next one.", "offer.gone");
  if (row.result === "interested") return await say(f, from, "Thanks, you're down for it. The office will confirm who gets the job, and we'll message you if it's yours.", "offer.interested", o.id);
  const { data: job } = await admin.rpc("driver_job", { p_token: o.token });
  if (!job) return;
  const lines = [
    `✅ *Job ${job.ref}${job.cabs > 1 ? `, cab ${job.cab} of ${job.cabs}` : ""} is yours.*`, ``,
    `🕒 ${when(job.pickup_at)}`, `📍 Pick up: ${job.pickup}`, ...stopLines(job.vias), `🏁 Drop off: ${job.dropoff}`,
    `👤 ${job.passenger}${job.label ? ` (${job.label})` : ""}, ${job.pax} passenger${job.pax === 1 ? "" : "s"}, ${job.bags} bag${job.bags === 1 ? "" : "s"}`,
    job.flight ? `✈️ ${job.flight}` : "", job.notes ? `📝 ${job.notes}` : "", `💷 Your pay: ${money(job.pay_pence)}`,
    SITE ? `\nOpen job: ${SITE}/driver.html?t=${o.token}` : "",
  ].filter((l) => l !== "");
  await say(f, from, lines.join("\n"), "offer.confirmed", job.ref);
  if (row.result === "accepted" && row.cab_id) await tellCustomer(admin, c, row.cab_id, "allocated");
}

async function quoteWord(f: Firm, from: string, e: { id: string; ref: string; quote_pence: number | null; pickup_at: string; pickup: string; dropoff: string; vias?: string[] | null }, yes: boolean) {
  const c = f.company_id;
  if (!yes) {
    await admin.from("enquiries").update({ status: "declined", answered_at: new Date().toISOString() }).eq("id", e.id).eq("company_id", c).eq("status", "quoted");
    return await say(f, from, "Thanks for letting us know. Message us any time if you need a cab.", "quote.declined", e.ref);
  }
  const { data: bookingId, error } = await admin.rpc("book_enquiry_as_server", { p_company: c, p_enquiry: e.id });
  if (error) throw error;
  const { data: b } = await admin.from("bookings").select("ref").eq("id", bookingId).eq("company_id", c).single();
  await say(f, from, `Booked ✅ ${b?.ref}\n${when(e.pickup_at)}\n${routeLine(e)}\n${money(e.quote_pence ?? 0)}\n\nWe'll send your driver's details before pickup.`, "quote.booked", b?.ref ?? "");
  const { data: cabs } = await admin.from("booking_cabs").select("id").eq("company_id", c).eq("booking_id", bookingId).eq("status", "allocated");
  for (const cab of cabs ?? []) await tellCustomer(admin, c, cab.id, "allocated").catch(() => {});
  await offerCustomerBooking(admin, c, bookingId);
}

// ---------- AI phone calls on the office PC (phone_call.ts) ----------
const CALL_ID = /^[A-Za-z0-9_.:-]{4,120}$/;
const MAX_TURNS = 30;
const TRAILED = /(\.\.\.|…|-)\s*$/;
const TERMS = ["Heathrow", "Gatwick", "Stansted", "Luton", "London City Airport", "terminal", "Euston", "King's Cross", "Paddington", "Victoria", "St Pancras", "Waterloo", "Liverpool Street"];

/** The reply as words, then the speech streamed as Fish makes it (raw 16 kHz PCM), in one response. */
async function spoken(reply: Record<string, unknown>, text: string, voice: string) {
  const pcm = await speakStream(text, voice);
  const head = new TextEncoder().encode(JSON.stringify({ ...reply, text, streamed: !!pcm }) + "\n");
  const body = new ReadableStream<Uint8Array>({
    async start(c) {
      c.enqueue(head);
      if (pcm) {
        const rd = pcm.getReader();
        try { for (;;) { const { value, done } = await rd.read(); if (done) break; if (value?.byteLength) c.enqueue(value); } }
        catch (e) { console.error("speech stream:", e); }
      }
      c.close();
    },
  });
  return new Response(body, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
}

async function firmSettings(f: Firm) {
  const { data: co } = await admin.from("companies").select("settings").eq("id", f.company_id).single();
  return (co?.settings ?? {}) as Record<string, unknown>;
}
/** What the PC needs to know before a call comes in: answer or not, and how long the office gets to pick up first. */
async function callsFor(f: Firm) {
  const cs = callSettings(await firmSettings(f), f.name);
  return { on: cs.on && canSpeak() && canTranscribe() && canReadMessages(), ring_s: cs.ring_s, max_s: MAX_CALL_S };
}
const callLine = (dir: "in" | "out", text: string) => (dir === "in" ? `📞 Caller: "${text}"` : `📞 AI: ${text}`).slice(0, 2000);

/** Who's calling, to greet them by name: a saved customer first, then the name on their latest request, then their WhatsApp name. */
async function callerName(f: Firm, from: string, waName: string): Promise<string> {
  const phones = [from, `+${from}`, ...(from.startsWith("44") ? [`0${from.slice(2)}`] : [])];
  const [{ data: sc }, { data: enq }] = await Promise.all([
    admin.from("saved_customers").select("name").eq("company_id", f.company_id).eq("active", true).in("phone", phones).limit(1),
    admin.from("enquiries").select("contact_name").eq("company_id", f.company_id).in("contact_phone", phones).not("contact_name", "is", null)
      .order("created_at", { ascending: false }).limit(1),
  ]);
  return firstName([sc?.[0]?.name, enq?.[0]?.contact_name, waName]);
}

const CALLS_PER_HOUR = 20;   // per caller: stops a stuck redial running up Fish and Claude costs, well above real use

/** Street and place names from this caller's last requests and bookings (for the transcription to listen for). */
async function callerPlaces(f: Firm, from: string): Promise<string[]> {
  const { data } = await admin.from("enquiries").select("pickup,dropoff").eq("company_id", f.company_id).eq("contact_phone", from)
    .order("created_at", { ascending: false }).limit(15);
  const out = new Set<string>();
  for (const e of data ?? []) for (const a of [e.pickup, e.dropoff]) {
    const first = String(a ?? "").split(",")[0].replace(/^\s*\d+[a-z]?\s+/i, "").trim();   // "52A David Road, Coventry" -> "David Road"
    if (first.length >= 3 && first.length <= 32) out.add(first);
  }
  return [...out].slice(0, 30);
}

async function callStart(f: Firm, p: Record<string, unknown>) {
  const id = String(p.call_id ?? ""), from = String(p.from ?? "");
  if (!CALL_ID.test(id) || !PHONE.test(from)) throw new Bad("bad call");
  const st = await firmSettings(f), cs = callSettings(st, f.name);
  // the office can see in the WhatsApp log why a call wasn't answered
  const no = async (why: string) => {
    await admin.from("wa_log").insert({ company_id: f.company_id, direction: "in", wa_id: from, kind: "call", body: `📞 Not answered by the AI: ${why}.` }).then(() => {}, () => {});
    return { answer: false, why };
  };
  if (!cs.on) return await no("AI calls are off for this firm");
  if (!canSpeak() || !canTranscribe() || !canReadMessages()) return await no("AI calls aren't set up on the server (Fish Audio or Claude key missing)");
  if (await aiIsOff(admin, f.company_id, from).catch(() => false)) return await no("the office switched the AI off for this person");
  const { count } = await admin.from("wa_calls").select("id", { count: "exact", head: true }).eq("company_id", f.company_id).eq("wa_id", from)
    .gte("started_at", new Date(Date.now() - 3600_000).toISOString());
  if ((count ?? 0) >= CALLS_PER_HOUR && !isTestNumber(st, from)) return await no(`already ${CALLS_PER_HOUR} calls from this number in the last hour`);
  const greeting = greet(cs.greeting, await callerName(f, from, String(p.name ?? "")));
  const audio = await speak(greeting, cs.voice);
  if (!audio) return await no("Fish Audio didn't make the greeting");
  // the PC streams the caller to Fish itself when the key allows single-use tokens (1.0.8+ asks with live: true)
  // what it says while it thinks, a different one each time (the app picks; an older app plays the first all call)
  const lines = shuffle(FILLERS).slice(0, 4);
  const [fillers, asr_token] = await Promise.all([Promise.all(lines.map((l) => speak(l, cs.voice))), p.live === true ? liveToken() : Promise.resolve("")]);
  const filler = fillers.find(Boolean) ?? "";
  await admin.from("wa_calls").upsert({ company_id: f.company_id, call_id: `pc:${id}`, wa_id: from, caller_name: String(p.name ?? "").slice(0, 100) || null,
    direction: "in", outcome: "answered by the AI (office PC)", agent: "office PC" }, { onConflict: "company_id,call_id", ignoreDuplicates: true });
  const now = new Date().toISOString();
  const { data: chat } = await admin.from("chats").select("state").eq("company_id", f.company_id).eq("wa_id", from).maybeSingle();
  await admin.from("chats").upsert({ company_id: f.company_id, wa_id: from, state: { ...(chat?.state ?? {}), backup_in: now, call_held: "", call_check: null, map_asked: [], pax_asked: false, reader_draft: null, call_at: now }, updated_at: now }, { onConflict: "company_id,wa_id" });
  await admin.from("wa_log").insert({ company_id: f.company_id, direction: "out", wa_id: from, kind: "call", body: callLine("out", greeting) });
  // help the live transcription with words it will likely hear: the firm, big places, and this caller's own addresses
  const places = asr_token ? await callerPlaces(f, from) : [];
  return { answer: true, text: greeting, audio, filler, fillers: fillers.filter(Boolean), max_s: MAX_CALL_S, ...(asr_token ? { asr_token, terms: [f.name, ...TERMS, ...places] } : {}) };
}

async function callTurn(f: Firm, p: Record<string, unknown>) {
  const id = String(p.call_id ?? ""), from = String(p.from ?? ""), turn = Math.max(0, Math.min(99, Number(p.turn) || 0)), misses = Math.max(0, Math.min(99, Number(p.misses) || 0));
  if (!CALL_ID.test(id) || !PHONE.test(from)) throw new Bad("bad call");
  const { data: call } = await admin.from("wa_calls").select("id,ended_at").eq("company_id", f.company_id).eq("call_id", `pc:${id}`).eq("wa_id", from).maybeSingle();
  if (!call || call.ended_at) throw new Bad("no such call");
  const st = await firmSettings(f), cs = callSettings(st, f.name);
  const end = async (text: string) => {
    await admin.from("wa_log").insert({ company_id: f.company_id, direction: "out", wa_id: from, kind: "call", body: callLine("out", text) });
    return p.stream === true ? await spoken({ hangup: true }, text, cs.voice) : { text, audio: await speak(text, cs.voice), hangup: true };
  };
  if (!cs.on || turn >= MAX_TURNS) return await end("Sorry, I'll have to pass you to the office. Please send us a WhatsApp message with your trip and we'll come back to you. Goodbye.");
  const wav = typeof p.audio === "string" && p.audio.length * 0.75 <= MAX_VOICE_BYTES && /^[A-Za-z0-9+/=]+$/.test(p.audio) ? p.audio : "";
  const said0 = typeof p.text === "string" ? p.text.replace(/<\|[^|>]{0,40}\|>|\[[^\]]{0,40}\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 2000) : "";
  let heard = said0 || (wav ? await transcribe(decodeBase64(wav), "audio/wav") : "");
  // anything that isn't a real word (a sniff, a cough, "um", background noise) isn't an answer: say nothing and keep
  // listening; sounds mixed into what they said are dropped from it
  const raw = heard;
  heard = cleanHeard(heard);
  if (raw && !heard) return p.stream === true ? await spoken({ heard, hangup: false }, "", cs.voice) : { heard, text: "", audio: "", hangup: false };
  // the start of a sentence that trailed off ("Fort...", "Four..."): keep it, and join it to what they say next
  const { data: chat } = await admin.from("chats").select("state").eq("company_id", f.company_id).eq("wa_id", from).maybeSingle();
  const held = String((chat?.state as any)?.call_held ?? "");
  const keep = async (v: string) => { await admin.from("chats").update({ state: { ...((chat?.state as any) ?? {}), call_held: v } }).eq("company_id", f.company_id).eq("wa_id", from); };
  if (heard && TRAILED.test(heard) && heard.split(/\s+/).length <= 4 && !held) {
    await keep(heard.replace(/(\.\.\.|…|-)+$/, ""));
    return p.stream === true ? await spoken({ heard, hangup: false }, "", cs.voice) : { heard, text: "", audio: "", hangup: false };
  }
  if (held) { await keep(""); if (heard) heard = `${held} ${heard}`; }
  if (heard) await admin.from("wa_log").insert({ company_id: f.company_id, direction: "in", wa_id: from, kind: "call", body: callLine("in", heard) });
  const said: { text: string; kind: string; full: string }[] = [];
  const { data: driver } = await admin.from("drivers").select("id").eq("company_id", f.company_id).eq("phone", from).maybeSingle();
  if (heard) {
    await readCustomerMessage(admin, { company_id: f.company_id, name: f.name, settings: st }, from, heard,
      async (body, kind, aloud) => { said.push({ text: aloud || body, kind, full: body }); }, undefined, { call: true, driver: !!driver })
      .catch((e) => console.error(`[${f.slug}] call reader:`, e));
  }
  const done = said.some((s) => FINISHED.has(s.kind));
  // what they asked for, written down too (and the price, when the firm sends prices automatically, follows as usual)
  for (const s of said) if (FINISHED.has(s.kind)) await say(f, from, s.full, s.kind, s.kind).catch((e) => console.error(`[${f.slug}] call text:`, e));
  let text = speakable(said.map((s) => s.text).join("\n"));
  if (!text) text = fallback(heard, misses);
  const hangup = done || /goodbye\.$/i.test(text);
  if (done) text = `${text} ${said.some((s) => s.kind === "reader.limit") ? "" : `${pick(DETAILS)} `}${cs.signoff}`;
  await admin.from("wa_log").insert({ company_id: f.company_id, direction: "out", wa_id: from, kind: "call", body: callLine("out", text) });
  if (p.stream === true) return await spoken({ heard, hangup }, text, cs.voice);
  return { heard, text, audio: await speak(text, cs.voice), hangup };
}

// a call the PC saw but didn't answer (TaxiDesk 1.0.12+), so the office can see why in the WhatsApp log
async function callSeen(f: Firm, p: Record<string, unknown>) {
  const from = String(p.from ?? ""), why = String(p.why ?? "").replace(/[\r\n<>]/g, " ").slice(0, 120);
  if (!why) throw new Bad("bad call");
  await admin.from("wa_log").insert({ company_id: f.company_id, direction: "in", wa_id: PHONE.test(from) ? from : null, kind: "call",
    body: `📞 Not answered by the AI: ${why}.` });
  return { ok: true };
}

async function callEnd(f: Firm, p: Record<string, unknown>) {
  const id = String(p.call_id ?? "");
  if (!CALL_ID.test(id)) throw new Bad("bad call");
  const seconds = Math.max(0, Math.min(24 * 3600, Math.round(Number(p.seconds) || 0)));
  await admin.from("wa_calls").update({ ended_at: new Date().toISOString(), duration_s: seconds, end_status: String(p.why ?? "ended").slice(0, 60) })
    .eq("company_id", f.company_id).eq("call_id", `pc:${id}`).is("ended_at", null);
  return { ok: true };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const p = await req.json() as Record<string, unknown>;
    const { data } = await admin.rpc("wa_relay_by_key", { p_key: String(p.k ?? "") });
    const f = (data as Firm[] | null)?.[0];
    if (!f) return json({ error: "This key isn't connected to a company. Make a new one in TaxiDesk > Settings > WhatsApp desktop backup." }, 401);
    if (p.action === "hello") return json(await hello(f, p));
    if (p.action === "pull") return json(await pull(f, p));
    if (p.action === "result") return json(await result(f, p));
    if (p.action === "contacts") return json(await contacts(f));
    if (p.action === "incoming") return json(await incoming(f, p));
    if (p.action === "call_start") return json(await callStart(f, p));
    if (p.action === "call_turn") { const r = await callTurn(f, p); return r instanceof Response ? r : json(r); }
    if (p.action === "call_end") return json(await callEnd(f, p));
    if (p.action === "call_seen") return json(await callSeen(f, p));
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    if (e instanceof Bad) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Something went wrong" }, 500);
  }
});
