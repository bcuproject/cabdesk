// Runs inside WhatsApp Web after WA-JS is loaded. AI phone calls: when a customer calls this (backup) number and the
// office hasn't picked up within the firm's ring time, it answers, and the caller talks to TaxiDesk's booking AI.
//   the caller's voice: WA-JS hands us the call audio (16 kHz); each thing they say is cut out when they pause
//   TaxiDesk (relay function) turns it into words with Fish Audio, works out the booking, and sends back speech
//   the speech goes into the call through WA-JS's virtual microphone (the office PC's own microphone is not used)
// Only one-to-one voice calls. Switched on in TaxiDesk > Settings > WhatsApp desktop backup.
(() => {
  if (window.__cabdeskCaller) return;
  window.__cabdeskCaller = true;
  const RATE = 16000, FRAME_MS = 60;
  const END_SILENCE_MS = 800, MIN_SPEECH_MS = 300, MAX_UTTERANCE_MS = 15000, QUIET_MS = 20000, PRE_ROLL = 5;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const serial = (v) => (typeof v === 'string' ? v : v?._serialized ?? '');
  const digits = (wid) => (/^\d{8,15}@c\.us$/.test(wid) ? wid.split('@')[0] : '');
  async function phoneOf(wid) {
    if (digits(wid)) return digits(wid);
    if (!/@lid$/.test(wid)) return '';
    try { return digits(serial((await WPP.contact.getPnLidEntry(wid))?.phoneNumber)); } catch { return ''; }
  }
  const log = (m) => { try { window.cabdesk.log(String(m).slice(0, 300)); } catch { /* ignore */ } };

  // what each call is doing, from WhatsApp's own events
  const states = new Map(), ended = new Set();
  const RINGING = new Set(['ReceivedCall', 'PreacceptReceived', 'ReceivedCallWithoutOffer']);
  WPP.on('call.state_changed', (c) => { states.set(String(c.id), c.stateName); });
  const activeId = () => { try { return WPP.call.getActiveCall()?.id ?? ''; } catch { return ''; } };
  const stillRinging = (id) => !ended.has(id) && (!states.has(id) || RINGING.has(states.get(id))) && (!activeId() || activeId() === id);

  let call = null;   // the call the AI is on (one at a time)

  WPP.on('call.incoming_call', async (c) => {
    const id = String(c.id || '');
    try {
      if (!id || call || c.isGroup) return;
      const cfg = await window.cabdesk.call('config', {});
      if (!cfg?.on) return;
      const from = await phoneOf(serial(c.sender || c.peerJid));
      if (!from) return;            // a hidden number: the office answers it
      call = { id, from, phase: 'ringing' };
      const ringUntil = Date.now() + Math.max(0, Number(cfg.ring_s) || 0) * 1000;   // the office gets first go
      while (Date.now() < ringUntil && stillRinging(id)) await sleep(250);
      if (!stillRinging(id)) { call = null; return; }
      const start = await window.cabdesk.call('call_start', { call_id: id, from, name: '' });
      if (!start?.answer || !start.audio || !stillRinging(id)) { if (start?.why) log(`call not answered by the AI: ${start.why}`); call = null; return; }
      WPP.call.enableAudioInjection(true);
      WPP.call.enableAudioCapture({ format: 'float32', source: 'remote' });
      const ok = await WPP.call.accept(id, { audio: true, video: false });
      if (!ok) { stop(); return; }
      Object.assign(call, { phase: 'talking', started: Date.now(), turn: 0, misses: 0, filler: start.filler || '', maxMs: (Number(start.max_s) || 480) * 1000 });
      log(`AI answered a call from +${from}`);
      converse(call, start.audio).catch((e) => { log(`call failed: ${e.message}`); hangUp(call, 'error'); });
    } catch (e) { log(`call error: ${e.message}`); if (call?.id === id && call.phase === 'ringing') stop(); }
  });

  WPP.on('call.ended', (c) => {
    const id = String(c.id || '');
    ended.add(id);
    if (call?.id === id && call.phase !== 'ringing') finish(call, c.endedByMe ? 'ended by the AI' : 'caller hung up');
  });

  function stop() {
    try { WPP.call.stopAudio(); } catch { /* ignore */ }
    try { WPP.call.enableAudioCapture(false); } catch { /* ignore */ }
    try { WPP.call.enableAudioInjection(false); } catch { /* ignore */ }
    call = null;
  }
  function finish(c, why) {
    if (c.done) return;
    c.done = true;
    window.cabdesk.call('call_end', { call_id: c.id, seconds: Math.round((Date.now() - c.started) / 1000), why }).catch(() => {});
    if (call === c) stop();
  }
  async function hangUp(c, why) {
    try { await WPP.call.end(c.id); } catch { /* already gone */ }
    finish(c, why);
  }
  const play = (b64) => WPP.call.playAudio(`data:audio/mpeg;base64,${b64}`);

  // ---------- listening: cut what the caller says into pieces at their pauses ----------
  function listener(c) {
    let floor = 0.004, pre = [], speech = [], speechMs = 0, silentMs = 0, on = false;
    let resolveNext = null;
    c.lastHeard = Date.now();
    const onFrame = (f) => {
      if (f.source !== 'remote' || c.done || c.mute || !(f.samples instanceof Float32Array)) return;
      const s = f.samples;
      let sum = 0;
      for (let i = 0; i < s.length; i++) sum += s[i] * s[i];
      const rms = Math.sqrt(sum / s.length);
      if (!on) floor = floor * 0.95 + Math.min(rms, 0.05) * 0.05;   // background noise level, while they're quiet
      const loud = rms > Math.max(0.012, floor * 3);
      if (!on) {
        pre.push(s); if (pre.length > PRE_ROLL) pre.shift();
        if (loud) { on = true; speech = [...pre]; speechMs = FRAME_MS; silentMs = 0; }
        return;
      }
      speech.push(s);
      if (loud) { speechMs += FRAME_MS; silentMs = 0; } else silentMs += FRAME_MS;
      const len = speech.length * FRAME_MS;
      if ((silentMs >= END_SILENCE_MS && speechMs >= MIN_SPEECH_MS) || len >= MAX_UTTERANCE_MS || (silentMs >= END_SILENCE_MS && speechMs < MIN_SPEECH_MS)) {
        const got = speechMs >= MIN_SPEECH_MS ? speech : null;
        on = false; pre = []; speech = []; speechMs = 0; silentMs = 0;
        if (got && resolveNext) { c.lastHeard = Date.now(); resolveNext(got); }
      }
    };
    WPP.on('call.audio_frame', onFrame);
    return {
      /** The next thing they say, or null after QUIET_MS of nothing. */
      next: () => new Promise((resolve) => {
        const done = (v) => { clearInterval(t); if (resolveNext === done) resolveNext = null; resolve(v); };
        const t = setInterval(() => { if (c.done || Date.now() - c.lastHeard > QUIET_MS) done(null); }, 250);
        resolveNext = done;
      }),
      off: () => WPP.off ? WPP.off('call.audio_frame', onFrame) : WPP.removeListener?.('call.audio_frame', onFrame),
    };
  }

  function wav(frames) {
    const n = frames.reduce((a, f) => a + f.length, 0);
    const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
    let o = 44;
    for (const f of frames) for (let i = 0; i < f.length; i++, o += 2) v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(f[i] * 32767))), true);
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  // ---------- the conversation ----------
  async function say(c, b64) {
    if (!b64 || c.done) return;
    c.mute = true;                 // don't listen to the line while the AI is talking
    try { await play(b64); } finally { c.mute = false; c.lastHeard = Date.now(); }
  }

  async function converse(c, greeting) {
    const ear = listener(c);
    try {
      await sleep(400);            // the line settles after answering
      await say(c, greeting);
      while (!c.done) {
        if (Date.now() - c.started > c.maxMs) { await hangUp(c, 'too long'); break; }
        const heard = await ear.next();
        if (c.done) break;
        c.mute = true;
        // a short "One moment" if TaxiDesk takes a while to answer
        let filling = null;
        const filler = setTimeout(() => { if (c.filler && !c.done) filling = play(c.filler).catch(() => {}); }, 1800);
        let r;
        try { r = await window.cabdesk.call('call_turn', { call_id: c.id, from: c.from, turn: c.turn++, misses: c.misses, ...(heard ? { audio: wav(heard) } : {}) }); }
        catch (e) { log(`call turn failed: ${e.message}`); r = null; }
        clearTimeout(filler);
        if (filling) await filling;
        c.mute = false;
        if (c.done) break;
        if (!r) { await hangUp(c, 'TaxiDesk could not be reached'); break; }
        c.misses = r.heard ? 0 : c.misses + 1;
        await say(c, r.audio);
        if (r.hangup) { await sleep(500); await hangUp(c, 'finished'); break; }
      }
    } finally { ear.off(); }
  }
})();
