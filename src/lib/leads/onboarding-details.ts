/**
 * What a lead's onboarding steps recorded before the lead became a client.
 *
 * On We Care's journey (lib/blueprints/wcfw-flow) KYC, the IIN / CAN and the
 * mandate are LEAD steps: there is no client yet to write them on. The journey
 * keeps them on the lead (`leads.onboarding_details`, migration 0354) and the
 * conversion at Won Lead writes them on the client — the same columns the
 * steps fill for a lead already converted (blueprint/advance route).
 *
 * A lead already converted needs none of this: its steps write the client
 * directly, so `stashLeadOnboarding` does nothing for it.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";

export type LeadOnboardingDetails = {
  /** IIN (NSE) / CAN (MFU) / UCC number typed at "IIN / CAN Activated". */
  iinCan?: string;
  /** What the code is: NSE IIN (the CAN (NSE) field), MFU CAN or BSE UCC. Absent on older leads. */
  iinCanPlatform?: "nse" | "mfu" | "bse";
  /** India date KYC was marked done, and by whom. */
  kycDoneOn?: string;
  kycDoneBy?: string;
  mandate?: { bank?: string; ifsc?: string; masked?: string; amount?: number; ref?: string };
};

/** Merge `patch` into the lead's onboarding details — only while it is still a lead. */
export async function stashLeadOnboarding(tx: Tx, tenantId: string, leadId: string, patch: LeadOnboardingDetails): Promise<void> {
  await tx.execute(sql`
    UPDATE leads
       SET onboarding_details = COALESCE(onboarding_details, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb,
           updated_at = now()
     WHERE id = ${leadId}::uuid AND tenant_id = ${tenantId}::uuid AND converted_investor_id IS NULL`);
}

/**
 * Write what the lead's steps recorded onto the client it became. Fills blanks
 * only — a client the registrar already created keeps its own mandate and
 * codes; the IIN / CAN joins its client codes when not already there.
 */
export async function applyLeadOnboarding(tx: Tx, tenantId: string, leadId: string, investorId: string): Promise<void> {
  const r = await tx.execute(sql`SELECT onboarding_details AS d FROM leads WHERE id = ${leadId}::uuid AND tenant_id = ${tenantId}::uuid`);
  const d = ((r.rows[0] as { d?: LeadOnboardingDetails | null } | undefined)?.d ?? null);
  if (!d || typeof d !== "object") return;

  const code = typeof d.iinCan === "string" ? d.iinCan.trim() : "";
  // An NSE IIN / BSE UCC fills its own field when the client has none yet;
  // otherwise (an MFU CAN, an older lead, or a field already holding another
  // code) it joins the client's other codes.
  const col = d.iinCanPlatform === "nse" ? sql`nse_can_code` : d.iinCanPlatform === "bse" ? sql`bse_ucc_code` : null;
  let placed = false;
  if (code && col) {
    const r = await tx.execute(sql`
      UPDATE investors SET ${col} = ${code}, updated_at = now()
       WHERE id = ${investorId}::uuid AND tenant_id = ${tenantId}::uuid
         AND (NULLIF(btrim(${col}), '') IS NULL OR upper(btrim(${col})) = upper(${code}))
      RETURNING id`);
    placed = r.rows.length > 0;
  }
  if (code && !placed) {
    await tx.execute(sql`
      UPDATE investors
         SET ucc_codes = CASE
               WHEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(ucc_codes, '[]'::jsonb)) c WHERE upper(c) = upper(${code}))
                 THEN ucc_codes
               ELSE COALESCE(ucc_codes, '[]'::jsonb) || jsonb_build_array(${code}::text)
             END,
             updated_at = now()
       WHERE id = ${investorId}::uuid AND tenant_id = ${tenantId}::uuid`);
  }

  if (d.kycDoneOn) {
    await tx.execute(sql`
      UPDATE investors SET
        kyc_status = 'verified',
        kyc_validated_at = COALESCE(kyc_validated_at, ${d.kycDoneOn}::date),
        kyc_last_updated_by = COALESCE(kyc_last_updated_by, ${d.kycDoneBy ?? null}::uuid),
        updated_at = now()
      WHERE id = ${investorId}::uuid AND tenant_id = ${tenantId}::uuid
        AND kyc_status NOT IN ('verified', 'validated')`);
  }

  const m = d.mandate;
  if (m && typeof m === "object") {
    await tx.execute(sql`
      UPDATE investors SET
        mandate_status = CASE WHEN mandate_status IS NULL OR mandate_status IN ('none', 'pending') THEN 'active' ELSE mandate_status END,
        mandate_ref_no = COALESCE(mandate_ref_no, ${m.ref ?? null}),
        mandate_amount = COALESCE(mandate_amount, ${m.amount ?? null}),
        bank_name = COALESCE(bank_name, ${m.bank ?? null}),
        bank_ifsc = COALESCE(bank_ifsc, ${m.ifsc ?? null}),
        bank_account_masked = COALESCE(bank_account_masked, ${m.masked ?? null}),
        updated_at = now()
      WHERE id = ${investorId}::uuid AND tenant_id = ${tenantId}::uuid`);
  }
}
