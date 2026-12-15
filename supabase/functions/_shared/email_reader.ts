// Booking email reader (migration 047): Claude reads an email sent or forwarded to a firm's booking address and
// pulls out the trips, the same way the WhatsApp reader (reader.ts) reads messages.
//   booking  one or more trips: each complete one becomes a request in New jobs (source "email") for the office to
//            price, as WhatsApp. Automatic prices (Settings) work here too. Anything missing (no date, no time, a
//            date in the past) is asked for once by email; their answer carries on the same request.
//   change   about one of their requests or jobs (move it, cancel it, extra bags): added to it as a flagged note.
//            Nothing is changed.
//   other    not a booking (newsletters, invoices, "thanks"): kept in the Emails list for the office, nothing else.
// Nothing is booked by Claude: the customer books the price on their page (or the office does).
// Every query is pinned to the firm the email was sent to.
import Anthropic from "npm:@anthropic-ai/sdk";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { autoPrice, clean, nextStep, type Reading, type ReaderFirm, type Trip } from "./reader.ts";
import { quoteEnquiry } from "./offers.ts";
import { rules } from "./airport.ts";
import { pageLink, phoneDigits, sendEmail } from "./mail.ts";
import { routeLine } from "./route.ts";
import { KNOWN_PLACES_RULE, knownPlaces } from "./known_places.ts";
import { afterReading, BOOKING_WORDS, SHORT } from "./email_sort.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
export const canReadEmails = () => env("ANTHROPIC_API_KEY") !== "";
const MAX_TRIPS = 6;              // trips made from one email; more than that is left for the office
const DRAFT_HOURS = 72;           // a half-finished request waits this long for their answer (emails are slower than chats)

export interface EmailFirm extends ReaderFirm { slug: string }
export interface InMail {
  from: string; fromName: string; subject: string; text: string; messageId: string;
  inbox: string;                  // the firm's booking address it came in on (our replies say "reply to" this)
  canReply: boolean;              // false for robots, mailing lists and auto-replies (mail.ts mayReply)
  sorting?: { bookingAddress: boolean; short: boolean; length: number };   // email_sort.ts: where it was sent, how long
}
export interface EmailResult { outcome: "request" | "asked" | "office" | "not_booking"; note: string; refs: string[] }

export interface EmailReading {
  kind: "booking" | "change" | "other";
  sure: boolean;                  // the AI is confident about kind
  forwarded: boolean;
  customer: { name: string; email: string; phone: string };
  trips: Trip[];
  question: string;
  job_ref: string;
  summary: string;
}

const TRIP = {
  type: "object", additionalProperties: false,
  required: ["pickup", "dropoff", "vias", "date", "time", "asap", "pax", "bags", "flight", "name", "notes", "postcodes"],
  properties: {
    pickup: { type: "string" }, dropoff: { type: "string" }, vias: { type: "array", items: { type: "string" } },
    date: { type: "string", description: "YYYY-MM-DD or empty" }, time: { type: "string", description: "HH:MM 24h or empty" },
    asap: { type: "boolean" }, pax: { type: "integer" }, bags: { type: "integer" }, flight: { type: "string" },
    name: { type: "string", description: "lead passenger" }, notes: { type: "string" },
    postcodes: {
      type: "object", additionalProperties: false, required: ["pickup", "dropoff", "vias"],
      properties: { pickup: { type: "string" }, dropoff: { type: "string" }, vias: { type: "array", items: { type: "string" } } },
    },
  },
};
const SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["kind", "sure", "forwarded", "customer", "trips", "question", "job_ref", "summary"],
  properties: {
    kind: { type: "string", enum: ["booking", "change", "other"] },
    sure: { type: "boolean" },
    forwarded: { type: "boolean" },
    customer: {
      type: "object", additionalProperties: false, required: ["name", "email", "phone"],
      properties: { name: { type: "string" }, email: { type: "string" }, phone: { type: "string" } },
    },
    trips: { type: "array", items: TRIP },
    question: { type: "string" }, job_ref: { type: "string" }, summary: { type: "string" },
  },
};

const RULES = `You read emails sent to a London black-cab firm's bookings address, and pull out the cab bookings in them.
Emails come straight from customers, hotels, PAs and travel agents, or are forwarded by the firm's own staff from their
inbox. Return JSON only, matching the schema.

kind:
- "booking": someone wants one or more cabs, or is answering our question about cabs they asked for. One entry in
  "trips" per separate cab journey (a return journey is a second trip). At most ${MAX_TRIPS}.
- "change": about one of their existing requests or jobs (move it, cancel it, add a stop, extra bags, flight changed).
  Set job_ref and a one-line summary for the office. Never say it is done.
- "other": anything else (newsletters, invoices, adverts, "thank you", out-of-office replies). trips [].
The firm's normal inbox may be connected, so most emails you see can be ordinary mail. A real booking is usually
short (a pickup, a destination, a day and time, maybe passengers or a flight: about ${SHORT} characters). A long email
(a newsletter, an advert, a long thread) is only a booking or a change if it clearly asks this firm for a cab.
sure: true when you are confident about kind. false when you can't tell whether they are asking for a cab (a vague
"can you help on Friday?", an advert that mentions airports, a long email with a trip buried in it); the office
will look at it instead.

forwarded: true if the email was forwarded by someone else (Fwd:, "Forwarded message", "Original Message", "From: ...
Sent: ..." blocks in the body). Then the customer is the person in the forwarded part, not the forwarder.
customer: the person who wants the cab (or who books it for others: a PA, hotel concierge, agent). name; email only if
it is written in the email (the forwarded sender, a signature, "contact me at ..."), else ""; phone as written, else "".
Never invent an email address.

trips (same rules as our WhatsApp reader):
- pickup, dropoff, vias: places tidied up and made specific ("The Savoy, Strand", "Heathrow Terminal 5"). A street
  address with a number is enough; never ask for a postcode. Only treat a place as unclear when you genuinely can't
  tell where it is.
${KNOWN_PLACES_RULE}
- date YYYY-MM-DD (a date without a year is the next one to come; keep a date that has passed and ask about it),
  time HH:MM 24-hour London time. For an airport pickup with only a landing time, use the landing time and say so in notes.
- asap: true only for "now / as soon as possible". pax: people in the cab (0 if unknown). bags: 0 if not said.
- flight: flight number if given. name: lead passenger's name. notes: anything the driver or office should know,
  in a few words (meet and greet, name board, child seat, account or PO number, who pays).
- postcodes: full UK postcode of each place for pricing only: the one written, or your confident best guess
  (a hotel, station, terminal), else "". Never put a guessed postcode into the places.

question (booking only): if any trip is missing a pickup, drop-off, date or time, or the date has passed, ONE short
friendly question (British English, under 50 words) asking for everything still needed, naming which trip if there
are several. Never ask for something already answered. Otherwise "". Never quote a price, never say it is booked.`;

const londonNow = (now: Date) => now.toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

/** Cleans what Claude sent back (each trip through the WhatsApp reader's own cleaner). */
export function cleanEmail(out: any): EmailReading | null {
  if (!out || !["booking", "change", "other"].includes(out.kind)) return null;
  const trips = (Array.isArray(out.trips) ? out.trips : []).slice(0, MAX_TRIPS)
    .map((t: unknown) => clean({ kind: "booking", trip: t, flight_search: null, question: "", job_ref: "", summary: "", reply: "" })?.trip)
    .filter((t: Trip | undefined): t is Trip => !!t && !!(t.pickup || t.dropoff || t.date));
  const email = clip(out.customer?.email, 120).toLowerCase();
  return {
    kind: out.kind, sure: out.sure !== false, forwarded: out.forwarded === true,
    customer: { name: clip(out.customer?.name, 80), email: /^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) ? email : "", phone: phoneDigits(clip(out.customer?.phone, 30)) },
    trips: out.kind === "booking" ? trips : [],
    question: clip(out.question, 500), job_ref: clip(out.job_ref, 40), summary: clip(out.summary, 300),
  };
}

/** Which trips can become requests now, and which still need an answer. */
export function splitTrips(r: EmailReading, now: Date, noticeMin: number) {
  const ready: { trip: Trip; at: string }[] = [], waiting: { trip: Trip; ask: string }[] = [];
  for (const trip of r.trips) {
    const step = nextStep({ kind: "booking", trip, flight_search: null, question: "", job_ref: "", summary: "", reply: "" } as Reading, now, noticeMin);
    if ("pickupAt" in step) ready.push({ trip, at: step.pickupAt });
    else waiting.push({ trip, ask: step.ask });
  }
  return { ready, waiting };
}

async function ask(firm: EmailFirm, mail: InMail, drafts: Trip[], asked: string, jobs: string, now: Date, places = ""): Promise<EmailReading | null> {
  const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });
  const context = [
    `Firm: ${firm.name}. Now in London: ${londonNow(now)}.`,
    `Sender: ${mail.fromName ? `${mail.fromName} ` : ""}<${mail.from}>`,
    `Their open requests and jobs:\n${jobs || "(none)"}`,
    places,
    drafts.length ? `Trips we are still waiting on details for (merge their answer into these): ${JSON.stringify(drafts)}` : "",
    asked ? `Our last question to them: ${asked}` : "",
    mail.sorting ? `Sent to: ${mail.sorting.bookingAddress ? "the firm's bookings address" : "the firm's normal inbox"}. Length without signature and quoted emails: ${mail.sorting.length} characters.` : "",
    `Subject: ${mail.subject}`,
    `Email:\n${mail.text}`,
  ].filter(Boolean).join("\n\n");
  const r = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 6000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: RULES,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    messages: [{ role: "user", content: context }],
  } as any);
  if (r.stop_reason === "refusal" || r.stop_reason === "max_tokens") return null;
  const body = r.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  try { return cleanEmail(JSON.parse(body)); } catch { return null; }
}

/** Who we write back to: the customer named in a forwarded email, else whoever sent it (if it's a person). */
export function replyAddress(r: EmailReading, mail: InMail): string {
  if (r.customer.email && r.customer.email !== mail.inbox) return r.customer.email;
  return r.forwarded || !mail.canReply ? "" : mail.from;
}

/** Reads one booking email for one firm and does what it says. The caller has checked the switch and the limits. */
export async function readBookingEmail(db: SupabaseClient, firm: EmailFirm, mail: InMail, now = new Date()): Promise<EmailResult> {
  const c = firm.company_id;
  const sender = mail.from;
  const { data: chat } = await db.from("email_chats").select("state").eq("company_id", c).eq("address", sender).maybeSingle();
  const st = (chat?.state ?? {}) as Record<string, any>;
  if (st.ai_off === true) return { outcome: "office", note: "AI is switched off for this customer: it's yours to answer.", refs: [] };
  const live = st.draft && Date.parse(st.draft.at) > now.getTime() - DRAFT_HOURS * 3600_000;
  const drafts = live ? (st.draft.trips as Trip[]) : [];
  const soon = new Date(now.getTime() - 6 * 3600_000).toISOString();
  const { data: enqs } = await db.from("enquiries").select("id,ref,status,pickup,dropoff,vias,pickup_at,booking_id,notes")
    .eq("company_id", c).eq("contact_email", sender).in("status", ["new", "quoted", "accepted"]).gte("pickup_at", soon).order("pickup_at").limit(8);
  const jobs = (enqs ?? []).map((e) => `${e.ref} (${e.status}): ${when(e.pickup_at)}, ${routeLine(e)}`).join("\n");

  const places = await knownPlaces(db, c, { email: sender }).catch(() => "");

  let r: EmailReading | null = null;
  try { r = await ask(firm, mail, drafts, live ? String(st.draft.asked ?? "") : "", jobs, now, places); }
  catch (e) { console.error(`[${c}] email reader:`, e); }
  if (!r) return { outcome: "office", note: "The AI couldn't read this one: please look at it yourself.", refs: [] };

  const to = replyAddress(r, mail);
  const reply = (subject: string, lines: string[], kind: string, button?: { text: string; url: string }) => to
    ? sendEmail(db, { company_id: c, firm: firm.name, to, subject, lines, button, replyTo: mail.inbox, inReplyTo: mail.messageId, kind, settings: firm.settings })
    : Promise.resolve(false);
  const re = /^re:/i.test(mail.subject) ? mail.subject : `Re: ${mail.subject || "your cab"}`;
  const saveChat = async (address: string, patch: Record<string, unknown>) => {
    if (!address) return;
    const { data: cur } = await db.from("email_chats").select("state").eq("company_id", c).eq("address", address).maybeSingle();
    await db.from("email_chats").upsert({ company_id: c, address, state: { ...(cur?.state ?? {}), inbox: mail.inbox, message_id: mail.messageId, ...patch }, updated_at: now.toISOString() },
      { onConflict: "company_id,address" });
  };

  // not sure, or long mail from the normal inbox it isn't sure is a booking: the office decides (email_sort.ts)
  const sorting = mail.sorting ?? { bookingAddress: true, short: true, length: 0 };
  if (afterReading(r.kind, r.sure, sorting, BOOKING_WORDS.test(`${mail.subject}\n${mail.text}`)) === "check") {
    const what = r.kind === "other" ? "a cab" : r.kind === "change" ? "a change to a job" : "a booking";
    return { outcome: "office", note: `Might be ${what}, but the AI isn't sure: please check.${r.summary ? ` ${r.summary}` : ""}`.slice(0, 300), refs: [] };
  }
  if (r.kind === "other") return { outcome: "not_booking", note: "Not a booking.", refs: [] };

  if (r.kind === "change") {
    const job = (enqs ?? []).find((e) => e.ref.toLowerCase() === r!.job_ref.toLowerCase()) ?? ((enqs ?? []).length === 1 ? enqs![0] : null);
    const line = `⚠ CHANGE ASKED BY EMAIL (not done): ${r.summary || mail.subject} [${now.toLocaleString("en-GB", { timeZone: "Europe/London", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}]`;
    if (!job) return { outcome: "office", note: `Asks for a change, but we couldn't tell which job: ${r.summary}`.slice(0, 300), refs: [] };
    if (job.booking_id) {
      const { data: p } = await db.from("booking_private").select("notes").eq("company_id", c).eq("booking_id", job.booking_id).maybeSingle();
      const notes = [p?.notes, line].filter(Boolean).join("\n").slice(-4000);
      if (p) await db.from("booking_private").update({ notes }).eq("company_id", c).eq("booking_id", job.booking_id);
      else await db.from("booking_private").insert({ company_id: c, booking_id: job.booking_id, notes });
    } else {
      await db.from("enquiries").update({ notes: [job.notes, line].filter(Boolean).join("\n").slice(-1000) }).eq("company_id", c).eq("id", job.id);
    }
    await reply(re, ["Thanks, I've passed that to the office and they'll confirm with you."], "ack");
    return { outcome: "office", note: `Change asked on ${job.ref}: ${r.summary}`.slice(0, 300), refs: [job.ref] };
  }

  // booking
  const noticeMin = rules(firm.settings).noticeMin;
  const { ready, waiting } = splitTrips(r, now, noticeMin);
  if (!ready.length && !waiting.length) return { outcome: "office", note: "Looks like a booking, but no trip details were found.", refs: [] };
  const { count } = await db.from("enquiries").select("id", { count: "exact", head: true })
    .eq("company_id", c).eq("source", "email").gte("created_at", new Date(now.getTime() - 3600_000).toISOString());
  if ((count ?? 0) + ready.length > 60) return { outcome: "office", note: "Too many email requests this hour: left for the office.", refs: [] };

  const made: { ref: string; id: string; token: string; trip: Trip; at: string }[] = [];
  for (const { trip: t, at } of ready) {
    const words = [t.asap ? "ASAP: wants the cab now." : "", t.notes, `From email: "${mail.subject}" from ${mail.from}`].filter(Boolean).join("\n");
    const { data: e, error } = await db.from("enquiries").insert({
      company_id: c, source: "email", contact_name: t.name || r.customer.name || mail.fromName || null,
      contact_email: to || r.customer.email || null, contact_phone: r.customer.phone || null,
      pickup: t.pickup, dropoff: t.dropoff, vias: t.vias, pickup_at: at,
      pax: t.pax || 1, bags: t.bags, flight: t.flight || null, notes: words.slice(0, 1000),
    }).select("id,ref,track_token").single();
    if (error || !e) { console.error(`[${c}] email enquiry:`, error); continue; }
    made.push({ ref: e.ref, id: e.id, token: e.track_token, trip: t, at });
    await db.from("audit_log").insert({ company_id: c, action: "email.reader_request", details: { ref: e.ref } }).then(() => {}, () => {});
  }

  // automatic prices, when the firm has them on (same rules as WhatsApp); the price email goes from quoteEnquiry
  const priced = new Set<string>();
  for (const m of made) {
    const price = await autoPrice(firm, m.trip, m.at).catch(() => null);
    if (!price) continue;
    try { await quoteEnquiry(db, c, m.id, price.pence, ""); priced.add(m.ref); }
    catch (err) { console.error(`[${c}] auto quote ${m.ref}:`, err); }
  }

  const first = (r.customer.name || mail.fromName).split(" ")[0];
  const lines: string[] = [`Hi${first ? ` ${first}` : ""},`, ""];
  if (made.length) {
    lines.push(made.length === 1 ? "Thanks, we've got your request:" : `Thanks, we've got your ${made.length} requests:`);
    for (const m of made) lines.push("", `${m.ref}: ${when(m.at)}`, routeLine(m.trip), `${m.trip.pax || 1} passenger${(m.trip.pax || 1) === 1 ? "" : "s"}${m.trip.bags ? `, ${m.trip.bags} bag${m.trip.bags === 1 ? "" : "s"}` : ""}${m.trip.flight ? `, flight ${m.trip.flight}` : ""}`);
    lines.push("", priced.size === made.length ? "Your price is in a separate email." : "We'll email you a price shortly.");
  }
  const question = waiting.length ? (r.question || waiting[0].ask) : "";
  if (question) lines.push("", made.length ? `One more thing: ${question}` : question);
  const button = made.length === 1 && made[0].token ? { text: "Your request", url: pageLink(firm.slug, made[0].token) } : undefined;
  if (to) {
    await saveChat(to, { draft: waiting.length ? { trips: waiting.map((w) => w.trip), asked: question, at: now.toISOString() } : null });
    if (to !== sender && waiting.length) await saveChat(sender, { draft: { trips: waiting.map((w) => w.trip), asked: question, at: now.toISOString() } });
    await reply(re, lines, made.length ? "ack" : "ask", button?.url ? button : undefined);
  }
  const refs = made.map((m) => m.ref);
  const missing = waiting.length ? `${waiting.length} trip${waiting.length === 1 ? "" : "s"} waiting for details${to ? " (asked)" : " (no address to ask: please check)"}` : "";
  return made.length
    ? { outcome: "request", note: [`Made ${refs.join(", ")}`, missing].filter(Boolean).join("; "), refs }
    : to ? { outcome: "asked", note: `Asked: ${question}`.slice(0, 300), refs } : { outcome: "office", note: `Missing details and no address to ask: ${question}`.slice(0, 300), refs };
}
