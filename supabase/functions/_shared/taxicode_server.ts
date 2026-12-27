// TaxiCode on its own server (repository taxicode-server) is the register of drivers; TaxiDesk follows it (migration 088).
// OFF unless the secrets TAXICODE_URL (its function's address) and TAXICODE_KEY (TaxiDesk's key there) are set AND
// taxicode_server.is_on is true in the database. While it's off nothing here is used and everything works as it did before.
//   * Drivers sign up, sign in, change their details and answer firms there: driverThere passes those on.
//   * followTaxiCode takes what changed there into TaxiDesk's own copy, and tells it what changed here: firms, and drivers' statuses.
//   * Their earnings are kept there: what they type in, what the Pay screen took, and the report. Firm jobs stay here and go with each question.
//   * Their receipts and monthly invoices are made and kept there, and opened on TaxiCode's own page.
//   * Their own bookings, favourite passengers and the drivers they share work with are kept there too: taxicode_diary.ts.
//   * Positions go there as they arrive, and nowhere are they kept but as the latest one.
// Never log a driver's key, or TAXICODE_KEY.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { EarnReport } from "./taxicode_tools.ts";

type Any = Record<string, any>;
const URL_ = Deno.env.get("TAXICODE_URL") ?? "", KEY = Deno.env.get("TAXICODE_KEY") ?? "";
const KEY_OK = /^[0-9a-f]{64}$/;
export class ThereError extends Error { constructor(m: string, public status = 400) { super(m); } }

/** Runs on after the answer has gone. */
export const later = (p: Promise<unknown>) => {
  const q = p.catch((e) => console.error("taxicode server:", e?.message));
  (globalThis as any).EdgeRuntime?.waitUntil?.(q);
};

/** Is TaxiDesk following the TaxiCode server? fresh: it said this driver's sign-in was good in the last 5 minutes. */
export async function following(admin: SupabaseClient, key?: string): Promise<{ site: string; fresh: boolean } | null> {
  if (!URL_ || !KEY) return null;
  const { data } = await admin.rpc("taxicode_server_check", { p_key: key ?? null });   // an error (before migration 088) means no
  return data?.on === true ? { site: data.site, fresh: data.fresh === true } : null;
}

async function post(body: Any, key = "", ms = 6000): Promise<{ status: number; body: Any }> {
  const r = await fetch(URL_, { method: "POST", signal: AbortSignal.timeout(ms), headers: { "content-type": "application/json", ...(key ? { "x-taxicode-key": key } : {}) }, body: JSON.stringify(body) })
    .catch(() => { throw new ThereError("TaxiCode isn't answering. Please try again in a minute.", 503); });
  return { status: r.status, body: await r.json().catch(() => ({ error: "TaxiCode isn't answering. Please try again in a minute." })) };
}
/** Something anyone may ask, like a passenger with a sticker. */
export async function noKey(body: Any): Promise<Any> {
  const r = await post(body, "", 8000);
  if (r.status !== 200) throw new ThereError(String(r.body?.error ?? "TaxiCode said no."), r.status);
  return r.body;
}
/** As TaxiDesk itself. */
export { ask as asTaxiDesk };
async function ask(body: Any, ms?: number): Promise<Any> {
  const r = await post(body, KEY, ms);
  if (r.status !== 200) throw new ThereError(String(r.body?.error ?? "TaxiCode said no."), r.status);
  return r.body;
}

// What a driver does on their TaxiCode page or signing in to the app, and what a firm's own system asks about drivers.
const DRIVER = ["register", "me", "save", "answer", "photo", "welcome", "delete", "signin_start", "signin_pin", "link_view", "link_answer"];
const FIRM = ["partner_ask", "partner_lookup", "partner_requests", "partner_cancel", "partner_changes"];
/** Passes the request on as it is, and gives back TaxiCode's answer. Null: not one of these, TaxiDesk answers it. */
export async function passOn(p: Any, firmKey: string): Promise<{ status: number; body: Any } | null> {
  if (DRIVER.includes(p.action)) return await post(p, "", 15000);
  return FIRM.includes(p.action) ? await post(p, KEY_OK.test(firmKey) ? firmKey : "", 15000) : null;
}

/** The driver app's sign-in: true if it's good. TaxiCode is asked at most every 5 minutes; if it can't answer, a sign-in it has said yes to before still works. */
export async function signedIn(admin: SupabaseClient, key: string, fresh: boolean, known: boolean): Promise<boolean> {
  if (fresh && known) return true;
  if (!KEY_OK.test(key)) return false;
  let d: Any | null;
  try { d = (await ask({ action: "system_driver", driver_key: key }, 4000)).driver; } catch (e) { if (known) { console.error("taxicode server: sign-in not checked"); return true; } throw e; }
  if (d) await mirror(admin, d);
  const { error } = await admin.rpc("taxicode_server_key", { p_key: key, p_code: d?.code ?? null });
  if (error) throw error;
  return !!d;
}
async function mirror(admin: SupabaseClient, d: Any) {
  const { error } = await admin.rpc("taxicode_mirror", { p: d });
  if (error) throw error;
}

/** Something the signed-in driver does that belongs to TaxiCode, and then TaxiDesk's copy at once. */
export async function driverDoes(admin: SupabaseClient, key: string, body: Any) {
  const r = await post({ ...body, key });
  if (r.status !== 200) throw new ThereError(String(r.body?.error ?? "TaxiCode said no."), r.status);
  const d = (await ask({ action: "system_driver", driver_key: key })).driver;
  if (d) await mirror(admin, d);
}
/** Joining a firm by themselves (082). */
export async function driverJoins(admin: SupabaseClient, key: string, company: string) {
  const d = (await ask({ action: "system_driver", driver_key: key })).driver;
  const firm = d?.joins?.find((j: Any) => j.firm === company)?.id;
  if (!firm && !d?.firms?.includes(company)) throw new ThereError("You can't join from here. Please speak to the firm.");
  await (firm ? driverDoes(admin, key, { action: "join", firm }) : mirror(admin, d));
}
// What's the driver's alone is kept on TaxiCode: every question goes with their own key.
export async function mine(key: string, body: Any, ms = 8000): Promise<Any> {
  const r = await post({ ...body, key }, "", ms);
  if (r.status !== 200) throw new ThereError(String(r.body?.error ?? "TaxiCode said no."), r.status);
  return r.body;
}
/** Their report. The jobs, card payments and own bookings that TaxiDesk has go with the question (095); TaxiCode uses them for the answer and doesn't keep them. */
export const reportThere = (admin: SupabaseClient, key: string, code: string, ms = 8000): EarnReport => async (from, to, items) => {
  const { data: found, error } = await admin.rpc("taxicode_earnings_found", { p_code: code, p_from: from, p_to: to, p_items: items });
  if (error) throw error;
  return await mine(key, { action: "earnings_report", from, to, items, found }, ms) as Awaited<ReturnType<EarnReport>>;
};
export const takingsThere = (key: string, rows: Any[]) => rows.length ? mine(key, { action: "earnings_takings", rows }) : Promise.resolve({ ok: true, saved: 0 });
export const earnFixThere = (key: string, p: Any) => mine(key, { action: "earnings_fix", item: p.item, off: p.off === true, pence: p.pence == null ? null : Math.round(Number(p.pence)) });
/** What they type in. */
export const logAddThere = (key: string, p: Any) => mine(key, { action: "earnings_add", entry: { day: p.day, fares_pence: p.fares_pence, tips_pence: p.tips_pence, costs_pence: p.costs_pence, miles: p.miles,
  jobs: p.jobs, note: p.note, on_top: p.on_top === true } });
export const logRemoveThere = (key: string, id: unknown) => mine(key, { action: "earnings_remove", id: String(id ?? "") });
export const logListThere = (key: string, year: unknown) => mine(key, { action: "earnings", year: Number(year) || null });
/** Receipts and invoices. Null if TaxiCode doesn't answer: the rest of the Me tab still opens. */
export const papersThere = (key: string): Promise<Any | null> => mine(key, { action: "papers" }, 5000).catch((e) => (console.error("receipts there:", e.message), null));
export const receiptThere = (key: string, p: Any) => mine(key, { action: "receipt_make", entry: { ask_id: p.ask_id, diary_id: p.diary_id, trip_at: p.trip_at, pickup: p.pickup, dropoff: p.dropoff, passenger: p.passenger,
  email: p.email, account: p.account, fare_pence: p.fare_pence, extras_pence: p.extras_pence, tip_pence: p.tip_pence, paid: p.paid, note: p.note, send: p.send } }, 15000);
export const invoiceThere = (key: string, p: Any) => mine(key, { action: "invoice_make", entry: { account: p.account, month: p.month, email: p.email, address: p.address } }, 15000);
export const paperMailThere = (key: string, action: "receipt_email" | "invoice_email", p: Any) => mine(key, { action, id: String(p.id ?? ""), email: p.email }, 15000);
export const footerThere = (key: string, text: unknown) => mine(key, { action: "receipt_footer", text: String(text ?? "") });
export const signOutThere = (key: string) => post({ action: "signout", key });

/** The driver's position, for every firm they said yes to. TaxiCode keeps only the latest, and only while they're ON and share it. */
export const placeThere = (key: string, lat: number, lng: number) => post({ action: "location", key, lat, lng }, "", 4000);
/** The driver's status as it is here now. With no firm here to say it for, the driver's own sign-in says it. */
export async function stateThere(admin: SupabaseClient, code: string, own?: { key: string; state: string }) {
  if (own) { await post({ action: "state", key: own.key, state: own.state }, "", 4000); return; }
  await sendStates(admin, code);
}
async function sendStates(admin: SupabaseClient, code: string | null) {
  const { data, error } = await admin.rpc("taxicode_server_states", { p_code: code });
  if (error) throw error;
  for (const s of (data ?? []) as Any[]) {
    await ask({ action: "partner_state", firm: s.firm, code: s.code, state: s.state }, 4000);
    await admin.rpc("taxicode_server_state_sent", { p_code: s.code, p_at: s.state_at });
  }
}
/** A position from a firm's own system (069), for the other firms. */
export const firmPlaceThere = (firmKey: string, p: Any) => post({ action: "partner_location", code: p.code, lat: p.lat, lng: p.lng, on: p.on !== false }, firmKey, 4000);

async function sendFirms(admin: SupabaseClient, company: string | null) {
  const { data, error } = await admin.rpc("taxicode_server_firms_due", { p_company: company });
  if (error) throw error;
  for (const f of (data ?? []) as Any[]) {
    await ask({ action: "system_firm", firm: f.firm, ...f.body });
    await admin.rpc("taxicode_server_firm_sent", { p_company: f.firm, p_body: f.body });
  }
}

/** The office asks a driver by TaxiCode. The caller has checked they may. */
export async function officeAsks(admin: SupabaseClient, company: string, code: string, by: string | null) {
  await sendFirms(admin, company);
  const r = await ask({ action: "partner_ask", firm: company, code }, 15000);
  const { error } = await admin.rpc("taxicode_server_asked", { p_company: company, p_id: r.id, p_code: r.code, p_by: by });
  if (error) throw error;
  return r;
}
export async function officeCancels(admin: SupabaseClient, company: string, request: string) {
  await ask({ action: "partner_cancel", firm: company, request });
  const { error } = await admin.rpc("taxicode_server_cancelled", { p_company: company, p_id: request });
  if (error) throw error;
  later(followTaxiCode(admin));   // the driver may have answered just before
}

/** The firm's entry in TaxiCode's list of firms offering work. listing: what the owner filled in, or nothing to only read it. The caller has checked they may. */
export async function firmListing(admin: SupabaseClient, company: string, listing?: Any) {
  await sendFirms(admin, company);
  return await ask({ action: "partner_listing", firm: company, ...(listing ? { listing } : {}) });
}

/** Takes every change since last time. Called when TaxiCode says something changed, and every 5 minutes in case that was missed.
 *  A driver who can't be taken is put aside and asked for again next time, so one never holds up the rest. */
export async function followTaxiCode(admin: SupabaseClient, everything = false) {
  const { data: s, error } = await admin.rpc("taxicode_server_start");
  if (error) throw error;
  if (!s) return { ran: false };
  let since = Number(s.since), codes = s.codes as string[], took = 0, failed = 0;
  if (everything) {
    await sendFirms(admin, null).catch((e) => console.error("taxicode server: firms:", e.message));
    await sendStates(admin, null).catch((e) => console.error("taxicode server: statuses:", e.message));
  }
  for (let go = true, i = 0; go && i < 100; i++) {
    const r = await ask({ action: "system_changes", since, codes }), ok: string[] = [], bad: Any[] = [];
    for (const d of r.drivers as Any[]) {
      await mirror(admin, d).then(() => ok.push(d.code), (e) => { console.error("taxicode server: a driver couldn't be taken:", e.message); bad.push({ code: d.code, error: String(e.message) }); });
    }
    since = Number(r.seq); codes = []; took += ok.length; failed = bad.length;
    const { data: again, error: e2 } = await admin.rpc("taxicode_server_took", { p_since: since, p_ok: ok, p_failed: bad, p_more: r.more === true });
    if (e2) throw e2;
    go = again === true;
  }
  return { ran: true, took, failed };
}
