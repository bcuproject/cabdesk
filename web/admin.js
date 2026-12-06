// CabDesk platform admin: everyone who has signed up, every firm, and a Block / Unblock button for each.
// Only a platform admin gets any data: the database functions (admin_users, admin_firms, admin_block_*) check
// that on every call, so this page being public changes nothing. Blocking is enforced by the database too.
import { $, $$, dateOnly, dialog, esc, must, sb, toast, when } from "./lib.js";

const app = $("#app");
const S = { users: [], firms: [], tab: "firms", q: "" };

sb.auth.getSession().then(({ data }) => start(data.session));

async function start(session) {
  if (!session) {
    app.innerHTML = `<div class="auth"><div class="panel stack"><h2>CabDesk admin</h2><p>Please <a href="./">sign in</a> first, then come back to this page.</p></div></div>`;
    return;
  }
  const { data: ok, error } = await sb.rpc("is_platform_admin");
  if (error || !ok) {
    app.innerHTML = `<div class="auth"><div class="panel stack"><h2>CabDesk admin</h2><p>This page is only for the people who run CabDesk.</p><p><a href="./">Back to CabDesk</a></p></div></div>`;
    return;
  }
  S.me = session.user;
  shell();
  await load();
}

function shell() {
  document.title = "Admin · CabDesk";
  app.innerHTML = `<header><div class="brand">Cab<span>Desk</span></div><div class="co"><b>Platform admin</b></div>
    <nav><a href="#firms" data-t="firms">Firms</a><a href="#users" data-t="users">People</a></nav>
    <div class="stats"><a href="./" style="color:inherit">Back to the app</a><span>${esc(S.me.email)}</span></div></header>
    <main><div class="rowx" style="margin-bottom:12px;align-items:flex-end">
      <label class="f" style="flex:1;max-width:420px">Search<input id="q" type="search" placeholder="Name, email or web name"></label>
      <button class="btn alt" id="reload">Refresh</button></div>
      <p id="sum" class="r"></p><div id="list"></div></main>`;
  S.tab = location.hash.slice(1) === "users" ? "users" : "firms";
  $$("nav a").forEach((a) => (a.onclick = (e) => { e.preventDefault(); S.tab = a.dataset.t; history.replaceState(null, "", `#${S.tab}`); render(); }));
  $("#q").oninput = (e) => { S.q = e.target.value.trim().toLowerCase(); render(); };
  $("#reload").onclick = () => load();
}

async function load() {
  try {
    [S.users, S.firms] = await Promise.all([sb.rpc("admin_users").then(must), sb.rpc("admin_firms").then(must)]);
    render();
  } catch (e) { $("#list").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}

const blockedPill = (r) => r.blocked_at ? `<span class="pill need" title="${esc(r.reason ?? "")}">Blocked ${dateOnly(r.blocked_at)}</span>` : `<span class="pill ok">Active</span>`;
const has = (...v) => !S.q || v.some((x) => String(x ?? "").toLowerCase().includes(S.q));

function render() {
  $$("nav a").forEach((a) => a.classList.toggle("on", a.dataset.t === S.tab));
  const newWeek = (list) => list.filter((r) => Date.parse(r.created_at) > Date.now() - 7 * 864e5).length;
  $("#sum").textContent = `${S.firms.length} firms (${S.firms.filter((f) => f.blocked_at).length} blocked) · ${S.users.length} people (${S.users.filter((u) => u.blocked_at).length} blocked) · ${newWeek(S.users)} people signed up in the last 7 days`;
  if (S.tab === "firms") firms(); else users();
}

function firms() {
  const rows = S.firms.filter((f) => has(f.name, f.slug, ...(f.owners ?? [])));
  $("#list").innerHTML = rows.length ? `<div class="panel scroll"><table><thead><tr><th>Firm</th><th>Signed up</th><th>Owner</th>
    <th class="n">Staff</th><th class="n">Drivers</th><th class="n">Enquiries</th><th class="n">Jobs</th><th>Last job</th><th>WhatsApp</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map((f) => `<tr><td><b>${esc(f.name)}</b><div class="r">${esc(f.slug)}</div></td><td>${dateOnly(f.created_at)}</td>
      <td>${(f.owners ?? []).map(esc).join("<br>") || `<span class="r">none</span>`}</td>
      <td class="n">${f.staff}</td><td class="n">${f.drivers}</td><td class="n">${f.enquiries}</td><td class="n">${f.jobs}</td>
      <td>${f.last_job_at ? dateOnly(f.last_job_at) : `<span class="r">never</span>`}</td><td>${f.whatsapp ? "Connected" : `<span class="r">No</span>`}</td>
      <td>${blockedPill(f)}${f.reason ? `<div class="r">${esc(f.reason)}</div>` : ""}</td>
      <td>${f.blocked_at ? `<button class="btn sm alt" data-firm="${f.id}" data-on="0">Unblock</button>` : `<button class="btn sm brick" data-firm="${f.id}" data-on="1">Block</button>`}</td></tr>`).join("")}
    </tbody></table></div>` : `<p class="empty">No firms match.</p>`;
  $$("[data-firm]").forEach((b) => (b.onclick = () => ask("firm", S.firms.find((f) => f.id === b.dataset.firm), b.dataset.on === "1")));
}

function users() {
  const rows = S.users.filter((u) => has(u.email, u.name, ...[...u.firms, ...u.customer_of].map((f) => f.name)));
  const where = (u) => [...u.firms, ...u.customer_of].map((f) => `${esc(f.name)} <span class="r">${esc(f.role)}</span>${f.blocked ? ` <span class="pill need">firm blocked</span>` : ""}`).join("<br>")
    || `<span class="r">No firm yet</span>`;
  $("#list").innerHTML = rows.length ? `<div class="panel scroll"><table><thead><tr><th>Person</th><th>Signed up</th><th>Last sign-in</th><th>Firm and role</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map((u) => `<tr><td><b>${esc(u.email)}</b>${u.name ? `<div class="r">${esc(u.name)}</div>` : ""}${u.admin ? ` <span class="pill vip">Admin</span>` : ""}</td>
      <td>${dateOnly(u.created_at)}</td><td>${u.last_sign_in_at ? when(u.last_sign_in_at) : `<span class="r">never</span>`}</td><td>${where(u)}</td>
      <td>${blockedPill(u)}${u.reason ? `<div class="r">${esc(u.reason)}</div>` : ""}</td>
      <td>${u.admin || u.id === S.me.id ? "" : u.blocked_at ? `<button class="btn sm alt" data-user="${u.id}" data-on="0">Unblock</button>` : `<button class="btn sm brick" data-user="${u.id}" data-on="1">Block</button>`}</td></tr>`).join("")}
    </tbody></table></div>` : `<p class="empty">No people match.</p>`;
  $$("[data-user]").forEach((b) => (b.onclick = () => ask("user", S.users.find((u) => u.id === b.dataset.user), b.dataset.on === "1")));
}

// Confirm, with an optional reason when blocking.
function ask(kind, r, block) {
  const name = kind === "firm" ? r.name : r.email;
  const what = kind === "firm"
    ? (block ? "All its staff lose access, and its booking form, driver app and WhatsApp line stop. Nothing is deleted." : "Its staff, booking form, driver app and WhatsApp line work again.")
    : (block ? "They are signed out and can't sign in or use CabDesk. Nothing is deleted." : "They can sign in and use CabDesk again.");
  dialog(`<form method="dialog" class="stack" style="max-width:420px">
    <h2>${block ? "Block" : "Unblock"} ${esc(name)}?</h2><p>${what}</p>
    ${block ? `<label class="f">Reason (only you see this)<input name="reason" maxlength="300" placeholder="e.g. spam sign-up"></label>` : ""}
    <div class="rowx"><button class="btn ${block ? "brick" : ""}" value="go">${block ? "Block" : "Unblock"}</button><button class="btn alt" value="no">Cancel</button></div>
    <p class="err" id="derr"></p></form>`, (d) => {
    $("form", d).onsubmit = async (e) => {
      if (e.submitter?.value !== "go") return;
      e.preventDefault();
      const reason = $("[name=reason]", d)?.value ?? null;
      try {
        if (kind === "firm") must(await sb.rpc("admin_block_company", { p_company: r.id, p_block: block, p_reason: reason }));
        else must(await sb.rpc("admin_block_user", { p_user: r.id, p_block: block, p_reason: reason }));
        d.close();
        toast(`${name} ${block ? "blocked" : "unblocked"}`);
        await load();
      } catch (err) { $("#derr", d).textContent = err.message; }
    };
  });
}
