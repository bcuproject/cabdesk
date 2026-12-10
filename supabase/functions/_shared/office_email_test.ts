// deno test supabase/functions/_shared/office_email_test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { providerOf } from "./office_email.ts";

Deno.test("the firm's email service is worked out from its address", () => {
  assertEquals(providerOf("gmail.com", []).kind, "google");
  assertEquals(providerOf("hotmail.co.uk", []).kind, "microsoft");
  assertEquals(providerOf("abbeycars.co.uk", ["aspmx.l.google.com.", "alt1.aspmx.l.google.com"]), { kind: "google", label: "Google Workspace (Gmail)" });
  assertEquals(providerOf("abbeycars.co.uk", ["abbeycars-co-uk.mail.protection.outlook.com"]), { kind: "microsoft", label: "Microsoft 365 (Outlook)" });
  assertEquals(providerOf("abbeycars.co.uk", ["mx1.mail.ovh.net"]), { kind: "other", label: "another email service (ovh.net)" });
  assertEquals(providerOf("abbeycars.co.uk", []).kind, "other");
  assertEquals(providerOf("notgoogle.com", ["mx.evilgoogle.com"]).kind, "other");
});
