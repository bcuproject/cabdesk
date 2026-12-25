// The walkie-talkie (084): short voice messages between General Dispatcher's dispatcher and its drivers in the driver app.
// This only checks the sound and passes it to the database, which decides who may talk to whom.
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, TYPE = /^audio\/(webm|mp4|ogg)(;codecs=[a-z0-9.]+)?$/;
export interface Clip { p_said: string; p_mime: string; p_secs: number; p_audio: string }

/** One message as a page sends it: {said, mime, secs, audio}. Null when it isn't one. */
export function readClip(p: Record<string, unknown>): Clip | null {
  const said = String(p.said ?? ""), mime = String(p.mime ?? "").toLowerCase().replace(/\s/g, ""), secs = Number(p.secs), audio = typeof p.audio === "string" ? p.audio : "";
  if (!UUID.test(said) || !TYPE.test(mime) || !(secs > 0 && secs <= 31) || !audio || audio.length > 900_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) return null;
  return { p_said: said, p_mime: mime, p_secs: Math.round(secs * 10) / 10, p_audio: audio };
}
