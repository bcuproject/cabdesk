// CabDesk public endpoints (no login): a company's booking form and a driver's job page.
//   GET  ?c=<company-slug>       → company name for the booking form
//   POST {c, ...trip}            → new enquiry for that company
//   GET  ?t=<offer-token>        → the job a driver has accepted
import { createClient } from "npm:@supabase/supabase-js@2";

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
