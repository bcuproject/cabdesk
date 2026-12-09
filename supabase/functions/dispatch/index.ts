// TaxiDesk office actions that send WhatsApp messages: job offers to drivers, quotes to customers.
// The logged-in user's own access decides what they can touch (row-level security); the message always goes
// out on the line of the company that owns the job.
import { inWindow, WhatsAppClient, WhatsAppError } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { tellCustomer } from "../_shared/notify.ts";
import { ShowError, sendFile } from "../_shared/media.ts";
import { setCalling } from "../_shared/calls.ts";
import { appDrivers, pushDriver } from "../_shared/push.ts";
import { backupOf } from "../_shared/backup.ts";
import { routeLine } from "../_shared/route.ts";
import { afterGiven, isTest, money, offerCab, quoteEnquiry, when } from "../_shared/offers.ts";
import { taxicodeNotify } from "../_shared/taxicode.ts";
import { flightStatus } from "../_shared/flights.ts";
import { airportOf, londonDate } from "../_shared/airport.ts";
import { planFor } from "../_shared/pickup_plan.ts";
import { radioPass } from "../_shared/radio.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
class Bad extends Error {}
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
  const { data: cab } = await user.from("booking_cabs").select("id,company_id").eq("id", cabId).maybeSingle();
  if (!cab) throw new Bad("Job not found.");
  await mustRole(user, cab.company_id, ["owner", "dispatcher"]);
  return await offerCab(admin, cab.company_id, uid, cab.id, driverIds);
}

async function sendQuote(user: SupabaseClient, enquiryId: string, pence: number, note: string) {
  if (!Number.isInteger(pence) || pence <= 0 || pence > 10_000_000) throw new Bad("Enter the price.");
  const { data: e } = await user.from("enquiries").select("id,company_id").eq("id", enquiryId).maybeSingle();
  if (!e) throw new Bad("Enquiry not found.");
  await mustRole(user, e.company_id, ["owner", "dispatcher"]);
  return await quoteEnquiry(admin, e.company_id, e.id, pence, note);
}

async function testLine(user: SupabaseClient, company: string) {
  await mustRole(user, company, ["owner"]);
  const { line, wa } = await lineOf(company);
  const info = await wa.api(`${line.phone_number_id}?fields=display_phone_number,verified_name,quality_rating`);
  return { ok: true, info };
}

// Offer a cab to the best N drivers who fit it and haven't been offered it yet (N from Settings, "Auto-offer to").
async function autoOffer(user: SupabaseClient, uid: string, cabId: string) {
  const { data: cab } = await user.from("booking_cabs").select("id,company_id,status").eq("id", cabId).maybeSingle();
  if (!cab) throw new Bad("Job not found.");
  await mustRole(user, cab.company_id, ["owner", "dispatcher"]);
  if (!["open", "offered"].includes(cab.status)) return { results: [], note: "already allocated" };
  const { data: co } = await user.from("companies").select("settings").eq("id", cab.company_id).single();
  const n = Math.min(50, Math.max(1, Number(co?.settings?.auto_offer_n ?? co?.settings?.top_n ?? 5)));
  const { data: list, error } = await user.rpc("cab_matches", { p_cab: cab.id });
  if (error) throw new Bad(error.message);
  const pick = ((list ?? []) as { driver_id: string; score: number; offer_status: string | null }[])
    .filter((d) => !d.offer_status).sort((a, b) => b.score - a.score).slice(0, n).map((d) => d.driver_id);
  if (!pick.length) return { results: [], note: "nobody else fits this cab" };
  return await sendOffers(user, uid, cab.id, pick);
}

// Ask drivers to price an enquiry before it's quoted (driver app). They answer within the time limit.
async function askDrivers(user: SupabaseClient, enquiryId: string, driverIds: unknown, offer: number, minutes: number | null) {
  if (!Array.isArray(driverIds) || !driverIds.length) throw new Bad("Tick the drivers to ask.");
  if (!Number.isInteger(offer) || offer < 0 || offer > 10_000_000) throw new Bad("Enter the pay you're offering.");
  const { data: n, error } = await user.rpc("ask_drivers", { p_enquiry: enquiryId, p_drivers: driverIds, p_offer_pence: offer, p_minutes: minutes });
  if (error) throw new Bad(error.message.replace(/^.*?ERROR:\s*/, ""));
  const { data: e } = await user.from("enquiries").select("*,accounts(kind)").eq("id", enquiryId).single();
  const { data: bids } = await user.from("enquiry_bids").select("id,driver_id,expires_at").eq("enquiry_id", enquiryId).eq("status", "sent").in("driver_id", driverIds as string[]);
  const app = await appDrivers(admin, e!.company_id, (bids ?? []).map((b) => b.driver_id));
  const vip = (e!.accounts as any)?.kind === "VIP";
  let buzzed = 0;
  for (const b of bids ?? []) {
    buzzed += await pushDriver(admin, e!.company_id, b.driver_id, { title: `Price a job? ${money(offer)} offered`,
      body: `${when(e!.pickup_at)}\n${vip ? "VIP job" : routeLine(e!)}\nAccept, counter-offer or decline in the app.`, tag: `bid-${b.id}`, urgent: true }).catch(() => 0);
  }
  return { asked: n, with_app: app.size, buzzed, not_on_app: (bids ?? []).length - app.size };
}

// After the customer says no (office pressed Mark declined): tell the drivers who'd been picked.
async function bidsOff(user: SupabaseClient, enquiryId: string) {
  const { data: e } = await user.from("enquiries").select("company_id,ref,pickup_at,status").eq("id", enquiryId).maybeSingle();
  if (!e) throw new Bad("Enquiry not found.");
  await mustRole(user, e.company_id, ["owner", "dispatcher"]);
  const { data: bids } = await user.from("enquiry_bids").select("driver_id").eq("enquiry_id", enquiryId).eq("outcome", "off");
  for (const b of bids ?? []) {
    await pushDriver(admin, e.company_id, b.driver_id, { title: "That job isn't going ahead", body: `${when(e.pickup_at)}: the customer said no. Thanks for pricing it.`, tag: `bidoff-${enquiryId}` }).catch(() => 0);
  }
  return { told: (bids ?? []).length };
}

// After the office allocates a driver by hand: tell the customer who is coming (if updates are on).
async function notifyAllocated(user: SupabaseClient, cabId: string) {
  const { data: cab } = await user.from("booking_cabs").select("id,company_id,status,driver_id,bookings(ref,pickup_at,pickup)").eq("id", cabId).maybeSingle();
  if (!cab) throw new Bad("Job not found.");
  await mustRole(user, cab.company_id, ["owner", "dispatcher"]);
  if (cab.status !== "allocated") return { customer: "not allocated" };
  const b = cab.bookings as any;
  // The driver's app shows the job straight away; this buzzes their phone too.
  if (cab.driver_id) await pushDriver(admin, cab.company_id, cab.driver_id, { title: `New job for you: ${b.ref}`, body: `${when(b.pickup_at)}\n${b.pickup}`, tag: `job-${cab.id}` }).catch((e) => console.error(e));
  return { customer: await tellCustomer(admin, cab.company_id, cab.id, "allocated") };
}

// The office gives a cab to one of the drivers who said yes (or counter-offered), at their price.
// The database does the allocating (give_job); this then tells the winner, the customer and the drivers who missed out.
async function giveJob(user: SupabaseClient, offerId: string) {
  const { data: o } = await user.from("offers").select("id,company_id,cab_id,driver_id,token").eq("id", offerId).maybeSingle();
  if (!o) throw new Bad("Offer not found.");
  await mustRole(user, o.company_id, ["owner", "dispatcher"]);
  const { error } = await user.rpc("give_job", { p_offer: offerId });
  if (error) throw new Bad(error.message.replace(/^.*?ERROR:\s*/, ""));
  return await afterGiven(admin, o);
}

// A new job while a driver is ticked "Sees new jobs first" (034): buzz the boss's phone instead of auto-offering.
async function bossAlert(user: SupabaseClient, bookingId: string) {
  const { data: b } = await user.from("bookings").select("id,company_id,ref,pickup_at,pickup,dropoff,vias").eq("id", bookingId).maybeSingle();
  if (!b) throw new Bad("Job not found.");
  await mustRole(user, b.company_id, ["owner", "dispatcher"]);
  const { data: bosses } = await admin.from("drivers").select("id").eq("company_id", b.company_id).eq("sees_new_jobs", true).eq("active", true);
  let buzzed = 0;
  for (const d of bosses ?? []) {
    buzzed += await pushDriver(admin, b.company_id, d.id, { title: `New job ${b.ref}: your pick`, body: `${when(b.pickup_at)}\n${routeLine(b)}\nKeep it, give it or offer it out.`,
      tag: `boss-${b.id}`, urgent: true }).catch(() => 0);
  }
  return { bosses: (bosses ?? []).length, buzzed };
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
    try { const l = await lineOf(r.company_id); wa = l.wa; name = l.line.name; } catch { /* no line: the backup or the office tells them */ }
    const backup = await backupOf(admin, r.company_id);
    if (backup && !name) name = (await admin.from("companies").select("name").eq("id", r.company_id).single()).data?.name ?? "";
    const viaBackup = async (phone: string) => {
      if (!backup) return false;
      const m = await backup.text(phone, `❌ *Job ${r.ref} is cancelled.*${reason ? `\n${reason}` : ""}\n\nPlease don't go to the pickup. ${name}`, "job.cancelled");
      await admin.from("wa_log").insert({ company_id: r.company_id, direction: "out", wa_id: phone, kind: "job.cancelled", body: `${r.ref} (desktop backup)`, wa_message_id: m.messageId });
      return true;
    };
    for (const d of r.drivers) {
      const { data: dr } = await admin.from("drivers").select("*").eq("company_id", r.company_id).eq("phone", d.phone).maybeSingle();
      const pushed = dr ? await pushDriver(admin, r.company_id, dr.id, { title: `Job ${r.ref} is cancelled`, body: `${reason ? `${reason}\n` : ""}Please don't go to the pickup.`, tag: `cancel-${r.ref}`, urgent: true }).catch(() => 0) : 0;
      if (isTest(dr ?? d)) { (pushed ? told : notTold).push(d.name); continue; }
      if (!wa || !inWindow(dr?.wa_last_inbound)) { ((await viaBackup(d.phone).catch(() => false)) || pushed ? told : notTold).push(d.name); continue; }
      try {
        const m = await wa.text(d.phone, `❌ *Job ${r.ref} is cancelled.*${reason ? `\n${reason}` : ""}\n\nPlease don't go to the pickup. ${name}`);
        await admin.from("wa_log").insert({ company_id: r.company_id, direction: "out", wa_id: d.phone, kind: "job.cancelled", body: r.ref, wa_message_id: m.messageId });
        told.push(d.name);
      } catch { ((await viaBackup(d.phone).catch(() => false)) || pushed ? told : notTold).push(d.name); }
    }
  }
  return { ref: r.ref, told, not_told: notTold };
}

// Email an invoice to the client's billing address through Resend (secrets RESEND_API_KEY and INVOICE_FROM,
// e.g. "TaxiDesk <invoices@yourdomain>"). Replies go to the firm's own address from Settings.
const escH = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Europe/London" });
const EXTRA_NAMES: Record<string, string> = { waiting: "Waiting time", parking: "Parking", airport_parking: "Airport parking", airport_fee: "Airport drop-off / pick-up fee", tolls: "Tolls", congestion: "Congestion Charge", other: "Extras" };

async function emailInvoice(user: SupabaseClient, invoiceId: string) {
  const { data: inv } = await user.from("invoices").select("id,company_id,number,issued_on,due_on,total_pence,status,note,accounts(alias,billing_email),companies(name,settings)")
    .eq("id", invoiceId).maybeSingle();
  if (!inv) throw new Bad("Invoice not found.");
  await mustRole(user, inv.company_id, ["owner", "accounts"]);
  const acc = inv.accounts as any, co = inv.companies as any;
  if (inv.status !== "open") throw new Bad("This invoice is void.");
  if (!acc?.billing_email) throw new Bad("Add an invoice email to this client first (Clients > Edit).");
  const key = env("RESEND_API_KEY"), from = env("INVOICE_FROM");
  if (!key || !from) throw new Bad("Email isn't set up yet: add RESEND_API_KEY and INVOICE_FROM in Supabase (Edge Functions > Secrets).");
  const { data: lines } = await user.from("booking_cabs").select("label,price_pence,extras,outcome,bookings(*)")
    .eq("company_id", inv.company_id).eq("invoice_id", inv.id);
  const rows = (lines ?? []).sort((a: any, b: any) => (a.bookings.pickup_at < b.bookings.pickup_at ? -1 : 1)).map((l: any) => `<tr>
    <td>${day(l.bookings.pickup_at)}</td><td>${escH(l.bookings.ref)}${l.label ? ` · ${escH(l.label)}` : ""}</td>
    <td>${escH(routeLine(l.bookings))}${l.outcome === "cancel_fee" ? " (cancellation fee)" : l.outcome === "no_show" ? " (no-show)" : ""}${(l.extras ?? []).length ? `<br><small>Includes ${l.extras.map((x: any) => `${EXTRA_NAMES[x.kind] ?? escH(x.kind)}${x.note ? ` (${escH(x.note)})` : ""} ${money(x.pence)}`).join(", ")}</small>` : ""}</td>
    <td style="text-align:right">${money(l.price_pence)}</td></tr>`).join("");
  const td = "padding:6px;border-bottom:1px solid #ddd;text-align:left";
  const html = `<div style="font:14px/1.45 Arial,sans-serif;color:#111;max-width:700px"><h2 style="margin:0">${escH(co.name)}</h2>
    <p>Invoice <b>${escH(inv.number)}</b><br>Issued ${day(inv.issued_on)} · Due ${day(inv.due_on)}</p><p>To: <b>${escH(acc.alias)}</b></p>
    <table style="width:100%;border-collapse:collapse" cellpadding="0"><thead><tr><th style="${td}">Date</th><th style="${td}">Job</th><th style="${td}">Trip</th><th style="${td};text-align:right">Amount</th></tr></thead>
    <tbody>${rows.replaceAll("<td>", `<td style="${td}">`).replaceAll('<td style="text-align:right">', `<td style="${td};text-align:right">`)}</tbody>
    <tfoot><tr><td colspan="3" style="padding:6px;font-weight:700">Total</td><td style="padding:6px;font-weight:700;text-align:right">${money(inv.total_pence)}</td></tr></tfoot></table>
    ${inv.note ? `<p>${escH(inv.note)}</p>` : ""}<p>Thank you for your business.</p></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [acc.billing_email], subject: `Invoice ${inv.number} from ${co.name}`, html,
      ...(co.settings?.invoice_reply_to ? { reply_to: co.settings.invoice_reply_to } : {}) }),
  });
  if (!r.ok) throw new Bad(`The email service said: ${((await r.json().catch(() => ({}))) as any).message ?? r.status}`);
  await admin.from("invoices").update({ emailed_at: new Date().toISOString(), emailed_to: acc.billing_email }).eq("id", inv.id).eq("company_id", inv.company_id);
  return { to: acc.billing_email };
}

// TaxiCode: the firm types a driver's code. The database checks the firm and counts the try; the driver is then
// asked on the TaxiCode WhatsApp number (when it's set up) and always on their TaxiCode page.
async function taxicodeAsk(user: SupabaseClient, company: string, code: string) {
  const { data, error } = await user.rpc("taxicode_ask", { p_company: company, p_code: code });
  if (error) throw new Bad(error.message.replace(/^.*?: /, ""));
  const r = data as { id?: string; error?: string };
  if (r.error || !r.id) throw new Bad(r.error ?? "Couldn't send that.");
  const wa = await taxicodeNotify(admin, r.id).catch((e) => { console.error("taxicode notify:", e); return { sent: false, why: "failed" }; });
  return { ...r, whatsapp: wa.sent };
}

// Live status of a job's or enquiry's flight, for anyone in that firm's office (looked up at most every 15 minutes).
async function flightOf(user: SupabaseClient, kind: string, id: string) {
  const row = kind === "enquiry"
    ? (await user.from("enquiries").select("*").eq("id", id).maybeSingle()).data
    : (await user.from("bookings").select("*").eq("id", id).maybeSingle()).data;
  if (!row) throw new Bad("Job not found.");
  await mustRole(user, row.company_id, ["owner", "dispatcher", "viewer"]);
  let card = (row as any).flight_info ?? null;
  if (!card && (row as any).enquiry_id) card = (await user.from("enquiries").select("*").eq("id", (row as any).enquiry_id).maybeSingle()).data?.flight_info ?? null;
  const flight = row.flight || card?.flight;
  // a trip to the airport: the pickup time we'd suggest for the flight (042)
  let plan = null;
  if (airportOf(row.dropoff) && (flight || card?.dep_time)) {
    const { data: co } = await admin.from("companies").select("settings").eq("id", row.company_id).single();
    plan = await planFor(admin, row.company_id, co?.settings, { pickup: row.pickup, dropoff: row.dropoff, vias: row.vias ?? [], card, flight, date: londonDate(row.pickup_at), at: row.pickup_at })
      .catch((e) => ({ ok: false, why: (e as Error).message }));
  }
  // a pickup at the airport: what the delay check has done (042; nothing before the migration is in)
  const watch = kind !== "enquiry" ? (await user.from("flight_watch").select("first_pickup,moved_min,landing,status,checked_at").eq("booking_id", id).maybeSingle()).data ?? null : null;
  if (!flight) return { ok: false, why: "No flight number on this job.", card, plan, watch };
  const date = card?.flight && card.flight === String(flight).replace(/\s+/g, "").toUpperCase() ? card.date : undefined;
  return { ...(await flightStatus(admin, row.company_id, flight, row.pickup_at, date)), card, plan, watch };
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
    if (p.action === "radio") {   // the office joins the firm's push-to-talk radio
      const company = String(p.company_id ?? "");
      await mustRole(user, company, ["owner", "dispatcher"]);
      return json(await radioPass(company, `office-${u.user.id}`, "Office"));
    }
    if (p.action === "send_offers") return json(await sendOffers(user, u.user.id, String(p.cab_id), p.driver_ids));
    if (p.action === "send_quote") return json(await sendQuote(user, String(p.enquiry_id), Number(p.quote_pence), String(p.note ?? "")));
    if (p.action === "auto_offer") return json(await autoOffer(user, u.user.id, String(p.cab_id)));
    if (p.action === "ask_drivers") return json(await askDrivers(user, String(p.enquiry_id), p.driver_ids, Number(p.offer_pence), p.minutes ? Number(p.minutes) : null));
    if (p.action === "bids_off") return json(await bidsOff(user, String(p.enquiry_id)));
    if (p.action === "give_job") return json(await giveJob(user, String(p.offer_id)));
    if (p.action === "notify_allocated") return json(await notifyAllocated(user, String(p.cab_id)));
    if (p.action === "boss_alert") return json(await bossAlert(user, String(p.booking_id)));
    if (p.action === "email_invoice") return json(await emailInvoice(user, String(p.invoice_id)));
    if (p.action === "cancel_job") return json(await cancelJob(user, String(p.booking_id), Number(p.fee_pence ?? 0), String(p.reason ?? "").slice(0, 300)));
    if (p.action === "taxicode_ask") return json(await taxicodeAsk(user, String(p.company_id), String(p.code ?? "")));
    if (p.action === "flight_status") return json(await flightOf(user, String(p.kind ?? "booking"), String(p.id)));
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
