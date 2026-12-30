// A small keyboard of our own, in place of the phone's or tablet's, which covers half the screen or more. It's about 210 pixels high and never wider than it
// needs to be, so what's being typed in, and the map beside it, stay in sight. Used for messages (chat-box.js) and for the driver app's typing (driver-app.html).
// The device's own keyboard is kept away with inputmode="none". Its key ⌨ brings that one back, for another alphabet, swiping or speaking, and this device
// remembers it. Boxes for a phone number, an email, a code or a price keep the device's own pads. Nothing here runs on a computer with a mouse.
const PREF = "cabdesk.keys", BOX = 'textarea, input:not([type]), input[type="text"], input[type="search"]', PAD = /^(numeric|decimal|tel|email|url)$/;
const LETTERS = ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm"], SIGNS = ["1234567890", "@#£&*()/-+", "'\":;!?_%=", "€$[]~<>"];

/** x: { skip: a selector for boxes to leave alone, moved() → it came up, went, or changed height } */
export function makeSmallKeys(x = {}) {
  const touch = matchMedia("(pointer: coarse)").matches;
  let on = touch, box = null, pad = null, shift = false, lock = false, signs = false, bye = 0, again = 0;
  try { on = touch && localStorage.getItem(PREF) !== "own"; } catch { /* a private window */ }
  const was = new WeakMap();   // the inputmode each box came with
  const fits = (el) => !!el?.matches?.(BOX) && !el.readOnly && !el.disabled && !PAD.test(was.get(el) ?? el.getAttribute("inputmode") ?? "") && !/one-time-code|email|tel/.test(el.autocomplete ?? "") && !(x.skip && el.closest(x.skip));
  const quiet = (el) => { if (!was.has(el)) was.set(el, el.getAttribute("inputmode") ?? ""); el.setAttribute("inputmode", "none"); };
  const loud = (el) => { if (!was.has(el)) return; const m = was.get(el); if (m) el.setAttribute("inputmode", m); else el.removeAttribute("inputmode"); };

  // ---------- typing ----------
  const before = () => box.value.slice(0, box.selectionStart ?? box.value.length);
  const start = () => !/^(off|none)$/.test(box.autocapitalize) && /(^|[.!?]\s+|\n)$/.test(before());   // a sentence starts with a capital
  function put(text, kind = "insertText") {
    let a = box.selectionStart ?? box.value.length, b = box.selectionEnd ?? a;
    if (kind === "deleteContentBackward") { if (a === b) { if (!a) return; a -= [...box.value.slice(0, a)].at(-1).length; } }
    else if (box.maxLength >= 0 && box.value.length - (b - a) + text.length > box.maxLength) return;
    box.setRangeText(text, a, b, "end"); box.scrollTop = box.selectionEnd === box.value.length ? box.scrollHeight : box.scrollTop;
    box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: kind, data: text || null }));
  }
  /** Enter: a new line, or what the box's own Enter does. In a pop-up form it's only "done", so it can't press the wrong button. */
  function enter() {
    const el = box; if (!el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))) return;
    if (el.matches("textarea") && !el.dataset.enter) return put("\n", "insertLineBreak");
    if (el.form && !el.closest("dialog")) el.form.requestSubmit(); else el.blur();
  }
  function hit(k) {
    if (!box?.isConnected) return hide();
    if (document.activeElement !== box) box.focus({ preventScroll: true });
    if (k === "shift") { if (lock) lock = shift = false; else if (shift && !start()) lock = true; else shift = !shift; return draw(); }
    if (k === "signs") { signs = !signs; return draw(); }
    if (k === "own") return own();
    if (signs && (k === "space" || k === "enter")) { signs = false; draw(); }   // back to letters after a sign, as people expect
    if (k === "enter") return enter();
    if (k === "del") put("", "deleteContentBackward"); else put(k === "space" ? " " : shift || lock ? k.toUpperCase() : k);
    caps();
  }
  function caps() { const s = lock || start(); if (s !== shift) { shift = s; draw(); } }

  // ---------- the keys ----------
  function draw() {
    if (!pad) return;
    const up = shift || lock, esc = (c) => c.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;"), one = (c) => `<button type="button" tabindex="-1" data-k="${esc(c)}">${esc(up && !signs ? c.toUpperCase() : c)}</button>`;
    const big = (k, face, label, cls = "") => `<button type="button" tabindex="-1" class="f ${cls}" data-k="${k}" aria-label="${label}">${face}</button>`, [n, a, b, c] = (signs ? SIGNS : LETTERS).map((r) => [...r].map(one).join(""));
    const word = box?.dataset.enter || (box?.matches("textarea") ? "↵" : box?.closest("dialog") ? "Done" : "Go");
    pad.innerHTML = `<div class="n">${n}</div><div>${a}</div><div class="in">${b}</div><div>${signs ? "" : big("shift", lock ? "⇪" : "⇧", lock ? "Capitals are on" : "Capital", up ? "lit" : "")}${c}${big("del", "⌫", "Delete")}</div>
      <div>${big("signs", signs ? "abc" : "?#", signs ? "Letters" : "Signs")}${big("own", "⌨", "Use this device's own keyboard")}${one(",")}${big("space", "space", "Space", "sp")}${one(".")}${big("enter", esc(word), word === "↵" ? "New line" : esc(word), "ent")}</div>`;
  }
  const place = () => { if (!pad || !box) return; const r = box.getBoundingClientRect(), w = pad.offsetWidth; pad.style.left = `${Math.round(Math.max(0, Math.min(innerWidth - w, r.left + r.width / 2 - w / 2)))}px`; };   // under what's typed in
  function show(el) {
    clearTimeout(bye); bye = 0; const same = box === el && pad; box = el; if (same) return;
    const home = el.closest("dialog") ?? document.body;   // a pop-up shuts out everything outside it
    if (!pad) { pad = document.createElement("div"); pad.id = "smallkeys"; pad.setAttribute("role", "group"); pad.setAttribute("aria-label", "Keyboard"); wire(pad); }
    if (pad.parentElement !== home) home.append(pad);
    signs = lock = false; shift = start(); draw(); place(); document.documentElement.style.setProperty("--keys", `${pad.offsetHeight}px`); x.moved?.();
  }
  function hide() { clearTimeout(bye); bye = 0; stop(); if (!pad) return; pad.remove(); pad = box = null; document.documentElement.style.removeProperty("--keys"); x.moved?.(); }
  const stop = () => { clearTimeout(again); again = 0; };
  function wire(el) {
    // On the finger's way down, so quick typing with two thumbs loses nothing. The box keeps the cursor
    el.addEventListener("pointerdown", (e) => {
      const b = e.target.closest("[data-k]"); e.preventDefault(); e.stopPropagation(); if (!b) return; const k = b.dataset.k; stop();
      if (k === "own") return;   // on the way up: the device's keyboard only comes up for a whole tap
      hit(k); if (k === "del") { const more = () => { hit("del"); again = setTimeout(more, 70); }; again = setTimeout(more, 450); }
    });
    el.addEventListener("mousedown", (e) => e.preventDefault());
    el.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); const k = e.target.closest("[data-k]")?.dataset.k; if (k && (k === "own" || !e.detail)) hit(k); });   // no detail: a screen reader's press
  }
  /** The device's own keyboard from now on */
  function own() { const el = box; set(false); el.blur(); el.focus({ preventScroll: true }); }
  function set(yes) {
    on = touch && yes; try { localStorage.setItem(PREF, yes ? "small" : "own"); } catch { /* until the page is shut */ }
    if (on) { if (fits(document.activeElement)) { quiet(document.activeElement); show(document.activeElement); } } else { document.querySelectorAll('[inputmode="none"]').forEach(loud); hide(); }
  }

  if (touch) {
    for (const t of ["pointerup", "pointercancel"]) addEventListener(t, stop, true);   // anywhere: the key may have been drawn again under the finger
    // before it gets the cursor, or the device's keyboard starts to come up
    document.addEventListener("pointerdown", (e) => { const el = e.target.closest?.("label")?.control ?? e.target; if (on && fits(el)) quiet(el); }, true);
    document.addEventListener("focusin", (e) => { if (on && fits(e.target)) { quiet(e.target); show(e.target); } }, true);
    document.addEventListener("focusout", () => { if (!box) return; clearTimeout(bye); bye = setTimeout(() => { if (document.activeElement !== box) hide(); }, 350); }, true);   // a moment later, so a tap on Save lands where Save was
    document.addEventListener("selectionchange", () => { if (pad && document.activeElement === box && !signs && !lock && shift !== start()) caps(); });
    addEventListener("resize", () => { place(); });
  }
  return { touch, on: () => on, set, fits: (el) => on && fits(el), height: () => (pad ? pad.offsetHeight : 0), hide };
}
