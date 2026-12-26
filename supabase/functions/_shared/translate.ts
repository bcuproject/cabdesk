// Passenger translator in the driver app: someone holds a button and speaks, the tablet sends the recording here,
// Fish Audio turns it into words (any language, it works out which), and Claude translates it into the other person's
// language. The app shows it in big text and reads it aloud with the tablet's own voice.
// Uses the FISH_AUDIO_API_KEY and ANTHROPIC_API_KEY function secrets already used for voice notes and message reading.
// Nothing is stored: the recording and the words are only used for this one request.
import Anthropic from "npm:@anthropic-ai/sdk";
import { tidy } from "./voice.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
export const canTranslate = () => env("FISH_AUDIO_API_KEY") !== "" && env("ANTHROPIC_API_KEY") !== "";
export const MAX_TALK_BYTES = 1_500_000;   // about a minute of speech: plenty for one turn of talking
const EXT: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/aac": "aac", "audio/mpeg": "mp3", "audio/wav": "wav" };

/** The words spoken, in whatever language, or "" if nothing could be heard. */
async function hear(bytes: Uint8Array, mime: string): Promise<string> {
  const type = mime.split(";")[0].trim().toLowerCase() || "audio/webm";
  const form = new FormData();
  form.append("audio", new File([new Uint8Array(bytes)], `talk.${EXT[type] ?? "webm"}`, { type }));
  form.append("diarize", "false");
  form.append("tag_audio_events", "false");
  const r = await fetch("https://api.fish.audio/v1/asr", {
    method: "POST", headers: { Authorization: `Bearer ${env("FISH_AUDIO_API_KEY")}`, model: "transcribe-2-pro" }, body: form, signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) { console.error("translate hear:", r.status, (await r.text()).slice(0, 300)); throw new Error("hear"); }
  return tidy(String((await r.json())?.text ?? ""));
}

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["heard_lang", "text"],
  properties: {
    heard_lang: { type: "string", description: "BCP 47 code of the language the speaker used, e.g. en-GB, pl-PL, ar-SA, ro-RO" },
    text: { type: "string", description: "What they said, translated into the target language" },
  },
};
const RULES = `You translate spoken words between a London black-cab driver and their passenger, through a tablet in the cab.
Translate what was said into the target language, naturally and briefly, as a person would say it out loud, politely, as to a stranger. Translate every word, numbers and prices included, but never change a number, price, time or postcode: "an hour and ten" is 1 hour 10 minutes. Keep London place, street and station names as they are, or spelled the way that language usually writes them; don't translate their meaning.
The words come from speech recognition, so fix obvious mishearings from context. If the speaker already used the target language, return their words tidied up.
Only translate: don't answer, add to or comment on what was said.`;

// People are waiting for every reply, so the quicker model goes first. If it fails, is slow or won't answer, the bigger
// one does it. Tested Dec 2026 on made-up taxi phrases in 27 languages: Sonnet was as good as Opus in about half to two
// thirds of the time. Haiku was 0.2 s quicker still, but got a journey time and some Somali wrong, and once didn't translate at all.
const FAST = { model: "claude-sonnet-5-6", output_config: { effort: "low" } };
const CAREFUL = { model: "claude-opus-5-5", output_config: { effort: "low" }, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
async function ask(which: typeof FAST, heard: string, to: string, opts: { timeout?: number; maxRetries?: number } = {}): Promise<{ heard_lang: string; text: string }> {
  const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });
  const r = await client.beta.messages.create({
    ...which,
    max_tokens: 2000,
    system: RULES,
    output_config: { ...which.output_config, format: { type: "json_schema", schema: SCHEMA } },
    messages: [{ role: "user", content: `Target language: ${to}\n\nWhat was said:\n${heard}` }],
  } as any, opts);
  if (r.stop_reason !== "end_turn") throw new Error(`translate: ${r.stop_reason}`);
  const j = JSON.parse(r.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join(""));
  if (!String(j.text ?? "").trim()) throw new Error("translate: empty");
  return { heard_lang: String(j.heard_lang ?? "").slice(0, 20), text: String(j.text).slice(0, 3000) };
}

/** Speech in, translation out. `to` is a BCP 47 language code such as "en-GB". */
export async function translateTalk(bytes: Uint8Array, mime: string, to: string): Promise<{ heard: string; heard_lang: string; text: string; lang: string }> {
  const t0 = Date.now(), heard = (await hear(bytes, mime)).slice(0, 1500), t1 = Date.now();
  if (!heard) return { heard: "", heard_lang: "", text: "", lang: to };
  let by = "fast", r;
  try { r = await ask(FAST, heard, to, { timeout: 4000, maxRetries: 0 }); }
  catch (e) { by = "careful"; console.error("translate, trying the bigger model:", (e as Error)?.name, (e as Error)?.message?.slice(0, 200)); r = await ask(CAREFUL, heard, to); }
  // how long each part took, to see where the waiting is. Never the words.
  console.log(`translate: ${bytes.byteLength} bytes, words ${t1 - t0} ms, ${by} translation ${Date.now() - t1} ms`);
  return { heard, ...r, lang: to };
}

/** Tour guide: a short piece of English (a place and a line or two about it) into the passenger's language, to be read out.
 *  Only used when the place has no Wikipedia article in that language. Needs ANTHROPIC_API_KEY only. */
export const canTranslateText = () => env("ANTHROPIC_API_KEY") !== "";
export async function translateText(text: string, to: string): Promise<string> {
  const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });
  const r = await client.messages.create({
    model: "claude-haiku-5-5",
    max_tokens: 800,
    system: "You translate short tour-guide notes about places for a taxi passenger. Translate into the target language naturally, " +
      "as it would be said out loud. Keep proper names recognisable. Reply with the translation only.",
    messages: [{ role: "user", content: `Target language: ${to}\n\n${text}` }],
  });
  return r.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("").trim().slice(0, 1500);
}
