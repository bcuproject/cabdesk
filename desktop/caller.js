// Runs inside WhatsApp Web after WA-JS is loaded. AI phone calls: when a customer calls this (backup) number and the
// office hasn't picked up within the firm's ring time, it answers, and the caller talks to TaxiDesk's booking AI.
//   hearing: WA-JS hands us the call audio (16 kHz). Normally it is streamed live to Fish Audio's transcription (through
//            the app, fishlive.cjs), which says when the caller has finished and when they talk over the AI. If that
//            isn't available, each thing they say is cut out at their pauses here and sent to TaxiDesk as a WAV.
//   thinking: TaxiDesk (relay function) works out the booking with the same AI as WhatsApp messages.
//   talking: the answer comes back as speech while Fish makes it, and goes straight into the call through WA-JS's
//            virtual microphone (the office PC's own microphone and speakers are not used).
// Only one-to-one voice calls. Switched on in TaxiDesk > Settings > WhatsApp desktop backup.
(() => {
  if (window.__cabdeskCaller) return;
  window.__cabdeskCaller = true;
  const RATE = 16000, FRAME_MS = 60;
  const END_SILENCE_MS = 800, MIN_SPEECH_MS = 300, MAX_UTTERANCE_MS = 15000, QUIET_MS = 20000, PRE_ROLL = 5, FILLER_MS = 1500;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const serial = (v) => (typeof v === 'string' ? v : v?._serialized ?? '');
  const digits = (wid) => (/^\d{8,15}@c\.us$/.test(wid) ? wid.split('@')[0] : '');
  async function phoneOf(wid) {
    if (digits(wid)) return digits(wid);
    if (!/@lid$/.test(wid)) return '';
    try { const n = digits(serial((await WPP.contact.getPnLidEntry(wid))?.phoneNumber)); if (n) return n; } catch { /* try the next way */ }
    try { const n = digits(serial((await WPP.contact.get(wid))?.phoneNumber)); if (n) return n; } catch { /* nothing else to try */ }
    return '';
  }
  const app = window.cabdesk;
  const log = (m) => { try { app.log(String(m).slice(0, 300)); } catch { /* ignore */ } };

  // what each call is doing, from WhatsApp's own events
  const states = new Map(), ended = new Set();
  const RINGING = new Set(['ReceivedCall', 'PreacceptReceived', 'ReceivedCallWithoutOffer']);
  WPP.on('call.state_changed', (c) => { states.set(String(c.id), c.stateName); });
  const activeId = () => { try { return WPP.call.getActiveCall()?.id ?? ''; } catch { return ''; } };
  const stillRinging = (id) => !ended.has(id) && (!states.has(id) || RINGING.has(states.get(id))) && (!activeId() || activeId() === id);

  let call = null;   // the call the AI is on (one at a time)
  const DEAD_LINE_MS = 15_000;

  // ---------- from the app: what Fish heard, the caller talking over the AI, the AI's speech arriving ----------
  app.on('heard', ({ id, text }) => { if (call?.id === id && text) { call.inbox.push(String(text)); call.wake?.(); } });
  app.on('bargein', ({ id }) => { if (call?.id === id && call.talking) { call.interrupted = true; try { WPP.call.stopAudio(); } catch { /* ignore */ } call.wake?.(); } });
  app.on('earclosed', ({ id, why }) => { if (call?.id === id && call.live) { call.live = false; log(`live transcription stopped (${why}); listening for pauses instead`); call.wake?.(); } });
  app.on('speech', ({ id, pcm }) => { if (call?.id === id) call.onSpeech?.(pcm); });

  // why a call wasn't answered, in the app's log and (when the PC is connected) TaxiDesk's WhatsApp log
  const skipped = (id, from, why) => { log(`call ${from ? `from +${from} ` : ''}not answered by the AI: ${why}`); app.call('call_seen', { call_id: id, from, why }).catch(() => {}); };

  WPP.on('call.incoming_call', async (c) => {
    const id = String(c.id || '');
    let from = '';
    try {
      if (!id || c.isGroup) return;
      const wid = serial(c.sender || c.peerJid);
      from = await phoneOf(wid);
      log(`call coming in from ${from ? `+${from}` : wid || 'an unknown number'}`);
      if (call) { skipped(id, from, 'the AI is already on another call'); return; }
      const cfg = await app.call('config', {});
      if (!cfg?.on) { log('AI calls are off (or this PC is not connected)'); return; }
      if (!from) { skipped(id, '', "WhatsApp didn't give the caller's number"); return; }   // the office answers it
      call = { id, from, phase: 'ringing', inbox: [] };
      const ringUntil = Date.now() + Math.max(0, Number(cfg.ring_s) || 0) * 1000;   // the office gets first go
      while (Date.now() < ringUntil && stillRinging(id)) await sleep(250);
      if (!stillRinging(id)) { call = null; skipped(id, from, ended.has(id) ? 'the caller hung up before the ring time was up' : 'someone else answered it'); return; }
      const start = await app.call('call_start', { call_id: id, from, name: '' });
      if (!start?.answer || !start.audio || !stillRinging(id)) { if (start?.why) log(`call not answered by the AI: ${start.why}`); app.call('call_end', { call_id: id, seconds: 0, why: 'not answered' }).catch(() => {}); call = null; return; }
      WPP.call.enableAudioInjection(true);
      WPP.call.enableAudioCapture({ format: 'float32', source: 'remote' });
      const ok = await WPP.call.accept(id, { audio: true, video: false });
      if (!ok) { finish(call, 'could not answer'); return; }
      Object.assign(call, { phase: 'talking', started: Date.now(), turn: 0, misses: 0, live: !!start.live, filler: start.filler || '', fillers: Array.isArray(start.fillers) ? start.fillers.filter(Boolean) : [], lastFiller: -1, maxMs: (Number(start.max_s) || 480) * 1000 });
      // A call sends audio every 60 ms, even when nobody talks. If it stops (WhatsApp never said the call ended),
      // the call is gone: close it, so the next call isn't ignored as "already on a call".
      call.lastFrame = Date.now();
      const c0 = call;
      c0.watch = setInterval(() => { if (!c0.done && Date.now() - c0.lastFrame > DEAD_LINE_MS) { log('no sound from the call for 15 s: hanging up'); hangUp(c0, 'line went dead'); } }, 3000);
      log(`AI answered a call from +${from}${call.live ? ' (live transcription)' : ''}`);
      converse(call, start.audio, start.text || '').catch((e) => { log(`call failed: ${e.message}`); hangUp(call, 'error'); });
    } catch (e) { log(`call error: ${e.message}`); if (call?.id === id && call.phase === 'ringing') finish(call, 'error'); }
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
    clearInterval(c.watch);
    c.wake?.();
    app.call('call_end', { call_id: c.id, seconds: c.started ? Math.round((Date.now() - c.started) / 1000) : 0, why }).catch(() => {});
    if (call === c) stop();
  }
  async function hangUp(c, why) {
    try { await WPP.call.end(c.id); } catch { /* already gone */ }
    finish(c, why);
  }

  // ---------- hearing ----------
  function ears(c) {
    let floor = 0.004, pre = [], speech = [], speechMs = 0, silentMs = 0, on = false;
    const pieces = [];   // what the caller said, cut at pauses (only used without live transcription)
    c.lastHeard = Date.now();
    const onFrame = (f) => {
      if (f.source === 'remote') c.lastFrame = Date.now();
      if (f.source !== 'remote' || c.done || !(f.samples instanceof Float32Array)) return;
      const s = f.samples;
      if (c.live) {      // everything goes to Fish, even while the AI talks, so it can hear the caller interrupt
        const pcm = new Int16Array(s.length);
        for (let i = 0; i < s.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(s[i] * 32767)));
        app.audio(c.id, pcm);
        return;
      }
      if (c.mute) return;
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
      if ((silentMs >= END_SILENCE_MS) || speech.length * FRAME_MS >= MAX_UTTERANCE_MS) {
        const got = speechMs >= MIN_SPEECH_MS ? speech : null;     // a cough or a click isn't speech
        on = false; pre = []; speech = []; speechMs = 0; silentMs = 0;
        if (got) { pieces.push(got); c.wake?.(); }
      }
    };
    WPP.on('call.audio_frame', onFrame);
    return {
      /** The next thing they said: { text } (live) or { frames } (pauses), or null after QUIET_MS of nothing. */
      async next() {
        for (;;) {
          if (c.done) return null;
          if (c.inbox.length) { const text = c.inbox.splice(0).join(' '); c.lastHeard = Date.now(); return { text }; }
          if (!c.live && pieces.length) { c.lastHeard = Date.now(); return { frames: pieces.shift() }; }
          if (Date.now() - c.lastHeard > QUIET_MS) { c.lastHeard = Date.now(); return null; }
          await new Promise((r) => { c.wake = r; setTimeout(r, 250); });
          c.wake = null;
        }
      },
      off: () => (WPP.off ? WPP.off('call.audio_frame', onFrame) : WPP.removeListener?.('call.audio_frame', onFrame)),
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

  // ---------- talking ----------
  function talking(c, on, text = '') {
    c.talking = on;
    c.mute = on;                   // without live transcription, don't listen to the line while the AI talks
    if (!on) c.lastHeard = Date.now();
    app.speaking(c.id, on, text);
  }
  async function playMp3(c, b64, text) {
    if (!b64 || c.done) return;
    talking(c, true);
    try { await WPP.call.playAudio(`data:audio/mpeg;base64,${b64}`); } finally { talking(c, false, text); }
  }

  /** Sends what they said, plays the answer as it streams in, and returns TaxiDesk's reply (or null). */
  async function answer(c, heard) {
    let filling = null, endsAt = 0, started = false;
    // a different "one moment" each time (never the same twice running), when TaxiDesk sent a few
    const pickFiller = () => {
      const all = c.fillers?.length ? c.fillers : c.filler ? [c.filler] : [];
      if (all.length < 2) return all[0] || '';
      let i = Math.floor(Math.random() * all.length);
      if (i === c.lastFiller) i = (i + 1) % all.length;
      c.lastFiller = i;
      return all[i];
    };
    const filler = setTimeout(() => { const clip = pickFiller(); if (clip && !c.done && !started) { talking(c, true); filling = WPP.call.playAudio(`data:audio/mpeg;base64,${clip}`).catch(() => {}); } }, FILLER_MS);
    const queue = [];
    const push = (pcm) => {
      if (c.done || c.interrupted) return;
      const left = WPP.call.pushAudio(pcm, { sampleRate: RATE });
      endsAt = Date.now() + Math.max(0, Number(left) || 0) * 1000;
    };
    c.interrupted = false;
    c.onSpeech = (bytes) => {
      if (!started) { started = true; clearTimeout(filler); talking(c, true); }
      const own = bytes.slice();   // its own buffer, so the samples line up
      const pcm = new Int16Array(own.buffer, 0, Math.floor(own.byteLength / 2));
      if (filling) queue.push(pcm); else push(pcm);
    };
    let r = null;
    try {
      r = await app.call('call_turn', { call_id: c.id, from: c.from, turn: c.turn++, misses: c.misses, stream: true,
        ...(heard?.text ? { text: heard.text } : heard?.frames ? { audio: wav(heard.frames) } : {}) });
    } catch (e) { log(`call turn failed: ${e.message}`); }
    clearTimeout(filler);
    if (filling) { await filling; filling = null; for (const p of queue.splice(0)) push(p); }
    // let the speech finish playing (or stop early if they talk over it)
    while (!c.done && !c.interrupted && Date.now() < endsAt) await sleep(100);
    c.onSpeech = null;
    if (c.talking) talking(c, false, r?.text || '');
    if (r && !r.streamed && r.audio) await playMp3(c, r.audio, r.text);   // an older TaxiDesk server: one clip
    return r;
  }

  async function converse(c, greeting, greetingText) {
    const ear = ears(c);
    try {
      await sleep(400);            // the line settles after answering
      await playMp3(c, greeting, greetingText);
      while (!c.done) {
        if (Date.now() - c.started > c.maxMs) { await hangUp(c, 'too long'); break; }
        const heard = await ear.next();
        if (c.done) break;
        const r = await answer(c, heard);
        if (c.done) break;
        if (!r) { await hangUp(c, 'TaxiDesk could not be reached'); break; }
        c.misses = r.heard ? 0 : c.misses + 1;
        if (r.hangup && !c.interrupted) { await sleep(500); await hangUp(c, 'finished'); break; }
      }
    } finally { ear.off(); }
  }
})();
