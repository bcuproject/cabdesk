// TaxiCode for drivers (no login): the sign-up form and each driver's own TaxiCode page (web/taxicode.html).
// The driver's page signs in with the private key in its link, sent in the body (never in the address).
//   POST {action: "register", details, invite?}   → {code, key}: a new TaxiCode (invite = link from the WhatsApp number)
//   POST {action: "me", key}                      → their details and the firms that have asked
//   POST {action: "save", key, details}           → update their details
//   POST {action: "answer", key, request, yes}    → Yes or No to one firm (Yes copies the details into that firm)
//   POST {action: "delete", key}                  → delete their TaxiCode (firms already added keep their copy)
//   GET                                           → {whatsapp: true} when the TaxiCode WhatsApp number is set up
import { createClient } from "npm:@supabase/supabase-js@2";
import { taxicodeWa } from "../_shared/taxicode.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "apikey, content-type, x-client-info, authorization",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const KEY = /^[0-9a-f]{64}$/, UUID = /^[0-9a-f-]{36}$/;
const GONE = "This TaxiCode link isn't valid any more.";
const tidy = (e: { message: string }) => e.message.replace(/^.*?: /, "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    if (req.method === "GET") return json({ whatsapp: !!taxicodeWa(), number: env("TAXICODE_DISPLAY_NUMBER") || null });
    if (req.method !== "POST") return json({ error: "Not found" }, 404);
    const p = await req.json();
    const d = p.details && typeof p.details === "object" && !Array.isArray(p.details) ? p.details : {};
    if (p.action === "register") {
      if (p.website) return json({ error: "Please try again." }, 400);       // hidden field: bots fill it in
      const invite = p.invite ? String(p.invite) : null;
      if (invite && !KEY.test(invite)) return json({ error: "This sign-up link isn't valid. Text TAXICODE again for a new one." }, 400);
      const { data, error } = await admin.rpc("taxicode_register", { p: d, p_invite: invite });
      return error ? json({ error: tidy(error) }, 400) : json(data);
    }
    const key = String(p.key ?? "");
    if (!KEY.test(key)) return json({ error: GONE }, 404);
    if (p.action === "me") {
      const { data } = await admin.rpc("taxicode_me", { p_key: key });
      return data ? json(data) : json({ error: GONE }, 404);
    }
    if (p.action === "save") {
      const { data, error } = await admin.rpc("taxicode_save", { p_key: key, p: d });
      return error ? json({ error: tidy(error) }, 400) : json(data);
    }
    if (p.action === "answer") {
      const id = String(p.request ?? "");
      if (!UUID.test(id)) return json({ error: "Request not found" }, 404);
      const { error } = await admin.rpc("taxicode_answer", { p_key: key, p_request: id, p_yes: p.yes === true });
      if (error) return json({ error: tidy(error) }, 400);
      const { data } = await admin.rpc("taxicode_me", { p_key: key });
      return json(data);
    }
    if (p.action === "delete") {
      const { data } = await admin.rpc("taxicode_delete", { p_key: key });
      return data ? json({ deleted: true }) : json({ error: GONE }, 404);
    }
    return json({ error: "Not found" }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: "Something went wrong, please try again." }, 500);
  }
});
