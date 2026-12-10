// A small SMTP client (RFC 5321) for sending one email from a firm's own mailbox over port 465 (TLS from the start;
// our server functions can't use 25 or 587), and the email itself (MIME: plain text and HTML, threading headers).
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { type Conn, LineReader } from "./imap.ts";

export class SmtpError extends Error {
  constructor(message: string, readonly code = 0) { super(message); }
  get auth() { return this.code === 535 || this.code === 534 || this.code === 530; }
}

const enc = new TextEncoder();

async function reply(r: LineReader): Promise<{ code: number; text: string }> {
  let text = "";
  for (;;) {
    const l = await r.line();
    const m = l.match(/^(\d{3})([ -])(.*)$/);
    if (!m) throw new SmtpError(`The mail server said something odd (${l.slice(0, 80)}).`);
    text += (text ? " " : "") + m[3];
    if (m[2] === " ") return { code: Number(m[1]), text };
  }
}

async function step(conn: Conn, r: LineReader, line: string | null, want: number[]) {
  if (line !== null) await conn.write(enc.encode(line + "\r\n"));
  const res = await reply(r);
  if (!want.includes(res.code)) throw new SmtpError(`${res.code} ${res.text}`.slice(0, 200), res.code);
  return res;
}

const angle = (a: string) => {
  if (!/^[^\s<>@]+@[^\s<>@]+$/.test(a)) throw new SmtpError("That email address looks wrong.");
  return `<${a}>`;
};

/** Logs in only (to check the password when a firm connects its mailbox). */
export async function smtpLogin(conn: Conn, user: string, password: string) {
  const r = new LineReader(conn, 1_000_000);
  try {
    await step(conn, r, null, [220]);
    await step(conn, r, "EHLO taxidesk", [250]);
    await step(conn, r, "AUTH PLAIN " + encodeBase64(enc.encode(`\0${user}\0${password}`)), [235]);
    await step(conn, r, "QUIT", [221]).catch(() => {});
  } finally { try { conn.close(); } catch { /* closed */ } }
}

/** Sends one email (already built with mime()) and closes the connection. */
export async function smtpSend(conn: Conn, o: { user: string; password: string; from: string; to: string; data: string }) {
  const r = new LineReader(conn, 1_000_000);
  try {
    await step(conn, r, null, [220]);
    await step(conn, r, "EHLO taxidesk", [250]);
    await step(conn, r, "AUTH PLAIN " + encodeBase64(enc.encode(`\0${o.user}\0${o.password}`)), [235]);
    await step(conn, r, `MAIL FROM:${angle(o.from)}`, [250]);
    await step(conn, r, `RCPT TO:${angle(o.to)}`, [250, 251]);
    await step(conn, r, "DATA", [354]);
    const body = o.data.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");    // a line starting with "." is doubled
    await step(conn, r, body + (body.endsWith("\r\n") ? "" : "\r\n") + ".", [250]);
    await step(conn, r, "QUIT", [221]).catch(() => {});
  } finally { try { conn.close(); } catch { /* closed */ } }
}

// ---------- the email itself ----------
const b64 = (s: string) => encodeBase64(enc.encode(s)).replace(/.{1,76}/g, "$&\r\n");
/** A header word: as it is when plain ASCII, else RFC 2047 encoded (names and subjects with £, accents, emoji). */
export function word(s: string): string {
  const clean = s.replace(/[\r\n]+/g, " ").trim();
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${encodeBase64(enc.encode(clean))}?=`;
}
const phrase = (name: string) => {
  const w = word(name);
  return w.startsWith("=?") ? w : `"${w.replace(/["\\]/g, "")}"`;
};

export interface Mime {
  fromName: string; from: string; to: string; subject: string; text: string; html: string;
  replyTo?: string; inReplyTo?: string; date?: Date; id?: string;
}

/** The whole email as text, ready for smtpSend. */
export function mime(m: Mime): { data: string; messageId: string } {
  const domain = m.from.split("@")[1] ?? "taxidesk";
  const messageId = m.id ?? `<${crypto.randomUUID()}@${domain}>`;
  const boundary = `td-${crypto.randomUUID()}`;
  const thread = m.inReplyTo && /^<[^<>\s]+>$/.test(m.inReplyTo) ? m.inReplyTo : "";
  const headers = [
    `From: ${phrase(m.fromName)} <${m.from}>`,
    `To: <${m.to}>`,
    ...(m.replyTo && m.replyTo !== m.from ? [`Reply-To: <${m.replyTo}>`] : []),
    `Subject: ${word(m.subject)}`,
    `Date: ${(m.date ?? new Date()).toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: ${messageId}`,
    ...(thread ? [`In-Reply-To: ${thread}`, `References: ${thread}`] : []),
    "Auto-Submitted: auto-replied",
    "X-Auto-Response-Suppress: All",
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type: string, body: string) =>
    `--${boundary}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(body)}`;
  const data = `${headers.join("\r\n")}\r\n\r\n${part("text/plain", m.text)}${part("text/html", m.html)}--${boundary}--\r\n`;
  return { data, messageId };
}
