// One box for each job, the same for every kind of job, on a phone, on a tablet and in both looks: what's happening, when, the money, from and to,
// who, then what to do next. Each thing is said once. The job they're on (or the next one) shows its buttons; a later one keeps them under Options.
// Tapping the pickup or the destination shows it on the map with the way there (driver-jobmap.js).
import { address } from "./driver-address.js";
import { noteButton } from "./driver-note.js";
import { icon } from "./driver-panel.js";

const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** A small button with a drawing over its name. el: "a" for a link. */
export const jobTile = (ic, name, attrs = "", el = "button") => `<${el} class="jxt" ${attrs}>${icon(ic)}<span>${e(name)}</span></${el}>`;
export const jobGo = (name, attrs, main = true) => `<button class="btn ${main ? "brick" : "alt"} bigbtn" ${attrs}>${e(name)}</button>`;
export const people = (n, bags) => [`${n ?? 1} ${(n ?? 1) === 1 ? "person" : "people"}`, bags ? `${bags} bag${bags === 1 ? "" : "s"}` : ""];

/** job: the job's id, for its options and its places on the map. status, tone ("now", "next", "" or "done"), when, price: in words. from: whose job it is, and its number.
 * route: { pickup, vias, dropoff, vip }. facts: words in one line. notes: text, behind an i (driver-note.js). extra, go, tiles, foot: html. go: the big buttons. shut: keep the buttons under Options. open: they opened them. */
export function jobBox({ job, attrs = "", cls = "", status, tone = "", when = "", price = "", from = "", route = {}, facts = [], notes = "", extra = "", go = "", tiles = "", foot = "", shut = false, open = false }) {
  const place = (to, text, label) => `<button class="jxp ${to}" data-jobmap="${e(job)}" data-to="${to}" aria-label="${label}: ${e(text)}. Show it on the map, to navigate"><i></i><span><small>${label}<em>${icon("pin")}Navigate</em></small><b>${address(text)}</b></span></button>`;
  const said = facts.filter(Boolean), i = noteButton(job, notes), more = `${extra}${go ? `<div class="jxg">${go}</div>` : ""}${tiles ? `<div class="jxts">${tiles}</div>` : ""}${foot ? `<p class="jxf">${foot}</p>` : ""}`;
  return `<div class="card jx ${tone} ${cls}" ${attrs}>
    <div class="jxh"><div><span class="jxs">${e(status)}</span>${when ? `<b class="jxw">${e(when)}</b>` : ""}${from ? `<small>${e(from)}</small>` : ""}</div>${i ? `<div class="jxhr">${i}` : ""}${price ? `<b class="jxm${price.length > 9 ? " words" : ""}">${e(price)}</b>` : ""}${i ? "</div>" : ""}</div>
    <div class="jxr">${route.vip ? `<p>VIP job</p>` : `${route.pickup ? place("pickup", route.pickup, "Pickup") : ""}${(route.vias ?? []).map((v, i) => `<div class="jxp via"><i></i><span><small>Stop ${i + 1}</small><b>${address(v, true)}</b></span></div>`).join("")}${route.dropoff ? place("dropoff", route.dropoff, "Destination") : ""}`}</div>
    ${said.length ? `<div class="jxd">${said.map((f) => `<span>${e(f)}</span>`).join("")}</div>` : ""}
    ${!more ? "" : shut ? `<details class="jxo" data-j="${e(job)}" ${open ? "open" : ""}><summary>Options${icon("set")}</summary>${more}</details>` : more}</div>`;
}
/** A finished job: one short box. */
export const doneBox = ({ job, when, price, pickup, dropoff, status, go = "" }) => `<div class="card jx done" id="job-${e(job)}"><div class="jxh"><div><span class="jxs">${e(status)}</span><b class="jxw">${e(when)}</b></div><b class="jxm">${e(price)}</b></div>
    <p class="jxe">${e([pickup, dropoff].filter(Boolean).join(" to ") || "VIP job")}</p>${go}</div>`;
/** Every job in order: the one they're on, the ones straight after it, then by time. items: [{ now, follow, at, html(full) }]. busy: something else is going on now. */
export function jobOrder(items, busy = false) {
  const rank = (i) => i.now ? 0 : i.follow ? 1 : 2, all = [...items].sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? new Date(a.at) - new Date(b.at) : 0));
  const on = busy || all.some((i) => i.now), full = (i, n) => i.now || (!on && n === 0), out = all.map((i, n) => ({ now: full(i, n), html: i.html(full(i, n)) }));
  return { now: out.filter((o) => o.now).map((o) => o.html).join(""), later: out.filter((o) => !o.now).map((o) => o.html).join("") };
}
