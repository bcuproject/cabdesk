// Is the driver free when somebody asks for them? (108) The server has looked in the diary (_shared/diary_check.ts); this says it in words, on a booking request and in a
// private message. fit: { at, free: true | false | null, why: "job" | "away", job_at }. The automatic reply to the passenger is a switch, off until the driver turns it on.
const hhmm = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

export const fitWords = (f) => f.free === null ? "Your diary couldn't be checked" : f.free ? "You're free then" : f.why === "away" ? "You've booked time off then" : `You have a job at ${hhmm(f.job_at)}`;
const tone = (f) => (f.free === null ? "" : f.free ? " ok" : " bad"), sign = (f) => (f.free === null ? "📅" : f.free ? "✅" : "⚠️");
/** Under a booking request. Nothing from a server before 108 */
export const fitLine = (f) => (f ? `<div class="fit${tone(f)}">${sign(f)} ${fitWords(f)}</div>` : "");
/** Under a private message, with the time it was taken to mean */
export const fitAsked = (m) => (m.fit ? `<div class="fit${tone(m.fit)}">${sign(m.fit)} ${day(m.wants)}, ${hhmm(m.wants)}: ${fitWords(m.fit).replace(/^You/, "you")}</div>` : "");
export const AUTO = "Auto reply";
export const autoNote = "When a passenger asks for a clear day and time, they're told straight away if your diary is free or not. Never why. You still say yes or no.";
/** A job offered to the driver, or in the inbox: what's in their diary less than an hour from its pickup, or null. jobs: what's booked, own and from firms. Only a warning: with nothing found
 *  it says nothing, because this looks only at what the app has. Not the job itself, or one that has started */
export function inTheWay(o, jobs, now = Date.now()) {
  const at = Date.parse(o.pickup_at), gap = (j) => Math.abs(Date.parse(j.pickup_at) - at); if (!at || o.fit) return null;
  const j = jobs.filter((y) => y.id !== o.id && (!y.ref || y.ref !== o.ref) && Date.parse(y.pickup_at) > now && gap(y) < 36e5).sort((a, b) => gap(a) - gap(b))[0];
  return j ? { at: o.pickup_at, free: false, why: "job", job_at: j.pickup_at } : null;
}
