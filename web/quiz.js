// The daily Knowledge quiz in the TaxiCode app, set up like the London Cabbie Companion's Knowledge Challenge:
// 5 questions a day (the same for every driver), each with its category, a one-line explanation and a source to check.
// 100 points a right answer, 50 more for a perfect run, a practice round of 10, and it locks while the cab is moving.
// Questions come from the question bank (migrations 050 and 051, plus any the platform admin adds). If the bank is short,
// the gaps are filled with questions made here from TfL's rank list (web/london-ranks.js), so the answers are always right:
//   - which postcode district a rank's street is in
//   - which way you head, as the crow flies, from one rank to another
//   - which rank is inside the Knowledge's six-mile radius of Charing Cross
// Scores stay on the phone.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const CHARING_CROSS = { lat: 51.50737, lng: -0.12767 };   // the statue of Charles I, where the six-mile radius starts
const POINTS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
const STORE = "taxicode_quiz_v1";
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const londonDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
// a random number maker that gives the same numbers for the same day
function seeded(text) {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) { h = Math.imul(h ^ text.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];
function shuffle(rnd, list) { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const milesBetween = (a, b) => {
  const r = (x) => (x * Math.PI) / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
};
const bearing = (a, b) => {
  const r = (x) => (x * Math.PI) / 180, y = Math.sin(r(b.lng - a.lng)) * Math.cos(r(b.lat));
  const x = Math.cos(r(a.lat)) * Math.sin(r(b.lat)) - Math.sin(r(a.lat)) * Math.cos(r(b.lat)) * Math.cos(r(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
};
const pt = (r) => ({ lat: r[3], lng: r[4] });
const district = (r) => (String(r[1]).match(/,\s*([A-Z]{1,2}[0-9][0-9A-Z]?)\s*$/) ?? [])[1] ?? null;
const shortName = (r) => String(r[1]).replace(/,\s*[A-Z]{1,2}[0-9][0-9A-Z]?\s*$/, "");
const q = (question, right, wrong, rnd, explain) => { const options = shuffle(rnd, [right, ...wrong]); return { q: question, options, answer: options.indexOf(right), explain }; };

/** The day's made-up questions from the rank list. */
export function makeQuestions(ranks, day, n = 5) {
  const rnd = seeded(`taxicode-quiz-${day}`);
  const live = ranks.filter((r) => r[8] === "active" && (r[7] === "standard" || r[7] === "cityOfLondon"));
  // streets that have ranks in only one district, and aren't in the rank's own name (that would give it away)
  const streetDistricts = new Map();
  for (const r of live) { const d = district(r); if (!d || !r[2]) continue; const s = streetDistricts.get(r[2]) ?? new Set(); s.add(d); streetDistricts.set(r[2], s); }
  const postcodeRanks = live.filter((r) => district(r) && streetDistricts.get(r[2])?.size === 1 && !/^(high|station|church|london|the) /i.test(r[2]));
  const districts = [...new Set(live.map(district).filter(Boolean))];
  const makers = [
    () => {
      const r = pick(rnd, postcodeRanks), d = district(r);
      const wrong = shuffle(rnd, districts.filter((x) => x !== d && x[0] === d[0])).slice(0, 3);
      if (wrong.length < 3) wrong.push(...shuffle(rnd, districts.filter((x) => x !== d && !wrong.includes(x))).slice(0, 3 - wrong.length));
      return q(`There's a taxi rank on ${r[2]}. Which postcode district is it in?`, d, wrong, rnd, `${shortName(r)} is in ${d}.`);
    },
    () => {
      for (let i = 0; i < 200; i++) {
        const a = pick(rnd, live), b = pick(rnd, live), mi = milesBetween(pt(a), pt(b));
        if (a === b || mi < 1.5 || mi > 8) continue;
        const deg = bearing(pt(a), pt(b)), k = Math.round(deg / 45) % 8;
        if (Math.abs(deg - k * 45 - (k === 0 && deg > 180 ? 360 : 0)) > 12) continue;   // clearly one way, not on the line between two
        const wrong = [POINTS[(k + 4) % 8], POINTS[(k + 2) % 8], POINTS[(k + 6) % 8]];
        return q(`Leaving the rank at ${shortName(a)} for the rank at ${shortName(b)}, which way are you heading as the crow flies?`, POINTS[k], wrong, rnd,
          `${shortName(b)} is about ${mi.toFixed(1)} miles ${POINTS[k]} of ${shortName(a)}.`);
      }
      return null;
    },
    () => {
      const inside = live.filter((r) => { const m = milesBetween(CHARING_CROSS, pt(r)); return m > 3 && m < 5.5; });
      const outside = live.filter((r) => { const m = milesBetween(CHARING_CROSS, pt(r)); return m > 6.6 && m < 12; });
      if (!inside.length || outside.length < 3) return null;
      const r = pick(rnd, inside), wrong = shuffle(rnd, outside).slice(0, 3);
      return q("Which of these ranks is inside the Knowledge's six-mile radius of Charing Cross?", shortName(r), wrong.map(shortName), rnd,
        `${shortName(r)} is ${milesBetween(CHARING_CROSS, pt(r)).toFixed(1)} miles from Charing Cross. The others are more than six.`);
    },
  ];
  const out = [], seen = new Set();
  for (let i = 0; out.length < n && i < 40; i++) {
    const x = makers[i % makers.length]();
    if (x && !seen.has(x.q)) { seen.add(x.q); out.push(x); }
  }
  return out;
}

export const CATEGORIES = { local: "Local knowledge", london: "London knowledge", landmarks: "UK landmarks", regulations: "Taxi regulations", road_signs: "Road signs" };
const POINTS_EACH = 100, PERFECT_BONUS = 50, MOVING = 4;   // 4 metres a second is about 9 mph
const good = (x) => Array.isArray(x.options) && x.options.length >= 2 && Number.isInteger(x.answer);
async function todays(practice = false) {
  const day = londonDay(), n = practice ? 10 : 5;
  const [ranks, bank] = await Promise.all([
    import("./london-ranks.js").then((m) => m.RANKS),
    fetch(`${SUPABASE_URL}/functions/v1/taxicode?quiz=${practice ? "practice" : "1"}`, { headers: { apikey: SUPABASE_KEY } }).then((r) => r.json()).catch(() => ({})),
  ]);
  const mine = (bank.questions ?? []).filter(good).slice(0, n);
  const extra = mine.length < n ? makeQuestions(ranks, practice ? `${day}-${Math.random()}` : day, n - mine.length).map((x) => ({ ...x, category: "local", source: "TfL taxi rank list (Powered by TfL Open Data)" })) : [];
  return { day, practice, sponsor: bank.sponsor ?? "", questions: [...mine, ...extra] };
}

// ---------- scores, kept on this phone ----------
const load = () => { try { return JSON.parse(localStorage.getItem(STORE) ?? "{}"); } catch { return {}; } };
const keep = (s) => { try { localStorage.setItem(STORE, JSON.stringify(s)); } catch {} };
function streak(s, day) {
  let n = 0; const d = new Date(`${day}T12:00:00Z`);
  while (s.days?.[d.toISOString().slice(0, 10)]) { n++; d.setUTCDate(d.getUTCDate() - 1); }
  return n;
}
/** Has today's quiz been played on this phone? */
export const playedToday = () => !!load().days?.[londonDay()];

// ---------- the quiz screen ----------
const css = `.qz{position:fixed;inset:0;z-index:75;background:var(--bg,#f4efe6);color:var(--ink,#111);overflow:auto;padding:max(14px,env(safe-area-inset-top)) 16px calc(24px + env(safe-area-inset-bottom))}
.qz .in{max-width:560px;margin:0 auto}.qz .top{display:flex;align-items:center;gap:10px;margin-bottom:6px}.qz .top b{flex:1;font-size:20px}
.qz .sp{font-size:13px;color:var(--mute,#666);margin:0 0 14px}.qz .dots{display:flex;gap:6px;margin:6px 0 14px}.qz .dots i{flex:1;height:6px;border-radius:3px;background:color-mix(in srgb,currentColor 18%,transparent)}
.qz .dots i.ok{background:#1b7a43}.qz .dots i.no{background:#c81e1e}.qz .dots i.now{background:#ffb300}
.qz .meta{display:flex;align-items:center;gap:8px;margin:0 0 8px;font-size:13px}.qz .cat{padding:3px 10px;border-radius:999px;background:color-mix(in srgb,#ffb300 22%,transparent);font-weight:700}
.qz .pts{margin-left:auto;font-weight:800}.qz .say{border:0;background:none;color:inherit;font-size:20px;padding:4px}
.qz h2{font-size:21px;line-height:1.3;margin:0 0 14px}.qz .opt{display:block;width:100%;text-align:left;font-size:17px;font-weight:700;padding:14px 16px;margin:0 0 10px;border-radius:14px;border:2px solid var(--line,#ddd);background:var(--panel,#fff);color:inherit}
.qz .opt.ok{border-color:#1b7a43;background:color-mix(in srgb,#1b7a43 22%,transparent)}.qz .opt.no{border-color:#c81e1e;background:color-mix(in srgb,#c81e1e 22%,transparent)}.qz .why{font-size:15px;margin:6px 0 4px}
.qz .src{font-size:12px;color:var(--mute,#666);margin:0 0 14px;overflow-wrap:anywhere}.qz .lock{padding:16px;border-radius:14px;border:2px solid #ffb300;margin:10px 0;text-align:center;font-weight:700}
.qz .big{font-size:56px;font-weight:900;text-align:center;margin:20px 0 4px}.qz .c{text-align:center}`;
function addCss() { if (document.getElementById("qzcss")) return; const s = document.createElement("style"); s.id = "qzcss"; s.textContent = css; document.head.append(s); }
function sayAloud(text) {
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = "en-GB"; speechSynthesis.speak(u); } catch {}
}
const link = (src) => { const m = String(src ?? "").match(/https?:\/\/\S+/); return m ? `${esc(src.replace(m[0], ""))}<a href="${esc(m[0])}" target="_blank" rel="noopener">${esc(m[0].replace(/^https?:\/\//, ""))}</a>` : esc(src); };

export async function openQuiz(practice = false) {
  addCss();
  const el = document.createElement("div"); el.className = "qz"; el.innerHTML = `<div class="in"><p>Loading ${practice ? "a practice round" : "today's quiz"}…</p></div>`; document.body.append(el);
  // like the Companion: no quiz while the cab is moving
  let moving = false, watch = null;
  const close = () => { if (watch !== null) navigator.geolocation.clearWatch(watch); try { speechSynthesis.cancel(); } catch {} el.remove(); };
  let t;
  try { t = await todays(practice); } catch { el.innerHTML = `<div class="in"><p>The quiz couldn't load. Check your signal.</p><button class="btn alt" id="qzx">Close</button></div>`; el.querySelector("#qzx").onclick = close; return; }
  if (!t.questions.length) { el.innerHTML = `<div class="in"><p>No questions today. Try again later.</p><button class="btn alt" id="qzx">Close</button></div>`; el.querySelector("#qzx").onclick = close; return; }
  const s = load(), done = practice ? null : s.days?.[t.day];
  const res = [];
  const pointsNow = () => res.filter(Boolean).length * POINTS_EACH;
  const title = practice ? "🧠 Practice round" : "🧠 Daily Knowledge";
  const head = () => `<div class="top"><b>${title}</b><button class="btn alt sm" id="qzx">Close</button></div>${t.sponsor ? `<p class="sp">${esc(t.sponsor)}</p>` : ""}
    <div class="dots">${t.questions.map((_, i) => `<i class="${res[i] == null ? (i === res.length ? "now" : "") : res[i] ? "ok" : "no"}"></i>`).join("")}</div>`;
  const wire = () => { el.querySelector("#qzx").onclick = close; };
  const lockNote = () => { const l = el.querySelector("#qzlock"); if (l) l.hidden = !moving; el.querySelectorAll(".opt:not([data-done])").forEach((o) => (o.disabled = moving)); };
  if (navigator.geolocation) watch = navigator.geolocation.watchPosition((p) => { moving = (p.coords.speed ?? 0) > MOVING; lockNote(); }, () => {}, { enableHighAccuracy: true, maximumAge: 5000 });
  const end = (answers) => {
    const score = answers.filter(Boolean).length, perfect = score === t.questions.length;
    const points = score * POINTS_EACH + (perfect ? PERFECT_BONUS : 0);
    let st = 0;
    if (!practice) { const all = load(); all.days = { ...(all.days ?? {}), [t.day]: { score, of: t.questions.length, answers, points } }; keep(all); st = streak(all, t.day); }
    el.innerHTML = `<div class="in">${head()}<div class="big">${score}/${t.questions.length}</div>
      <p class="c"><b>${points} points</b>${perfect ? ` · includes the ${PERFECT_BONUS}-point perfect-run bonus` : ""}</p>
      <p class="c">${perfect ? "Full marks. Your Knowledge is spot on." : score >= t.questions.length * 0.6 ? "Good going. Same again tomorrow?" : "Every day sharpens it. New questions tomorrow."}</p>
      ${practice ? "" : `<p class="c">🔥 ${st} day${st === 1 ? "" : "s"} in a row</p>`}
      <div class="c" style="margin-top:16px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">${practice ? "" : `<button class="btn brick" id="qzshare">Share my score</button>`}<button class="btn alt" id="qzprac">Practice round (10)</button></div>
      <p class="c note" style="margin-top:18px">New daily questions at midnight. Practice rounds don't count towards your streak.</p></div>`;
    wire();
    el.querySelector("#qzprac").onclick = () => { close(); openQuiz(true); };
    el.querySelector("#qzshare")?.addEventListener("click", async () => {
      const text = `I scored ${score}/${t.questions.length} (${points} points) on today's TaxiCode Knowledge quiz ${answers.map((x) => (x ? "🟩" : "🟥")).join("")}`;
      try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); el.querySelector("#qzshare").textContent = "Copied"; } } catch {}
    });
  };
  const ask = () => {
    if (res.length >= t.questions.length) return end(res);
    const x = t.questions[res.length];
    el.innerHTML = `<div class="in">${head()}<div class="meta"><span class="cat">${esc(CATEGORIES[x.category] ?? CATEGORIES.london)}</span><span>Question ${res.length + 1} of ${t.questions.length}</span>
      <button class="say" id="qzsay" title="Read the question out" aria-label="Read the question out">🔊</button><span class="pts">${pointsNow()} pts</span></div><h2>${esc(x.q)}</h2>
      <div class="lock" id="qzlock" hidden>🚕 Quiz paused while you're driving. Pull over to answer.</div>
      ${x.options.map((o, i) => `<button class="opt" data-i="${i}">${String.fromCharCode(65 + i)}. ${esc(o)}</button>`).join("")}<div id="qzafter"></div></div>`;
    wire(); lockNote();
    el.querySelector("#qzsay").onclick = () => sayAloud(`${x.q} ${x.options.map((o, i) => `${String.fromCharCode(65 + i)}: ${o}.`).join(" ")}`);
    el.querySelectorAll(".opt").forEach((b) => (b.onclick = () => {
      if (moving) return;
      const i = Number(b.dataset.i), right = i === x.answer;
      el.querySelectorAll(".opt").forEach((o) => { o.disabled = true; o.dataset.done = "1"; if (Number(o.dataset.i) === x.answer) o.classList.add("ok"); });
      if (!right) b.classList.add("no");
      res.push(right);
      el.querySelector(".dots").outerHTML = head().match(/<div class="dots">.*<\/div>/s)[0];
      el.querySelector(".pts").textContent = `${pointsNow()} pts`;
      el.querySelector("#qzafter").innerHTML = `<p class="why">${right ? `✅ Right, +${POINTS_EACH}.` : `❌ It's ${esc(x.options[x.answer])}.`} ${esc(x.explain ?? "")}</p>
        ${x.source ? `<p class="src">Source: ${link(x.source)}</p>` : ""}
        <button class="btn brick bigbtn" id="qznext">${res.length >= t.questions.length ? "See my score" : "Next question"}</button>`;
      el.querySelector("#qznext").onclick = ask;
    }));
  };
  done ? (res.push(...done.answers), end(res)) : ask();
}
