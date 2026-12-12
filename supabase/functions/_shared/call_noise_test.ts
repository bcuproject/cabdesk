import { assertEquals } from "jsr:@std/assert";
import { cleanHeard } from "./call_noise.ts";

Deno.test("cleanHeard ignores anything that isn't a real word", () => {
  for (const n of ["Sniff.", "(coughs)", "*sniff*", "[music]", "Um.", "Uh, hmm.", "Breathing.", "Background noise.", "Sigh", "...", "♪♪", "(inaudible)", "Mm-hmm"])
    assertEquals(cleanHeard(n), "", n);
});

Deno.test("cleanHeard keeps what they said, without the sounds", () => {
  assertEquals(cleanHeard("Um, soon as possible. Sniff."), "Um, soon as possible.");
  assertEquals(cleanHeard("That's correct, yeah. (coughs)"), "That's correct, yeah.");
  assertEquals(cleanHeard("Yes."), "Yes.");
  assertEquals(cleanHeard("No."), "No.");
  assertEquals(cleanHeard("Two."), "Two.");
  assertEquals(cleanHeard("Sniffield Road please"), "Sniffield Road please");
  assertEquals(cleanHeard("Windsor Street"), "Windsor Street");
  assertEquals(cleanHeard("Oh, three of us"), "Oh, three of us");
  assertEquals(cleanHeard("Clicks Lane"), "Clicks Lane");
});
