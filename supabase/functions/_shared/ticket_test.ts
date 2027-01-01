// The PDF side of reading tickets (flights.ts). What Claude reads can only be tried live.
//   deno test --allow-read --allow-env supabase/functions/_shared/ticket_test.ts
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PDFDocument } from "npm:pdf-lib@1.17.1";
import { CardError, firstPages } from "./flights.ts";

async function pages(n: number) { const d = await PDFDocument.create(); for (let i = 0; i < n; i++) d.addPage([200, 200]).drawText(`Page ${i + 1}`); return await d.saveAsBase64(); }

Deno.test("a short PDF is sent as it came, and a long one is cut to its first 12 pages", async () => {
  const short = await pages(3); assertEquals(await firstPages(short), short);
  assertEquals((await PDFDocument.load(await firstPages(await pages(40)))).getPageCount(), 12);
});
Deno.test("what isn't a PDF, or is locked, is said in words for the customer", async () => {
  await assertRejects(() => firstPages(btoa("hello")), CardError, "couldn't read that ticket");
  const d = await PDFDocument.create(); d.addPage(); d.context.trailerInfo.Encrypt = d.context.obj({ Filter: "Standard", V: 1, R: 2 });
  await assertRejects(async () => firstPages(await d.saveAsBase64({ useObjectStreams: false })), CardError, "locked with a password");
});
