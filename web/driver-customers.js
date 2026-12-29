// The driver's own private customers, from the Diary: a booking link for anyone, and a list of people. Kept on TaxiCode (taxicode-server, 012_customers.sql).
// Somebody the driver adds gets a link to a page of their own (cab.html), which already knows their name and number. What they ask for comes to this driver
// only, as a booking request in the Diary. A booking the driver adds for them shows on that page too, without the price or the driver's note.
// Nothing here sends a message by itself: WhatsApp or the phone's own messages open with the words typed, and the driver sends it.

const digits = (p) => String(p ?? "").replace(/\D/g, "");

/** x: { TC, S, esc, dayName, hhmm, toast, toolDo(button, action, body, said), qrSvg, shareLink(url, title, text), waLink(phone, text), book(customer) } */
export function makeCustomers(x) {
  const { S, esc } = x;
  const list = () => S.tools?.customers ?? [];
  /** Is it there? Not before TaxiCode has 012, or while it doesn't answer. */
  const on = () => x.TC.on && Array.isArray(S.tools?.customers);
  const find = (id) => list().find((c) => c.id === id);
  /** The page that's for booking first. Their own when the driver added them; anyone else types their name there, or their phone is known already. */
  const link = (c = null) => `${S.tools.sticker_url.replace("cab.html#", "cab.html?book#")}${c?.device ? `.${c.device}` : ""}`;
  const me = () => String(S.tools?.cab?.name ?? "").trim().split(/\s+/)[0] || "your cab driver";
  const first = (c) => String(c.name ?? "").trim().split(/\s+/)[0] || "them";
  const invite = (c) => `Hi ${first(c)}, it's ${me()}, your cab driver. Book me here any time: ${link(c)}`;
  const booked = (c, b) => `Hi ${first(c)}, your cab with ${me()} is booked for ${x.dayName(b.pickup_at)} ${x.hhmm(b.pickup_at)}${b.count > 1 ? ` and ${b.count - 1} more` : ""}, from ${b.pickup}. See it or book again: ${link(c)}`;

  function open(html, wire) {
    const dlg = document.createElement("dialog"); dlg.innerHTML = `<form method="dialog">${html}</form>`;
    document.body.append(dlg); dlg.addEventListener("close", () => dlg.remove()); dlg.showModal(); wire(dlg, (q) => dlg.querySelector(q));
  }
  const ways = (c) => `<div class="big2" style="grid-template-columns:1fr 1fr"><a class="btn brick" id="cuwa" target="_blank" rel="noopener">WhatsApp</a><a class="btn alt" id="cusms">Text</a></div><button type="button" class="btn alt bigbtn" id="cushare" style="margin-top:8px">Share another way</button>`;
  function wireWays($, c, text) {
    $("#cuwa").href = x.waLink(c.phone, text); $("#cusms").href = `sms:+${digits(c.phone).replace(/^0/, "44")}?&body=${encodeURIComponent(text)}`;   // ?& works on both iPhone and Android
    $("#cushare").onclick = () => x.shareLink(link(c), "Book your cab", text.replace(link(c), "").trim());
  }

  function all() {
    const cs = list();
    open(`<h2>My customers</h2>
      <div style="display:flex;gap:14px;align-items:center"><div style="width:110px;flex:none;background:#fff;padding:6px;border-radius:8px">${x.qrSvg(link())}</div>
        <div style="min-width:0"><b>Your booking link</b><p class="note" style="margin:4px 0 0">Anyone with it can ask you for a cab, even if they've never been in yours. It comes only to you, and you say yes or no.</p></div></div>
      <button type="button" class="btn alt bigbtn" id="culink" style="margin-top:8px">Share my booking link</button>
      <button type="button" class="btn brick bigbtn" id="cunew" style="margin:8px 0 12px">+ Add a customer</button>
      ${cs.map((c) => `<button type="button" class="blk job" data-cu="${esc(c.id)}" style="width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer"><span style="min-width:0"><b>${esc(c.name || "A passenger")}</b>${c.added ? "" : " ⭐"}
        <div class="r">${esc([c.phone, c.note].filter(Boolean).join(" · "))}</div></span></button>`).join("") || `<p class="note">Nobody yet. Add the people who ring you for a cab, and send each one their own link.</p>`}
      ${cs.some((c) => !c.added) ? `<p class="note">⭐ They saved you themselves.</p>` : ""}
      <div class="dlgacts"><button value="close" class="btn alt">Close</button></div>`, (dlg, $) => {
      $("#culink").onclick = share;
      $("#cunew").onclick = () => { dlg.close(); edit(); };
      dlg.querySelectorAll("[data-cu]").forEach((b) => (b.onclick = () => { dlg.close(); one(find(b.dataset.cu)); }));
    });
  }

  /** The Private page in Jobs: the same list, one tap from each customer. hide: a passenger can see the screen, so nobody's name */
  function page(hide = false) {
    const cs = list();
    return `<div class="big2" style="grid-template-columns:1fr 1fr"><button class="btn alt" data-culink>Share my link</button><button class="btn brick" data-cunew>+ Add customer</button></div>
      ${hide ? `<div class="card"><p class="note" style="margin:0">Passenger on board, so your customers are hidden.</p></div>` : cs.map((c) => `<button type="button" class="card cup" data-cup="${esc(c.id)}"><b>${esc(c.name || "A passenger")}${c.added ? "" : " ⭐"}</b><span>${esc([c.phone, c.note].filter(Boolean).join(" · "))}</span></button>`).join("")
        || `<p class="empty">No private customers yet.<br>Add the people who ring you for a cab.</p>`}${!hide && cs.some((c) => !c.added) ? `<p class="note">⭐ They saved you themselves.</p>` : ""}`;
  }

  function one(c) {
    if (!c) return;
    open(`<h2>${esc(c.name || "A passenger")}</h2><p class="r">${esc([c.phone, c.email].filter(Boolean).join(" · "))}</p>${c.pickup ? `<p style="margin:6px 0">📍 ${esc(c.pickup)}</p>` : ""}${c.note ? `<p style="margin:6px 0">${esc(c.note)}</p>` : ""}
      <button type="button" class="btn brick bigbtn" id="cubook">+ Add a booking for ${esc(first(c))}</button>
      ${c.phone ? `<a class="btn alt bigbtn" style="display:grid;place-items:center;text-decoration:none;margin-top:8px" href="tel:+${digits(c.phone).replace(/^0/, "44")}">Call</a>
      <div class="daygrp">Send ${esc(first(c))} ${c.added ? "their own" : "your"} booking link</div>${ways(c)}
      ${c.added ? `<p class="note">It opens with ${esc(first(c))}'s name and number already in, so send it only to them.</p>` : ""}` : ""}
      <div class="dlgacts"><button type="button" class="btn alt" id="curm">Remove</button><button type="button" class="btn alt" id="cuedit">Edit</button><button value="close" class="btn alt">Close</button></div>`, (dlg, $) => {
      if (c.phone) wireWays($, c, invite(c));
      $("#cubook").onclick = () => { dlg.close(); x.book(c); };
      $("#cuedit").onclick = () => { dlg.close(); edit(c); };
      $("#curm").onclick = async (ev) => {
        if (!confirm(`Remove ${c.name || "this passenger"}? ${c.added ? "Their link stops knowing them. " : ""}Anything they're waiting to hear about is answered no. Booked jobs stay in your diary.`)) return;
        try { await x.toolDo(ev.target, "customer_remove", { id: c.id }, "Removed"); dlg.close(); } catch { /* it has said why */ }
      };
    });
  }

  function edit(c = null) {
    const theirs = c && !c.added, f = (name, label, more, v) => `<label class="f" style="margin-top:8px">${label}<input name="${name}" ${more} value="${esc(v ?? "")}"${theirs && ["cname", "phone", "email"].includes(name) ? " disabled" : ""}></label>`;
    open(`<h2>${c ? "Edit customer" : "Add a customer"}</h2>${theirs ? `<p class="note">They gave their own name and number, so only they can change those.</p>` : ""}
      ${f("cname", "Name", `maxlength="80" autocomplete="off"`, c?.name)}${f("phone", "Mobile", `type="tel" maxlength="20" autocomplete="off"`, c?.phone)}${f("email", "Email (optional)", `type="email" maxlength="120" autocomplete="off"`, c?.email)}
      ${f("pickup", "Usual pickup (optional)", `maxlength="200" autocomplete="off"`, c?.pickup)}${f("note", "Note (optional)", `maxlength="300" autocomplete="off" placeholder="e.g. two dogs, ring on arrival"`, c?.note)}
      <p class="note">They never see the note or the usual pickup.</p><p class="err" id="cum"></p>
      <div class="dlgacts"><button value="close" class="btn alt" formnovalidate>Close</button><button class="btn brick" value="save">Save</button></div>`, (dlg, $) => {
      const form = $("form");
      form.onsubmit = async (ev) => {
        if (ev.submitter?.value === "close") return;
        ev.preventDefault(); const e = form.elements, b = $("[value=save]"); $("#cum").textContent = "";
        if (!theirs && (!e.cname.value.trim() || digits(e.phone.value).length < 10)) return ($("#cum").textContent = "Give their name and mobile number.");
        try {
          const r = await x.toolDo(b, "customer_save", { ...(c ? { id: c.id } : {}), customer: { name: e.cname.value, phone: e.phone.value, email: e.email.value, pickup: e.pickup.value, note: e.note.value } }, "Saved");
          dlg.close(); one(find(r.id));
        } catch (er) { $("#cum").textContent = er.message; }
      };
    });
  }

  /** After a booking was added for somebody in the list. count: how many, for a regular. */
  function tell(c, b) {
    if (!c?.phone) return;
    open(`<h2>Tell ${esc(first(c))} it's booked?</h2><p class="note">${c.added ? `It's on ${esc(first(c))}'s own page now. ` : ""}This opens a message for you to send.</p>${ways(c)}
      <div class="dlgacts"><button value="close" class="btn alt">Not now</button></div>`, (dlg, $) => wireWays($, c, booked(c, b)));
  }

  /** For the booking form: who it's for. */
  const picker = (c = null) => !on() || !list().length ? "" : `<label class="f" style="margin-bottom:8px">Customer<select name="customer"><option value="">Somebody else</option>${list().map((y) => `<option value="${esc(y.id)}"${y.id === c?.id ? " selected" : ""}>${esc(y.name || y.phone || "A passenger")}</option>`).join("")}</select></label>`;
  const button = () => (on() ? `<button class="btn alt bigbtn" id="custs" style="margin:0 0 8px">My customers${list().length ? ` (${list().length})` : ""}</button>` : "");
  const share = () => x.shareLink(link(), "Book your cab", `Book a cab with ${me()}:`);
  function wire() {
    document.querySelector("#custs")?.addEventListener("click", all);
    document.querySelectorAll("#main [data-cup]").forEach((b) => (b.onclick = () => one(find(b.dataset.cup))));
    document.querySelectorAll("#main [data-culink]").forEach((b) => (b.onclick = share)); document.querySelectorAll("#main [data-cunew]").forEach((b) => (b.onclick = () => edit()));
  }
  return { on, find, page, picker, button, wire, tell };
}
