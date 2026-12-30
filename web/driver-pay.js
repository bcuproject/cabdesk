// The Pay screen in the driver app's new look: a big keypad, split fares, card on the driver's own SumUp Solo, or cash.
// The card side is the same server code as "Take card payment" on a job (045). Today's takings are kept
// on this phone; each payment also goes to the driver's own earnings (driver-earn.js), which no firm sees. A tip goes on top of the fare: the driver picks it, or the Solo asks the passenger (091). before: what's already paid by card on a job, when the rest is taken later. A split fare goes to the Solo one passenger at a time, and never adds up to more than the fare.

import { icon } from "./driver-panel.js";

/** n equal shares that add up to the total exactly: the odd pennies go on the first ones. */
export function equalShares(total, n) {
  const each = Math.floor(total / n), odd = total - each * n;
  return Array.from({ length: n }, (_, i) => each + (i < odd ? 1 : 0));
}
/** What the next passenger pays. split: 1 (no split), 2, 3, 4 or "own" (each says their amount). */
export function dueNow({ total, split, paid, own }) {
  const left = total - paid.reduce((s, p) => s + p.pence, 0);
  if (split === "own") return Math.min(own, left);
  return split === 1 || paid.length >= split - 1 ? left : equalShares(total, split)[paid.length];
}

const TAKINGS = "cabdesk.takings", ASK = "cabdesk.tipAsk", MAX = 100000, MIN_CARD = 100, TIPS = [100, 200, 500];
const askOn = () => { try { return localStorage.getItem(ASK) === "1"; } catch { return false; } };
const today = () => new Date().toDateString();
const ofToday = (t) => (t?.day === today() && Array.isArray(t.list) ? t.list : []);
const stored = () => { try { return ofToday(JSON.parse(localStorage.getItem(TAKINGS) || "null")); } catch { return []; } };

const PAUSE = 3 * 36e5, OUT = 24 * 36e5;   // how long after the app went off a fare is brought back, and one that was on the Solo
/** What to carry on with after a restart, from what was kept (driver-keep.js). Null: nothing, or it's too old. */
export function carryOn(k, now = Date.now()) {
  if (!k || !(now - k.at < (k.charge || k.busy ? OUT : PAUSE))) return null;
  const { at, busy, ...p } = k, waiting = !!k.charge;
  return { ...p, busy: false, ownOn: !!k.ownOn, stage: waiting ? "wait" : "entry", err: busy && !waiting ? "The app stopped as this went to the Solo. Look at the Solo first: if the card was taken, don't charge it again." : "" };
}

export function makePay({ $, $$, api, S, TC, esc, hhmm, toast, say, draw: redraw, cardInfo, cardSetup, receipt, keep, earn, lineJob = () => null, pane = () => null, links = null }) {
  const fresh = () => ({ job: null, total: 0, before: 0, split: 1, own: 0, tip: 0, ask: askOn(), paid: [], how: "card", stage: "entry", charge: null, busy: false, err: "", fare: null, line: null });
  let P = fresh(), timer = null, picking = null;   // picking: "split" or "tip", its choices open on a tablet
  // Kept as it changes, without who or where: a job is its id and its reference
  function save() {
    if (P.stage === "done" || !(P.total || P.paid.length)) return keep.drop("pay");
    const { job, err, stage, ...p } = P; keep.set("pay", { ...p, job: job && { id: job.id, ref: job.ref }, at: Date.now() });
  }
  const draw = () => { save(); redraw(); };
  /** After a restart. job(id): that job's own details, if it's still on the list. True if there's a payment to finish. */
  function resume(job) {
    if (P.total || P.paid.length) return false;
    const p = carryOn(keep.get("pay")); if (!p) { keep.drop("pay"); return false; }
    P = { ...fresh(), ...p, job: p.job && (job(p.job.id) ?? p.job) };
    if (P.stage === "wait") check();
    return P.stage === "wait" || P.paid.length > 0 || !!P.err;
  }
  const readTakings = () => { const a = stored(), b = ofToday(keep.get("takings")); return b.length > a.length ? b : a; };   // localStorage may have missed the last one
  const pounds = (p) => (p / 100).toFixed(2);
  const left = () => P.total - P.paid.reduce((s, p) => s + p.pence, 0);
  const ready = () => !!(S.card?.linked && S.card.reader && S.card.ready);
  const at = () => (P.firm ? { firm: P.firm } : {});   // the firm it was charged under: another may be on screen now
  const locked = () => P.stage === "wait" || P.busy;

  function start(job) {   // from a job's "Take payment" button, with its fare ready
    if (locked()) return toast("Wait for the Solo, or tap Cancel payment first.", true);
    if (P.stage === "entry" && P.paid.length && P.job?.id !== job?.id && !confirm("A split fare isn't finished. Leave it and start this one?")) return;
    P = fresh(); if (job) { P.job = job; P.total = job.pence ?? 0; P.before = job.before ?? 0; } save();
  }
  /** Adds one to today's takings: from here, or a link they've paid (driver-paylink.js) */
  function note({ pence, how = "card", tip = 0, label }) {
    const list = [...readTakings(), { at: new Date().toISOString(), pence, how, tip, label }];
    try { localStorage.setItem(TAKINGS, JSON.stringify({ day: today(), list })); } catch {}
    keep.set("takings", { day: today(), list });
  }
  /** General Dispatcher's job this is for, settled by the fare's first payment so a split fare stays together. */
  const forLine = () => (P.job ? null : P.paid.length ? P.line : lineJob());
  function took(pence, how, tip = 0, card = null) {
    const line = forLine(), id = crypto.randomUUID(); P.line = line; P.fare ??= id;
    earn?.add({ id, kind: "pay", at: new Date().toISOString(), pence, tip, how, fare: P.fare, cab: P.job?.id ?? null, line: line?.id ?? null, card });
    P.paid.push({ pence, how, tip }); P.own = 0; P.tip = 0; P.charge = null; P.busy = false;
    note({ pence, how, tip, label: P.job ? P.job.ref : line ? line.ref : "Street" });
    P.stage = left() > 0 ? "entry" : "done";
  }
  async function charge() {
    const pence = dueNow(P);
    if (locked() || pence <= 0) return;
    P.err = "";
    const job = P.job ? { kind: "cab", id: P.job.id } : forLine() ? { kind: "line", id: forLine().id } : null;
    if (job && links && !P.paid.length) { const p = P; P.busy = true; const ok = await links.shut(job); p.busy = false; if (P !== p) return; if (!ok) return draw(); }   // a link they were sent can't be paid as well
    if (P.how === "cash") { took(pence, "cash", P.tip); return draw(); }
    if (pence < MIN_CARD) { P.err = "The Solo takes £1 or more."; return draw(); }
    if (pence + P.tip > MAX) { P.err = "The Solo takes £1,000 at most, with the tip."; return draw(); }
    P.busy = true; P.firm = S.firm; draw();
    const ask = P.ask && !P.tip;
    try {
      P.charge = await api("card_charge", { cab: P.job?.id ?? null, pence, ...(P.tip ? { tip: P.tip } : ask ? { ask_tip: true } : {}), ...(P.split === 1 && !P.before ? {} : { split_total: P.total + P.before }) });
      if (ask && P.charge.asked === false) toast("Your Solo couldn't ask for a tip. The fare went without one.", true);
      P.busy = false; P.stage = "wait"; draw(); check();
    } catch (e) { P.busy = false; P.err = e.message; draw(); }
  }
  // ask every 2.5 seconds until SumUp says paid or not; no signal just means ask again
  function check() {
    clearTimeout(timer);
    const id = P.charge?.id;
    timer = setTimeout(async () => {
      const r = await api("card_check", { id, ...at() }).catch(() => null);
      if (P.stage !== "wait" || P.charge?.id !== id) return;
      settle(r) || check();
    }, 2500);
  }
  function settle(r) {
    if (!r || r.status === "sent") return false;
    clearTimeout(timer);
    if (r.status === "paid") {
      navigator.vibrate?.([80, 60, 80]); say(`Payment received, ${pounds(r.pence + (r.tip ?? 0))} pounds`, "en-GB"); took(r.pence, "card", r.tip ?? 0, r.id ?? P.charge?.id ?? null);
      api("home").then((h) => { S.d = h; draw(); }).catch(() => {});
    } else { P.stage = "entry"; P.charge = null; P.err = r.taken ? r.why : `${r.why || "The card wasn't taken."} No money was taken.`; }
    draw(); return true;
  }
  async function cancel() {
    const id = P.charge?.id; P.busy = true; draw();
    try { const r = await api("card_cancel", { id, ...at() }); P.busy = false; if (P.charge?.id === id && !settle(r)) draw(); }
    catch (e) { P.busy = false; toast(e.message, true); draw(); }
  }
  function key(k) {
    if (locked()) return;
    const f = P.split === "own" && (P.paid.length || P.ownOn) ? "own" : "total";
    const v = k === "x" ? Math.floor(P[f] / 10) : Number(`${P[f]}${k}`);
    if (v <= (f === "own" ? left() : MAX)) { P[f] = v; P.err = ""; draw(); }
  }

  // ---------- a tablet's panel (driver-panel.js): one of its icons at a time, so a payment fits on one screen ----------
  const tile = (ic, name, value = "", attrs = "", el = "button") => `<${el} class="ptl" ${attrs}>${icon(ic)}<b>${name}</b>${value === "" ? "" : `<em>${value}</em>`}</${el}>`;
  const choices = (name, list) => `<div class="pl big" role="group" aria-label="${name}">${list.map(([attr, label, on]) => `<button ${attr} class="${on ? "on" : ""}" aria-pressed="${!!on}">${label}</button>`).join("")}</div>`;
  const go = (ic, name, attrs, cls = "") => `<button class="${cls}" ${attrs}>${icon(ic)}<span>${name}</span></button>`;
  function compact(at) {
    if (P.stage === "entry" && at === "today") {
      const list = readTakings(), sum = (h) => list.filter((x) => !h || x.how === h).reduce((s, x) => s + x.pence + (x.tip ?? 0), 0);
      return `<div class="tls c3">${tile("till", "Total", `£${pounds(sum())}`, "", "div")}${tile("card", "Card", `£${pounds(sum("card"))}`, "", "div")}${tile("note", "Cash", `£${pounds(sum("cash"))}`, "", "div")}</div>`
        + (list.slice(-20).reverse().map((x) => `<div class="rw"><i>${icon(x.how === "cash" ? "note" : "card")}</i><span><b>${esc(hhmm(x.at))}  ${esc(x.label)}</b>${x.tip ? `<small>£${pounds(x.tip)} tip</small>` : ""}</span><em>£${pounds(x.pence + (x.tip ?? 0))}</em></div>`).join("") || `<div class="nil">${icon("till")}<b>Nothing taken yet</b></div>`);
    }
    if (P.stage === "entry" && at === "reader") {
      const c = S.card; if (!c) return `<div class="nil">${icon("clock")}<b>Loading</b></div>`;
      if (c.off) return `<div class="nil">${icon("solo")}<b>Card payments aren't on yet</b></div>`;
      return `<div class="rw"><i class="${ready() ? "ok" : "off"}">${icon("solo")}</i><span><b>${c.reader ? esc(c.reader) : "No card reader"}</b>${c.linked ? `<small>${esc(c.account ?? "")}</small>` : ""}</span><em class="${ready() ? "ok" : "off"}">${ready() ? "Ready" : c.linked && c.reader ? "On soon" : "Not set up"}</em></div>
        <div class="tls c2"><label class="ptl tg">${icon("tip")}<b>Ask for a tip</b><input type="checkbox" id="paytipask"${P.ask ? " checked" : ""}><em></em></label>${tile("set", c.linked && c.reader ? "Test or change" : "Set up", "", `id="paycard"`)}</div>`;
    }
    const own = P.split === "own", started = P.paid.length > 0, ownEntry = own && (started || P.ownOn), due = dueNow(P), tips = P.paid.reduce((s, p) => s + (p.tip ?? 0), 0);
    const show = P.stage === "done" ? P.total + tips : own && !ownEntry ? P.total : due;
    const what = P.stage === "done" ? "Paid" : P.split === 1 ? (P.job ? P.job.ref : forLine()?.ref ?? "") : own ? (ownEntry ? `Passenger ${P.paid.length + 1}` : "Whole fare") : `Passenger ${P.paid.length + 1} of ${P.split}`;
    const led = `<div class="payled" aria-live="polite"><small>${esc(what)}</small><output>£${pounds(show)}</output></div>`;
    if (P.stage === "wait") return `${led}<div class="cpbig"><div class="spin"></div><b>Tap, insert or swipe the card on the Solo</b></div><div class="obs">${go("x", P.busy ? "Cancelling…" : "Cancel", `id="paycancel" ${P.busy ? "disabled" : ""}`)}</div>`;
    if (P.stage === "done") return `${led}<div class="cpbig ok"><div class="tick">✓</div><b>${P.paid.length > 1 ? `Paid by ${P.paid.length} passengers` : P.paid[0].how === "cash" ? "Paid in cash" : "Paid by card"}</b>${tips ? `<span>£${pounds(tips)} tip</span>` : ""}</div>
      <div class="obs">${TC.on ? go("doc", "Receipt", `id="payreceipt"`) : ""}${go("tick", "Done", `id="paynext"`, "go")}</div>`;
    const tipNow = P.tip ? `£${P.tip / 100}` : P.ask ? "Ask" : "No", c = S.card, can = due > 0 && !P.busy;
    const options = picking === "split" && !started ? choices("Split the fare", [1, 2, 3, 4, "own"].map((n) => [`data-split="${n}"`, n === 1 ? "No" : n === "own" ? "Other" : n, P.split === n]))
      : picking === "tip" ? choices("Tip", [...[0, ...TIPS].map((t) => [`data-ptip="${t}"`, t ? `£${t / 100}` : "No", P.tip === t && (t || !P.ask)]), [`data-ptip="ask"`, "Ask", P.ask && !P.tip]])
      : `<div class="tls c2 low">${started ? tile("split", "Left", `£${pounds(left())}`, "", "div") : tile("split", "Split", P.split === 1 ? "No" : own ? "Other" : P.split, `data-pick="split"`)}${tile("tip", "Tip", tipNow, `data-pick="tip"`)}</div>`;
    const ask = links && !started && P.split === 1 && c?.linked && !c.off ? go("qr", "Link", `data-paylink aria-label="Request payment by link"`) : "", waiting = started ? "" : links?.list() ?? "";
    const shares = started ? P.paid.map((p, i) => `<div class="rw"><i class="ok">${icon("tick")}</i><span><b>Passenger ${i + 1}</b></span><em>£${pounds(p.pence + (p.tip ?? 0))}</em></div>`).join("") : "";
    const card = !c || ready() ? go("card", P.busy ? "Sending…" : "Card", `data-take="card" ${can && c ? "" : "disabled"}`, "go") : c.off || (c.linked && c.reader) ? go("card", "Card: soon", "disabled") : go("card", "Set up card", `id="paysetup"`);
    return led + waiting + shares + (started && !own ? "" : `<div class="paykeys">${[1, 2, 3, 4, 5, 6, 7, 8, 9, "00", 0].map((n) => `<button data-key="${n}">${n}</button>`).join("")}<button data-key="x" aria-label="Delete the last digit">⌫</button></div>`)
      + options + (own && started ? `<div class="obs">${go("till", `The rest: £${pounds(left())}`, `id="payrest"`)}</div>` : "") + (P.err ? `<p class="err" role="alert">${esc(P.err)}</p>` : "")
      + `<div class="obs payend">${own && !ownEntry ? go("me", "Passenger 1", `id="payown" ${P.total ? "" : "disabled"}`, "go") : go("note", "Cash", `data-take="cash" ${can ? "" : "disabled"}`) + ask + card}</div>`;
  }

  function html() {
    if (!S.card) cardInfo();
    if (pane()) return compact(pane());
    const due = dueNow(P), own = P.split === "own", ownEntry = own && (P.paid.length || P.ownOn), started = P.paid.length > 0;
    const who = P.split === 1 ? "To pay" : own ? (ownEntry ? `Passenger ${P.paid.length + 1} pays` : "Whole fare") : `Passenger ${P.paid.length + 1} of ${P.split} pays`;
    const tips = P.paid.reduce((s, p) => s + (p.tip ?? 0), 0), show = P.stage === "done" ? P.total + tips : own && !ownEntry ? P.total : due;
    const list = readTakings(), sum = (h) => list.filter((x) => !h || x.how === h).reduce((s, x) => s + x.pence + (x.tip ?? 0), 0), tipped = list.reduce((s, x) => s + (x.tip ?? 0), 0);
    const plus = (t) => (t ? ` (£${pounds(t)} tip)` : "");
    const led = `<div class="payled" aria-live="polite"><div><small>${P.stage === "done" ? "Paid" : who}</small>${P.job ? `<span>${esc(P.job.ref)}${P.job.dropoff ? ` · ${esc(P.job.dropoff)}` : ""}</span>` : `<span>${forLine() ? `Job ${esc(forLine().ref)}` : "Street job"}</span>`}</div><output>£${pounds(show)}</output></div>`;
    const shares = P.split !== 1 && started && P.stage !== "done" ? `<div class="payshares">${P.paid.map((p, i) => `<div>✓ Passenger ${i + 1} · ${p.how}${plus(p.tip)}<b>£${pounds(p.pence + (p.tip ?? 0))}</b></div>`).join("")}<div class="lft">Still to pay<b>£${pounds(left())}</b></div></div>` : "";
    let body;
    if (P.stage === "wait") body = `<div class="cpbig"><div class="spin"></div><b>Ask the passenger to tap, insert or swipe their card on the Solo</b>${P.charge?.asked ? `<p class="note">The Solo asks them about a tip first.</p>` : ""}<button class="btn alt bigbtn" id="paycancel" ${P.busy ? "disabled" : ""}>${P.busy ? "Cancelling…" : "Cancel payment"}</button></div>`;
    else if (P.stage === "done") body = `<div class="cpbig ok"><div class="tick">✓</div><b>${P.paid.length > 1 ? `Paid by ${P.paid.length} passengers` : P.paid[0].how === "cash" ? "Paid in cash" : "Paid by card"}</b>${tips ? `<span>Includes a £${pounds(tips)} tip</span>` : ""}</div>
      ${TC.on ? `<button class="btn alt bigbtn" id="payreceipt">Send a receipt</button>` : ""}<button class="btn brick bigbtn" id="paynext">Done</button>`;
    else {
      const setup = P.how === "card" && S.card && !ready();
      body = `${started ? "" : `<div class="payseg" role="group" aria-label="Split the fare"><span>Split</span>${[1, 2, 3, 4, "own"].map((n) => `<button data-split="${n}" class="${P.split === n ? "on" : ""}" aria-pressed="${P.split === n}">${n === 1 ? "No" : n === "own" ? "Custom" : n}</button>`).join("")}</div>`}
      ${shares}
      ${own && started ? `<button class="btn alt" id="payrest" style="width:100%">Pays the rest: £${pounds(left())}</button>` : ""}
      ${started && !own ? "" : `<div class="paykeys">${[1, 2, 3, 4, 5, 6, 7, 8, 9, "00", 0].map((n) => `<button data-key="${n}">${n}</button>`).join("")}<button data-key="x" aria-label="Delete the last digit">⌫</button></div>`}
      <div class="payhow" role="group" aria-label="How they're paying"><button data-how="card" class="${P.how === "card" ? "on" : ""}" aria-pressed="${P.how === "card"}">💳 Card</button><button data-how="cash" class="${P.how === "cash" ? "on" : ""}" aria-pressed="${P.how === "cash"}">💷 Cash</button></div>
      ${own && !ownEntry ? "" : `<div class="payseg paytip" role="group" aria-label="Tip"><span>Tip</span>${[0, ...TIPS].map((t) => { const on = P.tip === t && !(t === 0 && P.ask && P.how === "card"); return `<button data-ptip="${t}" class="${on ? "on" : ""}" aria-pressed="${on}">${t ? `£${t / 100}` : "No"}</button>`; }).join("")}${P.how === "card" ? `<button data-ptip="ask" class="${P.ask && !P.tip ? "on" : ""}" aria-pressed="${P.ask && !P.tip}">Solo asks</button>` : ""}</div>`}
      ${P.err ? `<p class="err" role="alert">${esc(P.err)}</p>` : ""}
      ${own && !ownEntry ? `<button class="btn brick bigbtn" id="payown" ${P.total ? "" : "disabled"}>Next: what passenger 1 pays</button>`
      : setup ? (S.card.off ? `<p class="note">Card payments aren't switched on yet. You can still note cash.</p>` : S.card.linked && S.card.reader ? `<p class="note">Your Solo is paired. Card payments switch on soon.</p>` : `<button class="btn brick bigbtn" id="paysetup">${"Set up your card machine"}</button>`)
      : `<button class="btn brick bigbtn" id="paygo" ${due > 0 && !P.busy && (P.how === "cash" || S.card) ? "" : "disabled"}>${P.busy ? "Sending to the Solo…" : P.how === "cash" ? `Cash taken £${pounds(due + P.tip)}${plus(P.tip)}` : S.card ? `Charge £${pounds(due + P.tip)}${plus(P.tip)}` : "Checking your card reader…"}</button>`}
      ${links && !started && P.split === 1 && S.card?.linked && !S.card.off ? `<button class="btn alt bigbtn" data-paylink>Request payment by link</button>` : ""}`;
    }
    return `${P.stage === "entry" ? links?.list() ?? "" : ""}<section class="card paycard">${led}${body}</section>
      ${earn && TC.on ? `<button class="btn alt bigbtn" id="payearn">My earnings</button>` : ""}
      <div class="daygrp">Taken today on this device</div><div class="card"><div class="paytot"><div><small>Total</small><b>£${pounds(sum())}</b></div><div><small>Card</small><b>£${pounds(sum("card"))}</b></div><div><small>Cash</small><b>£${pounds(sum("cash"))}</b></div></div>${tipped ? `<p class="note" style="margin:6px 0 0">Includes £${pounds(tipped)} in tips</p>` : ""}
      ${list.slice(-6).reverse().map((x) => `<div class="payrow"><span>${esc(hhmm(x.at))} · ${esc(x.label)}</span><span>${x.how === "cash" ? "Cash" : "Card"}${plus(x.tip)}</span><b>£${pounds(x.pence + (x.tip ?? 0))}</b></div>`).join("")}</div>
      ${S.card && !S.card.off ? `<button class="btn alt sm" id="paycard" style="margin-top:2px">SumUp and Solo settings</button>` : ""}`;
  }
  function wire() {
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    $$("[data-key]").forEach((b) => (b.onclick = () => key(b.dataset.key)));
    $$("[data-split]").forEach((b) => (b.onclick = () => { const s = b.dataset.split; P.split = s === "own" ? s : Number(s); P.ownOn = false; P.own = 0; picking = null; draw(); }));
    $$("[data-pick]").forEach((b) => (b.onclick = () => { picking = b.dataset.pick; draw(); }));
    $$("[data-take]").forEach((b) => (b.onclick = () => { P.how = b.dataset.take; charge(); }));
    const ask = $("#paytipask"); if (ask) ask.onchange = () => { P.ask = ask.checked; try { localStorage.setItem(ASK, P.ask ? "1" : "0"); } catch {} draw(); };
    $$("[data-how]").forEach((b) => (b.onclick = () => { P.how = b.dataset.how; P.err = ""; draw(); }));
    $$("[data-ptip]").forEach((b) => (b.onclick = () => { const t = b.dataset.ptip;
      if (t === "ask" || t === "0") { P.ask = t === "ask"; try { localStorage.setItem(ASK, P.ask ? "1" : "0"); } catch {} }   // remembered for the next passenger; an amount isn't
      P.tip = t === "ask" ? 0 : Number(t); P.err = ""; picking = null; draw(); }));
    links?.wire($("#paybox"));
    on("#payown", () => { P.ownOn = true; draw(); });
    on("#payrest", () => { P.own = left(); draw(); });
    on("#paygo", charge); on("#paycancel", cancel); on("#paysetup", cardSetup); on("#paycard", cardSetup);
    on("#payearn", () => earn.open());
    on("#paynext", () => { P = fresh(); draw(); });
    on("#payreceipt", () => receipt({ pickup: P.job?.pickup, dropoff: P.job?.dropoff, passenger: P.job?.passenger, price_pence: P.total, tip_pence: P.paid.reduce((s, p) => s + (p.tip ?? 0), 0), pickup_at: new Date().toISOString(), paid: P.paid.every((p) => p.how === "cash") ? "cash" : "card" }));
  }
  return { html, wire, start, resume, note };
}
