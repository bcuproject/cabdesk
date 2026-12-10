// deno test supabase/functions/_shared/email_reader_test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { cleanEmail, replyAddress, splitTrips, type InMail } from "./email_reader.ts";

const trip = (o: Record<string, unknown> = {}) => ({ pickup: "The Savoy, Strand", dropoff: "Heathrow Terminal 5", vias: [], date: "2026-12-12", time: "09:00",
  asap: false, pax: 2, bags: 3, flight: "ba 117", name: "Mr Patel", notes: "", postcodes: { pickup: "WC2R 0EZ", dropoff: "", vias: [] }, ...o });
const now = new Date("2026-12-10T10:00:00Z");
const mail: InMail = { from: "concierge@savoy.example", fromName: "Front Desk", subject: "Cabs", text: "", messageId: "<1@x>", inbox: "bookings-acme-cabs-abc123@in.example", canReply: true };

Deno.test("an email with two trips: both complete become requests", () => {
  const r = cleanEmail({ kind: "booking", forwarded: false, customer: { name: "Front Desk", email: "", phone: "020 7836 4343" },
    trips: [trip(), trip({ pickup: "Heathrow Terminal 5", dropoff: "The Savoy, Strand", date: "2026-12-19", time: "17:30" })], question: "", job_ref: "", summary: "" })!;
  assertEquals(r.trips.length, 2);
  assertEquals(r.trips[0].flight, "BA117");
  assertEquals(r.customer.phone, "442078364343");
  const { ready, waiting } = splitTrips(r, now, 0);
  assertEquals(ready.map((x) => x.at), ["2026-12-12T09:00:00.000Z", "2026-12-19T17:30:00.000Z"]);
  assertEquals(waiting.length, 0);
});

Deno.test("a trip with no time waits and is asked about; the complete one goes ahead", () => {
  const r = cleanEmail({ kind: "booking", forwarded: false, customer: { name: "", email: "", phone: "" },
    trips: [trip(), trip({ time: "" })], question: "What time would you like the second cab?", job_ref: "", summary: "" })!;
  const { ready, waiting } = splitTrips(r, now, 0);
  assertEquals(ready.length, 1);
  assertEquals(waiting.length, 1);
});

Deno.test("a date that has passed is not made into a request", () => {
  const r = cleanEmail({ kind: "booking", forwarded: false, customer: { name: "", email: "", phone: "" }, trips: [trip({ date: "2026-12-01" })], question: "", job_ref: "", summary: "" })!;
  assertEquals(splitTrips(r, now, 0).ready.length, 0);
});

Deno.test("not a booking: no trips kept", () => {
  const r = cleanEmail({ kind: "other", forwarded: false, customer: { name: "", email: "", phone: "" }, trips: [trip()], question: "", job_ref: "", summary: "" })!;
  assertEquals(r.trips.length, 0);
  assertEquals(cleanEmail({ kind: "spam" }), null);
});

Deno.test("who gets the reply", () => {
  const base = cleanEmail({ kind: "booking", forwarded: false, customer: { name: "", email: "", phone: "" }, trips: [], question: "", job_ref: "", summary: "" })!;
  assertEquals(replyAddress(base, mail), "concierge@savoy.example");                                   // sent straight to us
  assertEquals(replyAddress({ ...base, forwarded: true }, mail), "");                                   // forwarded, no customer address: nobody
  assertEquals(replyAddress({ ...base, forwarded: true, customer: { ...base.customer, email: "jo@example.com" } }, mail), "jo@example.com");
  assertEquals(replyAddress(base, { ...mail, canReply: false }), "");                                   // a robot
  assertEquals(cleanEmail({ ...base, customer: { name: "", email: "not an email", phone: "" } })!.customer.email, "");
});
