/**
 * Putting clients into a family — the ONE way it is done, by the Families
 * module (POST /api/families/[id]/members) and by a client's Group Code
 * (lib/families/group-code). SERVER-ONLY. Run inside withTenant.
 */

import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { investors, families, eventsOutbox } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/session";
import { recordAudit } from "@/lib/audit";
import { recomputeFamilyHealth } from "@/lib/families/health-persist";
import { assertFamilyEditable } from "@/lib/families/access";
import { loadViewableInvestor } from "@/lib/investors/access";
import { HEAD_ROLE, isHeadRole } from "@/lib/families/roles";
import { onClientFamilyMapped } from "@/lib/families/journey";
import { applyHeadRmToMembers } from "@/lib/families/head-rm";
import { applyFamilySharedDetails, ensureFamilyReviewFrequency } from "@/lib/families/shared-details";

/** Make `investorId` the head of `familyId`: the pointer, and the only head role. */
export async function makeHead(tx: any, familyId: string, investorId: string) {
  await tx.update(families).set({ primaryInvestorId: investorId, updatedAt: new Date() } as any).where(eq(families.id, familyId));
  // Anyone else carrying the head role becomes "other" — two heads is how the
  // page used to badge one person "primary" and the map another "Head".
  await tx
    .update(investors)
    .set({ familyRole: "other", updatedAt: new Date() } as any)
    .where(and(eq(investors.familyId, familyId), ne(investors.id, investorId), inArray(investors.familyRole, ["self", "head", "primary"])));
  await tx.update(investors).set({ familyRole: HEAD_ROLE, updatedAt: new Date() } as any).where(eq(investors.id, investorId));
}

export async function linkClientsToFamily(
  tx: Tx,
  session: SessionUser,
  args: {
    familyId: string;
    investorIds: string[];
    role: string | null;
    clientMeta: Record<string, unknown>;
    /** The firm switch familyAddressAndCode. */
    ownFamilyDetails: boolean;
    /** An RM was chosen for the client being created: the head's does not replace it. */
    keepRm?: boolean;
  },
): Promise<{ linked: string[]; rmAssigned: number }> {
  const { familyId, investorIds: ids, role, clientMeta } = args;
  await assertFamilyEditable(tx, session, familyId, "create");
  const fam = (await tx.select().from(families).where(eq(families.id, familyId)).limit(1))[0];
  if (!fam) throw Object.assign(new Error("family not found"), { status: 404 });

  const linked: string[] = [];
  const priorFamilies = new Set<string>();
  for (const investorId of ids) {
    // Only a client this person can open — and never a merged-away record.
    const inv = await loadViewableInvestor(tx, session, investorId);
    if (!inv) throw Object.assign(new Error("client not found"), { status: 404 });
    if ((inv as any).mergedIntoId) throw Object.assign(new Error(`${inv.name} was merged into another record`), { status: 409 });
    // Mapped to this family — newly or already: either way the client's
    // onboarding "Map Family" step is done (lib/families/journey).
    await onClientFamilyMapped(tx, session.tenantId, investorId);
    if (inv.familyId === familyId) continue;

    // Leaving a family they headed: that family loses its head, rather than
    // keep pointing at someone who is no longer in it.
    if (inv.familyId) {
      priorFamilies.add(inv.familyId);
      await tx
        .update(families)
        .set({ primaryInvestorId: null, updatedAt: new Date() } as any)
        .where(and(eq(families.id, inv.familyId), eq(families.primaryInvestorId, investorId)));
    }

    await tx
      .update(investors)
      .set({ familyId, familyRole: role && isHeadRole(role) ? HEAD_ROLE : role, updatedAt: new Date() } as any)
      .where(eq(investors.id, investorId));

    await tx.insert(eventsOutbox).values({
      tenantId: session.tenantId,
      kind: "investor.family_linked",
      entityType: "investor",
      entityId: investorId,
      before: { familyId: inv.familyId } as any,
      after: { familyId, familyRole: role } as any,
      meta: { userId: session.userId } as any,
    } as any);
    linked.push(investorId);
  }

  // Head: an explicit head link, or the first member of a family without one.
  const headless = !fam.primaryInvestorId;
  let headChanged = false;
  if (ids.length === 1 && role && isHeadRole(role)) {
    await makeHead(tx, familyId, ids[0]);
    headChanged = ids[0] !== fam.primaryInvestorId;
  } else if (headless && linked.length) {
    const live = await tx
      .select({ id: investors.id })
      .from(investors)
      .where(and(eq(investors.familyId, familyId), isNull(investors.deletedAt), isNull(investors.mergedIntoId)));
    if (live.length === linked.length) {
      await makeHead(tx, familyId, linked[0]);
      headChanged = true;
    }
  }

  // The head's RM: for everyone when the head changed, else for the clients
  // just mapped.
  const rm = args.keepRm
    ? { reassigned: 0 }
    : await applyHeadRmToMembers(tx, {
        tenantId: session.tenantId,
        familyId,
        onlyInvestorIds: headChanged ? undefined : linked,
        actorUserId: session.userId,
        reason: headChanged ? "head_changed" : "mapped_to_family",
        clientMeta,
      });
  // The head's address and the family's review frequency, the same way.
  // Ahpal: a family with no review frequency settles on one now (the head's,
  // else the firm's), and then every member follows it, not only the new ones.
  const adopted = linked.length && args.ownFamilyDetails
    ? await ensureFamilyReviewFrequency(tx, session.tenantId, familyId)
    : false;
  await applyFamilySharedDetails(tx, {
    tenantId: session.tenantId,
    familyId,
    onlyInvestorIds: headChanged || adopted ? undefined : linked,
    joinedInvestorIds: linked,
    actorUserId: session.userId,
    reason: headChanged ? "head_changed" : "mapped_to_family",
    clientMeta,
  });

  if (linked.length) {
    await recordAudit(tx, {
      tenantId: session.tenantId,
      actorUserId: session.userId,
      action: "family.member.add",
      entityType: "family",
      entityId: familyId,
      after: { investorIds: linked, familyRole: role },
      ...clientMeta,
    });
  }

  await recomputeFamilyHealth(tx, familyId);
  for (const prior of priorFamilies) if (prior !== familyId) await recomputeFamilyHealth(tx, prior);
  return { linked, rmAssigned: rm.reassigned };
}
