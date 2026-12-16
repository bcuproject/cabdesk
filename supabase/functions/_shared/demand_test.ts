import { assert, assertEquals } from "jsr:@std/assert@1";
import { spotScore, stationWeight } from "./news.ts";

Deno.test("a station with nothing arriving isn't busy", () => assertEquals(stationWeight({ due: 0, cancelled: 0, late: 0 }), 0));
Deno.test("cancelled and late trains make a station busier", () =>
  assert(stationWeight({ due: 10, cancelled: 3, late: 2 }) > stationWeight({ due: 10, cancelled: 0, late: 0 })));
Deno.test("a station's weight stops at 10", () => assertEquals(stationWeight({ due: 60, cancelled: 10, late: 10 }), 10));
Deno.test("other cabs already there count against a spot", () =>
  assert(spotScore({ weight: 6, miles: 1 }, 0) > spotScore({ weight: 6, miles: 1 }, 4)));
Deno.test("a nearer spot beats an equally busy far one", () =>
  assert(spotScore({ weight: 6, miles: 0.5 }, 0) > spotScore({ weight: 6, miles: 5 }, 0)));
