// The passenger talks from their own phone and the driver hears it here, while the passenger screen isn't open (072). They scan the driver's
// QR code, with the round button on General Dispatcher's tracking page (its web/translate.js) or with their camera, which opens its passenger app
// (APP: cab-app.html, and web/ride-street.js there). With no booking they can type where they're going too, and it comes to this driver as a job offer (104).
// Listening starts by itself when a General Dispatcher job is at the pickup, so the sticker in the cab works without a tap, or when the
// driver shows the QR code. It ends with that job, so the last passenger can't talk to the next one's driver.
// They needn't touch it to answer: once the passenger's words have been said, it beeps and listens. What they say is sent when they stop. If they say nothing
// for a few seconds nothing is sent. The box in the card switches that off, on this device.
// The words are only on the screen: never saved on this device.
const KEEP = "cabdesk.passenger";   // which job the link is for, its firm and the last message seen
const IN_CAB = ["arrived", "on_board"], STREET = "street", STREET_MS = 2 * 36e5, HANDS = "cabdesk.answerHands", NOTHING = 7000, PAUSE = 1300, LONGEST = 30000, RELINK = 30 * 60000, SHOW = 25000;
const APP = "https://cabdesk.im-tech.uk/cab-app.html";
/** What the QR code opens. The sticker in the cab still opens cab.html, and talk.html still works. */
export const qrLink = (token) => `${APP}#talk=${token}`;

/** x: { box, sheet, api, firm(), ready(), job() → {id, status, street} or null, code() → the driver's TaxiCode, or "", over(id), screen() → is the passenger screen open, lang(), langName(code),
    qr(text) → svg, wait() → something else is talking, say(text, lang), hush(), beep(), record(stream), ask(blob, to), denied(), esc, toast } */
export function makePassenger(x) {
  // now: { id, firm, since, asked: the driver showed the code, until: for no job } or null. phone: the passenger's language, once they've linked. off: the job the driver switched it off for.
  let now = (() => { try { return JSON.parse(localStorage.getItem(KEEP)); } catch { return null; } })();
  let off = null, token = null, linkedAt = 0, phone = null, queue = [], saying = false, rec = null, sending = false, stream = null, timer = null, hide = null, shown = null, showing = false, stepping = null;
  let hands = (() => { try { return localStorage.getItem(HANDS) !== "0"; } catch { return true; } })(), ctx = null;
  const keep = () => { try { now ? localStorage.setItem(KEEP, JSON.stringify(now)) : localStorage.removeItem(KEEP); } catch {} };
  const at = () => (now ? { firm: now.firm } : {}), busy = () => saying || !!rec || sending;

  function begin(id, asked) { now = { id, firm: x.firm(), since: 0, asked, until: id === STREET ? Date.now() + STREET_MS : 0 }; keep(); token = null; phone = null; queue = []; }
  async function end() {
    const was = at(); now = null; keep(); token = null; phone = null; queue = []; drop(); card(null); if (showing) close();
    await x.api("pax_end", was).catch(() => {});   // if it doesn't get through, the next passenger's start ends it
  }
  /** The street passenger who scanned the code has just become a job: the same person, so they stay linked. */
  function joined(j) { if (now?.id === STREET && j?.street) { now.id = j.id; now.until = 0; keep(); } }
  /** Which passenger it's for now: a new one never gets the last one's link. */
  async function settle() {
    const j = x.job(); joined(j);
    if (now && (now.id === STREET ? Date.now() > now.until || (j && IN_CAB.includes(j.status)) : (j && j.id !== now.id) || x.over(now.id))) await end();
    if (!now && j && j.id !== off && IN_CAB.includes(j.status)) { await x.api("pax_end", { firm: x.firm() }); begin(j.id, false); }
  }
  async function link() {
    const r = await x.api("pax_link", { lang: x.lang(), ...at() });
    if (!now) return;
    linkedAt = Date.now(); if (r.token !== token) { token = r.token; if (showing) await drawQr(); }
    phone = r.pax_lang ?? null;
  }
  const step = () => stepping ??= (async () => {
    if (!x.ready()) return;
    await settle(); if (!now) return;
    if (!token || Date.now() - linkedAt > RELINK) await link();
    if (x.screen() || !now) return;   // the passenger screen shows and says them
    const mine = now, r = await x.api("pax_poll", { since: mine.since, ...at() });
    if (now !== mine || x.screen()) return;
    if (r.token !== undefined && r.token !== token) { token = null; return; }   // ended or changed on their other device: fetched again next time
    if (r.pax_lang && !phone) { if (showing) { close(); x.toast(`Your passenger is linked: ${x.langName(r.pax_lang)}`); } }
    phone = r.pax_lang ?? phone;
    for (const m of r.msgs ?? []) { mine.since = Math.max(mine.since, m.id); queue.push(m); }
    if (r.msgs?.length) { keep(); drain(); }
  })().catch(() => {}).finally(() => { stepping = null; });
  async function loop() { await step(); clearTimeout(timer); timer = setTimeout(loop, !now ? 3000 : phone || showing ? 2500 : 8000); }

  async function drain() {
    if (saying) return; saying = true;
    try {
      while (queue.length && now) {
        const m = queue[0]; phone = m.lang ?? phone; card({ text: m.text, small: m.heard, help: m.quick === "help" });
        if (m.quick === "help") x.beep();
        for (const stop = Date.now() + 20000; (rec || x.wait()) && Date.now() < stop && now;) await new Promise((ok) => setTimeout(ok, 300));   // a call or the radio first. It's on the screen meanwhile
        if (!rec && !x.wait() && now) await x.say(m.text, x.lang());
        queue.shift();
      }
    } finally { saying = false; later(); }
    const was = now; for (let i = 0; i < 20 && x.wait(); i++) await new Promise((ok) => setTimeout(ok, 100));   // its own voice has just stopped
    if (hands && now && now === was && !rec && !sending && !saying && !x.wait() && shown && !shown.help) start(true);
  }

  // ---------- the card: what they said, and the button to answer ----------
  function later() { clearTimeout(hide); hide = setTimeout(() => { if (busy()) later(); else card(null); }, SHOW); }
  function card(c) {
    shown = c; const b = x.box; b.hidden = !c; b.classList.toggle("help", !!c?.help); if (!c) { b.innerHTML = ""; return; }
    if (!b.firstChild) {
      b.innerHTML = `<div class="hd"><b></b><button type="button" aria-label="Close">✕</button></div><div aria-live="polite"><div class="big"></div><div class="sm"></div></div><button type="button" class="ans"></button><label class="hf"><input type="checkbox"> Listen for my answer, hands-free</label>`;
      const h = b.querySelector(".hf input"); h.checked = hands; h.onchange = () => { hands = h.checked; try { localStorage.setItem(HANDS, hands ? "1" : "0"); } catch {} if (!hands && rec?.auto) drop(); };
      b.querySelector(".hd button").onclick = () => { queue = queue.slice(0, 1); if (saying) x.hush(); card(null); };
      const a = b.querySelector(".ans"); let from = 0;
      a.onpointerdown = (e) => { e.preventDefault(); if (rec?.auto) { rec.auto = false; clearInterval(rec.ear); from = Date.now(); return button(); } if (rec) return stop(); from = Date.now(); start(); };
      a.onpointerup = () => { if (rec && Date.now() - from > 700) stop(); };   // a tap: it listens until the next one
      a.onpointercancel = () => drop(); a.oncontextmenu = (e) => e.preventDefault();
    }
    b.querySelector(".hd b").textContent = `${c.mine ? "You said" : "🌍 Passenger"}${phone ? ` · ${x.langName(phone)}` : ""}`;
    b.querySelector(".big").textContent = c.text; b.querySelector(".sm").textContent = c.small ?? ""; button(); later();
  }
  function button() { const a = x.box.querySelector(".ans"); if (!a) return; a.classList.toggle("rec", !!rec); a.disabled = sending; a.textContent = rec ? rec.auto ? "Listening… just speak" : "Listening… let go when you've finished" : sending ? "Translating…" : "🎙 Hold to answer"; }

  // ---------- answering ----------
  async function start(auto = false) {
    if (rec || sending || !now) return;
    const mine = rec = { on: false, auto }; if (auto) x.beep(); else x.hush(); button();
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch { if (rec === mine) rec = null; button(); return mine.auto ? undefined : x.denied(); }
    if (rec !== mine) { quiet(); return button(); }   // let go while the microphone was starting
    mine.r = x.record(stream); mine.at = Date.now(); mine.t = setTimeout(stop, 60000);
    if (mine.auto) hear(mine);
  }
  /** Hands-free: stops by itself, a moment after they stop speaking. The same measure of speech as the passenger screen's. */
  function hear(m) {
    let an, floor = 0.01, first = 0, last = 0;
    try { ctx ??= new AudioContext(); ctx.resume?.().catch(() => {}); an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an); } catch { return drop(); }
    const a = new Float32Array(an.fftSize);
    m.ear = setInterval(() => {
      if (rec !== m || !m.auto) return clearInterval(m.ear);
      const t = Date.now(); if (t - m.at < 700) return;   // its own beep
      if (x.wait()) return drop();                        // a call or the radio
      an.getFloatTimeDomainData(a); let s = 0; for (const v of a) s += v * v; const l = Math.sqrt(s / a.length);
      if (!first) floor = floor * 0.97 + Math.min(l, 0.2) * 0.03;
      if (l > Math.max(0.02, floor * 2.5)) { first ||= t; last = t; }
      if (!first ? t - m.at > NOTHING : t - last > PAUSE || t - first > LONGEST) { if (first && last - first > 350) stop(); else if (!first || t - m.at > NOTHING) { drop(); later(); } else first = 0; }
    }, 100);
  }
  function quiet() { stream?.getTracks().forEach((t) => t.stop()); stream = null; }
  function drop() { const m = rec; rec = null; clearTimeout(m?.t); clearInterval(m?.ear); if (m?.r?.state === "recording") m.r.stop(); quiet(); button(); }
  async function stop() {
    const m = rec, mine = now; if (!m) return; rec = null; clearTimeout(m.t); clearInterval(m.ear);
    if (!m.r || Date.now() - m.at < 500) { if (m.r?.state === "recording") m.r.stop(); quiet(); return button(); }
    sending = true; button(); m.r.stop(); const blob = await m.r.done; quiet();
    try {
      const r = await x.ask(blob, phone || "en-GB"); if (now !== mine || !mine) return;
      const { ok } = await x.api("pax_say", { text: r.text, heard: r.heard, ...at() });
      if (ok === false) throw new Error("Your passenger's phone isn't linked any more. Show them the QR code again.");
      card({ text: r.heard, small: r.text, mine: true });
    } catch (e) { x.toast(e.message, true); }
    finally { sending = false; button(); }
  }

  // ---------- the QR code ----------
  async function drawQr() { const el = x.sheet.querySelector(".q"); if (el && token) el.innerHTML = await x.qr(qrLink(token)); }
  async function show() {
    off = null; showing = true; x.sheet.hidden = false;
    x.sheet.innerHTML = `<h2>Scan to talk or book</h2><p>In your language · Dans votre langue · En su idioma · 用您的语言 · بلغتك</p><div class="q"><p>Getting the code…</p></div>${x.code() ? `<p class="tc">TaxiCode <b>${x.esc(x.code())}</b></p>` : ""}
      <p>Driver: what they say is read out to you in ${x.esc(x.langName(x.lang()))}. This closes when they've scanned it.</p><div class="row"><button type="button" data-shut>Close</button><button type="button" class="off" data-off>Switch the translator off</button></div>`;
    x.sheet.querySelector("[data-shut]").onclick = close;
    x.sheet.querySelector("[data-off]").onclick = async () => { off = x.job()?.id ?? null; close(); await end(); x.toast("The passenger's phone is unlinked"); };
    try {
      await stepping; const j = x.job(); joined(j);
      if (now && now.id !== (j?.id ?? STREET)) await end();
      if (!now) { await x.api("pax_end", { firm: x.firm() }); begin(j?.id ?? STREET, true); } else if (now.id === STREET) { now.until = Date.now() + STREET_MS; keep(); }
      phone = null; await link(); await drawQr(); loop();
    } catch (e) { close(); x.toast(e.message, true); }
  }
  /** The passenger asked for the translator from the sticker in the cab (105): on, without the QR code. A new passenger off the rank never gets the last one's link. */
  async function open() {
    off = null; await stepping; const j = x.job();
    if (now && now.id !== j?.id) await end();
    if (!now) { await x.api("pax_end", { firm: x.firm() }); begin(j?.id ?? STREET, true); }
    await link(); if (!token) throw new Error("The translator didn't start. Try again."); loop();
  }
  /** They've been dropped off: the link for a passenger off the rank stops. */
  const leave = () => (now?.id === STREET ? end() : null);
  function close() { showing = false; x.sheet.hidden = true; x.sheet.innerHTML = ""; }

  loop();
  return { show, open, leave, busy, at, on: () => !!now, since: () => now?.since ?? 0, saw: (n) => { if (now && n > now.since) { now.since = n; keep(); } } };
}
