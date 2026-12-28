// A pickup or destination in two lines at most, wherever a driver reads one. The house number, the street and the postcode always stay; a long building's name
// or the town gives way. shortAddress picks what goes on each line, and the page cuts what's still too wide (.ad in driver-look.css).
// In a job's box a tap opens the map, which has the address in full. Anywhere else (opens: true) a tap on a shortened one shows all of it, and again puts it back.
const LINE = 28;   // about what one line holds on a phone
const POST = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i, COUNTRY = /^(uk|united kingdom|england|great britain|gb)$/i;
const ROAD = /\b(street|st|road|rd|lane|ln|avenue|ave|row|close|drive|way|place|square|crescent|terrace|gardens?|court|hill|grove|mews|walk|parade|embankment|strand|green|parkway|highway|circus|broadway|gate|bridge|quay|wharf|rise|park|mall|yard|croft|boulevard)$/i;
const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** → { whole } when it needs no help, or { pre, key, town, post }: a building's name and the street on the first line, the town and the postcode on the second;
 * low: the street is on the second line, with the postcode, since the building's name fills the first */
export function shortAddress(text) {
  const all = String(text ?? "").replace(/\s+/g, " ").trim(), found = all.match(POST), post = found ? `${found[1]} ${found[2]}`.toUpperCase() : "";
  if (all.length <= LINE) return { whole: all };
  const parts = (found ? all.replace(found[0], ",") : all).split(",").map((p) => p.trim()).filter((p, i, a) => p && !COUNTRY.test(p) && a.findIndex((o) => o.toLowerCase() === p.toLowerCase()) === i);
  for (let i = 0; i < parts.length - 1; i++) if (/^\d+[a-z]?$/i.test(parts[i])) parts.splice(i, 2, `${parts[i]} ${parts[i + 1]}`);   // "12, High Street"
  if (!parts.length) return { whole: all };
  let at = parts.findIndex((p) => /^\d+[a-z]?([-/]\d+[a-z]?)? \D/i.test(p)); if (at < 0) at = parts.findIndex((p, i) => i < 3 && ROAD.test(p) && !/^(flat|unit|apartment|apt|room|suite)\b/i.test(p)); if (at < 0) at = 0;
  const pre = parts.slice(0, at).join(", "); let key = parts[at], town = parts.slice(at + 1).join(", ");
  if (pre && pre.length + key.length + 2 > LINE) return { pre, key, town, post, low: true };
  if (!pre && key.length > LINE) { const cut = key.lastIndexOf(" ", LINE); if (cut > 0) { town = [key.slice(cut + 1), town].filter(Boolean).join(", "); key = key.slice(0, cut); return { pre, key, town, post, split: true }; } }
  return { pre, key, town, post };
}

const open = new Set();   // the ones they opened, kept through the page's redraws
/** The address as html. opens: a tap shows all of it. */
export function address(text, opens = false) {
  const a = shortAddress(text); if (a.whole != null) return `<span class="ad">${e(a.whole)}</span>`;
  const first = a.low ? `<span class="adk">${e(a.pre)}</span>` : `${a.pre ? `<span class="adp">${e(a.pre)},</span> ` : ""}<span class="adk street">${e(a.key)}${!a.split && (a.town || a.post) ? "," : ""}</span>`;
  const next = a.low ? a.key + (a.town && !a.post ? `, ${a.town}` : "") : a.town, full = String(text).trim();
  return `<span class="ad two${opens && open.has(full) ? " all" : ""}"${opens ? ` data-ad="${e(full)}" role="button" tabindex="0" aria-expanded="${open.has(full)}"` : ""}><span class="adl">${first}</span> ${next || a.post ? `<span class="adl">${next ? `<span class="adk${a.low ? " street" : ""}">${e(next)}</span> ` : ""}${a.post ? `<span class="adc">${e(a.post)}</span>` : ""}</span>` : ""}<span class="adf">${e(full)}</span></span>`;
}
function toggle(el) {
  const t = el.dataset.ad, yes = !open.has(t); if (yes) open.add(t); else open.delete(t);
  document.querySelectorAll("[data-ad]").forEach((o) => { if (o.dataset.ad === t) { o.classList.toggle("all", yes); o.setAttribute("aria-expanded", yes); } });
}
globalThis.document?.addEventListener("click", (ev) => { const el = ev.target.closest?.("[data-ad]"); if (el) toggle(el); });
globalThis.document?.addEventListener("keydown", (ev) => { if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches?.("[data-ad]")) { ev.preventDefault(); toggle(ev.target); } });
