// How the flight of an airport pickup stands, for a job from General Dispatcher (its 270), which has the same words in its flight.js.
const clock = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const long = (m) => m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`;
/** f: { no, state, due, late, terminal, belt } */
export function flightWords(f) {
  if (f.state === "unknown") return `Flight ${f.no} can't be followed. Check it with your passenger.`;
  if (f.state === "cancelled") return `Flight ${f.no} is cancelled. Ring your passenger before you go.`;
  if (f.state === "diverted") return `Flight ${f.no} is going to another airport. Ring your passenger before you go.`;
  const how = Math.abs(f.late ?? 0) < 5 ? "on time" : `${long(Math.abs(f.late))} ${f.late > 0 ? "late" : "early"}`;
  return `Flight ${f.no} ${f.state === "landed" ? `landed ${clock(f.due)}` : `lands ${clock(f.due)}, ${how}`}${f.terminal ? `. Terminal ${f.terminal}` : ""}${f.belt ? `. Bags at belt ${f.belt}` : ""}`;
}
