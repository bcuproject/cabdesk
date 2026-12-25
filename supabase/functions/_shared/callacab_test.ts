import { assertEquals } from "jsr:@std/assert@1";
import { isCallACab } from "./callacab.ts";

Deno.test("callacab: the command, however it's typed", () => {
  for (const s of ["callacab", "CALLACAB", "Call a cab", "call-a-cab!", "call a taxi", "Can I call a driver please?", "call cab", "*callacab*"]) assertEquals(isCallACab(s), true, s);
});
Deno.test("callacab: bookings and questions go to the booking reader", () => {
  for (const s of ["call me a cab", "I need a cab", "call a cab to Heathrow at 5", "cab", "call me", "can the driver call me", "cancel my cab", "", null]) assertEquals(isCallACab(s), false, String(s));
});
