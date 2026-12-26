// Passing on a job the office gave a driver, and handing one back (migration 092). Used by the driver function, which has
// checked who is asking. Every change goes through the database's cab_pass_... functions: only drivers in the TaxiCode Club
// who also drive for the job's own firm can be asked, and the job moves to the new driver in one step, so the office's
// screen and the passenger's tracking page change at once. Here: who gets an alert.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { ShowError } from "./media.ts";
import { tellCustomer } from "./notify.ts";
import { money, when } from "./offers.ts";
import { pushDriver } from "./push.ts";

interface Me { company_id: string; driver_id: string }
interface Job { cab: string; ref: string; vip: boolean; pickup_at: string; pickup: string; name: string }
const UUID = /^[0-9a-f-]{36}$/;
const CODE = /^[A-Z0-9]{4}$/;
const line = (j: { vip: boolean; pickup_at: string; pickup: string }) => `${when(j.pickup_at)}\n${j.vip ? "VIP job" : j.pickup}`;
const id = (v: unknown) => { const s = String(v ?? ""); if (!UUID.test(s)) throw new ShowError("Job not found."); return s; };
// the functions' own words are for the driver to read; anything else isn't
const said = (e: { code?: string; message: string }) => { if (e.code !== "P0001") console.error("cab pass:", e.message); return new ShowError(e.code === "P0001" ? e.message : "Couldn't do that. Please try again."); };

/** What the app shows. {on: false} before migration 092. */
export async function cabPassHome(admin: SupabaseClient, me: Me) {
  const { data } = await admin.rpc("cab_pass_home", { p_company: me.company_id, p_driver: me.driver_id });
  return data ?? { on: false };
}

/** The boss's own app (034), as the office might be a phone. The office screen hears from the database itself. */
async function tellBoss(admin: SupabaseClient, me: Me, title: string, body: string) {
  const { data } = await admin.from("drivers").select("id").eq("company_id", me.company_id).eq("active", true).eq("sees_new_jobs", true).neq("id", me.driver_id);
  for (const d of data ?? []) await pushDriver(admin, me.company_id, d.id, { title, body, urgent: true }).catch(() => 0);
}

/** Ask everyone in the club who drives for this office, or one of them (to). */
export async function cabPass(admin: SupabaseClient, me: Me, cab: unknown, to?: unknown) {
  if (to != null && !CODE.test(String(to))) throw new ShowError("Driver not found.");
  const { data, error } = await admin.rpc("cab_pass_start", { p_company: me.company_id, p_driver: me.driver_id, p_cab: id(cab), p_codes: to != null ? [String(to)] : null });
  if (error) throw said(error);
  const j = data as Job & { asked: string[]; dropoff: string | null; pay_pence: number };
  await Promise.all(j.asked.map((d) => pushDriver(admin, me.company_id, d, { title: `🤝 ${j.name.split(" ")[0]} is passing on a job`, tag: `pass-${cab}`, urgent: true,
    body: `${line(j)}${!j.vip && j.dropoff ? `\nto ${j.dropoff}` : ""}\nPay ${money(j.pay_pence)}\n${j.asked.length > 1 ? "First to accept gets it." : "Accept or say no in the app."}` }).catch(() => 0)));
  return { result: "asking", asked: j.asked.length };
}

export async function cabPassStop(admin: SupabaseClient, me: Me, cab: unknown) {
  const { data, error } = await admin.rpc("cab_pass_stop", { p_company: me.company_id, p_driver: me.driver_id, p_cab: id(cab) });
  if (error) throw said(error);
  return { result: data === true ? "stopped" : "gone" };
}

/** Yes: the job is theirs at once, and the first driver, the boss and the passenger are told. */
export async function cabPassAnswer(admin: SupabaseClient, me: Me, pass: unknown, yes: boolean) {
  const { data, error } = await admin.rpc("cab_pass_answer", { p_company: me.company_id, p_driver: me.driver_id, p_pass: id(pass), p_yes: yes });
  if (error) throw said(error);
  const j = data as Job & { from: string; from_name: string; got?: boolean; gone?: boolean; none?: boolean };
  if (j.gone) return { result: "gone" };
  if (j.got) {
    await pushDriver(admin, me.company_id, j.from, { title: `🤝 ${j.name} took job ${j.ref}`, body: `${line(j)}\nThe office has been told.`, tag: `pass-${j.cab}`, urgent: true }).catch(() => 0);
    await tellBoss(admin, me, `Job ${j.ref} passed on`, `${j.from_name} to ${j.name}\n${line(j)}`).catch((e) => console.error("pass boss:", e?.message));
    await tellCustomer(admin, me.company_id, j.cab, "allocated").catch((e) => console.error(e));
    return { result: "accepted" };
  }
  if (j.none) await nobody(admin, { company_id: me.company_id, driver_id: j.from, ...j });
  return { result: "declined" };
}

/** Give it back to the office: it needs a driver again. */
export async function cabHandBack(admin: SupabaseClient, me: Me, cab: unknown) {
  const { data, error } = await admin.rpc("cab_hand_back", { p_company: me.company_id, p_driver: me.driver_id, p_cab: id(cab) });
  if (error) throw said(error);
  const j = data as Job;
  await tellBoss(admin, me, `⚠️ Job ${j.ref} needs a driver`, `${j.name} can't do it.\n${line(j)}`).catch((e) => console.error("back boss:", e?.message));
  return { result: "back" };
}

const nobody = (admin: SupabaseClient, j: { company_id: string; driver_id: string; ref: string; vip: boolean; pickup_at: string; pickup: string }) =>
  pushDriver(admin, j.company_id, j.driver_id, { title: `Nobody could take job ${j.ref}`, body: `${line(j)}\nIt's still yours. You can give it back to the office.`, urgent: true }).catch(() => 0);

/** The 5-minute schedule: jobs nobody answered in time. */
export async function cabPassDue(admin: SupabaseClient) {
  const { data, error } = await admin.rpc("cab_pass_due");
  if (error) throw error;
  for (const j of data ?? []) await nobody(admin, j);
  return { due: (data ?? []).length };
}
