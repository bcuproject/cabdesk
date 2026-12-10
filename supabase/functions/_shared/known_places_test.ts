// deno test supabase/functions/_shared/known_places_test.ts
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { knownPlaces, placesOf } from "./known_places.ts";

Deno.test("places are counted once each (case and spacing don't matter), most used first", () => {
  assertEquals(placesOf([
    { pickup: "52a David Road, Coventry", dropoff: "Coventry railway station" },
    { pickup: "Coventry Railway Station", dropoff: "52a  David Road, Coventry", vias: ["Tesco, Binley"] },
    { pickup: "52A David Road, Coventry", dropoff: "x" },
  ], 10), ["52a David Road, Coventry", "Coventry railway station", "Tesco, Binley"]);
});

/** A pretend database: rows by table, and the filters each query used. */
function fakeDb(tables: Record<string, any[]>) {
  const asked: string[] = [];
  return {
    asked,
    db: {
      from: (t: string) => {
        const f: string[] = [];
        const b: any = {
          select: () => b, order: () => b, limit: () => b, gte: () => b,
          eq: (k: string, v: string) => { f.push(`${k}=${v}`); return b; },
          then: (ok: any) => { asked.push(`${t}:${f.join(",")}`);
            const rows = (tables[t] ?? []).filter((r) => f.every((x) => { const [k, v] = x.split("="); return String(r[k]) === v; }));
            return ok({ data: rows }); },
        };
        return b;
      },
    } as any,
  };
}

Deno.test("the customer's own places come first, then the firm's usual ones, all from this firm only", async () => {
  const { db, asked } = fakeDb({
    enquiries: [
      { company_id: "A", contact_email: "max@x.co.uk", pickup: "52a David Road, Coventry", dropoff: "Coventry railway station" },
      { company_id: "A", contact_email: "jo@y.co.uk", pickup: "Hilton Coventry", dropoff: "Birmingham Airport" },
      { company_id: "B", contact_email: "max@x.co.uk", pickup: "52a David Road, Luton", dropoff: "Luton Airport" },
    ],
    bookings: [{ company_id: "A", pickup: "Birmingham Airport", dropoff: "Hilton Coventry" }],
  });
  const text = await knownPlaces(db, "A", { email: "max@x.co.uk" });
  assertStringIncludes(text, "Places this customer has used before (most used first):\n- 52a David Road, Coventry\n- Coventry railway station");
  assertStringIncludes(text, "The firm's usual places (most used first):\n- Birmingham Airport\n- Hilton Coventry");
  assertEquals(text.includes("Luton"), false, "another firm's places never show");
  assertEquals(text.match(/52a David Road/g)?.length, 1, "not repeated in the firm's list");
  assertEquals(asked.every((q) => q.includes("company_id=A")), true);
});

Deno.test("a WhatsApp customer is matched by phone; a new firm gets nothing", async () => {
  const { db } = fakeDb({ enquiries: [{ company_id: "A", contact_phone: "447700900123", pickup: "1 High St, Rugby", dropoff: "Rugby station" }], bookings: [] });
  assertStringIncludes(await knownPlaces(db, "A", { phone: "447700900123" }), "- 1 High St, Rugby");
  assertEquals(await knownPlaces(fakeDb({}).db, "A", { phone: "447700900123" }), "");
});
