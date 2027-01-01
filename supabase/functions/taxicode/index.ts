// TaxiCode for drivers (no login): the sign-up form and each driver's own TaxiCode page (web/taxicode.html).
// The driver's page signs in with the private key in its link, sent in the body (never in the address).
//   POST {action: "register", details, invite?}   → {code, key}: a new TaxiCode (invite = link from the WhatsApp number)
//   POST {action: "me", key}                      → their details and the firms that have asked
//   POST {action: "save", key, details}           → update their details
//   POST {action: "answer", key, request, yes}    → Yes or No to one firm (Yes copies the details into that firm)
//   POST {action: "signin_start", code}            → emails the driver a 6-digit code for the driver app (064)
//   POST {action: "signin_pin", code, pin}         → {key}: this phone's own driver-app key
//   POST {action: "delete", key}                  → delete their TaxiCode (firms already added keep their copy)
//   POST {action: "photo", key, photo}            → a new photo of their badge (base64; private, migration 049)
//   POST {action: "welcome", key}                 → email them their code and links again (at most every 10 minutes)
// register also takes the badge photo (details.photo is not stored in the details) and sends the welcome email.
//   POST {action: "link_view" | "link_answer", request, token, yes?} → the Yes / No page from a request email (052)
//   POST {action: "resend", code} + admin login   → platform admin: email the driver their code and a new private link (052)
//   POST {action: "cab_view" | "cab_save" | "cab_rate" | "cab_book", s, device, ...} → the cab sticker page (web/cab.html,
//        migration 069): s is the sticker id (never the TaxiCode), device a random id kept on the passenger's phone.
//        Save the driver as a favourite (name, mobile), rate the ride, ask to book them again. No login.
//   POST {action: "cab_chat" | "cab_chat_write", s, device, details: {name, text}} → {name, msgs, seen}: private messages with that driver (106)
//   POST {action: "cab_chat_news", details: {drivers: [{s, d}]}} → {news: {s: how many}}: which drivers this phone wrote to have answered. d is its id there
//   POST {action: "register", ..., ref}           → ref: the invite id from another driver's invite link (071)
//   POST {action: "receipt_view", r} / {action: "invoice_view", i} → a receipt or monthly invoice by its random link (071)
// While TaxiDesk follows the TaxiCode server (088), everything a driver does here, and a firm's partner_ask, lookup, requests, cancel and
// changes, is passed on to it, and GET adds {moved: its address}. {changed: true} from it means: ask what changed.
//   GET                                           → {whatsapp, number, email, email_via, sender_verified, app}: what is set up
// A firm's own booking system, with the partner key its owner made in Settings > Connections (069), sent in the
// X-TaxiCode-Key header (never in the address):
//   POST {action: "partner_ask", code}            → {id, code, status, whatsapp, emailed}: asks the driver, as in the office
//   POST {action: "partner_lookup", code}         → {allowed, code, driver, said}: who a TaxiCode belongs to, before they say yes,
//                                                   only for a firm the platform has switched on (083)
//   POST {action: "partner_requests", days?}      → {requests}: this firm's requests; a Yes carries the driver's details
//   POST {action: "partner_cancel", request}      → {cancelled}
//   POST {action: "partner_location", code, lat, lng, on?} → {shared}: a driver's GPS from the firm's own app (on: false = OFF)
//   POST {action: "partner_state", code, state}  → {set}: the driver's status from the firm's own app (070):
//                                                   OW open for work, OJ on a job, BY busy, OF offline
//   POST {action: "partner_locations", minutes?}  → {drivers: [{code, phone, state, state_at, lat, lng, at}]}: every driver who
//                                                   said Yes to the firm, their status, and where they are (if seen lately)
//   POST {action: "partner_calls_ready"}          → {drivers: [{code, lat, lng, at, towards, towards_at}]}: who a passenger's call can ring now
//                                                  (081). towards: only jobs going there, {place, lat, lng, miles, until} or null; towards_at: when they last
//                                                  chose, or cleared it (086). Send towards: true to say you act on it: the app then offers it to drivers.
//                                                  Send trips: true to have drivers with a rank passenger on board as well: trip is {lat, lng, until}, roughly
//                                                  where and by when they finish, else null (087). They can be rung for one job after it.
//   POST {action: "partner_call_towards", code, towards, at} → {kept}: a driver chose or cleared (null) that on your own page; the latest choice wins
//   POST {action: "partner_call_ring", code, line, seconds, trip?} → {ringing}: rings that driver's app. trip: true to ring one with a trip. line is the secret id the
//                                                   app uses to talk to that system about this one call: never log it
//   POST {action: "partner_offers_ready"}         → {drivers: [{code, lat, lng, at, trip, towards, towards_at}], not_ready: [{code, why}]}: who can be offered
//                                                   a job now (089). A driver's Yes is enough; the switch for calls doesn't matter
//   POST {action: "partner_offer", code, line, seconds, given?, taken?, chosen?} → {sent, why?}: a job offer in that driver's app. line is a secret id for this one offer, as
//                                                   for a call: never log it. The same line again is a reminder. given: true for a job given without asking.
//                                                   taken: true for one they took from their inbox (098), so it reaches them while they're OFF too
//   POST {action: "partner_inbox", code, line}   → {kept}: the secret line that driver's app reads their job inbox on your system with (098). Never log it
//   POST {action: "partner_inbox_news", codes}   → {told}: a new job is in their inbox, to price or for whoever takes it first. Only drivers who can be offered a job now are
//                                                   alerted, and nothing about the job is in it. told: how many that is
//   POST {action: "partner_sticker", s}          → {code} or {code: null}: whose QR code a passenger scanned, if that driver works for the firm. So a passenger's favourites on
//                                                   your system are drivers whose code they really scanned
//   POST {action: "partner_driver_page", code}   → {s} or {s: null}: the sticker of one of the firm's own drivers, so a passenger who had them can open their page
//                                                   and write to them (106). Check first that the passenger did
//   POST {action: "partner_chat", code, device, name, line, text? | voice?: {mime, secs, audio}} → {sent}: a private message or voice note (base64) from a passenger on
//                                                   your WhatsApp to one of the firm's own drivers (107). device: 32 hex digits, always the same for that passenger.
//                                                   409 has words for the passenger. The driver's answers are sent to General Dispatcher with line: never log it
//   POST {action: "partner_job_ring", code, ref}  → {ringing, call} or {ringing: false, why}: a passenger rings the driver of their job in the app (093). Your
//                                                   system checks the job is theirs. call is a secret id: the passenger's page follows the call with it (public, jobcall)
//   POST {action: "partner_talk", px}            → {driver: {code, name, lat, lng, at} or null}: whose translator QR code a passenger has scanned, and where
//                                                   that cab is (104). Only while the code is on, for a driver who said Yes to you. Don't show the passenger the code or the place
//   POST {action: "partner_flight", flight, at, date} → {live}: how a flight stands, for a pickup at that time. date: the day it leaves or lands. null: no such
//                                                   flight that day. Kept for 15 minutes for each firm. 502: the flight service didn't answer
//   POST {action: "partner_ticket", image, mime} → {ticket}: the flights on a passenger's ticket, a picture or a PDF (base64, 5 MB at most).
//                                                   ticket.flights: all of them, in order, and the first one's details beside them. ticket.found false: none. It isn't kept. 409: it can't be read, in words for the passenger
//   POST {action: "partner_job_news", code, title, body} → {told}: an alert on the phone of one of the firm's own drivers, about a job they have on your system
//   POST {action: "partner_walkie", codes, after?} → {topic, drivers, clips, heard}: the walkie-talkie (084). codes: every driver on
//                                 its list; drivers: who can hear now; clips: what drivers said after that id; heard: how many played each message
//   POST {action: "partner_walkie_say", codes, said, mime, secs, audio} → {sent: [codes]}: a voice message (base64) to those drivers
import { createClient } from "npm:@supabase/supabase-js@2";
import { taxicodeNotify, taxicodeWa } from "../_shared/taxicode.ts";
import { appUrl, canEmail, emailVia, PhotoError, readPhoto, saveBadgePhoto, senderDomain, sendRequestEmail, sendSignInCode, sendWelcome } from "../_shared/taxicode_signup.ts";
import { sendingDomains } from "../_shared/mail.ts";
import { nudgeDriver } from "../_shared/callacab.ts";
import { canCheckFlights, flightStatus } from "../_shared/flights.ts";
import { readTicket, TicketError } from "../_shared/ticket.ts";
import { readClip } from "../_shared/walkie.ts";
import { pushTaxicode } from "../_shared/push.ts";
import { canCall } from "../_shared/radio.ts";
import { cabAsk, cabAskNew, cabAskView, cabBook, cabRate, cabSave, cabView, type FanThere, ToolError } from "../_shared/taxicode_tools.ts";
import { firmPlaceThere, following, followTaxiCode, later, passOn, stateThere, ThereError } from "../_shared/taxicode_server.ts";
import { alertsThere, fanThere, stickerThere } from "../_shared/taxicode_diary.ts";
import { chatNews, chatView, chatWhatsapp, chatWrite } from "../_shared/private_messages.ts";
import { invoicePublic, MoreError, receiptPublic, registerReferral } from "../_shared/taxicode_more.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "apikey, content-type, x-client-info, authorization, x-taxicode-key",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const KEY = /^[0-9a-f]{64}$/, UUID = /^[0-9a-f-]{36}$/;
const STICKER = /^[A-Z2-9]{8}$/;
const LINE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GONE = "This TaxiCode link isn't valid any more.";
const tidy = (e: { message: string }) => e.message.replace(/^.*?: /, "");
// m****@gmail.com: enough for the driver to know which inbox, not enough to learn someone's address from their code
const hideEmail = (e: string) => e.replace(/^(.)[^@]*@/, "$1****@");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    if (req.method === "GET") {
      // email_via: how emails go out; sender_verified: whether Resend has the sender's domain verified (null if not Resend).
      const there = await following(admin);
      if (there) return json({ moved: there.site, whatsapp: false, number: null, email: true, app: appUrl() || null });
      const via = emailVia();
      const verified = via === "resend" ? (await sendingDomains()).has(senderDomain()) : null;
      return json({ whatsapp: !!taxicodeWa(), number: env("TAXICODE_DISPLAY_NUMBER") || null, email: canEmail(), email_via: via,
        sender_verified: verified, app: appUrl() || null });
    }
    if (req.method !== "POST") return json({ error: "Not found" }, 404);
    const p = await req.json();
    const there = await following(admin);
    if (p?.changed === true) { if (there) later(followTaxiCode(admin)); return json({ ok: true }); }   // says nothing about who, and does nothing but look
    if (there) {
      const r = await passOn(p, req.headers.get("x-taxicode-key") ?? "");
      if (r) return json(r.body, r.status);
      if (p.action === "resend") return json({ error: "Drivers are on the TaxiCode server now. Use the TaxiCode team's panel." }, 400);
    }
    const d = p.details && typeof p.details === "object" && !Array.isArray(p.details) ? p.details : {};
    if (p.action === "register") {
      if (p.website) return json({ error: "Please try again." }, 400);       // hidden field: bots fill it in
      const invite = p.invite ? String(p.invite) : null;
      if (invite && !KEY.test(invite)) return json({ error: "This sign-up link isn't valid. Text TAXICODE again for a new one." }, 400);
      if (!String(d.email ?? "").trim()) return json({ error: "Please enter your email address: we email you your TaxiCode and the app link." }, 400);
      let photo;
      try { photo = readPhoto(p.photo); } catch (e) { return json({ error: (e as Error).message }, 400); }
      const { data, error } = await admin.rpc("taxicode_register", { p: d, p_invite: invite });
      if (error) return json({ error: tidy(error) }, 400);
      const r = data as { code: string; key: string };
      let photo_saved = true;
      try { await saveBadgePhoto(admin, r.code, photo); } catch (e) { console.error("badge photo:", e); photo_saved = false; }
      if (p.ref) await registerReferral(admin, r.code, p.ref).catch((e) => console.error("referral:", e));   // 071
      const emailed = await sendWelcome(admin, String(d.email).trim().toLowerCase(), String(d.name ?? ""), r.code, r.key);
      return json({ ...r, photo_saved, emailed });
    }
    if (typeof p.action === "string" && p.action.startsWith("partner_")) return await partner(req.headers.get("x-taxicode-key") ?? "", p, !!there);
    if (p.action === "link_view" || p.action === "link_answer") {   // the Yes / No page from a firm's request email (052)
      const id = String(p.request ?? ""), token = String(p.token ?? "");
      if (!UUID.test(id) || !KEY.test(token)) return json({ error: "This link isn't valid any more." }, 404);
      if (p.action === "link_view") {
        const { data } = await admin.rpc("taxicode_link_view", { p_request: id, p_token: token });
        return data ? json(data) : json({ error: "This link isn't valid any more." }, 404);
      }
      const { data, error } = await admin.rpc("taxicode_link_answer", { p_request: id, p_token: token, p_yes: p.yes === true });
      return error ? json({ error: tidy(error) }, 400) : json(data);
    }
    if (typeof p.action === "string" && p.action.startsWith("cab_")) {   // the cab sticker (069)
      const body = p.details && typeof p.details === "object" ? p.details : {};
      if (p.action === "cab_chat_news") return json(await chatNews(admin, body.drivers));   // private messages (106): {drivers: [{s, d}]} → {news}: who has answered
      // while TaxiCode is followed it keeps who saved the driver and what they asked for. Ratings, the photo and "talk to the driver" are here.
      const fan: FanThere = there ? async (action, details) => { const r = await fanThere(action, p.s, p.device, details); if (action !== "fan_view") later(alertsThere(admin)); return r as Awaited<ReturnType<NonNullable<FanThere>>>; } : null;
      if (there) await stickerThere(admin, p.s);
      if (p.action === "cab_ask") return json(await cabAskNew(admin, p.s, p.device, body, nudgeDriver));   // from the seat in the cab (105): {kind: "ride" | "talk", dropoff, lat, lng, at} → {id}
      if (p.action === "cab_ask_view") return json(await cabAskView(admin, p.s, p.device, body.id));       // → {status, seen, talk?}
      if (p.action === "cab_chat") return json(await chatView(admin, p.s, p.device));
      if (p.action === "cab_chat_write") return json(await chatWrite(admin, p.s, p.device, body, nudgeDriver));   // {name, text}
      if (p.action === "cab_view") return json(await cabView(admin, p.s, p.device, fan));
      if (p.action === "cab_save") return json(await cabSave(admin, p.s, p.device, body, fan));
      if (p.action === "cab_rate") return json(await cabRate(admin, p.s, p.device, body, fan));
      if (p.action === "cab_book") return json(await cabBook(admin, p.s, p.device, body, fan));
      if (p.action === "cab_receipt" || p.action === "cab_talk") return json(await cabAsk(admin, p.s, p.device, p.action === "cab_talk" ? "fan_talk" : "fan_receipt", body, fan));   // from WhatsApp
      if (p.action === "cab_there") return json(await cabAsk(admin, p.s, p.device, "fan_there", { id: body.id }, fan));   // "I'm here", or "I was there" after a no-show
      return json({ error: "Not found" }, 404);
    }
    if (p.action === "receipt_view") return json(await receiptPublic(admin, p.r));   // the passenger's receipt (071)
    if (p.action === "invoice_view") return json(await invoicePublic(admin, p.i));   // an account's monthly invoice (071)
    if (p.action === "signin_start") {                    // the driver app on a new phone (064): email a 6-digit code
      if (!canEmail()) return json({ error: "Signing in by email isn't set up yet. Open the link in your TaxiCode email instead." }, 503);
      const { data, error } = await admin.rpc("taxicode_pin_start", { p_code: String(p.code ?? "") });
      if (error) throw error;
      const r = data as { error?: string; code: string; pin: string; email: string; name: string };
      if (r.error) return json({ error: r.error }, 400);
      if (!await sendSignInCode(r.email, r.name, r.code, r.pin)) return json({ error: "The email didn't go. Please try again in a minute." }, 502);
      return json({ sent: true, to: hideEmail(r.email) });
    }
    if (p.action === "signin_pin") {                      // the 6 digits → this phone's own app key
      const { data, error } = await admin.rpc("taxicode_pin_finish", { p_code: String(p.code ?? ""), p_pin: String(p.pin ?? "") });
      if (error) throw error;
      const r = data as { error?: string; key?: string };
      return r.error ? json({ error: r.error }, 400) : json({ key: r.key });
    }
    if (p.action === "resend") {                          // platform admin only: a new private link, emailed (052)
      const user = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"),
        { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false } });
      if (!canEmail()) return json({ error: "Email isn't set up yet: add TAXICODE_FROM (and RESEND_API_KEY) in Supabase secrets." }, 503);
      const { data, error } = await user.rpc("admin_taxicode_rekey", { p_code: String(p.code ?? "") });
      if (error) return json({ error: tidy(error) }, 403);
      const t = data as { code: string; key: string; email: string | null; name: string };
      if (!t.email) return json({ error: "This driver has no email address." }, 400);
      return await sendWelcome(admin, t.email, t.name, t.code, t.key) ? json({ sent: true }) : json({ error: "The email didn't go. Please try again later." }, 502);
    }
    const key = String(p.key ?? "");
    if (!KEY.test(key)) return json({ error: GONE }, 404);
    if (p.action === "me") {
      const { data } = await admin.rpc("taxicode_me", { p_key: key });
      return data ? json(data) : json({ error: GONE }, 404);
    }
    if (p.action === "save") {
      const { data, error } = await admin.rpc("taxicode_save", { p_key: key, p: d });
      return error ? json({ error: tidy(error) }, 400) : json(data);
    }
    if (p.action === "answer") {
      const id = String(p.request ?? "");
      if (!UUID.test(id)) return json({ error: "Request not found" }, 404);
      const { error } = await admin.rpc("taxicode_answer", { p_key: key, p_request: id, p_yes: p.yes === true });
      if (error) return json({ error: tidy(error) }, 400);
      const { data } = await admin.rpc("taxicode_me", { p_key: key });
      return json(data);
    }
    if (p.action === "photo") {
      let photo;
      try { photo = readPhoto(p.photo); } catch (e) { return json({ error: (e as Error).message }, 400); }
      const { data: me } = await admin.rpc("taxicode_me", { p_key: key });
      if (!me) return json({ error: GONE }, 404);
      await saveBadgePhoto(admin, me.code, photo);
      const { data } = await admin.rpc("taxicode_me", { p_key: key });
      return json(data);
    }
    if (p.action === "welcome") {
      const { data: me } = await admin.rpc("taxicode_me", { p_key: key });
      if (!me) return json({ error: GONE }, 404);
      if (!me.email) return json({ error: "Add your email address first, then save." }, 400);
      if (me.welcome_sent_at && Date.now() - Date.parse(me.welcome_sent_at) < 10 * 60000) return json({ error: "We've just emailed you. Check your junk folder, or try again in 10 minutes." }, 429);
      if (!canEmail()) return json({ error: "Email isn't set up yet." }, 503);
      return await sendWelcome(admin, me.email, me.name, me.code, key) ? json({ sent: true }) : json({ error: "The email didn't go. Please try again later." }, 502);
    }
    if (p.action === "delete") {
      const { data: me } = await admin.rpc("taxicode_me", { p_key: key });
      const { data } = await admin.rpc("taxicode_delete", { p_key: key });
      if (data && me?.code) {                                            // their badge photos go with it
        const { data: files } = await admin.storage.from("taxicode-badges").list(me.code);
        if (files?.length) await admin.storage.from("taxicode-badges").remove(files.map((f) => `${me.code}/${f.name}`)).catch(() => {});
      }
      return data ? json({ deleted: true }) : json({ error: GONE }, 404);
    }
    return json({ error: "Not found" }, 404);
  } catch (e) {
    if (e instanceof ThereError) return json({ error: e.message }, e.status);
    if (e instanceof PhotoError || e instanceof ToolError || e instanceof MoreError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Something went wrong, please try again." }, 500);
  }
});

// A firm's own booking system (069). The key decides the firm; nothing in the body can change that.
async function partner(key: string, p: Record<string, unknown>, there: boolean): Promise<Response> {
  if (!KEY.test(key)) return json({ error: "This TaxiCode key isn't valid any more." }, 401);
  if (p.action === "partner_ask") {
    const { data, error } = await admin.rpc("taxicode_partner_ask", { p_key: key, p_code: String(p.code ?? "") });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    const r = data as { id?: string; error?: string };
    if (r.error || !r.id) return json({ error: r.error ?? "Couldn't send that." }, 400);
    // the driver is asked just as when the office types the code: WhatsApp (when live), email, and their TaxiCode page
    const wa = await taxicodeNotify(admin, r.id).catch((e) => { console.error("taxicode notify:", e); return { sent: false }; });
    const emailed = await sendRequestEmail(admin, r.id).catch((e) => { console.error("taxicode request email:", e); return false; });
    return json({ ...r, whatsapp: wa.sent, emailed });
  }
  if (p.action === "partner_lookup") {
    const { data, error } = await admin.rpc("taxicode_partner_lookup", { p_key: key, p_code: String(p.code ?? "") });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    const r = data as { error?: string };
    return r.error ? json({ error: r.error }, 400) : json(r);
  }
  if (p.action === "partner_requests") {
    const { data, error } = await admin.rpc("taxicode_partner_requests", { p_key: key, p_days: Number(p.days ?? 30) || 30 });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    return json({ requests: data ?? [] });
  }
  if (p.action === "partner_cancel") {
    const id = String(p.request ?? "");
    if (!UUID.test(id)) return json({ error: "Request not found" }, 404);
    const { data, error } = await admin.rpc("taxicode_partner_cancel", { p_key: key, p_request: id });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    return json({ cancelled: data === true });
  }
  if (p.action === "partner_location") {
    const { data, error } = await admin.rpc("taxicode_partner_location", { p_key: key, p_code: String(p.code ?? ""),
      p_lat: Number(p.lat), p_lng: Number(p.lng), p_on: p.on !== false });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    if (there && data === true) later(firmPlaceThere(key, p));
    return json({ shared: data === true });
  }
  if (p.action === "partner_state") {
    const { data, error } = await admin.rpc("taxicode_partner_state", { p_key: key, p_code: String(p.code ?? ""), p_state: String(p.state ?? "") });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    if (there && data === true) later(stateThere(admin, String(p.code ?? "").toUpperCase().replace(/[\s-]/g, "")));
    return json({ set: data === true });
  }
  if (p.action === "partner_locations") {
    const { data, error } = await admin.rpc("taxicode_partner_locations", { p_key: key, p_minutes: Number(p.minutes ?? 10) || 10 });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    return json({ drivers: data ?? [] });
  }
  if (p.action === "partner_calls_ready") {
    if (p.towards === true) await admin.rpc("taxicode_partner_acts_on_towards", { p_key: key });   // 086: they act on a driver's area, so the app may offer it
    const { data, error } = await admin.rpc("taxicode_partner_calls_ready", { p_key: key, p_trips: p.trips === true });   // 087: they know about rank trips
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    return json({ drivers: data ?? [] });
  }
  if (p.action === "partner_call_towards") {   // 086
    if (p.towards === undefined || !Number.isFinite(Date.parse(String(p.at ?? "")))) return json({ error: "Send code, towards (or null) and at." }, 400);
    const { data, error } = await admin.rpc("taxicode_partner_call_towards", { p_key: key, p_code: String(p.code ?? ""), p_towards: p.towards, p_at: p.at });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    return json({ kept: data === true });
  }
  if (p.action === "partner_call_ring") {
    const line = String(p.line ?? ""), secs = Math.round(Number(p.seconds ?? 20));
    if (!LINE.test(line) || !Number.isFinite(secs)) return json({ error: "Send code, line and seconds." }, 400);
    const { data, error } = await admin.rpc("taxicode_partner_call_ring", { p_key: key, p_code: String(p.code ?? ""), p_line: line,
      p_seconds: Math.max(5, Math.min(60, secs)), p_trip: p.trip === true, ...(p.back === true ? { p_back: true } : {}) });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    const r = data as { ringing: boolean; fresh?: boolean; topic?: string; code?: string; secs?: number };
    if (r.ringing && r.fresh) {   // tell the app to look, and buzz the phone. Neither carries the line or anything about the call.
      const told = Promise.all([nudgeDriver(r.topic), pushTaxicode(admin, r.code!, { title: p.back === true ? "📞 Existing customer calling back" : "📞 A passenger is calling you", body: "Tap to answer in TaxiDesk.",
        tag: "ring", urgent: true, ttl: r.secs }).catch((e) => console.error("ring push", e?.message))]);
      (globalThis as any).EdgeRuntime?.waitUntil?.(told);
      await Promise.race([told, new Promise((ok) => setTimeout(ok, 1500))]);   // the other system waits at most 3 seconds
    }
    return json({ ringing: r.ringing === true });
  }
  if (p.action === "partner_job_ring") {   // 093
    if (!canCall()) return json({ ringing: false, why: "not_set_up" });
    const { data, error } = await admin.rpc("taxicode_partner_job_ring", { p_key: key, p_code: String(p.code ?? ""), p_ref: String(p.ref ?? "") });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    const r = data as { ringing: boolean; why?: string; call?: string; topic?: string; code?: string };
    if (!r.ringing) return json({ ringing: false, why: r.why });
    const told = Promise.all([nudgeDriver(r.topic), pushTaxicode(admin, r.code!, { title: "📞 Your passenger is calling", body: "Tap to answer in TaxiDesk.",
      tag: "ring", urgent: true, ttl: 40 }).catch((e) => console.error("ring push", e?.message))]);
    (globalThis as any).EdgeRuntime?.waitUntil?.(told);
    await Promise.race([told, new Promise((ok) => setTimeout(ok, 1500))]);
    return json({ ringing: true, call: r.call });
  }
  if (p.action === "partner_talk") {   // 104
    const { data, error } = await admin.rpc("taxicode_partner_talk", { p_key: key, p_px: String(p.px ?? "") });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    return json(data);
  }
  if (p.action === "partner_offers_ready") {   // 089
    const { data, error } = await admin.rpc("taxicode_partner_offers_ready", { p_key: key });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    return json(data);
  }
  if (p.action === "partner_offer") {
    const line = String(p.line ?? ""), secs = Math.round(Number(p.seconds ?? 30));
    if (!LINE.test(line) || !Number.isFinite(secs)) return json({ error: "Send code, line and seconds." }, 400);
    const { data, error } = await admin.rpc("taxicode_partner_offer", { p_key: key, p_code: String(p.code ?? ""), p_line: line,
      p_seconds: Math.max(5, Math.min(1800, secs)), p_given: p.given === true, ...(p.taken === true ? { p_taken: true } : {}) });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    const r = data as { sent: boolean; why?: string; alert?: boolean; topic?: string; code?: string; secs?: number };
    if (r.sent && r.alert && p.taken === true && p.chosen !== true) await nudgeDriver(r.topic);   // they're looking at the app: no alert
    else if (r.sent && r.alert && (r.secs ?? 0) >= Math.min(10, secs)) {   // tell the app to look, and buzz the phone (not for a reminder with seconds left). Neither carries the line or anything about the job.
      const told = Promise.all([nudgeDriver(r.topic), pushTaxicode(admin, r.code!, { title: p.chosen === true ? "Your price was chosen" : p.given === true ? "You've got a job" : "New job offer", body: "Tap to see it in TaxiDesk.",
        tag: "dispatch", urgent: true, ttl: r.secs, offer: p.given !== true, job: p.given === true && p.taken !== true }).catch((e) => console.error("offer push", e?.message))]);
      (globalThis as any).EdgeRuntime?.waitUntil?.(told);
      await Promise.race([told, new Promise((ok) => setTimeout(ok, 1500))]);
    }
    return json(r.sent ? { sent: true } : { sent: false, why: r.why });
  }
  if (p.action === "partner_inbox") {   // 098
    const line = String(p.line ?? "");
    if (!LINE.test(line)) return json({ error: "Send code and line." }, 400);
    const { data, error } = await admin.rpc("taxicode_partner_inbox", { p_key: key, p_code: String(p.code ?? ""), p_line: line });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    return json({ kept: data === true });
  }
  if (p.action === "partner_sticker") {   // whose QR code is it? Only for one of the firm's own drivers
    if (there) await stickerThere(admin, p.s);
    const { data, error } = await admin.rpc("taxicode_partner_locations", { p_key: key });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    const s = String(p.s ?? "").toUpperCase(), found = STICKER.test(s) ? await admin.from("taxicodes").select("code").eq("sticker", s).maybeSingle() : { data: null, error: null };
    if (found.error) throw found.error;
    const code = found.data?.code ?? null;
    return json({ code: code && (data ?? []).some((d: any) => d.code === code) ? code : null });
  }
  if (p.action === "partner_driver_page") {   // 106: the other way round, only for one of the firm's own drivers too
    const { data, error } = await admin.rpc("taxicode_partner_locations", { p_key: key });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    const code = String(p.code ?? ""); if (!(data ?? []).some((d: any) => d.code === code)) return json({ s: null });
    const found = await admin.from("taxicodes").select("sticker").eq("code", code).maybeSingle();
    if (found.error) throw found.error;
    return json({ s: found.data?.sticker ?? null });
  }
  if (p.action === "partner_chat") {   // 107: a passenger on the partner's WhatsApp, to one of the firm's own drivers
    const { data, error } = await admin.rpc("taxicode_partner_locations", { p_key: key });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    if (!(data ?? []).some((d: any) => d.code === p.code)) return json({ error: "This driver isn't taking messages at the moment." }, 409);
    try { return json(await chatWhatsapp(admin, p, nudgeDriver)); } catch (e) { if (e instanceof ToolError) return json({ error: e.message }, 409); throw e; }
  }
  if (p.action === "partner_inbox_news") {
    const { data, error } = await admin.rpc("taxicode_partner_offers_ready", { p_key: key });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    const asked = new Set(Array.isArray(p.codes) ? p.codes.slice(0, 1000).map(String) : []);
    const codes = ((data as any)?.drivers ?? []).map((d: any) => String(d.code)).filter((c: string) => asked.has(c));
    const told = Promise.all(codes.map((c: string) => pushTaxicode(admin, c, { title: "New job", body: "It's in your inbox. Tap to see it in TaxiDesk.",
      tag: "inbox", urgent: true, ttl: 80 }).catch((e) => console.error("inbox push", e?.message))));
    (globalThis as any).EdgeRuntime?.waitUntil?.(told);
    await Promise.race([told, new Promise((ok) => setTimeout(ok, 1500))]);
    return json({ told: codes.length });
  }
  if (p.action === "partner_flight" || p.action === "partner_ticket") {   // General Dispatcher's 270 and 273
    const { error } = await admin.rpc("taxicode_partner_locations", { p_key: key });   // refuses a key that has ended, or a firm that's blocked
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const firm = await admin.from("taxicode_partners").select("company_id").eq("key_hash", hash).single();
    if (firm.error) throw firm.error;
    if (p.action === "partner_ticket") {
      try { return json({ ticket: await readTicket(admin, firm.data.company_id, p, { via: "partner" }) }); }
      catch (e) { if (e instanceof TicketError) return json({ error: e.message }, 409); throw e; }
    }
    if (!canCheckFlights()) return json({ error: "Live flight status isn't switched on." }, 502);
    try {
      const r = await flightStatus(admin, firm.data.company_id, String(p.flight ?? ""), String(p.at ?? ""), String(p.date ?? ""));
      return json({ live: r.ok ? (r as { live?: unknown }).live ?? null : null });
    } catch (e) { console.error("partner flight:", (e as Error).message); return json({ error: "The flight service didn't answer." }, 502); }
  }
  if (p.action === "partner_job_news") {
    const title = String(p.title ?? "").trim().slice(0, 100), body = String(p.body ?? "").trim().slice(0, 300);
    if (!title) return json({ error: "Send code, title and body." }, 400);
    const { data, error } = await admin.rpc("taxicode_partner_locations", { p_key: key });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    if (!(data ?? []).some((d: any) => d.code === p.code)) return json({ told: 0 });
    return json({ told: await pushTaxicode(admin, String(p.code), { title, body, tag: `job-news-${title.split(":")[0].slice(0, 20)}`, urgent: true, ttl: 1800 }).catch((e) => { console.error("job news push", e?.message); return 0; }) });
  }
  if (p.action === "partner_walkie" || p.action === "partner_walkie_say") {   // 084
    const codes = Array.isArray(p.codes) ? p.codes.slice(0, 1000).map(String) : [], clip = p.action === "partner_walkie_say" ? readClip(p) : null;
    if (p.action === "partner_walkie_say" && !clip) return json({ error: "That message couldn't be sent. Try a shorter one." }, 400);
    const { data, error } = clip ? await admin.rpc("taxicode_partner_walkie_say", { p_key: key, p_codes: codes, ...clip })
      : await admin.rpc("taxicode_partner_walkie", { p_key: key, p_codes: codes, p_after: Number.isSafeInteger(p.after) ? p.after : null });
    if (error) return json({ error: tidy(error) }, /key isn't valid/.test(error.message) ? 401 : 400);
    if (!clip) return json(data);
    await Promise.all((data.topics as string[]).map(nudgeDriver));   // tells each app to fetch it. The sound isn't in the nudge.
    return json({ sent: data.sent });
  }
  return json({ error: "Not found" }, 404);
}
