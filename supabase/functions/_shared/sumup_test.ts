import { assertEquals } from "jsr:@std/assert@1";
import { linkState, settled, soloState, splitRoom, sumupPage } from "./sumup.ts";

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

// 110: a payment link. A refused card can be tried again, so only SumUp's own word, or a closed page, ends one
const page = (status: string, more = {}) => ({ status: 200, data: { status, amount: 25, currency: "GBP", ...more } });
Deno.test("a link is paid only for the whole amount, in pounds", () => {
  assertEquals(linkState(2500, page("PAID", { transactions: [{ status: "FAILED", transaction_code: "A" }, { status: "SUCCESSFUL", transaction_code: "B" }] }), false), { status: "paid", failure: null, code: "B" });
  assertEquals(linkState(2500, page("PAID", { amount: 24.99 }), false).status, "failed");
  assertEquals(linkState(2500, page("PAID", { currency: "EUR" }), false).status, "failed");
});
Deno.test("a link that's still open stays open, a refused card included", () => {
  for (const s of ["PENDING", "FAILED", "SOMETHING"]) assertEquals(linkState(2500, page(s), false).status, "sent");
  for (const status of [0, 401, 404, 500]) assertEquals(linkState(2500, { status, data: null }, false).status, "sent");
});
Deno.test("a closed link wasn't paid, unless SumUp says it was or doesn't answer", () => {
  assertEquals(linkState(2500, page("EXPIRED"), false).status, "cancelled");
  for (const s of ["PENDING", "FAILED"]) assertEquals(linkState(2500, page(s), true).status, "cancelled");
  assertEquals(linkState(2500, { status: 404, data: null }, true).status, "cancelled");
  assertEquals(linkState(2500, page("PAID"), true).status, "paid");
  assertEquals(linkState(2500, { status: 500, data: null }, true).status, "sent");
});
Deno.test("only a page of SumUp's is ever sent to a passenger", () => {
  assertEquals(sumupPage("https://checkout.sumup.com/pay/1"), "https://checkout.sumup.com/pay/1");
  for (const u of ["http://checkout.sumup.com/pay/1", "https://evilsumup.com/pay", "https://sumup.com.evil.example/", "https://sumup.com@evil.example/", "javascript:alert(1)", "", null]) assertEquals(sumupPage(u), null);
});
