/**
 * A change on a family's Details shows on its members' profiles too (firm switch
 * familyDetailsToMembers, Ahpal, 2026-12-23). The address, review frequency and
 * RM already reach members (shared-details, head-rm); this adds the rest that a
 * client record holds: residential status, category (the client's Segment), the
 * review dates, and the Group Code when the family's code or name changes.
 *
 * Only what CHANGED is copied, so a member corrected by hand stays corrected
 * until that same family detail is changed again. A blank clears nothing. Family
 * notes stay the family's own. A member with their own review frequency keeps
 * their own next review date. SERVER-ONLY. Run inside withTenant.
 */
import { sql } from "drizzle-orm";
import { recordAudit } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import { computeNextReview, type ReviewFrequency } from "@/lib/investors/review-cadence";

export const FAMILY_DETAILS_FLAG = "familyDetailsToMembers";

export async function familyDetailsEnabled(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[FAMILY_DETAILS_FLAG] === true;
}

type FamilyValues = {
  residencyStatus?: string | null;
  familyCategory?: string | null;
  lastReviewAt?: Date | string | null;
  nextReviewAt?: Date | string | null;
  familyCode?: string | null;
  familyName?: string | null;
  headName?: string | null;
};

export type FamilyChanges = {
  residencyStatus?: string;
  category?: string;
  lastReviewAt?: Date;
  nextReviewAt?: Date;
  /** `now` replaces a member's Group Code that is blank or one of `was`. */
  groupCode?: { was: string[]; now: string };
};

const text = (v: unknown) => String(v ?? "").trim();
const asDate = (v: unknown): Date | null => {
  if (!v) return null;
  const d = new Date(v as string);
  return Number.isNaN(d.getTime()) ? null : d;
};
const day = (v: unknown) => asDate(v)?.toISOString().slice(0, 10) ?? "";
const displayName = (f: FamilyValues) => text(f.familyName) || (text(f.headName) ? `${text(f.headName)} Family` : "");

/** What a save changed that members carry. */
export function familyChanges(before: FamilyValues, after: FamilyValues): FamilyChanges {
  const out: FamilyChanges = {};
  if (after.residencyStatus && after.residencyStatus !== before.residencyStatus) out.residencyStatus = after.residencyStatus;
  if (after.familyCategory && after.familyCategory !== before.familyCategory) out.category = after.familyCategory;
  for (const k of ["lastReviewAt", "nextReviewAt"] as const) {
    if (day(after[k]) && day(after[k]) !== day(before[k])) out[k] = asDate(after[k])!;
  }
  // The Family (lookup) field stores the family's code, or its name when it has none.
  const now = text(after.familyCode) || displayName(after);
  if (now && (text(after.familyCode) !== text(before.familyCode) || displayName(after) !== displayName(before))) {
    out.groupCode = { was: [text(before.familyCode), displayName(before)].filter(Boolean), now };
  }
  return out;
}

export type MemberValues = {
  residency_status: string | null;
  segment_tag: string | null;
  last_review_at: Date | string | null;
  next_review_at: Date | string | null;
  custom_fields: Record<string, unknown> | null;
  /** Their own review frequency, not the family's. */
  own_review_family_id?: string | null;
  review_frequency?: ReviewFrequency | null;
  review_frequency_days?: number | null;
};

export type MemberUpdate = {
  residencyStatus?: string;
  segmentTag?: string;
  lastReviewAt?: Date;
  nextReviewAt?: Date;
  customFields?: Record<string, string>;
};

/** What one member takes from the change. `groupCodeKeys`: the client Family (lookup) fields. */
export function memberUpdate(changes: FamilyChanges, m: MemberValues, groupCodeKeys: string[], ownCadence = false): MemberUpdate {
  const set: MemberUpdate = {};
  if (changes.residencyStatus && changes.residencyStatus !== m.residency_status) set.residencyStatus = changes.residencyStatus;
  if (changes.category && changes.category !== m.segment_tag) set.segmentTag = changes.category;
  // A review date never moves back: the member may have been reviewed since.
  if (changes.lastReviewAt && (!m.last_review_at || day(changes.lastReviewAt) > day(m.last_review_at))) set.lastReviewAt = changes.lastReviewAt;
  if (!ownCadence) {
    if (changes.nextReviewAt && day(changes.nextReviewAt) !== day(m.next_review_at)) set.nextReviewAt = changes.nextReviewAt;
  } else if (set.lastReviewAt) {
    const next = computeNextReview(set.lastReviewAt, m.review_frequency ?? null, m.review_frequency_days ?? null);
    if (next) set.nextReviewAt = next;
  }
  if (changes.groupCode) {
    const was = changes.groupCode.was.map((v) => v.toLowerCase());
    for (const key of groupCodeKeys) {
      const held = text(m.custom_fields?.[key]);
      if (held !== changes.groupCode.now && (!held || was.includes(held.toLowerCase()))) {
        (set.customFields ??= {})[key] = changes.groupCode.now;
      }
    }
  }
  return set;
}

/** Copy what changed to the family's live members. Returns how many changed. */
export async function applyFamilyChangesToMembers(
  tx: any,
  args: {
    tenantId: string;
    familyId: string;
    changes: FamilyChanges;
    actorUserId: string | null;
    clientMeta?: Record<string, unknown>;
  },
): Promise<number> {
  const { changes } = args;
  if (!Object.keys(changes).length) return 0;
  const groupCodeKeys = changes.groupCode
    ? ((await tx.execute(sql`
        SELECT key FROM custom_field_defs
         WHERE tenant_id = ${args.tenantId}::uuid AND entity = 'investor' AND type = 'family'`)).rows as Array<{ key: string }>).map((r) => r.key)
    : [];
  const members = (await tx.execute(sql`
    SELECT id, residency_status, segment_tag, last_review_at, next_review_at, custom_fields,
           own_review_family_id, review_frequency, review_frequency_days
      FROM investors
     WHERE tenant_id = ${args.tenantId}::uuid AND family_id = ${args.familyId}::uuid
       AND deleted_at IS NULL AND merged_into_id IS NULL`)).rows as Array<MemberValues & { id: string }>;

  let changed = 0;
  for (const m of members) {
    const set = memberUpdate(changes, m, groupCodeKeys, m.own_review_family_id === args.familyId);
    if (!Object.keys(set).length) continue;
    await tx.execute(sql`
      UPDATE investors SET
        ${set.residencyStatus ? sql`residency_status = ${set.residencyStatus},` : sql``}
        ${set.segmentTag ? sql`segment_tag = ${set.segmentTag},` : sql``}
        ${set.lastReviewAt ? sql`last_review_at = ${set.lastReviewAt.toISOString()}::timestamptz,` : sql``}
        ${set.nextReviewAt ? sql`next_review_at = ${set.nextReviewAt.toISOString()}::timestamptz,` : sql``}
        ${set.customFields ? sql`custom_fields = COALESCE(custom_fields, '{}'::jsonb) || ${JSON.stringify(set.customFields)}::jsonb,` : sql``}
        updated_at = now()
       WHERE id = ${m.id}::uuid AND tenant_id = ${args.tenantId}::uuid`);
    await recordAudit(tx, {
      tenantId: args.tenantId,
      actorUserId: args.actorUserId,
      action: "investor.details_from_family",
      entityType: "investor",
      entityId: m.id,
      before: {
        residencyStatus: m.residency_status, segmentTag: m.segment_tag,
        lastReviewAt: m.last_review_at, nextReviewAt: m.next_review_at,
      },
      after: { ...set, familyId: args.familyId, reason: "family_details_changed" },
      ...(args.clientMeta ?? {}),
    } as any);
    changed++;
  }
  return changed;
}
