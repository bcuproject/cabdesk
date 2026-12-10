// deno test -A supabase/functions/_shared/mailbox_test.ts
// The inbox reader and sender against pretend mail servers (no network): logging in, finding new emails, reading
// them without marking them read, sending a threaded reply, and what happens when a password is refused.
import { assert, assertEquals, assertRejects, assertStringIncludes } from "jsr:@std/assert@1";
import PostalMime from "npm:postal-mime@2";
import { Imap, ImapError, quote, type Conn } from "./imap.ts";
import { mime, SmtpError, smtpSend } from "./smtp.ts";
import { checkMailbox, serversFor } from "./mailbox.ts";

const enc = new TextEncoder(), dec = new TextDecoder();

/** A pretend server: each line we write goes to `answer`, whose reply is queued for us to read. */
class Fake implements Conn {
  out: Uint8Array[] = [];
  seen: string[] = [];
  closed = false;
  private pending = "";
  private wake: (() => void) | null = null;
  constructor(greeting: string, private answer: (line: string) => string | Uint8Array) { this.push(greeting); }
  push(s: string | Uint8Array) { this.out.push(typeof s === "string" ? enc.encode(s) : s); this.wake?.(); }
  async read(p: Uint8Array) {
    while (!this.out.length) { if (this.closed) return null; await new Promise<void>((r) => this.wake = r); }
    const b = this.out[0], n = Math.min(p.length, b.length);
    p.set(b.subarray(0, n));
    if (n < b.length) this.out[0] = b.subarray(n); else this.out.shift();
    return n;
  }
  write(p: Uint8Array) {
    this.pending += dec.decode(p);
    let i;
    while ((i = this.pending.indexOf("\r\n")) >= 0) {
      const line = this.pending.slice(0, i); this.pending = this.pending.slice(i + 2);
      this.seen.push(line);
      const r = this.answer(line);
      if (r !== "") this.push(r);
    }
    return Promise.resolve(p.length);
  }
  close() { this.closed = true; this.wake?.(); }
}

const EMAIL = (n: number) => [
  "From: Jo Bloggs <jo@hotel.example>", "To: bookings@acme.example", `Subject: Cab please ${n}`, `Message-ID: <m${n}@hotel.example>`,
  "Content-Type: text/plain; charset=utf-8", "", `Hi, a cab from the Savoy to Heathrow T5 tomorrow at 9am please. (${n})`, "",
].join("\r\n");

/** A pretend IMAP inbox: emails by UID, the password it accepts. */
function imapServer(box: { validity: number; uids: number[]; password: string; refuse?: string }) {
  return new Fake("* OK IMAP ready\r\n", (l) => {
    const [tag, cmd, ...rest] = l.split(" ");
    const arg = rest.join(" ");
    if (cmd === "LOGIN") {
      if (box.refuse) return `${tag} NO ${box.refuse}\r\n`;
      return arg.endsWith(`"${box.password}"`) ? `${tag} OK logged in\r\n` : `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`;
    }
    if (cmd === "EXAMINE") return `* ${box.uids.length} EXISTS\r\n* OK [UIDVALIDITY ${box.validity}] ok\r\n* OK [UIDNEXT ${Math.max(0, ...box.uids) + 1}] ok\r\n${tag} OK [READ-ONLY] done\r\n`;
    if (cmd === "UID" && rest[0] === "SEARCH") {
      const from = Number(rest[2].split(":")[0]);
      const hits = box.uids.filter((u) => u >= from);
      if (!hits.length && box.uids.length) hits.push(Math.max(...box.uids));     // what real servers do with "n:*"
      return `* SEARCH ${hits.join(" ")}\r\n${tag} OK done\r\n`;
    }
    if (cmd === "UID" && rest[0] === "FETCH" && rest[2] === "(RFC822.SIZE)")
      return rest[1].split(",").map((u, i) => `* ${i + 1} FETCH (UID ${u} RFC822.SIZE ${EMAIL(Number(u)).length})\r\n`).join("") + `${tag} OK done\r\n`;
    if (cmd === "UID" && rest[0] === "FETCH") {
      const body = EMAIL(Number(rest[1]));
      return `* 1 FETCH (UID ${rest[1]} BODY[] {${enc.encode(body).length}}\r\n${body})\r\n${tag} OK done\r\n`;
    }
    if (cmd === "LOGOUT") return `* BYE\r\n${tag} OK bye\r\n`;
    return `${tag} BAD what\r\n`;
  });
}

Deno.test("IMAP: logs in, opens the inbox and finds only emails newer than the last one read", async () => {
  const s = imapServer({ validity: 7, uids: [3, 4, 9], password: "abcdefghijklmnop" });
  const imap = new Imap(s);
  await imap.greeting();
  await imap.login("bookings@acme.example", "abcdefghijklmnop");
  assertEquals(await imap.openInbox(), { validity: 7, next: 10, exists: 3 });
  assertEquals(await imap.uidsAfter(3), [4, 9]);
  assertEquals(await imap.uidsAfter(9), []);             // the server says 9 again for "10:*": not new
  const raw = await imap.fetch(4);
  assertStringIncludes(dec.decode(raw!), "Cab please 4");
  assert(s.seen.some((l) => l.includes("EXAMINE INBOX")), "read-only open");
  assert(s.seen.some((l) => l.includes("BODY.PEEK[]")), "doesn't mark emails read");
  await imap.logout();
});

Deno.test("IMAP: a refused password is told apart from 'try again later'", async () => {
  const bad = new Imap(imapServer({ validity: 1, uids: [], password: "right" }));
  await bad.greeting();
  const e = await assertRejects(() => bad.login("a@b.cc", "wrong"), ImapError);
  assert(e.auth);
  const busy = new Imap(imapServer({ validity: 1, uids: [], password: "right", refuse: "[UNAVAILABLE] Try later" }));
  await busy.greeting();
  const e2 = await assertRejects(() => busy.login("a@b.cc", "right"), ImapError);
  assert(!e2.auth);
});

Deno.test("IMAP: passwords are quoted safely", () => {
  assertEquals(quote('a"b\\c'), '"a\\"b\\\\c"');
  let threw = false; try { quote("a\r\nb"); } catch { threw = true; }
  assert(threw);
});

/** A pretend SMTP server. */
function smtpServer(password: string) {
  let inData = false;
  const s: Fake & { data?: string } = new Fake("220 ready\r\n", (l) => {
    if (inData) { if (l === ".") { inData = false; return "250 queued\r\n"; } s.data = (s.data ?? "") + l + "\n"; return ""; }
    if (l.startsWith("EHLO")) return "250-hello\r\n250 AUTH PLAIN\r\n";
    if (l.startsWith("AUTH PLAIN ")) return atob(l.slice(11)).split("\0")[2] === password ? "235 ok\r\n" : "535 5.7.8 bad password\r\n";
    if (l.startsWith("MAIL FROM") || l.startsWith("RCPT TO")) return "250 ok\r\n";
    if (l === "DATA") { inData = true; return "354 go\r\n"; }
    if (l === "QUIT") return "221 bye\r\n";
    return "500 what\r\n";
  });
  return s;
}

Deno.test("SMTP: sends a threaded reply from the firm's own address, which reads back correctly", async () => {
  const { data, messageId } = mime({ fromName: "Acme Cabs", from: "bookings@acme.example", to: "jo@hotel.example",
    subject: "Re: Cab please – £45", text: "Hi Jo,\n.\nYou're booked ✅", html: "<p>Hi Jo</p>", inReplyTo: "<m4@hotel.example>" });
  const s = smtpServer("pw");
  await smtpSend(s, { user: "bookings@acme.example", password: "pw", from: "bookings@acme.example", to: "jo@hotel.example", data });
  assert(s.seen.includes("MAIL FROM:<bookings@acme.example>"));
  assert(s.seen.includes("RCPT TO:<jo@hotel.example>"));
  const back = await PostalMime.parse(s.data!.replace(/^\.\./gm, "."));
  assertEquals(back.subject, "Re: Cab please – £45");
  assertEquals(back.from, { address: "bookings@acme.example", name: "Acme Cabs" });
  assertEquals(back.inReplyTo, "<m4@hotel.example>");
  assertEquals(back.messageId, messageId);
  assertEquals(back.text?.trim(), "Hi Jo,\n.\nYou're booked ✅");
  assert(back.headers.some((h) => h.key === "auto-submitted" && h.value === "auto-replied"), "marked automatic (stops reply loops)");
});

Deno.test("SMTP: a refused password says so", async () => {
  const e = await assertRejects(() => smtpSend(smtpServer("right"), { user: "u", password: "wrong", from: "a@b.cc", to: "c@d.ee", data: "x" }), SmtpError);
  assert(e.auth);
});

Deno.test("servers are worked out from the address", () => {
  assertEquals(serversFor("bookings@gmail.com", []).imap, "imap.gmail.com");
  assertEquals(serversFor("office@abbeycars.co.uk", ["aspmx.l.google.com"]).smtp, "smtp.gmail.com");
  assertEquals(serversFor("office@abbeycars.co.uk", ["abbeycars-co-uk.mail.protection.outlook.com"]).imap, null);
  assertEquals(serversFor("me@icloud.com", []).smtp, null);
  assertEquals(serversFor("me@yahoo.co.uk", []).imap, "imap.mail.yahoo.com");
  assertEquals(serversFor("office@smallcabs.co.uk", ["mx.smallhost.net"]).imap, "mail.smallcabs.co.uk");
});

// ---------- the 1-minute check, with a pretend database ----------
function fakeDb(acct: Record<string, unknown> | null) {
  const calls: { rpc: [string, any][]; logs: any[]; updates: any[] } = { rpc: [], logs: [], updates: [] };
  const q = (table: string) => {
    let op = "select", row: any = null;
    const b: any = {
      select: () => b, eq: () => b, is: () => b, gte: () => b, order: () => b, limit: () => b, in: () => b,
      insert: (r: any) => { op = "insert"; row = r; return b; },
      update: (r: any) => { op = "update"; row = r; calls.updates.push({ table, ...r }); return b; },
      single: () => b, maybeSingle: () => b,
      then: (ok: any) => {
        if (table === "companies") return ok({ data: { id: "c1", name: "Acme Cabs", slug: "acme", settings: { read_emails: false } } });
        if (table === "email_log" && op === "insert") {
          if (calls.logs.some((l) => l.resend_id === row.resend_id)) return ok({ data: null, error: { code: "23505" } });
          calls.logs.push(row); return ok({ data: { id: calls.logs.length }, error: null });
        }
        return ok({ data: null, error: null, count: 0 });
      },
    };
    return b;
  };
  return { calls, db: { from: q, rpc: (n: string, a: any) => { calls.rpc.push([n, a]); return Promise.resolve({ data: n === "mail_account_of" && acct ? [acct] : null }); } } as any };
}
const ACCT = { email: "bookings@acme.example", username: "bookings@acme.example", imap_host: "imap.acme.example", smtp_host: null, password: "pw", uid_validity: 7, last_uid: 3 };

Deno.test("the check reads each new email once, in order, and remembers where it got to", async () => {
  const { db, calls } = fakeDb(ACCT);
  const r = await checkMailbox(db, "c1", () => Promise.resolve(imapServer({ validity: 7, uids: [2, 3, 4, 5], password: "pw" })));
  assertEquals(r, { read: 2 });
  assertEquals(calls.logs.map((l) => [l.resend_id, l.subject, l.address]), [["imap:7:4", "Cab please 4", "jo@hotel.example"], ["imap:7:5", "Cab please 5", "jo@hotel.example"]]);
  assertEquals(calls.rpc.filter(([n]) => n === "mail_account_seen").map(([, a]) => a.p_last_uid), [4, 5]);
  assert(calls.updates.some((u) => u.outcome === "skipped" && /Reading booking emails is off/.test(u.note)), "goes through the same reader as forwarded emails");
});

Deno.test("a new or rebuilt inbox starts from now instead of reading old mail", async () => {
  const { db, calls } = fakeDb({ ...ACCT, uid_validity: null, last_uid: 0 });
  const r = await checkMailbox(db, "c1", () => Promise.resolve(imapServer({ validity: 7, uids: [1, 2, 3], password: "pw" })));
  assertEquals(r, { read: 0 });
  assertEquals(calls.logs.length, 0);
  assertEquals(calls.rpc.find(([n]) => n === "mail_account_seen")![1], { p_company: "c1", p_uid_validity: 7, p_last_uid: 3 });
});

Deno.test("a refused password stops the mailbox (Connect again); a busy server doesn't", async () => {
  const a = fakeDb(ACCT);
  await checkMailbox(a.db, "c1", () => Promise.resolve(imapServer({ validity: 7, uids: [4], password: "changed" })));
  assert(a.calls.rpc.some(([n]) => n === "mail_account_failed"));
  const b = fakeDb(ACCT);
  await checkMailbox(b.db, "c1", () => Promise.resolve(imapServer({ validity: 7, uids: [4], password: "pw", refuse: "[UNAVAILABLE] busy" })));
  assert(!b.calls.rpc.some(([n]) => n === "mail_account_failed"));
});
