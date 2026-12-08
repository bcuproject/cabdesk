// TaxiDesk office actions that send WhatsApp messages: job offers to drivers, quotes to customers.
// The logged-in user's own access decides what they can touch (row-level security); the message always goes
// out on the line of the company that owns the job.
import { inWindow, WhatsAppClient, WhatsAppError } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { tellCustomer } from "../_shared/notify.ts";
import { ShowError, sendFile } from "../_shared/media.ts";
import { setCalling } from "../_shared/calls.ts";
import { appDrivers, pushDriver } from "../_shared/push.ts";
import { backupOf, customerWroteToBackup, replyWords } from "../_shared/backup.ts";
import { routeLine } from "../_shared/route.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
class Bad extends Error {}
// Demo mode's test drivers and customers (07700 9009xx, a range nobody owns) are never sent WhatsApp messages.
// The number check also covers the time before migration 023 adds is_test.
const isTest = (row: { is_test?: boolean; phone?: string | null } | null | undefined) => row?.is_test === true || /^4477009009\d\d$/.test(row?.phone ?? "");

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
    .select("id,company_id,n,label,pax,bags,driver_pay_pence,status,booking:bookings(*,profile:driver_profiles(name))")
    .eq("id", cabId).maybeSingle();
  if (!cab) throw new Bad("Job not found.");
  await mustRole(user, cab.company_id, ["owner", "dispatcher"]);
  const b = cab.booking as any;
  if (!["open", "offered"].includes(cab.status) || b.status === "cancelled") throw new Bad("That cab is already allocated or cancelled.");
  const { data: drivers } = await user.from("drivers").select("*")
    .eq("company_id", cab.company_id).in("id", driverIds);
  if (!drivers?.length) throw new Bad("Drivers not found.");
  // Offers go to WhatsApp when the line is connected, and to the driver app for drivers who have it.
  const conn = await lineOf(cab.company_id).catch((e) => { if (e instanceof Bad) return null; throw e; });
  const app = await appDrivers(admin, cab.company_id, drivers.map((d) => d.id));
  // The desktop backup (office PC on WhatsApp Web) steps in when the line is missing or a send fails.
  const backup = await backupOf(admin, cab.company_id);
  if (!conn && !backup && !drivers.some((d) => app.has(d.id))) {
    throw new Bad("This company hasn't connected its WhatsApp line yet (Settings > WhatsApp), and none of these drivers has the driver app (Drivers > App link).");
  }
  const co = conn ? conn.line
    : (await admin.from("companies").select("name,settings").eq("id", cab.company_id).single()).data as { name: string; settings: Record<string, any> } | null;
  const minutes = Number(co?.settings?.offer_minutes ?? 15);
  const expires = new Date(Date.now() + minutes * 60_000).toISOString();
  const { count } = await user.from("booking_cabs").select("id", { count: "exact", head: true }).eq("booking_id", b.id);
  const route = b.vip ? "VIP job: pickup and passenger details once you accept" : routeLine(b);
  const lines = [
    `🚕 *Job offer from ${co?.name ?? ""}*`, ``,
    `🕒 ${when(b.pickup_at)}`, `📍 ${route}`,
    `👥 ${cab.pax} passenger${cab.pax === 1 ? "" : "s"}, ${cab.bags} bag${cab.bags === 1 ? "" : "s"}${(count ?? 1) > 1 ? ` (cab ${cab.n} of ${count})` : ""}`,
    b.profile?.name ? `⭐ ${b.profile.name}` : null, b.flight && !b.vip ? `✈️ ${b.flight}` : null,
    `💷 Pay: ${money(cab.driver_pay_pence)}`, ``,
  ].filter((l) => l !== null);
  const body = [...lines, co?.settings?.first_accept ? `First to accept gets it. Offer ends in ${minutes} minutes.`
      : `Tap Accept if you can do it (or counter-offer in the driver app). The office will confirm who gets it. Answer within ${minutes} minutes.`].join("\n");
  const backupBody = [...lines, co?.settings?.first_accept ? `First to say yes gets it. Offer ends in ${minutes} minutes.`
      : `The office will confirm who gets it. Answer within ${minutes} minutes.`].join("\n") + replyWords("take it", "decline");

  const results: { driver: string; status: string; error?: string; via?: string }[] = [];
  for (const d of drivers) {
    if (!d.active) { results.push({ driver: d.name, status: "skipped", error: "not active" }); continue; }
    const { data: offer, error } = await admin.from("offers").upsert({
      company_id: cab.company_id, cab_id: cab.id, driver_id: d.id, status: "sending", error: null, wa_message_id: null,
      sent_by: uid, sent_at: new Date().toISOString(), expires_at: expires, answered_at: null,
    }, { onConflict: "cab_id,driver_id" }).select("id,status").single();
    if (error || !offer) { results.push({ driver: d.name, status: "failed", error: error?.message }); continue; }
    const yes = `ofr:${offer.id}:y`, no = `ofr:${offer.id}:n`, inApp = app.has(d.id);
    let waId: string | null = null, waErr: string | null = conn || backup ? null : "no WhatsApp line";
    if (isTest(d)) waErr = "test driver, no WhatsApp";
    else if (conn) {
      const { line, wa } = conn;
      try {
        if (inWindow(d.wa_last_inbound)) {
          waId = (await wa.buttons(d.phone, body, [{ id: yes, title: "✅ Accept" }, { id: no, title: "Decline" }])).messageId;
        } else if (line.offer_template) {
          waId = (await wa.template(d.phone, line.offer_template, "en_GB", [
            ...WhatsAppClient.bodyParams([b.ref, when(b.pickup_at), route, money(cab.driver_pay_pence)]),
            { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: yes }] },
            { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: no }] },
          ])).messageId;
        } else {
          throw new Bad("hasn't messaged in 24 hours and no offer template is set (Settings > WhatsApp)");
        }
        await admin.from("wa_log").insert({ company_id: cab.company_id, direction: "out", wa_id: d.phone, kind: "offer", body: `${b.ref} cab ${cab.n}`, wa_message_id: waId });
      } catch (e) {
        waErr = e instanceof WhatsAppError && e.outsideWindow ? "outside the 24-hour window" : (e as Error).message;
      }
    }
    if (!waId && !isTest(d) && backup) {
      try {
        waId = (await backup.text(d.phone, backupBody, "offer")).messageId;
        await admin.from("wa_log").insert({ company_id: cab.company_id, direction: "out", wa_id: d.phone, kind: "offer", body: `${b.ref} cab ${cab.n} (desktop backup${waErr ? `, line: ${waErr}` : ""})`.slice(0, 2000), wa_message_id: waId });
        waErr = null;
      } catch (e) { waErr = waErr ?? (e as Error).message; }
    }
    if (inApp) {
      await pushDriver(admin, cab.company_id, d.id, { title: `New job offer · ${money(cab.driver_pay_pence)}`,
        body: `${when(b.pickup_at)}\n${route}`, tag: `offer-${offer.id}`, urgent: true }).catch((e) => console.error(e));
    }
    if (waId || inApp) {
      const note = waErr && (conn || isTest(d)) ? `WhatsApp: ${waErr}. Sent to the app.` : null;
      await admin.from("offers").update({ status: "sent", wa_message_id: waId, error: note?.slice(0, 300) ?? null }).eq("id", offer.id).eq("company_id", cab.company_id);
      results.push({ driver: d.name, status: "sent", ...(inApp ? { via: waId ? "whatsapp+app" : "app" } : {}) });
    } else {
      const msg = waErr ?? "not sent";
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
  const { data: e } = await user.from("enquiries").select("*").eq("id", enquiryId).maybeSingle();
  if (!e) throw new Bad("Enquiry not found.");
  await mustRole(user, e.company_id, ["owner", "dispatcher"]);
  if (!["new", "quoted"].includes(e.status)) throw new Bad("That enquiry is already answered.");
  const { error } = await user.from("enquiries").update({ quote_pence: pence, quote_note: note || null }).eq("id", e.id);
  if (error) throw new Bad(error.message);
  if (!e.contact_phone || e.is_test || isTest({ phone: e.contact_phone })) {
    await user.from("enquiries").update({ status: "quoted", quoted_at: new Date().toISOString() }).eq("id", e.id);
    return { sent: false, note: e.is_test ? "Test enquiry: price saved, nothing sent." : "No WhatsApp number: price saved, tell the customer yourself." };
  }
  const conn = await lineOf(e.company_id).catch((err) => { if (err instanceof Bad) return null; throw err; });
  const { data: chat } = await admin.from("chats").select("last_inbound").eq("company_id", e.company_id).eq("wa_id", e.contact_phone).maybeSingle();
  const trip = `${when(e.pickup_at)}, ${routeLine(e)}${e.cabs_needed > 1 ? `, ${e.cabs_needed} cabs` : ""}`;
  const yes = `qte:${e.id}:y`, no = `qte:${e.id}:n`;
  const first = e.contact_name?.split(" ")[0] ?? "there";
  let id: string | null = null, why = "This company hasn't connected its WhatsApp line yet (Settings > WhatsApp).";
  if (conn) {
    const { line, wa } = conn;
    try {
      if (inWindow(chat?.last_inbound)) {
        id = (await wa.buttons(e.contact_phone, `Hi ${first}, here's your price from ${line.name}:\n\n${trip}\n*${money(pence)}*${note ? `\n${note}` : ""}\n\nShall we book it?`,
          [{ id: yes, title: "✅ Book it" }, { id: no, title: "No thanks" }])).messageId;
      } else if (line.quote_template) {
        id = (await wa.template(e.contact_phone, line.quote_template, "en_GB", [
          ...WhatsAppClient.bodyParams([first, trip, money(pence)]),
          { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: yes }] },
          { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: no }] },
        ])).messageId;
      } else {
        throw new Bad("The customer hasn't messaged in 24 hours and no quote template is set (Settings > WhatsApp). Price saved.");
      }
    } catch (err) {
      if (!(err instanceof Bad) && !(err instanceof WhatsAppError)) throw err;
      why = err instanceof WhatsAppError ? `WhatsApp said: ${err.message}` : err.message;
    }
  }
  // A booking-form request also has its own web page (migration 032): the price shows there even if no message goes.
  const onPage = e.source === "form" && !!e.track_token;
  const pageOnly = async (reason: string) => {
    await user.from("enquiries").update({ status: "quoted", quoted_at: new Date().toISOString() }).eq("id", e.id);
    return { sent: true, note: `Price is on the customer's booking page. Not sent on WhatsApp: ${reason}` };
  };
  if (!id) {
    // Desktop backup: only to a customer who has written to the backup number, so it isn't a cold message.
    const backup = await backupOf(admin, e.company_id);
    if (!backup) { if (onPage) return await pageOnly(why); throw new Bad(why); }
    if (!(await customerWroteToBackup(admin, e.company_id, e.contact_phone))) {
      if (onPage) return await pageOnly(why);
      throw new Bad(`${why} The desktop backup only messages customers who have written to it first. Price saved: please call them.`);
    }
    const { data: co } = await admin.from("companies").select("name").eq("id", e.company_id).single();
    id = (await backup.text(e.contact_phone, `Hi ${first}, here's your price from ${co?.name ?? "us"}:\n\n${trip}\n*${money(pence)}*${note ? `\n${note}` : ""}` +
      replyWords("book it", "say no thanks"), "quote")).messageId;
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
  const { data: cab } = await admin.from("booking_cabs").select("id,n,driver_pay_pence,bookings(*)")
    .eq("id", o.cab_id).eq("company_id", o.company_id).single();
  const b = cab!.bookings as any;
  const { data: d } = await admin.from("drivers").select("id,name,phone,is_test,wa_last_inbound").eq("id", o.driver_id).eq("company_id", o.company_id).single();
  await pushDriver(admin, o.company_id, o.driver_id, { title: `The job is yours: ${b.ref}`, body: `${when(b.pickup_at)}\n${b.pickup}\nPay ${money(cab!.driver_pay_pence)}`,
    tag: `job-${o.cab_id}`, urgent: true }).catch((e) => console.error(e));
  let whatsapp = "not sent";
  if (d && !isTest(d) && inWindow(d.wa_last_inbound)) {
    const conn = await lineOf(o.company_id).catch(() => null);
    const site = env("SITE_URL").replace(/\/$/, "");
    if (conn) {
      const text = `✅ *Job ${b.ref} is yours.*\n\n🕒 ${when(b.pickup_at)}\n📍 ${routeLine(b)}\n💷 Your pay: ${money(cab!.driver_pay_pence)}`;
      try {
        const r = site && o.token ? await conn.wa.ctaUrl(d.phone, text, "Open job", `${site}/driver.html?t=${o.token}`) : await conn.wa.text(d.phone, text);
        await admin.from("wa_log").insert({ company_id: o.company_id, direction: "out", wa_id: d.phone, kind: "offer.given", body: b.ref, wa_message_id: r.messageId });
        whatsapp = "sent";
      } catch (e) { whatsapp = (e as Error).message; }
    }
  }
  if (d && !isTest(d) && whatsapp !== "sent") {
    const backup = await backupOf(admin, o.company_id);
    if (backup) try {
      const site = env("SITE_URL").replace(/\/$/, "");
      const r = await backup.text(d.phone, `✅ *Job ${b.ref} is yours.*\n\n🕒 ${when(b.pickup_at)}\n📍 ${routeLine(b)}\n💷 Your pay: ${money(cab!.driver_pay_pence)}` +
        (site && o.token ? `\n\nOpen job: ${site}/driver.html?t=${o.token}` : ""), "offer.given");
      await admin.from("wa_log").insert({ company_id: o.company_id, direction: "out", wa_id: d.phone, kind: "offer.given", body: `${b.ref} (desktop backup)`, wa_message_id: r.messageId });
      whatsapp = "sent";
    } catch (e) { console.error("backup:", e); }
  }
  // drivers who'd said yes and missed out
  const { data: others } = await admin.from("offers").select("driver_id").eq("cab_id", o.cab_id).eq("company_id", o.company_id)
    .eq("status", "taken").not("answered_at", "is", null).neq("driver_id", o.driver_id);
  for (const x of others ?? []) {
    await pushDriver(admin, o.company_id, x.driver_id, { title: `Job ${b.ref} went to another driver`, body: `${when(b.pickup_at)}: thanks for answering.`, tag: `offer-gone-${o.cab_id}` }).catch(() => 0);
  }
  return { driver: d?.name, whatsapp, told_others: (others ?? []).length, customer: await tellCustomer(admin, o.company_id, o.cab_id, "allocated") };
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
    if (p.action === "auto_offer") return json(await autoOffer(user, u.user.id, String(p.cab_id)));
    if (p.action === "ask_drivers") return json(await askDrivers(user, String(p.enquiry_id), p.driver_ids, Number(p.offer_pence), p.minutes ? Number(p.minutes) : null));
    if (p.action === "bids_off") return json(await bidsOff(user, String(p.enquiry_id)));
    if (p.action === "give_job") return json(await giveJob(user, String(p.offer_id)));
    if (p.action === "notify_allocated") return json(await notifyAllocated(user, String(p.cab_id)));
    if (p.action === "email_invoice") return json(await emailInvoice(user, String(p.invoice_id)));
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
