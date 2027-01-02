// WhatsApp log (messages, photos and files, calls) and the WhatsApp calls settings panel.
// Everything is read as the logged-in user, so each firm only ever sees its own rows and files.
import { $, $$, dialog, dispatch, esc, form, must, sb, toast, when } from "./lib.js";

const BUCKET = "wa-media";
const DAY = 23.5 * 3600_000;   // WhatsApp's 24-hour window, with a little margin
const ICON = { image: "📷", video: "🎬", audio: "🎤", document: "📄", sticker: "🖼", file: "📎" };
const mins = (s) => s == null ? "" : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;

async function openFile(path) {
  const w = window.open("", "_blank");   // opened straight away so the browser doesn't block it
  try {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 300);
    if (error) throw error;
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
  } catch (e) { w?.close(); toast(`Couldn't open the file: ${e.message}`, true); }
}

// Who wrote an outgoing message, from its kind: the AI reader, an automatic reply, or the office/system
const SENDER = (k = "") => k.startsWith("reader.") ? "🤖 TaxiDesk AI" : k === "auto" ? "🤖 Automatic reply"
  : ["text", "file", "image", "document", "video", "audio"].includes(k) ? "Office" : `Sent by TaxiDesk · ${k}`;

const hm = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** The messages with one person as chat bubbles (theirs on the left, ours on the right, AI marked). This firm's rows only. */
async function chatHtml(companyId, waId, limit) {
  const rows = must(await sb.from("wa_log").select("*").eq("company_id", companyId).eq("wa_id", waId).neq("direction", "status")
    .order("created_at", { ascending: false }).limit(limit)).reverse();
  const paths = [...new Set(rows.filter((r) => r.media_path).map((r) => r.media_path))];
  const urls = {};
  if (paths.length) {
    const { data } = await sb.storage.from(BUCKET).createSignedUrls(paths, 600);
    for (const u of data ?? []) if (u.signedUrl && u.path) urls[u.path] = u.signedUrl;
  }
  let day = "";
  const html = rows.map((r) => {
    const dt = new Date(r.created_at), dd = dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    const sep = dd !== day ? `<div class="chatday">${esc((day = dd))}</div>` : "";
    const backup = / \(desktop backup\)$/.test(r.body ?? "");
    const body = String(r.body ?? "").replace(/ \(desktop backup\)$/, "");
    const url = r.media_path ? urls[r.media_path] : "";
    const pic = url && (r.media_mime ?? "").startsWith("image/") ? `<a href="${esc(url)}" target="_blank" rel="noopener"><img src="${esc(url)}" alt="photo"></a>` : "";
    const file = r.media_path && !pic ? `<a href="#" data-file="${esc(r.media_path)}">${ICON[r.kind] ?? "📎"} ${esc(r.filename || (r.kind === "audio" ? "voice note" : "file"))}</a>` : "";
    const text = body && body !== r.filename && body !== "(photo)" ? `<div>${esc(body).replace(/\n/g, "<br>")}</div>` : "";
    const meta = [hm(r.created_at), r.direction === "out" ? SENDER(r.kind ?? "") : "", backup ? "via office PC" : ""].filter(Boolean).join(" · ");
    const ai = (r.kind ?? "").startsWith("reader.") || r.kind === "auto";
    return `${sep}<div class="bub ${r.direction === "in" ? "in" : "out"}${ai ? " ai" : ""}">${pic}${file}${text}<span class="meta">${esc(meta)}</span></div>`;
  }).join("");
  return { html, n: rows.length, last: rows.at(-1)?.id ?? 0 };
}

/**
 * The chat with one person plus a box for the office to type its own reply, and (for customers) the AI on/off switch:
 * off leaves that customer to the office, with no AI or automatic replies, until it's switched back on. No timer,
 * and sending a message doesn't change it.
 * Refreshes every 10 seconds while it's on screen. opts = { limit, title }
 */
export function chatBox(host, companyId, waId, name = "", opts = {}) {
  const limit = opts.limit ?? 300;
  host.classList.add("talk");
  host.innerHTML = `${opts.title ? `<h3 class="s">${opts.title}</h3>` : ""}<label class="aisw" hidden><input type="checkbox" role="switch"> <span></span></label><div class="chat${opts.small ? " small" : ""}"><p class="note">Loading…</p></div>
    <form class="reply"><textarea name="text" rows="2" maxlength="4000" placeholder="Type a message to ${esc(name.split(" ")[0] || "them")}…"></textarea><button class="btn brick">Send</button></form>
    <p class="note state"></p>`;
  const box = $(".chat", host), f = $("form", host), state = $(".state", host), sw = $(".aisw", host);
  const first = esc(name.split(" ")[0] || "this customer");
  let last = -1, info = null;
  const scroll = () => { box.scrollTop = box.scrollHeight; };
  const draw = async () => {
    const c = await chatHtml(companyId, waId, limit);
    if (c.last === last) return;
    last = c.last;
    box.innerHTML = c.html || `<p class="note">No WhatsApp messages with this number yet. Anything you send appears here.</p>`;
    $$("[data-file]", box).forEach((a) => (a.onclick = (e) => { e.preventDefault(); openFile(a.dataset.file); }));
    scroll();
  };
  const wame = `<a href="https://wa.me/${esc(waId)}" target="_blank" rel="noopener">Open in my WhatsApp</a>`;
  const showState = () => {
    if (!info) return;
    const send = $("button", f), ta = f.text;
    send.disabled = ta.disabled = !info.can_send;
    const how = info.can_send === "line" ? `You can type to them until <b>${hm(info.window_ends)}</b> (WhatsApp allows typed messages for 24 hours after their last message).`
      : info.can_send === "backup" ? `Goes from your office PC backup number.`
      : `They haven't messaged you in the last 24 hours, so WhatsApp won't let a typed message through. ${wame} to message them yourself.`;
    state.innerHTML = how;
    sw.hidden = info.is_driver;
    $("input", sw).checked = !info.ai_off;
    sw.classList.toggle("off", !!info.ai_off);
    $("span", sw).innerHTML = info.ai_off ? `<b>AI replies: OFF</b> for ${first}. Only you answer them until you switch it back on.`
      : `<b>AI replies: ON</b> for ${first}. Switch off to answer them yourself.`;
  };
  const refresh = async () => {
    try { info = await dispatch("chat_info", { company_id: companyId, to: waId }); showState(); }
    catch (e) { state.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
  };
  $("input", sw).onchange = async (ev) => {
    const on = ev.target.checked;
    try { Object.assign(info, await dispatch("chat_ai", { company_id: companyId, to: waId, ai_on: on })); toast(on ? `AI replies on for ${name.split(" ")[0] || "them"}` : `AI replies off for ${name.split(" ")[0] || "them"}`); }
    catch (e) { toast(e.message, true); }
    showState();
  };
  f.text.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); f.requestSubmit(); } });
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const text = f.text.value.trim(), btn = $("button", f);
    if (!text) return;
    btn.disabled = true;
    try {
      const r = await dispatch("send_text", { company_id: companyId, to: waId, text });
      f.text.value = "";
      toast(r.via === "backup" ? "Sent from the office PC" : "Sent");
      await draw(); showState();
    } catch (e) { toast(e.message, true); }
    btn.disabled = !info?.can_send;
  };
  draw().catch((e) => { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; });
  refresh();
  const t = setInterval(() => {
    if (!document.body.contains(host)) return clearInterval(t);
    draw().then(() => { if (info && !info.can_send) refresh(); }).catch(() => {});
  }, 10_000);
  return host;
}

/** The whole conversation with one person (customer or driver) in a pop-up, with the reply box under it. */
export function showConversation(companyId, waId, title = "") {
  const d = dialog(`<h2>WhatsApp with ${esc(title || `+${waId}`)}${title ? ` <span class="r">+${esc(waId)}</span>` : ""}</h2>
    <div id="talk"></div><div class="acts"><button type="button" class="btn alt" id="cx">Close</button></div>`);
  $("#cx", d).onclick = () => d.close();
  chatBox($("#talk", d), companyId, waId, title);
}

/** The WhatsApp log page. ctx = { co, drivers } */
export async function viewWhatsAppLog(main, ctx) {
  const T = (q) => q.eq("company_id", ctx.co.id);
  const [rows, calls] = await Promise.all([
    T(sb.from("wa_log").select("*")).neq("direction", "status").order("created_at", { ascending: false }).limit(200).then(must),
    T(sb.from("wa_calls").select("*")).order("started_at", { ascending: false }).limit(50).then((r) => r.error ? [] : r.data),
  ]);
  const who = (w) => ctx.drivers.find((d) => d.phone === w)?.name ?? `+${w}`;
  // Who can be sent a file right now: anyone who has messaged in the last 24 hours
  const recent = [...new Set(rows.filter((r) => r.direction === "in" && r.wa_id && Date.now() - Date.parse(r.created_at) < DAY).map((r) => r.wa_id))];
  const people = [...new Set(rows.map((r) => r.wa_id).filter(Boolean))].slice(0, 30);   // most recent first
  const what = (r) => r.media_path
    ? `${ICON[r.kind] ?? "📎"} <a href="#" data-file="${esc(r.media_path)}">${esc(r.filename || (r.kind === "audio" ? "voice note" : r.kind === "image" ? "photo" : "file"))}</a> ${r.body && r.body !== r.filename ? esc(r.body) : ""}`
    : `<span class="r">${esc(r.kind)}</span> ${esc(r.body)}`;

  main.innerHTML = `<h1>WhatsApp log</h1>
    <form class="panel stack" id="sf" style="margin-bottom:12px"><h2>Send a photo or file</h2>
      ${recent.length ? `<div class="rowx"><label class="f">To<select name="to" required>${recent.map((w) => `<option value="${esc(w)}">${esc(who(w))}</option>`).join("")}</select></label>
        <label class="f">Photo or file (up to 16 MB)<input name="file" type="file" required accept="image/jpeg,image/png,video/mp4,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.txt"></label>
        <label class="f">Message with it (optional)<input name="caption" maxlength="1000"></label><button class="btn brick">Send</button></div>
        <p class="note">Only people who have messaged you in the last 24 hours are listed. WhatsApp doesn't allow files to anyone else.</p>`
      : `<p class="note">Nobody has messaged you in the last 24 hours. WhatsApp only lets you send a photo or file to someone within 24 hours of their last message.</p>`}
    </form>
    ${people.length ? `<div class="panel" style="margin-bottom:12px"><h2>Conversations</h2><p class="note">Tap a name to see the whole message trail with them, photos included.</p>
      <div class="cars">${people.map((w) => `<button type="button" data-chat="${esc(w)}">${esc(who(w))}</button>`).join("")}</div></div>` : ""}
    <div class="panel scroll"><table><thead><tr><th>When</th><th></th><th>Who</th><th>What</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${when(r.created_at)}</td><td>${r.direction === "in" ? "⬅ in" : "➡ out"}</td><td>${r.wa_id ? `<a href="#" data-chat="${esc(r.wa_id)}">${esc(who(r.wa_id))}</a>` : ""}</td><td>${what(r)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">No messages yet.</td></tr>`}</tbody></table></div>
    <h2 style="margin-top:16px">Calls</h2>
    <div class="panel scroll"><table><thead><tr><th>When</th><th>Who</th><th>What happened</th><th>Length</th></tr></thead><tbody>
    ${calls.map((c) => `<tr><td>${when(c.started_at)}</td><td>${esc(c.caller_name ? `${c.caller_name} (${who(c.wa_id)})` : who(c.wa_id))}</td>
      <td>${c.outcome === "agent" ? `Answered by voice agent <span class="r">${esc(c.agent ?? "")}</span>` : esc(c.outcome)}${c.end_status ? ` <span class="r">${esc(c.end_status.toLowerCase())}</span>` : ""}</td>
      <td>${mins(c.duration_s)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">No calls yet.</td></tr>`}</tbody></table></div>`;

  $$("[data-file]", main).forEach((a) => (a.onclick = (e) => { e.preventDefault(); openFile(a.dataset.file); }));
  $$("[data-chat]", main).forEach((a) => (a.onclick = (e) => { e.preventDefault(); const w = a.dataset.chat, n = who(w); showConversation(ctx.co.id, w, n.startsWith("+") ? "" : n); }));
  $("#sf").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target, file = f.file?.files?.[0], v = form(f), btn = f.querySelector("button");
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) return toast("That file is over 16 MB.", true);
    btn.disabled = true;
    try {
      const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "file";
      const path = `${ctx.co.id}/out/${crypto.randomUUID()}-${safe}`;
      const up = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || "application/octet-stream" });
      if (up.error) throw up.error;
      await dispatch("send_file", { company_id: ctx.co.id, to: v.to, path, caption: v.caption, filename: file.name });
      toast("Sent"); viewWhatsAppLog(main, ctx);
    } catch (e) { toast(e.message, true); btn.disabled = false; }
  };
}

/** Settings › Messages: the calls part of the WhatsApp box. The voice agent fields only show when calls are answered. */
export function callsFields(st = {}) {
  const agent = st.calls === "agent";
  return `<label class="f">When someone taps the call button in WhatsApp<select name="calls">
      <option value="decline" ${agent ? "" : "selected"}>Decline the call (they can message instead)</option>
      <option value="agent" ${agent ? "selected" : ""}>Answer with the AI voice agent</option></select></label>
    <div id="agentbits" class="stack" ${agent ? "" : "hidden"}>
      <div class="row2"><label class="f">Voice agent name<input name="call_agent" maxlength="60" value="${esc(st.call_agent ?? "cabdesk")}" placeholder="cabdesk"></label>
      <label class="f">What the agent should know (optional)<textarea name="call_notes" rows="2" maxlength="1000" placeholder="Opening hours, areas you cover, how to book">${esc(st.call_notes ?? "")}</textarea></label></div>
      <p class="note">The agent only knows your firm's name and these notes, never customer records. Calls are listed in the WhatsApp log. Changes reach calls within about 5 minutes.</p></div>`;
}
export function wireCallsFields(root) {
  const sel = $("[name=calls]", root);
  sel?.addEventListener("change", () => { $("#agentbits", root).hidden = sel.value !== "agent"; });
}
/** After saving: switch Meta's call button on or off when answering changed. Returns a note for the office, or "". */
export async function applyCalling(companyId, was, now) {
  if (now !== "agent" && was !== "agent") return "";
  try { await dispatch("set_calling", { company_id: companyId, on: now === "agent" }); return now === "agent" ? "Calls will be answered by the voice agent." : "Calls are declined."; }
  catch (e) { throw new Error(`Saved, but Meta didn't switch calling ${now === "agent" ? "on" : "off"}: ${e.message}`); }
}

// AI phone calls on the office PC (desktop/caller.js, relay function): when a customer calls the backup number and
// nobody picks up within the ring time, TaxiDesk's booking AI answers with a Fish Audio voice and takes the booking.
function aiCallsForm(st) {
  const on = st.pc_calls === true, reader = st.read_messages === true;
  return `<form class="stack" id="aic"><h3>AI answers calls to this number</h3>
    <label class="f tick"><input type="checkbox" name="on" ${on ? "checked" : ""}> <span>Answer calls with AI<small class="hint">When a customer calls the backup number and nobody picks up, the AI answers, takes the trip and makes a request in New jobs.</small></span></label>
    ${reader ? "" : `<p class="err">Needs "Read customers' WhatsApp messages" switched on (Settings › Messages): the call uses the same booking AI.</p>`}
    <div class="row2"><label class="f">Let the office ring first (seconds)<input name="ring" type="number" min="0" max="60" value="${esc(String(st.pc_call_ring_s ?? 10))}"></label>
      <label class="f">Fish Audio voice ID (optional)<input name="voice" maxlength="64" pattern="[A-Za-z0-9_-]{8,64}" value="${esc(st.call_voice ?? "")}" placeholder="blank: the standard voice. Or a voice ID from fish.audio"></label></div>
    <label class="f">What it says when it answers (optional)<input name="greet" maxlength="300" value="${esc(st.pc_call_greeting ?? "")}" placeholder="Hello, thanks for calling. Where would you like picking up from, where are you going, and when?"></label>
    <label class="f">What it says at the end (optional)<input name="signoff" maxlength="200" value="${esc(st.pc_call_signoff ?? "")}" placeholder="Thanks for calling, goodbye."></label>
    <label class="f">Test numbers (no limits)<input name="tests" maxlength="200" value="${esc((st.test_numbers ?? []).join(", "))}" placeholder="e.g. 447700900123, for your own testing"><small class="hint">Calls and WhatsApp messages from these numbers skip the hourly and daily limits.</small></label>
    <p class="note">It makes a request, like a WhatsApp message would, and sends the details in WhatsApp too. If your automatic prices give a price, it says it on the call as well. Calls are listed in the WhatsApp log with what was said. Costs a few pence a call (Fish Audio and Claude). The office PC must be on with TaxiDesk open; changes reach it within 15 seconds.</p>
    <div class="acts"><button class="btn brick">Save</button><span id="aicm" class="note"></span></div></form>`;
}
function wireAiCalls(p, companyId, st) {
  const f = $("#aic", p);
  if (!f) return;
  f.oninput = () => { f.dataset.dirty = "1"; };   // don't redraw over unsaved changes
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const m = $("#aicm", p), fd = new FormData(f);
    try {
      const { data, error } = await sb.from("companies").select("settings").eq("id", companyId).single();
      if (error) throw error;
      const next = { ...(data.settings ?? {}), pc_calls: fd.get("on") === "on", pc_call_ring_s: Math.max(0, Math.min(60, Math.round(Number(fd.get("ring")) || 0))),
        call_voice: String(fd.get("voice") ?? "").trim(), pc_call_greeting: String(fd.get("greet") ?? "").trim(), pc_call_signoff: String(fd.get("signoff") ?? "").trim(),
        test_numbers: [...new Set(String(fd.get("tests") ?? "").split(/[,\s]+/).map((n) => n.replace(/\D/g, "").replace(/^0(?=7)/, "44")).filter((n) => /^\d{8,15}$/.test(n)))].slice(0, 10) };
      must(await sb.from("companies").update({ settings: next }).eq("id", companyId));
      Object.assign(st, next); delete f.dataset.dirty;
      m.className = "okc"; m.textContent = next.pc_calls ? "Saved. The AI will answer calls." : "Saved. The AI won't answer calls.";
      toast("Saved");
    } catch (e) { m.className = "err"; m.textContent = e.message; }
  };
}

// Address test (migration 054, Settings › Messages): type a street the way it might be misheard and see what the AI's address check finds,
// and what it would say on a call. Same choice of guesses as the server (supabase/functions/_shared/map_check.ts).
export function addressTestForm(home = "") {
  return `<form class="panel stack" id="addrt"><h2>Test the address check</h2>
    <p class="note">Type a street as the caller might be misheard (e.g. <i>Derby Road</i>, <i>Birmingham</i>) and see what the AI would do. Streets and place names come from Ordnance Survey and OpenStreetMap map data (West Midlands and Warwickshire so far).</p>
    <div class="row2"><label class="f">Street or place name<input name="street" maxlength="120" required placeholder="Derby Road"></label>
      <label class="f">Town<input name="town" maxlength="80" required value="${esc(home ?? "")}" placeholder="Birmingham"></label></div>
    <label class="f">Other end of the trip (optional)<input name="near" maxlength="120" placeholder="Douglas Road: streets near it come first"></label>
    <div class="acts"><button class="btn">Check</button></div><div id="addrr" class="stack"></div></form>`;
}
// Same rules as map_check.ts: a name ending in a road type is a street; anything else is a place name, looked up
// on the map, and used as the address when one place clearly matches (bestPlace).
const ROAD_WORD = /\b(road|rd|street|st|lane|ln|avenue|ave|close|cl|drive|dr|way|crescent|cres|grove|place|pl|terrace|tce|gardens|gdns|court|hill|walk|row|square|sq|parade|green|rise|mews|park|view|vale|boulevard|wharf|end|croft|fields|meadow|road east|road west|road north|road south|cresc|crs|cr|clo|drv|grv|gro|gr|wy|wk|wlk|mws|pk|pde|grn|hl|mt|ter|terr|ct|crt|gdn|blvd|hwy|cft|fld|flds)\.?$/i;
const NOT_VENUE = /\b(station|airport|terminal|hospital|town cent(re|er)|city cent(re|er)|university|home|my house)\b/i;
function bestPlaceOf(hits) {
  const [a, b] = hits;
  const n = (v) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!a || a.s < 0.6 || n(a.name).length < 3) return null;
  if (b && b.s > a.s - 0.1 && n(b.street) !== n(a.street)) return null;
  return a;
}
const either = (names) => names.join(" or ");
function guessesOf(similar = []) {   // same rule as guesses() in map_check.ts: top one when clearly ahead, top two when close
  const [a, b] = similar;
  if (!a || (a.score ?? 0) < 0.55) return [];
  return b && b.score >= 0.55 && b.score >= a.score - 0.05 ? [a.name, b.name] : [a.name];
}
export function wireAddressTest(p) {
  const f = $("#addrt", p);
  if (!f) return;
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const out = $("#addrr", f), fd = new FormData(f);
    const title = (v) => String(v ?? "").trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());   // as the AI says it
    // like the AI: no house number or quote marks ("10 \"Beccary Street\"" is Beccary Street)
    const street = title(String(fd.get("street") ?? "").replace(/["“”‘’]/g, "").replace(/^\s*\d+[a-z]?(\s*-\s*\d+[a-z]?)?\s+/i, "")), town = title(fd.get("town"));
    out.innerHTML = `<p class="note">Checking…</p>`;
    try {
      const r = must(await sb.rpc("map_test", { p_street: street, p_town: town, p_near: String(fd.get("near") ?? "").trim() }));
      const s = r.street ?? {}, lines = [];
      const addr = (x) => `${esc(x.name)}, ${esc([x.housenumber, x.street].filter(Boolean).join(" "))}, ${esc(x.town ?? "")}${x.postcode ? ` ${esc(x.postcode)}` : ""}`;
      if (!ROAD_WORD.test(street) && !/\d/.test(street)) {
        // no Road, Street, Close... on the end: like a call, it's a place name (a shop, pub, club...), not a street
        const hits = (r.places ?? []).filter((x) => x.street), best = bestPlaceOf(hits);
        if (NOT_VENUE.test(street)) lines.push(`<p class="note">“${esc(street)}” is a general place (station, hospital, airport...). The AI takes it as the caller said it.</p>`);
        else if (best) lines.push(`<p class="okc">✓ ${esc(best.name)} is a place in ${esc(town)} (${Math.round(best.s * 100)}% match). The AI uses it as the address: ${addr(best)}.</p>`);
        else if (hits.length && hits[0].s >= 0.6) lines.push(`<p><span class="err">More than one place like that in ${esc(town)}</span>, so the AI takes it as the caller said it and the office checks it: ${hits.map((x) => `${addr(x)} (${Math.round(x.s * 100)}%)`).join("; ")}</p>`);
        else lines.push(`<p><span class="err">No place called ${esc(street)} on the map in ${esc(town)}.</span> The AI takes it as the caller said it, and doesn't ask about it.${hits.length ? ` Closest: ${hits.map((x) => `${addr(x)} (${Math.round(x.s * 100)}%)`).join("; ")}` : ""}</p>`);
        out.innerHTML = lines.join("");
        return;
      }
      if (!s.known) lines.push(`<p class="err">${esc(town)} isn't in the map data, so the AI won't question streets there.</p>`);
      else if (s.found && s.street && s.venue) lines.push(s.place
        ? `<p class="okc">✓ ${esc(s.street)} is in ${esc(town)}, and ${esc(s.place.name)} is on it. The AI uses: ${addr(s.place)}.</p>`
        : `<p class="okc">✓ ${esc(s.street)} is in ${esc(town)}. “${esc(title(s.venue))}” isn't on the map there, so the AI keeps it as the name: ${esc(title(s.venue))}, ${esc(s.street)}, ${esc(town)}.</p>`);
      else if (s.found) lines.push(`<p class="okc">✓ ${esc(street)} is in ${esc(town)} (${esc(s.pc_district ?? "")}). The AI carries on.</p>`);
      else {
        const g = guessesOf(s.similar);
        lines.push(`<p><span class="err">Not found in ${esc(town)}.</span> On a call the AI would say:</p>
          <p><b>“I couldn't find ${esc(street)} in ${esc(town)}. ${g.length ? `Did you mean ${esc(either(g))}?` : "Could you spell the street name for me, letter by letter?"}”</b></p>`);
        if ((s.similar ?? []).length) lines.push(`<table class="tbl"><tr><th>Similar street</th><th>Score</th><th>Sounds</th><th>Letters</th><th>From the other end</th></tr>${s.similar.map((x) =>
          `<tr><td>${esc(x.name)}${g.includes(x.name) ? " ✓" : ""}</td><td>${Math.round((x.score ?? 0) * 100)}%${x.mine ? " (used before)" : ""}</td><td>${x.sd === 0 ? "the same" : `${x.sd} off`}</td><td>${x.d} different</td><td>${x.km == null ? "" : `${x.km} km`}</td></tr>`).join("")}</table>`);
      }
      out.innerHTML = lines.join("");
    } catch (e) { out.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  };
}

// Where firms download TaxiDesk for Windows themselves: always the latest build (the "Windows app" workflow replaces it).
const WIN_ZIP = "https://github.com/bcuproject/cabdesk/releases/download/windows-app/TaxiDesk.zip";
const WIN_APP = `<p><a class="btn brick" href="${WIN_ZIP}">Download TaxiDesk for Windows</a></p>
  <p class="note">Extract the zip to a folder (for example Documents\\TaxiDesk) and run <b>TaxiDesk.exe</b>. If Windows says it protected your PC, click <b>More info</b>, then <b>Run anyway</b>. To update, close TaxiDesk fully, download again and replace the folder.</p>`;

// The drivers' group chat (migration 114): which of this WhatsApp's groups "Send to group chat" on a job posts to. The list of groups
// comes from the Windows app, straight to this page; only the one picked is saved.
function groupPicker(box, companyId, b, pc) {
  if (!box) return;
  const now = b?.group_id ? `Jobs can be posted to <b>${esc(b.group_name)}</b>.` : "No group chosen yet.";
  box.innerHTML = `<h3>Drivers' group chat</h3><p>${now}</p>
    <p class="note">Adds <b>Send to group chat</b> to each job that needs a driver. You check the words first, and nothing is posted by itself. This WhatsApp number must be in the group.</p>
    ${pc?.groups ? `<div class="acts"><button type="button" class="btn alt" id="gpick">${b?.group_id ? "Change group" : "Choose group"}</button>${b?.group_id ? `<button type="button" class="btn alt" id="goff">Stop using it</button>` : ""}</div>`
      : pc ? `<p class="note">Update TaxiDesk for Windows to choose a group:</p>${WIN_APP}` : `<p class="note">Choose it in the TaxiDesk Windows app on the office PC.</p>`}`;
  const save = async (id, name) => {
    try {
      must(await sb.rpc("set_wa_group", { c: companyId, p_id: id, p_name: name }));
      Object.assign(b, { group_id: id, group_name: id ? name : null });
      toast(id ? `Jobs can now be posted to ${name}` : "Group chat switched off"); groupPicker(box, companyId, b, pc);
    } catch (e) { toast(e.message, true); }
  };
  $("#goff", box)?.addEventListener("click", () => save(null, null));
  $("#gpick", box)?.addEventListener("click", async (ev) => {
    ev.target.disabled = true;
    try {
      const list = await pc.groups();
      if (!list.length) throw new Error("This WhatsApp isn't in any groups yet. Add its number to your drivers' group, then try again.");
      const acts = $(".acts", box);
      acts.innerHTML = `<label class="f">Group<select id="gsel">${list.map((g) => `<option value="${esc(g.id)}" ${g.id === b.group_id ? "selected" : ""}>${esc(g.name)}</option>`).join("")}</select></label><button type="button" class="btn brick" id="gsave">Use this group</button>`;
      $("#gsave", acts).onclick = () => { const id = $("#gsel", acts).value; save(id, list.find((g) => g.id === id).name); };
    } catch (e) {
      const why = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
      toast(why, true); ev.target.disabled = false;
    }
  });
}

// WhatsApp desktop backup (migration 026): TaxiDesk for Windows (desktop/) has a WhatsApp tab signed in with a second
// number. It sends and receives when the Meta line is down or not set up. Inside that app, "Connect this PC" makes
// the firm's backup key and hands it straight to the app (window.cabdeskDesktop), so nobody copies a key.
export async function addBackupPanel(main, companyId) {
  const grid = $(".grid2", main);
  if (!grid) return;
  const p = document.createElement("div");
  p.className = "panel stack"; p.id = "backup";
  grid.append(p);
  const pc = window.cabdeskDesktop;   // only there when TaxiDesk is open in the Windows app
  // The status (this line, "This PC" and its buttons) is redrawn every few seconds on its own, so it stays right
  // even while the AI calls form below is being edited or still has focus after Save.
  let b = null;
  const status = async () => {
    const r = await sb.from("wa_relays").select("number,ready,created_at,last_seen_at,group_id,group_name").eq("company_id", companyId).maybeSingle();
    if (r.error) return null;
    const q = await sb.from("wa_outbox").select("status").eq("company_id", companyId).in("status", ["queued", "sending"]);
    b = r.data;
    const waiting = (q.data ?? []).length;
    let here = null, why = "";
    if (pc) { try { here = await pc.status(); } catch (e) { why = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""); } }
    const online = b?.last_seen_at && Date.now() - Date.parse(b.last_seen_at) < 10 * 60_000;
    const state = !b ? "Not set up." : !b.last_seen_at ? "Waiting for the PC to check in."
      : online && b.ready ? `<span class="okc">Online</span>${b.number ? ` as <b>+${esc(b.number)}</b>` : ""}, last check-in ${when(b.last_seen_at)}.`
      : online ? `<span class="err">The PC is on but WhatsApp isn't signed in</span> (open the WhatsApp tab and scan the QR code).`
      : `<span class="err">Offline</span> since ${when(b.last_seen_at)}.`;
    const thisPc = !pc ? `<p class="note">To connect, open TaxiDesk in the <b>TaxiDesk Windows app</b> on the office PC and come back to this page.</p>${WIN_APP}`
      : !here ? `<p>This PC: <span class="err">couldn't check${why ? ` (${esc(why)})` : ""}</span>.</p>`
      : `<p>This PC: ${here.ready ? `WhatsApp signed in${here.number ? ` as <b>+${esc(here.number)}</b>` : ""}` : `<span class="err">WhatsApp not signed in yet</span>`}${here.connected ? ", connected as the backup." : "."}${here.ready && here.listening === false ? ` <span class="err">It isn't watching for calls and messages yet: close TaxiDesk fully and open it again.</span>` : ""}</p>`;
    const acts = [
      pc && here && !here.ready ? `<button class="btn brick" data-b="wa">Open WhatsApp and scan the QR code</button>` : "",
      pc && here?.ready && !here.connected ? `<button class="btn brick" data-b="connect">Connect this PC</button>` : "",
      b ? `<button class="btn alt" data-b="off">Disconnect</button>` : "",
    ].join("");
    return `<p>${state}${waiting ? ` ${waiting} message${waiting === 1 ? "" : "s"} waiting.` : ""}</p>${thisPc}${acts ? `<div class="acts">${acts}</div>` : ""}`;
  };
  const wireStatus = (box) => $$("[data-b]", box).forEach((btn) => (btn.onclick = async () => {
    try {
      if (btn.dataset.b === "wa") return pc.showWhatsApp();
      if (btn.dataset.b === "off") {
        if (!confirm("Disconnect the desktop backup? The PC stops sending, and waiting messages are dropped.")) return;
        must(await sb.rpc("stop_wa_relay", { c: companyId }));
        if (pc) await pc.disconnect().catch(() => {});
        toast("Desktop backup disconnected"); return draw();
      }
      if (b && !confirm("Connect this PC as the backup? If another PC was connected, it stops.")) return;
      await pc.connect(must(await sb.rpc("make_wa_relay_key", { c: companyId })));
      toast("This PC is now your WhatsApp backup"); draw();
    } catch (e) { toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""), true); }
  }));
  const draw = async () => {
    const top = await status();
    if (top === null) { p.innerHTML = `<h2>WhatsApp desktop backup</h2><p class="note">Needs database update 026 first.</p>`; return; }
    const st = (await sb.from("companies").select("settings").eq("id", companyId).single()).data?.settings ?? {};
    p.innerHTML = `<h2>WhatsApp desktop backup</h2>
      <p class="note">The office PC, signed in to WhatsApp with a <b>second number</b>, sends offers, quotes and updates when your WhatsApp line isn't connected or a message fails, and passes on replies. Drivers answer with words (YES, NO, ON, OFF) instead of buttons.</p>
      <div id="bkst" class="stack">${top}</div>
      ${b ? `<div id="bkgrp" class="stack"></div>` : ""}
      <details class="excl"><summary>Read before switching it on</summary>
        <p>This is not Meta's official route. WhatsApp's terms don't allow automating an ordinary or Business app account, and the number can be <b>banned without warning</b>. Use a number you can afford to lose, never your main Meta number.</p>
        <p>To keep the risk down it only messages your drivers, and customers who have written to the backup number in the last 30 days. Messages not sent within 2 hours are dropped. The PC must stay on with TaxiDesk open, and the phone must come online at least every two weeks.</p></details>
      ${b ? aiCallsForm(st) : ""}`;
    wireStatus($("#bkst", p));
    wireAiCalls(p, companyId, st);
    groupPicker($("#bkgrp", p), companyId, b, pc);
  };
  await draw();
  // keep the status fresh while the page is open (e.g. just after scanning the QR code, or once WhatsApp has loaded)
  let had = !!b;
  const t = setInterval(async () => {
    if (!document.body.contains(p)) { clearInterval(t); return; }
    const box = $("#bkst", p);
    if (!box || box.contains(document.activeElement)) return;   // don't pull a button out from under a click
    try {
      const top = await status();
      if (top === null) return;
      if (!!b !== had) { had = !!b; if (!p.querySelector("#aic[data-dirty]")) return draw(); }   // connected or disconnected: the form appears or goes
      box.innerHTML = top; wireStatus(box);
    } catch { /* try again next time */ }
  }, 5000);
}
