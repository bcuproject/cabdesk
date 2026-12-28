import { assertEquals, assertMatch } from "jsr:@std/assert";
import { fixOf, noShowWrong } from "./no_show.ts";

const PIN = { lat: 52.4068, lng: -1.5197 }, north = (m: number, acc = 0) => ({ lat: PIN.lat + m / 111195, lng: PIN.lng, acc });
Deno.test("a no-show counts at the pickup, and not away from it", () => {
  assertEquals(noShowWrong(PIN, north(20)), null); assertEquals(noShowWrong(PIN, north(390)), null);
  assertMatch(noShowWrong(PIN, north(450))!, /only mark a no-show at the pickup/); assertMatch(noShowWrong(PIN, north(5000, 9000))!, /ask the office/);
});
Deno.test("a rough position is given some room, but not without end", () => { assertEquals(noShowWrong(PIN, north(600, 250)), null); assertMatch(noShowWrong(PIN, north(800, 2000))!, /at the pickup/); });
Deno.test("no position: refused. A pickup with no place on the map: nobody can check, so it's allowed", () => { assertMatch(noShowWrong(PIN, null)!, /can't see where you are/); assertEquals(noShowWrong(null, null), null); });
Deno.test("only a real position is taken", () => {
  assertEquals(fixOf({}), null); assertEquals(fixOf({ lat: null, lng: null }), null); assertEquals(fixOf({ lat: "x", lng: 1 }), null); assertEquals(fixOf({ lat: 95, lng: 0 }), null);
  assertEquals(fixOf({ lat: "52.4", lng: -1.5, acc: -3 }), { lat: 52.4, lng: -1.5, acc: 0 });
});
