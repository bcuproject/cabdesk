// A job to quote for, as a low block on the Quotes page, so several fit on the screen: when, where, how many, and a button that opens the keypad (driver-keypad.js),
// where the price is named and the rest is said. The same for the office's price requests and for passengers' (driver-inbox.js). Blue waits for their price, green has been sent.
import { address } from "./driver-address.js";

const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const PARTS = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/London" });
const DAY = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/London" });

/** How many midnights away it is, by the UK's clock: "today", "tomorrow", "5 days" */
export function daysOff(iso, now = Date.now()) {
  const n = Math.round((Date.parse(DAY.format(new Date(iso))) - Date.parse(DAY.format(now))) / 864e5); return n <= 0 ? "today" : n === 1 ? "tomorrow" : `${n} days`;
}
/** The date and time on one line, as they're said, and how far off that is: ["30th Sep 9.30pm", "(5 days)"]. Within the hour, only how long there is. */
function when(iso, asap) {
  const m = Math.round((new Date(iso) - Date.now()) / 6e4); if (asap || m <= 0) return ["Now"]; if (m < 60) return [`In ${m} min`];
  const p = Object.fromEntries(PARTS.formatToParts(new Date(iso)).map((q) => [q.type, q.value])), n = Number(p.day), th = n > 10 && n < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th", h = Number(p.hour);
  return [`${n}${th} ${p.month.slice(0, 3)} ${h % 12 || 12}.${p.minute}${h < 12 ? "am" : "pm"}`, `(${daysOff(iso)})`];
}
export const whenLong = (iso, asap = false) => when(iso, asap).join(" ");
/** tone: wait, sent or none. attrs: html. stops: [pickup, …, drop-off], or none for a VIP job. tags, facts: words. more: html under them. button: { name, small, attrs, go: it's the one to press } */
export function quoteBlock({ tone, attrs = "", iso, asap, stops, tags = [], facts = [], more = "", button }) {
  const [on, off] = when(iso, asap);
  return `<div class="card qb ${tone ? `q${tone}` : ""}" ${attrs}><b class="qbt">${e(on)}${off ? ` <small>${e(off)}</small>` : ""}</b>
    <div class="ibr">${stops ? stops.map((s, i) => `<div><i class="${i === 0 ? "" : i === stops.length - 1 ? "e" : "v"}"></i><span>${address(s, true)}</span></div>`).join("") : "<div><i></i><span>VIP job</span></div>"}</div>
    <div class="qbm"><div class="qbf">${tags.map((t) => `<i>${e(t)}</i>`).join("")}${facts.filter(Boolean).map((f) => `<span>${e(f)}</span>`).join(" · ")}</div>
      ${button ? `<button class="btn ${button.go ? "brick" : "alt"}" ${button.attrs}>${e(button.name)}${button.small ? `<small>${e(button.small)}</small>` : ""}</button>` : ""}</div>${more}</div>`;
}
