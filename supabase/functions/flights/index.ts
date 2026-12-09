// Flight delays on airport pickups (migration 042). Called every 10 minutes by the database's schedule (pg_cron),
// with a key the migration made and keeps in the database vault: nobody types or sees it.
// Does nothing until AERODATABOX_KEY is set (Supabase > Edge Functions > Secrets). See _shared/flight_watch.ts.
// Also offers a cab after a flight suggestion (_shared/flight_follow.ts, migration 043), once TRAVELPAYOUTS_* are set.
import { createClient } from "npm:@supabase/supabase-js@2";
import { watchFlights } from "../_shared/flight_watch.ts";
import { followFlights } from "../_shared/flight_follow.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Not found" }, 404);
  const key = req.headers.get("x-watch-key") ?? "";
  const { data: ok } = key.length >= 32 ? await admin.rpc("flight_watch_key_ok", { p_key: key }) : { data: false };
  if (ok !== true) return json({ error: "Not allowed" }, 403);
  // taxi offer after a flight suggestion (migration 043): its own try, so neither job stops the other
  const follow = await followFlights(admin).catch((e) => ({ error: (e as Error).message }));
  if ((follow as any).told || (follow as any).followed || (follow as any).error) console.log("flight follow:", JSON.stringify(follow));
  try {
    const r = await watchFlights(admin);
    if ((r as any).moved || (r as any).told) console.log("flight watch:", JSON.stringify(r));
    return json(r);
  } catch (e) {
    console.error("flight watch:", e);
    return json({ error: (e as Error).message }, 500);
  }
});
