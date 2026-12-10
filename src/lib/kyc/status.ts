/**
 * "KYC done" (2026-12-10). A client's KYC status has two values that mean the KYC is complete:
 * `verified` (CERSAI-validated, set by the KRA check, the registrar import and the onboarding
 * step) and `validated` (the status a person picks as "Validated"). Anything that asks "is this
 * client's KYC in order?" asks this, never `=== "verified"` on its own.
 */
export const KYC_DONE_STATUSES = ["verified", "validated"] as const;

export function isKycDone(status: string | null | undefined): boolean {
  return status === "verified" || status === "validated";
}
