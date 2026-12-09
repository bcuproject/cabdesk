import { assertEquals } from "jsr:@std/assert@1";
import { canTranscribe, tidy, transcribe, voiceLine } from "./voice.ts";

Deno.test("transcripts are tidied to plain words", () => {
  assertEquals(tidy("Speaker 1: Hi, can I get a cab [laughs] from  Heathrow\n terminal 5"), "Hi, can I get a cab from Heathrow terminal 5");
  assertEquals(voiceLine("to Euston"), '🎤 Voice note: "to Euston"');
});

Deno.test("without the Fish Audio key nothing is sent and voice notes wait for the office", async () => {
  if (canTranscribe()) return;
  assertEquals(await transcribe(new Uint8Array([1, 2, 3]), "audio/ogg"), "");
});
