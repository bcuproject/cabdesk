// The driver's private box: messages from passengers who wrote to them from the driver's page in My Taxi App (106, cab.html). "John, can you pick me up next
// Friday?" waits here, on the Private page in Jobs, until the driver answers. Nothing's booked by it. No firm sees it.
// They may write from WhatsApp too, by voice or in words (107): the answer goes back there, and a voice note is fetched when it's played.
// With a passenger on board, who can see the screen, neither the names nor the words show.
import { openChat } from "./chat-box.js";
import { fitAsked } from "./driver-fit.js";
import { player } from "./walkie-sound.js";

const QUICK = ["Yes, that's fine", "Sorry, I can't", "I'll call you", "What time?"];
const when = (iso) => { const d = new Date(iso); return d.toLocaleString("en-GB", d.toDateString() === new Date().toDateString() ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" }); };

/** x: { el: the box it opens in, api, esc, toast, keys: small-keys.js, on() → signed in with a TaxiCode, waiting() → how many people the server says have written, hide() → a passenger can see the screen,
 *  beep(), say(text), alert(title, body), quiet() → no sound now: a call, changed() } */
export function makeMessages(x) {
  const { esc } = x;
  let list = null, count = null, at = 0, looking = null, chat = null, open = null;
  let sound = null, fetching = null;
  const playing = () => sound?.playing()?.id ?? fetching;
  const hush = () => { fetching = null; sound?.clear(); };
  /** A tap on a voice note plays it, or stops it */
  async function voice(id, message) {
    const stop = playing() === message; hush(); if (stop) return chat?.redraw();
    sound ??= player({ can: () => !x.quiet(), change: () => chat?.redraw(), played: () => {}, say: (t) => x.toast(t, true) });
    fetching = message; chat?.redraw();
    try { const { voice: v } = await x.api("chat_voice", { id, message }); if (fetching !== message || !chat) return; fetching = null; sound.again({ id: message, ...v, secs: Number(v.secs) || 300 }); }
    catch (e) { if (fetching === message) { fetching = null; x.toast(e.message, true); chat?.redraw(); } }
  }
  const n = () => (!x.on() ? 0 : list ? list.filter((c) => c.unread && !c.blocked).length : x.waiting());
  const look = () => looking ??= (async () => {
    if (!x.on()) return; at = Date.now();
    const { chats } = await x.api("chats_get"), was = JSON.stringify(list); list = chats; news(n()); if (was !== JSON.stringify(list)) x.changed();
  })().catch(() => {}).finally(() => { looking = null; });   // no signal, or before 106: at the next look

  /** After each look at the server */
  function home() { if (!x.on()) return; if (chat && x.hide()) chat.close(); if (count === null || x.waiting() !== count) look(); }
  /** Told once for each person who has written. Not for what was there when the app opened: that's on the Jobs button */
  function news(now) {
    const more = count !== null && now > count && !chat; count = now; if (!more) return;
    x.beep(); x.toast("✉️ You have a new private message"); x.say("You have a new private message."); x.alert("✉️ New private message", "It's in your private box.");
  }

  const say = (c) => (c.blocked ? "Blocked" : `${c.mine ? "You: " : ""}${c.text}`);
  function html() {
    if (!x.on()) return ""; if (Date.now() - at > 20000) look();
    const c = list ?? [], head = `<h2 class="msgh">Messages${n() ? ` <i>${n()} new</i>` : ""}</h2>`;
    if (x.hide()) return n() ? `${head}<div class="card"><p class="note" style="margin:0">Passenger on board, so your messages are hidden.</p></div>` : "";
    return head + (c.length ? c.map((m) => `<button type="button" class="card cup msg1${m.unread && !m.blocked ? " new" : ""}" data-chat="${esc(m.id)}"><b>${esc(m.name)}<em>${when(m.at)}</em></b><span>${esc(say(m))}</span></button>`).join("")
      : `<div class="card"><p class="note" style="margin:0">${list ? "No messages yet. Passengers can write to you from your page, by your sticker or your booking link." : "Loading…"}</p></div>`);
  }
  function show(id) {
    const c = list?.find((y) => y.id === id); if (!c || x.hide()) return; chat?.close(); open = c;
    const get = async (r) => { const { chat: v, undelivered } = await r; Object.assign(c, { unread: 0, blocked: v.blocked }); return { ...v, warn: undelivered }; };
    chat = openChat({ el: x.el, esc, keys: x.keys, title: c.name, note: "Private. A message doesn't book anything.", empty: "", quick: QUICK, menu: `<button type="button" class="btn alt sm" data-more>More</button>`,
      load: () => get(x.api("chat_open", { id })), send: (text) => get(x.api("chat_say", { id, text })), voice: (m) => voice(id, m), under: fitAsked, playing, closed: () => { hush(); chat = open = null; look(); x.changed(); } });
    x.el.querySelector("[data-more]").onclick = more;
  }
  function more() {
    const c = open, dlg = document.createElement("dialog"); if (!c) return;
    dlg.innerHTML = `<form method="dialog"><h2>${esc(c.name)}</h2><button class="btn alt bigbtn" value="${c.blocked ? "unblock" : "block"}">${c.blocked ? "Unblock" : "Block"}</button><p class="note">${c.blocked ? "They can write to you again." : "They can't write to you any more. They're told that you aren't taking messages."}</p>
      <button class="btn alt bigbtn" value="delete">Delete the conversation</button><p class="note">It goes for both of you.</p><div class="dlgacts"><button class="btn brick" value="">Close</button></div></form>`;
    document.body.append(dlg); dlg.showModal();
    dlg.addEventListener("close", async () => {
      const to = dlg.returnValue; dlg.remove(); if (!to || (to === "delete" && !confirm(`Delete your conversation with ${c.name}?`))) return;
      try { await x.api("chat_set", { id: c.id, to }); x.toast({ block: "Blocked", unblock: "Unblocked", delete: "Deleted" }[to]); if (open === c) chat.close(); } catch (e) { x.toast(e.message, true); }
    });
  }
  const wire = (root) => root.querySelectorAll("[data-chat]").forEach((b) => (b.onclick = () => show(b.dataset.chat)));
  return { home, html, wire, count: n, look: () => { if (x.on() && !chat) look(); }, fit: () => chat?.fit(), close: () => chat?.close(), hush };
}
