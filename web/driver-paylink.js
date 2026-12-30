// "Request payment" (110): the driver asks for a price they've agreed, and the passenger pays on SumUp's own page, on their own phone. The money goes
// straight to the driver's SumUp account. The server makes the page (_shared/sumup.ts); this sends it, watches it, and says when it's paid.
//   A passenger who booked on General Dispatcher's WhatsApp gets it in that chat, so the driver needs no number (its part 23). Anyone else scans the
//   code on this screen, or is sent it on WhatsApp or shared it.
// Requests still open are kept on this device (driver-keep.js), without who or where, so a restart doesn't lose one.

import { icon } from "./driver-panel.js";

/** "12", "12.5" or "£12.50" in pence. Null: it isn't an amount. */
export function toPence(s) {
  const m = /^£?\s*(\d{1,4})(?:\.(\d{1,2}))?$/.exec(String(s ?? "").trim()); return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
}
const KEPT = 12 * 36e5, CLOSED = "This link is closed. It wasn't paid.";
const sameJob = (a, b) => !!a && !!b && a.kind === b.kind && a.id === b.id;

/** x: { api, firm(), linked() → false when there's no SumUp account, setup(key) → true: to add their own SumUp key, esc, hhmm, toast, say, keep, earn, qr(url) → svg, share(url, title, text), wa(phone, text) → link, inChat(id, url, pence) → sends it in the
    passenger's WhatsApp chat, took({ pence, label }) → today's takings, changed() }. A job is { kind: "cab" or "line", id, ref, pence?, fixed? }; null is a street passenger. */
export function makePayLink(x) {
  let asks = (x.keep.get("links") ?? []).filter((a) => Date.now() - Date.parse(a.at) < KEPT), timer = null, dlg = null, shown = null, checking = false;
  const save = () => (asks.length ? x.keep.set("links", asks) : x.keep.drop("links"));
  const money = (p) => `£${(p / 100).toFixed(2)}`, open = () => asks.filter((a) => a.status === "sent"), of = (job) => asks.findLast((a) => sameJob(a.job, job));
  const at = (a) => (a.firm ? { firm: a.firm } : {});
  const words = (a) => `Your taxi fare is ${money(a.pence)}. Pay your driver securely here: ${a.url}`;

  // ---------- watching ----------
  function watch() { clearTimeout(timer); if (open().length) timer = setTimeout(look, dlg ? 3000 : 8000); }
  async function look() {
    if (checking) return; checking = true;
    try { for (const a of open()) { const r = await x.api("card_check", { id: a.id, ...at(a) }).catch(() => null); if (r) settle(a, r); } } finally { checking = false; watch(); }
  }
  /** What the server says about one. No answer, or still open: nothing changes. */
  function settle(a, r) {
    if (a.status !== "sent" || !r || r.status === "sent") return;
    a.status = r.status; a.code = r.code ?? null; a.why = r.why || CLOSED;
    if (a.status === "paid") {
      navigator.vibrate?.([80, 60, 80]); x.say(`Payment received, ${(a.pence / 100).toFixed(2)} pounds`, "en-GB"); if (!sees(a)) x.toast(`${money(a.pence)} paid by link${a.job ? `, ${a.job.ref}` : ""} ✅`);
      x.earn?.add({ id: a.id, kind: "pay", at: new Date().toISOString(), pence: a.pence, tip: 0, how: "card", fare: a.id, cab: a.job?.kind === "cab" ? a.job.id : null, line: a.job?.kind === "line" ? a.job.id : null, card: a.id });
      x.took({ pence: a.pence, label: a.job?.ref ?? "Link" });
    } else { asks = asks.filter((o) => o !== a); if (r.taken || !sees(a)) x.toast(r.taken ? r.why : `The ${money(a.pence)} link has closed. It wasn't paid.`, true); }
    save(); if (sees(a)) draw(); x.changed();
  }
  const sees = (a) => !!dlg && shown?.ask === a;
  /** Before this job is paid another way: closes a link that's open, so they can't pay twice. False: leave it, they've paid. */
  async function shut(job) {
    const a = of(job); if (!a) return true;
    if (a.status === "sent") {
      const r = await x.api("card_cancel", { id: a.id, ...at(a) }).catch(() => null); settle(a, r);
      if (!r || r.status === "sent") { x.toast("The link you sent couldn't be closed, so they might pay twice. Try again in a moment.", true); return false; }
      if (r.status !== "paid") return !r.taken;
    }
    return confirm(`They've already paid ${money(a.pence)} by the link. Take another payment as well?`);
  }

  // ---------- the dialog ----------
  function start(job = null) {
    if (dlg) return;
    const a = job && of(job); shown = { job, ask: a && a.status !== "cancelled" ? a : null, busy: false, err: "", chat: a?.chat ?? null };
    dlg = document.createElement("dialog"); dlg.className = "paylink"; dlg.setAttribute("aria-label", "Request payment");
    dlg.addEventListener("close", () => { dlg.remove(); dlg = null; shown = null; watch(); x.changed(); }); document.body.append(dlg); draw(); dlg.showModal(); watch();
  }
  const show = (id) => { const a = asks.find((o) => o.id === id); if (!a || dlg) return; start(a.job); shown.ask = a; shown.chat = a.chat; draw(); };
  function draw() {
    if (!dlg) return;
    const { job, ask: a, busy, err, chat } = shown, bad = err ? `<p class="err" role="alert">${x.esc(err)}</p>` : "", close = `<button class="btn alt" data-close>Close</button>`, name = job ? `<p class="r">Job ${x.esc(job.ref)}</p>` : "";
    if (!a && !x.linked()) dlg.innerHTML = `<h2>Request payment</h2><p>Link your SumUp account first. The money goes straight into it.</p><div class="dlgacts">${close}<button class="btn brick" data-setup>Set up SumUp</button></div>`;
    else if (!a) dlg.innerHTML = `<form><h2>Request payment</h2>${name}<label class="f">Price you've agreed<input name="pounds" inputmode="decimal" autocomplete="off" maxlength="8" placeholder="£0.00" value="${x.esc(shown.typed ?? (job?.pence ? (job.pence / 100).toFixed(2) : ""))}"></label>
      <p class="note">For a fixed price, not a trip on the meter. The passenger pays on their phone, straight into your SumUp account.</p>${bad}
      <div class="dlgacts"><button type="button" class="btn alt" data-close>Close</button>${shown.key ? `<button type="button" class="btn brick" data-key-add>Add my SumUp key</button>` : `<button class="btn brick" ${busy ? "disabled" : ""}>${busy ? "Making the link…" : job?.kind === "line" ? "Send link" : "Make link"}</button>`}</div></form>`;
    else if (a.status === "paid") dlg.innerHTML = `<div class="cpbig ok"><div class="tick">✓</div><div class="amtbig">${money(a.pence)}</div><b>Paid</b>${a.code ? `<p class="r">SumUp receipt ${x.esc(a.code)}</p>` : ""}</div><button class="btn brick bigbtn" data-close>Done</button>`;
    else if (a.status !== "sent") dlg.innerHTML = `<h2>${money(a.pence)} not paid</h2><p>${x.esc(a.why)}</p><div class="dlgacts">${close}<button class="btn brick" data-again>Ask again</button></div>`;
    else dlg.innerHTML = `<h2>${money(a.pence)} to pay</h2>${name}<p class="plw" role="status"><span class="spin"></span>Waiting for them to pay. The link works until ${x.esc(x.hhmm(a.until))}.</p>
      ${chat === "sent" ? `<p class="msg"><b>Sent to their WhatsApp.</b> They can scan this too.</p>` : chat === "sending" ? `<p class="msg">Sending it to their WhatsApp…</p>` : chat ? `<p class="msg">${x.esc(chat)}</p>` : ""}
      <div class="plq">${x.qr(a.url)}</div>${chat === "sent" || chat === "sending" ? "" : `<div class="pln"><label class="f">Their WhatsApp number<input id="plwa" type="tel" maxlength="20" autocomplete="off"></label><button class="btn brick" data-wa>Send</button></div>`}
      ${bad}<div class="dlgacts"><button class="btn alt" data-cancel ${busy ? "disabled" : ""}>${busy ? "Cancelling…" : "Cancel request"}</button><button class="btn alt" data-share>Share link</button>${close}</div>`;
    const on = (q, f) => { const el = dlg.querySelector(q); if (el) el.onclick = f; };
    on("[data-close]", () => dlg.close()); on("[data-setup]", () => { dlg.close(); x.setup(); }); on("[data-key-add]", () => { dlg.close(); x.setup(true); }); on("[data-again]", () => { shown.ask = null; shown.chat = null; draw(); });
    on("[data-cancel]", cancel); on("[data-share]", () => x.share(a.url, "Pay for your taxi", `Your taxi fare is ${money(a.pence)}. Pay your driver securely here:`));
    on("[data-wa]", () => { const n = dlg.querySelector("#plwa").value; if (n.replace(/\D/g, "").length < 10) return x.toast("Give their WhatsApp number", true); globalThis.open(x.wa(n, words(a)), "_blank", "noopener"); });
    const f = dlg.querySelector("form"); if (f) f.onsubmit = (ev) => { ev.preventDefault(); make(f.pounds.value); };
  }
  async function make(typed) {
    const s = shown, pence = toPence(typed), firm = x.firm(); if (s.busy) return;
    s.typed = typed;   // stays in the box if it's refused
    const wrong = !(pence >= 100 && pence <= 100000) ? "Type a price between £1 and £1,000." : s.job?.fixed && pence > s.job.fixed ? `The price for this job is ${money(s.job.fixed)}. You can't ask for more.` : "";
    if (wrong) { s.err = wrong; return draw(); }
    s.busy = true; s.err = ""; s.key = false; draw();
    try {
      const r = await x.api("card_ask", { cab: s.job?.kind === "cab" ? s.job.id : null, pence, ...(firm ? { firm } : {}) });
      const a = { id: r.id, status: "sent", pence: r.pence, url: r.url, at: r.at, until: r.until, firm, chat: null, job: s.job && { kind: s.job.kind, id: s.job.id, ref: s.job.ref } };
      asks = [...asks.filter((o) => !(o.job && sameJob(o.job, a.job) && o.status === "sent")), a].slice(-20); save();
      s.ask = a; s.busy = false; if (a.job?.kind === "line") { chatSend(a, s); } if (shown === s) draw(); watch(); x.changed();
    } catch (e) { s.busy = false; s.err = e.message; s.key = e.code === "own_key"; if (shown === s) draw(); }
  }
  async function chatSend(a, s) {
    s.chat = "sending";
    try { await x.inChat(a.job.id, a.url, a.pence); a.chat = "sent"; } catch (e) { a.chat = e.status === 409 ? e.message : "It couldn't be sent to their WhatsApp. Show them this code, or share the link."; }
    s.chat = a.chat; save(); if (shown === s) draw();
  }
  async function cancel() {
    const s = shown, a = s.ask; s.busy = true; s.err = ""; draw();
    try { const r = await x.api("card_cancel", { id: a.id, ...at(a) }); s.busy = false; if (r.status === "sent") s.err = "SumUp hasn't closed it yet. Try again in a moment."; settle(a, r); if (r.status === "cancelled" && shown === s) return dlg.close(); }
    catch (e) { s.busy = false; s.err = e.message; }
    if (shown === s) draw();
  }

  /** On the Pay tab: the ones they're waiting for */
  const list = () => open().map((a) => `<button class="plrow" data-ask="${x.esc(a.id)}">${icon("clock")}<span><b>${x.esc(a.job?.ref ?? "Street")}</b><small>Link sent, not paid yet</small></span><em>${money(a.pence)}</em></button>`).join("");
  const wire = (root) => { root?.querySelectorAll("[data-ask]").forEach((b) => (b.onclick = () => show(b.dataset.ask))); root?.querySelectorAll("[data-paylink]").forEach((b) => (b.onclick = () => start())); };
  /** On a job's tile: "Paid", "Waiting", or null when there's no link */
  const state = (job) => { const a = of(job); return a?.status === "paid" ? "Paid" : a ? "Not paid yet" : null; };
  watch();
  return { start, list, wire, shut, state };
}
