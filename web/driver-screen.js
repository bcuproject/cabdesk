// The driver app on a tablet: full screen, on the home screen like any other app, and with the screen kept on.
// Installed from the browser it opens full screen by itself (driver-app.webmanifest), and so does the Android app (MainActivity.java). A page
// in a browser tab isn't allowed to until it has been touched, so there the first tap does it. Nothing here runs on a computer or an iPhone.
const fs = () => !!document.fullscreenElement || matchMedia("(display-mode: fullscreen)").matches;
const LATER = "cabdesk.installLater", WEEK = 7 * 864e5;

/** app: the Android app's CabScreen part, or null in a browser. off: the Translator app, which has its own screen. redraw: the banner has changed. */
export function makeScreen({ app, off, redraw, toast }) {
  const inTab = !app && !off, apple = /iphone|ipad|ipod|macintosh/i.test(navigator.userAgent), touch = matchMedia("(pointer: coarse)").matches && !apple;   // not "Android" in the browser's name: Chrome on a big tablet says it's a computer
  const tablet = touch && Math.min(screen.width, screen.height) >= 500, installed = matchMedia("(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)").matches;
  let left = false, late = false, done = false;

  if (inTab && tablet) {
    // after the tap's own work, because going full screen uses up what the tap allows (opening Google Maps, say)
    addEventListener("click", (e) => { if (!left && !fs() && !e.target.closest?.("#exitb,.exitd")) document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {}); });
    // they came out of it themselves: leave it alone until the app is next opened. (Another app or a locked screen can end it too: then the next tap goes back.)
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && !document.hidden && document.hasFocus()) left = true; });
  }

  const asked = () => globalThis.installAsk;   // the browser's own "install this" (caught at the top of the page)
  if (inTab && touch && !installed) {
    addEventListener("beforeinstallprompt", () => redraw());
    addEventListener("appinstalled", () => { done = true; globalThis.installAsk = null; toast("TaxiDesk is on your home screen. Open it from there."); redraw(); });
    setTimeout(() => { late = true; if (!asked()) redraw(); }, 6000);
  }
  const later = () => { try { return Date.now() - (+localStorage.getItem(LATER) || 0) < WEEK; } catch { return false; } };
  function banner() {
    if (!inTab || !touch || installed || done || later() || !(asked() || late)) return "";
    const no = `<button class="btn alt" data-scr="later">Not now</button>`;
    // A page opened from inside another app (WhatsApp, say) is in a cut-down Chrome that may not offer to install
    return asked() ? `<div class="banner"><b>Put TaxiDesk on your home screen.</b> It opens full screen, like any other app.<div class="scrb"><button class="btn brick" data-scr="install">Install</button>${no}</div></div>`
      : `<div class="banner"><b>Put TaxiDesk on your home screen.</b> It opens full screen, like any other app. Open this page in Chrome, tap <b>⋮</b>, then <b>Add to home screen</b> and <b>Install</b>. Already done it? Open TaxiDesk from its icon.
        <div class="scrb"><a class="btn brick" href="intent://${location.host}${location.pathname}${location.search}#Intent;scheme=https;package=com.android.chrome;end">Open in Chrome</a>${no}</div></div>`;
  }
  function wire(el) {
    el.querySelector('[data-scr="later"]')?.addEventListener("click", () => { try { localStorage.setItem(LATER, Date.now()); } catch {} done = true; redraw(); });
    el.querySelector('[data-scr="install"]')?.addEventListener("click", async () => {
      const ask = asked(); globalThis.installAsk = null; if (!ask) return;   // it can be used once
      ask.prompt(); await ask.userChoice.catch(() => {}); redraw();
    });
  }

  // The screen stays on while it's wanted (the caller says when). The browser lets go whenever the page is hidden, so it's asked for again.
  let lock = null, asking = false, on = false;
  async function awake(want) {
    if (app) { if (want !== on) { on = want; app.awake({ on }).catch(() => {}); } return; }
    on = want;
    if (!on) { lock?.release().catch(() => {}); lock = null; return; }
    if (lock || asking || document.hidden || !navigator.wakeLock) return;
    asking = true;
    try { const l = await navigator.wakeLock.request("screen"); if (!on) return void l.release(); lock = l; l.addEventListener("release", () => { if (lock === l) lock = null; }); }
    catch { /* a nearly flat battery: it's asked for again before long */ } finally { asking = false; }
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && on) awake(true); });

  // A passenger's call while the Android app is off the screen: CabScreenPlugin.java wakes the tablet and shows the app over the lock screen until the
  // call is over. False: this isn't the Android app, or it's an older one that can't.
  const callIn = (title, body) => Promise.resolve(app?.ring?.({ on: true, title, body })).then((r) => !!r?.shown, () => false);
  const callOver = () => { app?.ring?.({ on: false })?.catch?.(() => {}); };
  callOver();   // the page was reloaded in the middle of a call

  // For Exit (driver-exit.js). Not on an iPhone, where an app isn't allowed to close itself, or on a computer
  const canExit = !off && (app ? !apple : touch), leave = () => { left = true; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };

  return { canExit, leave, inTab: inTab && !installed, tablet: app ? Math.min(screen.width, screen.height) >= 500 : tablet, always: inTab && tablet, banner, wire, awake, callIn, callOver };
}
