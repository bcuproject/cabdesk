// A private conversation between a passenger and a driver (106): what's been said, a line to write on, and Send. The same box on the passenger's page (cab.html) and
// in the driver app (driver-messages.js). It fills the part of the screen above the keyboard, ours (small-keys.js) or the device's.
const LOOK = 5000;   // how often it looks for an answer while it's on the screen

const day = (iso) => { const d = new Date(iso), t = new Date(); return d.toDateString() === t.toDateString() ? "Today" : new Date(t - 864e5).toDateString() === d.toDateString() ? "Yesterday" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }); };
const time = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** x: { el: what it fills, esc, title, note, top: more html under the title, empty, quick: answers to tap, keys: small-keys.js, load() and send(text) → { msgs: [{id, mine, text, at}], seen }, got(answer), closed(),
 *  under(m): more html under a message (108), voice(id): plays or stops a voice note (107), playing() → the id of the one that's playing } */
export function openChat(x) {
  const { el, esc } = x; let last = "", timer = 0, over = false, busy = false, turn = 0;
  el.className = "chatbox"; el.hidden = false;
  el.innerHTML = `<div class="cbh"><button type="button" class="cbx" aria-label="Back">‹</button><div><b>${esc(x.title)}</b>${x.note ? `<small>${esc(x.note)}</small>` : ""}</div>${x.menu ?? ""}</div>
    <div class="cbm" role="log" aria-live="polite" tabindex="0"><p class="cbe">Loading…</p></div>${x.top ?? ""}
    ${x.quick?.length ? `<div class="cbq">${x.quick.map((q) => `<button type="button">${esc(q)}</button>`).join("")}</div>` : ""}
    <p class="cbw" role="alert"></p><form class="cbf"><textarea rows="1" maxlength="500" data-enter="Send" enterkeyhint="send" autocomplete="off" aria-label="Your message" placeholder="Type a message"></textarea><button type="button" class="cbk" aria-label="Use the small keyboard" hidden>⌨</button><button class="cbs">Send</button></form>`;
  const $ = (q) => el.querySelector(q), list = $(".cbm"), form = $(".cbf"), line = $("textarea");
  const down = () => { list.scrollTop = list.scrollHeight; };

  let now = null;   // what's on the screen
  function show(r) {
    now = r;
    const html = !r.msgs.length ? `<p class="cbe">${esc(x.empty)}</p>` : r.msgs.map((m, i) => `${i && day(r.msgs[i - 1].at) === day(m.at) ? "" : `<p class="cbd">${day(m.at)}</p>`}<div class="cb1${m.mine ? " me" : ""}">${m.voice != null && x.voice ? `<button type="button" class="cbv" data-voice="${m.id}">${x.playing() === m.id ? "⏹ Stop" : `▶ ${esc(m.text.replace("🎤 ", ""))}`}</button>` : `<span>${esc(m.text)}</span>`}${x.under?.(m) ?? ""}<small>${m.auto ? "Automatic · " : ""}${time(m.at)}${m.mine && m.id <= (r.seen ?? 0) ? " · Read" : ""}</small></div>`).join("");
    if (html !== last) { const low = list.scrollHeight - list.scrollTop - list.clientHeight < 80 || !last; list.innerHTML = last = html; if (low) down(); }
    x.got?.(r);
  }
  async function look() {
    clearTimeout(timer); if (over) return; const mine = turn;
    if (!document.hidden && !busy) try { const r = await x.load(); if (over) return; if (mine === turn) show(r); } catch (e) { if (over) return; if (!last) list.innerHTML = `<p class="cbe">${esc(e.message)}</p>`; }
    timer = setTimeout(look, LOOK);
  }
  async function say(text) {
    if (busy || !text.trim()) return; busy = true; turn++; $(".cbw").textContent = ""; $(".cbs").disabled = true;
    try { const r = await x.send(text.trim()); if (over) return; line.value = ""; grow(); show(r); down(); if (r.warn) $(".cbw").textContent = r.warn; }
    catch (e) { if (!over) { $(".cbw").textContent = e.message || "That didn't go. Try again."; down(); } } finally { busy = false; if (!over) $(".cbs").disabled = false; }   // what they typed is still there
  }
  const grow = () => { line.style.height = "auto"; line.style.height = `${Math.min(line.scrollHeight + 2, 120)}px`; };
  /** Above the keyboard: ours, or the device's when the browser says how tall that is */
  function fit() {
    const v = globalThis.visualViewport, zoom = v && v.scale > 1.05, top = v && !zoom ? v.offsetTop : 0, h = (v && !zoom ? Math.min(v.height, innerHeight) : innerHeight) - (x.keys?.height() ?? 0);
    el.style.setProperty("--cb-top", `${Math.round(top)}px`); el.style.setProperty("--cb-end", `${Math.round(Math.max(0, innerHeight - top - h))}px`); el.classList.toggle("tight", h < 420); $(".cbk").hidden = !x.keys?.touch || x.keys.on(); down();
  }
  function close() { if (over) return; over = true; clearTimeout(timer); globalThis.visualViewport?.removeEventListener("resize", fit); removeEventListener("resize", fit); line.blur(); x.keys?.hide(); el.hidden = true; el.replaceChildren(); x.closed?.(); }

  form.onsubmit = (e) => { e.preventDefault(); say(line.value); };
  line.oninput = grow; line.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
  // Send and the answers to tap don't take the cursor: the keyboard stays up, and nothing moves under the finger
  for (const q of [".cbs", ".cbq"]) $(q)?.addEventListener("mousedown", (e) => e.preventDefault());
  $(".cbk").onclick = () => { x.keys.set(true); fit(); line.focus(); };
  $(".cbx").onclick = close; $(".cbq")?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { line.value = b.textContent; grow(); } });   // on the line, not sent: a tap by mistake says nothing
  globalThis.visualViewport?.addEventListener("resize", fit); addEventListener("resize", fit); fit(); look();
  list.addEventListener("click", (e) => { const b = e.target.closest("[data-voice]"); if (b) x.voice(Number(b.dataset.voice)); });
  return { close, fit, look, line, redraw: () => { if (!over && now) show(now); } };
}
