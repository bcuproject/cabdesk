// WhatsApp message reader: Claude reads what a customer writes (on the Meta line or the office PC's WhatsApp) and
// decides what it is:
//   booking  trip details: becomes a request in New jobs (source "whatsapp"), like the booking form. Anything missing
//            or unclear (date in the past, a vague hotel name, no time) is asked for first, one short question.
//   note     about one of their jobs ("I'm at door 3", "2 extra bags"): added to that job's office notes.
//   change   asks to move or cancel a job: added to the job as a flagged note for the office. Nothing is changed.
//   flight   asks for a flight ("I need a flight to Italy on the 20th"): the cheapest flights with booking links
//            (flightsearch.ts, Travelpayouts), then the offer of a cab to the airport. Off without its secrets.
//   chat     "thanks", "ok": logged only.
//   photo    a boarding card or flight screenshot (readCustomerCard): the flight is added to their request or job, with
//            the details the office sees on the job (and live flight status uses).
// Nothing is booked or changed by Claude. The office prices every request, unless the firm has switched on automatic
// prices (settings.auto_quote, up to settings.auto_quote_max_pence): then a request with a fixed price, or with real
// postcodes for every place (the customer's, or Claude's best guess, checked on postcodes.io), gets the tariff price
// sent at once with the usual Book it / No thanks. Anything else waits for the office as before.
// Switched on per firm (Settings > "Read customers' WhatsApp messages"), and needs ANTHROPIC_API_KEY.
// Every query is pinned to the firm the message came in on.
import Anthropic from "npm:@anthropic-ai/sdk";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type CardInfo, CardError, canReadCards, readCard } from "./flights.ts";
import { AIRPORTS, fareFor, type Geocode, postcodeOf, postcodesIo } from "./fare.ts";
import { quoteEnquiry } from "./offers.ts";
import { airportOf, earliestPickup, hhmm, judgePickup, londonToUtc, noticeProblem, rules } from "./airport.ts";
import { planFor } from "./pickup_plan.ts";
import { KNOWN_PLACES_RULE, knownPlaces } from "./known_places.ts";
import type { Plan } from "./airport.ts";
export { londonToUtc };
import { canSearchFlights, cleanAsk, type FlightAsk, newCode, suggestFlights } from "./flightsearch.ts";
import { pick, isTestNumber } from "./phone_call.ts";
import { checkTrip, dbLookups, type Missing } from "./map_check.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
export const canReadMessages = () => env("ANTHROPIC_API_KEY") !== "";
const PER_DAY = 40;                // at most this many reads per customer per day (cost guard)
const DRAFT_HOURS = 24;            // a half-finished request is kept this long while we wait for the answer

export interface ReaderFirm { company_id: string; name: string; settings?: Record<string, unknown> | null }
/** Sends one text back to the customer on the line the message came in on, and logs it. */
/** spoken: on a phone call, a shorter version to say out loud (the text itself still goes on WhatsApp). */
export type Reply = (text: string, kind: string, spoken?: string) => Promise<void>;

export interface Trip {
  pickup: string; dropoff: string; vias: string[]; date: string; time: string; asap: boolean;
  pax: number; bags: number; flight: string; name: string; notes: string;
  postcodes: { pickup: string; dropoff: string; vias: string[] };   // for pricing only: never asked for
}
export interface Reading {
  kind: "booking" | "note" | "change" | "chat" | "flight";
  trip: Trip;
  flight_search: FlightAsk | null;   // flight: what they want to fly, else null
  question: string;     // booking: one short question for what's missing or unclear, else ""
  job_ref: string;      // note/change: which of their jobs it is about, else ""
  summary: string;      // note/change: one line for the office
  reply: string;        // note/change: short acknowledgement for the customer
}

const SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["kind", "trip", "flight_search", "question", "job_ref", "summary", "reply"],
  properties: {
    kind: { type: "string", enum: ["booking", "note", "change", "chat", "flight"] },
    flight_search: {
      type: "object", additionalProperties: false,
      required: ["from", "to", "to_name", "date", "return_date", "direct", "adults"],
      description: "flight only, else empty values",
      properties: {
        from: { type: "array", items: { type: "string" }, description: "IATA city codes they fly from" },
        to: { type: "array", items: { type: "string" }, description: "IATA city codes they fly to, at most 3" },
        to_name: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD or empty" },
        return_date: { type: "string", description: "YYYY-MM-DD or empty" }, direct: { type: "boolean" }, adults: { type: "integer" },
      },
    },
    trip: {
      type: "object", additionalProperties: false,
      required: ["pickup", "dropoff", "vias", "date", "time", "asap", "pax", "bags", "flight", "name", "notes", "postcodes"],
      properties: {
        pickup: { type: "string" }, dropoff: { type: "string" }, vias: { type: "array", items: { type: "string" } },
        date: { type: "string", description: "YYYY-MM-DD or empty" }, time: { type: "string", description: "HH:MM 24h or empty" },
        asap: { type: "boolean", description: "true if they want the cab now / as soon as possible" },
        pax: { type: "integer" }, bags: { type: "integer" }, flight: { type: "string" }, name: { type: "string" }, notes: { type: "string" },
        postcodes: {
          type: "object", additionalProperties: false, required: ["pickup", "dropoff", "vias"],
          description: "Full UK postcode for each place, for pricing only, or \"\"",
          properties: { pickup: { type: "string" }, dropoff: { type: "string" }, vias: { type: "array", items: { type: "string" } } },
        },
      },
    },
    question: { type: "string" }, job_ref: { type: "string" }, summary: { type: "string" }, reply: { type: "string" },
  },
};

const RULES = `You read WhatsApp messages sent to a London black-cab firm by its customers, and decide what each new message is.
Return JSON only, matching the schema.

kind:
- "booking": the customer wants a cab (or is answering our question about a cab they asked for). Fill "trip" with everything
  known so far, merging the earlier draft and the conversation with the new message.
- "note": extra information about one of their existing jobs (where they are waiting, extra luggage, a passenger name,
  "running 5 minutes late"). Set job_ref to that job's ref.
- "change": they want to move, change the route of, or cancel an existing job. Set job_ref. Never say it is done.
- "flight": they want to find or buy a plane ticket ("I need a flight to Italy on the 20th", "any flights to Malaga next
  Friday?"). Fill flight_search; fill trip only with what they said about a cab (if anything).
- "chat": greetings, thanks, "ok", questions about prices or anything else. No action.

flight_search rules (kind "flight" only; otherwise from [], to [], to_name "", dates "", direct false, adults 0):
- from: IATA city code(s) they fly from ("LON" for London, all airports). If they don't say, use the firm's home city given below.
- to: IATA city code(s), most useful first, at most 3. A country or region means its main airport cities
  (Italy: ROM, MIL, VCE; Spain: BCN, MAD, AGP; Tenerife: TCI). A city means that city's code. to_name: the place as they said it.
- date / return_date: YYYY-MM-DD; a date without a year is the next one to come; return_date "" for one-way or unknown.
- direct: true only if they ask for direct / non-stop. adults: people flying, 1 if not said.
- question: if the date is missing, ask for it (and whether it's one-way or return) in one short question. Otherwise "".

trip rules:
- pickup, dropoff and vias: places as the customer gave them, tidied up and made specific ("52a David Road, Coventry",
  "Coventry railway station", "Sofitel London Gatwick"). Fix obvious typos ("davod road" = "David Road", "cove try" =
  "Coventry"); use the town from the other place or the firm's area when it's obvious. A street address with a house
  number is enough: NEVER ask for a postcode or a fuller address, the office checks the map. Only ask about a place when
  you genuinely can't tell where it is: a joke or nickname, or a name that could be several different places
  (e.g. "Mega Posh hotel in Sloane Square").
${KNOWN_PLACES_RULE}
- date: YYYY-MM-DD. A date without a year means the next one to come. If the date they gave has already passed, keep it
  and ask them to confirm the date. time: HH:MM, 24-hour, London time.
- asap: true when they want it now, straight away, as soon as possible, "need it now", "in 10 minutes" (then also set
  date/time to then). With asap true, never ask for a date or time.
- pax: only the people travelling in the cab (someone flying off somewhere else is not a passenger). 0 if unknown. Only a number they actually said ("two of us", "just me" = 1); a plain "yes" or "that's correct" is not a number, so keep what the draft has.
- bags: 0 if not mentioned. flight: flight number if given. name: the customer's name if they gave it.
- notes: anything else the driver or office should know, in a few words.
- postcodes: the full UK postcode of each place (vias in the same order), used only to work out the fare. The one the
  customer gave; otherwise your best guess when you are confident (a hotel, station, airport terminal, or a street you
  know in that town); otherwise "". Never ask the customer for a postcode, and never put a guessed one in the places.

question (booking only): if pickup, drop-off or when (date and time, or now) is missing, truly unclear or in the past,
write ONE short, friendly question that asks for everything still needed at once (British English, under 40 words).
Never ask again for something the customer has already answered. Otherwise "".
If the trip is to or from an airport and we don't have their flight yet (no flight number, no boarding card), end the
question with: if they have their boarding pass or a flight screenshot, they can send it here. Only once in a conversation.
Never quote a price, never promise a car, never say it's booked.

summary (note/change): one line for the office, e.g. "Waiting at North Terminal door 3". reply (note/change): a short
thank-you saying the office has it, e.g. "Thanks, I've passed that to the office." For booking and chat: summary "" and reply "".`;

const londonNow = (now: Date) => now.toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

/** Cleans what Claude sent back, so nothing odd reaches the database or the customer. */
export function clean(out: any): Reading | null {
  if (!out || !["booking", "note", "change", "chat", "flight"].includes(out.kind)) return null;
  const t = out.trip ?? {};
  const int = (v: unknown, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isInteger(v) ? v as number : 0));
  return {
    kind: out.kind,
    flight_search: out.kind === "flight" ? cleanAsk(out.flight_search) : null,
    trip: {
      pickup: clip(t.pickup, 200), dropoff: clip(t.dropoff, 200),
      vias: (Array.isArray(t.vias) ? t.vias : []).map((v: unknown) => clip(v, 200)).filter(Boolean).slice(0, 5),
      date: /^\d{4}-\d{2}-\d{2}$/.test(t.date ?? "") ? t.date : "", time: /^\d{2}:\d{2}$/.test(t.time ?? "") ? t.time : "",
      asap: t.asap === true,
      pax: int(t.pax, 0, 200), bags: int(t.bags, 0, 400),
      flight: clip(t.flight, 12).replace(/\s+/g, "").toUpperCase(), name: clip(t.name, 80), notes: clip(t.notes, 500),
      postcodes: {
        pickup: postcodeOf(t.postcodes?.pickup), dropoff: postcodeOf(t.postcodes?.dropoff),
        vias: (Array.isArray(t.postcodes?.vias) ? t.postcodes.vias : []).map((v: unknown) => postcodeOf(String(v ?? ""))).slice(0, 5),
      },
    },
    question: clip(out.question, 400), job_ref: clip(out.job_ref, 40), summary: clip(out.summary, 300), reply: clip(out.reply, 300),
  };
}

/** What to do with a booking reading: ask something, or make the request at this time. */
export function nextStep(r: Reading, now = new Date(), noticeMin = 0): { ask: string } | { pickupAt: string } {
  const t = r.trip;
  if (r.question) return { ask: r.question };
  if (!t.pickup) return { ask: "Thanks! Where would you like to be picked up from?" };
  if (!t.dropoff) return { ask: "Thanks! Where are you going to?" };
  if (t.asap && !(t.date && t.time && londonToUtc(t.date, t.time) && Date.parse(londonToUtc(t.date, t.time)) > now.getTime())) {
    return { pickupAt: earliestPickup(noticeMin, now) };   // now (or as soon as the firm's notice allows), to the next 5 minutes
  }
  if (!t.date || !t.time) return { ask: !t.date ? "Thanks! What date is that for, and what time?" : "Thanks! What time would you like to be picked up?" };
  const at = londonToUtc(t.date, t.time);
  if (!at) return { ask: "Sorry, I couldn't work out the date and time. Could you send them again, e.g. Fri 12 Dec at 9am?" };
  if (Date.parse(at) < now.getTime() - 15 * 60_000) return { ask: `Just to check, ${when(at)} has already passed. What date and time would you like the cab?` };
  const soon = Date.parse(at) >= now.getTime() - 15 * 60_000 ? noticeProblem(at, { noticeMin }, now) : null;
  if (soon) return { ask: `Sorry, ${soon.text.charAt(0).toLowerCase()}${soon.text.slice(1)} Would that work, or would you like a later time?` };
  return { pickupAt: at };
}

const CALL_MODEL = "claude-sonnet-5-5";
/** The firm's home town (Settings › Messages), e.g. "Coventry": the town for a place given without one. */
const homeTown = (firm: ReaderFirm) => String(firm.settings?.home_town ?? "").trim().slice(0, 60);

async function ask(firm: ReaderFirm, history: string, draft: Trip | null, jobs: string, text: string, now: Date, card?: CardInfo | null, driver = false, replyTo = "", suggest: Suggest | null = null, places = "", call = false): Promise<Reading | null> {
  const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });
  const context = [
    `Firm: ${firm.name}. Now in London: ${londonNow(now)}.`,
    call ? `This is a PHONE CALL: the customer is speaking, not typing, and your question will be read aloud to them. Ask for everything still missing of pickup, destination and time together, in one short, natural question (under 15 words, e.g. "Where to, and what time?"). Don't ask for passengers, bags or names: we read the trip back and ask how many then. Answer only the question; no small talk, and never say back what they've just told you. Don't repeat back or confirm what they've just said, and don't re-ask anything they've already given. Sound like a friendly, down-to-earth local cab office, not a machine: warm, relaxed, everyday British phrasing ("Where are you off to?", "And when do you need us?", "No worries"), worded a little differently each time; a quick "Lovely" or "Okay" before the question now and then is fine, but never the same opener twice in a row and never more than a few words of it. Never mention boarding passes, photos, screenshots or sending anything. A correction changes only the part they correct: keep the rest of the draft. If they spell a word letter by letter ("D O V E Y"), join the letters and use that spelling. Never ask them to spell anything yourself (we do that when a street isn't on the map). If we asked them to spell a street and they just say the name again, or something else, keep the name as they said it and carry on with what's still missing. Spoken words may be misheard: guess sensibly (e.g. "Heath row" = Heathrow) and only ask again when you truly can't tell. Never start with "Sorry". If their words stop mid-sentence, just say "Go on."` : "",
    driver ? `This sender is also one of the firm's drivers. Only use "booking" if they clearly want a cab booked (for themselves or someone else); messages about their driving work (jobs they are doing, being outside, running late, being available) are "chat".` : "",
    `Firm's home city for flights: ${flightHome(firm)}.`,
    homeTown(firm) ? `Firm's home town: ${homeTown(firm)}. A place given without a town (especially the pickup) is in ${homeTown(firm)}, unless the other place, the customer's known places or what they said shows it's somewhere else.` : "",
    `Their jobs:\n${jobs || "(none)"}`,
    places,
    `Draft request so far: ${draft ? JSON.stringify(draft) : "(none)"}`,
    card ? `They sent a boarding card: ${cardLine(card)}. Use its flight number; if they are being picked up from the airport it lands at, the pickup is that airport around the landing time (on the landing date). We read it back to them; a "yes" confirms it, so carry on with the booking.` : "",
    suggest ? `For their flight we suggested pickup at ${suggest.time} on ${suggest.date} (London time). If they agree ("yes", "ok", "that's fine"), use exactly that date and time; if they give another time, use theirs.` : "",
    `Conversation (oldest first, last 48 hours):\n${history || "(none)"}`,
    replyTo ? `The customer swiped to reply to this message of ours, so the new message answers it:\n${replyTo.slice(0, 600)}` : "",
    `New message from the customer:\n${text}`,
  ].filter(Boolean).join("\n\n");
  const req = {
    model: "claude-opus-5-5",
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: RULES,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    messages: [{ role: "user", content: context }],
  };
  // On a phone call the caller is waiting in silence, so calls use Claude Sonnet 5.5 with thinking off: it answers in
  // a second or two. If that fails for any reason, Claude Opus 5.5 in fast mode, then at normal speed.
  const opus = () => client.beta.messages.create({ ...req, speed: "fast" } as any).catch((e) => {
    if (e instanceof Anthropic.RateLimitError) return client.beta.messages.create(req as any);
    throw e;
  });
  const r = call
    ? await client.beta.messages.create({ ...req, model: CALL_MODEL, thinking: { type: "between_tools" } } as any).catch((e) => {
      console.error("call reader (sonnet):", e?.status ?? "", String(e?.message ?? e).slice(0, 200));
      return opus();
    })
    : await client.beta.messages.create(req as any);
  if (r.stop_reason === "refusal" || r.stop_reason === "max_tokens") return null;
  const body = r.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  try { return clean(JSON.parse(body)); } catch { return null; }
}

/**
 * Reads one text from a customer. A driver's text (driver: true) is only acted on when it is a booking: anything
 * else returns false and waits for the office, as drivers' messages always have. Returns true when it dealt with it, so the caller skips its usual
 * "here's our booking form" reply; false when the reader is off, unavailable or unsure, so the usual reply still goes.
 */
export async function readCustomerMessage(db: SupabaseClient, firm: ReaderFirm, from: string, text: string, reply: Reply, now = new Date(), opts: { driver?: boolean; replyTo?: string; call?: boolean } = {}): Promise<boolean> {
  const c = firm.company_id, msg = text.trim().slice(0, 2000);
  if (!msg || !canReadMessages() || firm.settings?.read_messages !== true || !/^\d{8,15}$/.test(from)) return false;

  const { data: chat } = await db.from("chats").select("state").eq("company_id", c).eq("wa_id", from).maybeSingle();
  const st = (chat?.state ?? {}) as Record<string, any>;
  const day = now.toISOString().slice(0, 10);
  const used = st.reader_day === day ? Number(st.reader_n) || 0 : 0;
  const tester = isTestNumber(firm.settings, from);   // the firm's own test numbers skip the limits
  if (used >= PER_DAY && !tester) return false;
  const save = async (patch: Record<string, unknown>) => {
    const { data: cur } = await db.from("chats").select("state").eq("company_id", c).eq("wa_id", from).maybeSingle();
    await db.from("chats").update({ state: { ...(cur?.state ?? {}), ...patch }, updated_at: now.toISOString() }).eq("company_id", c).eq("wa_id", from);
  };
  await save({ reader_day: day, reader_n: used + 1 });

  // their conversation, their open requests and jobs (this firm only)
  // on a call, only this call: an earlier call's answers ("three passengers") aren't this trip's
  const since = opts.call && st.call_at && Date.parse(st.call_at) > now.getTime() - 3600_000 ? new Date(Date.parse(st.call_at) - 1000).toISOString()
    : new Date(now.getTime() - 48 * 3600_000).toISOString();
  const { data: log } = await db.from("wa_log").select("direction,body,created_at").eq("company_id", c).eq("wa_id", from)
    .in("direction", ["in", "out"]).gte("created_at", since).order("created_at", { ascending: false }).limit(13);
  const history = (log ?? []).slice(1).reverse()       // the newest row is this message, already logged
    .map((l) => `${l.direction === "in" ? "Customer" : "Us"}: ${String(l.body ?? "").replace(/ \(desktop backup\)$/, "").slice(0, l.direction === "in" ? 400 : 1200)}`).join("\n");
  const soon = new Date(now.getTime() - 6 * 3600_000).toISOString();
  const { data: enqs } = await db.from("enquiries").select("id,ref,status,pickup,dropoff,pickup_at,booking_id")
    .eq("company_id", c).eq("contact_phone", from).in("status", ["new", "quoted", "accepted"]).gte("pickup_at", soon)
    .order("pickup_at").limit(6);
  const bookingIds = (enqs ?? []).map((e) => e.booking_id).filter(Boolean);
  const { data: books } = bookingIds.length
    ? await db.from("bookings").select("id,ref,status,pickup,dropoff,pickup_at").eq("company_id", c).in("id", bookingIds).neq("status", "cancelled")
    : { data: [] as any[] };
  const jobs = [
    ...(books ?? []).map((b) => ({ ref: b.ref, kind: "booking" as const, id: b.id, line: `${b.ref} (booked): ${when(b.pickup_at)}, ${b.pickup} to ${b.dropoff}` })),
    ...(enqs ?? []).filter((e) => !e.booking_id).map((e) => ({ ref: e.ref, kind: "enquiry" as const, id: e.id, line: `${e.ref} (request, ${e.status}): ${when(e.pickup_at)}, ${e.pickup} to ${e.dropoff}` })),
  ];
  const live = st.reader_draft && Date.parse(st.reader_draft.at) > now.getTime() - DRAFT_HOURS * 3600_000;
  const draft = live ? st.reader_draft.trip as Trip | null : null;
  const card = live ? st.reader_draft.card as CardInfo | null ?? null : null;
  const suggest = live ? st.reader_draft.suggest as Suggest | null ?? null : null;

  const places = await knownPlaces(db, c, { phone: from }).catch(() => "");

  let r: Reading | null = null;
  try { r = await ask(firm, history, draft, jobs.map((j) => j.line).join("\n"), msg, now, card, opts.driver === true, opts.replyTo ?? "", suggest, places, opts.call === true); }
  catch (e) { console.error(`[${c}] reader:`, e); }
  if (!r) return false;
  if (opts.driver && r.kind !== "booking") return false;   // a driver's other messages wait for the office

  if (r.kind === "chat") return !!(draft || card || jobs.length);     // a new customer saying hello still gets the booking form

  if (r.kind === "note" || r.kind === "change") {
    const job = jobs.find((j) => j.ref.toLowerCase() === r!.job_ref.toLowerCase()) ?? (jobs.length === 1 ? jobs[0] : null);
    if (!job) return false;                                   // can't tell which job: the office reads it in the WhatsApp log
    const stamp = now.toLocaleString("en-GB", { timeZone: "Europe/London", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const line = `${r.kind === "change" ? "⚠ CHANGE ASKED (not done): " : ""}${r.summary || msg.slice(0, 300)} [WhatsApp ${stamp}]`;
    if (job.kind === "booking") {
      const { data: p } = await db.from("booking_private").select("notes").eq("company_id", c).eq("booking_id", job.id).maybeSingle();
      const notes = [p?.notes, line].filter(Boolean).join("\n").slice(-4000);
      if (p) await db.from("booking_private").update({ notes }).eq("company_id", c).eq("booking_id", job.id);
      else await db.from("booking_private").insert({ company_id: c, booking_id: job.id, notes });
    } else {
      const { data: e } = await db.from("enquiries").select("notes").eq("company_id", c).eq("id", job.id).single();
      await db.from("enquiries").update({ notes: [e?.notes, line].filter(Boolean).join("\n").slice(-1000) }).eq("company_id", c).eq("id", job.id);
    }
    await db.from("audit_log").insert({ company_id: c, action: `whatsapp.reader_${r.kind}`, details: { ref: job.ref, note: line } }).then(() => {}, () => {});
    await reply(r.reply || (r.kind === "change" ? "Thanks, I've passed that to the office and they'll confirm with you." : "Thanks, I've passed that to the office."), `reader.${r.kind}`);
    return true;
  }

  if (r.kind === "flight") return await flightSearch(db, firm, from, r, reply, save, now);

  // booking
  const rl = rules(firm.settings);
  // a trip to a London airport with their flight: work out the pickup time we'd suggest (042)
  const plan = await airportPlan(db, firm, r.trip, card, now);
  if (plan && r.trip.pickup && !r.trip.time && !r.trip.asap) {
    const at = new Date(plan.pickup_at);
    const s = { date: at.toLocaleDateString("en-CA", { timeZone: "Europe/London" }), time: hhmm(at) };
    await save({ reader_draft: { trip: r.trip, at: now.toISOString(), card, suggest: s } });
    await reply(`${plan.text}\n\nShall I book pickup at ${s.time} on ${at.toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short" })}? Or tell me a different time.`, "reader.ask");
    return true;
  }
  // On a call, once we've read the trip back, we ask for passengers ourselves (below), at most once: drop the model's
  // own "how many of you?" so a "yes" doesn't get the trip read back a second time.
  if (opts.call && st.call_check && /how many|passengers?|people/i.test(r.question)) r.question = "";
  const step = nextStep(r, now, rl.noticeMin);
  if ("ask" in step) {
    // (on a call, whatever trip comes out of this is read back again before it's made)
    await save({ reader_draft: { trip: r.trip, at: now.toISOString(), card, suggest }, ...(opts.call ? { call_check: null } : {}) });
    await reply(step.ask, "reader.ask");
    return true;
  }
  // Check the places against the map (053): a place name becomes its address, and a street that isn't in that town is
  // questioned once on a call (speech-to-text mishears names) and flagged for the office either way.
  const mapped = await checkTrip(r.trip, places, dbLookups(db), homeTown(firm)).catch(() => ({ trip: r!.trip, missing: [] as Missing[] }));
  r.trip = mapped.trip;
  const asked: string[] = Array.isArray(st.map_asked) ? st.map_asked : [];
  const miss = opts.call ? mapped.missing.find((m) => !asked.includes(m.key)) : undefined;
  if (miss) {
    await save({ reader_draft: { trip: r.trip, at: now.toISOString(), card, suggest }, map_asked: [...asked, miss.key].slice(-10), call_check: null });
    await reply(miss.ask, "reader.ask");
    return true;
  }
  const t = r.trip;
  // On a call, read the trip back once before making the request: speech-to-text can mishear a street name.
  if (opts.call) {
    const key = JSON.stringify([t.pickup, t.vias, t.dropoff, t.asap ? "asap" : step.pickupAt]);   // "now" moves on between turns
    const asked = st.call_check === key;
    if (!asked) {
      await save({ reader_draft: { trip: t, at: now.toISOString(), card, suggest }, call_check: key });
      await reply(readBack(step.pickupAt, t, now, homeTown(firm)), "reader.ask");
      return true;
    }
    if (NO.test(msg) && !YES.test(msg)) {
      // "no" with the same trip as we read back: most likely we misheard a name, so ask them to spell it
      const same = msg.split(/\s+/).length > 3;
      await save({ reader_draft: { trip: t, at: now.toISOString(), card, suggest } });
      await reply(same ? "I may have misheard. Could you spell the street name for me, letter by letter?" : "What should I change?", "reader.ask");
      return true;
    }
    // "yes" with no number to "How many of you, and is that right?": ask once, then book whatever they say (1 if
    // they still don't give a number), without reading the trip back again
    if (!t.pax && !st.pax_asked) {
      await save({ reader_draft: { trip: t, at: now.toISOString(), card, suggest }, pax_asked: true });
      await reply(pick(["And how many of you are travelling?", "How many passengers will there be?", "And how many of you?", "How many people is that for?", "Just you, or are there a few of you?"]), "reader.ask");
      return true;
    }
    await save({ call_check: null, pax_asked: false });
  }
  const { count } = await db.from("enquiries").select("id", { count: "exact", head: true })
    .eq("company_id", c).eq("contact_phone", from).gte("created_at", new Date(now.getTime() - 3600_000).toISOString());
  if ((count ?? 0) >= 5 && !tester) {                                   // same limit as the booking form
    // on a call there's nobody else to answer: say so and end the call, rather than asking for the trip again and again
    if (opts.call) { await save({ reader_draft: null }); await reply("You've already made five requests in the last hour, so the office will look at this one and get back to you.", "reader.limit"); return true; }
    return false;
  }
  const words = [t.asap ? "ASAP: wants the cab now." : "", t.notes, ...mapped.missing.map((m) => m.note), `From ${opts.call ? "a WhatsApp call (AI)" : "WhatsApp"}: "${msg.slice(0, 600)}"`].filter(Boolean).join("\n");
  const { data: e, error } = await db.from("enquiries").insert({
    company_id: c, source: "whatsapp", contact_name: t.name || null, contact_phone: from,
    pickup: t.pickup, dropoff: t.dropoff, vias: t.vias, pickup_at: step.pickupAt,
    pax: t.pax || 1, bags: t.bags, flight: t.flight || card?.flight || null, notes: words.slice(0, 1000),
    flight_info: card && (!t.flight || t.flight === card.flight) ? cardInfo(card, now) : null,
  }).select("id,ref").single();
  if (error || !e) { console.error(`[${c}] reader enquiry:`, error); return false; }
  await save({ reader_draft: null });
  await db.from("audit_log").insert({ company_id: c, action: "whatsapp.reader_request", details: { ref: e.ref } }).then(() => {}, () => {});
  const route = [t.pickup, ...t.vias, t.dropoff].join(" → ");
  const price = await autoPrice(firm, t, step.pickupAt);
  const got = `Thanks${t.name ? ` ${t.name.split(" ")[0]}` : ""}! We've got your request ${e.ref}:\n${when(step.pickupAt)}\n${route}\n${t.pax || 1} passenger${(t.pax || 1) === 1 ? "" : "s"}${t.bags ? `, ${t.bags} bag${t.bags === 1 ? "" : "s"}` : ""}`;
  const check = plan ? judgePickup(plan, step.pickupAt) : null;   // will they make check-in at the time they picked?
  const askCard = opts.call ? "" : !t.flight && !card && [t.pickup, ...t.vias, t.dropoff].some((x) => AIRPORTS.test(x))
    ? "\n\n✈️ If you have your boarding pass or a flight screenshot, send it here and I'll add your flight."
    : check && check.level !== "ok"
    ? `\n\n${check.level === "late" ? "⚠️" : "🕒"} ${check.text} Just reply if you'd like to change the time.`
    : "";
  const spoken = opts.call ? spokenBooking(price?.pence ?? null) : undefined;   // the trip was just read back: no need to say it again
  if (!price) { await reply(`${got}\n\nWe'll send you a price shortly.${askCard}`, "reader.request", spoken); return true; }
  await reply(got + askCard, "reader.request", spoken);
  const quote = async () => {
    try {
      await quoteEnquiry(db, c, e.id, price!.pence, "");
      await addNote(db, c, e.id, `Auto-priced ${money(price!.pence)} (${price!.how}${price!.guessed ? `; postcodes guessed by AI: ${price!.guessed}` : ""}).`);
      await db.from("audit_log").insert({ company_id: c, action: "whatsapp.auto_quote", details: { ref: e.ref, pence: price!.pence } }).then(() => {}, () => {});
    } catch (err) {
      console.error(`[${c}] auto quote ${e.ref}:`, err);
      await addNote(db, c, e.id, `Not auto-priced: ${(err as Error).message}`.slice(0, 200));
      if (!opts.call) await reply("We'll send you a price shortly.", "reader.request");
    }
  };
  // On a call the caller is waiting in silence: the price is already in what we say, so the quote message is sent
  // just after (once the request's own message has gone), while the AI is already talking.
  const later = (globalThis as any).EdgeRuntime?.waitUntil;
  if (opts.call && typeof later === "function") later.call((globalThis as any).EdgeRuntime, new Promise((r) => setTimeout(r, 2500)).then(quote));
  else await quote();
  return true;
}

// ---------- flights: "I need a flight to Italy on the 20th" ----------
const flightHome = (firm: ReaderFirm) => /^[A-Z]{3}$/.test(String(firm.settings?.flight_from ?? "")) ? String(firm.settings!.flight_from) : "LON";
const emptyTrip = (): Trip => ({ pickup: "", dropoff: "", vias: [], date: "", time: "", asap: false, pax: 0, bags: 0, flight: "", name: "",
  notes: "", postcodes: { pickup: "", dropoff: "", vias: [] } });

/**
 * Sends the cheapest flights for what they asked, with booking links, then offers a cab: a draft request to the
 * airport on that date is kept, so their answer ("pick me up from 52 David Road at 5") carries on as a cab request.
 * Returns false (the office sees the message) when it's switched off, unclear or the search fails.
 */
async function flightSearch(db: SupabaseClient, firm: ReaderFirm, from: string, r: Reading, reply: Reply, save: (p: Record<string, unknown>) => Promise<void>, now: Date): Promise<boolean> {
  if (!canSearchFlights() || firm.settings?.flight_search === false) return false;
  const a0 = r.flight_search;
  if (!a0) return false;
  const a: FlightAsk = { ...a0, from: a0.from.length ? a0.from : [flightHome(firm)] };
  const today = now.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  if (!a.date) { await reply(r.question || `Happy to look! What date would you like to fly to ${a.to_name}, and is it one-way or return?`, "reader.flight_ask"); return true; }
  if (a.date < today) { await reply(`Just to check, ${a.date.split("-").reverse().join("/")} has already passed. What date would you like to fly?`, "reader.flight_ask"); return true; }
  if (a.return_date && a.return_date < a.date) a.return_date = "";
  const code = newCode();     // the SubID on the links, so a booking can be traced back to this chat (flight_follow.ts)
  let out;
  try { out = await suggestFlights(a, fetch, code); }
  catch (e) { console.error(`[${firm.company_id}] flight search:`, e); return false; }
  await reply(out.text, "reader.flights");
  const trip: Trip = { ...emptyTrip(), ...r.trip, date: a.date, pax: a.adults,
    dropoff: r.trip.dropoff || (out.airport ? (/airport/i.test(out.airport) ? out.airport : `${out.airport} Airport`) : ""),
    notes: [r.trip.notes, `Flying to ${a.to_name} on ${a.date}`].filter(Boolean).join("; ").slice(0, 500) };
  await save({ reader_draft: { trip, at: now.toISOString(), card: null } });
  const { error } = await db.from("flight_suggestions").insert({ company_id: firm.company_id, wa_id: from, code, to_name: a.to_name,
    fly_date: a.date, airport: trip.dropoff || null, draft: trip, sent_at: now.toISOString() });
  if (error) console.error(`[${firm.company_id}] flight suggestion not kept (migration 043?):`, error.message);
  await db.from("audit_log").insert({ company_id: firm.company_id, action: "whatsapp.flight_search", details: { from: a.from, to: a.to, date: a.date, return_date: a.return_date || null } })
    .then(() => {}, () => {});
  return true;
}

/** The end of a phone call, once they've said yes to the read-back: "Great, your request is in. The price is £15." */
export function spokenBooking(pence: number | null, rnd = Math.random): string {
  const done = pick(["Lovely, that's gone through to the office.", "Perfect, that's all sent through.", "Brilliant, that's in for you.",
    "Great stuff, that's sent over to the office.", "Smashing, that's all done.", "Okay, that's gone in for you."], rnd);
  return `${done}${pence ? ` ${pick(["It'll be", "That comes to", "The fare's", "It's"], rnd)} ${money(pence)}.` : ""}`;
}

/**
 * The trip read back once on a call, short: "So that's now, from 10 Vecqueray Street to Coventry railway station, for
 * 2. Is that right?" The firm's home town is left out ("Coventry"). With no passengers yet, it asks for them in the same
 * breath ("How many of you, and is that right?") instead of a separate question.
 */
export function readBack(pickupAt: string, t: Pick<Trip, "pickup" | "vias" | "dropoff" | "asap" | "pax">, now: Date, home = "", rnd = Math.random): string {
  const words = tripWords(pickupAt, t.asap, [t.pickup, ...t.vias, t.dropoff], now, home);
  const i = Math.min(4, Math.floor(rnd() * 5));
  const start = ["Lovely, so that's", "Right then, that's", "Okay, that's", "Great, so that's", "Perfect, so that's"][i];
  return t.pax > 0 ? `${start} ${words}, for ${t.pax}. ${["Have I got that right?", "Is that all correct?", "Does that sound right?", "Is that all okay?", "All good?"][i]}`
    : `${start} ${words}. ${["How many of you are there, and have I got that right?", "How many of you, and is that all correct?", "How many travelling, and does that sound right?",
      "How many of you will there be, and is that all okay?", "And how many of you? Is that all good?"][i]}`;
}

const NO = /\b(no|nope|nah|wrong|not right|incorrect|not quite)\b/i, YES = /\b(yes|yeah|yep|correct|that's right|right)\b/i;

/** A trip in a few spoken words: "today at 3pm, from A to B" (the firm's home town, if given, left off each place). */
export function tripWords(pickupAt: string, asap: boolean, stops0: string[], now: Date, home = ""): string {
  const town = home.trim().toLowerCase();
  const stops = stops0.map((s) => town && s.toLowerCase().endsWith(`, ${town}`) ? s.slice(0, -(town.length + 2)) : s);
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  const at = new Date(pickupAt);
  const [h, m] = at.toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hour12: false }).split(":").map(Number);
  const clock = `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
  const date = day(at) === day(now) ? "today" : day(at) === day(new Date(now.getTime() + 86_400_000)) ? "tomorrow"
    : `on ${at.toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long" })}`;
  const when = asap ? "now" : `${date} at ${clock}`;
  const via = stops.slice(1, -1);
  const route = `from ${stops[0]}${via.length ? ` via ${via.join(" and ")}` : ""} to ${stops.at(-1)}`;
  return `${when}, ${route}`;
}

const money = (p: number) => `£${(p / 100).toFixed(p % 100 ? 2 : 0)}`;

/** A pickup time we suggested for their flight, waiting for a yes. */
export interface Suggest { date: string; time: string }

/** For a trip to a London airport with their flight (boarding card or number): the pickup we'd suggest, else null. */
async function airportPlan(db: SupabaseClient, firm: ReaderFirm, t: Trip, card: CardInfo | null, now: Date): Promise<Plan | null> {
  if (!airportOf(t.dropoff) || !t.pickup || !(t.flight || card)) return null;
  const withPc = (place: string, pc: string) => postcodeOf(place) || !pc ? place : `${place} ${pc}`;
  try {
    const res = await planFor(db, firm.company_id, firm.settings, {
      pickup: withPc(t.pickup, t.postcodes.pickup), dropoff: t.dropoff, vias: t.vias.map((v, i) => withPc(v, t.postcodes.vias[i] ?? "")),
      card, flight: t.flight || card?.flight || null, date: t.date || card?.date || null,
    });
    return res.ok && Date.parse(res.plan.pickup_at) > now.getTime() ? res.plan : null;
  } catch (e) { console.error(`[${firm.company_id}] airport plan:`, e); return null; }
}

async function addNote(db: SupabaseClient, c: string, id: string, line: string) {
  const { data: e } = await db.from("enquiries").select("notes").eq("company_id", c).eq("id", id).single();
  await db.from("enquiries").update({ notes: [e?.notes, line].filter(Boolean).join("\n").slice(-1000) }).eq("company_id", c).eq("id", id);
}

/**
 * The tariff price for a request, when the firm sends prices automatically and we can be sure of it: a fixed price,
 * or a real postcode for every place (written by the customer, or Claude's guess checked on postcodes.io).
 * null means the office prices it, as before.
 */
export async function autoPrice(firm: ReaderFirm, t: Trip, pickupAt: string, geocode: Geocode = postcodesIo):
  Promise<{ pence: number; how: string; guessed: string } | null> {
  const st = firm.settings ?? {};
  if (st.auto_quote !== true) return null;
  const guessed: string[] = [];
  const withPc = (place: string, pc: string) => {
    if (postcodeOf(place) || !pc) return place;
    guessed.push(pc);
    return `${place} ${pc}`;
  };
  const f = await fareFor(st.tariff as Record<string, unknown> | undefined, withPc(t.pickup, t.postcodes.pickup), withPc(t.dropoff, t.postcodes.dropoff),
    pickupAt, t.vias.map((v, i) => withPc(v, t.postcodes.vias[i] ?? "")), geocode);
  if ("error" in f || f.pence <= 0) return null;
  const max = Number(st.auto_quote_max_pence);
  if (Number.isFinite(max) && max > 0 && f.pence > max) return null;
  return { pence: f.pence, how: f.how, guessed: f.fixed ? "" : guessed.join(", ") };
}

// ---------- photos: boarding cards ----------
const CARDS_PER_DAY = 300;         // per firm, shared with the booking form's card reader

const cardLine = (c: CardInfo) => [
  c.flight || c.airline, c.from_name || c.from_iata ? `${c.from_name || c.from_iata} to ${c.to_name || c.to_iata}` : "",
  c.date ? new Date(`${c.date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "",
  c.dep_time ? `departs ${c.dep_time}` : "",
  c.arr_time ? `lands ${c.arr_time}${c.arr_date && c.arr_date !== c.date ? ` on ${new Date(`${c.arr_date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}` : ""}` : "",
].filter(Boolean).join(", ");

/** The boarding card as kept on a request (same shape as the booking form's, see migration 040). */
export function cardInfo(c: CardInfo, now = new Date()): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(c)) if (k !== "found" && typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, 80);
  return { ...out, source: "card", read_at: now.toISOString() };
}

/**
 * A photo from a customer: if it shows a flight, the flight goes on their request or job (or on the request they are
 * part-way through). Returns true when it dealt with it. Same switch and limits as readCustomerMessage.
 */
export async function readCustomerCard(db: SupabaseClient, firm: ReaderFirm, from: string, image: string, mime: string, reply: Reply, now = new Date()): Promise<boolean> {
  const c = firm.company_id;
  if (!canReadCards() || firm.settings?.read_messages !== true || !/^\d{8,15}$/.test(from)) return false;
  const { data: chat } = await db.from("chats").select("state").eq("company_id", c).eq("wa_id", from).maybeSingle();
  const st = (chat?.state ?? {}) as Record<string, any>;
  const day = now.toISOString().slice(0, 10);
  const used = st.reader_day === day ? Number(st.reader_n) || 0 : 0;
  const tester = isTestNumber(firm.settings, from);   // the firm's own test numbers skip the limits
  if (used >= PER_DAY && !tester) return false;
  const since = new Date(now.getTime() - 86400000).toISOString();
  const { count: cards } = await db.from("audit_log").select("id", { count: "exact", head: true }).eq("company_id", c).eq("action", "card.read").gte("created_at", since);
  if ((cards ?? 0) >= CARDS_PER_DAY) return false;
  await db.from("chats").update({ state: { ...st, reader_day: day, reader_n: used + 1 }, updated_at: now.toISOString() }).eq("company_id", c).eq("wa_id", from);

  let card: CardInfo;
  try { card = await readCard(image, mime); }
  catch (e) { if (!(e instanceof CardError)) console.error(`[${c}] reader card:`, e); return false; }
  await db.from("audit_log").insert({ company_id: c, action: "card.read", details: { flight: card.flight || null, found: card.found, via: "whatsapp" } }).then(() => {}, () => {});
  if (!card.found) return false;                               // just a photo: the office sees it in the WhatsApp log
  const info = cardInfo(card, now), what = cardLine(card);

  // their open requests and jobs, nearest first; prefer one on the flight's date
  const soon = new Date(now.getTime() - 6 * 3600_000).toISOString();
  const { data: enqs } = await db.from("enquiries").select("id,ref,pickup_at,booking_id").eq("company_id", c).eq("contact_phone", from)
    .in("status", ["new", "quoted", "accepted"]).gte("pickup_at", soon).order("pickup_at").limit(6);
  const onDay = (iso: string) => !!card.date && new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/London" }) === card.date;
  const job = (enqs ?? []).find((e) => onDay(e.pickup_at)) ?? ((enqs ?? []).length === 1 ? enqs![0] : null);
  if (job) {
    await db.from("enquiries").update({ flight_info: info, ...(card.flight ? { flight: card.flight } : {}) }).eq("company_id", c).eq("id", job.id);
    let ref = job.ref;
    if (job.booking_id && card.flight) {
      const { data: b } = await db.from("bookings").update({ flight: card.flight }).eq("company_id", c).eq("id", job.booking_id).select("ref").maybeSingle();
      ref = b?.ref ?? ref;
    }
    await db.from("audit_log").insert({ company_id: c, action: "whatsapp.reader_card", details: { ref, flight: card.flight } }).then(() => {}, () => {});
    await reply(`Thanks, I've read your flight and added it to ${ref}:\n${what}\n\nIs that right? If anything's different, just tell me.`, "reader.card");
    return true;
  }
  // no job yet: keep it with the request they're making, and ask for what's still needed
  const live = st.reader_draft && Date.parse(st.reader_draft.at) > now.getTime() - DRAFT_HOURS * 3600_000;
  const trip = (live ? st.reader_draft.trip : null) as Trip | null;
  const { data: cur } = await db.from("chats").select("state").eq("company_id", c).eq("wa_id", from).maybeSingle();
  await db.from("chats").update({ state: { ...(cur?.state ?? {}), reader_draft: { trip: trip ? { ...trip, flight: card.flight || trip.flight } : null, at: now.toISOString(), card } } })
    .eq("company_id", c).eq("wa_id", from);
  await reply(trip
    ? `Thanks, I've read your flight:\n${what}\n\nIs that right? Reply yes and I'll add it to your request, or tell me what's different.`
    : `Thanks, I've read your flight:\n${what}\n\nIs that right? Then just tell me where you'd like picking up from and going to.`, "reader.card");
  return true;
}
