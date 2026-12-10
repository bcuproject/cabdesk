// Places a firm already knows, so the AI readers (WhatsApp reader.ts, email email_reader.ts) can fill in a town that a
// customer left out ("52a David Road" → "52a David Road, Coventry") instead of asking. Two lists, this firm only:
//  - the customer's own places: pickups, drop-offs and stops on their earlier requests (by their phone or email)
//  - the firm's usual places: the addresses its jobs and requests use most in the last year
// The AI only uses one when it clearly matches; if two match with different towns, it asks which one.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const CUSTOMER_ROWS = 40;          // their last 40 requests
const FIRM_ROWS = 600;             // the firm's last 600 requests and 600 jobs
const FIRM_TOP = 40;               // its 40 most used places

type Row = { pickup?: string | null; dropoff?: string | null; vias?: string[] | null };

/** The distinct places in these rows, most used first (ties: most recent first). Case and spacing don't count. */
export function placesOf(rows: Row[], top: number): string[] {
  const seen = new Map<string, { place: string; n: number; first: number }>();
  let i = 0;
  for (const r of rows) {
    for (const p of [r.pickup, ...(r.vias ?? []), r.dropoff]) {
      const place = String(p ?? "").replace(/\s+/g, " ").trim();
      if (place.length < 4 || place.length > 160) continue;
      const key = place.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const had = seen.get(key);
      if (had) had.n++; else seen.set(key, { place, n: 1, first: i });
      i++;
    }
  }
  return [...seen.values()].sort((a, b) => b.n - a.n || a.first - b.first).slice(0, top).map((x) => x.place);
}

/** The two lists as text for the AI, or "" when the firm has nothing yet. */
export async function knownPlaces(db: SupabaseClient, company: string, who: { phone?: string; email?: string }): Promise<string> {
  const year = new Date(Date.now() - 365 * 86400_000).toISOString();
  const theirs = (who.phone || who.email)
    ? db.from("enquiries").select("pickup,dropoff,vias").eq("company_id", company)
        .eq(who.phone ? "contact_phone" : "contact_email", who.phone || who.email!).order("created_at", { ascending: false }).limit(CUSTOMER_ROWS)
    : Promise.resolve({ data: [] as Row[] });
  const [mine, enqs, jobs] = await Promise.all([
    Promise.resolve(theirs).then((r) => (r.data ?? []) as Row[], () => [] as Row[]),
    Promise.resolve(db.from("enquiries").select("pickup,dropoff,vias").eq("company_id", company).gte("created_at", year)
      .order("created_at", { ascending: false }).limit(FIRM_ROWS)).then((r) => (r.data ?? []) as Row[], () => [] as Row[]),
    Promise.resolve(db.from("bookings").select("pickup,dropoff,vias").eq("company_id", company).gte("created_at", year)
      .order("created_at", { ascending: false }).limit(FIRM_ROWS)).then((r) => (r.data ?? []) as Row[], () => [] as Row[]),
  ]);
  const own = placesOf(mine, 25);
  const ownKeys = new Set(own.map((p) => p.toLowerCase()));
  const firm = placesOf([...jobs, ...enqs], FIRM_TOP + own.length).filter((p) => !ownKeys.has(p.toLowerCase())).slice(0, FIRM_TOP);
  return [
    own.length ? `Places this customer has used before (most used first):\n${own.map((p) => `- ${p}`).join("\n")}` : "",
    firm.length ? `The firm's usual places (most used first):\n${firm.map((p) => `- ${p}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

/** The rule both readers follow, added to their instructions. */
export const KNOWN_PLACES_RULE = `- Known places: when a place is given without its town or area (e.g. "52a David Road", "the Hilton"), look for it in
  "Places this customer has used before", then in "The firm's usual places". If exactly one place matches (same street
  and house number, or same hotel/venue name; ignore typos and letter case), use that full place and don't ask about
  it. If two or more match in different towns, ask which one, naming the towns. If none match, follow the usual rules.
  A town the customer does give always wins over a known place.`;
