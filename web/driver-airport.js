// Airport arrivals, for drivers who work the airports: what's landing and when, by the hour, and a look-up for any one flight. On the Ranks tab.
// The list is one saved copy for every driver (the driver function's arrivals), so it says how old it is.
const AIRPORTS = { BHX: ["Birmingham", 52.4524, -1.7434], LHR: ["Heathrow", 51.47, -0.4543], LGW: ["Gatwick", 51.1537, -0.1821], STN: ["Stansted", 51.886, 0.2389], LTN: ["Luton", 51.8747, -0.3683], LCY: ["London City", 51.5048, 0.0495] };
const KEEP = 5 * 60000, GONE = 45 * 60000, SHOW = 40, LS = "cabdesk.airport";
const clock = (t) => new Date(t).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
const long = (m) => m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`;
const terminal = (t) => t ? (/^\d/.test(t) ? `Terminal ${t}` : t) : "";
const number = (v) => { const no = String(v ?? "").replace(/\s+/g, "").toUpperCase(); return /^([A-Z]{2}|[A-Z]\d|\d[A-Z])\d{1,4}$/.test(no) ? no : null; };
/** How a flight on the list stands, in words, and whether that's bad news */
export function standing(f) {
  const off = Math.round((Date.parse(f.at) - Date.parse(f.due)) / 60000), how = Math.abs(off) < 5 ? "On time" : `${long(Math.abs(off))} ${off > 0 ? "late" : "early"}`;
  if (f.state === "cancelled") return ["Cancelled", true];
  if (f.state === "diverted") return ["Going to another airport", true];
  if (f.state === "unsure") return ["May be cancelled", true];
  return f.state === "landed" ? ["Landed", false] : [how, off >= 15];
}
/** The flight service's answer for one flight, as a line of the list. Null where it doesn't say when it lands */
export function oneLine(no, x) {
  const at = x?.actual_arr ?? x?.est_arr ?? x?.sched_arr; if (!at) return null;
  return { no, from: x.from_name || x.from_iata || "", to: x.to_name || x.to_iata || "", due: x.sched_arr ?? at, at, terminal: x.arr_terminal, belt: x.baggage,
    state: /^cancell?ed$/i.test(x.status) ? "cancelled" : /^cancell?eduncertain$/i.test(x.status) ? "unsure" : /^diverted$/i.test(x.status) ? "diverted" : /^arrived$/i.test(x.status) || (x.actual_arr && Date.parse(x.actual_arr) <= Date.now()) ? "landed" : "due" };
}

/** x: { api, esc, draw, where() } from driver-app.html */
export function makeAirport({ api, esc, draw, where }) {
  const A = { code: null, got: {}, err: "", busy: false, q: "", term: "", all: false, found: null }; let timer;
  try { const c = localStorage.getItem(LS); if (Object.hasOwn(AIRPORTS, c)) A.code = c; } catch {}
  // theirs from last time, or the nearest. Until the driver is found they choose
  function code() {
    if (A.code) return A.code;
    const me = where(); if (!me) return null;
    return Object.entries(AIRPORTS).map(([c, [, lat, lng]]) => [c, Math.hypot(lat - me.lat, (lng - me.lng) * 0.62)]).sort((a, b) => a[1] - b[1])[0][0];
  }
  const shown = () => !!document.querySelector("#airl");
  async function load() {
    const c = code(); if (!c || A.busy) return;
    A.busy = true;
    try { A.got[c] = { ...(await api("arrivals", { airport: c })), asked: Date.now() }; A.err = ""; }
    catch (e) { A.err = e.message; A.got[c] = { ...(A.got[c] ?? {}), asked: Date.now() }; }
    A.busy = false; if (!shown()) return;
    draw(); if (code() !== c) return look();
    clearTimeout(timer); timer = setTimeout(() => { if (shown()) load(); }, KEEP);
  }
  function look() { const c = code(); if (c && Date.now() - (A.got[c]?.asked ?? 0) > KEEP) load(); }
  const line = (f) => { const [words, bad] = standing(f), moved = Math.abs(Date.parse(f.at) - Date.parse(f.due)) >= 5 * 60000, off = ["cancelled", "diverted"].includes(f.state);
    return `<div class="rank air${off ? " sus" : ""}"><div class="mi">${clock(off ? f.due : f.at)}</div><div class="t"><b>${esc(f.from || f.no)}</b><div class="r">${[f.no, f.to && `to ${f.to}`, terminal(f.terminal), f.belt && `Bags at belt ${f.belt}`].filter(Boolean).map(esc).join(" · ")}</div></div>
      <div class="airs${bad ? " bad" : ""}">${words}${moved && !off ? `<small>due ${clock(f.due)}</small>` : ""}</div></div>`; };
  function list(d) {
    const now = Date.now(), flat = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, ""), q = flat(A.q);
    const terms = [...new Set(d.flights.map((f) => f.terminal).filter(Boolean))].sort(); if (!terms.includes(A.term)) A.term = "";
    const live = d.flights.filter((f) => Date.parse(f.at) > now - GONE), fits = live.filter((f) => (!A.term || f.terminal === A.term) && (!q || flat(f.no).includes(q) || flat(f.from).includes(q)));
    const chips = terms.length > 1 ? `<div class="chips" style="margin-bottom:10px">${["", ...terms].map((t) => `<button class="chip${t === A.term ? " on" : ""}" data-airt="${esc(t)}" aria-pressed="${t === A.term}">${t ? esc(terminal(t)) : "All"}</button>`).join("")}</div>` : "";
    const groups = new Map(); for (const f of fits) { const k = Date.parse(f.at) <= now && f.state === "landed" ? "Just landed" : `${clock(f.at).slice(0, 2)}:00`; groups.set(k, [...(groups.get(k) ?? []), f]); }
    let left = A.all || q ? Infinity : SHOW, rows = "";
    for (const [k, fs] of groups) { if (left <= 0) break; const n = fs.filter((f) => !["cancelled", "diverted"].includes(f.state)).length;
      rows += `<div class="daygrp">${k === "Just landed" ? k : `From ${k}`} · ${n} flight${n === 1 ? "" : "s"}</div>` + fs.slice(0, left).map(line).join(""); left -= fs.length; }
    const no = number(A.q);
    return chips + (rows || `<p class="empty">${q ? "Not on this list." : "Nothing more is due on this list."}</p>`) + (left < 0 ? `<button class="btn alt" id="airall" style="width:100%">Show all ${fits.length}</button>` : "")
      + (no && !fits.some((f) => f.no === no) ? finder(no) : "");
  }
  const finder = (no) => `<button class="btn brick" id="airfind" style="width:100%;margin-bottom:10px"${A.finding ? " disabled" : ""}>${A.finding ? "Looking…" : `Look up flight ${esc(no)}`}</button>`;
  function found() {
    const r = A.found; if (!r) return "";
    const f = r.flight && oneLine(r.no, r.flight);
    return `<div id="airone">${r.err ? `<p class="err" role="alert">${esc(r.err)}</p>` : f ? line(f) + `<p class="note">Checked at ${clock(r.checked_at)}.${r.late ? " It may have changed since." : ""}</p>` : `<p class="empty">No times for ${esc(r.no)} today.</p>`}</div>`;
  }
  async function find(no) {
    if (A.finding) return; A.finding = true; A.found = null; draw();
    try { A.found = await api("flight_find", { flight: no }); } catch (e) { A.found = { no, err: e.message }; }
    A.finding = false; if (shown()) draw();
  }
  function html() {
    const c = code(), d = c && A.got[c], no = number(A.q);
    return `<div id="airl"><div class="chips" style="margin-bottom:10px">${Object.entries(AIRPORTS).map(([k, [n]]) => `<button class="chip${k === c ? " on" : ""}" data-air="${k}" aria-pressed="${k === c}">${n}</button>`).join("")}</div>
      <input class="rankq" id="airq" type="search" aria-label="Flight number or city" placeholder="Flight number or city" value="${esc(A.q)}" autocomplete="off">${found()}`
      + (!c ? `<p class="empty">Choose an airport.</p>` : d?.flights ? (A.err ? `<p class="err" role="alert">${esc(A.err)}</p>` : "") + list(d)
        + `<p class="note" style="margin-top:12px">Updated at ${clock(d.checked_at)}.${d.late ? " We can't update it right now, so check the airport's own board." : ""} Times can change. Flight data: AeroDataBox.</p>`
        : (A.err ? `<p class="err" role="alert">${esc(A.err)}</p>` : `<p class="empty">Getting the flights…</p>`) + (no ? finder(no) : "")) + `</div>`;
  }
  function wire(root) {
    const el = root.querySelector("#airl"); if (!el) return;
    el.querySelectorAll("[data-air]").forEach((b) => (b.onclick = () => { A.code = b.dataset.air; A.term = ""; A.all = false; A.err = ""; A.found = null; try { localStorage.setItem(LS, A.code); } catch {} draw(); }));
    el.querySelectorAll("[data-airt]").forEach((b) => (b.onclick = () => { A.term = b.dataset.airt; A.all = false; draw(); }));
    const q = el.querySelector("#airq");
    q.oninput = () => { A.q = q.value; A.found = null; const pos = q.selectionStart; draw(); const n = document.querySelector("#airq"); n?.focus(); n?.setSelectionRange(pos, pos); };
    q.onkeydown = (e) => { if (e.key === "Enter") document.querySelector("#airfind")?.click(); };
    const all = el.querySelector("#airall"), go = el.querySelector("#airfind"); if (all) all.onclick = () => { A.all = true; draw(); }; if (go) go.onclick = () => find(number(A.q));
    look();
  }
  return { html, wire };
}
