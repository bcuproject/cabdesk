// WhatsApp calls to a company's number. Each company chooses in Settings: decline calls (the default), or have an
// AI voice agent answer through LiveKit. Every call is written to that company's own call log (wa_calls).
//
// Secrets for the voice agent (one LiveKit project serves every firm; the agent is told which firm the call is for):
//   LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET. Without them, calls are declined.
import { type CallDecision, type CallEvent, CallsApi, type LiveKitConfig, type WebhookEvent, type WhatsAppClient, type WhatsAppKit } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { ShowError } from "./media.ts";

interface Line { company_id: string; name: string; slug: string; settings: Record<string, unknown> }

export function livekitFromEnv(): LiveKitConfig | undefined {
  const url = Deno.env.get("LIVEKIT_URL"), apiKey = Deno.env.get("LIVEKIT_API_KEY"), apiSecret = Deno.env.get("LIVEKIT_API_SECRET");
  return url && apiKey && apiSecret ? { url, apiKey, apiSecret } : undefined;
}

/** What to do with a call to this company's number. Always logs it for that company. */
export function callHandler(db: SupabaseClient, line: Line, hasLiveKit: boolean) {
  return async (ev: CallEvent, _kit: WhatsAppKit): Promise<CallDecision> => {
    const s = line.settings ?? {};
    const wantsAgent = s.calls === "agent";
    const agent = String(s.call_agent || "cabdesk").slice(0, 60);
    const outcome = !wantsAgent ? "declined" : hasLiveKit ? "agent" : "declined: voice agent not set up";
    await db.from("wa_calls").upsert({ company_id: line.company_id, call_id: ev.callId, wa_id: ev.from, caller_name: ev.name ?? null,
      direction: "in", outcome, agent: outcome === "agent" ? agent : null }, { onConflict: "company_id,call_id", ignoreDuplicates: true });
    if (outcome !== "agent") return "reject";
    // The agent reads these to know which firm it is answering for. Never a token or anything private.
    const info = { company_id: line.company_id, company_slug: line.slug, company_name: line.name,
      caller_name: ev.name ?? "", notes: String(s.call_notes ?? "").slice(0, 1000) };
    return { agents: [{ agentName: agent, metadata: JSON.stringify(info) }], attributes: info, country: "GB", name: ev.name };
  };
}

/** Hang-ups: saved straight from the (already signature-checked) webhook, whichever server instance answered the call. */
export async function recordCallEnds(db: SupabaseClient, events: WebhookEvent[]) {
  for (const ev of events) {
    if (ev.kind !== "call" || ev.event !== "terminate") continue;
    const { data: co } = await db.from("companies").select("id").eq("wa_phone_number_id", ev.phoneNumberId).maybeSingle();
    if (!co) continue;
    await db.from("wa_calls").update({ ended_at: new Date().toISOString(), duration_s: ev.duration ?? null, end_status: ev.status ?? "ended" })
      .eq("company_id", co.id).eq("call_id", ev.callId).is("ended_at", null);
  }
}

/** Owner switches WhatsApp calling on or off for the company's number at Meta (the call button customers see). */
export async function setCalling(user: SupabaseClient, company: string, on: boolean, lineWa: () => Promise<WhatsAppClient>) {
  const { data: ok } = await user.rpc("has_role", { c: company, roles: ["owner"] });
  if (ok !== true) throw new ShowError("Only the owner can change calls.");
  await new CallsApi(await lineWa()).settings({ status: on ? "ENABLED" : "DISABLED", call_icon_visibility: on ? "DEFAULT" : "DISABLE_ALL" });
  return { ok: true, calling: on };
}
