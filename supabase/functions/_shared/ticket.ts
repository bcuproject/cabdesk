// A picture of a flight ticket, from a driver in the app or a passenger on a linked system's WhatsApp. Read as the booking form does (flights.ts):
// Claude gives back the flight, and the picture isn't kept.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type CardInfo, CardError, readCard } from "./flights.ts";

/** Said as it is to whoever sent the picture. */
export class TicketError extends Error {}
const SORRY = "We couldn't read that picture. Please type the flight number instead.", TOO_MANY = "That's a lot of pictures for one day. Please type the flight number instead.";
const PER_FIRM = 300, PER_DRIVER = 20, DAY = 86400000;      // a day, as each picture costs money
const solo = new Map<string, number[]>();      // drivers with no firm yet, who have nowhere to be counted: by this copy of the server

/** driver: their TaxiCode, when it's a driver who sent it */
export async function readTicket(admin: SupabaseClient, company: string | null, p: Record<string, unknown>, by: { driver?: string; via: string }): Promise<CardInfo> {
  const image = String(p.image ?? "").replace(/^data:[^,]*,/, ""), since = new Date(Date.now() - DAY).toISOString();
  if (!image) throw new TicketError("Please choose a picture.");
  const count = () => admin.from("audit_log").select("id", { count: "exact", head: true }).eq("action", "card.read").gte("created_at", since);
  const [firm, driver] = await Promise.all([company ? count().eq("company_id", company) : null, company && by.driver ? count().eq("details->>driver", by.driver) : null]);
  if (firm?.error || driver?.error) throw firm?.error ?? driver?.error;
  const mine = !company && by.driver ? (solo.get(by.driver) ?? []).filter((t) => t > Date.now() - DAY) : [];
  if ((firm?.count ?? 0) >= PER_FIRM || (driver?.count ?? mine.length) >= PER_DRIVER) throw new TicketError(TOO_MANY);
  if (company) {      // counted before it's read, so that one that can't be read counts too
    const { error } = await admin.from("audit_log").insert({ company_id: company, action: "card.read", details: { via: by.via, ...(by.driver ? { driver: by.driver } : {}) } });
    if (error) throw error;
  } else if (by.driver) solo.set(by.driver, [...mine, Date.now()]);
  try { return await readCard(image, String(p.mime ?? "")); }
  catch (e) {
    if (e instanceof CardError) throw new TicketError(e.message);
    console.error("ticket:", (e as Error).message);
    throw new TicketError(SORRY);
  }
}
