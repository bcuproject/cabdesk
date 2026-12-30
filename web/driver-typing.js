// Typing on a phone or tablet: the box being typed in and its Save button stay above the on-screen keyboard. The browser centres a dialog on the whole
// screen, keyboard or not, so half the form was under it. While a box is typed in, its dialog moves to the top, into the part that shows, and scrolls
// inside it with its buttons kept at the bottom (driver-app.html has dialog.typing).
// How much shows: a browser makes visualViewport smaller, and the Android app makes the whole page smaller. Some full screen browsers say nothing at all:
// then the keyboard is taken to cover just over half the screen. Nothing here runs on a computer with a mouse.
const TEXT = 'textarea, input:not([type="checkbox"],[type="radio"],[type="file"],[type="date"],[type="time"],[type="datetime-local"],[type="month"],[type="range"],[type="button"],[type="submit"],[type="hidden"])';
const GUESS = 0.55, WAIT = 700;

/** keys: our own small keyboard (small-keys.js), which says how tall it is */
export function makeTyping(keys = null) {
  const view = globalThis.visualViewport, apple = /iphone|ipad|ipod|macintosh/i.test(navigator.userAgent), windows = /windows/i.test(navigator.userAgent);
  let box = null, since = 0, off = 0, timer = 0, pad = null, full = { w: 0, h: 0 };
  const shows = () => view && view.scale < 1.05 ? { top: view.offsetTop, h: Math.min(view.height, innerHeight) } : { top: 0, h: innerHeight };
  // the height with no keyboard: kept from before the typing began. Turned round while typing, it isn't known, so what shows now is believed.
  const rest = () => { const h = shows().h; if (full.w !== innerWidth || h > full.h) full = { w: innerWidth, h }; };

  /** The part of the page that can be seen above the keyboard: {top, h} */
  function room() {
    if (box && keys?.fits(box)) return { top: 0, h: innerHeight - keys.height() };
    const r = shows(); rest();
    if (!box || r.h < full.h - 100) return r;
    return !apple && !windows && Date.now() - since >= WAIT ? { top: 0, h: Math.round(innerHeight * (1 - GUESS)) } : r;
  }
  // what scrolls it: a panel that scrolls already or ends on the screen, else the page
  function scroller(el) {
    const all = []; for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY)) all.push(e);
    return all.find((e) => e.scrollHeight > e.clientHeight + 1) ?? all.find((e) => e.getBoundingClientRect().bottom <= innerHeight + 1) ?? el.closest("#main") ?? document.body;   // the body's own padding is set by driver-app.html
  }
  const unpad = () => { if (pad) pad.el.style.paddingBottom = pad.was; pad = null; };
  function free() { document.querySelectorAll("dialog.typing").forEach((d) => { d.classList.remove("typing"); d.style.removeProperty("--typing-top"); d.style.removeProperty("--typing-h"); }); }

  function fit() {
    if (!box) return;
    if (!box.isConnected) return stop();
    const r = room(), dlg = box.closest("dialog");
    if (dlg) {
      if (!dlg.classList.contains("typing")) { free(); dlg.classList.add("typing"); }
      dlg.style.setProperty("--typing-top", `${Math.round(r.top)}px`); dlg.style.setProperty("--typing-h", `${Math.round(r.h)}px`);
      // its label at the top of what shows, so the next box or the button is in sight under it
      const el = box.closest("label") ?? box; dlg.scrollTop += el.getBoundingClientRect().top - dlg.getBoundingClientRect().top - 12;
    } else if (!box.closest("#keypad, .chatbox")) {   // the price keypad and a conversation stand on the keyboard by themselves
      const over = box.getBoundingClientRect().bottom + 70 - (r.top + r.h);   // 70: its button is often just under it
      if (over > 0) {
        const el = pad?.el ?? scroller(box); pad ??= { el, was: el.style.paddingBottom, base: parseFloat(getComputedStyle(el).paddingBottom) || 0 };
        el.style.paddingBottom = `${Math.round(pad.base + innerHeight - r.h)}px`;   // again each time: the keyboard comes up a moment after the tap
        (el === document.body || el.id === "main" && el.scrollHeight <= el.clientHeight + 1 ? document.scrollingElement : el).scrollTop += over;
      }
    }
    document.dispatchEvent(new Event("typing-room"));
  }
  const stop = () => { box = null; clearTimeout(timer); free(); unpad(); document.dispatchEvent(new Event("typing-room")); };

  if (matchMedia("(pointer: coarse)").matches) {
    document.addEventListener("keys-moved", fit); rest(); addEventListener("resize", () => { if (!box && !off) rest(); fit(); }); view?.addEventListener("resize", fit);
    document.addEventListener("focusin", (e) => {
      if (!e.target.matches?.(TEXT) || e.target.readOnly && !keys?.fits(e.target)) return;   // our own keys make the box they type in read-only
      clearTimeout(off); off = 0; if (!box) since = Date.now(); if (pad && !pad.el.contains(e.target)) unpad();
      box = e.target; fit(); clearTimeout(timer); timer = setTimeout(fit, Math.max(0, since + WAIT + 20 - Date.now()));
    });
    // a moment later, so a tap on Save lands where Save was
    document.addEventListener("focusout", () => { clearTimeout(off); off = setTimeout(() => { off = 0; if (!document.activeElement?.matches?.(TEXT)) stop(); }, 350); });
  }
  return { room };
}
