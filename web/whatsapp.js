// WhatsApp log (messages, photos and files, calls) and the WhatsApp calls settings panel.
// Everything is read as the logged-in user, so each firm only ever sees its own rows and files.
import { $, $$, dispatch, esc, form, must, sb, toast, when } from "./lib.js";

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
    <div class="panel scroll"><table><thead><tr><th>When</th><th></th><th>Who</th><th>What</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${when(r.created_at)}</td><td>${r.direction === "in" ? "⬅ in" : "➡ out"}</td><td>${esc(who(r.wa_id))}</td><td>${what(r)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">No messages yet.</td></tr>`}</tbody></table></div>
    <h2 style="margin-top:16px">Calls</h2>
    <div class="panel scroll"><table><thead><tr><th>When</th><th>Who</th><th>What happened</th><th>Length</th></tr></thead><tbody>
    ${calls.map((c) => `<tr><td>${when(c.started_at)}</td><td>${esc(c.caller_name ? `${c.caller_name} (${who(c.wa_id)})` : who(c.wa_id))}</td>
      <td>${c.outcome === "agent" ? `Answered by voice agent <span class="r">${esc(c.agent ?? "")}</span>` : esc(c.outcome)}${c.end_status ? ` <span class="r">${esc(c.end_status.toLowerCase())}</span>` : ""}</td>
      <td>${mins(c.duration_s)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">No calls yet.</td></tr>`}</tbody></table></div>`;

  $$("[data-file]", main).forEach((a) => (a.onclick = (e) => { e.preventDefault(); openFile(a.dataset.file); }));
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

/** Adds the "WhatsApp calls" panel to the Settings page (owners only). */
export function addCallsPanel(main, companyId, current, onSaved) {
  const st = current() ?? {}, grid = $(".grid2", main);
  if (!grid) return;
  const p = document.createElement("form");
  p.className = "panel stack"; p.id = "calls";
  p.innerHTML = `<h2>WhatsApp calls</h2>
    <p class="note">When a customer or driver taps the call button in WhatsApp.</p>
    <label class="f">Calls to your number<select name="mode">
      <option value="decline" ${st.calls !== "agent" ? "selected" : ""}>Decline (they can message instead)</option>
      <option value="agent" ${st.calls === "agent" ? "selected" : ""}>Answer with the AI voice agent</option></select></label>
    <label class="f">Voice agent name<input name="agent" maxlength="60" value="${esc(st.call_agent ?? "cabdesk")}" placeholder="cabdesk"></label>
    <label class="f">What the agent should know (optional)<textarea name="notes" rows="3" maxlength="1000" placeholder="Opening hours, areas you cover, how to book">${esc(st.call_notes ?? "")}</textarea></label>
    <details class="excl"><summary>How it works</summary><p>Answering also switches on the call button for your WhatsApp number at Meta. The voice agent is told which firm the call is for and your notes above, never your token or customer records. Every call is listed at the bottom of the WhatsApp log. Changes reach calls within about 5 minutes.</p></details>
    <div class="acts"><button class="btn">Save</button></div><p id="cm" class="note"></p>`;
  grid.append(p);
  p.onsubmit = async (ev) => {
    ev.preventDefault();
    const v = form(p), m = $("#cm"), on = v.mode === "agent";
    const now = current() ?? {}, was = now.calls, settings = { ...now, calls: v.mode, call_agent: v.agent.trim() || "cabdesk", call_notes: v.notes.trim() };
    try {
      must(await sb.from("companies").update({ settings }).eq("id", companyId));
      onSaved?.({ ...settings });
      if (on || was === "agent") {
        try { await dispatch("set_calling", { company_id: companyId, on }); m.className = "okc"; m.textContent = on ? "Saved. Calls will be answered by the voice agent." : "Saved. Calls are declined."; }
        catch (e) { m.className = "err"; m.textContent = `Saved, but Meta didn't switch calling ${on ? "on" : "off"}: ${e.message}`; }
      } else { m.className = "okc"; m.textContent = "Saved."; }
    } catch (e) { m.className = "err"; m.textContent = e.message; }
  };
}
