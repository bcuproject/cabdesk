// The keypad for naming a price, in place of the phone's own keyboard, which covered the box and the job. It comes up from the bottom with where the
// job goes and what the passenger was told on it, so nothing has to be remembered. Nothing in it opens the phone's keyboard, but for a note to the office.
// A call that comes in shuts it, so the call shows. Opened during a call, about the very job perhaps, it lies over the call's box.
import { address } from "./driver-address.js";

const LOW = 100, HIGH = 999900;   // the prices taken, in pence

/** 1250 → "12.50", 1200 → "12" */
export const plainPounds = (pence) => (pence / 100).toFixed(2).replace(/\.00$/, "");
/** What's typed, in pence, or null when it isn't a price that can be sent */
export const penceOf = (text) => { const p = Math.round(parseFloat(text) * 100); return p >= LOW && p <= HIGH ? p : null; };

/** One key more. fresh: the price was there already, so the first digit starts again. */
export function press(text, key, fresh = false) {
  if (key === "x") return fresh ? "" : text.slice(0, -1);
  const was = fresh ? "" : text;
  if (key === ".") return was.includes(".") ? was : `${was || "0"}.`;
  const now = was === "0" ? key : was + key;
  return /^\d{1,4}(\.\d{0,2})?$/.test(now) ? now : was;
}

/** x: { esc, money, toast, room() → the part of the page above the keyboard (driver-typing.js), calls: the boxes a call shows in } */
export function makeKeypad(x) {
  let box = null, close = () => {};
  /** o: { title, stops: [pickup, …, drop-off], when: the job's date and time, facts, ends: when the offer runs out, text: the price to start with, note: words to start with, or undefined for none,
   * rule: what they must know before they send it, no: { name, go } a button beside Send, send(money) → what the button says, still() → the job can still be priced, typed(text), closed(), done(pence, note) } */
  function open(o) {
    close();
    let text = o.text ?? "", fresh = !!text;
    const from = document.activeElement, key = (k, name = k, label = "") => `<button type="button" data-kp="${k}"${label ? ` aria-label="${label}"` : ""}>${name}</button>`;
    box = document.createElement("div"); box.id = "keypad";
    box.innerHTML = `<div class="kp" role="dialog" aria-modal="true" aria-label="${x.esc(o.title)}">
      <div class="kpj"><div class="kph"><div><b>${x.esc(o.title)}</b>${o.when ? `<time>${x.esc(o.when)}</time>` : ""}</div>${o.ends ? `<span class="left" data-exp="${x.esc(o.ends)}"></span>` : ""}<button type="button" data-kpclose aria-label="Close">✕</button></div>
        <div class="kpr">${o.stops.map((s, i) => `<div><i class="${i === 0 ? "" : i === o.stops.length - 1 ? "e" : "v"}"></i>${address(s, true)}</div>`).join("")}</div>${o.facts ? `<p>${x.esc(o.facts)}</p>` : ""}${o.rule ? `<p class="kpw">${x.esc(o.rule)}</p>` : ""}
        ${o.note === undefined ? "" : `<input maxlength="200" autocomplete="off" enterkeyhint="done" aria-label="Note for the office" placeholder="Add a note (optional)" value="${x.esc(o.note)}">`}</div>
      <div class="kpk"><div class="kpa">${key("less", "−", "£1 less")}<output aria-live="polite"></output>${key("more", "+", "£1 more")}</div>
        <div class="kpn">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => key(n)).join("")}${key(".", ".", "Point")}${key(0)}${key("x", "⌫", "Delete")}</div>
        <div class="kpf">${o.no ? `<button type="button" class="btn alt" data-kpno>${x.esc(o.no.name)}</button>` : ""}<button type="button" class="btn brick kpg"></button></div></div></div>`;
    const el = box, out = el.querySelector("output"), go = el.querySelector(".kpg"), note = el.querySelector("input");
    const show = () => {
      const p = penceOf(text); out.textContent = `£${text || "0"}`; out.className = !text ? "none" : fresh ? "fresh" : "";
      go.disabled = p == null; go.textContent = p == null ? (text ? "£1 to £9,999" : "Type your price") : o.send(x.money(p));
    };
    const set = (t) => { text = t; fresh = false; o.typed?.(text); show(); };
    const hit = (k) => k === "less" || k === "more" ? set(plainPounds(Math.min(HIGH, Math.max(LOW, Math.round((parseFloat(text) || 0) * 100) + (k === "more" ? 100 : -100))))) : set(press(text, k, fresh));
    const send = () => { const p = penceOf(text); if (p == null) return; const words = note?.value.trim() ?? ""; close(); o.done(p, words); };
    // a keyboard plugged into a tablet still works
    const typed = (e) => {
      if (e.key === "Escape") { e.preventDefault(); return close(); }
      if (e.target === note) { if (e.key === "Enter") { e.preventDefault(); note.blur(); } return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[\d.]$/.test(e.key)) hit(e.key); else if (e.key === "Backspace") hit("x"); else if (e.key === "Enter" && !e.target.closest?.("[data-kp],[data-kpclose],[data-kpno],[data-ad]")) send(); else return;
      e.preventDefault();
    };
    // typing a note: the box stands on top of the phone's keyboard, without its own keys, so Send is in sight
    const fit = () => { const on = !!note && document.activeElement === note; el.style.bottom = on ? `${Math.max(0, innerHeight - x.room().h - x.room().top)}px` : ""; el.classList.toggle("noting", on); };
    const rings = new MutationObserver((all) => { if (all.some((m) => m.oldValue !== null && !m.target.hidden)) close(); });
    x.calls.forEach((c) => rings.observe(c, { attributeFilter: ["hidden"], attributeOldValue: true }));
    const look = setInterval(() => { if (o.still()) return; close(); x.toast("Sorry, you can't price that job any more", true); }, 1000);
    close = () => { clearInterval(look); rings.disconnect(); document.removeEventListener("keydown", typed, true); document.removeEventListener("typing-room", fit); el.remove(); box = null; close = () => {}; if (from?.isConnected) from.focus({ preventScroll: true }); o.closed?.(); };
    el.onclick = (e) => { const k = e.target.closest("[data-kp]")?.dataset.kp; if (k) hit(k); else if (e.target.closest("[data-kpno]")) { close(); o.no.go(); } else if (e.target === el || e.target.closest("[data-kpclose]")) close(); };
    go.onclick = send; document.addEventListener("keydown", typed, true); document.addEventListener("typing-room", fit);
    document.body.append(el); show(); go.focus({ preventScroll: true });
  }
  return { open, close: () => close(), on: () => !!box };
}
