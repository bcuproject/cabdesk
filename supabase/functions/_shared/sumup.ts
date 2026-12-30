// Card payments on the driver's own SumUp Solo, through SumUp's Cloud API (migration 045).
// The driver's key is checked with SumUp and kept in driver_sumup (server only); it never goes back to the app.
// A payment is marked paid only when SumUp says the transaction is SUCCESSFUL, in pounds, for at least what we sent. Anything over
// is a tip the passenger added on the Solo: SumUp's amount includes it (tip_amount in their API). amount_pence is the fare alone and
// tip_pence the tip (091). A card charged for some other amount is "failed" but says so, so nobody is told to charge it again.
// SUMUP_AFFILIATE_KEY and SUMUP_APP_ID are optional: they only mark payments as TaxiDesk's in SumUp's own records, and SumUp
// takes a payment without them (the affiliate object is optional in its Cloud API).
// "Log in with SumUp" (067, OAuth) needs SUMUP_CLIENT_ID and SUMUP_CLIENT_SECRET from TaxiDesk's OAuth app on me.sumup.com,
// with https://cabdesk.im-tech.uk/sumup.html as its redirect URL (or set SUMUP_REDIRECT_URI). SUMUP_SCOPES can change the scopes.
// Without them, drivers can still paste their own API key.
// "Request payment" (110): a link to SumUp's own page (Hosted Checkout), for a price the driver and passenger have agreed. It needs SumUp's
// restricted "payments" permission for apps drivers log in to: a driver's own API key doesn't need it, "Log in with SumUp" only works once SumUp has
// approved it for TaxiDesk's app and SUMUP_SCOPES has it, and then each driver logs in once more. Until then SumUp says no and the driver is asked
// to add their own key. Never use a TaxiDesk or BCU account instead: fares go straight to the driver.
// One SumUp for all their firms (068): a driver signed in with a TaxiCode links SumUp once, and the same account and Solo
// are kept for every firm they said Yes to (a firm that adds them later gets it too). Each copy stays in that firm's own
// row; payments stay per firm. A refreshed login updates every copy (they share the same refresh token).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
const API = "https://api.sumup.com";
/** code: for the app, which way out to offer ("own_key": paste your own SumUp key). */
export class CardError extends Error { constructor(m: string, readonly code?: "own_key") { super(m); } }
interface Me { company_id: string; driver_id: string; name: string }
interface Row { api_key: string; merchant_code: string; merchant_name: string | null; reader_id: string | null; reader_name: string | null;
  auth?: string; refresh_token?: string | null; token_expires_at?: string | null }
const COLS = "api_key, merchant_code, merchant_name, reader_id, reader_name, auth, refresh_token, token_expires_at";
// TaxiDesk's SumUp OAuth app ("BCU", client credential "cabdesk"): the client ID isn't secret. The secret is SUMUP_CLIENT_SECRET.
const CLIENT_ID = () => env("SUMUP_CLIENT_ID") || "cc_classic_J8FBH5MuoaI7a8zTefic1cj0mmt2G";
const oauthOn = () => !!(CLIENT_ID() && env("SUMUP_CLIENT_SECRET"));
const REDIRECT = () => env("SUMUP_REDIRECT_URI") || "https://cabdesk.im-tech.uk/sumup.html";
// "payments" is restricted (SumUp has to approve it), so it isn't asked for unless SUMUP_SCOPES adds it.
const SCOPES = () => env("SUMUP_SCOPES") || "user.profile_readonly transactions.history readers.read readers.write";

async function sumup(key: string, method: string, path: string, body?: unknown) {
  const r = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const text = await r.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: r.ok, status: r.status, data };
}
const missing = (e: { message?: string; code?: string } | null) => !!e && (e.code === "42P01" || /does not exist/i.test(e.message ?? ""));

async function rowOf(admin: SupabaseClient, me: Me): Promise<Row | null> {
  const { data, error } = await admin.from("driver_sumup").select(COLS)
    .eq("company_id", me.company_id).eq("driver_id", me.driver_id).maybeSingle();
  if (missing(error)) throw new CardError("Card payments aren't switched on yet.");
  if (error) throw error;
  return data as Row | null;
}
const view = (r: Row | null) => ({ ready: true, linked: !!r, oauth: oauthOn(),
  via: r ? (r.auth === "oauth" ? "sumup" : "key") : null,
  account: r?.merchant_name ?? r?.merchant_code ?? null, reader: r?.reader_id ? (r.reader_name || "My Solo") : null });

// SumUp's token endpoint (OAuth): a code from the login, or a refresh token.
async function token(form: Record<string, string>) {
  const r = await fetch(`${API}/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...form, client_id: CLIENT_ID(), client_secret: env("SUMUP_CLIENT_SECRET") }), signal: AbortSignal.timeout(15000) });
  const data: any = await r.json().catch(() => null);
  return { ok: r.ok && !!data?.access_token, status: r.status, data };
}
const until = (secs: unknown) => new Date(Date.now() + Math.max(60, Number(secs) || 3600) * 1000).toISOString();

// The key to call SumUp with: the driver's own API key, or (OAuth) the access token, refreshed when it's about to run out.
async function keyOf(admin: SupabaseClient, me: Me, row: Row): Promise<string> {
  if (row.auth !== "oauth" || !row.token_expires_at || Date.parse(row.token_expires_at) > Date.now() + 120000) return row.api_key;
  const again = () => new CardError("Your SumUp login has run out. Log in with SumUp again.");
  if (!row.refresh_token || !oauthOn()) throw again();
  const t = await token({ grant_type: "refresh_token", refresh_token: row.refresh_token });
  if (!t.ok) {
    // another request may have just refreshed it (SumUp can give a new refresh token each time): use theirs
    const now = await rowOf(admin, me);
    if (now && now.refresh_token !== row.refresh_token && now.token_expires_at && Date.parse(now.token_expires_at) > Date.now() + 60000) { Object.assign(row, now); return now.api_key; }
    console.error("sumup refresh", t.status, JSON.stringify(t.data ?? "").slice(0, 200));
    throw again();
  }
  const upd = { api_key: String(t.data.access_token), refresh_token: String(t.data.refresh_token ?? row.refresh_token), token_expires_at: until(t.data.expires_in), updated_at: new Date().toISOString() };
  // every firm's copy of this login (same refresh token: only this driver's own rows can match it)
  await admin.from("driver_sumup").update(upd).eq("driver_id", me.driver_id).eq("refresh_token", row.refresh_token);
  await admin.from("driver_sumup").update(upd).eq("company_id", me.company_id).eq("driver_id", me.driver_id).eq("refresh_token", row.refresh_token);
  Object.assign(row, upd);
  return upd.api_key;
}

// all = every firm of a TaxiCode driver (the driver's own rows in each). A firm with no SumUp yet gets the one they
// linked for another firm. A linked account with no Solo yet picks up one already paired on SumUp.
export async function cardStatus(admin: SupabaseClient, me: Me, all?: Me[]) {
  let row: Row | null;
  try { row = await rowOf(admin, me); } catch (e) { if (e instanceof CardError) return { ...view(null), off: true }; throw e; }
  if (!row && all && all.length > 1) {
    for (const f of all) {
      if (f.company_id === me.company_id) continue;
      const other = await rowOf(admin, f);
      if (other) { await saveFor(admin, [me], other); row = other; break; }
    }
  }
  if (row && !row.reader_id) {
    const solo = await pairedSolo(await keyOf(admin, me, row).catch(() => ""), row.merchant_code);
    if (solo) { const upd = { reader_id: String(solo.id), reader_name: solo.name ?? "My Solo" }; await sameAccount(admin, me, all, row.merchant_code, upd); row = { ...row, ...upd }; }
  }
  return view(row);
}
// The Solo already paired with this SumUp account, if any.
async function pairedSolo(key: string, merchant: string) {
  if (!key) return null;
  const rd = await sumup(key, "GET", `/v0.1/merchants/${encodeURIComponent(merchant)}/readers`);
  const list: any[] = Array.isArray(rd.data?.items) ? rd.data.items : Array.isArray(rd.data) ? rd.data : [];
  return list.find((x) => x?.status === "paired" && x?.id) ?? null;
}
// Keep this SumUp link in each of these firms' rows for this driver.
async function saveFor(admin: SupabaseClient, firms: Me[], r: Partial<Row>) {
  const now = new Date().toISOString();
  const recs = firms.map((f) => ({ company_id: f.company_id, driver_id: f.driver_id, api_key: r.api_key, merchant_code: r.merchant_code, merchant_name: r.merchant_name ?? null,
    reader_id: r.reader_id ?? null, reader_name: r.reader_name ?? null, auth: r.auth ?? "key", refresh_token: r.refresh_token ?? null, token_expires_at: r.token_expires_at ?? null,
    verified_at: now, updated_at: now }));
  const { error } = await admin.from("driver_sumup").upsert(recs);
  if (error) throw error;
}
// The same change on every firm's row that holds this SumUp account for this driver.
async function sameAccount(admin: SupabaseClient, me: Me, all: Me[] | undefined, merchant: string, upd: Record<string, unknown>) {
  for (const f of all?.length ? all : [me])
    await admin.from("driver_sumup").update({ ...upd, updated_at: new Date().toISOString() }).eq("company_id", f.company_id).eq("driver_id", f.driver_id).eq("merchant_code", merchant);
}

// Link: the driver's own key (from SumUp: Profile > Settings > Developer settings > API keys).
export async function cardLink(admin: SupabaseClient, me: Me, keyIn: unknown, all?: Me[]) {
  const key = String(keyIn ?? "").trim();
  if (!/^sup_sk_[A-Za-z0-9]{10,}$/.test(key)) throw new CardError("That doesn't look like a SumUp key. It starts with sup_sk_");
  await rowOf(admin, me);   // table there?
  return await linkWith(admin, me, key, { auth: "key", refresh_token: null, token_expires_at: null }, all);
}

// Check the account with SumUp, find a Solo they already paired, and keep it (the key or token stays on the server).
async function linkWith(admin: SupabaseClient, me: Me, key: string, extra: Pick<Row, "auth" | "refresh_token" | "token_expires_at">, all?: Me[]) {
  const m = await sumup(key, "GET", "/v0.1/me");
  if (!m.ok) throw new CardError(m.status === 401 ? (extra.auth === "oauth" ? "SumUp didn't let TaxiDesk in. Try Log in with SumUp again." : "SumUp didn't accept that key. Copy it again in full.") : `SumUp said no (${m.status}). Try again.`);
  const code = m.data?.merchant_profile?.merchant_code ?? m.data?.merchant_code;
  if (!code) throw new CardError("SumUp didn't return a business account for that key.");
  const name = m.data?.merchant_profile?.business_name ?? m.data?.account?.username ?? null;
  const solo = await pairedSolo(key, code);   // a Solo they already paired
  const rec = { api_key: key, merchant_code: code, merchant_name: name, reader_id: solo?.id ?? null, reader_name: solo?.name ?? null, ...extra };
  const firms = all?.length ? all : [me];   // one login for every firm they drive for
  await saveFor(admin, firms, rec);
  for (const f of firms) await admin.from("audit_log").insert({ company_id: f.company_id, action: "driver.card_linked", details: { driver: f.driver_id, merchant: code, via: extra.auth } });
  return { ...view(rec), firms: firms.length };
}

// "Log in with SumUp" (067): the address of SumUp's login page for this driver and firm. app = started in the Android
// app, so the panel sends SumUp's answer back into the app (taxidesk://driver?...), where this driver is signed in.
// from: "app" (the Android app), "taxicode" (the Taxi Code app) or the web: where the panel sends SumUp's answer.
export async function cardOauthStart(admin: SupabaseClient, me: Me, from: unknown) {
  if (!oauthOn()) throw new CardError("Log in with SumUp isn't switched on yet. Use an API key for now.");
  await rowOf(admin, me);   // table there?
  const b = new Uint8Array(24); crypto.getRandomValues(b);
  const state = (from === true || from === "app" ? "a" : from === "taxicode" ? "t" : "w") + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  await admin.from("sumup_oauth_states").delete().lt("created_at", new Date(Date.now() - 86400e3).toISOString());   // tidy old ones
  const { error } = await admin.from("sumup_oauth_states").insert({ state, company_id: me.company_id, driver_id: me.driver_id });
  if (error) { if (missing(error)) throw new CardError("Log in with SumUp isn't switched on yet."); throw error; }
  const q = new URLSearchParams({ response_type: "code", client_id: CLIENT_ID(), redirect_uri: REDIRECT(), scope: SCOPES(), state });
  return { url: `${API}/authorize?${q}` };
}

// Which firm a login was started for (a TaxiCode driver may drive for several). Only a state that is still fresh.
export async function cardOauthFirm(admin: SupabaseClient, stateIn: unknown): Promise<string | null> {
  const state = String(stateIn ?? "");
  if (!/^[awt][0-9a-f]{48}$/.test(state)) return null;
  const { data } = await admin.from("sumup_oauth_states").select("company_id").eq("state", state).gt("created_at", new Date(Date.now() - 15 * 60000).toISOString()).maybeSingle();
  return (data as { company_id: string } | null)?.company_id ?? null;
}

// SumUp sent the driver back with a code: it only counts for the same driver and firm who pressed the button, once.
export async function cardOauthFinish(admin: SupabaseClient, me: Me, codeIn: unknown, stateIn: unknown, all?: Me[]) {
  if (!oauthOn()) throw new CardError("Log in with SumUp isn't switched on yet.");
  const state = String(stateIn ?? ""), code = String(codeIn ?? "");
  if (!/^[awt][0-9a-f]{48}$/.test(state) || !code || code.length > 2000) throw new CardError("That SumUp login didn't work. Please try again.");
  const { data: st } = await admin.from("sumup_oauth_states").delete().eq("state", state).eq("company_id", me.company_id).eq("driver_id", me.driver_id)
    .gt("created_at", new Date(Date.now() - 15 * 60000).toISOString()).select("state");
  if (!st?.length) throw new CardError("That SumUp login has run out, or was for someone else. Please press Log in with SumUp again.");
  const t = await token({ grant_type: "authorization_code", code, redirect_uri: REDIRECT() });
  if (!t.ok) { console.error("sumup token", t.status, JSON.stringify(t.data ?? "").slice(0, 200)); throw new CardError("SumUp didn't finish the login. Please try again."); }
  return await linkWith(admin, me, String(t.data.access_token), { auth: "oauth", refresh_token: t.data.refresh_token ? String(t.data.refresh_token) : null, token_expires_at: until(t.data.expires_in) }, all);
}

// Pair: the code the Solo shows (Connections > API > Connect on the Solo).
export async function cardPair(admin: SupabaseClient, me: Me, codeIn: unknown, all?: Me[]) {
  const row = await rowOf(admin, me); if (!row) throw new CardError("Link your SumUp account first.");
  const code = String(codeIn ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z0-9]{4,12}$/.test(code)) throw new CardError("Type the code shown on your Solo.");
  const r = await sumup(await keyOf(admin, me, row), "POST", `/v0.1/merchants/${encodeURIComponent(row.merchant_code)}/readers`, { pairing_code: code, name: `TaxiDesk ${me.name}`.slice(0, 40) });
  if (!r.ok) throw new CardError(r.status === 403 ? "SumUp didn't let TaxiDesk pair a Solo on this account. Log in with SumUp again, or ask TaxiDesk." : r.status === 404 ? "That code didn't work. Make a fresh code on the Solo (it lasts 5 minutes)." : `SumUp said no (${r.status}). Try again.`);
  const upd = { reader_id: String(r.data?.id ?? ""), reader_name: r.data?.name ?? "My Solo", updated_at: new Date().toISOString() };
  await sameAccount(admin, me, all, row.merchant_code, upd);   // the same Solo for every firm on this SumUp
  return view({ ...row, ...upd });
}

/** SumUp's answers about a Solo (the reader itself, and its status), as the app needs them. online: null when SumUp can't say. */
export function soloState(reader: { status: number; data: any }, live: { ok: boolean; data: any }) {
  const st = String(reader.data?.status ?? "");
  if (reader.status === 404 || st === "expired") return { gone: true };
  if (st === "processing") return { waiting: true };
  const d = live.ok ? live.data?.data ?? live.data : null, s = String(d?.status ?? "").toUpperCase(), b = d?.battery_level;
  return { online: s === "ONLINE" ? true : s === "OFFLINE" ? false : null, battery: typeof b === "number" ? Math.round(b) : null };
}
// Is the paired Solo switched on and reachable? (the setup's last step)
export async function cardSolo(admin: SupabaseClient, me: Me) {
  const row = await rowOf(admin, me);
  if (!row) throw new CardError("Link your SumUp account first.");
  if (!row.reader_id) throw new CardError("Pair your Solo first.");
  const key = await keyOf(admin, me, row), path = `/v0.1/merchants/${encodeURIComponent(row.merchant_code)}/readers/${encodeURIComponent(row.reader_id)}`;
  const reader = await sumup(key, "GET", path);
  if (!reader.ok && reader.status !== 404) throw new CardError(reader.status === 401 ? "Your SumUp login has run out. Log in with SumUp again." : `SumUp said no (${reader.status}). Try again.`);
  return soloState(reader, reader.ok ? await sumup(key, "GET", `${path}/status`) : { ok: false, data: null });
}

// Unlink: from every firm they linked it for (it's one login).
export async function cardUnlink(admin: SupabaseClient, me: Me, all?: Me[]) {
  for (const f of all?.length ? all : [me]) {
    const { data } = await admin.from("driver_sumup").delete().eq("company_id", f.company_id).eq("driver_id", f.driver_id).select("merchant_code");
    if (data?.length) await admin.from("audit_log").insert({ company_id: f.company_id, action: "driver.card_unlinked", details: { driver: f.driver_id } });
  }
  return view(null);
}

// Send a payment to the Solo. With a job, only one of the driver's own jobs.
// A split fare on a job sends splitIn (the whole fare): each passenger pays their share, and together never more than it.
export function splitRoom(paid: { amount_pence: number }[], pence: number, splitIn: unknown) {
  if (!paid.length) return true;
  const total = Math.round(Number(splitIn));
  return Number.isFinite(total) && total <= 100000 && paid.reduce((n, p) => n + p.amount_pence, 0) + pence <= total;
}
/** What SumUp's successful transaction means for a fare we sent: paid, with any tip in it, or a different amount taken. */
export function settled(farePence: number, sentTip: number, amount: unknown, currency: unknown): { paid: boolean; tip: number; took: number } {
  const took = Math.round(Number(amount) * 100);
  const paid = Number.isFinite(took) && took >= farePence + sentTip && String(currency ?? "GBP").toUpperCase() === "GBP";
  return { paid, tip: paid ? took - farePence : 0, took };
}
/** The percentages the Solo offers the passenger, when the driver lets it ask. */
export const TIP_RATES = [0.1, 0.15, 0.2];
// tip: pence the passenger told the driver, on top of the fare. ask: the Solo asks the passenger itself.
export async function cardCharge(admin: SupabaseClient, me: Me, cabIn: unknown, penceIn: unknown, splitIn?: unknown, tipIn: { tip?: unknown; ask?: boolean } = {}) {
  const row = await rowOf(admin, me);
  if (!row) throw new CardError("Link your SumUp account first.");
  if (!row.reader_id) throw new CardError("Pair your Solo first.");
  const pence = Math.round(Number(penceIn));
  if (!Number.isFinite(pence) || pence < 100 || pence > 100000) throw new CardError("Enter an amount between £1 and £1,000.");
  const tip = Math.round(Number(tipIn.tip ?? 0));
  if (!(tip >= 0 && pence + tip <= 100000)) throw new CardError("Check the tip. The most the Solo takes at once is £1,000.");
  let cab: string | null = null, ref = "";
  if (cabIn) {
    cab = String(cabIn);
    if (!/^[0-9a-f-]{36}$/.test(cab)) throw new CardError("Job not found.");
    const { data: j } = await admin.from("booking_cabs").select("id, bookings(ref)").eq("id", cab).eq("company_id", me.company_id).eq("driver_id", me.driver_id).maybeSingle();
    if (!j) throw new CardError("Job not found.");
    ref = (j as any).bookings?.ref ?? "";
    const { data: paid } = await admin.from("card_payments").select("amount_pence").eq("company_id", me.company_id).eq("cab_id", cab).eq("status", "paid");
    if (!splitRoom(paid ?? [], pence, splitIn)) throw new CardError("This job is already paid by card.");
    await closeLinks(admin, me, row, cab);   // so they can't pay by the link as well
  }
  const { data: pay, error } = await admin.from("card_payments").insert({ company_id: me.company_id, driver_id: me.driver_id, cab_id: cab,
    amount_pence: pence, tip_pence: tip, merchant_code: row.merchant_code }).select("id").single();
  if (error) throw error;
  const path = `/v0.1/merchants/${encodeURIComponent(row.merchant_code)}/readers/${encodeURIComponent(row.reader_id)}`;
  const body: Record<string, unknown> = { total_amount: { value: pence + tip, currency: "GBP", minor_unit: 2 }, description: (ref ? `Taxi ${ref}` : "Taxi fare").slice(0, 250),
    ...(env("SUMUP_AFFILIATE_KEY") && env("SUMUP_APP_ID") ? { affiliate: { key: env("SUMUP_AFFILIATE_KEY"), app_id: env("SUMUP_APP_ID"), foreign_transaction_id: pay.id } } : {}),
    ...(tipIn.ask && !tip ? { tip_rates: TIP_RATES } : {}) };
  let key: string;
  try { key = await keyOf(admin, me, row); }
  catch (e) { await admin.from("card_payments").update({ status: "failed", failure: "sumup login ran out", updated_at: new Date().toISOString() }).eq("id", pay.id); throw e; }
  let r = await sumup(key, "POST", `${path}/checkout`, body);
  if (r.status === 422 && /BUSY|pending/i.test(JSON.stringify(r.data ?? ""))) {   // an old payment still on the Solo: stop it and try once more
    await sumup(key, "POST", `${path}/terminate`, {});
    await new Promise((ok) => setTimeout(ok, 1500));
    r = await sumup(key, "POST", `${path}/checkout`, body);
  }
  if (r.status === 400 && body.affiliate && /affiliate/i.test(JSON.stringify(r.data ?? ""))) {   // a wrong affiliate key mustn't stop a fare
    console.error("sumup affiliate key refused");
    delete body.affiliate;
    r = await sumup(key, "POST", `${path}/checkout`, body);
  }
  let asked = !!body.tip_rates;
  if (asked && r.status >= 400 && r.status < 500 && /tip_(rates|timeout)/i.test(JSON.stringify(r.data ?? ""))) {   // this Solo can't ask: take the fare without it
    delete body.tip_rates; asked = false;
    r = await sumup(key, "POST", `${path}/checkout`, body);
  }
  const ctid = r.data?.data?.client_transaction_id ?? r.data?.client_transaction_id;
  if (!r.ok || !ctid) {
    await admin.from("card_payments").update({ status: "failed", failure: `send ${r.status}`, updated_at: new Date().toISOString() }).eq("id", pay.id);
    throw new CardError(r.status === 404 ? "SumUp can't find your Solo. Pair it again." : r.status === 422 ? "The Solo isn't ready. Switch it on, make sure it has signal, and try again." : `SumUp said no (${r.status}). Try again.`);
  }
  await admin.from("card_payments").update({ client_transaction_id: ctid, updated_at: new Date().toISOString() }).eq("id", pay.id);
  return { id: pay.id, status: "sent", pence, tip, asked };
}

const OTHER = "The card was charged, but not for the amount we sent. Look at the payment in your SumUp app before you charge it again.";
// Ask SumUp how a payment went (settled, above).
export async function cardCheck(admin: SupabaseClient, me: Me, idIn: unknown) {
  const id = String(idIn ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new CardError("Payment not found.");
  const { data: p } = await admin.from("card_payments").select("*").eq("id", id).eq("company_id", me.company_id).eq("driver_id", me.driver_id).maybeSingle();
  if (!p) throw new CardError("Payment not found.");
  if (p.via === "link" && p.status !== "sent") return linkView(p);
  if (p.status !== "sent" || (!p.client_transaction_id && p.via !== "link")) return { id, status: p.status, pence: p.amount_pence, tip: p.tip_pence, code: p.transaction_code,
    ...(p.status === "failed" && String(p.failure ?? "").startsWith("amount ") ? { taken: true, why: OTHER } : {}) };
  const row = await rowOf(admin, me);
  if (!row || row.merchant_code !== p.merchant_code) return { id, status: "sent", pence: p.amount_pence };
  if (p.via === "link") return linkView(await linkLook(admin, me, row, p));
  const r = await sumup(await keyOf(admin, me, row), "GET", `/v2.1/merchants/${encodeURIComponent(row.merchant_code)}/transactions?client_transaction_id=${encodeURIComponent(p.client_transaction_id)}`);
  if (r.status === 404 || !r.ok) {
    // Nothing on SumUp yet: the passenger hasn't paid. After 10 minutes the Solo has given up.
    if (r.status === 404 && Date.now() - Date.parse(p.created_at) > 10 * 60000) {
      await admin.from("card_payments").update({ status: "failed", failure: "no payment on the Solo", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "sent");
      return { id, status: "failed", pence: p.amount_pence, why: "No card was taken." };
    }
    return { id, status: "sent", pence: p.amount_pence };
  }
  const t = r.data ?? {}, st = String(t.status ?? t.simple_status ?? "").toUpperCase();
  let status = "sent", failure: string | null = null, tip = p.tip_pence, taken = false;
  if (st === "SUCCESSFUL" || st === "PAID") {
    const s = settled(p.amount_pence, p.tip_pence, t.amount, t.currency);
    if (s.paid) { status = "paid"; tip = s.tip; } else { status = "failed"; taken = true; failure = `amount ${t.amount} ${t.currency}`; }
  }
  else if (st === "FAILED" || st === "CANCELLED") { status = st === "CANCELLED" ? "cancelled" : "failed"; failure = String(t.failure_reason ?? st).slice(0, 200); }
  if (status !== "sent") {
    await admin.from("card_payments").update({ status, failure, tip_pence: tip, transaction_code: t.transaction_code ?? null, updated_at: new Date().toISOString() }).eq("id", id).eq("status", "sent");
    if (status === "paid") await admin.from("audit_log").insert({ company_id: me.company_id, action: "driver.card_paid", details: { driver: me.driver_id, cab: p.cab_id, pence: p.amount_pence, tip, code: t.transaction_code ?? null } });
  }
  return { id, status, pence: p.amount_pence, tip, code: t.transaction_code ?? null, taken: taken || undefined, why: taken ? OTHER : status === "failed" || status === "cancelled" ? "The card wasn't taken." : undefined };
}

// Stop a payment waiting on the Solo. It stays "sent" until SumUp confirms it didn't go through.
export async function cardCancel(admin: SupabaseClient, me: Me, idIn: unknown) {
  const id = String(idIn ?? "");
  const { data: p } = await admin.from("card_payments").select("*").eq("id", id).eq("company_id", me.company_id).eq("driver_id", me.driver_id).maybeSingle();
  if (!p) throw new CardError("Payment not found.");
  const row = await rowOf(admin, me);
  if (p.via === "link") return linkView(p.status === "sent" && row?.merchant_code === p.merchant_code ? await linkLook(admin, me, row!, p as Pay, true) : p);
  if (p.status === "sent" && row?.reader_id) await sumup(await keyOf(admin, me, row), "POST", `/v0.1/merchants/${encodeURIComponent(row.merchant_code)}/readers/${encodeURIComponent(row.reader_id)}/terminate`, {});
  await new Promise((ok) => setTimeout(ok, 1500));
  return await cardCheck(admin, me, id);
}

// ---------- Request payment (110) ----------
interface Pay { id: string; status: string; via: string; amount_pence: number; created_at: string; cab_id: string | null; checkout_id: string | null; link_url: string | null; transaction_code: string | null; failure: string | null }
export const LINK_MINS = 30;                 // how long SumUp keeps the page open
const GRACE = 2 * 60000;                     // someone may be paying as it closes
/** Only ever a page of SumUp's is sent to a passenger. */
export const sumupPage = (u: unknown): string | null => { try { const x = new URL(String(u)); return x.protocol === "https:" && !x.username && !x.port && /(^|\.)sumup\.com$/.test(x.hostname) ? x.href : null; } catch { return null; } };
const linkView = (p: Pay) => ({ id: p.id, via: "link", status: p.status, pence: p.amount_pence, tip: 0, url: p.status === "sent" ? p.link_url : null, at: p.created_at, until: new Date(Date.parse(p.created_at) + LINK_MINS * 60000).toISOString(),
  code: p.transaction_code, ...(p.failure?.startsWith("amount ") ? { taken: true, why: OTHER } : p.status === "cancelled" || p.status === "failed" ? { why: "Not paid. The link is closed." } : {}) });

/** What SumUp says about the page. closed: it can't be paid any more (it ran out, or we shut it). A card that was refused can be tried again, so that isn't the end. */
export function linkState(fare: number, c: { status: number; data: any }, closed: boolean): { status: "sent" | "paid" | "failed" | "cancelled"; failure: string | null; code: string | null } {
  const st = String(c.data?.status ?? "").toUpperCase(), t = (Array.isArray(c.data?.transactions) ? c.data.transactions : []).find((x: any) => String(x?.status).toUpperCase() === "SUCCESSFUL");
  const code = t?.transaction_code ?? c.data?.transaction_code ?? null;
  if (st === "PAID") return settled(fare, 0, c.data?.amount, c.data?.currency).took === fare && String(c.data?.currency) === "GBP" ? { status: "paid", failure: null, code } : { status: "failed", failure: `amount ${c.data?.amount} ${c.data?.currency}`, code };
  if (st === "EXPIRED" || (closed && (c.status === 404 || st === "PENDING" || st === "FAILED"))) return { status: "cancelled", failure: "not paid", code: null };
  return { status: "sent", failure: null, code: null };
}
/** Asks SumUp about a link that's still open. close: shut it. After its time it's shut too, so nobody pays for a job that has gone. */
async function linkLook(admin: SupabaseClient, me: Me, row: Row, p: Pay, close = false): Promise<Pay> {
  if (!p.checkout_id) return p;
  const key = await keyOf(admin, me, row), path = `/v0.1/checkouts/${encodeURIComponent(p.checkout_id)}`;
  let shut = false;
  if (close || Date.now() - Date.parse(p.created_at) > LINK_MINS * 60000 + GRACE) { const d = await sumup(key, "DELETE", path); shut = d.ok || d.status === 404; }
  const s = linkState(p.amount_pence, await sumup(key, "GET", path), shut);
  if (s.status === "sent") return p;
  const upd = { status: s.status, failure: s.failure, transaction_code: s.code };
  const { data: won } = await admin.from("card_payments").update({ ...upd, updated_at: new Date().toISOString() }).eq("id", p.id).eq("status", "sent").select("id");
  if (s.status === "paid" && won?.length) await admin.from("audit_log").insert({ company_id: me.company_id, action: "driver.card_paid", details: { driver: me.driver_id, cab: p.cab_id, pence: p.amount_pence, tip: 0, code: s.code, via: "link" } });
  return { ...p, ...upd };
}
/** Before a job's fare is asked for another way. Refused if they've just paid, or if SumUp can't say the link is shut. */
async function closeLinks(admin: SupabaseClient, me: Me, row: Row, cab: string) {
  const { data, error } = await admin.from("card_payments").select("*").eq("company_id", me.company_id).eq("driver_id", me.driver_id).eq("cab_id", cab).eq("via", "link").eq("status", "sent");
  if (error) { if (error.code === "42703") return; throw error; }   // before 110 there are none
  for (const p of (data ?? []) as (Pay & { merchant_code: string })[]) {
    if (p.merchant_code !== row.merchant_code) continue;
    const s = (await linkLook(admin, me, row, p, true)).status;
    if (s === "paid" || s === "failed") throw new CardError("They've just paid by the link you sent. Look at Pay before you charge them again.");
    if (s === "sent") throw new CardError("The link you sent couldn't be closed, so they might pay twice. Try again in a moment.");
  }
}

/** Makes the page. pence: the price they agreed. A job can have one open link at a time: a new one closes the last. */
export async function cardAsk(admin: SupabaseClient, me: Me, cabIn: unknown, penceIn: unknown) {
  const row = await rowOf(admin, me);
  if (!row) throw new CardError("Link your SumUp account first.");
  const pence = Math.round(Number(penceIn));
  if (!Number.isFinite(pence) || pence < 100 || pence > 100000) throw new CardError("Enter an amount between £1 and £1,000.");
  let cab: string | null = null, ref = "";
  if (cabIn) {
    cab = String(cabIn);
    if (!/^[0-9a-f-]{36}$/.test(cab)) throw new CardError("Job not found.");
    const { data: j } = await admin.from("booking_cabs").select("id, bookings(ref)").eq("id", cab).eq("company_id", me.company_id).eq("driver_id", me.driver_id).maybeSingle();
    if (!j) throw new CardError("Job not found.");
    ref = (j as any).bookings?.ref ?? "";
    const { data: paid } = await admin.from("card_payments").select("id").eq("company_id", me.company_id).eq("cab_id", cab).eq("status", "paid").limit(1);
    if (paid?.length) throw new CardError("This job is already paid by card.");
    await closeLinks(admin, me, row, cab);
  }
  const key = await keyOf(admin, me, row);
  const { data: pay, error } = await admin.from("card_payments").insert({ company_id: me.company_id, driver_id: me.driver_id, cab_id: cab, amount_pence: pence, merchant_code: row.merchant_code, via: "link" }).select("*").single();
  if (error) { if (error.code === "42703" || error.code === "PGRST204") throw new CardError("Payment links aren't switched on yet."); throw error; }
  const r = await sumup(key, "POST", "/v0.1/checkouts", { checkout_reference: pay.id, amount: pence / 100, currency: "GBP", merchant_code: row.merchant_code, description: ref ? `Taxi ${ref}` : "Taxi fare", hosted_checkout: { enabled: true } })
    .catch(() => ({ ok: false, status: 0, data: null as any }));
  const url = sumupPage(r.data?.hosted_checkout_url), id = r.data?.id ? String(r.data.id) : null;
  if (!r.ok || !url || !id) {
    console.error("sumup link", r.status, JSON.stringify(r.data ?? "").slice(0, 200));
    if (id) await sumup(key, "DELETE", `/v0.1/checkouts/${encodeURIComponent(id)}`).catch(() => {});
    await admin.from("card_payments").update({ status: "failed", failure: `link ${r.status}`, updated_at: new Date().toISOString() }).eq("id", pay.id);
    if (row.auth === "oauth" && (r.status === 401 || r.status === 403)) throw new CardError("To send payment links, add a key from your own SumUp account. You only do this once.", "own_key");
    throw new CardError(r.status === 401 || r.status === 403 ? "SumUp won't let this key make payment links. Check online payments are on in your SumUp account."
      : r.ok ? "SumUp didn't send a link back. Try again." : `SumUp said no (${r.status || "no answer"}). Try again.`);
  }
  const { error: kept } = await admin.from("card_payments").update({ checkout_id: id, link_url: url, updated_at: new Date().toISOString() }).eq("id", pay.id);
  if (kept) { await sumup(key, "DELETE", `/v0.1/checkouts/${encodeURIComponent(id)}`).catch(() => {}); throw kept; }
  return linkView({ ...pay, checkout_id: id, link_url: url });
}
// Card payments on the driver's jobs (for the job cards): { cab id: {status, pence} }, latest first.
export async function cardsForJobs(admin: SupabaseClient, me: Me) {
  const { data, error } = await admin.from("card_payments").select("cab_id, status, amount_pence, tip_pence").eq("company_id", me.company_id)
    .eq("driver_id", me.driver_id).not("cab_id", "is", null).gt("created_at", new Date(Date.now() - 3 * 86400e3).toISOString()).order("created_at");
  if (error) return {};
  const out: Record<string, { status: string; pence: number; tip: number }> = {};
  for (const r of data ?? []) {
    const was = out[r.cab_id];
    if (was?.status !== "paid") out[r.cab_id] = { status: r.status, pence: r.amount_pence, tip: r.status === "paid" ? r.tip_pence : 0 };
    else if (r.status === "paid") { was.pence += r.amount_pence; was.tip += r.tip_pence; }   // a split fare: every share
  }
  return out;
}
