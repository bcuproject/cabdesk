// TaxiDesk public endpoints (no login): a company's booking form and a driver's job page.
//   GET  ?c=<company-slug>       → company name for the booking form
//   POST {c, ...trip}            → new enquiry for that company
//   GET  ?t=<offer-token>        → the job a driver has accepted
//   POST {t, step}               → the driver taps On my way, Arrived, Passenger on board, Done or No-show
//   POST {t, lat, lng}           → the driver's position while the job is live (for the office map)
import { createClient } from "npm:@supabase/supabase-js@2";
import { tellCustomer } from "../_shared/notify.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "apikey, content-type, x-client-info, authorization",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const SLUG = /^[a-z0-9][a-z0-9-]{2,40}$/, UUID = /^[0-9a-f-]{36}$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  try {
    if (req.method === "GET" && url.searchParams.has("t")) {
      const t = url.searchParams.get("t")!;
      if (!UUID.test(t)) return json({ error: "Link not valid" }, 404);
      const { data } = await admin.rpc("driver_job", { p_token: t });
      return data ? json(data) : json({ error: "This job isn't available on this link any more." }, 404);
    }
    if (req.method === "GET") {
      const c = (url.searchParams.get("c") ?? "").toLowerCase();
      if (!SLUG.test(c)) return json({ error: "Company not found" }, 404);
      const { data } = await admin.rpc("public_company", { p_slug: c });
      return data ? json(data) : json({ error: "Company not found" }, 404);
    }
    if (req.method === "POST") {
      const p = await req.json();
      if (p.t !== undefined) {
        const t = String(p.t);
        if (!UUID.test(t)) return json({ error: "Link not valid" }, 404);
        if (p.step === undefined && p.lat !== undefined) {
          const { data: ok } = await admin.rpc("driver_location", { p_token: t, p_lat: Number(p.lat), p_lng: Number(p.lng) });
          return json({ ok: ok === true });
        }
        const { data: s, error } = await admin.rpc("driver_step", { p_token: t, p_step: String(p.step ?? "") });
        if (error) return json({ error: error.message.replace(/^.*?: /, "") }, 400);
        if (s.step === "on_way" || s.step === "arrived") await tellCustomer(admin, s.company_id, s.cab_id, s.step);
        const { data } = await admin.rpc("driver_job", { p_token: t });
        return json(data ?? {});
      }
      if (p.website) return json({ ref: "OK" });        // hidden field: bots fill it in
      const c = String(p.c ?? "").toLowerCase();
      if (!SLUG.test(c)) return json({ error: "Company not found" }, 404);
      const { data, error } = await admin.rpc("public_enquiry", { p_slug: c, p });
      if (error) return json({ error: error.message.replace(/^.*?: /, "") }, 400);
      return json({ ref: data });
    }
    return json({ error: "Not found" }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: "Something went wrong, please try again." }, 500);
  }
});
