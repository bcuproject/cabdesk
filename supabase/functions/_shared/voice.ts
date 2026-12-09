// Voice notes: a customer's WhatsApp voice note is turned into text, then read like a typed message (reader.ts).
// Claude can't listen to audio, so this uses Fish Audio's speech-to-text (transcribe-2-pro, $0.16 an hour of audio).
// Needs the FISH_AUDIO_API_KEY function secret, which the owner adds in Supabase. Without one, voice notes stay in the WhatsApp log for the office, as before.
// Only used when the firm has the reader switched on.
const env = (k: string) => Deno.env.get(k) ?? "";
export const canTranscribe = () => env("FISH_AUDIO_API_KEY") !== "";
export const MAX_VOICE_BYTES = 3 * 1024 * 1024;   // a few minutes of a WhatsApp voice note: anything bigger waits for the office
const KEYTERMS = ["Heathrow", "Gatwick", "Stansted", "Luton", "London City Airport", "terminal", "Euston", "King's Cross", "Paddington", "Victoria", "St Pancras"];

const EXT: Record<string, string> = { "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/webm": "webm", "audio/wav": "wav", "audio/amr": "amr" };

/** The words in a voice note, or "" if it couldn't be read (too long, no speech, not set up, or an error). */
export async function transcribe(bytes: Uint8Array, mime: string): Promise<string> {
  if (!canTranscribe()) { console.error("voice note not read: the FISH_AUDIO_API_KEY secret isn't set for this project"); return ""; }
  if (!bytes.byteLength || bytes.byteLength > MAX_VOICE_BYTES) { console.error(`voice note not read: ${bytes.byteLength} bytes`); return ""; }
  const type = mime.split(";")[0].trim().toLowerCase() || "audio/ogg";
  const file = new File([new Uint8Array(bytes)], `voice-note.${EXT[type] ?? "ogg"}`, { type });
  const form = new FormData();
  form.append("audio", file);
  form.append("language", "en");
  form.append("diarize", "false");
  form.append("tag_audio_events", "false");
  for (const k of KEYTERMS) form.append("keyterms", k);     // place names it should expect
  try {
    const r = await fetch("https://api.fish.audio/v1/asr", {
      method: "POST", headers: { Authorization: `Bearer ${env("FISH_AUDIO_API_KEY")}`, model: "transcribe-2-pro" }, body: form, signal: AbortSignal.timeout(45_000),
    });
    if (!r.ok) { console.error("transcribe:", r.status, (await r.text()).slice(0, 300)); return ""; }
    const j = await r.json();
    const text = tidy(String(j?.text ?? ""));
    if (!text) console.error(`voice note not read: no words heard (${j?.duration ?? "?"} s)`);
    return text;
  } catch (e) {
    console.error("transcribe:", e);
    return "";
  }
}

/** One line of plain words: no speaker labels or sound cues like [laughs]. */
export const tidy = (t: string) => t.replace(/\[[^\]]{0,40}\]|<[^>]{0,40}>/g, " ").replace(/^\s*(speaker\s*\d+|S\d+)\s*:\s*/gim, "").replace(/\s+/g, " ").trim().slice(0, 4000);

/** How a voice note shows in the WhatsApp log once it's been read. */
export const voiceLine = (text: string) => `🎤 Voice note: "${text}"`;
