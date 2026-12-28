// The driver's Privilege Passes with a General Dispatcher firm that has them on (its 180): which trips earned some, how many were claimed, and the points
// from them. A venue that a passenger visits pays the firm, and 100 points (£1) of it is the driver's: waiting until the venue has paid, then confirmed.
// A firm has TaxiPass instead (its 188) or the passes, never both: there the passengers earn points, and the driver's share of each reward used is in pounds.
// No passenger's name or number comes here. The QR code only opens the firm's WhatsApp, which knows the passenger by their own number, so a picture of it
// is no use to anyone else. Asked for when it's opened, not all the time.
const FRESH = 20000;

/** x: { esc, money, hhmm, dayName, qrSvg, firms() → [{ key, firm, points: TaxiPass }] with either on, ask(key) → its reply, showing(), changed() } */
export function makeRewards(x) {
  const got = new Map();   // key → { at, r, bad, busy }
  let open = false, qr = false;
  const s = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const points = (pence) => `${Number(pence).toLocaleString("en-GB")} points`;   // 1 point is 1p
  const on = () => x.firms().length > 0, tp = () => x.firms().every((f) => f.points);
  function look(force) {
    for (const { key } of x.firms()) {
      const g = got.get(key) ?? { at: 0 }; got.set(key, g);
      if (g.busy || (!force && Date.now() - g.at < FRESH)) continue;
      g.busy = true;
      x.ask(key).then((r) => { g.r = r; g.bad = false; }, () => { g.bad = true; }).finally(() => { g.busy = false; g.at = Date.now(); x.changed(); });
    }
  }
  const STATE = { fare_wait: "Send the fare first", fare_check: "Waiting for your passenger to say the fare is right", fare_wrong: "Your passenger said the fare was wrong. Send it again", office: "The office is checking the fare", low: "Under £10, so no pass", limit: "This passenger has had this month's passes", ready: "Ready for your passenger" };
  const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const ride = (r) => `<div class="blk"><span style="min-width:0"><b>${x.esc(r.ref)}${r.pence != null ? ` · ${x.esc(x.money(r.pence))}` : ""}${r.people ? ` · ${s(r.people, "passenger")}` : ""}</b><div class="r">${x.esc(`${x.dayName(r.done_at)} ${x.hhmm(r.done_at)}`)}</div><div class="r">${r.state === "have" ? (r.n ? `${s(r.n, "pass", "passes")}, ${r.claimed} claimed${r.claimed < r.n && r.expires_at ? (new Date(r.expires_at) > new Date() ? `. Claim by ${day(r.expires_at)}` : ". Too late to claim the rest") : ""}` : "No passes") : x.esc(STATE[r.state] ?? "")}</div></span></div>`;
  const WORD = { due: "Waiting for the venue to pay", settled: "Confirmed", reversed: "Taken back" };
  const entry = (e) => `<div class="blk"><span style="min-width:0"><b>${x.esc(e.venue)}</b><div class="r">${x.esc([day(e.at), e.ref, WORD[e.kind] + (e.why ? `: ${e.why}` : "")].join(" · "))}</div></span><span class="r" style="font-weight:700;white-space:nowrap">${e.kind === "reversed" ? "−" : e.kind === "settled" ? "✓ " : ""}${points(e.pence)}</span></div>`;
  // ---------- TaxiPass ----------
  const pts = (n) => `${Number(n).toLocaleString("en-GB")} ${n === 1 ? "point" : "points"}`;
  const TP = { ...STATE, soon: "Points once the fare is sent and paid", unpaid: "once the fare is confirmed as paid" };
  const tpRide = (r) => `<div class="blk"><span style="min-width:0"><b>${x.esc(r.ref)}${r.pence != null ? ` · ${x.esc(x.money(r.pence))}` : ""}</b><div class="r">${x.esc(`${x.dayName(r.at)} ${x.hhmm(r.at)}`)}</div><div class="r">${r.state === "have" ? `Earned your passenger ${pts(r.points)}` : r.state === "estimate" ? `About ${pts(r.points)} for your passenger, once it's paid` : r.state === "unpaid" ? `About ${pts(r.points)} for your passenger, ${TP.unpaid}` : x.esc(TP[r.state] ?? "")}</div></span></div>`;
  const TPWORD = { ...WORD, paid: "Paid to you" };
  const tpEntry = (e) => `<div class="blk"><span style="min-width:0"><b>${x.esc(e.venue)}</b><div class="r">${day(e.at)} · ${TPWORD[e.kind] ?? ""}</div></span><span class="r" style="font-weight:700;white-space:nowrap">${e.kind === "reversed" ? "−" : e.kind === "settled" ? "✓ " : ""}${x.esc(x.money(e.pence))}</span></div>`;
  function taxipass(r) {
    const link = r.whatsapp ? `https://wa.me/${r.whatsapp}?text=${encodeURIComponent("My TaxiPass")}` : "", code = link && x.qrSvg(link);
    return `<div class="card"><div style="display:flex;gap:18px;flex-wrap:wrap"><div style="flex:1;min-width:120px"><div class="r">Confirmed for you</div><b style="font-size:24px" data-rwset>${x.esc(x.money(r.settled))}</b></div>
        <div style="flex:1;min-width:120px"><div class="r">Waiting for venues to pay</div><b style="font-size:24px" data-rwdue>${x.esc(x.money(r.due))}</b></div>${r.paid || r.coming ? `<div style="flex:1;min-width:120px"><div class="r">Paid to you</div><b style="font-size:24px" data-rwpaid>${x.esc(x.money(r.paid ?? 0))}</b></div>` : ""}</div>
        ${r.coming ? `<p style="margin:10px 0 0">${x.esc(x.money(r.coming))} is approved and on its way to you.</p>` : ""}<p class="note" style="margin:10px 0 0">Your passengers earn points from paid trips. When one uses points from your trip at a venue, part of the venue's fee is yours. Your fare never changes.</p></div>
      ${code ? `<button class="btn brick bigbtn" data-rwqr>${qr ? "Hide the QR code" : "Show passenger their wallet"}</button>${qr ? `<div class="card" style="text-align:center;margin-top:10px"><div style="width:min(240px,70vw);margin:0 auto;background:#fff;padding:10px;border-radius:10px" data-rwcode="${x.esc(link)}">${code}</div><p style="margin:10px 0 0">Ask the passenger who booked to scan this and send the message. Their wallet comes to their own WhatsApp.</p></div>` : ""}` : ""}
      ${/^https:\/\//.test(r.card ?? "") ? `<p style="margin:12px 0 0"><a class="btn alt bigbtn" data-rwcard href="${x.esc(r.card)}" target="_blank" rel="noopener">My printed card</a></p><p class="note" style="margin:6px 0 0">The same card for every passenger. It gives no points by itself: they come from the trip.</p>` : ""}
      <div class="daygrp">Trips</div>${r.rides.map(tpRide).join("") || `<p class="note">None yet.</p>`}
      ${r.payouts?.length ? `<div class="daygrp">Paid to you</div>${r.payouts.map((e) => `<div class="blk"><span style="min-width:0"><b>${x.esc(x.money(e.pence))}</b><div class="r">${day(e.at)} · Reference ${x.esc(e.reference)}</div></span></div>`).join("")}` : ""}
      ${r.entries.length ? `<div class="daygrp">Your rewards</div>${r.entries.map(tpEntry).join("")}` : ""}`;
  }
  function firm(f, many) {
    const g = got.get(f.key), r = g?.r, name = many ? `<div class="daygrp">${x.esc(f.firm)}</div>` : "";
    if (!r) return `${name}<p class="empty">${g?.bad ? "Can't reach the dispatcher just now. Try again in a minute." : "Loading…"}</p>`;
    if (r.taxipass) return r.rides ? `${name}${g.bad ? `<p class="note">Can't reach the dispatcher just now, so this may be out of date.</p>` : ""}${taxipass(r)}` : name;
    const link = r.whatsapp ? `https://wa.me/${r.whatsapp}?text=${encodeURIComponent("My Privilege Pass")}` : "", code = link && x.qrSvg(link);
    return `${name}${g.bad ? `<p class="note">Can't reach the dispatcher just now, so this may be out of date.</p>` : ""}
      <div class="card"><div style="display:flex;gap:18px;flex-wrap:wrap"><div style="flex:1;min-width:120px"><div class="r">Confirmed</div><b style="font-size:24px" data-rwset>${x.esc(x.money(r.settled))}</b><div class="r">${points(r.settled)}</div></div>
        <div style="flex:1;min-width:120px"><div class="r">Waiting for venues to pay</div><b style="font-size:24px" data-rwdue>${x.esc(x.money(r.due))}</b><div class="r">${points(r.due)}</div></div></div>
        <p class="note" style="margin:10px 0 0">${s(r.visits, "visit")} to venues from your trips. You earn 100 points, worth £1, each time.</p></div>
      ${code ? `<button class="btn brick bigbtn" data-rwqr>${qr ? "Hide the QR code" : "Show passenger their pass"}</button>${qr ? `<div class="card" style="text-align:center;margin-top:10px"><div style="width:min(240px,70vw);margin:0 auto;background:#fff;padding:10px;border-radius:10px" data-rwcode="${x.esc(link)}">${code}</div><p style="margin:10px 0 0">Ask the passenger who booked to scan this and send the message. Their pass comes to their own WhatsApp.</p></div>` : ""}` : ""}
      ${/^https:\/\//.test(r.card ?? "") ? `<p style="margin:12px 0 0"><a class="btn alt bigbtn" data-rwcard href="${x.esc(r.card)}" target="_blank" rel="noopener">My printed card</a></p><p class="note" style="margin:6px 0 0">The same card for every passenger, to scan while you're stopped. It gives no passes by itself: they come from the trip.</p>` : ""}
      <div class="daygrp">Trips</div>${r.rides.map(ride).join("") || `<p class="note">None yet. A trip of £10 or more earns passes for your passengers.</p>`}
      ${r.entries.length ? `<div class="daygrp">Points</div>${r.entries.map(entry).join("")}` : ""}`;
  }
  /** All of it: on a tablet, a page behind a tile */
  function page() { if (!on()) return ""; look(); const all = x.firms(); return `<div data-rewards>${all.map((f) => firm(f, all.length > 1)).join("")}</div>`; }
  /** On a phone's Me page: one line until it's tapped */
  function card() {
    if (!on()) return "";
    return `<section class="inbox"><button class="ibh" data-rwopen aria-expanded="${open}"><span><b>${tp() ? "TaxiPass" : "Privilege Pass"}</b><small>${tp() ? "Your passengers' points and your rewards" : "Your trips' passes and your points"}</small></span><em>${open ? "Hide" : "Show"}</em></button>${open ? page() : ""}</section>`;
  }
  function wire(root) {
    root.querySelectorAll("[data-rwopen]").forEach((b) => (b.onclick = () => { open = !open; if (open) look(true); x.changed(); }));
    root.querySelectorAll("[data-rwqr]").forEach((b) => (b.onclick = () => { qr = !qr; x.changed(); }));
  }
  setInterval(() => { if (x.showing() && document.querySelector("[data-rewards]") && document.visibilityState === "visible") look(); }, 5000);
  return { on, tp, page, card, wire };
}
