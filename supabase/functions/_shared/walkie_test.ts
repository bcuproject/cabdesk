import { readClip } from "./walkie.ts";
const ok = { said: "11111111-2222-4333-8444-555555555555", mime: "audio/webm; codecs=opus", secs: 2.34, audio: "QUJD" };
Deno.test("walkie-talkie: only a short sound gets through", () => {
  const c = readClip(ok);
  if (c?.p_mime !== "audio/webm;codecs=opus" || c.p_secs !== 2.3) throw new Error(JSON.stringify(c));
  for (const bad of [{ said: "x" }, { mime: "text/html" }, { mime: "audio/webm\";x" }, { secs: 0 }, { secs: 60 }, { secs: "no" }, { audio: "" }, { audio: "<b>" }, { audio: "A".repeat(900_001) }, { audio: 5 }]) {
    if (readClip({ ...ok, ...bad })) throw new Error(`let through ${JSON.stringify(bad).slice(0, 60)}`);
  }
});
