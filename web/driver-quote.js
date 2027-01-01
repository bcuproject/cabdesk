// A job to quote for, as a low block on the Quotes page, so several fit on the screen: when, where, how many, and a button that opens the keypad (driver-keypad.js),
// where the price is named and the rest is said. The same for the office's price requests and for passengers' (driver-inbox.js). Blue waits for their price, green has been sent.
import { address } from "./driver-address.js";
import { hhmm } from "./lib.js";

const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const PARTS = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });

/** The date and time on one line, as they're said: "30th March 9.30 pm". Within the hour, how long there is. */
export function whenLong(iso, asap = false) {
  const m = Math.round((new Date(iso) - Date.now()) / 6e4); if (asap || m <= 0) return "Now"; if (m < 60) return `In ${m} min`;
  const on = (t) => PARTS.format(t), p = Object.fromEntries(PARTS.formatToParts(new Date(iso)).map((q) => [q.type, q.value])), n = Number(p.day), th = n > 10 && n < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  const [h, min] = hhmm(iso).split(":");
  return `${on(new Date(iso)) === on(new Date()) && m < 1440 ? "Today" : `${n}${th} ${p.month}`} ${h % 12 || 12}.${min} ${h < 12 ? "am" : "pm"}`;
}
/** tone: wait, sent or none. attrs: html. stops: [pickup, …, drop-off], or none for a VIP job. tags, facts: words. more: html under them. button: { name, small, attrs, go: it's the one to press } */
export function quoteBlock({ tone, attrs = "", iso, asap, stops, tags = [], facts = [], more = "", button }) {
  return `<div class="card qb ${tone ? `q${tone}` : ""}" ${attrs}><b class="qbt">${e(whenLong(iso, asap))}</b>
    <div class="qbm"><div><div class="ibr">${stops ? stops.map((s, i) => `<div><i class="${i === 0 ? "" : i === stops.length - 1 ? "e" : "v"}"></i><span>${address(s, true)}</span></div>`).join("") : "<div><i></i><span>VIP job</span></div>"}</div>
      <div class="qbf">${tags.map((t) => `<i>${e(t)}</i>`).join("")}${facts.filter(Boolean).map(e).join(" · ")}</div></div>
      ${button ? `<button class="btn ${button.go ? "brick" : "alt"}" ${button.attrs}>${e(button.name)}${button.small ? `<small>${e(button.small)}</small>` : ""}</button>` : ""}</div>${more}</div>`;
}
