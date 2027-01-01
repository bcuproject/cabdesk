// The driver app's Break area (new look): YouTube in its own official player, and the London Knowledge Challenge (driver-quiz.js).
// It only opens while the cab is parked: UK law (Construction and Use Regulations 1986,
// regulation 109) says a driver mustn't be able to see a video while driving. So it stays locked without a fresh, good GPS
// position, locks again as soon as the cab moves (creeping up a rank counts), and there is no way round it.
// A PC is the one exception (pcWatch): it has no GPS, so it opens unless its position shows it's on the move.

import { makeQuiz } from "./driver-quiz.js";

const R = 6371000, rad = (d) => d * Math.PI / 180;
const apart = (a, b) => { const x = rad(b.lng - a.lng) * Math.cos(rad((a.lat + b.lat) / 2)), y = rad(b.lat - a.lat); return Math.sqrt(x * x + y * y) * R; };

// ---------- parked or not ----------
export const STILL_MS = 15000, FRESH_MS = 20000, GOOD_M = 60;
export function parkedWatch(now = Date.now) {
  let at = 0, stamp = null, good = false, anchor = null, still = 0, seen = 0;
  return {
    fix(c, timestamp) {
      if (timestamp != null && timestamp === stamp) return;   // the same position handed over again isn't news
      stamp = timestamp; at = now(); good = c.accuracy <= GOOD_M;
      if (!good) { anchor = null; seen = 0; return; }
      const p = { lat: c.latitude, lng: c.longitude };
      const moved = c.speed >= 0.8 || !anchor || apart(anchor, p) > Math.max(7, c.accuracy * 0.8);
      if (moved) { anchor = p; still = at; seen = 1; } else seen++;   // the anchor stays put, so slow creeping adds up
    },
    lost() { at = 0; },
    state() {
      if (!at || now() - at > FRESH_MS) return "nofix";
      if (!good) return "weak";
      return seen > 1 && now() - still >= STILL_MS ? "parked" : "moving";
    },
  };
}
// A Windows PC or a Mac without a touchscreen. Phones and tablets asking for the "desktop site" call themselves Linux or a
// Mac, but they always have a touchscreen. Anything in doubt isn't a PC, and keeps the full lock.
export function isPc(n = navigator, touch = globalThis.matchMedia?.("(any-pointer: coarse)").matches ?? true) {
  return /Windows NT|Macintosh/.test(n.userAgent) && !/Android|Mobile|iPhone|iPad/i.test(n.userAgent) && /^(Win|Mac)/.test(n.platform ?? "") && n.maxTouchPoints === 0 && !touch;
}
// A PC's position is rough (Wi-Fi or the internet line) or missing, so that alone doesn't lock it. It opens after 15 seconds
// unless the position moves by more than its own error, as in a laptop in a moving cab. Then it stays locked, even if the
// position goes missing, until a new one at least 15 seconds later shows it has stopped.
export function pcWatch(now = Date.now) {
  let from = now(), stamp = null, anchor = null, moved = 0;
  return {
    fix(c, timestamp) {
      if (timestamp != null && timestamp === stamp) return;
      stamp = timestamp;
      const p = { lat: c.latitude, lng: c.longitude, acc: c.accuracy };
      if (c.speed >= 0.8 || (anchor && apart(anchor, p) > Math.max(7, anchor.acc, p.acc))) { anchor = p; moved = now(); return; }
      if (moved && now() - moved >= STILL_MS && p.acc <= Math.max(GOOD_M, anchor.acc * 2)) moved = 0;   // a much rougher position doesn't prove it stopped
      if (!anchor || p.acc < anchor.acc / 2) anchor = p;   // the anchor stays put, so slow creeping adds up
    },
    lost() { from = now(); },
    state() { return moved ? "moving" : now() - from >= STILL_MS ? "parked" : "checking"; },
  };
}
const WHY = {
  checking: ["Checking you're parked", "It opens in about 15 seconds."],
  nofix: ["Finding you", "Break only opens while the cab is parked, so it needs your position. Allow location for this app."],
  weak: ["Waiting for a better GPS position", "This device can't place you closely enough to know you're parked. It gets better outdoors, on a tablet or phone with GPS."],
  moving: ["Locked until you're parked", "It opens about 15 seconds after you stop. The law says a driver mustn't be able to see a video while driving."],
};

// ---------- YouTube ----------
// A channel's uploads are the playlist "UU" + its id without the "UC", newest first. No key or account needed.
export const CHANNELS = [
  { name: "Sky News", about: "UK and world news", id: "oMdktPbSTixAyNGwb-UYkQ" },
  { name: "BBC News", about: "UK and world news", id: "16niRr50-MSBwiO3YDb3RA" },
  { name: "Sky Sports", about: "Premier League", id: "NAf1k0yIjyGu3k9BwAg3lg" },
  { name: "Top Gear", about: "Cars", id: "jOl2AUblVmg2rA_cRgZkFg" },
  { name: "Map Men", about: "Maps, streets and London", id: "bbQalJ4OaC0oQ0AqRaOJ9g" },
  { name: "BBC", about: "Comedy and clips", id: "Cj956IF62FbT7Gouszaj9w" },
  { name: "BBC Earth", about: "Nature", id: "wmZiChSryoWQCZMIQezgTg" },
  { name: "The Great War", about: "History", id: "UcyEsEjhPEDf69RRVhRh4A" },
];
// A pasted or shared YouTube link: the video or the playlist in it, or null
export function youtubeLink(text) {
  let u; try { u = new URL(/^https?:/i.test(text.trim()) ? text.trim() : `https://${text.trim()}`); } catch { return null; }
  const h = u.hostname.replace(/^(www|m|music)\./, ""), list = u.searchParams.get("list");
  if (!["youtube.com", "youtu.be", "youtube-nocookie.com"].includes(h)) return null;
  const v = h === "youtu.be" ? u.pathname.slice(1) : u.searchParams.get("v") ?? u.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1];
  const out = { v: /^[\w-]{11}$/.test(v ?? "") ? v : null, list: /^[\w-]{12,60}$/.test(list ?? "") ? list : null };
  return out.v || out.list ? out : null;
}
let ytLoad = null;
const loadYt = () => ytLoad ??= new Promise((ok, no) => {
  if (globalThis.YT?.Player) return ok(globalThis.YT);
  globalThis.onYouTubeIframeAPIReady = () => ok(globalThis.YT);
  const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; s.referrerPolicy = "strict-origin";
  s.onerror = () => { ytLoad = null; no(new Error("YouTube couldn't load.")); }; document.head.append(s);
});

// ---------- the advert space ----------
// One advert at a time, on Break's menu and beside or under every video. It never covers the player: YouTube's Required Minimum Functionality says
// nothing may. Its Developer Policies (III.G.1.d) also restrict selling adverts on a screen with its videos unless there's enough
// else on it, and YouTube may say there isn't. Black Cab Unite chose it knowing that (January 2027). If YouTube objects, show #brka only when the
// tab is "menu". It isn't shown until the cab is known to be parked. Adverts must be labelled as adverts (CAP Code, section 2).
// To sell a place: { by: "Firm", title, line, go: "what the button says", url: "https://…", img: "a picture in web/", bg: "#the colour behind it" }
// (img, bg, go and url are optional). They take turns, ADVERT_SECS each. An empty list takes the space away.
// These are examples to show advertisers: the firms are made up, so they say so and have no link.
export const ADVERTS = [
  { example: true, by: "The Fourpenny Kettle", title: "Full English and a proper mug of tea", line: "The Fourpenny Kettle, cabbies' café, Bermondsey", img: "./adverts/cafe.svg", bg: "#1f5c4a" },
  { example: true, by: "Amberlight Cab Repairs", title: "Cab inspection coming up?", line: "Amberlight Cab Repairs, Bethnal Green", img: "./adverts/repairs.svg", bg: "#3f86c6" },
  { example: true, by: "Pennyfarthing & Wren", title: "Tax return done, feet up", line: "Pennyfarthing & Wren, accountants for cabbies, Holborn", img: "./adverts/tax.svg", bg: "#21435e" },
  { example: true, by: "Tuppenny Tyres", title: "New tyres while you have a cuppa", line: "Tuppenny Tyres, Bow", img: "./adverts/tyres.svg", bg: "#e2572b" },
  { example: true, by: "Hackney & Plume", title: "Taxi insurance in plain English", line: "Hackney & Plume, cab insurance, Southwark", img: "./adverts/insurance.svg", bg: "#8c2f4b" },
];
const ADVERT_SECS = 20;
export function advertHtml(a, esc) {
  if (!a) return "";
  const link = !a.example && /^https:\/\//.test(a.url ?? "");
  return `<aside class="brkad" aria-label="Advert"><small class="brkadl">${a.example ? "Example · not real" : "Advert"}</small>
    <span class="brkadi" aria-hidden="true"${/^#[0-9a-f]{6}$/i.test(a.bg ?? "") ? ` style="background:${a.bg}"` : ""}>${a.img ? `<img src="${esc(a.img)}" alt="">` : esc(a.by.slice(0, 1))}</span>
    <span class="brkadt"><b>${esc(a.title)}</b><span>${esc(a.line)}</span></span>
    ${link ? `<a href="${esc(a.url)}" target="_blank" rel="noopener sponsored">${esc(a.go ?? "Find out more")}</a>` : ""}</aside>`;
}

// ---------- the screen ----------
// Break is break: it fills the whole screen, with nothing about jobs on it. New offers and the radio come through as sound only, and
// End break shows them. Everything fits without scrolling: the sizes are in em, and fit() takes the biggest text that fits.
export function makeBreak({ box, esc, changed, ios = false }) {
  const B = { open: false, tab: "menu", state: "nofix", now: null, link: false };
  const pc = isPc(); ios ||= /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  let park = null, watch = null, tick = null, ask = null, yt = null, held = false, soft = false, wake = null, told = null;
  const $ = (s) => box.querySelector(s), $$ = (s) => [...box.querySelectorAll(s)];
  const quiz = makeQuiz({ esc, box: () => box, say, draw: () => draw(), paused: () => B.state !== "parked" || B.tab !== "quiz" || held || document.hidden, quiet: () => held || soft });

  function say(text) { const m = $(".brkmsg"); if (!m) return; m.textContent = text; m.hidden = false; clearTimeout(told); told = setTimeout(() => (m.hidden = true), 5000); }
  function volume() { try { if (ios) soft ? yt?.mute() : yt?.unMute(); else yt?.setVolume(soft ? 15 : 100); } catch {} }   // an iPhone doesn't let a page turn a video down, only off
  // The player is taken off the page, not just hidden, so it can't be seen or heard. Where it had got to is kept.
  function off() {
    if (B.now && yt) { try { const t = yt.getCurrentTime?.(), v = yt.getVideoData?.().video_id; if (v) Object.assign(B.now, { v, t: Math.max(0, Math.floor(t || 0) - 3) }); } catch {} }
    yt = null; held = false; $("#brkp")?.replaceChildren();
  }
  function play(what) {
    off(); B.now = what; B.link = false; draw(); if (B.state !== "parked") return;
    const q = new URLSearchParams({ enablejsapi: 1, playsinline: 1, fs: 0, rel: 0, autoplay: 1, origin: location.origin });   // no full screen: End break must stay on show
    if (what.list) q.set("list", what.list); if (what.t) q.set("start", what.t);
    const f = document.createElement("iframe"); f.title = "YouTube"; f.allow = "autoplay; encrypted-media"; f.referrerPolicy = "strict-origin";
    f.src = `https://www.youtube-nocookie.com/embed/${what.v ?? "videoseries"}?${q}`;
    $("#brkp").replaceChildren(f);
    loadYt().then((YT) => { if (!f.isConnected) return; const p = new YT.Player(f, { events: { onReady: () => { if (!f.isConnected) return; yt = p; volume(); if (held) p.pauseVideo(); },
      onError: (e) => { if (f.isConnected) say([101, 150].includes(e.data) ? "The owner doesn't let this one play outside YouTube. Try another." : "That video can't play. Try another."); } } }); }).catch(() => {});
  }
  // a call: paused until it's over
  function hold(on) {
    if (!B.open || on === held) return;
    if (on) { if (!$("#brkp iframe")) { held = B.tab === "quiz"; return; } if (yt) { held = yt.getPlayerState?.() === 1; if (held) yt.pauseVideo(); } else { off(); draw(); } }
    else { held = false; if (B.state === "parked") yt?.playVideo?.(); }
  }
  // the radio, or a job being read out: turned down until it's over, and the video goes on
  function hush(on) { if (on === soft) return; soft = on; volume(); }
  function look() {
    const s = document.hidden ? B.state : park.state(); if (s === B.state) return;
    const was = B.state; B.state = s; if (was === "parked") off();
    if (s === "parked" && B.tab === "watch" && B.now) return play(B.now);
    draw();
  }
  function start() {
    if (!pc) park = parkedWatch(); else if (park) park.lost(); else park = pcWatch();   // a PC seen moving stays locked if Break is closed and opened again
    B.state = park.state();
    const g = navigator.geolocation, o = { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }, got = (p) => { park.fix(p.coords, p.timestamp); look(); }, no = () => {};
    if (g) { watch = g.watchPosition(got, no, o); const again = () => { if (!document.hidden) g.getCurrentPosition(got, no, o); }; again(); ask = setInterval(again, 5000); }   // parked, a phone may stop sending positions unless asked
    tick = setInterval(() => { look(); if (ADVERTS.length > 1 && ++secs >= ADVERT_SECS) { secs = 0; at = (at + 1) % ADVERTS.length; advert(); fit(); } }, 1000);
    navigator.wakeLock?.request("screen").then((w) => { if (B.open) wake = w; else w.release(); }).catch(() => {});
  }
  function show() { if (B.open) return; B.open = true; B.tab = "menu"; B.link = false; box.hidden = false; document.body.classList.add("onbreak"); start(); quiz.go(); draw(); changed(); }
  function close() {
    if (!B.open) return; off(); quiz.stop(); B.open = false; box.hidden = true; document.body.classList.remove("onbreak");
    if (watch != null) navigator.geolocation.clearWatch(watch); clearInterval(tick); clearInterval(ask); watch = tick = ask = null;
    wake?.release().catch(() => {}); wake = null; changed();
  }
  document.addEventListener("visibilitychange", () => { if (B.open && document.hidden) { off(); park.lost(); B.state = park.state(); draw(); } });
  new ResizeObserver(() => { if (B.open) fit(); }).observe(box);
  document.fonts?.addEventListener?.("loadingdone", () => { if (B.open) fit(); });

  let at = 0, secs = 0;   // whose turn it is, which carries on from one break to the next
  const advert = () => { const e = $("#brka"); if (e) e.innerHTML = advertHtml(ADVERTS[at], esc); };
  /** The biggest text with nothing cut off: nothing here ever scrolls */
  function fit() {
    for (const e of $$("[data-fit]").reverse()) {   // the advert first: on the menu it takes what it needs, and the rest gets what's left
      if (!e.offsetWidth) continue; const [low, most] = e.dataset.fit.split(" ").map(Number), high = Math.max(low, Math.min(most, innerHeight / 26));
      const all = [...e.querySelectorAll("*")], label = e.querySelector(".brkadl"), words = e.querySelector(".brkadt"), over = () => { const r = e.getBoundingClientRect(); return (label && words.getBoundingClientRect().top < label.getBoundingClientRect().bottom) || all.some((c) => { const q = c.getBoundingClientRect(); return q.width && (q.top < r.top - 1 || q.bottom > r.bottom + 1 || q.left < r.left - 1 || q.right > r.right + 1 || (c.clientWidth && c.scrollWidth > c.clientWidth + 1) || (c.tagName === "BUTTON" && c.scrollHeight > c.clientHeight + 1)); }); };
      let a = low, b = high; for (let n = 0; n < 6; n++) { const m = (a + b) / 2; e.style.fontSize = `${m}px`; if (over()) b = m; else a = m; } e.style.fontSize = `${a}px`;
    }
  }
  function go(tab) {
    if (B.tab === tab) return; if (B.tab === "watch") off(); B.tab = tab; B.link = false;
    if (tab === "watch") play(B.now ?? channel(0)); else draw();
  }
  const channel = (i) => ({ name: CHANNELS[i].name, list: `UU${CHANNELS[i].id}` });
  const menuHtml = () => `<div class="brkm"><button data-bgo="watch"><i aria-hidden="true">▶</i><span><b>Watch</b><small>News, sport, cars and history</small></span></button><button data-bgo="quiz"><i aria-hidden="true">?</i><span><b>Quiz</b><small>The London Knowledge Challenge</small></span></button></div>`;
  const watchHtml = () => B.link ? `<form class="brkl"><input name="u" type="text" inputmode="url" placeholder="Paste a YouTube link" aria-label="YouTube link" autocomplete="off"><button>Watch</button><button type="button" data-link="0" aria-label="Back to the channels">✕</button></form>`
    : `<div class="brkch">${CHANNELS.map((c, i) => `<button data-ch="${i}"${B.now?.name === c.name ? ' class="on" aria-pressed="true"' : ""} title="${esc(c.about)}">${esc(c.name)}</button>`).join("")}<button data-link="1">Paste a link</button></div>`;
  function draw() {
    if (!B.open) return;
    if (!$("#brkp")) {
      box.innerHTML = `<div class="brkh"><button class="brkx">← End break</button><div class="brkt" role="group"><button data-bt="watch">Watch</button><button data-bt="quiz">Quiz</button></div></div>
        <div class="brklock" role="status"></div><div class="brkv"><div id="brkp"></div></div><div id="brks"></div><div id="brka" data-fit="11 19"></div><div class="brkmsg" role="alert" hidden></div>`;
      $(".brkx").onclick = close; $$("[data-bt]").forEach((b) => (b.onclick = () => go(b.dataset.bt)));
      advert();
    }
    const ok = B.state === "parked", s = $("#brks"), typed = s.querySelector("input")?.value ?? "";
    box.dataset.screen = ok ? B.tab : "lock"; box.classList.toggle("noad", !ADVERTS.length);
    $$("[data-bt]").forEach((b) => { b.classList.toggle("on", b.dataset.bt === B.tab); b.setAttribute("aria-pressed", b.dataset.bt === B.tab); });
    $(".brklock").innerHTML = ok ? "" : `<b>${WHY[B.state][0]}</b><p>${WHY[B.state][1]}</p>`;
    s.dataset.fit = B.tab === "quiz" ? "11 26" : B.tab === "watch" ? "11 17" : "12 22";
    s.innerHTML = !ok ? "" : B.tab === "watch" ? watchHtml() : B.tab === "quiz" ? quiz.html() : menuHtml();
    if (typed && s.querySelector("input")) s.querySelector("input").value = typed;
    $$("[data-bgo]").forEach((b) => (b.onclick = () => go(b.dataset.bgo)));
    $$("[data-ch]").forEach((b) => (b.onclick = () => play(channel(b.dataset.ch))));
    $$("[data-link]").forEach((b) => (b.onclick = () => { B.link = b.dataset.link === "1"; draw(); $(".brkl input")?.focus(); }));
    const f = $(".brkl"); if (f) f.onsubmit = (e) => { e.preventDefault(); const l = youtubeLink(f.u.value); if (!l) return say("That isn't a YouTube link. Copy it from YouTube's Share button."); f.u.blur(); play(l); };
    quiz.wire(s); fit();
  }
  return { show, close, hold, hush, get open() { return B.open; }, get tab() { return B.tab; }, get state() { return B.state; } };
}
