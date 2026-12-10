// deno test -A supabase/functions/_shared/email_sort_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { afterReading, robotSender, sortEmail, stripEmail, toBookingAddress } from "./email_sort.ts";

const base = { from: "jo@example.com", subject: "Cab", headers: {}, to: ["office@acmecabs.co.uk"] };

Deno.test("a reply: the quoted earlier email and the signature are not counted", () => {
  const text = `Hi, can I get a cab from the Savoy to Heathrow T5 Friday 9am, 2 of us.

Thanks,
Jo Bloggs
Bloggs & Co | 020 7946 0000
Registered in England no. 123456

On Tue, 8 Dec 2026 at 10:02, Acme Cabs <office@acmecabs.co.uk> wrote:
> Hello Jo, here is our winter newsletter with lots and lots of words in it ...
> more quoted text`;
  const s = stripEmail(text, "Re: winter newsletter");
  assertEquals(s.core, "Hi, can I get a cab from the Savoy to Heathrow T5 Friday 9am, 2 of us.");
  assert(s.forAi.includes("020 7946 0000"));               // the signature still reaches the AI (name and phone)
  assert(!s.forAi.includes("newsletter"));                  // the quoted thread doesn't
  assert(!s.forAi.includes("Registered in England"));       // nor the small print
});

Deno.test("Outlook header blocks, wrapped Gmail quotes and 'Sent from my iPhone' are cut", () => {
  assertEquals(stripEmail("Pickup 14 Baker St 7pm tonight to Euston\n\nSent from my iPhone\n\nFrom: Acme\nSent: Monday\nTo: Jo\nSubject: x\nold stuff").core,
    "Pickup 14 Baker St 7pm tonight to Euston");
  assertEquals(stripEmail("Yes 3 people please\n\nOn Tue, 8 Dec 2026 at 10:02, Acme Cabs <office@acmecabs.co.uk>\nwrote:\n> what time?").core, "Yes 3 people please");
});

Deno.test("a forwarded booking keeps the forwarded part: that is the booking", () => {
  const text = "FYI\n\n---------- Forwarded message ---------\nFrom: Mr Patel <p@x.com>\nDate: 9 Dec\nSubject: taxi\n\nNeed a cab Gatwick North to W1 on 12 Dec, flight BA2490 lands 14:05";
  const s = stripEmail(text, "Fwd: taxi");
  assert(s.forwarded);
  assert(s.core.includes("BA2490"));
});

Deno.test("bookings addresses", () => {
  assert(toBookingAddress(["Acme <bookings@acmecabs.co.uk>"]));
  assert(toBookingAddress(["reservations@hotel.example"]));
  assert(toBookingAddress(["bookings-acme-cabs-abc123@in.taxidesk.example"]));
  assert(toBookingAddress(["desk@acmecabs.co.uk"], "desk@acmecabs.co.uk"));             // the booking email set in Settings
  assert(!toBookingAddress(["max@acmecabs.co.uk", "office@acmecabs.co.uk"]));
});

Deno.test("robot senders, from the office's own Emails list", () => {
  for (const a of ["notifications-noreply@linkedin.com", "messages-noreply@linkedin.com", "noreply-accounts@google.com",
    "english-quora-digest@quora.com", "invoice+statements@runwayml.com", "noreply@notify.blackcabunite.co.uk",
    "no-reply@mail.free-now.com", "notifications@voiceinfra.ai", "do-not-reply@x.com", "newsletter@hotel.com"]) assert(robotSender(a), a);
  for (const a of ["jo@example.com", "concierge@savoy.example", "info@hotel.example", "hello@smallfirm.co.uk", "notes.patel@x.com"]) assert(!robotSender(a), a);
});

Deno.test("before the AI: normal mail stops, bookings go on", () => {
  // a newsletter from a person-looking address, caught by its List-Unsubscribe header
  assertEquals(sortEmail({ ...base, from: "hello@bland.ai", headers: { "list-unsubscribe": "<mailto:u@bland.ai>" }, text: "Introducing our new model" }).read, false);
  // a newsletter with no list headers but an unsubscribe link (the Bland, Educative and Travelpayouts emails)
  assertEquals(sortEmail({ ...base, from: "zach.m@educative.io", text: "Max, our Year End pricing is live early.\n\nEmail Preferences (https://x)" }).read, false);
  assertEquals(sortEmail({ ...base, from: "hello@bland.ai", text: "Oatmeal-1 can clone the car radio.\nUnsubscribe ( https://x )" }).read, false);
  // the real booking reply from the Emails list: the quoted question is dropped, what's left is short
  const reply = sortEmail({ ...base, from: "max.parsons@blackcabunite.co.uk", subject: "Re: your cab",
    text: "can you pick me up tommorow at 5.30 pm and i am in coventry\n\n> On 10/12/2026 02:08 GMT maxcabs <parsonsmax65@gmail.com> wrote:\n>  \n> Hi Max,\n> Happy to help! What date and time would you like picking up?\n> maxcabs\n>" });
  assertEquals([reply.read, reply.short, reply.text], [true, true, "can you pick me up tommorow at 5.30 pm and i am in coventry"]);
  // a robot address, even with no headers
  assertEquals(sortEmail({ ...base, from: "english-quora-digest@quora.com", text: "Did Iran really ..." }).read, false);
  // long, and never mentions a cab or a trip
  assertEquals(sortEmail({ ...base, subject: "Max, our Year End pricing is live early", text: "Our year end pricing is live. ".repeat(80) }).read, false);
  // long but about a trip: the AI reads it
  assertEquals(sortEmail({ ...base, text: "We are planning a conference and need transfers from Heathrow. ".repeat(40) }).read, true);
  // a short booking
  const s = sortEmail({ ...base, text: "Cab from 10 Downing St to LHR T3 tomorrow 06:30 please, 1 pax" });
  assertEquals([s.read, s.short, s.bookingAddress], [true, true, false]);
  // anything to a bookings address is read, robot or not (hotel systems send from noreply)
  assertEquals(sortEmail({ ...base, from: "noreply@hotelsystem.example", to: ["bookings@acmecabs.co.uk"], text: "Guest transfer request" }).read, true);
});

Deno.test("after the AI: unsure goes to the office", () => {
  const inbox = { bookingAddress: false, short: true }, longInbox = { bookingAddress: false, short: false }, bookings = { bookingAddress: true, short: true };
  assertEquals(afterReading("booking", true, longInbox, true), "go");      // sure: go ahead, long or not
  assertEquals(afterReading("booking", false, longInbox, true), "check");  // long, unsure
  assertEquals(afterReading("booking", false, inbox, true), "check");      // normal inbox, unsure
  assertEquals(afterReading("booking", false, bookings, true), "go");      // short, to a bookings address
  assertEquals(afterReading("other", false, inbox, true), "check");        // a short note about a cab it can't place
  assertEquals(afterReading("other", false, longInbox, true), "go");       // a long one it can't place: normal mail
  assertEquals(afterReading("other", true, inbox, true), "go");
});
