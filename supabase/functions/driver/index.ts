// TaxiDesk driver app (no staff login: each driver has a personal link key from the office).
// Every request is a POST {k, action, ...}. The key decides the company and driver; nothing else in the request can.
//   home                          → the driver, open offers, jobs and rota
//   status {on}                   → available / off today
//   accept {offer} / decline {offer}     → Accept means "I can do it"; the office gives the job (unless "first to accept" is on)
//   counter {offer, pence, note}          → offer your own price for a job
//   bid {bid, answer: accept|counter|decline|withdraw, pence, note}   → price an enquiry before it's quoted
//   step {cab, step}              → on_way, arrived, pob, done, no_show
//   location {lat, lng}           → while ON, or a job is allocated (office map)
//   sos {lat, lng}               → SOS: the office sees it at once, the firm's other drivers get an alert (migration 044); again to update where
//   sos_ok                        → the driver is OK: the SOS ends
//   news {lat, lng}               → road problems, events finishing and trains due near the driver (_shared/news.ts)
//   trains {lat, lng}             → just the trains due at the station the driver is at (for arrival alerts)
//   rank_cabs {ranks: [{c, lat, lng, n}]}  → how many cabs are on each rank now: this firm's other drivers and every
//                                           TaxiCode driver sharing their location, at any firm (numbers only, no names)
//   heat                          → the heat map: busy stations, events finishing, serious road problems (_shared/heat.ts),
//                                    with how many cabs are near each busy spot
//   away_add {kind, starts_at, ends_at, note} / away_remove {id}
//   push_on {sub} / push_off {endpoint}
//   radio                         → a pass for the firm's push-to-talk radio (LiveKit room firm-<company>), or {off} if not set up
//   card                          → card payments: is SumUp linked, which Solo (never the key) (migration 045, _shared/sumup.ts)
//   card_link {key} / card_pair {code} / card_unlink   → link the driver's own SumUp account, pair their Solo
//   card_charge {cab?, pence}     → send a payment to the Solo (a job of theirs, or a street hail); card_check {id} / card_cancel {id}
//   tour_translate {text, to}     → tour guide: a place's English Wikipedia lines in the passenger's language (when that Wikipedia has none)
//   translate {audio (base64), mime, to}  → passenger translator: what was said, translated into "to" (a language code)
// The boss (a driver the owner ticked "Sees new jobs first", migration 034) also gets every job with no driver yet:
//   boss_keep {cab}               → the job is theirs
//   boss_give {cab, driver}       → straight to the driver they pick
//   boss_offer {cab}              → Find a driver: offered to the best-matched drivers, like the office's auto-offer
//   boss_pick {offer}             → give it to a driver who answered (Give job)
//   boss_ask {enquiry, pence}     → Find a driver for a price request: the drivers who are ON price it
//   boss_quote {enquiry, bids, pence, note}  → pick the drivers' prices and send the customer's price
import { createClient } from "npm:@supabase/supabase-js@2";
import { tellCustomer } from "../_shared/notify.ts";
import { pushDriver, VAPID_PUBLIC } from "../_shared/push.ts";
import { afterGiven, money, offerCab, quoteEnquiry, when } from "../_shared/offers.ts";
import { routeLine } from "../_shared/route.ts";
import { ShowError } from "../_shared/media.ts";
import { canTranslate, canTranslateText, MAX_TALK_BYTES, translateText, translateTalk } from "../_shared/translate.ts";
import { newsNear, trainsAt } from "../_shared/news.ts";
import { heatMap } from "../_shared/heat.ts";
import { radioPass } from "../_shared/radio.ts";
import { CardError, cardCancel, cardCharge, cardCheck, cardLink, cardPair, cardsForJobs, cardStatus, cardUnlink } from "../_shared/sumup.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "apikey, content-type, x-client-info, authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f-]{36}$/;
class Bad extends Error {}
const clean = (m: string) => m.replace(/^.*?ERROR:\s*/, "").replace(/^.*?: /, "");

interface Me { company_id: string; driver_id: string; phone: string; name: string }

async function home(me: Me) {
  const { data, error } = await admin.rpc("driver_home", { p_company: me.company_id, p_driver: me.driver_id });
  if (error) throw error;
  const { data: bids } = await admin.rpc("driver_bids", { p_company: me.company_id, p_driver: me.driver_id });   // empty until migration 022
  const { data: boss } = await admin.rpc("boss_jobs", { p_company: me.company_id, p_driver: me.driver_id });     // null unless ticked (034)
  const h = data as Record<string, any>;
  // the fare (with extras) of each of their jobs, and any card payment on it (045), for "Take card payment"
  const ids = (h.jobs ?? []).map((j: { id: string }) => j.id);
  const { data: fares } = ids.length ? await admin.from("booking_cabs").select("id, price_pence, extras").eq("company_id", me.company_id).eq("driver_id", me.driver_id).in("id", ids) : { data: [] };
  const fare: Record<string, number> = {};
  for (const f of fares ?? []) fare[f.id] = Number(f.price_pence ?? 0) + (Array.isArray(f.extras) ? f.extras : []).reduce((t: number, x: { pence?: number }) => t + Number(x?.pence ?? 0), 0);
  for (const j of h.jobs ?? []) j.fare_pence = fare[j.id] ?? null;
  return { ...h, bids: bids ?? [], boss: boss ?? null, push_key: VAPID_PUBLIC || null, sos: await sosList(me), cards: await cardsForJobs(admin, me) };
}

async function setStatus(me: Me, on: boolean) {
  const want = on ? "available" : "off today";
  const { data: d } = await admin.from("drivers").select("status").eq("id", me.driver_id).eq("company_id", me.company_id).single();
  if (d?.status !== want) {
    // going OFF also takes their pin off the office map
    await admin.from("drivers").update(on ? { status: want } : { status: want, live_lat: null, live_lng: null, live_at: null })
      .eq("id", me.driver_id).eq("company_id", me.company_id);
    await admin.from("audit_log").insert({ company_id: me.company_id, action: "driver.status", details: { driver: me.driver_id, from: d?.status, to: want, via: "app" } });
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

async function counter(me: Me, offer: string, pence: number, note: string) {
  if (!UUID.test(offer)) throw new Bad("Offer not found.");
  if (!Number.isFinite(pence) || pence < 100) throw new Bad("Enter your price.");
  const { data, error } = await admin.rpc("offer_counter_as_server", { p_company: me.company_id, p_offer: offer, p_phone: me.phone,
    p_pence: Math.round(pence), p_note: note.slice(0, 200) });
  if (error) throw new Bad(/function|does not exist/i.test(error.message) ? "Counter offers aren't switched on yet." : clean(error.message));
  return { result: data === "interested" ? "interested" : "gone" };
}

async function step(me: Me, cab: string, s: string) {
  if (!UUID.test(cab)) throw new Bad("Job not found.");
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
  if (!pick.length) throw new Bad("Nobody else fits this job right now (or they've all been offered it).");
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
  if (!r.asked) throw new Bad("Nobody is ON right now to price it. Try again when drivers are working.");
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
async function sos(me: Me, lat: unknown, lng: unknown) {
  const la = Number(lat), ln = Number(lng), where = Number.isFinite(la) && Number.isFinite(ln) && la > 49 && la < 61 && ln > -9 && ln < 3 ? { lat: la, lng: ln } : { lat: null, lng: null };
  const { data: open } = await admin.from("driver_alerts").select("id").eq("company_id", me.company_id).eq("driver_id", me.driver_id).is("cleared_at", null).limit(1);
  if (open?.length) {   // already sent: just the new position
    if (where.lat != null) await admin.from("driver_alerts").update({ ...where, seen_at: new Date().toISOString() }).eq("id", open[0].id).eq("company_id", me.company_id);
    return { ok: true, again: true };
  }
  const { error } = await admin.from("driver_alerts").insert({ company_id: me.company_id, driver_id: me.driver_id, ...where, seen_at: new Date().toISOString() });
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
// Cabs ON now (seen in the last 10 minutes), positions only: this firm's other drivers, plus every TaxiCode driver
// who shares their location (037: their pin is kept on their TaxiCode while they're ON at any firm). A TaxiCode driver
// who is also this firm's driver counts once; the driver asking is never counted.
async function liveCabs(me: Me): Promise<{ lat: number; lng: number }[]> {
  const since = new Date(Date.now() - 10 * 60000).toISOString();
  const [own, tc, mine] = await Promise.all([
    admin.from("drivers").select("live_lat, live_lng, taxicode").eq("company_id", me.company_id).eq("active", true)
      .neq("status", "off today").neq("id", me.driver_id).not("live_lat", "is", null).gt("live_at", since),
    admin.from("taxicodes").select("code, live_lat, live_lng").eq("share_location", true).not("live_lat", "is", null).gt("live_at", since).limit(5000),
    admin.from("drivers").select("taxicode").eq("company_id", me.company_id).eq("id", me.driver_id).maybeSingle(),
  ]);
  if (own.error) throw own.error;
  const byKey = new Map<string, { lat: number; lng: number }>();
  for (const d of own.data ?? []) byKey.set(d.taxicode ? `tc:${d.taxicode}` : `d:${byKey.size}`, { lat: Number(d.live_lat), lng: Number(d.live_lng) });
  for (const t of tc.data ?? []) if (t.code !== mine.data?.taxicode) byKey.set(`tc:${t.code}`, { lat: Number(t.live_lat), lng: Number(t.live_lng) });
  return [...byKey.values()];
}
const metres = (a: number, b: number, c: number, d: number) => {
  const rad = (x: number) => x * Math.PI / 180, x = rad(d - b) * Math.cos(rad((a + c) / 2)), y = rad(c - a);
  return Math.sqrt(x * x + y * y) * 6371000;
};

async function rankCabs(me: Me, ranks: unknown) {
  const list = (Array.isArray(ranks) ? ranks : []).slice(0, 60).map((r) => r as Record<string, unknown>)
    .map((r) => ({ c: String(r.c ?? "").slice(0, 20), lat: Number(r.lat), lng: Number(r.lng), n: Math.min(Math.max(Number(r.n) || 0, 0), 60) }))
    .filter((r) => r.c && Number.isFinite(r.lat) && Number.isFinite(r.lng));
  if (!list.length) return { counts: {} };
  const cabs = await liveCabs(me);
  const counts: Record<string, number> = {};
  for (const r of list) counts[r.c] = cabs.filter((d) => metres(r.lat, r.lng, d.lat, d.lng) <= 60 + 6 * r.n).length;
  return { counts };
}

// The heat map, with how many cabs (as above) are within half a mile of each busy spot.
async function heat(me: Me) {
  const [h, cabs] = await Promise.all([heatMap(), liveCabs(me).catch(() => [])]);
  return { ...h, hot: h.hot.map((x) => ({ ...x, cabs: cabs.filter((d) => metres(x.lat, x.lng, d.lat, d.lng) <= 800).length })) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const p = await req.json();
    const { data: who } = await admin.rpc("driver_by_key", { p_key: String(p.k ?? "") });
    const me = (who as Me[] | null)?.[0];
    if (!me) return json({ error: "This link doesn't work any more. Ask the office for a new one." }, 401);
    const a = String(p.action ?? "home");
    if (a === "status") await setStatus(me, !!p.on);
    else if (a === "accept" || a === "decline") { const r = await answer(me, String(p.offer ?? ""), a === "accept"); return json({ ...r, home: await home(me) }); }
    else if (a === "counter") { const r = await counter(me, String(p.offer ?? ""), Number(p.pence), String(p.note ?? "")); return json({ ...r, home: await home(me) }); }
    else if (a === "bid") {
      if (!UUID.test(String(p.bid ?? ""))) throw new Bad("Not found.");
      const pence = p.pence == null ? null : Math.round(Number(p.pence));
      const { error } = await admin.rpc("driver_bid", { p_company: me.company_id, p_driver: me.driver_id, p_bid: String(p.bid),
        p_action: String(p.answer ?? ""), p_pence: pence, p_note: String(p.note ?? "").slice(0, 200) });
      if (error) throw new Bad(clean(error.message));
    }
    else if (a === "step") await step(me, String(p.cab ?? ""), String(p.step ?? ""));
    else if (a === "location") {
      const { data } = await admin.rpc("driver_app_location", { p_company: me.company_id, p_driver: me.driver_id, p_lat: Number(p.lat), p_lng: Number(p.lng) });
      return json({ ok: data === true });
    }
    else if (a === "sos") { const r = await sos(me, p.lat, p.lng); return json({ ...r, home: await home(me) }); }
    else if (a === "sos_ok") await sosOk(me);
    else if (a === "news" || a === "trains") {
      const at = { lat: Number(p.lat), lng: Number(p.lng) };
      if (!(at.lat > 49 && at.lat < 61 && at.lng > -9 && at.lng < 3)) throw new Bad("Can't tell where you are yet.");
      return json(a === "news" ? await newsNear(at) : { train: await trainsAt(at).catch(() => null) });
    }
    else if (a === "radio") return json(await radioPass(me.company_id, `driver-${me.driver_id}`, me.name || "Driver"));
    else if (a === "card") return json(await cardStatus(admin, me));
    else if (a === "card_link") return json(await cardLink(admin, me, p.key));
    else if (a === "card_pair") return json(await cardPair(admin, me, p.code));
    else if (a === "card_unlink") return json(await cardUnlink(admin, me));
    else if (a === "card_charge") return json(await cardCharge(admin, me, p.cab, p.pence));
    else if (a === "card_check") return json(await cardCheck(admin, me, p.id));
    else if (a === "card_cancel") return json(await cardCancel(admin, me, p.id));
    else if (a === "rank_cabs") return json(await rankCabs(me, p.ranks));
    else if (a === "heat") return json(await heat(me));
    else if (a === "away_add") await awayAdd(me, p);
    else if (a === "away_remove") await awayRemove(me, String(p.id ?? ""));
    else if (a === "tour_translate") {
      const to = String(p.to ?? ""), text = String(p.text ?? "").trim().slice(0, 600);
      if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(to) || !text) throw new Bad("Nothing to translate.");
      if (!canTranslateText()) throw new Bad("Translation isn't set up.");
      return json({ text: await translateText(text, to) });
    }
    else if (a === "translate") return json(await translate(p));
    else if (a === "push_on") { await pushOn(me, p.sub); return json({ ok: true }); }
    else if (a === "push_off") { await admin.from("driver_push").delete().eq("endpoint", String(p.endpoint ?? "")).eq("company_id", me.company_id).eq("driver_id", me.driver_id); return json({ ok: true }); }
    else if (a === "boss_keep") { const r = await bossAllocate(me, String(p.cab ?? ""), me.driver_id); return json({ ...r, home: await home(me) }); }
    else if (a === "boss_give") { const r = await bossAllocate(me, String(p.cab ?? ""), String(p.driver ?? "")); return json({ ...r, home: await home(me) }); }
    else if (a === "boss_offer") { const r = await bossOffer(me, String(p.cab ?? "")); return json({ ...r, home: await home(me) }); }
    else if (a === "boss_pick") { const r = await bossPick(me, String(p.offer ?? "")); return json({ ...r, home: await home(me) }); }
    else if (a === "boss_ask") { const r = await bossAsk(me, String(p.enquiry ?? ""), Number(p.pence)); return json({ ...r, home: await home(me) }); }
    else if (a === "boss_quote") { const r = await bossQuote(me, String(p.enquiry ?? ""), p.bids, Number(p.pence), String(p.note ?? "")); return json({ ...r, home: await home(me) }); }
    else if (a !== "home") return json({ error: "Unknown action" }, 400);
    return json(await home(me));
  } catch (e) {
    if (e instanceof Bad || e instanceof ShowError || e instanceof CardError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Something went wrong, please try again." }, 500);
  }
});
