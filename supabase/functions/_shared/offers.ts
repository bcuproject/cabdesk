// Job offers to drivers and telling people once a driver gets the job. Shared by dispatch (the office) and
// driver (the boss's app, migration 034). Every query is pinned to the company that owns the job; the caller
// checks the person may act for that company first.
import { inWindow, WhatsAppClient, WhatsAppError } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { tellCustomer } from "./notify.ts";
import { ShowError } from "./media.ts";
import { appDrivers, pushDriver } from "./push.ts";
import { backupOf, customerWroteToBackup, replyWords } from "./backup.ts";
import { routeLine } from "./route.ts";
import { emailEnquiry } from "./mail.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const Bad = ShowError;
// Demo mode's test drivers and customers (07700 9009xx, a range nobody owns) are never sent WhatsApp messages.
// The number check also covers the time before migration 023 adds is_test.
export const isTest = (row: { is_test?: boolean; phone?: string | null } | null | undefined) => row?.is_test === true || /^4477009009\d\d$/.test(row?.phone ?? "");
export const money = (p: number) => `£${(p / 100).toFixed(p % 100 ? 2 : 0)}`;
export const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

interface Line { company_id: string; name: string; phone_number_id: string; token: string; settings: Record<string, any>; offer_template: string | null; quote_template: string | null }

async function lineOf(admin: SupabaseClient, company: string): Promise<{ line: Line; wa: WhatsAppClient }> {
  const { data } = await admin.rpc("line_of_company", { c: company });
  const line = (data as Line[] | null)?.[0];
  if (!line) throw new Bad("This company hasn't connected its WhatsApp line yet (Settings > WhatsApp).");
  return { line, wa: new WhatsAppClient({ token: line.token, phoneNumberId: line.phone_number_id }) };
}

// The cab is out to drivers, so from now on it's in the inbox of every driver who fits it, OFF and Busy ones too, until somebody has it (098)
export async function toInbox(admin: SupabaseClient, company: string, cabId: string) {
  const { error } = await admin.from("booking_cabs").update({ inbox_at: new Date().toISOString() }).eq("id", cabId).eq("company_id", company).is("inbox_at", null);
  if (error) console.error("inbox:", error.message);   // before migration 098
}

// Sends a cab's offer to the drivers picked: WhatsApp when the line is connected, the driver app for drivers who have it,
// and the desktop backup when the line is missing or a send fails.
export async function offerCab(admin: SupabaseClient, company: string, uid: string | null, cabId: string, driverIds: string[]) {
  if (!Array.isArray(driverIds) || driverIds.length === 0 || driverIds.length > 50) throw new Bad("Pick between 1 and 50 drivers.");
  const { data: cab } = await admin.from("booking_cabs")
    .select("id,company_id,n,label,pax,bags,driver_pay_pence,status,booking:bookings(*,profile:driver_profiles(name))")
    .eq("id", cabId).eq("company_id", company).maybeSingle();
  if (!cab) throw new Bad("Job not found.");
  const b = cab.booking as any;
  if (!["open", "offered"].includes(cab.status) || b.status === "cancelled") throw new Bad("That cab is already allocated or cancelled.");
  const { data: drivers } = await admin.from("drivers").select("*")
    .eq("company_id", cab.company_id).in("id", driverIds);
  if (!drivers?.length) throw new Bad("Drivers not found.");
  // Offers go to WhatsApp when the line is connected, and to the driver app for drivers who have it.
  const conn = await lineOf(admin, cab.company_id).catch((e) => { if (e instanceof Bad) return null; throw e; });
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
  const { count } = await admin.from("booking_cabs").select("id", { count: "exact", head: true }).eq("booking_id", b.id).eq("company_id", cab.company_id);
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

  // Never the same job twice: drivers who said no to it at this pay or better are left alone (075).
  const { data: no, error: noErr } = await admin.rpc("cab_said_no", { p_cab: cab.id });
  if (noErr) console.error("cab_said_no:", noErr.message);
  const saidNo = new Set((no ?? []) as string[]);

  await toInbox(admin, cab.company_id, cab.id);
  const results: { driver: string; status: string; error?: string; via?: string }[] = [];
  for (const d of drivers) {
    if (!d.active) { results.push({ driver: d.name, status: "skipped", error: "not active" }); continue; }
    if (d.busy) { results.push({ driver: d.name, status: "skipped", error: app.has(d.id) ? "Busy: it's in their inbox" : "Busy, on a break" }); continue; }
    if (d.status === "off today" && app.has(d.id)) { results.push({ driver: d.name, status: "skipped", error: "On DND: it's in their inbox" }); continue; }   // OFF means do not disturb
    if (saidNo.has(d.id)) { results.push({ driver: d.name, status: "skipped", error: "already said no to this job: raise the pay to ask again" }); continue; }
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

// After a driver gets a job from an offer: tell them, the customer, and the drivers who said yes and missed out.
export async function afterGiven(admin: SupabaseClient, o: { company_id: string; cab_id: string; driver_id: string; token?: string | null }) {
  const { data: cab } = await admin.from("booking_cabs").select("id,n,driver_pay_pence,bookings(*)")
    .eq("id", o.cab_id).eq("company_id", o.company_id).single();
  const b = cab!.bookings as any;
  const { data: d } = await admin.from("drivers").select("id,name,phone,is_test,wa_last_inbound").eq("id", o.driver_id).eq("company_id", o.company_id).single();
  await pushDriver(admin, o.company_id, o.driver_id, { title: `The job is yours: ${b.ref}`, body: `${when(b.pickup_at)}\n${b.pickup}\nPay ${money(cab!.driver_pay_pence)}`,
    tag: `job-${o.cab_id}`, urgent: true }).catch((e) => console.error(e));
  let whatsapp = "not sent";
  if (d && !isTest(d) && inWindow(d.wa_last_inbound)) {
    const conn = await lineOf(admin, o.company_id).catch(() => null);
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

// Send a price to the customer of a request (WhatsApp, the desktop backup, or the booking page from 032).
export async function quoteEnquiry(admin: SupabaseClient, company: string, enquiryId: string, pence: number, note: string) {
  if (!Number.isInteger(pence) || pence <= 0 || pence > 10_000_000) throw new Bad("Enter the price.");
  const { data: e } = await admin.from("enquiries").select("*").eq("id", enquiryId).eq("company_id", company).maybeSingle();
  if (!e) throw new Bad("Enquiry not found.");
  if (!["new", "quoted"].includes(e.status)) throw new Bad("That enquiry is already answered.");
  const { error } = await admin.from("enquiries").update({ quote_pence: pence, quote_note: note || null }).eq("id", e.id).eq("company_id", company);
  if (error) throw new Bad(error.message);
  // a request that came in by email (047): the price goes back by email, with the link to their page
  if (e.source === "email" && e.contact_email && !e.is_test) {
    await admin.from("enquiries").update({ status: "quoted", quoted_at: new Date().toISOString() }).eq("id", e.id).eq("company_id", company);
    const sent = await emailEnquiry(admin, { ...e, quote_pence: pence, quote_note: note || null }, "quote");
    return { sent, note: sent ? `Price emailed to ${e.contact_email}.` : "Price saved, but the email didn't go: tell the customer yourself." };
  }
  if (!e.contact_phone || e.is_test || isTest({ phone: e.contact_phone })) {
    await admin.from("enquiries").update({ status: "quoted", quoted_at: new Date().toISOString() }).eq("id", e.id).eq("company_id", company);
    return { sent: false, note: e.is_test ? "Test enquiry: price saved, nothing sent." : "No WhatsApp number: price saved, tell the customer yourself." };
  }
  const conn = await lineOf(admin, e.company_id).catch((err) => { if (err instanceof Bad) return null; throw err; });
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
    await admin.from("enquiries").update({ status: "quoted", quoted_at: new Date().toISOString() }).eq("id", e.id).eq("company_id", company);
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
  await admin.from("enquiries").update({ status: "quoted", quoted_at: new Date().toISOString() }).eq("id", e.id).eq("company_id", company);
  await admin.from("wa_log").insert({ company_id: e.company_id, direction: "out", wa_id: e.contact_phone, kind: "quote", body: `${e.ref} ${money(pence)}`, wa_message_id: id });
  return { sent: true };
}

// A customer booked it themselves (Book it on their page, YES on WhatsApp or the desktop backup): send its cabs that
// have no driver yet straight to drivers, as the office's auto-offer does, so nobody in the office has to press anything.
// The boss goes first when the owner has ticked one ("Sees new jobs first", 034). Otherwise only with Settings >
// Auto-offer new jobs on. Never throws, so the customer's booking always goes through.
export async function offerCustomerBooking(admin: SupabaseClient, company: string, bookingId: string) {
  try {
    const { data: b } = await admin.from("bookings").select("id,ref,pickup_at,pickup,dropoff,vias,is_test,status")
      .eq("id", bookingId).eq("company_id", company).maybeSingle();
    if (!b || b.status === "cancelled") return { note: "no job" };
    if (b.is_test) return { note: "test job" };
    const { data: cabs } = await admin.from("booking_cabs").select("id").eq("company_id", company).eq("booking_id", b.id).eq("status", "open");
    if (!cabs?.length) return { note: "every cab already has a driver" };
    const { data: bosses } = await admin.from("drivers").select("id").eq("company_id", company).eq("sees_new_jobs", true).eq("active", true);
    if (bosses?.length) {
      for (const d of bosses) {
        await pushDriver(admin, company, d.id, { title: `New job ${b.ref}: your pick`, body: `${when(b.pickup_at)}\n${routeLine(b)}\nKeep it, give it or offer it out.`,
          tag: `boss-${b.id}`, urgent: true }).catch(() => 0);
      }
      return { note: "sent to the boss" };
    }
    const { data: co } = await admin.from("companies").select("settings").eq("id", company).single();
    if (co?.settings?.auto_offer !== true) return { note: "auto-offer off" };
    const n = Math.min(50, Math.max(1, Number(co.settings.auto_offer_n ?? co.settings.top_n ?? 5)));
    let sent = 0;
    for (const cab of cabs) {
      const { data: list, error } = await admin.rpc("cab_matches", { p_cab: cab.id });
      if (error) { console.error(`matches for ${b.ref}:`, error.message); continue; }
      const pick = ((list ?? []) as { driver_id: string; score: number; offer_status: string | null }[])
        .filter((d) => !d.offer_status).sort((x, y) => y.score - x.score).slice(0, n).map((d) => d.driver_id);
      if (!pick.length) continue;
      try {
        const r = await offerCab(admin, company, null, cab.id, pick);
        sent += r.results.filter((x) => x.status === "sent").length;
      } catch (e) { console.error(`auto-offer for ${b.ref}:`, (e as Error).message); }
    }
    await admin.from("audit_log").insert({ company_id: company, action: "job.auto_offered", details: { ref: b.ref, drivers: sent, by: "customer booked" } }).then(() => {}, () => {});
    return { sent };
  } catch (e) {
    console.error(`auto-offer for booking ${bookingId}:`, e);
    return { note: "failed" };
  }
}
