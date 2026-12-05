// A trip's route on one line for messages: pickup → any stops on the way (vias, migration 027) → drop-off.
// Rows from before migration 027 have no vias and read as before.
export const routeLine = (x: { pickup: string; dropoff: string; vias?: string[] | null }) =>
  [x.pickup, ...(x.vias ?? []), x.dropoff].join(" → ");

/** "➕ Stop 1: …" lines for a job message (none when there are no stops). */
export const stopLines = (vias?: string[] | null) => (vias ?? []).map((v, i) => `➕ Stop ${i + 1}: ${v}`);
