// Booking emails (migration 047): the firm's own booking address in Settings, and the Emails list.
// The "email" server function writes the list; the office only reads it (its own firm, owner and dispatcher).
import { $, $$, dialog, dispatch, esc, must, sb, toast, when } from "./lib.js";
import { INBOUND_EMAIL_DOMAIN } from "./config.js";

export const bookingAddress = (co) => INBOUND_EMAIL_DOMAIN && co.email_key ? `bookings-${co.slug}-${co.email_key}@${INBOUND_EMAIL_DOMAIN}` : "";

// robots: no conversation to open (the same words the server uses to leave them as normal mail, email_sort.ts)
const SKIP = /(^|[._+-])(no-?reply|do-?not-?reply|notifications?|notify|digests?|newsletters?|invoices?|receipts?|statements?|billing|marketing|mailer-daemon|postmaster|bounces?)([._+-]|@)/i;
const MAIL = new Set(["not_booking", "newsletter", "skipped", "received"]);   // normal mail: never a customer on its own
const OUTCOME = {
  request: ["ok", "Request made"], asked: ["", "Asked for details"], office: ["need", "Needs a look"], forwarding: ["need", "Confirm forwarding"],
  not_booking: ["", "Normal email"], newsletter: ["", "Newsletter"], skipped: ["", "Not read"], received: ["", "Reading…"],
  ack: ["", "Reply sent"], ask: ["", "Question sent"], quote: ["", "Price sent"], booked: ["", "Booked email"],
};

/** Settings › Messages: the Email box, in steps with a tick each: 1. connect the firm's own mailbox (migration 048),
 * 2. switch on AI reading. Forwarding to the TaxiDesk address is folded away for email we can't connect (Outlook).
 * It sits inside the tab's one form; wireEmailPanel hands back what to save. */
export function emailPanel(co) {
  const st = co.settings ?? {}, addr = bookingAddress(co);
  return `<div class="panel stack" id="emf"><h2>Booking emails</h2>
    <p class="note" style="margin-top:-6px">TaxiDesk reads your booking emails, turns each trip into a request in New jobs, and replies to the customer from your own address.</p>
    <div class="emstep"><h3><span class="emtick" id="emt1">1</span> Connect your email</h3><div id="emconnect"><p class="note">Loading…</p></div></div>
    <div class="emstep"><h3><span class="emtick ${st.read_emails ? "done" : ""}" id="emt2">${st.read_emails ? "✓" : "2"}</span> Switch on AI reading</h3>
      <label class="f tick"><input type="checkbox" name="reademails" ${st.read_emails ? "checked" : ""}> <span>Read booking emails with AI
        <small class="hint">The customer gets a link to their own page to see your price and book. Press Save below.</small></span></label>
      <label class="f">Sender name customers see<input name="fromname" maxlength="60" value="${esc(st.email_from_name ?? "")}" placeholder="${esc(co.name)}"></label></div>
    <details id="emfwd"><summary>Can't connect your email (Outlook / Microsoft 365)? Forward it instead</summary><div class="stack" style="margin-top:10px">
      ${addr ? `<label class="f">Your TaxiDesk booking address<span style="display:flex;gap:8px;align-items:center"><input id="emaddr" class="mono" readonly value="${esc(addr)}" style="flex:1"><button type="button" class="btn alt sm" id="emcopy">Copy</button><button type="button" class="btn alt sm" id="emnew" title="If the address gets spam: the old one stops working at once">New</button></span></label>`
        : `<p class="note">Your TaxiDesk booking address will show here once it's ready.</p>`}
      <label class="f">Your usual booking email (customers' replies go to it)<input name="ownemail" type="email" value="${esc(st.email_own ?? "")}" placeholder="bookings@yourfirm.co.uk"></label>
      <div id="emhow">${howTo(st.email_provider, addr)}</div></div></details></div>`;
}

const ago = (t) => {
  const m = Math.round((Date.now() - Date.parse(t)) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : when(t);
};

// ---------- the app password, step by step, for the detected email service ----------
const fig = (title, body) => `<div class="emfig" aria-hidden="true"><div class="emfig-bar">${title}</div>${body}</div>`;
const FIG = {
  twosv: fig("Security › 2-Step Verification", `<div class="emfig-row"><span>2-Step Verification</span><span class="emfig-on">On</span></div>`),
  name: fig("App passwords", `<div class="emfig-row"><span class="emfig-in">TaxiDesk</span><span class="emfig-btn">Create</span></div>`),
  code: fig("Your app password", `<div class="emfig-code">abcd efgh ijkl mnop</div><div class="emfig-row"><span class="note">Copy this</span><span class="emfig-btn">Done</span></div>`),
};
const go = (href, text) => `<a class="btn alt sm" href="${esc(href)}" target="_blank" rel="noopener">${text} ↗</a>`;
const step = (n, text, button, picture) => `<li class="emgs"><div><b>${n}.</b> ${text}${button ? `<div style="margin-top:6px">${button}</div>` : ""}</div>${picture ?? ""}</li>`;

/** The app password steps for the firm's email service (from mail_servers): open the right page, make it, paste it. */
export function passwordGuide(found, email) {
  const who = encodeURIComponent(email);
  const pill = `<span class="pill ok">${esc(found.label)}</span>`;
  const paste = (what) => step(3, `Copy the ${what} and paste it in the box below, then press <b>Connect</b>. Spaces don't matter.`, "", FIG.code);
  let steps = "", trouble = "";
  if (found.kind === "google") {
    steps = step(1, "Make sure <b>2-Step Verification</b> is on. If it already says On, go to step 2.", go(`https://myaccount.google.com/signinoptions/twosv?authuser=${who}`, "Open 2-Step Verification"), FIG.twosv)
      + step(2, `Open <b>App passwords</b> (signed in as ${esc(email)}), type <b>TaxiDesk</b> as the name and press <b>Create</b>.`, go(`https://myaccount.google.com/apppasswords?authuser=${who}`, "Open App passwords"), FIG.name)
      + paste("16-letter password Google shows you");
    trouble = `<details class="note"><summary>Google says app passwords aren't available?</summary><ul>
      <li>2-Step Verification is off: do step 1 first, then try step 2 again.</li>
      <li>On a work address (Google Workspace), your admin may have switched app passwords off. Ask them to allow them, or use forwarding below.</li>
      <li>Google hides app passwords if you use a security key only (Advanced Protection). Use forwarding below instead.</li></ul></details>`;
  } else if (found.kind === "yahoo" || found.kind === "aol") {
    steps = step(1, `Open <b>Account security</b> and choose <b>Generate app password</b> (you may need to switch on 2-step verification first).`, go(found.help, "Open app passwords"), FIG.twosv)
      + step(2, "Type <b>TaxiDesk</b> as the app name and press <b>Generate password</b>.", "", FIG.name)
      + paste("password it shows you");
  } else if (found.kind === "icloud") {
    steps = step(1, "Sign in to your Apple Account and open <b>Sign-In and Security</b> › <b>App-Specific Passwords</b>.", go(found.help, "Open Apple Account"), FIG.twosv)
      + step(2, "Press <b>+</b>, type <b>TaxiDesk</b> and press <b>Create</b>.", "", FIG.name)
      + paste("password Apple shows you");
  } else if (found.kind === "zoho") {
    steps = step(1, "In Zoho Mail › Settings › <b>Mail Accounts</b> › IMAP, make sure <b>IMAP access</b> is on.", "", FIG.twosv)
      + step(2, "Open <b>App passwords</b>, press <b>Generate new password</b> and name it <b>TaxiDesk</b>.", go(found.help, "Open App passwords"), FIG.name)
      + paste("password Zoho shows you");
  } else {
    return `<div class="emguide"><p>${pill} Use the password you sign in to this mailbox with.</p>
      ${found.note ? `<p class="note">${esc(found.note)}</p>` : ""}</div>`;
  }
  return `<div class="emguide"><p>${pill} Make an app password: a separate password just for TaxiDesk. You can delete it any time to cut TaxiDesk off.</p>
    <ol class="emsteps">${steps}</ol>${found.note && found.kind !== "google" ? `<p class="note">${esc(found.note)}</p>` : ""}${trouble}</div>`;
}

/** Step 1: the connected mailbox, or the form to connect one. */
function drawConnect(co, box, onSaved) {
  const el = $("#emconnect"), t1 = $("#emt1");
  if (!el) return;
  const ok = box && !box.last_error;
  t1.textContent = ok ? "✓" : "1"; t1.classList.toggle("done", !!ok);
  if (ok) {
    el.innerHTML = `<div class="emok"><p><span class="pill ok">Connected</span> <b>${esc(box.email)}</b></p>
      <p class="note">Checked ${box.checked_at ? ago(box.checked_at) : "soon"}. New emails are read within a minute.
      ${box.smtp_host ? "Replies go from this address." : `Replies go from TaxiDesk with "reply to" ${esc(box.email)}.`}</p>
      <p><button type="button" class="btn alt sm" id="emdisc">Disconnect</button></p></div>`;
    $("#emdisc").addEventListener("click", async () => {
      if (!confirm(`Disconnect ${box.email}? TaxiDesk stops reading it, and the password is deleted.`)) return;
      try { must(await sb.rpc("disconnect_mail_account", { p_company: co.id })); toast("Disconnected"); drawConnect(co, null, onSaved); }
      catch (e) { toast(e.message, true); }
    });
    return;
  }
  el.innerHTML = `${box?.last_error ? `<p class="err">⚠ ${esc(box.last_error)}</p>` : ""}
    <label class="f">Your booking email<input id="emaddr2" type="email" autocomplete="off" value="${esc(box?.email ?? co.settings?.email_own ?? "")}" placeholder="bookings@yourfirm.co.uk"></label>
    <div id="emsrv"></div>
    <label class="f">App password<input id="empw" type="password" autocomplete="new-password" placeholder="Paste it here, e.g. abcd efgh ijkl mnop"></label>
    <details id="emadv"><summary class="note">Server settings (only if asked)</summary><div class="row2" style="margin-top:8px">
      <label class="f">Incoming (IMAP, port 993)<input id="emimap" placeholder="imap.yourhost.com"></label>
      <label class="f">Outgoing (SMTP, port 465)<input id="emsmtp" placeholder="smtp.yourhost.com"></label></div></details>
    <p><button type="button" class="btn" id="emgo">${box ? "Connect again" : "Connect"}</button></p>`;
  const addr = $("#emaddr2"), srv = $("#emsrv");
  let found = null;
  const look = async () => {
    const email = addr.value.trim();
    if (!email) { srv.innerHTML = ""; return; }
    srv.innerHTML = `Checking ${esc(email)}…`;
    try {
      found = await dispatch("mail_servers", { company_id: co.id, email });
      $("#emimap").placeholder = found.imap ?? ""; $("#emsmtp").placeholder = found.smtp ?? "";
      srv.innerHTML = found.imap ? passwordGuide(found, email)
        : `<p><span class="pill need">${esc(found.label)}</span> ${esc(found.note ?? "")}</p>`;
      $("#emgo").disabled = !found.imap;
      if (!found.imap) $("#emfwd").open = true;
    } catch (e) { srv.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
  };
  addr.addEventListener("change", look);
  if (addr.value) look();
  $("#emgo").addEventListener("click", async () => {
    const btn = $("#emgo");
    btn.disabled = true; btn.textContent = "Connecting…";
    try {
      const r = await dispatch("mail_connect", { company_id: co.id, email: addr.value.trim(), password: $("#empw").value,
        imap_host: $("#emimap").value.trim() || undefined, smtp_host: $("#emsmtp").value.trim() || undefined });
      toast(`Connected ${r.email}`);
      if (r.note) toast(r.note);
      co.settings = { ...(co.settings ?? {}), email_own: r.email };
      const o = $("[name=ownemail]"); if (o) o.value = r.email;     // so Save doesn't change it back
      onSaved?.(co.settings);
      drawConnect(co, { email: r.email, smtp_host: r.sends ? "yes" : null, checked_at: new Date().toISOString() }, onSaved);
    } catch (e) { toast(e.message, true); srv.innerHTML = `<span class="err">${esc(e.message)}</span>`; btn.disabled = false; btn.textContent = box ? "Connect again" : "Connect"; }
  });
}

/** Wires the Email box. Returns { before, patch }: before() checks a changed booking email (saved by the server), patch() is what to save. */
export function wireEmailPanel(co, onSaved) {
  const f = $("#emf");
  if (!f) return null;
  sb.from("mail_accounts").select("email,smtp_host,checked_at,last_error").eq("company_id", co.id).maybeSingle()
    .then(({ data }) => drawConnect(co, data, onSaved), () => drawConnect(co, null, onSaved));
  $("[name=reademails]", f).addEventListener("change", (e) => { const t = $("#emt2"); t.textContent = e.target.checked ? "✓" : "2"; t.classList.toggle("done", e.target.checked); });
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

let showAll = false;   // the Emails list's "Show all" switch, kept while the page is open

/** The Emails list: every booking email in and every reply out, newest first (emails that aren't bookings hidden). */
export async function viewEmails(main, co) {
  const full = (await sb.from("companies").select("*").eq("id", co.id).single()).data ?? co;   // has the address code (047)
  const res = await sb.from("email_log").select("*").eq("company_id", co.id).order("created_at", { ascending: false }).limit(200);
  if (res.error) { main.innerHTML = `<h1>Emails</h1><p class="note">Booking emails aren't switched on for TaxiDesk yet.</p>`; return; }
  const all = res.data;
  const junk = (r) => r.direction === "in" && ["not_booking", "newsletter"].includes(r.outcome);   // hidden unless "Show all"
  const hidden = all.filter(junk).length;
  const rows = showAll ? all : all.filter((r) => !junk(r));
  co = full;
  const addr = bookingAddress(co), on = co.settings?.read_emails === true;
  const pill = (r) => {
    if (r.direction === "out" && r.outcome === "office") return `<span class="pill">Sent by the office</span>`;
    if (r.direction === "out" && /^customer\./.test(r.outcome ?? "")) return `<span class="pill">Driver update</span>`;
    const [cls, txt] = OUTCOME[r.outcome] ?? ["", r.outcome ?? ""]; return `<span class="pill ${cls}">${esc(txt)}</span>`;
  };
  // customers: anyone we've written to, or whose email was a booking, a question or a change (not newsletters)
  const real = new Set(all.filter((r) => r.direction === "out" || !MAIL.has(r.outcome)).map((r) => r.address));
  const people = [...new Set(all.filter((r) => r.address && real.has(r.address) && !SKIP.test(r.address)).map((r) => r.address))].slice(0, 30);
  const need = rows.filter((r) => r.direction === "in" && ["office", "forwarding"].includes(r.outcome)).length;
  main.innerHTML = `<h1>Emails</h1>
    <div class="panel" style="margin-bottom:12px">
      ${addr ? `<p>Your booking address: <b class="mono">${esc(addr)}</b>${on ? "" : ` <span class="pill need">reading is off</span>`}</p>` : `<p class="note">Booking emails aren't set up yet.</p>`}
      <p class="note">${on ? "Emails sent or forwarded here are read by AI and become requests in New jobs." : `Switch it on in <a href="#settings/messages">Settings › Messages</a>.`}
      ${need ? ` <b>${need} need${need === 1 ? "s" : ""} a look.</b>` : ""}</p></div>
    ${people.length ? `<div class="panel" style="margin-bottom:12px"><h2>Conversations</h2><p class="note">Tap a customer to see every email with them, type your own reply, or switch the AI off for them.</p>
      <div class="cars">${people.map((w) => `<button type="button" data-mail="${esc(w)}">${esc(w)}</button>`).join("")}</div></div>` : ""}
    ${hidden ? `<p class="note" style="margin:0 0 8px"><label class="f tick" style="display:inline-flex"><input type="checkbox" id="emall" ${showAll ? "checked" : ""}> <span>Show all (${hidden} newsletter${hidden === 1 ? "" : "s"} and other emails that aren't bookings ${showAll ? "shown" : "hidden"})</span></label></p>` : ""}
    <div class="panel scroll"><table><thead><tr><th>When</th><th></th><th>Who</th><th>Subject</th><th>What happened</th></tr></thead><tbody>
    ${rows.map((r) => `<tr data-row="${r.id}"><td>${when(r.created_at)}</td><td>${r.direction === "in" ? "⬅ in" : "➡ out"}</td><td>${r.address && !SKIP.test(r.address) ? `<a href="#" data-mail="${esc(r.address)}">${esc(r.address)}</a>` : esc(r.address ?? "")}</td>
      <td><a href="#" data-open="${r.id}">${esc(r.subject || "(no subject)")}</a></td>
      <td>${pill(r)} ${r.refs?.length && r.outcome !== "request" ? `<b>${r.refs.map(esc).join(", ")}</b> ` : ""}${r.note ? `<span class="r">${esc(r.note)}</span>` : ""}
        ${r.link ? ` <a class="btn sm" href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">Confirm forwarding</a>` : ""}</td></tr>`).join("")
      || `<tr><td colspan="5" class="empty">No emails yet.${addr ? " Send a test booking to your address to try it." : ""}</td></tr>`}</tbody></table></div>`;
  $("#emall", main)?.addEventListener("change", (ev) => { showAll = ev.target.checked; viewEmails(main, co).catch(() => {}); });
  $$("[data-mail]", main).forEach((a) => (a.onclick = (e) => { e.preventDefault(); showEmailConversation(co.id, a.dataset.mail); }));
  $$("[data-open]", main).forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    const tr = a.closest("tr"), r = rows.find((x) => String(x.id) === a.dataset.open), next = tr.nextElementSibling;
    if (next?.classList.contains("embody")) return next.remove();
    tr.insertAdjacentHTML("afterend", `<tr class="embody"><td colspan="5"><pre style="white-space:pre-wrap;margin:0;max-height:360px;overflow:auto">${esc(r.body || "(no text)")}</pre></td></tr>`);
  }));

  // live: every 10 seconds look for new emails (or one finished reading) and redraw, unless an email is open
  const table = $("table", main), sig = (list) => list.slice(0, 30).map((r) => `${r.id}:${r.outcome}`).join();
  const was = sig(all), newest = all[0]?.id ?? 0;
  const t = setInterval(async () => {
    if (!document.body.contains(table)) return clearInterval(t);     // left the tab, or already redrawn
    if (document.hidden || $(".embody", main) || document.querySelector("dialog[open]")) return;
    const r = await sb.from("email_log").select("id,outcome").eq("company_id", co.id).order("created_at", { ascending: false }).limit(30);
    if (r.error || sig(r.data) === was || !document.body.contains(table)) return;
    clearInterval(t);
    if (r.data.some((x) => x.id > newest && !["not_booking", "newsletter"].includes(x.outcome))) toast("New email");
    viewEmails(main, co).catch(() => {});
  }, 10_000);
}

/**
 * Every email with one customer, with a box for the office to type its own reply and the AI on/off switch, the same
 * idea as WhatsApp: with the AI off, their emails wait for the office until it's switched back on. No timer, and
 * sending an email doesn't change it.
 */
export function showEmailConversation(companyId, address) {
  const d = dialog(`<h2>Emails with ${esc(address)}</h2><div id="emtalk"></div>
    <div class="acts"><button type="button" class="btn alt" id="cx">Close</button></div>`);
  $("#cx", d).onclick = () => d.close();
  emailBox($("#emtalk", d), companyId, address);
}

/**
 * The email conversation with one customer, drawn into `host`: their emails and ours as bubbles, the AI switch, and a
 * box to type and send an email. Used in the pop-up above and on an email request's card (opts.small, opts.title).
 * Updates by itself every 10 seconds while it's on the page.
 */
export function emailBox(host, companyId, address, opts = {}) {
  host.classList.add("talk");
  host.innerHTML = `${opts.title ? `<h3 class="s">${opts.title}</h3>` : ""}
    <label class="aisw"><input type="checkbox" role="switch"> <span>Loading…</span></label><div class="chat${opts.small ? " small" : ""}"><p class="note">Loading…</p></div>
    <form class="reply"><textarea name="text" rows="${opts.small ? 2 : 3}" maxlength="8000" placeholder="Type an email to ${esc(address)}…"></textarea><button class="btn brick">Send</button></form>
    <p class="note state">Goes from your firm's email, as a reply to their last email.</p>`;
  const box = $(".chat", host), f = $("form.reply", host), sw = $(".aisw", host);
  let info = { ai_off: false, can_send: true };
  const draw = async () => {
    const rows = must(await sb.from("email_log").select("*").eq("company_id", companyId).eq("address", address).order("created_at").limit(200));
    box.innerHTML = rows.map((r) => {
      const ai = r.direction === "out" && r.outcome !== "office" && !/^customer\./.test(r.outcome ?? "");
      const who = r.direction === "out" ? (r.outcome === "office" ? "You" : /^customer\./.test(r.outcome ?? "") ? "Driver update" : "AI") : "";
      const meta = [when(r.created_at), who, r.subject].filter(Boolean).join(" · ");
      return `<div class="bub ${r.direction === "in" ? "in" : "out"}${ai ? " ai" : ""}"><div>${esc(r.body || r.subject || "").replace(/\n/g, "<br>")}</div><span class="meta">${esc(meta)}</span></div>`;
    }).join("") || `<p class="note">No emails with this address yet. Anything you send appears here.</p>`;
    box.scrollTop = box.scrollHeight;
    return rows.map((r) => `${r.id}:${r.outcome}`).join();
  };
  const showState = () => {
    $("input", sw).checked = !info.ai_off;
    sw.classList.toggle("off", !!info.ai_off);
    $("span", sw).innerHTML = info.ai_off ? `<b>AI replies: OFF</b> for this customer. Only you answer their emails until you switch it back on.`
      : `<b>AI replies: ON</b> for this customer. Switch off to answer them yourself.`;
    $("button", f).disabled = f.text.disabled = !info.can_send;
    if (!info.can_send) $(".state", host).textContent = "Email sending isn't set up yet: connect your email in Settings › Messages.";
  };
  $("input", sw).onchange = async (ev) => {
    const on = ev.target.checked;
    try { Object.assign(info, await dispatch("email_ai", { company_id: companyId, to: address, ai_on: on })); toast(on ? "AI replies on" : "AI replies off"); }
    catch (e) { toast(e.message, true); }
    showState();
  };
  let seen = "";
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const text = f.text.value.trim(), btn = $("button", f);
    if (!text) return;
    btn.disabled = true;
    try { await dispatch("email_send", { company_id: companyId, to: address, text }); f.text.value = ""; toast("Email sent"); seen = await draw(); }
    catch (e) { toast(e.message, true); }
    btn.disabled = !info.can_send;
  };
  draw().then((s) => { seen = s; }).catch((e) => { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; });
  const t = setInterval(() => {     // live: new emails in or out appear within 10 seconds while it's showing
    if (!document.body.contains(host) || host.closest("dialog:not([open])")) return clearInterval(t);
    if (document.hidden) return;
    sb.from("email_log").select("id,outcome").eq("company_id", companyId).eq("address", address).order("created_at").limit(200)
      .then((r) => { if (!r.error && r.data.map((x) => `${x.id}:${x.outcome}`).join() !== seen) return draw().then((s) => { seen = s; }); })
      .catch(() => {});
  }, 10_000);
  dispatch("email_info", { company_id: companyId, to: address }).then((r) => { info = r; showState(); })
    .catch((e) => { $(".state", host).innerHTML = `<span class="err">${esc(e.message)}</span>`; });
  return host;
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
