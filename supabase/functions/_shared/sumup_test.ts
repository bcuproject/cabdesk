import { assertEquals } from "jsr:@std/assert@1";
import { settled, soloState, splitRoom } from "./sumup.ts";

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

// 091: SumUp's amount includes a tip the passenger added on the Solo
Deno.test("the fare alone is paid, with no tip", () => assertEquals(settled(1850, 0, 18.5, "GBP"), { paid: true, tip: 0, took: 1850 }));
Deno.test("a tip added on the Solo is still paid, never a failed payment", () => assertEquals(settled(1850, 0, 20.35, "GBP"), { paid: true, tip: 185, took: 2035 }));
Deno.test("a tip we sent, and more on top on the Solo", () => {
  assertEquals(settled(1850, 200, 20.5, "GBP").tip, 200);
  assertEquals(settled(1850, 200, 22.55, "GBP").tip, 405);
});
Deno.test("less than we sent, another currency or no amount isn't paid", () => {
  assertEquals(settled(1850, 0, 18.49, "GBP").paid, false);
  assertEquals(settled(1850, 200, 18.5, "GBP").paid, false);
  assertEquals(settled(1850, 0, 18.5, "EUR").paid, false);
  assertEquals(settled(1850, 0, undefined, "GBP").paid, false);
});

const live = (data: unknown) => ({ ok: true, data: { data } });
Deno.test("a Solo that's on, off, still pairing, or gone from SumUp", () => {
  const paired = { status: 200, data: { status: "paired" } };
  assertEquals(soloState(paired, live({ status: "ONLINE", battery_level: 81.6 })), { online: true, battery: 82 });
  assertEquals(soloState(paired, live({ status: "OFFLINE" })), { online: false, battery: null });
  assertEquals(soloState(paired, { ok: false, data: null }), { online: null, battery: null });
  assertEquals(soloState({ status: 200, data: { status: "processing" } }, live({})), { waiting: true });
  assertEquals(soloState({ status: 404, data: null }, live({})), { gone: true });
  assertEquals(soloState({ status: 200, data: { status: "expired" } }, live({})), { gone: true });
});
