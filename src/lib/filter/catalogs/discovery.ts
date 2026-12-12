/** Discovery (fact-find) — /dashboard/discovery. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

/** A number cached in `computed` (lib/discovery/calc.ts DiscoveryComputed);
 *  NULL when the key is absent or not a JSON number, so the cast never throws. */
const computedNumber = (k: string) =>
  `(CASE WHEN jsonb_typeof(fdi.computed->'${k}') = 'number' THEN (fdi.computed->>'${k}')::numeric END)`;

export const discoveryCatalog: SubjectCatalog = {
  subject: "discovery",
  table: "financial_discoveries",
  alias: "fdi",
  fields: [
    { key: "title", label: "Title", type: "string", sql: "fdi.title", ops: COMMON_STRING_OPS },
    {
      key: "status",
      label: "Status",
      type: "enum",
      sql: "fdi.status",
      ops: COMMON_ENUM_OPS,
      enumValues: ["draft", "shared", "submitted", "reviewed"],
    },
    {
      key: "subject_type",
      label: "Client or lead",
      type: "enum",
      sql: "fdi.subject_type",
      ops: COMMON_ENUM_OPS,
      enumValues: ["investor", "lead"],
    },
    {
      key: "investor_id",
      label: "Client",
      type: "uuid",
      sql: "(CASE WHEN fdi.subject_type = 'investor' THEN fdi.subject_id END)",
      ops: COMMON_ENUM_OPS,
    },
    { key: "review_type", label: "Review type", type: "string", sql: "fdi.review_type", ops: COMMON_STRING_OPS },
    { key: "rm_id", label: "Assigned RM", type: "uuid", sql: "fdi.assigned_rm_id", ops: COMMON_ENUM_OPS },
    { key: "health_score", label: "Health score (0–100)", type: "integer", sql: "fdi.health_score", ops: COMMON_NUMBER_OPS },
    {
      key: "health_band",
      label: "Health band",
      type: "enum",
      sql: "(fdi.computed->>'healthBand')",
      ops: COMMON_ENUM_OPS,
      enumValues: ["Excellent", "Good", "Fair", "Needs work", "Incomplete"],
    },
    { key: "gross_annual_income", label: "Annual income (₹)", type: "currency", sql: computedNumber("grossAnnualIncome"), ops: COMMON_NUMBER_OPS },
    { key: "net_worth", label: "Net worth (₹)", type: "currency", sql: computedNumber("netWorth"), ops: COMMON_NUMBER_OPS },
    { key: "monthly_sip_capacity", label: "Monthly SIP capacity (₹)", type: "currency", sql: computedNumber("monthlySipCapacity"), ops: COMMON_NUMBER_OPS },
    { key: "life_cover_gap", label: "Life cover gap (₹)", type: "currency", sql: computedNumber("lifeCoverGap"), ops: COMMON_NUMBER_OPS },
    { key: "shared_at", label: "Shared", type: "datetime", sql: "fdi.shared_at", ops: COMMON_DATE_OPS },
    { key: "submitted_at", label: "Submitted", type: "datetime", sql: "fdi.submitted_at", ops: COMMON_DATE_OPS },
    { key: "reviewed_at", label: "Reviewed", type: "datetime", sql: "fdi.reviewed_at", ops: COMMON_DATE_OPS },
    { key: "created_at", label: "Created", type: "datetime", sql: "fdi.created_at", ops: COMMON_DATE_OPS },
    { key: "updated_at", label: "Updated", type: "datetime", sql: "fdi.updated_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
