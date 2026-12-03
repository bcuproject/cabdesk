// CabDesk office actions that send WhatsApp messages: job offers to drivers, quotes to customers.
// The logged-in user's own access decides what they can touch (row-level security); the message always goes
// out on the line of the company that owns the job.
import { inWindow, WhatsAppClient, WhatsAppError } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { tellCustomer } from "../_shared/notify.ts";
import { ShowError, sendFile } from "../_shared/media.ts";
import { setCalling } from "../_shared/calls.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
class Bad extends Error {}

const money = (p: number) => `£${(p / 100).toFixed(p % 100 ? 2 : 0)}`;
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

interface Line { company_id: string; name: string; phone_number_id: string; token: string; settings: Record<string, any>; offer_template: string | null; quote_template: string | null }

async function lineOf(company: string): Promise<{ line: Line; wa: WhatsAppClient }> {
  const { data } = await admin.rpc("line_of_company", { c: company });
  const line = (data as Line[] | null)?.[0];
  if (!line) throw new Bad("This company hasn't connected its WhatsApp line yet (Settings > WhatsApp).");
  return { line, wa: new WhatsAppClient({ token: line.token, phoneNumberId: line.phone_number_id }) };
}

async function mustRole(user: SupabaseClient, company: string, roles: string[]) {
  const { data } = await user.rpc("has_role", { c: company, roles });
  if (data !== true) throw new Bad("You don't have permission for that.");
}

async function sendOffers(user: SupabaseClient, uid: string, cabId: string, driverIds: string[]) {
  if (!Array.isArray(driverIds) || driverIds.length === 0 || driverIds.length > 50) throw new Bad("Pick between 1 and 50 drivers.");
  const { data: cab } = await user.from("booking_cabs")
    .select("id,company_id,n,label,pax,bags,driver_pay_pence,status,booking:bookings(id,ref,pickup,dropoff,pickup_at,flight,vip,status,profile:driver_profiles(name))")
    .eq("id", cabId).maybeSingle();
  if (!cab) throw new Bad("Job not found.");
  await mustRole(user, cab.company_id, ["owner", "dispatcher"]);
  const b = cab.booking as any;
  if (!["open", "offered"].includes(cab.status) || b.status === "cancelled") throw new Bad("That cab is already allocated or cancelled.");
  const { data: drivers } = await user.from("drivers").select("id,name,phone,wa_last_inbound,active")
    .eq("company_id", cab.company_id).in("id", driverIds);
  if (!drivers?.length) throw new Bad("Drivers not found.");
  const { line, wa } = await lineOf(cab.company_id);
  const minutes = Number(line.settings?.offer_minutes ?? 15);
  const expires = new Date(Date.now() + minutes * 60_000).toISOString();
  const { count } = await user.from("booking_cabs").select("id", { count: "exact", head: true }).eq("booking_id", b.id);
  const route = b.vip ? "VIP job: pickup and passenger details once you accept" : `${b.pickup} → ${b.dropoff}`;
  const body = [
    `🚕 *Job offer from ${line.name}*`, ``,
    `🕒 ${when(b.pickup_at)}`, `📍 ${route}`,
    `👥 ${cab.pax} passenger${cab.pax === 1 ? "" : "s"}, ${cab.bags} bag${cab.bags === 1 ? "" : "s"}${(count ?? 1) > 1 ? ` (cab ${cab.n} of ${count})` : ""}`,
    b.profile?.name ? `⭐ ${b.profile.name}` : null, b.flight && !b.vip ? `✈️ ${b.flight}` : null,
    `💷 Pay: ${money(cab.driver_pay_pence)}`, ``, `First to accept gets it. Offer ends in ${minutes} minutes.`,
  ].filter((l) => l !== null).join("\n");

  const results: { driver: string; status: string; error?: string }[] = [];
  for (const d of drivers) {
    if (!d.active) { results.push({ driver: d.name, status: "skipped", error: "not active" }); continue; }
    const { data: offer, error } = await admin.from("offers").upsert({
      company_id: cab.company_id, cab_id: cab.id, driver_id: d.id, status: "sending", error: null, wa_message_id: null,
      sent_by: uid, sent_at: new Date().toISOString(), expires_at: expires, answered_at: null,
    }, { onConflict: "cab_id,driver_id" }).select("id,status").single();
    if (error || !offer) { results.push({ driver: d.name, status: "failed", error: error?.message }); continue; }
    const yes = `ofr:${offer.id}:y`, no = `ofr:${offer.id}:n`;
    try {
      let id: string;
      if (inWindow(d.wa_last_inbound)) {
        id = (await wa.buttons(d.phone, body, [{ id: yes, title: "✅ Accept" }, { id: no, title: "Decline" }])).messageId;
      } else if (line.offer_template) {
        id = (await wa.template(d.phone, line.offer_template, "en_GB", [
          ...WhatsAppClient.bodyParams([b.ref, when(b.pickup_at), route, money(cab.driver_pay_pence)]),
          { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: yes }] },
          { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: no }] },
        ])).messageId;
      } else {
        throw new Bad("hasn't messaged in 24 hours and no offer template is set (Settings > WhatsApp)");
      }
      await admin.from("offers").update({ status: "sent", wa_message_id: id }).eq("id", offer.id).eq("company_id", cab.company_id);
      await admin.from("wa_log").insert({ company_id: cab.company_id, direction: "out", wa_id: d.phone, kind: "offer", body: `${b.ref} cab ${cab.n}`, wa_message_id: id });
      results.push({ driver: d.name, status: "sent" });
    } catch (e) {
      const msg = e instanceof WhatsAppError && e.outsideWindow ? "outside the 24-hour window" : (e as Error).message;
      await admin.from("offers").update({ status: "failed", error: msg.slice(0, 300) }).eq("id", offer.id).eq("company_id", cab.company_id);
      results.push({ driver: d.name, status: "failed", error: msg });
    }
  }
  if (results.some((r) => r.status === "sent")) {
    await admin.from("booking_cabs").update({ status: "offered" }).eq("id", cab.id).eq("company_id", cab.company_id).eq("status", "open");
  }
  return { results };
}

async function sendQuote(user: SupabaseClient, enquiryId: string, pence: number, note: string) {
  if (!Number.isInteger(pence) || pence <= 0 || pence > 10_000_000) throw new Bad("Enter the price.");
  const { data: e } = await user.from("enquiries").select("id,company_id,ref,status,contact_name,contact_phone,pickup,dropoff,pickup_at,cabs_needed")
    .eq("id", enquiryId).maybeSingle();
  if (!e) throw new Bad("Enquiry not found.");
  await mustRole(user, e.company_id, ["owner", "dispatcher"]);
  if (!["new", "quoted"].includes(e.status)) throw new Bad("That enquiry is already answered.");
  const { error } = await user.from("enquiries").update({ quote_pence: pence, quote_note: note || null }).eq("id", e.id);
  if (error) throw new Bad(error.message);
  if (!e.contact_phone) {
    await user.from("enquiries").update({ status: "quoted", quoted_at: new Date().toISOString() }).eq("id", e.id);
    return { sent: false, note: "No WhatsApp number: price saved, tell the customer yourself." };
  }
  const { line, wa } = await lineOf(e.company_id);
  const { data: chat } = await admin.from("chats").select("last_inbound").eq("company_id", e.company_id).eq("wa_id", e.contact_phone).maybeSingle();
  const trip = `${when(e.pickup_at)}, ${e.pickup} → ${e.dropoff}${e.cabs_needed > 1 ? `, ${e.cabs_needed} cabs` : ""}`;
  const yes = `qte:${e.id}:y`, no = `qte:${e.id}:n`;
  let id: string;
  if (inWindow(chat?.last_inbound)) {
    id = (await wa.buttons(e.contact_phone, `Hi ${e.contact_name?.split(" ")[0] ?? "there"}, here's your price from ${line.name}:\n\n${trip}\n*${money(pence)}*${note ? `\n${note}` : ""}\n\nShall we book it?`,
      [{ id: yes, title: "✅ Book it" }, { id: no, title: "No thanks" }])).messageId;
  } else if (line.quote_template) {
    id = (await wa.template(e.contact_phone, line.quote_template, "en_GB", [
      ...WhatsAppClient.bodyParams([e.contact_name?.split(" ")[0] ?? "there", trip, money(pence)]),
      { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: yes }] },
      { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: no }] },
    ])).messageId;
  } else {
    throw new Bad("The customer hasn't messaged in 24 hours and no quote template is set (Settings > WhatsApp). Price saved.");
  }
  await user.from("enquiries").update({ status: "quoted", quoted_at: new Date().toISOString() }).eq("id", e.id);
  await admin.from("wa_log").insert({ company_id: e.company_id, direction: "out", wa_id: e.contact_phone, kind: "quote", body: `${e.ref} ${money(pence)}`, wa_message_id: id });
  return { sent: true };
}

async function testLine(user: SupabaseClient, company: string) {
  await mustRole(user, company, ["owner"]);
  const { line, wa } = await lineOf(company);
  const info = await wa.api(`${line.phone_number_id}?fields=display_phone_number,verified_name,quality_rating`);
  return { ok: true, info };
}

// After the office allocates a driver by hand: tell the customer who is coming (if updates are on).
async function notifyAllocated(user: SupabaseClient, cabId: string) {
  const { data: cab } = await user.from("booking_cabs").select("id,company_id,status").eq("id", cabId).maybeSingle();
  if (!cab) throw new Bad("Job not found.");
  await mustRole(user, cab.company_id, ["owner", "dispatcher"]);
  if (cab.status !== "allocated") return { customer: "not allocated" };
  return { customer: await tellCustomer(admin, cab.company_id, cab.id, "allocated") };
}

// Cancel a job (with an optional fee) and tell the drivers who had it.
async function cancelJob(user: SupabaseClient, bookingId: string, fee: number, reason: string) {
  if (!Number.isInteger(fee) || fee < 0 || fee > 10_000_000) throw new Bad("Fee not valid.");
  const { data, error } = await user.rpc("cancel_booking", { p_booking: bookingId, p_fee_pence: fee, p_reason: reason || null });
  if (error) throw new Bad(error.message.replace(/^.*?ERROR:\s*/, ""));
  const r = data as { ref: string; company_id: string; drivers: { name: string; phone: string; cab: number }[] };
  const told: string[] = [], notTold: string[] = [];
  if (r.drivers.length) {
    let wa: WhatsAppClient | null = null, name = "";
    try { const l = await lineOf(r.company_id); wa = l.wa; name = l.line.name; } catch { /* no line: the office tells them */ }
    for (const d of r.drivers) {
      const { data: dr } = await admin.from("drivers").select("wa_last_inbound").eq("company_id", r.company_id).eq("phone", d.phone).maybeSingle();
      if (!wa || !inWindow(dr?.wa_last_inbound)) { notTold.push(d.name); continue; }
      try {
        const m = await wa.text(d.phone, `❌ *Job ${r.ref} is cancelled.*${reason ? `\n${reason}` : ""}\n\nPlease don't go to the pickup. ${name}`);
        await admin.from("wa_log").insert({ company_id: r.company_id, direction: "out", wa_id: d.phone, kind: "job.cancelled", body: r.ref, wa_message_id: m.messageId });
        told.push(d.name);
      } catch { notTold.push(d.name); }
    }
  }
  return { ref: r.ref, told, not_told: notTold };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const user = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: u } = await user.auth.getUser();
  if (!u?.user) return json({ error: "Please log in again." }, 401);
  try {
    const p = await req.json();
    if (p.action === "send_offers") return json(await sendOffers(user, u.user.id, String(p.cab_id), p.driver_ids));
    if (p.action === "send_quote") return json(await sendQuote(user, String(p.enquiry_id), Number(p.quote_pence), String(p.note ?? "")));
    if (p.action === "notify_allocated") return json(await notifyAllocated(user, String(p.cab_id)));
    if (p.action === "cancel_job") return json(await cancelJob(user, String(p.booking_id), Number(p.fee_pence ?? 0), String(p.reason ?? "").slice(0, 300)));
    if (p.action === "test_line") return json(await testLine(user, String(p.company_id)));
    if (p.action === "send_file") return json(await sendFile(user, admin, async () => (await lineOf(String(p.company_id))).wa, p));
    if (p.action === "set_calling") return json(await setCalling(user, String(p.company_id), !!p.on, async () => (await lineOf(String(p.company_id))).wa));
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    if (e instanceof Bad || e instanceof ShowError) return json({ error: e.message }, 400);
    if (e instanceof WhatsAppError) return json({ error: `WhatsApp said: ${e.message}` }, 502);
    console.error(e);
    return json({ error: "Something went wrong, please try again." }, 500);
  }
});
