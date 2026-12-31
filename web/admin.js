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

// Back from a "reset your password" email? This page doesn't read sign-ins from the address by itself (so it stays
// separate from the office app), so the reset link's one-time login is picked up here, then the address is tidied.
const landing = new URLSearchParams(location.hash.slice(1));
if (landing.get("type") === "recovery" || landing.get("error_description")) history.replaceState(null, "", location.pathname);
(async () => {
  if (landing.get("error_description")) return signIn("That reset link has run out or was already used. Ask for a new one.");
  if (landing.get("type") === "recovery" && landing.get("access_token")) {
    const { error } = await sb.auth.setSession({ access_token: landing.get("access_token"), refresh_token: landing.get("refresh_token") });
    if (error) return signIn(error.message);
    return newPassword();
  }
  start((await sb.auth.getSession()).data.session);
})();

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
    <p class="note"><a href="#" id="forgot">Forgot your password?</a></p>
    <p class="note">For the people who run TaxiDesk. This sign-in is separate from the TaxiDesk office app.</p>
    <p id="m" class="err">${esc(msg)}</p></form></div></div>`;
  $("#forgot").onclick = (e) => { e.preventDefault(); forgot($("#f").email.value); };
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    $("#m").textContent = "";
    const { data, error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
    if (error) { $("#m").textContent = error.message; return; }
    start(data.session);
  };
}

// Forgot password: Supabase emails a reset link that comes back to this page.
function forgot(email = "", msg = "") {
  document.title = "Reset password · TaxiDesk admin";
  app.innerHTML = `<div class="auth"><div class="brand" style="font-size:34px;margin-bottom:4px">Taxi<span style="color:var(--brick)">Desk</span></div>
    <p class="r" style="margin:0 0 12px">Platform admin</p>
    <div class="panel"><form id="f" class="stack"><h2>Forgot your password?</h2>
    <p class="note">Type your admin email. We'll email you a link to choose a new password.</p>
    <label class="f">Email<input name="email" type="email" autocomplete="username" required value="${esc(email)}"></label>
    <div class="rowx"><button class="btn">Send reset link</button><button class="btn alt" type="button" id="back">Back to sign in</button></div>
    <p id="m" class="${msg ? "okc" : "err"}">${esc(msg)}</p></form></div></div>`;
  $("#back").onclick = () => signIn();
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    const email = ev.target.email.value.trim(), btn = ev.submitter;
    if (btn) btn.disabled = true;
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) { $("#m").className = "err"; $("#m").textContent = error.message; if (btn) btn.disabled = false; return; }
    forgot(email, "✓ If that email has a login, a reset link is on its way. Check your junk folder too. The link works once.");
  };
}

function newPassword(msg = "") {
  document.title = "New password · TaxiDesk admin";
  app.innerHTML = `<div class="auth"><div class="brand" style="font-size:34px;margin-bottom:4px">Taxi<span style="color:var(--brick)">Desk</span></div>
    <p class="r" style="margin:0 0 12px">Platform admin</p>
    <div class="panel"><form id="f" class="stack"><h2>Choose a new password</h2>
    <label class="f">New password<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
    <label class="f">Type it again<input name="again" type="password" autocomplete="new-password" minlength="8" required></label>
    <div class="rowx"><button class="btn">Save new password</button><button class="btn alt" type="button" id="out">Cancel</button></div>
    <p id="m" class="err">${esc(msg)}</p></form></div></div>`;
  $("#out").onclick = async () => { await sb.auth.signOut(); signIn(); };
  $("#f").onsubmit = async (ev) => {
    ev.preventDefault();
    const { password, again } = ev.target, btn = ev.submitter;
    if (password.value !== again.value) { $("#m").textContent = "The two passwords don't match."; return; }
    if (btn) btn.disabled = true;
    const { error } = await sb.auth.updateUser({ password: password.value });
    if (error) { $("#m").textContent = error.message; if (btn) btn.disabled = false; return; }
    toast("Password changed.");
    start((await sb.auth.getSession()).data.session);
  };
}

function shell() {
  document.title = "Admin · TaxiDesk";
  app.innerHTML = `<header><div class="brand">Taxi<span>Desk</span></div><div class="co"><b>Platform admin</b></div>
    <nav><a href="#overview" data-t="overview">Overview</a><a href="#map" data-t="map">Map</a><a href="#firms" data-t="firms">Firms</a><a href="#users" data-t="users">People</a><a href="#taxicodes" data-t="taxicodes">TaxiCodes</a><a href="#perks" data-t="perks">Perks</a><a href="#scans" data-t="scans">Scans</a></nav>
    <div class="stats"><span>${esc(S.me.email)}</span><a href="#" id="out" style="color:inherit">Sign out</a></div></header>
    <main><div class="rowx" style="margin-bottom:12px;align-items:flex-end">
      <label class="f" style="flex:1;max-width:420px">Search<input id="q" type="search" placeholder="Name, email or web name"></label>
      <button class="btn alt" id="reload">Refresh</button><button class="btn" id="newtrial">New trial firm</button></div>
      <p id="sum" class="r"></p><div id="list"></div></main>`;
  S.tab = ["map", "firms", "users", "taxicodes", "perks", "scans"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "overview";
  $("#out").onclick = async (e) => { e.preventDefault(); await sb.auth.signOut(); signIn(); };
  $$("nav a").forEach((a) => (a.onclick = (e) => { e.preventDefault(); S.tab = a.dataset.t; history.replaceState(null, "", `#${S.tab}`); render(); }));
  $("#q").oninput = (e) => { S.q = e.target.value.trim().toLowerCase(); render(); };
  $("#reload").onclick = () => (S.tab === "map" ? liveMap() : S.tab === "perks" ? (S.perks = null, perks()) : S.tab === "scans" ? scans() : load());
  $("#newtrial").onclick = () => newTrial();
}

async function load() {
  try {
    [S.users, S.firms] = await Promise.all([sb.rpc("admin_users").then(must), sb.rpc("admin_firms").then(must)]);
    S.codes = await sb.rpc("admin_taxicodes").then(must).catch(() => null);   // null until migration 049 is applied
    render();
  } catch (e) { $("#list").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}

const blockedPill = (r) => r.blocked_at ? `<span class="pill need" title="${esc(r.reason ?? "")}">Blocked ${dateOnly(r.blocked_at)}</span>`
  : r.trial?.over ? `<span class="pill need">Trial ended</span>` : `<span class="pill ok">Active</span>`;
const daysLeft = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 864e5));
// Where a firm's free trial is up to, in words.
function trialText(t) {
  if (!t) return `<span class="r">No trial</span>`;
  if (t.paid_at) return `<span class="pill ok">Paying</span><div class="r">since ${dateOnly(t.paid_at)}</div>`;
  if (!t.claimed_at) return t.link_live ? `<span class="pill">Link not used yet</span><div class="r">${t.days} days · link ends ${dateOnly(t.link_expires_at)}${t.link_email ? `<br>for ${esc(t.link_email)}` : ""}</div>`
    : `<span class="pill need">Link ran out</span><div class="r">Make a new link</div>`;
  if (t.over) return `<span class="pill need">Trial ended</span><div class="r">${dateOnly(t.ends_at)}</div>`;
  const left = daysLeft(t.ends_at);
  return `<span class="pill ${left <= 7 ? "need" : "vip"}">Trial ends ${dateOnly(t.ends_at)}</span><div class="r">${left === 0 ? "today" : `${left} day${left === 1 ? "" : "s"} left`}</div>`;
}
const trialButtons = (f) => !f.trial || f.trial.paid_at ? "" : `<div class="rowx" style="margin-top:6px;gap:6px;flex-wrap:nowrap">
  ${f.trial.claimed_at ? "" : `<button class="btn sm alt" data-trial="link" data-id="${f.id}">New link</button>`}
  <button class="btn sm alt" data-trial="extend" data-id="${f.id}">Extend</button>
  ${f.trial.claimed_at ? `<button class="btn sm alt" data-trial="paid" data-id="${f.id}">Mark as paying</button>` : ""}</div>`;
const has = (...v) => !S.q || v.some((x) => String(x ?? "").toLowerCase().includes(S.q));

function render() {
  $$("nav a").forEach((a) => a.classList.toggle("on", a.dataset.t === S.tab));
  const newWeek = (list) => list.filter((r) => Date.parse(r.created_at) > Date.now() - 7 * 864e5).length;
  $("#sum").textContent = `${S.firms.length} firms (${S.firms.filter((f) => f.blocked_at).length} blocked) · ${S.users.length} people (${S.users.filter((u) => u.blocked_at).length} blocked) · ${newWeek(S.users)} people signed up in the last 7 days`;
  $("#q").closest("label").style.display = $("#sum").style.display = ["overview", "map"].includes(S.tab) ? "none" : "";
  clearInterval(S.mapTimer); S.map?.remove(); S.map = null;
  if (S.tab === "overview") overview(); else if (S.tab === "map") liveMap(); else if (S.tab === "firms") firms(); else if (S.tab === "taxicodes") taxicodes(); else if (S.tab === "perks") perks(); else if (S.tab === "scans") scans(); else users();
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
      ${tile(S.firms.filter((f) => f.trial && !f.trial.paid_at && f.trial.claimed_at && !f.trial.over).length, "On free trial",
        `${S.firms.filter((f) => f.trial && !f.trial.paid_at && f.trial.claimed_at && !f.trial.over && daysLeft(f.trial.ends_at) <= 7).length} ending this week · ${S.firms.filter((f) => f.trial?.over).length} ended · ${S.firms.filter((f) => f.trial && !f.trial.claimed_at).length} links not used`)}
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
    <th class="n">Staff</th><th class="n">Drivers</th><th class="n">Enquiries</th><th class="n">Jobs</th><th>Last job</th><th>WhatsApp</th><th>Trial</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map((f) => `<tr><td><b>${esc(f.name)}</b><div class="r">${esc(f.slug)}</div></td><td>${dateOnly(f.created_at)}</td>
      <td>${(f.owners ?? []).map(esc).join("<br>") || `<span class="r">none</span>`}</td>
      <td class="n">${f.staff}</td><td class="n">${f.drivers}</td><td class="n">${f.enquiries}</td><td class="n">${f.jobs}</td>
      <td>${f.last_job_at ? dateOnly(f.last_job_at) : `<span class="r">never</span>`}</td><td>${f.whatsapp ? "Connected" : `<span class="r">No</span>`}</td>
      <td>${trialText(f.trial)}${trialButtons(f)}</td>
      <td>${blockedPill(f)}${f.reason ? `<div class="r">${esc(f.reason)}</div>` : ""}</td>
      <td>${f.blocked_at ? `<button class="btn sm alt" data-firm="${f.id}" data-on="0">Unblock</button>` : `<button class="btn sm brick" data-firm="${f.id}" data-on="1">Block</button>`}</td></tr>`).join("")}
    </tbody></table></div>` : `<p class="empty">No firms match.</p>`;
  $$("[data-firm]").forEach((b) => (b.onclick = () => ask("firm", S.firms.find((f) => f.id === b.dataset.firm), b.dataset.on === "1")));
  $$("[data-trial]").forEach((b) => (b.onclick = () => trialAction(b.dataset.trial, S.firms.find((f) => f.id === b.dataset.id))));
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

// ---------- TaxiCode drivers and their badge photos (migration 049) ----------
// The photos are in a private bucket only a platform admin can open; each one opens through a link that lasts 5 minutes.
function taxicodes() {
  if (!S.codes) { $("#list").innerHTML = `<p class="empty">The TaxiCode register needs database update 049.</p>`; return; }
  const want = S.codeFilter ?? "all";
  const st = (t) => !t.badge_photo ? "none" : t.badge_check ?? "waiting";
  const joined = (t) => (t.asks ?? []).filter((a) => a.status === "yes").map((a) => a.firm);
  const cab = (t) => [t.colour, t.model, t.year].filter(Boolean).join(" ");
  const rows = S.codes.filter((t) => (want === "all" || st(t) === want)
    && has(t.code, t.name, t.phone, t.email, t.ref, t.plate, t.area, t.model, ...joined(t)));
  const pill = (t) => ({ none: `<span class="pill need">No photo</span>`, waiting: `<span class="pill">To check</span>`,
    ok: `<span class="pill ok">Checked</span>`, rejected: `<span class="pill need">Rejected</span>` })[st(t)];
  const count = (k) => S.codes.filter((t) => k === "all" || st(t) === k).length;
  const week = S.codes.filter((t) => Date.parse(t.created_at) > Date.now() - 7 * 864e5).length;
  // 071: invite links. A free month for each driver who signed up with theirs and whose badge is checked.
  const invitesCell = (t) => {
    if (t.invited == null) return "";
    const owed = Math.max(0, (t.months_earned ?? 0) - (t.months_given ?? 0));
    return `${t.referred_by ? `<div class="r">Invited by ${esc(t.referred_by)}</div>` : ""}${t.invited ? `<div>${t.invited} signed up</div>
      <div class="r">${t.months_earned} free month${t.months_earned === 1 ? "" : "s"} earned, ${t.months_given} used</div>
      ${owed ? `<button class="btn sm" data-fm="${esc(t.code)}">${owed} to give</button>` : t.months_earned ? `<button class="btn sm alt" data-fm="${esc(t.code)}">Edit</button>` : ""}` : (t.referred_by ? "" : `<span class="r">None</span>`)}`;
  };
  const firmsCell = (t) => {
    const yes = joined(t), wait = (t.asks ?? []).filter((a) => a.status === "waiting").length;
    return (yes.length ? yes.map((f) => `<div>${esc(f)}</div>`).join("") : `<span class="r">None yet</span>`)
      + (wait ? `<div class="r">${wait} waiting for an answer</div>` : "");
  };
  $("#list").innerHTML = `<p class="r" style="margin:0 0 8px">${S.codes.length} TaxiCodes registered · ${week} in the last 7 days · ${count("waiting")} badge${count("waiting") === 1 ? "" : "s"} to check</p>
    <div class="rowx" style="margin-bottom:10px;gap:6px">${[["all", "All"], ["waiting", "To check"], ["none", "No photo"], ["rejected", "Rejected"], ["ok", "Checked"]]
      .map(([k, n]) => `<button class="btn sm ${want === k ? "" : "alt"}" data-cf="${k}">${n} (${count(k)})</button>`).join("")}
      <button class="btn sm alt" id="tccsv" style="margin-left:auto">Download CSV</button></div>`
    + (rows.length ? `<div class="panel scroll"><table><thead><tr><th>Code</th><th>Driver</th><th>Badge</th><th>Cab</th><th>Signed up</th><th>Firms joined</th><th>Invites</th><th>Badge check</th><th></th></tr></thead><tbody>
    ${rows.map((t) => `<tr><td><b style="letter-spacing:.12em">${esc(t.code)}</b></td>
      <td><b>${esc(t.name)}</b><div class="r">+${esc(t.phone)}${t.phone_checked ? " ✓" : ""}${t.email ? `<br>${esc(t.email)}` : ""}${t.area ? `<br>${esc(t.area)}` : ""}</div></td>
      <td>${esc(t.ref ?? "")}<div class="r">${esc(t.badge)}${t.badge_years ? `, ${t.badge_years} yrs` : ""}</div></td>
      <td>${esc(t.plate ?? "")}<div class="r">${esc(cab(t))}</div></td>
      <td>${dateOnly(t.created_at)}<div class="r">${t.welcome_sent_at ? "Emailed" : "Not emailed"}</div></td>
      <td>${firmsCell(t)}</td>
      <td>${invitesCell(t)}</td>
      <td>${pill(t)}${t.badge_check_note ? `<div class="r">${esc(t.badge_check_note)}</div>` : ""}</td>
      <td><div class="rowx" style="gap:6px;justify-content:flex-end">${t.badge_photo ? `<button class="btn sm" data-bp="${esc(t.code)}">Look at badge</button>` : ""}
        ${t.email ? `<button class="btn sm alt" data-rs="${esc(t.code)}" title="Emails their code and a new private link (the old link stops working)">Email a new link</button>` : ""}</div></td></tr>`).join("")}
    </tbody></table></div>` : `<p class="empty">No TaxiCodes here.</p>`);
  $$("[data-cf]").forEach((b) => (b.onclick = () => { S.codeFilter = b.dataset.cf; taxicodes(); }));
  $$("[data-fm]").forEach((b) => (b.onclick = async () => {   // 071: free months used up (taken off their subscription)
    const t = S.codes.find((x) => x.code === b.dataset.fm);
    const v = prompt(`${t.name} has earned ${t.months_earned} free month${t.months_earned === 1 ? "" : "s"} from invites. How many have they had so far?`, String(t.months_given ?? 0));
    if (v == null) return;
    const { error } = await sb.rpc("admin_taxicode_months", { p_code: t.code, p_given: Number(v) });
    if (error) return toast(error.message);
    toast("Saved"); await load();
  }));
  $$("[data-bp]").forEach((b) => (b.onclick = () => badgeCheck(S.codes.find((t) => t.code === b.dataset.bp))));
  $$("[data-rs]").forEach((b) => (b.onclick = async () => {
    const t = S.codes.find((x) => x.code === b.dataset.rs);
    if (!confirm(`Email ${t.name} (${t.email}) their code ${t.code} and a new private link? Their old link stops working.`)) return;
    b.disabled = true;
    try {
      const { data: { session } } = await sb.auth.getSession();
      const r = await fetch(`${SUPABASE_URL}/functions/v1/taxicode`, { method: "POST",
        headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: `Bearer ${session?.access_token ?? ""}` },
        body: JSON.stringify({ action: "resend", code: t.code }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Something went wrong (${r.status})`);
      toast(`Sent to ${t.email}`); await load();
    } catch (e) { toast(e.message); b.disabled = false; }
  }));
  $("#tccsv").onclick = () => {
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Code", "Name", "Phone", "Email", "Area", "Badge number", "Badge", "Years", "Plate", "Cab", "Signed up", "Emailed", "Firms joined", "Badge check", "Invited by", "Invited", "Free months earned", "Free months used"];
    const lines = rows.map((t) => [t.code, t.name, `+${t.phone}`, t.email, t.area, t.ref, t.badge, t.badge_years, t.plate, cab(t),
      dateOnly(t.created_at), t.welcome_sent_at ? "yes" : "no", joined(t).join("; "), st(t), t.referred_by, t.invited, t.months_earned, t.months_given].map(q).join(","));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" }));
    a.download = `taxicodes-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  };
}
async function badgeCheck(t) {
  const { data, error } = await sb.storage.from("taxicode-badges").createSignedUrl(t.badge_photo, 300);
  if (error) return toast(`Couldn't open the photo: ${error.message}`);
  dialog(`<form method="dialog" class="stack" style="max-width:640px">
    <h2>${esc(t.name)} · ${esc(t.code)}</h2>
    <p class="r">Badge number they typed: <b>${esc(t.ref ?? "none")}</b> · ${esc(t.badge)} · photo sent ${when(t.badge_photo_at)}</p>
    <img src="${esc(data.signedUrl)}" alt="Badge photo" style="max-width:100%;max-height:60vh;border-radius:10px;border:1px solid var(--line)">
    <label class="f">Note for the driver if rejected (they see it)<input name="note" maxlength="200" placeholder="e.g. Too blurry: please take it in daylight"></label>
    <div class="rowx"><button class="btn" value="ok">Badge looks right</button><button class="btn brick" value="no">Reject</button><button class="btn alt" value="x">Close</button></div>
    <p class="err" id="derr"></p></form>`, (d) => {
    $("form", d).onsubmit = async (e) => {
      const v = e.submitter?.value; if (v !== "ok" && v !== "no") return;
      e.preventDefault();
      try {
        must(await sb.rpc("admin_taxicode_badge", { p_code: t.code, p_ok: v === "ok", p_note: $("[name=note]", d).value || null }));
        d.close(); toast(v === "ok" ? `${t.code} checked` : `${t.code} rejected`); await load();
      } catch (err) { $("#derr", d).textContent = err.message; }
    };
  });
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

// ---------- free trials (migration 033) ----------
const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const trialLink = (token) => `${location.origin}${location.pathname.replace(/admin\.html$/, "")}?trial=${token}`;

// A new firm with no owner yet, and a link for the customer. They become owner when they use it.
function newTrial() {
  dialog(`<form method="dialog" class="stack" style="max-width:440px">
    <h2>New trial firm</h2>
    <p class="note">TaxiDesk makes the firm and gives you a link to send. The customer opens it, makes their login and becomes the owner. Their trial starts then.</p>
    <label class="f">Firm name<input name="name" required minlength="2" maxlength="80" placeholder="Acme Cabs London"></label>
    <label class="f">Web name (for their booking form link)<input name="slug" required pattern="[a-z0-9][a-z0-9-]{2,40}" placeholder="acme-cabs"></label>
    <label class="f">Customer's email (optional: only this email can use the link)<input name="email" type="email" maxlength="320" placeholder="owner@acmecabs.co.uk"></label>
    <label class="f">Trial length (days)<input name="days" type="number" min="1" max="365" value="30" required></label>
    <div class="rowx"><button class="btn" value="go">Create and get link</button><button class="btn alt" value="no" formnovalidate>Cancel</button></div>
    <p class="err" id="derr"></p></form>`, (d) => {
    const f = $("form", d);
    f.name.oninput = () => { if (!f.slug.dataset.touched) f.slug.value = slugOf(f.name.value); };
    f.slug.oninput = () => (f.slug.dataset.touched = "1");
    f.onsubmit = async (e) => {
      if (e.submitter?.value !== "go") return;
      e.preventDefault();
      try {
        const r = must(await sb.rpc("admin_create_trial", { p_name: f.name.value.trim(), p_slug: f.slug.value.trim(), p_email: f.email.value.trim() || null, p_days: Number(f.days.value) }));
        d.close();
        showLink(f.name.value.trim(), r.token, f.email.value.trim(), Number(f.days.value));
        await load();
      } catch (err) { $("#derr", d).textContent = /duplicate|unique/i.test(err.message) ? "That web name is taken, try another." : err.message; }
    };
  });
}

// The link, shown once (only its fingerprint is kept), with Copy, WhatsApp and email.
function showLink(name, token, email, days) {
  const url = trialLink(token);
  const text = `Hi, here's your ${days}-day free trial of TaxiDesk for ${name}. Open this link to set up your login: ${url}`;
  dialog(`<form method="dialog" class="stack" style="max-width:520px">
    <h2>Trial link for ${esc(name)}</h2>
    <p>Send this to the customer. It works once${email ? `, only for ${esc(email)}` : ""}, and runs out in 30 days if it isn't used. Copy it now: it can't be shown again (you can make a new one).</p>
    <label class="f">Link<input id="lnk" readonly value="${esc(url)}"></label>
    <div class="rowx"><button class="btn" type="button" id="copy">Copy link</button>
      <a class="btn alt" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">Send by WhatsApp</a>
      <a class="btn alt" href="mailto:${encodeURIComponent(email || "")}?subject=${encodeURIComponent("Your TaxiDesk free trial")}&body=${encodeURIComponent(text)}">Email</a>
      <button class="btn alt" value="no">Done</button></div></form>`, (d) => {
    $("#lnk", d).onfocus = (e) => e.target.select();
    $("#copy", d).onclick = async () => {
      try { await navigator.clipboard.writeText(url); toast("Link copied"); } catch { $("#lnk", d).select(); toast("Press Ctrl+C to copy"); }
    };
  });
}

function trialAction(kind, f) {
  if (kind === "link") {
    return dialog(`<form method="dialog" class="stack" style="max-width:420px"><h2>New link for ${esc(f.name)}?</h2>
      <p>The old link stops working.</p>
      <label class="f">Customer's email (optional)<input name="email" type="email" maxlength="320" value="${esc(f.trial.link_email ?? "")}"></label>
      <div class="rowx"><button class="btn" value="go">Make new link</button><button class="btn alt" value="no" formnovalidate>Cancel</button></div><p class="err" id="derr"></p></form>`, (d) => {
      $("form", d).onsubmit = async (e) => {
        if (e.submitter?.value !== "go") return;
        e.preventDefault();
        const email = $("[name=email]", d).value.trim();
        try { const token = must(await sb.rpc("admin_new_trial_link", { p_company: f.id, p_email: email || null })); d.close(); showLink(f.name, token, email, f.trial.days); await load(); }
        catch (err) { $("#derr", d).textContent = err.message; }
      };
    });
  }
  if (kind === "extend") {
    const from = f.trial.claimed_at ? (f.trial.over ? "today" : `the current end date, ${dateOnly(f.trial.ends_at)}`) : "when they first sign in";
    return dialog(`<form method="dialog" class="stack" style="max-width:420px"><h2>Extend the trial for ${esc(f.name)}</h2>
      <p>Days are added from ${from}.${f.trial.over ? " The firm works again straight away." : ""}</p>
      <label class="f">Days to add<input name="days" type="number" min="1" max="365" value="14" required></label>
      <div class="rowx"><button class="btn" value="go">Extend</button><button class="btn alt" value="no" formnovalidate>Cancel</button></div><p class="err" id="derr"></p></form>`, (d) => {
      $("form", d).onsubmit = async (e) => {
        if (e.submitter?.value !== "go") return;
        e.preventDefault();
        try { must(await sb.rpc("admin_extend_trial", { p_company: f.id, p_days: Number($("[name=days]", d).value) })); d.close(); toast(`${f.name} extended`); await load(); }
        catch (err) { $("#derr", d).textContent = err.message; }
      };
    });
  }
  dialog(`<form method="dialog" class="stack" style="max-width:420px"><h2>Mark ${esc(f.name)} as paying?</h2>
    <p>The trial no longer limits the firm: it keeps working with no end date.${f.trial.over ? " It works again straight away." : ""}</p>
    <div class="rowx"><button class="btn" value="go">Mark as paying</button><button class="btn alt" value="no">Cancel</button></div><p class="err" id="derr"></p></form>`, (d) => {
    $("form", d).onsubmit = async (e) => {
      if (e.submitter?.value !== "go") return;
      e.preventDefault();
      try { must(await sb.rpc("admin_trial_paid", { p_company: f.id })); d.close(); toast(`${f.name} marked as paying`); await load(); }
      catch (err) { $("#derr", d).textContent = err.message; }
    };
  });
}

// ---------- every firm's drivers on one map (migration 035) ----------
// Drivers send their GPS from the driver app while they're ON (migration 025). admin_live_drivers only answers a
// platform admin, and drops a pin after 15 minutes with no update (2 hours on a job), as the office map does.
let leaflet = null;
function loadLeaflet() {
  if (leaflet) return leaflet;
  leaflet = new Promise((ok, bad) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css"; document.head.append(css);
    const js = document.createElement("script"); js.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
    js.onload = () => ok(globalThis.L); js.onerror = () => { leaflet = null; bad(new Error("The map couldn't load. Check the internet connection.")); };
    document.head.append(js);
  });
  return leaflet;
}
const MODELS = { TX: "LEVC TX", TX4: "TX4", VITO: "Mercedes Vito", DYN: "Dynamo Taxi" };
const FIRM_COLOURS = ["#2563eb", "#c8381e", "#1f8a4c", "#9333ea", "#d97706", "#0891b2", "#db2777", "#4d7c0f", "#7c2d12", "#334155"];
const hhmm = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
S.hidden = new Set();      // firms ticked off on the map
S.colour = new Map();      // firm id -> colour, kept while the page is open so colours don't jump around
const colourOf = (id) => { if (!S.colour.has(id)) S.colour.set(id, FIRM_COLOURS[S.colour.size % FIRM_COLOURS.length]); return S.colour.get(id); };

async function liveMap() {
  if (!S.map) {
    $("#list").innerHTML = `<div class="rowx" style="justify-content:space-between;align-items:baseline;margin-bottom:8px">
        <h2 style="margin:0">Live drivers, every firm</h2><span class="r" id="mapsum">Loading…</span></div>
      <div id="firmkey" class="rowx" style="gap:6px 14px;margin-bottom:8px"></div>
      <div id="map" class="panel" style="height:calc(100vh - 250px);min-height:420px;padding:0;overflow:hidden"></div>
      <p class="r">Drivers show while they're ON in the driver app with it open on their phone. A pin goes after 15 minutes with no update (2 hours if they're on a job). Updates every 30 seconds. ● filled: on a job, ○ ring: ON and free. Map data © OpenStreetMap contributors.</p>`;
  }
  let drivers;
  try { drivers = must(await sb.rpc("admin_live_drivers")); }
  catch (e) { $("#mapsum").innerHTML = `<span class="err">${esc(e.message)}</span>`; return; }
  if (S.tab !== "map") return;
  let L;
  try { L = await loadLeaflet(); } catch (e) { $("#map").innerHTML = `<p class="err" style="padding:16px">${esc(e.message)}</p>`; return; }
  if (S.tab !== "map") return;
  const first = !S.map;
  if (first) {
    S.map = L.map("map").setView([51.507, -0.128], 11);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(S.map);
    S.pins = L.layerGroup().addTo(S.map);
    clearInterval(S.mapTimer); S.mapTimer = setInterval(() => { if (S.tab === "map" && !document.hidden) liveMap(); }, 30000);
  }
  S.liveDrivers = drivers;
  drawPins(first);
}

function drawPins(fit) {
  const L = globalThis.L, drivers = S.liveDrivers ?? [];
  // every firm in the legend, busiest first, so a firm with no-one ON can still be found
  const count = new Map();
  for (const d of drivers) count.set(d.company_id, (count.get(d.company_id) ?? 0) + 1);
  const firms = [...S.firms].sort((a, b) => (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0) || a.name.localeCompare(b.name));
  for (const f of firms) colourOf(f.id);
  for (const d of drivers) if (!firms.some((f) => f.id === d.company_id)) firms.push({ id: d.company_id, name: d.company_name });
  const shown = drivers.filter((d) => !S.hidden.has(d.company_id));
  $("#mapsum").textContent = `${shown.length} of ${drivers.length} driver${drivers.length === 1 ? "" : "s"} shown · ${drivers.filter((d) => d.on_job).length} on a job · ${count.size} firm${count.size === 1 ? "" : "s"} with drivers ON · updated ${hhmm(new Date().toISOString())}`;
  $("#firmkey").innerHTML = firms.length > 1 ? `<button class="btn sm alt" id="allf">Show all</button><button class="btn sm alt" id="nonef">Hide all</button>` : "";
  $("#firmkey").innerHTML += firms.map((f) => `<label class="r" style="display:inline-flex;align-items:center;gap:5px;cursor:pointer">
      <input type="checkbox" data-f="${f.id}" ${S.hidden.has(f.id) ? "" : "checked"}>
      <span style="width:12px;height:12px;border-radius:50%;background:${colourOf(f.id)};display:inline-block"></span>${esc(f.name)} (${count.get(f.id) ?? 0})</label>`).join("");
  $$("[data-f]").forEach((c) => (c.onchange = () => { c.checked ? S.hidden.delete(c.dataset.f) : S.hidden.add(c.dataset.f); drawPins(true); }));
  if ($("#allf")) $("#allf").onclick = () => { S.hidden.clear(); drawPins(true); };
  if ($("#nonef")) $("#nonef").onclick = () => { firms.forEach((f) => S.hidden.add(f.id)); drawPins(false); };
  S.pins.clearLayers();
  const dot = (c, onJob) => L.divIcon({ className: "", iconSize: [18, 18],
    html: `<span style="display:block;width:18px;height:18px;box-sizing:border-box;border-radius:50%;background:${onJob ? c : "#fff"};border:${onJob ? "2px solid #fff" : `5px solid ${c}`};box-shadow:0 0 0 1px #0007"></span>` });
  for (const d of shown) {
    L.marker([d.lat, d.lng], { icon: dot(colourOf(d.company_id), d.on_job), title: `${d.name} · ${d.company_name}` }).addTo(S.pins)
      .bindPopup(`<b>${esc(d.name)}</b> ${d.on_job ? "(on a job)" : "(ON, free)"}<br>${esc(d.company_name)}<br>${esc(MODELS[d.model] ?? "")}${d.plate ? ` · ${esc(d.plate)}` : ""}<br>Seen ${hhmm(d.live_at)}`);
  }
  if (fit && shown.length) S.map.fitBounds(shown.map((d) => [d.lat, d.lng]), { padding: [40, 40], maxZoom: 13 });
}

// ---------- Scans of the sticker in the cab, for each driver by the month (migration 112) ----------
async function scans() {
  S.month ??= new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" }).slice(0, 7);
  $("#list").innerHTML = `<p class="empty">Loading…</p>`; let r;
  try { r = must(await sb.rpc("admin_scans", { p_month: `${S.month}-01` })); }
  catch (e) { $("#list").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  if (S.tab !== "scans") return;
  const s = r.settings, rows = r.drivers.filter((d) => has(d.name, d.code));
  $("#list").innerHTML = `<div class="rowx" style="margin-bottom:10px;align-items:end"><label class="f">Month<input type="month" id="scmonth" value="${esc(S.month)}"></label>
      <p class="r" style="margin:0;flex:1">${s.is_on ? `<span class="pill ok">On</span> ${s.only_codes ? `for ${s.only_codes.length} driver${s.only_codes.length === 1 ? "" : "s"}` : "for every driver"}` : `<span class="pill need">Off</span> Nothing is being counted`}</p><button class="btn" id="scset">Settings</button></div>
    ${rows.length ? `<div class="panel scroll"><table><thead><tr><th>Driver</th><th class="n">Scans</th><th class="n">Passengers</th><th class="n">Rides</th><th class="n">Paid</th><th class="n">Counted</th></tr></thead><tbody>
      ${rows.map((d) => `<tr><td><b>${esc(d.name)}</b><div class="r">${esc(d.code)}</div></td><td class="n">${d.scans}</td><td class="n">${d.people}</td><td class="n">${d.rides}</td><td class="n">${d.paid}</td><td class="n"><b>${d.counted}</b></td></tr>`).join("")}</tbody></table></div>` : `<p class="empty">No scans in this month.</p>`}
    <p class="note">Scans: one a day for each phone. Paid: the passenger agreed the fare. Counted: paid rides of 3 minutes or more, with the passenger's phone seen in the cab, and at most ${s.most} for one passenger with the same driver.</p>`;
  $("#scmonth").onchange = (e) => { if (e.target.value) { S.month = e.target.value; scans(); } };
  $("#scset").onclick = () => scanSettings(s);
}
function scanSettings(s) {
  const d = document.createElement("dialog"); document.body.append(d); d.onclose = () => d.remove();
  d.innerHTML = `<form><h2>Scans</h2><label class="f"><span><input type="checkbox" name="on" ${s.is_on ? "checked" : ""}> On: count scans, and ask for the fare when a scanned ride ends</span></label>
    <label class="f">Only these drivers (TaxiCodes with commas between, or empty for everyone)<input name="only" value="${esc((s.only_codes ?? []).join(", "))}"></label>
    <label class="f">WhatsApp number that answers "My TaxiPass" (empty: no points are offered)<input name="wa" inputmode="numeric" value="${esc(s.whatsapp)}" placeholder="447700900123"></label>
    <label class="f">Rides a month that count for one passenger with the same driver<input name="most" type="number" min="1" max="100" required value="${s.most}"></label>
    <p class="err" id="m"></p><div class="rowx" style="justify-content:flex-end"><button type="button" class="btn alt" id="no">Cancel</button><button class="btn">Save</button></div></form>`;
  const f = $("form", d); $("#no", d).onclick = () => d.close();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { must(await sb.rpc("admin_scan_save", { p: { is_on: f.on.checked, only_codes: f.only.value.split(",").map((x) => x.trim()).filter(Boolean), whatsapp: f.wa.value.replace(/\D/g, ""), most: Number(f.most.value) } })); d.close(); toast("Saved"); scans(); }
    catch (x) { $("#m", d).textContent = x.message; }
  };
  d.showModal();
}

// ---------- Member perks for TaxiCode drivers (migration 074) ----------
// Partner deals shown in the driver app's Me tab. Tick "Sample" for an example while a deal is agreed: drivers see it
// marked Sample, with no code, link or phone. Taps counts drivers who opened a real deal (for talking to partners).
const PERK_CATS = { insurance: "Insurance", replacement: "Replacement cabs", tyres: "Tyres", servicing: "Servicing and MOT", fuel: "Fuel and charging", other: "Other" };
async function perks() {
  if (!S.perks) {
    $("#list").innerHTML = `<p class="empty">Loading…</p>`;
    try { S.perks = must(await sb.rpc("admin_perks")); }
    catch (e) { $("#list").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    if (S.tab !== "perks") return;
  }
  const rows = S.perks.filter((p) => has(p.partner, p.title, p.detail, PERK_CATS[p.category]));
  const real = S.perks.filter((p) => p.active && !p.is_sample).length;
  $("#list").innerHTML = `<div class="rowx" style="margin-bottom:10px;align-items:center"><p class="r" style="margin:0;flex:1">${S.perks.length} perk${S.perks.length === 1 ? "" : "s"} · ${real} real and showing · drivers see them in the app under Me &gt; Member perks.
      ${real ? "" : "<b>Only samples so far:</b> drivers are told these aren't real offers yet."}</p>
      <button class="btn" id="pknew">New perk</button></div>`
    + (rows.length ? `<div class="panel scroll"><table><thead><tr><th>Perk</th><th>Partner</th><th>Type</th><th>Claim</th><th>Showing</th><th class="n">Taps</th><th></th></tr></thead><tbody>
    ${rows.map((p) => `<tr><td><b>${esc(p.title)}</b> ${p.is_sample ? `<span class="pill">Sample</span>` : ""}${p.detail ? `<div class="r">${esc(p.detail)}</div>` : ""}</td>
      <td>${esc(p.partner)}</td><td>${esc(PERK_CATS[p.category] ?? p.category)}</td>
      <td><div class="r">${[p.promo ? `Code ${esc(p.promo)}` : "", p.link ? `<a href="${esc(p.link)}" target="_blank" rel="noopener">Link</a>` : "", p.phone ? esc(p.phone) : "", p.how ? esc(p.how) : ""].filter(Boolean).join("<br>") || "None"}</div></td>
      <td>${p.active ? `<span class="pill ok">Showing</span>` : `<span class="pill need">Hidden</span>`}${p.ends_on ? `<div class="r">until ${dateOnly(p.ends_on)}</div>` : ""}</td>
      <td class="n">${p.taps}</td>
      <td><div class="rowx" style="gap:6px;justify-content:flex-end;flex-wrap:nowrap"><button class="btn sm alt" data-pke="${p.id}">Edit</button>
        <button class="btn sm alt" data-pkh="${p.id}">${p.active ? "Hide" : "Show"}</button><button class="btn sm alt" data-pkd="${p.id}">Delete</button></div></td></tr>`).join("")}
    </tbody></table></div>` : `<p class="empty">No perks yet.</p>`);
  $("#pknew").onclick = () => perkEdit();
  $$("[data-pke]").forEach((b) => (b.onclick = () => perkEdit(S.perks.find((p) => p.id === b.dataset.pke))));
  $$("[data-pkh]").forEach((b) => (b.onclick = async () => {
    const p = S.perks.find((x) => x.id === b.dataset.pkh);
    try { must(await sb.rpc("admin_perk_save", { p: { ...p, active: !p.active } })); S.perks = null; toast(p.active ? "Hidden from drivers" : "Showing to drivers"); perks(); }
    catch (e) { toast(e.message); }
  }));
  $$("[data-pkd]").forEach((b) => (b.onclick = async () => {
    const p = S.perks.find((x) => x.id === b.dataset.pkd);
    if (!confirm(`Delete "${p.title}"? Drivers stop seeing it and its tap count goes. (Hide keeps it.)`)) return;
    try { must(await sb.rpc("admin_perk_remove", { p_id: p.id })); S.perks = null; toast("Deleted"); perks(); }
    catch (e) { toast(e.message); }
  }));
}
function perkEdit(p = { category: "insurance", active: true, is_sample: false, sort: 100 }) {
  const d = dialog(`<form method="dialog" id="pf" class="stack" style="min-width:min(520px,90vw)"><h2>${p.id ? "Edit perk" : "New perk"}</h2>
    <label class="f">Type<select name="category">${Object.entries(PERK_CATS).map(([k, n]) => `<option value="${k}"${p.category === k ? " selected" : ""}>${n}</option>`).join("")}</select></label>
    <label class="f">Partner<input name="partner" required maxlength="80" value="${esc(p.partner ?? "")}" placeholder="The company giving the deal"></label>
    <label class="f">Headline<input name="title" required maxlength="90" value="${esc(p.title ?? "")}" placeholder="e.g. 10% off cab insurance"></label>
    <label class="f">Details<textarea name="detail" maxlength="500" rows="3">${esc(p.detail ?? "")}</textarea></label>
    <label class="f">How to claim<input name="how" maxlength="300" value="${esc(p.how ?? "")}" placeholder="e.g. Phone and say you're a TaxiCode member"></label>
    <div class="rowx"><label class="f" style="flex:1">Discount code<input name="promo" maxlength="40" value="${esc(p.promo ?? "")}"></label>
      <label class="f" style="flex:1">Phone<input name="phone" maxlength="20" value="${esc(p.phone ?? "")}"></label></div>
    <label class="f">Link (https://…)<input name="link" type="url" pattern="https://.*" value="${esc(p.link ?? "")}"></label>
    <div class="rowx"><label class="f" style="flex:1">Ends on (optional)<input name="ends_on" type="date" value="${esc(p.ends_on ?? "")}"></label>
      <label class="f" style="flex:1">Order (lower shows first)<input name="sort" type="number" value="${esc(p.sort ?? 100)}"></label></div>
    <label><input type="checkbox" name="is_sample"${p.is_sample ? " checked" : ""}> Sample only: an example while the deal is agreed (drivers see "Sample", no code, link or phone)</label>
    <label><input type="checkbox" name="active"${p.active ? " checked" : ""}> Show to drivers</label>
    <p class="err" id="m"></p>
    <div class="rowx"><button value="cancel" class="btn alt" formnovalidate>Cancel</button><button class="btn" value="save">Save</button></div></form>`);
  $("#pf", d).onsubmit = async (ev) => {
    if (ev.submitter?.value !== "save") return;
    ev.preventDefault();
    const f = ev.target, v = (n) => f[n].value.trim();
    try {
      must(await sb.rpc("admin_perk_save", { p: { id: p.id ?? null, category: v("category"), partner: v("partner"), title: v("title"), detail: v("detail"), how: v("how"),
        promo: v("promo"), phone: v("phone"), link: v("link"), ends_on: v("ends_on"), sort: v("sort"), is_sample: f.is_sample.checked, active: f.active.checked } }));
      d.close(); S.perks = null; toast("Saved"); perks();
    } catch (e) { $("#m", d).textContent = /taxicode_perks_link_check/.test(e.message) ? "The link must start with https://" : /phone_check/.test(e.message) ? "Check the phone number." : e.message; }
  };
}
