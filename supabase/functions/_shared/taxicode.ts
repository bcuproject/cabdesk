// TaxiCode on WhatsApp: the platform's own number (not any firm's line). Switched off until these secrets are set
// in Supabase (Edge Functions > Secrets):
//   TAXICODE_PHONE_NUMBER_ID  the number's Phone number ID from Meta
//   TAXICODE_WA_TOKEN         its access token
//   TAXICODE_TEMPLATE         optional: an approved template for "Firm X wants to add you" when the driver hasn't
//                             messaged in 24 hours. One body variable (the firm's name) and two quick-reply buttons
//                             (Yes, No). Without it, drivers see requests on their TaxiCode page only.
// Everything goes through the taxicode_* database functions (migration 037), which only the server can call.
import { type MessageEvent, WhatsAppClient, type WhatsAppKit } from "https://raw.githubusercontent.com/bcuproject/whatsapp-kit/0629265d31741475b234fd10b6cd14bfcdba35a4/ts/mod.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
export const TC_PHONE_ID = env("TAXICODE_PHONE_NUMBER_ID");
const TC_TOKEN = env("TAXICODE_WA_TOKEN");
const TC_TEMPLATE = env("TAXICODE_TEMPLATE");
import { following } from "./taxicode_server.ts";
import { privatePage } from "./taxicode_signup.ts";
// The driver's private page and the WhatsApp sign-up invite (#i=) are both CabDesk's own taxicode.html.
const SITE = env("SITE_URL").replace(/\/$/, "");
const page = (hash: string) => hash.startsWith("k=") ? privatePage(hash.slice(2)) : `${SITE || "https://cabdesk.im-tech.uk"}/taxicode.html#${hash}`;

/** The platform number, or null while it isn't set up. */
export function taxicodeWa(): WhatsAppClient | null {
  return TC_PHONE_ID && TC_TOKEN ? new WhatsAppClient({ token: TC_TOKEN, phoneNumberId: TC_PHONE_ID }) : null;
}
export const taxicodeConfig = () => TC_PHONE_ID && TC_TOKEN ? { token: TC_TOKEN, phoneNumberId: TC_PHONE_ID } : null;

const LINK_WORDS = /^(taxi ?code|code|link|register|sign ?up|join|start|hi|hello)$/i;

/** A message to the platform number. */
export function taxicodeHandler(db: SupabaseClient) {
  return async (m: MessageEvent, kit: WhatsAppKit) => {
    const wa = kit.wa;
    kit.wa.markRead(m.id, true).catch(() => {});
    const there = await following(db);   // 088: drivers sign up and see their page on the TaxiCode server
    if (there) return void await wa.ctaUrl(m.from, "TaxiCode has its own page now. Sign up, sign in or answer a firm there.", "Open TaxiCode", there.site);
    await db.rpc("taxicode_wa_seen", { p_phone: m.from });

    // Yes / No to a firm (buttons on the request message, or on the template)
    const [kind, id, answer] = (m.replyId ?? "").split(":");
    if ((m.type === "button" || m.type === "list") && kind === "tc" && id) {
      const { data, error } = await db.rpc("taxicode_answer_wa", { p_phone: m.from, p_request: id, p_yes: answer === "y" });
      if (error) return void await wa.text(m.from, error.message.replace(/^.*?: /, ""));
      const r = data as { firm: string; status: string; already?: boolean };
      const text = r.already ? `You've already answered ${r.firm}.`
        : r.status === "yes" ? `Done ✅ You're now on ${r.firm}'s driver list. They'll be in touch about work.`
        : `OK, we've told ${r.firm} no. They can't see your details.`;
      return void await wa.text(m.from, text);
    }

    const word = (m.text ?? "").trim().replace(/[.!?]+$/, "");
    const { data } = await db.rpc("taxicode_wa_link", { p_phone: m.from });
    const r = data as { invite?: string; code?: string; key?: string } | null;
    if (!r) return;
    if (r.invite) {
      await wa.ctaUrl(m.from, `Welcome to TaxiCode 🚕\n\nFill in your details once and you'll get your own 4-character TaxiCode. Give it to any firm on TaxiDesk and they can add you as a driver, after you say yes.\n\nThis link is just for you and works for 2 days.`,
        "Get my TaxiCode", page(`i=${r.invite}`));
    } else if (r.code && r.key) {
      // a new private link each time they ask (the old one stops working), so a new phone can get back in
      await wa.ctaUrl(m.from, `Your TaxiCode is *${r.code}*\n\nGive it to any firm on TaxiDesk to join their drivers. Your page below shows who has asked, and lets you update your details. It's a new link, so any older one has stopped working.${LINK_WORDS.test(word) ? "" : "\n\n(Text CODE any time to get this again.)"}`,
        "My TaxiCode page", page(`k=${r.key}`));
    }
  };
}

/** Tell the driver a firm wants to add them: buttons if they messaged in the last 24 hours, else the template. */
export async function taxicodeNotify(db: SupabaseClient, requestId: string): Promise<{ sent: boolean; why?: string }> {
  const wa = taxicodeWa();
  if (!wa) return { sent: false, why: "off" };
  const { data } = await db.rpc("taxicode_request_note", { p_request: requestId });
  const n = data as { phone: string; firm: string; code: string; in_window: boolean } | null;
  if (!n) return { sent: false, why: "not waiting" };
  const yes = `tc:${requestId}:y`, no = `tc:${requestId}:n`;
  if (n.in_window) {
    await wa.buttons(n.phone, `*${n.firm}* wants to add you as a driver with your TaxiCode ${n.code}.\n\nIf you say yes, they get your name, number, cab, badge and document dates, and see your live location while you're ON in a driver app (you can switch that off on your TaxiCode page). Nobody sees anything until you say yes.`,
      [{ id: yes, title: "✅ Yes, add me" }, { id: no, title: "No" }]);
    return { sent: true };
  }
  if (TC_TEMPLATE) {
    await wa.template(n.phone, TC_TEMPLATE, "en_GB", [
      ...WhatsAppClient.bodyParams([n.firm]),
      { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: yes }] },
      { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: no }] },
    ]);
    return { sent: true };
  }
  return { sent: false, why: "outside 24 hours and no template" };
}
