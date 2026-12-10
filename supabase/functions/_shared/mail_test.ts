// deno test supabase/functions/_shared/mail_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { forwardingConfirm, inboxOf, isNewsletter, mayReply, parseAddress, phoneDigits, plainText, senderFor, sendingDomains, verifySignature } from "./mail.ts";

// Svix's own published example (Resend signs its webhooks with Svix)
const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const H = { id: "msg_p5jXN8AQM9LWM0D4loKWxJek", timestamp: "1614265330", signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=" };
const BODY = '{"test": 2432232314}';
const AT = 1614265330_000;

Deno.test("Resend's signature: the real one passes", async () => {
  assert(await verifySignature(SECRET, BODY, H, AT));
  assert(await verifySignature(SECRET, BODY, { ...H, signature: `v1,bm9wZQ== ${H.signature}` }, AT));   // while a secret is rolled
});
Deno.test("Resend's signature: anything changed fails", async () => {
  assert(!(await verifySignature(SECRET, BODY + " ", H, AT)));
  assert(!(await verifySignature(SECRET, BODY, { ...H, id: "msg_other" }, AT)));
  assert(!(await verifySignature("whsec_" + btoa("another secret"), BODY, H, AT)));
  assert(!(await verifySignature(SECRET, BODY, H, AT + 10 * 60_000)));         // too old: replayed
  assert(!(await verifySignature("", BODY, H, AT)));
  assert(!(await verifySignature(SECRET, BODY, { ...H, signature: null }, AT)));
});

Deno.test("addresses", () => {
  assertEquals(parseAddress('"Jo Bloggs" <Jo@Example.COM>'), { name: "Jo Bloggs", email: "jo@example.com" });
  assertEquals(parseAddress("plain@hotel.co.uk"), { name: "", email: "plain@hotel.co.uk" });
  assertEquals(parseAddress("nobody"), null);
});

Deno.test("the firm is found from its booking address, wherever it is in the list", () => {
  assertEquals(inboxOf(["someone@else.com", "Acme <bookings-acme-cabs-k7q2ab12@in.taxidesk.co.uk>"]),
    { slug: "acme-cabs", key: "k7q2ab12", address: "bookings-acme-cabs-k7q2ab12@in.taxidesk.co.uk" });
  assertEquals(inboxOf(["bookings-acme-cabs@in.taxidesk.co.uk"]), null);   // no code: not a booking address
  assertEquals(inboxOf(["info@acme.co.uk"]), null);
});

Deno.test("never write back to robots or automatic emails", () => {
  assert(mayReply("jo@example.com", {}));
  assert(!mayReply("noreply@booking.com", {}));
  assert(!mayReply("no-reply@hotel.com", {}));
  assert(!mayReply("mailer-daemon@google.com", {}));
  assert(!mayReply("bookings-other-firm-abc123@in.taxidesk.co.uk", {}));
  assert(!mayReply("jo@example.com", { "Auto-Submitted": "auto-replied" }));
  assert(mayReply("jo@example.com", { "auto-submitted": "no" }));
  assert(!mayReply("jo@example.com", { Precedence: "bulk" }));
  assert(!mayReply("news@shop.com", { "List-Unsubscribe": "<mailto:x>" }));
});

Deno.test("Gmail's forwarding confirmation is spotted, with its link and code", () => {
  const f = forwardingConfirm("forwarding-noreply@google.com", "(#123456789) Gmail Forwarding Confirmation - Receive Mail from acme@gmail.com",
    "acme@gmail.com has requested to automatically forward mail...\nConfirmation code: 123456789\n\nTo allow, click:\nhttps://mail-settings.google.com/mail/vf-%5BANGjdJ%5D-abc\n");
  assertEquals(f, { link: "https://mail-settings.google.com/mail/vf-%5BANGjdJ%5D-abc", code: "123456789" });
  assertEquals(forwardingConfirm("jo@example.com", "Cab on Friday", "pick me up"), null);
});

Deno.test("phone numbers", () => {
  assertEquals(phoneDigits("07700 900123"), "447700900123");
  assertEquals(phoneDigits("+44 (0)7700-900123".replace("(0)", "")), "447700900123");
  assertEquals(phoneDigits("0033 6 12 34 56 78"), "33612345678");
  assertEquals(phoneDigits("call me"), "");
});

Deno.test("HTML-only emails become readable text", () => {
  assertEquals(plainText("", "<html><style>p{}</style><p>Pick up&nbsp;at <b>The Savoy</b></p><p>Friday 9am</p></html>"), "Pick up at The Savoy\nFriday 9am");
  assertEquals(plainText("Hello\r\n\r\n\r\n\r\nthere", "<p>ignored</p>"), "Hello\n\nthere");
});

Deno.test("each firm's emails: its name, its own address when verified, replies to its own inbox", () => {
  const shared = "bookings@taxidesk.example", inbox = "bookings-abbeycars-k7q2ab12@in.taxidesk.example";
  // nothing set: firm name on the shared address, replies to its TaxiDesk address
  assertEquals(senderFor("Abbey Cars", {}, inbox, new Set(), shared), { from: `Abbey Cars <${shared}>`, replyTo: inbox, ownDomain: false });
  // own name and email, domain not verified: shared address with their name, replies to their own inbox
  const st = { email_from_name: "Abbey Cars Bookings", email_own: "Bookings@AbbeyCars.co.uk" };
  assertEquals(senderFor("Abbey Cars", st, inbox, new Set(["taxidesk.example"]), shared),
    { from: `Abbey Cars Bookings <${shared}>`, replyTo: "bookings@abbeycars.co.uk", ownDomain: false });
  // domain verified in Resend: sent from their own address
  assertEquals(senderFor("Abbey Cars", st, inbox, new Set(["abbeycars.co.uk"]), shared),
    { from: "Abbey Cars Bookings <bookings@abbeycars.co.uk>", replyTo: "bookings@abbeycars.co.uk", ownDomain: true });
  // odd characters can't break the From line
  assertEquals(senderFor('Evil" <x@y.z>, a', {}, inbox, new Set(), shared).from, `Evil xy.z a <${shared}>`);
});

Deno.test("verified sending domains come from Resend, cached", async () => {
  let calls = 0;
  const fake = (async () => { calls++; return new Response(JSON.stringify({ data: [
    { name: "AbbeyCars.co.uk", status: "verified" }, { name: "pending.example", status: "pending" },
    { name: "recvonly.example", status: "verified", capabilities: { sending: "disabled" } }] })); }) as unknown as typeof fetch;
  const d = await sendingDomains(fake, 1_000_000_000);
  assertEquals([...d], ["abbeycars.co.uk"]);
  await sendingDomains(fake, 1_000_000_000 + 60_000);
  assertEquals(calls, 1);
});

Deno.test("newsletters and mailing lists are spotted from their headers (either letter case); people and one-off robots aren't", () => {
  assert(isNewsletter({ "List-Unsubscribe": "<mailto:u@quora.com>" }));
  assert(isNewsletter({ "list-id": "<digest.quora.com>" }));
  assert(isNewsletter({ precedence: "bulk" }));
  assert(!isNewsletter({}));
  assert(!isNewsletter({ "auto-submitted": "auto-generated", from: "noreply@hotel-bookings.example" }));
  assert(!isNewsletter({ precedence: "first-class" }));
});
