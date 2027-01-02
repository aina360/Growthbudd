/** What the cards of one claim share: the claim as last loaded, and one way to change it. */

import type { ClaimProcessView } from "@/lib/insurance/claim-process/service";
import { intlDigits } from "@/lib/phone";

export type View = ClaimProcessView;
/** Posts one change; true when it was saved. */
export type Act = (body: Record<string, unknown>, done?: string) => Promise<boolean>;
export type CardProps = { claimId: string; view: View; act: Act; busy: string };

/** "YYYY-MM-DD HH:MM" ↔ what the date and time field holds. */
export const toField = (at: string) => at.replace(" ", "T");
export const amountOf = (v: string): number | null => { const n = Number(v.replace(/[^0-9.]/g, "")); return v.trim() && Number.isFinite(n) ? n : null; };
/** A WhatsApp message ready to send, or null without a mobile number. */
export function whatsappLink(phone: string | null | undefined, text: string): string | null {
  const n = intlDigits(phone);
  return n.length >= 10 ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null;
}
