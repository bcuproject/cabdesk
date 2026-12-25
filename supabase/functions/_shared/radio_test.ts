import { callPass, canCall, canRadio, radioPass } from "./radio.ts";
const NAMES = ["URL", "API_KEY", "API_SECRET"];
const put = (pre: string, v: string | null) => NAMES.forEach((n) => v ? Deno.env.set(`${pre}LIVEKIT_${n}`, `${v}-${n}`) : Deno.env.delete(`${pre}LIVEKIT_${n}`));
const eq = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} is not ${JSON.stringify(b)}`); };
// Which project a pass is for: its address, the key named in it, and whether that project's secret signed it
async function made(p: Awaited<ReturnType<typeof radioPass>>, secret: string) {
  if (!("token" in p)) return "off";
  const [h, b, s] = p.token!.split("."), raw = (x: string) => Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const c = JSON.parse(new TextDecoder().decode(raw(b)));
  return [p.url, c.iss, c.video.room, await crypto.subtle.verify("HMAC", k, raw(s), new TextEncoder().encode(`${h}.${b}`))];
}
Deno.test("LiveKit: calls use their own project when all three keys are set, and the radio never does", async () => {
  put("", null); put("CALLS_", null);
  eq([canRadio(), canCall(), await made(await callPass("1", "driver"), "x")], [false, false, "off"]);
  put("", "radio");
  eq(await made(await callPass("1", "driver"), "radio-API_SECRET"), ["radio-URL", "radio-API_KEY", "call-1", true]);
  put("CALLS_", "calls");
  eq(await made(await callPass("1", "passenger"), "calls-API_SECRET"), ["calls-URL", "calls-API_KEY", "call-1", true]);
  eq(await made(await radioPass("c", "d", "Dave"), "radio-API_SECRET"), ["radio-URL", "radio-API_KEY", "firm-c", true]);
  Deno.env.delete("CALLS_LIVEKIT_API_SECRET");   // half entered: carry on with the radio's
  eq(await made(await callPass("1", "driver"), "radio-API_SECRET"), ["radio-URL", "radio-API_KEY", "call-1", true]);
  // only the address has CALLS_ at the front, and there's no radio: the key and secret are for calls
  put("CALLS_", null); put("", "radio"); Deno.env.delete("LIVEKIT_URL"); Deno.env.set("CALLS_LIVEKIT_URL", "calls-URL");
  eq([canRadio(), canCall(), await made(await callPass("1", "driver"), "radio-API_SECRET")], [false, true, ["calls-URL", "radio-API_KEY", "call-1", true]]);
  put("", null); put("CALLS_", "calls");   // calls only, no radio
  eq([canRadio(), canCall()], [false, true]);
});
