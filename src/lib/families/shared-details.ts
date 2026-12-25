/**
 * What a family's members share, so nobody types it twice (the firm's rule,
 * 2026-10-13): the ADDRESS is the head's, and the REVIEW FREQUENCY is the
 * family's. A family that holds its own address (`families.address`, typed by
 * firms with the familyAddressAndCode switch) gives that to everyone, the head
 * included; a new address on the head's record replaces it. Like the head's RM (head-rm.ts), it is applied when a client is
 * mapped into a family, when the head changes, when families merge, when the
 * head's address changes and when the family's review frequency changes.
 *
 * Members' next review is re-derived from their own last review (else
 * onboarding, else today) on the family's cadence. A member whose frequency was
 * set on their own record, different from the family's, keeps it
 * (`own_review_family_id`, the firm's rule of 2026-12-25). A family with no review
 * frequency, or a head with no address, leaves that part alone. The client
 * master shows both as "from the family" for a member, not as fields to fill.
 *
 * A family with a residential status of its own (switch familyDetailsToMembers)
 * also gives it to a client who JOINS; a later change on the family reaches the
 * members through member-details.
 */
import { sql } from "drizzle-orm";
import { recordAudit } from "@/lib/audit";
import { computeNextReview, type ReviewFrequency } from "@/lib/investors/review-cadence";
import { nextFamilyReview } from "./cadence";
import { loadFamilySettings } from "./master";

export type SharedDetailsReason =
  | "mapped_to_family"
  | "head_changed"
  | "families_merged"
  | "head_address_changed"
  | "family_address_changed"
  | "family_review_changed";

const filled = (a: unknown): Record<string, unknown> | null =>
  a && typeof a === "object" && Object.values(a).some((v) => String(v ?? "").trim()) ? (a as Record<string, unknown>) : null;

/** The family's shared details: its address (else the head's) and its cadence. */
export async function familySharedDetails(tx: any, familyId: string): Promise<{
  headId: string | null;
  address: Record<string, unknown> | null;
  /** The address is the family's own, so it is the head's too. */
  ownAddress: boolean;
  reviewFrequency: ReviewFrequency | null;
  residencyStatus: string | null;
}> {
  const r = (await tx.execute(sql`
    SELECT f.primary_investor_id AS head_id, f.review_frequency, f.address AS family_address, f.residency_status, h.address
      FROM families f
      LEFT JOIN investors h ON h.id = f.primary_investor_id AND h.tenant_id = f.tenant_id
                           AND h.deleted_at IS NULL AND h.merged_into_id IS NULL
     WHERE f.id = ${familyId}::uuid
     LIMIT 1`)).rows[0] as { head_id: string | null; review_frequency: ReviewFrequency | null; address: any; family_address: any; residency_status: string | null } | undefined;
  const own = filled(r?.family_address);
  return {
    headId: r?.head_id ?? null,
    address: own ?? filled(r?.address),
    ownAddress: !!own,
    reviewFrequency: r?.review_frequency ?? null,
    residencyStatus: r?.residency_status ?? null,
  };
}

/**
 * Give the family's members the shared address (the head too only when it is
 * the family's own) and everyone, head included, the family's review frequency. `onlyInvestorIds` limits it to the clients just
 * mapped. Returns how many members changed.
 */
export async function applyFamilySharedDetails(
  tx: any,
  args: {
    tenantId: string;
    familyId: string;
    onlyInvestorIds?: string[];
    /** The clients joining now, when `onlyInvestorIds` does not say so. */
    joinedInvestorIds?: string[];
    actorUserId: string | null;
    reason: SharedDetailsReason;
    clientMeta?: Record<string, unknown>;
  },
): Promise<number> {
  if (args.onlyInvestorIds && !args.onlyInvestorIds.length) return 0;
  // The head's record was just given a new address: the family's own follows it.
  if (args.reason === "head_address_changed") {
    await tx.execute(sql`
      UPDATE families f SET address = h.address, updated_at = now()
        FROM investors h
       WHERE f.id = ${args.familyId}::uuid AND f.tenant_id = ${args.tenantId}::uuid
         AND h.id = f.primary_investor_id AND h.tenant_id = f.tenant_id
         AND f.address IS NOT NULL AND h.address IS NOT NULL`);
  }
  const shared = await familySharedDetails(tx, args.familyId);
  const joined = new Set(args.joinedInvestorIds ?? (args.reason === "mapped_to_family" ? args.onlyInvestorIds ?? [] : []));
  const residency = joined.size ? shared.residencyStatus : null;
  if (!shared.address && !shared.reviewFrequency && !residency) return 0;

  const only = args.onlyInvestorIds
    ? sql` AND m.id = ANY(ARRAY[${sql.join(args.onlyInvestorIds.map((id) => sql`${id}`), sql`, `)}]::uuid[])`
    : sql``;
  const members = (await tx.execute(sql`
    SELECT m.id, m.address, m.review_frequency, m.review_frequency_days, m.last_review_at, m.onboarded_at, m.next_review_at, m.residency_status, m.own_review_family_id
      FROM investors m
     WHERE m.tenant_id = ${args.tenantId}::uuid
       AND m.family_id = ${args.familyId}::uuid
       AND m.deleted_at IS NULL AND m.merged_into_id IS NULL${only}`)).rows as Array<{
    id: string; address: any; review_frequency: string | null; review_frequency_days: number | null;
    last_review_at: string | null; onboarded_at: string | null; next_review_at: string | null;
    residency_status: string | null; own_review_family_id: string | null;
  }>;

  let changed = 0;
  for (const m of members) {
    const set: Record<string, unknown> = {};
    const isHead = m.id === shared.headId;
    if ((!isHead || shared.ownAddress) && shared.address && JSON.stringify(m.address ?? null) !== JSON.stringify(shared.address)) set.address = shared.address;
    const ownCadence = m.own_review_family_id === args.familyId;
    if (shared.reviewFrequency && !ownCadence && (m.review_frequency !== shared.reviewFrequency || m.review_frequency_days)) {
      set.reviewFrequency = shared.reviewFrequency;
      set.reviewFrequencyDays = null;
      const base = m.last_review_at ? new Date(m.last_review_at) : m.onboarded_at ? new Date(m.onboarded_at) : new Date();
      set.nextReviewAt = computeNextReview(base, shared.reviewFrequency, null);
    }
    if (residency && joined.has(m.id) && m.residency_status !== residency) set.residencyStatus = residency;
    if (!Object.keys(set).length) continue;
    await tx.execute(sql`
      UPDATE investors SET
        ${set.address !== undefined ? sql`address = ${JSON.stringify(set.address)}::jsonb,` : sql``}
        ${set.reviewFrequency !== undefined
          ? sql`review_frequency = ${set.reviewFrequency as string}, review_frequency_days = NULL,
                next_review_at = ${set.nextReviewAt ? (set.nextReviewAt as Date).toISOString() : null}::timestamptz,`
          : sql``}
        ${set.residencyStatus !== undefined ? sql`residency_status = ${set.residencyStatus as string},` : sql``}
        updated_at = now()
       WHERE id = ${m.id}::uuid AND tenant_id = ${args.tenantId}::uuid`);
    await recordAudit(tx, {
      tenantId: args.tenantId,
      actorUserId: args.actorUserId,
      action: "investor.details_from_family",
      entityType: "investor",
      entityId: m.id,
      before: { address: m.address, reviewFrequency: m.review_frequency, reviewFrequencyDays: m.review_frequency_days, nextReviewAt: m.next_review_at, residencyStatus: m.residency_status },
      after: { ...set, familyId: args.familyId, reason: args.reason },
      ...(args.clientMeta ?? {}),
    } as any);
    changed++;
  }
  return changed;
}

/**
 * A family with no review frequency of its own gives its members nothing to
 * fetch, so they kept whatever they had (an older family shows "None"). For firms
 * with the familyAddressAndCode switch (Ahpal) the family settles on one the
 * first time a client joins: the head's, else the firm's default. Returns true
 * when it did, so the caller gives EVERY member the new cadence, not only the
 * client just added. A family that already has one is left alone.
 */
export async function ensureFamilyReviewFrequency(tx: any, tenantId: string, familyId: string): Promise<boolean> {
  const f = (await tx.execute(sql`
    SELECT f.review_frequency, f.first_meeting_date, f.last_review_at, f.next_review_at, f.created_at,
           h.review_frequency AS head_frequency
      FROM families f
      LEFT JOIN investors h ON h.id = f.primary_investor_id AND h.tenant_id = f.tenant_id
                           AND h.deleted_at IS NULL AND h.merged_into_id IS NULL
     WHERE f.id = ${familyId}::uuid AND f.tenant_id = ${tenantId}::uuid
     LIMIT 1`)).rows[0] as {
    review_frequency: string | null; first_meeting_date: string | null; last_review_at: string | null;
    next_review_at: string | null; created_at: string; head_frequency: string | null;
  } | undefined;
  if (!f || f.review_frequency) return false;
  const frequency = f.head_frequency ?? (await loadFamilySettings(tx, tenantId)).defaultReviewFrequency ?? null;
  if (!frequency) return false;
  const next = f.next_review_at
    ? null
    : nextFamilyReview({ frequency, firstMeeting: f.first_meeting_date, lastReview: f.last_review_at, since: f.created_at });
  await tx.execute(sql`
    UPDATE families SET review_frequency = ${frequency},
           ${next ? sql`next_review_at = ${next.toISOString()}::timestamptz,` : sql``}
           updated_at = now()
     WHERE id = ${familyId}::uuid AND tenant_id = ${tenantId}::uuid`);
  return true;
}

/** The family a client heads, if any — their address is the family's. */
export async function familyHeadedBy(tx: any, tenantId: string, investorId: string): Promise<string | null> {
  const r = (await tx.execute(sql`
    SELECT id FROM families WHERE tenant_id = ${tenantId}::uuid AND primary_investor_id = ${investorId}::uuid LIMIT 1`)).rows[0] as { id: string } | undefined;
  return r?.id ?? null;
}
