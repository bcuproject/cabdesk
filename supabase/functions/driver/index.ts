// TaxiDesk driver app (no staff login: each driver has a personal link key from the office).
// Every request is a POST {k, action, ...}. The key decides the company and driver; nothing else in the request can.
// Or POST {t, firm?, k?, action, ...} (064): t is the driver's TaxiCode key (their private page key or an app key from
// the emailed 6-digit code). It allows only the firms they said Yes to (plus the firm of k, if the phone has a firm's
// link too); firm picks one of those for the actions below. home, status, location, push_on/off, sos and sos_ok cover
// every firm at once, and home then answers {taxicode: {code, name, asks}, firms: [{company_id, firm, home}]}.
// tc_answer {request, yes} answers a firm asking to add them (065). signout forgets an app key.
// tc_join {company} joins a firm that lets drivers join from the app (082): taxicode.joins lists them.
//   home                          → the driver, open offers, jobs and rota
//   heat                          → every live TfL road problem in London (points), for the map's heat layer (no key needed)
//   diary                         → the driver's diary (066): every job booked for them, soonest first, from every firm
//                                   (signed in with a TaxiCode) or this firm: {jobs: [{...job, firm, company_id}], reminders}
//   history {from, to}            → {jobs}: their finished bookings between two times, a month at most, from every firm, and with a TaxiCode their own (_shared/history.ts)
//   remind                        → the database's 5-minute schedule only (x-watch-key from its vault): an alert to each
//                                   driver whose job is about an hour away (_shared/reminders.ts)
//   places {lat, lng}             → rapid chargers and cab shelters near there, for the map (_shared/places.ts, no key needed)
//   remind_set {mins}             → when diary alerts come: any of 1440, 120, 60, 30 minutes before (069)
//   Signed in with a TaxiCode only (069, _shared/taxicode_tools.ts), each answering {tools} as well:
//     tools · own_add / own_edit / own_set / own_answer · remind_set · docs_save · langs_save {langs} (080) · log_add / log_remove · rating_hide
//     log_list {year} → that tax year's earnings and mileage rows typed in by hand
//     earn_list {from, to} → earnings by day, and each job for up to 31 days · earn_add {rows} · earn_fix {item, off, pence} (090)
//     own_arrived / own_no_show {id, lat, lng, acc, anyway} → {ok}, or {ask: "far" | "unsure", m}: not seen at the pickup, so ask the driver and send it again
//                                   with anyway · own_show_undo {id}. Only while TaxiCode keeps the diary, which has the rules
//   And (071, _shared/taxicode_more.ts), each answering {tools} too:
//     profile_save {about, receipt_footer} · face_photo {photo | null} · mate_ask {code} · mate_answer {code, yes} · mate_remove {code}
//     customer_save {id?, customer: {name, phone, email, pickup, note}} · customer_remove {id} · own_add {.., customer: id}: their own private customers, on TaxiCode
//     going_share {going: {q, lat, lng} | null} · own_pass {id, to?} (no to: asks every mate, 091) · pass_cancel {id, no?}
//     receipt_ask_no {id}  a passenger who asked for a receipt on WhatsApp: no. Yes is receipt_make with ask_id
//     receipt_make {ask_id?, diary_id?, trip_at, pickup, dropoff, passenger, email, account, fare_pence, extras_pence, tip_pence, paid, note}
//     receipt_email {id, email?} · invoice_make {account, month: YYYY-MM, email?, address?} · invoice_email {id, email?}
//   busy {lat, lng}               → busy-area heads-ups near the driver: events finishing soon, Tube lines down, trains
//                                   cancelled or late at the nearest station (_shared/news.ts busyNear, 071)
//   demand {lat, lng}             → busy-area heat map (074): spots where passengers are likely to want a cab soon (trains
//                                   arriving, Tube lines down, events finishing), each with how many other cabs are near
//                                   (this driver's firms and TaxiCode drivers who share their location; numbers only)
//   Signed in with a TaxiCode: perks → member discounts (074, sample offers until real deals are agreed); perk_tap {id}
//   status {on, busy?}            → available / off today; {on: true, busy: true} = Busy: still ON, but no offers (075)
//   accept {offer} / decline {offer}     → Accept means "I can do it"; the office gives the job (unless "first to accept" is on)
//   inbox_take {cab} / inbox_no {cab}     → a job from the driver's inbox (098: home's inbox, jobs nobody has taken, also while OFF): result as for accept.
//   counter {offer, pence, note}          → offer your own price for a job
//   bid {bid, answer: accept|counter|decline|withdraw, pence, note}   → price an enquiry before it's quoted
//   step {cab, step}              → on_way, arrived, pob, done, no_show (with lat, lng, acc: only at the pickup, _shared/no_show.ts)
//   location {lat, lng}           → while ON, or a job is allocated (office map)
//   sos {lat, lng, ago}          → SOS: the office sees it at once, the firm's other drivers get an alert (migration 044); again to update where
//   sos_ok                        → the driver is OK: the SOS ends
//   route {points: [[lng, lat]], turns, heading} → {route}: the way there in the traffic now (_shared/traffic.ts), or null when
//                                   there's no live traffic to be had, and the app asks the free route server instead
//   news {lat, lng}               → road problems, events finishing and trains due near the driver (_shared/news.ts)
//   trains {lat, lng}             → just the trains due at the station the driver is at (for arrival alerts)
//   rank_reports                  → how busy ranks are, as drivers on them said in the last 30 minutes (076): rank, state, time
//   rank_report {rank, state, lat, lng, rlat, rlng} → "moving", "slow" or "waiting", only from a driver who is at the rank
//   rank_cabs {ranks: [{c, lat, lng, n}]}  → how many of this firm's other cabs are on each rank now (numbers only, no names)
//   callacab {yes}                → agree to be listed for passengers to ring directly, or stop (077); every firm at once with a TaxiCode
//   away_add {kind, starts_at, ends_at, note} / away_remove {id}
//   ring                          → the passenger ringing this driver now (078), at any of their firms: {ring} or {ring: null}
//   ring_reply {id, do}           → answer (a pass for the voice), decline or end that call
//   pax_ring {id, do: "start"}    → {call}: ring the passenger of that job (id as in line_get) on their tracking page (094). The app then gives the call to that system
//   pax_ring {id: call, pass, do?} → {status, seen}: how it's going (seen: their page is ringing), with a pass for the voice once answered. do: "end" hangs up
//   call_translate {id, to}       → {pass}: hear the passenger of that call in this language (111)
//   Calls from a linked system (081): the app talks straight to that system with the call's secret line. Never log it.
//   home {can_ring}               → can_ring: this app is open and could ring now (false: the passenger screen is up, or on a call)
//   line_agree {yes}              → take these calls, or stop; every linked firm at once with a TaxiCode
//   line_towards {towards}        → only jobs going there, {place, lat, lng, miles}, for 4 hours or until OFF; null for anywhere (086)
//   line_trip {trip}              → a passenger off the rank is on board, going to {lat, lng}, over in secs unless told again; null: dropped off (087)
//   line_get                      → {calls: [{id, line, answered, at}]} the jobs to carry on with, oldest first, then a call to ring (call: just the first)
//   line_set {id, to, due?}       → answered (the driver goes Busy, or at due for a job for later: 089), talked (only the job is left, so a follow-on job can ring: 085) or over (Busy is undone, if the app set it)
//   Job offers from a linked system (089): the app asks that system about each with its secret line, and answers it there. Never log it.
//   home {dispatch: true}         → this app is open and knows about these offers
//   offer_get                     → {offers: [{id, line, firm}]} to look at. line_set {id, to: answered | over} is for these as well
//   Walkie-talkie with a linked system's dispatcher (084), short voice messages:
//   home {walkie}                 → walkie: this app is open with it switched on (false: switched off here)
//   walkie_get                    → {clips: [{id, firm, mime, secs, audio, at}]} to play, from every firm
//   walkie_heard {id}             → played
//   walkie_say {to, said, mime, secs, audio} → {ok}: to that firm's dispatcher (to: its company id, one of theirs)
//   push_on {sub} / push_off {endpoint}
//   radio                         → a pass for the firm's push-to-talk radio (LiveKit room firm-<company>), or {off} if not set up
//   card                          → card payments: is SumUp linked, which Solo (never the key) (migration 045, _shared/sumup.ts)
//   card_link {key} / card_pair {code} / card_unlink   → link the driver's own SumUp account, pair their Solo
//   card_charge {cab?, pence, tip?, ask_tip?, split_total?} → send a payment to the Solo (a job of theirs, or a street hail); card_check {id} / card_cancel {id}
//   card_ask {cab?, pence}        → "Request payment" (110): a link to SumUp's page for an agreed price: {id, url, until}. card_check and card_cancel work on it too
//   card_solo                     → is the paired Solo on: {online, battery} | {waiting} | {gone}
//   card_oauth_start {from?}      → "Log in with SumUp" (067): {url} of SumUp's login page (from: app | taxicode | web)
//   Signed in with a TaxiCode, linking, pairing and unlinking cover every firm they drive for at once (068)
//   card_oauth_finish {code, state}  → SumUp's answer: links their account (only the same driver and firm who started it)
//   (the SumUp panel, web/sumup.html, uses these card actions too)
//   tour_translate {text, to}     → tour guide: a place's English Wikipedia lines in the passenger's language (when that Wikipedia has none)
//   translate {audio (base64), mime, to}  → passenger translator: what was said, translated into "to" (a language code)
//   ads                           → the firm's adverts for the passenger screen banner ({ads: []} while switched off, 068)
//   ad_seen {ids}                 → the banner showed these adverts (counted per day in ad_views)
//   pax_link {lang}               → passenger screen: the code for the QR the passenger scans to talk from their phone (072)
//   pax_poll {since}              → what the passenger said on their phone since then, their language, and which link is live now
//   pax_say {text, heard}         → the driver's answer (in the passenger's language) for the passenger's phone
//   asks_get                      → {asks}: what a passenger in the cab has asked for from the sticker (105): the translator, or a ride to somewhere, and the ride that's on
//   chats_get {known: [{id, device}]} → {chats}: private messages from passengers (106), newest first: {id, name, blocked, at, text, mine, unread, customer}. known: the
//                                   links of their own customers, so customer is the id of the one who wrote (109)
//   chat_open {id} / chat_say {id, text} → {chat: {id, name, blocked, msgs, seen}}; opening one marks it as read
//   chat_voice {id, message}      → {voice: {mime, secs, audio}}: a voice note from WhatsApp (107)
//   chat_set {id, to}             → {ok}: block, unblock, delete or hide (off the list until they write again). Or to: "customer" with customer, the id of the one they are, or null
//   asks_set {id, to}             → {status}: on_board (took the ride), noted (only set the sat nav), linked (the translator is on), no, or done (dropped off)
//   asks_fare {id, fare_pence, paid} → {ok, receipt}: the fare of a ride from the sticker that has ended (112), paid by "cash" or "card". It makes the receipt, which the
//                                   passenger's page shows. fare_pence null: not now. asks_get also gives {due}: the ended rides that still need something
//   pax_end                       → the passenger screen closed: the phone link stops working
// The boss (a driver the owner ticked "Sees new jobs first", migration 034) also gets every job with no driver yet:
//   boss_keep {cab}               → the job is theirs
//   boss_give {cab, driver}       → straight to the driver they pick
//   boss_offer {cab}              → Find a driver: offered to the best-matched drivers, like the office's auto-offer
//   boss_pick {offer}             → give it to a driver who answered (Give job)
//   boss_ask {enquiry, pence}     → Find a driver for a price request: the drivers who are ON price it
//   boss_quote {enquiry, bids, pence, note}  → pick the drivers' prices and send the customer's price
//   cab_pass {cab, to?} / cab_pass_stop {cab} / cab_pass_answer {pass, yes} / cab_back {cab}  → passing on a job the office
//                                   gave them, to drivers in their TaxiCode Club at the same office, or giving it back (092)
import { createClient } from "npm:@supabase/supabase-js@2";
import { tellCustomer } from "../_shared/notify.ts";
import { pushDriver, pushKey, pushTaxicode } from "../_shared/push.ts";
import { afterGiven, money, offerCab, quoteEnquiry, toInbox, when } from "../_shared/offers.ts";
import { routeLine } from "../_shared/route.ts";
import { ShowError } from "../_shared/media.ts";
import { canTranslate, canTranslateText, MAX_TALK_BYTES, translateText, translateTalk } from "../_shared/translate.ts";
import { busyNear, demandNear, londonHeat, newsNear, spotScore, trainsAt } from "../_shared/news.ts";
import { places, trafficRoute } from "../_shared/traffic.ts";
import { callVoice, translatePass } from "../_shared/call_translate.ts";
import { LiveError } from "../_shared/live_translate.ts";
import { canCall, radioPass } from "../_shared/radio.ts";
import { nudgeDriver } from "../_shared/callacab.ts";
import { sosPlace } from "../_shared/sos.ts";
import { readClip } from "../_shared/walkie.ts";
import { remindJobs } from "../_shared/reminders.ts";
import { docAlerts, DOCS, docsSave, langsSave, earnAdd, earnFix, earnList, earnRows, logAdd, logList, logRemove, ownAdd, ownAnswer, ownEdit, ownSet, ratingHide, remindOwn, remindSet, remindSetFirm,
  ToolError, toolsView, watchOwnFlights } from "../_shared/taxicode_tools.ts";
import { facePhoto, goingShare, invoiceEmail, invoiceMake, mateAnswer, mateAsk, mateRemove, MoreError, ownPass, passCancel, passDue, profileSave,
  receiptEmail, receiptMake } from "../_shared/taxicode_more.ts";
import { driverDoes, driverJoins, earnFixThere, following, followTaxiCode, footerThere, invoiceThere, later, logAddThere, logListThere, logRemoveThere, paperMailThere, papersThere, placeThere, receiptThere, reportThere, signedIn, signOutThere, stateThere, takingsThere, ThereError } from "../_shared/taxicode_server.ts";
import { fits, ownOf } from "../_shared/diary_check.ts";
import { fanThere, alertsThere, diaryThere, flightsThere, ownThere, workThere } from "../_shared/taxicode_diary.ts";
import { chatDriver } from "../_shared/private_messages.ts";
import { cabHandBack, cabPass, cabPassAnswer, cabPassDue, cabPassHome, cabPassStop } from "../_shared/cab_pass.ts";
import { nearbyPlaces } from "../_shared/places.ts";
import { pastJobs } from "../_shared/history.ts";
import { noShowCheck } from "../_shared/no_show.ts";
import { CardError, cardAsk, cardCancel, cardCharge, cardCheck, cardLink, cardOauthFinish, cardOauthFirm, cardOauthStart, cardPair, cardsForJobs, cardSolo, cardStatus, cardUnlink } from "../_shared/sumup.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "apikey, content-type, x-client-info, authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Max-Age": "7200" };   // the browser asks permission once every 2 hours, not before every call
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f-]{36}$/;
const yesNo = (v: unknown) => (typeof v === "boolean" ? v : null);
const here = (p: Record<string, unknown>): Here => ({ ring: yesNo(p.can_ring), walkie: yesNo(p.walkie), dispatch: yesNo(p.dispatch) });   // what the open app can do now
interface Here { ring: boolean | null; walkie: boolean | null; dispatch: boolean | null }
class Bad extends Error {}
const clean = (m: string) => m.replace(/^.*?ERROR:\s*/, "").replace(/^.*?: /, "");

interface Me { company_id: string; driver_id: string; phone: string; name: string }
interface Firm extends Me { firm: string }

// Signed in with a TaxiCode (064): every firm's home at once, so the app shows all their offers and jobs.
interface TcInfo { code: string; name: string; asks?: unknown[]; joins?: unknown[]; cab_asks?: number; chats?: number }
async function everyHome(tc: TcInfo | null, all: Firm[], open?: Here) {
  const firms = await Promise.all(all.map(async (f) => ({ company_id: f.company_id, firm: f.firm, home: await home(f, open).catch((e) => { console.error("home", e); return null; }) })));
  // from the sticker in the cab (105): the app has a look when there's one it hasn't got. Before that migration there are none
  // chats: passengers with a private message they haven't read (106)
  const [{ count }, { data: chats }, { data: due }] = tc ? await Promise.all([admin.from("cab_asks").select("id", { count: "exact", head: true }).eq("code", tc.code).in("status", ["asked", "on_board"]),
    admin.rpc("cab_chats_unread", { p_code: tc.code }), admin.rpc("cab_rides_due", { p_code: tc.code })]) : [{ count: 0 }, { data: 0 }, { data: [] }];
  return { taxicode: tc && { ...tc, cab_asks: (count ?? 0) + (due?.length ?? 0), chats: chats ?? 0 }, firms };
}
// One phone's alerts for every firm: the old rows for this phone go first (a phone handed to another driver).
// The driver's diary (066): jobs booked for them (allocated, not finished), soonest first, each with its firm.
// Each firm's jobs come from driver_home for that firm and that driver only.
async function diary(all: Firm[]) {
  const jobs: Record<string, unknown>[] = [];
  for (const f of all) {
    const { data, error } = await admin.rpc("driver_home", { p_company: f.company_id, p_driver: f.driver_id });
    if (error) throw error;
    const firm = f.firm || (data as { company?: string } | null)?.company || "";
    for (const j of ((data as { jobs?: Record<string, unknown>[] } | null)?.jobs ?? [])) {
      if (j.status === "allocated") jobs.push({ ...j, firm, company_id: f.company_id });
    }
  }
  jobs.sort((x, y) => String(x.pickup_at).localeCompare(String(y.pickup_at)));
  return { jobs, reminders: "An alert 1 hour before each job" };
}

// The TaxiCode's own alerts (069): this phone, for their own bookings, documents and favourites, even with no firm yet.
async function pushOnTc(code: string, sub: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }) {
  const endpoint = String(sub?.endpoint ?? ""), p256dh = String(sub?.keys?.p256dh ?? ""), auth = String(sub?.keys?.auth ?? "");
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || p256dh.length > 200 || !auth || auth.length > 100) return;
  await admin.from("taxicode_push").upsert({ endpoint, code, p256dh, auth }, { onConflict: "endpoint" });
}

async function pushOnAll(all: Firm[], sub: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }) {
  if (!all.length) return;
  await pushOn(all[0], sub);
  for (const f of all.slice(1)) {
    const { error } = await admin.from("driver_push").insert({ company_id: f.company_id, driver_id: f.driver_id, endpoint: String(sub.endpoint), p256dh: String(sub.keys!.p256dh), auth: String(sub.keys!.auth) });
    if (error) throw error;
  }
}

async function home(me: Me, open?: Here) {
  const { data, error } = await admin.rpc("driver_home", { p_company: me.company_id, p_driver: me.driver_id });
  if (error) throw error;
  const { data: bids } = await admin.rpc("driver_bids", { p_company: me.company_id, p_driver: me.driver_id });   // empty until migration 022
  const { data: boss } = await admin.rpc("boss_jobs", { p_company: me.company_id, p_driver: me.driver_id });     // null unless ticked (034)
  const { data: inbox } = await admin.rpc("driver_inbox", { p_company: me.company_id, p_driver: me.driver_id });   // null until migration 098
  const h = data as Record<string, any>;
  // the fare (with extras) of each of their jobs, and any card payment on it (045), for "Take card payment"
  const ids = (h.jobs ?? []).map((j: { id: string }) => j.id);
  const { data: fares } = ids.length ? await admin.from("booking_cabs").select("id, price_pence, extras").eq("company_id", me.company_id).eq("driver_id", me.driver_id).in("id", ids) : { data: [] };
  const fare: Record<string, number> = {};
  for (const f of fares ?? []) fare[f.id] = Number(f.price_pence ?? 0) + (Array.isArray(f.extras) ? f.extras : []).reduce((t: number, x: { pence?: number }) => t + Number(x?.pence ?? 0), 0);
  for (const j of h.jobs ?? []) j.fare_pence = fare[j.id] ?? null;
  const { data: rm } = await admin.from("drivers").select("remind_mins, busy").eq("id", me.driver_id).eq("company_id", me.company_id).maybeSingle();
  // where each offer's pickup is, so the app can say how long it takes to get there (VIP pickups stay hidden)
  const oids = (h.offers ?? []).filter((o: { vip: boolean }) => !o.vip).map((o: { id: string }) => o.id);
  if (oids.length) {
    const { data: at } = await admin.from("offers").select("id, booking_cabs(bookings(pickup_lat, pickup_lng))").eq("company_id", me.company_id).eq("driver_id", me.driver_id).in("id", oids);
    for (const x of at ?? []) {
      const o = h.offers.find((y: { id: string }) => y.id === x.id), b = (x.booking_cabs as any)?.bookings;
      if (o && b?.pickup_lat != null) { o.pickup_lat = b.pickup_lat; o.pickup_lng = b.pickup_lng; }
    }
  }
  return { ...h, busy: rm?.busy === true, remind_mins: rm?.remind_mins ?? [60], bids: bids ?? [], inbox: inbox ?? [], boss: boss ?? null, push_key: await pushKey(admin), sos: await sosList(me), callacab: await callacab(me), lines: await lines(me, open?.ring ?? null), dispatch: await dispatchHome(me, open?.dispatch ?? null), walkie: { ...(await walkie(me, open?.walkie ?? null)), firm: me.company_id }, cards: await cardsForJobs(admin, me), passes: await cabPassHome(admin, me) };
}

// callacab (077): has the firm switched it on, and has this driver agreed to be listed? {on: false} before migration 077.
async function callacab(me: Me) {
  const { data: on } = await admin.rpc("callacab_on", { p_company: me.company_id });
  if (on !== true) return { on: false, agreed: false };
  const { data } = await admin.from("driver_callacab").select("*").eq("company_id", me.company_id).eq("driver_id", me.driver_id).maybeSingle();
  return { on: true, agreed: !!data, calls: canCall(), topic: data?.ring_topic ?? null, ring: data ? await ringing([me]) : null };
}
// A passenger ringing this driver in the app (078), at any of their firms. Null when nobody is, or before migration 078.
async function ringing(all: Me[]) {
  const r = await Promise.all(all.map((f) => admin.rpc("callacab_ringing", { p_company: f.company_id, p_driver: f.driver_id })));
  return r.map((x) => x.data).find(Boolean) ?? null;
}
async function ringReply(all: Me[], p: Record<string, unknown>) {
  const id = String(p.id ?? ""), what = String(p.do ?? "");
  if (!UUID.test(id) || !["answer", "decline", "end"].includes(what)) throw new Bad("Call not found.");
  for (const f of all) {
    const { data: status, error } = await admin.rpc("callacab_reply", { p_company: f.company_id, p_driver: f.driver_id, p_call: id, p_do: what });
    if (error) throw error;
    if (status) return { status, ...(what === "answer" && status === "answered" ? { voice: await callVoice(admin, id, "driver") } : {}) };
  }
  throw new Bad("Call not found.");
}
async function callacabAgree(me: Me, yes: boolean) {
  const { error } = await admin.rpc("callacab_agree", { p_company: me.company_id, p_driver: me.driver_id, p_yes: yes });
  if (error) throw error;
  await admin.from("audit_log").insert({ company_id: me.company_id, action: yes ? "callacab.agreed" : "callacab.stopped", details: { driver: me.driver_id, via: "app" } });
}

// Calls from a linked system (081). {on: false} when no system of this firm's has asked for calls, or before migration 081.
async function lines(me: Me, open: boolean | null) {
  const { data } = await admin.rpc("partner_call_home", { p_company: me.company_id, p_driver: me.driver_id, p_open: open });
  return data ?? { on: false };
}
// Job offers from a linked system (089). {on: false} when no system of this firm's sends them, or before migration 089.
async function dispatchHome(me: Me, open: boolean | null) {
  const { data } = await admin.rpc("partner_offer_home", { p_company: me.company_id, p_driver: me.driver_id, p_open: open });
  return data ? { ...data, ring: data.on ? await ringing([me]) : null } : { on: false };   // ring: the passenger of a job ringing them (093)
}
async function lineAct(all: (Me & { firm?: string })[], a: string, p: Record<string, unknown>) {
  if (a === "offer_get") {
    const got = await Promise.all(all.map(async (f) => {
      const { data, error } = await admin.rpc("partner_offer_open", { p_company: f.company_id, p_driver: f.driver_id });
      if (error) throw error;
      return (data as object[]).map((o) => ({ ...o, firm: f.firm ?? "" }));
    }));
    return { offers: got.flat() };
  }
  if (a === "inbox_get") {   // for the phone's alert (driver-sw.js): the lines of their job inboxes. false: this isn't the app being open
    const got = await Promise.all(all.map((f) => admin.rpc("partner_offer_home", { p_company: f.company_id, p_driver: f.driver_id, p_open: false })));
    for (const x of got) if (x.error) throw x.error;
    return { lines: got.map((x) => x.data?.inbox).filter(Boolean) };
  }
  if (a === "line_get") {
    const got = await Promise.all(all.map((f) => admin.rpc("partner_call_open", { p_company: f.company_id, p_driver: f.driver_id })));
    for (const x of got) if (x.error) throw x.error;
    const calls = got.flatMap((x) => x.data as { answered: boolean; at: string }[]).sort((a, b) => Number(b.answered) - Number(a.answered) || (a.at < b.at ? -1 : 1));
    return { call: calls[0] ?? null, calls };   // call: for a page opened before 085
  }
  const id = String(p.id ?? ""), to = String(p.to ?? "");
  if (!UUID.test(id) || !["answered", "talked", "over"].includes(to)) throw new Bad("Call not found.");
  const due = to === "answered" && p.due && Number.isFinite(Date.parse(String(p.due))) ? new Date(String(p.due)).toISOString() : null;   // a job for later (089)
  for (const f of all) {
    const { data, error } = await admin.rpc("partner_call_set", { p_company: f.company_id, p_driver: f.driver_id, p_id: id, p_to: to, ...(due ? { p_due: due } : {}) });
    if (error) throw error;
    if (data === true) return { ok: true };
  }
  return { ok: false };
}
/** The driver rings the passenger of a job from a linked system, on that passenger's tracking page (094). The app tells that system, with the job's line. */
async function paxRing(all: Me[], p: Record<string, unknown>) {
  const id = String(p.id ?? "");
  if (!UUID.test(id)) throw new Bad("Call not found.");
  if (p.do === "start") {
    if (!canCall()) throw new Bad("Calls in the app aren't set up yet.");
    for (const f of all) {
      const { data: r, error } = await admin.rpc("job_call_start", { p_company: f.company_id, p_driver: f.driver_id, p_line: id });
      if (error) throw error;
      if (r?.no) throw new Bad({ engaged: "You're already on a call.", many: "That's a lot of calls. Wait a while before you ring again." }[r.no as string] ?? "This job has ended.");
      if (r) return r;
    }
    throw new Bad("This job has ended.");
  }
  for (const f of all) {
    const { data: r, error } = await admin.rpc("job_call_state", { p_company: f.company_id, p_driver: f.driver_id, p_call: id, p_end: p.do === "end" });
    if (error) throw error;
    if (r) return { ...r, ...(r.status === "answered" && p.pass === true ? { voice: await callVoice(admin, id, "driver") } : {}) };
  }
  throw new Bad("Call not found.");
}
// Hear the passenger of this call in another language (111)
async function callTranslate(all: Me[], p: Record<string, unknown>) {
  const id = String(p.id ?? "");
  if (UUID.test(id)) for (const f of all) {
    try { const r = await translatePass(admin, id, String(p.to ?? ""), f); if (r) return r; }
    catch (e) { throw e instanceof LiveError ? new Bad(e.message) : e; }
  }
  throw new Bad("Call not found.");
}
async function lineAgree(me: Me, yes: boolean) {
  const { data, error } = await admin.rpc("partner_call_agree", { p_company: me.company_id, p_driver: me.driver_id, p_yes: yes });
  if (error) throw error;
  if (data === yes) await admin.from("audit_log").insert({ company_id: me.company_id, action: yes ? "partner_calls.agreed" : "partner_calls.stopped", details: { driver: me.driver_id, via: "app" } });
}
// Only jobs towards an area (086): at each firm whose system acts on one, or everywhere to clear it.
async function lineTowards(all: Me[], g: unknown) {
  const x = g && typeof g === "object" ? g as Record<string, unknown> : null;
  const want = x ? { place: String(x.place ?? "").replace(/\s+/g, " ").trim().slice(0, 120), lat: Number(x.lat), lng: Number(x.lng), miles: Number(x.miles) } : null;
  let done = false;
  for (const f of all) {
    const { data, error } = await admin.rpc("partner_call_towards", { p_company: f.company_id, p_driver: f.driver_id, p: want });
    if (error) throw new Bad(/function|does not exist/i.test(error.message) ? "This isn't switched on yet." : clean(error.message));
    if (data !== true) continue;
    done = true;   // the log says that they chose, not where
    await admin.from("audit_log").insert({ company_id: f.company_id, action: want ? "partner_calls.towards" : "partner_calls.anywhere", details: { driver: f.driver_id, via: "app" } });
  }
  if (want && !done) throw new Bad("Tap ON first, then choose where you want jobs towards.");
}
// A passenger off the rank (087). The place goes to the database roughly, and is never logged.
async function lineTrip(all: Me[], g: unknown) {
  const x = g && typeof g === "object" ? g as Record<string, unknown> : null, lat = Number(x?.lat), lng = Number(x?.lng), secs = Math.round(Number(x?.secs));
  if (x && ![lat, lng, secs].every(Number.isFinite)) throw new Bad("That place couldn't be used.");
  let ok = false;
  for (const f of all) {   // it's set at all of a driver's firms at once, so the first that takes it is enough
    const { data, error } = await admin.rpc("partner_trip", { p_company: f.company_id, p_driver: f.driver_id, p_lat: x ? lat : null, p_lng: x ? lng : null, p_secs: x ? secs : null });
    if (error) throw error;
    if (data === true) { ok = true; if (x) break; }
  }
  return ok;
}

// The walkie-talkie (084). {on: false} unless this firm's dispatcher has them on its list and they're ON or Busy.
async function walkie(me: Me, open: boolean | null) {
  const { data } = await admin.rpc("walkie_home", { p_company: me.company_id, p_driver: me.driver_id, p_open: open });
  return data ?? { on: false };
}
async function walkieAct(all: Me[], a: string, p: Record<string, unknown>) {
  if (a === "walkie_get") {
    const got = await Promise.all(all.map(async (f) => ((await admin.rpc("walkie_get", { p_company: f.company_id, p_driver: f.driver_id })).data ?? []).map((c: object) => ({ ...c, firm: f.company_id }))));
    return { clips: got.flat() };
  }
  if (a === "walkie_heard") {
    if (!Number.isSafeInteger(p.id)) throw new Bad("Message not found.");
    for (const f of all) {
      const { data: topic, error } = await admin.rpc("walkie_heard", { p_company: f.company_id, p_driver: f.driver_id, p_id: p.id });
      if (error) throw error;
      if (topic) { await nudgeDriver(topic); break; }
    }
    return { ok: true };
  }
  const f = all.find((x) => x.company_id === p.to), clip = readClip(p);
  if (!f || !clip) throw new Bad("That message couldn't be sent. Try a shorter one.");
  const { data: topic, error } = await admin.rpc("walkie_say", { p_company: f.company_id, p_driver: f.driver_id, ...clip });
  if (error) throw new Bad(clean(error.message));
  if (!topic) throw new Bad("The walkie-talkie is off. Tap ON first.");
  await nudgeDriver(topic);
  return { ok: true };
}

async function setStatus(me: Me, on: boolean, wantBusy = false) {
  const want = on ? "available" : "off today", busy = on && wantBusy;
  const { data: d } = await admin.from("drivers").select("status, busy").eq("id", me.driver_id).eq("company_id", me.company_id).single();
  if (d?.status !== want || d?.busy !== busy) {
    // going OFF also takes their pin off the office map
    await admin.from("drivers").update(on ? { status: want, busy } : { status: want, busy, live_lat: null, live_lng: null, live_at: null })
      .eq("id", me.driver_id).eq("company_id", me.company_id);
    await admin.from("audit_log").insert({ company_id: me.company_id, action: "driver.status", details: { driver: me.driver_id, from: d?.busy ? "busy" : d?.status, to: busy ? "busy" : want, via: "app" } });
  }
}

async function answer(me: Me, offer: string, yes: boolean) {
  if (!UUID.test(offer)) throw new Bad("Offer not found.");
  if (!yes) {
    const { data } = await admin.rpc("decline_offer_as_server", { p_company: me.company_id, p_offer: offer, p_phone: me.phone });
    return { result: data === "declined" ? "declined" : "gone" };
  }
  const { data, error } = await admin.rpc("accept_offer_as_server", { p_company: me.company_id, p_offer: offer, p_phone: me.phone });
  if (error) throw error;
  const r = (data as { result: string; cab_id: string }[])[0];
  if (r?.result === "accepted" && r.cab_id) await tellCustomer(admin, me.company_id, r.cab_id, "allocated").catch((e) => console.error(e));
  if (r?.result === "interested") return { result: "interested" };
  return { result: r?.result === "accepted" || r?.result === "already_yours" ? "accepted" : "gone" };
}

// A job from the inbox (098). The database checks that it's still in this driver's.
async function inboxAnswer(me: Me, cab: string, take: boolean) {
  if (!UUID.test(cab)) throw new Bad("Job not found.");
  const who = { p_company: me.company_id, p_driver: me.driver_id, p_cab: cab };
  const { data, error } = await admin.rpc(take ? "driver_inbox_take" : "driver_inbox_no", who);
  if (error) throw error;
  if (!take) return { result: "declined" };
  if (data === "accepted") await tellCustomer(admin, me.company_id, cab, "allocated").catch((e) => console.error(e));
  return { result: data as string };
}

async function counter(me: Me, offer: string, pence: number, note: string) {
  if (!UUID.test(offer)) throw new Bad("Offer not found.");
  if (!Number.isFinite(pence) || pence < 100) throw new Bad("Enter your price.");
  const { data, error } = await admin.rpc("offer_counter_as_server", { p_company: me.company_id, p_offer: offer, p_phone: me.phone,
    p_pence: Math.round(pence), p_note: note.slice(0, 200) });
  if (error) throw new Bad(/function|does not exist/i.test(error.message) ? "Counter offers aren't switched on yet." : clean(error.message));
  return { result: data === "interested" ? "interested" : "gone" };
}

async function step(me: Me, cab: string, s: string, p: Record<string, unknown>) {
  if (!UUID.test(cab)) throw new Bad("Job not found.");
  if (s === "no_show") { const no = await noShowCheck(admin, cab, me.driver_id, p); if (no) throw new Bad(no); }
  const { data, error } = await admin.rpc("driver_cab_step", { p_company: me.company_id, p_driver: me.driver_id, p_cab: cab, p_step: s });
  if (error) throw new Bad(clean(error.message));
  if (s === "on_way" || s === "arrived") await tellCustomer(admin, me.company_id, (data as { cab_id: string }).cab_id, s).catch((e) => console.error(e));
}

const KINDS = ["holiday", "school_run", "other"];
async function awayAdd(me: Me, p: Record<string, unknown>) {
  const kind = String(p.kind ?? ""), s = new Date(String(p.starts_at ?? "")), e = new Date(String(p.ends_at ?? ""));
  if (!KINDS.includes(kind)) throw new Bad("Pick holiday, school run or other.");
  if (isNaN(+s) || isNaN(+e)) throw new Bad("Give the start and end.");
  if (e <= s) throw new Bad("The end must be after the start.");
  if (+e < Date.now()) throw new Bad("That time has already passed.");
  if (+e - +s > 366 * 86_400_000) throw new Bad("Book at most a year at a time.");
  const note = String(p.note ?? "").trim().slice(0, 200) || null;
  const { error } = await admin.from("driver_rota").insert({ company_id: me.company_id, driver_id: me.driver_id, kind, note,
    starts_at: s.toISOString(), ends_at: e.toISOString(), by_driver: true });
  if (error) throw new Bad(clean(error.message));
  await admin.from("audit_log").insert({ company_id: me.company_id, action: "rota.driver_added", details: { driver: me.driver_id, kind, from: s, to: e } });
}

async function awayRemove(me: Me, id: string) {
  if (!UUID.test(id)) throw new Bad("Not found.");
  const { data } = await admin.from("driver_rota").delete().eq("id", id).eq("company_id", me.company_id).eq("driver_id", me.driver_id)
    .eq("by_driver", true).select("id");
  if (!data?.length) throw new Bad("You can only remove time off you added yourself. Ask the office to change the rest.");
}

async function pushOn(me: Me, sub: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }) {
  const endpoint = String(sub?.endpoint ?? ""), p256dh = String(sub?.keys?.p256dh ?? ""), auth = String(sub?.keys?.auth ?? "");
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || p256dh.length > 200 || !auth || auth.length > 100) throw new Bad("This phone didn't give a valid alert address.");
  await admin.from("driver_push").delete().eq("endpoint", endpoint);   // a phone handed to another driver
  const { error } = await admin.from("driver_push").insert({ company_id: me.company_id, driver_id: me.driver_id, endpoint, p256dh, auth });
  if (error) throw error;
}

// ---------- the boss picks first (034) ----------
// The database checks this driver is ticked "Sees new jobs first" for their own firm on every call.
async function bossAllocate(me: Me, cab: string, to: string) {
  if (!UUID.test(cab) || !UUID.test(to)) throw new Bad("Job not found.");
  const { data, error } = await admin.rpc("boss_allocate", { p_company: me.company_id, p_boss: me.driver_id, p_cab: cab, p_to: to });
  if (error) throw new Bad(clean(error.message));
  const r = data as { cab: string; driver: string; name: string; missed: string[] };
  const { data: c } = await admin.from("booking_cabs").select("driver_pay_pence,bookings(ref,pickup_at,pickup)").eq("id", r.cab).eq("company_id", me.company_id).single();
  const b = c?.bookings as unknown as { ref: string; pickup_at: string; pickup: string } | undefined;
  if (b && r.driver !== me.driver_id) {
    await pushDriver(admin, me.company_id, r.driver, { title: `New job for you: ${b.ref}`, body: `${when(b.pickup_at)}\n${b.pickup}\nPay ${money(c!.driver_pay_pence)}`,
      tag: `job-${r.cab}`, urgent: true }).catch((e) => console.error(e));
  }
  for (const x of r.missed ?? []) {
    if (b) await pushDriver(admin, me.company_id, x, { title: `Job ${b.ref} went to another driver`, body: `${when(b.pickup_at)}: thanks for answering.`, tag: `offer-gone-${r.cab}` }).catch(() => 0);
  }
  await tellCustomer(admin, me.company_id, r.cab, "allocated").catch((e) => console.error(e));
  return { result: r.driver === me.driver_id ? "kept" : "given", driver: r.name };
}

async function bossOffer(me: Me, cab: string) {
  if (!UUID.test(cab)) throw new Bad("Job not found.");
  const { data: list, error } = await admin.rpc("boss_matches", { p_company: me.company_id, p_boss: me.driver_id, p_cab: cab });
  if (error) throw new Bad(clean(error.message));
  const { data: co } = await admin.from("companies").select("settings").eq("id", me.company_id).single();
  const n = Math.min(50, Math.max(1, Number(co?.settings?.auto_offer_n ?? co?.settings?.top_n ?? 5)));
  const pick = ((list ?? []) as { driver_id: string; score: number; offer_status: string | null }[])
    .filter((d) => !d.offer_status).sort((a, b) => b.score - a.score).slice(0, n).map((d) => d.driver_id);
  if (!pick.length) { await toInbox(admin, me.company_id, cab); throw new Bad("Nobody else is free for it right now. It stays in your drivers' inboxes."); }
  const { results } = await offerCab(admin, me.company_id, null, cab, pick);
  return { result: "offered", sent: results.filter((r) => r.status === "sent").length, results };
}

async function bossPick(me: Me, offer: string) {
  if (!UUID.test(offer)) throw new Bad("Offer not found.");
  const { error } = await admin.rpc("boss_give_offer", { p_company: me.company_id, p_boss: me.driver_id, p_offer: offer });
  if (error) throw new Bad(clean(error.message));
  const { data: o } = await admin.from("offers").select("company_id,cab_id,driver_id,token").eq("id", offer).eq("company_id", me.company_id).single();
  const r = await afterGiven(admin, o!);
  return { result: "given", driver: r.driver };
}

async function translate(p: Record<string, unknown>) {
  if (!canTranslate()) throw new Bad("The translator isn't set up yet. Ask the office.");
  const to = String(p.to ?? "");
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(to)) throw new Bad("Pick a language first.");
  const b64 = String(p.audio ?? "");
  if (!b64 || b64.length > MAX_TALK_BYTES * 1.4) throw new Bad("That was too long. Say it in shorter bits.");
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); } catch { throw new Bad("The recording didn't come through. Try again."); }
  try {
    const r = await translateTalk(bytes, String(p.mime ?? "audio/webm").slice(0, 60), to);
    if (!r.heard) throw new Bad("Didn't catch that. Try again.");
    return r;
  } catch (e) {
    if (e instanceof Bad) throw e;
    console.error("translate:", e);
    throw new Bad("The translator didn't work just then. Try again.");
  }
}

async function bossAsk(me: Me, enquiry: string, pence: number) {
  if (!UUID.test(enquiry)) throw new Bad("Request not found.");
  if (!Number.isFinite(pence) || pence < 100) throw new Bad("Enter the pay you're offering.");
  const { data, error } = await admin.rpc("boss_ask", { p_company: me.company_id, p_boss: me.driver_id, p_enquiry: enquiry, p_offer_pence: Math.round(pence) });
  if (error) throw new Bad(clean(error.message));
  const r = data as { asked: number; drivers: string[] };
  if (!r.asked) throw new Bad("Nobody new to ask right now: the drivers who are ON have answered, said no at this pay or are busy. Try again later or offer more.");
  const { data: e } = await admin.from("enquiries").select("pickup_at,pickup,dropoff,vias,accounts(kind)").eq("id", enquiry).eq("company_id", me.company_id).single();
  const vip = (e?.accounts as unknown as { kind?: string } | null)?.kind === "VIP";
  let buzzed = 0;
  for (const d of r.drivers) {
    buzzed += await pushDriver(admin, me.company_id, d, { title: `Price a job? ${money(Math.round(pence))} offered`,
      body: `${when(e!.pickup_at)}\n${vip ? "VIP job" : routeLine(e!)}\nAccept, counter-offer or decline in the app.`, tag: `bid-${enquiry}-${d}`, urgent: true }).catch(() => 0);
  }
  return { result: "asked", asked: r.asked, buzzed };
}

async function bossQuote(me: Me, enquiry: string, bids: unknown, pence: number, note: string) {
  if (!UUID.test(enquiry) || !Array.isArray(bids) || !bids.every((b) => UUID.test(String(b)))) throw new Bad("Pick a driver's price.");
  if (!Number.isInteger(pence) || pence < 100) throw new Bad("Enter the customer's price.");
  const { error } = await admin.rpc("boss_pick_prices", { p_company: me.company_id, p_boss: me.driver_id, p_enquiry: enquiry, p_bids: bids });
  if (error) throw new Bad(clean(error.message));
  const r = await quoteEnquiry(admin, me.company_id, enquiry, pence, note.slice(0, 300));
  return { result: "quoted", ...r };
}

// SOS (migration 044). Open alerts from the last 3 hours: the driver's own (so the app shows "SOS sent") and colleagues'.
async function sosList(me: Me) {
  const { data, error } = await admin.from("driver_alerts").select("id, driver_id, lat, lng, created_at, seen_at, drivers(name, plate)")
    .eq("company_id", me.company_id).is("cleared_at", null).gt("created_at", new Date(Date.now() - 3 * 3600000).toISOString()).order("created_at");
  if (error) return [];   // before migration 044
  return (data ?? []).map((a) => { const d = a.drivers as unknown as { name: string; plate: string | null } | null;
    return { id: a.id, mine: a.driver_id === me.driver_id, name: d?.name ?? "A driver", plate: d?.plate ?? null, lat: a.lat, lng: a.lng, at: a.created_at, seen_at: a.seen_at }; });
}
async function sos(me: Me, p: Record<string, unknown>) {   // ago: how old the position is, in seconds
  const { data: open } = await admin.from("driver_alerts").select("id, lat, lng, seen_at").eq("company_id", me.company_id).eq("driver_id", me.driver_id).is("cleared_at", null).limit(1);
  if (open?.length) {   // already sent: just the new position, if there is one
    const to = sosPlace(p, open[0]);
    if (to) await admin.from("driver_alerts").update(to).eq("id", open[0].id).eq("company_id", me.company_id);
    return { ok: true, again: true };
  }
  const to = sosPlace(p), where = { lat: to?.lat ?? null, lng: to?.lng ?? null };
  const { error } = await admin.from("driver_alerts").insert({ company_id: me.company_id, driver_id: me.driver_id, ...where, seen_at: to?.seen_at ?? null });
  if (error) throw new Bad("SOS isn't switched on for this firm yet. Phone the office or 999.");
  await admin.from("audit_log").insert({ company_id: me.company_id, action: "driver.sos", details: { driver: me.driver_id, ...where } });
  // every other driver of this firm with the app: a loud alert
  const { data: ds } = await admin.from("drivers").select("id").eq("company_id", me.company_id).eq("active", true).neq("id", me.driver_id);
  let told = 0;
  for (const d of ds ?? []) told += await pushDriver(admin, me.company_id, d.id, { title: `🆘 SOS: ${me.name} needs help`, body: "Open TaxiDesk to see where.", tag: "sos", urgent: true }).catch(() => 0);
  return { ok: true, told };
}
async function sosOk(me: Me) {
  await admin.from("driver_alerts").update({ cleared_at: new Date().toISOString(), cleared_by: "driver" }).eq("company_id", me.company_id).eq("driver_id", me.driver_id).is("cleared_at", null);
  await admin.from("audit_log").insert({ company_id: me.company_id, action: "driver.sos_cleared", details: { driver: me.driver_id, by: "driver" } });
}

// Cabs on each rank: this firm's other drivers who are ON and sent a position in the last 10 minutes, counted
// within a rank's length of its point (about 60 m, plus 6 m a space). Only numbers go back, never who or where.
async function rankCabs(me: Me, ranks: unknown) {
  const list = (Array.isArray(ranks) ? ranks : []).slice(0, 60).map((r) => r as Record<string, unknown>)
    .map((r) => ({ c: String(r.c ?? "").slice(0, 20), lat: Number(r.lat), lng: Number(r.lng), n: Math.min(Math.max(Number(r.n) || 0, 0), 60) }))
    .filter((r) => r.c && Number.isFinite(r.lat) && Number.isFinite(r.lng));
  if (!list.length) return { counts: {} };
  const { data, error } = await admin.from("drivers").select("live_lat, live_lng").eq("company_id", me.company_id).eq("active", true)
    .neq("status", "off today").neq("id", me.driver_id).not("live_lat", "is", null).gt("live_at", new Date(Date.now() - 10 * 60000).toISOString());
  if (error) throw error;
  const R = 6371000, rad = (d: number) => d * Math.PI / 180;
  const m = (a: number, b: number, c: number, d: number) => { const x = rad(d - b) * Math.cos(rad((a + c) / 2)), y = rad(c - a); return Math.sqrt(x * x + y * y) * R; };
  const counts: Record<string, number> = {};
  for (const r of list) counts[r.c] = (data ?? []).filter((d) => m(r.lat, r.lng, Number(d.live_lat), Number(d.live_lng)) <= 60 + 6 * r.n).length;
  return { counts };
}

// How busy a rank is (076), told by a driver who is on it. Drivers of every firm see the rank, the state and the time,
// never who sent it. The rank's own point comes from the app's list, so the check is that the driver is by it.
async function rankReports() {
  const { data, error } = await admin.rpc("rank_reports_live");
  if (error) throw error;
  return { reports: data ?? {} };
}
async function rankReport(p: Record<string, unknown>, me: { company_id: string; driver_id: string } | null, code: string | null) {
  const rank = String(p.rank ?? ""), state = String(p.state ?? "");
  if (!/^TR\d{1,6}$/.test(rank) || !["moving", "slow", "waiting"].includes(state)) throw new Bad("Not found.");
  const [la, ln, ra, rn] = [p.lat, p.lng, p.rlat, p.rlng].map((x) => x == null ? NaN : Number(x));
  if (![la, ln, ra, rn].every(Number.isFinite)) throw new Bad("Can't tell where you are yet.");
  const x = (ln - rn) * Math.cos(la * Math.PI / 180), y = la - ra;
  if (Math.sqrt(x * x + y * y) * 111320 > 450) throw new Bad("You need to be at the rank to say how busy it is.");
  const { error } = await admin.rpc("rank_report_save", { p_company: me?.company_id ?? null, p_driver: me?.driver_id ?? null, p_code: code, p_rank: rank, p_state: state });
  if (error) throw new Bad(clean(error.message));
  return await rankReports();
}

// Busy-area heat map (074): the demand spots near the driver, each with the number of other cabs within about half a
// mile: drivers ON in this driver's own firms, and TaxiCode drivers who share their location (never names or cabs).
async function demand(p: Record<string, unknown>, firms: { company_id: string; driver_id: string }[], myCode: string | null) {
  const at = { lat: Number(p.lat), lng: Number(p.lng) };
  if (!(at.lat > 49 && at.lat < 61 && at.lng > -9 && at.lng < 3)) throw new Bad("Can't tell where you are yet.");
  const r = await demandNear(at);
  const since = new Date(Date.now() - 10 * 60000).toISOString(), cabs: { lat: number; lng: number; tc: string | null }[] = [];
  const mine = new Set(firms.map((f) => f.driver_id));
  if (firms.length) {
    const { data } = await admin.from("drivers").select("id, live_lat, live_lng, taxicode").in("company_id", firms.map((f) => f.company_id)).eq("active", true)
      .neq("status", "off today").not("live_lat", "is", null).gt("live_at", since);
    for (const d of data ?? []) if (!mine.has(d.id) && (!myCode || d.taxicode !== myCode)) cabs.push({ lat: Number(d.live_lat), lng: Number(d.live_lng), tc: d.taxicode ?? null });
  }
  const { data: tcs } = await admin.from("taxicodes").select("code, live_lat, live_lng").eq("share_location", true).neq("state", "OF")
    .not("live_lat", "is", null).gt("live_at", since);
  const seen = new Set(cabs.map((c) => c.tc).filter(Boolean));
  for (const t of tcs ?? []) if (t.code !== myCode && !seen.has(t.code)) cabs.push({ lat: Number(t.live_lat), lng: Number(t.live_lng), tc: t.code });
  const R = 6371000, rad = (d: number) => d * Math.PI / 180;
  const m = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => { const x = rad(b.lng - a.lng) * Math.cos(rad((a.lat + b.lat) / 2)), y = rad(b.lat - a.lat); return Math.sqrt(x * x + y * y) * R; };
  const spots = r.spots.map((s) => { const n = cabs.filter((c) => m(s, c) <= 800).length; return { ...s, miles: Math.round(s.miles * 10) / 10, cabs: n, score: spotScore(s, n) }; })
    .sort((a, b) => b.score - a.score);
  return { ...r, spots, at: new Date().toISOString() };
}

async function wayThere(p: { points?: unknown; turns?: unknown; heading?: unknown }, who: string) {
  const points = places(p.points);
  if (!points) throw new Bad("Can't find the way there.");
  return { route: await trafficRoute(who, points, { turns: p.turns === true, heading: typeof p.heading === "number" ? p.heading : null }) };
}

/** The fare of a ride that began with a scan (112), and its receipt. key: the driver's own, when TaxiCode keeps the receipts. */
async function scanFare(code: string, key: string | null, p: any) {
  const pence = p.fare_pence == null ? null : Number(p.fare_pence);
  if (!UUID.test(String(p.id ?? "")) || pence !== null && !Number.isInteger(pence)) throw new Bad("Type the fare.");
  const { data: ride, error } = await admin.rpc("cab_ride_fare", { p_code: code, p_id: p.id, p_pence: pence, p_paid: p.paid ?? null });
  if (error) { if (error.code === "P0001") throw new Bad(error.message); throw error; }
  if (!ride) throw new Bad("This ride can't be changed any more.");
  if (pence === null) return { ok: true, receipt: false };
  try {   // the fare is kept even if the receipt can't be made
    const { data: t } = await admin.from("taxicodes").select("sticker").eq("code", code).single();
    const me = key ? (await fanThere("fan_view", t?.sticker, ride.device).catch(() => null))?.me
      : (await admin.from("taxicode_fans").select("name,email").eq("code", code).eq("device", ride.device).maybeSingle()).data;
    const q = { trip_at: ride.started_at, dropoff: ride.dropoff, passenger: me?.name, email: me?.email, fare_pence: pence, paid: p.paid };
    const made: any = key ? await receiptThere(key, q) : await receiptMake(admin, code, q);
    const url = made?.receipt?.url ?? (key && (await papersThere(key))?.receipts?.find((r: any) => r.id === made?.receipt?.id)?.url);
    if (!/^https:\/\//.test(url ?? "")) throw new Error("no address for it");
    await admin.rpc("cab_ride_receipt", { p_code: code, p_id: p.id, p_pence: pence, p_url: url });
    return { ok: true, receipt: true };
  } catch (e) { console.error("scan receipt:", (e as Error).message); return { ok: true, receipt: false }; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const p = await req.json();
    const a = String(p.action ?? "home");
    if (a === "heat") return json({ points: await londonHeat() });   // public TfL data: the heat map on the Map tab
    if (a === "places") return json(await nearbyPlaces(Number(p.lat), Number(p.lng)));   // chargers and cab shelters (OpenStreetMap), no key needed
    if (a === "remind") {   // the 5-minute schedule (066), with the key from the database vault; nobody else
      const key = req.headers.get("x-watch-key") ?? "";
      const { data: ok } = key.length >= 32 ? await admin.rpc("job_reminders_key_ok", { p_key: key }) : { data: false };
      if (ok !== true) return json({ error: "Not allowed" }, 403);
      const r = await remindJobs(admin);
      if (r.due) console.log("job reminders:", JSON.stringify(r));
      // TaxiCode drivers' own bookings, document dates and own airport pickups (069): each on its own, so one can't stop the others
      const there = await following(admin);
      if (there) later(followTaxiCode(admin, true));   // 088: in case TaxiCode's own message was missed
      // while TaxiCode is followed, drivers' own bookings are there, and one question gives the alerts for both of these
      const own = await (there ? alertsThere(admin, true) : remindOwn(admin)).catch((e) => ({ error: String(e?.message ?? e) }));
      const cover = there ? {} : await passDue(admin).catch((e) => ({ error: String(e?.message ?? e) }));   // 091
      const passes = await cabPassDue(admin).catch((e) => ({ error: String(e?.message ?? e) }));   // 092
      const docs = await docAlerts(admin).catch((e) => ({ error: String(e?.message ?? e) }));
      const flights = await watchOwnFlights(admin, there ? flightsThere : undefined).catch((e) => ({ error: String(e?.message ?? e) }));
      for (const [k, v] of Object.entries({ own, cover, passes, docs, flights })) if ((v as any).due || (v as any).told || (v as any).error) console.log(`${k}:`, JSON.stringify(v));
      // jobs for later from a linked system (089): Busy when it's nearly time, and an alert. Nothing about the job is known here.
      const { data: soon } = await admin.rpc("partner_call_reminders");
      for (const x of (soon ?? []) as { code: string }[]) await pushTaxicode(admin, x.code, { title: "⏰ Your booked job is coming up", body: "Tap to see it in TaxiDesk.", tag: "dispatch", urgent: true }).catch((e) => console.error("due push", e?.message));
      return json({ ...r, own, cover, passes, docs, flights });
    }
    let me: Me | undefined, all: Firm[] | null = null, tc: TcInfo | null = null;
    if (p.t != null) {
      // One driver app (064): signed in with their TaxiCode, the driver works for every firm they said Yes to.
      // Following the TaxiCode server (088): it says whether the sign-in is good, and keeps the answers, details, status and position.
      const key = String(p.t ?? ""), [got, there] = await Promise.all([admin.rpc("driver_by_taxicode", { p_key: key }), following(admin, key)]);
      let who = got.data;
      if (there && !(there.fresh && who)) who = await signedIn(admin, key, there.fresh, !!who) ? (await admin.rpc("driver_by_taxicode", { p_key: key })).data : null;
      if (!who) return json({ error: "Please sign in again with your TaxiCode." }, 401);
      tc = { code: who.code, name: who.name, asks: who.asks ?? [], joins: who.joins ?? [] };
      all = [...((who.firms ?? []) as Firm[])];
      // A firm's own driver link on the same phone (a firm that didn't add them by TaxiCode) joins the list.
      if (p.k) {
        const { data: w } = await admin.rpc("driver_by_key", { p_key: String(p.k) });
        const x = (w as Me[] | null)?.[0];
        if (x && !all.some((f) => f.company_id === x.company_id)) {
          const { data: co } = await admin.from("companies").select("name").eq("id", x.company_id).single();
          all.push({ ...x, firm: co?.name ?? "" });
        }
      }
      me = all.find((f) => f.company_id === String(p.firm ?? "")) ?? (all.length === 1 ? all[0] : undefined);
      if (a === "tc_answer" || a === "tc_join") {   // Yes or No to a firm asking to add them (065), or joining one themselves (082)
        if (!UUID.test(String((a === "tc_join" ? p.company : p.request) ?? ""))) throw new Bad("Request not found.");
        if (there) await (a === "tc_join" ? driverJoins(admin, key, String(p.company)) : driverDoes(admin, key, { action: "answer", request: String(p.request), yes: p.yes === true }));
        const { data, error } = there ? { data: { status: a === "tc_join" || p.yes === true ? "yes" : "no" }, error: null } : a === "tc_join" ? await admin.rpc("taxicode_app_join", { p_key: String(p.t), p_company: String(p.company) })
          : await admin.rpc("taxicode_app_answer", { p_key: String(p.t), p_request: String(p.request), p_yes: p.yes === true });
        if (error) throw new Bad(clean(error.message));
        const { data: again } = await admin.rpc("driver_by_taxicode", { p_key: String(p.t) });
        const firms = (again?.firms ?? []) as Firm[];
        // joining a firm whose system rings drivers switches those calls on, in the same tap (082)
        if (there && a === "tc_join") for (const f of firms) if (f.company_id === String(p.company)) await admin.rpc("partner_call_agree", { p_company: f.company_id, p_driver: f.driver_id, p_yes: true });
        return json({ answer: data, ...(await everyHome({ code: again.code, name: again.name, asks: again.asks ?? [], joins: again.joins ?? [] }, firms)) });
      }
      if (a === "signout") { await lineTrip(all, null).catch((e) => console.error("trip", e?.message)); await admin.rpc("taxicode_app_signout", { p_key: String(p.t) }); if (there) await signOutThere(key).catch(() => console.error("taxicode server: sign-out not passed on")); return json({ ok: true }); }
      // going ON or OFF, alerts, SOS and position count for every firm at once
      if (there && a === "home") later(stateThere(admin, who.code));   // a job or the office may have changed it
      if (a === "status") {
        for (const f of all) await setStatus(f, !!p.on, p.busy === true);
        if (there) {
          const state = !p.on ? "OF" : p.busy === true ? "BY" : "OW";
          await admin.rpc("taxicode_set_state", { p_code: who.code, p_state: state });   // they may have been ON at a firm already, with nothing to change
          await stateThere(admin, who.code, (who.firms ?? []).length ? undefined : { key, state }).catch((e) => console.error("taxicode server: status not passed on:", e.message));
        }
        return json(await everyHome(tc, all));
      }
      if (a === "callacab") {   // yes only where the firm has it on; stopping is everywhere
        for (const f of all) if (p.yes !== true || (await callacab(f)).on) await callacabAgree(f, p.yes === true);
        return json(await everyHome(tc, all));
      }
      if (a === "line_agree") { for (const f of all) if (p.yes !== true || (await lines(f, null)).on) await lineAgree(f, p.yes === true); return json(await everyHome(tc, all)); }
      if (a === "line_towards") { await lineTowards(all, p.towards); return json(await everyHome(tc, all)); }
      if (a === "line_trip") return json({ ok: await lineTrip(all, p.trip), ...(await everyHome(tc, all)) });
      if (a === "line_get" || a === "line_set" || a === "offer_get" || a === "inbox_get") return json(await lineAct(all, a, p));
      if (a === "walkie_get" || a === "walkie_heard" || a === "walkie_say") return json(await walkieAct(all, a, p));
      if (a === "asks_get") { const { data, error } = await admin.rpc("cab_asks_open", { p_code: who.code }); if (error) throw error;
        const due = await admin.rpc("cab_rides_due", { p_code: who.code }); if (due.error) console.error("scan rides:", due.error.message);
        return json({ asks: data ?? [], due: due.data ?? [] }); }
      if (a === "asks_fare") return json(await scanFare(who.code, there ? key : null, p));
      if (a === "asks_set") {
        if (!UUID.test(String(p.id ?? "")) || !["on_board", "noted", "linked", "no", "done"].includes(String(p.to))) throw new Bad("Not found.");
        const { data, error } = await admin.rpc("cab_ask_set", { p_code: who.code, p_id: p.id, p_to: p.to }); if (error) throw error; return json(data);
      }
      if (["chats_get", "chat_open", "chat_say", "chat_voice", "chat_set"].includes(a)) return json(await chatDriver(admin, who.code, a, p));
      if (a === "ring") return json({ ring: await ringing(all) });
      if (a === "ring_reply") return json(await ringReply(all, p));
      if (a === "pax_ring") return json(await paxRing(all, p));
      if (a === "call_translate") return json(await callTranslate(all, p));
      if (a === "push_on") { await pushOnAll(all, p.sub); await pushOnTc(tc.code, p.sub); return json({ ok: true }); }
      if (a === "push_off") {
        for (const f of all) await admin.from("driver_push").delete().eq("endpoint", String(p.endpoint ?? "")).eq("company_id", f.company_id).eq("driver_id", f.driver_id);
        await admin.from("taxicode_push").delete().eq("endpoint", String(p.endpoint ?? "")).eq("code", tc.code);
        return json({ ok: true });
      }
      if (a === "location") {
        let ok = false;
        if (there) {   // sharing off on TaxiCode: no firm they joined with it gets their position
          later(placeThere(key, Number(p.lat), Number(p.lng)));
          const { data: t } = await admin.from("taxicodes").select("share_location").eq("code", who.code).maybeSingle();
          if (t?.share_location !== true) all = all.filter((f) => !(who.firms ?? []).some((x: Firm) => x.company_id === f.company_id));
        }
        for (const f of all) { const { data } = await admin.rpc("driver_app_location", { p_company: f.company_id, p_driver: f.driver_id, p_lat: Number(p.lat), p_lng: Number(p.lng) }); ok ||= data === true; }
        return json({ ok });
      }
      if (a === "sos") { if (!all.length) throw new Bad("No firm has added you yet. Phone 999."); let r = {}; for (const f of all) r = await sos(f, p).catch((e) => (e instanceof Bad ? r : Promise.reject(e))); return json({ ...r, ok: true, ...(await everyHome(tc, all)) }); }
      if (a === "sos_ok") { for (const f of all) await sosOk(f); return json(await everyHome(tc, all)); }
      if (a === "route") return json(await wayThere(p, who.code));
      if (a === "demand") return json(await demand(p, all, who.code));
      if (a === "rank_reports") return json(await rankReports());
      if (a === "rank_report") return json(await rankReport(p, me ?? all[0] ?? null, who.code));
      if (a === "perks") return json({ perks: (await admin.rpc("taxicode_perks_live")).data ?? [] });
      if (a === "perk_tap") { if (UUID.test(String(p.id ?? ""))) await admin.rpc("taxicode_perk_tap", { p_id: String(p.id) }); return json({ ok: true }); }
      if (a === "home") return json(await everyHome(tc, all, here(p)));
      if (a === "diary") return json(await diary(all));
      // TaxiCode driver tools (069): only this TaxiCode's own rows, and the firm rows that joined through it (who.firms)
      const tcFirms = (who.firms ?? []) as Firm[], code = who.code as string;
      const tools = async (r: unknown) => {
        const [view, papers, diary] = await Promise.all([toolsView(admin, code, there ? reportThere(admin, key, code, 5000) : undefined), there ? papersThere(key) : null, there ? diaryThere(admin, key, code) : null]);
        // requests waiting for a yes or no: is the driver free then? (108)
        const own = (diary?.own ?? view.own) as any[], asked = own.filter((o) => o.status === "asked").slice(0, 50);
        if (asked.length) (await fits(admin, code, asked.map((o) => o.pickup_at), ownOf(own)).catch(() => [])).forEach((f, i) => { asked[i].fit = f; });
        if (!there) return json({ ...(r as object), tools: view });
        const { footer = null, ...lists } = papers ?? { receipts: [], invoices: [], accounts: [], papers_missing: true };
        return json({ ...(r as object), tools: { ...view, ...diary, ...lists, profile: { ...view.profile, receipt_footer: footer } } });
      };
      if (a === "history") return json(await pastJobs(admin, all, p, { code, there: there ? reportThere(admin, key, code) : undefined }));
      if (a === "tools") return tools({});
      if (there) {   // their own bookings, favourites and the drivers they share work with are kept on TaxiCode
        const r = await ownThere(key, a, p);
        if (r) { later(alertsThere(admin)); return tools(r); }   // the other driver hears at once
        if (a === "remind_set") {
          const set = await remindSet(admin, code, tcFirms, p.mins);   // firms' jobs are reminded from here
          await workThere(key, set); return tools(set);
        }
        if (a === "profile_save" && typeof p.profile?.cover_auto === "boolean") { await workThere(key, { cover_auto: p.profile.cover_auto }); delete p.profile.cover_auto; }
      }
      if (a === "own_add") return tools(await ownAdd(admin, code, p));
      if (a === "own_edit") return tools(await ownEdit(admin, code, String(p.id ?? ""), p));
      if (a === "own_set") return tools(await ownSet(admin, code, String(p.id ?? ""), String(p.status ?? ""), p.all === true));
      if (a === "own_answer") return tools(await ownAnswer(admin, code, String(p.id ?? ""), p.yes === true, p.cover === true));
      if (a === "remind_set") return tools(await remindSet(admin, code, tcFirms, p.mins));
      if (there && (a === "docs_save" || a === "langs_save")) {
        const docs = Object.fromEntries(Object.entries(p.docs ?? {}).filter(([k]) => k in DOCS));
        const details = a === "docs_save" ? docs : { langs: Array.isArray(p.langs) ? p.langs.slice(0, 60).map(String) : [] };
        if (Object.keys(details).length) await driverDoes(admin, key, { action: "save", details });
        // service and road tax dates, and whether to send alerts, are still TaxiDesk's
        return tools(a === "docs_save" ? await docsSave(admin, code, tcFirms, Object.fromEntries(Object.entries(p.docs ?? {}).filter(([k]) => !(k in DOCS)))) : { ok: true });
      }
      if (a === "docs_save") return tools(await docsSave(admin, code, tcFirms, p.docs ?? {}));
      if (a === "langs_save") return tools(await langsSave(admin, code, p.langs));   // 080
      if (there) {   // their earnings, receipts and invoices are kept on TaxiCode
        if (a === "log_add") { await logAddThere(key, p); return tools({ ok: true }); }
        if (a === "log_remove") { await logRemoveThere(key, p.id); return tools({ ok: true }); }
        if (a === "log_list") return json(await logListThere(key, p.year));
        if (a === "earn_list") return json(await earnList(admin, code, p, reportThere(admin, key, code)));
        if (a === "earn_add") return json(await takingsThere(key, earnRows(code, p.rows)));
        if (a === "earn_fix") { await earnFixThere(key, p); return tools({ ok: true }); }
        if (a === "receipt_make") return tools(await receiptThere(key, p));
        if (a === "invoice_make") return tools(await invoiceThere(key, p));
        if (a === "receipt_email" || a === "invoice_email") return tools(await paperMailThere(key, a, p));
        if (a === "profile_save" && "receipt_footer" in (p.profile ?? {})) {
          const { receipt_footer, ...rest } = p.profile;
          await footerThere(key, receipt_footer);
          return tools(await profileSave(admin, code, rest));
        }
      }
      if (a === "log_add") return tools(await logAdd(admin, code, p));
      if (a === "log_remove") return tools(await logRemove(admin, code, String(p.id ?? "")));
      if (a === "log_list") return json(await logList(admin, code, p.year));
      if (a === "earn_list") return json(await earnList(admin, code, p));
      if (a === "earn_add") return json(await earnAdd(admin, code, p.rows));
      if (a === "earn_fix") return tools(await earnFix(admin, code, p));
      if (a === "rating_hide") return tools(await ratingHide(admin, code, String(p.id ?? ""), p.hidden === true));
      // 071: profile, shared work between drivers, receipts and invoices
      if (a === "profile_save") return tools(await profileSave(admin, code, p.profile ?? {}));
      if (a === "face_photo") return tools(await facePhoto(admin, code, p.photo));
      if (a === "mate_ask") return tools(await mateAsk(admin, code, p.code));
      if (a === "mate_answer") return tools(await mateAnswer(admin, code, p.code, p.yes === true));
      if (a === "mate_remove") return tools(await mateRemove(admin, code, p.code));
      if (a === "going_share") return tools(await goingShare(admin, code, p.going));
      if (a === "own_pass") return tools(await ownPass(admin, code, p.id, p.to));
      if (a === "pass_cancel") return tools(await passCancel(admin, code, p.id, p.no === true));
      if (a === "receipt_make") return tools(await receiptMake(admin, code, p));
      if (a === "receipt_email") return tools(await receiptEmail(admin, code, p.id, p.email));
      if (a === "invoice_make") return tools(await invoiceMake(admin, code, p));
      if (a === "invoice_email") return tools(await invoiceEmail(admin, code, p.id, p.email));
      if (a === "card_oauth_finish") {   // back from SumUp: the firm the login was started for, if it's one of theirs
        const firm = await cardOauthFirm(admin, p.state);
        me = all.find((f) => f.company_id === firm) ?? me;
      }
      if (!me) throw new Bad(all.length ? "Choose a firm first." : "No firm has added you yet.");
    } else {
      const { data: who } = await admin.rpc("driver_by_key", { p_key: String(p.k ?? "") });
      me = (who as Me[] | null)?.[0];
    }
    if (!me) return json({ error: "This link doesn't work any more. Ask the office for a new one." }, 401);
    if (a === "diary") return json(await diary([{ ...me, firm: "" }]));
    if (a === "history") return json(await pastJobs(admin, [me], p));
    if (a === "line_trip") return json({ ok: await lineTrip([me], p.trip), home: await home(me) });
    if (a === "line_get" || a === "line_set" || a === "offer_get" || a === "inbox_get") return json(await lineAct([me], a, p));
    if (a === "walkie_get" || a === "walkie_heard" || a === "walkie_say") return json(await walkieAct([me], a, p));
    if (a === "ring") return json({ ring: await ringing([me]) });
    if (a === "ring_reply") return json(await ringReply([me], p));
    if (a === "pax_ring") return json(await paxRing([me], p));
    if (a === "call_translate") return json(await callTranslate([me], p));
    if (a === "callacab") { if (p.yes === true && !(await callacab(me)).on) throw new Bad("Your firm hasn't switched this on."); await callacabAgree(me, p.yes === true); }
    else if (a === "line_agree") { if (p.yes === true && !(await lines(me, null)).on) throw new Bad("These calls aren't switched on for you yet."); await lineAgree(me, p.yes === true); }
    else if (a === "line_towards") await lineTowards([me], p.towards);
    else if (a === "status") await setStatus(me, !!p.on, p.busy === true);
    else if (a === "accept" || a === "decline") { const r = await answer(me, String(p.offer ?? ""), a === "accept"); return json({ ...r, home: await home(me) }); }
    else if (a === "inbox_take" || a === "inbox_no") { const r = await inboxAnswer(me, String(p.cab ?? ""), a === "inbox_take"); return json({ ...r, home: await home(me) }); }
    else if (a === "counter") { const r = await counter(me, String(p.offer ?? ""), Number(p.pence), String(p.note ?? "")); return json({ ...r, home: await home(me) }); }
    else if (a === "bid") {
      if (!UUID.test(String(p.bid ?? ""))) throw new Bad("Not found.");
      const pence = p.pence == null ? null : Math.round(Number(p.pence));
      const { error } = await admin.rpc("driver_bid", { p_company: me.company_id, p_driver: me.driver_id, p_bid: String(p.bid),
        p_action: String(p.answer ?? ""), p_pence: pence, p_note: String(p.note ?? "").slice(0, 200) });
      if (error) throw new Bad(clean(error.message));
    }
    // 092: a job the office gave them: pass it on, stop asking, take one a driver in their club is passing on, or give it back
    else if (a === "cab_pass") return json({ ...await cabPass(admin, me, p.cab, p.to), home: await home(me) });
    else if (a === "cab_pass_stop") return json({ ...await cabPassStop(admin, me, p.cab), home: await home(me) });
    else if (a === "cab_pass_answer") return json({ ...await cabPassAnswer(admin, me, p.pass, p.yes === true), home: await home(me) });
    else if (a === "cab_back") return json({ ...await cabHandBack(admin, me, p.cab), home: await home(me) });
    else if (a === "step") await step(me, String(p.cab ?? ""), String(p.step ?? ""), p);
    else if (a === "location") {
      const { data } = await admin.rpc("driver_app_location", { p_company: me.company_id, p_driver: me.driver_id, p_lat: Number(p.lat), p_lng: Number(p.lng) });
      return json({ ok: data === true });
    }
    else if (a === "sos") { const r = await sos(me, p); return json({ ...r, home: await home(me) }); }
    else if (a === "sos_ok") await sosOk(me);
    else if (a === "route") return json(await wayThere(p, me.driver_id));
    else if (a === "demand") return json(await demand(p, [me], null));
    else if (a === "rank_reports") return json(await rankReports());
    else if (a === "rank_report") return json(await rankReport(p, me, null));
    else if (a === "news" || a === "trains" || a === "busy") {
      const at = { lat: Number(p.lat), lng: Number(p.lng) };
      if (!(at.lat > 49 && at.lat < 61 && at.lng > -9 && at.lng < 3)) throw new Bad("Can't tell where you are yet.");
      if (a === "busy") return json(await busyNear(at));
      return json(a === "news" ? await newsNear(at) : { train: await trainsAt(at).catch(() => null) });
    }
    else if (a === "radio") return json(await radioPass(me.company_id, `driver-${me.driver_id}`, me.name || "Driver"));
    else if (a === "card") return json(await cardStatus(admin, me, all ?? undefined));
    else if (a === "card_link") return json(await cardLink(admin, me, p.key, all ?? undefined));
    else if (a === "card_pair") return json(await cardPair(admin, me, p.code, all ?? undefined));
    else if (a === "card_solo") return json(await cardSolo(admin, me));
    else if (a === "card_unlink") return json(await cardUnlink(admin, me, all ?? undefined));
    else if (a === "card_oauth_start") return json(await cardOauthStart(admin, me, p.from ?? p.app));
    else if (a === "card_oauth_finish") return json(await cardOauthFinish(admin, me, p.code, p.state, all ?? undefined));
    else if (a === "card_charge") return json(await cardCharge(admin, me, p.cab, p.pence, p.split_total, { tip: p.tip, ask: p.ask_tip === true }));
    else if (a === "card_check") return json(await cardCheck(admin, me, p.id));
    else if (a === "card_ask") return json(await cardAsk(admin, me, p.cab, p.pence));
    else if (a === "card_cancel") return json(await cardCancel(admin, me, p.id));
    else if (a === "rank_cabs") return json(await rankCabs(me, p.ranks));
    else if (a === "away_add") await awayAdd(me, p);
    else if (a === "away_remove") await awayRemove(me, String(p.id ?? ""));
    else if (a === "tour_translate") {
      const to = String(p.to ?? ""), text = String(p.text ?? "").trim().slice(0, 600);
      if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(to) || !text) throw new Bad("Nothing to translate.");
      if (!canTranslateText()) throw new Bad("Translation isn't set up.");
      return json({ text: await translateText(text, to) });
    }
    else if (a === "translate") return json(await translate(p));
    else if (a === "ads") return json(await passengerAds(me.company_id));
    else if (a === "pax_link") return json(await paxLink(me, String(p.lang ?? "")));
    else if (a === "pax_poll") return json(await paxPoll(me, Number(p.since) || 0));
    else if (a === "pax_say") return json(await paxSay(me, p));
    else if (a === "pax_end") { await admin.from("pax_links").update({ expires_at: new Date().toISOString() }).eq("company_id", me.company_id).eq("driver_id", me.driver_id).gt("expires_at", new Date().toISOString()); return json({ ok: true }); }
    else if (a === "ad_seen") {
      const ids = (Array.isArray(p.ids) ? p.ids : []).map(String).filter((x: string) => /^[\w-]{1,40}$/.test(x)).slice(0, 50);
      if (ids.length) await admin.rpc("count_ad_views", { c: me.company_id, ids });
      return json({ ok: true });
    }
    else if (a === "push_on") { await pushOn(me, p.sub); return json({ ok: true }); }
    else if (a === "remind_set") await remindSetFirm(admin, me, p.mins);   // a firm's own link: that firm's jobs
    else if (a === "push_off") { await admin.from("driver_push").delete().eq("endpoint", String(p.endpoint ?? "")).eq("company_id", me.company_id).eq("driver_id", me.driver_id); return json({ ok: true }); }
    else if (a === "boss_keep") { const r = await bossAllocate(me, String(p.cab ?? ""), me.driver_id); return json({ ...r, home: await home(me) }); }
    else if (a === "boss_give") { const r = await bossAllocate(me, String(p.cab ?? ""), String(p.driver ?? "")); return json({ ...r, home: await home(me) }); }
    else if (a === "boss_offer") { const r = await bossOffer(me, String(p.cab ?? "")); return json({ ...r, home: await home(me) }); }
    else if (a === "boss_pick") { const r = await bossPick(me, String(p.offer ?? "")); return json({ ...r, home: await home(me) }); }
    else if (a === "boss_ask") { const r = await bossAsk(me, String(p.enquiry ?? ""), Number(p.pence)); return json({ ...r, home: await home(me) }); }
    else if (a === "boss_quote") { const r = await bossQuote(me, String(p.enquiry ?? ""), p.bids, Number(p.pence), String(p.note ?? "")); return json({ ...r, home: await home(me) }); }
    else if (a !== "home") return json({ error: "Unknown action" }, 400);
    return json(all ? { ...(await everyHome(tc!, all)) } : await home(me, a === "home" ? here(p) : undefined));
  } catch (e) {
    if (e instanceof ThereError) return json({ error: e.message }, e.status === 503 ? 503 : 400);
    if (e instanceof CardError && e.code) return json({ error: e.message, code: e.code }, 400);
    if (e instanceof Bad || e instanceof ShowError || e instanceof CardError || e instanceof ToolError || e instanceof MoreError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Something went wrong, please try again." }, 500);
  }
});

// Adverts on the passenger screen (068): only while the firm has them switched on, and only ones not past their date.
async function passengerAds(company: string) {
  const { data: co } = await admin.from("companies").select("settings").eq("id", company).single();
  const pa = co?.settings?.passenger_ads, today = new Date().toISOString().slice(0, 10);
  if (!pa?.on) return { ads: [] };
  const ads = (Array.isArray(pa.ads) ? pa.ads : []).filter((x: any) => x?.id && x?.text && (!x.until || String(x.until) >= today)).slice(0, 20)
    .map((x: any) => ({ id: String(x.id).slice(0, 40), text: String(x.text).slice(0, 90), sub: String(x.sub ?? "").slice(0, 70),
      image: /^https:\/\//.test(String(x.image ?? "")) ? String(x.image).slice(0, 500) : null }));
  return { ads };
}

// The passenger talks from their own phone (072): the tablet's QR code opens web/talk.html with this link's code.
// One live link per driver, reused while the passenger screen stays open; it ends when it closes (pax_end) or after 6 hours.
const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
async function liveLink(me: Me) {
  const { data } = await admin.from("pax_links").select("id,token,pax_lang,drv_lang").eq("company_id", me.company_id).eq("driver_id", me.driver_id)
    .gt("expires_at", new Date(Date.now() + 10 * 60_000).toISOString()).order("created_at", { ascending: false }).limit(1);
  return data?.[0] as { id: string; token: string; pax_lang: string | null; drv_lang: string } | undefined;
}
async function paxLink(me: Me, lang: string) {
  const drv_lang = LANG.test(lang) ? lang : "en-GB";
  const had = await liveLink(me);
  if (had) {
    if (had.drv_lang !== drv_lang) await admin.from("pax_links").update({ drv_lang }).eq("id", had.id).eq("company_id", me.company_id);
    return { token: had.token, pax_lang: had.pax_lang };
  }
  // ended links and their conversations go a day later
  await admin.from("pax_links").delete().eq("company_id", me.company_id).lt("expires_at", new Date(Date.now() - 864e5).toISOString());
  const b = crypto.getRandomValues(new Uint8Array(24));
  const token = btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const { error } = await admin.from("pax_links").insert({ company_id: me.company_id, driver_id: me.driver_id, token, drv_lang });
  if (error) throw error;
  return { token, pax_lang: null };
}
async function paxPoll(me: Me, since: number) {
  const l = await liveLink(me);
  if (!l) return { msgs: [], pax_lang: null, token: null };
  const { data } = await admin.from("pax_msgs").select("id,text,heard,lang,quick").eq("company_id", me.company_id).eq("link_id", l.id)
    .eq("who", "pax").gt("id", since).order("id").limit(20);
  return { msgs: data ?? [], pax_lang: l.pax_lang, token: l.token };   // the token: a link made or ended on their other device changes the code on this one
}
async function paxSay(me: Me, p: Record<string, unknown>) {
  const l = await liveLink(me);
  const text = String(p.text ?? "").trim().slice(0, 1200);
  if (!l || !l.pax_lang || !text) return { ok: false };      // nobody on a phone: nothing to send
  await admin.from("pax_msgs").insert({ company_id: me.company_id, link_id: l.id, who: "drv", text, heard: String(p.heard ?? "").slice(0, 1200) || null, lang: l.pax_lang });
  return { ok: true };
}
