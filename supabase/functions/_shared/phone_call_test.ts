import { assert, assertEquals } from "jsr:@std/assert@1";
import { callSettings, DEFAULT_VOICE, hello, SIGN_OFFS, fallback, firstName, greet, isTestNumber, liveToken, speak, speakable, speakStream } from "./phone_call.ts";

Deno.test("WhatsApp replies are made fit to read aloud", () => {
  assertEquals(
    speakable("Thanks Sam! We've got your request R1042:\nFri 12 Dec, 09:00\n52 David Road → Heathrow T5\n2 passengers, 3 bags\n\nWe'll send you a price shortly."),
    "Thanks Sam! We've got your request R1042: Fri 12 Dec, 09:00. 52 David Road to Heathrow T5. 2 passengers, 3 bags. We'll send you a price shortly.",
  );
  assertEquals(speakable("✅ *Booked* £45.00 see https://x.co/a 👍"), "Booked £45 see.");
  assertEquals(speakable(""), "");
});

Deno.test("calls are only answered when switched on with the reader on", () => {
  assertEquals(callSettings({ pc_calls: true }, "Ace Cabs").on, false);
  const on = callSettings({ pc_calls: true, read_messages: true, pc_call_ring_s: 99, call_voice: "bad voice!" }, "Ace Cabs");
  assertEquals([on.on, on.ring_s], [true, 60]);
  assertEquals(on.voice, Deno.env.get("FISH_VOICE_ID") || DEFAULT_VOICE, "a bad voice ID falls back to the standard voice, never none");
  assert(on.greeting.includes("Ace Cabs"));
  assertEquals(callSettings({ pc_call_ring_s: 0, call_voice: "fbe02f8306fc4d3d915e9871722a39d5" }, "X").ring_s, 0);
  assertEquals(callSettings({ call_voice: "fbe02f8306fc4d3d915e9871722a39d5" }, "X").voice, "fbe02f8306fc4d3d915e9871722a39d5");
  assertEquals(callSettings(null, "X").ring_s, 10);
});

Deno.test("when nothing was heard it asks again, then gives up politely", () => {
  assert(fallback("", 0).includes("say it again"));
  assert(fallback("", 2).endsWith("Goodbye."));
  assert(fallback("hello", 0).includes("picking up"));
});

Deno.test("without the Fish Audio key nothing is spoken (and nothing is sent)", async () => {
  if (Deno.env.get("FISH_AUDIO_API_KEY")) return;
  let called = false;
  assertEquals(await speak("hello", "", (() => { called = true; return Promise.reject(); }) as unknown as typeof fetch), "");
  assertEquals(called, false);
});

Deno.test("without the Fish Audio key there is no live token or speech stream", async () => {
  if (Deno.env.get("FISH_AUDIO_API_KEY")) return;
  const no = (() => Promise.reject(new Error("must not be called"))) as unknown as typeof fetch;
  assertEquals(await liveToken(no), "");
  assertEquals(await speakStream("hello", "", no), null);
});

Deno.test("known callers are greeted by their first name", () => {
  assertEquals(firstName(["", "MR MAXWELL M PARSONS"]), "Maxwell");
  assertEquals(firstName(["max", "Zafar Iqbal"]), "Max");
  assertEquals(firstName([null, "07424 993772", ""]), "");
  assertEquals(greet("Hello, thanks for calling maxcabs. Where to?", "Max"), "Hello Max, thanks for calling maxcabs. Where to?");
  assertEquals(greet("Thanks for calling.", "Max"), "Hello Max. Thanks for calling.");
  assertEquals(greet("Hello there", ""), "Hello there");
});

Deno.test("the firm's own test numbers skip the limits", () => {
  assertEquals(isTestNumber({ test_numbers: ["447424993772"] }, "447424993772"), true);
  assertEquals(isTestNumber({ test_numbers: ["447424993772"] }, "447700900123"), false);
  assertEquals(isTestNumber({}, "447424993772"), false);
  assertEquals(isTestNumber({ test_numbers: "447424993772" }, "447424993772"), false);
});

Deno.test("the firm can choose what the AI says last", () => {
  assert(SIGN_OFFS.includes(callSettings({}, "Ace").signoff));
  assertEquals(callSettings({ pc_call_signoff: " Have you got the Knowledge? I do! Goodbye. " }, "Ace").signoff, "Have you got the Knowledge? I do! Goodbye.");
});

Deno.test("the greeting fits the time of day and asks for everything", () => {
  const am = new Date("2026-12-12T09:00:00Z"), pm = new Date("2026-12-12T14:00:00Z"), eve = new Date("2026-12-12T19:00:00Z");
  assertEquals(hello("Ace Cabs", am, () => 0), "Good morning, Ace Cabs here. Where are we picking you up from, where are you off to, and when?");
  assert(hello("Ace Cabs", pm, () => 0).startsWith("Good afternoon"));
  assert(hello("Ace Cabs", eve, () => 0).startsWith("Good evening"));
  for (const r of [0, 0.3, 0.5, 0.7, 0.99]) { const h = hello("Ace Cabs", pm, () => r); assert(h.includes("Ace Cabs") && /when/.test(h)); }
  assertEquals(greet(hello("Ace Cabs", pm, () => 0), "Max"), "Good afternoon Max, Ace Cabs here. Where are we picking you up from, where are you off to, and when?");
  assert(greet(hello("Ace Cabs", pm, () => 0.3), "Max").startsWith("Hiya Max, you're through to Ace Cabs."));
});
