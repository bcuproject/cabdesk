// TaxiDesk public endpoints (no login): a company's booking form and a driver's job page.
//   GET  ?c=<company-slug>       → company name for the booking form
//   POST {c, ...trip}            → new enquiry for that company (answers its ref and the code for its private page)
//   GET  ?k=<customer-link>      → a saved customer's own booking link: the firm, their first name and usual places
//   POST {k, ...trip}            → new enquiry from that link, with the saved customer's details (answers ref and page code)
//   POST {c, card, mime}         → read a boarding card picture (base64) and answer the flight details (the picture isn't kept)
//   POST {c|k, plan: {...}}      → for a trip to a London airport: the suggested pickup time for their flight (042)
//   GET  ?q=<page-code>          → the customer's own page for that one request: price, booking, driver updates
//   POST {q, answer: yes|no}     → the customer books or turns down the price on that page (as Book it on WhatsApp)
//   POST {q, demo_pay: true}     → DEMO payment "authorised" for that booked request (no money, no card details here)
//   GET  ?t=<offer-token>        → the job a driver has accepted
//   POST {t, step}               → the driver taps On my way, Arrived, Passenger on board, Done or No-show
//   POST {t, lat, lng}           → the driver's position while the job is live (for the office map)
//   POST {px, quick: {id, text, heard}} → a one-tap phrase from the passenger's phone (073), already translated there
//   POST {px, lang?, audio?, mime?, since?} → the passenger talking from their phone to the tablet in the cab (072,
//                                  web/talk.html): sets their language, translates what they said for the driver,
//                                  and answers the driver's replies since then
//   POST {cab, ring, lat?, lng?} → ring one of those drivers in their app (078): {call}, then
//   POST {cab, call, end?}       → how the call is going ({status, and a pass for the voice once answered}); end: hang up
//   POST {cab, lat?, lng?}       → callacab (077): the firm, and with a position its nearest free drivers who agreed to be rung
import { noShowCheck } from "../_shared/no_show.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { inWindow, WhatsAppClient } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import { tellCustomer } from "../_shared/notify.ts";
import { pushDriver } from "../_shared/push.ts";
import { nudgeDriver } from "../_shared/callacab.ts";
import { callVoice, translatePass } from "../_shared/call_translate.ts";
import { LiveError } from "../_shared/live_translate.ts";
import { callPass, canCall } from "../_shared/radio.ts";
import { offerCustomerBooking } from "../_shared/offers.ts";
import { routeLine } from "../_shared/route.ts";
import { canReadCards, CardError, readCard } from "../_shared/flights.ts";
import { noticeProblem, rules } from "../_shared/airport.ts";
import { planFor } from "../_shared/pickup_plan.ts";
import { emailEnquiry } from "../_shared/mail.ts";
import { canTranslate, MAX_TALK_BYTES, translateTalk } from "../_shared/translate.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "apikey, content-type, x-client-info, authorization",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Max-Age": "7200" };   // the browser asks permission once every 2 hours, not before every call
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const SLUG = /^[a-z0-9][a-z0-9-]{2,40}$/, UUID = /^[0-9a-f-]{36}$/;
const money = (p: number) => `£${(p / 100).toFixed(p % 100 ? 2 : 0)}`;
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const GONE = "This booking page isn't available any more. Please contact the cab company.";
const CAB_GONE = "This link has ended. Text CALLACAB to the cab company again for a new one.";
const LINK_GONE = "This booking link isn't working any more. Please contact the cab company.";

/** A customer on their callacab link rings a driver's app (078). The database decides who can be rung. */
const NO_RING: Record<string, string> = { off: "That driver isn't free any more. Try another one.", engaged: "That driver is on another call. Try again in a minute, or try another one.",
  many: "That's the most calls one link can make. Text CALLACAB again later, or ring the cab company." };
async function ringDriver(token: string, p: Record<string, unknown>) {
  if (p.call !== undefined) {
    if (!UUID.test(String(p.call))) return json({ error: "Call not found." }, 404);
    const { data: c, error } = await admin.rpc("callacab_call", { p_token: token, p_call: String(p.call), p_end: p.end === true });
    if (error) throw error;
    if (!c) return json({ error: "Call not found." }, 404);
    if (p.end === true || c.status === "missed") await nudgeDriver(c.topic);   // stops the ringing
    return json({ status: c.status, ...(c.status === "answered" && p.pass === true ? { voice: await callPass(String(p.call), "passenger") } : {}) });
  }
  if (!canCall()) return json({ error: "Calls in the app aren't set up yet. Ring the driver's number instead." }, 503);
  if (!UUID.test(String(p.ring))) return json({ error: NO_RING.off }, 400);
  const at = p.lat != null && p.lng != null && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));
  const { data: r, error } = await admin.rpc("callacab_ring", { p_token: token, p_driver: String(p.ring), p_lat: at ? Number(p.lat) : null, p_lng: at ? Number(p.lng) : null });
  if (error) throw error;
  if (r.no) return r.no === "gone" ? json({ error: CAB_GONE }, 404) : json({ error: NO_RING[r.no] }, 409);
  await Promise.all([nudgeDriver(r.topic), pushDriver(admin, r.company, r.driver, { title: "📞 A passenger is calling you",
    body: `${r.miles != null ? `${r.miles} miles away. ` : ""}Tap to answer in TaxiDesk.`, tag: "ring", urgent: true, ttl: 40 }).catch((e) => console.error("ring push", e?.message))]);
  return json({ call: r.call });
}

/** A passenger ringing the driver of their job from General Dispatcher's tracking page (093): how the call is going, their pass to talk, and hanging up.
 *  Their dispatcher started it (taxicode, partner_job_ring), or the driver did (driver, pax_ring), and the call's id is all that opens it. */
async function jobCall(p: Record<string, unknown>) {
  const id = String(p.jobcall);
  if (!UUID.test(id)) return json({ error: "Call not found." }, 404);
  if (p.translate !== undefined) {   // hear the driver in this language (111)
    try { const r = await translatePass(admin, id, String(p.translate)); return r ? json(r) : json({ error: "Call not found." }, 404); }
    catch (e) { if (e instanceof LiveError) return json({ error: e.message }, 409); throw e; }
  }
  if (p.do !== undefined) {   // the driver is ringing them (094): seen, answer or decline
    const { data: status, error } = await admin.rpc("job_call_reply", { p_call: id, p_do: String(p.do) });
    if (error) throw error;
    if (!status) return json({ error: "Call not found." }, 404);
    return json({ status, ...(p.do === "answer" && status === "answered" ? { voice: await callVoice(admin, id, "passenger") } : {}) });
  }
  const { data: c, error } = await admin.rpc("job_call", { p_call: id, p_end: p.end === true });
  if (error) throw error;
  if (!c) return json({ error: "Call not found." }, 404);
  if (p.end === true || c.status === "missed") await nudgeDriver(c.topic);   // stops the ringing
  // seen: the tracking page is ringing already, so Sweet Spot, which can ring them on WhatsApp instead, leaves it to the page
  const seen = p.seen === true && c.status === "ringing" ? { seen: !!(await admin.from("callacab_calls").select("seen_at").eq("id", id).maybeSingle()).data?.seen_at } : {};
  return json({ status: c.status, ...seen, ...(c.status === "answered" && p.pass === true ? { voice: await callVoice(admin, id, "passenger") } : {}) });
}

/** The passenger's phone (072): one link per tablet session, made by the driver app; at most 150 things said on it. */
const PX = /^[A-Za-z0-9_-]{20,64}$/, LANGC = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const QUICK = new Set(["stop", "wait", "left", "right", "straight", "slow", "card", "receipt", "toilet", "help", "to"]);   // to: where they're going, from General Dispatcher's passenger app
const PX_GONE = "The translator isn't on in this cab right now. Ask your driver to open the passenger screen.";
async function paxTalk(p: Record<string, unknown>) {
  const px = String(p.px ?? "");
  if (!PX.test(px)) return json({ error: PX_GONE }, 404);
  const { data: l } = await admin.from("pax_links").select("id,company_id,driver_id,drv_lang,pax_lang,msgs").eq("token", px)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (!l) return json({ error: PX_GONE }, 404);
  const c = l.company_id as string;
  let pax_lang = l.pax_lang as string | null;
  if (typeof p.lang === "string" && LANGC.test(p.lang) && p.lang !== pax_lang) {
    pax_lang = p.lang;
    await admin.from("pax_links").update({ pax_lang }).eq("id", l.id).eq("company_id", c);
  }
  let said = null;
  const q = p.quick as Record<string, unknown> | undefined;
  if (q && typeof q === "object") {
    const id = String(q.id ?? ""), text = String(q.text ?? "").trim().slice(0, 200), heard = String(q.heard ?? "").trim().slice(0, 200);
    if (!QUICK.has(id) || !text) return json({ error: "Not a phrase." }, 400);
    if (l.msgs >= 150) return json({ error: "That's the most this cab's translator can take for now." }, 429);
    await admin.from("pax_links").update({ msgs: l.msgs + 1 }).eq("id", l.id).eq("company_id", c);
    await admin.from("pax_msgs").insert({ company_id: c, link_id: l.id, who: "pax", text, heard: heard || null, lang: pax_lang, quick: id });
    said = { heard, text };
  }
  else if (p.audio !== undefined) {
    if (!canTranslate()) return json({ error: "The translator isn't set up yet." }, 503);
    if (l.msgs >= 150) return json({ error: "That's the most this cab's translator can take for now. Ask your driver to close and open the passenger screen." }, 429);
    const b64 = String(p.audio ?? "");
    if (!b64 || b64.length > MAX_TALK_BYTES * 1.4) return json({ error: "That was too long. Say it in shorter bits." }, 400);
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)); } catch { return json({ error: "The recording didn't come through. Try again." }, 400); }
    await admin.from("pax_links").update({ msgs: l.msgs + 1 }).eq("id", l.id).eq("company_id", c);
    try {
      const r = await translateTalk(bytes, String(p.mime ?? "audio/webm").slice(0, 60), l.drv_lang);
      if (!r.heard) return json({ error: "Didn't catch that. Try again." }, 400);
      await admin.from("pax_msgs").insert({ company_id: c, link_id: l.id, who: "pax", text: r.text.slice(0, 1200), heard: r.heard.slice(0, 1200), lang: r.heard_lang || pax_lang });
      said = { heard: r.heard, text: r.text };
    } catch (e) {
      console.error("pax translate:", e);
      return json({ error: "The translator didn't work just then. Try again." }, 502);
    }
  }
  const { data: back } = await admin.from("pax_msgs").select("id,text").eq("company_id", c).eq("link_id", l.id).eq("who", "drv")
    .gt("id", Number(p.since) || 0).order("id").limit(20);
  const { data: d } = await admin.from("drivers").select("name").eq("id", l.driver_id).eq("company_id", c).maybeSingle();
  return json({ ok: true, said, replies: back ?? [], pax_lang, drv_lang: l.drv_lang, driver: String(d?.name ?? "").trim().split(/\s+/)[0] || null });
}

/** The customer's own page: one request, looked up by its private code. */
async function track(q: string) {
  const { data } = await admin.rpc("public_track", { p_token: q });
  return data ? json(data) : json({ error: GONE }, 404);
}

/** Book it or No thanks on the customer's page: the same steps as the buttons on WhatsApp. */
async function answer(q: string, yes: boolean) {
  const { data: e } = await admin.from("enquiries").select("*").eq("track_token", q).in("source", ["form", "email"]).maybeSingle();
  if (!e || e.is_test) return json({ error: GONE }, 404);
  const c = e.company_id as string;
  if (e.status !== "quoted") return track(q);          // already answered (here or on WhatsApp): just show where it's at
  if (!yes) {
    const { data: done } = await admin.from("enquiries").update({ status: "declined", answered_at: new Date().toISOString() })
      .eq("id", e.id).eq("company_id", c).eq("status", "quoted").select("id");
    if (done?.length) {
      await admin.from("audit_log").insert({ company_id: c, action: "quote.declined_on_web", details: { enquiry: e.ref } }).then(() => {}, () => {});
      const { data: off } = await admin.from("enquiry_bids").select("driver_id").eq("company_id", c).eq("enquiry_id", e.id).eq("outcome", "off");
      for (const b of off ?? []) {
        await pushDriver(admin, c, b.driver_id, { title: "That job isn't going ahead", body: `${when(e.pickup_at)}: the customer said no. Thanks for pricing it.`, tag: `bidoff-${e.id}` }).catch(() => 0);
      }
    }
    return track(q);
  }
  const { data: bookingId, error } = await admin.rpc("book_enquiry_as_server", { p_company: c, p_enquiry: e.id });
  if (error) throw error;
  await admin.from("audit_log").insert({ company_id: c, action: "quote.accepted_on_web", details: { enquiry: e.ref } }).then(() => {}, () => {});
  const { data: b } = await admin.from("bookings").select("ref").eq("id", bookingId).eq("company_id", c).single();
  await bookedOnWhatsApp(c, e, b?.ref ?? "");
  if (e.source === "email") await emailEnquiry(admin, e, "booked", b?.ref ?? "").catch((err) => console.error(`booked email for ${e.ref}:`, err));
  // drivers who priced it and were picked now have the cabs (set by the database): buzz them and tell the customer who's coming
  const { data: cabs } = await admin.from("booking_cabs").select("id,driver_id").eq("company_id", c).eq("booking_id", bookingId).eq("status", "allocated");
  for (const cab of cabs ?? []) {
    if (cab.driver_id) await pushDriver(admin, c, cab.driver_id, { title: `It's booked: the job is yours (${b?.ref ?? ""})`, body: `${when(e.pickup_at)}\n${e.pickup}`, tag: `job-${cab.id}`, urgent: true }).catch(() => 0);
    await tellCustomer(admin, c, cab.id, "allocated").catch(() => {});
  }
  // cabs nobody has yet go straight out to drivers (Settings > Auto-offer); the first to accept is told to the customer
  await offerCustomerBooking(admin, c, bookingId);
  return track(q);
}

/** The usual "Booked ✅" on WhatsApp too, when the chat is open (a free message). Never stops the booking. */
async function bookedOnWhatsApp(c: string, e: Record<string, any>, ref: string) {
  try {
    if (!e.contact_phone) return;
    const { data: chat } = await admin.from("chats").select("last_inbound").eq("company_id", c).eq("wa_id", e.contact_phone).maybeSingle();
    if (!inWindow(chat?.last_inbound)) return;
    const { data: lines } = await admin.rpc("line_of_company", { c });
    const line = (lines as { token: string; phone_number_id: string }[] | null)?.[0];
    if (!line) return;
    const wa = new WhatsAppClient({ token: line.token, phoneNumberId: line.phone_number_id });
    const r = await wa.text(e.contact_phone, `Booked ✅ ${ref}\n${when(e.pickup_at)}\n${routeLine(e as any)}\n${money(e.quote_pence ?? 0)}\n\nWe'll send your driver's details before pickup.`);
    await admin.from("wa_log").insert({ company_id: c, direction: "out", wa_id: e.contact_phone, kind: "quote.booked", body: `${ref} (booked on the web page)`, wa_message_id: r.messageId });
  } catch (err) {
    console.error(`booked message for ${e.ref}:`, err);
  }
}

/** Read a boarding card for a firm's booking form. Capped per firm per day so nobody can run up the bill. */
const CARDS_PER_DAY = 300;
async function card(slug: string, image: string, mime: string) {
  const { data: open } = await admin.rpc("public_company", { p_slug: slug });     // same check as the form itself (trials etc.)
  const { data: co } = await admin.from("companies").select("id").eq("slug", slug).maybeSingle();
  if (!open || !co) return json({ error: "Company not found" }, 404);
  const since = new Date(Date.now() - 86400000).toISOString();
  const { count } = await admin.from("audit_log").select("id", { count: "exact", head: true }).eq("company_id", co.id).eq("action", "card.read").gte("created_at", since);
  if ((count ?? 0) >= CARDS_PER_DAY) return json({ error: "We can't read cards right now. Please type the flight details." }, 429);
  try {
    const info = await readCard(image.replace(/^data:[^,]*,/, ""), mime);
    await admin.from("audit_log").insert({ company_id: co.id, action: "card.read", details: { flight: info.flight || null, found: info.found } }).then(() => {}, () => {});
    return json(info);
  } catch (e) {
    if (e instanceof CardError) return json({ error: e.message }, 400);
    console.error("card:", e);
    return json({ error: "We couldn't read that picture. Please type the flight details instead." }, 502);
  }
}

/** A firm's id and settings by its booking-form name (only what the server needs; never sent to the page as is). */
async function firm(slug: string): Promise<{ id: string; settings: Record<string, unknown> } | null> {
  const { data } = await admin.from("companies").select("id,settings").eq("slug", slug).maybeSingle();
  return data ? { id: data.id, settings: data.settings ?? {} } : null;
}
/** What the booking page needs to know about the firm's rules: minimum notice in minutes (0 = none). */
const pageRules = (st: Record<string, unknown> | undefined) => ({ notice: rules(st).noticeMin });

/** The suggested pickup for a trip to the airport. A typed flight number is looked up at most 300 times a day per firm. */
const LOOKUPS_PER_DAY = 300;
async function plan(slug: string, p: Record<string, any>) {
  const { data: open } = await admin.rpc("public_company", { p_slug: slug });
  const co = await firm(slug);
  if (!open || !co) return json({ error: "Company not found" }, 404);
  const s = (v: unknown, n: number) => String(v ?? "").slice(0, n);
  const card = p.card && typeof p.card === "object" ? p.card : null;
  const ask = { pickup: s(p.pickup, 200), dropoff: s(p.dropoff, 200), vias: (Array.isArray(p.vias) ? p.vias : []).slice(0, 5).map((v: unknown) => s(v, 200)),
    card, flight: s(p.flight, 12) || null, date: /^\d{4}-\d{2}-\d{2}$/.test(p.date ?? "") ? p.date : null,
    at: Number.isFinite(Date.parse(p.at ?? "")) ? new Date(p.at).toISOString() : null };
  let lookups = false;
  if (!card?.dep_time && ask.flight) {
    const since = new Date(Date.now() - 86400000).toISOString();
    const { count } = await admin.from("audit_log").select("id", { count: "exact", head: true }).eq("company_id", co.id).eq("action", "plan.lookup").gte("created_at", since);
    lookups = (count ?? 0) < LOOKUPS_PER_DAY;
    if (lookups) await admin.from("audit_log").insert({ company_id: co.id, action: "plan.lookup", details: { flight: ask.flight } }).then(() => {}, () => {});
  }
  return json(await planFor(admin, co.id, co.settings, ask, { lookups }));
}

/** Too soon for the firm's minimum notice? Then the error the booking page shows. */
async function tooSoon(slug: string, pickupAt: unknown): Promise<string | null> {
  const co = await firm(slug);
  const bad = co ? noticeProblem(String(pickupAt ?? ""), rules(co.settings)) : null;
  return bad ? `${bad.text} Please pick a later time.` : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  try {
    if (req.method === "GET" && url.searchParams.has("t")) {
      const t = url.searchParams.get("t")!;
      if (!UUID.test(t)) return json({ error: "Link not valid" }, 404);
      const { data } = await admin.rpc("driver_job", { p_token: t });
      return data ? json(data) : json({ error: "This job isn't available on this link any more." }, 404);
    }
    if (req.method === "GET" && url.searchParams.has("k")) {
      const k = url.searchParams.get("k")!;
      const { data } = UUID.test(k) ? await admin.rpc("public_customer_link", { p_token: k }) : { data: null };
      if (!data) return json({ error: LINK_GONE }, 404);
      return json({ ...data, card: canReadCards(), ...pageRules((await firm(data.slug))?.settings) });
    }
    if (req.method === "GET" && url.searchParams.has("q")) {
      const q = url.searchParams.get("q")!;
      return UUID.test(q) ? await track(q) : json({ error: GONE }, 404);
    }
    if (req.method === "GET") {
      const c = (url.searchParams.get("c") ?? "").toLowerCase();
      if (!SLUG.test(c)) return json({ error: "Company not found" }, 404);
      const { data } = await admin.rpc("public_company", { p_slug: c });
      if (!data) return json({ error: "Company not found" }, 404);
      return json({ ...data, card: canReadCards(), ...pageRules((await firm(c))?.settings) });
    }
    if (req.method === "POST") {
      const p = await req.json();
      if (p.px !== undefined) return await paxTalk(p);
      if (p.jobcall !== undefined) return await jobCall(p);
      if (p.cab !== undefined) {
        const at = p.lat != null && p.lng != null, lat = Number(p.lat), lng = Number(p.lng);
        if (!UUID.test(String(p.cab))) return json({ error: CAB_GONE }, 404);
        if (p.ring !== undefined || p.call !== undefined) return await ringDriver(String(p.cab), p);
        if (at && !(Number.isFinite(lat) && Number.isFinite(lng))) return json({ error: "Can't tell where you are. Try again." }, 400);
        const { data, error } = await admin.rpc("callacab_near", { p_token: String(p.cab), p_lat: at ? lat : null, p_lng: at ? lng : null });
        if (error) throw error;
        return data ? json({ ...data, calls: canCall() }) : json({ error: CAB_GONE }, 404);
      }
      if (p.t !== undefined) {
        const t = String(p.t);
        if (!UUID.test(t)) return json({ error: "Link not valid" }, 404);
        if (p.step === undefined && p.can === undefined && p.lat !== undefined) {
          const { data: ok } = await admin.rpc("driver_location", { p_token: t, p_lat: Number(p.lat), p_lng: Number(p.lng) });
          return json({ ok: ok === true });
        }
        if (p.step === "no_show" || p.can === "no_show") {   // only at the pickup (_shared/no_show.ts). can: the page asks whether to show the button
          const { data: o } = await admin.from("offers").select("cab_id, driver_id").eq("token", t).eq("status", "accepted").maybeSingle();
          const no = o ? await noShowCheck(admin, o.cab_id, o.driver_id, p) : "This job isn't available on this link any more.";
          if (p.can === "no_show") return json({ ok: !no });
          if (no) return json({ error: no }, 400);
        }
        const { data: s, error } = await admin.rpc("driver_step", { p_token: t, p_step: String(p.step ?? "") });
        if (error) return json({ error: error.message.replace(/^.*?: /, "") }, 400);
        if (s.step === "on_way" || s.step === "arrived") await tellCustomer(admin, s.company_id, s.cab_id, s.step);
        const { data } = await admin.rpc("driver_job", { p_token: t });
        return json(data ?? {});
      }
      if (p.q !== undefined) {
        const q = String(p.q);
        if (!UUID.test(q)) return json({ error: GONE }, 404);
        if (p.demo_pay === true) {
          const { data: ok } = await admin.rpc("public_demo_pay", { p_token: q });
          return ok ? await track(q) : json({ error: "This booking can't be paid for here." }, 400);
        }
        if (p.answer !== "yes" && p.answer !== "no") return json({ error: "Please choose Book it or No thanks." }, 400);
        return await answer(q, p.answer === "yes");
      }
      if (p.website) return json({ ref: "OK" });        // hidden field: bots fill it in
      if (p.k !== undefined) {                          // a saved customer's own link: who they are comes from the database
        const k = String(p.k);
        if (!UUID.test(k)) return json({ error: LINK_GONE }, 404);
        const { data: me } = await admin.rpc("public_customer_link", { p_token: k });
        if (!me?.slug) return json({ error: LINK_GONE }, 404);
        if (p.plan && typeof p.plan === "object") return await plan(me.slug, p.plan);
        const soon = await tooSoon(me.slug, p.pickup_at);
        if (soon) return json({ error: soon }, 400);
        const { data, error } = await admin.rpc("public_customer_enquiry", { p_token: k, p });
        if (error) return json({ error: error.message.replace(/^.*?: /, "") }, 400);
        if (p.flight_info && typeof p.flight_info === "object") {   // their boarding card (040), as on the firm's form
          await admin.rpc("public_flight_info", { p_slug: me.slug, p_ref: data?.ref, p_info: p.flight_info }).then(() => {}, () => {});
        }
        return json(data);
      }
      const c = String(p.c ?? "").toLowerCase();
      if (!SLUG.test(c)) return json({ error: "Company not found" }, 404);
      if (p.card !== undefined) return await card(c, String(p.card), String(p.mime ?? ""));
      if (p.plan && typeof p.plan === "object") return await plan(c, p.plan);
      const soon = await tooSoon(c, p.pickup_at);
      if (soon) return json({ error: soon }, 400);
      const { data, error } = await admin.rpc("public_enquiry", { p_slug: c, p });
      if (error) return json({ error: error.message.replace(/^.*?: /, "") }, 400);
      // the code for the customer's own page (none until migration 032 is in: the form then just says thank you)
      const { data: q } = await admin.rpc("public_track_token", { p_slug: c, p_ref: data });
      // what the customer's boarding card said (as they checked it): none until migration 040 is in, and never stops the request
      if (p.flight_info && typeof p.flight_info === "object") await admin.rpc("public_flight_info", { p_slug: c, p_ref: data, p_info: p.flight_info }).then(() => {}, () => {});
      return json({ ref: data, q: q ?? null });
    }
    return json({ error: "Not found" }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: "Something went wrong, please try again." }, 500);
  }
});
