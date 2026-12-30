// Private messages between a passenger and a driver (106), and the small keyboard they're typed on. Both pages are real, with one stand-in server between them,
// and the people are made up. Needs Node 22 and Playwright:
//   node supabase/tests/private_messages.mjs        (SHOTS=folder saves pictures)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const WEB = new URL("../../web/", import.meta.url).pathname, SHOTS = process.env.SHOTS, TYPE = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
const http = createServer((q, r) => { const f = join(WEB, new URL(q.url, "http://x").pathname); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPE[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f)); });
await new Promise((ok) => http.listen(0, ok));
const SITE = `http://localhost:${http.address().port}`, HEAD = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, ID = "11111111-2222-4333-8444-555555555555", wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, what, ms = 12000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await f()) return; assert.fail(`never happened: ${what}`); };
const browser = await chromium.launch();

const quietWav = (secs) => { const n = 8000 * secs, b = Buffer.alloc(44 + n * 2); b.write("RIFF"); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); return b.toString("base64"); };
const cust = (n) => `0c0c0c0c-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`, person = (n, name) => ({ id: cust(n), name, phone: "0770090071" + n % 10, email: null, pickup: null, note: "Two dogs", added: true, device: String(n % 10).repeat(32) });
const conversation = () => ({ name: null, msgs: [], read: { driver: 0, rider: 0 }, blocked: false, device: null, sent: [], aboard: false });
const view = (w, me) => { w.read[me] = w.msgs.at(-1)?.id ?? 0; return { name: w.name, blocked: w.blocked, seen: w.read[me === "driver" ? "rider" : "driver"], msgs: w.msgs.map((m) => ({ id: m.id, text: m.text, at: m.at, mine: m.by === me, ...(m.voice != null && { voice: m.voice }), ...(m.auto && { auto: true }), ...(me === "driver" && m.wants && { wants: m.wants, fit: m.fit }) })) }; };
const add = (w, by, text) => w.msgs.push({ id: w.msgs.length + 1, by, text, at: new Date().toISOString() }), unread = (w, by, me) => w.msgs.filter((m) => m.by === by && m.id > w.read[me]).length;

async function open(url, server, { width, height, touch = true }) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: "block", deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.route((u) => u.hostname !== "localhost", (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ headers: HEAD }); if (!/\/(driver|taxicode)$/.test(new URL(r.request().url()).pathname)) return r.abort();
    const a = server(r.request().postDataJSON() ?? {}); return r.fulfill({ headers: HEAD, status: a?.error ? 400 : 200, json: a ?? { ok: true } });
  });
  const page = await ctx.newPage(), errors = []; page.setDefaultTimeout(10000); page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  // Answering jobs by voice is on, as its hints once wiped the voice notes' buttons.
  await page.addInitScript(() => { Element.prototype.requestFullscreen = async () => {}; localStorage.setItem("cabdesk.callVoice", "1"); globalThis.webkitSpeechRecognition = class { start() {} abort() {} }; }); await page.goto(url);
  const seen = async (q) => { const b = await page.locator(q).boundingBox(), k = await page.locator("#smallkeys").boundingBox().catch(() => null), end = k ? k.y : height; assert(b && b.y >= 0 && b.y + b.height <= end + 1, `${q} is covered: ${JSON.stringify(b)}, keys from ${end}`); };
  const type = async (text) => { for (const c of text) await page.locator(`#smallkeys [data-k="${c === " " ? "space" : c.toLowerCase()}"]`).tap(); };
  return { page, seen, type, shot: (n) => SHOTS && page.screenshot({ path: join(SHOTS, `${n}.png`) }), done: async () => { await ctx.close(); assert.deepEqual(errors, [], "no errors on the page"); } };
}
// all at once, as pasting does. The small keyboard makes the box it types in read-only, which Playwright's own fill() won't touch
const put = (page, q, text) => page.locator(q).evaluate((e, t) => { e.focus(); e.value = t; e.dispatchEvent(new Event("input", { bubbles: true })); }, text);
const passenger = (w, size = { width: 390, height: 780 }) => open(`${SITE}/cab.html#ABCD2345`, (b) => ({
  cab_view: () => ({ driver: { name: "John T.", cab: "Black LEVC TX", badge: "All London", years: 12, langs: [], checked: true, photo: null, about: "" }, plate: "TE57 CAB", words: [], rating: null, me: null, my_rating: null, bookings: [], talk: null, can_talk: true }),
  cab_chat: () => view(w, "rider"), cab_chat_news: () => ({ news: b.details.drivers[0].d === w.device && unread(w, "driver", "rider") ? { ABCD2345: unread(w, "driver", "rider") } : {} }),
  cab_chat_write: () => { if (w.blocked) return { error: "This driver isn't taking messages at the moment." }; w.device = b.device; w.name ??= b.details.name; w.sent.push(b.details); add(w, "rider", b.details.text); return view(w, "rider"); },
}[b.action]?.()), size);
const driver = (w, size) => {
  const home = () => ({ name: "John Test", company: "Test Cabs", status: "available", busy: false, jobs: w.aboard ? [{ id: "0a0a0a0a-0000-4000-8000-000000000001", ref: "A1", status: "allocated", pickup_at: new Date().toISOString(), pickup: "Bank", dropoff: "Soho", vias: [], pax: 1, bags: 0, on_way_at: new Date().toISOString(), arrived_at: new Date().toISOString(), pob_at: new Date().toISOString(), cab: 1, cabs: 1 }] : [], offers: [], bids: [], boss: null, sos: [], away: [], rota: [], hours: [], remind_mins: [], callacab: { on: false }, walkie: { on: false }, dispatch: { on: false }, lines: { on: false } });
  const every = () => ({ taxicode: { code: "AAAA", name: "John Test", asks: [], joins: [], chats: unread(w, "rider", "driver") && !w.blocked ? 1 : 0 }, firms: [{ company_id: "0a0a0a0a-0000-4000-8000-000000000009", firm: "Test Cabs", home: home() }] });
  const tools = { sticker: "ABCD2345", sticker_url: "https://example.com/cab.html#ABCD2345", remind_mins: [60], doc_alerts: true, docs: {}, cab: { name: "John Test" }, langs: [], own: [], fans: [], ratings: { stars: null, count: 0, recent: [] }, log: { year: 2026, fares_pence: 0, tips_pence: 0, costs_pence: 0, miles: 0, jobs: 0, days: 0 }, invite: null, profile: {}, going: null, mates: [], cover_auto: true, receipts: [], invoices: [], accounts: [], customers: w.customers ?? [] };
  return open(`${SITE}/driver-app.html?look=new#t=${"a".repeat(64)}`, (b) => ({ home: every, status: every, tools: () => ({ tools: { ...tools, customers: w.customers ?? [] } }), customer_save: () => { const c = { id: cust(9), added: true, device: "9".repeat(32), ...b.customer }; w.customers = [...w.customers, c]; return { id: c.id, tools: { ...tools, customers: w.customers } }; },
    customer_remove: () => { w.customers = w.customers.filter((c) => c.id !== b.id); return { ok: true, tools: { ...tools, customers: w.customers } }; },
    chats_get: () => ({ chats: w.msgs.length && !w.hidden ? [{ id: ID, name: w.name, blocked: w.blocked, at: w.msgs.at(-1).at, text: w.msgs.at(-1).text, mine: w.msgs.at(-1).by === "driver", unread: unread(w, "rider", "driver"), customer: w.customer ?? b.known?.find((k) => k.device === w.device)?.id ?? null }] : [] }),
    chat_open: () => ({ chat: { id: ID, ...view(w, "driver") } }), chat_say: () => { add(w, "driver", b.text); return { chat: { id: ID, ...view(w, "driver") }, ...(w.late && { undelivered: "Not delivered. WhatsApp only lets you answer within a day of their last message." }) }; },
    chat_voice: () => { w.fetched = b.message; return { voice: { mime: "audio/wav", secs: 30, audio: quietWav(w.long ? 30 : 1) } }; },
    chat_set: () => { if (b.to === "customer") w.customer = b.customer; else if (b.to === "hide") { w.hidden = true; w.read.driver = w.msgs.length; } else if (b.to === "delete") w.msgs = []; else w.blocked = b.to === "block"; return { ok: true }; },
  }[b.action]?.()), size);
};
const toPrivate = async (page, width) => { if (width < 700) await page.locator(`[data-t="offers"]`).click(); await page.locator(width < 700 ? '[data-jobsub="people"]' : '[data-pi="people"]').click(); };

let failed = 0;
const check = async (name, f) => { try { await f(); console.log(`ok  ${name}`); } catch (e) { failed++; console.error(`FAILED  ${name}\n${e.stack}`); } };
await Promise.all([
  check("the passenger writes on the small keyboard, and sees the answer", async () => {
    const w = conversation(), d = await passenger(w), { page } = d;
    await page.locator("#gomsg", { hasText: "Message John" }).tap(); await page.getByText("The answer comes here").waitFor(); await page.locator("#chat .cbn input").tap();
    await page.locator("#smallkeys").waitFor(); assert.equal(await page.locator("#chat .cbn input").getAttribute("inputmode"), "none", "the phone's own keyboard stays away");
    await d.type("Pat"); assert.equal(await page.locator("#chat .cbn input").inputValue(), "Pat");
    await page.locator("#chat textarea").tap(); await d.type("John can you pick me up next Friday"); assert.equal(await page.locator("#chat textarea").inputValue(), "John can you pick me up next friday");
    const keys = await page.locator("#smallkeys").boundingBox(); assert(keys.height < 240, `the keyboard is ${keys.height} high`); for (const q of ["#chat textarea", "#chat .cbs", "#chat .cbm", "#chat .cbh"]) await d.seen(q); await d.shot("passenger-typing");
    await page.locator('#smallkeys [data-k="signs"]').tap(); await page.locator('#smallkeys [data-k="?"]').tap(); await page.locator('#smallkeys [data-k="del"]').tap(); await d.type("?"); await page.locator('#smallkeys [data-k="enter"]').tap();
    await page.locator(".cb1.me", { hasText: "next friday?" }).waitFor(); assert.deepEqual(w.sent, [{ name: "Pat", text: "John can you pick me up next friday?" }]); assert.equal(await page.locator("#chat textarea").inputValue(), "");
    w.read.driver = 1; add(w, "driver", "Yes, what time? <b>John</b>"); await page.locator(".cb1:not(.me)", { hasText: "<b>John</b>" }).waitFor(); await page.getByText("· Read").waitFor(); await d.shot("passenger-answered");
    await page.locator("#chat .cbx").tap(); await page.locator("#smallkeys").waitFor({ state: "detached" }); assert(await page.locator("#chat").isHidden());
    add(w, "driver", "Friday is fine"); await page.reload(); await page.locator("#gomsg", { hasText: "John has answered you" }).waitFor(); await d.shot("passenger-page");
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.cab_chats)))[0].name, "John"); await d.done();
  }),
  check("a clear time: the driver is warned, and the passenger has the automatic reply", async () => {
    const at = "2027-01-08T17:00:00Z", w = conversation(); w.name = "Pat"; add(w, "rider", "John, can you pick me up next Friday at 5pm?"); Object.assign(w.msgs[0], { wants: at, fit: { at, free: false, why: "job", job_at: "2027-01-08T16:30:00Z" } });
    add(w, "driver", "Automatic reply: sorry, John isn't available on Friday 8 January at 17:00. You can ask about another time, or wait for John to answer."); w.msgs[1].auto = true;
    add(w, "rider", "What about Saturday at 9am, can you pick me up then?"); Object.assign(w.msgs[2], { wants: "2027-01-09T09:00:00Z", fit: { at: "2027-01-09T09:00:00Z", free: true } });
    const d = await driver(w, { width: 1280, height: 800 }); await toPrivate(d.page, 1280); await d.page.locator(".pname").click(); await d.page.locator(".fit.bad", { hasText: "Fri 8 Jan, 17:00: you have a job at 16:30" }).waitFor(); await d.page.locator(".fit.ok", { hasText: "09:00: you're free then" }).waitFor();
    await d.page.getByText("Automatic · ").waitFor(); await d.shot("driver-diary-warning"); await d.done();
    const r = await passenger(w); await r.page.locator("#gomsg").tap(); await r.page.locator(".cb1:not(.me)", { hasText: "isn't available" }).waitFor(); await r.page.getByText("Automatic · ").waitFor(); assert.equal(await r.page.locator(".fit").count(), 0, "never what's in the way"); await r.shot("passenger-auto-reply"); await r.done();
  }),
  check("no name, no message; and what was typed stays when it's refused", async () => {
    const w = conversation(), d = await passenger(w, { width: 360, height: 640 }), { page } = d;
    await page.goto(`${SITE}/cab.html?msg#ABCD2345`); await put(page, "#chat textarea", "Hello"); await page.locator("#chat .cbs").tap(); await page.getByText("Type your name").waitFor(); assert.equal(w.sent.length, 0);
    await put(page, "#chat .cbn input", "Pat"); w.blocked = true; await page.locator("#chat .cbs").tap(); await page.getByText("isn't taking messages").waitFor(); assert.equal(await page.locator("#chat textarea").inputValue(), "Hello"); await d.seen("#chat textarea"); await d.done();
  }),
  check("⌨ goes back to the phone's own keyboard, and it's remembered", async () => {
    const w = conversation(), d = await passenger(w), { page } = d;
    await page.locator("#gomsg").tap(); await page.locator("#chat textarea").tap(); await page.locator('#smallkeys [data-k="own"]').tap(); await page.locator("#smallkeys").waitFor({ state: "detached" });
    assert.equal(await page.locator("#chat textarea").getAttribute("inputmode"), null); assert.equal(await page.evaluate(() => document.activeElement.tagName), "TEXTAREA");
    await page.reload(); await page.locator("#gomsg").tap(); await page.locator("#chat textarea").tap(); await wait(300); assert.equal(await page.locator("#smallkeys").count(), 0);
    await page.locator("#chat .cbk").tap(); await page.locator("#smallkeys").waitFor(); await d.done();
  }),
  ...[[1280, 800], [800, 1280], [1000, 560], [390, 780]].map(([width, height]) => check(`the driver at ${width} x ${height}: told, reads it, answers, and the map stays`, async () => {
    const w = conversation(); w.name = "Pat"; const d = await driver(w, { width, height }), { page } = d;
    await page.locator('[data-t="offers"]').waitFor(); await toPrivate(page, width); await page.getByText("Nobody yet").waitFor();
    add(w, "rider", "John, can you pick me up next Friday?"); await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.getByText("You have a new private message").waitFor({ timeout: 30000 }); await page.locator(".pname.new", { hasText: "Pat" }).waitFor(); assert.equal(await page.locator("#main").getByText("next Friday").count(), 0, "names only"); assert.equal(await page.locator("#no").textContent(), "1"); await d.shot(`driver-box-${width}`);
    await page.locator(".pname").click(); await page.locator(".cb1", { hasText: "next Friday" }).waitFor(); await page.locator(".cbq button", { hasText: "What time?" }).click().catch(() => {}); assert.equal(w.msgs.length, 1, "nothing goes until Send");
    await put(page, "#chat textarea", ""); await page.locator("#chat textarea").tap(); await d.type("Yes 9am"); assert.equal(await page.locator("#chat textarea").inputValue(), "Yes 9am"); for (const q of ["#chat textarea", "#chat .cbs", "#chat .cbm", "#chat .cbh"]) await d.seen(q); await d.shot(`driver-typing-${width}`);
    if (width >= 700) { const c = await page.locator("#chat").boundingBox(), m = await page.locator("#mapbox").boundingBox(); assert(c.x + c.width <= m.x + 2, "the map isn't covered"); }
    await page.locator("#chat .cbs").tap(); await page.locator(".cb1.me", { hasText: "Yes 9am" }).waitFor(); assert.equal(w.msgs[1].text, "Yes 9am");
    await page.locator("#chat [data-more]").tap(); await page.locator('dialog [value="block"]').tap(); await page.locator(".pname", { hasText: "Blocked" }).waitFor(); assert(await page.locator("#no").isHidden()); await d.done();
  })),
  ...[[1280, 800], [390, 780]].map(([width, height]) => check(`a voice note from WhatsApp at ${width} x ${height}: plays, stops, and an answer that's too late says so`, async () => {
    const w = conversation(); w.name = "Pat"; w.long = true; add(w, "rider", "🎤 Voice note (0:30)"); w.msgs[0].voice = 30; const d = await driver(w, { width, height }), { page } = d;
    await page.locator('[data-t="offers"]').waitFor(); await toPrivate(page, width); await page.locator(".pname", { hasText: "Pat" }).click(); const play = page.locator(".cbv");
    await play.filter({ hasText: "▶ Voice note (0:30)" }).waitFor(); assert.equal(w.fetched, undefined, "fetched only when it's played"); await wait(1000); assert.equal(await play.textContent(), "▶ Voice note (0:30)", "the button keeps its words"); await d.shot(`driver-voice-${width}`);
    await play.tap(); await play.filter({ hasText: "Stop" }).waitFor(); assert.equal(w.fetched, 1); await wait(1500); assert.equal(await play.textContent(), "⏹ Stop", "still playing"); await play.tap(); await play.filter({ hasText: "▶" }).waitFor();
    w.long = false; await play.tap(); await play.filter({ hasText: "Stop" }).waitFor(); await play.filter({ hasText: "▶" }).waitFor({ timeout: 6000 });
    await put(page, "#chat textarea", "Yes"); await page.locator("#chat .cbs").tap(); await page.locator(".cb1.me", { hasText: "Yes" }).waitFor(); assert.equal(await page.locator(".cbw").textContent(), "");
    w.late = true; await put(page, "#chat textarea", "Friday"); await page.locator("#chat .cbs").tap(); await page.getByText("within a day of their last message").waitFor(); await d.done();
  })),
  ...[[1280, 800], [1000, 560], [390, 780]].map(([width, height]) => check(`the list at ${width} x ${height}: each name once, new at the top, Add and Remove stay in sight`, async () => {
    const w = conversation(); w.name = "M Jones"; w.device = "3".repeat(32); add(w, "rider", "Can you do Friday?");
    w.customers = ["Ann Able", "Bob Bold", "Mary Jones", "Zed Zephyr", "Carl Cook", "Dee Dean", "Ed East", "Fay Fan", "Gus Grey", "Hal Hope", "Ivy Ince", "Jo Fox", "Kit King", "Lou Lane"].map((n, i) => person(i + 1, n)); w.customers.forEach((c, i) => { if (i > 8) c.device = null; });
    const d = await driver(w, { width, height }), { page } = d, all = page.locator(".pname"), names = () => page.locator(".pname b").allTextContents(); await page.locator('[data-t="offers"]').waitFor(); await toPrivate(page, width); await page.locator(".pname.new", { hasText: "Mary Jones" }).waitFor();
    assert.deepEqual((await names()).slice(0, 4), ["Mary Jones", "Ann Able", "Bob Bold", "Carl Cook"]); assert.equal(await all.count(), 14, "she's there once"); assert.equal(await page.getByText("Two dogs").count(), 0);
    const inSight = async (q) => { let r; await until(async () => (r = await page.locator(q).boundingBox().catch(() => null)), `${q} is there`); const tabs = width < 700 ? (await page.locator("#tabs").boundingBox()).y : height; assert(r.y >= 0 && r.y + r.height <= tabs + 1, `${q} is out of sight: ${JSON.stringify(r)}, ends at ${tabs}`); assert(r.height <= 48, "small"); };
    await inSight("[data-cunew]"); await inSight("[data-taking]"); await d.shot(`names-${width}`); await all.last().scrollIntoViewIfNeeded(); await inSight("[data-cunew]"); await all.last().click(); await page.locator("#chat").getByText("No messages yet").waitFor(); assert.match(await page.locator("#chat").textContent(), /Zed Zephyr.*WhatsApp Zed.*Call Zed/s); await d.shot(`nothing-yet-${width}`); await page.locator("#chat .cbx").click();
    await all.first().click(); await page.locator(".cb1", { hasText: "Friday" }).waitFor(); assert.equal(await page.locator("#chat .cbh b").textContent(), "Mary Jones"); await page.locator("#chat [data-more]").click(); await page.locator('dialog [value="details"]').click(); await page.getByText("Add a booking for Mary").waitFor(); await page.locator('dialog [value="close"]').click(); await page.locator("#chat .cbx").click();
    await page.locator("[data-taking]").click(); await page.getByText("Tap a name to take them off").waitFor(); await d.shot(`remove-${width}`); await page.locator(".pname", { hasText: "Mary Jones" }).click(); await until(async () => !(await names()).includes("Mary Jones"), "Mary's off the list"); await wait(500);
    assert.equal(await all.count(), 13); assert(w.hidden && w.msgs.length === 1, "what she said is kept"); assert.equal(w.customers.length, 13); await page.locator("[data-taking]", { hasText: "Done" }).click(); await page.locator("[data-cunew]").waitFor(); await d.done();
  })),
  check("somebody on WhatsApp who's in the list already, or isn't yet", async () => {
    const w = conversation(); w.name = "Mazza"; w.device = "f".repeat(32); add(w, "rider", "Hello"); w.customers = [person(1, "Mary Jones"), person(2, "Bob Bold")]; const d = await driver(w, { width: 1280, height: 800 }), { page } = d, names = () => page.locator(".pname b").allTextContents();
    await page.locator('[data-t="offers"]').waitFor(); await toPrivate(page, 1280); await page.locator(".pname.new", { hasText: "Mazza" }).click(); await page.locator("#chat [data-more]").click(); await d.shot("which-customer"); await page.locator('dialog [name="cust"]').selectOption(cust(1));
    await page.locator("#chat .cbh b", { hasText: "Mary Jones" }).waitFor(); await page.locator("#chat .cbx").click(); await until(async () => (await names()).join() === "Bob Bold,Mary Jones", "one name");
    await page.locator(".pname", { hasText: "Mary" }).click(); await page.locator("#chat [data-more]").click(); await page.locator('dialog [value="nobody"]').click(); await page.locator("#chat .cbh b", { hasText: "Mazza" }).waitFor();
    await page.locator("#chat [data-more]").click(); await page.locator('dialog [value="save"]').click(); assert.equal(await page.locator('[name="cname"]').inputValue(), "Mazza"); await put(page, '[name="phone"]', "07700900799"); await page.locator('dialog [value="save"]').click();
    await page.locator("#chat .cbx").click(); await until(async () => (await names()).join() === "Bob Bold,Mary Jones,Mazza", "saved, and there once"); assert.equal(w.customer, cust(9)); await d.done();
  }),
  check("a customer writes while their empty window is open", async () => {
    const w = conversation(); w.name = "Mary"; w.device = "1".repeat(32); w.customers = [person(1, "Mary Jones")]; const d = await driver(w, { width: 1280, height: 800 }), { page } = d; await page.locator('[data-t="offers"]').waitFor(); await toPrivate(page, 1280); await page.locator(".pname").click(); await page.locator("#chat").getByText("No messages yet").waitFor();
    add(w, "rider", "Are you there?"); await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await page.locator(".cb1", { hasText: "Are you there?" }).waitFor(); await d.done();
  }),
  check("with a passenger on board, no names and no words", async () => {
    const w = conversation(); w.name = "Pat"; w.aboard = true; add(w, "rider", "Private words"); const d = await driver(w, { width: 1280, height: 800 }), { page } = d;
    await page.locator('[data-pi="people"]').click(); await page.getByText("your customers are hidden").waitFor(); assert.equal(await page.getByText("Private words").count(), 0); assert.equal(await page.locator(".pname").count(), 0); await d.done();
  }),
  check("a computer keeps its own keyboard", async () => {
    const w = conversation(), d = await passenger(w, { width: 1100, height: 800, touch: false }), { page } = d; await page.locator("#gomsg").click(); await page.locator("#chat textarea").click(); await wait(300);
    assert.equal(await page.locator("#smallkeys").count(), 0); assert(await page.locator("#chat .cbk").isHidden()); await d.done();
  }),
]);
await browser.close(); http.close(); process.exitCode = failed ? 1 : 0;
