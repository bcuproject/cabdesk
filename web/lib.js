// Shared bits for every CabDesk page.
import "./vendor/supabase-2.119.2.js";   // supabase-js, kept in the site so pages never depend on a CDN
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

export const sb = globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, detectSessionInUrl: true } });
export const FN = `${SUPABASE_URL}/functions/v1`;

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const money = (p) => p == null ? "" : `£${(Number(p) / 100).toLocaleString("en-GB", { minimumFractionDigits: Number(p) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const pence = (v) => Math.round(parseFloat(String(v ?? "").replace(/[£,\s]/g, "")) * 100) || 0;
export const when = (iso) => iso ? new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
export const hhmm = (iso) => iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "";
export const day = (iso) => iso ? new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "";
export const dateOnly = (iso) => iso ? new Date(iso).toLocaleDateString("en-GB") : "";
/** datetime-local value <-> ISO, in the browser's own time (London for the office) */
export const toLocalInput = (iso) => { if (!iso) return ""; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
export const fromLocalInput = (v) => v ? new Date(v).toISOString() : null;
export const phone = (v) => { let d = String(v ?? "").replace(/\D/g, ""); if (d.startsWith("00")) d = d.slice(2); if (d.startsWith("0")) d = "44" + d.slice(1); return d; };

let toastT;
export function toast(msg, bad = false) {
  let t = $(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.append(t); }
  t.textContent = msg; t.style.background = bad ? "var(--brick)" : ""; t.classList.add("on");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), bad ? 6000 : 3000);
}

/** Throws a readable error for a Supabase result. */
export function must({ data, error }) {
  if (error) throw new Error(error.message?.replace(/^.*?ERROR:\s*/, "") || "Something went wrong");
  return data;
}

/** Office actions that send WhatsApp messages. */
export async function dispatch(action, body) {
  const { data: { session } } = await sb.auth.getSession();
  const r = await fetch(`${FN}/dispatch`, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY,
    Authorization: `Bearer ${session?.access_token}` }, body: JSON.stringify({ action, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Failed (${r.status})`);
  return j;
}

export async function publicApi(params, body) {
  const r = await fetch(`${FN}/public${params ? `?${new URLSearchParams(params)}` : ""}`, body ? {
    method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY }, body: JSON.stringify(body) } : { headers: { apikey: SUPABASE_KEY } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Failed (${r.status})`);
  return j;
}

/** UK postcode in an address -> {lat, lng} (postcodes.io, free). */
export async function geocode(text) {
  const m = String(text ?? "").toUpperCase().match(/\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/);
  if (!m) return null;
  try {
    const r = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(m[1] + m[2])}`);
    const j = await r.json();
    return j.result ? { lat: j.result.latitude, lng: j.result.longitude } : null;
  } catch { return null; }
}

export function dialog(html, onOpen) {
  const d = document.createElement("dialog");
  d.innerHTML = html;
  document.body.append(d);
  d.addEventListener("close", () => d.remove());
  d.showModal();
  onOpen?.(d);
  return d;
}

export const form = (el) => Object.fromEntries(new FormData(el).entries());
