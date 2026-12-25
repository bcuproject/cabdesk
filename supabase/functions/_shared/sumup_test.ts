import { assertEquals } from "jsr:@std/assert@1";
import { splitRoom } from "./sumup.ts";

const paid = (...p: number[]) => p.map((amount_pence) => ({ amount_pence }));

Deno.test("a job's first card payment always goes through", () => assertEquals(splitRoom([], 4600, undefined), true));
Deno.test("a job already paid can't be charged again without a split", () => {
  for (const s of [undefined, null, "", 0, "x"]) assertEquals(splitRoom(paid(4600), 4600, s), false);
});
Deno.test("split shares go through up to the whole fare, never over it", () => {
  assertEquals(splitRoom(paid(2300), 2300, 4600), true);
  assertEquals(splitRoom(paid(2300), 2301, 4600), false);
  assertEquals(splitRoom(paid(2300, 2300), 100, 4600), false);
});
Deno.test("a made-up huge total is refused", () => assertEquals(splitRoom(paid(2300), 2300, 100001), false));
