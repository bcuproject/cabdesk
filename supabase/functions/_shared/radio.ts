// Push-to-talk radio: one private LiveKit room per firm ("firm-<company id>"). The server only hands out a short-lived
// pass (a signed LiveKit token) for the firm the driver key or the staff login belongs to, so nobody can hear another firm.
// Needs LIVEKIT_URL (wss://...), LIVEKIT_API_KEY and LIVEKIT_API_SECRET (Supabase > Edge Functions > Secrets).
// Without them the radio says it isn't switched on, and nothing else changes.
const env = (k: string) => Deno.env.get(k) ?? "";
export const canRadio = () => !!(env("LIVEKIT_URL") && env("LIVEKIT_API_KEY") && env("LIVEKIT_API_SECRET"));
export const roomOf = (company: string) => `firm-${company}`;

const b64url = (b: Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : b;
  let s = ""; for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

// The firm's radio: valid for 6 hours (a shift; the app asks again after).
export const radioPass = (company: string, identity: string, name: string, hours = 6) => roomPass(roomOf(company), identity, name, hours * 3600);
// One phone call between a passenger and a driver (078): a room of its own, only handed out once the driver has answered.
// Joining needs a pass from the last 2 minutes; the call itself can go on longer.
export const callPass = (call: string, who: "driver" | "passenger") => roomPass(`call-${call}`, who, who === "driver" ? "Driver" : "Passenger", 120);

// A LiveKit access token (a JWT signed with HS256) for one room.
async function roomPass(room: string, identity: string, name: string, seconds: number) {
  if (!canRadio()) return { off: true as const };
  const now = Math.floor(Date.now() / 1000);
  const body = { iss: env("LIVEKIT_API_KEY"), sub: identity, name: name.slice(0, 60), nbf: now - 10, exp: now + seconds,
    video: { room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true, canPublishSources: ["microphone"] } };
  const data = `${b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64url(JSON.stringify(body))}`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env("LIVEKIT_API_SECRET")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  return { url: env("LIVEKIT_URL"), token: `${data}.${b64url(sig)}`, room };
}
