// TaxiDesk driver app (no staff login: each driver has a personal link key from the office).
// Every request is a POST {k, action, ...}. The key decides the company and driver; nothing else in the request can.
//   home                          → the driver, open offers, jobs and rota
//   status {on}                   → available / off today
//   accept {offer} / decline {offer}     → Accept means "I can do it"; the office gives the job (unless "first to accept" is on)
//   counter {offer, pence, note}          → offer your own price for a job
//   bid {bid, answer: accept|counter|decline|withdraw, pence, note}   → price an enquiry before it's quoted
//   step {cab, step}              → on_way, arrived, pob, done, no_show
//   location {lat, lng}           → while ON, or a job is allocated (office map)
//   away_add {kind, starts_at, ends_at, note} / away_remove {id}
//   push_on {sub} / push_off {endpoint}
import { createClient } from "npm:@supabase/supabase-js@2";
import { tellCustomer } from "../_shared/notify.ts";
import { VAPID_PUBLIC } from "../_shared/push.ts";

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
  return { ...(data as Record<string, unknown>), bids: bids ?? [], push_key: VAPID_PUBLIC || null };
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
    else if (a === "away_add") await awayAdd(me, p);
    else if (a === "away_remove") await awayRemove(me, String(p.id ?? ""));
    else if (a === "push_on") { await pushOn(me, p.sub); return json({ ok: true }); }
    else if (a === "push_off") { await admin.from("driver_push").delete().eq("endpoint", String(p.endpoint ?? "")).eq("company_id", me.company_id).eq("driver_id", me.driver_id); return json({ ok: true }); }
    else if (a !== "home") return json({ error: "Unknown action" }, 400);
    return json(await home(me));
  } catch (e) {
    if (e instanceof Bad) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Something went wrong, please try again." }, 500);
  }
});
