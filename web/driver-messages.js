// The driver's private box: messages from passengers who wrote to them from the driver's page in My Taxi App (106, cab.html). "John, can you pick me up next
// Friday?" waits here, on the My customers page in Jobs, until the driver answers. Nothing's booked by it. No firm sees it.
// They may write from WhatsApp too, by voice or in words (107): the answer goes back there, and a voice note is fetched when it's played.
// The page is a plain list of names: the driver's own customers (driver-customers.js) and whoever has written, new messages at the top. A name opens the conversation.
// With a passenger on board, who can see the screen, neither the names nor the words show.
import { openChat } from "./chat-box.js";
import { fitAsked } from "./driver-fit.js";
import { player } from "./walkie-sound.js";

const QUICK = ["Yes, that's fine", "Sorry, I can't", "I'll call you", "What time?"];

/** x: { el: the box it opens in, api, esc, toast, keys: small-keys.js, on() → signed in with a TaxiCode, waiting() → how many people the server says have written, hide() → a passenger can see the screen,
 *  CUST: their own customers (driver-customers.js), loaded() → that list has been asked for and came,
 *  beep(), say(text), alert(title, body), quiet() → no sound now: a call, changed() } */
export function makeMessages(x) {
  const { esc } = x;
  let list = null, count = null, at = 0, looking = null, chat = null, open = null, asked = "", waits = null, taking = false;   // waits: the customer whose window is open, who hasn't written. taking: Remove was tapped, so a name comes off the list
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
  /** The links of their own customers, so the server can say which one has written */
  const known = () => JSON.stringify(customers().filter((c) => c.device).map(({ id, device }) => ({ id, device })));
  const look = () => looking ??= (async () => {
    if (!x.on()) return; at = Date.now(); asked = known();
    const { chats } = await x.api("chats_get", { known: JSON.parse(asked) }), was = JSON.stringify(list); list = chats; news(n()); if (was !== JSON.stringify(list)) x.changed();
    const now = waits && list.find((c) => c.customer === waits); if (now) show(now.id);   // they've written while their window was open
  })().catch(() => {}).finally(() => { looking = null; });   // no signal, or before 106: at the next look

  /** After each look at the server */
  function home() { if (!x.on()) return; if (chat && x.hide()) chat.close(); if (count === null || x.waiting() !== count) look(); }
  /** Told once for each person who has written. Not for what was there when the app opened: that's on the Jobs button */
  function news(now) {
    const more = count !== null && now > count && (!chat || waits); count = now; if (!more) return;
    x.beep(); x.toast("✉️ You have a new private message"); x.say("You have a new private message."); x.alert("✉️ New private message", "It's in your private box.");
  }

  // ---------- the list: names, and nothing else ----------
  const customers = () => (x.CUST.on() ? x.CUST.list() : []), who = (c) => (c.customer && customers().find((y) => y.id === c.customer)) || null;
  const AZ = new Intl.Collator("en-GB", { sensitivity: "base", numeric: true });
  /** Everyone once: {name, chat, cust}. Whoever has written something new is at the top, then everybody by name, and blocked ones last */
  function names() {
    const seen = new Set(), all = [];
    for (const c of list ?? []) { const y = who(c); if (y) seen.add(y.id); all.push({ name: y?.name || c.name, chat: c, cust: y, fresh: c.blocked ? 0 : c.unread }); }
    for (const y of customers()) if (!seen.has(y.id)) all.push({ name: y.name || y.phone || "A passenger", chat: null, cust: y, fresh: 0 });
    return all.sort((a, b) => !!b.fresh - !!a.fresh || (a.fresh ? Date.parse(b.chat.at) - Date.parse(a.chat.at) : !!a.chat?.blocked - !!b.chat?.blocked || AZ.compare(a.name, b.name)));
  }
  function html() {
    if (!x.on()) return ""; if (Date.now() - at > 20000 || known() !== asked) look();
    // small, and always in sight under the names
    const bar = (any) => (x.CUST.on() || any ? `<div class="pbar">${x.CUST.on() && !taking ? `<button type="button" class="btn alt sm" data-cunew>+ Add customer</button>` : ""}${any ? `<button type="button" class="btn ${taking ? "brick" : "alt"} sm" data-taking>${taking ? "Done" : "Remove"}</button>` : ""}</div>` : "");
    if (x.hide()) return `<div class="card"><p class="note" style="margin:0">Passenger on board, so your customers are hidden.${n() ? ` You have ${n() === 1 ? "a new message" : `new messages from ${n()} people`}.` : ""}</p></div>${bar(false)}`;
    const all = names(); if (!all.length) taking = false; const off = x.loaded() && !x.CUST.on() ? `<p class="note">Your saved customers can't be shown just now. Please try again in a minute.</p>` : "";
    return (taking ? `<p class="note ptake">Tap a name to take them off your list.</p>` : "") + (all.length ? `<div class="pnames${taking ? " taking" : ""}">${all.map((p) => `<button type="button" class="pname${p.fresh ? " new" : p.chat?.blocked ? " off" : ""}" ${p.chat ? `data-chat="${esc(p.chat.id)}"` : `data-cup="${esc(p.cust.id)}"`}><b>${esc(p.name)}</b>${taking ? "<u>Remove</u>" : p.fresh ? `<i>${p.fresh} new</i>` : p.chat?.blocked ? "<small>Blocked</small>" : ""}</button>`).join("")}</div>`
      : `<p class="empty">${list && x.loaded() ? off ? "" : "Nobody yet.<br>Add the people who ring you for a cab. Passengers can also write to you from your page." : "Loading…"}</p>`) + off + bar(all.length > 0);
  }

  /** Off the list. Nothing that was said is deleted, and they're back if they write again */
  async function take(b) {
    const c = list?.find((y) => y.id === b.dataset.chat), y = c ? who(c) : customers().find((z) => z.id === b.dataset.cup), all = y ? (list ?? []).filter((z) => z.customer === y.id) : [c]; if (!c && !y) return;
    const name = y?.name || c?.name || "this passenger";
    if (!confirm(`Take ${name} off your list?\n\n${all.length ? "Your messages are kept, and they're back here if they write again. " : ""}${y ? x.CUST.losing(y) : ""}Booked jobs stay in your diary.`)) return;
    b.disabled = true;
    try {
      if (y) await x.CUST.remove(b, y);
      for (const z of all) await x.api("chat_set", { id: z.id, to: "hide" }).catch((e) => { throw Object.assign(e, { tell: true }); });
      if (!y) x.toast("Removed"); list = (list ?? []).filter((z) => !all.includes(z)); count = n();
    } catch (e) { if (!y || e.tell) x.toast(e.message, true); }   // toolDo says its own
    x.changed(); await looking; look();   // one that was on its way may have the old list
  }

  // ---------- one person ----------
  /** A customer who hasn't written: the same window, with the ways to reach them */
  function blank(id) {
    const c = customers().find((y) => y.id === id); if (!c || x.hide()) return; chat?.close(); const to = x.CUST.reach(c), el = x.el, first = esc(x.CUST.first(c));
    el.className = "chatbox"; el.hidden = false; for (const p of ["--cb-top", "--cb-end"]) el.style.removeProperty(p);
    el.innerHTML = `<div class="cbh"><button type="button" class="cbx" aria-label="Back">‹</button><div><b>${esc(c.name || "A passenger")}</b></div><button type="button" class="btn alt sm" data-more>More</button></div>
      <div class="cbm"><p class="cbe">No messages yet. When ${first} writes to you from your booking link, it's here.</p></div>
      <div class="cbways">${to ? `<a class="btn brick" target="_blank" rel="noopener" href="${esc(to.wa)}">WhatsApp ${first}</a><a class="btn alt" href="${esc(to.tel)}">Call ${first}</a>` : ""}</div>`;
    const close = () => { if (chat !== me) return; chat = null; waits = null; el.hidden = true; el.replaceChildren(); x.changed(); }, me = { close, fit() {}, redraw() {} };
    chat = me; waits = id; el.querySelector(".cbx").onclick = close; el.querySelector("[data-more]").onclick = () => { close(); x.CUST.one(c); };
  }
  function show(id) {
    const c = list?.find((y) => y.id === id); if (!c || x.hide()) return; chat?.close(); open = c;
    const get = async (r) => { const { chat: v, undelivered } = await r; Object.assign(c, { unread: 0, blocked: v.blocked }); return { ...v, warn: undelivered }; };
    chat = openChat({ el: x.el, esc, keys: x.keys, title: who(c)?.name || c.name, note: "Private. A message doesn't book anything.", empty: "", quick: QUICK, menu: `<button type="button" class="btn alt sm" data-more>More</button>`,
      load: () => get(x.api("chat_open", { id })), send: (text) => get(x.api("chat_say", { id, text })), voice: (m) => voice(id, m), under: fitAsked, playing, closed: () => { hush(); chat = open = null; look(); x.changed(); } });
    x.el.querySelector("[data-more]").onclick = more;
  }
  function more() {
    const c = open, y = c && who(c), dlg = document.createElement("dialog"), others = customers(); if (!c) return;
    dlg.innerHTML = `<form method="dialog"><h2>${esc(y?.name || c.name)}</h2>${y ? `<button class="btn brick bigbtn" value="details">Details, call or book</button><button class="btn alt bigbtn" value="nobody" style="margin:8px 0">This isn't ${esc(x.CUST.first(y))}</button>`
      : x.CUST.on() ? `<button class="btn brick bigbtn" value="save">Add to my list</button>${others.length ? `<label class="f" style="margin:10px 0">Already in your list?<select name="cust"><option value="">Choose their name</option>${others.map((o) => `<option value="${esc(o.id)}">${esc(o.name || o.phone || "A passenger")}</option>`).join("")}</select></label>` : ""}` : ""}
      <button class="btn alt bigbtn" value="${c.blocked ? "unblock" : "block"}">${c.blocked ? "Unblock" : "Block"}</button><p class="note">${c.blocked ? "They can write to you again." : "They can't write to you any more. They're told that you aren't taking messages."}</p>
      <button class="btn alt bigbtn" value="delete">Delete the conversation</button><p class="note">It goes for both of you.</p><div class="dlgacts"><button class="btn brick" value="">Close</button></div></form>`;
    document.body.append(dlg); dlg.showModal();
    /** This is that customer, or none of them: one name in the list from now on */
    const link = async (id, said) => { try { const { ok } = await x.api("chat_set", { id: c.id, to: "customer", customer: id }); if (!ok) throw new Error("That conversation has gone."); c.customer = id; x.toast(said); if (open === c) show(c.id); x.changed(); } catch (e) { x.toast(e.message, true); } };
    dlg.querySelector("[name=cust]")?.addEventListener("change", (e) => { const o = others.find((z) => z.id === e.target.value); dlg.returnValue = ""; dlg.close(); if (o) link(o.id, `Kept with ${o.name || "them"}`); });
    dlg.addEventListener("close", async () => {
      const to = dlg.returnValue; dlg.remove(); if (!to || (to === "delete" && !confirm(`Delete your conversation with ${c.name}?`))) return;
      if (to === "details") return x.CUST.one(y); if (to === "nobody") return link(null, "Changed"); if (to === "save") return x.CUST.edit(null, { name: c.name, saved: (id) => link(id, "Saved") });
      try { await x.api("chat_set", { id: c.id, to }); x.toast({ block: "Blocked", unblock: "Unblocked", delete: "Deleted" }[to]); if (open === c) chat.close(); } catch (e) { x.toast(e.message, true); }
    });
  }
  function wire(root) {
    if (!root.querySelector(".pbar")) taking = false;   // another page
    root.querySelectorAll(".pname").forEach((b) => (b.onclick = () => (taking ? take(b) : b.dataset.chat ? show(b.dataset.chat) : blank(b.dataset.cup))));
    const t = root.querySelector("[data-taking]"); if (t) t.onclick = () => { taking = !taking; x.changed(); };
  }
  return { home, html, wire, count: n, look: () => { if (x.on() && !chat) look(); }, fit: () => chat?.fit(), close: () => chat?.close(), hush };
}
