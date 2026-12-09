// Card payments on the driver's own SumUp Solo, through SumUp's Cloud API (migration 045).
// The driver's key is checked with SumUp and kept in driver_sumup (server only); it never goes back to the app.
// A payment is marked paid only when SumUp says the transaction is SUCCESSFUL for the same amount in pounds (fail closed).
// Needs SUMUP_AFFILIATE_KEY and SUMUP_APP_ID (TaxiDesk's affiliate key from SumUp, in Supabase > Edge Functions > Secrets).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
const API = "https://api.sumup.com";
export class CardError extends Error {}
interface Me { company_id: string; driver_id: string; name: string }
interface Row { api_key: string; merchant_code: string; merchant_name: string | null; reader_id: string | null; reader_name: string | null }

async function sumup(key: string, method: string, path: string, body?: unknown) {
  const r = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const text = await r.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: r.ok, status: r.status, data };
}
const missing = (e: { message?: string; code?: string } | null) => !!e && (e.code === "42P01" || /does not exist/i.test(e.message ?? ""));

async function rowOf(admin: SupabaseClient, me: Me): Promise<Row | null> {
  const { data, error } = await admin.from("driver_sumup").select("api_key, merchant_code, merchant_name, reader_id, reader_name")
    .eq("company_id", me.company_id).eq("driver_id", me.driver_id).maybeSingle();
  if (missing(error)) throw new CardError("Card payments aren't switched on yet.");
  if (error) throw error;
  return data as Row | null;
}
const view = (r: Row | null) => ({ ready: !!(env("SUMUP_AFFILIATE_KEY") && env("SUMUP_APP_ID")), linked: !!r,
  account: r?.merchant_name ?? r?.merchant_code ?? null, reader: r?.reader_id ? (r.reader_name || "My Solo") : null });

export async function cardStatus(admin: SupabaseClient, me: Me) {
  try { return view(await rowOf(admin, me)); } catch (e) { if (e instanceof CardError) return { ...view(null), off: true }; throw e; }
}

// Link: the driver's own key (from SumUp: Profile > Settings > Developer settings > API keys).
export async function cardLink(admin: SupabaseClient, me: Me, keyIn: unknown) {
  const key = String(keyIn ?? "").trim();
  if (!/^sup_sk_[A-Za-z0-9]{10,}$/.test(key)) throw new CardError("That doesn't look like a SumUp key. It starts with sup_sk_");
  await rowOf(admin, me);   // table there?
  const m = await sumup(key, "GET", "/v0.1/me");
  if (!m.ok) throw new CardError(m.status === 401 ? "SumUp didn't accept that key. Copy it again in full." : `SumUp said no (${m.status}). Try again.`);
  const code = m.data?.merchant_profile?.merchant_code ?? m.data?.merchant_code;
  if (!code) throw new CardError("SumUp didn't return a business account for that key.");
  const name = m.data?.merchant_profile?.business_name ?? m.data?.account?.username ?? null;
  const rd = await sumup(key, "GET", `/v0.1/merchants/${encodeURIComponent(code)}/readers`);   // a Solo they already paired
  const list: any[] = Array.isArray(rd.data?.items) ? rd.data.items : Array.isArray(rd.data) ? rd.data : [];
  const solo = list.find((x) => x?.status === "paired") ?? null;
  const rec = { company_id: me.company_id, driver_id: me.driver_id, api_key: key, merchant_code: code, merchant_name: name,
    reader_id: solo?.id ?? null, reader_name: solo?.name ?? null, verified_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  const { error } = await admin.from("driver_sumup").upsert(rec);
  if (error) throw error;
  await admin.from("audit_log").insert({ company_id: me.company_id, action: "driver.card_linked", details: { driver: me.driver_id, merchant: code } });
  return view(rec);
}

// Pair: the code the Solo shows (Connections > API > Connect on the Solo).
export async function cardPair(admin: SupabaseClient, me: Me, codeIn: unknown) {
  const row = await rowOf(admin, me); if (!row) throw new CardError("Link your SumUp account first.");
  const code = String(codeIn ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z0-9]{4,12}$/.test(code)) throw new CardError("Type the code shown on your Solo.");
  const r = await sumup(row.api_key, "POST", `/v0.1/merchants/${encodeURIComponent(row.merchant_code)}/readers`, { pairing_code: code, name: `TaxiDesk ${me.name}`.slice(0, 40) });
  if (!r.ok) throw new CardError(r.status === 404 ? "That code didn't work. Make a fresh code on the Solo (it lasts 5 minutes)." : `SumUp said no (${r.status}). Try again.`);
  const upd = { reader_id: String(r.data?.id ?? ""), reader_name: r.data?.name ?? "My Solo", updated_at: new Date().toISOString() };
  await admin.from("driver_sumup").update(upd).eq("company_id", me.company_id).eq("driver_id", me.driver_id);
  return view({ ...row, ...upd });
}

export async function cardUnlink(admin: SupabaseClient, me: Me) {
  await admin.from("driver_sumup").delete().eq("company_id", me.company_id).eq("driver_id", me.driver_id);
  await admin.from("audit_log").insert({ company_id: me.company_id, action: "driver.card_unlinked", details: { driver: me.driver_id } });
  return view(null);
}

// Send a payment to the Solo. With a job, only one of the driver's own jobs.
export async function cardCharge(admin: SupabaseClient, me: Me, cabIn: unknown, penceIn: unknown) {
  if (!env("SUMUP_AFFILIATE_KEY") || !env("SUMUP_APP_ID")) throw new CardError("Card payments aren't switched on for TaxiDesk yet.");
  const row = await rowOf(admin, me);
  if (!row) throw new CardError("Link your SumUp account first.");
  if (!row.reader_id) throw new CardError("Pair your Solo first.");
  const pence = Math.round(Number(penceIn));
  if (!Number.isFinite(pence) || pence < 100 || pence > 100000) throw new CardError("Enter an amount between £1 and £1,000.");
  let cab: string | null = null, ref = "";
  if (cabIn) {
    cab = String(cabIn);
    if (!/^[0-9a-f-]{36}$/.test(cab)) throw new CardError("Job not found.");
    const { data: j } = await admin.from("booking_cabs").select("id, bookings(ref)").eq("id", cab).eq("company_id", me.company_id).eq("driver_id", me.driver_id).maybeSingle();
    if (!j) throw new CardError("Job not found.");
    ref = (j as any).bookings?.ref ?? "";
    const { data: paid } = await admin.from("card_payments").select("id").eq("cab_id", cab).eq("status", "paid").limit(1);
    if (paid?.length) throw new CardError("This job is already paid by card.");
  }
  const { data: pay, error } = await admin.from("card_payments").insert({ company_id: me.company_id, driver_id: me.driver_id, cab_id: cab,
    amount_pence: pence, merchant_code: row.merchant_code }).select("id").single();
  if (error) throw error;
  const path = `/v0.1/merchants/${encodeURIComponent(row.merchant_code)}/readers/${encodeURIComponent(row.reader_id)}`;
  const body = { total_amount: { value: pence, currency: "GBP", minor_unit: 2 }, description: (ref ? `Taxi ${ref}` : "Taxi fare").slice(0, 250),
    affiliate: { key: env("SUMUP_AFFILIATE_KEY"), app_id: env("SUMUP_APP_ID"), foreign_transaction_id: pay.id } };
  let r = await sumup(row.api_key, "POST", `${path}/checkout`, body);
  if (r.status === 422 && /BUSY|pending/i.test(JSON.stringify(r.data ?? ""))) {   // an old payment still on the Solo: stop it and try once more
    await sumup(row.api_key, "POST", `${path}/terminate`, {});
    await new Promise((ok) => setTimeout(ok, 1500));
    r = await sumup(row.api_key, "POST", `${path}/checkout`, body);
  }
  const ctid = r.data?.data?.client_transaction_id ?? r.data?.client_transaction_id;
  if (!r.ok || !ctid) {
    await admin.from("card_payments").update({ status: "failed", failure: `send ${r.status}`, updated_at: new Date().toISOString() }).eq("id", pay.id);
    throw new CardError(r.status === 404 ? "SumUp can't find your Solo. Pair it again." : r.status === 422 ? "The Solo isn't ready. Switch it on, make sure it has signal, and try again." : `SumUp said no (${r.status}). Try again.`);
  }
  await admin.from("card_payments").update({ client_transaction_id: ctid, updated_at: new Date().toISOString() }).eq("id", pay.id);
  return { id: pay.id, status: "sent", pence };
}

// Ask SumUp how a payment went. Paid only if SumUp says SUCCESSFUL for the same amount in GBP.
export async function cardCheck(admin: SupabaseClient, me: Me, idIn: unknown) {
  const id = String(idIn ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new CardError("Payment not found.");
  const { data: p } = await admin.from("card_payments").select("*").eq("id", id).eq("company_id", me.company_id).eq("driver_id", me.driver_id).maybeSingle();
  if (!p) throw new CardError("Payment not found.");
  if (p.status !== "sent" || !p.client_transaction_id) return { id, status: p.status, pence: p.amount_pence, code: p.transaction_code };
  const row = await rowOf(admin, me);
  if (!row || row.merchant_code !== p.merchant_code) return { id, status: "sent", pence: p.amount_pence };
  const r = await sumup(row.api_key, "GET", `/v2.1/merchants/${encodeURIComponent(row.merchant_code)}/transactions?client_transaction_id=${encodeURIComponent(p.client_transaction_id)}`);
  if (r.status === 404 || !r.ok) {
    // Nothing on SumUp yet: the passenger hasn't paid. After 10 minutes the Solo has given up.
    if (r.status === 404 && Date.now() - Date.parse(p.created_at) > 10 * 60000) {
      await admin.from("card_payments").update({ status: "failed", failure: "no payment on the Solo", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "sent");
      return { id, status: "failed", pence: p.amount_pence, why: "No card was taken." };
    }
    return { id, status: "sent", pence: p.amount_pence };
  }
  const t = r.data ?? {}, st = String(t.status ?? t.simple_status ?? "").toUpperCase();
  const amountOk = Math.round(Number(t.amount) * 100) === p.amount_pence && String(t.currency ?? "GBP").toUpperCase() === "GBP";
  let status = "sent", failure: string | null = null;
  if (st === "SUCCESSFUL" || st === "PAID") { if (amountOk) status = "paid"; else { status = "failed"; failure = `amount ${t.amount} ${t.currency}`; } }
  else if (st === "FAILED" || st === "CANCELLED") { status = st === "CANCELLED" ? "cancelled" : "failed"; failure = String(t.failure_reason ?? st).slice(0, 200); }
  if (status !== "sent") {
    await admin.from("card_payments").update({ status, failure, transaction_code: t.transaction_code ?? null, updated_at: new Date().toISOString() }).eq("id", id).eq("status", "sent");
    if (status === "paid") await admin.from("audit_log").insert({ company_id: me.company_id, action: "driver.card_paid", details: { driver: me.driver_id, cab: p.cab_id, pence: p.amount_pence, code: t.transaction_code ?? null } });
  }
  return { id, status, pence: p.amount_pence, code: t.transaction_code ?? null, why: status === "failed" || status === "cancelled" ? "The card wasn't taken." : undefined };
}

// Stop a payment waiting on the Solo. It stays "sent" until SumUp confirms it didn't go through.
export async function cardCancel(admin: SupabaseClient, me: Me, idIn: unknown) {
  const id = String(idIn ?? "");
  const { data: p } = await admin.from("card_payments").select("status").eq("id", id).eq("company_id", me.company_id).eq("driver_id", me.driver_id).maybeSingle();
  if (!p) throw new CardError("Payment not found.");
  const row = await rowOf(admin, me);
  if (p.status === "sent" && row?.reader_id) await sumup(row.api_key, "POST", `/v0.1/merchants/${encodeURIComponent(row.merchant_code)}/readers/${encodeURIComponent(row.reader_id)}/terminate`, {});
  await new Promise((ok) => setTimeout(ok, 1500));
  return await cardCheck(admin, me, id);
}

// Card payments on the driver's jobs (for the job cards): { cab id: {status, pence} }, latest first.
export async function cardsForJobs(admin: SupabaseClient, me: Me) {
  const { data, error } = await admin.from("card_payments").select("cab_id, status, amount_pence").eq("company_id", me.company_id)
    .eq("driver_id", me.driver_id).not("cab_id", "is", null).gt("created_at", new Date(Date.now() - 3 * 86400e3).toISOString()).order("created_at");
  if (error) return {};
  const out: Record<string, { status: string; pence: number }> = {};
  for (const r of data ?? []) if (out[r.cab_id]?.status !== "paid") out[r.cab_id] = { status: r.status, pence: r.amount_pence };
  return out;
}
