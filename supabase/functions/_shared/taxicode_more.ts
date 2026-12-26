// More TaxiCode driver tools (migration 071), for drivers signed in to the driver app with their TaxiCode. Like
// taxicode_tools.ts, every call is for one TaxiCode (the code the driver function got from the driver's own key), and
// only that code's rows are read or changed (plus, for shared work, the copy it hands to a mate who said yes).
//   moreView      → added to the tools view: invite link and referrals, profile, mates, receipts and invoices
//   Referral      → inviteUrl, registerReferral (from the sign-up form: taxicode function "register" with ref)
//   Profile       → profileSave {about, receipt_footer}, facePhoto (the driver's photo on their sticker page)
//   Shared work   → mateAsk / mateAnswer / mateRemove, goingShare (where they're heading home, for mates),
//                   ownPass / passCancel, passAnswered (when the mate says yes or no in their Diary)
//   Receipts      → receiptMake, receiptEmail, invoiceMake, invoiceEmail; receiptPublic / invoicePublic for receipt.html
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { decodeBase64 } from "jsr:@std/encoding@1/base64";
import { pushTaxicode } from "./push.ts";
import { hhmm } from "./reminders.ts";
import { sendNotice, TAXICODE_SITE } from "./taxicode_signup.ts";

export class MoreError extends Error {}
const UUID = /^[0-9a-f-]{36}$/, CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/, INVITE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/, TOKEN = /^[0-9a-f]{32}$/;
const text = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const orNull = (v: unknown, max: number) => text(v, max) || null;
const shortName = (n: string) => { const p = String(n ?? "").trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || "A driver"; };
const londonDay = (t: number | string | Date = Date.now()) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const dayWords = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short" });
export const pounds = (p: number) => `£${(p / 100).toFixed(2)}`;
const token = () => crypto.randomUUID().replace(/-/g, "");
export const inviteUrl = (invite: string) => `${TAXICODE_SITE()}/taxicode.html#r=${invite}`;
export const receiptUrl = (t: string) => `${TAXICODE_SITE()}/receipt.html#r=${t}`;
export const invoiceUrl = (t: string) => `${TAXICODE_SITE()}/receipt.html#i=${t}`;
const isEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

// ---------- what the app shows ----------
export async function moreView(admin: SupabaseClient, code: string) {
  const { data: t } = await admin.from("taxicodes").select("invite,free_months_given,about,face_photo,receipt_footer,going_q,going_at").eq("code", code).single();
  const { data: kids } = await admin.from("taxicodes").select("name,badge_check,referred_at").eq("referred_by", code).order("referred_at", { ascending: false }).limit(200);
  const invited = (kids ?? []).map((k) => ({ name: shortName(k.name), counts: k.badge_check === "ok", at: k.referred_at }));
  const earned = invited.filter((k) => k.counts).length;
  const photo = t?.face_photo ? (await admin.storage.from("taxicode-faces").createSignedUrl(t.face_photo, 3600)).data?.signedUrl ?? null : null;
  const { data: rec } = await admin.from("taxicode_receipts").select("id,token,number,trip_at,pickup,dropoff,passenger,email,account,fare_pence,extras_pence,tip_pence,paid,emailed_at,diary_id")
    .eq("code", code).order("created_at", { ascending: false }).limit(40);
  const { data: inv } = await admin.from("taxicode_invoices").select("id,token,number,account,month,email,total_pence,emailed_at,created_at")
    .eq("code", code).order("created_at", { ascending: false }).limit(24);
  const { data: accs } = await admin.from("taxicode_receipts").select("account").eq("code", code).not("account", "is", null).order("created_at", { ascending: false }).limit(500);
  const accounts = [...new Map((accs ?? []).map((a) => [String(a.account).toLowerCase(), String(a.account)])).values()].slice(0, 50);
  return {
    invite: { id: t?.invite ?? null, url: t?.invite ? inviteUrl(t.invite) : null, invited, earned, given: t?.free_months_given ?? 0 },
    profile: { about: t?.about ?? null, photo, receipt_footer: t?.receipt_footer ?? null },
    going: t?.going_at && Date.now() - Date.parse(t.going_at) < 12 * 3600000 ? { q: t.going_q } : null,
    mates: await matesOf(admin, code),
    receipts: (rec ?? []).map((r) => ({ ...r, url: receiptUrl(r.token), token: undefined })),
    invoices: (inv ?? []).map((r) => ({ ...r, url: invoiceUrl(r.token), token: undefined })),
    accounts,
  };
}

// ---------- referral ----------
/** A new TaxiCode that signed up through someone's invite link: remember who invited them, and tell the inviter. */
export async function registerReferral(admin: SupabaseClient, code: string, invite: unknown) {
  const id = String(invite ?? "").toUpperCase();
  if (!INVITE.test(id)) return false;
  const { data: by } = await admin.from("taxicodes").select("code").eq("invite", id).maybeSingle();
  if (!by || by.code === code) return false;
  const { data } = await admin.from("taxicodes").update({ referred_by: by.code, referred_at: new Date().toISOString() })
    .eq("code", code).is("referred_by", null).select("name");
  if (!data?.length) return false;
  await pushTaxicode(admin, by.code, { title: `🎉 ${shortName(data[0].name)} signed up with your invite`,
    body: "Once their badge is checked, you get a free month." }).catch(() => 0);
  return true;
}

// ---------- profile ----------
export async function profileSave(admin: SupabaseClient, code: string, p: Record<string, unknown>) {
  const set: Record<string, unknown> = {};
  if ("about" in p) set.about = orNull(p.about, 300);
  if ("receipt_footer" in p) set.receipt_footer = orNull(p.receipt_footer, 200);
  if (!Object.keys(set).length) return { ok: true };
  const { error } = await admin.from("taxicodes").update(set).eq("code", code);
  if (error) throw new MoreError("Couldn't save that.");
  return { ok: true };
}

/** The driver's own photo for their sticker page: a JPEG (the app shrinks it first) under 1 MB, or null to remove it. */
export async function facePhoto(admin: SupabaseClient, code: string, raw: unknown) {
  const { data: t } = await admin.from("taxicodes").select("face_photo").eq("code", code).single();
  let path: string | null = null;
  if (raw != null && raw !== "") {
    const s = String(raw).replace(/^data:[^,]{0,60},/, "");
    if (s.length > 1400000) throw new MoreError("That photo is too big. Please try another one.");
    let b: Uint8Array;
    try { b = decodeBase64(s); } catch { throw new MoreError("That photo didn't come through. Please try again."); }
    if (!(b.length > 2000 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) throw new MoreError("Please use a photo.");
    path = `${code}/${crypto.randomUUID()}.jpg`;
    const { error } = await admin.storage.from("taxicode-faces").upload(path, b, { contentType: "image/jpeg", upsert: false });
    if (error) throw new MoreError("Couldn't save the photo. Please try again.");
  }
  await admin.from("taxicodes").update({ face_photo: path, face_at: path ? new Date().toISOString() : null }).eq("code", code);
  if (t?.face_photo) await admin.storage.from("taxicode-faces").remove([t.face_photo]).catch(() => {});
  return { ok: true };
}

// ---------- shared work between drivers ----------
interface Mate { code: string; name: string; status: string; mine: boolean; phone?: string | null; going?: { q: string; lat: number; lng: number } | null }
async function matesOf(admin: SupabaseClient, code: string): Promise<Mate[]> {
  const { data: rows } = await admin.from("taxicode_mates").select("code,mate,status,created_at").or(`code.eq.${code},mate.eq.${code}`).limit(200);
  const others = [...new Set((rows ?? []).map((r) => (r.code === code ? r.mate : r.code)))];
  if (!others.length) return [];
  const { data: ts } = await admin.from("taxicodes").select("code,name,phone,going_q,going_lat,going_lng,going_at").in("code", others);
  const by = new Map((ts ?? []).map((t) => [t.code, t]));
  const out: Mate[] = [];
  for (const o of others) {
    const t = by.get(o); if (!t) continue;
    const mine = (rows ?? []).find((r) => r.code === code && r.mate === o), theirs = (rows ?? []).find((r) => r.code === o && r.mate === code);
    const yes = mine?.status === "yes" || theirs?.status === "yes";
    // mine: I asked and I'm waiting; theirs asked: they're waiting for my answer
    const status = yes ? "yes" : theirs?.status === "asked" ? "asks_me" : mine?.status === "asked" ? "asked" : "no";
    if (status === "no" && !mine) continue;   // they asked and I said no: nothing to show
    const going = yes && t.going_at && Date.now() - Date.parse(t.going_at) < 12 * 3600000 && t.going_lat != null
      ? { q: t.going_q, lat: t.going_lat, lng: t.going_lng } : null;
    out.push({ code: o, name: yes ? t.name : shortName(t.name), status, mine: !!mine, phone: yes ? t.phone : null, going });
  }
  return out.sort((a, b) => (a.status === "asks_me" ? -1 : 0) - (b.status === "asks_me" ? -1 : 0) || a.name.localeCompare(b.name));
}
async function trusted(admin: SupabaseClient, a: string, b: string) {
  const { data } = await admin.from("taxicode_mates").select("status").or(`and(code.eq.${a},mate.eq.${b}),and(code.eq.${b},mate.eq.${a})`).eq("status", "yes").limit(1);
  return !!data?.length;
}
const nameOf = async (admin: SupabaseClient, code: string) => (await admin.from("taxicodes").select("name").eq("code", code).single()).data?.name ?? "A driver";

export async function mateAsk(admin: SupabaseClient, code: string, raw: unknown) {
  const mate = String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!CODE.test(mate)) throw new MoreError("A TaxiCode is 4 letters and numbers.");
  if (mate === code) throw new MoreError("That's your own TaxiCode.");
  const { count } = await admin.from("taxicode_mates").select("code", { count: "exact", head: true }).eq("code", code).gt("created_at", new Date(Date.now() - 3600000).toISOString());
  if ((count ?? 0) >= 10) throw new MoreError("You've asked 10 drivers this hour. Try again later.");
  const { data: t } = await admin.from("taxicodes").select("code").eq("code", mate).maybeSingle();
  if (!t) throw new MoreError("No driver has that TaxiCode. Check it with them.");
  // they already asked me: that's a yes from both sides
  const { data: back } = await admin.from("taxicode_mates").update({ status: "yes", answered_at: new Date().toISOString() })
    .eq("code", mate).eq("mate", code).eq("status", "asked").select("code");
  if (back?.length) { await pushTaxicode(admin, mate, { title: `🤝 ${shortName(await nameOf(admin, code))} said yes`, body: "You can pass work to each other now (Diary)." }).catch(() => 0); return { ok: true }; }
  if (await trusted(admin, code, mate)) return { ok: true };
  const { error } = await admin.from("taxicode_mates").upsert({ code, mate, status: "asked", created_at: new Date().toISOString(), answered_at: null });
  if (error) throw new MoreError("Couldn't ask them. Please try again.");
  await pushTaxicode(admin, mate, { title: `🤝 ${shortName(await nameOf(admin, code))} wants to share work with you`,
    body: "Drivers who trust each other can pass jobs between them. Say yes or no in the Me tab." }).catch(() => 0);
  return { ok: true };
}
export async function mateAnswer(admin: SupabaseClient, code: string, asker: unknown, yes: boolean) {
  const a = String(asker ?? "");
  if (!CODE.test(a)) throw new MoreError("Not found.");
  const { data } = await admin.from("taxicode_mates").update({ status: yes ? "yes" : "no", answered_at: new Date().toISOString() })
    .eq("code", a).eq("mate", code).eq("status", "asked").select("code");
  if (!data?.length) throw new MoreError("That's already been answered.");
  if (yes) await pushTaxicode(admin, a, { title: `🤝 ${shortName(await nameOf(admin, code))} said yes`, body: "You can pass work to each other now (Diary)." }).catch(() => 0);
  return { ok: true };
}
export async function mateRemove(admin: SupabaseClient, code: string, other: unknown) {
  const o = String(other ?? "");
  if (!CODE.test(o)) throw new MoreError("Not found.");
  await admin.from("taxicode_mates").delete().eq("code", code).eq("mate", o);
  await admin.from("taxicode_mates").delete().eq("code", o).eq("mate", code);
  return { ok: true };
}

/** Where the driver is heading home to (the "Going home" box), for their mates only; null stops sharing. */
export async function goingShare(admin: SupabaseClient, code: string, g: unknown) {
  const x = g && typeof g === "object" ? g as Record<string, unknown> : null;
  const lat = Number(x?.lat), lng = Number(x?.lng), q = text(x?.q, 40);
  const set = x && lat > 49 && lat < 61 && lng > -9 && lng < 3 && q
    ? { going_q: q, going_lat: lat, going_lng: lng, going_at: new Date().toISOString() }
    : { going_q: null, going_lat: null, going_lng: null, going_at: null };
  await admin.from("taxicodes").update(set).eq("code", code);
  return { ok: true };
}

/** Pass one of my own bookings to a mate: it waits in their Diary as a request until they say yes. */
export async function ownPass(admin: SupabaseClient, code: string, id: unknown, to: unknown) {
  const mate = String(to ?? "");
  if (!UUID.test(String(id ?? "")) || !CODE.test(mate)) throw new MoreError("Booking not found.");
  if (!await trusted(admin, code, mate)) throw new MoreError("You can only pass work to drivers who said yes to sharing work with you.");
  const { data: j } = await admin.from("taxicode_diary").select("id,status,pickup_at,pickup,dropoff,passenger,phone,flight,price_pence,note")
    .eq("id", String(id)).eq("code", code).maybeSingle();
  if (!j || j.status !== "booked") throw new MoreError("Only a booked job can be passed on.");
  if (Date.parse(j.pickup_at) < Date.now() + 10 * 60000) throw new MoreError("It's too close to the pickup to pass on. Phone your mate instead.");
  const me = await nameOf(admin, code);
  const { data: copy, error } = await admin.from("taxicode_diary").insert({ code: mate, status: "asked", source: "mate", passed_from: code, twin: j.id,
    pickup_at: j.pickup_at, pickup: j.pickup, dropoff: j.dropoff, passenger: j.passenger, phone: j.phone, flight: j.flight, price_pence: j.price_pence,
    note: [j.note, `Passed on by ${shortName(me)}`].filter(Boolean).join(" · ").slice(0, 300) }).select("id").single();
  if (error || !copy) throw new MoreError("Couldn't pass it on. Please try again.");
  const { data: upd } = await admin.from("taxicode_diary").update({ status: "passing", passed_to: mate, twin: copy.id }).eq("id", j.id).eq("code", code).eq("status", "booked").select("id");
  if (!upd?.length) { await admin.from("taxicode_diary").delete().eq("id", copy.id).eq("code", mate); throw new MoreError("That booking just changed. Try again."); }
  await pushTaxicode(admin, mate, { title: `🤝 ${shortName(me)} is passing you a job`,
    body: `${dayWords(j.pickup_at)} ${hhmm(j.pickup_at)}\n${j.pickup}${j.dropoff ? `\nto ${j.dropoff}` : ""}${j.price_pence != null ? `\n${pounds(j.price_pence)}` : ""}\nSay yes or no in the Diary.`, urgent: true }).catch(() => 0);
  return { ok: true };
}
/** Take a pass back while the mate hasn't answered. */
export async function passCancel(admin: SupabaseClient, code: string, id: unknown) {
  if (!UUID.test(String(id ?? ""))) throw new MoreError("Booking not found.");
  const { data: j } = await admin.from("taxicode_diary").select("id,twin,passed_to").eq("id", String(id)).eq("code", code).eq("status", "passing").maybeSingle();
  if (!j) throw new MoreError("Your mate has already answered.");
  if (j.twin && j.passed_to) {
    const { data: gone } = await admin.from("taxicode_diary").update({ status: "cancelled" }).eq("id", j.twin).eq("code", j.passed_to).eq("status", "asked").select("id");
    if (!gone?.length) throw new MoreError("Your mate has already answered.");
  }
  await admin.from("taxicode_diary").update({ status: "booked", passed_to: null, twin: null }).eq("id", j.id).eq("code", code);
  return { ok: true };
}
/** The mate said yes or no in their Diary (ownAnswer): the passer's copy is passed on, or back in their diary. */
export async function passAnswered(admin: SupabaseClient, mate: string, j: { twin: string; passed_from: string; pickup_at: string; pickup: string }, yes: boolean) {
  const { data } = await admin.from("taxicode_diary").update(yes ? { status: "passed" } : { status: "booked", passed_to: null, twin: null })
    .eq("id", j.twin).eq("code", j.passed_from).eq("status", "passing").eq("passed_to", mate).select("id");
  if (!data?.length) return;
  const who = shortName(await nameOf(admin, mate));
  await pushTaxicode(admin, j.passed_from, yes
    ? { title: `🤝 ${who} took your ${hhmm(j.pickup_at)} job`, body: `${dayWords(j.pickup_at)} · ${j.pickup}. It's off your diary.` }
    : { title: `${who} can't do your ${hhmm(j.pickup_at)} job`, body: `${dayWords(j.pickup_at)} · ${j.pickup}. It's still yours, in your diary.`, urgent: true }).catch(() => 0);
}

// ---------- receipts and monthly invoices ----------
const pence = (v: unknown, max: number, what: string) => { const n = Math.round(Number(v ?? 0)); if (!(n >= 0 && n <= max)) throw new MoreError(`Check the ${what}.`); return n; };
export async function receiptMake(admin: SupabaseClient, code: string, p: Record<string, unknown>) {
  let diary: Record<string, unknown> | null = null;
  if (p.diary_id) {
    if (!UUID.test(String(p.diary_id))) throw new MoreError("Booking not found.");
    const { data } = await admin.from("taxicode_diary").select("id,pickup_at,pickup,dropoff,passenger").eq("id", String(p.diary_id)).eq("code", code).maybeSingle();
    if (!data) throw new MoreError("Booking not found.");
    diary = data;
  }
  const at = new Date(String(p.trip_at ?? diary?.pickup_at ?? ""));
  if (isNaN(+at) || +at > Date.now() + 86400000 || +at < Date.now() - 400 * 86400000) throw new MoreError("Check the date of the trip.");
  const email = text(p.email, 120);
  if (email && !isEmail(email)) throw new MoreError("Check the email address.");
  const paid = ["cash", "card", "account"].includes(String(p.paid)) ? String(p.paid) : "card";
  const account = orNull(p.account, 80);
  if (paid === "account" && !account) throw new MoreError("Give the account's name (the company) for their monthly invoice.");
  const fare = pence(p.fare_pence, 10000000, "fare");
  if (!fare) throw new MoreError("Enter the fare.");
  const { data: no, error: ne } = await admin.rpc("taxicode_next_no", { p_code: code, p_kind: "receipt" });
  if (ne || !no) throw new MoreError("Couldn't make the receipt. Please try again.");
  const row = { code, token: token(), number: no as number, diary_id: diary?.id ?? null, trip_at: at.toISOString(),
    pickup: orNull(p.pickup ?? diary?.pickup, 200), dropoff: orNull(p.dropoff ?? diary?.dropoff, 200), passenger: orNull(p.passenger ?? diary?.passenger, 80),
    email: email || null, account, fare_pence: fare, extras_pence: pence(p.extras_pence, 1000000, "extras"), tip_pence: pence(p.tip_pence, 1000000, "tip"),
    paid, note: orNull(p.note, 200) };
  const { data: r, error } = await admin.from("taxicode_receipts").insert(row).select("id,token").single();
  if (error || !r) throw new MoreError("Couldn't make the receipt. Check the details.");
  if (diary) await admin.from("taxicode_diary").update({ status: "done" }).eq("id", diary.id).eq("code", code).eq("status", "booked");
  const emailed = email && p.send !== false ? await receiptEmail(admin, code, r.id) .then(() => true).catch(() => false) : false;
  return { receipt: { id: r.id, url: receiptUrl(r.token), number: row.number }, emailed };
}

export async function receiptEmail(admin: SupabaseClient, code: string, id: unknown, to?: unknown) {
  if (!UUID.test(String(id ?? ""))) throw new MoreError("Receipt not found.");
  const { data: r } = await admin.from("taxicode_receipts").select("id,token,number,email,passenger,fare_pence,extras_pence,tip_pence,trip_at").eq("id", String(id)).eq("code", code).maybeSingle();
  if (!r) throw new MoreError("Receipt not found.");
  const email = to != null && String(to).trim() ? text(to, 120) : r.email;
  if (!email || !isEmail(email)) throw new MoreError("Give the passenger's email address.");
  const driver = await nameOf(admin, code), total = r.fare_pence + r.extras_pence + r.tip_pence;
  const ok = await sendNotice(email, r.passenger || "there", `Your taxi receipt: ${pounds(total)} on ${dayWords(r.trip_at)}`,
    [`Thank you for riding with ${shortName(driver)}.`, `Your receipt (number ${r.number}) for ${pounds(total)}:`, receiptUrl(r.token), "You can print it or save it as a PDF from that page."],
    `receipt-${r.id}-${email}`);
  if (!ok) throw new MoreError("The email didn't go. Send it on WhatsApp instead.");
  await admin.from("taxicode_receipts").update({ email, emailed_at: new Date().toISOString() }).eq("id", r.id).eq("code", code);
  return { ok: true };
}

/** A month's invoice for one account (a company): every receipt marked with that account's name, that London month. */
export async function invoiceMake(admin: SupabaseClient, code: string, p: Record<string, unknown>) {
  const account = text(p.account, 80), month = String(p.month ?? "");
  if (!account) throw new MoreError("Pick the account.");
  if (!/^\d{4}-\d{2}$/.test(month)) throw new MoreError("Pick the month.");
  const email = text(p.email, 120);
  if (email && !isEmail(email)) throw new MoreError("Check the email address.");
  const [y, m] = month.split("-").map(Number), next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const from = new Date(`${month}-01T00:00:00Z`), to = new Date(`${next}-01T00:00:00Z`);
  const { data: rs } = await admin.from("taxicode_receipts").select("number,trip_at,pickup,dropoff,passenger,account,fare_pence,extras_pence,tip_pence,note")
    .eq("code", code).not("account", "is", null).gte("trip_at", new Date(+from - 86400000).toISOString()).lt("trip_at", new Date(+to + 86400000).toISOString()).order("trip_at").limit(1000);
  const items = (rs ?? []).filter((r) => String(r.account).toLowerCase() === account.toLowerCase() && londonDay(r.trip_at).slice(0, 7) === month)
    .map((r) => ({ number: r.number, at: r.trip_at, pickup: r.pickup, dropoff: r.dropoff, passenger: r.passenger, note: r.note, pence: r.fare_pence + r.extras_pence + r.tip_pence }));
  if (!items.length) throw new MoreError(`No receipts for ${account} in that month. Mark receipts with the account's name to put them on its invoice.`);
  const { data: no } = await admin.rpc("taxicode_next_no", { p_code: code, p_kind: "invoice" });
  if (!no) throw new MoreError("Couldn't make the invoice. Please try again.");
  const total = items.reduce((n, i) => n + i.pence, 0);
  const { data: inv, error } = await admin.from("taxicode_invoices").insert({ code, token: token(), number: no, account, month: `${month}-01`, email: email || null,
    address: orNull(p.address, 300), items, total_pence: total }).select("id,token").single();
  if (error || !inv) throw new MoreError("Couldn't make the invoice. Please try again.");
  const emailed = email ? await invoiceEmail(admin, code, inv.id).then(() => true).catch(() => false) : false;
  return { invoice: { id: inv.id, url: invoiceUrl(inv.token), number: no, total_pence: total, trips: items.length }, emailed };
}
export async function invoiceEmail(admin: SupabaseClient, code: string, id: unknown, to?: unknown) {
  if (!UUID.test(String(id ?? ""))) throw new MoreError("Invoice not found.");
  const { data: v } = await admin.from("taxicode_invoices").select("id,token,number,account,month,email,total_pence,items").eq("id", String(id)).eq("code", code).maybeSingle();
  if (!v) throw new MoreError("Invoice not found.");
  const email = to != null && String(to).trim() ? text(to, 120) : v.email;
  if (!email || !isEmail(email)) throw new MoreError("Give the account's email address.");
  const driver = await nameOf(admin, code);
  const mon = new Date(`${v.month}T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const ok = await sendNotice(email, v.account, `Taxi invoice ${v.number} for ${mon}: ${pounds(v.total_pence)}`,
    [`Here is ${shortName(driver)}'s invoice for ${(v.items as unknown[]).length} trip${(v.items as unknown[]).length === 1 ? "" : "s"} in ${mon}, ${pounds(v.total_pence)}:`, invoiceUrl(v.token),
      "You can print it or save it as a PDF from that page."], `invoice-${v.id}-${email}`);
  if (!ok) throw new MoreError("The email didn't go. Share the link instead.");
  await admin.from("taxicode_invoices").update({ email, emailed_at: new Date().toISOString() }).eq("id", v.id).eq("code", code);
  return { ok: true };
}

// The public receipt page (web/receipt.html), by the random link only. The driver's name, badge number, cab and
// receipt footer; never their phone, email or TaxiCode.
async function issuer(admin: SupabaseClient, code: string) {
  const { data: t } = await admin.from("taxicodes").select("name,ref,plate,colour,model,receipt_footer").eq("code", code).single();
  return { name: t?.name ?? "", badge: t?.ref ?? null, plate: t?.plate ?? null, footer: t?.receipt_footer ?? null };
}
export async function receiptPublic(admin: SupabaseClient, tok: unknown) {
  if (!TOKEN.test(String(tok ?? ""))) throw new MoreError("This receipt link isn't right.");
  const { data: r } = await admin.from("taxicode_receipts").select("code,number,trip_at,pickup,dropoff,passenger,account,fare_pence,extras_pence,tip_pence,paid,note,created_at")
    .eq("token", String(tok)).maybeSingle();
  if (!r) throw new MoreError("This receipt link isn't right.");
  const { code, ...rest } = r;
  return { receipt: rest, driver: await issuer(admin, code) };
}
export async function invoicePublic(admin: SupabaseClient, tok: unknown) {
  if (!TOKEN.test(String(tok ?? ""))) throw new MoreError("This invoice link isn't right.");
  const { data: v } = await admin.from("taxicode_invoices").select("code,number,account,month,address,items,total_pence,created_at").eq("token", String(tok)).maybeSingle();
  if (!v) throw new MoreError("This invoice link isn't right.");
  const { code, ...rest } = v;
  return { invoice: rest, driver: await issuer(admin, code) };
}
