// The London Knowledge Challenge: Black Cab Unite's own daily quiz (blackcabunite.co.uk/london-quiz), played inside the driver app's
// Break screen (driver-break.js). Same questions, same day, same rules and meter as the website: a new ten every day at midday,
// from web/quiz/2027-MM.json (a year of them, which then goes round again). It's drawn here and not shown in a frame so that every
// question, its four answers and Next fit any screen without scrolling. Scores stay on the device: they don't go on the website's board.

export const METER = { start: 4.5, right: 3, wrong: 1, drain: 0.1, every: 2000 };
export const fare = (f) => `£${f.toFixed(2)}`;
const pence = (f) => Math.max(0, Math.round(f * 100) / 100);
const DAY = 864e5, FIRST = Date.UTC(2027, 0, 1) / DAY;
/** Which day's questions: it turns over at noon in London, and after 2027 the year starts again */
export function quizDate(now = new Date()) {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now.getTime() - DAY / 2)).split("-").map(Number);
  const n = Date.UTC(y, m - 1, d) / DAY - FIRST;
  return new Date((FIRST + ((n % 365) + 365) % 365) * DAY).toISOString().slice(0, 10);
}
export async function today(now = new Date()) {
  const date = quizDate(now), r = await fetch(`./quiz/${date.slice(0, 7)}.json`); if (!r.ok) throw new Error("The quiz couldn't load.");
  const qs = (await r.json())[date]; if (qs?.length !== 10) throw new Error(`No quiz for ${date}`);
  return qs.map(([q, a, b, c, d, right, booby, fact]) => ({ q, options: [a, b, c, d], right: "ABCD".indexOf(right), booby: "ABCD".indexOf(booby), fact }));
}
export function rank(total, takings) {
  if (takings >= 15 / 7 * total) return ["🚖", "Shaun Wallace Approved", "Top takings. True Knowledge mastery!"];
  return takings > METER.start ? ["🚕", "Knowledge Contender", "In profit! Stay sharp on your runs."] : ["🚘", "Needs Map Practice", "Back on the moped. Study those runs."];
}

/** One game. x: { esc, draw(), paused(): the meter stands still, quiet(): no sounds } */
export function makeQuiz(x) {
  const Q = { at: "start", qs: null, i: 0, said: null, all: [], fare: METER.start, right: 0, boobies: 0, change: "", look: 0, wait: false };
  let muted = false, ctx = null, tick = null, card = 0, done = 0;
  const esc = x.esc;
  function sound(kind) {
    if (muted || x.quiet()) return;
    try {
      ctx ??= new AudioContext(); ctx.resume(); const t0 = ctx.currentTime;
      const notes = { right: [660, 990], wrong: [220, 160], booby: [140, 90, 50], end: [523, 659, 784, 1047] }[kind];
      notes.forEach((f, i) => { const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + i * 0.12; o.type = ["right", "end"].includes(kind) ? "triangle" : "sawtooth"; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25); o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.3); });
    } catch {}
  }
  const meter = () => x.box().querySelectorAll("[data-fare]").forEach((e) => (e.textContent = fare(Q.fare)));
  function run() {   // the meter only runs while a question is waiting for its answer
    clearInterval(tick); tick = setInterval(() => { if (Q.at !== "ask" || Q.said != null || x.paused() || Date.now() < card) return; Q.fare = pence(Q.fare - METER.drain); meter(); }, METER.every);
  }
  async function start() {
    if (Q.wait) return; Q.wait = true; x.draw();
    try { Q.qs = await today(); } catch { Q.wait = false; x.draw(); return x.say("The quiz couldn't load. Check your signal."); }
    Object.assign(Q, { at: "ask", i: 0, said: null, all: [], fare: METER.start, right: 0, boobies: 0, change: "", wait: false }); card = Date.now() + 1000; run(); x.draw(true);
  }
  function answer(n) {
    if (Q.at !== "ask" || Q.said != null) return; const q = Q.qs[Q.i], right = n === q.right, booby = !right && n === q.booby;
    Q.said = n; Q.all[Q.i] = n; done = Date.now();
    Q.fare = booby ? METER.start : pence(Q.fare + (right ? METER.right : -METER.wrong)); if (right) Q.right++; if (booby) Q.boobies++;
    Q.change = booby ? "Booby fare! Meter reset" : right ? `+${fare(METER.right)}` : `−${fare(METER.wrong)}`; sound(booby ? "booby" : right ? "right" : "wrong"); x.draw();
  }
  function next() {
    if (Q.said == null || Date.now() - done < 250) return;   // a double tap on the answer doesn't skip what it says
    if (Q.i === Q.qs.length - 1) { Q.at = "end"; clearInterval(tick); sound("end"); } else { Q.i++; Q.said = null; Q.change = ""; card = Date.now() + 1000; }
    x.draw(true);
  }
  const top = () => `<div class="lqt"><span class="lqn">Knowledge<br>Challenge</span><span class="lqm" aria-label="Takings"><small>TAKINGS</small><b data-fare>${fare(Q.fare)}</b></span><button class="lqs" data-lq="mute" aria-pressed="${muted}" aria-label="${muted ? "Turn the quiz's sound on" : "Turn the quiz's sound off"}">${muted ? "🔇" : "🔊"}</button></div>`;
  function html() {
    if (Q.at === "start") return `<div class="lq lq0"><img src="./quiz/host.jpg" alt="Shaun Wallace: Do you have the Knowledge? I do."><div class="lqi"><small class="lqk">Shaun Wallace × Black Cab Unite</small><h2>Do you have the London <em>Knowledge?</em></h2>
      <p>Start with <b>${fare(METER.start)}</b>. Earn <b>+${fare(METER.right)}</b> for a right answer, lose <i>−${fare(METER.wrong)}</i> for a wrong one, and waiting costs <i>${fare(METER.drain)}</i> every 2 seconds. Beware the <i>booby fare</i>: some wrong answers reset the meter.</p>
      <button class="lqgo" data-lq="start"${Q.wait ? " disabled" : ""}>${Q.wait ? "Getting today's questions…" : "Start the meter"}</button><small>New quiz every day at midday. For fun, not an official TfL exam.</small></div></div>`;
    if (Q.at === "end") { const [icon, title, text] = rank(Q.qs.length, Q.fare);
      return `<div class="lq lq9">${top()}<div class="lqr"><small class="lqk">Journey complete</small><h2>${icon} ${title}</h2><p>${text}</p><div class="lqf"><span><b>${Q.right} of ${Q.qs.length}</b>right</span><span><b>${fare(Q.fare)}</b>takings</span><span><b>${Q.boobies}</b>booby fare${Q.boobies === 1 ? "" : "s"}</span></div>
        <div class="lqb"><button class="lqgo alt" data-lq="look">See the answers</button><button class="lqgo" data-lq="start"${Q.wait ? " disabled" : ""}>Play again</button></div></div></div>`; }
    const look = Q.at === "look", i = look ? Q.look : Q.i, q = Q.qs[i], said = look ? Q.all[i] : Q.said, last = i === Q.qs.length - 1, good = said === q.right;
    const words = said == null ? "" : good ? "Right!" : said === q.booby ? "Booby fare!" : "Wrong.";
    return `<div class="lq lq1">${top()}<div class="lqp"><span>${look ? "Answer" : "Question"} ${i + 1} of ${Q.qs.length}</span><span class="${good ? "up" : "down"}">${look ? "" : esc(Q.change)}</span></div><div class="lqbar"><i style="width:${(i + 1) * 10}%"></i></div>
      <h2>${esc(q.q)}</h2><div class="lqo">${q.options.map((o, n) => `<button data-lqa="${n}" class="${said == null ? "" : n === q.right ? "yes" : n === said ? "no" : ""}"${said == null ? "" : " disabled"}><b>${"ABCD"[n]}</b><span>${esc(o)}</span></button>`).join("")}</div>
      <div class="lqw"><p role="status"${said == null ? " class=\"off\"" : ""}><b class="${good ? "up" : "down"}">${words || "Wrong."}</b> ${esc(q.fact)}</p>${look ? `<button class="lqgo alt" data-lq="back"${i ? "" : " disabled"}>Back</button><button class="lqgo" data-lq="on">${last ? "Done" : "Next"}</button>` : `<button class="lqgo${said == null ? " off" : ""}" data-lq="next"${said == null ? " disabled" : ""}>${last ? "Results" : "Next"}</button>`}</div></div>`;
  }
  const DO = { start, next, mute: () => { muted = !muted; x.draw(); }, look: () => { Q.at = "look"; Q.look = 0; x.draw(true); }, back: () => { Q.look--; x.draw(true); }, on: () => { if (Q.look === Q.qs.length - 1) Q.at = "end"; else Q.look++; x.draw(true); } };
  return { html, state: Q,
    wire(box) { box.querySelectorAll("[data-lq]").forEach((b) => (b.onclick = () => DO[b.dataset.lq]())); box.querySelectorAll("[data-lqa]").forEach((b) => (b.onclick = () => answer(Number(b.dataset.lqa)))); },
    stop() { clearInterval(tick); tick = null; }, go() { if (Q.at === "ask") run(); } };
}
