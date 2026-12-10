// A small IMAP client (RFC 3501), just what the inbox check needs: log in, open the inbox, find emails newer than the
// last one read, and fetch them whole without marking them read (BODY.PEEK). Works over any connection with read/write
// (Deno.connectTls to port 993 on the server; a fake one in the tests).

export interface Conn {
  read(p: Uint8Array): Promise<number | null>;
  write(p: Uint8Array): Promise<number>;
  close(): void;
}

export class ImapError extends Error {
  constructor(message: string, readonly auth = false) { super(message); }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Reads a connection line by line, and literals ({n} bytes) exactly. */
export class LineReader {
  private buf = new Uint8Array(0);
  constructor(private conn: Conn, private max = 30_000_000) {}
  private async more() {
    const chunk = new Uint8Array(65536);
    const n = await this.conn.read(chunk);
    if (n === null) throw new ImapError("The mail server closed the connection.");
    const next = new Uint8Array(this.buf.length + n);
    next.set(this.buf); next.set(chunk.subarray(0, n), this.buf.length);
    if (next.length > this.max) throw new ImapError("The mail server sent too much.");
    this.buf = next;
  }
  /** One line without its CRLF. */
  async line(): Promise<string> {
    for (;;) {
      const i = this.buf.indexOf(10);
      if (i >= 0) {
        const end = i > 0 && this.buf[i - 1] === 13 ? i - 1 : i;
        const s = dec.decode(this.buf.subarray(0, end));
        this.buf = this.buf.subarray(i + 1);
        return s;
      }
      await this.more();
    }
  }
  async bytes(n: number): Promise<Uint8Array> {
    while (this.buf.length < n) await this.more();
    const out = this.buf.slice(0, n);
    this.buf = this.buf.subarray(n);
    return out;
  }
}

/** A quoted IMAP string; refuses characters IMAP can't carry in one (line breaks, NUL, non-ASCII). */
export function quote(s: string): string {
  if (/[\r\n\0]/.test(s) || /[^\x20-\x7e]/.test(s)) throw new ImapError("That password has characters we can't send to the mail server.", true);
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export interface Untagged { text: string; literals: Uint8Array[] }

export class Imap {
  private r: LineReader;
  private n = 0;
  constructor(private conn: Conn) { this.r = new LineReader(conn); }

  async greeting() {
    const l = await this.r.line();
    if (!/^\* (OK|PREAUTH)/i.test(l)) throw new ImapError(`The mail server didn't say hello (${l.slice(0, 80)}).`);
  }

  /** Sends one command; returns its untagged lines (with any literals) once the server says OK. */
  async cmd(command: string): Promise<Untagged[]> {
    const tag = `a${++this.n}`;
    await this.conn.write(enc.encode(`${tag} ${command}\r\n`));
    const out: Untagged[] = [];
    let cur: Untagged | null = null;
    for (;;) {
      const l = await this.r.line();
      const lit = l.match(/\{(\d+)\}$/);
      if (cur) cur.text += l; else cur = { text: l, literals: [] };
      if (lit) { cur.literals.push(await this.r.bytes(Number(lit[1]))); continue; }
      const done: Untagged = cur; cur = null;
      if (done.text.startsWith(`${tag} `)) {
        const status = done.text.slice(tag.length + 1);
        if (/^OK/i.test(status)) return out;
        // a refused password, not "try later" (UNAVAILABLE, LIMIT, INUSE...)
        const auth = /^NO/i.test(status) && /^(LOGIN|AUTHENTICATE)/i.test(command) && !/\[(UNAVAILABLE|LIMIT|INUSE|SERVERBUG|CONTACTADMIN)\]/i.test(status);
        throw new ImapError(status.replace(/^(NO|BAD)\s*/i, "").slice(0, 200) || "The mail server said no.", auth);
      }
      if (done.text.startsWith("+")) continue;      // continuation we don't need
      out.push(done);
    }
  }

  async login(user: string, password: string) {
    await this.cmd(`LOGIN ${quote(user)} ${quote(password)}`);
  }

  /** Opens the inbox read-only: its UIDVALIDITY and the UID the next email will get. */
  async openInbox(): Promise<{ validity: number; next: number; exists: number }> {
    const lines = await this.cmd("EXAMINE INBOX");
    let validity = 0, next = 0, exists = 0;
    for (const u of lines) {
      const v = u.text.match(/\[UIDVALIDITY (\d+)\]/i); if (v) validity = Number(v[1]);
      const nx = u.text.match(/\[UIDNEXT (\d+)\]/i); if (nx) next = Number(nx[1]);
      const ex = u.text.match(/^\* (\d+) EXISTS/i); if (ex) exists = Number(ex[1]);
    }
    if (!validity) throw new ImapError("The mail server didn't say which inbox this is (UIDVALIDITY).");
    if (!next) {     // some servers leave UIDNEXT out: the newest email's UID + 1
      const all = exists ? await this.uidsAfter(0) : [];
      next = (all.length ? Math.max(...all) : 0) + 1;
    }
    return { validity, next, exists };
  }

  /** The UIDs of emails newer than `uid`, oldest first. */
  async uidsAfter(uid: number): Promise<number[]> {
    const lines = await this.cmd(`UID SEARCH UID ${uid + 1}:*`);
    const ids: number[] = [];
    for (const u of lines) {
      const m = u.text.match(/^\* SEARCH\b(.*)$/i);
      if (m) for (const x of m[1].trim().split(/\s+/)) if (/^\d+$/.test(x) && Number(x) > uid) ids.push(Number(x));
    }
    return [...new Set(ids)].sort((a, b) => a - b);    // "n:*" also returns the newest email even if it's older than n
  }

  /** The sizes of these emails, by UID. */
  async sizes(uids: number[]): Promise<Map<number, number>> {
    const out = new Map<number, number>();
    if (!uids.length) return out;
    for (const u of await this.cmd(`UID FETCH ${uids.join(",")} (RFC822.SIZE)`)) {
      const id = u.text.match(/\bUID (\d+)/i), size = u.text.match(/RFC822\.SIZE (\d+)/i);
      if (id && size) out.set(Number(id[1]), Number(size[1]));
    }
    return out;
  }

  /** One whole email (headers and body), without marking it read. */
  async fetch(uid: number): Promise<Uint8Array | null> {
    for (const u of await this.cmd(`UID FETCH ${uid} (BODY.PEEK[])`)) {
      const id = u.text.match(/\bUID (\d+)/i);
      if (u.literals.length && (!id || Number(id[1]) === uid)) return u.literals[0];
    }
    return null;
  }

  async logout() {
    try { await this.cmd("LOGOUT"); } catch { /* closing anyway */ }
    try { this.conn.close(); } catch { /* already closed */ }
  }
}
