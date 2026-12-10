// Booking emails (migration 047): the firm's own booking address in Settings, and the Emails list.
// The "email" server function writes the list; the office only reads it (its own firm, owner and dispatcher).
import { $, $$, dialog, dispatch, esc, must, sb, toast, when } from "./lib.js";
import { INBOUND_EMAIL_DOMAIN } from "./config.js";

export const bookingAddress = (co) => INBOUND_EMAIL_DOMAIN && co.email_key ? `bookings-${co.slug}-${co.email_key}@${INBOUND_EMAIL_DOMAIN}` : "";

const SKIP = /no-?reply|mailer-daemon|forwarding-noreply/i;   // robots: no conversation to open
const OUTCOME = {
  request: ["ok", "Request made"], asked: ["", "Asked for details"], office: ["need", "Needs a look"], forwarding: ["need", "Confirm forwarding"],
  not_booking: ["", "Not a booking"], skipped: ["", "Not read"], received: ["", "Reading…"],
  ack: ["", "Reply sent"], ask: ["", "Question sent"], quote: ["", "Price sent"], booked: ["", "Booked email"],
};

/** Settings › Messages: the Email box (the switch, the firm's address with Copy, and how to forward to it).
 * It sits inside the tab's one form; wireEmailPanel hands back what to save. */
export function emailPanel(co) {
  const st = co.settings ?? {}, addr = bookingAddress(co);
  return `<div class="panel stack" id="emf"><h2>Email</h2>
    <label class="f tick"><input type="checkbox" name="reademails" ${st.read_emails ? "checked" : ""}> <span>Read booking emails with AI
      <small class="hint">Each trip becomes a request in New jobs. The customer gets a link to their own page to see your price and book.</small></span></label>
    ${addr ? `<label class="f">Your TaxiDesk booking address<span style="display:flex;gap:8px;align-items:center"><input id="emaddr" class="mono" readonly value="${esc(addr)}" style="flex:1"><button type="button" class="btn alt sm" id="emcopy">Copy</button><button type="button" class="btn alt sm" id="emnew" title="If the address gets spam: the old one stops working at once">New</button></span></label>`
      : `<p class="note">Your TaxiDesk booking address will show here once it's ready.</p>`}
    <div class="row2"><label class="f">Sender name customers see<input name="fromname" maxlength="60" value="${esc(st.email_from_name ?? "")}" placeholder="${esc(co.name)}"></label>
      <label class="f">Your usual booking email (optional)<input name="ownemail" type="email" value="${esc(st.email_own ?? "")}" placeholder="bookings@yourfirm.co.uk"></label></div>
    <p class="note" style="margin-top:-4px">We'll spot Gmail or Outlook and show the steps. Customers' replies go to it, so keep it forwarding here.</p>
    <div id="emhow">${howTo(st.email_provider, addr)}</div></div>`;
}

/** Wires the Email box. Returns { before, patch }: before() checks a changed booking email (saved by the server), patch() is what to save. */
export function wireEmailPanel(co, onSaved) {
  const f = $("#emf");
  if (!f) return null;
  const own = $("[name=ownemail]", f);
  $("#emcopy")?.addEventListener("click", () => navigator.clipboard.writeText($("#emaddr").value).then(() => toast("Copied"), () => $("#emaddr").select()));
  $("#emnew")?.addEventListener("click", async () => {
    if (!confirm("Make a new booking address? The old one stops working straight away, so update your forwarding.")) return;
    try { co.email_key = must(await sb.rpc("new_email_key", { p_company: co.id })); $("#emaddr").value = bookingAddress(co); toast("New address made"); }
    catch (e) { toast(e.message, true); }
  });
  let busy = null, busyFor = null;   // one check at a time: leaving the box and pressing Save both ask
  const detect = () => {
    const email = own.value.trim();
    if (email === (co.settings?.email_own ?? "")) return Promise.resolve();
    if (busy && busyFor === email) return busy;
    busyFor = email;
    return (busy = check(email).finally(() => { busy = null; }));
  };
  const check = async (email) => {
    const how = $("#emhow");
    how.style.minHeight = `${how.offsetHeight}px`;   // keep the Save button where it is while checking
    how.innerHTML = email ? `<div class="note">Checking ${esc(email)}…</div>` : howTo(null, bookingAddress(co));
    try {
      const r = await dispatch("email_detect", { company_id: co.id, email });
      co.settings = { ...(co.settings ?? {}), email_own: r.email, email_provider: r.provider };
      if (r.email) own.value = r.email;
      $("#emhow").innerHTML = howTo(r.provider, bookingAddress(co));
      onSaved?.(co.settings);
    } catch (e) { $("#emhow").innerHTML = `<p class="err">${esc(e.message)}</p>`; throw e; }
    finally { how.style.minHeight = ""; }
  };
  own.addEventListener("change", () => detect().catch(() => {}));
  return {
    before: detect,
    patch: () => ({ read_emails: $("[name=reademails]", f).checked, email_from_name: $("[name=fromname]", f).value.trim() || null }),
  };
}

/** The Emails list: every booking email in and every reply out, newest first. */
export async function viewEmails(main, co) {
  const full = (await sb.from("companies").select("*").eq("id", co.id).single()).data ?? co;   // has the address code (047)
  const res = await sb.from("email_log").select("*").eq("company_id", co.id).order("created_at", { ascending: false }).limit(200);
  if (res.error) { main.innerHTML = `<h1>Emails</h1><p class="note">Booking emails aren't switched on for TaxiDesk yet.</p>`; return; }
  const rows = res.data;
  co = full;
  const addr = bookingAddress(co), on = co.settings?.read_emails === true;
  const pill = (r) => {
    if (r.direction === "out" && r.outcome === "office") return `<span class="pill">Sent by the office</span>`;
    if (r.direction === "out" && /^customer\./.test(r.outcome ?? "")) return `<span class="pill">Driver update</span>`;
    const [cls, txt] = OUTCOME[r.outcome] ?? ["", r.outcome ?? ""]; return `<span class="pill ${cls}">${esc(txt)}</span>`;
  };
  const people = [...new Set(rows.filter((r) => r.address && !SKIP.test(r.address)).map((r) => r.address))].slice(0, 30);
  const need = rows.filter((r) => r.direction === "in" && ["office", "forwarding"].includes(r.outcome)).length;
  main.innerHTML = `<h1>Emails</h1>
    <div class="panel" style="margin-bottom:12px">
      ${addr ? `<p>Your booking address: <b class="mono">${esc(addr)}</b>${on ? "" : ` <span class="pill need">reading is off</span>`}</p>` : `<p class="note">Booking emails aren't set up yet.</p>`}
      <p class="note">${on ? "Emails sent or forwarded here are read by AI and become requests in New jobs." : `Switch it on in <a href="#settings/messages">Settings › Messages</a>.`}
      ${need ? ` <b>${need} need${need === 1 ? "s" : ""} a look.</b>` : ""}</p></div>
    ${people.length ? `<div class="panel" style="margin-bottom:12px"><h2>Conversations</h2><p class="note">Tap a customer to see every email with them, type your own reply, or switch the AI off for them.</p>
      <div class="cars">${people.map((w) => `<button type="button" data-mail="${esc(w)}">${esc(w)}</button>`).join("")}</div></div>` : ""}
    <div class="panel scroll"><table><thead><tr><th>When</th><th></th><th>Who</th><th>Subject</th><th>What happened</th></tr></thead><tbody>
    ${rows.map((r) => `<tr data-row="${r.id}"><td>${when(r.created_at)}</td><td>${r.direction === "in" ? "⬅ in" : "➡ out"}</td><td>${r.address && !SKIP.test(r.address) ? `<a href="#" data-mail="${esc(r.address)}">${esc(r.address)}</a>` : esc(r.address ?? "")}</td>
      <td><a href="#" data-open="${r.id}">${esc(r.subject || "(no subject)")}</a></td>
      <td>${pill(r)} ${r.refs?.length && r.outcome !== "request" ? `<b>${r.refs.map(esc).join(", ")}</b> ` : ""}${r.note ? `<span class="r">${esc(r.note)}</span>` : ""}
        ${r.link ? ` <a class="btn sm" href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">Confirm forwarding</a>` : ""}</td></tr>`).join("")
      || `<tr><td colspan="5" class="empty">No emails yet.${addr ? " Send a test booking to your address to try it." : ""}</td></tr>`}</tbody></table></div>`;
  $$("[data-mail]", main).forEach((a) => (a.onclick = (e) => { e.preventDefault(); showEmailConversation(co.id, a.dataset.mail); }));
  $$("[data-open]", main).forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    const tr = a.closest("tr"), r = rows.find((x) => String(x.id) === a.dataset.open), next = tr.nextElementSibling;
    if (next?.classList.contains("embody")) return next.remove();
    tr.insertAdjacentHTML("afterend", `<tr class="embody"><td colspan="5"><pre style="white-space:pre-wrap;margin:0;max-height:360px;overflow:auto">${esc(r.body || "(no text)")}</pre></td></tr>`);
  }));
}

/**
 * Every email with one customer, with a box for the office to type its own reply and the AI on/off switch, the same
 * idea as WhatsApp: with the AI off, their emails wait for the office until it's switched back on. No timer, and
 * sending an email doesn't change it.
 */
export function showEmailConversation(companyId, address) {
  const d = dialog(`<h2>Emails with ${esc(address)}</h2><div class="talk">
    <label class="aisw"><input type="checkbox" role="switch"> <span>Loading…</span></label><div class="chat"><p class="note">Loading…</p></div>
    <form class="reply"><textarea name="text" rows="3" maxlength="8000" placeholder="Type an email to ${esc(address)}…"></textarea><button class="btn brick">Send</button></form>
    <p class="note state">Goes from your firm (your sender name), as a reply to their last email.</p></div>
    <div class="acts"><button type="button" class="btn alt" id="cx">Close</button></div>`);
  $("#cx", d).onclick = () => d.close();
  const box = $(".chat", d), f = $("form.reply", d), sw = $(".aisw", d);
  let info = { ai_off: false, can_send: true };
  const draw = async () => {
    const rows = must(await sb.from("email_log").select("*").eq("company_id", companyId).eq("address", address).order("created_at").limit(200));
    box.innerHTML = rows.map((r) => {
      const ai = r.direction === "out" && r.outcome !== "office" && !/^customer\./.test(r.outcome ?? "");
      const who = r.direction === "out" ? (r.outcome === "office" ? "You" : /^customer\./.test(r.outcome ?? "") ? "Driver update" : "AI") : "";
      const meta = [when(r.created_at), who, r.subject].filter(Boolean).join(" · ");
      return `<div class="bub ${r.direction === "in" ? "in" : "out"}${ai ? " ai" : ""}"><div>${esc(r.body || r.subject || "").replace(/\n/g, "<br>")}</div><span class="meta">${esc(meta)}</span></div>`;
    }).join("") || `<p class="note">No emails with this address yet.</p>`;
    box.scrollTop = box.scrollHeight;
  };
  const showState = () => {
    $("input", sw).checked = !info.ai_off;
    sw.classList.toggle("off", !!info.ai_off);
    $("span", sw).innerHTML = info.ai_off ? `<b>AI replies: OFF</b> for this customer. Only you answer their emails until you switch it back on.`
      : `<b>AI replies: ON</b> for this customer. Switch off to answer them yourself.`;
    $("button", f).disabled = f.text.disabled = !info.can_send;
    if (!info.can_send) $(".state", d).textContent = "Email sending isn't set up yet.";
  };
  $("input", sw).onchange = async (ev) => {
    const on = ev.target.checked;
    try { Object.assign(info, await dispatch("email_ai", { company_id: companyId, to: address, ai_on: on })); toast(on ? "AI replies on" : "AI replies off"); }
    catch (e) { toast(e.message, true); }
    showState();
  };
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const text = f.text.value.trim(), btn = $("button", f);
    if (!text) return;
    btn.disabled = true;
    try { await dispatch("email_send", { company_id: companyId, to: address, text }); f.text.value = ""; toast("Email sent"); await draw(); }
    catch (e) { toast(e.message, true); }
    btn.disabled = !info.can_send;
  };
  draw().catch((e) => { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; });
  dispatch("email_info", { company_id: companyId, to: address }).then((r) => { info = r; showState(); })
    .catch((e) => { $(".state", d).innerHTML = `<span class="err">${esc(e.message)}</span>`; });
}

/** The forwarding steps for the firm's own email service (detected from its address), or all of them before it's known. */
export function howTo(p, addr) {
  const paste = addr ? `<b class="mono">${esc(addr)}</b>` : "your booking address";
  const google = `<li><b>Gmail / Google Workspace:</b> open Gmail on a computer › ⚙ Settings › See all settings › <b>Forwarding and POP/IMAP</b> › Add a forwarding address › paste ${paste} › Next › Proceed.
      Gmail sends a confirmation email: it appears in the <a href="#emails">Emails</a> tab with a <b>Confirm forwarding</b> button. Click it, then back in Gmail choose <b>Forward a copy of incoming mail</b> and Save.</li>`;
  const microsoft = `<li><b>Outlook / Microsoft 365:</b> outlook.office.com › ⚙ Settings › Mail › <b>Forwarding</b> › Enable forwarding › paste ${paste} › tick "Keep a copy" › Save.
      If Microsoft says forwarding is blocked, your IT admin needs to allow automatic forwarding (Microsoft 365 admin › Anti-spam outbound policy).</li>`;
  const other = `<li><b>Other email services:</b> look for "Forwarding" or "Rules" in your email settings and forward to ${paste}. Or give that address to hotels and clients.</li>`;
  if (!p) return `<details><summary>How to send your bookings here</summary><ul class="note">${google}${microsoft}${other}</ul></details>`;
  const steps = p.kind === "google" ? google : p.kind === "microsoft" ? microsoft : other;
  const sends = p.sends_from_own
    ? `<span class="pill ok">Sends from your address</span> Emails to customers come from ${esc(p.domain)}.`
    : `<span class="pill">Sends with your name</span> Emails come from TaxiDesk's address with your name and your email for replies. To send from ${esc(p.domain)} itself, ask TaxiDesk to verify it.`;
  return `<div class="panel stack" style="background:#f7f6f2"><p><span class="pill ok">Detected</span> <b>${esc(p.label)}</b></p>
    <ul class="note" style="margin:0">${steps}</ul><p class="note">${sends}</p></div>`;
}
