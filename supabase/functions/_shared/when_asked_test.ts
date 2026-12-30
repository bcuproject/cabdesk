import { assertEquals } from "jsr:@std/assert@1";
import { whenAsked } from "./when_asked.ts";
import { autoWords, fitLine } from "./diary_check.ts";

const NOW = Date.parse("2026-12-30T07:30:00Z");   // a Wednesday
const is = (text: string, want: string | null, now = NOW) => assertEquals(whenAsked(text, now), want && new Date(want).toISOString(), text);

Deno.test("a clear day and time", () => {
  is("John can you pick me up next Friday at 5pm", "2027-01-08T17:00Z");
  is("John can you pick me up this Friday at 5pm", "2027-01-01T17:00Z");
  is("Can you pick us up on Friday at 5.30 pm please", "2027-01-01T17:30Z");
  is("Need a cab tomorrow 8am to Heathrow", "2026-12-31T08:00Z");
  is("are you free on 5 January at 17:45?", "2027-01-05T17:45Z");
  is("Are you free January 5th, 7pm", "2027-01-05T19:00Z");
  is("Pick me up 05/01/2027 at 09:15", "2027-01-05T09:15Z");
  is("Taxi on Tuesday 5th of January at noon?", "2027-01-05T12:00Z");
  is("can you collect my mum on the 9th at half past 6 in the evening", "2027-01-09T18:30Z");
  is("lift tonight at 8?", "2026-12-30T20:00Z");
  is("Good morning John, can you take me to Gatwick Saturday at quarter to 5 in the afternoon", "2027-01-02T16:45Z");
  is("cab for tomorrow morning at seven please", "2026-12-31T07:00Z");
  is("pick me up at 1730 on Monday", "2027-01-04T17:30Z");
  is("book you for 12 march 6pm", "2027-03-12T18:00Z");
  is("Can you do tomorrow at 5pm, £20.50 ok?", "2026-12-31T17:00Z");
  is("pick me up from 22 May Road tomorrow at 9am", "2026-12-31T09:00Z");
});
Deno.test("summer time, and a weekday that's today", () => {
  is("taxi on 5 july at 5pm", "2027-07-05T16:00Z");
  is("pick me up Wednesday at 9am", "2026-12-30T09:00Z");
  is("pick me up Wednesday at 7am", "2027-01-06T07:00Z");
  is("pick me up next Friday at 5pm", "2027-01-08T17:00Z", Date.parse("2027-01-03T12:00:00Z"));   // said on a Sunday
});
Deno.test("not clear, or not asking: nothing", () => {
  for (const t of ["John can you pick me up next Friday", "pick me up at 5pm", "pick me up Friday at 5", "pick me up tomorrow at 5:30", "pick me up Friday or Saturday at 5pm", "pick me up tomorrow between 5pm and 6pm",
    "pick me up on Monday 5 January at 5pm", "cab at midnight on Friday", "pick me up 31 February at 5pm", "pick me up today at 7am", "every Friday at 5pm can you pick me up", "Friday week at 5pm, are you free?",
    "Please cancel my cab tomorrow at 5pm", "Thanks for the ride today at 5pm", "See you tomorrow at 5pm", "🎤 Voice note (1:12)", "", "tomorrow pick me up from 5 High Street"]) is(t, null);
});
Deno.test("the words", () => {
  const at = "2027-01-08T17:00:00Z";
  assertEquals(autoWords("Mr John Test", { at, free: true }), "Automatic reply: John looks free on Friday 8 January at 17:00. This isn't a booking yet: John still has to say yes.");
  assertEquals(autoWords("John", { at, free: false, why: "job", job_at: at })?.includes("isn't available on Friday 8 January at 17:00"), true);
  assertEquals(autoWords("John", { at, free: null }), null);
  assertEquals(fitLine({ at, free: false, why: "job", job_at: "2027-07-08T15:30:00Z" }), "⚠️ You already have a job at 16:30.");
});
