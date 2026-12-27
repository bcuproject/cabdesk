// More TaxiCode driver tools (migration 071), for drivers signed in to the driver app with their TaxiCode. Like
// taxicode_tools.ts, every call is for one TaxiCode (the code the driver function got from the driver's own key), and
// only that code's rows are read or changed (plus, for shared work, the copy it hands to a mate who said yes).
//   moreView      → added to the tools view: invite link and referrals, profile, mates, receipts and invoices
//   Referral      → inviteUrl, registerReferral (from the sign-up form: taxicode function "register" with ref)
//   Profile       → profileSave {about, receipt_footer}, facePhoto (the driver's photo on their sticker page)
//   Shared work   → mateAsk / mateAnswer / mateRemove, goingShare (where they're heading home, for mates),
//   Cover (091)   → ownPass (ask one mate or all of them) / passCancel, passAnswer / passBack (the mate's side), passDue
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
  const { data: t } = await admin.from("taxicodes").select("invite,free_months_given,about,face_photo,receipt_footer,going_q,going_at,cover_auto").eq("code", code).single();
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
    mates: await matesOf(admin, code), cover_auto: t?.cover_auto !== false,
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
  if (typeof p.cover_auto === "boolean") set.cover_auto = p.cover_auto;   // 091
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
  // jobs they were still asking each other about: off both lists (091; the schedule tells whoever was asking)
  for (const [a, b] of [[code, o], [o, code]]) await admin.from("taxicode_diary").update({ status: "cancelled" }).eq("code", a).eq("passed_from", b).eq("source", "mate").eq("status", "asked");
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

// ---------- cover (091): when I can't do one of my own bookings ----------
// Every change goes through the database's taxicode_pass_... functions, which lock my copy, so only one driver can get it.
const said = (error: { code?: string; message: string }, or: string) => new MoreError(error.code === "P0001" ? error.message : or);
const jobLine = (j: { pickup_at: string; pickup: string }) => `${dayWords(j.pickup_at)} · ${j.pickup}`;

/** Ask one mate (to), or everyone I share work with. The first to say yes gets it; until then it's mine. */
export async function ownPass(admin: SupabaseClient, code: string, id: unknown, to?: unknown) {
  if (!UUID.test(String(id ?? "")) || (to != null && !CODE.test(String(to)))) throw new MoreError("Booking not found.");
  const { data, error } = await admin.rpc("taxicode_pass_start", { p_code: code, p_id: String(id), p_mates: to != null ? [String(to)] : null });
  if (error) throw said(error, "Couldn't pass it on. Please try again.");
  const j = data as { asked: string[]; name: string; pickup_at: string; pickup: string; dropoff: string | null; price_pence: number | null };
  await Promise.all(j.asked.map((m) => pushTaxicode(admin, m, { title: `🤝 ${shortName(j.name)} needs cover for a job`, tag: `cover-${id}`,
    body: `${dayWords(j.pickup_at)} ${hhmm(j.pickup_at)}\n${j.pickup}${j.dropoff ? `\nto ${j.dropoff}` : ""}${j.price_pence != null ? `\n${pounds(j.price_pence)}` : ""}\n${j.asked.length > 1 ? "First to say yes gets it (Diary)." : "Say yes or no in the Diary."}`, urgent: true }).catch(() => 0)));
  return { ok: true, asking: j.asked.length };
}
/** Stop asking, while nobody has said yes: it's mine again. no: a passenger's request, answered no instead. */
export async function passCancel(admin: SupabaseClient, code: string, id: unknown, no = false) {
  if (!UUID.test(String(id ?? ""))) throw new MoreError("Booking not found.");
  const { data, error } = await admin.rpc("taxicode_pass_stop", { p_code: code, p_id: String(id), p_no: no });
  if (error) throw said(error, "Couldn't do that. Please try again.");
  if (data !== true) throw new MoreError("It's already been answered.");
  return { ok: true };
}
interface Passed { from: string; was: string; pickup_at: string; pickup: string; passenger: string | null; got?: boolean; gone?: boolean; none?: boolean }
/** Nobody can cover it: a booking is the driver's again; a passenger's request was answered no. */
const nobodyAlert = (j: Omit<Passed, "from">) => j.was === "asked"
  ? { title: `Nobody could cover ${j.passenger ?? "your passenger"}'s ${hhmm(j.pickup_at)} trip`, body: `${jobLine(j)}. Their page now says you can't do it.`, urgent: true }
  : { title: `Nobody could cover your ${hhmm(j.pickup_at)} job`, body: `${jobLine(j)}. It's still yours, in your diary.`, urgent: true };
const backAlert = (j: Omit<Passed, "from">, who: string) => ({ title: `⚠️ ${who} can't do your ${hhmm(j.pickup_at)} job after all`,
  body: `${jobLine(j)}. ${j.was === "asked" ? "The request is back in your diary: say yes, or ask for cover again." : "It's yours again, in your diary."}`, urgent: true });

/** I was asked to cover a mate's job, and say yes or no in my Diary. */
export async function passAnswer(admin: SupabaseClient, code: string, id: string, yes: boolean) {
  const { data, error } = await admin.rpc("taxicode_pass_answer", { p_code: code, p_id: id, p_yes: yes });
  if (error) throw said(error, "Couldn't save that. Please try again.");
  const j = data as Passed;
  if (j.gone) return { ok: true, gone: true };   // another driver was quicker, or it was taken back
  if (j.got) await pushTaxicode(admin, j.from, { title: `🤝 ${shortName(await nameOf(admin, code))} took your ${hhmm(j.pickup_at)} job`, body: `${jobLine(j)}. They have the passenger's details.` }).catch(() => 0);
  else if (j.none) await pushTaxicode(admin, j.from, nobodyAlert(j)).catch(() => 0);
  return { ok: true };
}
/** I said yes to a mate's job but can't do it after all: it's theirs again, and they're told at once. */
export async function passBack(admin: SupabaseClient, code: string, id: string) {
  const { data, error } = await admin.rpc("taxicode_pass_back", { p_code: code, p_id: id });
  if (error) throw said(error, "Couldn't give it back. Please try again.");
  const j = data as Passed | null;
  if (!j) return { ok: true, nobody: true };
  await pushTaxicode(admin, j.from, backAlert(j, shortName(await nameOf(admin, code)))).catch(() => 0);
  return { ok: true };
}
/** The 5-minute schedule: jobs nobody answered in time, and ones whose new driver has gone. */
export async function passDue(admin: SupabaseClient) {
  const { data, error } = await admin.rpc("taxicode_pass_due");
  if (error) throw error;
  const due = (data ?? []) as (Omit<Passed, "from"> & { code: string; why: string })[];
  for (const j of due) await pushTaxicode(admin, j.code, j.why === "lost" ? backAlert(j, "The driver who took it") : nobodyAlert(j)).catch(() => 0);
  return { due: due.length };
}
/** For the Diary: who is still being asked about each job I'm passing on. */
export async function passAsking(admin: SupabaseClient, ids: string[]): Promise<Record<string, string[]>> {
  if (!ids.length) return {};
  const { data } = await admin.from("taxicode_diary").select("twin,code").in("twin", ids).eq("source", "mate").eq("status", "asked");
  const out: Record<string, string[]> = {};
  for (const r of data ?? []) (out[r.twin] ??= []).push(r.code);
  return out;
}

// ---------- receipts and monthly invoices ----------
const pence = (v: unknown, max: number, what: string) => { const n = Math.round(Number(v ?? 0)); if (!(n >= 0 && n <= max)) throw new MoreError(`Check the ${what}.`); return n; };
/** The own booking a receipt is for, if it's for one. */
async function receiptFor(admin: SupabaseClient, code: string, id: unknown): Promise<Record<string, unknown> | null> {
  if (!id) return null;
  if (!UUID.test(String(id))) throw new MoreError("Booking not found.");
  const { data } = await admin.from("taxicode_diary").select("id,pickup_at,pickup,dropoff,passenger").eq("id", String(id)).eq("code", code).maybeSingle();
  if (!data) throw new MoreError("Booking not found.");
  return data;
}
const bookingDone = (admin: SupabaseClient, code: string, id: unknown) => admin.from("taxicode_diary").update({ status: "done" }).eq("id", id).eq("code", code).eq("status", "booked");
/** While TaxiCode is followed receipts are made and kept there (make, in taxicode_server.ts). The diary is still here, so the booking is looked up and marked done here. */
export async function receiptMakeThere<T>(admin: SupabaseClient, code: string, p: Record<string, unknown>, make: (entry: Record<string, unknown>) => Promise<T>): Promise<T> {
  const diary = await receiptFor(admin, code, p.diary_id);
  const r = await make({ diary_id: diary?.id ?? null, trip_at: p.trip_at ?? diary?.pickup_at, pickup: p.pickup ?? diary?.pickup, dropoff: p.dropoff ?? diary?.dropoff, passenger: p.passenger ?? diary?.passenger,
    email: p.email, account: p.account, fare_pence: p.fare_pence, extras_pence: p.extras_pence, tip_pence: p.tip_pence, paid: p.paid, note: p.note, send: p.send });
  if (diary) await bookingDone(admin, code, diary.id);
  return r;
}
export async function receiptMake(admin: SupabaseClient, code: string, p: Record<string, unknown>) {
  const diary = await receiptFor(admin, code, p.diary_id);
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
  if (diary) await bookingDone(admin, code, diary.id);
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
