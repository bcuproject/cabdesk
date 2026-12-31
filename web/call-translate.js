// Live translation on a call (111): each person speaks their own language and hears the other in theirs. The same file is in CabDesk (the driver's
// app, driver-ring.js) and in General Dispatcher (the passenger's page, ride-call.js): change them together.
// Off until one of them switches it on, and either can switch it off. The two sides tell each other over the call's own LiveKit room, topic "translate":
//   { on: true, lang }  I speak this, so translate for me too        { on: false, bad? }  it's off (bad: it stopped working)
// Each side then sends the voice it receives to OpenAI, straight from this browser with a pass from the server, and plays what comes back over the
// voice itself, turned down. Two sessions for a call, $0.034 a minute each (Dec 2026), so none is opened until both sides are known to speak
// different languages. If it fails, the voice goes back to full and the call carries on. Nothing is recorded or written down here.

// What it can speak, in its own words, and what to do, for someone who may not read English.
export const TONGUES = {
  en: ["English", "Translation is on. Say a sentence, then wait."], es: ["Español", "Traducción activada. Diga una frase y espere."],
  pt: ["Português", "Tradução ligada. Diga uma frase e espere."], fr: ["Français", "Traduction activée. Dites une phrase, puis attendez."],
  ja: ["日本語", "翻訳中です。一文ずつ話して、お待ちください。"], ru: ["Русский", "Перевод включён. Скажите фразу и подождите."],
  zh: ["中文", "翻译已开启。请说一句，然后稍等。"], de: ["Deutsch", "Übersetzung ist an. Sagen Sie einen Satz und warten Sie."],
  ko: ["한국어", "통역이 켜졌습니다. 한 문장씩 말하고 기다려 주세요."], hi: ["हिन्दी", "अनुवाद चालू है। एक वाक्य बोलें, फिर रुकें।"],
  id: ["Bahasa Indonesia", "Terjemahan aktif. Ucapkan satu kalimat, lalu tunggu."], vi: ["Tiếng Việt", "Đã bật phiên dịch. Hãy nói một câu rồi chờ."],
  it: ["Italiano", "Traduzione attiva. Dica una frase, poi aspetti."],
};
const base = (l) => String(l ?? "").toLowerCase().split(/[-_]/)[0];
/** The first of these that a call can be translated into, or English. */
export const tongue = (wants, langs) => [].concat(wants).map(base).find((l) => TONGUES[l] && langs.includes(l)) ?? "en";

const OPENAI = "https://api.openai.com/v1/realtime/translations/calls";
const REPLY = 6000, OPENS = 12000, UNDER = 0.15, STALE = 5000, TICK = 400;
const inTime = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error("slow")), ms); })]).finally(() => clearTimeout(t)); };

/** One direction: the voice in this track, said in the language the pass is for. on.up() it's connected, on.down() it has stopped by itself (once). */
async function listen(track, pass, player, on) {
  const pc = new RTCPeerConnection(); let over = false, lost = null;
  const close = () => { if (over) return; over = true; clearTimeout(lost); try { if (dc.readyState === "open") dc.send(JSON.stringify({ type: "session.close" })); } catch { /* it's going anyway */ } player.srcObject = null; setTimeout(() => pc.close(), 300); };
  const down = () => { if (!over) { close(); on.down(); } };
  pc.ontrack = (e) => { if (over) return; player.srcObject = e.streams[0] ?? new MediaStream([e.track]); player.play().catch(() => {}); };
  pc.onconnectionstatechange = () => {
    clearTimeout(lost); const s = pc.connectionState;
    if (s === "connected") on.up(); else if (s === "failed") down(); else if (s === "disconnected") lost = setTimeout(down, 4000);
  };
  pc.addTrack(track, new MediaStream([track]));
  const dc = pc.createDataChannel("oai-events"); dc.onclose = down;
  dc.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } if (m.type === "session.closed") down(); else if (m.type === "error") console.error("translate:", m.error?.code ?? m.error?.type); };   // never what was said
  try {
    await pc.setLocalDescription(await pc.createOffer());
    const r = await fetch(OPENAI, { method: "POST", body: pc.localDescription.sdp, headers: { Authorization: `Bearer ${pass}`, "Content-Type": "application/sdp" }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`OpenAI ${r.status}`);
    const sdp = await r.text(); if (!over) await pc.setRemoteDescription({ type: "answer", sdp });
  } catch (e) { close(); throw e; }
  let energy = 0;
  /** Has it said anything since the last time this was asked? */
  const spoke = async () => { let n = 0; for (const s of (await pc.getStats()).values()) if (s.type === "inbound-rtp" && s.kind === "audio") n += s.totalAudioEnergy ?? 0; const yes = n - energy > 1e-5; energy = n; return yes; };
  return { close, spoke };
}

/**
 * x: { room: the call's LiveKit room, langs: what the server says it can be translated into, lang: this person's own, voice: () → the player with the other
 *      person's voice, player: another player for the translation (started by a tap, where the browser wants one), ask(lang) → the pass, changed(state) }
 * The state: { at: off, asking (the other side hasn't answered), same (both speak the same: one of them has to choose), joining, on, mine, theirs, why }.
 * why, when it has just gone off: old (the other side can't), failed, them (they switched it off).
 */
export function makeTranslate(x) {
  const S = { at: "off", mine: x.lang, theirs: null, why: "" }, say = new TextEncoder(), hear = new TextDecoder();
  let line = null, run = 0, tries = 0, wait = null, tick = null, spokeAt = 0, heardFor = 0, gone = false;
  const go = (at, why = "") => { Object.assign(S, { at, why }); x.changed({ ...S }); };
  const tell = (m) => x.room.localParticipant.publishData(say.encode(JSON.stringify(m)), { reliable: true, topic: "translate" }).catch(() => {});
  /** The other person's own voice: turned down under the translation. An iPhone won't turn a player down, so there it goes quiet. */
  function under(yes) { const v = x.voice(); if (!v) return; v.volume = yes ? UNDER : 1; v.muted = yes && v.volume > 0.5; }
  function drop() { run++; clearInterval(tick); tick = null; line?.close(); line = null; under(false); }
  function off(why = "", telling = true) { if (S.at === "off") return; clearTimeout(wait); drop(); S.theirs = null; tries = 0; if (telling) tell({ on: false, ...(why ? { bad: true } : {}) }); go("off", why); }

  async function open() {
    drop(); clearTimeout(wait); const n = run, still = () => n === run && !gone;
    if (S.mine === S.theirs) return go("same");
    go("joining");
    const track = [...x.room.remoteParticipants.values()].flatMap((p) => [...p.audioTrackPublications.values()]).map((p) => p.track?.mediaStreamTrack).find(Boolean);
    const again = () => { if (!still()) return; if (++tries > 1) return off("failed"); drop(); wait = setTimeout(open, 1000); };
    wait = setTimeout(again, OPENS);
    try {
      if (!track) throw new Error("no voice yet");
      const pass = await inTime(x.ask(S.mine), 8000); if (!still()) return;
      const l = await listen(track, pass, x.player, { up: () => { if (still()) { clearTimeout(wait); go("on"); } }, down: () => { if (still()) { clearTimeout(wait); line = null; again(); } } });
      if (!still()) return l.close();
      line = l; spokeAt = 0; heardFor = 0; tick = setInterval(balance, TICK);
    } catch (e) { if (still()) { console.error("translate:", e.message); clearTimeout(wait); again(); } }
  }
  /** Their own voice is only turned down while a translation of it is coming. If they talk and nothing comes, for example because they're speaking
   *  this person's language after all, it goes back up. */
  async function balance() {
    const l = line; if (!l) return; const yes = await l.spoke().catch(() => false); if (l !== line) return;
    if (yes) { spokeAt = Date.now(); heardFor = 0; tries = 0; } else if ([...x.room.remoteParticipants.values()].some((p) => p.isSpeaking)) heardFor += TICK;
    under(spokeAt > 0 && heardFor < STALE);
  }

  function got(data, who, kind, topic) {
    if (topic !== "translate" || gone) return;
    let m; try { m = JSON.parse(hear.decode(data)); } catch { return; }
    if (m?.on === false) return off(m.bad ? "failed" : "them", false);
    if (m?.on !== true || !TONGUES[m.lang]) return;
    const was = S.at, before = S.theirs; S.theirs = m.lang;
    if (was === "off") { tries = 0; tell({ on: true, lang: S.mine }); }
    if (was === "off" || before !== m.lang && (!line || S.mine === m.lang)) open();   // it works out for itself what they speak, so their changing it needs no new session
  }
  x.room.on("dataReceived", got);
  return {
    state: () => ({ ...S }),
    on() { if (S.at !== "off" || gone) return; tries = 0; go("asking"); tell({ on: true, lang: S.mine }); wait = setTimeout(() => off("old"), REPLY); },
    off: () => off(),
    /** This person speaks something else. */
    speak(lang) { if (!TONGUES[lang] || lang === S.mine) return; S.mine = lang; if (S.at === "off") return x.changed({ ...S }); tell({ on: true, lang }); if (S.at === "asking") return; tries = 0; open(); },
    /** The call is over. */
    close() { if (gone) return; gone = true; clearTimeout(wait); drop(); x.room.off("dataReceived", got); },
  };
}
