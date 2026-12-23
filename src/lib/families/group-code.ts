/**
 * Group Code — the firm switch `groupCodeFamily` (Ahpal). A custom field of type
 * "Family (lookup)" is shown at the top of Client details → Identity, and picking
 * a family in it puts the client into that family: the address, review
 * frequency and RM follow it (link-members), and the residential status is the
 * family's own, else the head's when the client has none. SERVER-ONLY.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { recordAudit } from "@/lib/audit";
import { linkClientsToFamily } from "./link-members";
import { applyFamilySharedDetails } from "./shared-details";

export const GROUP_CODE_FAMILY_FLAG = "groupCodeFamily";

export async function groupCodeFamilyEnabled(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[GROUP_CODE_FAMILY_FLAG] === true;
}

/**
 * The family a stored Group Code names: the one with that code, else the only
 * one with that name (the picker stores the name for a family with no code).
 * Two families that answer to it = neither.
 */
export async function familyByGroupCode(tx: Tx, tenantId: string, value: string): Promise<string | null> {
  const v = value.trim();
  if (!v) return null;
  const rows = (await tx.execute(sql`
    SELECT id, COALESCE(lower(trim(family_code)) = lower(${v}), FALSE) AS by_code
      FROM families
     WHERE tenant_id = ${tenantId}::uuid
       AND (lower(trim(family_code)) = lower(${v})
            OR lower(trim(COALESCE(NULLIF(trim(family_name), ''), head_name || ' Family'))) = lower(${v}))
     ORDER BY by_code DESC
     LIMIT 3`)).rows as Array<{ id: string; by_code: boolean }>;
  const coded = rows.filter((r) => r.by_code);
  const hits = coded.length ? coded : rows;
  return hits.length === 1 ? String(hits[0].id) : null;
}

/**
 * Apply a picked Group Code to a client. Returns false when it names no single
 * family (the value is kept, nothing else moves). A user who may not add
 * clients to that family gets the error, and the caller's transaction rolls back.
 */
export async function mapClientByGroupCode(
  tx: Tx,
  session: SessionUser,
  args: {
    investorId: string;
    value: string;
    clientMeta: Record<string, unknown>;
    ownFamilyDetails: boolean;
    keepRm?: boolean;
  },
): Promise<boolean> {
  const { investorId, clientMeta } = args;
  const familyId = await familyByGroupCode(tx, session.tenantId, args.value);
  if (!familyId) return false;

  const { linked } = await linkClientsToFamily(tx, session, {
    familyId, investorIds: [investorId], role: null, clientMeta,
    ownFamilyDetails: args.ownFamilyDetails, keepRm: args.keepRm,
  });
  // Already a member: bring the shared details up to date all the same. Their RM
  // is left as it is.
  if (!linked.length) {
    await applyFamilySharedDetails(tx, {
      tenantId: session.tenantId, familyId, onlyInvestorIds: [investorId],
      actorUserId: session.userId, reason: "mapped_to_family", clientMeta,
    });
  }

  // A family with a residential status of its own has just given it above. Else
  // it is a person's own (an NRI son of a resident head), so the head's only
  // fills a blank one.
  const filled = (await tx.execute(sql`
    UPDATE investors m SET residency_status = h.residency_status, updated_at = now()
      FROM families f
      JOIN investors h ON h.id = f.primary_investor_id AND h.tenant_id = f.tenant_id
                      AND h.deleted_at IS NULL AND h.merged_into_id IS NULL
     WHERE f.id = ${familyId}::uuid AND f.tenant_id = ${session.tenantId}::uuid
       AND m.id = ${investorId}::uuid AND m.tenant_id = f.tenant_id AND m.id <> h.id
       AND m.residency_status IS NULL AND h.residency_status IS NOT NULL
    RETURNING m.residency_status`)).rows as Array<{ residency_status: string }>;
  if (filled.length) {
    await recordAudit(tx, {
      tenantId: session.tenantId,
      actorUserId: session.userId,
      action: "investor.details_from_family",
      entityType: "investor",
      entityId: investorId,
      before: { residencyStatus: null },
      after: { residencyStatus: filled[0].residency_status, familyId, reason: "mapped_to_family" },
      ...clientMeta,
    });
  }
  return true;
}
