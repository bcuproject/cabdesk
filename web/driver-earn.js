// The driver's earnings report (090): today, this week, this month and the tax year, filled in by themselves from finished firm jobs, General
// Dispatcher jobs, the Pay screen and own bookings. The server puts it together (taxicode_earnings); this shows it, sends it what only the
// app knows (payments, and that a dispatcher's job is done), and lets the driver add tips, costs and miles, or put a line right.
// What's sent is an amount, a time and a job's id. Never a passenger or an address, and no firm sees any of it.
import { pence } from "./lib.js";

const KINDS = [["firm", "Firm jobs"], ["gd", "Dispatcher jobs"], ["street", "Street jobs"], ["own", "Your own bookings"], ["hand", "Typed in by you"]];
const VIEWS = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["year", "Tax year"]];
const MOST = 500, SLOW = 6e5;   // rows kept without signal, and the longest wait before trying again

// ---------- days: "2026-07-06", London's ----------
export const londonDay = (t = Date.now()) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const noon = (day) => new Date(`${day}T12:00:00Z`), iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (day, n) => { const d = noon(day); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const words = (day, o) => noon(day).toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
/** The day, Monday to Sunday week, month or tax year (6 April to 5 April) that a day is in. */
export function period(view, day) {
  const [y, m] = day.split("-").map(Number);
  if (view === "week") { const from = addDays(day, -((noon(day).getUTCDay() + 6) % 7)); return { from, to: addDays(from, 6) }; }
  if (view === "month") return { from: `${day.slice(0, 8)}01`, to: iso(new Date(Date.UTC(y, m, 0, 12))) };
  if (view === "year") { const s = day.slice(5) >= "04-06" ? y : y - 1; return { from: `${s}-04-06`, to: `${s + 1}-04-05` }; }
  return { from: day, to: day };
}
/** What it's called on screen. */
export function named(view, { from, to }, today = londonDay()) {
  if (view === "day") return from === today ? "Today" : from === addDays(today, -1) ? "Yesterday" : words(from, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  if (view === "week") return from <= today && today <= to ? "This week" : `${words(from, { day: "numeric", month: "short" })} to ${words(to, { day: "numeric", month: "short", year: "numeric" })}`;
  if (view === "month") return words(from, { month: "long", year: "numeric" });
  return `${from.slice(0, 4)}/${to.slice(2, 4)}`;
}
const NUM = ["jobs", "fares", "tips", "costs", "miles", "card", "cash", "no_fare", ...KINDS.map(([k]) => k)];
export const total = (days) => Object.fromEntries(NUM.map((k) => [k, Math.round(days.reduce((n, d) => n + Number(d[k] ?? 0), 0) * 10) / 10]));
/** The bars: each day of a week or month, each calendar month of a tax year. go: the period a tap opens. */
export function bars(view, { from, to }, days) {
  const by = new Map(), key = (day) => (view === "year" ? day.slice(0, 7) : day), out = [];
  for (const d of days) by.set(key(d.day), (by.get(key(d.day)) ?? 0) + Number(d.fares) + Number(d.tips));
  for (let day = from; day <= to; day = addDays(day, 1)) if (out.at(-1)?.key !== key(day)) out.push({ key: key(day), day, pence: by.get(key(day)) ?? 0,
    label: view === "year" ? words(day, { month: "narrow" }) : view === "week" ? words(day, { weekday: "short" }) : String(+day.slice(8)),
    name: view === "year" ? words(day, { month: "long", year: "numeric" }) : words(day, { weekday: "long", day: "numeric", month: "long" }) });
  return out;
}
export function csv(days) {
  const q = (v) => `"${String(v ?? "").replace(/^([=+\-@\t])/, "'$1").replace(/"/g, '""')}"`, gbp = (p) => (Number(p) / 100).toFixed(2), t = total(days);
  const line = (name, d, note) => [name, d.jobs, ...KINDS.map(([k]) => gbp(d[k])), gbp(d.fares), gbp(d.tips), gbp(d.costs), d.miles, gbp(d.card), gbp(d.cash), note].map(q).join(",");
  return ["Date,Jobs," + [...KINDS.map(([, n]) => n), "All fares", "Tips", "Costs"].map((n) => q(`${n} (£)`)).join(",") + ',Miles,"Taken by card (£)","Taken in cash (£)",Note',
    ...days.map((d) => line(d.day, d, d.note)), line("Total", t, "")].join("\r\n");
}

/** add(row): { id, kind: "pay", at, pence, tip?, how, fare, cab, line, card } or { id, kind: "job", at, pence }; tip is on top of pence.
    x: { api, TC, S, esc, money, hhmm, toast, draw, keep (driver-keep.js), save(file) } */
export function makeEarn({ api, TC, S, esc, money, hhmm, toast, draw, keep, save }) {
  const cash = (p) => money(p) || "£0", whole = (p) => (p < 100000 ? cash(p) : cash(Math.round(p / 100) * 100));   // whole: no pennies from £1,000, to fit

  // ---------- what the app sends: kept until the server has it ----------
  let sending = null, next = 0, slow = 30000;
  const queue = () => keep.get("earn") ?? [];
  function add(row) { if (!TC.on) return; keep.set("earn", [...queue(), row].slice(-MOST)); next = 0; flush(); }
  function flush(now = false) {
    if (sending) return sending;
    const rows = queue().slice(0, 100); if (!TC.on || !rows.length || (!now && Date.now() < next)) return Promise.resolve();
    return sending = api("earn_add", { rows }).then((r) => {
      if (!r?.ok) throw 0;
      const gone = new Set(rows.map((x) => x.id)), left = queue().filter((x) => !gone.has(x.id));
      left.length ? keep.set("earn", left) : keep.drop("earn");
      slow = 30000; S.toolsAt = 0;   // the Me tab's figures are asked for again
    }).catch(() => { next = Date.now() + slow; slow = Math.min(slow * 2, SLOW); }).finally(() => { sending = null; if (queue().length && Date.now() >= next) flush(); });
  }

  // ---------- the Me tab ----------
  function card(l) {
    const box = (name, view, v) => `<button class="eabox" data-earn="${view}"><small>${name}</small><b>${whole(v.fares_pence + v.tips_pence)}</b><span>${v.jobs} job${v.jobs === 1 ? "" : "s"}</span></button>`;
    if (l.missing) return `<div class="card"><h2>My earnings</h2><p class="note">Your earnings can't be shown just now. They're safe on TaxiCode. Please try again in a minute.</p></div>`;
    return `<div class="card"><h2>My earnings</h2>${l.today ? `<div class="eaboxes">${box("Today", "day", l.today)}${box("This week", "week", l.week)}${box("This month", "month", l.month)}</div>` : ""}
      <p class="note">Your finished jobs and what you take on the Pay screen fill in by themselves. Only you see this.</p>
      <div class="big2"><button class="btn alt" data-earnadd>Add tips or costs</button><button class="btn brick" data-earn="week">See my reports</button></div></div>`;
  }
  function wire(root) {
    root.querySelectorAll("[data-earn]").forEach((b) => (b.onclick = () => open(b.dataset.earn)));
    root.querySelectorAll("[data-earnadd]").forEach((b) => (b.onclick = () => addDialog(londonDay())));
  }

  // ---------- the report ----------
  async function open(view = "day", day = londonDay()) {
    const dlg = document.createElement("dialog"), today = londonDay(); let data = null, asked = 0, bad = "";
    dlg.className = "earn"; document.body.append(dlg); dlg.addEventListener("close", () => { dlg.remove(); draw(); }); dlg.showModal();
    const show = () => { dlg.innerHTML = html(view, period(view, day), data, bad, today); hook(); };
    async function load() {
      const n = ++asked, p = period(view, day); data = null; bad = ""; show();
      await flush(true);
      try { const r = await api("earn_list", p); if (n === asked) data = r; } catch (e) { if (n === asked) bad = e.message; }
      if (n === asked && dlg.isConnected) show();
    }
    function hook() {
      const all = (q, f) => dlg.querySelectorAll(q).forEach((b) => (b.onclick = () => f(b)));
      all("[data-view]", (b) => { view = b.dataset.view; load(); });
      all("[data-go]", (b) => { const p = period(view, day); day = b.dataset.go === "-1" ? addDays(p.from, -1) : addDays(p.to, 1); if (day > today) day = today; load(); });
      all("[data-bar]", (b) => { if (b.dataset.bar > today) return; view = view === "year" ? "month" : "day"; day = b.dataset.bar; load(); });
      all("[data-item]", (b) => fixDialog(data.items.find((i) => i.item === b.dataset.item), load));
      all("[data-log]", async (b) => { if (!confirm("Delete what you typed in?")) return; b.disabled = true; try { const r = await api("log_remove", { id: b.dataset.log }); if (r.tools) S.tools = r.tools; load(); } catch (e) { toast(e.message, true); b.disabled = false; } });
      all("[data-again]", load); all("[data-close]", () => dlg.close());
      all("[data-more]", () => addDialog(view === "day" ? day : today, load));
      all("[data-csv]", () => { const p = period(view, day); save(new File(["\ufeff" + csv(data.days)], `earnings-${p.from}-to-${p.to}.csv`, { type: "text/csv" })); });
    }
    load();
  }

  function html(view, p, data, bad, today) {
    const head = `<div class="payseg" role="group" aria-label="Report">${VIEWS.map(([v, n]) => `<button data-view="${v}" class="${v === view ? "on" : ""}" aria-pressed="${v === view}">${n}</button>`).join("")}</div>
      <div class="eanav"><button class="btn alt sm" data-go="-1" aria-label="Earlier">‹</button><h2>${esc(named(view, p, today))}</h2><button class="btn alt sm" data-go="1" aria-label="Later" ${p.to >= today ? "disabled" : ""}>›</button></div>`;
    const foot = (more, main = "") => `<div class="dlgacts">${main}<button class="btn alt" data-close>Close</button>${more}</div>`;
    if (bad) return `${head}<p class="err" role="alert">${esc(bad)}</p>${foot(`<button class="btn brick" data-again>Try again</button>`)}`;
    if (!data) return `${head}<p class="empty">Loading…</p>${foot("")}`;
    const t = total(data.days), made = t.fares + t.tips, kinds = KINDS.filter(([k]) => t[k]), waiting = queue().length;
    const row = (a, b, c = "") => `<div class="earow${c}"><span>${a}</span><b>${b}</b></div>`;
    const typed = data.days.filter((d) => d.typed);
    return `${head}
      <div class="payled"><div><small>Made</small><span>${t.jobs} job${t.jobs === 1 ? "" : "s"}</span></div><output>£${(made / 100).toFixed(2)}</output></div>
      ${waiting ? `<p class="banner">No signal: ${waiting} fare${waiting === 1 ? " is" : "s are"} still on this device and will be added when there is.</p>` : ""}
      ${t.no_fare ? `<p class="banner">${t.no_fare} job${t.no_fare === 1 ? " has" : "s have"} no fare yet.${view === "year" ? "" : " Tap it in the list to put the fare in."}</p>` : ""}
      ${view === "day" || !made ? "" : chart(view, p, data.days, today)}
      <div class="ealist">${kinds.map(([k, n]) => row(n, cash(t[k]))).join("")}${t.tips ? row("Tips", cash(t.tips)) : ""}
      ${t.costs ? row("Costs", `−${cash(t.costs)}`) + row("Left after costs", `${made < t.costs ? "−" : ""}${cash(Math.abs(made - t.costs))}`, " sum") : ""}${t.miles ? row("Miles", t.miles.toLocaleString("en-GB")) : ""}</div>
      ${t.card || t.cash ? `<p class="note">Taken by you on the Pay screen: ${cash(t.card)} card, ${cash(t.cash)} cash.</p>` : ""}
      ${typed.length ? `<p class="note">${view === "day" ? "You typed this day's fares in yourself, so those are used." : `You typed the fares in yourself for ${typed.length} day${typed.length === 1 ? "" : "s"}, so those are used.`}</p>` : ""}
      ${data.items ? list(view, data) : ""}
      ${foot(`${data.days.length ? `<button class="btn alt" data-csv>Download</button>` : ""}`, `<button class="btn brick" data-more>Add tips or costs</button>`)}`;
  }

  /** One bar a day (or month), one colour. A tap opens it; the highest has its amount on it, the rest are in the list or a tap away. */
  function chart(view, p, days, today) {
    const bs = bars(view, p, days), top = Math.max(...bs.map((b) => b.pence)), best = bs.find((b) => b.pence === top);
    return `<div class="eachart ${view}" role="group" aria-label="Made each ${view === "year" ? "month" : "day"}">${bs.map((b, i) => `<button data-bar="${b.day}" ${b.day > today ? "disabled" : ""} aria-label="${esc(b.name)}: ${cash(b.pence)}" title="${esc(b.name)}: ${cash(b.pence)}">
      <span class="eaw"><span class="eab" style="height:${b.pence ? Math.max(3, Math.round(100 * b.pence / top)) : 0}%">${b === best ? `<em class="${i < bs.length * .12 ? "l" : i > bs.length * .88 ? "r" : ""}">${cash(b.pence)}</em>` : ""}</span></span><small>${view !== "month" || i % 7 === 0 ? b.label : ""}</small></button>`).join("")}</div>`;
  }
  const NAMES = { gd: "Dispatcher job", street: "Street job", own: "Own booking" };
  const nameOf = (i) => (i.kind === "firm" ? `${i.name} ${i.ref ?? ""}${i.outcome === "no_show" ? " (no-show)" : i.outcome === "cancel_fee" ? " (cancelled)" : ""}` : NAMES[i.kind]);
  function list(view, data) {
    const when = (d) => (view === "day" ? "" : `${words(d, { weekday: "short", day: "numeric", month: "short" })} · `);
    const items = data.items.map((i) => `<button class="blk eait${i.off || i.typed ? " off" : ""}" data-item="${esc(i.item)}"><span><b>${esc(nameOf(i))}</b><small>${when(i.day)}${esc(hhmm(i.at))}${i.how ? ` · ${esc(i.how)}` : ""}${i.off ? " · not counted" : i.typed ? " · in what you typed" : i.changed ? " · changed by you" : ""}</small></span><b>${i.pence == null ? "Add fare" : `${cash(i.pence)}${i.tip ? `<small>+ ${cash(i.tip)} tip</small>` : ""}`}</b></button>`);
    const logs = data.logs.map((l) => `<div class="blk eait"><span><b>Typed in by you</b><small>${when(l.day)}${[l.fares ? `fares ${cash(l.fares)}` : "", l.tips ? `tips ${cash(l.tips)}` : "", l.costs ? `costs ${cash(l.costs)}` : "", Number(l.miles) ? `${l.miles} miles` : "", l.note ? esc(l.note) : ""].filter(Boolean).join(" · ")}</small></span><button class="btn alt sm" data-log="${esc(l.id)}">Delete</button></div>`);
    if (!items.length && !logs.length) return `<p class="note">Nothing here yet. Finished jobs and payments show up by themselves.</p>`;
    return view === "month" ? `<details><summary>Every job (${items.length + logs.length})</summary>${items.join("")}${logs.join("")}</details>` : `<div class="daygrp">Every job</div>${items.join("")}${logs.join("")}`;
  }

  // ---------- putting it right, and adding what the app can't know ----------
  function form(inside, onSave) {
    const dlg = document.createElement("dialog"); dlg.innerHTML = `<form method="dialog">${inside}<p class="err" role="alert"></p><div class="dlgacts"><button type="button" class="btn alt" data-x>Close</button><button class="btn brick" value="save">Save</button></div></form>`;
    document.body.append(dlg); dlg.addEventListener("close", () => dlg.remove()); dlg.showModal();
    const f = dlg.querySelector("form"), go = async (b, why) => { b.disabled = true; try { await onSave(f, why); dlg.close(); } catch (e) { f.querySelector(".err").textContent = e.message; b.disabled = false; } };
    f.querySelector("[data-x]").onclick = () => dlg.close();
    f.onsubmit = (ev) => { ev.preventDefault(); go(ev.submitter ?? f.querySelector("[value=save]"), "save"); };
    f.querySelectorAll("[data-do]").forEach((b) => (b.onclick = () => go(b, b.dataset.do)));
  }
  function fixDialog(i, after) {
    form(`<h2>${esc(nameOf(i))}</h2><p class="r">${esc(words(i.day, { weekday: "short", day: "numeric", month: "short" }))} ${esc(hhmm(i.at))}</p>
      <label class="f">The fare £<input name="amt" inputmode="decimal" value="${i.pence == null ? "" : (i.pence / 100).toFixed(2)}"></label>
      <p class="note">This changes only your own report.${i.kind === "firm" ? " If the firm's pay is wrong, tell the firm." : ""}</p>
      <button type="button" class="btn alt bigbtn" data-do="${i.off ? "on" : "off"}">${i.off ? "Count it again" : "Don't count this"}</button>${i.changed ? `<button type="button" class="btn alt bigbtn" data-do="undo">Undo my change</button>` : ""}`, async (f, why) => {
      const typed = f.amt.value.trim(), kept = i.changed ? i.pence : null;
      if (why === "save" && !/^£?\d[\d,]*(\.\d{0,2})?$/.test(typed)) throw new Error("Type the amount, like 24.50");
      const now = why === "save" ? (pence(typed) === i.pence ? kept : pence(typed)) : why === "undo" ? null : kept;
      const r = await api("earn_fix", { item: i.item, off: why === "off" || (why !== "on" && i.off), pence: now }); if (r.tools) S.tools = r.tools;
      toast("Saved"); after();
    });
  }
  function addDialog(day, after) {
    const box = (name, label) => `<label class="f">${label}<input name="${name}" inputmode="decimal"></label>`;
    form(`<h2>Add tips, costs or miles</h2><label class="f">Day<input type="date" name="day" required value="${day}" max="${londonDay()}"></label>
      <div class="row2" style="margin-top:8px">${box("tips", "Tips £")}${box("costs", "Costs £ (fuel, charging…)")}</div>
      <div class="row2" style="margin-top:8px">${box("miles", "Miles driven")}${box("fares", "Other fares £")}</div>
      <label class="f" style="margin-top:8px">Note (optional)<input name="note" maxlength="200"></label>
      <p class="note">Your jobs and the Pay screen are already in. Put a fare here only if it was taken without the app.</p>`, async (f) => {
      const p = (v) => { const s = v.trim().replace(/[£,\s]/g, ""); if (s && !/^\d+(\.\d*)?$|^\.\d+$/.test(s)) throw new Error("Check the amounts."); return Math.round((parseFloat(s) || 0) * 100); };
      const r = await api("log_add", { on_top: true, day: f.day.value, jobs: p(f.fares.value) ? 1 : 0, fares_pence: p(f.fares.value), tips_pence: p(f.tips.value), costs_pence: p(f.costs.value), miles: p(f.miles.value) / 100, note: f.note.value });
      if (r.tools) S.tools = r.tools; toast("Added to your earnings"); after ? after() : draw();
    });
  }
  return { add, flush, waiting: () => queue().length, card, wire, open };
}
