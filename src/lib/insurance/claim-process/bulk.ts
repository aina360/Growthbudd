/** Several claims at once, from the ticks on the claims list: a new owner, or deleted. Server only. */

import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { insuranceClaims, users } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth/session";
import { putInBin } from "../bin";
import { setsOwner } from "../policy-care/service";
import { loadViewableClaim } from "../register-access";
import { ClaimError } from "./core";
import { claimFileKey, uploadsOf } from "./files";

/** Anyone on the team can look after a claim: sales, insurance, operations. */
export const claimOwners = (tx: Tx, tenantId: string) =>
  tx.select({ id: users.id, name: users.name }).from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.status, "active"), sql`${users.deletedAt} IS NULL`, sql`NOT (${users.roles} && ARRAY['investor']::text[])`)).orderBy(users.name);

/** Returns how many moved. */
export async function changeClaimOwner(tx: Tx, s: SessionUser, ids: string[], ownerId: string): Promise<number> {
  if (!setsOwner(s)) throw new ClaimError("Only someone who sees every claim can change its owner.", 403);
  if (!(await claimOwners(tx, s.tenantId)).some((u) => u.id === ownerId)) throw new ClaimError("Choose an active team member as the owner.");
  let moved = 0;
  for (const id of ids) {
    const c = await loadViewableClaim(tx, s, id);
    if (!c || c.rmId === ownerId) continue;
    await tx.update(insuranceClaims).set({ rmId: ownerId, updatedAt: new Date() }).where(and(eq(insuranceClaims.id, id), eq(insuranceClaims.tenantId, s.tenantId)));
    await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "insurance_claim.update", entityType: "insurance_claim", entityId: id, before: { rmId: c.rmId }, after: { rmId: ownerId } });
    moved++;
  }
  return moved;
}

/** Returns how many went, and the stored files to remove once this is committed. With `bin` they go to Trash and keep their files. */
export async function deleteClaims(tx: Tx, s: SessionUser, ids: string[], bin = false): Promise<{ deleted: number; files: string[] }> {
  let deleted = 0;
  const files: string[] = [];
  for (const id of ids) {
    const c = await loadViewableClaim(tx, s, id);
    if (!c) continue;
    if (bin) await putInBin(tx, s, "claim", id, c.proposerName || "Claim", [c.policyNumber, c.insurer].filter(Boolean).join(" · "));
    await tx.delete(insuranceClaims).where(and(eq(insuranceClaims.id, id), eq(insuranceClaims.tenantId, s.tenantId)));
    await recordAudit(tx, {
      tenantId: s.tenantId, actorUserId: s.userId, action: "insurance_claim.delete", entityType: "insurance_claim", entityId: id,
      before: { proposerName: c.proposerName, claimStatus: c.claimStatus, policyNumber: c.policyNumber, claimNo: (c.details as Record<string, unknown> | null)?.claimNo ?? null },
    });
    if (!bin) files.push(...uploadsOf(c.documents).map((f) => claimFileKey(s.tenantId, id, f.fileId)));
    deleted++;
  }
  return { deleted, files };
}
