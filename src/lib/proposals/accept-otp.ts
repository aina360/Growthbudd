/**
 * The acceptance code (Settings → Proposals → "Client confirms acceptance
 * with a code"). The code goes to the email the FIRM has on the proposal —
 * never one typed on the page — so it proves the person accepting reads that
 * mailbox. Stored hashed in public_email_otps against the link's share token,
 * like the risk-profile form's code (lib/public-otp).
 */

import { and, eq } from "drizzle-orm";
import { publicEmailOtps } from "@/db/schema";
import { OTP_MAX_ATTEMPTS, otpHashMatches } from "@/lib/public-otp";
import { loadProposalSettings } from "./settings";

type Tx = Parameters<Parameters<typeof import("@/db/client").withTenant>[1]>[0];

/** The email a code goes to, or null when the firm does not ask for one. */
export async function acceptOtpEmail(tx: Tx, tenantId: string, p: { recipientEmail?: string | null }): Promise<string | null> {
  const email = String(p.recipientEmail ?? "").trim();
  if (!email) return null; // nothing to send a code to — the typed name stands alone
  const s = await loadProposalSettings(tx, tenantId);
  return s.acceptOtp ? email : null;
}

/** Check a code; a wrong one counts against the limit. Never throws. */
export async function verifyAcceptOtp(
  tx: Tx,
  tenantId: string,
  tokenId: string,
  code: string
): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  const [row] = await tx
    .select()
    .from(publicEmailOtps)
    .where(and(eq(publicEmailOtps.tenantId, tenantId), eq(publicEmailOtps.tokenId, tokenId)))
    .limit(1);
  if (!row) return { ok: false, error: "Send yourself a code first." };
  if (row.expiresAt.getTime() < Date.now() || row.attempts >= OTP_MAX_ATTEMPTS) {
    return { ok: false, error: "That code has expired. Send a new one." };
  }
  if (!/^\d{6}$/.test(code) || !otpHashMatches(code, row.codeHash)) {
    await tx.update(publicEmailOtps).set({ attempts: row.attempts + 1 }).where(eq(publicEmailOtps.id, row.id));
    return { ok: false, error: "That code is not right. Check the email and try again." };
  }
  await tx.update(publicEmailOtps).set({ verifiedAt: new Date() }).where(eq(publicEmailOtps.id, row.id));
  return { ok: true, email: row.email };
}
