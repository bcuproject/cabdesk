// Taps in the driver app. A button lights up as the finger lands on it, and shows it's working while it waits for the signal.
// The page is drawn again whenever something new comes in. On a touch screen a tap goes to whatever is under the finger as it lifts, so a job landing
// mid-tap used to move the list and Accept went to a different job. Now the page waits for the finger, and a tap never lands on a button that wasn't there when it began.

const CONTROL = "button,a[href],summary,label,input,select,textarea,[role=button]";
const HOLD = 1000, AFTER = 80;   // the longest a finger on the screen keeps the page from being drawn, and how long after it lifts the tap may still come
const ECHO = 700;                // the browser's own tap, for a key that has already been pressed here

const control = (el) => el?.closest?.(CONTROL) ?? null;
/** The same button, drawn again? By what it's for, not what it says. */
const same = (a, b) => a === b || (!!a && !!b && a.tagName === b.tagName && a.id === b.id && a.getAttribute("href") === b.getAttribute("href") && JSON.stringify(a.dataset) === JSON.stringify(b.dataset));

/** x: { drawn: selector of what draw() makes again, boxes: selector of what pops up over the page, keys: selector of the keypads' keys, draw(),
 * landed(button) as a finger lands on one, tapped(button) as it's tapped } */
export function makeTouch(x) {
  const downs = new Map();   // each finger that's down: the button under it, and the boxes that weren't showing
  let holding = false, late = false, timer = null, pressed = null;
  const free = () => { clearTimeout(timer); holding = false; };
  const flush = () => { if (late && !holding) { late = false; x.draw(); } };

  document.addEventListener("pointerdown", (e) => {
    const on = control(e.target);
    if (e.isPrimary) downs.clear();   // the first finger: nothing's left from a tap that never came
    downs.set(e.pointerId, { on, shut: [...document.querySelectorAll(x.boxes)].filter((b) => b.hidden) });
    if (on) { on.classList.add("tapped"); x.landed?.(on); }
    if (e.target.closest?.(x.drawn)) { clearTimeout(timer); holding = true; timer = setTimeout(() => { free(); flush(); }, HOLD); }
  }, { capture: true, passive: true });

  function lifted(e) {
    const d = downs.get(e.pointerId); if (!d) return;
    d.on?.classList.remove("tapped");
    if (e.type === "pointercancel") { downs.delete(e.pointerId); free(); setTimeout(flush); return; }   // it was a scroll
    if (holding) { clearTimeout(timer); timer = setTimeout(() => { free(); flush(); }, AFTER); }
    // Two thumbs on a keypad: when they overlap, the browser gives no tap for either. So a key counts as its finger lifts.
    if (e.pointerType !== "touch" || !d.on?.matches(x.keys)) return;
    const now = control(document.elementFromPoint(e.clientX, e.clientY));
    if (now && !now.disabled && same(now, d.on)) { pressed = { id: e.pointerId, key: d.on, at: e.timeStamp }; x.tapped?.(now); now.click(); }
  }
  document.addEventListener("pointerup", lifted, true);
  document.addEventListener("pointercancel", lifted, true);

  document.addEventListener("click", (e) => {
    const on = control(e.target);
    if (e.isTrusted) {
      const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); free(); setTimeout(flush); };
      if (pressed && (e.pointerId > 0 ? e.pointerId === pressed.id : e.timeStamp - pressed.at < ECHO) && same(on, pressed.key)) { pressed = null; return stop(); }
      const d = downs.get(e.pointerId); downs.delete(e.pointerId);   // none: a keyboard, or a label passing its tap on
      if (d && on && !same(on, d.on) && (d.on || d.shut.some((b) => b.contains(on)))) return stop();
      if (d && on) x.tapped?.(on);   // once: not again as a label passes it on
    }
    free(); setTimeout(() => { flush(); waiting(on); });
  }, true);

  /** Switched off by its own tap: it's waiting for an answer */
  function waiting(b) {
    if (!b?.isConnected || !b.matches("button:disabled")) return;
    b.classList.add("waiting");
    const o = new MutationObserver(() => { if (!b.disabled) { b.classList.remove("waiting"); o.disconnect(); } });
    o.observe(b, { attributeFilter: ["disabled"] });
  }

  return {
    /** Is a finger on what's about to be drawn again? Then it's drawn as soon as the tap is done. */
    hold: () => (late = holding),
  };
}
