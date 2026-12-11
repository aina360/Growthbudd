/** Families — /dashboard/families. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

/**
 * A family's LIVE members — the same rule as LIVE_MEMBER_JOIN
 * (lib/families/live.ts): not deleted, not merged away, not closed / exited.
 */
const LIVE_MEMBERS =
  "FROM investors fam_m WHERE fam_m.family_id = fam.id AND fam_m.tenant_id = fam.tenant_id" +
  " AND fam_m.deleted_at IS NULL AND fam_m.merged_into_id IS NULL AND fam_m.status NOT IN ('closed', 'exited')";

export const familyCatalog: SubjectCatalog = {
  subject: "family",
  table: "families",
  alias: "fam",
  fields: [
    { key: "name", label: "Family name", type: "string", sql: "COALESCE(fam.family_name, fam.head_name)", ops: COMMON_STRING_OPS },
    { key: "family_code", label: "Family code", type: "string", sql: "fam.family_code", ops: COMMON_STRING_OPS },
    {
      key: "family_category",
      label: "Family category",
      type: "enum",
      sql: "fam.family_category",
      ops: COMMON_ENUM_OPS,
      enumValues: ["HNI", "Affluent", "Retail", "NRI", "Corporate"],
    },
    {
      key: "review_frequency",
      label: "Review frequency",
      type: "enum",
      sql: "fam.review_frequency",
      ops: COMMON_ENUM_OPS,
      enumValues: ["monthly", "quarterly", "half_yearly", "annual"],
    },
    {
      key: "health_band",
      label: "Health band",
      type: "enum",
      sql: "fam.health_band",
      ops: COMMON_ENUM_OPS,
      enumValues: ["green", "amber", "red"],
    },
    { key: "health_score", label: "Health score (0–100)", type: "integer", sql: "fam.health_score", ops: COMMON_NUMBER_OPS },
    { key: "rm_id", label: "Relationship manager", type: "uuid", sql: "fam.rm_id", ops: COMMON_ENUM_OPS },
    { key: "branch_id", label: "Branch", type: "uuid", sql: "fam.branch_id", ops: COMMON_ENUM_OPS },
    { key: "investor_id", label: "Head of family", type: "uuid", sql: "fam.primary_investor_id", ops: COMMON_ENUM_OPS },
    {
      key: "has_head",
      label: "Has a head",
      type: "boolean",
      sql: "(fam.primary_investor_id IS NOT NULL)",
      ops: ["is_true", "is_false"],
    },
    {
      key: "member_count",
      label: "Members",
      type: "integer",
      sql: `(SELECT COUNT(*)::int ${LIVE_MEMBERS})`,
      ops: COMMON_NUMBER_OPS,
    },
    {
      key: "family_aum",
      label: "Combined AUM (₹)",
      type: "currency",
      sql: `(SELECT COALESCE(SUM(fam_m.aum::numeric), 0) ${LIVE_MEMBERS})`,
      ops: COMMON_NUMBER_OPS,
    },
    {
      key: "family_sip",
      label: "Combined SIP / month (₹)",
      type: "currency",
      sql: `(SELECT COALESCE(SUM(fam_m.active_sip_amount::numeric), 0) ${LIVE_MEMBERS})`,
      ops: COMMON_NUMBER_OPS,
    },
    {
      key: "has_minor",
      label: "Has a minor member",
      type: "boolean",
      sql: `(EXISTS (SELECT 1 ${LIVE_MEMBERS} AND fam_m.is_minor = true))`,
      ops: ["is_true", "is_false"],
    },
    { key: "next_review_at", label: "Next review", type: "datetime", sql: "fam.next_review_at", ops: COMMON_DATE_OPS },
    { key: "last_review_at", label: "Last review", type: "datetime", sql: "fam.last_review_at", ops: COMMON_DATE_OPS },
    { key: "first_meeting_date", label: "First meeting date", type: "date", sql: "fam.first_meeting_date", ops: COMMON_DATE_OPS },
    { key: "created_at", label: "Created", type: "datetime", sql: "fam.created_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
