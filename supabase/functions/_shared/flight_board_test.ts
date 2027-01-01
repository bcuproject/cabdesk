// The arrivals list (flight_board.ts), with a stand-in for the flight service and the database.
//   deno test --allow-env --allow-net supabase/functions/_shared/flight_board_test.ts
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { arrivals, BoardError, landings, oneFlight } from "./flight_board.ts";

const at = (m: number) => new Date(Date.now() + m * 60000).toISOString().slice(0, 16).replace("T", " ") + "Z", t = (m: number) => ({ utc: at(m), local: "" });
const out = { arrivals: [
  { number: "BA 2", status: "Expected", codeshareStatus: "IsOperator", isCargo: false, movement: { airport: { iata: "JFK", name: "New York" }, scheduledTime: t(60), revisedTime: t(95), terminal: "5", quality: ["Basic", "Live"] } },
  { number: "AA 9002", status: "Expected", codeshareStatus: "IsCodeshared", movement: { airport: { iata: "JFK" }, scheduledTime: t(60) } },
  { number: "FX 1", status: "Expected", isCargo: true, movement: { airport: { iata: "MEM" }, scheduledTime: t(10) } },
  { number: "FR 10", status: "Arrived", movement: { airport: { iata: "DUB", name: "Dublin" }, scheduledTime: t(-20), runwayTime: t(-25), baggageBelt: "3" } },
  { number: "LS 7", status: "Canceled", movement: { airport: { name: "Alicante" }, scheduledTime: t(30) } }, { number: "U2 5", status: "CanceledUncertain", movement: { airport: { name: "Geneva" }, scheduledTime: t(40) } },
  { number: "KL 1", status: "Unknown", movement: { airport: { name: "Amsterdam" } } } ] };

Deno.test("the list: in order of landing, without cargo, the same flight under another airline's number, or one with no time", () => {
  const r = landings(out);
  assertEquals(r.map((x) => [x.no, x.from, x.state, x.terminal ?? x.belt]), [["FR10", "Dublin", "landed", "3"], ["LS7", "Alicante", "cancelled", undefined], ["U25", "Geneva", "unsure", undefined], ["BA2", "New York", "due", "5"]]);
  assertEquals(Date.parse(r[3].at) - Date.parse(r[3].due), 35 * 60000); assertEquals(landings(null), []); assertEquals(landings({}), []);
});
// deno-lint-ignore no-explicit-any
const db = (take: any, saved: any[] = []) => ({ saved, rpc: (_: string, p: any) => { saved.push(p); return Promise.resolve({ data: take }); }, from: () => ({ upsert: (x: any) => { saved.push(x); return Promise.resolve({}); } }) }) as any;
Deno.test("looked up when it's time, saved for everyone, and an old list is better than none", async () => {
  Deno.env.set("AERODATABOX_KEY", "x"); const real = globalThis.fetch, asked: string[] = []; let ok = true;
  globalThis.fetch = ((u: string) => { asked.push(u); return Promise.resolve(ok ? Response.json(out) : new Response("no", { status: 429 })); }) as typeof fetch;
  try {
    const d = db({ info: null, checked_at: null, go: true, spent: false }), r = await arrivals(d, "BHX");
    assertEquals(r.flights.length, 4); assertEquals(d.saved[0], { p_key: "BHX", p_fresh_min: 60, p_day: 8, p_month: 120 }); assertEquals(d.saved[1].info.length, 4); assertEquals(asked.length, 1);
    const old = { info: [{ no: "FR10" }], checked_at: "2027-01-01T10:00:00Z" };
    assertEquals((await arrivals(db({ ...old, go: false, spent: false }), "BHX")).late, false); assertEquals((await arrivals(db({ ...old, go: false, spent: true }), "BHX")).late, true); assertEquals(asked.length, 1);
    ok = false; assertEquals((await arrivals(db({ ...old, go: true, spent: false }), "BHX")).late, true);
    await assertRejects(() => arrivals(db({ checked_at: null, go: true }), "BHX"), BoardError, "didn't answer"); await assertRejects(() => arrivals(db({ checked_at: null, go: false, spent: true }), "LHR"), BoardError, "tomorrow");
    await assertRejects(() => arrivals(db({}), "JFK"), BoardError, "Choose"); await assertRejects(() => arrivals(db({}), "constructor"), BoardError, "Choose"); await assertRejects(() => oneFlight(db({}), "hello"), BoardError, "like BA117");
    assertEquals((await oneFlight(db({ info: false, checked_at: "2027-01-01T10:00:00Z", go: false, spent: false }), "ba 117")).flight, null);
  } finally { globalThis.fetch = real; }
});
