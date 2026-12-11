// Fish Audio live transcription for an AI phone call (caller.js). Runs in the app, not in WhatsApp Web's page.
// The caller's voice (16 kHz PCM) is streamed to Fish as it arrives; Fish says when they've finished their turn
// (from what they said, not only silence), and when they start talking over the AI. TaxiDesk hands over a single-use
// token for each call (ek-fish-...), so no Fish key is ever on this PC.
// Protocol: wss://api.fish.audio/v1/asr/realtime, one MessagePack map per binary frame.
'use strict';
const { encode, decode } = require('@msgpack/msgpack');

const URL = 'wss://api.fish.audio/v1/asr/realtime?model=transcribe-stream-2';
const ECHO_MS = 20_000;

const words = (t) => String(t).toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
/** True when what was "heard" is really the AI's own voice coming back down the line (a caller on speakerphone, or a
 *  phone next to the PC): most of its words are in something the AI said in the last few seconds. */
function isEcho(heard, recent, now = Date.now()) {
  const h = words(heard);
  if (!h.length) return false;
  return recent.some((r) => {
    if (now - r.at > ECHO_MS) return false;
    const said = new Set(words(r.text));
    const hits = h.filter((w) => said.has(w)).length;
    return hits / h.length >= 0.7 && (h.length >= 2 || said.size <= 3);
  });
}

const HOLD_MS = 1500, HOLD_MAX_MS = 6000;
const TRAILING = /\b(and|to|at|from|the|a|an|uh|um|erm|er|my|in|on|of|for|near|by|going|via|then|with|number)$/i;
/** True when what was heard stops mid-sentence: a trailing comma, dots or dash, or a word like "to" or "at". */
function unfinished(text) {
  const t = String(text).trim();
  if (/(,|\.\.\.|…|-)$/.test(t)) return true;
  return TRAILING.test(t.replace(/[.?!]+$/, ''));
}

class LiveEar {
  /**
   * @param {object} o
   * @param {string} o.token        single-use ek-fish- token from TaxiDesk
   * @param {string} [o.greeting]   what the AI said first (helps it hear the answer)
   * @param {string[]} [o.terms]    place names to expect
   * @param {(text: string) => void} o.onTurn      the caller finished saying something
   * @param {() => void} [o.onBargeIn]             the caller started talking over the AI
   * @param {(why: string) => void} [o.onClose]    the session ended (error, limit, or we closed it)
   * @param {Function} [o.WebSocket]
   */
  constructor(o) {
    Object.assign(this, { onBargeIn: () => {}, onClose: () => {}, WebSocket: globalThis.WebSocket }, o);
    this.open = false; this.closed = false; this.speaking = false; this.pending = []; this.held = '';
    this.recent = this.greeting ? [{ text: String(this.greeting), at: Date.now() + 10_000 }] : [];   // the greeting plays a few seconds after answering
    const ws = new this.WebSocket(URL, ['bearer', this.token]);
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      this.raw({
        type: 'config',
        audio: { format: 'pcm_s16le', sample_rate: 16000, channels: 1 },
        language_hints: ['en'],
        turn_detection: { mode: 'auto' },
        results: { diarize: false, tag_audio_events: false, ignore_timestamps: true },
        context: {
          terms: (this.terms || []).map((t) => String(t).slice(0, 32)).filter(Boolean).slice(0, 100),
          ...(this.greeting ? { history: [{ role: 'assistant', text: String(this.greeting).slice(0, 2000) }] } : {}),
        },
      });
    };
    ws.onmessage = (ev) => {
      let m;
      try { m = decode(new Uint8Array(ev.data)); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (m.type === 'session_started') { this.open = true; for (const p of this.pending.splice(0)) this.raw(p); return; }
      if (m.type === 'user_turn_taken' && this.speaking) this.onBargeIn();
      // still talking after a half-finished sentence: wait for the rest (up to a few seconds)
      if (m.type === 'user_turn_taken' && this.held) { clearTimeout(this.holdT); this.holdT = setTimeout(() => this.flush(), HOLD_MAX_MS); }
      if (m.type === 'committed' && m.user_turn !== false) {
        const text = String(m.text || '').replace(/<\|[^|>]{0,40}\|>|\[[^\]]{0,40}\]/g, ' ').replace(/\s+/g, ' ').trim();
        if (text && !isEcho(text, this.recent)) this.heard(text);
      }
      if (m.type === 'error' && m.recoverable === false) this.end(`Fish: ${m.error_type || 'error'}`);
    };
    ws.onerror = () => this.end('connection error');
    ws.onclose = (ev) => this.end(`closed ${ev?.code ?? ''}`.trim());
    // a session closes after 30 s with nothing from us (e.g. while the AI is thinking with the line quiet)
    this.keep = setInterval(() => { if (this.open) this.raw({ type: 'keepalive' }); }, 10_000);
  }

  /** A finished bit of speech. One that stops mid-sentence ("from the station,", "my office at 20...") is held for a
   *  moment and joined to what comes next, so the AI doesn't answer half a sentence. */
  heard(text) {
    const all = this.held ? `${this.held} ${text}` : text;
    clearTimeout(this.holdT);
    if (unfinished(all) && all.length < 600) { this.held = all; this.holdT = setTimeout(() => this.flush(), HOLD_MS); return; }
    this.held = '';
    this.onTurn(all);
  }
  flush() {
    const t = this.held;
    this.held = '';
    if (t && !this.closed) this.onTurn(t);
  }

  raw(msg) {
    if (this.closed) return;
    try { this.ws.send(encode(msg)); } catch { /* closing */ }
  }
  send(msg) { if (this.open) this.raw(msg); else if (this.pending.length < 400) this.pending.push(msg); }

  /** 16 kHz 16-bit PCM from the call (any length; Fish wants 20-100 ms pieces, the call gives 60 ms). */
  audio(pcm) { if (pcm?.byteLength) this.send({ type: 'audio', data: new Uint8Array(pcm.buffer ?? pcm, pcm.byteOffset ?? 0, pcm.byteLength) }); }
  /** The AI started or stopped talking: a "mm-hm" while it talks isn't taken as the caller's turn. */
  agentSpeaking(on) {
    if (this.speaking === !!on) return;
    this.speaking = !!on;
    this.send({ type: 'agent_speaking', speaking: this.speaking });
  }
  /** What the AI said, so Fish hears the answer in context. */
  said(text) {
    if (!text) return;
    this.recent = [...this.recent.slice(-4), { text: String(text), at: Date.now() }];
    this.send({ type: 'context_add', items: [{ role: 'assistant', text: String(text).slice(0, 2000) }] });
  }

  close() {
    if (this.closed) return;
    if (this.open) this.raw({ type: 'audio_done' });
    setTimeout(() => { try { this.ws.close(1000); } catch { /* gone */ } }, 1500);
    this.end('closed by us');
  }
  end(why) {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.keep);
    clearTimeout(this.holdT);
    this.onClose(why);
  }
}

module.exports = { LiveEar, URL, isEcho, unfinished };
