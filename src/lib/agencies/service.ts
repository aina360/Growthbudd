/** Add, edit and delete an agency. Every write is audited. */
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { insuranceAgencies } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { recordAudit } from "@/lib/audit";
import { duplicateReason, type AgencyInput } from "./entry";

const fail = (message: string, status: number) => Object.assign(new Error(message), { status });

/** The firm's other agencies under the same insurer — what a new one is checked against. */
async function sameInsurer(tx: Tx, tenantId: string, insurer: string | null, exceptId?: string) {
  return tx
    .select({ agencyName: insuranceAgencies.agencyName, agencyCode: insuranceAgencies.agencyCode, insurer: insuranceAgencies.insurer })
    .from(insuranceAgencies)
    .where(and(
      eq(insuranceAgencies.tenantId, tenantId),
      sql`lower(COALESCE(${insuranceAgencies.insurer}, '')) = lower(${insurer ?? ""})`,
      exceptId ? ne(insuranceAgencies.id, exceptId) : undefined,
    ));
}

const audit = (tx: Tx, session: SessionUser, action: string, id: string, agencyName: string, agencyCode: string | null) =>
  recordAudit(tx, {
    tenantId: session.tenantId,
    actorUserId: session.userId,
    action,
    entityType: "insurance_agency",
    entityId: id,
    meta: { agencyName, agencyCode },
  });

export async function createAgency(tx: Tx, session: SessionUser, input: AgencyInput) {
  const why = duplicateReason(input, await sameInsurer(tx, session.tenantId, input.insurer));
  if (why) throw fail(why, 409);
  const [row] = await tx
    .insert(insuranceAgencies)
    .values({ ...input, tenantId: session.tenantId, createdBy: session.userId })
    .onConflictDoNothing()
    .returning();
  if (!row) throw fail(`${input.agencyName} is already in the Agency Master`, 409);
  await audit(tx, session, "agency.create", row.id, row.agencyName, row.agencyCode);
  return row;
}

export async function updateAgency(tx: Tx, session: SessionUser, id: string, input: AgencyInput) {
  const mine = and(eq(insuranceAgencies.id, id), eq(insuranceAgencies.tenantId, session.tenantId));
  const [before] = await tx.select().from(insuranceAgencies).where(mine).limit(1);
  if (!before) throw fail("Agency not found", 404);
  // Checked only when what identifies it changes: two that already clashed (both
  // came off old policies) stay editable.
  const keyChanged =
    before.agencyName !== input.agencyName || before.agencyCode !== input.agencyCode || before.insurer !== input.insurer;
  if (keyChanged) {
    const why = duplicateReason(input, await sameInsurer(tx, session.tenantId, input.insurer, id));
    if (why) throw fail(why, 409);
  }
  const [row] = await tx
    .update(insuranceAgencies)
    .set({ ...input, updatedAt: new Date() })
    .where(mine)
    .returning();
  await audit(tx, session, "agency.update", id, row.agencyName, row.agencyCode);
  return row;
}

export async function deleteAgency(tx: Tx, session: SessionUser, id: string) {
  const [row] = await tx
    .delete(insuranceAgencies)
    .where(and(eq(insuranceAgencies.id, id), eq(insuranceAgencies.tenantId, session.tenantId)))
    .returning();
  if (!row) throw fail("Agency not found", 404);
  await audit(tx, session, "agency.delete", id, row.agencyName, row.agencyCode);
}

/** Delete several at once; ids that are not this firm's are left alone. */
export async function deleteAgencies(tx: Tx, session: SessionUser, ids: string[]) {
  const rows = await tx
    .delete(insuranceAgencies)
    .where(and(eq(insuranceAgencies.tenantId, session.tenantId), inArray(insuranceAgencies.id, ids)))
    .returning();
  if (!rows.length) throw fail("None of these agencies were found", 404);
  for (const row of rows) await audit(tx, session, "agency.delete", row.id, row.agencyName, row.agencyCode);
  return rows.length;
}

/** The agencies the policy form offers. */
export async function activeAgencies(tx: Tx, tenantId: string) {
  return tx
    .select({
      id: insuranceAgencies.id,
      agencyCode: insuranceAgencies.agencyCode,
      agencyName: insuranceAgencies.agencyName,
      insurer: insuranceAgencies.insurer,
      segment: insuranceAgencies.segment,
      contactNo: insuranceAgencies.contactNo,
      email: insuranceAgencies.email,
    })
    .from(insuranceAgencies)
    .where(and(eq(insuranceAgencies.tenantId, tenantId), eq(insuranceAgencies.isActive, true)))
    .orderBy(asc(insuranceAgencies.agencyName))
    .limit(2000);
}
