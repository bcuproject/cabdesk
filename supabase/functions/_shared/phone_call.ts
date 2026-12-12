// AI phone calls on the office PC (TaxiDesk for Windows, desktop/): when a customer calls the firm's backup WhatsApp
// number, the PC answers after letting the office ring first, and sends each thing the caller says here (relay
// function). Fish Audio turns it into words (voice.ts), the WhatsApp message reader (reader.ts) works out the booking,
// and Fish Audio speaks the answer back. Every query stays pinned to the firm the PC belongs to.
// Switched on per firm: settings.pc_calls (Settings > WhatsApp desktop backup), with the reader on (read_messages).
// Needs FISH_AUDIO_API_KEY and ANTHROPIC_API_KEY. Optional FISH_TTS_MODEL (default s3-pro, $15 per million characters: a few pence a call).
const env = (k: string) => Deno.env.get(k) ?? "";
export const canSpeak = () => env("FISH_AUDIO_API_KEY") !== "";
export const MAX_CALL_S = 8 * 60;      // the PC hangs up after this long
export const DEFAULT_RING_S = 10;     // the office gets this long to pick up first
// Without a voice Fish picks one per request, so the greeting, "One moment" and the answers sounded like different
// people. Every call uses one voice: the firm's (Settings), else FISH_VOICE_ID, else a calm, clear British woman's voice
// from Fish's library ("British Female", made for customer-service messages), spoken a little slower than normal.
export const DEFAULT_VOICE = "91f2fedea8bc4465a6c668b2776be809";
const PROSODY = { speed: 0.92 };
const VOICE_ID = /^[A-Za-z0-9_-]{8,64}$/;

const TITLES = /^(mr|mrs|ms|miss|mx|dr|sir|prof)\.?$/i;
/** The first name to greet a caller by, from the names we hold for their number (best first), or "" when none is usable. */
export function firstName(names: (string | null | undefined)[]): string {
  for (const n of names) {
    const word = String(n ?? "").split(/\s+/).filter((w) => w && !TITLES.test(w))[0] ?? "";
    if (/^[\p{L}'-]{2,20}$/u.test(word)) return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }
  return "";
}

/** The greeting with the caller's name: "Hello Max, thanks for calling..." */
export function greet(greeting: string, name: string): string {
  if (!name) return greeting;
  const m = greeting.match(/^(hello|hi|hiya|good (?:morning|afternoon|evening))\b[,!.]?/i);
  return m ? `${m[1]} ${name},${greeting.slice(m[0].length)}` : `Hello ${name}. ${greeting}`;
}

/** The firm's own test numbers (Settings › WhatsApp desktop backup): they skip the per-caller limits. */
export function isTestNumber(st: Record<string, unknown> | null | undefined, phone: string): boolean {
  const list = st?.test_numbers;
  return Array.isArray(list) && list.some((n) => typeof n === "string" && n === phone);
}

export interface CallSettings { on: boolean; ring_s: number; voice: string; greeting: string; signoff: string }

/** The firm's call settings, tidied. */
export function callSettings(st: Record<string, unknown> | null | undefined, firmName: string): CallSettings {
  const s = st ?? {};
  const ring = Number(s.pc_call_ring_s);
  const own = typeof s.call_voice === "string" ? s.call_voice.trim() : "", fallbackVoice = env("FISH_VOICE_ID").trim();
  const voice = VOICE_ID.test(own) ? own : VOICE_ID.test(fallbackVoice) ? fallbackVoice : DEFAULT_VOICE;
  const greeting = typeof s.pc_call_greeting === "string" && s.pc_call_greeting.trim() ? s.pc_call_greeting.trim().slice(0, 300)
    : hello(firmName);
  // what it says last, before hanging up (Settings): e.g. "Have you got the Knowledge? I do! Goodbye."
  const signoff = typeof s.pc_call_signoff === "string" && s.pc_call_signoff.trim() ? s.pc_call_signoff.trim().slice(0, 200) : pick(SIGN_OFFS);
  return { signoff, on: s.pc_calls === true && s.read_messages === true, ring_s: Number.isFinite(ring) ? Math.max(0, Math.min(60, Math.round(ring))) : DEFAULT_RING_S, voice, greeting };
}

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu;
/** A WhatsApp-style reply made fit to read aloud: no emoji, links, stars or arrows; one line per sentence. */
export function speakable(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, "")
    .replace(EMOJI, "")
    .replace(/\s*(→|->)\s*/g, " to ")
    .replace(/[*_~`]/g, "")
    .replace(/£(\d+)\.00\b/g, "£$1")
    .split(/\n+/).map((l) => l.trim()).filter(Boolean)
    .map((l) => /[.!?:,]$/.test(l) ? l : `${l}.`)
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/([.!?])\.+/g, "$1")
    .trim()
    .slice(0, 900);
}

/** Speech from Fish Audio as base64 MP3, or "" if it couldn't be made (not set up, or an error). */
export async function speak(text: string, voice = "", f: typeof fetch = fetch): Promise<string> {
  const words = text.trim().slice(0, 900);
  if (!canSpeak() || !words) return "";
  try {
    const r = await f("https://api.fish.audio/v1/tts", {
      method: "POST",
      headers: { Authorization: `Bearer ${env("FISH_AUDIO_API_KEY")}`, "Content-Type": "application/json", model: env("FISH_TTS_MODEL") || "s3-pro" },
      body: JSON.stringify({ text: words, format: "mp3", mp3_bitrate: 64, latency: "balanced", normalize: true, language: "en", prosody: PROSODY, ...(voice ? { reference_id: voice } : {}) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) { console.error("speak:", r.status, (await r.text()).slice(0, 300)); return ""; }
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > 4 * 1024 * 1024) return "";
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  } catch (e) {
    console.error("speak:", e);
    return "";
  }
}

/** What the AI says when the reader had nothing to say (it didn't hear, or it was just "hello"). */
/** misses: how many times in a row before this nothing was heard. */
export function fallback(heard: string, misses: number, rnd = Math.random): string {
  if (!heard) return misses >= 2 ? "Sorry, the line's not clear. I'll pass your number to the office and someone will call you back. Goodbye."
    : pick(["Sorry, I missed that. Could you say it again?", "You broke up a little there. Could you say it again?", "Sorry, didn't quite get that. Could you say it again?",
      "Sorry, the line went a bit funny. Could you say it again?", "I didn't catch that one. Could you say it again?"], rnd);
  return pick(["Where would you like picking up from, where are you off to, and when do you need us?",
    "Where would you like picking up from, where are you going, and what time do you need the cab?"], rnd);
}

// The call should sound like a friendly local cab office, not a machine: each fixed line has a few ways of saying it,
// one picked at random each time (the first is the usual one).
export const pick = <T>(list: T[], rnd = Math.random): T => list[Math.min(list.length - 1, Math.floor(rnd() * list.length))];
/** The list in a random order. */
export const shuffle = <T>(list: T[], rnd = Math.random): T[] => list.map((v) => [rnd(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
/** Said while the AI works out its answer. */
export const FILLERS = ["One moment.", "Just a sec.", "Bear with me.", "Okay, one second.", "Right, let me see.", "Hang on a moment.", "Two ticks.", "Let me just check."];

/** The greeting when the firm hasn't written its own: by the time of day, with every question in it. */
export function hello(firmName: string, now = new Date(), rnd = Math.random): string {
  const h = Number(now.toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", hour12: false }));
  const part = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  return pick([
    `${part}, ${firmName} here. Where are we picking you up from, where are you off to, and when?`,
    `Hiya, you're through to ${firmName}. Where from, where to, and when do you need us?`,
    `Hello, thanks for calling ${firmName}. Where would you like picking up from, where are you heading, and when?`,
    `Hi there, ${firmName}. Where can we pick you up from, where are you going, and when do you need the cab?`,
    `${part}, thanks for calling ${firmName}. Where are you, where are you off to, and when would you like us?`,
  ], rnd);
}

/** How the call ends, after the request is made (the firm can write its own in Settings). */
export const SIGN_OFFS = ["Thanks for calling, take care. Bye now.", "Cheers, thanks for calling. Bye!", "Thanks a lot, see you soon. Bye!",
  "Thanks for calling, have a good one. Bye!", "Lovely, speak soon. Bye now.", "Thanks very much, take care. Bye!"];
/** Said just before the sign-off: where their details are. */
export const DETAILS = ["You'll get the details on WhatsApp.", "I'll pop the details over on WhatsApp.", "The details are on their way to you on WhatsApp.",
  "I'm sending the details to you on WhatsApp now.", "You'll have it all on WhatsApp in a moment."];

/** The reader's reply kinds that finish the call: the request is made, so say goodbye and hang up. */
export const FINISHED = new Set(["reader.request", "reader.note", "reader.change", "reader.limit"]);

/** The same speech as raw 16 kHz 16-bit PCM, streamed as Fish Audio makes it, so the PC can start playing at once.
 *  null if it couldn't be started. */
export async function speakStream(text: string, voice = "", f: typeof fetch = fetch): Promise<ReadableStream<Uint8Array> | null> {
  const words = text.trim().slice(0, 900);
  if (!canSpeak() || !words) return null;
  try {
    const r = await f("https://api.fish.audio/v1/tts", {
      method: "POST",
      headers: { Authorization: `Bearer ${env("FISH_AUDIO_API_KEY")}`, "Content-Type": "application/json", model: env("FISH_TTS_MODEL") || "s3-pro" },
      body: JSON.stringify({ text: words, format: "pcm", sample_rate: 16000, latency: "low", normalize: true, language: "en", prosody: PROSODY, ...(voice ? { reference_id: voice } : {}) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok || !r.body) { console.error("speak stream:", r.status, (await r.text().catch(() => "")).slice(0, 300)); return null; }
    return r.body;
  } catch (e) {
    console.error("speak stream:", e);
    return null;
  }
}

/** A single-use Fish Audio token (ek-fish-...) the office PC uses to stream the caller's voice straight to Fish's live
 *  transcription, which also hears when they've finished speaking. Needs FISH_AUDIO_API_KEY to be a Scoped key with
 *  tokens:mint and stt:write; with any other key it returns "" and the PC sends each piece of speech here instead. */
export async function liveToken(f: typeof fetch = fetch): Promise<string> {
  if (!canSpeak()) return "";
  try {
    const r = await f("https://api.fish.audio/v1/auth/tokens", {
      method: "POST",
      headers: { Authorization: `Bearer ${env("FISH_AUDIO_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ scopes: ["stt:write"], ttl_seconds: 60, max_session_duration_seconds: MAX_CALL_S + 60 }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!r.ok) { console.error("live token:", r.status, (await r.text()).slice(0, 200)); return ""; }
    const t = String((await r.json())?.token ?? "");
    return /^ek-fish-[A-Za-z0-9_-]{10,400}$/.test(t) ? t : "";
  } catch (e) {
    console.error("live token:", e);
    return "";
  }
}
