// The driver app's Break area (new look): YouTube in its own official player, and a Knowledge quiz made from the app's own
// lists of ranks and sights. It only opens while the cab is parked: UK law (Construction and Use Regulations 1986,
// regulation 109) says a driver mustn't be able to see a video while driving. So it stays locked without a fresh, good GPS
// position, locks again as soon as the cab moves (creeping up a rank counts), and there is no way round it.
// A PC is the one exception (pcWatch): it has no GPS, so it opens unless its position shows it's on the move.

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
// One advert, on Break's menu and on the quiz's start and score screens. It must never be on the Watch screen: YouTube's
// Developer Policies (III.G.1.d) don't let a page or screen showing its videos sell adverts unless there's enough else on it,
// and its Required Minimum Functionality says nothing may cover the player. It isn't shown until the cab is known to be parked,
// or between quiz questions, where it could be tapped by mistake. Adverts must be labelled as adverts (CAP Code, section 2).
// To sell it: { by: "Firm", title, line, go: "what the button says", url: "https://…", img: "a square picture in web/" (optional) }.
// null takes the space away.
export const ADVERT = { example: true, by: "Your firm", title: "Your advert here", line: "Seen by London cab drivers while they're parked on a break." };
export function advertHtml(a, esc) {
  if (!a) return "";
  const link = !a.example && /^https:\/\//.test(a.url ?? "");
  return `<aside class="brkad" aria-label="Advert"><small class="brkadl">${a.example ? "Advert · Example" : "Advert"}</small>
    <span class="brkadi" aria-hidden="true">${a.img ? `<img src="${esc(a.img)}" alt="">` : esc(a.by.slice(0, 1))}</span>
    <span class="brkadt"><b>${esc(a.title)}</b><span>${esc(a.line)}</span><small>${esc(a.by)}</small></span>
    ${link ? `<a class="btn" href="${esc(a.url)}" target="_blank" rel="noopener sponsored">${esc(a.go ?? "Find out more")}</a>` : ""}</aside>`;
}

// ---------- the Knowledge quiz ----------
const pick = (a, r) => a[Math.floor(r() * a.length)];
const mix = (a, r) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const flat = (t) => t.toLowerCase().replace(/[^a-z0-9 ]/g, "");
const miles = (m) => (m / 1609.34).toFixed(1);
const plain = (w) => w.replace(/, London$/, "").replace(/ \(.*\)$/, "");
export function question(ranks, sights, r = Math.random) {
  const kinds = {
    rank() {   // the name mustn't give the street away, or fit two ranks
      const ok = ranks.filter((x) => x[7] === "standard" && x[8] === "active" && x[2] && !flat(x[1]).includes(flat(x[2])) && !/^\S+ hotel\b/i.test(x[1]) && ranks.filter((y) => flat(y[1]) === flat(x[1])).length === 1 && !flat(x[2]).split(" ").some((w) => w.length > 3 && !/^(street|road|station|place|square|lane|avenue|east|west|north|south)$/.test(w) && flat(x[1]).includes(w)));
      const x = pick(ok, r), a = x[2];
      const no = mix([...new Set(ok.map((y) => y[2]))].filter((s) => s !== a && !ranks.some((y) => y[2] === s && flat(y[1]) === flat(x[1]))), r).slice(0, 3);
      return { q: `Which street is this taxi rank on: ${x[1].replace(/,\s*[A-Z]{1,2}\d\w*\s*[.,]?\s*$/i, "")}?`, a, no, why: `It has ${x[5]} space${x[5] === 1 ? "" : "s"}.` };
    },
    near() {
      const x = pick(sights, r), o = mix(sights.filter((y) => y !== x), r).slice(0, 4).map((y) => ({ y, d: apart(x, y) })).sort((a, b) => a.d - b.d);
      if (o[0].d < 80 || o[1].d < o[0].d * 1.8 || o[1].d - o[0].d < 300) return null;   // only when it's clear
      return { q: `Which of these is nearest to ${plain(x.w)}?`, a: plain(o[0].y.w), no: o.slice(1).map((z) => plain(z.y.w)), why: `It's about ${miles(o[0].d)} miles away in a straight line.` };
    },
    way() {
      const x = pick(sights, r), y = pick(sights, r), d = apart(x, y); if (d < 900 || d > 6000) return null;
      const deg = (Math.atan2(rad(y.lng - x.lng) * Math.cos(rad(x.lat)), rad(y.lat - x.lat)) * 180 / Math.PI + 360) % 360, D = ["North", "East", "South", "West"], i = Math.round(deg / 90) % 4;
      if (Math.abs(((deg - i * 90 + 540) % 360) - 180) > 25) return null;
      return { q: `You're at ${plain(x.w)}. Which way is ${plain(y.w)}?`, a: D[i], no: D.filter((_, k) => k !== i), why: `It's about ${miles(d)} miles away in a straight line.`, keep: D };
    },
    what() {
      const ok = sights.filter((x) => x.t.length < 260 && !flat(plain(x.w)).split(" ").some((w) => w.length > 3 && flat(x.t).includes(w)));
      const x = pick(ok, r);
      return { q: `Which place is this? “${x.t}”`, a: plain(x.w), no: mix(sights.filter((y) => y !== x), r).slice(0, 3).map((y) => plain(y.w)), why: "" };
    },
  };
  for (let i = 0; i < 200; i++) {
    const m = kinds[pick(Object.keys(kinds), r)]();
    if (m && new Set([m.a, ...m.no]).size === 4) return { q: m.q, a: m.a, why: m.why, options: m.keep ?? mix([m.a, ...m.no], r) };
  }
}

// ---------- the screen ----------
export function makeBreak({ box, esc, toast, changed, lists }) {
  const B = { open: false, tab: "menu", state: "nofix", now: null, quiz: null };
  const pc = isPc(); let park = null, watch = null, tick = null, ask = null, yt = null, held = false, wake = null;
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };
  const $ = (s) => box.querySelector(s), $$ = (s) => [...box.querySelectorAll(s)];

  // The player is taken off the page, not just hidden, so it can't be seen or heard. Where it had got to is kept.
  function off() {
    if (B.now && yt) { try { const t = yt.getCurrentTime?.(), v = yt.getVideoData?.().video_id; if (v) Object.assign(B.now, { v, t: Math.max(0, Math.floor(t || 0) - 3) }); } catch {} }
    yt = null; held = false; $("#brkp")?.replaceChildren();
  }
  function play(what) {
    off(); B.now = what; if (B.state !== "parked") return draw();
    draw();
    const q = new URLSearchParams({ enablejsapi: 1, playsinline: 1, fs: 0, rel: 0, autoplay: 1, origin: location.origin });   // no full screen: SOS and job offers must stay on show
    if (what.list) q.set("list", what.list); if (what.t) q.set("start", what.t);
    const f = document.createElement("iframe"); f.title = "YouTube"; f.allow = "autoplay; encrypted-media"; f.referrerPolicy = "strict-origin";
    f.src = `https://www.youtube-nocookie.com/embed/${what.v ?? "videoseries"}?${q}`;
    $("#brkp").replaceChildren(f);
    loadYt().then((YT) => { if (!f.isConnected) return; const p = new YT.Player(f, { events: { onReady: () => { if (f.isConnected) yt = p; if (held) p.pauseVideo(); },
      onError: (e) => { if (f.isConnected) toast([101, 150].includes(e.data) ? "The owner doesn't let this one play outside YouTube. Try another." : "That video can't play. Try another.", true); } } }); }).catch(() => {});
    draw();
  }
  // someone on the radio: quiet until they've finished
  function hold(on) {
    if (!B.open || on === held) return;
    if (on) { if (!$("#brkp iframe")) return; if (yt) { held = yt.getPlayerState?.() === 1; if (held) yt.pauseVideo(); } else { off(); draw(); } }
    else { held = false; if (B.state === "parked") yt?.playVideo?.(); }
  }
  function look() {
    const s = document.hidden ? B.state : park.state(); if (s === B.state) return;
    const was = B.state; B.state = s;
    if (was === "parked") { off(); toast(s === "moving" ? "Break is locked while you're moving" : "Break is locked until it knows where you are"); }
    draw();
  }
  function start() {
    if (!pc) park = parkedWatch(); else if (park) park.lost(); else park = pcWatch();   // a PC seen moving stays locked if Break is closed and opened again
    B.state = park.state();
    const g = navigator.geolocation, o = { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }, got = (p) => { park.fix(p.coords, p.timestamp); look(); }, no = () => {};
    if (g) { watch = g.watchPosition(got, no, o); const again = () => { if (!document.hidden) g.getCurrentPosition(got, no, o); }; again(); ask = setInterval(again, 5000); }   // parked, a phone may stop sending positions unless asked
    tick = setInterval(look, 1000);
    navigator.wakeLock?.request("screen").then((w) => { if (B.open) wake = w; else w.release(); }).catch(() => {});
  }
  function show() { if (B.open) return; B.open = true; B.tab = "menu"; box.hidden = false; document.body.classList.add("onbreak"); start(); draw(); changed(); }
  function close() {
    if (!B.open) return; off(); B.open = false; box.hidden = true; document.body.classList.remove("onbreak");
    if (watch != null) navigator.geolocation.clearWatch(watch); clearInterval(tick); clearInterval(ask); watch = tick = ask = null;
    wake?.release().catch(() => {}); wake = null; changed();
  }
  document.addEventListener("visibilitychange", () => { if (B.open && document.hidden) { off(); park.lost(); B.state = park.state(); draw(); } });

  async function newQuiz() {
    const [ranks, sights] = await lists(); const qs = [];
    while (qs.length < 10) { const q = question(ranks, sights); if (!qs.some((x) => x.q === q.q)) qs.push(q); }
    B.quiz = { qs, i: 0, right: 0, said: null }; draw();
  }
  function quizHtml() {
    const z = B.quiz, best = Number(store("cabdesk.quizBest") ?? 0);
    if (!z) return `<div class="brkc"><h2>How good is your Knowledge?</h2><p>10 questions on London's ranks and sights. New ones every time.</p>${best ? `<p>Your best on this device: <b>${best} out of 10</b></p>` : ""}<button class="btn brick" data-qnew>Start</button></div>${advertHtml(ADVERT, esc)}`;
    if (z.i >= 10) return `<div class="brkc"><h2>${z.right} out of 10</h2><p>${z.right === 10 ? "All of them. That's the Knowledge." : z.right >= 7 ? "Very good." : z.right >= 4 ? "Not bad. Have another go." : "Tough one. Have another go."}</p><p>Your best on this device: <b>${best} out of 10</b></p><button class="btn brick" data-qnew>Play again</button></div>${advertHtml(ADVERT, esc)}`;
    const q = z.qs[z.i];
    return `<div class="brkc"><div class="brkn"><span>Question ${z.i + 1} of 10</span><span>${z.right} right</span></div><h2>${esc(q.q)}</h2>
      <div class="brkq">${q.options.map((o, i) => `<button class="btn alt${z.said == null ? "" : o === q.a ? " yes" : i === z.said ? " no" : ""}" data-qa="${i}"${z.said == null ? "" : " disabled"}>${esc(o)}</button>`).join("")}</div>
      ${z.said == null ? "" : `<p role="status"><b>${q.options[z.said] === q.a ? "Right." : `It's ${esc(q.a)}.`}</b> ${esc(q.why)}</p><button class="btn brick" data-qnext>${z.i === 9 ? "See your score" : "Next"}</button>`}</div>`;
  }
  function menuHtml() {
    const best = Number(store("cabdesk.quizBest") ?? 0);
    return `<div class="brkm"><button class="btn alt" data-go="watch"><i aria-hidden="true">▶</i><span><b>Watch</b><small>${B.now?.name ? `Carry on with ${esc(B.now.name)}` : "News, football, cars and history"}</small></span></button>
      <button class="btn alt" data-go="quiz"><i aria-hidden="true">?</i><span><b>Knowledge quiz</b><small>${best ? `Your best: ${best} out of 10` : "10 questions on ranks and sights"}</small></span></button></div>${advertHtml(ADVERT, esc)}`;
  }
  function watchHtml() {
    const n = B.now, on = !!$("#brkp iframe");
    return `${on ? "" : n ? `<button class="btn brick brkgo" data-more>Carry on watching</button>` : ""}
      <div class="brkch">${CHANNELS.map((c, i) => `<button class="btn alt${n?.name === c.name ? " on" : ""}" data-ch="${i}"><b>${esc(c.name)}</b><small>${esc(c.about)}</small></button>`).join("")}</div>
      <form class="brkl"><input name="u" type="url" inputmode="url" placeholder="Or paste a YouTube link" aria-label="YouTube link" autocomplete="off"><button class="btn alt">Watch</button></form>
      <p class="note">Newest videos first. It pauses for job offers, SOS and the radio.</p>`;
  }
  function go(tab) { if (B.tab === tab) return; if (B.tab === "watch") off(); B.tab = tab; draw(); $(".brkb").scrollTop = $("#brks").scrollTop = 0; }
  function draw() {
    if (!B.open) return;
    if (!$("#brkp")) {
      box.innerHTML = `<div class="brkh"><b>Break</b><div class="payseg" role="group"><button data-bt="menu">Menu</button><button data-bt="watch">Watch</button><button data-bt="quiz"><span>Knowledge </span>quiz</button></div><button class="brkx" aria-label="Close Break">✕</button></div>
        <div class="brkb"><div class="brklock" role="status"></div><div id="brkp"></div><div id="brks"></div></div>`;
      $(".brkx").onclick = close;
      $$("[data-bt]").forEach((b) => (b.onclick = () => go(b.dataset.bt)));
    }
    const ok = B.state === "parked", s = $("#brks"), typed = s.querySelector("input")?.value ?? "";
    $$("[data-bt]").forEach((b) => { b.classList.toggle("on", b.dataset.bt === B.tab); b.setAttribute("aria-pressed", b.dataset.bt === B.tab); });
    $(".brklock").hidden = ok; $(".brklock").innerHTML = ok ? "" : `<b>${WHY[B.state][0]}</b><p>${WHY[B.state][1]}</p>`;
    $("#brkp").hidden = !ok || B.tab !== "watch" || !$("#brkp iframe"); s.hidden = !ok;
    box.classList.toggle("playing", !$("#brkp").hidden);   // the video gets all the room there is (driver-look.css)
    s.innerHTML = !ok ? "" : B.tab === "watch" ? watchHtml() : B.tab === "quiz" ? quizHtml() : menuHtml();
    $$("[data-go]").forEach((b) => (b.onclick = () => go(b.dataset.go)));
    if (typed && s.querySelector("input")) s.querySelector("input").value = typed;
    $$("[data-ch]").forEach((b) => (b.onclick = () => { const c = CHANNELS[b.dataset.ch]; play({ name: c.name, list: `UU${c.id}` }); }));
    $("[data-more]")?.addEventListener("click", () => play(B.now));
    const f = $(".brkl"); if (f) f.onsubmit = (e) => { e.preventDefault(); const l = youtubeLink(f.u.value); if (!l) return toast("That isn't a YouTube link. Copy it from YouTube's Share button.", true); f.u.value = ""; f.u.blur(); play(l); };
    $("[data-qnew]")?.addEventListener("click", () => newQuiz().catch(() => toast("The quiz couldn't load. Check your signal.", true)));
    $$("[data-qa]").forEach((b) => (b.onclick = () => { const z = B.quiz, q = z.qs[z.i]; z.said = Number(b.dataset.qa); if (q.options[z.said] === q.a) z.right++; draw(); }));
    $("[data-qnext]")?.addEventListener("click", () => { const z = B.quiz; z.i++; z.said = null; if (z.i >= 10 && z.right > Number(store("cabdesk.quizBest") ?? 0)) store("cabdesk.quizBest", z.right); draw(); });
  }
  return { show, close, hold, get open() { return B.open; }, get tab() { return B.tab; }, get state() { return B.state; } };
}
