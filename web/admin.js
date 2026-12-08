// TaxiDesk platform admin: a standalone panel for the people who run TaxiDesk. It has its own sign-in and keeps its
// own login, separate from the TaxiDesk office app, so it never needs TaxiDesk open and signing in or out of one
// doesn't touch the other. It oversees every firm and everyone who has signed up, with Block / Unblock.
// Only a platform admin gets any data: the database functions (admin_users, admin_firms, admin_block_*) check that
// on every call (migration 028), so this page being public changes nothing. Blocking is enforced by the database too.
import "./vendor/supabase-2.119.2.js";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const sb = globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, storageKey: "cabdesk-admin-auth", detectSessionInUrl: false } });
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dateOnly = (iso) => iso ? new Date(iso).toLocaleDateString("en-GB") : "";
const when = (iso) => iso ? new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
function must({ data, error }) { if (error) throw new Error(error.message || "Something went wrong"); return data; }
let toastT;
function toast(msg) {
  let t = $(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.append(t); }
  t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 3000);
}
function dialog(html, onOpen) {
  const d = document.createElement("dialog"); d.innerHTML = html; document.body.append(d);
  d.addEventListener("close", () => d.remove()); d.showModal(); onOpen?.(d); return d;
}

const app = $("#app");
const S = { users: [], firms: [], tab: "firms", q: "" };

sb.auth.getSession().then(({ data }) => start(data.session));

async function start(session) {
  if (!session) return signIn();
  const { data: ok, error } = await sb.rpc("is_platform_admin");
  if (error || !ok) {
    await sb.auth.signOut();
    return signIn(error ? error.message : "That account isn't a TaxiDesk platform admin.");
  }
  S.me = session.user;
  shell();
  await load();
}

function signIn(msg = "") {
  document.title = "Sign in · TaxiDesk admin";
  app.innerHTML = `<div class="auth"><div class="brand" style="font-size:34px;margin-bottom:4px">Taxi<span style="color:var(--brick)">Desk</span></div>
    <p class="r" style="margin:0 0 12px">Platform admin</p>
    <div class="panel"><form id="f" class="stack"><h2>Admin sign in</h2>
    <label class="f">Email<input name="email" type="email" autocomplete="username" required></label>
    <label class="f">Password<input name="password" type="password" autocomplete="current-password" required></label>
    <div class="rowx"><button class="btn">Sign in</button></div>
    <p class="note">For the people who run TaxiDesk. This sign-in is separate from the TaxiDesk office app.</p>
    <p id="m" class="err">${esc(msg)}</p></form></div></div>`;
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    $("#m").textContent = "";
    const { data, error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
    if (error) { $("#m").textContent = error.message; return; }
    start(data.session);
  };
}

function shell() {
  document.title = "Admin · TaxiDesk";
  app.innerHTML = `<header><div class="brand">Taxi<span>Desk</span></div><div class="co"><b>Platform admin</b></div>
    <nav><a href="#overview" data-t="overview">Overview</a><a href="#firms" data-t="firms">Firms</a><a href="#users" data-t="users">People</a></nav>
    <div class="stats"><span>${esc(S.me.email)}</span><a href="#" id="out" style="color:inherit">Sign out</a></div></header>
    <main><div class="rowx" style="margin-bottom:12px;align-items:flex-end">
      <label class="f" style="flex:1;max-width:420px">Search<input id="q" type="search" placeholder="Name, email or web name"></label>
      <button class="btn alt" id="reload">Refresh</button></div>
      <p id="sum" class="r"></p><div id="list"></div></main>`;
  S.tab = ["firms", "users"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "overview";
  $("#out").onclick = async (e) => { e.preventDefault(); await sb.auth.signOut(); signIn(); };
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
  $("#q").closest("label").style.display = $("#sum").style.display = S.tab === "overview" ? "none" : "";
  if (S.tab === "overview") overview(); else if (S.tab === "firms") firms(); else users();
}

// Every firm on TaxiDesk at a glance: totals, the newest sign-ups and the newest firms.
function overview() {
  const sum = (k) => S.firms.reduce((n, f) => n + Number(f[k] ?? 0), 0);
  const recent = (list, days) => list.filter((r) => Date.parse(r.created_at) > Date.now() - days * 864e5).length;
  const tile = (n, label, sub = "") => `<div class="panel"><div style="font-size:30px;font-weight:800;line-height:1.1">${n}</div><div class="r">${label}</div>${sub ? `<div class="r">${sub}</div>` : ""}</div>`;
  const firmOf = (u) => [...u.firms, ...u.customer_of].map((f) => `${esc(f.name)} <span class="r">${esc(f.role)}</span>`).join(", ") || `<span class="r">No firm yet</span>`;
  $("#list").innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:16px">
      ${tile(S.firms.length, "Firms", `${S.firms.filter((f) => f.blocked_at).length} blocked · ${recent(S.firms, 7)} new this week`)}
      ${tile(S.users.length, "People signed up", `${S.users.filter((u) => u.blocked_at).length} blocked · ${recent(S.users, 7)} new this week`)}
      ${tile(S.users.filter((u) => !u.firms.length && !u.customer_of.length).length, "Signed up, no firm yet")}
      ${tile(sum("drivers"), "Drivers")}
      ${tile(sum("enquiries"), "Enquiries")}
      ${tile(sum("jobs"), "Jobs")}
      ${tile(S.firms.filter((f) => f.whatsapp).length, "Firms with WhatsApp connected")}
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px">
      <div class="panel scroll"><h2>Newest sign-ups</h2><table><thead><tr><th>Person</th><th>Signed up</th><th>Firm</th><th>Status</th></tr></thead><tbody>
        ${S.users.slice(0, 10).map((u) => `<tr><td>${esc(u.email)}</td><td>${when(u.created_at)}</td><td>${firmOf(u)}</td><td>${blockedPill(u)}</td></tr>`).join("")}</tbody></table>
        <p><a href="#users" data-go="users">All people</a></p></div>
      <div class="panel scroll"><h2>Newest firms</h2><table><thead><tr><th>Firm</th><th>Signed up</th><th class="n">Jobs</th><th>Status</th></tr></thead><tbody>
        ${S.firms.slice(0, 10).map((f) => `<tr><td><b>${esc(f.name)}</b><div class="r">${esc((f.owners ?? []).join(", "))}</div></td><td>${when(f.created_at)}</td><td class="n">${f.jobs}</td><td>${blockedPill(f)}</td></tr>`).join("")}</tbody></table>
        <p><a href="#firms" data-go="firms">All firms</a></p></div>
    </div>`;
  $$("[data-go]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); S.tab = a.dataset.go; history.replaceState(null, "", `#${S.tab}`); render(); }));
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
    : (block ? "They are signed out and can't sign in or use TaxiDesk. Nothing is deleted." : "They can sign in and use TaxiDesk again.");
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
