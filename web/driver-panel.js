// The panel beside the map on a tablet, in the new look: a row of icons along its top picks what's on it, so there's little to scroll and little to read.
// Phones and the old look keep the long pages in driver-app.html. What a button does is wired there, by the same data- attributes and ids as on those pages;
// only what's new here is wired at the bottom. Things that need reading (perks, the sticker, receipts...) open from a tile as the page they always were, with a way back.

export const ICON = {
  car: "M5 17H3v-5l2-5h14l2 5v5h-2M9 17h6M3 12h18M9 7V4h6v3M5 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0M15 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  card: "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM2 10h20M6 15h4",
  cal: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4",
  flag: "M6 21V4h12l-3 4 3 4H6",
  me: "M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4 21c1-5 4-7 8-7s7 2 8 7",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
  inbox: "M4 5h16l1 9v5H3v-5zM3 14h5l1.500 3h5L16 14h5",
  list: "M9 6h11M9 12h11M9 18h11M4 6h.5M4 12h.5M4 18h.5",
  tag: "M3 12V4h8l10 10-8 8zM7.500 8h.5",
  home: "M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6",
  keys: "M5 5h2M11 5h2M17 5h2M5 11h2M11 11h2M17 11h2M5 17h2M11 17h2M17 17h2",
  till: "M3 9h18v11H3zM6 9V4h12v5M3 15h18M10 17.500h4",
  chart: "M4 20V11M10 20V5M16 20v-7M21 20H2",
  solo: "M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM9 6h6v4H9zM9 14h.5M12 14h.5M15 14h.5M9 18h.5M12 18h.5M15 18h.5",
  ask: "M4 4h16v12h-9l-5 4v-4H4zM8 10h.5M12 10h.5M16 10h.5",
  swap: "M4 8h14l-4-4M20 16H6l4 4",
  off: "M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M6.500 6.500l11 11",
  clock: "M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M12 7v5l3 3",
  pin: "M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12zM9.500 9a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0",
  find: "M4 10.500a6.500 6.500 0 1 0 13 0a6.500 6.500 0 1 0-13 0M15.500 15.500L21 21",
  fire: "M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-2 1-4 2.500-5 0 2 1 3 2 3 2 0 2.500-4 1.500-9z",
  pound: "M17 7a4 4 0 0 0-8 1v7c0 2-1 4-3 5h12M6 13h8",
  doc: "M6 2h8l5 5v15H6zM14 2v5h5M9 13h7M9 17h7",
  mates: "M5 8a3.500 3.500 0 1 0 7 0a3.500 3.500 0 1 0-7 0M2 20c.5-4 3-6 6.500-6s6 2 6.500 6M15 4.800a3.500 3.500 0 0 1 0 6.400M17.500 14.500c2.500.5 4 2.500 4.500 5.500",
  set: "M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  tick: "M4 12.500l5 5L20 6.500",
  x: "M6 6l12 12M18 6L6 18",
  nav: "M12 3l7 18-7-4-7 4z",
  note: "M3 7h18v10H3zM9.500 12a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0M6 12h.5M17.500 12h.5",
  split: "M12 21v-8M12 13L5 6M12 13l7-7M5 11V6h5M14 6h5v5",
  tip: "M12 20s-8-5-8-11a4.300 4.300 0 0 1 8-2.200A4.300 4.300 0 0 1 20 9c0 6-8 11-8 11z",
  plus: "M12 5v14M5 12h14",
  back: "M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10",
  photo: "M3 7h4l2-3h6l2 3h4v13H3zM8.500 13a3.500 3.500 0 1 0 7 0a3.500 3.500 0 1 0-7 0",
  talk: "M4 4h16v12h-9l-5 4v-4H4z",
  star: "M12 3l2.700 5.800 6.300.800-4.600 4.300 1.200 6.200L12 17l-5.600 3.100 1.200-6.200L3 9.600l6.300-.8z",
  qr: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 20h2",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  shield: "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z",
  tool: "M14 6a4.500 4.500 0 0 1 6-2l-3 3 1 2 2 1 2-3a4.500 4.500 0 0 1-6 5l-8 8a2.100 2.100 0 0 1-3-3l8-8a4.500 4.500 0 0 1 1-3z",
  gift: "M4 11h16v10H4zM2 7h20v4H2zM12 7v14M12 7S10 2 7.500 3.500 9 7 12 7zM12 7s2-5 4.500-3.500S15 7 12 7z",
  sound: "M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11",
  phone: "M5 3h4l2 5-2.500 2a12 12 0 0 0 5.500 5.500l2-2.500 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z",
  mic: "M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3",
  sun: "M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500L19 19M5 19l1.500-1.500M17.500 6.500L19 5",
  train: "M7 3h10a2 2 0 0 1 2 2v10a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2zM5 11h14M8 21l2-3M16 21l-2-3M8.500 14.500h.5M15 14.500h.5",
  ticket: "M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4zM14 7v10",
  bag: "M5 8h14v12H5zM9 8V5h6v3",
  plane: "M12 3v6l8 5v2l-8-2.500V18l3 2v1l-3-1-3 1v-1l3-2v-4.500L4 16v-2l8-5"
};
export const icon = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;

// Each tab's icons, in order: [caption, icon]
const TABS = {
  offers: { offers: ["Offers", "bell"], inbox: ["Inbox", "inbox"], mine: ["My jobs", "list"], price: ["Price", "tag"], way: ["My way", "home"] },
  pay: { take: ["Take", "keys"], today: ["Today", "till"], earn: ["Earnings", "chart"], reader: ["Reader", "solo"] },
  rota: { jobs: ["Jobs", "cal"], ask: ["Asked", "ask"], cover: ["Passed", "swap"], off: ["Time off", "off"], remind: ["Alerts", "bell"] },
  ranks: { near: ["Nearest", "pin"], find: ["Search", "find"], busy: ["Busy", "fire"], fare: ["Fare", "pound"] },
  me: { prof: ["Profile", "me"], docs: ["Papers", "doc"], club: ["Club", "mates"], set: ["Settings", "set"] },
};
const DOC_ICON = { badge_expiry: "me", licence_expiry: "card", vehicle_licence_expiry: "car", insurance_expiry: "shield", mot_expiry: "tick", service_due: "tool", tax_due: "doc" };
const DOC_NAME = { badge_expiry: "Badge", licence_expiry: "Licence", vehicle_licence_expiry: "Cab licence", insurance_expiry: "Insurance", mot_expiry: "MOT", service_due: "Service", tax_due: "Road tax" };

/** x: what the panel needs from driver-app.html, by its name there */
export function makePanel(x) {
  const { $, $$, S, TC, esc, hhmm, dayName } = x;
  const pick = {};   // the icon picked on each tab, and the row that's open
  let deep = null;   // a page opened from a tile, until the way back or another icon is tapped

  // ---------- pieces ----------
  const tile = (ic, name, value = "", attrs = "", tone = "", el = "button") => `<${el} class="ptl" ${attrs}>${icon(ic)}<b>${esc(name)}</b>${value !== "" && value != null ? `<em class="${tone}">${esc(value)}</em>` : ""}</${el}>`;
  const flip = (ic, name, id, on) => `<label class="ptl tg">${icon(ic)}<b>${esc(name)}</b><input type="checkbox" id="${id}"${on ? " checked" : ""}><em></em></label>`;
  const tiles = (n, ...all) => `<div class="tls c${n}">${all.filter(Boolean).join("")}</div>`;
  const row = (ic, name, right = "", { attrs = "", tone = "", sub = "", el = "button" } = {}) => `<${el} class="rw" ${attrs}><i class="${tone}">${icon(ic)}</i><span><b>${esc(name)}</b>${sub ? `<small>${sub}</small>` : ""}</span>${right !== "" && right != null ? `<em class="${tone}">${esc(right)}</em>` : ""}</${el}>`;
  const head = (t) => `<h2 class="hd">${esc(t)}</h2>`;
  const btn = (ic, name, attrs, go = false) => `<button class="${go ? "go" : ""}" ${attrs}>${icon(ic)}<span>${esc(name)}</span></button>`;
  const btns = (...all) => `<div class="obs">${all.filter(Boolean).join("")}</div>`;
  const none = (ic, t, more = "") => `<div class="nil">${icon(ic)}<b>${esc(t)}</b>${more}</div>`;
  const field = (id, name, hint, ic, value = "", more = "") => `<form class="fld" id="${id}"><input name="${name}" aria-label="${esc(hint)}" placeholder="${esc(hint)}" value="${esc(value)}" autocomplete="off" required ${more}><button aria-label="Go">${icon(ic)}</button></form>`;
  const cash = (p) => p == null ? "" : `£${(p / 100).toFixed(p % 100 ? 2 : 0)}`;
  const at = (iso) => `${dayName(iso) === "Today" ? "" : `${dayName(iso)} `}${hhmm(iso)}`;
  const firms = () => TC.on ? TC.firms.filter((f) => f.home) : [{ company_id: S.firm ?? "", firm: "", home: S.d }];
  const first = (n) => String(n ?? "").split(" ")[0];
  const tel = (p) => `tel:+${esc(String(p).replace(/\D/g, ""))}`;

  /** The top of a job card: the money in lights, when and how many, from and to, then a line of small print. */
  function trip(j, pence, { small = [], cls = "offer", id = "", vip = j.vip && !j.pickup } = {}) {
    const eta = S.eta[j.id]?.mins, late = eta != null && Date.now() + eta * 6e4 > +new Date(j.pickup_at) + 5 * 6e4, day = dayName(j.pickup_at);
    const print = [...small.map(esc), j.flight ? `${icon("plane")}${esc(j.flight)}` : "", j.cabs > 1 ? `${j.cabs} cabs` : "", S.going && S.way[j.id] != null ? `<b class="ok">${icon("home")}On your way</b>` : "", eta != null ? `<b class="${late ? "bad" : ""}">${eta} min away</b>` : ""].filter(Boolean);
    return `<div class="card jb ${cls}" ${id ? `id="${id}"` : ""}><div class="jh"><b class="lt">${cash(pence)}</b><span>${icon("clock")}<span>${day === "Today" ? "" : `<small>${esc(day)}</small>`}${esc(hhmm(j.pickup_at))}</span></span>${j.pax ? `<span>${icon("me")}${j.pax}</span>` : ""}${j.bags ? `<span>${icon("bag")}${j.bags}</span>` : ""}</div>
      <div class="jr">${vip ? `<div><i></i>VIP job</div>` : `<div><i></i><span>${esc(j.pickup)}</span></div>${(j.vias ?? []).map((v) => `<div><i class="v"></i><span>${esc(v)}</span></div>`).join("")}${j.dropoff ? `<div><i class="e"></i><span>${esc(j.dropoff)}</span></div>` : ""}`}</div>
      ${print.length ? `<div class="jp">${print.join("<u>·</u>")}</div>` : ""}`;   // the caller closes it
  }

  // ---------- jobs ----------
  const waiting = (d) => d.offers.filter((o) => o.status !== "interested");
  const bidsOpen = (d) => (d.bids ?? []).filter((b) => b.status === "sent" && !b.outcome);
  const live = (d) => d.jobs.filter((j) => j.status === "allocated");
  function offers(d) {
    x.wayCheck(d.offers); x.etaCheck([...d.offers, ...x.OFFERS.list()]);
    const list = S.going ? [...d.offers].sort((a, b) => (S.way[b.id] != null) - (S.way[a.id] != null)) : d.offers;
    const out = x.OFFERS.list().map(x.dispatchCard).join("") + x.offBanner(d) + list.map((o) => {
      const mine = o.status === "interested", picks = "status" in o && !d.first_accept, small = [x.firmName(), o.ref];
      if (mine) return trip(o, o.bid_pence ?? o.pay_pence, { small, cls: "said" }) + `<div class="jw">${icon("clock")}Waiting for the office</div>${btns(btn("x", "Can't now", `data-ow="${o.id}"`), btn("tag", "My price", `data-oc="${o.id}"`))}${x.counterForm(o)}</div>`;
      return trip(o, o.pay_pence, { small }) + `<div class="left" data-exp="${esc(o.expires_at)}"></div>${btns(btn("x", "No", `data-no="${o.id}"`), picks && btn("tag", "Price", `data-oc="${o.id}"`), btn("tick", "Accept", `data-yes="${o.id}"`, true))}${picks ? x.counterForm(o) : ""}</div>`;
    }).join("");
    return out || none("bell", "No offers");
  }
  /** Jobs nobody has taken, from every firm (driver-inbox.js) */
  const inbox = () => { x.wayCheck(x.INBOX.list()); return x.INBOX.jobs(); };
  function mine(d) {
    const jobs = live(d), done = d.jobs.filter((j) => j.status === "done"), open = jobs.find((j) => j.id === pick.job)?.id ?? (jobs.find((j) => j.on_way_at) ?? jobs[0])?.id;
    let out = x.TRIP.card() + x.LINE.card(), last = "";
    for (const j of jobs) {
      const g = dayName(j.pickup_at); if (g !== last && !(g === "Today" && !last)) out += head(g); last = g;
      out += j.id === open ? job(j, d) : row("car", `${hhmm(j.pickup_at)}  ${j.dropoff || j.pickup}`, cash(j.pay_pence), { attrs: `data-pjob="${j.id}"` });
    }
    if (done.length) out += head("Finished") + done.map((j) => { const p = d.cards?.[j.id]?.status === "paid";
      return row(j.outcome === "no_show" ? "x" : "tick", `${hhmm(j.pickup_at)}  ${j.dropoff || j.pickup}`, cash(j.pay_pence), { attrs: `data-payjob="${j.id}"`, tone: "ok", sub: j.outcome === "no_show" ? "No-show" : p ? "Paid by card" : "" }); }).join("");
    return out || none("list", "No jobs");
  }
  /** The driver's own job: what to do next, and everything else as a captioned icon. */
  function job(j, d) {
    const tap = x.TAPS.get(j.id), tapped = x.STEPS.findIndex(([s]) => s === tap?.to), next = tap?.to === "no_show" ? null : x.STEPS.find(([, , key], i) => !j[key] && i > tapped);
    const there = j.arrived_at || j.pob_at || ["arrived", "pob", "done", "no_show"].includes(tap?.to), asking = d.passes?.asking?.find((a) => a.cab === j.id), paid = d.cards?.[j.id]?.status === "paid";
    const step = !next ? "" : next[0] === "arrived" ? x.ARRIVE.html(j.pickup_lat, j.pickup_lng, `data-step="arrived" data-cab="${j.id}"`) : btn(next[0] === "on_way" ? "car" : next[0] === "pob" ? "me" : "tick", next[0] === "pob" ? "On board" : next[0] === "done" ? "Job done" : next[1], `data-step="${next[0]}" data-cab="${j.id}"`, true);
    const office = x.officeHref(d);
    return trip(j, j.pay_pence, { small: [`${j.passenger ?? ""}${j.label ? ` (${j.label})` : ""}`, x.firmName(), j.ref].filter(Boolean), cls: "mine", id: `job-${j.id}` })
      + (j.notes ? `<div class="msg">${esc(j.notes)}</div>` : "") + x.cardJob(j) + (tap ? x.tapWaits(tap, x.STEPS[tapped]?.[1] ?? "Passenger didn't show") : "")
      + btns(btn("nav", "Sat nav", `data-navjob="${j.id}"`), step) + "</div>"
      + tiles(3, there ? j.arrived_at && !j.pob_at && !tap ? tile("x", "No-show", "", `data-step="no_show" data-cab="${j.id}"`) : "" : !d.passes?.on ? "" : asking ? tile("clock", "Asking", String(asking.who?.filter((w) => !w.no).length ?? ""), `data-pgo="rota.cover"`) : tile("swap", "Pass on", "", `data-pass="${j.id}"`),
        there || !d.passes?.on ? "" : tile("back", "Can't do", "", `data-pback="${j.id}"`),
        paid ? "" : tile("card", "Pay", "", `data-payjob="${j.id}"`), office ? tile("talk", "Office", "", `href="${esc(office)}" target="_blank" rel="noopener"`, "", "a") : "",
        tile("pin", j.pob_at ? "Maps: to" : "Maps", "", `href="${esc(j.pob_at ? x.maps(j.dropoff, j.vias) : x.maps(j.pickup))}" target="_blank" rel="noopener"`, "", "a"));
  }
  function price(d) {
    const all = d.bids ?? [], open = bidsOpen(d); x.wayCheck(all); x.etaCheck(open);
    return [...open, ...all.filter((b) => !open.includes(b))].map((b) => {
      const small = [x.firmName(), b.ref, b.vehicle ? x.VEH[b.vehicle] ?? b.vehicle : "", b.return_at ? `Return ${at(b.return_at)}` : ""].filter(Boolean);
      if (open.includes(b)) return trip(b, b.offer_pence, { small }) + `<div class="left" data-exp="${esc(b.expires_at)}"></div><div data-bb="${b.id}">${btns(btn("x", "No", `data-ba="decline"`), btn("tag", "Price", `data-bc="${b.id}"`), btn("tick", "Accept", `data-ba="accept"`, true))}</div>${x.bidForm(b)}</div>`;
      const off = b.outcome === "off";
      return trip(b, b.bid_pence ?? b.offer_pence, { small, cls: b.picked ? "said" : "" }) + `<div class="jw${off ? " bad" : ""}">${icon(off ? "x" : b.picked ? "tick" : "clock")}${off ? "Customer said no" : b.picked ? "Picked. Waiting for the customer" : "Waiting for the office"}</div>${off || b.picked ? "" : btns(btn("x", "Withdraw", `data-bw="${b.id}"`))}</div>`;
    }).join("") || none("tag", "Nothing to price");
  }
  function way() {
    const g = S.going;
    return (g ? row("flag", g.q, `${g.miles} mi`, { el: "div", tone: "ok" }) + tiles(2, tile("nav", "Go", "", `id="gtnav"`), tile("x", "Clear", "", `id="gtclear"`)) + (TC.on ? tiles(1, flip("mates", "Show my club", "gtshare", x.goShareOn())) : "") + x.TOWARDS.tick(g)
      : `<form class="fld" id="gtf"><input name="pc" aria-label="Area or postcode" placeholder="Area or postcode" autocomplete="off" required><button aria-label="Set">${icon("flag")}</button><div class="pl" role="group" aria-label="How close">${[1, 3, 5, 10].map((m) => `<label><input type="radio" name="mi" value="${m}"${m === (pick.miles ?? 5) ? " checked" : ""}><span>${m} mi</span></label>`).join("")}</div><div id="gtl"></div></form>`);
  }

  // ---------- diary ----------
  const own = (s) => (TC.on ? S.tools?.own ?? [] : []).filter((o) => o.status === s);
  const officeAsks = () => firms().flatMap((f) => (f.home.passes?.asks ?? []).map((a) => ({ ...a, firm: f.firm || f.home.company, company_id: f.company_id })));
  const passing = () => firms().flatMap((f) => (f.home.passes?.asking ?? []).map((a) => ({ ...a, firm: f.firm || f.home.company, company_id: f.company_id, job: f.home.jobs?.find((j) => j.id === a.cab) }))).filter((a) => a.job);
  const away = () => (TC.on && S.tools?.diary_missing ? `<div class="msg">Your own bookings can't be shown just now. They're safe on TaxiCode. Please try again in a minute.</div>` : "");   // it didn't answer
  function diary(d) {
    const items = [...x.diaryJobs(d), ...[...own("booked"), ...own("no_show")].map((o) => ({ ...o, own: true }))].sort((a, b) => (a.pickup_at < b.pickup_at ? -1 : 1));
    const open = items.find((j) => j.id === pick.diary)?.id ?? items[0]?.id; let out = away(), last = "";
    for (const j of items) {
      const g = dayName(j.pickup_at); if (g !== last) out += head(g); last = g;
      const p = j.own ? j.price_pence : j.pay_pence;
      if (j.id !== open) { out += row(j.own ? "me" : "car", `${hhmm(j.pickup_at)}  ${j.dropoff || j.pickup || "VIP job"}`, cash(p), { attrs: `data-pdiary="${esc(j.id)}"` }); continue; }
      const mate = j.source === "mate";
      if (j.own) out += trip(j, p, { small: [mate ? `From ${first(x.mateName(j.passed_from))}` : j.passenger, j.flight_info?.actual_arr ? "Landed" : j.flight_info?.delay_min >= 15 ? `${j.flight_info.delay_min} min late` : "", j.series ? "Regular" : ""].filter(Boolean), cls: "mine" }) + x.SHOW.html(j, { btn, btns }) + (j.status === "no_show" ? "" : btns(btn("doc", "Edit", `data-own="${esc(j.id)}"`), j.arrived_at ? "" : mate ? btn("back", "Give back", `data-pgive="${esc(j.id)}"`) : btn("swap", "Pass on", `data-ppass="${esc(j.id)}"`, true))) + "</div>";
      else { const h = firms().find((f) => f.company_id === j.company_id)?.home ?? d, asking = h.passes?.asking?.some((a) => a.cab === j.id), can = h.passes?.on && !j.arrived_at;
        out += trip(j, p, { small: [j.firm || d.company, j.ref], cls: "mine" }) + btns(btn("list", "Open", `data-dj="${esc(j.id)}" data-df="${esc(j.company_id)}"`), can && (asking ? btn("clock", "Asking", `data-pgo="rota.cover"`) : btn("swap", "Pass on", `data-pass="${esc(j.id)}" data-pf="${esc(j.company_id)}"`, true))) + "</div>"; }
    }
    return (out || none("cal", "Nothing booked")) + (TC.on ? tiles(1, tile("plus", "Add job", "", `id="ownadd"`)) : "");
  }
  function asked() {
    const fav = own("asked"), list = [...officeAsks().map((o) => ({ ...o, office: true })), ...fav].sort((a, b) => (a.pickup_at < b.pickup_at ? -1 : 1));
    return list.map((o) => {
      if (o.office) return trip(o, o.pay_pence, { small: [`From ${first(o.from)}`, o.firm, o.ref] }) + btns(btn("x", "No", `data-pans="${esc(o.id)}" data-pf="${esc(o.company_id)}" data-y="0"`), btn("tick", "Accept", `data-pans="${esc(o.id)}" data-pf="${esc(o.company_id)}" data-y="1"`, true)) + "</div>";
      const mate = o.source === "mate", cover = !mate && x.canCover(o);
      return trip(o, o.price_pence, { small: [mate ? `From ${first(x.mateName(o.passed_from))}` : o.passenger ?? "Passenger"] }) + (o.note ? `<div class="msg">${esc(o.note)}</div>` : "")
        + btns(!mate && o.phone ? `<a href="${tel(o.phone)}">${icon("phone")}<span>Call</span></a>` : "", btn(cover ? "swap" : "x", cover ? "Pass on" : "No", `data-oa="${esc(o.id)}" data-yes="0"${cover ? " data-cover" : ""}`), btn("tick", "Accept", `data-oa="${esc(o.id)}" data-yes="1"`, true)) + "</div>";
    }).join("") || none("ask", "Nobody's asking");
  }
  function cover() {
    const who = (list) => list.map((w) => row(w.no ? "x" : "clock", w.name, w.no ? "Can't" : "Asking", { el: "div", tone: w.no ? "off" : "" })).join("");
    let out = passing().map((a) => head(`${at(a.job.pickup_at)}  ${a.job.dropoff || a.job.pickup}, ${a.firm}`) + who(a.who ?? []) + tiles(1, tile("back", "Take back", "", `data-pstop="${esc(a.cab)}" data-pf="${esc(a.company_id)}"`))).join("");
    out += own("passing").map((o) => head(`${at(o.pickup_at)}  ${o.dropoff || o.pickup}`) + who((o.asking?.length ? o.asking : [o.passed_to]).map((c) => ({ name: x.mateName(c) })))
      + tiles(o.pass_was === "asked" ? 2 : 1, tile("back", "Take back", "", `data-pcx="${esc(o.id)}"`), o.pass_was === "asked" && tile("x", "Say no", "", `data-pcx="${esc(o.id)}" data-no="1"`))).join("");
    const done = [...own("passed").filter((o) => new Date(o.pickup_at) > new Date()).map((o) => { const m = S.tools.mates?.find((y) => y.code === o.passed_to);
      return { at: o.pickup_at, html: row(m?.phone ? "phone" : "tick", o.dropoff || o.pickup, first(x.mateName(o.passed_to)), { tone: "ok", sub: esc(at(o.pickup_at)), ...(m?.phone ? { el: "a", attrs: `href="${tel(m.phone)}"` } : { el: "div" }) }) }; }),
      ...firms().flatMap((f) => (f.home.passes?.done ?? []).map((o) => ({ at: o.pickup_at, html: row(o.back ? "back" : "tick", o.pickup ?? "VIP job", o.back ? "Office" : first(o.to), { tone: "ok", el: "div", sub: `${esc(at(o.pickup_at))} · Office told` }) })))].sort((a, b) => (a.at < b.at ? -1 : 1));
    if (done.length) out += head("Done") + done.map((o) => o.html).join("");
    return out || none("swap", "Nothing passed on");
  }
  function off(d) {
    const mine = [...new Map(d.rota.filter((r) => r.mine && new Date(r.e) > new Date()).map((r) => [r.id, r])).values()], day0 = new Date(); day0.setHours(0, 0, 0, 0);
    const words = (r) => dayName(r.s) === dayName(r.e) ? `${dayName(r.s)} ${hhmm(r.s)} to ${hhmm(r.e)}` : `${dayName(r.s)} to ${dayName(new Date(+new Date(r.e) - 1).toISOString())}`;
    const shifts = d.rota.filter((r) => !r.mine && new Date(r.e) > new Date() && new Date(r.s) - day0 < 14 * 864e5).sort((a, b) => (a.s < b.s ? -1 : 1));
    return tiles(1, tile("plus", "Book off", "", `id="addaway"`))
      + mine.map((r) => row("off", words(r), "✕", { attrs: `data-rm="${r.id}" aria-label="Remove ${esc(words(r))}"`, sub: [x.KINDS[r.kind], r.note].filter(Boolean).map(esc).join(" · ") })).join("")
      + (shifts.length ? head("Your hours") + shifts.map((r) => row(r.kind === "shift" ? "clock" : "off", dayName(r.s), `${hhmm(r.s)} to ${hhmm(r.e)}`, { el: "div", tone: r.kind === "shift" ? "ok" : "", sub: r.kind === "shift" ? "" : esc(x.KINDS[r.kind]) })).join("") : "");
  }
  const remind = (d) => { const m = x.remindMins(d); return head("Before each job") + `<div class="pl big" role="group" aria-label="Before each job">${[[1440, "24 hr"], [120, "2 hr"], [60, "1 hr"], [30, "30 min"]].map(([v, w]) => `<button class="${m.includes(v) ? "on" : ""}" data-rmd="${v}" aria-pressed="${m.includes(v)}">${w}</button>`).join("")}</div>`; };

  // ---------- ranks ----------
  /** Tap it to see it on the map, where its dot has the same number. The arrow starts the sat nav. */
  function rank({ r, mi }, n, v) {
    const s = x.rankTold(r[0])?.s, ours = S.rc?.counts?.[r[0]], sus = r[8] === "suspended", tone = sus ? "bad" : s === "moving" ? "ok" : s === "waiting" ? "amb" : "off";
    const sub = [sus ? "Suspended" : { waiting: "Passengers waiting", moving: "Moving", slow: "Slow" }[s], r[5] ? `${r[5]} space${r[5] === 1 ? "" : "s"}` : "", ours ? `${ours} of ours` : ""].filter(Boolean).join(" · ");
    return `<div class="rkr${S.rsel === r[0] ? " sel" : ""}" data-rkrow="${esc(r[0])}"><button class="t"><i class="num ${tone}">${n + 1}</i><span><b>${esc(x.rankName(r))}</b><small class="${tone}">${sub}</small></span><em>${mi == null ? "" : mi < 0.1 ? "Here" : `${mi.toFixed(1)} mi`}</em></button><button class="gob" data-rk="${esc(r[0])}" aria-label="Sat nav to ${esc(x.rankName(r))}">${icon("nav")}</button>`
      + (v.asked.has(r[0]) ? `<div class="pl" role="group" aria-label="You're here. How is it?">${[["waiting", "People waiting"], ["moving", "Moving"], ["slow", "Slow"]].map(([k, t]) => `<button data-rksay="${k}" data-rkc="${esc(r[0])}">${t}</button>`).join("")}</div>` : "") + "</div>";
  }
  function near() {
    const v = x.rankView(""); if (!v) return none("clock", "Loading");
    if (v.far) return none("pin", "Only London ranks");
    return v.at ? v.shown.slice(0, 10).map((r, i) => rank(r, i, v)).join("") : none("pin", S.rposErr || "Finding you");
  }
  function find() {
    const v = x.rankView(S.rq ?? ""); if (!v) return none("clock", "Loading");
    return `<div class="fld"><input id="rankq" type="search" aria-label="Rank name" placeholder="Rank name" value="${esc(S.rq ?? "")}" autocomplete="off"></div>` + (!S.rq ? none("find", "Type a rank or a street") : v.shown.length ? v.shown.slice(0, 10).map((r, i) => rank(r, i, v)).join("") : none("find", "No rank found"));
  }
  const BUSY_ICON = { event: "ticket", train: "train", line: "train", tube: "train" };
  const busy = () => (S.busyItems ?? []).slice(0, 6).map((i) => row(BUSY_ICON[i.kind] ?? "fire", i.title, "", { el: "div", tone: "amb", sub: esc(i.detail ?? "") })).join("") + ((S.busyItems ?? []).length ? "" : none("fire", x.busyOn() ? "Quiet near you" : "Alerts are off"))
    + tiles(2, tile("fire", "Show on map", "", `id="rkheat"`), flip("bell", "Alerts", "busytogme", x.busyOn()));
  function fare() {
    const f = S.fare;
    return field("faref", "to", "Postcode", "find", f?.q ?? "") + (!f ? none("pound", "Fare from here") : f.err ? `<p class="err" role="alert">${esc(f.err)}</p>` : f.busy ? none("clock", "Working it out")
      : tiles(3, tile("pound", "Fare", `${cash(Math.round(f.lo) * 100)} to ${cash(Math.round(f.hi) * 100)}`, "", "", "div"), tile("flag", "Miles", f.miles.toFixed(1), "", "", "div"), tile("clock", "Time", f.mins ? `${f.mins} min` : "--", "", "", "div")) + (f.extra ? `<div class="jw">${esc(f.extra)}</div>` : "") + tiles(1, tile("nav", "Go", "", `id="farego"`)) + `<p class="tiny">TfL range, tariff ${f.t}. The meter decides.</p>`);
  }

  // ---------- me ----------
  const noCode = () => none("me", "Sign in with your TaxiCode", `<a class="btn brick bigbtn" href="${esc(x.signup)}">Get a TaxiCode</a>`);
  const loading = () => { x.loadTools(); return none("clock", "Loading"); };
  function profile() {
    if (!TC.on) return noCode(); const t = S.tools; if (!t) return loading();
    const r = t.ratings;
    return x.JOIN.card() + (TC.info?.code ? row("me", "Your TaxiCode", TC.info.code, { el: "div", attrs: `id="mycode"`, tone: "amb" }) : "") + tiles(2, tile("photo", "Photo", t.profile?.photo ? "✓" : "Add", `id="prphoto"`, t.profile?.photo ? "ok" : ""), t.langs && tile("talk", "Languages", String(t.langs.length + 1), `id="langedit"`), tile("star", "Ratings", r.count ? `★ ${r.stars}` : "None yet", `data-pdeep="ratings"`),
      tile("qr", "Cab sticker", "", `data-pdeep="sticker"`), tile("doc", "About me", "", `id="predit"`), tile("eye", "Who sees me", "", `data-pdeep="who"`), tile("me", "My page", "", `href="${esc(t.sticker_url)}" target="_blank" rel="noopener"`, "", "a"), tile("gift", "Perks", "", `data-pdeep="perks"`)) + `<input type="file" id="prfile" accept="image/*" hidden>`;
  }
  function papers() {
    if (!TC.on) return noCode(); const t = S.tools; if (!t) return loading();
    return tiles(2, ...Object.keys(DOC_NAME).map((k) => { const v = t.docs[k], n = v ? x.daysTo(v) : null;
      return tile(DOC_ICON[k], DOC_NAME[k], n == null ? "No date" : n < 0 ? "Ran out" : n === 0 ? "Today" : n <= 60 ? `${n} day${n === 1 ? "" : "s"}` : "OK", `data-pdoc="${k}"`, n == null ? "off" : n < 0 ? "bad" : n <= 30 ? "" : "ok"); }), flip("bell", "Remind me", "docal", t.doc_alerts));
  }
  function club() {
    if (!TC.on) return noCode(); const t = S.tools; if (!t) return loading();
    if (t.diary_missing) return head("TaxiCode Club") + none("clock", "Can't be shown just now", "Safe on TaxiCode. Try again in a minute.");
    const ms = t.mates ?? [];
    return head("TaxiCode Club") + field("mateadd", "code", "Add a TaxiCode", "plus", "", `maxlength="4" style="text-transform:uppercase"`)
      + ms.map((m) => m.status === "asks_me" ? row("ask", m.name, "Asks you", { el: "div" }) + btns(btn("x", "No", `data-mans="${esc(m.code)}" data-yes="0"`), btn("tick", "Yes", `data-mans="${esc(m.code)}" data-yes="1"`, true))
        : row(m.status === "yes" ? "tick" : m.status === "asked" ? "clock" : "x", m.name, m.status === "yes" ? m.code : m.status === "asked" ? "Asked" : "Said no", { attrs: `data-pmate="${esc(m.code)}"`, tone: m.status === "yes" ? "ok" : "off", sub: m.going ? `Heading to ${esc(m.going.q)}` : "" })
          + (pick.mate === m.code ? btns(m.phone ? `<a href="${tel(m.phone)}">${icon("phone")}<span>Call</span></a>` : "", btn("x", "Remove", `data-mrm="${esc(m.code)}"`)) : "")).join("")
      + tiles(2, flip("swap", "Auto pass", "coverauto", t.cover_auto !== false), t.invite?.url && tile("phone", "Invite", "", `data-pdeep="invite"`));
  }
  function settings() {
    return tiles(2, flip("sound", "Read jobs", "readjobs", x.READ.on()), tile("nav", "Voices", "", `data-pdeep="voice"`), x.callsPage() && tile("phone", "Calls", "", `data-pdeep="calls"`), tile("mic", "SOS sound", "", `data-pdeep="sos"`), tile("sun", "Old look", "", `id="lookold"`));
  }

  // ---------- pages opened from a tile, and money ----------
  const DEEP = { ratings: () => x.ratingsCard(S.tools), sticker: () => x.stickerCard(S.tools), who: () => x.whoCard(), perks: () => x.perksCard() || none("gift", "No perks yet"), invite: () => x.inviteCard(S.tools), receipts: () => S.tools ? x.receiptsCard(S.tools) : loading(), voice: () => x.voicePage(), calls: () => x.callsPage() || none("phone", "No calls set up"), sos: () => x.sosPage() };
  function earnings() {
    if (!TC.on) return noCode(); const l = S.tools?.log; x.loadTools(); if (!l) return none("clock", "Loading");
    const box = (ic, name, view, v) => tile(ic, name, `£${Math.round((v.fares_pence + v.tips_pence) / 100).toLocaleString("en-GB")}`, `data-earn="${view}"`);
    return (l.today ? tiles(3, box("sun", "Today", "day", l.today), box("cal", "Week", "week", l.week), box("chart", "Month", "month", l.month)) : "") + tiles(2, tile("doc", "Reports", "", `data-earn="week"`), tile("plus", "Add", "", "data-earnadd"));
  }

  const pay = () => `<div id="paybox">${x.PAY.html()}</div>`;   // it redraws itself in there
  const DRAW = {
    offers: { offers, inbox, mine, price, way }, rota: { jobs: diary, ask: asked, cover, off, remind }, ranks: { near, find, busy, fare }, me: { prof: profile, docs: papers, club, set: settings },
    pay: { take: pay, today: () => pay() + (TC.on ? tiles(1, tile("doc", "Receipts", "", `data-pdeep="receipts"`)) : ""), earn: earnings, reader: pay },
  };
  const counts = (d) => ({ "offers.offers": waiting(d).length + x.OFFERS.list().length, "offers.inbox": x.INBOX.count(), "offers.mine": live(d).length + x.LINE.count(), "offers.price": bidsOpen(d).length,
    "rota.ask": own("asked").length + officeAsks().length, "rota.cover": own("passing").length + passing().length,
    "me.docs": TC.on && S.tools ? Object.values(S.tools.docs).filter((v) => v && x.daysTo(v) <= 14).length : 0, "me.club": (TC.on ? S.tools?.mates ?? [] : []).filter((m) => m.status === "asks_me").length });
  /** Is this tab drawn here? The boss's New jobs tab isn't. */
  const on = (tab = S.tab) => x.wide() && tab in TABS;
  /** The icon that's lit: the one tapped, else for Jobs whichever has something on it. */
  function sub(tab = S.tab) {
    if (pick[tab] && pick[tab] in TABS[tab]) return pick[tab];
    if (tab !== "offers" || !S.d) return Object.keys(TABS[tab])[0];
    const c = counts(S.d); return c["offers.offers"] ? "offers" : c["offers.mine"] || x.TRIP.on() ? "mine" : c["offers.price"] ? "price" : (x.INBOX.quiet() && x.INBOX.on()) || x.INBOX.waiting() ? "inbox" : "offers";
  }
  const go = (tab, to = null) => { pick[tab] = to; deep = null; };
  /** Is what's showing one firm's own? The rest is from every firm, or the driver's. */
  const firmly = () => ["offers.offers", "offers.mine", "offers.price", "rota.off"].includes(`${S.tab}.${sub()}`);
  const job1 = (id) => { pick.job = id; };
  function bar(el, d) {
    const n = counts(d), lit = sub();
    const html = Object.entries(TABS[S.tab]).map(([id, [name, ic]]) => `<button data-pi="${id}" class="${id === lit ? "on" : ""}" aria-pressed="${id === lit}">${icon(ic)}<span>${name}</span>${n[`${S.tab}.${id}`] ? `<i class="n">${n[`${S.tab}.${id}`]}</i>` : ""}</button>`).join("");
    if (el.was !== html) el.innerHTML = el.was = html;   // left alone when nothing's new, so a tap isn't lost
    $$("[data-pi]", el).forEach((b) => (b.onclick = () => { go(S.tab, b.dataset.pi); if (S.tab === "ranks" && b.dataset.pi === "busy") x.busyLook(); x.draw(); scrollTo(0, 0); }));
  }
  const html = (d) => `<div class="pn" data-pane="${S.tab}.${deep ?? sub()}">${deep ? `<button class="bk" data-pdeep="">${icon("back")}Back</button><div class="dp">${DEEP[deep]()}</div>` : DRAW[S.tab][sub()](d)}</div>`;

  // ---------- what's new here ----------
  function wire(root) {
    const all = (q, f) => $$(q, root).forEach((b) => (b.onclick = () => f(b)));
    all("[data-pjob]", (b) => { pick.job = b.dataset.pjob; x.draw(); });
    all("[data-pdiary]", (b) => { pick.diary = b.dataset.pdiary; x.draw(); });
    all("[data-pmate]", (b) => { pick.mate = pick.mate === b.dataset.pmate ? null : b.dataset.pmate; x.draw(); });
    all("[data-pdeep]", (b) => { deep = b.dataset.pdeep || null; x.draw(); scrollTo(0, 0); });
    all("[data-pgo]", (b) => { const [tab, to] = b.dataset.pgo.split("."); S.tab = tab; go(tab, to); x.draw(); });
    $$("#gtf [name=mi]", root).forEach((b) => (b.onchange = () => { pick.miles = Number(b.value); b.blur(); }));   // kept if the panel's drawn again
    all("[data-pdoc]", (b) => (["service_due", "tax_due"].includes(b.dataset.pdoc) ? x.upkeepDialog() : x.docsDialog()));
    all("[data-ppass]", (b) => { const o = S.tools?.own?.find((y) => y.id === b.dataset.ppass); if (o) x.passOwn(b, o); });
    all("[data-pgive]", (b) => { const o = S.tools?.own?.find((y) => y.id === b.dataset.pgive); if (o) x.giveBack(b, o); });
  }
  return { on, sub, go, job: job1, firmly, bar, html, wire, asks: officeAsks };
}
