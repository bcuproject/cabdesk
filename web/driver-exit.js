// A way out of the driver app. On a tablet it fills the screen and Android's own Home and Back buttons are hidden, so Exit is in the app's top bar.
// Leaving it running in the background keeps job offers coming (only the Android app can do that by itself). Closing it stops them, so the driver
// goes on DND first and the office doesn't take them for ON.
const HOME = "Swipe up from the bottom edge of the screen, then tap Android's Home button.";

/** app: the Android app's App part (Capacitor), or null in a browser. tab: in a browser, this is an ordinary tab and not the installed app.
 *  status: "1" ON, "busy", "0" DND, or null when nobody is signed in. off: puts them on DND, true once the office has it. onJob, sos: what's going on now.
 *  unfill: comes out of full screen and stays out. rings: what must never be covered (a passenger calling). */
export function makeExit({ app, tab, status, off, onJob, sos, unfill, rings, wait = 10000 }) {
  let dlg = null, look = null;
  function gone() { look?.disconnect(); const d = dlg; dlg = null; d?.close(); d?.remove(); }
  function show(html, wire) {
    if (!dlg) {
      const d = dlg = document.createElement("dialog"); d.className = "exitd"; d.setAttribute("aria-label", "Exit TaxiDesk");
      look = new MutationObserver(() => { if (rings().some((el) => !el.hidden)) gone(); });
      for (const el of rings()) look.observe(el, { attributes: true, attributeFilter: ["hidden"] });
      d.addEventListener("close", () => { if (dlg === d) gone(); });
      document.body.append(d); d.innerHTML = html; d.showModal();
    } else dlg.innerHTML = html;
    dlg.querySelector("[data-stay]").onclick = gone;
    wire?.(dlg);
  }
  const stay = (t = "Stay in TaxiDesk") => `<button type="button" class="btn alt" data-stay>${t}</button>`;

  function open() {
    if (dlg) return;
    const on = status() === "1" || status() === "busy", job = onJob();
    const warn = sos() ? "Your SOS is on. If you close TaxiDesk, it stops sending where you are."
      : job ? "You have a job under way. If you close TaxiDesk, the office and your passenger can't see where you are." : "";
    const keep = app ? `<button type="button" class="btn brick" data-hide>Go to the home screen<small>${on ? "TaxiDesk keeps running and you still get jobs" : "TaxiDesk keeps running"}</small></button>`
      : document.fullscreenElement ? `<button type="button" class="btn brick" data-hide>Leave full screen<small>TaxiDesk stays open</small></button>` : "";
    show(`<h2>Exit TaxiDesk?</h2>${warn ? `<p class="exitw" role="alert">${warn}</p>` : ""}
      ${keep}<button type="button" class="btn ${keep ? "alt" : "brick"}" data-close>Close TaxiDesk<small>${on ? "You go on DND and get no jobs until you open it and tap ON" : "You get no jobs while it's closed"}</small></button>${stay()}`, (d) => {
      d.querySelector("[data-hide]")?.addEventListener("click", () => { gone(); if (app) app.minimizeApp().catch(() => stuck()); else unfill(); });
      d.querySelector("[data-close]").onclick = () => leave(on);
    });
  }
  async function leave(on) {
    if (on) {
      show(`<h2>Closing…</h2><p>Telling the office you're on DND.</p>${stay()}`);
      const mine = dlg, told = await Promise.race([off(), new Promise((ok) => setTimeout(ok, wait, false))]);
      if (dlg !== mine) return;   // they changed their mind, or a passenger rang
      if (!told) return show(`<h2>No signal</h2><p class="exitw" role="alert">The office couldn't be told, so you may still show as ON and be offered jobs you won't hear.</p>
        <button type="button" class="btn alt" data-anyway>Close anyway</button>${stay()}`, (d) => { d.querySelector("[data-anyway]").onclick = shut; });
    }
    shut();
  }
  function shut() {
    gone();
    if (app) return void app.exitApp().catch(() => stuck());
    unfill(); window.close();   // a browser only closes a page that's its own window, so it may still be here
    setTimeout(stuck, 700);
  }
  function stuck() { if (!document.hidden) show(`<h2>One more step</h2><p>${tab ? "This browser won't let TaxiDesk close itself. Close the tab, or tap Android's Home button." : `Android won't let TaxiDesk close itself here. ${HOME}`}</p>${stay()}`); }
  return { open };
}
