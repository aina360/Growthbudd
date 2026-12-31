/**
 * The name a firm's insurance goes out under. We Care runs its insurance as
 * We Care Assurance and its mutual funds as We Care Freedom Wealth, so every
 * insurance mail, PDF and client form asks here and not the firm's profile.
 *
 * The name, address and logo are the insurance letterhead
 * (insurance_issuance_settings.letterhead). With no name there the firm's own
 * stands, always without the ARN: that is a mutual fund number.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { loadPdfBrand } from "@/lib/client-portal/pdf";
import { type EmailSender, resolveEmailSender } from "@/lib/comms/sender";

export type InsuranceFirm = { name: string; address: string; logoUrl: string | null };

/** Null when insurance goes out under the firm's own name. */
export async function insuranceFirm(tx: Tx, tenantId: string): Promise<InsuranceFirm | null> {
  const [r] = (await tx.execute(sql`
    SELECT btrim(COALESCE(letterhead->>'name', '')) AS name, btrim(COALESCE(letterhead->>'address', '')) AS address,
           CASE WHEN COALESCE(letterhead->>'logo', '') <> '' THEN substr(md5(letterhead->>'logo'), 1, 8) END AS logo
      FROM insurance_issuance_settings WHERE tenant_id = ${tenantId}::uuid`)).rows as Array<{ name: string; address: string; logo: string | null }>;
  // A mail app shows a picture only from an address it can open: see the route.
  return r?.name ? { name: r.name, address: r.address, logoUrl: r.logo ? `/api/public/insurance-logo/${tenantId}?v=${r.logo}` : null } : null;
}

type FirmRow = { displayName?: string | null; legalName?: string | null; logoUrl?: string | null; arn?: string | null };
/** The firm's row as insurance shows it. Under its own name nothing of the firm's profile comes along. */
export function asInsuranceFirm<T extends FirmRow>(row: T, firm: InsuranceFirm | null): T {
  return {
    ...row, arn: null, ...("principalEuin" in row ? { principalEuin: null } : {}), ...("euin" in row ? { euin: null } : {}),
    ...(firm ? { displayName: firm.name, legalName: firm.name, logoUrl: firm.logoUrl, ...("address" in row ? { address: firm.address ? { line1: firm.address } : null } : {}), ...("website" in row ? { website: null } : {}) } : {}),
  };
}

/** What stands on an insurance PDF or a client's form. */
export async function loadInsuranceBrand(tx: Tx, tenantId: string): Promise<Awaited<ReturnType<typeof loadPdfBrand>>> {
  const firm = await insuranceFirm(tx, tenantId);
  return asInsuranceFirm(await loadPdfBrand(tx, tenantId), firm && { ...firm, logoUrl: null });
}

/** The mailbox a mail leaves from, with the insurance name in "From". */
export async function insuranceSender(tx: Tx, tenantId: string, userId?: string | null): Promise<EmailSender> {
  const sender = await resolveEmailSender(tx, tenantId, userId), firm = await insuranceFirm(tx, tenantId);
  return firm ? { ...sender, fromName: firm.name } : sender;
}
