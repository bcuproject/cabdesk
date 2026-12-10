// Booking emails (migration 047): the firm's own booking address in Settings, and the Emails list.
// The "email" server function writes the list; the office only reads it (its own firm, owner and dispatcher).
import { $, $$, esc, must, sb, toast, when } from "./lib.js";
import { INBOUND_EMAIL_DOMAIN } from "./config.js";

export const bookingAddress = (co) => INBOUND_EMAIL_DOMAIN && co.email_key ? `bookings-${co.slug}-${co.email_key}@${INBOUND_EMAIL_DOMAIN}` : "";

const OUTCOME = {
  request: ["ok", "Request made"], asked: ["", "Asked for details"], office: ["need", "Needs a look"], forwarding: ["need", "Confirm forwarding"],
  not_booking: ["", "Not a booking"], skipped: ["", "Not read"], received: ["", "Reading…"],
  ack: ["", "Reply sent"], ask: ["", "Question sent"], quote: ["", "Price sent"], booked: ["", "Booked email"],
};

/** Settings panel: the switch, the firm's address with Copy, and how to forward to it. */
export function emailPanel(co) {
  const st = co.settings ?? {}, addr = bookingAddress(co);
  return `<form class="panel stack" id="emf"><h2>Booking emails</h2>
    <p class="note">Emails sent to your booking address are read by AI. Each trip becomes a request in New jobs for you to price, as with WhatsApp.
      The customer gets an email with a link to their own page, where your price appears with Book it. Anything missing is asked for by email.
      Changes and cancellations are only flagged for you.</p>
    ${addr ? `<div style="display:flex;gap:8px;align-items:center"><input id="emaddr" class="mono" readonly value="${esc(addr)}" style="flex:1;min-width:0"><button type="button" class="btn" id="emcopy">Copy</button></div>`
      : `<p class="note"><b>Not set up yet:</b> TaxiDesk's inbound email domain hasn't been added.</p>`}
    <label class="f"><input type="checkbox" name="reademails" ${st.read_emails ? "checked" : ""} style="display:inline;width:auto"> Read booking emails with AI</label>
    <details><summary>How to send your bookings here</summary><ul class="note">
      <li><b>Gmail:</b> Settings › Forwarding and POP/IMAP › Add a forwarding address, paste the address above. Gmail sends a confirmation: it appears in the <a href="#emails">Emails</a> list with a link to click. Then choose "Forward a copy of incoming mail", or forward only bookings with a filter.</li>
      <li><b>Outlook / Microsoft 365:</b> Settings › Mail › Rules › Add new rule › Forward to, paste the address above.</li>
      <li>Or give the address to hotels, PAs and clients so they email bookings straight here.</li>
    </ul></details>
    <div class="acts"><button class="btn">Save</button>${addr ? `<button type="button" class="btn alt" id="emnew" title="If the address gets spam: the old one stops working at once">New address</button>` : ""}</div></form>`;
}

export function wireEmailPanel(co, onSaved) {
  const f = $("#emf");
  if (!f) return;
  $("#emcopy")?.addEventListener("click", () => navigator.clipboard.writeText($("#emaddr").value).then(() => toast("Copied"), () => $("#emaddr").select()));
  $("#emnew")?.addEventListener("click", async () => {
    if (!confirm("Make a new booking address? The old one stops working straight away, so update your forwarding.")) return;
    try { co.email_key = must(await sb.rpc("new_email_key", { p_company: co.id })); $("#emaddr").value = bookingAddress(co); toast("New address made"); }
    catch (e) { toast(e.message, true); }
  });
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      const { settings } = must(await sb.from("companies").select("settings").eq("id", co.id).single());
      const next = { ...(settings ?? {}), read_emails: f.reademails.checked };
      must(await sb.from("companies").update({ settings: next }).eq("id", co.id));
      onSaved?.(next);
      toast("Saved");
    } catch (e) { toast(e.message, true); }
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
  const pill = (r) => { const [cls, txt] = OUTCOME[r.outcome] ?? ["", r.outcome ?? ""]; return `<span class="pill ${cls}">${esc(txt)}</span>`; };
  const need = rows.filter((r) => r.direction === "in" && ["office", "forwarding"].includes(r.outcome)).length;
  main.innerHTML = `<h1>Emails</h1>
    <div class="panel" style="margin-bottom:12px">
      ${addr ? `<p>Your booking address: <b class="mono">${esc(addr)}</b>${on ? "" : ` <span class="pill need">reading is off</span>`}</p>` : `<p class="note">Booking emails aren't set up yet.</p>`}
      <p class="note">${on ? "Emails sent or forwarded here are read by AI and become requests in New jobs." : `Switch it on in <a href="#settings/messages">Settings › Messages</a>.`}
      ${need ? ` <b>${need} need${need === 1 ? "s" : ""} a look.</b>` : ""}</p></div>
    <div class="panel scroll"><table><thead><tr><th>When</th><th></th><th>Who</th><th>Subject</th><th>What happened</th></tr></thead><tbody>
    ${rows.map((r) => `<tr data-row="${r.id}"><td>${when(r.created_at)}</td><td>${r.direction === "in" ? "⬅ in" : "➡ out"}</td><td>${esc(r.address ?? "")}</td>
      <td><a href="#" data-open="${r.id}">${esc(r.subject || "(no subject)")}</a></td>
      <td>${pill(r)} ${r.refs?.length && r.outcome !== "request" ? `<b>${r.refs.map(esc).join(", ")}</b> ` : ""}${r.note ? `<span class="r">${esc(r.note)}</span>` : ""}
        ${r.link ? ` <a class="btn sm" href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">Confirm forwarding</a>` : ""}</td></tr>`).join("")
      || `<tr><td colspan="5" class="empty">No emails yet.${addr ? " Send a test booking to your address to try it." : ""}</td></tr>`}</tbody></table></div>`;
  $$("[data-open]", main).forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    const tr = a.closest("tr"), r = rows.find((x) => String(x.id) === a.dataset.open), next = tr.nextElementSibling;
    if (next?.classList.contains("embody")) return next.remove();
    tr.insertAdjacentHTML("afterend", `<tr class="embody"><td colspan="5"><pre style="white-space:pre-wrap;margin:0;max-height:360px;overflow:auto">${esc(r.body || "(no text)")}</pre></td></tr>`);
  }));
}
