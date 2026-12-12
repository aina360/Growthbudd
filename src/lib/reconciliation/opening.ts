/**
 * Reconciliation's "Sync to CRM" posts the units the registrar holds and the
 * ledger lacks: an opening balance, not a purchase. Posted as a purchase dated
 * today, 2,004 of them sat in Investment Options' Transactions beside the real
 * SIPs, mostly at ₹0, and ₹3.27 Cr read as new business (2026-12-05). With the
 * flag they carry their own type, which no business figure counts.
 */
import { sql } from "drizzle-orm";

export const OPENING_FLAG = "openingBalances";
export const OPENING_TYPE = "opening_balance" as const;

export async function openingBalancesOn(tx: any, tenantId: string): Promise<boolean> {
  const r = await tx.execute(sql`
    SELECT 1 FROM subscriptions WHERE tenant_id = ${tenantId}::uuid AND feature_flags_override ->> ${OPENING_FLAG} = 'true' LIMIT 1`);
  return r.rows.length > 0;
}
